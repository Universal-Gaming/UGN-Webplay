import facts from './data/java26.2.json' with {type: 'json'};

export const NATIVE_JAVA = Object.freeze({version: '26.2', protocol: 776, dataVersion: 4903} as const);
export type NativeRegistry = 'attribute' | 'block' | 'item' | 'entity_type' | 'particle_type' | 'sound_event' | 'data_component_type';
const registries = facts.registries as Record<NativeRegistry, Record<string, number>>;
const blockRanges = facts.blockStateRanges as unknown as Record<string, readonly [number, number, number]>;
for (const registry of Object.values(registries)) Object.freeze(registry);
export const NATIVE_COUNTS = Object.freeze({...facts.counts});
export class NativeDataError extends Error {
  constructor(message: string) { super(message); this.name = 'NativeDataError'; }
}
type Row = Record<string, unknown>;
function object(value: unknown): Row {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new NativeDataError('The native data schema has an unexpected object shape.');
  return value as Row;
}
function rows(value: unknown): Row[] {
  if (!Array.isArray(value)) throw new NativeDataError('The native registry is not an array.');
  return value.map(object);
}
function resource(value: unknown): string {
  if (typeof value !== 'string') throw new NativeDataError('A native registry identifier is missing.');
  return value.includes(':') ? value : `minecraft:${value}`;
}
export function nativeRegistry(name: NativeRegistry): Readonly<Record<string, number>> { return registries[name]; }
export function nativePacketId(state: string, direction: 'clientbound' | 'serverbound', name: string): number | undefined {
  const tables = facts.packets as Record<string, Partial<Record<typeof direction, Record<string, number>>>>;
  return tables[state]?.[direction]?.[resource(name)];
}
function field(container: unknown, name: string): Row {
  if (!Array.isArray(container) || container[0] !== 'container' || !Array.isArray(container[1])) throw new NativeDataError('The native packet container schema is not recognized.');
  const found = container[1].find((value: unknown) => value && typeof value === 'object' && !Array.isArray(value) && (value as Row).name === name);
  if (!found) throw new NativeDataError('A required native packet field is missing.');
  return object(found);
}

/** Exact attribute IDs and canonical resource names, derived from the official 26.2 registry dump. */
export function correctNativeAttributeMapper(protocol: unknown): Row {
  const result = structuredClone(object(protocol));
  const packets = object(object(object(result.play).toClient).types);
  const properties = field(packets.packet_entity_update_attributes, 'properties');
  if (!Array.isArray(properties.type) || properties.type[0] !== 'array') throw new NativeDataError('The native attributes array schema is not recognized.');
  const key = field(object(properties.type[1]).type, 'key');
  if (!Array.isArray(key.type) || key.type[0] !== 'mapper' || object(key.type[1]).type !== 'varint') throw new NativeDataError('The native attribute identifier codec is not recognized.');
  key.type = ['mapper', {...object(key.type[1]), mappings: Object.fromEntries(Object.entries(registries.attribute).map(([name, id]) => [String(id), name]))}];
  return result;
}

function validateRegistry(entries: Row[], name: NativeRegistry): void {
  const expected = registries[name];
  if (entries.length !== Object.keys(expected).length) throw new NativeDataError(`The ${name} registry does not contain the complete native 26.2 identifiers.`);
  const seen = new Set<string>();
  for (const row of entries) {
    const key = resource(row.name);
    if (seen.has(key) || !Object.hasOwn(expected, key) || row.id !== expected[key]) throw new NativeDataError(`The ${name} registry does not match the official native 26.2 IDs.`);
    seen.add(key);
  }
}
export interface NativeDataFiles {
  version: unknown; protocol: unknown; blocks: unknown; items: unknown; entities: unknown;
  particles: unknown; sounds: unknown; attributes: unknown;
}

/**
 * Correct the reviewed native dataset without relabeling an older release. Native block,
 * item, entity, particle and state IDs must already match the independent official facts.
 */
export function correctNative26_2Data(files: NativeDataFiles): {protocol: Row; sounds: Row[]; evidence: {version: '26.2'; protocol: 776; soundOffsetCorrected: number; attributeCount: number}} {
  const version = object(files.version);
  if (version.minecraftVersion !== NATIVE_JAVA.version || version.version !== NATIVE_JAVA.protocol) throw new NativeDataError('Only the actual Java 26.2 protocol 776 dataset can be corrected.');
  const blocks = rows(files.blocks);
  validateRegistry(blocks, 'block'); validateRegistry(rows(files.items), 'item');
  validateRegistry(rows(files.entities), 'entity_type'); validateRegistry(rows(files.particles), 'particle_type');
  for (const block of blocks) {
    const range = blockRanges[resource(block.name)];
    if (!range || block.minStateId !== range[0] || block.maxStateId !== range[1] || block.defaultState !== range[2]) throw new NativeDataError('A block state range does not match the official native 26.2 states.');
  }
  const attributes = rows(files.attributes);
  const names = new Set(attributes.map(row => resource(row.resource)));
  if (names.size !== NATIVE_COUNTS.attribute || attributes.length !== names.size || Object.keys(registries.attribute).some(key => !names.has(key))) throw new NativeDataError('The native 26.2 attribute registry is incomplete.');
  const sounds = rows(files.sounds);
  if (sounds.length !== NATIVE_COUNTS.sound_event) throw new NativeDataError('The native 26.2 sound registry is incomplete.');
  const soundNames = new Set<string>();
  const offsets = new Set<number>();
  for (const sound of sounds) {
    const key = resource(sound.name);
    if (soundNames.has(key) || !Object.hasOwn(registries.sound_event, key) || !Number.isSafeInteger(sound.id)) throw new NativeDataError('The native sound registry has invalid identifiers.');
    soundNames.add(key); offsets.add(Number(sound.id) - registries.sound_event[key]);
  }
  const offset = [...offsets][0];
  if (offsets.size !== 1 || ![0, 1].includes(offset)) throw new NativeDataError('The sound IDs are neither native zero-based IDs nor the reviewed one-based source defect.');
  return {protocol: correctNativeAttributeMapper(files.protocol), sounds: sounds.map(row => ({...row, id: registries.sound_event[resource(row.name)]})),
    evidence: {version: '26.2', protocol: 776, soundOffsetCorrected: offset, attributeCount: NATIVE_COUNTS.attribute}};
}
