import { test, expect } from '@playwright/test'
import { strToU8, zipSync } from 'fflate'
import { createHash } from 'node:crypto'

const model = JSON.stringify({parent: 'item/generated', textures: {layer0: 'ugn:item/test'}})
const fixture = zipSync({'pack.mcmeta': strToU8(JSON.stringify({pack: {pack_format: 55, description: 'Original isolated browser-worker test fixture'}})),
  'assets/ugn/models/item/test.json': strToU8(model)})

test.beforeEach(async ({page}) => {
  // Worker checks use the supported lightweight homepage so graphics work cannot starve archive processing.
  await page.addInitScript(() => { localStorage.setItem('ugn.webplay.preferences.v1', JSON.stringify({effects: false, motion: true})) })
})

test('real browser worker validates and transfers archive assets without applying a renderer', async ({page}) => {
  await page.goto('/')
  const workerOpened = page.waitForEvent('worker')
  const validated = await page.evaluate(async bytes => {
    const path = '/src/pack-diagnostics.ts'
    const {validateArchiveOffThread, resourcePackCacheStatus} = await import(path)
    const pack = await validateArchiveOffThread(new Uint8Array(bytes))
    return {format: pack.metadata.format, files: [...pack.files.keys()], model: new TextDecoder().decode(pack.files.get('assets/ugn/models/item/test.json')), expandedBytes: pack.expandedBytes, cache: await resourcePackCacheStatus()}
  }, [...fixture])
  const worker = await workerOpened
  expect(worker.url()).toContain('worker.ts')
  expect(validated.format).toBe(55)
  expect(validated.files).toEqual(['pack.mcmeta', 'assets/ugn/models/item/test.json'])
  expect(validated.model).toBe(model)
  expect(validated.expandedBytes).toBeGreaterThan(model.length)
  expect(validated.cache).toMatchObject({bytes: 0, persistence: 'indexeddb', storageUnavailable: false})
})

test('persistent resource bytes survive a page reload and corrupted cached content is evicted', async ({page}) => {
  const hash = {algorithm: 'SHA-256', hex: createHash('sha256').update(fixture).digest('hex')}
  await page.goto('/')
  const stored = await page.evaluate(async ({bytes, hash}) => {
    const path = '/src/pack-diagnostics.ts'
    const {IndexedDbPackCache} = await import(path)
    const cache = new IndexedDbPackCache({budgetBytes: bytes.length * 4, maxEntries: 2})
    await cache.clear()
    const written = await cache.put(hash, new Uint8Array(bytes))
    const size = await cache.getSizeBytes()
    await cache.close()
    return {written, size}
  }, {bytes: [...fixture], hash})
  expect(stored).toEqual({written: true, size: fixture.length})
  await page.reload()
  const restored = await page.evaluate(async ({hash}) => {
    const path = '/src/pack-diagnostics.ts'
    const {IndexedDbPackCache, RESOURCE_CACHE_DATABASE} = await import(path)
    const cache = new IndexedDbPackCache({budgetBytes: 1024 * 1024, maxEntries: 2})
    const bytes = await cache.get(hash)
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open(RESOURCE_CACHE_DATABASE, 1)
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const database = request.result
        const transaction = database.transaction('assets', 'readwrite')
        const assets = transaction.objectStore('assets')
        const reading = assets.getAll()
        reading.onsuccess = () => {
          const row = reading.result[0] as {key: string; bytes: ArrayBuffer}
          const corrupted = new Uint8Array(row.bytes.slice(0)); corrupted[0] ^= 255
          assets.put({...row, bytes: corrupted.buffer})
        }
        transaction.oncomplete = () => { database.close(); resolve() }
        transaction.onerror = () => { database.close(); reject(transaction.error) }
        transaction.onabort = () => { database.close(); reject(transaction.error) }
      }
    })
    const corrupted = await cache.get(hash)
    const size = await cache.getSizeBytes()
    await cache.close()
    return {bytes: bytes ? [...bytes] : null, corrupted: corrupted ? [...corrupted] : null, size}
  }, {hash})
  expect(restored.bytes).toEqual([...fixture])
  expect(restored.corrupted).toBeNull()
  expect(restored.size).toBe(0)
})

