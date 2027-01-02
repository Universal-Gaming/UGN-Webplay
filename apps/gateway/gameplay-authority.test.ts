import test from 'node:test'
import assert from 'node:assert/strict'
import { loadConfig } from './config.js'
import { GameplayAuthority, AdmissionError, SESSION_JOIN_ENDPOINT } from './gameplay-authority.js'
import { SessionStore } from './sessions.js'

const profile = {id: '1234567890abcdef1234567890abcdef', name: 'LegitPlayer'}
const origin = 'http://localhost:5173'
const nonce = 'n'.repeat(43)
async function fixture(fetcher: typeof fetch = (async () => new Response(null, {status: 204})) as typeof fetch) {
  let now = 1000
  const config = loadConfig({UGN_DEV_INSECURE_COOKIE: 'true'})
  const sessions = new SessionStore(undefined, () => now)
  const session = await sessions.create(profile, {accessToken: 'minecraft-memory-only-secret', expiresAt: now + 3600_000}, true)
  const authority = new GameplayAuthority(sessions, config, fetcher, () => now)
  const handoff = () => authority.createHandoff(session, origin, nonce)
  const authorization = () => authority.redeemHandoff(handoff().handoff, origin, nonce).authorization
  return {config, sessions, session, authority, authorization, handoff, advance: (milliseconds: number) => { now += milliseconds }}
}
test('cross-origin handoff requires the exact origin and frontend nonce, is single-use and never contains a service credential', async () => {
  const f = await fixture()
  try {
    const handoff = f.handoff()
    assert.throws(() => f.authority.redeemHandoff(handoff.handoff, origin, 'x'.repeat(43)), AdmissionError)
    assert.throws(() => f.authority.redeemHandoff(handoff.handoff, 'https://evil.test', nonce), AdmissionError)
    const browser = f.authority.redeemHandoff(handoff.handoff, origin, nonce)
    assert.deepEqual(browser.profile, profile); assert.equal(browser.remembered, true)
    assert.ok(!JSON.stringify(browser).includes('minecraft-memory-only-secret'))
    assert.equal(f.authority.browserSession(browser.authorization, origin).profile.name, profile.name)
    assert.throws(() => f.authority.redeemHandoff(handoff.handoff, origin, nonce), AdmissionError)
    f.advance(300_001)
    assert.throws(() => f.authority.browserSession(browser.authorization, origin), AdmissionError)
  } finally { f.authority.dispose() }
})
test('connection tickets are session-bound, expire, consume once, and enforce profile capacity', async () => {
  const f = await fixture()
  try {
    const authorization = f.authorization()
    const ticket = f.authority.issueTicket(authorization, origin)
    const lease = f.authority.consume(ticket.ticket, origin)
    assert.deepEqual(lease.profile, profile); assert.equal(lease.signal.aborted, false)
    assert.throws(() => f.authority.consume(ticket.ticket, origin), AdmissionError)
    const second = f.authority.issueTicket(authorization, origin)
    assert.throws(() => f.authority.consume(second.ticket, origin), error => error instanceof AdmissionError && error.code === 'CAPACITY')
    f.authority.release(lease.id); assert.equal(lease.signal.aborted, true)
    const expired = f.authority.issueTicket(authorization, origin)
    f.advance(30_001)
    assert.throws(() => f.authority.consume(expired.ticket, origin), AdmissionError)
  } finally { f.authority.dispose() }
})
test('trusted session join sends only the verified profile and in-memory credential to the fixed official endpoint', async () => {
  const calls: Array<{url: string; init?: RequestInit}> = []
  const f = await fixture((async (url, init) => { calls.push({url: String(url), init}); return new Response(null, {status: 204}) }) as typeof fetch)
  try {
    const ticket = f.authority.issueTicket(f.authorization(), origin)
    const lease = f.authority.consume(ticket.ticket, origin)
    await f.authority.joinServer(lease.id, '-1234abcdef')
    assert.equal(calls.length, 1); assert.equal(calls[0].url, SESSION_JOIN_ENDPOINT)
    assert.deepEqual(JSON.parse(String(calls[0].init?.body)), {accessToken: 'minecraft-memory-only-secret', selectedProfile: profile.id, serverId: '-1234abcdef'})
    assert.equal(calls[0].init?.redirect, 'error')
    await assert.rejects(f.authority.joinServer(lease.id, 'abcdef'), AdmissionError)
    await f.sessions.revoke(f.session)
    assert.equal(lease.signal.aborted, true)
  } finally { f.authority.dispose() }
})
test('logout revokes handoffs, browser authorizations, unused tickets and active joins', async () => {
  let pendingSignal: AbortSignal | undefined
  const waiting = (async (_url: string | URL | Request, init?: RequestInit) => {
    pendingSignal = init?.signal || undefined
    return new Promise<Response>((_resolve, reject) => pendingSignal?.addEventListener('abort', () => reject(new Error('sensitive upstream error')), {once: true}))
  }) as typeof fetch
  const f = await fixture(waiting)
  try {
    const authorization = f.authorization(); const unusedHandoff = f.handoff(); const unusedTicket = f.authority.issueTicket(authorization, origin)
    const lease = f.authority.consume(f.authority.issueTicket(authorization, origin).ticket, origin)
    const join = f.authority.joinServer(lease.id, '123abc')
    await f.sessions.revoke(f.session)
    await assert.rejects(join, error => error instanceof AdmissionError && !error.message.includes('sensitive'))
    assert.equal(pendingSignal?.aborted, true); assert.equal(lease.signal.aborted, true)
    assert.throws(() => f.authority.browserSession(authorization, origin), AdmissionError)
    assert.throws(() => f.authority.redeemHandoff(unusedHandoff.handoff, origin, nonce), AdmissionError)
    assert.throws(() => f.authority.consume(unusedTicket.ticket, origin), AdmissionError)
  } finally { f.authority.dispose() }
})
test('arbitrary server challenges, rejected service authentication and stale credentials fail closed', async () => {
  let requests = 0
  const f = await fixture((async () => { requests++; return new Response('service-secret', {status: 403}) }) as typeof fetch)
  try {
    const authorization = f.authorization()
    const invalid = f.authority.consume(f.authority.issueTicket(authorization, origin).ticket, origin)
    await assert.rejects(f.authority.joinServer(invalid.id, 'https://evil.test'), AdmissionError)
    assert.equal(requests, 0); assert.equal(invalid.signal.aborted, true)
    const rejected = f.authority.consume(f.authority.issueTicket(authorization, origin).ticket, origin)
    await assert.rejects(f.authority.joinServer(rejected.id, '123'), error => error instanceof AdmissionError && !error.message.includes('service-secret'))
    assert.equal(rejected.signal.aborted, true)
    assert.equal(f.sessions.hasCredential(f.session), false)
    assert.throws(() => f.authority.browserSession(authorization, origin), AdmissionError)
    f.sessions.clearCredentials()
    assert.throws(() => f.authority.issueCookieTicket(f.session, origin), AdmissionError)
    assert.throws(() => f.handoff(), AdmissionError)
  } finally { f.authority.dispose() }
})

