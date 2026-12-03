# Hosting and deployment

The frontend is static output in `dist/web`. The built Node gateway is `dist/gateway/index.js`. A GitHub Pages deployment hosts only the frontend; it cannot execute Node, hold private OAuth credentials, or open Minecraft TCP connections. Browser gameplay remains blocked until the native target protocol, authenticated identity binding, authorized assets, real pack application, and live acceptance gates pass.

## Local-only development

Use `scripts/windows/setup.ps1` and `dev.ps1` as described in [windows.md](windows.md). Keep both services on loopback and explicitly enable the development cookie exception only there. A browser on another computer cannot use the owner's localhost gateway. Authentication still requires a legitimate approved Microsoft registration and exact configured redirect URI; development mode does not replace it.

## GitHub Pages testing

Use the repository's Pages workflow for the approved development branch. Set the Pages source to GitHub Actions in repository settings if required. Checks must pass before uploading/deploying the static artifact. The Vite base path must include the repository path for Pages hosting, for example `/UGN-Webplay/`. Future custom-domain builds can use `/`.

Only explicitly public frontend configuration belongs in a Vite build variable. Configure an authorized reachable HTTPS gateway origin when one exists. Leave it unset when there is no testing gateway: the frontend should display its unavailable state without inventing connectivity or player counts. Never publish a localhost gateway URL as a working gateway for other players, put Microsoft credentials in GitHub Pages, or use an unrelated public proxy.

The frontend and gateway may be cross-site. The gateway's Secure/HttpOnly/SameSite=Lax cookies then require the supported top-level gateway launch page; background requests from GitHub Pages may not authenticate. Configure exact frontend return URLs, including repository subpaths and trailing slashes. See [authentication.md](authentication.md) for the first-party broker and Microsoft setup. Same-site UGN subdomains are preferred for a future production arrangement.

## Separate production gateway

The files in `deployment/` are examples only. Installing them or changing UGN infrastructure is not part of the automated preview release. The owner must approve actual deployment, hostnames, certificates, firewall changes and service accounts.

For Rocky Linux or another compatible Node host:

1. Provision the project's pinned supported Node.js runtime, a dedicated unprivileged service account, and a private configuration directory.
2. Check out the verified application commit and run `npm ci`, required checks, and `npm run build`. Preserve the root `package.json` (`type: module`) and production dependencies next to the built gateway.
3. Set `NODE_ENV=production`, `UGN_GATEWAY_BIND=127.0.0.1`, the exact HTTPS public gateway origin, approved HTTPS frontend origin, exact frontend return URLs, and exact `/auth/callback` redirect. Disable `UGN_DEV_INSECURE_COOKIE`. Configure the Microsoft application only after required service approval.
4. If remembered profiles must survive gateway restart, set `UGN_SESSION_STORE_PATH` to a service-account-only file outside static/public/source backup paths, for example `/var/lib/ugn-webplay/sessions.json`. It contains only hashed session identifiers and minimal profile metadata. Current Minecraft credentials never survive restart.
5. Adapt [the systemd example](../deployment/ugn-gateway.service.example) or the host's supervised process mechanism. Start with `node dist/gateway/index.js` from the project root. Resource limits in the example are starting values, not validated concurrency guarantees.
6. Adapt [the Nginx example](../deployment/nginx.conf.example), install valid certificates for the actual gateway hostname, check `nginx -t`, and expose HTTPS while keeping the Node listener private. Preserve the exact public Host header. Do not expose a backend listener or administrative endpoint to arbitrary clients.

The Nginx example disables access logging and discards gateway server errors to prevent OAuth query strings from entering logs. Configure sanitized operational monitoring before a production launch. Ensure any global proxy/CDN/load-balancer logging also excludes callback query strings, cookies and authorization headers. The Node application emits fixed startup/failure messages and does not log provider responses or credentials.

The gateway does not currently trust forwarded client-IP headers. Behind a reverse proxy, its per-IP request limit consequently applies to the proxy address. Preserve this security boundary; review a constrained trusted-proxy design and test its capacity before opening production authentication to a large community. Do not accept arbitrary `X-Forwarded-For` as a workaround.

## Pterodactyl

Use a Node.js egg/runtime compatible with the pinned project version. Retain the built gateway, root ESM package metadata and required production dependencies. Configure the startup command as:

```text
node dist/gateway/index.js
```

Configure production environment variables privately through the panel's supported secret/environment mechanism. Keep the allocation private behind the approved HTTPS/WSS reverse proxy, preserve Host, and provide private writable storage only for optional minimal remembered-session metadata. Do not put secrets into startup arguments, a frontend bundle, shared server files or logs. A panel allocation alone does not provide trusted HTTPS or an authorized Microsoft callback.

## Health, readiness and shutdown

`GET /healthz` returns HTTP 200 when the process responds. `GET /readyz` deliberately returns HTTP 503 while gameplay release gates remain unmet. These endpoints have different meanings: a healthy development gateway is not a playable client. `GET /api/status` provides a briefly cached, bounded, read-only UGN status observation. It does not establish online-mode authentication or backend native version support.

SIGINT/SIGTERM stop accepting connections, close idle connections, and enforce a 10-second shutdown deadline. In-memory Minecraft credentials are cleared on server close. A restarted gateway can recognize a remembered profile only if protected metadata storage was configured; it must obtain fresh authorized credentials for later gameplay.

Do not automatically deploy the production gateway or change Velocity/Minecraft online mode, forwarding security, plugins or resource-pack URLs. Actual server configuration and authorized pack contents must be supplied and verified before their acceptance tests can pass.
