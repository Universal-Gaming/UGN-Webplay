import { Resolver } from 'node:dns/promises';
import { BlockList, connect, isIP } from 'node:net';
import { pathToFileURL } from 'node:url';

export const UGN_DESTINATION = Object.freeze({ host: 'play.universalgaming.us', port: 25565 });
const forbidden = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
]) forbidden.addSubnet(address, prefix, 'ipv4');
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
for (const [address, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) {
  forbidden.addSubnet(address, prefix, 'ipv6');
}

export function isPublicAddress(address) {
  if (isIP(address) === 4) return !forbidden.check(address, 'ipv4');
  if (isIP(address) === 6) return globalV6.check(address, 'ipv6') && !forbidden.check(address, 'ipv6');
  return false;
}

export function encodeVarInt(value) {
  if (!Number.isInteger(value) || value < -2147483648 || value > 2147483647) throw new Error('Invalid VarInt');
  let number = value >>> 0;
  const bytes = [];
  do {
    let byte = number & 127;
    number >>>= 7;
    if (number) byte |= 128;
    bytes.push(byte);
  } while (number);
  return Buffer.from(bytes);
}

export function decodeVarInt(buffer, offset = 0) {
  let value = 0;
  for (let index = 0; index < 5; index++) {
    if (offset + index >= buffer.length) return null;
    const byte = buffer[offset + index];
    if (index === 4 && (byte & 240) !== 0) throw new Error('Invalid VarInt');
    value |= (byte & 127) << (7 * index);
    if ((byte & 128) === 0) return { value: value | 0, bytes: index + 1 };
  }
  throw new Error('VarInt exceeds five bytes');
}

export function decodeStatus(buffer) {
  const frame = decodeVarInt(buffer);
  if (!frame) return null;
  if (frame.value < 0 || frame.value > 1048576) throw new Error('Invalid status response size');
  if (buffer.length < frame.bytes + frame.value) return null;
  const end = frame.bytes + frame.value;
  const packet = decodeVarInt(buffer.subarray(0, end), frame.bytes);
  if (!packet || packet.value !== 0) throw new Error('Unexpected status packet');
  const textLength = decodeVarInt(buffer.subarray(0, end), frame.bytes + packet.bytes);
  if (!textLength || textLength.value < 0) throw new Error('Invalid status JSON length');
  const start = frame.bytes + packet.bytes + textLength.bytes;
  if (start + textLength.value !== end) throw new Error('Invalid status packet length');
  const data = JSON.parse(buffer.subarray(start, end).toString('utf8'));
  if (!data || typeof data !== 'object' || typeof data.version?.name !== 'string'
      || !Number.isInteger(data.version.protocol)) throw new Error('Missing server version');
  const players = data.players;
  return {
    // Untrusted server text is restricted to printable text, and bounded before output.
    version: data.version.name.replace(/[\p{Cc}\p{Cf}]/gu, '').slice(0, 160),
    protocol: data.version.protocol,
    players: players && Number.isSafeInteger(players.online) && players.online >= 0
      && Number.isSafeInteger(players.max) && players.max >= 0
      ? { online: players.online, max: players.max } : null,
  };
}

function statusRequest(address) {
  const started = performance.now();
  return new Promise((resolve, reject) => {
    const socket = connect({ host: address, port: UGN_DESTINATION.port, family: isIP(address) });
    const deadline = setTimeout(() => finish(new Error('Server status deadline exceeded')), 5000);
    let buffer = Buffer.alloc(0);
    let settled = false;
    function finish(error, data) {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      socket.destroy();
      if (error) reject(error);
      else resolve({ ...data, responseMs: Math.round(performance.now() - started) });
    }
    socket.once('error', error => finish(error));
    socket.once('close', () => { if (!settled) finish(new Error('Server closed without a status response')); });
    socket.once('connect', () => {
      const hostname = Buffer.from(UGN_DESTINATION.host);
      const port = Buffer.alloc(2);
      port.writeUInt16BE(UGN_DESTINATION.port);
      const handshake = Buffer.concat([Buffer.from([0]), encodeVarInt(-1), encodeVarInt(hostname.length), hostname, port, Buffer.from([1])]);
      socket.write(Buffer.concat([encodeVarInt(handshake.length), handshake, Buffer.from([1, 0])]));
    });
    socket.on('data', chunk => {
      if (buffer.length + chunk.length > 1048581) return finish(new Error('Status response exceeds size limit'));
      buffer = Buffer.concat([buffer, chunk]);
      try {
        const status = decodeStatus(buffer);
        if (status) finish(null, status);
      } catch (error) { finish(error); }
    });
  });
}

/** Exactly one read-only status connection. Never follows an SRV destination. */
export async function probeServer() {
  const resolver = new Resolver({ timeout: 2500, tries: 1 });
  const results = await Promise.allSettled([
    resolver.resolve4(UGN_DESTINATION.host), resolver.resolve6(UGN_DESTINATION.host),
    resolver.resolveSrv(`_minecraft._tcp.${UGN_DESTINATION.host}`),
  ]);
  const addresses = results.slice(0, 2).flatMap(result => result.status === 'fulfilled' ? result.value : []);
  const srv = results[2].status === 'fulfilled' ? results[2].value : [];
  const observation = { checkedAt: new Date().toISOString(), destination: UGN_DESTINATION, srv, srvFollowed: false };
  if (addresses.length === 0) return { ...observation, state: 'unavailable', reason: 'DNS did not provide an address' };
  if (addresses.some(address => !isPublicAddress(address))) {
    return { ...observation, state: 'unavailable', reason: 'Destination resolved to a disallowed address' };
  }
  try {
    const status = await statusRequest(addresses[0]);
    return { ...observation, state: 'online', ...status,
      versionCaveat: 'A server/proxy status advertisement does not prove backend native gameplay compatibility.' };
  } catch (error) {
    return { ...observation, state: 'unavailable', reason: error.code ?? error.message };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(await probeServer(), null, 2));
}
