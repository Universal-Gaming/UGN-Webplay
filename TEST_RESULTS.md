# Executed validation

December 3, 2026. Local Windows environment: Node.js 26.13.0, npm 11.20.0, Playwright Chromium 159 (software WebGL), desktop 1440×1000 and emulated Pixel 7. These results validate the implemented development foundation, not live Minecraft gameplay.

| Check | Actual result |
| --- | --- |
| `npm run lint` | Passed |
| `npm run typecheck` | Passed strict TypeScript |
| `npm test` | **58 passed, 0 failed, 0 skipped** on local Windows; two Windows-specific alias cases are intentionally skipped on Linux |
| `npx playwright test --reporter=list` | **30 passed**, desktop/mobile Chromium, final full run 3.0 minutes |
| `npm run build` | Static frontend, isolated worker and compiled Node gateway produced successfully |
| `npm audit --audit-level=high` | **0 vulnerabilities reported** for the locked application dependencies |
| Compiled gateway process | Started on loopback; `/healthz` 200, `/api/session` 200 unauthenticated, `/readyz` 503 as required by unmet gameplay gates |
| Production Pages subpath | `/UGN-Webplay/` returned 200; real WebGL2 initialized; no page errors; absent public gateway and unavailable launch shown honestly |
| Combined native development startup | `node scripts/dev.mjs` started frontend and gateway; both returned HTTP 200; owned-child failure cleanup stopped both |
| Fixed UGN server probe | One bounded, read-only status observation; details in COMPATIBILITY.md |
| Native upstream audit | Correctly fails release readiness: full26.2 dataset and required acceptance gates absent |
| PowerShell maintenance | AST/runtime/origin validation passed; isolated clean preserved source/private env; startup failure stopped its owned child gateway |

The tests exercise official-service response fixtures, real HTTP callbacks and cancellation races, replay/expiry/CSRF/origin checks, remembered metadata restart behavior without persistent credentials, public-address rejection, actual fragmented loopback Minecraft status TCP, capped resource downloads, hashes, ZIP/JSON/PNG hostile fixtures, renderer-application failure semantics, async cache failures, preferences, and Git-history backup/sync guards. Windows CI exposed an 8.3 short-path mismatch after the initial local pass; native canonicalization fixed it. Added regressions execute real short-path CLI entry points, verify and recover a Git bundle, reject dirty source, and prevent internal backup destinations including names beginning with two dots.

Browser tests execute the real Three.js renderer and dedicated resource workers. They cover above-fold Play, overflow, station/FAQ/tab navigation, mobile navigation, reduced-motion and no-WebGL fallback, GPU disposal/recreation, truthful outages/retry/cancel, top-level sign-in/account-switch requests, returning profiles/logout, compatibility/privacy/diagnostics, actual IndexedDB reload persistence, corruption eviction, LRU budgets, own-store clearing and restricted-storage fallback. Authentication navigation is intercepted with controlled responses; it does not contact a real Microsoft account.

Actual screenshot files are generated at `artifacts/desktop-chromium-homepage.png` and `artifacts/mobile-chromium-homepage.png`; both were visually inspected. The initial full-page desktop capture was also inspected. Status shown in automated screenshots uses explicit fixtures and must not be interpreted as a live server observation. CI uploads browser evidence separately; screenshots are not fake gameplay evidence.

One real browser defect was found and fixed: forcing graphics-context loss during disposal prevented recreating the3D view. Focused desktop/mobile regressions then passed4/4 before the full30-case run. The development server also needed explicit dependency prebundling to prevent a cold worker import from reloading the page; actual worker/cache cases passed after this correction. OAuth logout-race and blank-secret-template scanner defects have dedicated passing regressions.

The current lazy Three.js scene chunk is approximately 555 kB uncompressed / 139 kB gzip; the initial application is approximately 33 kB / 12 kB gzip and CSS 31 kB / 8 kB gzip. Vite reports the large optional scene-chunk advisory; it is not suppressed. A local development-server observation under concurrent QA recorded DOMContentLoaded 531 ms and load 1205 ms, with approximately 6.4 MB of unbundled development-module transfer. This is not a production timing or a gameplay benchmark. Scene diagnostics observed 68 draw calls and 31,992 triangles. A short software-renderer production observation reported 4 FPS, which does not establish acceptable hardware performance; real-GPU sustained measurements remain required. No native-gameplay FPS claim is made.

Not executed or not established: real approved Microsoft login, native26.2 world/packet behavior, online-mode identity-bound WebSocket gameplay, UGN pack/Nexo rendering, authorized live play, gameplay controls/HUD/inventory/chat, sustained gameplay/large-pack memory measurements, Firefox/Safari/iOS/controller acceptance, production gateway deployment. Missing evidence remains blocking, even though the static interface and local checks pass.

The synchronized commit and remote CI/Pages deployment are identified by the development branch head, its matching Actions run, and the deployed footer build ID. Consult the delivery report for actual remote completion rather than inferring deployment from this local test table.
