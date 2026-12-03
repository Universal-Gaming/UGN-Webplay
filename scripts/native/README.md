# Native Java 26.2 data and wire verification

This workflow derives protocol facts from the actual official Java 26.2 runtime and tests the reviewed maintained native dataset. It does not rename 26.1 data or certify a complete live browser client.

Run from the project root, with Node.js and a Java 25 JDK available:

```powershell
node scripts/native/fetch-official.mjs --compare-base
node scripts/native/generate-reports.mjs --java 'C:\Program Files\Java\jdk-25.0.4.1\bin\java.exe'
node --import tsx --test packages/protocol/*.test.ts
```

Use the installed Java 25 path on your machine, or set `UGN_JAVA25_HOME`. Default Java on PATH may point to an older runtime. `--fixtures-only` regenerates wire fixtures using the existing extracted jars and reports. Neither command starts a Minecraft server, creates a world, changes UGN infrastructure or authenticates an account.

The fetcher accepts only the fixed official release identifiers 26.1/26.2 and approved Mojang distribution hosts. It verifies manifest metadata SHA-1, server jar size/SHA-1, and records SHA-256. Jars and extracted libraries remain in ignored `.cache/native/official`; they are not application assets. The report runner verifies the exact reviewed jar digests again before executing the official data generator with its reports entry point.

`packages/protocol/data/java26.2.json` contains factual packet/registry IDs, block state ranges, counts and source hashes. It contains no textures, sounds, models, Minecraft classes or game binary. `RegistryFixture.java`, `LoginFixture.java` and `InteractionFixture.java` are original fixture harnesses using public official serialization APIs. Captured bytes cover native block/fluid counters, single/indirect/direct palettes, attributes, attack/interact, username/profile UUID, encryption request flags and login-success session UUID. The synthetic RSA key is public only; no corresponding private key, Microsoft token or usable account credential is saved.

The maintained full native data package reviewed here is `minecraft-data` `3.111.0+complexity.26.2.5` from the immutable Complexity-ML release recorded in `upstream.lock.json`. After installation into an isolated workspace client checkout, apply:

```powershell
node scripts/native/patch-data.mjs '<installed minecraft-data package directory>'
```

This verifies all native block/item/entity/particle IDs and every block state range/default against official facts. It rejects incomplete datasets, older version labels, unexplained ID changes and unknown packet schema shapes. It corrects the reviewed one-based sound table and obsolete attribute mapper, is safe to rerun, and does not change other game versions. Packet code must receive canonical `minecraft:` attribute names because the native physics stack uses those resource names.

Actual world rendering, complete packet support, online identity binding, custom UGN resource-pack application and live gameplay remain independent acceptance requirements. The tests prove the stated native layouts and data corrections; they do not manufacture a successful server join.

The official `ResourcePackFixture.java` harness also records version.json's native resource format88.0 and each UUID-bound `ServerboundResourcePackPacket.STREAM_CODEC` result. These factual fixtures contain no pack assets. `patch-resource-pack.mjs` installs the UGN client controller and validated in-memory filesystem mount while retaining upstream's public module exports. `patch-resource-renderer.mjs` targets only renderer0.1.156 and adds a serialized, awaited main/off-thread texture-reload acknowledgement. The controller uses the shared SHA1/archive worker/ordered-stack validator and a parent-mediated, lease-bound pack request; it never directly fetches a server-selected URL. `LOADED` is sent only after the actual renderer and GUI reload resolve. Approved hosts default to empty; rejection, unsupported formats and failed rendering never report success.
