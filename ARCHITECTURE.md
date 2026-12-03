# Architecture

The static homepage and secure gateway are separate deployable components. The gameplay client is a pinned source candidate awaiting native-version and security integration; it is not disguised as a working runtime.

```mermaid
flowchart LR
  B[Static browser interface] -->|Exact configured HTTPS origin| G[UGN gateway]
  B --> W[Isolated resource-pack worker]
  G --> M[Microsoft / Xbox / Minecraft Services]
  G -->|Bounded read-only status| S[play.universalgaming.us:25565]
  G -. Gameplay admission closed .-> S
  W --> R[Verified renderer adapter required]
```

`apps/web/` contains accessible HTML and TypeScript, original procedural universe geometry, preferences, navigation, launch readiness, diagnostics and public content. The Three.js module loads separately from the initial application. Reduced motion, visibility/intersection suspension, adaptive pixel ratio and frame caps limit background work. Disabling effects disposes GPU resources; bfcache restoration reinitializes state. No authentication data enters preferences.

`apps/gateway/` uses Node HTTP with strict host/origin/redirect checks. OAuth transactions bind state/PKCE to a first-party browser cookie and expire after ten minutes. Official service exchanges verify Java entitlement and profile. Opaque UGN sessions use hash-indexed metadata and separate memory-only Minecraft credentials. Optional protected persistence stores only remembered session hashes, minimal verified UUID/name, and timestamps. Logout cancels pending/in-flight authentication and erases credentials. `/readyz` returns 503 while gameplay gates remain unmet; all WebSocket upgrades fail closed.

The fixed-destination status reader validates all DNS answers as public unicast, pins the selected address, bounds VarInt/JSON sizes and deadline, coalesces concurrent requests and caches briefly. It does not log in or follow arbitrary SRV redirects. A proxy’s advertised version is never treated as native backend proof.

`packages/resource-packs/` implements credential-free exact-host HTTPS retrieval, capped streaming, actual hash validation, bounded ZIP parsing/inflation, path/CRC/JSON/PNG checks, isolated workers, content-addressed caching and serialized ordered pack application. A real renderer supplies supported formats and an application callback. Readiness follows successful application; no protocol success packet is manufactured by this library.

`upstream.lock.json` records source revisions/integrity and the missing release evidence. `scripts/import-upstream.mjs` reproduces source inspection without copying the candidate runtime or proprietary assets into the public frontend. `scripts/audit-upstream.mjs` deliberately fails release readiness while native datasets and acceptance gates remain absent.

Deployment separates GitHub Pages static files from an owner-authorized HTTPS gateway. Cross-site Pages authentication uses top-level gateway navigation when first-party cookies cannot be read from the frontend. It does not depend on hidden iframes, third-party-cookie exceptions, or bearer credentials in frontend/WebSocket URLs.
