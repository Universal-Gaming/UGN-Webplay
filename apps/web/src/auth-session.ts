export interface BrowserIdentity {profile: {id: string; name: string}; remembered: boolean; expiresAt: number}
export interface BrowserConnectionTicket {ticket: string; profile: {id: string; name: string}; expiresAt: number}
export class AuthSessionError extends Error {
  constructor(readonly code: 'CONFIGURATION' | 'BLOCKED' | 'CLOSED' | 'CANCELLED' | 'TIMEOUT' | 'EXPIRED' | 'UNAVAILABLE' | 'INVALID_RESPONSE', message: string) {super(message); this.name = 'AuthSessionError'}
}
const validOpaque = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value)
function profile(value: unknown): value is BrowserIdentity['profile'] {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Record<string, unknown>
  return typeof candidate.id === 'string' && /^[0-9a-f]{32}$/.test(candidate.id) && typeof candidate.name === 'string' && /^[A-Za-z0-9_]{3,16}$/.test(candidate.name)
}
function nonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
const loopback = (host: string) => ['localhost', '127.0.0.1', '[::1]'].includes(host)
/** Gateway authorizations are deliberately memory-only; no service credential reaches this class. */
export class BrowserAuthSession {
  readonly #gateway: string
  readonly #returnTo: string
  readonly #fetch: typeof fetch
  readonly #now: () => number
  #authorization: string | undefined
  #packAuthorization: string | undefined
  #identity: BrowserIdentity | null = null
  #cancelPending: (() => void) | undefined
  #expiryTimer: ReturnType<typeof setTimeout> | undefined
  constructor(options: {gatewayUrl: string; returnTo: string; fetch?: typeof fetch; now?: () => number}) {
    const gateway = new URL(options.gatewayUrl); const returnTo = new URL(options.returnTo)
    if (gateway.username || gateway.password || gateway.pathname !== '/' || gateway.search || gateway.hash
      || gateway.protocol !== 'https:' && !(gateway.protocol === 'http:' && loopback(gateway.hostname) && loopback(location.hostname))
      || returnTo.origin !== location.origin || returnTo.username || returnTo.password || returnTo.search || returnTo.hash) throw new AuthSessionError('CONFIGURATION', 'The secure gateway configuration is invalid')
    this.#gateway = gateway.origin; this.#returnTo = returnTo.href; this.#fetch = options.fetch || fetch.bind(globalThis); this.#now = options.now || Date.now
  }
  current(): BrowserIdentity | null {
    if (!this.#identity || !this.#authorization || this.#identity.expiresAt <= this.#now()) { this.clear(true); return null }
    return {...this.#identity, profile: {...this.#identity.profile}}
  }
  headers(): Record<string, string> { return this.current() ? {Authorization: `Bearer ${this.#authorization}`} : {} }
  private clear(admissionOnly = false): void { this.#authorization = undefined; if (!admissionOnly) this.#packAuthorization = undefined; this.#identity = null; clearTimeout(this.#expiryTimer); this.#expiryTimer = undefined }
  private async request(path: string, options: {signal?: AbortSignal; headers?: Record<string, string>; body?: unknown} = {}): Promise<Record<string, unknown>> {
    if (options.signal?.aborted) throw new AuthSessionError('CANCELLED', 'Secure launch was cancelled')
    const signal = AbortSignal.any([AbortSignal.timeout(15_000), ...(options.signal ? [options.signal] : [])])
    try {
      const response = await this.#fetch(`${this.#gateway}${path}`, {method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store', signal,
        headers: {...(options.body === undefined ? {} : {'Content-Type': 'application/json'}), ...options.headers}, ...(options.body === undefined ? {} : {body: JSON.stringify(options.body)})})
      if (!response.ok || !response.body) { await response.body?.cancel(); if (response.status === 401) { this.clear(); throw new AuthSessionError('EXPIRED', 'Your browser authorization expired. Open secure launch again.') } throw new AuthSessionError('UNAVAILABLE', 'The secure gateway could not complete this request') }
      const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let size = 0
      try { for (;;) { const {value, done} = await reader.read(); if (done) break; size += value.length; if (size > 16_384) throw new AuthSessionError('INVALID_RESPONSE', 'The secure gateway returned an invalid response'); chunks.push(value) } }
      finally { try { await reader.cancel() } catch { /* A completed/aborted body may already be closed. */ } reader.releaseLock() }
      const bytes = new Uint8Array(size); let offset = 0; for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
      const result: unknown = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes))
      if (!result || typeof result !== 'object' || Array.isArray(result)) throw new AuthSessionError('INVALID_RESPONSE', 'The secure gateway returned an invalid response')
      return result as Record<string, unknown>
    } catch (error) {
      if (error instanceof AuthSessionError) throw error
      if (options.signal?.aborted) throw new AuthSessionError('CANCELLED', 'Secure launch was cancelled')
      throw new AuthSessionError(signal.aborted ? 'TIMEOUT' : 'UNAVAILABLE', 'The secure gateway could not complete this request')
    }
  }
  signIn(options: {remember?: boolean; signal?: AbortSignal; switchAccount?: boolean} = {}): Promise<BrowserIdentity> {
    if (options.signal?.aborted) return Promise.reject(new AuthSessionError('CANCELLED', 'Secure launch was cancelled'))
    if (!options.switchAccount) { const current = this.current(); if (current) return Promise.resolve(current) }
    this.#cancelPending?.()
    this.#packAuthorization = undefined
    // A fresh sign-in replaces any old connection's restricted pack capability.
    if (!options.switchAccount) this.clear()
    const challenge = nonce()
    const url = new URL('/launch', this.#gateway)
    url.search = new URLSearchParams({popup: '1', returnTo: this.#returnTo, remember: options.remember === false ? '0' : '1', intent: 'play', ...(options.switchAccount ? {switch: '1'} : {})}).toString()
    // Reserve the window before awaiting anything, while the caller still has a user gesture.
    const popup = window.open('about:blank', `ugn-auth-${crypto.randomUUID()}`, 'popup,width=560,height=760')
    if (!popup) return Promise.reject(new AuthSessionError('BLOCKED', 'Allow the secure Microsoft sign-in popup, then try again.'))
    return new Promise((resolve, reject) => {
      let finished = false, redeeming = false
      const controller = new AbortController()
      const finish = (identity?: BrowserIdentity, error?: AuthSessionError): void => {
        if (finished) return
        finished = true; clearInterval(closed); clearTimeout(timeout); controller.abort()
        window.removeEventListener('message', message); options.signal?.removeEventListener('abort', cancelled)
        if (this.#cancelPending === cancelled) this.#cancelPending = undefined
        try { popup.close() } catch { /* Browser policy may already have closed this window. */ }
        if (identity) resolve(identity); else reject(error || new AuthSessionError('CANCELLED', 'Secure launch was cancelled'))
      }
      const cancelled = (): void => finish(undefined, new AuthSessionError('CANCELLED', 'Secure launch was cancelled'))
      const message = (event: MessageEvent<unknown>): void => {
        if (event.origin !== this.#gateway || event.source !== popup || !event.data || typeof event.data !== 'object') return
        const data = event.data as Record<string, unknown>
        if (data.type === 'ugn:broker-ready') { popup.postMessage({type: 'ugn:broker-request', nonce: challenge}, this.#gateway); return }
        if (data.type !== 'ugn:session-handoff' || redeeming || data.nonce !== challenge || !validOpaque(data.handoff)) return
        redeeming = true
        void this.request('/api/handoff/redeem', {signal: controller.signal, body: {handoff: data.handoff, nonce: challenge}}).then(result => {
          if (finished) return
          if (!validOpaque(result.authorization) || !profile(result.profile) || typeof result.remembered !== 'boolean' || typeof result.expiresInMs !== 'number' || !Number.isSafeInteger(result.expiresInMs) || result.expiresInMs < 1000 || result.expiresInMs > 300_000) throw new AuthSessionError('INVALID_RESPONSE', 'The secure gateway returned an invalid session')
          this.#authorization = result.authorization
          this.#packAuthorization = result.authorization
          this.#identity = {profile: {...result.profile}, remembered: result.remembered, expiresAt: this.#now() + result.expiresInMs - 500}
          clearTimeout(this.#expiryTimer); this.#expiryTimer = setTimeout(() => this.clear(true), result.expiresInMs - 500)
          finish(this.current() || undefined)
        }).catch(error => finish(undefined, error instanceof AuthSessionError ? error : new AuthSessionError('UNAVAILABLE', 'The browser session could not be verified')))
      }
      const closed = setInterval(() => { if (popup.closed && !redeeming) finish(undefined, new AuthSessionError('CLOSED', 'The sign-in window closed or was separated by browser security. Sign-in may have completed; reopen secure launch to continue.')) }, 300)
      const timeout = setTimeout(() => finish(undefined, new AuthSessionError('TIMEOUT', 'Secure sign-in expired. Open secure launch and try again.')), 10 * 60_000)
      this.#cancelPending = cancelled
      window.addEventListener('message', message); options.signal?.addEventListener('abort', cancelled, {once: true})
      if (options.signal?.aborted) { cancelled(); return }
      const navigate = (): void => { if (!finished) { try { popup.location.href = url.href } catch { finish(undefined, new AuthSessionError('UNAVAILABLE', 'The sign-in window could not open the secure gateway')) } } }
      if (options.switchAccount && this.current()) void this.revokeCurrent(controller.signal).then(navigate, error => finish(undefined, error instanceof AuthSessionError ? error : new AuthSessionError('UNAVAILABLE', 'Previous account sign-out could not be verified')))
      else navigate()
    })
  }
  async requestConnectionTicket(signal?: AbortSignal): Promise<BrowserConnectionTicket> {
    const identity = this.current()
    if (!identity) throw new AuthSessionError('EXPIRED', 'Open secure launch before connecting')
    const result = await this.request('/api/connection-ticket', {signal, headers: this.headers()})
    if (!validOpaque(result.ticket) || !profile(result.profile) || result.profile.id !== identity.profile.id || result.profile.name !== identity.profile.name
      || typeof result.expiresInMs !== 'number' || !Number.isSafeInteger(result.expiresInMs) || result.expiresInMs < 1 || result.expiresInMs > 30_000) throw new AuthSessionError('INVALID_RESPONSE', 'The gateway returned an invalid connection authorization')
    return {ticket: result.ticket, profile: {...result.profile}, expiresAt: this.#now() + result.expiresInMs}
  }
  async fetchResourcePack(leaseId: string, packId: string, signal?: AbortSignal, onProgress?: (downloaded: number, total: number | null) => void): Promise<ArrayBuffer> {
    if (!validOpaque(leaseId) || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(packId)) throw new AuthSessionError('INVALID_RESPONSE', 'The resource pack request is invalid')
    // The gateway accepts this capability after admission expiry only for packs
    // registered on its originating live, online-mode authenticated lease.
    const headers: Record<string, string> = this.#packAuthorization ? {Authorization: `Bearer ${this.#packAuthorization}`} : {}
    if (!headers.Authorization) throw new AuthSessionError('EXPIRED', 'Open secure launch before downloading server resources')
    if (signal?.aborted) throw new AuthSessionError('CANCELLED', 'Resource pack download was cancelled')
    const cancellation = AbortSignal.any([AbortSignal.timeout(300_000), ...(signal ? [signal] : [])])
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
    try {
      const response = await this.#fetch(`${this.#gateway}/api/resource-packs/${leaseId}/${packId.toLowerCase()}`, {method: 'GET', credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer', headers, signal: cancellation})
      if (!response.ok || !response.body) { await response.body?.cancel(); if (response.status === 401) { this.clear(); throw new AuthSessionError('EXPIRED', 'The resource session expired. Open secure launch again.') } throw new AuthSessionError('UNAVAILABLE', 'The registered server resource pack could not be downloaded') }
      const length = response.headers.get('content-length')
      const total = length === null ? null : /^\d+$/.test(length) ? Number(length) : Number.NaN
      if (total !== null && (!Number.isSafeInteger(total) || total > 268_435_456)) { await response.body.cancel(); throw new AuthSessionError('INVALID_RESPONSE', 'The server resource pack exceeds the browser download limit') }
      const chunks: Uint8Array[] = []; let downloaded = 0
      reader = response.body.getReader(); onProgress?.(downloaded, total)
      for (;;) {
        const {done, value} = await reader.read(); if (done) break
        downloaded += value.length
        if (downloaded > 268_435_456 || total !== null && downloaded > total) throw new AuthSessionError('INVALID_RESPONSE', 'The server resource pack exceeds the browser download limit')
        chunks.push(value); onProgress?.(downloaded, total)
      }
      if (total !== null && downloaded !== total) throw new AuthSessionError('INVALID_RESPONSE', 'The server resource pack download was incomplete')
      const bytes = new Uint8Array(downloaded); let offset = 0
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
      return bytes.buffer
    } catch (error) {
      if (error instanceof AuthSessionError) throw error
      throw new AuthSessionError(signal?.aborted ? 'CANCELLED' : cancellation.aborted ? 'TIMEOUT' : 'UNAVAILABLE', 'The registered server resource pack download could not complete')
    } finally { if (reader) { try { await reader.cancel() } catch { /* The response may already have completed or been aborted. */ } reader.releaseLock() } }
  }
  private async revokeCurrent(signal?: AbortSignal): Promise<void> {
    const headers = this.headers()
    this.clear()
    if (!headers.Authorization) throw new AuthSessionError('EXPIRED', 'Open secure launch to sign out directly on the gateway')
    const result = await this.request('/auth/logout', {signal, headers})
    if (result.authenticated !== false || result.gameplayAuthorized !== false) throw new AuthSessionError('INVALID_RESPONSE', 'Gateway sign-out could not be verified; open secure launch to sign out directly')
  }
  async logout(signal?: AbortSignal): Promise<void> { this.#cancelPending?.(); await this.revokeCurrent(signal) }
  dispose(): void { this.#cancelPending?.(); this.clear() }
}
