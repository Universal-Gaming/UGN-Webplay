# Security policy and release gates

Report reproducible security findings privately through UGN’s official support/community channels. Never post credentials, cookies, OAuth codes, session files or live account identifiers to a public issue. General non-sensitive bugs can be reported in this repository.

Gameplay is unavailable until the native Java target, online-mode identity binding, asset permissions, actual UGN pack rendering and owner-driven live acceptance pass. No environment flag enables a raw gameplay relay. `GET /readyz` returns 503 and WebSocket upgrades are rejected. Website sign-in alone cannot authorize TCP forwarding. The Minecraft server’s online mode and Velocity security must remain enabled.

## Implemented boundaries

- Exact destination `play.universalgaming.us:25565`; no browser-selected host, port or proxy. DNS answers must all be public unicast; status sockets use the validated IP and bounded deadlines/response sizes.
- Exact HTTP Host, frontend origins and return URL allowlists; no wildcard CORS or open redirects. Restrictive CSP/security headers, bounded request bodies, rate limits and metadata capacity.
- Official Microsoft authorization-code flow, S256 PKCE, random state and browser binding, expiry/replay checks. Approved app permission must be explicitly configured. Xbox identity hashes must agree before Java entitlement/profile verification.
- Random session rotation, Secure/HttpOnly/SameSite=Lax cookies; development-only insecure cookies require explicit loopback configuration and are forbidden in production. Session hashes and minimal metadata may persist; Microsoft/Xbox/XSTS/Minecraft credentials never persist.
- CSRF-checked logout/account switching revokes sessions, clears live credentials and cancels pending/in-flight sign-in. Regression tests cover logout races during exchange, session creation and rotation.
- Resource-pack host policy, no cookies/referrer/authorization, bounded download/decompression, ZIP path/duplicate/special-file/CRC checks, JSON complexity and decoded PNG limits. Workers terminate on cancel/deadline. Hashes are checked again on cache reuse.
- Public diagnostics omit tokens, identifiers and gateway endpoints. No analytics or advertising trackers. Secret environment files, runtime metadata, cache/pack archives and local upstream checkouts are ignored.

## Verification limits

Service exchanges use controlled fixtures in automated tests; no approved live Microsoft app/account has completed end-to-end acceptance. Native 26.2 packet codecs/registries and online-mode identity transport are not integrated. Gateway authentication is not a complete gameplay authorization mechanism.

The pack pipeline validates PNG pixels and encoded Ogg headers/size; decoded-audio duration/channel/memory limits belong in the future renderer and remain unverified. Commercial Nexo assets, fonts, furniture and custom models need the authorized real pack and in-world tests. The starting 256 MiB compressed / 512 MiB expanded budgets are not measured device guarantees.

The optional metadata file requires restricted OS access. POSIX mode bits do not establish Windows ACL isolation; use a dedicated service identity and restrict its runtime directory as documented. Metadata tampering by an OS-level attacker is outside the HTTP boundary. Back up source history only, not `.env` or `.runtime`.

GitHub Pages cannot configure all response security headers. Its frontend uses a meta CSP with the exact configured gateway origin; production gateway responses use HTTP CSP, HSTS, frame restrictions and no-store. A same-site production layout is preferred. No production gateway or live server configuration is modified by CI.
