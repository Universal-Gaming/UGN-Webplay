import { Inflate, Unzlib } from 'fflate';

export class PackError extends Error {
  constructor(public readonly code: string, message: string) { super(message); this.name = 'PackError'; }
}
export interface PackHash { algorithm: 'SHA-1' | 'SHA-256'; hex: string }
export interface PackOffer { id: string; url: string; hash: PackHash; required: boolean; name?: string }
export interface DownloadProgress { downloaded: number; total: number | null }
export interface PackLimits {
  compressedBytes: number; expandedBytes: number; entryBytes: number; entries: number;
  compressionRatio: number; jsonBytes: number; imageDimension: number; imagePixels: number; audioBytes: number;
}
export const DEFAULT_PACK_LIMITS: Readonly<PackLimits> = Object.freeze({
  compressedBytes: 256 * 1024 * 1024, expandedBytes: 512 * 1024 * 1024,
  entryBytes: 64 * 1024 * 1024, entries: 20_000, compressionRatio: 200,
  jsonBytes: 4 * 1024 * 1024, imageDimension: 8192, imagePixels: 32 * 1024 * 1024, audioBytes: 32 * 1024 * 1024,
});
export interface DownloadPolicy { approvedHosts: readonly string[]; timeoutMs?: number; maxRedirects?: number; limits?: Partial<PackLimits> }
export type PackVersion = readonly [major: number, minor: number];
export interface PackFormatRange { readonly min: PackVersion; readonly max: PackVersion }
export interface ValidatedPack {
  files: ReadonlyMap<string, Uint8Array>;
  /** format preserves pack_format (or the modern minimum major); range governs compatibility. */
  metadata: Readonly<{ format: number; range?: PackFormatRange; description: unknown }>;
  expandedBytes: number;
  /** Logical RGBA residency of every validated PNG, including unused textures. */
  decodedImageBytes: number;
}
export interface AppliedPack extends ValidatedPack { offer: Readonly<PackOffer> }
export interface RendererAdapter {
  /** Formats must be backed by actual renderer tests, never copied from an offer. */
  supportedPackFormats: readonly number[];
  /** Resolve only after the renderer has really applied the complete ordered stack. */
  apply: (stack: readonly AppliedPack[], signal?: AbortSignal) => Promise<void>;
}
export type ArchiveValidator = (bytes: Uint8Array, options: { limits?: Partial<PackLimits>; signal?: AbortSignal }) => Promise<ValidatedPack>;
type Awaitable<T> = T | Promise<T>;
/** Implementations contain only compressed resource assets, never authentication or profile information. */
export interface PackCache {
  get(hash: PackHash): Awaitable<Uint8Array | undefined>;
  put(hash: PackHash, bytes: Uint8Array): Awaitable<boolean | void>;
  delete(hash: PackHash): Awaitable<void>;
  clear(): Awaitable<void>;
  getSizeBytes(): Awaitable<number>;
}

