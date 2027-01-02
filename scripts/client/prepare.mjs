import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const client = join(root, '.cache/native/runtime/client');
export const revision = '9f11bcac972b55dcc52c7e664aa03c1a9cee7324';
const run = (command, args, cwd = client) => {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit', shell: false, env: { ...process.env } });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `${command} failed`);
};

function patch(file, replacements) {
  const target = join(client, file);
  let source = readFileSync(target, 'utf8').replaceAll('\r\n', '\n');
  for (const [before, after] of replacements) {
    if (source.includes(after)) continue;
    assert.equal(source.split(before).length, 2, `Expected unique reviewed patch location in ${file}: ${before.slice(0, 80)}`);
    source = source.replace(before, after);
  }
  writeFileSync(target, source);
}

export function prepareSource() {
  if (!existsSync(join(client, '.git'))) {
    mkdirSync(dirname(client), { recursive: true });
    run('git', ['clone', '--no-checkout', 'https://github.com/zardoy/minecraft-web-client.git', client], root);
    run('git', ['checkout', '--detach', revision]);
  }
  const actual = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: client, encoding: 'utf8' });
  assert.equal(actual.status, 0); assert.equal(actual.stdout.trim(), revision, 'Client source revision must be the reviewed immutable pin');
  mkdirSync(join(client, 'ugn'), { recursive: true });
  for (const file of ['bootstrap.ts', 'runtime-assets.ts', 'transport.ts', 'resource-pack.ts', 'entity-tracker.ts', 'rsbuild.config.ts', 'index.html']) copyFileSync(join(root, 'patches/client', file), join(client, 'ugn', file));
  const packagePath = join(client, 'package.json');
  const manifest = JSON.parse(readFileSync(packagePath, 'utf8'));
  const lock = JSON.parse(readFileSync(join(root, 'scripts/client/source-lock.json'), 'utf8'));
  for (const [name, entry] of Object.entries(lock.nativePackages)) {
    manifest.pnpm.overrides[name] = entry.url;
    for (const section of ['dependencies', 'devDependencies']) if (manifest[section]?.[name]) manifest[section][name] = entry.url;
  }
  Object.assign(manifest.pnpm.overrides, lock.securityOverrides);
  manifest.dependencies['minecraft-renderer'] = '0.1.156';
  manifest.devDependencies['mc-assets'] = '0.2.91';
  delete manifest.pnpm.patchedDependencies['minecraft-protocol'];
  writeFileSync(packagePath, JSON.stringify(manifest, null, 2) + '\n');
  patch('rsbuildSharedConfig.ts', [["request.includes('minecraft-data/data/pc/1.') || request.includes('prismarine-physics')", "request.includes('minecraft-data/data/pc/1.') /* UGN: reviewed native physics is permitted */"]]);
  patch('src/index.ts', [
    ["import './importsWorkaround'", "import './importsWorkaround'\nimport { authenticateVerifiedProfile, verifiedProfile, getWebsocketStream as getUgnWebsocketStream, notify } from '../ugn/transport'"],
    ["import './dragndrop'", '// UGN: offline world/replay file-drop launch is not registered.'],
    ['appViewer.waitBackendLoadPromises.push(appStartup())', 'appViewer.waitBackendLoadPromises.push(Promise.resolve()) // UGN: no arbitrary client-mod or parent-script loading.'],
    ['export async function connect (connectOptions: ConnectOptions) {', "export async function connect (connectOptions: ConnectOptions) {\n  const verified = verifiedProfile()\n  if (connectOptions.server !== 'play.universalgaming.us:25565' || connectOptions.botVersion !== '26.2' || connectOptions.username !== verified.name || connectOptions.singleplayer || connectOptions.peerId || connectOptions.viewerWsConnect || connectOptions.worldStateFileContents || connectOptions.authenticatedAccount || connectOptions.proxy) throw new Error('UGN_LAUNCH_ONLY')"],
    ['function listenGlobalEvents () {', 'function listenGlobalEvents () {\n  return // UGN: only the verified parent handoff invokes connect.'],
    ['const maybeEnterGame = () => {', 'const maybeEnterGame = () => {\n  return // UGN: no URL, saved-server, offline or replay launch routes.'],
    ['if (parsedServer.isWebSocket) {\n      loadingTimerState.networkOnlyStart', 'if (true /* UGN: fixed Minecraft host, identity-aware gateway stream */) {\n      loadingTimerState.networkOnlyStart'],
    ['clientDataStream = (await getWebsocketStream(server.host)).mineflayerStream', 'clientDataStream = (await getUgnWebsocketStream()).mineflayerStream'],
    ['auth: connectOptions.authenticatedAccount ? async (client, options) => {', 'auth: authenticateVerifiedProfile,\n      __unusedLegacyAuth: connectOptions.authenticatedAccount ? async (client, options) => {'],
    ['} else if (clientDataStream) {\n      // bot.emit(\'inject_allowed\')\n      bot._client.emit(\'connect\')', "} else if (clientDataStream) {\n      // UGN: authenticateVerifiedProfile connects the stream once, after the protocol hooks are ready."],
    ['playerState.reactive.onlineMode = !!connectOptions.authenticatedAccount', 'playerState.reactive.onlineMode = true // UGN: gateway requires verified online-mode ownership'],
    ["const { alwaysReconnect } = appQueryParams", "const alwaysReconnect = false // UGN: parent owns fresh authorization and reconnect"],
    ["localStorage.lastConnectOptions = JSON.stringify(connectOptions)", "void connectOptions // UGN: no connection context is persisted"],
  ]);
  patch('src/appViewer.ts', [['const initialMenuStart = async () => {', 'const initialMenuStart = async () => {\n  return // UGN: no offline menu panorama or demonstration world.']]);
  patch('src/appViewerLoad.ts', [['export const appGraphicBackends = [\n  createGraphicsBackendSingleThread,\n  createGraphicsBackendOffThread,\n]', 'export const appGraphicBackends = [\n  createGraphicsBackendSingleThread,\n] // UGN: only the patched backend with awaited resource reload is exposed.']]);
  patch('src/entities.ts', [
    ["import tracker from '@nxg-org/mineflayer-tracker'", "import { createRenderEntityTracker } from '../ugn/entity-tracker'"],
    ["import { loader as autoJumpPlugin } from '@nxg-org/mineflayer-auto-jump'", '// UGN: manual jumping uses the native MIT physics engine.'],
    ['bot.loadPlugin(tracker)\n  bot.loadPlugin(autoJumpPlugin)', 'bot.tracker = createRenderEntityTracker() as typeof bot.tracker'],
  ]);
  patch('src/boatRenderHints.ts', [["import { BoatStatus } from '@nxg-org/mineflayer-physics-util'", '// Vanilla BoatStatus.IN_WATER is ordinal0; no optional prediction engine is loaded.\ntype BoatStatus = number\nconst BoatStatus = Object.freeze({ IN_WATER: 0 })']]);
  patch('src/react/MainMenuRenderApp.tsx', [['const MainMenuRenderAppBase = () => {', 'const MainMenuRenderAppBase = () => {\n  return null // UGN: authentication and network selection belong to the parent.']]);
  patch('src/connect.ts', [['downloadSoundsIfNeeded().then(() => reporter?.(\'sounds\', true))', "Promise.resolve().then(() => reporter?.('sounds', true)) // UGN: supplemental audio retrieval is not enabled"]]);
  run(process.execPath, [join(root, 'scripts/native/patch-resource-pack.mjs'), client], root);
  writeFileSync(join(client, 'src/supportedVersions.mjs'), "// UGN's audited native dataset and gateway enforce exact protocol776.\nexport const FORBIDDEN_VERSION_THRESHOLD = '26.3'\nexport const FORBIDDEN_VERSION_THRESHOLD_SINGLEPLAYER = '0.0'\nexport const versionToNumber = version => version.split('.').map(part => part.padStart(3, '0')).join('').padEnd(9, '0') * 1\nexport default ['26.2']\n");
  mkdirSync(join(client, 'generated'), { recursive: true });
  writeFileSync(join(client, 'generated/mc-worldgen-data.zip'), new Uint8Array());
  writeFileSync(join(client, 'generated/mc-gamedata.gamedata'), '{}');
}

