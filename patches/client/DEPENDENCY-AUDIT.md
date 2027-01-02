# Native runtime dependency review — 2026-12-03

This review concerns the isolated native client in `scripts/client/pnpm-lock.yaml`, not just the main website and gateway dependency graph. The exact source pins, native archive hashes, compatible security overrides and worker compiler appear in `scripts/client/source-lock.json`. Client dependency lifecycle scripts remain disabled.

The final `pnpm@10.32.1 audit --prod --json` returned nonzero and reported these severity totals over 1,016 upstream production dependencies:

| Critical | High | Moderate | Low |
| ---: | ---: | ---: | ---: |
| 3 | 83 | 53 | 14 |

These are not zero, and the main application's separate audit does not cover them. Upstream classifies several server, CLI and build tools as production dependencies. The emitted module inventory contains 372 packages. Matching the final advisory findings by package name and exact version against that inventory leaves one low-severity metadata match: `@tootallnate/once` 2.0.0, [GHSA-vpq2-c234-7xj6](https://github.com/advisories/GHSA-vpq2-c234-7xj6). It is not represented as patched. Its Node proxy-agent path is separate from UGN's native browser `WebSocket` transport; this is a source reachability assessment, not a claim that the entire dependency tree is vulnerability-free.

The emitted browser graph has no high or critical matches in this audit snapshot. The vulnerable offline `adm-zip` parser and native `sharp` implementation are excluded from the bundle. Server resource packs instead pass the shared hash, bounded archive/image validator and isolated worker before the real renderer applies them. Optional GPL-only auto-jump and entity-prediction plugins are excluded; native Mineflayer physics, manual jumping and server-derived animation inputs remain.

The frozen security overrides are:

| Package | Exact version |
| --- | --- |
| `prosemirror-view` | 1.42.3 |
| `prosemirror-model` | 1.25.8 |
| `markdown-it` | 14.3.3 |
| `linkify-it` | 5.0.2 |
| `lodash`, `lodash-es` | 4.18.1 |
| `ajv` 6.x | 6.14.0 |
| `js-cookie` | 3.0.7 |
| `ws` 8.x | 8.23.1 |

The sign editor imports ProseMirror, so its [paste XSS fix](https://github.com/ProseMirror/prosemirror-view/security/advisories/GHSA-c8x8-7fp4-3x9w) is material. Markdown parsing receives the [default-options denial-of-service fixes](https://github.com/markdown-it/markdown-it/security/advisories/GHSA-gfr2-rv44-r23c). Lodash 4.18.1 includes the [template-import fix](https://github.com/lodash/lodash/security/advisories/GHSA-r5fr-rjxr-66jc) and its [subsequent bypass fix](https://github.com/lodash/lodash/security/advisories/GHSA-f23m-r3pf-42rh). Zod 3 remains an installed transitive dependency but contributes no module to the emitted inventory; it was not forced across an incompatible major version or described as patched.

The distribution preserves exact available license texts, source copyright headers and author attributions in `client/licenses/THIRD_PARTY_NOTICES.txt`, with an accompanying package index. Five LGPL filesystem libraries include immutable preferred TypeScript source archives, SHA256 hashes, complete GNU GPL/LGPL texts and [replacement/relink instructions](licenses/REBUILD.md). Clean CI builds additionally include the exact credential-free tracked UGN application source archive; dirty local previews are explicitly identified as working-tree builds.

Validation: frozen client install/build, lint, typed transport regressions and `node scripts/client/smoke.mjs`. The browser fixture verifies native protocol776's fixed UGN handshake, unchanged profile UUID, explicit pack consent, trusted lease-bound parent transfer, isolated validation, actual renderer texture application and official Java26.2 status bytes 3 → 4 → 0. It never authenticates a synthetic profile to the live UGN network. Supplemental audio and animated base textures remain declared unsupported.
