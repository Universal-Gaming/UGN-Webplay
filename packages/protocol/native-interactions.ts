/**
 * Minecraft Java 26.2 / protocol 776 interaction packets.
 * IDs and layouts were checked against the official 26.2 server reports and
 * ServerboundAttackPacket/ServerboundInteractPacket.STREAM_CODEC. Official server
 * SHA-1: 823e2250d24b3ddac457a60c92a6a941943fcd6a.
 * Complexity schema baseline: minecraft-data-26.2@2a6a5fd9ebb0d964a73312d11beef596b7ec029b.
 * This implements two packet types; it does not certify a complete native client.
 */
export const NATIVE_INTERACTION_PROTOCOL = 776;
export const NATIVE_INTERACTION_IDS = Object.freeze({ attack: 0x01, use_entity: 0x1a });
export type NativeHand = 0 | 1;
export interface NativeInteractionLocation { readonly x: number; readonly y: number; readonly z: number }
export interface NativeAttack { readonly kind: 'attack'; readonly entityId: number }
export interface NativeInteract {
  readonly kind: 'interact'; readonly entityId: number; readonly hand: NativeHand;
  readonly location: NativeInteractionLocation; readonly usingSecondaryAction: boolean;
}
export type NativeInteraction = NativeAttack | NativeInteract;
export class NativeInteractionError extends Error {
  constructor(message: string) { super(message); this.name = 'NativeInteractionError'; }
}

function entityId(value: number): number {
  // The wire type is signed VarInt, including plugin-defined negative entity IDs.
  if (!Number.isInteger(value) || value < -0x80000000 || value > 0x7fffffff) throw new NativeInteractionError('The entity ID must be a signed 32-bit integer.');
  return value;
}
const VECTOR_MAX = 17_179_869_183;
function position(value: NativeInteractionLocation): NativeInteractionLocation {
  if (!value || typeof value !== 'object') throw new NativeInteractionError('A hit location is required for native entity interaction.');
  const { x, y, z } = value;
  for (const coordinate of [x, y, z]) {
    if (typeof coordinate !== 'number' || !Number.isFinite(coordinate) || Math.abs(coordinate) > VECTOR_MAX) throw new NativeInteractionError('The hit location is outside the finite native vector range.');
  }
  return Object.freeze({ x, y, z });
}

export function nativeAttack(targetEntityId: number): NativeAttack {
  return Object.freeze({ kind: 'attack', entityId: entityId(targetEntityId) });
}

export function nativeInteract(input: Omit<NativeInteract, 'kind'>): NativeInteract {
  if (!input || typeof input !== 'object') throw new NativeInteractionError('An entity interaction is required.');
  if (input.hand !== 0 && input.hand !== 1) throw new NativeInteractionError('The interaction hand must be main hand (0) or off hand (1).');
  if (typeof input.usingSecondaryAction !== 'boolean') throw new NativeInteractionError('The secondary action flag must be explicit.');
  return Object.freeze({ kind: 'interact', entityId: entityId(input.entityId), hand: input.hand,
    location: position(input.location), usingSecondaryAction: input.usingSecondaryAction });
}

function normalized(interaction: NativeInteraction): NativeInteraction {
  if (!interaction || typeof interaction !== 'object') throw new NativeInteractionError('A native interaction is required.');
  if (interaction.kind === 'attack') return nativeAttack(interaction.entityId);
  if (interaction.kind === 'interact') return nativeInteract(interaction);
  throw new NativeInteractionError('The native interaction kind is unsupported.');
}

export type ComplexityInteractionPacket =
  | { readonly name: 'attack'; readonly params: { readonly entityId: number } }
  | { readonly name: 'use_entity'; readonly params: {
    readonly target: number; readonly hand: NativeHand; readonly location: NativeInteractionLocation; readonly usingSecondaryAction: boolean;
  } };

/** Explicit adapter for the pinned Complexity26.2 data schema; never emits the old mouse union. */
export function toComplexityInteractionPacket(interaction: NativeInteraction): ComplexityInteractionPacket {
  const value = normalized(interaction);
  return value.kind === 'attack'
    ? { name: 'attack', params: Object.freeze({ entityId: value.entityId }) }
    : { name: 'use_entity', params: Object.freeze({ target: value.entityId, hand: value.hand,
      location: value.location, usingSecondaryAction: value.usingSecondaryAction }) };
}

export type PrismarineInteractionPacket =
  | { readonly name: 'attack'; readonly params: { readonly entityId: number } }
  | { readonly name: 'use_entity'; readonly params: {
    readonly target: number; readonly hand: 'main_hand' | 'off_hand'; readonly location: NativeInteractionLocation; readonly sneaking: boolean;
  } };

/** PR1344 uses different JavaScript field aliases for the same native wire fields. */
export function toPrismarineInteractionPacket(interaction: NativeInteraction): PrismarineInteractionPacket {
  const value = normalized(interaction);
  return value.kind === 'attack'
    ? { name: 'attack', params: Object.freeze({ entityId: value.entityId }) }
    : { name: 'use_entity', params: Object.freeze({ target: value.entityId, hand: value.hand === 0 ? 'main_hand' : 'off_hand',
      location: value.location, sneaking: value.usingSecondaryAction }) };
}

function unsignedVarInt(value: number): Uint8Array {
  const bytes: number[] = [];
  let remaining = value >>> 0;
  do {
    let byte = remaining & 0x7f;
    remaining >>>= 7;
    if (remaining) byte |= 0x80;
    bytes.push(byte);
  } while (remaining);
  return Uint8Array.from(bytes);
}

/** Native LP-vector encoding, independently checked with official Java codec fixtures. */
function encodeLocation(location: NativeInteractionLocation): Uint8Array {
  const maximum = Math.max(Math.abs(location.x), Math.abs(location.y), Math.abs(location.z));
  if (maximum < 1 / 32766) return Uint8Array.of(0);
  const scale = Math.ceil(maximum);
  const continuation = scale > 3 ? unsignedVarInt(Math.floor(scale / 4)) : new Uint8Array();
  const marker = scale > 3 ? ((scale % 4) | 4) : scale;
  const quantize = (coordinate: number): number => Math.round((coordinate / scale * 0.5 + 0.5) * 32766);
  const packed = marker + quantize(location.x) * 8 + quantize(location.y) * 0x40000 + quantize(location.z) * 0x200000000;
  const bytes = new Uint8Array(6 + continuation.length);
  bytes[0] = packed % 256;
  bytes[1] = Math.floor(packed / 256) % 256;
  new DataView(bytes.buffer).setUint32(2, Math.floor(packed / 65536));
  bytes.set(continuation, 6);
  return bytes;
}

/**
 * A native packet body including packet ID. The connection codec must add framing,
 * negotiated compression and encryption exactly once; this function does none of those.
 */
export function encodeNativeInteractionBody(interaction: NativeInteraction): Uint8Array {
  const value = normalized(interaction);
  const fields = value.kind === 'attack'
    ? [unsignedVarInt(NATIVE_INTERACTION_IDS.attack), unsignedVarInt(value.entityId)]
    : [unsignedVarInt(NATIVE_INTERACTION_IDS.use_entity), unsignedVarInt(value.entityId), Uint8Array.of(value.hand),
      encodeLocation(value.location), Uint8Array.of(value.usingSecondaryAction ? 1 : 0)];
  const bytes = new Uint8Array(fields.reduce((total, field) => total + field.length, 0));
  let offset = 0;
  for (const field of fields) { bytes.set(field, offset); offset += field.length; }
  return bytes;
}
