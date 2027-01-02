import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeStatus, decodeVarInt, encodeVarInt, isPublicAddress, UGN_DESTINATION } from './probe-server.mjs';

function response(data) {
  const json = Buffer.from(JSON.stringify(data));
  const payload = Buffer.concat([Buffer.from([0]), encodeVarInt(json.length), json]);
  return Buffer.concat([encodeVarInt(payload.length), payload]);
}

test('probe stays fixed to the approved destination', () => {
  assert.deepEqual(UGN_DESTINATION, { host: 'play.universalgaming.us', port: 25565 });
  assert.throws(() => { UGN_DESTINATION.host = 'other.example'; }, TypeError);
});

test('public destination validation rejects private, mapped, and reserved addresses', () => {
  for (const address of ['127.0.0.1', '10.1.2.3', '169.254.169.254', '172.16.1.2', '192.168.0.1', '100.64.0.1',
    '0.0.0.0', '192.0.2.1', '198.18.0.1', '198.51.100.2', '203.0.113.1', '224.0.0.1', '255.255.255.255',
    '::1', '::', 'fe80::1', 'fc00::1', '::ffff:127.0.0.1', '2001:db8::1', '2002:7f00:1::', '3fff::1', 'invalid']) {
    assert.equal(isPublicAddress(address), false, address);
  }
  assert.equal(isPublicAddress('1.1.1.1'), true);
  assert.equal(isPublicAddress('2606:4700:4700::1111'), true);
  assert.equal(isPublicAddress('2001:4860:4860::8888'), true);
});

test('VarInts round trip signed protocol numbers and detect malformed/truncated values', () => {
  for (const value of [-2147483648, -1, 0, 127, 128, 776, 777, 2147483647]) assert.equal(decodeVarInt(encodeVarInt(value)).value, value);
  assert.equal(decodeVarInt(Buffer.from([0x80])), null);
  assert.throws(() => decodeVarInt(Buffer.from([255, 255, 255, 255, 127])));
  assert.throws(() => encodeVarInt(1.5));
});

test('status parser handles fragmented responses and bounded, sanitized fields', () => {
  const encoded = response({ version: { name: 'Velocity\u0000 26.3', protocol: 777 }, players: { online: 2, max: 420 },
    description: 'not exposed', playersSample: [{ name: 'private' }] });
  assert.equal(decodeStatus(encoded.subarray(0, encoded.length - 1)), null);
  assert.deepEqual(decodeStatus(encoded), { version: 'Velocity 26.3', protocol: 777, players: { online: 2, max: 420 } });
  assert.equal(decodeStatus(response({ version: { name: 'x'.repeat(500), protocol: 776 }, players: { online: -1, max: 0 } })).version.length, 160);
  assert.equal(decodeStatus(response({ version: { name: '26.2', protocol: 776 }, players: { online: -1, max: 0 } })).players, null);
});

test('status parser rejects oversized frames, wrong packets, broken JSON, and invalid versions', () => {
  assert.throws(() => decodeStatus(encodeVarInt(1048577)), /size/);
  assert.throws(() => decodeStatus(Buffer.from([1, 1])), /Unexpected/);
  assert.throws(() => decodeStatus(Buffer.from([3, 0, 1, 123])));
  assert.throws(() => decodeStatus(response({ version: { name: '26.2', protocol: '776' } })), /version/);
  assert.throws(() => decodeStatus(Buffer.from([3, 0, 2, 123])), /length/);
});
