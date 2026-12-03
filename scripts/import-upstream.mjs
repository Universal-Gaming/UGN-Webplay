import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const lock = JSON.parse(readFileSync(resolve(root, 'upstream.lock.json'), 'utf8'));
const target = resolve(root, 'upstream', 'minecraft-web-client');
if (!target.startsWith(root + sep) || !/^[a-f0-9]{40}$/.test(lock.client.revision)) throw new Error('Invalid upstream checkout configuration');

function git(args, capture = false) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', stdio: capture ? 'pipe' : 'inherit', windowsHide: true, maxBuffer: 8388608 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Git command failed (${result.status})`);
  return result.stdout?.trim() ?? '';
}

if (!existsSync(target)) {
  mkdirSync(dirname(target), { recursive: true });
  if (!realpathSync(dirname(target)).startsWith(realpathSync(root) + sep)) throw new Error('Upstream parent must remain inside this project');
  git(['clone', '--filter=blob:none', '--no-checkout', lock.client.repository, target]);
} else {
  if (lstatSync(target).isSymbolicLink() || !realpathSync(target).startsWith(realpathSync(root) + sep)) throw new Error('Upstream checkout must remain inside this project');
  if (!existsSync(resolve(target, '.git'))) throw new Error('Existing upstream directory is not a Git checkout; refusing to overwrite it');
  const metadata = resolve(target, '.git');
  if (!lstatSync(metadata).isDirectory() || lstatSync(metadata).isSymbolicLink()
      || !realpathSync(metadata).startsWith(realpathSync(target) + sep)) throw new Error('Upstream Git metadata must remain inside its checkout');
  if (git(['-C', target, 'remote', 'get-url', 'origin'], true) !== lock.client.repository) throw new Error('Existing upstream remote does not match the reviewed repository');
  if (git(['-C', target, 'status', '--porcelain'], true)) throw new Error('Existing upstream checkout has changes; preserve them before importing');
}

git(['-C', target, 'fetch', '--no-tags', 'origin', lock.client.revision]);
// Deliberately inspect source without fetching the proprietary asset directories.
git(['-C', target, 'sparse-checkout', 'set', '--no-cone', '/src/', '/scripts/', '/patches/', '/prismarine-viewer/',
  '/package.json', '/pnpm-lock.yaml', '/LICENSE', '/README.MD', '/TECH.md', '/config.json', '/rsbuild.config.ts', '/rsbuildSharedConfig.ts']);
git(['-C', target, 'checkout', '--detach', lock.client.revision]);
const revision = git(['-C', target, 'rev-parse', 'HEAD'], true);
if (revision !== lock.client.revision) throw new Error('Upstream revision mismatch');
const lockResult = spawnSync('git', ['-C', target, 'show', `${revision}:pnpm-lock.yaml`], { cwd: root, windowsHide: true, maxBuffer: 8388608 });
if (lockResult.error || lockResult.status !== 0) throw new Error('Unable to read upstream dependency lock');
if (createHash('sha256').update(lockResult.stdout).digest('hex') !== lock.client.pnpmLockSha256) throw new Error('Upstream dependency lock digest mismatch');
console.log(`Verified source-only upstream checkout: ${revision}`);
console.log('No dependencies installed, no assets bundled, no gameplay authorization granted. See docs/upstream.md.');
