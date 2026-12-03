# Authentication and remembered browsers

The gateway implements the Microsoft authorization-code exchange with S256 PKCE, Xbox user authentication, XSTS authorization, Minecraft Services authentication, Java entitlement checks and Minecraft profile validation. These paths are tested with service fixtures. Real Microsoft authentication remains unverified until the owner's approved application is configured and an authorized sign-in completes.

Website authentication and gameplay readiness are separate gates. A successful login does not prove native protocol support or online-mode identity binding. A trusted transport factory can be installed only after the runtime's actual build and compatibility checks. Without that factory, `/connect` and WebSocket upgrades reject admission. The readiness endpoint reports the runtime's actual unmet release gates.

## Owner application setup

1. Register a dedicated UGN application in Microsoft Entra with support for personal Microsoft accounts. Keep ownership under UGN. Do not reuse another launcher's application ID.
2. Obtain the permissions and approvals Microsoft requires for the application's Xbox and Minecraft Services access. An Entra registration alone does not demonstrate Minecraft API authorization. Do not set the approval configuration flag until this is confirmed.
3. Register the exact gateway redirect URI, for example `https://gateway.example.org/auth/callback`. The browser frontend is not the OAuth callback. Choose the application platform and confidential/public-client configuration that Microsoft approved for this integration.
4. Configure `UGN_MICROSOFT_CLIENT_ID`. For an approved confidential web application, also set `UGN_MICROSOFT_CLIENT_SECRET` through the gateway's environment/secret manager. Never expose it in a Vite variable, frontend bundle, repository, screenshot or log. The gateway supports a public-client code exchange only when the owner's registration legitimately permits it.
5. Set `UGN_MICROSOFT_SERVICES_APPROVED=true` only after obtaining the required service authorization. This flag is an operator assertion, not a substitute for Microsoft approval.
6. Configure HTTPS at the gateway origin and preserve the public `Host` header through the reverse proxy. Forward only the approved host. The Node listener defaults to loopback. Configure the exact frontend origin and exact canonical return URLs, including their repository subpath and trailing slash when applicable.
7. Run local/mock tests first, then authenticate directly on Microsoft's website with a legitimate Java account. Test failure, missing entitlement, replay, expiration, account switching and sign-out. Never send a Microsoft password to UGN or a developer.

