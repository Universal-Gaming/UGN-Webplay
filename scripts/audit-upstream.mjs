import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const lock = JSON.parse(readFileSync(resolve(root, 'upstream.lock.json'), 'utf8'));
const tarball = resolve(root, '.cache', 'upstream-audit', `minecraft-data-${lock.data.version}.tgz`);
try {
  const compressed = readFileSync(tarball);
  const integrity = `sha512-${createHash('sha512').update(compressed).digest('base64')}`;
  if (integrity !== lock.data.integrity) throw new Error('Pinned data tarball integrity mismatch');
  function tarJson(path) {
    const result = spawnSync('tar', ['-xOf', tarball, path], { encoding: 'utf8', windowsHide: true, maxBuffer: 8388608 });
    if (result.error || result.status !== 0) throw new Error(`Could not read ${path} from the verified data tarball`);
    return JSON.parse(result.stdout);
  }
  const dataPaths = tarJson('package/minecraft-data/data/dataPaths.json');
  const protocolVersions = tarJson('package/minecraft-data/data/pc/common/protocolVersions.json');
  const version = lock.requestedTarget.version;
  const dataset = dataPaths.pc[version];
  const required = ['protocol', 'blocks', 'items', 'entities', 'biomes', 'recipes', 'version'];
  const missing = required.filter(key => !dataset?.[key]);
  const versionEntry = protocolVersions.find(entry => entry.minecraftVersion === version);
  const gates = Object.entries(lock.releaseGates).filter(([, value]) => value !== true).map(([name]) => name);
  console.log(JSON.stringify({
    package: `${lock.data.name}@${lock.data.version}`, integrityVerified: true,
    requestedTarget: lock.requestedTarget, protocolListEntry: versionEntry ?? null,
    fullDatasetPresent: Boolean(dataset), missingDatasetTypes: missing,
    remainingReleaseGates: gates, readyForGameplay: missing.length === 0 && gates.length === 0,
  }, null, 2));
  if (missing.length || gates.length) process.exitCode = 1;
} catch (error) {
  console.error(`Upstream audit unavailable: ${error.message}`);
  console.error(`Fetch the reviewed tarball with: npm pack minecraft-data@${lock.data.version} --pack-destination .cache/upstream-audit --silent`);
  process.exitCode = 1;
}
