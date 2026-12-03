import { MemoryPackCache, ResourcePackStack, type DownloadPolicy, type PackCache, type RendererAdapter } from '../../../packages/resource-packs/index.js'
import { IndexedDbPackCache } from '../../../packages/resource-packs/indexeddb-cache.js'
import { validateArchiveOffThread } from '../../../packages/resource-packs/worker-client.js'

/** Only content-addressed resource bytes enter this cache; authentication never uses it. */
const memoryCache = new MemoryPackCache()
const persistentCache = new IndexedDbPackCache()
const persistenceAvailable = typeof indexedDB !== 'undefined'
let storageUnavailable = false
let selected: PackCache = memoryCache
const cacheReady = (async () => {
  try { await persistentCache.getSizeBytes(); selected = persistentCache }
  catch { storageUnavailable = true }
})()
export const resourcePackCache: PackCache = {
  async get(hash) { await cacheReady; return selected.get(hash) },
  async put(hash, bytes) { await cacheReady; return selected.put(hash, bytes) },
  async delete(hash) { await cacheReady; await selected.delete(hash) },
  async clear() { await clearResourcePackCache() },
  async getSizeBytes() { await cacheReady; return selected.getSizeBytes() },
}
export async function resourcePackCacheStatus(): Promise<{bytes: number; budgetBytes: number; persistence: 'indexeddb' | 'memory'; storageUnavailable: boolean}> {
  await cacheReady
  return {bytes: await selected.getSizeBytes(), budgetBytes: memoryCache.budgetBytes, persistence: selected === persistentCache ? 'indexeddb' : 'memory', storageUnavailable}
}
export async function clearResourcePackCache(): Promise<void> {
  await cacheReady
  memoryCache.clear()
  // Failure remains visible: an inaccessible existing disk cache must never be reported as cleared.
  if (persistenceAvailable) await persistentCache.clear()
}
/** A future verified gameplay adapter supplies format support and the actual renderer application. */
export function createBrowserResourcePackStack(policy: DownloadPolicy, renderer: RendererAdapter): ResourcePackStack {
  return new ResourcePackStack(policy, renderer, resourcePackCache, validateArchiveOffThread)
}
export { validateArchiveOffThread }
export { IndexedDbPackCache, RESOURCE_CACHE_DATABASE } from '../../../packages/resource-packs/indexeddb-cache.js'
