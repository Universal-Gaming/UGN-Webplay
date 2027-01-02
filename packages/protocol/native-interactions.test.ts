import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeNativeInteractionBody, nativeAttack, nativeInteract, NativeInteractionError,
  toComplexityInteractionPacket, toPrismarineInteractionPacket } from './native-interactions.js';

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');
const zero = { x: 0, y: 0, z: 0 };

test('native26.2 attack bodies match the official Java packet codec, including signed VarInt IDs', () => {
  // Generated using ServerboundAttackPacket.STREAM_CODEC from official26.2 server
  // sha1 823e2250d24b3ddac457a60c92a6a941943fcd6a, Java25. IDs from packets.json.
  assert.equal(hex(encodeNativeInteractionBody(nativeAttack(1))), '0101');
  assert.equal(hex(encodeNativeInteractionBody(nativeAttack(300))), '01ac02');
  assert.equal(hex(encodeNativeInteractionBody(nativeAttack(-1))), '01ffffffff0f');
});

test('native26.2 interaction bodies match official main/off-hand, LP-vector and secondary-action fixtures', () => {
  assert.equal(hex(encodeNativeInteractionBody(nativeInteract({entityId: 300, hand: 0, location: zero, usingSecondaryAction: false}))), '1aac02000000');
  assert.equal(hex(encodeNativeInteractionBody(nativeInteract({entityId: 42, hand: 1, location: {x: 0.25, y: 1.5, z: -0.75}, usingSecondaryAction: true}))), '1a2a01fa3f4fffbffa01');
  assert.equal(hex(encodeNativeInteractionBody(nativeInteract({entityId: 42, hand: 0, location: {x: 4.25, y: -8.5, z: 16}, usingSecondaryAction: false}))), '1a2a00fc87fffc78020400');
});

test('schema adapters keep attack separate and explicitly translate native field aliases', () => {
  assert.deepEqual(toComplexityInteractionPacket(nativeAttack(42)), {name: 'attack', params: {entityId: 42}});
  assert.deepEqual(toPrismarineInteractionPacket(nativeAttack(42)), {name: 'attack', params: {entityId: 42}});
  const value = nativeInteract({entityId: 42, hand: 1, location: zero, usingSecondaryAction: true});
  assert.deepEqual(toComplexityInteractionPacket(value), {name: 'use_entity', params: {target: 42, hand: 1, location: zero, usingSecondaryAction: true}});
  assert.deepEqual(toPrismarineInteractionPacket(value), {name: 'use_entity', params: {target: 42, hand: 'off_hand', location: zero, sneaking: true}});
  assert.equal(Object.hasOwn(toComplexityInteractionPacket(value).params, 'mouse'), false);
});

test('invalid entities, hands, missing native fields and malformed vectors fail before serialization', () => {
  for (const invalid of [NaN, Infinity, 1.5, 0x80000000, -0x80000001, '42']) assert.throws(() => nativeAttack(invalid as number), NativeInteractionError);
  for (const hand of [-1, 2, '0', undefined]) assert.throws(() => nativeInteract({entityId: 42, hand, location: zero, usingSecondaryAction: false} as never), NativeInteractionError);
  for (const coordinate of [NaN, Infinity, -Infinity, 17_179_869_184, undefined]) {
    assert.throws(() => nativeInteract({entityId: 42, hand: 0, location: {x: coordinate, y: 0, z: 0}, usingSecondaryAction: false} as never), NativeInteractionError);
  }
  assert.throws(() => nativeInteract({entityId: 42, hand: 0, location: zero, usingSecondaryAction: 0} as never), NativeInteractionError);
  assert.throws(() => nativeInteract({entityId: 42, mouse: 1, sneaking: false} as never), NativeInteractionError);
  assert.throws(() => encodeNativeInteractionBody({kind: 'unknown'} as never), NativeInteractionError);
});

test('interaction preparation snapshots mutable hit locations and serializer revalidates forged inputs', () => {
  const location = {x: 0.25, y: 1.5, z: -0.75};
  const value = nativeInteract({entityId: 42, hand: 1, location, usingSecondaryAction: true});
  location.x = 10;
  assert.equal(hex(encodeNativeInteractionBody(value)), '1a2a01fa3f4fffbffa01');
  assert.throws(() => { Object.defineProperty(value.location, 'x', {value: 20}); }, TypeError);
  assert.throws(() => encodeNativeInteractionBody({kind: 'attack', entityId: Infinity}), NativeInteractionError);
});