function limits(overrides: Partial<PackLimits> = {}): PackLimits {
  const value = { ...DEFAULT_PACK_LIMITS, ...overrides };
  for (const entry of Object.values(value)) if (!Number.isSafeInteger(entry) || entry <= 0) throw new PackError('CONFIGURATION', 'Resource pack limits must be positive integers.');
  return value;
}
function cancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw new PackError('CANCELLED', 'Resource pack preparation was cancelled.');
}
const maximumPackComponent = 0x7fffffff;
function packInteger(value: unknown, minimum = 1): value is number {
  return Number.isInteger(value) && Number(value) >= minimum && Number(value) <= maximumPackComponent;
}
function packVersion(value: unknown, upper: boolean): PackVersion {
  const values: unknown[] = Array.isArray(value) ? value : [value];
  if (values.length < 1 || values.length > 2 || !packInteger(values[0]) || (values.length === 2 && !packInteger(values[1], 0))) throw new PackError('METADATA', 'The resource pack has an invalid format version.');
  return Object.freeze([values[0], values.length === 2 ? Number(values[1]) : upper ? maximumPackComponent : 0]);
}
function comparePackVersions(first: PackVersion, second: PackVersion): number {
  return first[0] - second[0] || first[1] - second[1];
}
function legacyPackRange(value: unknown): PackFormatRange {
  let min: unknown, max: unknown;
  if (Array.isArray(value)) {
    if (value.length !== 2) throw new PackError('METADATA', 'The legacy resource pack format range is invalid.');
    [min, max] = value;
  } else if (value && typeof value === 'object') {
    const range = value as Record<string, unknown>;
    min = range.min_inclusive; max = range.max_inclusive;
  } else min = max = value;
  if (!packInteger(min) || !packInteger(max) || min > max) throw new PackError('METADATA', 'The legacy resource pack format range is invalid.');
  return Object.freeze({ min: Object.freeze([min, 0]) as PackVersion, max: Object.freeze([max, maximumPackComponent]) as PackVersion });
}
/** Official 25w31a/1.21.9 metadata semantics, retained by Java26.2 resource format88.0. */
function packMetadata(value: unknown): ValidatedPack['metadata'] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new PackError('METADATA', 'The resource pack is missing valid root pack.mcmeta metadata.');
  const pack = value as Record<string, unknown>;
  if (!Object.hasOwn(pack, 'description') || (Object.hasOwn(pack, 'pack_format') && !packInteger(pack.pack_format))) throw new PackError('METADATA', 'The resource pack is missing valid root pack.mcmeta metadata.');
  const modern = Object.hasOwn(pack, 'min_format') || Object.hasOwn(pack, 'max_format');
  let range: PackFormatRange;
  if (modern) {
    if (!Object.hasOwn(pack, 'min_format') || !Object.hasOwn(pack, 'max_format')) throw new PackError('METADATA', 'Modern resource packs must declare both format bounds.');
    range = Object.freeze({ min: packVersion(pack.min_format, false), max: packVersion(pack.max_format, true) });
    if (comparePackVersions(range.min, range.max) > 0) throw new PackError('METADATA', 'The resource pack format range is reversed.');
    if (range.min[0] < 65) {
      if (!packInteger(pack.pack_format) || !Object.hasOwn(pack, 'supported_formats')) throw new PackError('METADATA', 'A pack supporting legacy formats must preserve its legacy metadata.');
      const legacy = legacyPackRange(pack.supported_formats);
      if (legacy.min[0] !== range.min[0] || legacy.max[0] !== range.max[0]) throw new PackError('METADATA', 'Legacy and modern resource pack ranges disagree.');
    } else if (Object.hasOwn(pack, 'supported_formats')) throw new PackError('METADATA', 'Modern-only resource packs cannot declare supported_formats.');
  } else {
    if (!packInteger(pack.pack_format) || pack.pack_format >= 65) throw new PackError('METADATA', 'Modern resource packs must declare both format bounds.');
    range = legacyPackRange(Object.hasOwn(pack, 'supported_formats') ? pack.supported_formats : pack.pack_format);
    if (range.max[0] >= 65) throw new PackError('METADATA', 'A resource pack declaring modern support must provide modern format bounds.');
  }
  if (packInteger(pack.pack_format) && (pack.pack_format < range.min[0] || pack.pack_format > range.max[0])) throw new PackError('METADATA', 'The resource pack format is outside its declared range.');
  return Object.freeze({ format: packInteger(pack.pack_format) ? pack.pack_format : range.min[0], range, description: pack.description });
}
/** Numeric renderer declarations represent the actually tested major.0 version. */
export function supportsPackFormat(metadata: ValidatedPack['metadata'], format: number): boolean {
  if (!packInteger(format)) return false;
  if (!metadata.range) return metadata.format === format;
  const version: PackVersion = [format, 0];
  return comparePackVersions(metadata.range.min, version) <= 0 && comparePackVersions(version, metadata.range.max) <= 0;
}
function validHash(hash: PackHash): void {
  const length = hash.algorithm === 'SHA-1' ? 40 : hash.algorithm === 'SHA-256' ? 64 : 0;
  if (!length || !new RegExp(`^[a-fA-F0-9]{${length}}$`).test(hash.hex)) throw new PackError('HASH', 'The server did not provide a valid supported resource pack hash.');
}
export function validatePackUrl(input: string, approvedHosts: readonly string[]): URL {
  let url: URL;
  try { url = new URL(input); } catch { throw new PackError('URL', 'The resource pack URL is invalid.'); }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || (url.port && url.port !== '443')
    || !host.includes('.') || host.startsWith('[') || /^[\d.]+$/.test(host)
    || host.endsWith('.') || /(?:^|\.)(?:localhost|local|internal|home|test|invalid)$/.test(host)
    || !approvedHosts.some((approved) => approved.toLowerCase() === host)) {
    throw new PackError('HOST_POLICY', 'This resource pack host has not been approved.');
  }
  return url;
}
export async function verifyPackHash(bytes: Uint8Array, hash: PackHash): Promise<void> {
  validHash(hash);
  const digest = new Uint8Array(await crypto.subtle.digest(hash.algorithm, bytes.slice().buffer));
  const expected = hash.hex.toLowerCase();
  const actual = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
  if (actual !== expected) throw new PackError('HASH_MISMATCH', 'The downloaded resource pack does not match the server hash.');
}

