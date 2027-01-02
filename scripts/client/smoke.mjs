import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32 } from 'node:zlib';
import { chromium } from '@playwright/test';
import { zipSync, strToU8, zlibSync } from 'fflate';
import { WebSocketServer } from 'ws';
import { verifyClientRuntime } from './copy.mjs';

// A local protocol fixture, never a Microsoft authentication substitute or a
// connection to the UGN server. It tests the real built iframe, native packets,
// consent, worker and renderer with an original red-pixel resource pack.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const directory = join(root, 'dist/client');
verifyClientRuntime(directory);
const nativeRequire = createRequire(join(root, '.cache/native/runtime/client/package.json'));
const { createSerializer } = nativeRequire('minecraft-protocol/src/transforms/serializer');
const official = JSON.parse(readFileSync(join(root, 'packages/protocol/fixtures/official-resource-pack26.2.json'), 'utf8'));
const artifact = { url: 'https://piston-data.mojang.com/v1/objects/2dc72797acbc1b63fc16a11c4ac393605f453754/client.jar', sha1: '2dc72797acbc1b63fc16a11c4ac393605f453754', bytes: 39193383 };
const cache = join(root, '.cache/native/runtime/artifacts/client26.2.jar');
if (!existsSync(cache)) {
  const response = await fetch(artifact.url, { credentials: 'omit', signal: globalThis.AbortSignal.timeout(120_000) });
  assert.ok(response.ok && response.body, 'Official fixture resource download failed');
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) { size += chunk.length; assert.ok(size <= artifact.bytes); chunks.push(Buffer.from(chunk)); }
  assert.equal(size, artifact.bytes);
  const bytes = Buffer.concat(chunks);
  assert.equal(createHash('sha1').update(bytes).digest('hex'), artifact.sha1);
  mkdirSync(dirname(cache), { recursive: true }); writeFileSync(cache, bytes);
}
const jar = readFileSync(cache);
assert.equal(jar.length, artifact.bytes);
assert.equal(createHash('sha1').update(jar).digest('hex'), artifact.sha1);

