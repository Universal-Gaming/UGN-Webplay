# Native Windows development

The working copy remains in the selected `UGN-Webplay` workspace. Do not relocate or overwrite another UGN project. Use Git for Windows and the project's pinned Node.js release; the application accepts Node major versions 24 through 26. No WSL or Docker is required for local development. PowerShell 5.1 or newer is sufficient. Scripts call `npm.cmd` to avoid the npm PowerShell shim restriction.

From a terminal in the repository root:

```powershell
.\scripts\windows\setup.ps1
.\scripts\windows\dev.ps1
```

`setup.ps1` copies `.env.example` to `.env` only if `.env` does not already exist, then installs the exact npm lockfile with `npm ci`. Review the new local configuration. The gateway's HTTP cookie exception must be explicitly enabled for loopback development and cannot be used with a public listener or production mode. No Microsoft password or secret belongs in a browser configuration variable.

Before testing gameplay, run `npm.cmd run client:build` and `npm.cmd run client:dev`. The first command prepares the exact open-source revision and frozen native dependencies in ignored `.cache/native/runtime`, then produces `dist/client` with verified artifact hashes. The second verifies and copies it into the local frontend. `npm.cmd run build` builds the complete native client, Pages frontend and Node gateway; `npm.cmd run build:app` reuses an existing verified native build. Java25 is needed only to regenerate the official wire/report fixtures, not to build or use WebPlay.

The development runner starts the Vite frontend and TypeScript gateway as owned child processes, hides extra Windows console windows, streams their real output, and stops both when Ctrl+C is pressed or a child unexpectedly exits. It reports a failed child rather than leaving half the development environment running. The Vite local URL is printed on startup. The gateway defaults to `http://127.0.0.1:8080`. `localhost` and `127.0.0.1` are different origins: configure the frontend origin and exact return URL to match the browser URL actually used.

The frontend defaults to port 5173. To use another local frontend port, set `UGN_DEV_WEB_PORT` in the invoking terminal and update the gateway's frontend origin and exact return URL to match. The runner rejects invalid ports and Vite refuses to silently choose an occupied alternative port.

If Windows' script policy blocks a local `.ps1`, a process-only invocation is available:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\setup.ps1
```

That invocation applies to the launched PowerShell process. It does not modify machine or user execution policy. An organization-enforced policy may still prohibit script execution; respect that policy and use the documented native npm/Node commands instead.

## Commands

| Script | Behavior |
| --- | --- |
| `setup.ps1` | Install frozen dependencies; create missing local environment template without overwriting an existing file. |
| `dev.ps1` | Start frontend and gateway together via `node scripts/dev.mjs`. |
| `gateway.ps1` | Start only the local TypeScript gateway. |
| `gateway.ps1 -Production` | Set production mode for this process and run the built gateway; local insecure cookies are rejected. |
| `build.ps1` | Build the pinned native client, type-check and produce `dist/client`, `dist/web` plus `dist/gateway`; does not certify live gameplay. |
| `test.ps1` | Run lint, strict type checking and unit/integration/security tests; stop at the first failed command. |
| `test.ps1 -Browser` | Also run the configured real browser suite. Install its browsers separately. |
| `backup.ps1` | Check committed history, create a private Git bundle outside the repository, then verify recovery refs. |
| `backup.ps1 -DestinationDirectory <path>` | Use a selected external backup directory; internal/symlinked-internal destinations are rejected. |
| `sync.ps1` | Fetch and fast-forward-push the current clean `feature/*` branch to the exact authorized repository, then verify the remote commit. |
| `clean.ps1` | Remove only `dist`, `coverage`, `playwright-report` and `test-results`, after absolute-path and reparse-point checks. |

Direct equivalents include `npm.cmd ci`, `npm.cmd run dev`, `npm.cmd run gateway`, `npm.cmd run check`, `npm.cmd run test:browser`, and `node scripts/dev.mjs`. Every native command's nonzero exit stops the PowerShell script. Helpers do not commit changes, force-push, merge a production branch, install a system policy, or modify a live Minecraft server.

## Browser checks

Install the browser executable used by the configured Playwright suite before the first run:

```powershell
npx.cmd playwright install chromium
.\scripts\windows\test.ps1 -Browser
```

Playwright requires network access for its initial browser download. A passing Chromium suite does not establish Safari/iOS, Firefox, controller, or live gameplay compatibility. See `TEST_RESULTS.md` for actual runs and `COMPATIBILITY.md` for unverified target-version requirements.

## Backups and synchronization

Before a backup or push, review the diff, run required checks, then make a local checkpoint commit. `sync.ps1` accepts only the authorized `Universal-Gaming/UGN-Webplay` origin and a current `feature/*` development branch. It refuses dirty working trees, detached HEAD, main/production pushes, and remote divergence. It fetches remote changes but never merges or rewrites history. Reconcile a changed remote explicitly, then rerun. GitHub CLI/credential-manager authentication is separate from the connected GitHub app; use legitimate Git authentication if terminal pushes need it.

Git bundles contain reachable committed refs and history, including deleted historical files. The helper checks all reachable history for sensitive filenames, common credential formats and excessive blob sizes, without printing contents. These checks are a useful guard, not a guarantee that arbitrary secrets can be recognized. Manually review the source before committing. A detected credential blocks sharing; rotate the credential and resolve the history under the owner's instructions rather than bypassing the guard.

The default backup directory is `UGN-WebPlay-backups` under the current Windows user's temporary directory. The destination is resolved and must remain outside the working copy. The helper creates a unique file exclusively, streams the bundle, syncs it, verifies it with Git, and removes a failed partial artifact. Only committed data is included. Private environment files, runtime session metadata, dependency directories, caches, and remote configuration are excluded; uncommitted work is not backed up. Preserve verified bundles in an owner-controlled durable location because Windows may clean temporary directories.

Recovery into a new, empty directory:

```powershell
git clone 'C:\path\to\verified-backup.bundle' 'C:\UGN\UGN-WebPlay-recovered'
git -C 'C:\UGN\UGN-WebPlay-recovered' remote set-url origin https://github.com/Universal-Gaming/UGN-Webplay.git
```

Recreate `.env` privately from its template and reinstall with `npm ci`. Do not restore reusable Microsoft credentials or active runtime sessions from backups.

Stop development processes before cleanup. Cleanup stays within the exact generated paths, refuses any symlink/junction it encounters, and leaves source, `.env`, `.runtime`, inspected upstream checkouts, dependencies, and external backups intact. It does not delete arbitrary paths supplied by a caller.
