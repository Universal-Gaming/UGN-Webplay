import { inflateSync } from 'node:zlib';

export class TransportError extends Error {
  constructor(readonly code: string) { super(code); }
}
export function varInt(value: number): Buffer {
  if (!Number.isInteger(value) || value < -2147483648 || value > 2147483647) throw new TransportError('INVALID_VARINT');
  let remaining = value >>> 0;
  const output: number[] = [];
  do { let byte = remaining & 127; remaining >>>= 7; if (remaining) byte |= 128; output.push(byte); } while (remaining);
  return Buffer.from(output);
}
export function readVarInt(bytes: Uint8Array, offset = 0): {value: number; bytes: number} | undefined {
  let result = 0;
  for (let index = 0; index < 5; index++) {
    const byte = bytes[offset + index];
    if (byte === undefined) return undefined;
    if (index === 4 && (byte & 240)) throw new TransportError('INVALID_VARINT');
    result |= (byte & 127) << (index * 7);
    if (!(byte & 128)) return {value: result | 0, bytes: index + 1};
  }
  throw new TransportError('INVALID_VARINT');
}
export class Reader {
  offset = 0;
  constructor(readonly data: Buffer) {}
  int(): number { const result = readVarInt(this.data, this.offset); if (!result) throw new TransportError('TRUNCATED_PACKET'); this.offset += result.bytes; return result.value; }
  take(length: number): Buffer { if (!Number.isSafeInteger(length) || length < 0 || this.offset + length > this.data.length) throw new TransportError('TRUNCATED_PACKET'); const result = this.data.subarray(this.offset, this.offset + length); this.offset += length; return result; }
  string(maxCharacters = 32767): string {
    const length = this.int(); if (length < 0 || length > maxCharacters * 4) throw new TransportError('INVALID_STRING');
    let value: string; try { value = new TextDecoder('utf-8', {fatal: true}).decode(this.take(length)); } catch { throw new TransportError('INVALID_STRING'); }
    if (value.length > maxCharacters || value.includes('\0')) throw new TransportError('INVALID_STRING'); return value;
  }
  array(maxBytes: number): Buffer { const length = this.int(); if (length < 0 || length > maxBytes) throw new TransportError('INVALID_ARRAY'); return this.take(length); }
  end(): void { if (this.offset !== this.data.length) throw new TransportError('TRAILING_PACKET_DATA'); }
}
export function string(value: string): Buffer { const encoded = Buffer.from(value, 'utf8'); return Buffer.concat([varInt(encoded.length), encoded]); }
export function byteArray(value: Buffer): Buffer { return Buffer.concat([varInt(value.length), value]); }
export function frame(id: number, ...parts: Buffer[]): Buffer { const body = Buffer.concat([varInt(id), ...parts]); return Buffer.concat([varInt(body.length), body]); }
export class FrameDecoder {
  private pending: Buffer = Buffer.alloc(0);
  constructor(readonly maxBytes = 2097151) {}
  push(chunk: Buffer): Buffer[] {
    if (this.pending.length + chunk.length > this.maxBytes * 2 + 8) throw new TransportError('BUFFER_LIMIT');
    this.pending = this.pending.length ? Buffer.concat([this.pending, chunk]) : chunk;
    const frames: Buffer[] = [];
    for (;;) {
      const length = readVarInt(this.pending);
      if (!length) { if (this.pending.length > 3) throw new TransportError('FRAME_LIMIT'); break; }
      if (length.bytes > 3 || length.value < 1 || length.value > this.maxBytes) throw new TransportError('FRAME_LIMIT');
      const total = length.bytes + length.value;
      if (this.pending.length < total) break;
      frames.push(this.pending.subarray(0, total)); this.pending = this.pending.subarray(total);
    }
    return frames;
  }
  clear(): void { this.pending = Buffer.alloc(0); }
}
export function packet(encoded: Buffer, compression: number | null, maxExpandedBytes = 8388608): {id: number; reader: Reader} {
  const outer = new Reader(encoded); const length = outer.int(); if (length !== encoded.length - outer.offset) throw new TransportError('FRAME_LENGTH');
  let body = outer.take(length);
  if (compression !== null) {
    const compressed = new Reader(body); const declared = compressed.int();
    if (declared < 0 || declared > maxExpandedBytes) throw new TransportError('COMPRESSION_LIMIT');
    const source = compressed.take(body.length - compressed.offset);
    if (declared === 0) { if (source.length >= compression) throw new TransportError('COMPRESSION_THRESHOLD'); body = source; }
    else {
      if (declared < compression) throw new TransportError('COMPRESSION_THRESHOLD');
      try { body = inflateSync(source, {maxOutputLength: maxExpandedBytes}); } catch { throw new TransportError('COMPRESSION_INVALID'); }
      if (body.length !== declared) throw new TransportError('COMPRESSION_LENGTH');
    }
  }
  if (body.length > maxExpandedBytes) throw new TransportError('COMPRESSION_LIMIT');
  const reader = new Reader(body); return {id: reader.int(), reader};
}
