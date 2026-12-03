import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createTcpServer, connect, type Socket } from 'node:net';
import { createCipheriv, createDecipheriv, generateKeyPairSync, privateDecrypt, constants } from 'node:crypto';
import { once } from 'node:events';
import { WebSocket, WebSocketServer } from 'ws';
import { SessionStore } from '../sessions.js';
import { loadConfig } from '../config.js';
import { createGameplayAuthority } from '../gameplay-authority.js';
import { bridgeGameplay, minecraftServerHash, type BridgeOptions } from './bridge.js';
import { byteArray, frame, FrameDecoder, packet, string, varInt } from './codec.js';
import { createGameplayTransport } from './server.js';

const profile = {id: '0123456789abcdef0123456789abcdef', name: 'UGN_Test'};
const origin = 'https://front.example.org';
const pair = generateKeyPairSync('rsa', {modulusLength: 1024});
const publicKey = pair.publicKey.export({format: 'der', type: 'spki'}) as Buffer;
const nonce = Buffer.from('test');
const handshake = frame(0, varInt(776), string('play.universalgaming.us'), Buffer.from([99, 221]), varInt(2));
const start = (identity = profile): Buffer => frame(0, string(identity.name), Buffer.from(identity.id, 'hex'));
function compressedFrame(id: number, ...parts: Buffer[]): Buffer {
  const payload = Buffer.concat([varInt(0), varInt(id), ...parts]); return Buffer.concat([varInt(payload.length), payload]);
}
function decryptPkcs1(encrypted: Buffer): Buffer {
  const block = privateDecrypt({key: pair.privateKey, padding: constants.RSA_NO_PADDING}, encrypted);
  assert.equal(block.readUInt16BE(), 2); const separator = block.indexOf(0, 2); assert.ok(separator >= 10); return block.subarray(separator + 1);
}
function waitFor<T>(condition: () => T | undefined, milliseconds = 2000): Promise<T> {
  return new Promise((resolve, reject) => { const started = Date.now(); const timer = setInterval(() => { try { const result = condition(); if (result !== undefined) { clearInterval(timer); resolve(result); } else if (Date.now() - started > milliseconds) { clearInterval(timer); reject(new Error('Fixture condition timed out')); } } catch (error) { clearInterval(timer); reject(error); } }, 5); });
}
async function fixture(run: (value: {client: WebSocket; ticket: string; authority: ReturnType<typeof createGameplayAuthority>; session: string; sessions: SessionStore; joinRequests: unknown[]; browserPackets: Buffer[]; clientPackets: Buffer[]; controls: Record<string, unknown>[]; sendServer: (id: number, ...parts: Buffer[]) => void; connectCount: () => number; mutateServerProfile: () => void; offlineServer: () => void}) => Promise<void>, extra: Partial<BridgeOptions> = {}) {
  const config = loadConfig({UGN_GATEWAY_PUBLIC_URL: 'https://gateway.example.org', UGN_FRONTEND_ORIGIN: origin, UGN_AUTH_RETURN_URLS: `${origin}/`});
  const sessions = new SessionStore(); const session = await sessions.create(profile, {accessToken: 'isolated-fixture-credential', expiresAt: Date.now() + 120000}, false);
  const joinRequests: unknown[] = []; const browserPackets: Buffer[] = []; const clientPackets: Buffer[] = [];
  const controls: Record<string, unknown>[] = [];
  let sendServer = (_id: number, ..._parts: Buffer[]): void => {throw new Error('Server is not connected');};
  let expectedHash = ''; let serverProfile = profile; let offline = false; let connections = 0;
  const authority = createGameplayAuthority(sessions, config, (async (url: string | URL | Request, init?: RequestInit) => {
    assert.equal(String(url), 'https://sessionserver.mojang.com/session/minecraft/join');
    const body = JSON.parse(String(init?.body)); joinRequests.push(body); assert.equal(body.selectedProfile, profile.id); assert.equal(body.serverId, expectedHash);
    return new Response(null, {status: 204});
  }) as typeof fetch);
  const handoff = authority.createHandoff(session, origin, 'n'.repeat(43));
  const authorization = authority.redeemHandoff(handoff.handoff, origin, 'n'.repeat(43));
  const ticket = authority.issueTicket(authorization.authorization, origin).ticket;
  const sockets = new Set<Socket>();
  const minecraft = createTcpServer(socket => {
    sockets.add(socket); socket.once('close', () => sockets.delete(socket)); socket.on('error', () => {});
    const decoder = new FrameDecoder(); let state = 0; let encrypt: ReturnType<typeof createCipheriv> | undefined, decrypt: ReturnType<typeof createDecipheriv> | undefined;
    sendServer = (id, ...parts) => {assert.ok(encrypt); socket.write(encrypt.update(compressedFrame(id, ...parts)));};
    socket.on('data', (chunk: Buffer) => {
      try {
        const bytes = decrypt ? decrypt.update(chunk) : chunk;
        for (const encoded of decoder.push(bytes)) {
          if (state === 0) { assert.equal(packet(encoded, null).id, 0); state++; continue; }
          if (state === 1) {
            assert.equal(packet(encoded, null).reader.string(), profile.name); state++;
            if (offline) socket.write(frame(2, Buffer.from(profile.id, 'hex'), string(profile.name), varInt(0)));
            else socket.write(frame(1, string(''), byteArray(publicKey), byteArray(nonce), Buffer.from([1])));
            continue;
          }
          if (state === 2) {
            const response = packet(encoded, null); assert.equal(response.id, 1);
            const secret = decryptPkcs1(response.reader.array(512)); assert.deepEqual(decryptPkcs1(response.reader.array(512)), nonce); response.reader.end();
            expectedHash = minecraftServerHash('', secret, publicKey);
            // The join call runs before this response; compute the expected hash from its captured challenge below.
            assert.equal((joinRequests[0] as {serverId: string}).serverId, expectedHash);
            encrypt = createCipheriv('aes-128-cfb8', secret, secret); decrypt = createDecipheriv('aes-128-cfb8', secret, secret); state++;
            socket.write(encrypt.update(Buffer.concat([frame(3, varInt(256)), compressedFrame(2, Buffer.from(serverProfile.id, 'hex'), string(serverProfile.name), varInt(0), Buffer.from('11111111222243338444555555555555', 'hex'))])));
            continue;
          }
          clientPackets.push(encoded); socket.write(encrypt!.update(encoded));
        }
      } catch { socket.destroy(); }
    });
  });
  await new Promise<void>(resolve => minecraft.listen(0, '127.0.0.1', resolve));
  const minecraftPort = (minecraft.address() as {port: number}).port;
  // Session server fixture validates the final captured hash after RSA response, not before the secret is received.
  const originalJoin = authority.joinServer.bind(authority);
  authority.joinServer = async (lease, hash) => { expectedHash = hash; return originalJoin(lease, hash); };
  const http = createHttpServer(); const websockets = new WebSocketServer({server: http, perMessageDeflate: false, maxPayload: 2097151});
  websockets.on('connection', websocket => bridgeGameplay(websocket, {protocol: 776, authority, origin, connect: async () => { connections++; const socket = connect(minecraftPort, '127.0.0.1'); await once(socket, 'connect'); return socket; }, ...extra}));
  await new Promise<void>(resolve => http.listen(0, '127.0.0.1', resolve));
  const client = new WebSocket(`ws://127.0.0.1:${(http.address() as {port: number}).port}`);
  client.on('error', () => {}); client.on('message', (data, binary) => { if (binary) browserPackets.push(Buffer.from(data as Buffer)); else controls.push(JSON.parse(String(data)) as Record<string, unknown>); });
  await once(client, 'open');
  try { await run({client, ticket, authority, session, sessions, joinRequests, browserPackets, clientPackets, controls, sendServer: (id, ...parts) => sendServer(id, ...parts), connectCount: () => connections, mutateServerProfile: () => {serverProfile = {...profile, name: 'Forged_User'};}, offlineServer: () => {offline = true;}}); }
  finally { client.terminate(); for (const websocket of websockets.clients) websocket.terminate(); websockets.close(); http.closeAllConnections(); await new Promise<void>(resolve => http.close(() => resolve())); for (const socket of sockets) socket.destroy(); await new Promise<void>(resolve => minecraft.close(() => resolve())); authority.dispose(); }
}

