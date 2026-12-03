import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readdir } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const executableSuffix = process.platform === 'win32' ? '.exe' : '';
const javaOption = process.argv.indexOf('--java');
const java = javaOption >= 0 ? process.argv[javaOption + 1] : process.env.UGN_JAVA25_HOME ? join(process.env.UGN_JAVA25_HOME, 'bin', `java${executableSuffix}`) : 'java';
if (!java) throw new Error('Pass the Java 25 executable after --java.');
const javac = isAbsolute(java) ? join(dirname(java), `javac${executableSuffix}`) : 'javac';
function run(command, args, cwd = root, capture = false) {
  const result = spawnSync(command, args, {cwd, encoding: 'utf8', stdio: capture ? 'pipe' : 'inherit', windowsHide: true});
  if (result.error || result.status !== 0) throw new Error('Official native data generation failed. Inspect the command output; no live server was started.');
  return result.stdout + result.stderr;
}
const version = run(java, ['--version'], root, true);
if (!/\b(?:openjdk|java) (?:version )?["']?25[.\s"']/i.test(version)) throw new Error('Java 25 is required to generate the official 26.2 fixtures. Select it with --java or UGN_JAVA25_HOME.');
async function sha1(path) {
  const hash = createHash('sha1');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}
const artifacts = [['26.1', '3872a7f07a1a595e651aef8b058dfc2bb3772f46'], ['26.2', '823e2250d24b3ddac457a60c92a6a941943fcd6a']];
for (const [release, expected] of artifacts) {
  const directory = resolve(root, '.cache/native/official', release);
  if (await sha1(resolve(directory, 'server.jar')) !== expected) throw new Error('The cached official server jar did not match the reviewed release digest.');
  if (!process.argv.includes('--fixtures-only')) run(java, ['-Xmx1024M', '-DbundlerMainClass=net.minecraft.data.Main', '-jar', 'server.jar', '--reports', '--output', 'generated'], directory);
}
async function jars(directory) {
  const results = [];
  for (const entry of await readdir(directory, {withFileTypes: true})) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) results.push(...await jars(path));
    else if (entry.name.endsWith('.jar')) results.push(path);
  }
  return results;
}
const official = resolve(root, '.cache/native/official/26.2');
const compiled = resolve(root, '.cache/native/fixtures-compiled');
await mkdir(compiled, {recursive: true});
await mkdir(resolve(root, 'packages/protocol/fixtures'), {recursive: true});
const separator = process.platform === 'win32' ? ';' : ':';
const classpath = [resolve(official, 'versions/26.2/server-26.2.jar'), ...await jars(resolve(official, 'libraries'))].join(separator);
const sources = ['RegistryFixture', 'LoginFixture', 'InteractionFixture', 'ResourcePackFixture'];
run(javac, ['-cp', classpath, '-d', compiled, ...sources.map(name => resolve(root, 'scripts/native', `${name}.java`))]);
const execute = (name, output) => run(java, ['-Xmx1024M', '-cp', `${classpath}${separator}${compiled}`, name, ...(output ? [resolve(root, output)] : [])]);
execute('RegistryFixture', '.cache/native/registry-wire-fixtures.json');
execute('LoginFixture', 'packages/protocol/fixtures/official-login26.2.json');
execute('InteractionFixture');
execute('ResourcePackFixture', 'packages/protocol/fixtures/official-resource-pack26.2.json');
run(process.execPath, ['scripts/native/derive-facts.mjs']);
