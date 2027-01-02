import { readFile, writeFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = realpathSync.native(resolve(dirname(fileURLToPath(import.meta.url)), '../..'));
if (!process.argv[2]) throw new Error('Pass the isolated installed client checkout.');
const client = realpathSync.native(resolve(process.argv[2]));
const difference = relative(root, client);
if (!difference || difference === '..' || difference.startsWith(`..${sep}`) || isAbsolute(difference)) throw new Error('The client must remain inside the workspace.');
const require = createRequire(resolve(client, 'package.json'));
const manifestPath = require.resolve('minecraft-renderer/package.json');
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
if (manifest.name !== 'minecraft-renderer' || manifest.version !== '0.1.156') throw new Error('Only the reviewed renderer 0.1.156 may receive this patch.');
const renderer = realpathSync.native(dirname(manifestPath));
const rendererDifference = relative(root, renderer);
if (!rendererDifference || rendererDifference === '..' || rendererDifference.startsWith(`..${sep}`) || isAbsolute(rendererDifference)) throw new Error('Installed renderer must remain inside the workspace.');

const backendPath = resolve(renderer, 'src/three/graphicsBackendBase.ts');
let backend = (await readFile(backendPath, 'utf8')).replaceAll('\r\n', '\n');
if (!backend.includes('// UGN_PACK_RELOAD_ACK_V1')) {
  const before = '  return {\n    updateMap: worldRenderer.entities.updateMap.bind(worldRenderer.entities),';
  if (backend.split(before).length !== 2) throw new Error('Reviewed renderer backend boundary changed.');
  backend = backend.replace(before, `  return {
    // UGN_PACK_RELOAD_ACK_V1: worker-proxy calls preserve ordering after the
    // resource snapshot/event messages and resolve after the actual reload.
    ugnReloadResourcePack: () => worldRenderer.updateAssetsData(),
    updateMap: worldRenderer.entities.updateMap.bind(worldRenderer.entities),`);
  await writeFile(backendPath, backend);
}

const worldPath = resolve(renderer, 'src/three/worldRendererThree.ts');
let world = (await readFile(worldPath, 'utf8')).replaceAll('\r\n', '\n');
if (!world.includes('// UGN_SERIAL_PACK_RELOAD_V1')) {
  const before = '  async updateAssetsData(): Promise<void> {\n';
  if (world.split(before).length !== 2) throw new Error('Reviewed world texture reload boundary changed.');
  world = world.replace(before, `  // UGN_SERIAL_PACK_RELOAD_V1: the event listener and explicit RPC must not
  // dispose each other's textures while two asynchronous reloads overlap.
  private ugnAssetReload = Promise.resolve()
  updateAssetsData(): Promise<void> {
    const operation = this.ugnAssetReload.then(() => this.ugnUpdateAssetsDataOnce())
    this.ugnAssetReload = operation.catch(() => {})
    return operation
  }

  private async ugnUpdateAssetsDataOnce(): Promise<void> {
`);
  await writeFile(worldPath, world);
}
console.log('Patched native renderer with serialized, acknowledged resource pack texture reload.');
