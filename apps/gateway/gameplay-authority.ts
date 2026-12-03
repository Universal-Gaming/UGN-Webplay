import { randomBytes } from 'node:crypto'
import type { GatewayConfig } from './config.js'
import { SessionStore, hashSecret, safeEqual, type Profile, type SessionMetadata } from './sessions.js'

export const SESSION_JOIN_ENDPOINT = 'https://sessionserver.mojang.com/session/minecraft/join'
const opaque = () => randomBytes(32).toString('base64url')
const validSecret = (value: string) => /^[A-Za-z0-9_-]{43}$/.test(value)
interface Grant {sessionHash: string; origin: string; expiresAt: number}
interface Handoff extends Grant {nonceHash: string}
interface Ticket extends Grant {authorizationHash?: string}
export interface ConnectionLease {id: string; profile: Readonly<Profile>; signal: AbortSignal}
interface ActiveLease {lease: ConnectionLease; sessionHash: string; authorizationHash?: string; controller: AbortController; expiresAt: number; state: 'pending' | 'joining' | 'joined'}
export class AdmissionError extends Error {
  constructor(readonly code: 'UNAUTHORIZED' | 'EXPIRED' | 'ORIGIN' | 'CAPACITY' | 'REPLAY' | 'JOIN_FAILED', message: string) {super(message); this.name = 'AdmissionError'}
}
/** Node-only authority. No service credential leaves this object or its session store. */
export class GameplayAuthority {
  readonly #handoffs = new Map<string, Handoff>()
  readonly #authorizations = new Map<string, Grant>()
  readonly #tickets = new Map<string, Ticket>()
  readonly #leases = new Map<string, ActiveLease>()
  readonly #unsubscribe: () => void
  readonly #timer: ReturnType<typeof setInterval>
  readonly #origins: ReadonlySet<string>
  constructor(readonly sessions: SessionStore, readonly config: GatewayConfig, readonly fetcher: typeof fetch = fetch, readonly now: () => number = Date.now) {
    this.#origins = new Set([...config.returnUrls].map(url => new URL(url).origin))
    this.#unsubscribe = sessions.onInvalidated(hash => this.revokeSession(hash))
    this.#timer = setInterval(() => this.prune(), 10_000); this.#timer.unref()
  }
  private origin(origin: string): void { if (!this.#origins.has(origin)) throw new AdmissionError('ORIGIN', 'Frontend origin is not authorized') }
  private current(hash: string, fresh = true): SessionMetadata {
    const session = this.sessions.getByHash(hash)
    if (!session || fresh && !this.sessions.credentialExpiresAt(hash)) throw new AdmissionError('EXPIRED', 'Current Microsoft and Minecraft authentication is required')
    return session
  }
  private bounded(): void {
    this.prune()
    if (this.#handoffs.size + this.#authorizations.size + this.#tickets.size >= 5000) throw new AdmissionError('CAPACITY', 'Connection authorization capacity is reached')
  }
  createHandoff(sessionSecret: string, origin: string, nonce: string): {handoff: string; expiresAt: number} {
    this.origin(origin); this.bounded()
    const session = this.sessions.get(sessionSecret)
    if (!session || !validSecret(nonce)) throw new AdmissionError('UNAUTHORIZED', 'Session handoff could not be verified')
    this.current(session.hash)
    const handoff = opaque(); const expiresAt = Math.min(this.now() + 60_000, session.expiresAt)
    this.#handoffs.set(hashSecret(handoff), {sessionHash: session.hash, origin, nonceHash: hashSecret(nonce), expiresAt})
    return {handoff, expiresAt}
  }
  redeemHandoff(handoff: string, origin: string, nonce: string): {authorization: string; expiresAt: number; profile: Profile; remembered: boolean} {
    this.origin(origin); this.bounded()
    if (!validSecret(handoff) || !validSecret(nonce)) throw new AdmissionError('UNAUTHORIZED', 'Session handoff is invalid')
    const key = hashSecret(handoff); const grant = this.#handoffs.get(key)
    if (!grant || grant.expiresAt <= this.now()) { this.#handoffs.delete(key); throw new AdmissionError('EXPIRED', 'Session handoff expired or was already used') }
    if (grant.origin !== origin || !safeEqual(grant.nonceHash, hashSecret(nonce))) throw new AdmissionError('UNAUTHORIZED', 'Session handoff does not belong to this browser request')
    this.#handoffs.delete(key)
    const session = this.current(grant.sessionHash)
    const authorization = opaque(); const expiresAt = Math.min(this.now() + 5 * 60_000, session.expiresAt, this.sessions.credentialExpiresAt(session.hash) || 0)
    this.#authorizations.set(hashSecret(authorization), {sessionHash: session.hash, origin, expiresAt})
    return {authorization, expiresAt, profile: {...session.profile}, remembered: session.remembered}
  }
  browserSession(authorization: string, origin: string): SessionMetadata {
    this.origin(origin)
    if (!validSecret(authorization)) throw new AdmissionError('UNAUTHORIZED', 'Browser authorization is invalid')
    const grant = this.#authorizations.get(hashSecret(authorization))
    if (!grant || grant.expiresAt <= this.now() || grant.origin !== origin) throw new AdmissionError('EXPIRED', 'Browser authorization expired')
    return this.current(grant.sessionHash)
  }
  issueTicket(authorization: string, origin: string): {ticket: string; expiresAt: number; profile: Profile} {
    const session = this.browserSession(authorization, origin)
    return this.issueTicketForHash(session.hash, origin, hashSecret(authorization))
  }
  issueCookieTicket(sessionSecret: string, origin: string): {ticket: string; expiresAt: number; profile: Profile} {
    this.origin(origin)
    const session = this.sessions.get(sessionSecret)
    if (!session) throw new AdmissionError('UNAUTHORIZED', 'A verified session is required')
    return this.issueTicketForHash(session.hash, origin)
  }
  private issueTicketForHash(hash: string, origin: string, authorizationHash?: string): {ticket: string; expiresAt: number; profile: Profile} {
    this.bounded(); const session = this.current(hash)
    if ([...this.#tickets.values()].filter(grant => grant.sessionHash === hash).length >= 3) throw new AdmissionError('CAPACITY', 'Too many pending connection attempts')
    const ticket = opaque(); const expiresAt = Math.min(this.now() + 30_000, session.expiresAt, this.sessions.credentialExpiresAt(hash) || 0)
    this.#tickets.set(hashSecret(ticket), {sessionHash: hash, origin, expiresAt, authorizationHash})
    return {ticket, expiresAt, profile: {...session.profile}}
  }
  consume(ticket: string, origin: string): ConnectionLease {
    this.origin(origin); this.prune()
    if (!validSecret(ticket)) throw new AdmissionError('UNAUTHORIZED', 'Connection authorization is invalid')
    const key = hashSecret(ticket); const grant = this.#tickets.get(key)
    if (!grant) throw new AdmissionError('REPLAY', 'Connection authorization expired or was already used')
    this.#tickets.delete(key)
    if (grant.expiresAt <= this.now() || grant.origin !== origin) throw new AdmissionError('UNAUTHORIZED', 'Connection authorization does not match this connection')
    const session = this.current(grant.sessionHash)
    if (this.#leases.size >= this.config.maxConnections || [...this.#leases.values()].filter(active => active.lease.profile.id === session.profile.id).length >= this.config.maxConnectionsPerProfile) throw new AdmissionError('CAPACITY', 'Connection capacity is reached for this profile')
    const id = opaque(); const controller = new AbortController()
    const lease = Object.freeze({id, profile: Object.freeze({...session.profile}), signal: controller.signal})
    this.#leases.set(id, {lease, sessionHash: session.hash, authorizationHash: grant.authorizationHash, controller, expiresAt: Math.min(this.now() + 30_000, session.expiresAt), state: 'pending'})
    return lease
  }
  /** Called only by the trusted fixed-destination transport after parsing the server's encryption challenge. */
  async joinServer(leaseId: string, serverHash: string): Promise<void> {
    const active = this.#leases.get(leaseId)
    if (!active || active.state !== 'pending' || active.expiresAt <= this.now() || active.controller.signal.aborted) throw new AdmissionError('REPLAY', 'Connection identity cannot be reused')
    if (!/^-?[0-9a-f]{1,40}$/.test(serverHash)) { this.release(leaseId); throw new AdmissionError('JOIN_FAILED', 'Server authentication challenge is invalid') }
    active.state = 'joining'
    try {
      await this.sessions.withCredential(active.sessionHash, async (profile, credential) => {
        if (profile.id !== active.lease.profile.id || profile.name !== active.lease.profile.name) throw new AdmissionError('UNAUTHORIZED', 'Connection profile changed')
        const response = await this.fetcher(SESSION_JOIN_ENDPOINT, {method: 'POST', redirect: 'error',
          headers: {'Content-Type': 'application/json', Accept: 'application/json'},
          body: JSON.stringify({accessToken: credential.accessToken, selectedProfile: profile.id, serverId: serverHash}),
          signal: AbortSignal.any([active.controller.signal, AbortSignal.timeout(8000)])})
        await response.body?.cancel()
        if (response.status === 401 || response.status === 403) this.sessions.invalidateCredential(active.sessionHash)
        if (response.status !== 204) throw new AdmissionError('JOIN_FAILED', 'Minecraft online-mode authentication was rejected')
      })
      this.current(active.sessionHash)
      if (active.controller.signal.aborted || this.#leases.get(leaseId) !== active || active.expiresAt <= this.now()) throw new AdmissionError('EXPIRED', 'Connection authorization was revoked')
      active.state = 'joined'; active.expiresAt = this.current(active.sessionHash, false).expiresAt
    } catch { this.release(leaseId); throw new AdmissionError('JOIN_FAILED', 'Minecraft online-mode authentication could not be verified') }
  }
  release(leaseId: string): void {
    const active = this.#leases.get(leaseId); if (!active) return
    this.#leases.delete(leaseId); active.controller.abort()
    if (active.authorizationHash) {
      const grant = this.#authorizations.get(active.authorizationHash)
      if (grant && grant.expiresAt <= this.now() && !this.hasBoundLease(active.authorizationHash)) this.#authorizations.delete(active.authorizationHash)
    }
  }
  /** Registered resource offers are accepted only after this lease completed online-mode session authentication. */
  getLiveLease(leaseId: string): ConnectionLease | undefined {
    const active = this.#leases.get(leaseId)
    if (!active || active.state !== 'joined' || active.expiresAt <= this.now() || active.controller.signal.aborted || !this.sessions.getByHash(active.sessionHash)) return undefined
    return active.lease
  }
  authorizeLease(leaseId: string, authorization: string, origin: string): ConnectionLease {
    this.origin(origin)
    if (!validSecret(authorization)) throw new AdmissionError('UNAUTHORIZED', 'Resource pack authorization is invalid')
    const hash = hashSecret(authorization), grant = this.#authorizations.get(hash), active = this.#leases.get(leaseId)
    // An expired admission grant has this one remaining scope: registered packs
    // on the already authenticated lease created from this exact grant.
    if (!grant || grant.origin !== origin || !active || active.authorizationHash !== hash) throw new AdmissionError('UNAUTHORIZED', 'Resource pack authorization does not belong to this connection')
    return this.matchLease(leaseId, grant.sessionHash)
  }
  authorizeCookieLease(leaseId: string, sessionSecret: string, origin: string): ConnectionLease {
    this.origin(origin)
    const session = this.sessions.get(sessionSecret)
    if (!session) throw new AdmissionError('UNAUTHORIZED', 'Resource pack session is invalid')
    return this.matchLease(leaseId, session.hash)
  }
  private matchLease(leaseId: string, sessionHash: string): ConnectionLease {
    const active = this.#leases.get(leaseId); const lease = this.getLiveLease(leaseId)
    if (!active || !lease || active.sessionHash !== sessionHash) throw new AdmissionError('UNAUTHORIZED', 'Resource pack does not belong to this active session')
    return lease
  }
  private hasBoundLease(authorizationHash: string): boolean {
    return [...this.#leases.values()].some(active => active.authorizationHash === authorizationHash && active.expiresAt > this.now() && !active.controller.signal.aborted && !!this.sessions.getByHash(active.sessionHash))
  }
  revokeSession(hash: string): void {
    for (const collection of [this.#handoffs, this.#authorizations, this.#tickets]) for (const [key, grant] of collection) if (grant.sessionHash === hash) collection.delete(key)
    for (const [id, active] of this.#leases) if (active.sessionHash === hash) this.release(id)
  }
  prune(): void {
    for (const collection of [this.#handoffs, this.#tickets]) for (const [key, grant] of collection) if (grant.expiresAt <= this.now() || !this.sessions.getByHash(grant.sessionHash)) collection.delete(key)
    for (const [key, grant] of this.#authorizations) if (!this.sessions.getByHash(grant.sessionHash) || grant.expiresAt <= this.now() && !this.hasBoundLease(key)) this.#authorizations.delete(key)
    for (const [id, active] of this.#leases) if (active.expiresAt <= this.now() || !this.sessions.getByHash(active.sessionHash)) this.release(id)
  }
  dispose(): void { clearInterval(this.#timer); this.#unsubscribe(); for (const id of this.#leases.keys()) this.release(id); this.#handoffs.clear(); this.#authorizations.clear(); this.#tickets.clear() }
}
export function createGameplayAuthority(sessions: SessionStore, config: GatewayConfig, fetcher?: typeof fetch, now?: () => number): GameplayAuthority {
  return new GameplayAuthority(sessions, config, fetcher, now)
}
