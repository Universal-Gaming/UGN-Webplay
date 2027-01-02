import test from 'node:test'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { loadConfig } from './config.js'
import { createGateway } from './server.js'
import { SessionStore, TransactionStore, hashSecret, type Credential, type Profile } from './sessions.js'
import { TOKEN_ENDPOINT, XBOX_ENDPOINT, XSTS_ENDPOINT, MINECRAFT_ENDPOINT, ENTITLEMENTS_ENDPOINT, PROFILE_ENDPOINT } from './oauth.js'

const profile: Profile = {id: '1234567890abcdef1234567890abcdef', name: 'LegitPlayer'}
function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return {promise, resolve}
}

test('OAuth cancellation invalidates pending and consumed transactions by browser and initiating session', () => {
  const store = new TransactionStore()
  const owner = 's'.repeat(43)
  const input = {remember: true, returnTo: 'https://example.test/', intent: 'play' as const, switchAccount: false, ownerSessionHash: hashSecret(owner)}
  const pending = store.create(input)
  const consuming = store.create(input)
  const inFlight = store.consume(consuming.state, consuming.binding)!
  assert.equal(store.isActive(inFlight), true)
  assert.equal(store.hasSession(owner), true)
  store.cancelSession(owner)
  assert.equal(store.consume(pending.state, pending.binding), undefined)
  assert.equal(store.isActive(inFlight), false)
  assert.equal(inFlight.signal?.aborted, true)
  assert.equal(store.hasSession(owner), false)
  const anonymous = store.create({...input, ownerSessionHash: undefined})
  const anonymousFlight = store.consume(anonymous.state, anonymous.binding)!
  store.cancelBinding(anonymous.binding)
  assert.equal(store.isActive(anonymousFlight), false)
  assert.equal(anonymousFlight.signal?.aborted, true)
})

for (const phase of ['exchange', 'creation', 'rotation'] as const) {
  test(`real HTTP sign-out cancels an OAuth callback during ${phase} and prevents session resurrection`, {timeout: 10_000}, async () => {
    const reached = deferred(), released = deferred()
    let armed = false, held = false, initialSession = ''
    const created: string[] = []
    async function hold() {
      if (held) return
      held = true
      reached.resolve()
      await released.promise
    }
    class GatedSessionStore extends SessionStore {
      override async create(identity: Profile, credential: Credential, remember: boolean, days?: number): Promise<string> {
        const value = await super.create(identity, credential, remember, days)
        created.push(value)
        if (armed && phase === 'creation') await hold()
        return value
      }
      override async revoke(value: string | undefined): Promise<void> {
        await super.revoke(value)
        if (armed && phase === 'rotation' && value === initialSession) await hold()
      }
    }
    const sessions = new GatedSessionStore()
    initialSession = await sessions.create(profile, {accessToken: 'initial-memory-credential', expiresAt: Date.now() + 60_000}, true)
    armed = true
    const config = loadConfig({UGN_DEV_INSECURE_COOKIE: 'true', UGN_MICROSOFT_CLIENT_ID: '12345678-1234-1234-1234-123456789abc', UGN_MICROSOFT_SERVICES_APPROVED: 'true'})
    const values: Record<string, unknown> = {
      [TOKEN_ENDPOINT]: {access_token: 'microsoft-fixture'},
      [XBOX_ENDPOINT]: {Token: 'xbox-fixture', DisplayClaims: {xui: [{uhs: '1234'}]}},
      [XSTS_ENDPOINT]: {Token: 'xsts-fixture', DisplayClaims: {xui: [{uhs: '1234'}]}},
      [MINECRAFT_ENDPOINT]: {access_token: 'new-memory-credential', expires_in: 3600},
      [ENTITLEMENTS_ENDPOINT]: {items: [{name: 'game_minecraft'}]},
      [PROFILE_ENDPOINT]: profile,
    }
    const gateway = createGateway(config, {sessions, fetcher: (async input => {
      if (phase === 'exchange' && String(input) === PROFILE_ENDPOINT) await hold()
      return new Response(JSON.stringify(values[String(input)]))
    }) as typeof fetch})
    await new Promise<void>(resolve => gateway.server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(gateway.server.address() as AddressInfo).port}`
    config.publicUrl = base
    config.redirectUri = `${base}/auth/callback`
    config.allowedOrigins.add(base)
    const request = (path: string, init: RequestInit = {}) => fetch(`${base}${path}`, {...init, redirect: 'manual'})
    let callback: Promise<Response> | undefined
    try {
      const initialCookie = `ugn_dev_session=${initialSession}`
      const start = await request('/auth/start?remember=1', {headers: {Cookie: initialCookie}})
      assert.equal(start.status, 303)
      const state = new URL(start.headers.get('location')!).searchParams.get('state')!
      const binding = start.headers.getSetCookie()[0].split(';')[0]
      callback = request(`/auth/callback?code=single-use-code&state=${encodeURIComponent(state)}`, {headers: {Cookie: `${initialCookie}; ${binding}`}})
      await reached.promise
      // Deliberately omit the OAuth cookie: initiating-session ownership must cancel every old flow.
      const logout = await request('/auth/logout', {method: 'POST', headers: {
        Cookie: initialCookie, Origin: 'http://localhost:5173', 'X-UGN-CSRF': sessions.csrf(initialSession),
      }})
      assert.equal(logout.status, 200)
      assert.ok(logout.headers.getSetCookie().every(value => value.includes('Max-Age=0')))
      released.resolve()
      const completed = await callback
      assert.equal(completed.status, 409)
      assert.match(await completed.text(), /Sign-in was cancelled/)
      assert.ok(!completed.headers.getSetCookie().some(value => /^ugn_dev_session=[^;]/.test(value)))
      for (const value of created) {
        assert.equal(sessions.get(value), undefined)
        assert.equal(sessions.hasCredential(value), false)
      }
      const current = await request('/api/session', {headers: {Cookie: initialCookie}})
      assert.equal((await current.json() as {authenticated: boolean}).authenticated, false)
    } finally {
      released.resolve()
      await callback?.catch(() => undefined)
      gateway.server.closeAllConnections()
      await new Promise<void>(resolve => gateway.server.close(() => resolve()))
    }
  })
}
