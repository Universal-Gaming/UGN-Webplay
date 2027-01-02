import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SessionStore, TransactionStore } from './sessions.js'

const profile = {id: '1234567890abcdef1234567890abcdef', name: 'LegitPlayer'}
test('OAuth transactions bind the browser, expire and cannot be replayed', () => {
  let now = 1000; const store = new TransactionStore(() => now)
  const transaction = store.create({remember: true, returnTo: 'https://example.test/', intent: 'play', switchAccount: false})
  assert.equal(store.consume(transaction.state, 'a'.repeat(43)), undefined)
  const consumed = store.consume(transaction.state, transaction.binding)
  assert.ok(consumed); assert.equal(consumed.remember, true); assert.equal(consumed.verifier.length, 43)
  assert.equal(store.consume(transaction.state, transaction.binding), undefined)
  const expired = store.create({remember: false, returnTo: 'https://example.test/', intent: 'signin', switchAccount: false})
  now += 600_001
  assert.equal(store.consume(expired.state, expired.binding), undefined)
})
test('remembered store persists only hashes/minimal metadata, never credentials; restart requires fresh Minecraft authentication', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ugn-session-test-'))
  try {
    let now = 1000; const path = join(directory, 'sessions.json'); const store = new SessionStore(path, () => now)
    const raw = await store.create(profile, {accessToken: 'minecraft-secret-no-disk', expiresAt: 5000}, true)
    const disk = await readFile(path, 'utf8')
    for (const forbidden of [raw, 'minecraft-secret-no-disk', 'accessToken', 'email', 'refresh_token', 'csrf']) assert.ok(!disk.includes(forbidden))
    const records = JSON.parse(disk) as Array<Record<string, unknown>>
    assert.deepEqual(Object.keys(records[0]).sort(), ['createdAt', 'expiresAt', 'hash', 'profile', 'remembered'])
    assert.equal(store.hasCredential(raw), true)
    const restored = new SessionStore(path, () => now); await restored.load()
    assert.equal(restored.get(raw)?.profile.name, profile.name); assert.equal(restored.hasCredential(raw), false)
    now = 6000; assert.equal(store.hasCredential(raw), false); assert.ok(store.get(raw))
    await restored.revoke(raw); assert.equal(restored.get(raw), undefined)
    const afterLogout = new SessionStore(path, () => now); await afterLogout.load(); assert.equal(afterLogout.get(raw), undefined)
  } finally { await rm(directory, {recursive: true, force: true}) }
})
test('shared computer sessions do not survive restart; expiration and CSRF tokens are session-specific', async () => {
  let now = 10; const store = new SessionStore(undefined, () => now)
  const a = await store.create(profile, {accessToken: 'memory-a', expiresAt: 5000}, false)
  const b = await store.create(profile, {accessToken: 'memory-b', expiresAt: 5000}, false)
  assert.notEqual(store.csrf(a), store.csrf(b)); assert.equal(store.get(a)?.remembered, false)
  assert.equal(new SessionStore().get(a), undefined)
  now += 8 * 3600_000
  assert.equal(store.get(a), undefined); assert.equal(store.hasCredential(a), false)
})
test('unverified identities and expired credentials cannot create a session', async () => {
  const store = new SessionStore(undefined, () => 1000)
  await assert.rejects(store.create({...profile, name: '<script>'}, {accessToken: 'a', expiresAt: 5000}, true))
  await assert.rejects(store.create(profile, {accessToken: 'a', expiresAt: 999}, true))
})
