import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import ts from 'typescript';
import { zipSync, strToU8 } from 'fflate';
import { validateArchive } from '../../packages/resource-packs/index.ts';

// Test the exact shipped adapter with the real archive/hash/stack code, while
// keeping the dedicated-worker boundary injectable for deterministic Node tests.
const source = readFileSync(new URL('../../patches/client/resource-pack.ts', import.meta.url), 'utf8')
  .replaceAll("'ugn-resource-packs'", JSON.stringify(pathToFileURL(resolve('packages/resource-packs/index.ts')).href))
  .replaceAll("'ugn-resource-pack-worker'", JSON.stringify(pathToFileURL(resolve('packages/resource-packs/worker-client.ts')).href));
const output = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext } }).outputText;
const { createNativeResourcePackController, NATIVE_RESOURCE_PACK_FORMATS } = await import('data:text/javascript;base64,' + Buffer.from(output).toString('base64'));
const official = JSON.parse(readFileSync(new URL('../../packages/protocol/fixtures/official-resource-pack26.2.json', import.meta.url), 'utf8'));
const id = '12345678-1234-4234-9234-123456789abc';
const secondId = '22345678-1234-4234-9234-123456789abc';
const bytes = zipSync({
  'pack.mcmeta': strToU8(JSON.stringify({ pack: { min_format: [88, 0], max_format: [88, 0], description: 'Original native test fixture' } })),
  'assets/ugn/models/item/fixture.json': strToU8(JSON.stringify({ parent: 'minecraft:item/generated', textures: { layer0: 'minecraft:item/stone' } })),
}, { level: 0 });
const packet = (uuid = id, required = false, archive = bytes) => ({ uuid, url: 'https://packs.example.com/native.zip', hash: createHash('sha1').update(archive).digest('hex'), forced: required });
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const tick = () => new Promise(done => setTimeout(done, 0));
function fixture(overrides = {}) {
  const writes = [], notices = [], closes = [], applied = [], requests = [], states = [];
  const controller = createNativeResourcePackController({
    client: { write: (name, value) => { assert.equal(name, 'resource_pack_receive'); writes.push(value); } },
    approvedHosts: ['packs.example.com'],
    requestPack: async uuid => { requests.push(uuid); return bytes.slice().buffer; },
    confirm: async () => true,
    apply: async stack => { applied.push(stack); },
    validator: validateArchive,
    notify: message => notices.push(message),
    disconnect: reason => closes.push(reason),
    state: (...state) => states.push(state),
    ...overrides,
  });
  return { controller, writes, notices, closes, applied, requests, states };
}

test('native pack status reaches LOADED only after verified bytes, archive validation and the actual asynchronous renderer', async () => {
  const gate = deferred();
  const value = fixture({ apply: async () => { await gate.promise; } });
  const operation = value.controller.offer(packet());
  for (let count = 0; count < 40 && value.writes.length < 2; count++) await tick();
  assert.deepEqual(value.writes, [{ uuid: id, result: 3 }, { uuid: id, result: 4 }]);
  assert.deepEqual(value.requests, [id]);
  assert.deepEqual(value.controller.appliedIds, []);
  gate.resolve(); await operation;
  assert.deepEqual(value.writes, [{ uuid: id, result: 3 }, { uuid: id, result: 4 }, { uuid: id, result: 0 }]);
  assert.deepEqual(NATIVE_RESOURCE_PACK_FORMATS, [official.resourcePackVersion[0]]);
  assert.deepEqual(official.resourcePackVersion, [88, 0]);
  assert.deepEqual(value.writes.map(write => write.result), ['ACCEPTED', 'DOWNLOADED', 'SUCCESSFULLY_LOADED'].map(name => official.actions[name].result));
  assert.ok(value.writes.every(write => Object.values(official.actions).some(action => action.payloadHex === write.uuid.replaceAll('-', '') + write.result.toString(16).padStart(2, '0'))));
  assert.deepEqual(value.controller.appliedIds, [id]);
  assert.deepEqual(value.states.at(-1), [false, false]);
  value.controller.dispose();
});

