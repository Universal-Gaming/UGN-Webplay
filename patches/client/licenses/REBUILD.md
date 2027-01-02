# LGPL libraries, source and rebuilding

This browser client combines application code with the five libraries listed in [source-lock.json](source-lock.json): `@zenfs/core` 2.9.0, `@zenfs/archives` 1.5.0, `@zenfs/streams` 1.0.2, `utilium` 3.13.0 and `memium` 1.1.2. Their code and use are covered by **LGPL-3.0-or-later**. The application is not described as entirely MIT licensed. The complete third-party notices and copies of the GNU GPL v3 and LGPL v3 accompany this client.

The client permits modification of these library portions and reverse engineering to debug those modifications. No UGN application term adds a restriction on those activities. This notice does not grant rights to Minecraft assets or UGN branding; neither is needed to compile or replace the filesystem libraries. See [LGPL v3 section 4](https://www.gnu.org/licenses/lgpl-3.0.html#section4) for the combined-work terms.

The accompanying canonical texts come from the official SPDX license-list-data repository at immutable revision `cc4fe1ac462bd3ad3c81a07234baf7d9541ee871`:

- [GPL-3.0.txt](GPL-3.0.txt), [original source](https://raw.githubusercontent.com/spdx/license-list-data/cc4fe1ac462bd3ad3c81a07234baf7d9541ee871/text/GPL-3.0-or-later.txt), SHA256 `fb981668c18a279e285fc4d83fba1e836cc84dd4daa73c9697d3cfd2d8aca6e0`.
- [LGPL-3.0.txt](LGPL-3.0.txt), [original source](https://raw.githubusercontent.com/spdx/license-list-data/cc4fe1ac462bd3ad3c81a07234baf7d9541ee871/text/LGPL-3.0-or-later.txt), SHA256 `996af0513df21f7496288951c41428a03c174e9e4a9d63665c57d670f845ccb1`. This SPDX text also includes the incorporated GPL terms.

## Exact corresponding source

The `sources/` directory contains the original preferred-source archives named in the lock. Each immutable GitHub revision matches the published package version's npm `gitHead`; every installed `dist/*.js` file has its corresponding `src/*.ts` file in that archive. The archives retain the original TypeScript, copyright notices, `LICENSE.md`, `tsconfig.json`, `package.json` and `package-lock.json`. These are source archives, not copies of the compiled-only npm packages.

| Library | Preferred TypeScript files | Upstream build script |
| --- | ---: | --- |
| `@zenfs/core` 2.9.0 | 63 | `tsc --build` |
| `@zenfs/archives` 1.5.0 | 17 | `tsc -p tsconfig.json` |
| `@zenfs/streams` 1.0.2 | 24 | `tsc --build` |
| `utilium` 3.13.0 | 25 | `tsc -b` |
| `memium` 1.1.2 | 16 | `tsc --build` |

The SHA256 in the lock covers the exact accompanying archive bytes. The release's `application-source.json` identifies the corresponding UGN application revision and source location. Its complete source includes `patches/client/`, `scripts/client/`, `scripts/native/`, the frozen dependency locks, and the bundler configuration. Obtain that revision of [Universal-Gaming/UGN-Webplay](https://github.com/Universal-Gaming/UGN-Webplay), rather than a possibly newer default branch. The upstream Minecraft client revision alone does not identify the UGN application changes. Uncommitted local development builds are not clean release snapshots.

## Build a replacement library

Use Node.js 24–26, npm, Git and `tar`. Java and a Minecraft server are not required for this replacement workflow. Commands below are PowerShell examples; run them from the UGN repository root unless a different location is shown. No Docker, WSL, Microsoft credentials, production signing key or game asset archive is needed to compile the code.

1. Install the corresponding application's frozen dependencies and build the original client once:

   ```powershell
   npm.cmd ci
   node scripts/client/build.mjs --install
   ```

   This uses the pinned upstream checkout, `pnpm@10.32.1`, frozen client lock and verified native package archives. Downloads require network access; package lifecycle scripts are disabled during the client installation.

2. Verify and extract the chosen accompanying library archive into a separate directory. For example, after placing the distributed `licenses/sources/` files in `.cache/lgpl-sources/`:

   ```powershell
   Get-FileHash .cache/lgpl-sources/zenfs-core-2.9.0-source.tar.gz -Algorithm SHA256
   New-Item -ItemType Directory -Force .cache/lgpl-edits | Out-Null
   tar -xf .cache/lgpl-sources/zenfs-core-2.9.0-source.tar.gz -C .cache/lgpl-edits
   Push-Location .cache/lgpl-edits/core-2cbc7afb999ef2b8f332277e461ea56d13f9da6a
   npm.cmd ci --ignore-scripts
   ```

   Compare the displayed hash with `source-lock.json` before extraction. Each other archive extracts to `<repository-name>-<revision>/`, using the revision in the lock. Each has its own package lock and build configuration. Preserve its original license and copyright notices.

3. Edit the preferred TypeScript under `src/`, then invoke that library's actual build script:

   ```powershell
   npm.cmd run build
   Pop-Location
   ```

   The script compiles to `dist/`. Retaining the public API makes replacement straightforward; incompatible API changes may also require corresponding application edits. If changing several LGPL libraries, build each source tree and use the intended compatible dependency versions.

4. Copy your built replacement into the corresponding installed package's `dist/` directory in the isolated client checkout. For example:

   ```powershell
   Copy-Item .cache/lgpl-edits/core-2cbc7afb999ef2b8f332277e461ea56d13f9da6a/dist/* .cache/native/runtime/client/node_modules/@zenfs/core/dist/ -Recurse -Force
   ```

   For another library, replace both source and installed package paths with that library's paths. This deliberately replaces library code only in the local generated installation. For application changes, edit the tracked UGN patch or build configuration rather than a generated `ugn/` file, which preparation recreates.

## Recombine the client

Run the builder **without `--install`**, so your edited local library distribution is retained:

```powershell
node scripts/client/build.mjs
```

The bundler reads those installed library files and produces a new `dist/client/`. This is the same code/build route used for the distributed client, rather than an assertion that a minified bundle is independently editable. No signature check, secret key or account authorization prevents recompilation. Account ownership is still required to use the Minecraft network and official assets at runtime.

If you intentionally change dependency declarations or use a local package/alias instead of copying the replacement `dist/`, update the corresponding application configuration and client lock. `node scripts/client/seal-lock.mjs` restores only the five reviewed native archive integrity records if pnpm omitted them; it does not restore or prohibit modified LGPL library code. Then build without `--install` again. Running `--install` later may overwrite a modified generated installation.

For a development preview, `node scripts/client/copy.mjs --dev` copies the verified generated runtime to the web development directory. A modified build's generated artifact hashes describe that modified build. When redistributing modifications, include their corresponding preferred source, changes, applicable licenses/notices and matching application/build material; the original unmodified source lock does not describe your new library changes.
