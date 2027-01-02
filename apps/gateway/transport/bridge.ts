import { createCipheriv, createDecipheriv, createHash, createPublicKey, publicEncrypt, randomBytes, constants, type Cipheriv, type Decipheriv } from 'node:crypto';
import type { Socket } from 'node:net';
import { WebSocket } from 'ws';
import { SERVER_HOST, SERVER_PORT } from '../config.js';
import { byteArray, frame, FrameDecoder, packet, TransportError } from './codec.js';
import { connectUgn } from './connector.js';

export interface GameplayLease { id: string; profile: {id: string; name: string}; signal: AbortSignal }
export interface GameplayAuthority {
  consume: (ticket: string, origin: string) => GameplayLease;
  joinServer: (leaseId: string, serverHash: string) => Promise<void>;
  release: (leaseId: string) => void;
}
export interface BridgeOptions {
  protocol: number;
  authority: GameplayAuthority;
  origin: string;
  connect?: (signal: AbortSignal) => Promise<Socket>;
  admissionTimeoutMs?: number;
  idleTimeoutMs?: number;
  maxQueuedBytes?: number;
  packs?: {register: (leaseId: string, offer: {id: string; url: string; sha1: string; required: boolean}) => void; remove: (leaseId: string, packId?: string) => void};
}
export const NATIVE_PACKETS = Object.freeze({configurationPush: 9, configurationPop: 8, configurationFinish: 3, playPush: 81, playPop: 80, startConfiguration: 118, acknowledgeConfiguration: 16});
const uuid = (bytes: Buffer): string => { const id = bytes.toString('hex'); return `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}`; };
export function minecraftServerHash(serverId: string, secret: Buffer, publicKey: Buffer): string {
  const digest = createHash('sha1').update(serverId, 'latin1').update(secret).update(publicKey).digest();
  const number = BigInt(`0x${digest.toString('hex')}`);
  return ((digest[0] & 128) ? number - (1n << 160n) : number).toString(16);
}

