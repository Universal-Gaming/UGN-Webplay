import test from 'node:test'
import assert from 'node:assert/strict'
import { loadConfig } from './config.js'
import { authorizationUrl, exchangeAuthorizationCode, TOKEN_ENDPOINT, XBOX_ENDPOINT, XSTS_ENDPOINT, MINECRAFT_ENDPOINT, ENTITLEMENTS_ENDPOINT, PROFILE_ENDPOINT, AuthenticationError } from './oauth.js'
import type { AuthTransaction } from './sessions.js'

const config = loadConfig({UGN_DEV_INSECURE_COOKIE: 'true', UGN_MICROSOFT_CLIENT_ID: '12345678-1234-1234-1234-123456789abc', UGN_MICROSOFT_SERVICES_APPROVED: 'true'})
const transaction: AuthTransaction = {verifier: 'v'.repeat(43), bindingHash: 'x', remember: true, returnTo: 'http://localhost:5173/', intent: 'play', expiresAt: 10000, switchAccount: false}
function serviceFetcher(change: (endpoint: string, value: Record<string, unknown>) => Record<string, unknown> = (_endpoint, value) => value) {
  const calls: Array<{endpoint: string; init: RequestInit}> = []
  const values: Record<string, Record<string, unknown>> = {
    [TOKEN_ENDPOINT]: {access_token: 'microsoft-secret', refresh_token: 'ignored-refresh-secret'},
    [XBOX_ENDPOINT]: {Token: 'xbox-secret', DisplayClaims: {xui: [{uhs: '1234'}]}},
    [XSTS_ENDPOINT]: {Token: 'xsts-secret', DisplayClaims: {xui: [{uhs: '1234'}]}},
    [MINECRAFT_ENDPOINT]: {access_token: 'minecraft-secret', expires_in: 3600},
    [ENTITLEMENTS_ENDPOINT]: {items: [{name: 'game_minecraft'}]},
    [PROFILE_ENDPOINT]: {id: '1234567890abcdef1234567890abcdef', name: 'LegitPlayer'},
  }
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const endpoint = String(input); calls.push({endpoint, init: init || {}})
    assert.ok(values[endpoint], 'all requests use fixed official endpoints')
    assert.equal(init?.redirect, 'error')
    return new Response(JSON.stringify(change(endpoint, values[endpoint])), {status: 200, headers: {'Content-Type': 'application/json'}})
  }) as typeof fetch
  return {fetcher, calls}
}
test('official code exchange uses PKCE, checks matching Xbox identity, entitlement and profile, and returns only Minecraft credential', async () => {
  const {fetcher, calls} = serviceFetcher()
  const result = await exchangeAuthorizationCode(config, transaction, 'single-use-code', fetcher, () => 1000)
  assert.equal(calls.length, 6); assert.equal(result.profile.name, 'LegitPlayer')
  assert.deepEqual(result.credential, {accessToken: 'minecraft-secret', expiresAt: 3_571_000})
  const tokenForm = new URLSearchParams(String(calls[0].init.body))
  assert.equal(tokenForm.get('code_verifier'), transaction.verifier); assert.equal(tokenForm.get('code'), 'single-use-code')
  assert.equal(tokenForm.get('scope'), 'XboxLive.signin'); assert.ok(!String(calls[0].init.body).includes('offline_access'))
  assert.ok(!JSON.stringify(result).includes('refresh-secret'))
  const authorization = new URL(authorizationUrl(config, {state: 'state', challenge: 'challenge'}))
  assert.equal(authorization.hostname, 'login.microsoftonline.com'); assert.equal(authorization.searchParams.get('code_challenge_method'), 'S256')
  assert.ok(!authorization.searchParams.has('client_secret'))
})
test('missing entitlement, forged profile and substituted Xbox identity fail closed without leaking credentials', async () => {
  for (const [endpoint, replacement, stage] of [
    [ENTITLEMENTS_ENDPOINT, {items: []}, 'entitlement'],
    [PROFILE_ENDPOINT, {id: 'forged', name: 'LegitPlayer'}, 'profile'],
    [XSTS_ENDPOINT, {Token: 'leak-me', DisplayClaims: {xui: [{uhs: '999'}]}}, 'xsts'],
  ] as const) {
    const {fetcher} = serviceFetcher((url, value) => url === endpoint ? replacement : value)
    await assert.rejects(exchangeAuthorizationCode(config, transaction, 'code', fetcher), error => {
      assert.ok(error instanceof AuthenticationError); assert.equal(error.stage, stage)
      assert.ok(!error.message.includes('secret')); assert.ok(!error.message.includes('leak-me')); return true
    })
  }
})
test('upstream error content and oversized responses cannot leak through error messages', async () => {
  for (const response of [new Response('sensitive-service-message', {status: 401}), new Response('a'.repeat(1_048_577))]) {
    const fetcher = (async () => response) as typeof fetch
    await assert.rejects(exchangeAuthorizationCode(config, transaction, 'code', fetcher), error => error instanceof AuthenticationError && !error.message.includes('sensitive'))
  }
})

test('transaction cancellation aborts an in-flight official request without starting later credential exchanges', async () => {
  const controller = new AbortController()
  let started!: () => void
  const pending = new Promise<void>(resolve => { started = resolve })
  let calls = 0
  const fetcher = (async (_input, init) => {
    calls++
    started()
    return new Promise<Response>((_resolve, reject) => {
      init!.signal!.addEventListener('abort', () => reject(new Error('provider-secret-must-not-escape')), {once: true})
    })
  }) as typeof fetch
  const exchange = exchangeAuthorizationCode(config, {...transaction, signal: controller.signal}, 'code', fetcher)
  await pending
  controller.abort()
  await assert.rejects(exchange, error => error instanceof AuthenticationError && error.stage === 'microsoft' && !error.message.includes('provider-secret'))
  assert.equal(calls, 1)
})
test('configuration rejects destination overrides, insecure public cookies and open redirects', () => {
  assert.throws(() => loadConfig({UGN_SERVER_HOST: '127.0.0.1'}))
  assert.throws(() => loadConfig({UGN_DEV_INSECURE_COOKIE: 'true', UGN_GATEWAY_BIND: '0.0.0.0'}))
  assert.throws(() => loadConfig({UGN_DEV_INSECURE_COOKIE: 'true', NODE_ENV: 'production'}))
  assert.throws(() => loadConfig({UGN_DEV_INSECURE_COOKIE: 'true', UGN_AUTH_RETURN_URLS: 'https://evil.test/'}))
  assert.throws(() => loadConfig({UGN_DEV_INSECURE_COOKIE: 'true', UGN_OAUTH_REDIRECT_URI: 'http://127.0.0.1:8080/evil'}))
})
