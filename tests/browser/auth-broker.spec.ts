import { test, expect, type Page } from '@playwright/test'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import { createServer as createTlsServer, request as httpsRequest } from 'node:https'
import { createHash } from 'node:crypto'
import { zipSync, strToU8 } from 'fflate'
import { loadConfig } from '../../apps/gateway/config.js'
import { createGateway } from '../../apps/gateway/server.js'
import { GameplayAuthority } from '../../apps/gateway/gameplay-authority.js'
import { SessionStore } from '../../apps/gateway/sessions.js'
import { ResourcePackService } from '../../apps/gateway/resource-pack-service.js'
import { temporaryTlsCertificate } from '../fixtures/tls-certificate.js'
import type { BrowserAuthSession, BrowserIdentity } from '../../apps/web/src/auth-session.js'

interface ClientState {auth: BrowserAuthSession; result: BrowserIdentity | null; error: string | null; controller: AbortController; clock: {now: number}; switchAccount: boolean}
const frontend = `http://127.0.0.1:${process.env.UGN_BROWSER_TEST_PORT || '5173'}`
const fixturePath = fileURLToPath(new URL('../fixtures/auth-broker.html', import.meta.url)).replaceAll('\\', '/')
let gateway: ReturnType<typeof createGateway>
let gatewayUrl: string
let sessionSecret: string
let gatewayTimeOffset = 0
let resourceServer: ReturnType<typeof createTlsServer>
const resourceBytes = Buffer.from(zipSync({'pack.mcmeta': strToU8(JSON.stringify({pack: {min_format: 88, max_format: 88, description: 'Original authenticated resource download fixture'}}))}))
const resourceSha1 = createHash('sha1').update(resourceBytes).digest('hex')
const resourceId = '12345678-1234-1234-1234-123456789abc'
const forwardedResourceHeaders: Array<{authorization: string | undefined; cookie: string | undefined; referer: string | undefined}> = []
test.beforeAll(async () => {
  const config = loadConfig({UGN_DEV_INSECURE_COOKIE: 'true', UGN_FRONTEND_ORIGIN: frontend, UGN_MICROSOFT_CLIENT_ID: '12345678-1234-1234-1234-123456789abc', UGN_MICROSOFT_SERVICES_APPROVED: 'true', UGN_RESOURCE_PACK_HOSTS: 'packs.ugn-fixture.net'})
  const tls = temporaryTlsCertificate(['packs.ugn-fixture.net'])
  resourceServer = createTlsServer(tls, (request, response) => {
    forwardedResourceHeaders.push({authorization: request.headers.authorization, cookie: request.headers.cookie, referer: request.headers.referer})
    response.writeHead(200, {'Content-Length': resourceBytes.length}); response.end(resourceBytes)
  })
  await new Promise<void>(resolve => resourceServer.listen(0, '127.0.0.1', resolve))
  const resourcePort = (resourceServer.address() as AddressInfo).port
  const sessions = new SessionStore()
  const authority = new GameplayAuthority(sessions, config, (async () => new Response(null, {status: 204})) as typeof fetch, () => Date.now() + gatewayTimeOffset)
  const resourcePacks = new ResourcePackService(authority, config, {
    resolve: async () => [{address: '8.8.8.8', family: 4}],
    request: (url, options, response) => httpsRequest(url, {...options, port: resourcePort, ca: tls.cert,
      lookup: (_host, options, done) => options.all ? done(null, [{address: '127.0.0.1', family: 4}]) : done(null, '127.0.0.1', 4)}, response),
  })
  gateway = createGateway(config, {sessions, authority, resourcePacks})
  await new Promise<void>(resolve => gateway.server.listen(0, '127.0.0.1', resolve))
  gatewayUrl = `http://localhost:${(gateway.server.address() as AddressInfo).port}`
  config.publicUrl = gatewayUrl; config.allowedOrigins.add(gatewayUrl)
})
test.afterAll(async () => {
  gateway.server.closeAllConnections(); await new Promise<void>(resolve => gateway.server.close(() => resolve()))
  resourceServer.closeAllConnections(); await new Promise<void>(resolve => resourceServer.close(() => resolve()))
})
test.beforeEach(async ({context}) => {
  gatewayTimeOffset = 0
  // A verified fixture replaces only the external Microsoft service. Browser/gateway messaging is real.
  sessionSecret = await gateway.sessions.create({id: '1234567890abcdef1234567890abcdef', name: 'LegitPlayer'}, {accessToken: 'isolated-test-service-credential', expiresAt: Date.now() + 3600_000}, true)
  await context.addCookies([{name: 'ugn_dev_session', value: sessionSecret, url: gatewayUrl, httpOnly: true, sameSite: 'Lax'}])
})
test.afterEach(async () => { await gateway.sessions.revoke(sessionSecret) })
async function installClient(page: Page): Promise<void> {
  // A real Vite-served document preserves the correct loopback address space for browser LNA checks.
  await page.goto(`${frontend}/@fs/${fixturePath}`)
  await page.evaluate(async ({gatewayUrl, frontend}) => {
    const path = '/src/auth-session.ts'
    const {BrowserAuthSession} = await import(path)
    const clock = {now: Date.now()}
    const state: ClientState = {auth: new BrowserAuthSession({gatewayUrl, returnTo: `${frontend}/`, now: () => clock.now}), result: null, error: null, controller: new AbortController(), clock, switchAccount: false}
    Object.defineProperty(window, '__ugnAuthTest', {value: state, configurable: true})
    document.getElementById('signin')!.addEventListener('click', () => {
      void state.auth.signIn({signal: state.controller.signal, switchAccount: state.switchAccount}).then(result => { state.result = result }).catch((error: {code: string}) => { state.error = error.code })
    })
  }, {gatewayUrl, frontend})
}
const state = (page: Page) => page.evaluate(() => { const value = (window as unknown as {__ugnAuthTest: ClientState}).__ugnAuthTest; return {result: value.result, error: value.error, identity: value.auth.current()} })

