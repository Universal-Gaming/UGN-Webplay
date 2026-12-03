import { MemoryPackCache, PackError, ResourcePackStack, validatePackUrl, type AppliedPack, type ArchiveValidator, type PackCache, type PackOffer } from 'ugn-resource-packs'
import { validateArchiveOffThread } from 'ugn-resource-pack-worker'

// Official 26.2 version.json: resource_major88, resource_minor0. Other
// formats require their own renderer acceptance, rather than trusting an offer.
export const NATIVE_RESOURCE_PACK_FORMATS = Object.freeze([88])
const uuidPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
const status = { loaded: 0, declined: 1, downloadFailed: 2, accepted: 3, downloaded: 4, invalidUrl: 5, reloadFailed: 6, discarded: 7 } as const

type NativeOffer = { uuid: string, url: string, hash: string, forced: boolean }
type Dependencies = {
  client: { write(name: string, value: { uuid: string, result: number }): void }
  approvedHosts: readonly string[]
  requestPack(id: string, signal?: AbortSignal): Promise<ArrayBuffer>
  apply(stack: readonly AppliedPack[], signal?: AbortSignal): Promise<void>
  confirm(required: boolean, signal: AbortSignal): Promise<boolean>
  notify(message: string): void
  disconnect(reason: string): void
  state(downloading: boolean, installing: boolean): void
  progress?(downloaded: number, total: number | null): void
  validator?: ArchiveValidator
  cache?: PackCache
}

/** Native UUID-bound responses, with no Mineflayer premature-success helpers.
 * The downloader can only request a previously admitted pack id from the parent.
 * Neither this module nor the worker ever fetches the offer's URL directly. */
