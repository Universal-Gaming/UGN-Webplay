import test from 'node:test';
import assert from 'node:assert/strict';
import fixtures from './data/java26.2-wire-fixtures.json' with {type: 'json'};
import { decodeNativeChunkSections } from './chunk-section.js';

const bytes = (fixture: {base64: string}): Uint8Array => new Uint8Array(Buffer.from(fixture.base64, 'base64'));
test('official 26.2 all-air section has two counters and no obsolete long-array length prefix', () => {
  const [section] = decodeNativeChunkSections(bytes(fixtures.air), 1, {biomeRegistrySize: 1});
  assert.equal(fixtures.air.length, 8);
  assert.equal(section.blockCount, 0); assert.equal(section.fluidCount, 0);
  assert.equal(section.states.length, 4096); assert.equal(section.biomes.length, 64);
  assert.ok(section.states.every(id => id === 0)); assert.ok(section.biomes.every(id => id === 0));
});
test('official 26.2 indirect palette preserves actual stone/water positions and fluid count', () => {
  const [section] = decodeNativeChunkSections(bytes(fixtures.stoneAndWater), 1, {biomeRegistrySize: 1});
  assert.equal(section.blockCount, 2); assert.equal(section.fluidCount, 1);
  assert.equal(section.states[0], fixtures.stoneStateId); assert.equal(section.states[1], fixtures.waterStateId);
  assert.ok(section.states.subarray(2).every(id => id === 0));
});
test('official 26.2 direct palette decodes 4096 distinct native state IDs without padded-bit overlap', () => {
  const [section] = decodeNativeChunkSections(bytes(fixtures.directPalette), 1, {biomeRegistrySize: 1});
  assert.equal(section.blockCount, fixtures.directPalette.blockCount); assert.equal(section.fluidCount, fixtures.directPalette.fluidCount);
  for (let index = 0; index < 4096; index++) assert.equal(section.states[index], index);
  const combined = new Uint8Array(fixtures.air.length + fixtures.directPalette.length);
  combined.set(bytes(fixtures.air)); combined.set(bytes(fixtures.directPalette), fixtures.air.length);
  assert.equal(decodeNativeChunkSections(combined, 2, {biomeRegistrySize: 1})[1].states[3000], 3000);
});
test('truncated, oversized, invalid-count and unknown-width native chunk data fails closed', () => {
  for (const fixture of [fixtures.air, fixtures.stoneAndWater, fixtures.directPalette]) {
    const encoded = bytes(fixture);
    assert.throws(() => decodeNativeChunkSections(encoded.subarray(0, encoded.length - 1), 1, {biomeRegistrySize: 1}));
    const trailing = new Uint8Array(encoded.length + 1); trailing.set(encoded);
    assert.throws(() => decodeNativeChunkSections(trailing, 1, {biomeRegistrySize: 1}), /trailing/);
  }
  const count = bytes(fixtures.air); count[0] = 0x20;
  assert.throws(() => decodeNativeChunkSections(count, 1, {biomeRegistrySize: 1}), /counts/);
  const width = bytes(fixtures.directPalette); width[4] = 16;
  assert.throws(() => decodeNativeChunkSections(width, 1, {biomeRegistrySize: 1}), /bit width/);
  assert.throws(() => decodeNativeChunkSections(bytes(fixtures.air), 1, {biomeRegistrySize: 0}), /registry/);
});
