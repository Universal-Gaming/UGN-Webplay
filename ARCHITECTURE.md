# Architecture

The static homepage/native browser client and secure gateway are separate deployable components. The pinned client build includes reviewed native data and UGN integration; its generated artifact manifest is verified before gameplay transport is installed. Operational readiness and authorized live gameplay acceptance remain separate.

```mermaid
flowchart LR
  B[Static browser interface] -->|Exact configured HTTPS origin| G[UGN gateway]
  B --> W[Isolated resource-pack worker]
  G --> M[Microsoft / Xbox / Minecraft Services]
  G -->|Bounded read-only status| S[play.universalgaming.us:25565]
  G -->|Profile-bound encrypted gameplay| S
  G -->|Registered pack only / pinned HTTPS| P[Approved resource hosts]
  W --> R[Await actual renderer application]
```

`apps/web/` contains accessible HTML and TypeScript, original procedural universe geometry, preferences, navigation, launch readiness, diagnostics and public content. The Three.js module loads separately from the initial application. Reduced motion, visibility/intersection suspension, adaptive pixel ratio and frame caps limit background work. Disabling effects disposes GPU resources; bfcache restoration reinitializes state. No authentication data enters preferences.

`apps/gateway/` uses Node HTTP with strict host/origin/redirect checks. OAuth transactions bind state/PKCE to a first-party browser cookie and expire after ten minutes. Official exchanges verify Java entitlement/profile. UGN sessions use hash-indexed metadata and separate memory-only Minecraft credentials. Optional protected persistence stores remembered session hashes, minimal verified UUID/name and timestamps. Logout cancels pending/in-flight authentication, erases credentials and aborts active leases. `/readyz` reflects the installed artifact/transport/application checks and returns 503 when setup is absent; `productionAccepted:false` does not become true merely because those operational checks pass.

`gameplay-authority.ts` redeems nonce/origin-bound popup handoffs into five-minute memory-only browser authorizations. Thirty-second single-use tickets are consumed in the first WebSocket message. The trusted transport validates handshake destination and login-start identity, handles the real server encryption challenge with the fixed official session service, and checks the server login profile against the lease before forwarding configuration/play data. Minecraft credentials never reach the browser; there is no public arbitrary session-join API or raw post-cookie TCP relay.

`resource-pack-service.ts` accepts only real server offers registered by that transport. A parent's authenticated GET must match the live lease and pack ID. The originating grant can retain this pack-only scope on its active connection after general admission expires; another grant, even for the same session, cannot substitute. Exact approved HTTPS hosts, all-address DNS checks, pinned connection lookup, TLS hostname verification, redirect/deadline/size limits and SHA-1 validation precede response bytes. Two global/per-lease bounded reservations include downstream response delivery. The frontend transfers bytes to the exact native iframe channel; resource/lease IDs alone confer no access.

The fixed-destination status reader validates all DNS answers as public unicast, pins the selected address, bounds VarInt/JSON sizes and deadline, coalesces concurrent requests and caches briefly. It does not log in or follow arbitrary SRV redirects. A proxy’s advertised version is never treated as native backend proof.

`packages/resource-packs/` implements credential-free exact-host HTTPS retrieval, capped streaming, actual hash validation, bounded ZIP parsing/inflation, path/CRC/JSON/PNG checks, isolated workers, content-addressed caching and serialized ordered pack application. A real renderer supplies supported formats and an application callback. Readiness follows successful application; no protocol success packet is manufactured by this library.

`upstream.lock.json` and `scripts/client/source-lock.json` record source/package integrity. Native fixture/data scripts compare reviewed 26.2 layouts against official factual reports. The client builder applies reviewed integration, retains licenses and excludes unreviewed game assets from distributable output. Verified copy helpers publish the matching runtime to the frontend. Actual account/server/asset acceptance remains required independently of source audits and build hashes.

Deployment separates Pages/static files from the authorized HTTPS gateway. Cross-site authentication uses a first-party popup with exact opener/origin/nonce validation and cookie-free handoff redemption. It depends on neither hidden iframes nor third-party-cookie exceptions. Service credentials never enter frontend/WebSocket URLs or persistent browser storage. A first-party gateway page remains available for expired authorization, logout and supported browser-security retry paths.
