import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const packages = ['three', 'fflate', 'ipaddr.js', 'ws'];
let document = '# Third-party notices\n\nUGN WebPlay original code and procedural artwork: MIT, copyright 2026 Universal Gaming Network. No proprietary Minecraft assets are included.\n\n';
for (const name of packages) {
  const metadata = JSON.parse(readFileSync(`node_modules/${name}/package.json`, 'utf8'));
  const license = readFileSync(`node_modules/${name}/LICENSE`, 'utf8');
  document += `## ${name} ${metadata.version}\n\n${metadata.homepage || metadata.repository?.url || ''}\n\n\`\`\`text\n${license.trim()}\n\`\`\`\n\n`;
}
document += '## Native browser client\n\nThe published client includes the pinned open-source minecraft-web-client runtime and reviewed native26.2 dependencies. Its complete notices, collected from the actual bundled modules, are distributed at client/licenses/THIRD_PARTY_NOTICES.txt; the matching package/version/license index is client/licenses/dependencies.json. Original upstream license files are retained under client/licenses/. Exact revisions, immutable archive hashes and asset restrictions are recorded in scripts/client/source-lock.json, upstream.lock.json and docs/upstream.md. A code license does not grant rights to redistribute Minecraft textures or commercial UGN resource-pack assets. Mojang game assets are retrieved and verified in the player browser at runtime, not published with this application.\n';
writeFileSync('THIRD_PARTY_NOTICES.md', document);
mkdirSync('apps/web/public', { recursive: true });
writeFileSync('apps/web/public/licenses.txt', document.replace(/\x60\x60\x60text\n|\x60\x60\x60\n/g, ''));
