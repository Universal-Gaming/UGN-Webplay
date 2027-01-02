import { NATIVE_COUNTS, NativeDataError } from './native-data.js';

export interface NativeChunkSection { blockCount: number; fluidCount: number; states: Uint32Array; biomes: Uint32Array }
export interface ChunkDecodeOptions { biomeRegistrySize: number }
class Reader {
  readonly view: DataView;
  offset = 0;
  constructor(readonly bytes: Uint8Array) { this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); }
  need(count: number): void { if (this.offset + count > this.bytes.length) throw new NativeDataError('The native chunk section is truncated.'); }
  byte(): number { this.need(1); return this.view.getUint8(this.offset++); }
  short(): number { this.need(2); const value = this.view.getUint16(this.offset); this.offset += 2; return value; }
  varint(): number {
    let value = 0;
    for (let index = 0; index < 5; index++) {
      const byte = this.byte();
      if (index === 4 && (byte & 0xf8)) throw new NativeDataError('The native palette identifier exceeds its integer limit.');
      value |= (byte & 127) << (index * 7);
      if (!(byte & 128)) return value >>> 0;
    }
    throw new NativeDataError('The native palette identifier is malformed.');
  }
  long(): bigint { this.need(8); const value = this.view.getBigUint64(this.offset); this.offset += 8; return value; }
}
function palette(reader: Reader, count: number, minimumBits: number, maximumIndirectBits: number, registrySize: number): Uint32Array {
  const bits = reader.byte();
  const values = new Uint32Array(count);
  if (bits === 0) {
    const id = reader.varint();
    if (id >= registrySize) throw new NativeDataError('The native palette references an unknown registry identifier.');
    return values.fill(id);
  }
  const indirect = bits >= minimumBits && bits <= maximumIndirectBits;
  const globalBits = Math.ceil(Math.log2(registrySize));
  if (!indirect && (bits <= maximumIndirectBits || bits !== globalBits)) throw new NativeDataError('The native chunk uses an invalid palette bit width.');
  let entries: number[] | undefined;
  if (indirect) {
    const length = reader.varint();
    if (!length || length > 2 ** bits) throw new NativeDataError('The native palette exceeds its declared bit width.');
    entries = [];
    for (let index = 0; index < length; index++) {
      const id = reader.varint();
      if (id >= registrySize) throw new NativeDataError('The native palette references an unknown registry identifier.');
      entries.push(id);
    }
  }
  const perLong = Math.floor(64 / bits);
  const words = Math.ceil(count / perLong);
  reader.need(words * 8);
  const mask = (1n << BigInt(bits)) - 1n;
  let index = 0;
  for (let word = 0; word < words; word++) {
    const packed = reader.long();
    for (let slot = 0; slot < perLong && index < count; slot++, index++) {
      const encoded = Number((packed >> BigInt(slot * bits)) & mask);
      const id = entries ? entries[encoded] : encoded;
      if (id === undefined || id >= registrySize) throw new NativeDataError('The native chunk contains an invalid palette reference.');
      values[index] = id;
    }
  }
  return values;
}

/** Native 26.2 section framing: non-air u16, fluid u16, then unprefixed packed palettes. */
export function decodeNativeChunkSections(bytes: Uint8Array, sectionCount: number, options: ChunkDecodeOptions): NativeChunkSection[] {
  if (!Number.isSafeInteger(sectionCount) || sectionCount < 1 || sectionCount > 256 || bytes.length > 8 * 1024 * 1024
    || !Number.isSafeInteger(options.biomeRegistrySize) || options.biomeRegistrySize < 1 || options.biomeRegistrySize > 65536) throw new NativeDataError('The native chunk decode budget or synchronized biome registry is invalid.');
  const reader = new Reader(bytes);
  const sections: NativeChunkSection[] = [];
  for (let index = 0; index < sectionCount; index++) {
    const blockCount = reader.short(), fluidCount = reader.short();
    if (blockCount > 4096 || fluidCount > 4096) throw new NativeDataError('A native chunk section has invalid block or fluid counts.');
    const states = palette(reader, 4096, 4, 8, NATIVE_COUNTS.blockStates);
    const biomes = palette(reader, 64, 1, 3, options.biomeRegistrySize);
    sections.push({blockCount, fluidCount, states, biomes});
  }
  if (reader.offset !== bytes.length) throw new NativeDataError('The native chunk has unexpected trailing section data.');
  return sections;
}
