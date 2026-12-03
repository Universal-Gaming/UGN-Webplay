# Release roadmap

The requested product remains incomplete. Work proceeds independently where possible; a built homepage does not replace actual Minecraft gameplay.

| Area | Implemented and locally testable | Remaining release gate |
| --- | --- | --- |
| Source/build | Authorized repository, pinned npm lock, strict TS, Windows/Linux CI | Remote run/deployment evidence recorded in status |
| Universe | Original procedural planet/stations, camera selection, accessible fallback, navigation, responsive settings/audio | Broader real-device/browser measurements |
| Authentication | Official PKCE exchange, ownership/profile validation, protected remembered metadata, rotation/logout/replay/cancellation tests | Approved Microsoft Xbox/Minecraft app and owner-driven live sign-in |
| Status | Fixed-destination, cached/coalesced public-IP status request | Confirm backend native Java version beyond proxy advertisement |
| Native client | Pinned upstream source and integrity audit | Complete native 26.2 codecs/registries, gameplay integration and protocol fixtures |
| Gameplay transport | Admission fails closed | Bound online-mode identity, secure tickets/limits/relay, real loopback WebSocket acceptance and live test |
| Resource packs | Capped credential-free retrieval, hashes, ZIP/PNG/JSON validation, worker, bounded cache/stack interfaces | Actual UGN pack/host, correct target packets, renderer application/Nexo compatibility |
| Gameplay/HUD/input | Mature upstream candidate inspected | Real world, inventory, entities, signed chat, menus, controls, touch/controller and sustained play |
| Hosting | Static Pages workflow, gateway deployment examples | Authorized public HTTPS/WSS gateway; no production deployment performed |
| Acceptance | Meaningful local unit/security/integration/browser checks | Official-account live acceptance, actual pack/world screenshots, performance/leak tests |

Next required inputs: confirmed backend release/protocol; approved Microsoft application; authorized UGN pack and host policy; authorized HTTPS/WSS gateway; legitimate owner-driven test login. No password or bearer token should be sent through chat or GitHub.