test('actual WebSocket/TCP bridge authenticates the verified profile and relays AES-CFB8 game packets without exposing credentials', async () => fixture(async value => {
  value.client.send(JSON.stringify({type: 'authorize', ticket: value.ticket})); value.client.send(Buffer.concat([handshake, start()]));
  await waitFor(() => value.browserPackets.length >= 2 ? true : undefined);
  assert.equal(packet(value.browserPackets[0], null).id, 3);
  const success = packet(value.browserPackets[1], 256); assert.equal(success.id, 2); assert.equal(success.reader.take(16).toString('hex'), profile.id); assert.equal(success.reader.string(16), profile.name); assert.equal(success.reader.int(), 0); assert.equal(success.reader.take(16).toString('hex'), '11111111222243338444555555555555'); success.reader.end();
  assert.equal(value.joinRequests.length, 1);
  value.client.send(compressedFrame(3)); await waitFor(() => value.clientPackets.length ? true : undefined);
  assert.deepEqual(value.clientPackets[0], compressedFrame(3));
  assert.ok(!Buffer.concat(value.browserPackets).includes(Buffer.from('isolated-fixture-credential')));
}));
test('forged login identity is rejected before any backend socket is opened', async () => fixture(async value => {
  const closed = once(value.client, 'close'); value.client.send(JSON.stringify({type: 'authorize', ticket: value.ticket})); value.client.send(Buffer.concat([handshake, start({...profile, name: 'OtherUser'})]));
  await closed; assert.equal(value.connectCount(), 0); assert.equal(value.joinRequests.length, 0);
}));
test('offline-mode server success cannot bypass the required official session join', async () => fixture(async value => {
  value.offlineServer(); const closed = once(value.client, 'close'); value.client.send(JSON.stringify({type: 'authorize', ticket: value.ticket})); value.client.send(Buffer.concat([handshake, start()]));
  await closed; assert.equal(value.joinRequests.length, 0); assert.equal(value.browserPackets.length, 0);
}));
test('server login success cannot substitute a different profile after legitimate online-mode authentication', async () => fixture(async value => {
  value.mutateServerProfile(); const closed = once(value.client, 'close'); value.client.send(JSON.stringify({type: 'authorize', ticket: value.ticket})); value.client.send(Buffer.concat([handshake, start()]));
  await closed; assert.equal(value.joinRequests.length, 1); assert.equal(value.browserPackets.length, 1);
}));
test('session revocation closes an admitted WebSocket and its established backend socket', async () => fixture(async value => {
  value.client.send(JSON.stringify({type: 'authorize', ticket: value.ticket})); value.client.send(Buffer.concat([handshake, start()]));
  await waitFor(() => value.browserPackets.length >= 2 ? true : undefined);
  const closed = once(value.client, 'close'); await value.sessions.revoke(value.session); await closed;
  assert.equal(value.client.readyState, WebSocket.CLOSED);
}));
test('admission deadline and text messages cannot become an unauthenticated TCP proxy', async () => fixture(async value => {
  const closed = once(value.client, 'close'); await closed; assert.equal(value.connectCount(), 0);
}, {admissionTimeoutMs: 30}));
test('upgrade policy rejects hostile origins and bearer credentials in the URL', async () => {
  const authority = {consume: () => {throw new Error('must not be called');}, joinServer: async () => {}, release: () => {}};
  const server = createHttpServer();
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as {port: number}).port;
  const transport = createGameplayTransport({authority, protocol: 776, publicOrigin: `http://127.0.0.1:${port}`, allowedOrigins: new Set([origin])});
  server.on('upgrade', (request, socket, head) => transport.handleUpgrade(request, socket, head));
  try {
    for (const [path, suppliedOrigin] of [['/connect?ticket=not-allowed', origin], ['/connect', 'https://hostile.example.org']]) {
      const client = new WebSocket(`ws://127.0.0.1:${port}${path}`, {headers: {Origin: suppliedOrigin}}); const [error] = await once(client, 'error'); assert.match(error.message, /403/); client.terminate();
    }
    const allowed = new WebSocket(`ws://127.0.0.1:${port}/connect`, {headers: {Origin: origin}}); await once(allowed, 'open'); allowed.terminate();
  }
  finally { transport.close(); await new Promise<void>(resolve => server.close(() => resolve())); }
});

