# Executed validation

December 3, 2026. Windows, Node.js 26.13.0, npm 11.20.0, Playwright Chromium 159 with software WebGL; desktop 1440×1000 and emulated Pixel 7. These checks establish the specific local behaviors below. They do not establish a Microsoft-account join to the live UGN world.

| Check | Actual result |
| --- | --- |
| Root lint and strict TypeScript | Passed, including authored native-client patches; generated bundles are excluded from source lint |
| npm test | 119 passed, 0 failed, 1 skipped; Windows denied creation of the file-symlink fixture. The directory-junction boundary regression passed. Linux CI exercises the file-link case |
| Desktop/mobile browser suite | Final full suite 60 passed in 1.8 minutes, including admission expiry, later pack retrieval, slow downloads and late cancellation |
| npm run build | Frozen native install/build, frontend, independent worker, verified runtime copies and compiled Node gateway passed; 387 native artifacts, approximately47MB including notices/library sources |
| Production Pages subpath | `/UGN-Webplay/` homepage initialized WebGL2; missing gateway stayed honest; native entry, license/source links returned200; no browser page errors |
| Root dependency audit | 0 reported vulnerabilities after the exact worker compiler pin; this is not the native upstream graph's audit |
| Compiled gateway process | Real loopback startup with synthetic app configuration: healthz 200, manifest-verified readyz 200, productionAccepted false, unauthenticated session rejected; no Microsoft or UGN login attempted |
| Native data/protocol | Official 26.2 reports match all reviewed block/state/item/entity/particle IDs; 13 native registry/chunk/attribute/interaction tests passed; login and pack wire fixtures derive from actual official Java codecs |
| Actual encrypted transport | Real loopback WebSocket/TCP/RSA/AES tests pass for identity binding, session join, compression/framing, revocation, policy rejection, native configuration/play/reconfiguration pack offers and removal |
| Resource gateway | 9 actual loopback TLS/DNS/hostname/hash/redirect/limit/cancellation/HTTP authorization cases passed |
| Native pack adapter | Archive/stack/controller regressions pass for format 88, hash boundaries, renderer await/rollback, consent, cancellation and aggregate file/image memory budgets |
| Built native browser fixture | Exact protocol 776 fixed-host handshake and verified UUID login; original modern-format 88 PNG pack; consent, lease-bound parent transfer, archive worker, actual renderer texture, then official native statuses 3 → 4 → 0 |
| Visual evidence | Desktop/mobile homepage screenshots generated and inspected; navigation, above-fold Play, fallback, settings, disposal/recreation and no horizontal overflow passed |

Authentication tests replace only the external Microsoft/Xbox/Minecraft service boundary with controlled responses. HTTP callbacks, cookies, origin/nonce/source validation, cross-site popup handoff, memory authorization, ticket issuance and cancellation/revocation are real. The browser's authenticated pack case traverses an actual isolated TLS server and gateway before the parent reports downloaded bytes. No service credential is forwarded to the pack host.

`npm run client:smoke` reproduces the native browser fixture after a client build and Chromium installation. It downloads the exact official client jar into ignored local cache, verifies size/SHA1, serves it to the browser fixture, and checks actual native bytes and renderer state. It does not contact UGN or authenticate a real player. A direct child-page visit cannot launch or download resources. The published artifact contains open-source code/notices; no Mojang jar, texture, model or sound is copied into it.

The final native installed tree reports 3 critical, 83 high, 53 moderate and 14 low advisories across upstream build/server/runtime packages. It is not a zero-vulnerability tree. Exact compatible browser security overrides are recorded in `scripts/client/source-lock.json`. Intersecting that report with the 372 actual bundled packages leaves one low advisory in the Node-proxy helper `@tootallnate/once`; no high/critical matches remain in the emitted inventory. This scoped observation is not a production security certification. Optional GPL-only plugin code and the offline ZIP parser are excluded. Actual notices, the five LGPL libraries' preferred TypeScript source archives, GNU license texts, hashes and replacement/rebuild instructions accompany `client/licenses/`; clean release builds also include matching credential-checked application source.

Browser evidence is generated under `artifacts/` and uploaded by CI. Automated screenshots use explicit status fixtures; they are not live gameplay screenshots. The native texture fixture proves required-pack application, not Nexo fidelity or a world join.

The frontend entry is approximately 52 kB uncompressed / 18 kB gzip, CSS 32 kB / 8 kB, and the lazy Three.js scene 555 kB / 139 kB. The native runtime code is35.47MB uncompressed /6.57MB gzip. Vite's large optional chunk advisory is retained. Earlier software-renderer observations recorded 68 draw calls / 31,992 triangles and 4 FPS; these do not establish acceptable hardware or gameplay performance. Sustained real-GPU/mobile measurements remain required.

Not established: actual approved Microsoft login, actual UGN online-mode world join, owner-supplied UGN/Nexo pack rendering, complete world/inventory/entities/chat/controls acceptance, supplemental audio, animated textures, sustained game/large-pack memory performance, Firefox/Safari/iOS/controller acceptance, or deployment on the owner's gateway. The actual public app ID, UGN gateway host/access and authorized pack remain required external inputs.

The synchronized commit, Actions run and deployed footer build ID identify remote completion. A local pass alone does not prove GitHub deployment; the delivery report records its actual result. No production branch merge or live Minecraft configuration change is included.
