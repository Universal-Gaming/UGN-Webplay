import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { assertSafeHistory } from './git-safety.mjs';

function removeVerifiedFixture(directory, temporaryRoot) {
  const target = resolve(directory);
  if (dirname(target) !== temporaryRoot || !basename(target).startsWith('ugn-git-safety-test-')) throw new Error('Unsafe fixture cleanup target.');
  rmSync(target, {recursive: true, force: true});
}

function fixture(run) {
  const temporaryRoot = realpathSync(tmpdir());
  const directory = mkdtempSync(join(temporaryRoot, 'ugn-git-safety-test-'));
  const hooks = join(directory, 'empty-hooks');
  mkdirSync(hooks);
  const repo = join(directory, 'repository');
  mkdirSync(repo);
  function git(args) {
    const result = spawnSync('git', ['-c', `core.hooksPath=${hooks}`, '-c', 'user.name=UGN_Test', '-c', 'user.email=fixture@example.invalid', ...args],
      {cwd: repo, encoding: 'utf8', windowsHide: true});
    if (result.error || result.status !== 0) throw new Error('Fixture Git command failed.');
  }
  const commit = () => { git(['add', '-A']); git(['commit', '--no-gpg-sign', '-qm', 'Fixture checkpoint']); };
  try {
    git(['-c', `init.templateDir=${hooks}`, 'init', '-q']);
    writeFileSync(join(repo, 'README.md'), 'Synthetic backup safety fixture. No usable credentials.\n');
    commit();
    run({repo, commit});
  } finally {
    // Delete only this verified, uniquely created test directory in the system temp root.
    removeVerifiedFixture(directory, temporaryRoot);
  }
}

test('history checks allow reviewed source and empty private-value templates', () => fixture(({repo, commit}) => {
  writeFileSync(join(repo, '.env.example'), 'UGN_MICROSOFT_CLIENT_SECRET=\nUGN_GATEWAY_PUBLIC_URL=https://gateway.example.org\n');
  writeFileSync(join(repo, 'source.js'), 'export const host = "play.universalgaming.us";\n');
  commit();
  const result = assertSafeHistory(repo);
  assert.ok(result.objects > 0);
  assert.equal(result.blobs, 3);
}));

test('a deleted private environment file remains blocked because bundles retain history', () => fixture(({repo, commit}) => {
  writeFileSync(join(repo, '.env'), 'SYNTHETIC_FIXTURE_ONLY=true\n');
  commit();
  unlinkSync(join(repo, '.env'));
  commit();
  assert.throws(() => assertSafeHistory(repo), /sensitive file path/);
}));

test('credential-shaped fixture data blocks sharing without logging the matched value', () => fixture(({repo, commit}) => {
  const unusableFixture = 'ghp_' + randomBytes(20).toString('hex');
  writeFileSync(join(repo, 'source.js'), `export const syntheticFixture = '${unusableFixture}';\n`);
  commit();
  assert.throws(() => assertSafeHistory(repo), error => {
    assert.match(error.message, /Possible credential material/);
    assert.ok(!error.message.includes(unusableFixture));
    return true;
  });
}));

test('dirty and uncommitted work is never represented as a complete backup', () => fixture(({repo}) => {
  writeFileSync(join(repo, 'uncommitted.txt'), 'Not yet included in Git history.');
  assert.throws(() => assertSafeHistory(repo), /working-tree changes/);
}));