export function createNativeResourcePackController(dependencies: Dependencies) {
  const hosts = Object.freeze([...dependencies.approvedHosts])
  let activeValidator: ArchiveValidator | undefined
  const actualValidator = dependencies.validator ?? validateArchiveOffThread
  const stack = new ResourcePackStack({ approvedHosts: hosts, timeoutMs: 300_000 }, {
    supportedPackFormats: NATIVE_RESOURCE_PACK_FORMATS,
    apply: dependencies.apply,
  }, dependencies.cache ?? new MemoryPackCache(), (bytes, options) => (activeValidator ?? actualValidator)(bytes, options))
  let ended = false
  let queued = 0
  let tail = Promise.resolve()
  const pending = new Map<string, AbortController>()
  const applied = new Set<string>()
  const send = (uuid: string, result: number) => {
    if (ended) return
    try { dependencies.client.write('resource_pack_receive', { uuid, result }) }
    catch { ended = true; dependencies.disconnect('The native resource pack response failed.'); throw new PackError('CONNECTION', 'The resource pack connection ended.') }
  }
  const queue = (work: () => Promise<void>): Promise<void> => {
    if (ended) return Promise.resolve()
    if (queued >= 16) { dependencies.disconnect('The server exceeded the resource pack offer limit.'); dispose(); return Promise.resolve() }
    queued++
    const operation = tail.then(work)
    tail = operation.catch(() => {}).finally(() => { queued-- })
    return tail
  }
  const decline = (id: string, required: boolean, message: string) => {
    send(id, status.declined)
    dependencies.notify(message)
    if (required && !ended) dependencies.disconnect('The required server resource pack was not applied.')
  }

  function offer(input: unknown): Promise<void> {
    if (ended) return Promise.resolve()
    const value = input as Partial<NativeOffer> | null
    if (!value || typeof value.uuid !== 'string' || !uuidPattern.test(value.uuid)
      || typeof value.url !== 'string' || value.url.length > 8192 || typeof value.hash !== 'string'
      || !/^[a-f0-9]{40}$/i.test(value.hash) || typeof value.forced !== 'boolean') {
      dependencies.disconnect('The server sent an invalid native resource pack offer.'); dispose(); return Promise.resolve()
    }
    const packet: NativeOffer = { uuid: value.uuid.toLowerCase(), url: value.url, hash: value.hash.toLowerCase(), forced: value.forced }
    try { validatePackUrl(packet.url, hosts) }
    catch { decline(packet.uuid, packet.forced, 'The server resource pack host has not been approved for WebPlay.'); return Promise.resolve() }
    if (pending.has(packet.uuid)) { dependencies.disconnect('The server repeated an unfinished resource pack offer.'); dispose(); return Promise.resolve() }
    const abort = new AbortController()
    pending.set(packet.uuid, abort)
    return queue(async () => {
      if (ended || abort.signal.aborted) { pending.delete(packet.uuid); return }
      let accepted = false
      try {
        if (!await dependencies.confirm(packet.forced, abort.signal)) {
          if (!abort.signal.aborted) decline(packet.uuid, packet.forced, 'The server resource pack was declined.')
          return
        }
        abort.signal.throwIfAborted()
        send(packet.uuid, status.accepted); accepted = true
        dependencies.state(true, true)
        const offer: PackOffer = { id: packet.uuid, url: packet.url, hash: { algorithm: 'SHA-1', hex: packet.hash }, required: packet.forced }
        // A fetch-compatible stream keeps the shared cap/hash/worker pipeline.
        // Its destination is a lease-bound pack UUID, never an arbitrary URL.
        const proxyFetch: typeof fetch = async (_url, init) => {
          // Preserve the downloader's own deadline as well as server removal:
          // a proxy adapter must honor the fetch AbortSignal it receives.
          const signal = init?.signal ?? abort.signal
          const bytes = await dependencies.requestPack(packet.uuid, signal)
          signal.throwIfAborted()
          abort.signal.throwIfAborted()
          if (!(bytes instanceof ArrayBuffer) || bytes.byteLength < 1 || bytes.byteLength > 256 * 1024 * 1024) throw new PackError('SIZE', 'The resource pack exceeds its download budget.')
          return new Response(bytes, { status: 200, headers: { 'content-length': String(bytes.byteLength), 'content-type': 'application/zip' } })
        }
        let downloaded = false
        const validator: ArchiveValidator = async (bytes, options) => {
          // ResourcePackStack verifies SHA1 before invoking the validator,
          // including cache hits. This is the real native DOWNLOADED boundary.
          if (!downloaded) { downloaded = true; dependencies.state(false, true); send(packet.uuid, status.downloaded) }
          return (dependencies.validator ?? validateArchiveOffThread)(bytes, options)
        }
        // A per-offer validator observes the verified download boundary. The
        // stack remains shared, preserving ordered replacement and rollback.
        activeValidator = validator
        await stack.add(offer, { signal: abort.signal, fetch: proxyFetch, onProgress: value => dependencies.progress?.(value.downloaded, value.total) })
        abort.signal.throwIfAborted()
        applied.add(packet.uuid)
        send(packet.uuid, status.loaded)
        dependencies.notify('The server resource pack is ready.')
      } catch (error) {
        if (ended) return
        if (abort.signal.aborted) {
          if (accepted) send(packet.uuid, status.discarded)
          return
        }
        const code = error instanceof PackError ? error.code : ''
        send(packet.uuid, code === 'APPLY' || code === 'PACK_FORMAT' || code === 'STACK_LIMIT' ? status.reloadFailed : status.downloadFailed)
        dependencies.notify(code === 'PACK_FORMAT' ? 'This resource pack uses a format that WebPlay has not verified.' : 'The server resource pack could not be verified and applied.')
        if (packet.forced) dependencies.disconnect('The required server resource pack could not be applied.')
      } finally {
        activeValidator = undefined
        pending.delete(packet.uuid)
        dependencies.state(false, false)
      }
    })
  }

  function remove(input: unknown): Promise<void> {
    const value = input as { uuid?: unknown } | null
    if (!value || (value.uuid !== undefined && value.uuid !== null && (typeof value.uuid !== 'string' || !uuidPattern.test(value.uuid)))) {
      dependencies.disconnect('The server sent an invalid resource pack removal.'); dispose(); return Promise.resolve()
    }
    const id = typeof value.uuid === 'string' ? value.uuid.toLowerCase() : undefined
    if (id) pending.get(id)?.abort()
    else for (const abort of pending.values()) abort.abort()
    return queue(async () => {
      if (ended) return
      dependencies.state(false, true)
      try {
        if (id) { await stack.remove(id); applied.delete(id) }
        else { await stack.clear(); applied.clear() }
      } catch {
        dependencies.notify('The server resource pack could not be removed safely.')
        dependencies.disconnect('The server resource pack reload failed.')
      } finally { dependencies.state(false, false) }
    })
  }
  function dispose() {
    if (ended && pending.size === 0) return
    ended = true
    for (const abort of pending.values()) abort.abort()
    pending.clear()
    dependencies.state(false, false)
    void tail.then(() => stack.clear()).catch(() => {})
  }
  return { offer, remove, dispose, idle: () => tail, get appliedIds() { return [...applied] } }
}
