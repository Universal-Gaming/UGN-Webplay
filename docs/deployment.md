# Hosting and deployment

UGN WebPlay has a static frontend/native browser client and a separate Node gateway. GitHub Pages hosts the frontend; the gateway needs an authorized UGN server with HTTPS/WSS and outbound access to official authentication services, the fixed Minecraft destination and approved resource hosts. Players install neither Java nor a launcher. Build tools run on the maintainer's computer or build host.

## Build both parts

Use the pinned Node runtime, npm lockfile and native source/package locks. From the project root:

```text
npm ci
npm run build
```

The native builder prepares pinned source/dependencies, applies reviewed data/UGN integration and emits `dist/client` with a content-hashed runtime manifest. Code licenses are retained; unreviewed game assets are excluded from the distributable and authorized official assets are retrieved at runtime. A Java 25 JDK is required when regenerating official protocol fixtures, not by players. See [native verification](../scripts/native/README.md).

`build` runs the native `client:build` and then `build:app`. The UGN frontend is `dist/web`; Node output is `dist/gateway`. The application build verifies/copies the native runtime into `dist/web/client` after Vite. Publish the complete `dist/web` directory. Preserve `dist/client` beside the gateway project root for its independent artifact check even when Pages serves the client. Deploy matching verified artifacts, root ESM `package.json` and production dependencies. `build:app` alone reuses an existing verified native build; it does not replace an initial full build.

Run source/security/unit checks and browser/protocol integration tests first. A built runtime is separate from actual account, backend-version, required-pack and world interaction acceptance. Fixtures and status responses do not establish completed live acceptance.

## Local development

Follow [Windows setup](windows.md). After building the native runtime, prepare the Vite copy with:

```text
npm run client:dev
```

Keep listeners on loopback and explicitly use the development cookie exception only there. Choose an unoccupied frontend port and configure its exact origin/return URL. Another player's computer cannot use the maintainer's localhost gateway. Local sign-in still needs the real approved Microsoft registration and exact callback; no account-ownership or online-mode bypass exists.

## GitHub Pages

Publish `dist/web` after required checks. Configure Pages to use GitHub Actions. The Vite base path must match the repository path, such as `/UGN-Webplay/`; custom-domain root builds can use `/`. The native iframe lives under that same frontend origin at `client/`; the gateway remains separate.

Build `VITE_GATEWAY_URL` with the actual reachable HTTPS gateway origin. Only public values belong in `VITE_` variables. Leave it empty if no reachable gateway is configured. A localhost HTTP URL is not a public service. Microsoft secrets and service credentials never belong in Pages output or GitHub artifacts.

For cross-site Pages hosting, Play opens the gateway first-party popup. Its verified cookie session returns a one-use nonce-bound handoff by exact-origin/window `postMessage`; the frontend redeems it into a five-minute opaque UGN authorization held only in memory. Connection tickets appear only in the first WebSocket message. Microsoft credentials stay on the gateway. Third-party cookies and hidden iframes are unnecessary. Popup blocking/COOP separation has an explicit retry path; see [authentication](authentication.md). Configure canonical return URLs including subpaths and trailing slashes.

## Existing UGN gateway host

Use the supplied UGN hostname, administrative connection method and service account within the authorized gateway deployment scope. These examples do not change live Minecraft/Velocity configuration. The Minecraft destination remains `play.universalgaming.us:25565` unless a verified server-policy change is reviewed.

For Rocky Linux or another Node host:

1. Provision the pinned Node runtime and an unprivileged gateway account. Run from the project root containing `dist/gateway`, its ESM package metadata/dependencies and verified `dist/client`.
2. Set production mode, loopback bind, actual HTTPS gateway origin, exact frontend origin/return URL and gateway `/auth/callback`. Disable insecure development cookies. Supply the approved Microsoft application ID and any required confidential-client secret privately. The services-approved flag records real application authorization; it does not create approval.
3. For remembered profiles across restart, use a private service-account-only metadata path such as `/var/lib/ugn-webplay/sessions.json`. Only hashes and minimal profile metadata persist; reusable Microsoft/Minecraft credentials do not. Restrict configuration/environment-file permissions and exclude them from shared backups.
4. Adapt [the systemd example](../deployment/ugn-gateway.service.example) or supervised process mechanism. Its 2 GiB memory ceiling accommodates two capped buffered pack downloads conservatively; measure real load before changing limits. It is not a concurrency guarantee.
5. Adapt [the Nginx example](../deployment/nginx.conf.example), install valid certificates for the actual host, run `nginx -t`, and keep Node private behind HTTPS. Preserve public Host. Apply only the gateway's authorized networking changes; do not weaken Minecraft online mode, forwarding security or anti-cheat.

