import { createHash, timingSafeEqual } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { request as httpsRequest, type RequestOptions } from 'node:https'
import type { ClientRequest, IncomingMessage } from 'node:http'
import type { LookupFunction } from 'node:net'
import { validateResourcePackHosts, type GatewayConfig } from './config.js'
import { GameplayAuthority, type ConnectionLease } from './gameplay-authority.js'
import { validatePublicAddress } from './status.js'

export interface ServerResourcePackOffer {id: string; url: string; sha1: string; required: boolean}
export interface ResourcePackDownload {bytes: Buffer; sha1: string; signal: AbortSignal; release: () => void}
interface Address {address: string; family: number}
interface Dependencies {
  /** Isolated test injection only; HTTP/environment input can never select a resolver or connection factory. */
  resolve?: (hostname: string) => Promise<Address[]>
  request?: (url: URL, options: RequestOptions, response: (message: IncomingMessage) => void) => ClientRequest
}
interface LeaseOffers {lease: ConnectionLease; offers: Map<string, Readonly<ServerResourcePackOffer>>; abort: () => void}
export class ResourcePackError extends Error {
  constructor(readonly code: 'HOST_POLICY' | 'UNREGISTERED' | 'CAPACITY' | 'CANCELLED' | 'TIMEOUT' | 'DOWNLOAD' | 'SIZE' | 'HASH', message: string) {super(message); this.name = 'ResourcePackError'}
}
const packId = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
/** Retrieves only real server-registered packs. It is not a client-selected HTTP proxy. */
export class ResourcePackService {
  readonly allowedHosts: readonly string[]
  readonly #leases = new Map<string, LeaseOffers>()
  readonly #downloads = new Map<string, AbortController>()
  readonly #downloadIds = new Map<string, string>()
  readonly #resolve: NonNullable<Dependencies['resolve']>
  readonly #request: NonNullable<Dependencies['request']>
  constructor(readonly authority: GameplayAuthority, readonly config: GatewayConfig, dependencies: Dependencies = {}) {
    this.allowedHosts = validateResourcePackHosts(config.resourcePackHosts.join(','))
    this.#resolve = dependencies.resolve || (hostname => lookup(hostname, {all: true, verbatim: true}))
    this.#request = dependencies.request || ((url, options, response) => httpsRequest(url, options, response))
  }
  private url(input: string): URL {
    if (typeof input !== 'string' || input.length > 8192) throw new ResourcePackError('HOST_POLICY', 'The server resource pack URL is invalid')
    let value: URL
    try { value = new URL(input) } catch { throw new ResourcePackError('HOST_POLICY', 'The server resource pack URL is invalid') }
    if (value.protocol !== 'https:' || value.username || value.password || value.hash || value.port && value.port !== '443'
      || !this.allowedHosts.includes(value.hostname) || value.hostname.endsWith('.')) throw new ResourcePackError('HOST_POLICY', 'The server resource pack host has not been approved')
    return value
  }
  register(leaseId: string, offer: ServerResourcePackOffer): Readonly<ServerResourcePackOffer> {
    const lease = this.authority.getLiveLease(leaseId)
    if (!lease || !packId(offer.id) || !/^[a-f0-9]{40}$/i.test(offer.sha1) || typeof offer.required !== 'boolean') throw new ResourcePackError('UNREGISTERED', 'The server resource pack offer is invalid or its session is no longer active')
    this.url(offer.url)
    let entry = this.#leases.get(leaseId)
    if (!entry) {
      const abort = () => this.remove(leaseId)
      entry = {lease, offers: new Map(), abort}; this.#leases.set(leaseId, entry)
      lease.signal.addEventListener('abort', abort, {once: true})
    }
    const id = offer.id.toLowerCase()
    if (entry.offers.size >= 16 && !entry.offers.has(id)) throw new ResourcePackError('CAPACITY', 'The server resource pack stack exceeds its limit')
    if (entry.offers.has(id) && this.#downloadIds.get(leaseId) === id) this.#downloads.get(leaseId)?.abort()
    const registered = Object.freeze({id, url: this.url(offer.url).href, sha1: offer.sha1.toLowerCase(), required: offer.required})
    entry.offers.set(id, registered)
    return registered
  }
  remove(leaseId: string, id?: string): void {
    const entry = this.#leases.get(leaseId)
    if (!entry) return
    if (id === undefined || this.#downloadIds.get(leaseId) === id.toLowerCase()) this.#downloads.get(leaseId)?.abort()
    if (id !== undefined) entry.offers.delete(id.toLowerCase()); else entry.offers.clear()
    if (!entry.offers.size) { entry.lease.signal.removeEventListener('abort', entry.abort); this.#leases.delete(leaseId) }
  }
  async download(lease: ConnectionLease, id: string, signal?: AbortSignal): Promise<ResourcePackDownload> {
    const entry = this.#leases.get(lease.id); const offer = entry?.offers.get(id.toLowerCase())
    if (!packId(id) || !entry || entry.lease !== lease || this.authority.getLiveLease(lease.id) !== lease || !offer) throw new ResourcePackError('UNREGISTERED', 'This resource pack was not offered to the active session')
    if (this.#downloads.size >= 2 || this.#downloads.has(lease.id)) throw new ResourcePackError('CAPACITY', 'Resource pack downloads are busy; try again shortly')
    const controller = new AbortController(); this.#downloads.set(lease.id, controller)
    this.#downloadIds.set(lease.id, offer.id)
    let timeout = false
    let delivered = false, released = false
    const abort = () => controller.abort()
    const release = () => {
      if (released) return
      released = true; clearTimeout(timer); lease.signal.removeEventListener('abort', abort); signal?.removeEventListener('abort', abort)
      controller.signal.removeEventListener('abort', release)
      if (this.#downloads.get(lease.id) === controller) { this.#downloads.delete(lease.id); this.#downloadIds.delete(lease.id) }
    }
    lease.signal.addEventListener('abort', abort, {once: true}); signal?.addEventListener('abort', abort, {once: true})
    const timer = setTimeout(() => { timeout = true; controller.abort() }, this.config.resourcePackTimeoutMs)
    controller.signal.addEventListener('abort', release, {once: true})
    if (signal?.aborted || lease.signal.aborted) controller.abort()
    try {
      let url = this.url(offer.url)
      for (let redirects = 0; redirects <= 3; redirects++) {
        const result = await this.retrieve(url, controller.signal)
        if ('location' in result) {
          if (redirects === 3) throw new ResourcePackError('DOWNLOAD', 'The server resource pack exceeded its redirect limit')
          url = this.url(new URL(result.location, url).href); continue
        }
        const actual = createHash('sha1').update(result.bytes).digest()
        if (!timingSafeEqual(actual, Buffer.from(offer.sha1, 'hex'))) throw new ResourcePackError('HASH', 'The server resource pack did not match its required content hash')
        if (controller.signal.aborted || this.authority.getLiveLease(lease.id) !== lease || entry.offers.get(offer.id) !== offer) throw new ResourcePackError('CANCELLED', 'Resource pack preparation was cancelled')
        delivered = true
        return {bytes: result.bytes, sha1: offer.sha1, signal: controller.signal, release}
      }
      throw new ResourcePackError('DOWNLOAD', 'The server resource pack could not be retrieved')
    } catch (error) {
      if (controller.signal.aborted) throw new ResourcePackError(timeout ? 'TIMEOUT' : 'CANCELLED', timeout ? 'The server resource pack download timed out' : 'Resource pack preparation was cancelled')
      if (error instanceof ResourcePackError) throw error
      throw new ResourcePackError('DOWNLOAD', 'The server resource pack could not be retrieved')
    } finally { if (!delivered) release() }
  }
  private async addresses(hostname: string, signal: AbortSignal): Promise<Address[]> {
    if (signal.aborted) throw new ResourcePackError('CANCELLED', 'Resource pack preparation was cancelled')
    const addresses = await new Promise<Address[]>((resolve, reject) => {
      const abort = () => reject(new ResourcePackError('CANCELLED', 'Resource pack preparation was cancelled'))
      signal.addEventListener('abort', abort, {once: true})
      void this.#resolve(hostname).then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
      if (signal.aborted) abort()
    })
    if (!addresses.length || addresses.length > 32 || addresses.some(address => ![4, 6].includes(address.family) || !validatePublicAddress(address.address))) throw new ResourcePackError('HOST_POLICY', 'The server resource pack host did not resolve to an approved public address')
    return addresses.map(address => Object.freeze({...address}))
  }
  private async retrieve(url: URL, signal: AbortSignal): Promise<{location: string} | {bytes: Buffer}> {
    const addresses = await this.addresses(url.hostname, signal)
    const pinnedLookup: LookupFunction = (_hostname, options, callback) => {
      if (options.all) callback(null, addresses)
      else { const selected = addresses.find(address => address.family === options.family) || addresses.find(address => address.family === 4) || addresses[0]!; callback(null, selected.address, selected.family) }
    }
    if (signal.aborted) throw new ResourcePackError('CANCELLED', 'Resource pack preparation was cancelled')
    return new Promise((resolve, reject) => {
      let settled = false, response: IncomingMessage | undefined, request: ClientRequest | undefined
      const finish = (error?: ResourcePackError, result?: {location: string} | {bytes: Buffer}) => {
        if (settled) return
        settled = true; signal.removeEventListener('abort', abort)
        response?.destroy(); request?.destroy()
        if (error) reject(error); else if (result) resolve(result); else reject(new ResourcePackError('DOWNLOAD', 'The server resource pack could not be retrieved'))
      }
      const abort = () => finish(new ResourcePackError('CANCELLED', 'Resource pack preparation was cancelled'))
      signal.addEventListener('abort', abort, {once: true})
      try {
        request = this.#request(url, {method: 'GET', agent: false, lookup: pinnedLookup, servername: url.hostname, rejectUnauthorized: true,
          headers: {Accept: 'application/zip, application/octet-stream', 'Accept-Encoding': 'identity', 'User-Agent': 'UGN-WebPlay-resource-pack/0.1'}}, message => {
          response = message
          if (settled) { message.destroy(); return }
          const status = message.statusCode || 0
          if ([301, 302, 303, 307, 308].includes(status)) {
            const location = message.headers.location
            if (!location || location.length > 8192) finish(new ResourcePackError('DOWNLOAD', 'The server resource pack redirect is invalid'))
            else finish(undefined, {location})
            return
          }
          if (status !== 200 || message.headers['content-encoding'] && message.headers['content-encoding'] !== 'identity') { finish(new ResourcePackError('DOWNLOAD', 'The server resource pack download is unavailable')); return }
          const length = message.headers['content-length']
          const total = length === undefined ? undefined : /^\d+$/.test(length) ? Number(length) : Number.NaN
          if (total !== undefined && (!Number.isSafeInteger(total) || total > this.config.resourcePackMaxBytes)) { finish(new ResourcePackError('SIZE', 'The server resource pack exceeds its download limit')); return }
          const chunks: Buffer[] = []; let received = 0
          message.on('data', (chunk: Buffer) => {
            if (settled) return
            received += chunk.length
            if (received > this.config.resourcePackMaxBytes || total !== undefined && received > total) { finish(new ResourcePackError('SIZE', 'The server resource pack exceeds its download limit')); return }
            chunks.push(Buffer.from(chunk))
          })
          message.once('error', () => finish(new ResourcePackError('DOWNLOAD', 'The server resource pack download ended unexpectedly')))
          message.once('aborted', () => finish(new ResourcePackError('DOWNLOAD', 'The server resource pack download ended unexpectedly')))
          message.once('end', () => {
            if (total !== undefined && received !== total || !message.complete) { finish(new ResourcePackError('SIZE', 'The server resource pack download was incomplete')); return }
            finish(undefined, {bytes: Buffer.concat(chunks, received)})
          })
        })
        request.once('error', () => finish(new ResourcePackError('DOWNLOAD', 'The server resource pack download is unavailable')))
        request.setTimeout(15_000, () => finish(new ResourcePackError('TIMEOUT', 'The server resource pack connection timed out')))
        request.end()
      } catch { finish(new ResourcePackError('DOWNLOAD', 'The server resource pack download is unavailable')) }
      if (signal.aborted) abort()
    })
  }
  close(): void { for (const controller of this.#downloads.values()) controller.abort(); for (const id of this.#leases.keys()) this.remove(id) }
}