test('persistent cache enforces its LRU budget and clears only resource assets', async ({page}) => {
  const resources = [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12]].map(bytes => ({bytes, hash: {algorithm: 'SHA-256', hex: createHash('sha256').update(new Uint8Array(bytes)).digest('hex')}}))
  await page.goto('/')
  const result = await page.evaluate(async resources => {
    const path = '/src/pack-diagnostics.ts'
    const {IndexedDbPackCache, clearResourcePackCache, resourcePackCacheStatus} = await import(path)
    const cache = new IndexedDbPackCache({budgetBytes: 8, maxEntries: 2})
    await cache.clear()
    localStorage.setItem('ugn-cache-test-preference', 'retained')
    for (const entry of resources.slice(0, 2)) await cache.put(entry.hash, new Uint8Array(entry.bytes))
    await cache.get(resources[0].hash)
    await cache.put(resources[2].hash, new Uint8Array(resources[2].bytes))
    const found = []
    for (const entry of resources) found.push(Boolean(await cache.get(entry.hash)))
    const bytes = await cache.getSizeBytes()
    await clearResourcePackCache()
    const cleared = await cache.getSizeBytes()
    const status = await resourcePackCacheStatus()
    const preference = localStorage.getItem('ugn-cache-test-preference')
    await cache.close()
    return {found, bytes, cleared, status, preference}
  }, resources)
  expect(result.found).toEqual([true, false, true])
  expect(result.bytes).toBe(8)
  expect(result.cleared).toBe(0)
  expect(result.status).toMatchObject({bytes: 0, persistence: 'indexeddb'})
  expect(result.preference).toBe('retained')
})

test('blocked persistent storage reports memory fallback and never reports a failed disk clear as success', async ({page}) => {
  await page.addInitScript(() => { IDBFactory.prototype.open = (() => { throw new DOMException('Storage is blocked for this browser.', 'SecurityError') }) as typeof IDBFactory.prototype.open })
  await page.goto('/')
  const hash = {algorithm: 'SHA-256', hex: createHash('sha256').update(fixture).digest('hex')}
  const result = await page.evaluate(async ({bytes, hash}) => {
    const path = '/src/pack-diagnostics.ts'
    const {resourcePackCache, resourcePackCacheStatus, clearResourcePackCache} = await import(path)
    await resourcePackCache.put(hash, new Uint8Array(bytes))
    const status = await resourcePackCacheStatus()
    try { await clearResourcePackCache(); return {status, clear: 'UnexpectedSuccess'} }
    catch (error) { return {status, clear: (error as {code: string}).code} }
  }, {bytes: [...fixture], hash})
  expect(result.status).toMatchObject({bytes: fixture.length, persistence: 'memory', storageUnavailable: true})
  expect(result.clear).toBe('CACHE_UNAVAILABLE')
})

test('real browser worker rejects corrupt archives and traversal entries', async ({page}) => {
  const traversal = zipSync({'pack.mcmeta': strToU8(JSON.stringify({pack: {pack_format: 55, description: 'Hostile isolated fixture'}})), '../escape.json': strToU8('{}')})
  await page.goto('/')
  const failures = await page.evaluate(async fixtures => {
    const path = '/src/pack-diagnostics.ts'
    const {validateArchiveOffThread} = await import(path)
    const results: Array<{name: string; code: string}> = []
    for (const bytes of fixtures) {
      try { await validateArchiveOffThread(new Uint8Array(bytes)); results.push({name: 'UnexpectedSuccess', code: ''}) }
      catch (error) { const value = error as {name: string; code: string}; results.push({name: value.name, code: value.code}) }
    }
    return results
  }, [[0, 1, 2, 3, 4], [...traversal]])
  expect(failures.every(result => result.name === 'PackError')).toBe(true)
  expect(failures[0].code).toMatch(/^ZIP/)
  expect(failures[1].code).toBe('ZIP_PATH')
})

test('cancelling archive preparation terminates its real dedicated browser worker', async ({page}) => {
  await page.goto('/')
  const result = await page.evaluate(async bytes => {
    const path = '/src/pack-diagnostics.ts'
    const {validateArchiveOffThread} = await import(path)
    const NativeWorker = Worker
    let created = 0, terminated = 0
    class ObservedWorker extends NativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) { super(url, options); created++ }
      override terminate(): void { terminated++; super.terminate() }
    }
    globalThis.Worker = ObservedWorker
    try {
      const controller = new AbortController()
      const preparing = validateArchiveOffThread(new Uint8Array(bytes), {signal: controller.signal})
      controller.abort()
      try { await preparing; return {code: 'UnexpectedSuccess', created, terminated} }
      catch (error) { return {code: (error as {code: string}).code, created, terminated} }
    } finally { globalThis.Worker = NativeWorker }
  }, [...fixture])
  expect(result).toEqual({code: 'CANCELLED', created: 1, terminated: 1})
  await expect.poll(() => page.workers().length).toBe(0)
})
