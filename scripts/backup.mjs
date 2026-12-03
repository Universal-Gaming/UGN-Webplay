import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, realpathSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertSafeHistory, gitOutput, projectRoot } from './git-safety.mjs';

function inside(parent, child) {
  const difference = relative(parent, child);
  return difference === '' || (difference !== '..' && !difference.startsWith(`..${sep}`) && !isAbsolute(difference));
}

/** Resolve existing aliases before considering absent descendants; no directories are created. */
export function resolveExternalBackupDirectory(repository, requested) {
  const root = realpathSync.native(repository);
  let ancestor = resolve(requested);
  const missing = [];
  while (!existsSync(ancestor)) {
    const parent = dirname(ancestor);
    if (parent === ancestor) throw new Error('The backup destination has no accessible existing parent.');
    missing.unshift(basename(ancestor));
    ancestor = parent;
  }
  const destination = resolve(realpathSync.native(ancestor), ...missing);
  if (inside(root, destination)) throw new Error('Backups must be outside the working repository.');
  return destination;
}

export function createBackup(requestedDirectory) {
  assertSafeHistory();
  const requested = resolveExternalBackupDirectory(projectRoot, requestedDirectory || join(tmpdir(), 'UGN-WebPlay-backups'));
  mkdirSync(requested, {recursive: true, mode: 0o700});
  // Recheck after creation before opening any bundle, including newly introduced links.
  const directory = resolveExternalBackupDirectory(projectRoot, requested);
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
}

if (process.argv[1] && relative(realpathSync.native(fileURLToPath(import.meta.url)), realpathSync.native(resolve(process.argv[1]))) === '') {
  try { createBackup(process.argv[2]); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
