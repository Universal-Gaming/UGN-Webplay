import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { frame, FrameDecoder, packet, Reader, readVarInt, string, varInt } from './codec.js';
import { minecraftServerHash } from './bridge.js';
import { readFileSync } from 'node:fs';

test('Minecraft framing handles arbitrary network fragmentation and rejects oversized lengths', () => {
  const decoder = new FrameDecoder(32); const encoded = frame(0, string('test'));
  assert.deepEqual(decoder.push(encoded.subarray(0, 2)), []);
  assert.deepEqual(decoder.push(Buffer.concat([encoded.subarray(2), encoded])), [encoded, encoded]);
  assert.throws(() => decoder.push(Buffer.from([255, 255, 255, 127])), /FRAME_LIMIT/);
  assert.throws(() => readVarInt(Buffer.from([255, 255, 255, 255, 255])), /INVALID_VARINT/);
  const reader = new Reader(Buffer.from([1, 255])); assert.throws(() => reader.string(8), /INVALID_STRING/);
});
test('Minecraft compression is bounded by actual expanded length and configured threshold', () => {
  const payload = Buffer.concat([varInt(2), string('verified')]);
  const compressed = Buffer.concat([varInt(payload.length), deflateSync(payload)]);
  const encoded = Buffer.concat([varInt(compressed.length), compressed]);
  assert.equal(packet(encoded, 1).reader.string(), 'verified');
  assert.throws(() => packet(encoded, 1, 2), /COMPRESSION_LIMIT/);
  assert.throws(() => packet(encoded, 128), /COMPRESSION_THRESHOLD/);
  const forged = Buffer.concat([varInt(payload.length + 1), deflateSync(payload)]);
  assert.throws(() => packet(Buffer.concat([varInt(forged.length), forged]), 1), /COMPRESSION_LENGTH/);
});
test('Minecraft server hash uses the protocol signed SHA-1 hexadecimal representation', () => {
  // Officially established protocol test vectors; no service credentials or real shared secrets.
  assert.equal(minecraftServerHash('Notch', Buffer.alloc(0), Buffer.alloc(0)), '4ed1f46bbe04bc756bcb17c0c7ce3e4632f06a48');
  assert.equal(minecraftServerHash('jeb_', Buffer.alloc(0), Buffer.alloc(0)), '-7c9d5b0044c130109a5d7b5fb5c317c02b4e28c1');
});
test('login packet layouts agree with actual official Java 26.2 stream-codec fixtures', () => {
  const official = JSON.parse(readFileSync(new URL('../../../packages/protocol/fixtures/official-login26.2.json', import.meta.url), 'utf8'));
  const encoded = (name: string): Buffer => { const body = Buffer.from(official[name].packetHex, 'hex'); return Buffer.concat([varInt(body.length), body]); };
  const login = packet(encoded('loginStart'), null); assert.equal(login.id, 0); assert.equal(login.reader.string(16), official.username); assert.equal(login.reader.take(16).toString('hex'), official.profileId.replaceAll('-', '')); login.reader.end();
  const encryption = packet(encoded('encryptionRequestOnline'), null); assert.equal(encryption.id, 1); assert.equal(encryption.reader.string(20), ''); assert.equal(encryption.reader.array(8192).toString('base64'), official.publicKeyDerBase64); assert.equal(encryption.reader.array(64).toString('hex'), official.nonceHex); assert.equal(encryption.reader.take(1)[0], 1); encryption.reader.end();
  const success = packet(encoded('loginSuccess'), null); assert.equal(success.id, 2); assert.equal(success.reader.take(16).toString('hex'), official.profileId.replaceAll('-', '')); assert.equal(success.reader.string(16), official.username); assert.equal(success.reader.int(), 0); assert.equal(success.reader.take(16).toString('hex'), official.sessionId.replaceAll('-', '')); success.reader.end();
});
