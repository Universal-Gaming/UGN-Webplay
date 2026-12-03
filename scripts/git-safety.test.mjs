import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { assertSafeHistory } from './git-safety.mjs';
import { resolveExternalBackupDirectory } from './backup.mjs';

function windowsShortPath(path) {
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    '(New-Object -ComObject Scripting.FileSystemObject).GetFolder($env:UGN_TEST_ALIAS_PATH).ShortPath'],
  {env: {...process.env, UGN_TEST_ALIAS_PATH: path}, encoding: 'utf8', windowsHide: true});
  if (result.error || result.status !== 0) throw new Error('Windows could not provide the fixture path alias.');
  return result.stdout.trim();
}

function removeVerifiedFixture(directory, temporaryRoot) {
  const target = resolve(directory);
  if (dirname(target) !== temporaryRoot || !basename(target).startsWith('ugn-git-safety-test-')) throw new Error('Unsafe fixture cleanup target.');
  rmSync(target, {recursive: true, force: true});
}

function fixture(run) {
  const temporaryRoot = realpathSync.native(tmpdir());
  const directory = mkdtempSync(join(temporaryRoot, 'ugn-git-safety-test-'));
  const hooks = join(directory, 'empty-hooks');
  mkdirSync(hooks);
  const repo = join(directory, 'repository');
  mkdirSync(repo);
  function git(args) {
    const result = spawnSync('git', ['-c', `core.hooksPath=${hooks}`, '-c', 'user.name=UGN_Test', '-c', 'user.email=fixture@example.invalid', ...args],
      {cwd: repo, encoding: 'utf8', windowsHide: true});
    if (result.error || result.status !== 0) throw new Error('Fixture Git command failed.');
    return result.stdout.trim();
  }
  const commit = () => { git(['add', '-A']); git(['commit', '--no-gpg-sign', '-qm', 'Fixture checkpoint']); };
  try {
    git(['-c', `init.templateDir=${hooks}`, 'init', '-q']);
    writeFileSync(join(repo, 'README.md'), 'Synthetic backup safety fixture. No usable credentials.\n');
    commit();
    run({repo, commit, git});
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

test('a nested directory cannot be substituted for the repository root', () => fixture(({repo}) => {
  const nested = join(repo, 'nested-directory');
  mkdirSync(nested);
  assert.throws(() => assertSafeHistory(nested), /Git repository does not match the UGN project directory/);
}));

test('backup boundaries reject internal destinations before creation and accept a distinct external sibling', () => fixture(({repo}) => {
  for (const destination of [repo, join(repo, 'new-backup'), join(repo, '..backup')]) {
    assert.throws(() => resolveExternalBackupDirectory(repo, destination), /outside the working repository/);
  }
  assert.equal(existsSync(join(repo, 'new-backup')), false);
  assert.equal(existsSync(join(repo, '..backup')), false);
  const sibling = join(dirname(repo), 'repository-backups');
  assert.equal(resolveExternalBackupDirectory(repo, sibling), sibling);
  assert.equal(existsSync(sibling), false);
}));

test('Windows 8.3 aliases identify the same repository without weakening the root boundary', {skip: process.platform !== 'win32'}, context => fixture(({repo}) => {
  const alias = windowsShortPath(repo);
  const canonical = realpathSync.native(repo);
  if (relative(canonical, realpathSync(alias)) === '') {
    context.skip('This filesystem does not expose a distinct 8.3 alias for the fixture.');
    return;
  }
  // Reproduce the original failure, including when TMP itself already uses RUNNER~1:
  // JS realpath keeps the alias while Git reports the expanded physical directory.
  assert.notEqual(relative(canonical, realpathSync(alias)), '');
  assert.equal(relative(canonical, realpathSync.native(alias)), '');
  assert.equal(assertSafeHistory(alias).blobs, 1);
  assert.throws(() => resolveExternalBackupDirectory(repo, alias), /outside the working repository/);
  assert.throws(() => resolveExternalBackupDirectory(repo, join(alias, 'new-backup')), /outside the working repository/);
  assert.equal(existsSync(join(repo, 'new-backup')), false);
}));

test('Windows short-path CLI entry points verify recoverable backups and reject dirty source', {skip: process.platform !== 'win32'}, context => fixture(({repo, commit, git}) => {
  mkdirSync(join(repo, 'scripts'));
  for (const name of ['git-safety.mjs', 'backup.mjs']) {
    writeFileSync(join(repo, 'scripts', name), readFileSync(new URL(`./${name}`, import.meta.url)));
  }
  commit();
  const alias = windowsShortPath(repo);
  if (relative(realpathSync.native(repo), realpathSync(alias)) === '') {
    context.skip('This filesystem does not expose a distinct 8.3 alias for the fixture.');
    return;
  }
  // Keep the entry filenames' .mjs extension: Node rejects uppercase DOS .MJS
  // before loading any module. The containing project and cwd use real 8.3 aliases.
  const scanner = join(alias, 'scripts', 'git-safety.mjs');
  const backup = join(alias, 'scripts', 'backup.mjs');
  const checked = spawnSync(process.execPath, [scanner], {cwd: alias, encoding: 'utf8', windowsHide: true});
  assert.equal(checked.status, 0, checked.stderr);
  assert.match(checked.stdout, /Tracked-history checks passed/);
  const validDirectory = join(dirname(repo), 'verified-cli-backup');
  const bundled = spawnSync(process.execPath, [backup, validDirectory], {cwd: alias, encoding: 'utf8', windowsHide: true});
  assert.equal(bundled.status, 0, bundled.stderr);
  assert.match(bundled.stdout, /Verified Git backup/);
  const bundles = readdirSync(validDirectory).filter(name => name.endsWith('.bundle'));
  assert.equal(bundles.length, 1);
  const bundle = join(validDirectory, bundles[0]);
  git(['bundle', 'verify', bundle]);
  const recovered = join(dirname(repo), 'recovered-source');
  git(['clone', '--quiet', bundle, recovered]);
  // Compare Git identities: Windows checkout line endings may legitimately differ.
  assert.equal(git(['-C', recovered, 'rev-parse', 'HEAD']), git(['rev-parse', 'HEAD']));
  assert.equal(git(['-C', recovered, 'rev-parse', 'HEAD:scripts/backup.mjs']), git(['rev-parse', 'HEAD:scripts/backup.mjs']));
  writeFileSync(join(repo, 'uncommitted.txt'), 'The CLI must refuse to omit this working-tree change.');
  const backupDirectory = join(dirname(repo), 'cli-backup-must-not-be-created');
  for (const args of [[scanner], [backup, backupDirectory]]) {
    const rejected = spawnSync(process.execPath, args, {cwd: alias, encoding: 'utf8', windowsHide: true});
    assert.equal(rejected.status, 1);
    assert.match(rejected.stderr, /working-tree changes/);
  }
  assert.equal(existsSync(backupDirectory), false);
}));