/** Terminates server encryption and enforces the premium identity before any playable stream. */
export function bridgeGameplay(websocket: WebSocket, options: BridgeOptions): {close: () => void} {
  let tcp: Socket | undefined;
  let lease: GameplayLease | undefined;
  let phase: 'admission' | 'handshake' | 'login' | 'encryption' | 'joining' | 'encrypted-login' | 'login-acknowledgement' | 'configuration' | 'reconfiguration-acknowledgement' | 'play' | 'closed' = 'admission';
  let configurationFinished = false;
  let compression: number | null = null;
  let encryptor: Cipheriv | undefined;
  let decryptor: Decipheriv | undefined;
  let sharedSecret: Buffer | undefined;
  let queued = 0;
  let outgoing = 0;
  let clientChain = Promise.resolve();
  let serverChain = Promise.resolve();
  let lastActivity = Date.now();
  let awaitingPong = false;
  let handshake: Buffer | undefined;
  const aborter = new AbortController();
  const clientFrames = new FrameDecoder();
  const serverFrames = new FrameDecoder();
  const budget = options.maxQueuedBytes ?? 4 * 1024 * 1024;
  const close = (code = 1000, message = 'Connection closed'): void => {
    if (phase === 'closed') return;
    phase = 'closed'; aborter.abort(); clearTimeout(admission); clearInterval(heartbeat);
    tcp?.destroy(); clientFrames.clear(); serverFrames.clear(); sharedSecret?.fill(0);
    encryptor?.destroy(); decryptor?.destroy();
    if (lease) { try { options.packs?.remove(lease.id); } catch { /* A revoked lease must still close every socket. */ } options.authority.release(lease.id); }
    if (websocket.readyState === WebSocket.OPEN) { websocket.close(code, message); const timeout = setTimeout(() => websocket.terminate(), 1000); timeout.unref(); }
    else if (websocket.readyState !== WebSocket.CLOSED) websocket.terminate();
  };
  const failure = (): void => close(1008, 'Secure Minecraft connection could not complete');
  const send = (data: Buffer | string): void => {
    if (phase === 'closed' || websocket.readyState !== WebSocket.OPEN) return;
    if (websocket.bufferedAmount + Buffer.byteLength(data) > budget) throw new TransportError('BACKPRESSURE_LIMIT');
    if (websocket.bufferedAmount > budget / 2) tcp?.pause();
    websocket.send(data, error => { if (error) failure(); else if (phase !== 'joining' && websocket.bufferedAmount < budget / 4) tcp?.resume(); });
  };
  const progress = (state: string): void => send(JSON.stringify({type: 'ugn:connection-state', state}));
  const write = (data: Buffer): void => {
    if (!tcp || phase === 'closed') throw new TransportError('CONNECTION_CLOSED');
    outgoing += data.length;
    if (outgoing > budget || tcp.writableLength > budget) throw new TransportError('BACKPRESSURE_LIMIT');
    const output = encryptor ? encryptor.update(data) : data;
    tcp.write(output, error => { outgoing -= data.length; if (error) failure(); });
  };
  async function incomingServer(encoded: Buffer): Promise<void> {
    if (!lease || phase === 'closed') return;
    const {id, reader} = packet(encoded, compression);
    if (phase === 'configuration' || phase === 'play' || phase === 'reconfiguration-acknowledgement') {
      const configuring = phase === 'configuration';
      if (id === (configuring ? NATIVE_PACKETS.configurationPush : NATIVE_PACKETS.playPush)) {
        const packId = uuid(reader.take(16)), url = reader.string(32767), sha1 = reader.string(40), flag = reader.take(1)[0];
        if (flag > 1) throw new TransportError('RESOURCE_PACK_PACKET');
        try { options.packs?.register(lease.id, {id: packId, url, sha1, required: flag === 1}); if (options.packs) send(JSON.stringify({type: 'ugn:resource-pack', leaseId: lease.id, packId, required: flag === 1})); }
        catch { progress('resource-pack-policy-unavailable'); }
      } else if (id === (configuring ? NATIVE_PACKETS.configurationPop : NATIVE_PACKETS.playPop)) {
        const present = reader.take(1)[0]; if (present > 1) throw new TransportError('RESOURCE_PACK_PACKET');
        options.packs?.remove(lease.id, present ? uuid(reader.take(16)) : undefined); reader.end();
      }
      if (configuring && id === NATIVE_PACKETS.configurationFinish) { reader.end(); configurationFinished = true; }
      else if (!configuring && id === NATIVE_PACKETS.startConfiguration) { reader.end(); phase = 'reconfiguration-acknowledgement'; configurationFinished = false; }
      send(encoded); return;
    }
    if (id === 1) {
      if (phase !== 'encryption' || encryptor) throw new TransportError('UNEXPECTED_ENCRYPTION');
      const serverId = reader.string(20);
      const keyBytes = reader.array(8192);
      const nonce = reader.array(64);
      const shouldAuthenticate = reader.take(1)[0]; reader.end();
      if (shouldAuthenticate !== 1 || nonce.length < 4 || !/^[\x20-\x7e]*$/.test(serverId)) throw new TransportError('ONLINE_MODE_REQUIRED');
      const publicKey = createPublicKey({key: keyBytes, format: 'der', type: 'spki'});
      const bits = publicKey.asymmetricKeyDetails?.modulusLength ?? 0;
      if (publicKey.asymmetricKeyType !== 'rsa' || bits < 1024 || bits > 4096) throw new TransportError('SERVER_KEY_POLICY');
      tcp!.pause(); phase = 'joining'; progress('verifying-minecraft-session');
      sharedSecret = randomBytes(16);
      await options.authority.joinServer(lease.id, minecraftServerHash(serverId, sharedSecret, keyBytes));
      if (aborter.signal.aborted || lease.signal.aborted) throw new TransportError('SESSION_REVOKED');
      const encryptedSecret = publicEncrypt({key: publicKey, padding: constants.RSA_PKCS1_PADDING}, sharedSecret);
      const encryptedNonce = publicEncrypt({key: publicKey, padding: constants.RSA_PKCS1_PADDING}, nonce);
      // This response is the last plaintext serverbound packet. Never expose it to the browser.
      write(frame(1, byteArray(encryptedSecret), byteArray(encryptedNonce)));
      encryptor = createCipheriv('aes-128-cfb8', sharedSecret, sharedSecret);
      decryptor = createDecipheriv('aes-128-cfb8', sharedSecret, sharedSecret);
      phase = 'encrypted-login'; tcp!.resume(); progress('minecraft-login'); return;
    }
    if (id === 2) {
      if (phase !== 'encrypted-login') throw new TransportError('ONLINE_MODE_REQUIRED');
      const id = reader.take(16).toString('hex'); const name = reader.string(16);
      if (id !== lease.profile.id || name !== lease.profile.name) throw new TransportError('IDENTITY_SUBSTITUTION');
      phase = 'login-acknowledgement'; send(encoded); progress('configuring-client'); return;
    }
    if (id === 3) {
      if (phase !== 'encrypted-login' || compression !== null) throw new TransportError('UNEXPECTED_COMPRESSION');
      const threshold = reader.int(); reader.end();
      if (threshold < 0 || threshold > 1048576) throw new TransportError('COMPRESSION_POLICY');
      send(encoded); compression = threshold; return;
    }
    if (id === 0) { send(encoded); close(1000, 'Minecraft server disconnected'); return; }
    if (![4, 5].includes(id) || !['encryption', 'encrypted-login'].includes(phase)) throw new TransportError('UNEXPECTED_LOGIN_PACKET');
    send(encoded);
  }
  function attach(socket: Socket): void {
    tcp = socket;
    socket.on('error', failure); socket.once('close', () => close(1000, 'Minecraft server disconnected'));
    socket.on('data', (chunk: Buffer) => {
      lastActivity = Date.now(); queued += chunk.length;
      if (queued > budget) { failure(); return; }
      serverChain = serverChain.then(async () => {
        if (phase === 'closed') return;
        const clear = decryptor ? decryptor.update(chunk) : chunk;
        for (const encoded of serverFrames.push(clear)) await incomingServer(encoded);
      }).catch(failure).finally(() => { queued -= chunk.length; });
    });
  }
  async function incomingClient(encoded: Buffer): Promise<void> {
    if (!lease || phase === 'closed') return;
    if (phase === 'play') { write(encoded); return; }
    const {id, reader} = packet(encoded, compression);
    if (phase === 'login-acknowledgement') { if (id !== 3) throw new TransportError('LOGIN_ACK_REQUIRED'); reader.end(); write(encoded); phase = 'configuration'; return; }
    if (phase === 'configuration') {
      if (id === NATIVE_PACKETS.configurationFinish) { if (!configurationFinished) throw new TransportError('CONFIGURATION_ACK_REQUIRED'); reader.end(); phase = 'play'; }
      write(encoded); return;
    }
    if (phase === 'reconfiguration-acknowledgement') { if (id === NATIVE_PACKETS.acknowledgeConfiguration) { reader.end(); phase = 'configuration'; } write(encoded); return; }
    if (phase === 'handshake') {
      if (id !== 0) throw new TransportError('HANDSHAKE_REQUIRED');
      const protocol = reader.int(), host = reader.string(255), port = reader.take(2).readUInt16BE(), nextState = reader.int(); reader.end();
      if (protocol !== options.protocol || host !== SERVER_HOST || port !== SERVER_PORT || nextState !== 2) throw new TransportError('DESTINATION_POLICY');
      handshake = Buffer.from(encoded); phase = 'login'; return;
    }
    if (phase === 'login') {
      if (id !== 0) throw new TransportError('LOGIN_REQUIRED');
      const name = reader.string(16), profileId = reader.take(16).toString('hex'); reader.end();
      if (name !== lease.profile.name || profileId !== lease.profile.id) throw new TransportError('IDENTITY_SUBSTITUTION');
      // TCP is opened only after both protocol admission and premium identity match.
      const socket = await (options.connect || connectUgn)(aborter.signal);
      if (aborter.signal.aborted) { socket.destroy(); return; }
      attach(socket); phase = 'encryption'; write(handshake!); write(encoded); progress('connecting-to-server'); return;
    }
    if (![2, 4].includes(id) || !['encryption', 'encrypted-login'].includes(phase)) throw new TransportError('UNEXPECTED_CLIENT_LOGIN_PACKET');
    write(encoded);
  }
  const admission = setTimeout(() => close(1008, 'Connection admission expired'), options.admissionTimeoutMs ?? 5000); admission.unref();
  const heartbeat = setInterval(() => {
    if (Date.now() - lastActivity > (options.idleTimeoutMs ?? 30000) || awaitingPong) { close(1008, 'Connection timed out'); return; }
    if (websocket.readyState === WebSocket.OPEN) { awaitingPong = true; websocket.ping(); }
  }, Math.max(10, Math.min(15000, (options.idleTimeoutMs ?? 30000) / 2))); heartbeat.unref();
  websocket.on('pong', () => { awaitingPong = false; });
  websocket.once('close', () => close()); websocket.on('error', failure);
  websocket.on('message', (raw, binary) => {
    const data = Array.isArray(raw) ? Buffer.concat(raw) : Buffer.from(raw as Buffer);
    queued += data.length; lastActivity = Date.now();
    if (queued > budget) { failure(); return; }
    clientChain = clientChain.then(async () => {
      if (phase === 'closed') return;
      if (phase === 'admission') {
        if (binary || data.length > 4096) throw new TransportError('ADMISSION_REQUIRED');
        const message: unknown = JSON.parse(data.toString('utf8'));
        if (!message || typeof message !== 'object' || Array.isArray(message)) throw new TransportError('ADMISSION_REQUIRED');
        const auth = message as Record<string, unknown>;
        if (auth.type !== 'authorize' || typeof auth.ticket !== 'string' || Object.keys(auth).some(key => !['type', 'ticket'].includes(key))) throw new TransportError('ADMISSION_REQUIRED');
        lease = options.authority.consume(auth.ticket, options.origin); lease.signal.throwIfAborted(); lease.signal.addEventListener('abort', () => close(1008, 'Session revoked'), {once: true});
        clearTimeout(admission); phase = 'handshake'; send(JSON.stringify({type: 'ugn:connection-state', state: 'admitted', leaseId: lease.id})); return;
      }
      if (!binary) throw new TransportError('BINARY_PROTOCOL_REQUIRED');
      for (const encoded of clientFrames.push(data)) await incomingClient(encoded);
    }).catch(failure).finally(() => { queued -= data.length; });
  });
  return {close: () => close()};
}
