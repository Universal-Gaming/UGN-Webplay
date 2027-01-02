import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { inspectRuntime } from './runtime-readiness.js';

async function removeFixture(root: string): Promise<void> {
  if (dirname(root) !== resolve(tmpdir()) || !basename(root).startsWith('ugn-runtime-test-')) throw new Error('Unsafe fixture cleanup');
  await rm(root, {recursive: true, force: true});
}

test('runtime availability follows actual built artifacts and rejects tampering and traversal', async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'ugn-runtime-test-')); const root = resolve(temporary);
  try {
    assert.equal((await inspectRuntime(root)).ready, false);
    const directory = join(root, 'dist/client'); await mkdir(directory, {recursive: true});
    const html = '<!doctype html><title>Isolated native-runtime boundary fixture</title>';
    await writeFile(join(directory, 'index.html'), html);
    const manifest = {version: '26.2', protocol: 776, entry: 'index.html', sourceRevision: 'a'.repeat(40), assetMode: 'original', artifacts: [{path: 'index.html', sha256: createHash('sha256').update(html).digest('hex')}]};
    await writeFile(join(directory, 'runtime-manifest.json'), JSON.stringify(manifest));
    assert.equal((await inspectRuntime(root)).ready, true);
    await writeFile(join(directory, 'index.html'), `${html}changed`);
    assert.match((await inspectRuntime(root)).reason, /integrity/);
    manifest.artifacts[0].path = '../index.html'; await writeFile(join(directory, 'runtime-manifest.json'), JSON.stringify(manifest));
    assert.equal((await inspectRuntime(root)).ready, false);
  } finally {
    await removeFixture(root);
  }
});

test('runtime inventory rejects undeclared executable artifacts even when declared hashes match', async () => {
  const root = resolve(await mkdtemp(join(tmpdir(), 'ugn-runtime-test-')));
  try {
    const directory = join(root, 'dist/client'); await mkdir(directory, {recursive: true});
    const html = '<!doctype html><title>Runtime inventory fixture</title>';
    await writeFile(join(directory, 'index.html'), html);
    const manifest = {version: '26.2', protocol: 776, entry: 'index.html', sourceRevision: 'a'.repeat(40), assetMode: 'original', artifacts: [{path: 'index.html', sha256: createHash('sha256').update(html).digest('hex')}]};
    await writeFile(join(directory, 'runtime-manifest.json'), JSON.stringify(manifest));
    assert.equal((await inspectRuntime(root)).ready, true);
    await writeFile(join(directory, 'unlisted-worker.js'), 'throw new Error("unreviewed executable");');
    const rejected = await inspectRuntime(root);
    assert.equal(rejected.ready, false); assert.match(rejected.reason, /inventory/);
  } finally { await removeFixture(root); }
});

test('runtime directory junctions or symlinks cannot substitute another project folder', async t => {
  const root = resolve(await mkdtemp(join(tmpdir(), 'ugn-runtime-test-')));
  try {
    const target = join(root, 'other-client'); await mkdir(target); await mkdir(join(root, 'dist'));
    const html = '<!doctype html><title>Linked runtime fixture</title>';
    await writeFile(join(target, 'index.html'), html);
    await writeFile(join(target, 'runtime-manifest.json'), JSON.stringify({version: '26.2', protocol: 776, entry: 'index.html', sourceRevision: 'a'.repeat(40), assetMode: 'original', artifacts: [{path: 'index.html', sha256: createHash('sha256').update(html).digest('hex')}]}));
    try { await symlink(target, join(root, 'dist/client'), process.platform === 'win32' ? 'junction' : 'dir'); }
    catch (error) { if (['EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code || '')) { t.skip('This host does not permit creating a runtime link fixture'); return; } throw error; }
    const rejected = await inspectRuntime(root);
    assert.equal(rejected.ready, false); assert.match(rejected.reason, /link|boundary/);
  } finally { await removeFixture(root); }
});

test('runtime manifest must be a regular file inside the runtime rather than an external symlink', async t => {
  const root = resolve(await mkdtemp(join(tmpdir(), 'ugn-runtime-test-')));
  try {
    const directory = join(root, 'dist/client'); await mkdir(directory, {recursive: true});
    const html = '<!doctype html><title>Manifest boundary fixture</title>'; await writeFile(join(directory, 'index.html'), html);
    const manifest = {version: '26.2', protocol: 776, entry: 'index.html', sourceRevision: 'a'.repeat(40), assetMode: 'original', artifacts: [{path: 'index.html', sha256: createHash('sha256').update(html).digest('hex')}]};
    const external = join(root, 'external-manifest.json'); await writeFile(external, JSON.stringify(manifest));
    try { await symlink(external, join(directory, 'runtime-manifest.json'), 'file'); }
    catch (error) { if (['EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code || '')) { t.skip('This host does not permit creating a manifest link fixture'); return; } throw error; }
    const rejected = await inspectRuntime(root);
    assert.equal(rejected.ready, false); assert.match(rejected.reason, /manifest/);
  } finally { await removeFixture(root); }
});
