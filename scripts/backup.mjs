import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, closeSync, fsyncSync, mkdirSync, openSync, realpathSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { assertSafeHistory, gitOutput, projectRoot } from './git-safety.mjs';

function inside(parent, child) {
  const difference = relative(parent, child);
  return difference === '' || (!difference.startsWith('..') && !isAbsolute(difference));
}

try {
  assertSafeHistory();
  const requested = resolve(process.argv[2] || join(tmpdir(), 'UGN-WebPlay-backups'));
  const root = realpathSync(projectRoot);
  if (inside(root, requested)) throw new Error('Backups must be outside the working repository.');
  mkdirSync(requested, {recursive: true, mode: 0o700});
  const directory = realpathSync(requested);
  if (inside(root, directory)) throw new Error('The backup directory resolves inside the working repository.');
  const head = gitOutput(['rev-parse', '--short=12', 'HEAD']).toString('utf8').trim();
  if (!/^[a-f0-9]{12}$/.test(head)) throw new Error('Invalid checkpoint identifier.');
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const destination = join(directory, `UGN-WebPlay-${timestamp}-${head}-${randomBytes(4).toString('hex')}.bundle`);
  const descriptor = openSync(destination, 'wx', 0o600);
  let verified = false;
  let descriptorOpen = true;
  try {
    const result = spawnSync('git', ['bundle', 'create', '-', '--all'], {cwd: projectRoot, windowsHide: true, stdio: ['ignore', descriptor, 'pipe']});
    if (result.error || result.status !== 0) throw new Error('Git bundle creation failed; source and credentials were not logged.');
    fsyncSync(descriptor);
    closeSync(descriptor);
    descriptorOpen = false;
    chmodSync(destination, 0o600);
    gitOutput(['bundle', 'verify', destination]);
    const refs = gitOutput(['bundle', 'list-heads', destination]).toString('utf8').trim();
    if (!refs) throw new Error('The created bundle contains no recoverable refs.');
    verified = true;
    console.log(`Verified Git backup: ${destination}`);
    console.log('Only committed Git history is included. Private environment files, runtime sessions, remote configuration, caches and dependency directories are not included.');
  } finally { if (descriptorOpen) closeSync(descriptor); if (!verified) unlinkSync(destination); }
} catch (error) { console.error(error.message); process.exitCode = 1; }