export function prepareInstalledData() {
  const require = createRequire(join(client, 'package.json'));
  const packageDirectory = dirname(require.resolve('minecraft-data/package.json'));
  run(process.execPath, [join(root, 'scripts/native/patch-data.mjs'), packageDirectory], root);
  run(process.execPath, [join(root, 'scripts/native/patch-resource-renderer.mjs'), client], root);
  const workerSource = readFileSync(join(root, 'packages/resource-packs/worker-client.ts'), 'utf8')
    .replace("from './index.js'", "from 'ugn-resource-packs'")
    .replace("new URL('./worker.ts', import.meta.url)", "new URL('./ugn-resource-pack-validator.js', window.location.href)")
    .replace("{ type: 'module', name: 'ugn-resource-pack-validator' }", "{ name: 'ugn-resource-pack-validator' }");
  assert.ok(!workerSource.includes("new URL('./worker.ts'"), 'Unrecognized resource worker creation boundary');
  writeFileSync(join(client, 'ugn/resource-pack-worker.ts'), workerSource);
  const native = require('minecraft-data')('26.2');
  assert.equal(native.version.version, 776);
  // Raw factual native data only, loaded by the normal minecraft-data wrapper.
  const complete = require(join(packageDirectory, 'data.js')).pc['26.2'];
  delete complete.language; // Official strings come from the player's client.jar.
  writeFileSync(join(client, 'generated/ugn-native-data.json'), JSON.stringify(complete));
  writeFileSync(join(client, 'src/shims/minecraftData.ts'), "import native from '../../generated/ugn-native-data.json'\nwindow._LOAD_MC_DATA = async () => {}\nwindow.allLoadedMcData = { '26.2': native } as any\nexport const pc = window.allLoadedMcData\nexport default {pc}\n");
  writeFileSync(join(client, 'src/getCollisionShapes.ts'), "import native from '../generated/ugn-native-data.json'\nwindow.globalGetCollisionShapes = version => { if (version !== '26.2') throw new Error('NATIVE_VERSION_REQUIRED'); return native.blockCollisionShapes }\n");
  const entityFile = join(dirname(require.resolve('mineflayer/package.json')), 'lib/plugins/entities.js');
  let entities = readFileSync(entityFile, 'utf8');
  // Replace the common writer at the single serialization boundary: use_entity
  // mouse=1 is now attack; interact and interact_at share the new native body.
  if (!entities.includes('UGN_NATIVE_INTERACTION')) {
    const marker = 'module.exports = inject';
    assert.ok(entities.includes(marker), 'Reviewed Mineflayer module boundary is required');
    entities = entities.replace('function inject (bot) {', `function inject (bot) {\n  // UGN_NATIVE_INTERACTION: official protocol776 fixtures in packages/protocol.\n  const originalWrite = bot._client.write.bind(bot._client)\n  bot._client.write = (name, data) => {\n    if (name !== 'use_entity' || data.mouse === undefined) return originalWrite(name, data)\n    if (data.mouse === 1) return originalWrite('attack', { entityId: data.target })\n    return originalWrite('use_entity', { target: data.target, hand: data.hand ?? 0, location: { x: data.x ?? 0, y: data.y ?? 0, z: data.z ?? 0 }, usingSecondaryAction: !!data.sneaking })\n  }`);
    assert.ok(entities.includes('UGN_NATIVE_INTERACTION')); writeFileSync(entityFile, entities);
  }
  // genShims emits JS references, never copies the referenced asset bytes.
  run(process.execPath, [require.resolve('tsx/cli'), 'scripts/genShims.ts']);
}

if (process.argv.includes('--source')) prepareSource();
if (process.argv.includes('--installed')) prepareInstalledData();
