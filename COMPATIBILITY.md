# Compatibility evidence

Last checked: December 3, 2026. The requested native target is **Minecraft Java Edition 26.2**, protocol **776**, data version **4903**. The old spelling `1.26.2` is not the release identifier. [Mojang release notes](https://www.minecraft.net/en-us/article/minecraft-java-edition-26-2), [Prismarine version registry](https://github.com/PrismarineJS/minecraft-data/blob/master/data/pc/common/protocolVersions.json).

**Browser gameplay is not release ready.** No target-version gameplay, online-mode login, or UGN resource-pack rendering has been demonstrated. A successful homepage build does not satisfy these release gates.

## Live destination observation

One read-only server-list request on December 3, 2026 at 04:51 PST (12:51 UTC) returned:

| Field | Observed value |
| --- | --- |
| Destination | `play.universalgaming.us:25565` |
| DNS SRV | `play.universalgaming.us:25565`, priority 5, weight 0 |
| SRV redirect followed | No |
| Status-advertised version | `Velocity 1.7.2-26.3` |
| Status-advertised protocol | 777 |
| Players in this observation | 0 of 420 |
| Response time, including TCP establishment | 262 ms |

This is a point-in-time proxy advertisement. It does **not** establish the native Universal SMP backend version, allowed login protocols, current availability, or actual gameplay compatibility. The website must obtain current information from its configured gateway rather than displaying this observation as live data. Recheck with `node scripts/probe-server.mjs`; this makes one bounded status connection, checks public destination addresses, and does not log in or follow arbitrary SRV targets.

## Actual upstream inspection

The pinned client source is `zardoy/minecraft-web-client` at `9f11bcac972b55dcc52c7e664aa03c1a9cee7324` (December 1, 2026). The historical requested revision `30e61a62e9dd6a2242209275e2becaae20d5b5ba` was also inspected. Both pin `minecraft-data` 3.117.0 through their package-manager override. The newer inspected revision uses `minecraft-renderer` 0.1.156; the historical revision uses 0.1.149.

| Component | Evidence | Result for native 26.2 |
| --- | --- | --- |
| Client version selection | `src/supportedVersions.mjs` recognizes year-based releases and starts with the protocol version list | Version selection alone does not establish native support |
| Pinned `minecraft-data` 3.117.0 | The verified npm tarball lists 26.2/776 in `protocolVersions.json`, but `dataPaths.pc['26.2']` and `['26.3']` are absent | No complete 26.2 packet codec or registry dataset |
| Newest inspected `minecraft-data` 3.119.0 | Its published tarball also has no 26.2 or 26.3 `dataPaths.pc` entry; newest full dataset is 26.1 | Updating this package alone does not resolve the gap |
| Pinned `minecraft-protocol` | Git revision `dacf62ef40cc559429537a303ac246ee9cede175`, `src/version.js` declares releases only through 26.1 | 26.2 not declared supported |
| Renderer 0.1.156 | Source contains item/text display, custom model data, resource management, WebGL2, and worker code; its mesher test explicitly notes that version listings can run ahead of 26.2/26.3 data | Rendering/gameplay on 26.2 remains unverified |
| Transport | Net-browserify resolves to exact revision `18e867b7befe124a227dde33eeb197718f01222c` in the upstream lock | Raw browser forwarding does not itself provide authenticated identity binding |
| Upstream authentication | The inspected client passes token caches through its selected proxy and can return refreshed caches to browser state | Must replace with the UGN privacy/session boundary before use |
| Upstream resource-pack flow | `src/resourcePack.ts` exposes “Pretend Installed”, has an unused hash TODO, accumulates downloaded chunks, and calls the upstream accept path before verified application | Must replace before required packs may authorize gameplay |
| UGN resource pack | No authorized URL/file or host allowlist supplied | Format, Nexo features, size, CORS, and renderer fidelity cannot be verified |

The required missing dataset covers protocol serialization, block states/collisions, items/data components, entities/metadata, biomes, and recipes for the native target. Registry and packet fixtures must agree with the confirmed backend version. Chunk, world, inventory, encryption/session-join, configuration-state, resource-pack stack/status, and signed-chat behavior need integration and browser verification after these datasets exist. No fallback to 26.1 or ViaVersion is approved as native 26.2 support.

## Required feature verification

| Feature | Current evidence | Remaining verification |
| --- | --- | --- |
| Java release identifier | Official 26.2 release and protocol registry verified | Confirm actual UGN backend configuration |
| Minecraft ownership/profile | Gateway implementation can be tested against controlled service fixtures | Approved Microsoft application and owner-driven legitimate sign-in |
| Online-mode player identity | No real browser-to-server gameplay admission verified | Bind UUID/name/session join to the authenticated account; adversarial and live acceptance tests |
| Pack ZIP/hash safety | Separate UGN pack pipeline is developed independently | Apply validated assets to the actual renderer before acknowledging successful load |
| Custom items/models | Upstream source contains model handling | Actual authorized Nexo pack examples and target-version rendering tests |
| Furniture/display entities | Some upstream entity handlers exist | Confirm server's vanilla representation and test it in world |
| Fonts/custom GUI | Upstream pack texture replacement exists | Real bitmap providers, private-use glyphs, inventory/menu screenshots |
| Armor/equipment | Upstream equipment code exists | Actual target-version equipment definitions and UGN models |
| Audio/animation/emissive/entity extensions | No UGN pack inspected | Verify required features individually; no blanket compatibility promise |
| Desktop/mobile/controller gameplay | No actual target-version gameplay session | Real browsers/devices, input, memory, sustained frame timing |

## Release rule

Keep gameplay admission closed until native target codecs/registries, online-mode identity binding, asset permissions, actual pack application, and live acceptance pass. `upstream.lock.json` records the current unverified release gates; changing a boolean is not evidence. `node scripts/audit-upstream.mjs` inspects the integrity-verified pinned data tarball and **exits with failure** while required native data or release gates are missing.

Reproducible source and data inspection commands are documented in [docs/upstream.md](docs/upstream.md). No upstream runtime dependencies or Minecraft assets are included in the deployed homepage by this inspection work.