test('actual first-party popup returns a cookie-free memory authorization, ticket and verified profile', async ({page}) => {
  await installClient(page)
  const requests: Array<{path: string; cookie: string | undefined}> = []
  page.on('request', request => { if (request.url().startsWith(`${gatewayUrl}/api/`)) requests.push({path: new URL(request.url()).pathname, cookie: request.headers().cookie}) })
  await page.getByRole('button', {name: 'Sign in', exact: true}).click()
  await expect.poll(async () => { const value = await state(page); return value.error || value.result?.profile.name }).toBe('LegitPlayer')
  const ticket = await page.evaluate(() => (window as unknown as {__ugnAuthTest: ClientState}).__ugnAuthTest.auth.requestConnectionTicket())
  expect(ticket.profile.name).toBe('LegitPlayer')
  const lease = gateway.authority.consume(ticket.ticket, frontend)
  expect(lease.profile.id).toBe('1234567890abcdef1234567890abcdef')
  expect(requests.map(request => request.path)).toEqual(['/api/handoff/redeem', '/api/connection-ticket'])
  expect(requests.every(request => request.cookie === undefined)).toBe(true)
  const persisted = await page.evaluate(() => ({local: localStorage.length, session: sessionStorage.length}))
  expect(persisted).toEqual({local: 0, session: 0})
  expect(JSON.stringify(await state(page))).not.toContain('isolated-test-service-credential')
  await page.evaluate(() => (window as unknown as {__ugnAuthTest: ClientState}).__ugnAuthTest.auth.logout())
  expect((await state(page)).identity).toBeNull()
  expect(lease.signal.aborted).toBe(true)
  expect(gateway.sessions.get(sessionSecret)).toBeUndefined()
})

test('messages from the wrong source or with the wrong nonce cannot authorize a browser', async ({page, context}) => {
  await context.route(`${gatewayUrl}/launch?**`, route => route.fulfill({contentType: 'text/html', body: '<title>Paused broker fixture</title>'}), {times: 1})
  await installClient(page)
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', {name: 'Sign in', exact: true}).click()])
  await popup.waitForURL(`${gatewayUrl}/launch?**`)
  await page.evaluate(() => window.postMessage({type: 'ugn:session-handoff', handoff: 'a'.repeat(43), nonce: 'b'.repeat(43)}, location.origin))
  await popup.evaluate(frontend => window.opener.postMessage({type: 'ugn:session-handoff', handoff: 'a'.repeat(43), nonce: 'b'.repeat(43)}, frontend), frontend)
  expect((await state(page)).identity).toBeNull()
  await popup.reload()
  await expect.poll(async () => { const value = await state(page); return value.error || value.result?.profile.name }).toBe('LegitPlayer')
})