/** Browser-side retrieval only. No cookies, authorization headers, referrer, or proxy destination input. */
export async function downloadPack(
  offer: PackOffer, policy: DownloadPolicy,
  options: { signal?: AbortSignal; onProgress?: (progress: DownloadProgress) => void; fetch?: typeof fetch } = {},
): Promise<Uint8Array> {
  validHash(offer.hash);
  const budget = limits(policy.limits);
  const timeoutMs = policy.timeoutMs ?? 60_000;
  const redirectLimit = policy.maxRedirects ?? 3;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300_000 || !Number.isInteger(redirectLimit) || redirectLimit < 0 || redirectLimit > 5) {
    throw new PackError('CONFIGURATION', 'The resource pack timeout or redirect limit is invalid.');
  }
  cancelled(options.signal);
  const controller = new AbortController();
  let timeout = false;
  const abort = (): void => controller.abort();
  options.signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => { timeout = true; controller.abort(); }, timeoutMs);
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let response: Response | undefined;
  try {
    let url = validatePackUrl(offer.url, policy.approvedHosts);
    for (let redirect = 0; redirect <= redirectLimit; redirect++) {
      response = await (options.fetch ?? fetch)(url.href, {
        credentials: 'omit', redirect: 'manual', referrerPolicy: 'no-referrer', cache: 'no-store', signal: controller.signal,
        headers: { Accept: 'application/zip, application/octet-stream' },
      });
      if (response.type === 'opaqueredirect') throw new PackError('REDIRECT', 'The browser cannot safely inspect this resource pack redirect. Use an approved direct download URL.');
      if (![301, 302, 303, 307, 308].includes(response.status)) break;
      await response.body?.cancel();
      const location = response.headers.get('location');
      if (!location || redirect === redirectLimit) throw new PackError('REDIRECT', 'The resource pack exceeded its safe redirect limit.');
      url = validatePackUrl(new URL(location, url).href, policy.approvedHosts);
    }
    if (!response?.ok || !response.body) throw new PackError('DOWNLOAD', 'The resource pack download is unavailable.');
    const length = response.headers.get('content-length');
    if (length !== null && !/^\d+$/.test(length)) throw new PackError('SIZE', 'The resource pack has an invalid declared size.');
    const total = length === null ? null : Number(length);
    if (total !== null && (!Number.isSafeInteger(total) || total > budget.compressedBytes)) throw new PackError('SIZE', 'The resource pack exceeds the download size budget.');
    reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let downloaded = 0;
    options.onProgress?.({ downloaded, total });
    while (true) {
      cancelled(options.signal);
      const chunk = await reader.read();
      if (chunk.done) break;
      downloaded += chunk.value.byteLength;
      if (downloaded > budget.compressedBytes || (total !== null && downloaded > total)) throw new PackError('SIZE', 'The resource pack exceeded its download size limit.');
      chunks.push(chunk.value);
      options.onProgress?.({ downloaded, total });
    }
    if (total !== null && downloaded !== total) throw new PackError('SIZE', 'The resource pack download was truncated.');
    const bytes = new Uint8Array(downloaded);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    await verifyPackHash(bytes, offer.hash);
    cancelled(options.signal);
    return bytes;
  } catch (error) {
    if (timeout) throw new PackError('TIMEOUT', 'The resource pack download timed out.');
    if (options.signal?.aborted) throw new PackError('CANCELLED', 'Resource pack preparation was cancelled.');
    if (error instanceof PackError) throw error;
    throw new PackError('DOWNLOAD', 'The resource pack could not be downloaded. Check its host and browser CORS policy.');
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', abort);
    try { if (reader) await reader.cancel(); else await response?.body?.cancel(); } catch { /* Already closed or failed. */ }
    reader?.releaseLock();
  }
}