test('unapproved offers and explicit declines never fetch, accept or report a loaded pack; required packs close', async () => {
  const value = fixture();
  await value.controller.offer({ ...packet(id, true), url: 'https://packs.example.com.attacker.org/private?secret=fixture' });
  assert.deepEqual(value.writes, [{ uuid: id, result: 1 }]);
  assert.equal(value.requests.length, 0); assert.equal(value.applied.length, 0); assert.equal(value.closes.length, 1);
  assert.ok(value.notices.every(notice => !notice.includes('secret')));
  const declined = fixture({ confirm: async () => false });
  await declined.controller.offer(packet());
  assert.deepEqual(declined.writes, [{ uuid: id, result: 1 }]); assert.equal(declined.requests.length, 0);
  const empty = fixture({ approvedHosts: [] }); await empty.controller.offer(packet());
  assert.deepEqual(empty.writes, [{ uuid: id, result: 1 }]); assert.equal(empty.requests.length, 0);
});

test('hash mismatch fails before DOWNLOADED and archive rejection never reports LOADED', async () => {
  const tampered = fixture({ requestPack: async () => strToU8('invalid body').buffer });
  await tampered.controller.offer(packet(id, true));
  assert.deepEqual(tampered.writes.map(value => value.result), [3, 2]);
  assert.equal(tampered.applied.length, 0); assert.equal(tampered.closes.length, 1);
  const malicious = zipSync({ 'pack.mcmeta': strToU8('{"pack":{"pack_format":88,"description":"fixture"}}'), '../escape.json': strToU8('{}') }, { level: 0 });
  const invalid = fixture({ requestPack: async () => malicious.slice().buffer });
  await invalid.controller.offer(packet(id, false, malicious));
  assert.deepEqual(invalid.writes.map(value => value.result), [3, 4, 2]); assert.equal(invalid.applied.length, 0);
});

test('failed renderer rolls back the ordered stack and reports FAILED_RELOAD instead of false success', async () => {
  const applied = [];
  const value = fixture({ apply: async stack => {
    applied.push(stack.map(pack => pack.offer.id));
    if (stack.length === 2) throw new Error('renderer fixture failure');
  } });
  await value.controller.offer(packet());
  await value.controller.offer(packet(secondId, true));
  assert.deepEqual(applied, [[id], [id, secondId], [id]]);
  assert.deepEqual(value.controller.appliedIds, [id]);
  assert.deepEqual(value.writes.filter(value => value.uuid === secondId).map(value => value.result), [3, 4, 6]);
  assert.equal(value.closes.length, 1);
  await value.controller.remove({ uuid: id });
  assert.deepEqual(applied.at(-1), []); assert.deepEqual(value.controller.appliedIds, []);
});

test('server pack removal cancels an in-flight download, never applies canceled bytes, and permits the next offer', async () => {
  const transfer = deferred(); let calls = 0;
  const value = fixture({ requestPack: async () => { if (++calls === 1) await transfer.promise; return bytes.slice().buffer; } });
  const operation = value.controller.offer(packet());
  await tick();
  const removal = value.controller.remove({ uuid: id });
  transfer.resolve(); await operation; await removal;
  assert.deepEqual(value.writes.map(value => value.result), [3, 7]);
  assert.ok(value.applied.every(stack => stack.length === 0));
  await value.controller.offer(packet(secondId));
  assert.deepEqual(value.writes.filter(value => value.uuid === secondId).map(value => value.result), [3, 4, 0]);
});

test('malformed native identifiers and duplicate unfinished offers close without unbound statuses', async () => {
  const value = fixture(); await value.controller.offer({ ...packet(), uuid: 'invalid' });
  assert.deepEqual(value.writes, []); assert.equal(value.closes.length, 1);
  const consent = deferred(); const duplicate = fixture({ confirm: async () => consent.promise });
  const first = duplicate.controller.offer(packet()); await tick();
  await duplicate.controller.offer(packet()); consent.resolve(true); await first;
  assert.deepEqual(duplicate.writes, []); assert.equal(duplicate.closes.length, 1);
});