test('cancelling a pending browser authorization closes its popup and retains no memory authorization', async ({page, context}) => {
  await context.route(`${gatewayUrl}/launch?**`, route => route.fulfill({contentType: 'text/html', body: '<title>Paused broker fixture</title>'}), {times: 1})
  await installClient(page)
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', {name: 'Sign in', exact: true}).click()])
  await page.evaluate(() => (window as unknown as {__ugnAuthTest: ClientState}).__ugnAuthTest.controller.abort())
  await expect.poll(async () => (await state(page)).error).toBe('CANCELLED')
  await expect.poll(() => popup.isClosed()).toBe(true)
  expect((await state(page)).identity).toBeNull()
})

test('closed sign-in windows are detected without an endless wait', async ({page, context}) => {
  await context.route(`${gatewayUrl}/launch?**`, route => route.fulfill({contentType: 'text/html', body: '<title>Paused broker fixture</title>'}), {times: 1})
  await installClient(page)
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', {name: 'Sign in', exact: true}).click()])
  await popup.close()
  await expect.poll(async () => (await state(page)).error).toBe('CLOSED')
  expect((await state(page)).identity).toBeNull()
})

test('blocked popup handling is explicit and never invents an authenticated profile', async ({page}) => {
  await installClient(page)
  await page.evaluate(() => { window.open = () => null })
  await page.getByRole('button', {name: 'Sign in', exact: true}).click()
  await expect.poll(async () => (await state(page)).error).toBe('BLOCKED')
  expect((await state(page)).identity).toBeNull()
})

test('expired browser admission clears identity and cannot falsely report gateway sign-out', async ({page}) => {
  await installClient(page)
  await page.getByRole('button', {name: 'Sign in', exact: true}).click()
  await expect.poll(async () => { const value = await state(page); return value.error || value.result?.profile.name }).toBe('LegitPlayer')
  const expired = await page.evaluate(async () => {
    const state = (window as unknown as {__ugnAuthTest: ClientState}).__ugnAuthTest
    state.clock.now += 301_000
    const current = state.auth.current()
    try { await state.auth.logout(); return {current, result: 'UnexpectedSuccess'} }
    catch (error) { return {current, result: (error as {code: string}).code} }
  })
  expect(expired).toEqual({current: null, result: 'EXPIRED'})
  // The gateway session remains until explicitly revoked in first-party context; no false logout claim.
  expect(gateway.sessions.get(sessionSecret)?.profile.name).toBe('LegitPlayer')
})

test('authenticated parent downloads only its registered pack through pinned TLS with actual byte progress', async ({page}) => {
  await installClient(page)
  await page.getByRole('button', {name: 'Sign in', exact: true}).click()
  await expect.poll(async () => { const value = await state(page); return value.error || value.result?.profile.name }).toBe('LegitPlayer')
  const ticket = await page.evaluate(() => (window as unknown as {__ugnAuthTest: ClientState}).__ugnAuthTest.auth.requestConnectionTicket())
  const lease = gateway.authority.consume(ticket.ticket, frontend)
  await gateway.authority.joinServer(lease.id, '123abc')
  gateway.resourcePacks.register(lease.id, {id: resourceId, url: 'https://packs.ugn-fixture.net/pack.zip', sha1: resourceSha1, required: true})
  const downloaded = await page.evaluate(async ({leaseId, resourceId}) => {
    const auth = (window as unknown as {__ugnAuthTest: ClientState}).__ugnAuthTest.auth
    const progress: Array<[number, number | null]> = []
    const bytes = await auth.fetchResourcePack(leaseId, resourceId, undefined, (downloaded, total) => progress.push([downloaded, total]))
    return {bytes: [...new Uint8Array(bytes)], progress}
  }, {leaseId: lease.id, resourceId})
  expect(downloaded.bytes).toEqual([...resourceBytes])
  expect(downloaded.progress[0]).toEqual([0, resourceBytes.length])
  expect(downloaded.progress.at(-1)).toEqual([resourceBytes.length, resourceBytes.length])
  expect(forwardedResourceHeaders.at(-1)).toEqual({authorization: undefined, cookie: undefined, referer: undefined})
})

