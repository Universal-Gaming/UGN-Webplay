import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const packages = ['three', 'fflate', 'ipaddr.js', 'ws'];
let document = '# Third-party notices\n\nUGN WebPlay original code and procedural artwork: MIT, copyright 2026 Universal Gaming Network. No proprietary Minecraft assets are included.\n\n';
for (const name of packages) {
  const metadata = JSON.parse(readFileSync(`node_modules/${name}/package.json`, 'utf8'));
  const license = readFileSync(`node_modules/${name}/LICENSE`, 'utf8');
  document += `## ${name} ${metadata.version}\n\n${metadata.homepage || metadata.repository?.url || ''}\n\n\`\`\`text\n${license.trim()}\n\`\`\`\n\n`;
}
document += '## Inspected gameplay foundation\n\nThe source-only candidate zardoy/minecraft-web-client and its dependencies are not bundled in the published frontend. Exact revisions and license/asset restrictions are recorded in upstream.lock.json and docs/upstream.md. Preserve upstream notices if integrated; a code license does not grant rights to redistribute Minecraft textures or commercial UGN resource-pack assets.\n';
writeFileSync('THIRD_PARTY_NOTICES.md', document);
mkdirSync('apps/web/public', { recursive: true });
writeFileSync('apps/web/public/licenses.txt', document.replace(/\x60\x60\x60text\n|\x60\x60\x60\n/g, ''));