interface ZipEntry { name: string; method: number; compressed: number; expanded: number; crc: number; start: number; directory: boolean }
const utf8 = new TextDecoder('utf-8', { fatal: true });
function pathName(bytes: Uint8Array, flags: number): string {
  if (!(flags & 0x800) && bytes.some((byte) => byte > 127)) throw new PackError('ZIP_PATH', 'Resource pack paths must use UTF-8.');
  let name: string;
  try { name = utf8.decode(bytes); } catch { throw new PackError('ZIP_PATH', 'The resource pack contains an invalid path.'); }
  if (!name || name.length > 1024 || name !== name.normalize('NFC') || name.startsWith('/') || /[\\:\u202a-\u202e\u2066-\u2069]/u.test(name)
    || Array.from(name).some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) throw new PackError('ZIP_PATH', 'The resource pack contains an unsafe archive path.');
  const segments = name.replace(/\/$/, '').split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) throw new PackError('ZIP_PATH', 'The resource pack contains an unsafe archive path.');
  if (/\.(?:[cm]?js|html?|svg|wasm|exe|dll|bat|cmd|ps1|sh|jar|class)$/i.test(name)) throw new PackError('EXECUTABLE', 'Executable files are not accepted in resource packs.');
  return name;
}

function zipDirectory(bytes: Uint8Array, budget: PackLimits): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at: number): number => view.getUint16(at, true);
  const u32 = (at: number): number => view.getUint32(at, true);
  if (bytes.length > budget.compressedBytes || bytes.length < 22) throw new PackError('ZIP', 'The resource pack is not a valid bounded ZIP archive.');
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 65_557); at--) {
    if (u32(at) === 0x06054b50 && at + 22 + u16(at + 20) === bytes.length) { end = at; break; }
  }
  if (end < 0 || u16(end + 4) || u16(end + 6) || u16(end + 8) !== u16(end + 10)) throw new PackError('ZIP', 'Split or malformed ZIP archives are not supported.');
  const count = u16(end + 10);
  const directoryBytes = u32(end + 12);
  const directoryStart = u32(end + 16);
  if (!count || count === 65535 || count > budget.entries || directoryStart + directoryBytes !== end) throw new PackError('ZIP_LIMIT', 'The resource pack archive directory exceeds its limits.');
  const entries: ZipEntry[] = [];
  const paths = new Set<string>();
  const spans: { start: number; end: number }[] = [];
  let at = directoryStart;
  let expandedTotal = 0;
  for (let index = 0; index < count; index++) {
    if (at + 46 > end || u32(at) !== 0x02014b50) throw new PackError('ZIP', 'The resource pack archive directory is corrupt.');
    const flags = u16(at + 8), method = u16(at + 10), crc = u32(at + 16);
    const compressed = u32(at + 20), expanded = u32(at + 24);
    const nameBytes = u16(at + 28), extraBytes = u16(at + 30), commentBytes = u16(at + 32);
    const local = u32(at + 42);
    if (at + 46 + nameBytes + extraBytes + commentBytes > end || u16(at + 34) || (flags & 0x41) || ![0, 8].includes(method)) throw new PackError('ZIP', 'Encrypted or unsupported resource pack archives are not accepted.');
    const name = pathName(bytes.subarray(at + 46, at + 46 + nameBytes), flags);
    if (paths.has(name.toLowerCase())) throw new PackError('ZIP_DUPLICATE', 'The resource pack contains duplicate archive paths.');
    paths.add(name.toLowerCase());
    const mode = (u32(at + 38) >>> 16) & 0xf000;
    if (mode && mode !== 0x8000 && mode !== 0x4000) throw new PackError('ZIP_LINK', 'Archive links and special files are not accepted.');
    const directory = name.endsWith('/');
    expandedTotal += expanded;
    if (expanded === 0xffffffff || compressed === 0xffffffff || expanded > budget.entryBytes || expandedTotal > budget.expandedBytes
      || (directory && (expanded || compressed)) || (expanded && (!compressed || expanded / compressed > budget.compressionRatio))) throw new PackError('ZIP_LIMIT', 'The resource pack exceeds decompression limits.');
    if (local + 30 > directoryStart || u32(local) !== 0x04034b50 || u16(local + 6) !== flags || u16(local + 8) !== method) throw new PackError('ZIP', 'The resource pack has inconsistent local archive headers.');
    const localNameBytes = u16(local + 26), localExtraBytes = u16(local + 28);
    const start = local + 30 + localNameBytes + localExtraBytes;
    if (start + compressed > directoryStart || pathName(bytes.subarray(local + 30, local + 30 + localNameBytes), flags) !== name) throw new PackError('ZIP', 'The resource pack contains invalid archive offsets.');
    if (!(flags & 8) && (u32(local + 14) !== crc || u32(local + 18) !== compressed || u32(local + 22) !== expanded)) throw new PackError('ZIP', 'The resource pack has inconsistent archive sizes.');
    spans.push({ start: local, end: start + compressed });
    entries.push({ name, method, crc, compressed, expanded, start, directory });
    at += 46 + nameBytes + extraBytes + commentBytes;
  }
  if (at !== end) throw new PackError('ZIP', 'The resource pack has unexpected archive directory data.');
  spans.sort((first, second) => first.start - second.start);
  for (let index = 1; index < spans.length; index++) if (spans[index]!.start < spans[index - 1]!.end) throw new PackError('ZIP', 'The resource pack archive entries overlap.');
  return entries;
}

