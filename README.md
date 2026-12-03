# UGN WebPlay

An original interactive UGN universe and secure foundation for a Minecraft Java browser client dedicated to `play.universalgaming.us`.

**Development preview. Browser multiplayer is not released.** The requested native target is Java **26.2** (protocol 776). The inspected upstream has full protocol/game-data support only through 26.1. Native 26.2 support, online-mode identity binding, authorized assets, and live UGN resource-pack rendering remain mandatory release gates. No older version is silently substituted. See [COMPATIBILITY.md](COMPATIBILITY.md).

Implemented: procedural interactive Three.js planet/stations, accessible HTML navigation and fallback, mobile layouts, settings, optional original ambience, real gateway/server status, official Microsoft PKCE exchange implementation, premium entitlement/profile checks, revocable remembered UGN sessions without persistent service credentials, and bounded resource-pack download/validation/worker/cache/application interfaces.

The repository began with README/license at `2445632`; the older `UGN-Master` source checkpoint was unavailable. The authorized remote is [Universal-Gaming/UGN-Webplay](https://github.com/Universal-Gaming/UGN-Webplay). No prior source or history was overwritten.

## Run on Windows

Install Git and Node.js **26.13.0** (the tested/pinned runtime). In PowerShell at this repository:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/windows/setup.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/windows/dev.ps1
```

The execution-policy override applies only to that child process. Setup creates `.env` from the safe local template only when it is absent. Frontend: `http://127.0.0.1:5173/`; gateway: `http://127.0.0.1:8080`. No Microsoft application or secrets are supplied in the template. Without approved configuration, sign-in stays unavailable; gameplay always remains closed in this version.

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

Build outputs: `dist/web/` static frontend and `dist/gateway/` Node backend. `node dist/gateway/index.js` requires a validated environment; use Node's `--env-file` option locally where appropriate. Only `VITE_` public configuration enters the frontend. Never put a credential into a `VITE_` variable.

The Pages workflow checks Linux and Windows, unit/integration/security tests, real Chromium desktop/mobile behavior, and builds before publishing the approved testing frontend. Pages hosts no Node gateway. Production builds omit loopback HTTP gateway addresses from local development configuration; configure an authorized HTTPS gateway for public testing.

## Documentation

- [Development status and blockers](DEVELOPMENT_STATUS.md), [roadmap](ROADMAP.md), [test evidence](TEST_RESULTS.md), [changelog](CHANGELOG.md).
- [Architecture](ARCHITECTURE.md), [security](SECURITY.md), [privacy](docs/privacy.md).
- [Windows setup, backups and recovery](docs/windows.md), [hosting and production preparation](docs/deployment.md).
- [Microsoft app registration, sessions and API](docs/authentication.md).
- [Upstream source audit](docs/upstream.md), [native compatibility and UGN feature matrix](COMPATIBILITY.md).
- [Resource-pack security and integration](packages/resource-packs/README.md), [third-party notices](THIRD_PARTY_NOTICES.md).

No official Minecraft game binaries, textures, music, Microsoft client IDs, passwords, or tokens are distributed. UGN WebPlay is not an official Minecraft product and is not associated with Mojang or Microsoft.