Microsoft documents the [authorization-code and PKCE protocol](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow) and [Xbox website authentication](https://learn.microsoft.com/en-us/gaming/gdk/docs/services/fundamentals/s2s-auth-calls/service-authentication/live-website-authentication). Service permissions and registration requirements must be verified with Microsoft for the actual UGN application.

## Gateway configuration

| Variable | Behavior |
| --- | --- |
| `UGN_GATEWAY_PUBLIC_URL` | Exact gateway origin. HTTPS is required outside explicit loopback development. |
| `UGN_GATEWAY_PORT` | Node HTTP listener port, default `8080`. |
| `UGN_GATEWAY_BIND` | Listener address, default `127.0.0.1`. |
| `UGN_FRONTEND_ORIGIN` | One exact authorized frontend origin; paths belong in return URLs. |
| `UGN_AUTH_RETURN_URLS` | Comma-separated exact canonical frontend URLs, without query/fragment/credentials. Defaults to the frontend origin with `/`. No wildcard returns. |
| `UGN_OAUTH_REDIRECT_URI` | Exact `<gateway-origin>/auth/callback`; other callbacks are rejected. |
| `UGN_MICROSOFT_CLIENT_ID` | UGN's registered application UUID. |
| `UGN_MICROSOFT_CLIENT_SECRET` | Optional approved confidential-client secret; server environment only. |
| `UGN_MICROSOFT_SERVICES_APPROVED` | Must equal `true` before sign-in is enabled. |
| `UGN_REMEMBER_DAYS` | Remembered UGN session duration, integer `1`–`30`; default `30`. |
| `UGN_MAX_CONNECTIONS` | Global active connection-lease cap, integer `1`–`1000`; default `100`. |
| `UGN_MAX_CONNECTIONS_PER_PROFILE` | Verified-profile active lease cap, default `1`. |
| `UGN_RESOURCE_PACK_HOSTS` | Exact approved public HTTPS FQDNs, comma-separated; empty denies downloads. |
| `UGN_RESOURCE_PACK_MAX_BYTES` | Compressed download cap, maximum/default `268435456` bytes. |
| `UGN_RESOURCE_PACK_TIMEOUT_MS` | Gateway preparation deadline; default `120000`, maximum `300000`. |
| `UGN_SESSION_STORE_PATH` | Optional private runtime metadata file. Omit for memory-only sessions. Keep outside public/static directories and ignore it in Git and backups. |
| `UGN_DEV_INSECURE_COOKIE` | Explicit `true` permits local HTTP only when both the public hostname and listener are loopback. Forbidden with `NODE_ENV=production`. |

`UGN_SERVER_HOST` and `UGN_SERVER_PORT`, if provided, must match `play.universalgaming.us:25565`. Browser input cannot select destinations. A changed verified server port requires a reviewed source/configuration policy change.

## Credential and session lifecycle

Microsoft/Xbox/XSTS credentials exist only during the exchange. Refresh tokens are not requested or retained. The verified Minecraft credential exists only in memory, expires before the upstream lifetime ends, and is cleared on sign-out or gateway shutdown. No service credentials are returned to the browser.

Production cookies are opaque, cryptographically random `__Host-ugn_session` and temporary `__Host-ugn_oauth` values with `Secure`, `HttpOnly`, `SameSite=Lax` and `Path=/`; no `Domain` attribute. The localhost exception uses explicitly named `ugn_dev_*` cookies without `Secure`. Never use the development exception on a public listener.

Remember This Browser is enabled by default on the gateway launch form. Unchecking it creates a browser-session cookie and memory-only session. A remembered UGN cookie can last up to 30 days, while the Minecraft credential has its own shorter expiration. A remembered profile is not a permanent Minecraft token. Fresh authorized Microsoft authentication is necessary when current Minecraft credentials have expired. Microsoft's existing top-level SSO session can reduce credential prompts; persistence and silent sign-in are never guaranteed.

With `UGN_SESSION_STORE_PATH`, only the SHA-256 hash of each remembered opaque identifier, verified Java UUID/name, creation/expiration times and remembered preference are serialized. Raw cookie values, CSRF tokens, service tokens, codes, PKCE verifiers, emails and passwords are excluded. Writes use an exclusive temporary file, sync and atomic rename with restrictive POSIX modes. On Windows, set a service-account-only NTFS ACL on the runtime directory; POSIX mode bits alone do not establish that ACL. Protect the runtime directory from other users and exclude it from backups. Gateway restart can restore the remembered profile but cannot restore Minecraft authentication.

State, PKCE verifier and cookie-binding hash are held in a bounded 10-minute transaction store. A callback must present both its correct state and matching HttpOnly browser-binding cookie. Successful consumption removes the transaction before exchanging the code. Authentication rotates the UGN session; switching accounts revokes the previous session before selecting another Microsoft account. POST sign-out/account-switch requests require an exact approved `Origin` and a session-specific CSRF value. Sign-out removes UGN metadata/credentials and expires the cookies; Microsoft's separate SSO cookies remain Microsoft's responsibility.

Pending and consumed authentication transactions also track their verified initiating session by hash. Signing out, switching accounts, or starting a replacement sign-in cancels the applicable earlier transactions and aborts their outstanding official-service requests. Callbacks recheck cancellation around asynchronous session creation and rotation, and remove any provisional session before returning a cancelled result. This prevents an already-running OAuth callback from signing a browser back in after explicit sign-out. Consumed transactions remain within the same bounded capacity until completion, cancellation, or expiry.

## GitHub Pages and cross-site restrictions

The frontend can call `/api/session` with `credentials: include` when browser policy permits the host-only cookie. GitHub Pages and a separately hosted gateway may be cross-site: `SameSite=Lax` cookies then do not authenticate frontend background requests. The supported fallback is top-level navigation to `<gateway>/launch?returnTo=<exact-allowed-frontend-URL>`, where the gateway operates in its own first-party context. This page verifies the remembered cookie and exposes official sign-in/sign-out/account switching. It links back only to the exact allowed frontend URL.

No access token, session cookie, credential or connection ticket is transferred through frontend URL parameters, browser storage or a hidden iframe. No cross-site-cookie bypass is attempted. Production should use related UGN domains for frontend and gateway where feasible.

### Popup handoff and memory-only browser authorization

The browser module `apps/web/src/auth-session.ts` reserves a popup directly within a user gesture, then visits `/launch?popup=1&returnTo=<exact-frontend-URL>`. The gateway reads its HttpOnly session cookie in its own first-party context. If current Minecraft credentials are missing, it starts the official Microsoft flow and preserves only the popup/return intent in its bounded OAuth transaction.

After verification, the broker's nonce-authorized script sends `ugn:broker-ready` to its opener's exact frontend origin. The frontend checks both the popup window reference and gateway origin and responds with a cryptographically random, memory-only nonce. The broker checks the opener window and exact frontend origin, then mints a one-use handoff using its cookie and CSRF proof. It sends that handoff and correlation nonce by `postMessage` to the exact frontend origin. No `*` target origin is used.

The frontend redeems the handoff with a cookie-free cross-origin POST containing the handoff and matching nonce. Handoffs expire after at most 60 seconds and are bound to the verified session, frontend origin and nonce hash. Redemption returns a distinct opaque UGN browser authorization valid for at most five minutes and no longer than current Minecraft credential/session validity. The browser keeps it in a private class field with an expiration timer; it is never written to localStorage, sessionStorage, IndexedDB, asset caches or URLs. `expiresInMs` supports local deadlines without relying on synchronized client/server clocks.

After that five-minute admission lifetime, the parent may retain the same opaque value in a separate private field solely for resource packs registered on the exact online-mode authenticated connection created from it. Tickets and leases record its hash; another browser grant, even for the same session, cannot authorize that lease's pack requests. The gateway preserves this restricted capability only while its originating lease remains live, including the bounded in-progress join so expiry cannot race a first pack. Pack access requires the completed join. It cannot read session metadata, issue connection tickets, sign out, refresh Minecraft credentials or authorize another lease after admission expiry. Lease closure, logout or session expiry revokes it; new sign-in, logout and disposal clear the parent's copy. This allows a server to offer additional resources during an established game without extending general browser authorization.

Blocked or closed popups, cancellation and expired authorization produce explicit errors. Some Microsoft/browser COOP policies can separate an OAuth popup from its opener. Sign-in may already have completed; a fresh user gesture can reopen the gateway popup, recognize its valid cookie and hand off without another Microsoft redirect. There is no anonymous request-ID polling fallback, hidden iframe or browser privacy bypass. See the browser platform's [postMessage security requirements](https://developer.mozilla.org/en-US/docs/Web/API/Window/postMessage) and [opener policy behavior](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cross-Origin-Opener-Policy).

### Online-mode connection authorization

`POST /api/connection-ticket` accepts the origin-bound opaque UGN authorization, or a same-site cookie plus CSRF proof. It issues a cryptographically random ticket bound to the verified session/profile/origin, valid for at most 30 seconds and usable once. The ticket is sent only in the first WebSocket JSON authorization frame, never the WebSocket URL. The trusted transport consumes it before accepting protocol traffic. Global and per-profile lease caps apply. Logout revokes handoffs, browser authorizations, unused tickets and active leases; each lease exposes an AbortSignal so sockets and pending service requests close promptly.

Only trusted Node transport code can call `authority.joinServer(leaseId, serverHash)`. There is no public HTTP endpoint accepting browser-provided session-join hashes or credentials. The gateway derives the signed SHA-1 server hash from the real server's encryption challenge and its own generated shared secret; the authority posts the verified profile UUID, memory-only Minecraft credential and that challenge to the fixed official session service. The browser receives the logical protocol stream over WSS while the gateway handles the server's online-mode encryption. The transport must validate login-start identity and the server's successful login profile against the lease before entering gameplay. Replayed joins, altered identity, expired credentials and service rejection fail closed. A session service 401/403 invalidates current Minecraft credentials and requires fresh authorized authentication while retaining only the remembered profile.

The authority's public JSON contains no Microsoft/Xbox/XSTS/Minecraft tokens. A successful session-service join is one gate; it does not by itself establish world rendering, signed-chat support, native data completeness or resource-pack compatibility.

## API contract

| Method/path | Result |
| --- | --- |
| `GET /healthz` | HTTP 200 `{ok:true}` when the HTTP service responds. |
| `GET /readyz` | Actual artifact/transport/application operational readiness with `productionAccepted:false` until independent live acceptance. HTTP 503 when required setup is absent. |
| `GET /api/status` | Gateway/runtime configuration, fixed-target cached observations and public resource-host/size policy. Status does not demonstrate authenticated login or native backend compatibility. |
| `GET /api/session` | Opaque-cookie session's verified profile, remembered preference, current credential-valid flag and CSRF value; never a service token. Always `gameplayAuthorized:false` in this implementation. |
| `POST /api/handoff` | First-party gateway cookie and CSRF only; mints a nonce/origin-bound one-use handoff for the popup's verified opener. |
| `POST /api/handoff/redeem` | Exact frontend Origin plus matching handoff/nonce; returns a short-lived opaque UGN browser authorization, profile and relative lifetime. No third-party cookie dependency. |
| `POST /api/connection-ticket` | Origin-bound browser Authorization header or cookie+CSRF proof; returns a one-use session-bound WebSocket admission ticket. |
| `GET /api/resource-packs/:leaseId/:packId` | Origin-bound authorization or cookie+CSRF, matching live session/lease and trusted registered offer; approved pinned-IP HTTPS retrieval and SHA-1 verification before output. No client URL. |
| `GET /launch?returnTo=…` | Accessible top-level gateway broker; exact return allowlist. |
| `GET /auth/start?remember=1&returnTo=…&intent=play` | Start official Microsoft redirect; omit `remember=1` for a shared computer. |
| `GET /auth/callback` | State/browser/PKCE code exchange, entitlement/profile verification, then 303 to a clean gateway launch URL. |
| `POST /auth/logout` | Exact approved `Origin` plus cookie/CSRF proof, or origin-bound UGN browser authorization; revokes session, pending authorizations and active gameplay leases. Expired browser authorization cannot claim successful gateway logout; use the first-party launch page. |
| `POST /auth/switch` | Same CSRF checks; URL-encoded `returnTo` exact allowlist; revokes session and requests Microsoft's account selector. |
| `/connect` / WebSocket upgrade | HTTP 503 without a verified installed transport. Otherwise exact Host/Origin/path checks and first-frame single-use ticket admission precede trusted online-mode protocol handling. |

CORS is restricted to exact configured origins, never `*`. Gateway HTML forbids embedding, permits only its nonce-authorized broker script, uses no-store and a same-origin referrer policy, and escapes dynamic text. Cross-origin referrers are suppressed; same-origin forms preserve a verifiable Origin for CSRF checks. JSON responses use no-referrer. Incoming Host headers are checked. Authentication/service failures return fixed player-facing text; no provider payload, credential or request query is logged.

## Validation limits

Automated tests verify transaction binding/replay/expiry, PKCE request shape, entitlement/profile rejection, Xbox identity consistency, credential redaction, minimal persistence, restart behavior, real HTTP callback/logout, CSRF/origin rejection, duplicate-cookie rejection, blocked gameplay and fixed-target status parsing/security. These tests do not establish a working Microsoft application registration, live online-mode gameplay, target-version support or custom resource-pack rendering. Those remain explicit acceptance gates.
