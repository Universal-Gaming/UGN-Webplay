# Development status

Updated December 3, 2026. **The complete browser Minecraft product is not finished.** The static universe and security/resource-preparation foundation are implemented; native 26.2 gameplay is blocked by missing upstream codecs/registries and live acceptance inputs.

Authorized repository: `Universal-Gaming/UGN-Webplay`. Base checkpoint: `2445632` (README/license). Development branch: `feature/upstream-ci`. The exact verified implementation checkpoint is the head of this branch and its matching GitHub Actions run; `git rev-parse HEAD` and the deployed footer build ID identify it without a self-referential commit hash.

| Component | Current behavior |
| --- | --- |
| Homepage | Real Three.js procedural voxel planet, stations, raycast/camera interaction, original illustrations, accessible HTML/fallback, mobile navigation |
| Launch | Real gateway checks, truthful unavailable/release-gated states, official top-level sign-in path when configured; no artificial progress |
| Gateway | Compiles; fixed host/origins/return URLs; official service exchange and premium profile checks tested with fixtures |
| Remembered session | Opaque cookie plus optional hash-only/minimal profile metadata store; fresh Minecraft credential remains memory-only |
| Logout/security | CSRF/origin/session revocation; pending and in-flight sign-in cancellation; no WebSocket gameplay admission |
| Resource preparation | Real bounded download/hash/ZIP/PNG/JSON worker validation and renderer-application interface; no false load acknowledgement |
| Upstream | Exact source/lock/integrity audit; target 26.2 listed in version catalog but full dataset absent from inspected releases |
| Live server | Read-only Velocity status observed; proxy advertises through26.3; backend native version remains unproved |
| Production | No live server settings, production gateway or production branch merge performed |

Required external inputs remain: approved Microsoft app permitted for Xbox/Minecraft, exact backend version confirmation, authorized UGN resource pack/host policy, reachable authorized HTTPS/WSS gateway, and owner-driven legitimate account acceptance. The user reaffirmed `1.26.2`; the verified official release identifier is `26.2`. An older client is not substituted.

See [TEST_RESULTS.md](TEST_RESULTS.md) for executed checks and the final delivery message for the exact synchronized commit and confirmed deployment state. Known unverified gameplay features remain explicit in [COMPATIBILITY.md](COMPATIBILITY.md) and [ROADMAP.md](ROADMAP.md).