function pngChunk(type, contents) {
  const bytes = Buffer.alloc(contents.length + 12);
  bytes.writeUInt32BE(contents.length); bytes.write(type, 4); Buffer.from(contents).copy(bytes, 8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
  return bytes;
}
const header = Buffer.alloc(13); header.writeUInt32BE(1); header.writeUInt32BE(1, 4); header[8] = 8; header[9] = 6;
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', header), pngChunk('IDAT', zlibSync(Uint8Array.from([0, 255, 0, 0, 255]))), pngChunk('IEND', Buffer.alloc(0))]);
const archive = zipSync({ 'pack.mcmeta': strToU8(JSON.stringify({ pack: { min_format: [88, 0], max_format: [88, 0], description: 'Original browser smoke fixture' } })), 'assets/minecraft/textures/block/stone.png': png }, { level: 0 });
const packHash = createHash('sha1').update(archive).digest('hex');
const nonce = randomBytes(24).toString('base64url');
const lease = randomBytes(32).toString('base64url');
const ticket = randomBytes(32).toString('base64url');
const frames = [], statuses = [], serverErrors = [], pageErrors = [];
let origin;
function parentDocument() {
  return `<!doctype html><html><body><iframe title="Native client fixture" style="width:100vw;height:100vh" src="./client/index.html"></iframe><script>
  window.fixtureEvents=[]; addEventListener('message',event=>{
    const child=document.querySelector('iframe').contentWindow;
    if(event.source!==child||event.origin!==location.origin)return;
    fixtureEvents.push(event.data);
    if(event.data.type==='ugn:client-ready')child.postMessage({type:'ugn:launch',nonce:${JSON.stringify(nonce)},gatewayUrl:${JSON.stringify(origin.replace('http:', 'ws:') + '/connect')},profile:{id:'0123456789abcdef0123456789abcdef',name:'BrowserFixture'},resourcePackHosts:['packs.example.com']},location.origin);
    if(event.data.type==='ugn:client-ticket-request')child.postMessage({type:'ugn:client-ticket',nonce:event.data.nonce,requestId:event.data.requestId,ticket:${JSON.stringify(ticket)},expiresAt:Date.now()+30000},location.origin);
    if(event.data.type==='ugn:resource-pack-request'){
      if(event.data.packId!==${JSON.stringify(official.uuid)}||event.data.leaseId!==${JSON.stringify(lease)})throw Error('Unbound pack request');
      const bytes=Uint8Array.from(atob(${JSON.stringify(Buffer.from(archive).toString('base64'))}),value=>value.charCodeAt(0)).buffer;
      child.postMessage({type:'ugn:resource-pack-data',nonce:event.data.nonce,requestId:event.data.requestId,bytes},location.origin,[bytes]);
    }
  });</script></body></html>`;
}
const server = createServer((request, response) => {
  if (request.url === '/') { response.setHeader('Content-Type', 'text/html'); response.end(parentDocument()); return; }
  const url = new URL(request.url, 'http://localhost');
  const file = resolve(directory, '.' + url.pathname.replace(/^\/client/, ''));
  const difference = relative(directory, file);
  if (!difference || isAbsolute(difference) || difference === '..' || difference.startsWith(`..${sep}`) || !existsSync(file) || !lstatSync(file).isFile()) { response.writeHead(404); response.end(); return; }
  response.setHeader('Content-Type', ({ '.html': 'text/html', '.js': 'text/javascript', '.cjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.ttf': 'font/ttf' })[extname(file)] ?? 'application/octet-stream');
  response.end(readFileSync(file));
});
const websockets = new WebSocketServer({ server, path: '/connect' });
function readVarInt(bytes) {
  let value = 0;
  for (let index = 0; index < 5; index++) {
    if (index >= bytes.length) return;
    value |= (bytes[index] & 127) << (index * 7);
    if (!(bytes[index] & 128)) return { value, bytes: index + 1 };
  }
  throw new Error('Invalid native fixture VarInt');
}
function writeVarInt(value) {
  const bytes = [];
  do { let byte = value & 127; value >>>= 7; if (value) byte |= 128; bytes.push(byte); } while (value);
  return Buffer.from(bytes);
}
function sendPacket(socket, state, name, params) {
  const bytes = createSerializer({ state, isServer: true, version: '26.2' }).createPacketBuffer({ name, params });
  socket.send(Buffer.concat([writeVarInt(bytes.length), bytes]));
}
websockets.on('connection', socket => {
  let authorized = false, pending = Buffer.alloc(0);
  socket.on('message', (data, binary) => {
    try {
      if (!authorized) {
        assert.equal(binary, false); assert.deepEqual(JSON.parse(data.toString()), { type: 'authorize', ticket });
        authorized = true; socket.send(JSON.stringify({ type: 'ugn:connection-state', state: 'connecting' })); return;
      }
      assert.equal(binary, true); pending = Buffer.concat([pending, data]); assert.ok(pending.length < 2 * 1024 * 1024);
      while (pending.length) {
        const length = readVarInt(pending);
        if (!length || pending.length < length.bytes + length.value) break;
        const frame = pending.subarray(length.bytes, length.bytes + length.value);
        pending = pending.subarray(length.bytes + length.value); frames.push(frame);
        if (frames.length === 2) sendPacket(socket, 'login', 'success', { uuid: '01234567-89ab-cdef-0123-456789abcdef', username: 'BrowserFixture', properties: [], sessionId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' });
        if (frames.length === 3) {
          assert.equal(frame.toString('hex'), '03');
          socket.send(JSON.stringify({ type: 'ugn:resource-pack', leaseId: lease, packId: official.uuid, required: true }));
          sendPacket(socket, 'configuration', 'add_resource_pack', { uuid: official.uuid, url: 'https://packs.example.com/native.zip', hash: packHash, forced: true, promptMessage: undefined });
        }
        if (frames.length > 3 && frame[0] === 6) statuses.push(frame.subarray(1).toString('hex'));
      }
    } catch (error) { serverErrors.push(error); socket.close(); }
  });
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, args: ['--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const context = await browser.newContext();
  let officialDownloads = 0;
  await context.route('**/*', route => {
    if (route.request().url() === artifact.url) { officialDownloads++; return route.fulfill({ status: 200, body: jar, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/java-archive', 'content-length': String(jar.length) } }); }
    if (route.request().url().startsWith(origin + '/')) return route.continue();
    return route.abort('blockedbyclient');
  });
  const direct = await context.newPage();
  await direct.goto(origin + '/client/index.html');
  await direct.getByText('Launch Minecraft from UGN WebPlay.', { exact: true }).waitFor();
  assert.equal(officialDownloads, 0, 'A direct visit must not download game resources or bypass handoff');
  await direct.close();
  const page = await context.newPage();
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto(origin + '/');
  await page.frameLocator('iframe').getByRole('option', { name: 'Download and apply', exact: true }).click({ timeout: 120_000 });
  for (let attempt = 0; attempt < 1200 && statuses.length < 3; attempt++) await new Promise(resolve => setTimeout(resolve, 50));
  assert.deepEqual(serverErrors, []);
  assert.deepEqual(pageErrors, []);
  assert.equal(officialDownloads, 1);
  assert.equal(frames[0].toString('hex'), '00880617706c61792e756e6976657273616c67616d696e672e757363dd02', 'Exact native776 fixed-host handshake');
  assert.equal(frames[1].toString('hex'), '000e42726f77736572466978747572650123456789abcdef0123456789abcdef', 'The verified-profile UUID must be preserved on the real login packet');
  assert.deepEqual(statuses, ['ACCEPTED', 'DOWNLOADED', 'SUCCESSFULLY_LOADED'].map(action => official.actions[action].payloadHex));
  const hasTexture = await page.frames()[1].evaluate(() => !!globalThis.appViewer?.resourcesManager.currentResources?.customTextures?.blocks?.textures?.stone);
  assert.equal(hasTexture, true, 'The original verified texture must really reach the renderer');
  console.log('Native browser smoke passed:776 fixed-host handshake, verified UUID login, consent, isolated archive validation, actual renderer texture application, official3→4→0 wire acknowledgements.');
} finally {
  await browser.close();
  for (const socket of websockets.clients) socket.terminate();
  await new Promise(resolve => websockets.close(resolve));
  await new Promise(resolve => server.close(resolve));
}