test('expired browser admission retains only pack access on the exact originating joined lease', async () => {
  const f = await fixture()
  try {
    const authorization = f.authorization(), otherAuthorization = f.authorization()
    const lease = f.authority.consume(f.authority.issueTicket(authorization, origin).ticket, origin)
    assert.throws(() => f.authority.authorizeLease(lease.id, authorization, origin), AdmissionError)
    await f.authority.joinServer(lease.id, '123abc')
    f.advance(300_001); f.authority.prune()
    assert.equal(f.authority.authorizeLease(lease.id, authorization, origin), lease)
    assert.throws(() => f.authority.browserSession(authorization, origin), AdmissionError)
    assert.throws(() => f.authority.issueTicket(authorization, origin), AdmissionError)
    assert.throws(() => f.authority.authorizeLease(lease.id, authorization, 'https://evil.test'), AdmissionError)
    assert.throws(() => f.authority.authorizeLease(lease.id, otherAuthorization, origin), AdmissionError)
    const freshAuthorization = f.authorization()
    assert.throws(() => f.authority.authorizeLease(lease.id, freshAuthorization, origin), AdmissionError)
    f.authority.release(lease.id)
    assert.equal(lease.signal.aborted, true)
    assert.throws(() => f.authority.authorizeLease(lease.id, authorization, origin), AdmissionError)
    const replacement = f.authority.consume(f.authority.issueTicket(freshAuthorization, origin).ticket, origin)
    await f.authority.joinServer(replacement.id, '456abc')
    assert.throws(() => f.authority.authorizeLease(replacement.id, authorization, origin), AdmissionError)
  } finally { f.authority.dispose() }
})

test('a consumed lease preserves its grant across the five-minute boundary while joining but grants no pending pack access', async () => {
  let finishJoin: (() => void) | undefined
  const f = await fixture((async () => new Promise<Response>(resolve => { finishJoin = () => resolve(new Response(null, {status: 204})) })) as typeof fetch)
  try {
    const authorization = f.authorization()
    f.advance(299_990)
    const lease = f.authority.consume(f.authority.issueTicket(authorization, origin).ticket, origin)
    const joining = f.authority.joinServer(lease.id, '123abc')
    f.advance(20); f.authority.prune()
    assert.throws(() => f.authority.authorizeLease(lease.id, authorization, origin), AdmissionError)
    assert.throws(() => f.authority.browserSession(authorization, origin), AdmissionError)
    finishJoin!(); await joining
    assert.equal(f.authority.authorizeLease(lease.id, authorization, origin), lease)
    await f.sessions.revoke(f.session)
    assert.equal(lease.signal.aborted, true)
    assert.throws(() => f.authority.authorizeLease(lease.id, authorization, origin), AdmissionError)
  } finally { f.authority.dispose() }
})

test('expired admission cannot authorize packs on a cookie-created or expired session lease', async () => {
  const f = await fixture()
  try {
    const authorization = f.authorization()
    const lease = f.authority.consume(f.authority.issueCookieTicket(f.session, origin).ticket, origin)
    await f.authority.joinServer(lease.id, '123abc')
    assert.throws(() => f.authority.authorizeLease(lease.id, authorization, origin), AdmissionError)
    f.advance(31 * 24 * 3600_000); f.authority.prune()
    assert.equal(lease.signal.aborted, true)
    assert.throws(() => f.authority.authorizeLease(lease.id, authorization, origin), AdmissionError)
  } finally { f.authority.dispose() }
})
