# Release roadmap

The requested product remains incomplete. Work proceeds independently where possible; a built homepage does not replace actual Minecraft gameplay.

| Area | Implemented and locally testable | Remaining release gate |
| --- | --- | --- |
| Source/build | Authorized repository, frozen root/native locks, exact source/archive pins, native build and manifest inventory, Windows/Linux CI | Remote run/deployment evidence recorded in status |
| Universe | Original procedural planet/stations, camera selection, accessible fallback, navigation, responsive settings/audio | Broader real-device/browser measurements |
| Authentication | Official PKCE exchange, ownership/profile validation, cross-site popup handoff, memory authorization, protected remembered metadata, rotation/logout/replay/cancellation tests | Supply actual approved application ID and complete owner-driven live sign-in |
| Status | Fixed-destination, cached/coalesced public-IP status request | Confirm backend native Java version beyond proxy advertisement |
| Native client | Actual 26.2 runtime built from maintained native forks, official registry/wire comparison, verified official runtime-asset loading | Live world/feature acceptance and remaining renderer limitations |
| Gameplay transport | Expiring profile/origin-bound admission, fixed destination, premium session join, RSA/AES relay and actual loopback WebSocket/TCP tests | Real UGN online-mode join and sustained connection |
| Resource packs | Server-only offers, lease-bound HTTPS proxy, hash/ZIP/PNG/JSON worker, format88 metadata, memory/cache/stack budgets, awaited renderer application | Actual authorized UGN pack/host and Nexo visual fidelity |
| Gameplay/HUD/input | Mature native client wired into authenticated launch | Actual world, inventory, entities, signed chat, menus, controls, touch/controller and sustained-play validation |
| Hosting | Static Pages workflow, gateway deployment examples | Authorized public HTTPS/WSS gateway; no production deployment performed |
| Acceptance | Meaningful local unit/security/integration/browser checks | Official-account live acceptance, actual pack/world screenshots, performance/leak tests |

Next required inputs: actual approved public Microsoft client ID; existing UGN gateway hostname and deployment access; authorized UGN pack and host policy; legitimate owner-driven test login. The owner selected backend1.26.2/26.2 and the existing UGN server. No password or bearer token should be sent through chat or GitHub.
