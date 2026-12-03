import {readFile, writeFile} from 'node:fs/promises';
import {realpathSync} from 'node:fs';
import {dirname, isAbsolute, relative, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = realpathSync.native(resolve(dirname(fileURLToPath(import.meta.url)), '../..'));
if (!process.argv[2]) throw new Error('Pass the isolated client checkout to patch its native resource pack admission.');
const checkout = realpathSync.native(resolve(process.argv[2]));
const difference = relative(root, checkout);
if (!difference || difference === '..' || difference.startsWith(`..${sep}`) || isAbsolute(difference)) throw new Error('The client checkout must remain inside the UGN workspace.');
const path = resolve(checkout, 'src/resourcePack.ts');
const original = (await readFile(path, 'utf8')).replaceAll('\r\n', '\n');
const marker = '// UGN_NATIVE_RESOURCE_PACK_PIPELINE_V2';
{
  const start = original.includes(marker) ? original.indexOf(marker) : original.indexOf('export const onAppLoad = () => {');
  const end = original.indexOf('const updateAllReplacableTextures = async () => {', start);
  if (start < 0 || end < start || (!original.slice(start, end).includes('Pretend Installed') && !original.includes('// UGN_NATIVE_RESOURCE_PACK_GATE_V1') && !original.includes(marker))) throw new Error('The reviewed stock resource pack handler could not be identified; no source was changed.');
  const replacement = `${marker}
export const applyVerifiedServerResourcePacks = async (stack, signal?: AbortSignal) => {
  signal?.throwIfAborted()
  // Inputs have already passed SHA1, bounded archive/image decoding in a
  // dedicated worker, path/type validation and exact native format checks.
  const files = new Map<string, Uint8Array>()
  for (const pack of stack) for (const [path, bytes] of pack.files) files.set(path, bytes)
  if (files.size) await mountVerifiedServerResourcePackFiles(files, signal)
  else unmountServerResourcePack()
  signal?.throwIfAborted()
  if (!appViewer.resourcesManager.currentConfig) {
    if (files.size) throw new Error('Native renderer is not configured')
    return
  }
  if (appViewer.resourcesManager.currentConfig.version !== '26.2') throw new Error('Native renderer version mismatch')
  await updateTextures()
  // The legacy install path swallowed errors and acknowledged immediately.
  // Await the actual GUI and main/off-thread backend reload acknowledgements.
  await appViewer.resourcesManager.promiseAssetsReady
  if (appViewer.currentDisplay === 'world') {
    const backend = appViewer.backend?.backendMethods
    if (typeof backend?.ugnReloadResourcePack !== 'function') throw new Error('Native renderer reload acknowledgement unavailable')
    await backend.ugnReloadResourcePack()
  }
  signal?.throwIfAborted()
  if (currentErrors.length) throw new Error('The native renderer rejected resource pack content')
  gameAdditionalState.usingServerResourcePack = files.size > 0
}

export const onAppLoad = () => {
  customEvents.on('mineflayerBotCreated', () => {
    const currentBot = bot
    const controller = createNativeResourcePackController({
      client: currentBot._client,
      approvedHosts: getLaunchContext().resourcePackHosts ?? [],
      requestPack: requestResourcePack,
      cache: new IndexedDbPackCache(),
      apply: applyVerifiedServerResourcePacks,
      confirm: async (required, signal) => {
        signal.throwIfAborted()
        notify({ type: 'ugn:client-state', state: 'resource-pack-consent' })
        const choice = await showOptionsModal(required ? 'UGN requires a verified server resource pack. Download and apply it?' : 'Download and apply the verified UGN server resource pack?', ['Download and apply', 'Decline'], { cancel: true })
        signal.throwIfAborted()
        return choice === 'Download and apply'
      },
      notify: message => showNotification(message),
      disconnect: reason => currentBot.end(reason),
      state: (downloading, installing) => {
        resourcePackState.isServerDownloading = downloading
        resourcePackState.isServerInstalling = installing
        notify({ type: 'ugn:client-state', state: downloading ? 'resource-pack-downloading' : installing ? 'resource-pack-applying' : 'resource-pack-idle' })
      },
      progress: (downloaded, total) => reportResourcePackDownload(downloaded, total ?? 0),
    })
    const fail = () => currentBot.end('The native resource pack pipeline failed.')
    currentBot._client.on('add_resource_pack' as any, packet => { void controller.offer(packet).catch(fail) })
    currentBot._client.on('remove_resource_pack' as any, packet => { void controller.remove(packet).catch(fail) })
    currentBot.once('end', () => controller.dispose())
  })
  subscribe(resourcePackState, () => {
    if (!resourcePackState.resourcePackInstalled) return
    void updateAllReplacableTextures()
  })
}

`;
  let updated = original.slice(0, start) + replacement + original.slice(end);
  if (!updated.includes("import { createNativeResourcePackController } from '../ugn/resource-pack'")) updated = `import { createNativeResourcePackController } from '../ugn/resource-pack'\nimport { getLaunchContext, requestResourcePack } from '../ugn/transport'\nimport { mountVerifiedServerResourcePackFiles } from './browserfs'\n` + updated;
  updated = updated.replace("import { getLaunchContext, requestResourcePack } from '../ugn/transport'", "import { getLaunchContext, requestResourcePack, notify } from '../ugn/transport'");
  if (!updated.includes("import { IndexedDbPackCache } from 'ugn-resource-pack-cache'")) updated = "import { IndexedDbPackCache } from 'ugn-resource-pack-cache'\n" + updated;
  // An invalid image must reject rather than leave the required-pack gate open.
  updated = updated.replace('await new Promise((resolve, reject) => {\n    img.onload = resolve\n    img.onerror = reject\n  })', `await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { img.src = ''; reject(new Error('Resource texture load timed out')) }, 30_000)
    img.onload = event => { clearTimeout(timer); resolve(event) }
    img.onerror = () => { clearTimeout(timer); reject(new Error('Resource texture could not be decoded')) }
  })`);
  updated = updated.replace("await new Promise((resolve, reject) => {\n    probeImg.addEventListener('load', resolve)\n  })", `await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { probeImg.src = ''; reject(new Error('Resource texture probe timed out')) }, 30_000)
    probeImg.onload = event => { clearTimeout(timer); resolve(event) }
    probeImg.onerror = () => { clearTimeout(timer); reject(new Error('Resource texture could not be decoded')) }
  })`);
  await writeFile(path, updated);
  console.log('Installed worker-verified, UUID-bound resource pack pipeline with actual renderer reload acknowledgement.');
}

const filesystemPath = resolve(checkout, 'src/browserfs.ts');
let filesystemSource = (await readFile(filesystemPath, 'utf8')).replaceAll('\r\n', '\n');
if (filesystemSource.includes("import { join } from 'path'")) filesystemSource = filesystemSource.replace("import { join } from 'path'", "import { join, dirname } from 'path'");
if (!filesystemSource.includes("import { join, dirname } from 'path'")) throw new Error('The reviewed filesystem path import was not found.');
const mountMarker = '// UGN_VERIFIED_RESOURCE_PACK_MEMORY_MOUNT_V1';
if (!filesystemSource.includes(mountMarker)) {
  const oldImport = "import { configure, promises as zenFsPromises, umount } from '@zenfs/core'";
  if (!filesystemSource.includes(oldImport)) throw new Error('The reviewed ZenFS import was not found.');
  filesystemSource = filesystemSource.replace(oldImport, "import { configure, InMemory, promises as zenFsPromises, umount } from '@zenfs/core'");
  filesystemSource += `
${mountMarker}
/** Only fully validated file maps enter this memory-only mount. No ZIP is
 * inflated a second time and no server pack writes to persistent /data. */
export const mountVerifiedServerResourcePackFiles = async (files: ReadonlyMap<string, Uint8Array>, signal?: AbortSignal) => {
  signal?.throwIfAborted()
  let total = 0
  for (const [path, bytes] of files) {
    if (!path || path.startsWith('/') || path.includes('\\\\') || path.split('/').some(part => !part || part === '.' || part === '..') || !(bytes instanceof Uint8Array)) throw new Error('Invalid verified resource path')
    total += bytes.byteLength
  }
  if (files.size > 20_000 || total > 512 * 1024 * 1024 || !files.has('pack.mcmeta')) throw new Error('Verified resource pack memory budget exceeded')
  unmountServerResourcePack()
  try {
    await configure({ mounts: { '/resourcepack': { backend: InMemory, maxSize: 544 * 1024 * 1024, label: 'verified-server-pack' } } })
    for (const [path, bytes] of files) {
      signal?.throwIfAborted()
      const target = '/resourcepack/' + path
      await zenFsPromises.mkdir(dirname(target), { recursive: true })
      await zenFsPromises.writeFile(target, bytes)
    }
  } catch (error) {
    unmountServerResourcePack()
    throw error
  }
}
`;
  await writeFile(filesystemPath, filesystemSource);
}
else await writeFile(filesystemPath, filesystemSource);

// Apply these narrow fixes on both a fresh stock checkout and an earlier V2
// checkout. Source normalization above makes Windows checkout policy irrelevant.
let boundedImages = (await readFile(path, 'utf8')).replaceAll('\r\n', '\n');
boundedImages = boundedImages.replace('await new Promise((resolve, reject) => {\n    img.onload = resolve\n    img.onerror = reject\n  })', `await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { img.src = ''; reject(new Error('Resource texture load timed out')) }, 30_000)
    img.onload = event => { clearTimeout(timer); resolve(event) }
    img.onerror = () => { clearTimeout(timer); reject(new Error('Resource texture could not be decoded')) }
  })`);
boundedImages = boundedImages.replace("await new Promise((resolve, reject) => {\n    probeImg.addEventListener('load', resolve)\n  })", `await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { probeImg.src = ''; reject(new Error('Resource texture probe timed out')) }, 30_000)
    probeImg.onload = event => { clearTimeout(timer); resolve(event) }
    probeImg.onerror = () => { clearTimeout(timer); reject(new Error('Resource texture could not be decoded')) }
  })`);
// Native packs routinely use nested model paths; the original reader only
// visited the first directory level and silently ignored those models.
boundedImages = boundedImages.replaceAll('const files = await fs.promises.readdir(path)', 'const files = (await getFilesMapFromDir(path)).map(file => file.slice(path.length + 1))');
if (!boundedImages.includes("Resource texture load timed out") || !boundedImages.includes('const files = (await getFilesMapFromDir(path))')) throw new Error('Reviewed image/model reader boundaries changed.');
await writeFile(path, boundedImages);