const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  return value >>> 0;
});
function crcUpdate(crc: number, bytes: Uint8Array): number {
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255]!;
  return crc;
}
function checkJson(bytes: Uint8Array, budget: PackLimits): unknown {
  if (bytes.length > budget.jsonBytes) throw new PackError('JSON_LIMIT', 'A resource pack JSON file exceeds the parsing budget.');
  let value: unknown;
  try { value = JSON.parse(utf8.decode(bytes)); } catch { throw new PackError('JSON', 'The resource pack contains malformed JSON.'); }
  let visited = 0;
  const queue: { value: unknown; depth: number }[] = [{ value, depth: 0 }];
  while (queue.length) {
    const current = queue.pop()!;
    if (++visited > 250_000 || current.depth > 64) throw new PackError('JSON_LIMIT', 'A resource pack JSON file is too complex.');
    if (current.value && typeof current.value === 'object') {
      for (const [key, child] of Object.entries(current.value)) {
        if (key === '__proto__') throw new PackError('JSON', 'Unsafe resource pack JSON keys are not accepted.');
        queue.push({ value: child, depth: current.depth + 1 });
      }
    }
  }
  return value;
}
function validatePng(bytes: Uint8Array, budget: PackLimits): void {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 33 || signature.some((byte, index) => bytes[index] !== byte)) throw new PackError('IMAGE', 'The resource pack contains an invalid PNG texture.');
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (data.getUint32(8) !== 13 || data.getUint32(12) !== 0x49484452) throw new PackError('IMAGE', 'The resource pack contains an invalid PNG header.');
  const width = data.getUint32(16), height = data.getUint32(20);
  if (!width || !height || width > budget.imageDimension || height > budget.imageDimension || width * height > budget.imagePixels) throw new PackError('IMAGE_LIMIT', 'A resource pack texture exceeds the image memory budget.');
  const depth = bytes[24]!, color = bytes[25]!, interlace = bytes[28]!;
  const channels: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const allowedDepths: Record<number, readonly number[]> = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
  if (!allowedDepths[color]?.includes(depth) || bytes[26] || bytes[27] || interlace > 1) throw new PackError('IMAGE', 'The resource pack contains an unsupported PNG encoding.');
  const rows: number[] = [];
  const passes = interlace ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] : [[0, 0, 1, 1]];
  for (const [x, y, stepX, stepY] of passes) {
    const columns = Math.max(0, Math.ceil((width - x!) / stepX!));
    const count = Math.max(0, Math.ceil((height - y!) / stepY!));
    if (columns) for (let row = 0; row < count; row++) rows.push(1 + Math.ceil(columns * channels[color]! * depth / 8));
  }
  const expected = rows.reduce((total, row) => total + row, 0);
  if (expected > budget.imagePixels * 4 + rows.length) throw new PackError('IMAGE_LIMIT', 'A resource pack texture exceeds the decoded image budget.');
  let actual = 0, rowIndex = 0, rowOffset = 0, sawData = false, ended = false, palette = false;
  const decoder = new Unzlib((chunk) => {
    actual += chunk.length;
    if (actual > expected) throw new PackError('IMAGE_LIMIT', 'A PNG texture exceeded its declared decoded image budget.');
    for (const byte of chunk) {
      if (rowOffset === 0 && byte > 4) throw new PackError('IMAGE', 'A PNG texture contains invalid scanline filters.');
      rowOffset++;
      if (rowOffset === rows[rowIndex]) { rowOffset = 0; rowIndex++; }
    }
  });
  try {
    for (let at = 8, chunks = 0; at < bytes.length;) {
      if (++chunks > 100_000 || at + 12 > bytes.length) throw new PackError('IMAGE', 'The PNG texture chunk table is invalid.');
      const length = data.getUint32(at), type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
      const end = at + 12 + length;
      if (end > bytes.length || !/^[a-zA-Z]{4}$/.test(type) || (((crcUpdate(0xffffffff, bytes.subarray(at + 4, at + 8 + length)) ^ 0xffffffff) >>> 0) !== data.getUint32(at + 8 + length))) throw new PackError('IMAGE', 'A PNG texture chunk failed integrity validation.');
      if (type === 'IHDR' && at !== 8) throw new PackError('IMAGE', 'The PNG texture contains duplicate headers.');
      if (['acTL', 'fcTL', 'fdAT'].includes(type)) throw new PackError('IMAGE', 'Animated PNG extensions have not been validated.');
      if (type === 'PLTE') {
        if (sawData || !length || length % 3 || length > 768) throw new PackError('IMAGE', 'The PNG texture palette is invalid.');
        palette = true;
      } else if (type === 'IDAT') {
        if (color === 3 && !palette) throw new PackError('IMAGE', 'An indexed PNG texture is missing its palette.');
        sawData = true;
        for (let offset = at + 8; offset < at + 8 + length; offset += 1024) decoder.push(bytes.subarray(offset, Math.min(offset + 1024, at + 8 + length)), false);
      } else if (type === 'IEND') {
        if (length || !sawData || end !== bytes.length) throw new PackError('IMAGE', 'The PNG texture has an invalid final chunk.');
        decoder.push(new Uint8Array(), true); ended = true;
      } else if (type !== 'IHDR' && type[0] === type[0]!.toUpperCase()) throw new PackError('IMAGE', 'An unsupported critical PNG chunk was found.');
      at = end;
    }
  } catch (error) {
    if (error instanceof PackError) throw error;
    throw new PackError('IMAGE', 'The PNG texture cannot be safely decoded.');
  }
  if (!ended || actual !== expected || rowIndex !== rows.length || rowOffset) throw new PackError('IMAGE', 'The PNG texture is incomplete or has inconsistent decoded dimensions.');
}
function validateFile(name: string, bytes: Uint8Array, budget: PackLimits): unknown {
  if (/\.(?:json|mcmeta|jem|jpm)$/i.test(name)) return checkJson(bytes, budget);
  if (/\.png$/i.test(name)) validatePng(bytes, budget);
  if (/\.(?:jpg|jpeg|gif|webp|bmp)$/i.test(name)) throw new PackError('IMAGE', 'This resource pack image format has not been validated. PNG textures are required.');
  if (/\.ogg$/i.test(name) && (bytes.length > budget.audioBytes || bytes.length < 27 || utf8.decode(bytes.subarray(0, 4)) !== 'OggS')) throw new PackError('AUDIO', 'The resource pack contains an invalid or oversized audio file.');
  return undefined;
}