The example suppresses sensitive request/error details. Sanitized monitoring must exclude cookies, Authorization headers, callback codes, handoffs, tickets and original asset URLs, including CDN/load-balancer logs. Node emits fixed operational messages rather than provider payloads.

Forwarded client IPs remain untrusted. Behind Nginx, per-IP request limits apply to the proxy address. Measure login capacity and implement a constrained tested trusted-proxy policy before increasing exposure. Arbitrary `X-Forwarded-For` cannot select the rate-limit identity.

## Required server resource packs

Set `UGN_RESOURCE_PACK_HOSTS` to exact authorized HTTPS FQDNs from the real server's pack offers, comma-separated. No schemes, paths, ports or wildcards. Empty denies downloads and is not a complete pack configuration. Confirm the actual asset host and usage rights. Only trusted packets on the authenticated UGN connection register offers; clients cannot choose retrieval URLs.

Every DNS answer must be public. The validated address snapshot is pinned into HTTPS lookup while certificate hostname checks remain enabled. At most three redirects are allowed; every target is revalidated. No cookie, Authorization header or referrer goes to asset hosts. SHA-1 must match the real server offer before response bytes are emitted; missing/malformed hashes fail explicitly. The child validates archive/JSON/images in a worker and reports success only after actual renderer application.

The default compressed limit is 256 MiB and can be lowered. At most two responses globally and one per lease retain a reservation, including slow downstream delivery. The preparation deadline defaults to 120 seconds and permits at most 300. Nginx's pack-specific read timeout is 310 seconds so it does not cut off hash-first preparation prematurely. The parent browser has a 300-second end-to-end deadline and reports actual received bytes; preparation can precede the first response byte. Cancellation, logout, lease closure, hash mismatch and failed required packs do not report success.

The parent fetches using its memory-only authorization and a matching live lease/registered pack ID, then transfers bytes to its exact native iframe channel. After five-minute admission expiry, a restricted copy remains usable only for packs on the exact connection created from that grant. It cannot read session metadata or reconnect; lease closure, logout or session expiry revokes it. IDs in paths do not authorize access alone. Bounded content-hashed browser asset caches remain separate from authentication.

## Pterodactyl

Retain verified builds, root ESM metadata and production dependencies with a compatible Node runtime. Start from the project root:

```text
node dist/gateway/index.js
```

Use the panel's private environment mechanism and a private writable metadata path appropriate to that container; systemd's `/var/lib` path may not exist there. Keep the allocation behind the approved HTTPS/WSS proxy and preserve Host. No secrets in startup arguments, shared/public files or frontend bundles. An allocation alone provides neither trusted TLS nor a Microsoft callback.

## Readiness and shutdown

`/healthz` reports process health. `/readyz` returns 200 only when the actual native runtime passes manifest/artifact checks, a gameplay transport is installed and approved application configuration is present; otherwise 503 explains the missing setup. `productionAccepted:false` remains independent. Real account login, backend compatibility, world rendering and UGN asset acceptance still need live verification.

`/api/status` includes cached read-only server observations and public pack-host/size policy. An advertised proxy version does not prove the backend version. Wrong working directories, missing `dist/client`, changed artifacts or absent setup must leave readiness false; never bypass checks with an environment flag.

SIGINT/SIGTERM close transport and pack service, stop admission, and enforce a ten-second shutdown deadline. Memory credentials/grants are discarded. A protected remembered profile can survive restart; future gameplay still obtains fresh authorized Minecraft credentials.
