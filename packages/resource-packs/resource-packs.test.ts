import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { zipSync, strToU8, zlibSync } from 'fflate';
import { downloadPack, MemoryPackCache, PackError, ResourcePackStack, supportsPackFormat, validateArchive, validatePackUrl, verifyPackHash, type PackCache, type PackHash, type PackOffer } from './index.js';
import { IndexedDbPackCache } from './indexeddb-cache.js';
import { validateArchiveOffThread } from './worker-client.js';

const hosts = ['packs.example.com'];
const metadata = strToU8(JSON.stringify({ pack: { pack_format: 46, description: 'Fixture only' } }));
function archive(extra: Record<string, Uint8Array> = {}): Uint8Array { return zipSync({ 'pack.mcmeta': metadata, ...extra }, { level: 0 }); }
function hash(bytes: Uint8Array, algorithm: PackHash['algorithm'] = 'SHA-256'): PackHash {
  return { algorithm, hex: createHash(algorithm === 'SHA-1' ? 'sha1' : 'sha256').update(bytes).digest('hex') };
}
function offer(bytes: Uint8Array, index = 1): PackOffer {
  return { id: `00000000-0000-4000-8000-${index.toString().padStart(12, '0')}`, url: 'https://packs.example.com/ugn.zip', hash: hash(bytes), required: true };
}
function response(bytes: Uint8Array, length: string | null = String(bytes.length)): Response {
  return new Response(bytes.slice().buffer, { headers: length === null ? {} : { 'content-length': length } });
}
const errorCode = (code: string) => (error: unknown): boolean => error instanceof PackError && error.code === code;

test('resource download host policy rejects credentials, non-HTTPS, IP literals and suffix confusion', () => {
  assert.equal(validatePackUrl('https://packs.example.com/pack.zip', hosts).hostname, hosts[0]);
  for (const url of [
    'http://packs.example.com/pack.zip', 'https://user:secret@packs.example.com/pack.zip',
    'https://packs.example.com:8443/pack.zip', 'https://packs.example.com.evil.org/pack.zip',
    'https://packs.example.com./pack.zip', 'https://127.0.0.1/pack.zip', 'https://[::1]/pack.zip',
    'https://localhost/pack.zip', 'https://packs.example.com/pack.zip#fragment', 'file:///pack.zip',
  ]) assert.throws(() => validatePackUrl(url, hosts), errorCode('HOST_POLICY'), url);
  assert.throws(() => validatePackUrl('https://127.0.0.1/pack.zip', ['127.0.0.1']), errorCode('HOST_POLICY'));
});

test('hash verification checks exact server-provided SHA-1 and SHA-256 content', async () => {
  const bytes = archive();
  await verifyPackHash(bytes, hash(bytes, 'SHA-1'));
  await verifyPackHash(bytes, hash(bytes));
  await assert.rejects(verifyPackHash(bytes, { algorithm: 'SHA-256', hex: '0'.repeat(64) }), errorCode('HASH_MISMATCH'));
  await assert.rejects(verifyPackHash(bytes, { algorithm: 'SHA-1', hex: '' }), errorCode('HASH'));
});

test('streaming downloads omit credentials and report actual byte counts', async () => {
  const bytes = archive();
  const progress: number[] = [];
  const result = await downloadPack(offer(bytes), { approvedHosts: hosts }, {
    fetch: async (_url, init) => {
      assert.equal(init?.credentials, 'omit');
      assert.equal(init?.redirect, 'manual');
      assert.equal(init?.referrerPolicy, 'no-referrer');
      assert.equal(new Headers(init?.headers).has('Authorization'), false);
      return new Response(new ReadableStream({ start(controller) { controller.enqueue(bytes.slice(0, 20)); controller.enqueue(bytes.slice(20)); controller.close(); } }), { headers: { 'content-length': String(bytes.length) } });
    },
    onProgress: (value) => progress.push(value.downloaded),
  });
  assert.deepEqual(result, bytes);
  assert.deepEqual(progress, [0, 20, bytes.length]);
});

