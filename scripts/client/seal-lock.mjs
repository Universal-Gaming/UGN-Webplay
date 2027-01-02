import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { root, client } from './prepare.mjs';

// Maintainer operation after an explicitly reviewed dependency update. pnpm can
// omit integrity on reused URL overrides; seal the five native URL resolutions
// against the independently SHA256-reviewed archives before committing a lock.
const require = createRequire(join(client, 'package.json'));
const document = require('yaml').parseDocument(readFileSync(join(client, 'pnpm-lock.yaml'), 'utf8'));
const sources = JSON.parse(readFileSync(join(root, 'scripts/client/source-lock.json'), 'utf8'));
for (const [name, metadata] of Object.entries(sources.nativePackages)) {
  const archive = readFileSync(join(root, '.cache/native/runtime/artifacts', new URL(metadata.url).pathname.split('/').at(-1)));
  assert.equal(createHash('sha256').update(archive).digest('hex'), metadata.sha256);
  const key = `${name}@${metadata.url}`;
  assert.equal(document.getIn(['packages', key, 'resolution', 'tarball']), metadata.url);
  document.setIn(['packages', key, 'resolution', 'integrity'], `sha512-${createHash('sha512').update(archive).digest('base64')}`);
}
const sealed = String(document);
writeFileSync(join(client, 'pnpm-lock.yaml'), sealed);
writeFileSync(join(root, 'scripts/client/pnpm-lock.yaml'), sealed);
console.log('Reviewed native archive integrities sealed in the reproducible client lock.');
