import test from 'node:test';
import assert from 'node:assert/strict';
import facts from './data/java26.2.json' with {type: 'json'};
import wire from './data/java26.2-wire-fixtures.json' with {type: 'json'};
import {correctNative26_2Data, correctNativeAttributeMapper, nativePacketId, nativeRegistry, type NativeDataFiles} from './native-data.js';

function legacySchema() {
  return {play: {toClient: {types: {packet_entity_update_attributes: ['container', [
    {name: 'entityId', type: 'varint'}, {name: 'properties', type: ['array', {countType: 'varint', type: ['container', [
      {name: 'key', type: ['mapper', {type: 'varint', mappings: {'0': 'generic.armor', '20': 'generic.movement_speed'}}]},
      {name: 'value', type: 'f64'}, {name: 'modifiers', type: ['array', {countType: 'varint', type: 'void'}]},
    ]]}]},
  ]]}}}};
}
function snapshot(): NativeDataFiles {
  const entries = (name: Parameters<typeof nativeRegistry>[0]) => Object.entries(nativeRegistry(name)).map(([resource, id]) => ({name: resource.slice(10), id}));
  return {version: {minecraftVersion: '26.2', version: 776}, protocol: legacySchema(),
    blocks: entries('block').map(row => { const range = (facts.blockStateRanges as Record<string, number[]>)[`minecraft:${row.name}`]; return {...row, minStateId: range[0], maxStateId: range[1], defaultState: range[2]}; }),
    items: entries('item'), entities: entries('entity_type'), particles: entries('particle_type'),
    sounds: entries('sound_event').map(row => ({...row, id: row.id + 1})),
    attributes: Object.keys(nativeRegistry('attribute')).map(resource => ({resource})),
  };
}
test('official packet facts identify the actual native target and login/attack IDs', () => {
  assert.equal(facts.protocol, 776); assert.equal(facts.version, '26.2');
  assert.equal(nativePacketId('login', 'serverbound', 'hello'), 0);
  assert.equal(nativePacketId('login', 'clientbound', 'hello'), 1);
  assert.equal(nativePacketId('play', 'serverbound', 'attack'), 1);
  assert.equal(nativePacketId('play', 'serverbound', 'interact'), 26);
});
test('official 26.2 attribute packet uses current ID26 for canonical movement speed, not old generic ID20', () => {
  const original = legacySchema();
  const result = correctNativeAttributeMapper(original);
  const encoded = Buffer.from(wire.movementSpeedAttribute.hex, 'hex');
  assert.equal(encoded[0], 42); assert.equal(encoded[1], 1); assert.equal(encoded[2], 26);
  assert.equal(nativeRegistry('attribute')['minecraft:movement_speed'], wire.movementSpeedAttribute.attributeId);
  const text = JSON.stringify(result);
  assert.ok(text.includes('"26":"minecraft:movement_speed"'));
  assert.ok(text.includes('"20":"minecraft:knockback_resistance"'));
  assert.ok(!text.includes('generic.movement_speed'));
  assert.ok(JSON.stringify(original).includes('generic.movement_speed'));
  assert.deepEqual(correctNativeAttributeMapper(result), result);
  assert.throws(() => correctNativeAttributeMapper({play: {}}));
});
test('native data correction verifies every factual registry and fixes only the reviewed sound/attribute defects', () => {
  const input = snapshot();
  const corrected = correctNative26_2Data(input);
  assert.equal(corrected.evidence.soundOffsetCorrected, 1); assert.equal(corrected.evidence.attributeCount, 40);
  assert.equal(corrected.sounds[0].id, 0);
  assert.equal(corrected.sounds.at(-1)?.id, 1967);
  assert.equal((input.sounds as {id: number}[])[0].id, 1);
  const repeated = correctNative26_2Data({...input, sounds: corrected.sounds, protocol: corrected.protocol});
  assert.equal(repeated.evidence.soundOffsetCorrected, 0);
  assert.deepEqual(repeated.sounds, corrected.sounds);
});
test('older versions, shifted block states, missing registries and arbitrary sound-ID errors cannot be relabeled native', () => {
  assert.throws(() => correctNative26_2Data({...snapshot(), version: {minecraftVersion: '26.1', version: 775}}), /actual Java 26.2/);
  const states = snapshot(); (states.blocks as {defaultState: number}[])[1].defaultState++;
  assert.throws(() => correctNative26_2Data(states), /state range/);
  const missing = snapshot(); (missing.entities as unknown[]).pop();
  assert.throws(() => correctNative26_2Data(missing), /complete native/);
  const sounds = snapshot(); (sounds.sounds as {id: number}[])[10].id += 3;
  assert.throws(() => correctNative26_2Data(sounds), /sound IDs/);
});