/** Bounded inflation checks real output sizes and CRC, not only attacker-controlled ZIP declarations. */
export async function validateArchive(bytes: Uint8Array, options: { limits?: Partial<PackLimits>; signal?: AbortSignal } = {}): Promise<ValidatedPack> {
  cancelled(options.signal);
  const budget = limits(options.limits);
  let directory: ZipEntry[];
  try { directory = zipDirectory(bytes, budget); } catch (error) {
    if (error instanceof PackError) throw error;
    throw new PackError('ZIP', 'The resource pack archive is corrupt.');
  }
  const files = new Map<string, Uint8Array>();
  let metadata: unknown;
  let expandedBytes = 0;
  let decodedImageBytes = 0;
  for (let index = 0; index < directory.length; index++) {
    cancelled(options.signal);
    const entry = directory[index]!;
    if (entry.directory) continue;
    const chunks: Uint8Array[] = [];
    let entryBytes = 0, crc = 0xffffffff;
    const receive = (chunk: Uint8Array): void => {
      entryBytes += chunk.length;
      expandedBytes += chunk.length;
      if (entryBytes > entry.expanded || entryBytes > budget.entryBytes || expandedBytes > budget.expandedBytes) throw new PackError('ZIP_LIMIT', 'The resource pack exceeded its actual decompression budget.');
      if (expandedBytes + decodedImageBytes > budget.expandedBytes) throw new PackError('IMAGE_LIMIT', 'The resource pack exceeds its combined file and decoded texture memory budget.');
      crc = crcUpdate(crc, chunk);
      chunks.push(chunk.slice());
    };
    try {
      const compressed = bytes.subarray(entry.start, entry.start + entry.compressed);
      if (entry.method === 0) receive(compressed);
      else {
        const inflate = new Inflate((chunk) => receive(chunk));
        if (!compressed.length) inflate.push(compressed, true);
        for (let offset = 0; offset < compressed.length; offset += 1024) {
          cancelled(options.signal);
          inflate.push(compressed.subarray(offset, offset + 1024), offset + 1024 >= compressed.length);
        }
      }
    } catch (error) {
      if (error instanceof PackError) throw error;
      throw new PackError('ZIP', 'The resource pack contains corrupt compressed data.');
    }
    if (entryBytes !== entry.expanded || ((crc ^ 0xffffffff) >>> 0) !== entry.crc) throw new PackError('ZIP_INTEGRITY', 'The resource pack archive failed integrity verification.');
    const output = new Uint8Array(entryBytes);
    let at = 0;
    for (const chunk of chunks) { output.set(chunk, at); at += chunk.length; }
    const parsed = validateFile(entry.name, output, budget);
    if (/\.png$/i.test(entry.name)) {
      // validatePng has checked the real image header and decoded scanlines.
      // ZIP and PNG compression can each make enormous textures look tiny.
      const image = new DataView(output.buffer, output.byteOffset, output.byteLength);
      decodedImageBytes += image.getUint32(16) * image.getUint32(20) * 4;
      if (expandedBytes + decodedImageBytes > budget.expandedBytes) throw new PackError('IMAGE_LIMIT', 'The resource pack exceeds its combined file and decoded texture memory budget.');
    }
    if (entry.name === 'pack.mcmeta') metadata = parsed;
    files.set(entry.name, output);
    if (index % 16 === 15) await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  const pack = metadata && typeof metadata === 'object' ? (metadata as Record<string, unknown>).pack : undefined;
  const checkedMetadata = packMetadata(pack);
  cancelled(options.signal);
  return { files, expandedBytes, decodedImageBytes, metadata: checkedMetadata };
}

/** Stores only validated non-sensitive compressed resource assets, with LRU eviction. */
export class MemoryPackCache implements PackCache {
  private readonly entries = new Map<string, Uint8Array>();
  private used = 0;
  constructor(public readonly budgetBytes = 256 * 1024 * 1024) {
    if (!Number.isSafeInteger(budgetBytes) || budgetBytes < 0) throw new PackError('CONFIGURATION', 'The cache budget is invalid.');
  }
  get sizeBytes(): number { return this.used; }
  getSizeBytes(): number { return this.used; }
  delete(hash: PackHash): void {
    validHash(hash);
    const key = `${hash.algorithm}:${hash.hex.toLowerCase()}`;
    const bytes = this.entries.get(key);
    if (bytes) { this.used -= bytes.length; this.entries.delete(key); }
  }
  get(hash: PackHash): Uint8Array | undefined {
    validHash(hash);
    const key = `${hash.algorithm}:${hash.hex.toLowerCase()}`;
    const bytes = this.entries.get(key);
    if (!bytes) return undefined;
    this.entries.delete(key); this.entries.set(key, bytes);
    return bytes.slice();
  }
  put(hash: PackHash, bytes: Uint8Array): boolean {
    validHash(hash);
    const key = `${hash.algorithm}:${hash.hex.toLowerCase()}`;
    const old = this.entries.get(key);
    if (old) { this.used -= old.length; this.entries.delete(key); }
    if (bytes.length > this.budgetBytes) return false;
    while (this.used + bytes.length > this.budgetBytes) {
      const first = this.entries.keys().next().value as string | undefined;
      if (!first) break;
      this.used -= this.entries.get(first)!.length; this.entries.delete(first);
    }
    this.entries.set(key, bytes.slice()); this.used += bytes.length;
    return true;
  }
  clear(): void { this.entries.clear(); this.used = 0; }
}

export class ResourcePackStack {
  private stack: AppliedPack[] = [];
  private operation: Promise<void> = Promise.resolve();
  private currentState: 'idle' | 'downloading' | 'validating' | 'applying' | 'ready' | 'failed' = 'idle';
  private currentCacheStatus: 'unused' | 'hit' | 'stored' | 'skipped' | 'unavailable' = 'unused';
  constructor(private readonly policy: DownloadPolicy, private readonly renderer: RendererAdapter, public readonly cache: PackCache = new MemoryPackCache(), private readonly validator: ArchiveValidator = validateArchive) {}
  get state(): typeof this.currentState { return this.currentState; }
  get cacheStatus(): typeof this.currentCacheStatus { return this.currentCacheStatus; }
  get appliedIds(): readonly string[] { return this.stack.map((entry) => entry.offer.id); }
  private serialize(operation: () => Promise<void>): Promise<void> {
    const pending = this.operation.then(operation);
    this.operation = pending.catch(() => undefined);
    return pending;
  }
  private async apply(next: AppliedPack[], signal?: AbortSignal): Promise<void> {
    cancelled(signal);
    if (next.length > 16 || next.some(entry => !Number.isSafeInteger(entry.decodedImageBytes) || entry.decodedImageBytes < 0)
      || next.reduce((total, entry) => total + entry.expandedBytes + entry.decodedImageBytes, 0) > limits(this.policy.limits).expandedBytes) {
      throw new PackError('STACK_LIMIT', 'The resource pack stack exceeds its memory budget.');
    }
    this.currentState = 'applying';
    try {
      await this.renderer.apply(next, signal);
      cancelled(signal);
      this.stack = next;
      this.currentState = next.length ? 'ready' : 'idle';
    } catch (error) {
      this.currentState = 'failed';
      try { await this.renderer.apply(this.stack); } catch { this.stack = []; }
      throw error instanceof PackError ? error : new PackError('APPLY', 'The renderer could not apply the resource pack stack.');
    }
  }
  add(offer: PackOffer, options: { signal?: AbortSignal; onProgress?: (progress: DownloadProgress) => void; fetch?: typeof fetch } = {}): Promise<void> {
    // Snapshot trusted protocol metadata before asynchronous work; callers cannot switch identity mid-operation.
    const snapshot: PackOffer = { ...offer, hash: { ...offer.hash } };
    return this.serialize(async () => {
      try {
        this.currentCacheStatus = 'unused';
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(snapshot.id) || typeof snapshot.required !== 'boolean') throw new PackError('OFFER', 'The server resource pack offer is invalid.');
        validatePackUrl(snapshot.url, this.policy.approvedHosts);
        cancelled(options.signal);
        let bytes: Uint8Array | undefined;
        try { bytes = await this.cache.get(snapshot.hash); }
        catch { this.currentCacheStatus = 'unavailable'; }
        if (bytes) {
          try { await verifyPackHash(bytes, snapshot.hash); }
          catch (error) {
            if (!(error instanceof PackError) || error.code !== 'HASH_MISMATCH') throw error;
            try { await this.cache.delete(snapshot.hash); } catch { this.currentCacheStatus = 'unavailable'; }
            bytes = undefined;
          }
        }
        const cacheHit = bytes !== undefined;
        if (cacheHit) this.currentCacheStatus = 'hit';
        if (!bytes) {
          this.currentState = 'downloading';
          bytes = await downloadPack(snapshot, this.policy, options);
        }
        this.currentState = 'validating';
        const validated = await this.validator(bytes, { limits: this.policy.limits, signal: options.signal });
        if (!this.renderer.supportedPackFormats.some(format => supportsPackFormat(validated.metadata, format))) throw new PackError('PACK_FORMAT', 'The verified renderer does not support this resource pack format.');
        const next = this.stack.slice();
        const entry: AppliedPack = { ...validated, offer: Object.freeze({ ...snapshot, hash: Object.freeze(snapshot.hash) }) };
        const index = next.findIndex((pack) => pack.offer.id === snapshot.id);
        if (index < 0) next.push(entry); else next[index] = entry;
        await this.apply(next, options.signal);
        if (!cacheHit) {
          try { this.currentCacheStatus = await this.cache.put(snapshot.hash, bytes) === false ? 'skipped' : 'stored'; }
          catch { this.currentCacheStatus = 'unavailable'; }
        }
      } catch (error) { this.currentState = 'failed'; throw error; }
    });
  }
  /** Called by verified server pack-removal packets, including removal of required packs. */
  remove(id: string, signal?: AbortSignal): Promise<void> { return this.serialize(() => this.apply(this.stack.filter((pack) => pack.offer.id !== id), signal)); }
  clear(signal?: AbortSignal): Promise<void> { return this.serialize(() => this.apply([], signal)); }
}