test('redirects are bounded and every target must remain approved', async () => {
  const bytes = archive();
  let calls = 0;
  await assert.rejects(downloadPack(offer(bytes), { approvedHosts: hosts }, { fetch: async () => {
    calls++;
    return new Response(null, { status: 302, headers: { location: 'https://evil.example.org/pack.zip' } });
  } }), errorCode('HOST_POLICY'));
  assert.equal(calls, 1);
  calls = 0;
  await assert.rejects(downloadPack(offer(bytes), { approvedHosts: hosts, maxRedirects: 1 }, { fetch: async () => {
    calls++;
    return new Response(null, { status: 302, headers: { location: '/again.zip' } });
  } }), errorCode('REDIRECT'));
  assert.equal(calls, 2);
});

test('download limits reject oversized declarations, undeclared growth and truncated content', async () => {
  const bytes = archive();
  await assert.rejects(downloadPack(offer(bytes), { approvedHosts: hosts, limits: { compressedBytes: 10 } }, { fetch: async () => response(bytes) }), errorCode('SIZE'));
  await assert.rejects(downloadPack(offer(bytes), { approvedHosts: hosts, limits: { compressedBytes: 10 } }, { fetch: async () => response(bytes, null) }), errorCode('SIZE'));
  await assert.rejects(downloadPack(offer(bytes), { approvedHosts: hosts }, { fetch: async () => response(bytes, String(bytes.length + 1)) }), errorCode('SIZE'));
});

test('download cancellation and timeout do not leave reusable credentials or fake success', async () => {
  const bytes = archive();
  const controller = new AbortController(); controller.abort();
  let fetched = false;
  await assert.rejects(downloadPack(offer(bytes), { approvedHosts: hosts }, { signal: controller.signal, fetch: async () => { fetched = true; return response(bytes); } }), errorCode('CANCELLED'));
  assert.equal(fetched, false);
  await assert.rejects(downloadPack(offer(bytes), { approvedHosts: hosts, timeoutMs: 5 }, {
    fetch: async (_url, init) => new Promise((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(new Error('aborted')), { once: true })),
  }), errorCode('TIMEOUT'));
});

test('valid archives retain original data and parsed metadata', async () => {
  const file = strToU8(JSON.stringify({ textures: { all: 'minecraft:block/stone' } }));
  const result = await validateArchive(archive({ 'assets/ugn/models/block/example.json': file }));
  assert.equal(result.metadata.format, 46);
  assert.deepEqual(result.files.get('assets/ugn/models/block/example.json'), file);
  assert.equal(result.expandedBytes, metadata.length + file.length);
});

function metadataArchive(pack: Record<string, unknown>): Uint8Array {
  return zipSync({ 'pack.mcmeta': strToU8(JSON.stringify({ pack: { description: 'Version range fixture', ...pack } })) }, { level: 0 });
}

test('native88 metadata accepts modern-only bounds and uses inclusive major/minor compatibility', async () => {
  for (const bounds of [
    { min_format: 88, max_format: 88 },
    { min_format: [88], max_format: [88] },
    { min_format: [87, 9], max_format: [88, 0] },
    { min_format: [88, 0], max_format: [88, 0], pack_format: 88 },
  ]) {
    const checked = await validateArchive(metadataArchive(bounds));
    assert.equal(supportsPackFormat(checked.metadata, 88), true);
    assert.equal(supportsPackFormat(checked.metadata, 89), false);
  }
  const allMinors = (await validateArchive(metadataArchive({ min_format: 88, max_format: [88] }))).metadata;
  assert.deepEqual(allMinors.range, { min: [88, 0], max: [88, 0x7fffffff] });
  assert.equal(allMinors.format, 88);
  assert.equal(Object.isFrozen(allMinors.range?.min), true);
  const futureMinor = await validateArchive(metadataArchive({ min_format: [88, 1], max_format: 88 }));
  assert.equal(supportsPackFormat(futureMinor.metadata, 88), false, 'A renderer tested at88.0 cannot claim resources introduced in88.1');
});

test('modern metadata rejects missing, reversed, malformed and inconsistent legacy bounds', async () => {
  for (const pack of [
    { pack_format: 88 }, { min_format: 88 }, { max_format: 88 },
    { min_format: [88, 1], max_format: [88, 0] }, { min_format: 89, max_format: 88 },
    { min_format: [], max_format: 88 }, { min_format: [88, 0, 1], max_format: 88 },
    { min_format: 88.5, max_format: 88 }, { min_format: [88, -1], max_format: 88 },
    { min_format: 88, max_format: [88, 2147483648] }, { min_format: '88', max_format: 88 },
    { min_format: 88, max_format: 88, supported_formats: 88 },
    { min_format: 88, max_format: 88, pack_format: 87 },
    { min_format: 46, max_format: 88 },
    { min_format: 46, max_format: 88, pack_format: 46 },
    { min_format: 46, max_format: 88, pack_format: 46, supported_formats: [47, 88] },
  ]) await assert.rejects(validateArchive(metadataArchive(pack)), errorCode('METADATA'), JSON.stringify(pack));
});

