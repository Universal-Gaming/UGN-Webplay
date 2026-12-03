# Upstream source recovery and inspection

The authorized development repository is `Universal-Gaming/UGN-Webplay`. It began with README and MIT license at `2445632`. The unavailable historical `UGN-Master/UGN-WebPlay` checkpoint was not recovered or silently replaced with fabricated history.

`upstream.lock.json` records the exact source revision, reviewed dependency lock digest, relevant transport/protocol revisions, package integrity values, target protocol, and unverified release gates. It is separate from the application's npm lockfile because the upstream client has not passed the UGN gameplay release gates.

## Reproduce the inspection on Windows

Requirements: Node.js, Git, npm, and `tar` (included with current Windows development environments). Run from the repository root:

```powershell
node scripts/import-upstream.mjs
New-Item -ItemType Directory -Force -Path .cache/upstream-audit | Out-Null
npm.cmd pack minecraft-data@3.117.0 --pack-destination .cache/upstream-audit --silent
node scripts/audit-upstream.mjs
```

The importer creates/reuses only `upstream/minecraft-web-client`, verifies its exact remote, refuses uncommitted changes and external symlinks, checks out the reviewed detached revision, and verifies the upstream pnpm lockfile SHA-256. It uses sparse checkout for code/license/configuration inspection and excludes the root asset directories. It does not delete an existing checkout or install/run upstream dependencies.

The audit verifies the npm archive's SHA-512 integrity before reading its data indexes. It exits **1** for the currently missing native 26.2 dataset and remaining release gates. This is the expected blocked compatibility result, not a successful release check. The script does not download packages automatically. To independently inspect the newest reviewed package:

```powershell
npm.cmd pack minecraft-data@3.119.0 --pack-destination .cache/upstream-audit --silent
tar -xOf .cache/upstream-audit/minecraft-data-3.119.0.tgz package/minecraft-data/data/dataPaths.json
```

Both reviewed packages lack a native 26.2 dataset; a version number in `protocolVersions.json` is insufficient. See [COMPATIBILITY.md](../COMPATIBILITY.md) for evidence and the actual read-only UGN status observation.

Test the bounded status parser and private/reserved-address rejection locally without contacting UGN:

```powershell
node --test scripts/probe-server.test.mjs
```

To make exactly one read-only UGN status connection:

```powershell
node scripts/probe-server.mjs
```

The status script never logs in, accepts no custom destination, does not follow SRV redirection, validates all resolved addresses, limits response bytes/time, and outputs only bounded version/count data. The reported response time includes TCP establishment and is not an isolated Minecraft ping measurement.

## Integrating the actual client

The source is a useful mature foundation, but deploying its unmodified build would violate the requested UGN behavior and security boundary. In particular:

1. Confirm the actual Universal SMP backend release with the owner. The Velocity proxy currently advertises a range through 26.3, which does not prove its backend version.
2. Add/review native target packet codecs and gameplay registries, then target-specific chunk/entity/item fixtures. Do not declare native compatibility by mapping 26.2 to 26.1 data.
3. Remove upstream public server lists, custom proxy/host fields, offline identities, token-cache persistence, and “Pretend Installed” pack behavior.
4. Replace the upstream auth/transport boundary with a UGN-only gateway that binds the verified premium identity to actual online-mode session join, rejects substituted account names/UUIDs, and keeps credentials in memory. A website cookie check followed by arbitrary TCP forwarding is insufficient.
5. Feed real server resource-pack offers into the UGN bounded validator/downloader/cache, apply all required assets to the renderer, then send the appropriate successful-load status for the verified target protocol. Required pack failure must terminate joining.
6. Resolve asset distribution rights. The upstream build imports `mc-assets` and copies entity textures into its output; an MIT code license or npm `license` field does not establish permission to redistribute Mojang textures or UGN commercial custom assets. Do not publish that output until authorized retrieval/distribution is established.
7. Reproduce a frozen upstream dependency install/build and run unit, browser, protocol, adversarial, and owner-authorized live gameplay tests. Record actual output/screenshots/performance. The current work does not claim this upstream build was run.

## Primary sources

- [Client source, reviewed revision](https://github.com/zardoy/minecraft-web-client/tree/9f11bcac972b55dcc52c7e664aa03c1a9cee7324).
- [Historical client revision](https://github.com/zardoy/minecraft-web-client/tree/30e61a62e9dd6a2242209275e2becaae20d5b5ba).
- [Upstream MIT license](https://github.com/zardoy/minecraft-web-client/blob/9f11bcac972b55dcc52c7e664aa03c1a9cee7324/LICENSE), copyright 2020 PrismarineJS; preserve its full notice if source is distributed.
- [Pinned browser transport MIT license](https://github.com/zardoy/prismarinejs-net-browserify/blob/18e867b7befe124a227dde33eeb197718f01222c/LICENSE), copyright 2014 emersion; independently checked in the pinned source.
- [Pinned protocol's declared versions](https://github.com/PrismarineJS/node-minecraft-protocol/blob/dacf62ef40cc559429537a303ac246ee9cede175/src/version.js).
- [Current data index](https://github.com/PrismarineJS/minecraft-data/blob/master/data/dataPaths.json) and [protocol version list](https://github.com/PrismarineJS/minecraft-data/blob/master/data/pc/common/protocolVersions.json).
- [Published pinned data metadata](https://registry.npmjs.org/minecraft-data/3.117.0), [newest inspected data metadata](https://registry.npmjs.org/minecraft-data/3.119.0), and [renderer metadata](https://registry.npmjs.org/minecraft-renderer/0.1.156).
- [Official Java 26.2 release notes](https://www.minecraft.net/en-us/article/minecraft-java-edition-26-2).
