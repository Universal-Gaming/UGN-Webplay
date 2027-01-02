import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const official = resolve(root, '.cache/native/official');
const target = resolve(root, 'packages/protocol/data');
const registryNames = ['attribute', 'block', 'item', 'entity_type', 'particle_type', 'sound_event', 'data_component_type'];
async function report(version, name) {
  const bytes = await readFile(resolve(official, version, 'generated/reports', `${name}.json`));
  return {value: JSON.parse(bytes.toString('utf8')), sha256: createHash('sha256').update(bytes).digest('hex')};
}
const [packets, registries, blocks, previousPackets, previousRegistries] = await Promise.all([
  report('26.2', 'packets'), report('26.2', 'registries'), report('26.2', 'blocks'), report('26.1', 'packets'), report('26.1', 'registries'),
]);
const artifact = JSON.parse(await readFile(resolve(official, '26.2/artifact-evidence.json'), 'utf8'));
if (artifact.id !== '26.2' || artifact.server.sha1 !== '823e2250d24b3ddac457a60c92a6a941943fcd6a') throw new Error('The official artifact evidence does not match the reviewed 26.2 server.');
const tables = Object.fromEntries(registryNames.map(name => [name, Object.fromEntries(Object.entries(registries.value[`minecraft:${name}`].entries)
  .sort(([, a], [, b]) => a.protocol_id - b.protocol_id).map(([key, entry]) => [key, entry.protocol_id]))]));
const packetTables = Object.fromEntries(Object.entries(packets.value).map(([state, directions]) => [state,
  Object.fromEntries(Object.entries(directions).map(([direction, entries]) => [direction, Object.fromEntries(Object.entries(entries).map(([name, entry]) => [name, entry.protocol_id]))]))]));
const ranges = Object.fromEntries(Object.entries(blocks.value).map(([name, entry]) => {
  const ids = entry.states.map(state => state.id);
  const defaults = entry.states.filter(state => state.default);
  if (defaults.length !== 1 || ids.some(id => !Number.isSafeInteger(id)) || Math.max(...ids) - Math.min(...ids) + 1 !== ids.length) throw new Error('An official block state range could not be represented exactly.');
  return [name, [Math.min(...ids), Math.max(...ids), defaults[0].id]];
}));
const registryChanges = Object.fromEntries(registryNames.map(name => {
  const before = previousRegistries.value[`minecraft:${name}`].entries;
  const after = registries.value[`minecraft:${name}`].entries;
  return [name, {before: Object.keys(before).length, after: Object.keys(after).length,
    added: Object.keys(after).filter(key => !before[key]), removed: Object.keys(before).filter(key => !after[key]),
    changedIds: Object.keys(after).filter(key => before[key] && before[key].protocol_id !== after[key].protocol_id).length}];
}));
const packetChanges = [];
for (const [state, directions] of Object.entries(packets.value)) for (const [direction, entries] of Object.entries(directions)) {
  const before = previousPackets.value[state]?.[direction] ?? {};
  const added = Object.keys(entries).filter(name => !before[name]);
  const removed = Object.keys(before).filter(name => !entries[name]);
  const changedIds = Object.keys(entries).filter(name => before[name] && before[name].protocol_id !== entries[name].protocol_id);
  if (added.length || removed.length || changedIds.length) packetChanges.push({state, direction, added, removed, changedIds});
}
const facts = {version: '26.2', protocol: 776, dataVersion: 4903, source: {
  metadataUrl: artifact.metadataUrl, serverSha1: artifact.server.sha1, serverSha256: artifact.serverSha256,
  reportsSha256: {packets: packets.sha256, registries: registries.sha256, blocks: blocks.sha256},
}, counts: {...Object.fromEntries(registryNames.map(name => [name, Object.keys(tables[name]).length])),
  blockStates: Object.values(ranges).reduce((total, range) => total + range[1] - range[0] + 1, 0)},
packets: packetTables, registries: tables, blockStateRanges: ranges,
deltaFrom26_1: {registries: registryChanges, packets: packetChanges}};
await mkdir(target, {recursive: true});
await writeFile(resolve(target, 'java26.2.json'), JSON.stringify(facts) + '\n');
const fixture = JSON.parse(await readFile(resolve(root, '.cache/native/registry-wire-fixtures.json'), 'utf8'));
fixture.source = {serverSha1: artifact.server.sha1, generator: 'scripts/native/RegistryFixture.java'};
await writeFile(resolve(target, 'java26.2-wire-fixtures.json'), JSON.stringify(fixture, null, 2) + '\n');
console.log(JSON.stringify({version: facts.version, protocol: facts.protocol, counts: facts.counts,
  packetChanges, output: 'packages/protocol/data/java26.2.json', wireFixtures: 'packages/protocol/data/java26.2-wire-fixtures.json'}, null, 2));