test('legacy metadata remains supported while cross-version packs must supply consistent modern bounds', async () => {
  const legacy = await validateArchive(metadataArchive({ pack_format: 46, supported_formats: { min_inclusive: 34, max_inclusive: 46 } }));
  assert.equal(legacy.metadata.format, 46);
  assert.equal(supportsPackFormat(legacy.metadata, 34), true);
  assert.equal(supportsPackFormat(legacy.metadata, 88), false);
  const crossVersion = await validateArchive(metadataArchive({ pack_format: 46, supported_formats: [46, 88], min_format: 46, max_format: [88, 0] }));
  assert.equal(crossVersion.metadata.format, 46);
  assert.equal(supportsPackFormat(crossVersion.metadata, 88), true);
  for (const pack of [
    { pack_format: 46, supported_formats: null },
    { pack_format: 46, supported_formats: [46, 88] },
    { pack_format: 46, supported_formats: [47, 48] },
    { pack_format: 46, supported_formats: [46] },
  ]) await assert.rejects(validateArchive(metadataArchive(pack)), errorCode('METADATA'));
});

test('format88 stack applies only a range containing tested88.0 and never caches an incompatible modern pack', async () => {
  const rendered: number[] = [];
  const stack = new ResourcePackStack({ approvedHosts: hosts }, { supportedPackFormats: [88], apply: async entries => { rendered.push(entries.length); } });
  const native = metadataArchive({ min_format: 88, max_format: 88 });
  await stack.add(offer(native), { fetch: async () => response(native) });
  assert.deepEqual(rendered, [1]);
  assert.equal(stack.state, 'ready');
  for (const bounds of [{ min_format: [88, 1], max_format: 88 }, { min_format: 87, max_format: 87 }, { min_format: 89, max_format: 90 }]) {
    const incompatible = metadataArchive(bounds);
    await assert.rejects(stack.add(offer(incompatible, 2), { fetch: async () => response(incompatible) }), errorCode('PACK_FORMAT'));
    assert.deepEqual(rendered, [1]);
    assert.equal(await stack.cache.get(hash(incompatible)), undefined);
  }
});

test('archive path traversal, case collisions and executables are rejected', async () => {
  await assert.rejects(validateArchive(archive({ '../outside.txt': strToU8('bad') })), errorCode('ZIP_PATH'));
  await assert.rejects(validateArchive(archive({ 'assets\\outside.txt': strToU8('bad') })), errorCode('ZIP_PATH'));
  await assert.rejects(validateArchive(archive({ 'assets/A.txt': strToU8('a'), 'assets/a.txt': strToU8('b') })), errorCode('ZIP_DUPLICATE'));
  await assert.rejects(validateArchive(archive({ 'assets/plugin.js': strToU8('alert(1)') })), errorCode('EXECUTABLE'));
});

function centralOffset(bytes: Uint8Array): number {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = 0; at + 46 <= bytes.length; at++) if (data.getUint32(at, true) === 0x02014b50) return at;
  throw new Error('fixture missing central header');
}
test('archive special files, corrupt CRC and forged expanded sizes are rejected', async () => {
  const symlink = archive();
  const symlinkData = new DataView(symlink.buffer);
  symlinkData.setUint32(centralOffset(symlink) + 38, 0xa1ff0000, true);
  await assert.rejects(validateArchive(symlink), errorCode('ZIP_LINK'));
  const corrupt = archive();
  corrupt[30 + 'pack.mcmeta'.length] ^= 1;
  await assert.rejects(validateArchive(corrupt), errorCode('ZIP_INTEGRITY'));
  const bomb = zipSync({ 'pack.mcmeta': metadata, 'assets/ugn/repeat.txt': new Uint8Array(100_000).fill(65) }, { level: 9 });
  await assert.rejects(validateArchive(bomb), errorCode('ZIP_LIMIT'));
  const forged = archive();
  const data = new DataView(forged.buffer);
  const central = centralOffset(forged);
  data.setUint32(central + 24, 1, true); data.setUint32(22, 1, true);
  await assert.rejects(validateArchive(forged), errorCode('ZIP_LIMIT'));
});

