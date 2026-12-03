import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const vite = resolve(root, 'node_modules/vite/bin/vite.js');
if (!existsSync(vite)) throw new Error('Dependencies are missing. Run setup.ps1 or npm ci first.');
if (!existsSync(resolve(root, '.env'))) throw new Error('Local configuration is missing. Copy .env.example to .env and review it first.');
const webPort = Number(process.env.UGN_DEV_WEB_PORT || '5173');
if (!Number.isSafeInteger(webPort) || webPort < 1024 || webPort > 65535) throw new Error('UGN_DEV_WEB_PORT must be an integer from 1024 through 65535.');
const children = new Set();
let stopping = false;
let exitCode = 0;
let deadline;

function stop(code) {
  if (stopping) return;
  stopping = true;
  exitCode = code;
  process.exitCode = code;
  for (const child of children) child.kill('SIGTERM');
  if (!children.size) process.exit(exitCode);
  deadline = setTimeout(() => {
    for (const child of children) child.kill('SIGKILL');
  }, 5000);
  deadline.unref();
}

function start(name, args) {
  const child = spawn(process.execPath, args, { cwd: root, stdio: 'inherit', windowsHide: true });
  children.add(child);
  child.once('error', () => { console.error(`${name} could not start.`); children.delete(child); stop(1); });
  child.once('exit', (code, signal) => {
    children.delete(child);
    if (!stopping) {
      console.error(`${name} stopped unexpectedly (${signal ?? code ?? 'unknown'}). Stopping the development services.`);
      stop(typeof code === 'number' && code !== 0 ? code : 1);
    }
    if (stopping && !children.size) { clearTimeout(deadline); process.exit(exitCode); }
  });
}

process.once('SIGINT', () => stop(0));
process.once('SIGTERM', () => stop(0));
console.log('Starting the UGN frontend and local gateway. Press Ctrl+C to stop both.');
start('Gateway', ['--env-file=.env', '--import', 'tsx', 'apps/gateway/index.ts']);
start('Frontend', [vite, '--config', 'vite.config.ts', '--port', String(webPort)]);
