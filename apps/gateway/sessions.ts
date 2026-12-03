import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { chmod, mkdir, open, readFile, rename, stat } from 'node:fs/promises'
import { dirname } from 'node:path'

export interface Profile { id: string; name: string }
export interface Credential { accessToken: string; expiresAt: number }
export interface SessionMetadata { hash: string; profile: Profile; createdAt: number; expiresAt: number; remembered: boolean }
const secret = () => randomBytes(32).toString('base64url')
export const hashSecret = (value: string) => createHash('sha256').update(value).digest('hex')
export function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left); const b = Buffer.from(right)
  return a.length === b.length && timingSafeEqual(a, b)
}
export function validProfile(value: unknown): value is Profile {
  if (!value || typeof value !== 'object') return false
  const p = value as Record<string, unknown>
  return typeof p.id === 'string' && /^[0-9a-f]{32}$/.test(p.id) && typeof p.name === 'string' && /^[A-Za-z0-9_]{3,16}$/.test(p.name)
}
export class SessionStore {
  readonly #sessions = new Map<string, SessionMetadata>()
  readonly #credentials = new Map<string, Credential>()
  readonly #csrfKey = randomBytes(32)
  readonly #invalidated = new Set<(hash: string) => void>()
  #write: Promise<void> = Promise.resolve()
  constructor(readonly path?: string, readonly now: () => number = Date.now) {}
  async load(): Promise<void> {
    if (!this.path) return
    let content: string
    try {
      if ((await stat(this.path)).size > 2_000_000) throw new Error('Remembered session store exceeds its limit')
      content = await readFile(this.path, 'utf8')
    } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw new Error('Cannot load remembered session store', {cause: error}) }
    if (Buffer.byteLength(content) > 2_000_000) throw new Error('Remembered session store exceeds its limit')
    const data: unknown = JSON.parse(content)
    if (!Array.isArray(data) || data.length > 5000) throw new Error('Invalid remembered session store')
    for (const entry of data) {
      if (!entry || typeof entry !== 'object') throw new Error('Invalid remembered session record')
      const s = entry as SessionMetadata
      if (!/^[a-f0-9]{64}$/.test(s.hash) || !validProfile(s.profile) || s.remembered !== true || !Number.isSafeInteger(s.createdAt) || !Number.isSafeInteger(s.expiresAt) || s.expiresAt <= s.createdAt || s.expiresAt - s.createdAt > 30 * 86400_000) throw new Error('Invalid remembered session metadata')
      if (s.expiresAt > this.now()) this.#sessions.set(s.hash, {hash: s.hash, profile: {id: s.profile.id, name: s.profile.name}, remembered: true, createdAt: s.createdAt, expiresAt: s.expiresAt})
    }
  }
  async create(profile: Profile, credential: Credential, remember: boolean, rememberDays = 30): Promise<string> {
    if (!validProfile(profile) || !credential.accessToken || credential.expiresAt <= this.now()) throw new Error('Cannot create unverified session')
    this.prune()
    if (this.#sessions.size >= 5000) throw new Error('Session capacity reached')
    const value = secret(); const hash = hashSecret(value); const now = this.now()
    this.#sessions.set(hash, {hash, profile: {id: profile.id, name: profile.name}, createdAt: now, expiresAt: now + (remember ? rememberDays * 86400_000 : 8 * 3600_000), remembered: remember})
    this.#credentials.set(hash, {accessToken: credential.accessToken, expiresAt: credential.expiresAt})
    try { await this.persist() } catch (error) { this.#sessions.delete(hash); this.#credentials.delete(hash); throw error }
    return value
  }
  get(value: string | undefined): SessionMetadata | undefined {
    if (!value || !/^[A-Za-z0-9_-]{43}$/.test(value)) return undefined
    return this.getByHash(hashSecret(value))
  }
  /** Trusted Node-side lookup. Session hashes are never accepted as browser authorization. */
  getByHash(hash: string): SessionMetadata | undefined {
    const session = this.#sessions.get(hash)
    if (!session || session.expiresAt <= this.now()) {
      if (session) this.invalidate(hash)
      this.#sessions.delete(hash); this.#credentials.delete(hash); return undefined
    }
    return {...session, profile: {...session.profile}}
  }
  /** The callback remains on the gateway; this credential must never enter HTTP/WS responses. */
  async withCredential<T>(hash: string, operation: (profile: Profile, credential: Credential) => Promise<T>): Promise<T> {
    const session = this.getByHash(hash); const credential = this.#credentials.get(hash)
    if (!session || !credential || credential.expiresAt <= this.now()) { this.#credentials.delete(hash); throw new Error('Current Minecraft authentication is required') }
    return operation({...session.profile}, {...credential})
  }
  credentialExpiresAt(hash: string): number | undefined {
    if (!this.getByHash(hash)) return undefined
    const credential = this.#credentials.get(hash)
    return credential && credential.expiresAt > this.now() ? credential.expiresAt : undefined
  }
  invalidateCredential(hash: string): void { this.#credentials.delete(hash); this.invalidate(hash) }
  onInvalidated(listener: (hash: string) => void): () => void {
    this.#invalidated.add(listener); return () => this.#invalidated.delete(listener)
  }
  private invalidate(hash: string): void {
    for (const listener of this.#invalidated) { try { listener(hash) } catch { /* One socket cleanup must not prevent other sessions from being revoked. */ } }
  }
  hasCredential(value: string | undefined): boolean {
    if (!this.get(value) || !value) return false
    const hash = hashSecret(value); const credential = this.#credentials.get(hash)
    if (credential && credential.expiresAt > this.now()) return true
    this.#credentials.delete(hash); return false
  }
  csrf(value: string): string { return createHmac('sha256', this.#csrfKey).update(value).digest('base64url') }
  async revoke(value: string | undefined): Promise<void> {
    if (!value) return
    await this.revokeByHash(hashSecret(value))
  }
  async revokeByHash(hash: string): Promise<void> {
    this.invalidate(hash); this.#sessions.delete(hash); this.#credentials.delete(hash)
    await this.persist()
  }
  prune(): void {
    for (const [hash, session] of this.#sessions) if (session.expiresAt <= this.now()) { this.invalidate(hash); this.#sessions.delete(hash); this.#credentials.delete(hash) }
    for (const [hash, credential] of this.#credentials) if (credential.expiresAt <= this.now()) this.#credentials.delete(hash)
  }
  clearCredentials(): void { for (const hash of this.#credentials.keys()) this.invalidate(hash); this.#credentials.clear() }
  async persist(): Promise<void> {
    if (!this.path) return
    const path = this.path
    const serialized = JSON.stringify([...this.#sessions.values()].filter(s => s.remembered && s.expiresAt > this.now()))
    const operation = this.#write.catch(() => {}).then(async () => {
      await mkdir(dirname(path), {recursive: true, mode: 0o700})
      const temporary = `${path}.${randomBytes(8).toString('hex')}.tmp`
      const file = await open(temporary, 'wx', 0o600)
      try { await file.writeFile(serialized, 'utf8'); await file.sync() } finally { await file.close() }
      await chmod(temporary, 0o600)
      await rename(temporary, path)
    })
    this.#write = operation
    await operation
  }
}

export interface AuthTransaction { verifier: string; bindingHash: string; remember: boolean; returnTo: string; intent: 'signin' | 'play'; expiresAt: number; switchAccount: boolean; ownerSessionHash?: string; signal?: AbortSignal; popup?: boolean }
export class TransactionStore {
  readonly #entries = new Map<string, AuthTransaction>()
  readonly #inFlight = new Set<AuthTransaction>()
  readonly #controllers = new WeakMap<AuthTransaction, AbortController>()
  constructor(readonly now: () => number = Date.now) {}
  private cancel(entry: AuthTransaction): void {
    this.#controllers.get(entry)?.abort()
    this.#controllers.delete(entry)
    this.#inFlight.delete(entry)
  }
  private prune(): void {
    for (const [key, entry] of this.#entries) if (entry.expiresAt <= this.now()) { this.#entries.delete(key); this.cancel(entry) }
    for (const entry of this.#inFlight) if (entry.expiresAt <= this.now()) this.cancel(entry)
  }
  create(input: Omit<AuthTransaction, 'verifier' | 'bindingHash' | 'expiresAt' | 'signal'>): {state: string; binding: string; challenge: string} {
    this.prune()
    if (this.#entries.size + this.#inFlight.size >= 1000) throw new Error('Authentication capacity reached')
    if (input.ownerSessionHash !== undefined && !/^[a-f0-9]{64}$/.test(input.ownerSessionHash)) throw new Error('Invalid authentication session owner')
    const state = secret(); const binding = secret(); const verifier = secret()
    const controller = new AbortController()
    const entry = {...input, verifier, bindingHash: hashSecret(binding), expiresAt: this.now() + 10 * 60_000, signal: controller.signal}
    this.#controllers.set(entry, controller)
    this.#entries.set(hashSecret(state), entry)
    return {state, binding, challenge: createHash('sha256').update(verifier).digest('base64url')}
  }
  consume(state: string, binding: string): AuthTransaction | undefined {
    if (!/^[A-Za-z0-9_-]{43}$/.test(state) || !/^[A-Za-z0-9_-]{43}$/.test(binding)) return undefined
    const key = hashSecret(state); const entry = this.#entries.get(key)
    if (!entry || entry.expiresAt <= this.now() || !safeEqual(entry.bindingHash, hashSecret(binding))) return undefined
    this.#entries.delete(key)
    this.#inFlight.add(entry)
    return entry
  }
  isActive(entry: AuthTransaction): boolean { return this.#inFlight.has(entry) && entry.expiresAt > this.now() }
  complete(entry: AuthTransaction): void { this.cancel(entry) }
  cancelBinding(binding: string | undefined): void {
    if (!binding || !/^[A-Za-z0-9_-]{43}$/.test(binding)) return
    const hash = hashSecret(binding)
    for (const [key, entry] of this.#entries) if (safeEqual(entry.bindingHash, hash)) { this.#entries.delete(key); this.cancel(entry) }
    for (const entry of this.#inFlight) if (safeEqual(entry.bindingHash, hash)) this.cancel(entry)
  }
  /** The owner hash is attached only after the gateway verifies the initiating session. */
  hasSession(value: string | undefined): boolean {
    if (!value || !/^[A-Za-z0-9_-]{43}$/.test(value)) return false
    const hash = hashSecret(value)
    return [...this.#entries.values(), ...this.#inFlight].some(entry => entry.ownerSessionHash === hash && entry.expiresAt > this.now())
  }
  cancelSession(value: string | undefined, except?: AuthTransaction): void {
    if (!value || !/^[A-Za-z0-9_-]{43}$/.test(value)) return
    this.cancelSessionHash(hashSecret(value), except)
  }
  cancelSessionHash(hash: string, except?: AuthTransaction): void {
    if (!/^[a-f0-9]{64}$/.test(hash)) return
    for (const [key, entry] of this.#entries) if (entry !== except && entry.ownerSessionHash === hash) { this.#entries.delete(key); this.cancel(entry) }
    for (const entry of this.#inFlight) if (entry !== except && entry.ownerSessionHash === hash) this.cancel(entry)
  }
}