test('JSON complexity, missing metadata and enormous PNG dimensions are rejected', async () => {
  await assert.rejects(validateArchive(archive({ 'assets/ugn/bad.json': strToU8('{broken') })), errorCode('JSON'));
  await assert.rejects(validateArchive(archive({ 'assets/ugn/bad.json': strToU8('{"__proto__": {"polluted": true}}') })), errorCode('JSON'));
  await assert.rejects(validateArchive(zipSync({ 'other.txt': strToU8('not a pack') })), errorCode('METADATA'));
  const png = new Uint8Array(33);
  png.set([137, 80, 78, 71, 13, 10, 26, 10]);
  const data = new DataView(png.buffer); data.setUint32(8, 13); data.setUint32(12, 0x49484452); data.setUint32(16, 100_000); data.setUint32(20, 100_000);
  await assert.rejects(validateArchive(archive({ 'assets/ugn/textures/huge.png': png })), errorCode('IMAGE_LIMIT'));
});

function pngChunk(type: string, bytes: Uint8Array): Uint8Array {
  const result = new Uint8Array(bytes.length + 12);
  const data = new DataView(result.buffer);
  data.setUint32(0, bytes.length); result.set(strToU8(type), 4); result.set(bytes, 8);
  data.setUint32(bytes.length + 8, crc32(result.subarray(4, bytes.length + 8)));
  return result;
}
function pngFixture(scanline = new Uint8Array([0, 255, 128, 64, 255])): Uint8Array {
  const header = new Uint8Array(13);
  const data = new DataView(header.buffer);
  data.setUint32(0, 1); data.setUint32(4, 1); header[8] = 8; header[9] = 6;
  const chunks = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', header), pngChunk('IDAT', zlibSync(scanline)), pngChunk('IEND', new Uint8Array())];
  const result = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0));
  let offset = 0; for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
  return result;
}
test('PNG validation checks real decoded scanlines, CRC and bounded output', async () => {
  const png = pngFixture();
  const valid = await validateArchive(archive({ 'assets/ugn/textures/test.png': png }));
  assert.deepEqual(valid.files.get('assets/ugn/textures/test.png'), png);
  assert.equal(valid.decodedImageBytes, 4);
  const corrupt = png.slice(); corrupt[corrupt.length - 1] ^= 1;
  await assert.rejects(validateArchive(archive({ 'assets/ugn/textures/test.png': corrupt })), errorCode('IMAGE'));
  await assert.rejects(validateArchive(archive({ 'assets/ugn/textures/test.png': pngFixture(new Uint8Array([5, 1, 2, 3, 4])) })), errorCode('IMAGE'));
  await assert.rejects(validateArchive(archive({ 'assets/ugn/textures/test.png': pngFixture(new Uint8Array(1000)) })), errorCode('IMAGE_LIMIT'));
});

test('individually valid PNGs cannot exceed the aggregate retained-file and decoded RGBA budget', async () => {
  const png = pngFixture();
  const bytes = archive({ 'assets/ugn/textures/first.png': png, 'assets/ugn/textures/second.png': png });
  const valid = await validateArchive(bytes);
  assert.equal(valid.decodedImageBytes, 8);
  await assert.rejects(validateArchive(bytes, { limits: { expandedBytes: valid.expandedBytes + 7 } }), errorCode('IMAGE_LIMIT'));
  const exact = await validateArchive(bytes, { limits: { expandedBytes: valid.expandedBytes + 8 } });
  assert.equal(exact.decodedImageBytes + exact.expandedBytes, valid.expandedBytes + 8);
});

test('ordered packs share one combined texture/file memory budget and reject overflow before renderer application', async () => {
  const bytes = archive({ 'assets/ugn/textures/test.png': pngFixture() });
  const valid = await validateArchive(bytes);
  let applications = 0;
  const stack = new ResourcePackStack({ approvedHosts: hosts, limits: { expandedBytes: valid.expandedBytes * 2 + 7 } }, {
    supportedPackFormats: [46], apply: async () => { applications++; },
  });
  await stack.add(offer(bytes), { fetch: async () => response(bytes) });
  assert.equal(applications, 1);
  await assert.rejects(stack.add(offer(bytes, 2)), errorCode('STACK_LIMIT'));
  assert.equal(applications, 1);
  assert.deepEqual(stack.appliedIds, [offer(bytes).id]);
  await stack.remove(offer(bytes).id);
  await stack.add(offer(bytes, 2));
  assert.deepEqual(stack.appliedIds, [offer(bytes, 2).id]);
});

