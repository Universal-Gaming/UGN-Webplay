import test from 'node:test'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { loadConfig } from './config.js'
import { createGateway } from './server.js'

test('real HTTP popup broker and cookie-free browser handoff produce a one-use connection ticket and revoke it on logout', async () => {
  const config = loadConfig({UGN_DEV_INSECURE_COOKIE: 'true'})
  const gateway = createGateway(config)
  const raw = await gateway.sessions.create({id: '1234567890abcdef1234567890abcdef', name: 'LegitPlayer'}, {accessToken: 'never-return-this-service-token', expiresAt: Date.now() + 3600_000}, true)
  await new Promise<void>(resolve => gateway.server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(gateway.server.address() as AddressInfo).port}`
  config.publicUrl = base; config.allowedOrigins.add(base)
  const cookie = `ugn_dev_session=${raw}`
  const frontendOrigin = 'http://localhost:5173'; const nonce = 'p'.repeat(43)
  const request = (path: string, init: RequestInit = {}) => fetch(`${base}${path}`, {...init, redirect: 'manual'})
  try {
    const broker = await request('/launch?popup=1', {headers: {Cookie: cookie}})
    const html = await broker.text()
    assert.equal(broker.status, 200); assert.match(html, /ugn:broker-ready/); assert.match(html, /event.source !== opener/)
    assert.ok(broker.headers.get('content-security-policy')?.includes("script-src 'nonce-"))
    assert.ok(!html.includes(raw)); assert.ok(!html.includes('never-return-this-service-token'))
    const denied = await request('/api/handoff', {method: 'POST', headers: {Origin: frontendOrigin, Cookie: cookie, 'Content-Type': 'application/json', 'X-UGN-CSRF': gateway.sessions.csrf(raw)}, body: JSON.stringify({origin: frontendOrigin, nonce})})
    assert.equal(denied.status, 401)
    const issued = await request('/api/handoff', {method: 'POST', headers: {Origin: base, Cookie: cookie, 'Content-Type': 'application/json', 'X-UGN-CSRF': gateway.sessions.csrf(raw)}, body: JSON.stringify({origin: frontendOrigin, nonce})})
    const handoff = await issued.json() as {handoff: string}
    assert.equal(issued.status, 200)
    // No gateway cookie is sent by any of the following cross-origin API requests.
    const redeemed = await request('/api/handoff/redeem', {method: 'POST', headers: {Origin: frontendOrigin, 'Content-Type': 'application/json'}, body: JSON.stringify({handoff: handoff.handoff, nonce})})
    const browser = await redeemed.json() as {authorization: string; profile: {name: string}}
    assert.equal(redeemed.status, 200); assert.equal(browser.profile.name, 'LegitPlayer')
    assert.ok(!JSON.stringify(browser).includes('never-return-this-service-token'))
    const replay = await request('/api/handoff/redeem', {method: 'POST', headers: {Origin: frontendOrigin, 'Content-Type': 'application/json'}, body: JSON.stringify({handoff: handoff.handoff, nonce})})
    assert.equal(replay.status, 401)
    const headers = {Origin: frontendOrigin, Authorization: `Bearer ${browser.authorization}`}
    const session = await request('/api/session', {headers}); assert.equal(session.status, 200)
    const ticketResponse = await request('/api/connection-ticket', {method: 'POST', headers})
    const ticket = await ticketResponse.json() as {ticket: string}
    assert.equal(ticketResponse.status, 200)
    const lease = gateway.authority.consume(ticket.ticket, frontendOrigin)
    const logout = await request('/auth/logout', {method: 'POST', headers})
    assert.equal(logout.status, 200); assert.equal(lease.signal.aborted, true)
    assert.equal((await request('/api/session', {headers})).status, 401)
  } finally { gateway.server.closeAllConnections(); await new Promise<void>(resolve => gateway.server.close(() => resolve())) }
})

test('expired browser authorization switches its remembered cookie session only through a verified first-party CSRF POST', async () => {
  let now = Date.now()
  const config = loadConfig({UGN_DEV_INSECURE_COOKIE: 'true', UGN_MICROSOFT_CLIENT_ID: '12345678-1234-1234-1234-123456789abc', UGN_MICROSOFT_SERVICES_APPROVED: 'true'})
  const gateway = createGateway(config, {now: () => now, fetcher: (async () => new Response(null, {status: 204})) as typeof fetch})
  const raw = await gateway.sessions.create({id: '1234567890abcdef1234567890abcdef', name: 'LegitPlayer'}, {accessToken: 'memory-only-fixture', expiresAt: now + 3600_000}, true)
  await new Promise<void>(resolve => gateway.server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(gateway.server.address() as AddressInfo).port}`
  config.publicUrl = base; config.allowedOrigins.add(base)
  const frontend = 'http://localhost:5173'; const nonce = 'q'.repeat(43)
  const handoff = gateway.authority.createHandoff(raw, frontend, nonce)
  const browser = gateway.authority.redeemHandoff(handoff.handoff, frontend, nonce)
  const lease = gateway.authority.consume(gateway.authority.issueTicket(browser.authorization, frontend).ticket, frontend)
  await gateway.authority.joinServer(lease.id, 'abc123')
  now += 300_001
  try {
    assert.throws(() => gateway.authority.browserSession(browser.authorization, frontend))
    const response = await fetch(`${base}/launch?popup=1&switch=1&remember=0`, {headers: {Cookie: `ugn_dev_session=${raw}`}, redirect: 'manual'})
    assert.equal(response.status, 200)
    assert.match(await response.text(), /form\.action = '\/auth\/switch'/)
    assert.equal(response.headers.get('referrer-policy'), 'same-origin')
    assert.ok(response.headers.get('content-security-policy')?.includes('https://login.microsoftonline.com'))
    assert.ok(gateway.sessions.get(raw), 'a GET must not revoke the account')
    const headers = {Origin: base, Cookie: `ugn_dev_session=${raw}`, 'Content-Type': 'application/x-www-form-urlencoded'}
    const invalid = await fetch(`${base}/auth/switch`, {method: 'POST', headers, redirect: 'manual', body: new URLSearchParams({csrf: 'wrong', returnTo: `${frontend}/`, popup: '1'})})
    assert.equal(invalid.status, 403); assert.equal(lease.signal.aborted, false)
    const switched = await fetch(`${base}/auth/switch`, {method: 'POST', headers, redirect: 'manual', body: new URLSearchParams({csrf: gateway.sessions.csrf(raw), returnTo: `${frontend}/`, popup: '1', remember: '0'})})
    assert.equal(switched.status, 303)
    assert.equal(new URL(switched.headers.get('location')!).searchParams.get('prompt'), 'select_account')
    assert.equal(gateway.sessions.get(raw), undefined); assert.equal(lease.signal.aborted, true)
  } finally { gateway.server.closeAllConnections(); await new Promise<void>(resolve => gateway.server.close(() => resolve())) }
})
