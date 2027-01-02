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

The audit verifies the stock npm archive's SHA-512 integrity before reading its data indexes. It exits **1** for that baseline's missing native26.2 dataset and remaining release gates. It describes the stock release, independently of the maintained native fork now integrated into UGN. This is not a successful live release check. The script does not download packages automatically. To inspect the newest reviewed stock package:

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

## UGN integration and remaining acceptance

UGN builds a dedicated patched client. Deploying the unmodified upstream build would violate its fixed-destination and credential boundary. The integration now:

1. Targets the owner's specified26.2 backend using reviewed maintained native forks and official registry/chunk/attribute/interaction/login/pack fixtures. The proxy's26.3 advertisement alone remains insufficient evidence of a live native join.
2. Removes public server/offline launch routes, arbitrary proxy/host selection, persisted connection credentials and premature pack acceptance.
3. Uses a source/nonce/origin-bound authenticated parent handoff, fresh single-use ticket, premium identity checks and gateway-only official session join before forwarding encrypted UGN gameplay.
4. Applies actual server pack offers through the host-approved, lease-bound gateway and worker/hash/stack validator; successful native pack acknowledgement awaits actual renderer reload. The original browser fixture exercises this path; actual UGN/Nexo assets remain unprovided.
5. Excludes game jars/textures/sounds/models from the distributable. The browser retrieves and verifies the exact official client jar at runtime, then derives assets in memory. This does not authorize redistribution of commercial UGN assets.
6. Reproduces a frozen isolated native dependency build with exact archive hashes and records notices from actual bundled modules. See `scripts/client/source-lock.json`, `scripts/client/pnpm-lock.yaml` and the generated `client/licenses/` output. Native dependency audit findings are separate from the root application's audit.

Run `npm run client:build` to build this runtime; `npm run client:dev` installs the verified output for local development. Full live account sign-in, UGN world/Nexo rendering and sustained gameplay acceptance still require the actual deployment/configuration inputs. See [compatibility evidence](../COMPATIBILITY.md) and [test results](../TEST_RESULTS.md).

## Primary sources

- [Client source, reviewed revision](https://github.com/zardoy/minecraft-web-client/tree/9f11bcac972b55dcc52c7e664aa03c1a9cee7324).
- [Historical client revision](https://github.com/zardoy/minecraft-web-client/tree/30e61a62e9dd6a2242209275e2becaae20d5b5ba).
- [Upstream MIT license](https://github.com/zardoy/minecraft-web-client/blob/9f11bcac972b55dcc52c7e664aa03c1a9cee7324/LICENSE), copyright 2020 PrismarineJS; preserve its full notice if source is distributed.
- [Pinned browser transport MIT license](https://github.com/zardoy/prismarinejs-net-browserify/blob/18e867b7befe124a227dde33eeb197718f01222c/LICENSE), copyright 2014 emersion; independently checked in the pinned source.
- [Pinned protocol's declared versions](https://github.com/PrismarineJS/node-minecraft-protocol/blob/dacf62ef40cc559429537a303ac246ee9cede175/src/version.js).
- [Current data index](https://github.com/PrismarineJS/minecraft-data/blob/master/data/dataPaths.json) and [protocol version list](https://github.com/PrismarineJS/minecraft-data/blob/master/data/pc/common/protocolVersions.json).
- [Published pinned data metadata](https://registry.npmjs.org/minecraft-data/3.117.0), [newest inspected data metadata](https://registry.npmjs.org/minecraft-data/3.119.0), and [renderer metadata](https://registry.npmjs.org/minecraft-renderer/0.1.156).
- [Official Java 26.2 release notes](https://www.minecraft.net/en-us/article/minecraft-java-edition-26-2).