test('worker validation fails explicitly when isolated processing is unavailable or cancelled', async () => {
  const controller = new AbortController(); controller.abort();
  await assert.rejects(validateArchiveOffThread(archive(), { signal: controller.signal }), errorCode('CANCELLED'));
  await assert.rejects(validateArchiveOffThread(archive(), { limits: { compressedBytes: 1 } }), errorCode('ZIP_LIMIT'));
  await assert.rejects(validateArchiveOffThread(archive()), errorCode('WORKER_UNAVAILABLE'));
});

test('cache uses immutable content copies, byte budgets, LRU eviction and clear', () => {
  const first = new Uint8Array([1, 2]), second = new Uint8Array([3, 4]);
  const cache = new MemoryPackCache(3);
  cache.put(hash(first), first); first[0] = 9;
  assert.deepEqual(cache.get(hash(new Uint8Array([1, 2]))), new Uint8Array([1, 2]));
  cache.put(hash(second), second);
  assert.equal(cache.sizeBytes, 2);
  assert.equal(cache.get(hash(new Uint8Array([1, 2]))), undefined);
  cache.clear(); assert.equal(cache.sizeBytes, 0);
});

test('pack readiness waits for real renderer application and cached assets avoid a second download', async () => {
  const bytes = archive();
  let release: (() => void) | undefined;
  let calls = 0, applications = 0;
  const stack = new ResourcePackStack({ approvedHosts: hosts }, { supportedPackFormats: [46], apply: async () => {
    applications++;
    if (applications === 1) await new Promise<void>((resolve) => { release = resolve; });
  } });
  const pending = stack.add(offer(bytes), { fetch: async () => { calls++; return response(bytes); } });
  while (!release) await new Promise((resolve) => setTimeout(resolve, 1));
  assert.equal(stack.state, 'applying'); assert.deepEqual(stack.appliedIds, []);
  release(); await pending;
  assert.equal(stack.state, 'ready'); assert.deepEqual(stack.appliedIds, [offer(bytes).id]);
  await stack.add(offer(bytes), { fetch: async () => { throw new Error('cache should be reused'); } });
  assert.equal(calls, 1);
  await stack.add(offer(bytes, 2));
  assert.deepEqual(stack.appliedIds, [offer(bytes).id, offer(bytes, 2).id]);
  await stack.remove(offer(bytes).id);
  assert.deepEqual(stack.appliedIds, [offer(bytes, 2).id]);
  await stack.clear(); assert.equal(stack.state, 'idle');
});

test('renderer failure and unsupported formats never report an applied pack', async () => {
  const bytes = archive();
  const stack = new ResourcePackStack({ approvedHosts: hosts }, { supportedPackFormats: [46], apply: async (packs) => { if (packs.length) throw new Error('real renderer failed'); } });
  await assert.rejects(stack.add(offer(bytes), { fetch: async () => response(bytes) }), errorCode('APPLY'));
  assert.equal(stack.state, 'failed'); assert.deepEqual(stack.appliedIds, []); assert.equal(await stack.cache.getSizeBytes(), 0);
  const unsupported = new ResourcePackStack({ approvedHosts: hosts }, { supportedPackFormats: [], apply: async () => { throw new Error('must not apply'); } });
  await assert.rejects(unsupported.add(offer(bytes), { fetch: async () => response(bytes) }), errorCode('PACK_FORMAT'));
  assert.equal(unsupported.state, 'failed'); assert.deepEqual(unsupported.appliedIds, []);
});

test('corrupted cached resources are discarded and downloaded again', async () => {
  const bytes = archive();
  const cache = new MemoryPackCache();
  cache.put(hash(bytes), new Uint8Array([1, 2, 3]));
  let downloads = 0;
  const stack = new ResourcePackStack({ approvedHosts: hosts }, { supportedPackFormats: [46], apply: async () => undefined }, cache);
  await stack.add(offer(bytes), { fetch: async () => { downloads++; return response(bytes); } });
  assert.equal(downloads, 1);
  assert.equal(stack.state, 'ready');
  assert.deepEqual(cache.get(hash(bytes)), bytes);
});