test('native configuration, play and reconfiguration offers register only server packets and pop removes their leases', async () => {
  const offers: Array<{lease: string; id: string; url: string; sha1: string; required: boolean}> = [];
  const removed: Array<{lease: string; id?: string}> = [];
  const id = '12345678-1234-4234-8234-123456789012'; const bytes = Buffer.from(id.replaceAll('-', ''), 'hex');
  const body = [bytes, string('https://packs.example.org/ugn.zip'), string('a'.repeat(40)), Buffer.from([1, 0])];
  await fixture(async value => {
    value.client.send(JSON.stringify({type: 'authorize', ticket: value.ticket})); value.client.send(Buffer.concat([handshake, start()]));
    await waitFor(() => value.browserPackets.length >= 2 ? true : undefined);
    value.client.send(compressedFrame(3)); await waitFor(() => value.browserPackets.length >= 3 ? true : undefined);
    value.sendServer(9, ...body); await waitFor(() => offers.length === 1 ? true : undefined);
    assert.deepEqual(offers[0], {lease: value.controls.find(item => item.state === 'admitted')!.leaseId, id, url: 'https://packs.example.org/ugn.zip', sha1: 'a'.repeat(40), required: true});
    await waitFor(() => value.controls.some(item => item.type === 'ugn:resource-pack') ? true : undefined);
    assert.equal(value.controls.find(item => item.type === 'ugn:resource-pack')!.packId, id);
    value.sendServer(8, Buffer.from([1]), bytes); await waitFor(() => removed.length ? true : undefined); assert.equal(removed[0].id, id);
    value.client.send(compressedFrame(3)); await waitFor(() => value.clientPackets.length >= 2 ? true : undefined);
    value.sendServer(81, ...body); await waitFor(() => offers.length === 2 ? true : undefined);
    value.sendServer(80, Buffer.from([0])); await waitFor(() => removed.length >= 2 ? true : undefined); assert.equal(removed[1].id, undefined);
    value.sendServer(118); await waitFor(() => value.browserPackets.some((encoded, index) => index > 0 && packet(encoded, 256).id === 118) ? true : undefined);
    value.client.send(compressedFrame(16)); await waitFor(() => value.clientPackets.length >= 3 ? true : undefined);
    value.sendServer(9, ...body); await waitFor(() => offers.length === 3 ? true : undefined);
  }, {packs: {register: (lease, offer) => {offers.push({lease, ...offer});}, remove: (lease, id) => {removed.push({lease, id});}}});
  assert.equal(removed.at(-1)?.id, undefined); assert.equal(removed.at(-1)?.lease, offers[0].lease);
});

test('a rejected server resource host forwards the original offer without a downloadable descriptor', async () => fixture(async value => {
  value.client.send(JSON.stringify({type: 'authorize', ticket: value.ticket})); value.client.send(Buffer.concat([handshake, start()]));
  await waitFor(() => value.browserPackets.length >= 2 ? true : undefined);
  value.client.send(compressedFrame(3)); await waitFor(() => value.browserPackets.length >= 3 ? true : undefined);
  value.sendServer(9, Buffer.alloc(16, 1), string('https://unapproved.example.org/pack.zip'), string('a'.repeat(40)), Buffer.from([1, 0]));
  await waitFor(() => value.controls.some(item => item.state === 'resource-pack-policy-unavailable') ? true : undefined);
  await waitFor(() => value.browserPackets.some((encoded, index) => index > 1 && packet(encoded, 256).id === 9) ? true : undefined);
  assert.equal(value.controls.some(item => item.type === 'ugn:resource-pack'), false);
}, {packs: {register: () => {throw new Error('Host denied');}, remove: () => {}}}));
