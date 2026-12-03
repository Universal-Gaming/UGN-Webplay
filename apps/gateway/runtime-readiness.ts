import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readFile, readdir, realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';

export interface RuntimeReadiness {ready: boolean; version: '26.2'; protocol: 776; reason: string; sourceRevision?: string}
function within(root: string, child: string): boolean { const path = relative(root, child); return path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path); }
/** Read only: enable an installed native runtime only when every declared built artifact matches. */
export async function inspectRuntime(projectDirectory = process.cwd()): Promise<RuntimeReadiness> {
  const unavailable = (reason: string): RuntimeReadiness => ({ready: false, version: '26.2', protocol: 776, reason});
  try {
    const project = await realpath(projectDirectory);
    const expected = resolve(project, 'dist/client');
    const distInfo = await lstat(resolve(project, 'dist')), directoryInfo = await lstat(expected);
    if (!distInfo.isDirectory() || distInfo.isSymbolicLink() || !directoryInfo.isDirectory() || directoryInfo.isSymbolicLink()) return unavailable('The installed game client directory must not be a link.');
    const directory = await realpath(expected);
    const canonical = relative(project, directory).split(sep).join('/');
    if (!within(project, directory) || (process.platform === 'win32' ? canonical.toLowerCase() : canonical) !== 'dist/client') return unavailable('The installed game client is outside its canonical project boundary.');
    const manifestPath = resolve(directory, 'runtime-manifest.json');
    const manifestInfo = await lstat(manifestPath);
    if (!manifestInfo.isFile() || manifestInfo.isSymbolicLink() || manifestInfo.size > 65536 || !within(directory, await realpath(manifestPath))) return unavailable('The installed game client manifest is invalid.');
    const value: unknown = JSON.parse(await readFile(manifestPath, 'utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) return unavailable('The installed game client manifest is invalid.');
    const manifest = value as Record<string, unknown>;
    if (manifest.version !== '26.2' || manifest.protocol !== 776 || manifest.entry !== 'index.html'
      || typeof manifest.sourceRevision !== 'string' || !/^[a-f0-9]{40}$/.test(manifest.sourceRevision)
      || !['runtime-official', 'original'].includes(String(manifest.assetMode))
      || !Array.isArray(manifest.artifacts) || !manifest.artifacts.length || manifest.artifacts.length > 2048) return unavailable('A verified native Java 26.2 client build is required.');
    const names = new Set<string>(), exactNames = new Set<string>(); let total = 0;
    for (const item of manifest.artifacts) {
      if (!item || typeof item !== 'object') return unavailable('The installed game client artifact list is invalid.');
      const record = item as Record<string, unknown>;
      if (typeof record.path !== 'string' || record.path.length > 512 || !/^[A-Za-z0-9_./-]+$/.test(record.path) || record.path.startsWith('/') || record.path.split('/').some(part => !part || part === '.' || part === '..')
        || typeof record.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(record.sha256) || names.has(record.path.toLowerCase())) return unavailable('The installed game client artifact list is invalid.');
      names.add(record.path.toLowerCase()); exactNames.add(record.path);
      const requested = resolve(directory, record.path), entryInfo = await lstat(requested);
      if (!entryInfo.isFile() || entryInfo.isSymbolicLink()) return unavailable('The installed game client contains a linked or invalid artifact.');
      const path = await realpath(requested);
      if (!within(directory, path)) return unavailable('The installed game client contains an external artifact.');
      const metadata = await stat(path); total += metadata.size;
      if (!metadata.isFile() || metadata.size > 64 * 1024 * 1024 || total > 256 * 1024 * 1024) return unavailable('The installed game client exceeds its artifact budget.');
      const hash = createHash('sha256'); for await (const chunk of createReadStream(path)) hash.update(chunk);
      if (hash.digest('hex') !== record.sha256) return unavailable('The installed game client failed its integrity check.');
    }
    if (!names.has('index.html')) return unavailable('The installed game client entry is missing.');
    let inspected = 0;
    async function inventory(folder: string, depth = 0): Promise<boolean> {
      if (depth > 32) return false;
      for (const entry of await readdir(folder, {withFileTypes: true})) {
        if (++inspected > 8192 || entry.isSymbolicLink()) return false;
        const path = resolve(folder, entry.name);
        if (!within(directory, await realpath(path))) return false;
        if (entry.isDirectory()) { if (!await inventory(path, depth + 1)) return false; }
        else if (!entry.isFile()) return false;
        else { const name = relative(directory, path).split(sep).join('/'); if (name !== 'runtime-manifest.json' && !exactNames.has(name)) return false; }
      }
      return true;
    }
    if (!await inventory(directory)) return unavailable('The installed game client inventory contains unlisted or linked artifacts.');
    return {ready: true, version: '26.2', protocol: 776, sourceRevision: manifest.sourceRevision, reason: 'Native client build and encrypted gateway transport are installed. Live gameplay acceptance is still required.'};
  } catch { return unavailable('The native Java 26.2 game client is not installed on this gateway.'); }
}
