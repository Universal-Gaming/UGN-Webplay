import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export function gitOutput(args, options = {}) {
  const result = spawnSync('git', args, { cwd: projectRoot, windowsHide: true, maxBuffer: 40 * 1024 * 1024, ...options });
  if (result.error || result.status !== 0) throw new Error('Git verification failed; no source content was logged.');
  return result.stdout;
}

/** Read only: reject common secret files and credential formats across every reachable ref. */
export function assertSafeHistory(repository = projectRoot) {
  const readGit = (args, options = {}) => gitOutput(args, {cwd: repository, ...options});
  const top = readGit(['rev-parse', '--show-toplevel']).toString('utf8').trim();
  // On Windows the JS realpath implementation preserves 8.3 aliases such as
  // RUNNER~1, while Git reports expanded names. Native canonicalization resolves
  // both through the OS without accepting a different directory or ancestor.
  if (relative(realpathSync.native(repository), realpathSync.native(top)) !== '') throw new Error('Git repository does not match the UGN project directory.');
  const changes = readGit(['status', '--porcelain', '--untracked-files=normal']).toString('utf8');
  if (changes.trim()) throw new Error('Commit or preserve the working-tree changes before backup/sync. Only committed history can be bundled.');
  const paths = readGit(['-c', 'core.quotepath=false', 'log', '--all', '--format=', '--name-only', '-z'])
    .toString('utf8').split('\0').map(value => value.replace(/^[\r\n]+|[\r\n]+$/g, '')).filter(Boolean);
  for (const path of paths) {
    const name = path.split('/').at(-1);
    const envFile = /^\.env(?:\..+)?$/i.test(name) && !/\.(?:example|sample|template)$/i.test(name);
    if (envFile || /(?:^|\/)\.(?:aws|ssh|runtime|cache)(?:\/|$)/i.test(path) || /(?:^|\/)node_modules(?:\/|$)/i.test(path)
        || /\.(?:pem|key|pfx|p12|keystore)$/i.test(name)
        || /^(?:credentials|secrets|tokens?|token[-_]cache|auth[-_]cache|sessions?)\.(?:json|ini|ya?ml|toml|txt|csv|db|sqlite3?)$/i.test(name)) {
      throw new Error('A sensitive file path exists in tracked history. Review it before backup or synchronization.');
    }
  }
  const objects = readGit(['rev-list', '--objects', '--all']).toString('utf8').trim().split('\n').filter(Boolean).map(line => line.trim().split(' ')[0]);
  if (!objects.length || objects.length > 200_000) throw new Error('Git history is empty or exceeds the automatic review budget.');
  const metadata = readGit(['cat-file', '--batch-check=%(objectname) %(objecttype) %(objectsize)'], {input: objects.join('\n') + '\n'})
    .toString('utf8').trim().split('\n').map(line => {
      const match = /^([a-f0-9]{40,64}) (blob|tree|commit|tag) (\d+)$/.exec(line.trim());
      if (!match) throw new Error('Git returned invalid object metadata.');
      return {id: match[1], type: match[2], size: Number(match[3])};
    });
  const blobs = metadata.filter(entry => entry.type === 'blob');
  if (blobs.some(entry => entry.size > 16 * 1024 * 1024)
      || blobs.reduce((total, entry) => total + entry.size, 0) > 512 * 1024 * 1024) {
    throw new Error('Tracked content exceeds the automatic credential-review budget. Review large assets before sharing history.');
  }
  const patterns = [
    /\bgh[pousr]_[A-Za-z0-9]{30,}\b/,
    /\bgithub_pat_[A-Za-z0-9_]{40,}\b/,
    /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
    /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/,
    /\bnpm_[A-Za-z0-9]{30,}\b/,
    /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/,
    /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}\b/,
    /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
    /["'](?:access_?token|refresh_?token|client_secret|password)["']\s*:\s*["'][A-Za-z0-9_+./=-]{32,}["']/i,
    /(?:^|\n)[\t ]*(?:UGN_MICROSOFT_CLIENT_SECRET|GITHUB_TOKEN|GH_TOKEN|NPM_TOKEN|AWS_SECRET_ACCESS_KEY)[\t ]*=[\t ]*["']?[^\s"'#\r\n]+/i,
    /(?:^|\n)[\t ]*(?:\/\/[^\r\n]*:)?_authToken[\t ]*=[\t ]*[^\s#;\r\n]+/i,
  ];
  for (let index = 0; index < blobs.length;) {
    const batch = [];
    let size = 0;
    while (index < blobs.length && batch.length < 100 && size + blobs[index].size <= 32 * 1024 * 1024) {
      batch.push(blobs[index]); size += blobs[index].size; index++;
    }
    const output = readGit(['cat-file', '--batch'], {input: batch.map(entry => entry.id).join('\n') + '\n'});
    let offset = 0;
    for (const entry of batch) {
      const end = output.indexOf(10, offset);
      if (end < 0 || output.subarray(offset, end).toString('utf8') !== `${entry.id} blob ${entry.size}`) throw new Error('Git content framing failed.');
      const content = output.subarray(end + 1, end + 1 + entry.size).toString('utf8');
      if (patterns.some(pattern => pattern.test(content))) throw new Error(`Possible credential material exists in tracked history (object ${entry.id.slice(0, 12)}). Review and remediate it before sharing.`);
      offset = end + 1 + entry.size + 1;
      if (output[offset - 1] !== 10) throw new Error('Git content framing failed.');
    }
  }
  return {objects: objects.length, blobs: blobs.length};
}

if (process.argv[1] && relative(realpathSync.native(fileURLToPath(import.meta.url)), realpathSync.native(resolve(process.argv[1]))) === '') {
  try {
    const result = assertSafeHistory();
    console.log(`Tracked-history checks passed (${result.objects} objects, ${result.blobs} file versions). Review staged changes for secrets before committing.`);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
