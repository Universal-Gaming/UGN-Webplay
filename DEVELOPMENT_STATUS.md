# Development status

Updated December 3, 2026. **Live UGN acceptance remains incomplete.** The native 26.2 browser runtime, verified-profile authentication handoff, encrypted gameplay bridge and actual resource-pack renderer integration are implemented. Live sign-in/joining still requires the owner's actual application ID, gateway deployment details and authorized pack host.

Authorized repository: `Universal-Gaming/UGN-Webplay`. Base checkpoint: `2445632` (README/license). Development branch: `feature/upstream-ci`. The exact verified implementation checkpoint is the head of this branch and its matching GitHub Actions run; `git rev-parse HEAD` and the deployed footer build ID identify it without a self-referential commit hash.

| Component | Current behavior |
| --- | --- |
| Homepage | Real Three.js procedural voxel planet, stations, raycast/camera interaction, original illustrations, accessible HTML/fallback, mobile navigation |
| Launch | Exact-origin popup broker, in-memory authorization, fresh one-use ticket after asset preparation, iframe lifecycle and cancellation |
| Gateway | Fixed host/origins/return URLs; official Microsoft/Xbox/Minecraft exchange and premium profile checks; Node-only session join |
| Remembered session | Opaque cookie plus optional hash-only/minimal profile metadata store; fresh Minecraft credential remains memory-only |
| Logout/security | CSRF/origin/session revocation, source/nonce-bound broker, expiring profile-bound single-use tickets, limits and socket cleanup |
| Transport | Actual WebSocket/TCP relay, premium-profile matching before TCP, RSA session challenge and AES-CFB8 encryption; fixed UGN destination |
| Resource packs | Server-offer-only lease registry, approved HTTPS/DNS/IP-pinned retrieval, hash/archive worker checks, aggregate memory budget and awaited atlas/GUI/GPU reload |
| Native runtime | Pinned maintained 26.2 data/protocol/chunk/physics forks; official registry/wire fixtures; official runtime assets downloaded and verified in the browser |
| Live server | Read-only Velocity status observed; proxy advertises through26.3; owner identifies backend as1.26.2/26.2; actual world join remains untested |
| Production | No live server settings, production gateway or production branch merge performed |

The owner confirmed an approved Microsoft client ID exists and selected the existing UGN server for gateway hosting. The public ID, actual hostname/deployment access and authorized UGN pack URL/file have not yet been supplied. They are configuration inputs, not permission to invent replacements. A legitimate account must complete live sign-in after deployment. The user reaffirmed `1.26.2`; the verified official release identifier is `26.2`. An older client is not substituted.

Known runtime limits include disabled supplemental game audio, first-frame animated textures, unverified signed chat and actual Nexo custom-model fidelity, and unmeasured sustained gameplay/device performance. Local protocol and renderer fixtures establish their stated behavior; they do not prove a successful UGN world join. Native dependency findings and actual execution evidence are tracked in [TEST_RESULTS.md](TEST_RESULTS.md).

See [TEST_RESULTS.md](TEST_RESULTS.md) for executed checks and the final delivery message for the exact synchronized commit and confirmed deployment state. Known unverified gameplay features remain explicit in [COMPATIBILITY.md](COMPATIBILITY.md) and [ROADMAP.md](ROADMAP.md).
