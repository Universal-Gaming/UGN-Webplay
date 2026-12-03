import test from 'node:test'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { loadConfig } from './config.js'
import { createGateway } from './server.js'
import { TOKEN_ENDPOINT, XBOX_ENDPOINT, XSTS_ENDPOINT, MINECRAFT_ENDPOINT, ENTITLEMENTS_ENDPOINT, PROFILE_ENDPOINT } from './oauth.js'

async function fixture(secure = false) {
  const config = loadConfig({UGN_DEV_INSECURE_COOKIE: 'true', UGN_MICROSOFT_CLIENT_ID: '12345678-1234-1234-1234-123456789abc', UGN_MICROSOFT_SERVICES_APPROVED: 'true'})
  config.insecureLocalCookie = !secure
  const responses: Record<string, unknown> = {
    [TOKEN_ENDPOINT]: {access_token: 'microsoft-secret'},
    [XBOX_ENDPOINT]: {Token: 'xbox-secret', DisplayClaims: {xui: [{uhs: '1234'}]}},
    [XSTS_ENDPOINT]: {Token: 'xsts-secret', DisplayClaims: {xui: [{uhs: '1234'}]}},
    [MINECRAFT_ENDPOINT]: {access_token: 'minecraft-secret', expires_in: 3600},
    [ENTITLEMENTS_ENDPOINT]: {items: [{name: 'product_minecraft'}]},
    [PROFILE_ENDPOINT]: {id: '1234567890abcdef1234567890abcdef', name: 'LegitPlayer'},
  }
  const gateway = createGateway(config, {fetcher: (async input => new Response(JSON.stringify(responses[String(input)]))) as typeof fetch,
    serverStatus: async () => ({state: 'unknown', host: 'play.universalgaming.us', port: 25565, version: null, players: null, latencyMs: null, checkedAt: null})})
  await new Promise<void>(resolve => gateway.server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(gateway.server.address() as AddressInfo).port}`
  config.publicUrl = base; config.redirectUri = `${base}/auth/callback`; config.allowedOrigins.add(base)
  const request = (path: string, init: RequestInit = {}) => fetch(`${base}${path}`, {...init, redirect: 'manual'})
  return {...gateway, config, base, request, close: async () => { gateway.server.closeAllConnections(); await new Promise<void>(resolve => gateway.server.close(() => resolve())) }}
}
test('real HTTP OAuth callback binds browser, blocks replay and rotates session without exposing tokens', async () => {
  const app = await fixture(true)
  try {
    const started = await app.request('/auth/start?remember=1&returnTo=http%3A%2F%2Flocalhost%3A5173%2F&intent=play')
    assert.equal(started.status, 303)
    const authorize = new URL(started.headers.get('location')!)
    const state = authorize.searchParams.get('state')!
    const transactionCookie = started.headers.getSetCookie()[0].split(';')[0]
    assert.ok(started.headers.getSetCookie()[0].includes('Secure')); assert.ok(started.headers.getSetCookie()[0].includes('__Host-ugn_oauth='))
    const path = `/auth/callback?code=authorization-secret&state=${encodeURIComponent(state)}`
    assert.equal((await app.request(path)).status, 400)
    const callback = await app.request(path, {headers: {Cookie: transactionCookie}})
    assert.equal(callback.status, 303); assert.ok(!callback.headers.get('location')?.includes('authorization-secret'))
    const sessionCookie = callback.headers.getSetCookie().find(cookie => cookie.startsWith('__Host-ugn_session='))!
    assert.ok(sessionCookie.includes('HttpOnly')); assert.ok(sessionCookie.includes('SameSite=Lax')); assert.ok(sessionCookie.includes('Max-Age=2592000'))
    assert.ok(!JSON.stringify([...callback.headers]).includes('minecraft-secret'))
    assert.equal((await app.request(path, {headers: {Cookie: transactionCookie}})).status, 400)
    const authenticated = await app.request('/api/session', {headers: {Cookie: sessionCookie.split(';')[0], Origin: 'http://localhost:5173'}})
    const body = await authenticated.json() as Record<string, unknown>
    assert.equal(body.authenticated, true); assert.equal(body.gameplayAuthorized, false); assert.equal(body.minecraftAuthenticationValid, true)
    assert.ok(!JSON.stringify(body).includes('minecraft-secret'))
    const launch = await app.request('/launch', {headers: {Cookie: sessionCookie.split(';')[0]}})
    assert.match(await launch.text(), /Gameplay|gameplay is unavailable/)
    const invalidLogout = await app.request('/auth/logout', {method: 'POST', headers: {Cookie: sessionCookie.split(';')[0], Origin: 'http://localhost:5173', 'X-UGN-CSRF': 'wrong'}})
    assert.equal(invalidLogout.status, 403)
    const logout = await app.request('/auth/logout', {method: 'POST', headers: {Cookie: sessionCookie.split(';')[0], Origin: 'http://localhost:5173', 'X-UGN-CSRF': String(body.csrfToken)}})
    assert.equal(logout.status, 200); assert.ok(logout.headers.getSetCookie().every(cookie => cookie.includes('Max-Age=0')))
    const cleared = await app.request('/api/session', {headers: {Cookie: sessionCookie.split(';')[0]}})
    assert.equal((await cleared.json() as {authenticated: boolean}).authenticated, false)
  } finally { await app.close() }
})
test('HTTP endpoints reject hostile origins, open redirects, duplicate cookies and gameplay admission', async () => {
  const app = await fixture()
  try {
    assert.equal((await app.request('/api/session', {headers: {Origin: 'https://evil.test'}})).status, 403)
    assert.equal((await app.request('/auth/start?returnTo=https%3A%2F%2Fevil.test%2F')).status, 400)
    assert.equal((await app.request('/connect')).status, 503)
    assert.equal((await app.request('/readyz')).status, 503)
    const status = await app.request('/api/status'); const payload = await status.json() as {gameplay: {ready: boolean}; server: {state: string}}
    assert.equal(payload.gameplay.ready, false); assert.equal(payload.server.state, 'unknown')
    const session = await app.sessions.create({id: '1234567890abcdef1234567890abcdef', name: 'LegitPlayer'}, {accessToken: 'not-exposed', expiresAt: Date.now() + 3600_000}, false)
    const duplicate = await app.request('/api/session', {headers: {Cookie: `ugn_dev_session=${session}; ugn_dev_session=${session}`}})
    assert.equal((await duplicate.json() as {authenticated: boolean}).authenticated, false)
    const missingOrigin = await app.request('/auth/logout', {method: 'POST', headers: {Cookie: `ugn_dev_session=${session}`, 'X-UGN-CSRF': app.sessions.csrf(session)}})
    assert.equal(missingOrigin.status, 403)
  } finally { await app.close() }
})
test('reauthentication rotates the previous session and switching accounts revokes before showing the official selector', async () => {
  const app = await fixture()
  try {
    const old = await app.sessions.create({id: '1234567890abcdef1234567890abcdef', name: 'LegitPlayer'}, {accessToken: 'previous-memory-token', expiresAt: Date.now() + 3600_000}, true)
    const started = await app.request('/auth/start?remember=1', {headers: {Cookie: `ugn_dev_session=${old}`}})
    const state = new URL(started.headers.get('location')!).searchParams.get('state')!
    const callback = await app.request(`/auth/callback?code=code&state=${state}`, {headers: {Cookie: `${started.headers.getSetCookie()[0].split(';')[0]}; ugn_dev_session=${old}`}})
    assert.equal(callback.status, 303); assert.equal(app.sessions.get(old), undefined)
    const next = callback.headers.getSetCookie().find(value => value.startsWith('ugn_dev_session='))!.split(';')[0]
    const sessionResponse = await app.request('/api/session', {headers: {Cookie: next}})
    const session = await sessionResponse.json() as {csrfToken: string}
    const switched = await app.request('/auth/switch', {method: 'POST', headers: {Cookie: next, Origin: 'http://localhost:5173', 'Content-Type': 'application/x-www-form-urlencoded'}, body: new URLSearchParams({csrf: session.csrfToken, returnTo: 'http://localhost:5173/', remember: '1'}).toString()})
    assert.equal(switched.status, 303)
    const selector = new URL(switched.headers.get('location')!)
    assert.equal(selector.hostname, 'login.microsoftonline.com'); assert.equal(selector.searchParams.get('prompt'), 'select_account')
    const afterSwitch = await app.request('/api/session', {headers: {Cookie: next}})
    assert.equal((await afterSwitch.json() as {authenticated: boolean}).authenticated, false)
    assert.ok(switched.headers.getSetCookie().some(value => value.startsWith('ugn_dev_session=') && value.includes('Max-Age=0')))
  } finally { await app.close() }
})
test('remembered browser with expired memory credentials offers supported top-level reauthentication', async () => {
  const app = await fixture()
  try {
    const remembered = await app.sessions.create({id: '1234567890abcdef1234567890abcdef', name: 'LegitPlayer'}, {accessToken: 'short-lived', expiresAt: Date.now() + 3600_000}, true)
    app.sessions.clearCredentials()
    const response = await app.request('/launch', {headers: {Cookie: `ugn_dev_session=${remembered}`}})
    const content = await response.text()
    assert.match(content, /Refresh Microsoft sign-in/); assert.match(content, /\/auth\/start\?remember=1/)
    assert.ok(!content.includes('short-lived'))
  } finally { await app.close() }
})
