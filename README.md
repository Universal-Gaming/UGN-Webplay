# UGN WebPlay

An original interactive UGN universe and native Minecraft Java browser client dedicated to `play.universalgaming.us`.

**Development build; live UGN acceptance is pending.** The client targets Java **26.2** (protocol 776), using a pinned maintained native fork reviewed against official registry and wire fixtures. The dedicated gateway binds online-mode authentication to a verified premium profile. Actual Microsoft application configuration, the owner's HTTPS/WSS gateway, and the authorized UGN pack are required for live sign-in and joining. No older version is substituted. See [COMPATIBILITY.md](COMPATIBILITY.md).

Implemented: procedural Three.js planet/stations, accessible fallback, mobile layouts, settings, optional original ambience, actual gateway/server status, Microsoft PKCE exchange, premium entitlement/profile checks, revocable remembered UGN sessions, a native browser runtime, single-use connection admission, and a fixed-destination encrypted Minecraft bridge. Required packs pass a lease-bound HTTPS gateway, hash/archive worker validation and awaited renderer reload before acknowledgement. Service credentials remain in gateway memory.

The repository began with README/license at `2445632`; the older `UGN-Master` source checkpoint was unavailable. The authorized remote is [Universal-Gaming/UGN-Webplay](https://github.com/Universal-Gaming/UGN-Webplay). No prior source or history was overwritten.

## Run on Windows

Install Git and Node.js **26.13.0** (the tested/pinned runtime). In PowerShell at this repository:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/windows/setup.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/windows/dev.ps1
```

The execution-policy override applies only to that child process. Setup creates `.env` from the safe local template only when it is absent. Frontend: `http://127.0.0.1:5173/`; gateway: `http://127.0.0.1:8080`. No Microsoft application or secrets are supplied. Build the native runtime before launching gameplay:

```powershell
npm.cmd run client:build
npm.cmd run client:dev
```

The first native build downloads the pinned open-source client/dependencies into ignored `.cache/native/runtime`. Without a verified build and approved application configuration, gameplay remains unavailable. The browser retrieves the exact official client jar at runtime for assets; no Mojang jar or textures are published with this repository.

Equivalent individual commands:

```powershell
npm.cmd ci --ignore-scripts
Copy-Item .env.example .env # only when .env does not already exist
npm.cmd run gateway
# In a second terminal:
npm.cmd run dev
```

## Validate

```powershell
npm.cmd run lint
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npx.cmd playwright install chromium
npm.cmd run test:browser
npm.cmd audit --audit-level=high
```

`npm run build` builds the pinned native client, static `dist/web/` frontend (including `client/`), verified `dist/client/` runtime inventory and `dist/gateway/` Node backend. `npm run build:app` reuses an already built and verified native client. `node dist/gateway/index.js` requires a validated environment; use Node's `--env-file` option locally where appropriate. Only public `VITE_` configuration enters the frontend. Never put a credential into a `VITE_` variable.

The Pages workflow checks Linux and Windows, unit/integration/security tests, real Chromium desktop/mobile behavior, and builds before publishing the approved testing frontend. Pages hosts no Node gateway. Production builds omit loopback HTTP gateway addresses from local development configuration; configure an authorized HTTPS gateway for public testing.

## Documentation

- [Development status and blockers](DEVELOPMENT_STATUS.md), [roadmap](ROADMAP.md), [test evidence](TEST_RESULTS.md), [changelog](CHANGELOG.md).
- [Architecture](ARCHITECTURE.md), [security](SECURITY.md), [privacy](docs/privacy.md).
- [Windows setup, backups and recovery](docs/windows.md), [hosting and production preparation](docs/deployment.md).
- [Microsoft app registration, sessions and API](docs/authentication.md).
- [Upstream source audit](docs/upstream.md), [native compatibility and UGN feature matrix](COMPATIBILITY.md).
- [Resource-pack security and integration](packages/resource-packs/README.md), [third-party notices](THIRD_PARTY_NOTICES.md).
- [Included LGPL library sources and replacement builds](patches/client/licenses/REBUILD.md). Original UGN code is MIT; bundled dependencies retain their own licenses.

No official Minecraft game binaries, textures, music, Microsoft client IDs, passwords, or tokens are distributed. UGN WebPlay is not an official Minecraft product and is not associated with Mojang or Microsoft.