test('an active authenticated lease can download later packs after admission expires, without retaining session or reconnect authority', async ({page}) => {
  await page.clock.install()
  await installClient(page)
  let authorization: string | undefined
  page.on('request', request => { if (new URL(request.url()).pathname === '/api/connection-ticket') authorization = request.headers().authorization })
  await page.getByRole('button', {name: 'Sign in', exact: true}).click()
  await expect.poll(async () => { const value = await state(page); return value.error || value.result?.profile.name }).toBe('LegitPlayer')
  const ticket = await page.evaluate(() => (window as unknown as {__ugnAuthTest: ClientState}).__ugnAuthTest.auth.requestConnectionTicket())
  const lease = gateway.authority.consume(ticket.ticket, frontend)
  await gateway.authority.joinServer(lease.id, '123abcdef')
  gateway.resourcePacks.register(lease.id, {id: resourceId, url: 'https://packs.ugn-fixture.net/native.zip', sha1: resourceSha1, required: true})
  gatewayTimeOffset = 301_000
  gateway.authority.prune()
  await page.evaluate(() => { (window as unknown as {__ugnAuthTest: ClientState}).__ugnAuthTest.clock.now += 301_000 })
  await page.clock.fastForward(301_000)
  expect((await state(page)).identity).toBeNull()
  const result = await page.evaluate(async ({leaseId, resourceId}) => {
    const auth = (window as unknown as {__ugnAuthTest: ClientState}).__ugnAuthTest.auth
    let admission: string
    try { await auth.requestConnectionTicket(); admission = 'UnexpectedSuccess' } catch (error) { admission = (error as {code: string}).code }
    return {admission, bytes: [...new Uint8Array(await auth.fetchResourcePack(leaseId, resourceId))]}
  }, {leaseId: lease.id, resourceId})
  expect(result).toEqual({admission: 'EXPIRED', bytes: [...resourceBytes]})
  const sessionResponse = await fetch(`${gatewayUrl}/api/session`, {headers: {Origin: frontend, Authorization: authorization!}})
  expect(sessionResponse.status).toBe(401)
  await sessionResponse.body?.cancel()
  await page.evaluate(() => (window as unknown as {__ugnAuthTest: ClientState}).__ugnAuthTest.auth.dispose())
  const disposed = await page.evaluate(async ({leaseId, resourceId}) => {
    try { await (window as unknown as {__ugnAuthTest: ClientState}).__ugnAuthTest.auth.fetchResourcePack(leaseId, resourceId); return 'UnexpectedSuccess' }
    catch (error) { return (error as {code: string}).code }
  }, {leaseId: lease.id, resourceId})
  expect(disposed).toBe('EXPIRED')
})

test('switching after memory authorization expires revokes the cookie account before the official selector handoff', async ({page, context}) => {
  await installClient(page)
  await page.getByRole('button', {name: 'Sign in', exact: true}).click()
  await expect.poll(async () => { const value = await state(page); return value.error || value.result?.profile.name }).toBe('LegitPlayer')
  let selector: string | undefined
  await context.route(`${gatewayUrl}/auth/switch`, async route => {
    // Exercise the actual CSRF POST/revocation, then isolate the external Microsoft boundary.
    const response = await route.fetch({maxRedirects: 0})
    expect(response.status()).toBe(303)
    selector = response.headers().location
    await route.fulfill({status: 200, contentType: 'text/html', body: '<title>Official selector destination fixture</title>'})
  })
  await page.evaluate(() => {
    const state = (window as unknown as {__ugnAuthTest: ClientState}).__ugnAuthTest
    state.clock.now += 301_000; state.auth.current(); state.switchAccount = true; state.result = null; state.error = null
  })
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', {name: 'Sign in', exact: true}).click()])
  await expect(popup).toHaveTitle('Official selector destination fixture')
  expect(new URL(selector!).origin).toBe('https://login.microsoftonline.com')
  expect(new URL(selector!).searchParams.get('prompt')).toBe('select_account')
  expect(gateway.sessions.get(sessionSecret)).toBeUndefined()
  await page.evaluate(() => (window as unknown as {__ugnAuthTest: ClientState}).__ugnAuthTest.controller.abort())
})
