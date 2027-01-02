import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer as createTlsServer, request as httpsRequest } from 'node:https'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { zipSync, strToU8 } from 'fflate'
import { loadConfig, validateResourcePackHosts } from './config.js'
import { GameplayAuthority } from './gameplay-authority.js'
import { ResourcePackError, ResourcePackService } from './resource-pack-service.js'
import { SessionStore } from './sessions.js'
import { createGateway } from './server.js'
import { temporaryTlsCertificate } from '../../tests/fixtures/tls-certificate.js'

const tls = temporaryTlsCertificate(['packs.ugn-fixture.net', 'cdn.ugn-fixture.net'])
const bytes = Buffer.from(zipSync({'pack.mcmeta': strToU8(JSON.stringify({pack: {pack_format: 88, description: 'Isolated test resource fixture'}}))}))
const sha1 = createHash('sha1').update(bytes).digest('hex')
const id = '12345678-1234-1234-1234-123456789abc'
const origin = 'http://localhost:5173'
function deferred() { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done }); return {resolve, promise} }
async function fixture(handler: (request: IncomingMessage, response: ServerResponse) => void, overrides: NodeJS.ProcessEnv = {}) {
  const server = createTlsServer(tls, handler)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  const config = loadConfig({UGN_DEV_INSECURE_COOKIE: 'true', UGN_RESOURCE_PACK_HOSTS: 'packs.ugn-fixture.net,cdn.ugn-fixture.net', ...overrides})
  const sessions = new SessionStore()
  const authority = new GameplayAuthority(sessions, config, (async () => new Response(null, {status: 204})) as typeof fetch)
  const lookups: string[] = [], requests: string[] = []
  const dependencies = {
    resolve: async (host: string) => { lookups.push(host); return [{address: '8.8.8.8', family: 4}] },
    request: ((url, options, callback) => {
      requests.push(url.href)
      assert.equal(options.rejectUnauthorized, true); assert.equal(options.servername, url.hostname); assert.equal(options.agent, false)
      const headers = options.headers as Record<string, string>
      for (const key of Object.keys(headers)) assert.ok(!['authorization', 'cookie', 'referer', 'origin'].includes(key.toLowerCase()))
      options.lookup!(url.hostname, {all: true}, (error, pinned) => { assert.equal(error, null); assert.deepEqual(pinned, [{address: '8.8.8.8', family: 4}]) })
      // Only this isolated test connector substitutes a loopback address; production has no such configuration.
      return httpsRequest(url, {...options, port, ca: tls.cert, lookup: (_host, options, done) => options.all ? done(null, [{address: '127.0.0.1', family: 4}]) : done(null, '127.0.0.1', 4)}, callback)
    }) as NonNullable<ConstructorParameters<typeof ResourcePackService>[2]>['request'],
  }
  const service = new ResourcePackService(authority, config, dependencies)
  async function makeLease(index = 1) {
    const raw = await sessions.create({id: index.toString(16).padStart(32, '0'), name: `Player_${index}`}, {accessToken: 'isolated-memory-service-token', expiresAt: Date.now() + 3600_000}, true)
    const handoff = authority.createHandoff(raw, origin, 'n'.repeat(43)); const browser = authority.redeemHandoff(handoff.handoff, origin, 'n'.repeat(43))
    const lease = authority.consume(authority.issueTicket(browser.authorization, origin).ticket, origin)
    await authority.joinServer(lease.id, '123abc')
    return {lease, raw, authorization: browser.authorization}
  }
  const session = await makeLease()
  const register = (path = '/pack.zip', expected = sha1) => service.register(session.lease.id, {id, url: `https://packs.ugn-fixture.net${path}`, sha1: expected, required: true})
  return {server, config, sessions, authority, service, dependencies, makeLease, ...session, register, lookups, requests,
    close: async () => { service.close(); authority.dispose(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())) }}
}
const valid = (_request: IncomingMessage, response: ServerResponse) => { response.writeHead(200, {'Content-Length': bytes.length}); response.end(bytes) }
test('approved-host configuration is exact and defaults to no resource hosts', () => {
  assert.deepEqual(loadConfig({UGN_DEV_INSECURE_COOKIE: 'true'}).resourcePackHosts, [])
  for (const host of ['https://packs.ugn-fixture.net', '*.ugn-fixture.net', 'localhost', '127.0.0.1', '169.254.169.254', 'packs.ugn-fixture.net.', 'packs.ugn-fixture.net:443', 'thing.internal']) assert.throws(() => validateResourcePackHosts(host))
  assert.deepEqual(validateResourcePackHosts('PACKS.ugn-fixture.net,packs.ugn-fixture.net'), ['packs.ugn-fixture.net'])
})
test('actual loopback TLS download pins validated DNS, keeps TLS hostname verification and validates content before returning bytes', async () => {
  const f = await fixture(valid)
  try {
    f.register(); const result = await f.service.download(f.lease, id)
    assert.deepEqual(result.bytes, bytes); assert.equal(result.sha1, sha1)
    assert.deepEqual(f.lookups, ['packs.ugn-fixture.net']); assert.equal(f.requests.length, 1)
    await assert.rejects(f.service.download(f.lease, id), error => error instanceof ResourcePackError && error.code === 'CAPACITY')
    result.release()
    const again = await f.service.download(f.lease, id); again.release()
  } finally { await f.close() }
})
test('private or mixed DNS answers prevent every connection, including on redirects', async () => {
  const f = await fixture((_request, response) => { response.writeHead(302, {Location: 'https://cdn.ugn-fixture.net/pack.zip'}); response.end() })
  try {
    const blocked = new ResourcePackService(f.authority, f.config, {...f.dependencies, resolve: async () => [{address: '8.8.8.8', family: 4}, {address: '127.0.0.1', family: 4}]})
    blocked.register(f.lease.id, {id, url: 'https://packs.ugn-fixture.net/pack.zip', sha1, required: true})
    await assert.rejects(blocked.download(f.lease, id), error => error instanceof ResourcePackError && error.code === 'HOST_POLICY')
    assert.equal(f.requests.length, 0); blocked.close()
    const rebinding = new ResourcePackService(f.authority, f.config, {...f.dependencies, resolve: async host => host === 'packs.ugn-fixture.net' ? [{address: '8.8.8.8', family: 4}] : [{address: '169.254.169.254', family: 4}]})
    rebinding.register(f.lease.id, {id, url: 'https://packs.ugn-fixture.net/pack.zip', sha1, required: true})
    await assert.rejects(rebinding.download(f.lease, id), error => error instanceof ResourcePackError && error.code === 'HOST_POLICY')
    assert.equal(f.requests.length, 1); rebinding.close()
  } finally { await f.close() }
})
test('TLS certificates must authenticate the exact approved resource hostname', async () => {
  const f = await fixture(valid, {UGN_RESOURCE_PACK_HOSTS: 'other.ugn-fixture.net'})
  try {
    f.service.register(f.lease.id, {id, url: 'https://other.ugn-fixture.net/pack.zip', sha1, required: true})
    await assert.rejects(f.service.download(f.lease, id), error => error instanceof ResourcePackError && error.code === 'DOWNLOAD' && !error.message.includes('other.ugn-fixture.net'))
  } finally { await f.close() }
})
test('each redirect remains approved and bounded, with no credentials in URLs', async () => {
  const f = await fixture((request, response) => {
    if (request.url === '/redirect') { response.writeHead(302, {Location: 'https://cdn.ugn-fixture.net/pack.zip'}); response.end() }
    else if (request.url === '/outside') { response.writeHead(302, {Location: 'https://outside.ugn-fixture.net/pack.zip'}); response.end() }
    else if (request.url === '/loop') { response.writeHead(302, {Location: '/loop'}); response.end() }
    else valid(request, response)
  })
  try {
    f.register('/redirect'); const pack = await f.service.download(f.lease, id); assert.deepEqual(pack.bytes, bytes); pack.release()
    assert.deepEqual(f.lookups, ['packs.ugn-fixture.net', 'cdn.ugn-fixture.net'])
    f.register('/outside'); await assert.rejects(f.service.download(f.lease, id), error => error instanceof ResourcePackError && error.code === 'HOST_POLICY')
    const before = f.requests.length; f.register('/loop'); await assert.rejects(f.service.download(f.lease, id), ResourcePackError); assert.equal(f.requests.length - before, 4)
    assert.throws(() => f.service.register(f.lease.id, {id, url: 'https://secret@packs.ugn-fixture.net/pack.zip', sha1, required: true}), ResourcePackError)
  } finally { await f.close() }
})
test('wrong hashes, oversized declarations, actual streamed growth and truncated content never return success', async () => {
  const f = await fixture((request, response) => {
    if (request.url === '/declared') { response.writeHead(200, {'Content-Length': '999999'}); response.end() }
    else if (request.url === '/growth') { response.writeHead(200); response.write(bytes); response.end(bytes) }
    else if (request.url === '/truncated') { response.writeHead(200, {'Content-Length': bytes.length + 3}); response.end(bytes) }
    else valid(request, response)
  }, {UGN_RESOURCE_PACK_MAX_BYTES: String(bytes.length + 10)})
  try {
    f.register('/pack.zip', '0'.repeat(40)); await assert.rejects(f.service.download(f.lease, id), error => error instanceof ResourcePackError && error.code === 'HASH')
    for (const path of ['/declared', '/growth', '/truncated']) { f.register(path); await assert.rejects(f.service.download(f.lease, id), error => error instanceof ResourcePackError && ['SIZE', 'DOWNLOAD'].includes(error.code)) }
  } finally { await f.close() }
})
test('global/per-lease reservations are bounded and logout aborts active TLS downloads and registrations', async () => {
  const started = deferred(); let incoming = 0
  const f = await fixture((_request, response) => { response.writeHead(200); response.flushHeaders(); if (++incoming === 2) started.resolve() })
  try {
    const second = await f.makeLease(2), third = await f.makeLease(3)
    for (const lease of [f.lease, second.lease, third.lease]) f.service.register(lease.id, {id, url: 'https://packs.ugn-fixture.net/slow', sha1, required: true})
    const a = f.service.download(f.lease, id), b = f.service.download(second.lease, id)
    const rejectedA = assert.rejects(a, error => error instanceof ResourcePackError && error.code === 'CANCELLED')
    const rejectedB = assert.rejects(b, error => error instanceof ResourcePackError && error.code === 'CANCELLED')
    await Promise.race([started.promise, new Promise<never>((_resolve, reject) => { const timer = setTimeout(() => reject(new Error('TLS fixture did not receive the expected downloads')), 3000); timer.unref() })])
    await assert.rejects(f.service.download(third.lease, id), error => error instanceof ResourcePackError && error.code === 'CAPACITY')
    await f.sessions.revoke(f.raw); await f.sessions.revoke(second.raw)
    await Promise.all([rejectedA, rejectedB])
    assert.throws(() => f.service.register(f.lease.id, {id, url: 'https://packs.ugn-fixture.net/pack.zip', sha1, required: true}), ResourcePackError)
  } finally { await f.close() }
})
test('deadline cancels a stalled TLS response and late DNS cannot open a socket', async () => {
  const f = await fixture((_request, response) => { response.writeHead(200); response.flushHeaders() }, {UGN_RESOURCE_PACK_TIMEOUT_MS: '100'})
  try {
    f.register(); await assert.rejects(f.service.download(f.lease, id), error => error instanceof ResourcePackError && error.code === 'TIMEOUT')
    let resolveDns!: (addresses: {address: string; family: number}[]) => void
    const late = new ResourcePackService(f.authority, f.config, {...f.dependencies, resolve: () => new Promise(resolve => { resolveDns = resolve })})
    late.register(f.lease.id, {id, url: 'https://packs.ugn-fixture.net/pack.zip', sha1, required: true})
    const before = f.requests.length
    await assert.rejects(late.download(f.lease, id), error => error instanceof ResourcePackError && error.code === 'TIMEOUT')
    resolveDns([{address: '8.8.8.8', family: 4}]); await new Promise<void>(resolve => setImmediate(resolve))
    assert.equal(f.requests.length, before); late.close()
  } finally { await f.close() }
})
test('HTTP gateway allows only a matching live lease and registered pack, and retains hash validation before response bytes', async () => {
  const f = await fixture(valid)
  const gateway = createGateway(f.config, {sessions: f.sessions, authority: f.authority, resourcePacks: f.service})
  await new Promise<void>(resolve => gateway.server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(gateway.server.address() as AddressInfo).port}`; f.config.publicUrl = base; f.config.allowedOrigins.add(base)
  try {
    f.register()
    const url = `${base}/api/resource-packs/${f.lease.id}/${id}`
    assert.equal((await fetch(url, {headers: {Origin: origin}})).status, 401)
    const other = await f.makeLease(2)
    assert.equal((await fetch(url, {headers: {Origin: origin, Authorization: `Bearer ${other.authorization}`}})).status, 401)
    const response = await fetch(url, {headers: {Origin: origin, Authorization: `Bearer ${f.authorization}`}})
    assert.equal(response.status, 200); assert.equal(response.headers.get('x-ugn-pack-sha1'), sha1)
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes)
    f.register('/pack.zip', '0'.repeat(40))
    const corrupt = await fetch(url, {headers: {Origin: origin, Authorization: `Bearer ${f.authorization}`}})
    assert.equal(corrupt.status, 502); const failure = await corrupt.text()
    assert.ok(!failure.includes('https://')); assert.ok(!failure.includes('isolated-memory-service-token'))
  } finally { gateway.server.closeAllConnections(); await new Promise<void>(resolve => gateway.server.close(() => resolve())); await f.close() }
})
