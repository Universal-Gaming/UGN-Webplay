# Security policy and release gates

Report reproducible security findings privately through UGN’s official support/community channels. Never post credentials, cookies, OAuth codes, session files or live account identifiers to a public issue. General non-sensitive bugs can be reported in this repository.

No environment flag enables a raw gameplay relay. Transport installation requires the actual native runtime manifest/artifact checks and approved application configuration; absent setup returns readiness 503 and rejects upgrades. Operational readiness is separate from native backend compatibility, UGN asset rendering and authorized live acceptance. Website sign-in alone does not authorize TCP forwarding. Minecraft online mode and Velocity forwarding security remain enabled.

## Implemented boundaries

- Exact destination `play.universalgaming.us:25565`; no browser-selected host, port or proxy. DNS answers must all be public unicast; status sockets use the validated IP and bounded deadlines/response sizes.
- Exact HTTP Host, frontend origins and return URL allowlists; no wildcard CORS or open redirects. Restrictive CSP/security headers, bounded request bodies, rate limits and metadata capacity.
- Official Microsoft authorization-code flow, S256 PKCE, random state and browser binding, expiry/replay checks. Approved app permission must be explicitly configured. Xbox identity hashes must agree before Java entitlement/profile verification.
- Random session rotation, Secure/HttpOnly/SameSite=Lax cookies; development-only insecure cookies require explicit loopback configuration and are forbidden in production. Session hashes and minimal metadata may persist; Microsoft/Xbox/XSTS/Minecraft credentials never persist.
- CSRF-checked logout/account switching revokes sessions, clears live credentials and cancels pending/in-flight sign-in. Regression tests cover logout races during exchange, session creation and rotation.
- Cross-site popup handoffs bind the exact opener, origin and random nonce, expire after 60 seconds and redeem once. Five-minute admission grants stay only in memory. A separate private copy can authorize registered packs after expiry only on its exact originating authenticated live lease; it cannot authorize sessions or new connections. WebSocket tickets expire within 30 seconds, consume once and bind the verified session/profile/origin. Logout aborts pending joins and active leases.
- The fixed-destination transport parses the actual server encryption challenge, requests official online-mode session join using the gateway's memory credential, and enforces verified login-start/server-success UUID/name. No browser-provided arbitrary hash is exposed through an HTTP join endpoint. The browser sees the logical protocol over WSS and never receives a Minecraft credential.
- Resource-pack host policy, no cookies/referrer/authorization, bounded download/decompression, ZIP path/duplicate/special-file/CRC checks, JSON complexity and decoded PNG limits. Workers terminate on cancel/deadline. Hashes are checked again on cache reuse.
- The resource gateway requires a matching live lease and real trusted server offer, exact approved HTTPS host, public DNS snapshot pinned into TLS lookup, verified hostname and SHA-1 before output. Redirects and compressed bytes are capped; two global responses/one per lease retain capacity through downstream delivery. There is no client-selected URL proxy. Registered pack/lease IDs are not bearer credentials.
- Public diagnostics omit tokens, identifiers and gateway endpoints. No analytics or advertising trackers. Secret environment files, runtime metadata, cache/pack archives and local upstream checkouts are ignored.

## Verification limits

Service exchanges use controlled fixtures in automated tests. Native 26.2 packet/registry fixtures, profile-bound online-mode identity transport and encrypted loopback traffic have automated coverage; these checks do not certify all gameplay, a real Microsoft application/account or UGN's actual pack. Authorized end-to-end account/server/world acceptance remains required. Artifact readiness and session-service success are individual gates, not a complete production acceptance claim.

The pack pipeline validates PNG pixels and encoded Ogg headers/size; decoded-audio duration/channel/memory limits belong in the future renderer and remain unverified. Commercial Nexo assets, fonts, furniture and custom models need the authorized real pack and in-world tests. The starting 256 MiB compressed / 512 MiB expanded budgets are not measured device guarantees.

The optional metadata file requires restricted OS access. POSIX mode bits do not establish Windows ACL isolation; use a dedicated service identity and restrict its runtime directory as documented. Metadata tampering by an OS-level attacker is outside the HTTP boundary. Back up source history only, not `.env` or `.runtime`.

GitHub Pages cannot configure all response security headers. Its frontend uses a meta CSP with the exact configured gateway origin. The native iframe has its own default-deny meta CSP; after the trusted launch message, an intersecting policy restricts connections to the exact validated gateway origin and official resource hosts. Generated protocol codecs require script `unsafe-eval`; external script hosts and inline scripts remain blocked. Production gateway responses use HTTP CSP, HSTS, frame restrictions and no-store. A same-site production layout is preferred. No production gateway or live server configuration is modified by CI.
