import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const manifestUrl = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const allowedHosts = new Set(['piston-meta.mojang.com', 'piston-data.mojang.com', 'launchermeta.mojang.com', 'launcher.mojang.com']);
function officialUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || !allowedHosts.has(url.hostname) || url.username || url.password || url.hash || url.port) throw new Error('Official artifact URL did not match the approved distribution hosts.');
  return url.href;
}
async function bytes(url, limit) {
  const response = await fetch(officialUrl(url), {redirect: 'error', signal: globalThis.AbortSignal.timeout(30_000)});
  if (!response.ok || !response.body) throw new Error('Official version metadata could not be retrieved.');
  const chunks = []; let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > limit) throw new Error('Official version metadata exceeded its budget.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function digest(path, algorithm) {
  const hash = createHash(algorithm);
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}
async function artifact(url, path, expected) {
  let exists = false;
  try { const info = await stat(path); exists = info.isFile(); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (exists) {
    if ((await stat(path)).size !== expected.size || await digest(path, 'sha1') !== expected.sha1) throw new Error('The cached official jar failed its expected digest. Preserve and inspect it before retrying.');
    return;
  }
  if (!Number.isSafeInteger(expected.size) || expected.size < 1 || expected.size > 128 * 1024 * 1024 || !/^[a-f0-9]{40}$/.test(expected.sha1)) throw new Error('Official server artifact metadata is invalid.');
  const temporary = `${path}.${randomBytes(8).toString('hex')}.partial`;
  let retained = false;
  try {
    const response = await fetch(officialUrl(url), {redirect: 'error', signal: globalThis.AbortSignal.timeout(120_000)});
    if (!response.ok || !response.body) throw new Error('The official server jar could not be retrieved.');
    const hash = createHash('sha1'); let size = 0;
    await pipeline(Readable.fromWeb(response.body), new Transform({transform(chunk, _encoding, done) {
      size += chunk.length;
      if (size > expected.size) { done(new Error('Official jar exceeded its expected size.')); return; }
      hash.update(chunk); done(null, chunk);
    }}), createWriteStream(temporary, {flags: 'wx', mode: 0o600}));
    if (size !== expected.size || hash.digest('hex') !== expected.sha1) throw new Error('Official jar integrity verification failed.');
    await rename(temporary, path); retained = true;
  } finally { if (!retained) await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
}

const manifest = JSON.parse((await bytes(manifestUrl, 4 * 1024 * 1024)).toString('utf8'));
const versions = process.argv.includes('--compare-base') ? ['26.1', '26.2'] : ['26.2'];
for (const id of versions) {
  const entry = manifest.versions.find(version => version.id === id && version.type === 'release');
  if (!entry || !/^[a-f0-9]{40}$/.test(entry.sha1)) throw new Error('The requested official Java release is not available.');
  const metadataBytes = await bytes(entry.url, 4 * 1024 * 1024);
  if (createHash('sha1').update(metadataBytes).digest('hex') !== entry.sha1) throw new Error('Official release metadata failed its manifest digest.');
  const metadata = JSON.parse(metadataBytes.toString('utf8'));
  if (metadata.id !== id || !metadata.downloads?.server) throw new Error('Official release metadata has no matching server.');
  const directory = resolve(root, '.cache/native/official', id);
  await mkdir(directory, {recursive: true});
  await writeFile(resolve(directory, 'version.json'), metadataBytes);
  await artifact(metadata.downloads.server.url, resolve(directory, 'server.jar'), metadata.downloads.server);
  const report = {id, metadataUrl: entry.url, metadataSha1: entry.sha1, server: metadata.downloads.server,
    serverSha256: await digest(resolve(directory, 'server.jar'), 'sha256'), java: metadata.javaVersion};
  await writeFile(resolve(directory, 'artifact-evidence.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
}