test('stack awaits asynchronous cache writes and reuses verified cached bytes', async () => {
  const bytes = archive();
  const backing = new MemoryPackCache();
  const events: string[] = [];
  let finishWrite: (() => void) | undefined;
  const cache: PackCache = {
    get: async (key) => { events.push('get'); return backing.get(key); },
    put: async (key, value) => { events.push('put'); await new Promise<void>((resolve) => { finishWrite = resolve; }); return backing.put(key, value); },
    delete: async (key) => { backing.delete(key); },
    clear: async () => { backing.clear(); },
    getSizeBytes: async () => backing.getSizeBytes(),
  };
  const stack = new ResourcePackStack({ approvedHosts: hosts }, { supportedPackFormats: [46], apply: async () => { events.push('apply'); } }, cache);
  let finished = false;
  const pending = stack.add(offer(bytes), { fetch: async () => { events.push('fetch'); return response(bytes); } }).then(() => { finished = true; });
  while (!finishWrite) await new Promise((resolve) => setTimeout(resolve, 1));
  assert.equal(finished, false);
  assert.equal(stack.cacheStatus, 'unused');
  finishWrite(); await pending;
  assert.equal(stack.cacheStatus, 'stored'); assert.equal(await cache.getSizeBytes(), bytes.length);
  await stack.add(offer(bytes), { fetch: async () => { throw new Error('must reuse cache'); } });
  assert.equal(stack.cacheStatus, 'hit');
  assert.deepEqual(events, ['get', 'fetch', 'apply', 'put', 'get', 'apply']);
});

test('unavailable or full optional caches never manufacture persistence or fail applied rendering', async () => {
  const bytes = archive();
  const unavailable = async (): Promise<never> => { throw new PackError('CACHE_QUOTA', 'fixture quota failure'); };
  const broken: PackCache = { get: unavailable, put: unavailable, delete: unavailable, clear: unavailable, getSizeBytes: unavailable };
  const stack = new ResourcePackStack({ approvedHosts: hosts }, { supportedPackFormats: [46], apply: async () => undefined }, broken);
  await stack.add(offer(bytes), { fetch: async () => response(bytes) });
  assert.equal(stack.state, 'ready'); assert.equal(stack.cacheStatus, 'unavailable');
  assert.deepEqual(stack.appliedIds, [offer(bytes).id]);
  const full: PackCache = { ...broken, get: async () => undefined, put: async () => false };
  const skipped = new ResourcePackStack({ approvedHosts: hosts }, { supportedPackFormats: [46], apply: async () => undefined }, full);
  await skipped.add(offer(bytes), { fetch: async () => response(bytes) });
  assert.equal(skipped.state, 'ready'); assert.equal(skipped.cacheStatus, 'skipped');
});

test('asynchronous corrupted cache entries are purged before verified redownload', async () => {
  const bytes = archive();
  const events: string[] = [];
  const cache: PackCache = {
    get: async () => { events.push('get'); return new Uint8Array([9]); },
    put: async () => { events.push('put'); return true; },
    delete: async () => { await Promise.resolve(); events.push('delete'); },
    clear: async () => undefined, getSizeBytes: async () => 0,
  };
  const stack = new ResourcePackStack({ approvedHosts: hosts }, { supportedPackFormats: [46], apply: async () => undefined }, cache);
  await stack.add(offer(bytes), { fetch: async () => { events.push('fetch'); return response(bytes); } });
  assert.deepEqual(events, ['get', 'delete', 'fetch', 'put']);
  assert.equal(stack.cacheStatus, 'stored');
});

test('persistent cache validates configuration, budgets and hashes before storage access', async () => {
  assert.throws(() => new IndexedDbPackCache({ budgetBytes: -1 }), errorCode('CONFIGURATION'));
  assert.throws(() => new IndexedDbPackCache({ maxEntries: 0 }), errorCode('CONFIGURATION'));
  const bytes = archive();
  const disabled = new IndexedDbPackCache({ budgetBytes: 0 });
  assert.equal(await disabled.put(hash(bytes), bytes), false);
  const cache = new IndexedDbPackCache();
  await assert.rejects(cache.put(hash(bytes), new Uint8Array([1, 2, 3])), errorCode('HASH_MISMATCH'));
  await assert.rejects(cache.get(hash(bytes)), errorCode('CACHE_UNAVAILABLE'));
  await assert.rejects(cache.getSizeBytes(), errorCode('CACHE_UNAVAILABLE'));
  await cache.close();
});
