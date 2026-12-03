import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, readdirSync, rmSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const workspace = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const destinations = Object.freeze({ dev: 'apps/web/public/client', web: 'dist/web/client' });

export function verifyClientRuntime(directory) {
  const manifestFile = join(directory, 'runtime-manifest.json');
  assert.ok(lstatSync(manifestFile).isFile() && lstatSync(manifestFile).size <= 65_536, 'Missing or oversized runtime manifest');
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
  assert.equal(manifest.version, '26.2'); assert.equal(manifest.protocol, 776); assert.equal(manifest.entry, 'index.html');
  assert.equal(manifest.assetMode, 'runtime-official');
  assert.ok(Array.isArray(manifest.artifacts) && manifest.artifacts.length > 0 && manifest.artifacts.length < 2000);
  const names = new Set();
  let total = 0;
  for (const artifact of manifest.artifacts) {
    assert.ok(typeof artifact.path === 'string' && artifact.path.length <= 512 && !artifact.path.includes('\\') && !isAbsolute(artifact.path) && artifact.path.split('/').every(segment => segment && segment !== '.' && segment !== '..' && !segment.includes(':')));
    assert.ok(/^[a-f0-9]{64}$/.test(artifact.sha256));
    assert.ok(!names.has(artifact.path.toLowerCase()), 'Duplicate artifact path'); names.add(artifact.path.toLowerCase());
    const target = join(directory, artifact.path);
    const physical = relative(realpathSync.native(directory), realpathSync.native(target));
    assert.ok(physical && !isAbsolute(physical) && physical !== '..' && !physical.startsWith(`..${sep}`), 'Artifact escaped runtime directory');
    assert.ok(lstatSync(target).isFile() && !lstatSync(target).isSymbolicLink(), 'Runtime artifacts must be regular files');
    assert.ok(lstatSync(target).size <= 64 * 1024 * 1024, 'Runtime artifact exceeds budget');
    total += lstatSync(target).size;
    assert.ok(total <= 256 * 1024 * 1024, 'Runtime exceeds total budget');
    assert.equal(createHash('sha256').update(readFileSync(target)).digest('hex'), artifact.sha256, `Runtime digest mismatch: ${artifact.path}`);
  }
  function checkInventory(folder) {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const target = join(folder, entry.name);
      assert.ok(!entry.isSymbolicLink(), 'Runtime may not contain links');
      if (entry.isDirectory()) checkInventory(target);
      else {
        const name = relative(directory, target).replaceAll('\\', '/');
        assert.ok(name === 'runtime-manifest.json' || names.has(name.toLowerCase()), `Unlisted runtime artifact: ${name}`);
      }
    }
  }
  checkInventory(directory);
  assert.ok(names.has('index.html'), 'Missing runtime entry');
  return manifest;
}

export function copyClientRuntime(mode) {
  assert.ok(Object.hasOwn(destinations, mode), 'Use --dev or --web');
  const source = join(workspace, 'dist/client');
  const manifest = verifyClientRuntime(source);
  const expected = destinations[mode];
  const destination = join(workspace, expected);
  let ancestor = destination;
  while (!existsSync(ancestor)) ancestor = dirname(ancestor);
  const physical = resolve(realpathSync.native(ancestor), relative(ancestor, destination));
  assert.equal(relative(realpathSync.native(workspace), physical).replaceAll('\\', '/').toLowerCase(), expected, 'Generated runtime destination changed physical location');
  if (existsSync(destination)) rmSync(destination, { recursive: true });
  mkdirSync(destination, { recursive: true });
  for (const artifact of manifest.artifacts) {
    const output = join(destination, artifact.path);
    mkdirSync(dirname(output), { recursive: true }); copyFileSync(join(source, artifact.path), output);
  }
  copyFileSync(join(source, 'runtime-manifest.json'), join(destination, 'runtime-manifest.json'));
  verifyClientRuntime(destination);
  return destination;
}

if (process.argv[1] && realpathSync.native(process.argv[1]) === realpathSync.native(fileURLToPath(import.meta.url))) {
  const mode = process.argv[2]?.replace(/^--/, '');
  console.log(`Verified client runtime copied to ${copyClientRuntime(mode)}`);
}
