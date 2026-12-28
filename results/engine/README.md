# Can another checkout produce the same engine?

**Yes, with the reference Windows toolchain.** Five clean builds produced exactly the same 2,474,124 bytes. Every run also compared the JavaScript bindings after removal of the default fetch paths and exchanged authenticated private messages between separate instances of the rebuilt and pinned modules.

| Input | Clean targets | Result |
| --- | ---: | --- |
| [Working checkout](reference.json) | 2 | Exact match |
| [Relocated copy on another drive, path containing spaces](relocated.json) | 2 | Exact match |
| [Fresh GitHub clone](fresh-clone.json) of [ac97257](https://github.com/6529-Collections/6529-p2p/commit/ac972576657f3fb6801cb1a8a1e3fab46cbc0de1) | 1 | Exact match |

```text
SHA-256  4f0209df1aa451cfb693b84c4f095340b39fbb69361595082c511b98008dd22e
```

## What changed

The first private test snapshot used a patched OpenMLS traits dependency outside the package directory. Two builds with fixed remap flags and different temporary directories gave hashes beginning `6a69dd8a1691` and `98882b3af57d`. Their byte counts matched. Identical file sizes and JS bindings did not imply an identical executable.

Moving the verified traits source under the package root kept its Cargo identity stable. The crate patch still changes the two draft suite identifiers. The build still uses the locked dependencies, the same algorithms and the same WebAssembly target. The [procedure](../../specs/reproduction.md#check-the-webassembly-engine) now rejects any byte difference by default.

## Controls

* Replacing the expected binary in an isolated copy with the [first snapshot's engine](https://github.com/6529-Collections/6529-p2p/blob/98bd99ebbb0eb25cb34b364bb4e7840247a064cf/src/engine.wasm) made the checker exit with status 1 before running the candidate or writing a success receipt. The old SHA-256 was `dfe82fadb4691d6540691cad684cfa366d378f5934d58c9c25fb3629513ce9fe`.
* In a separate compatibility test, the earlier engine and its replacement each created a group and joined the other's group. Both sent and verified messages. The test rejected stale epochs and replays. Functional compatibility and byte identity are separate checks.
* The build receipts record the toolchain, lockfile digest, traits archive digest, output and times. Run `npm run test:evidence` to compare them to the checked-in bytes. Run `npm run test:engine` to repeat the build.

All five compilations used the same Windows host and compiler distribution. The relocated build used an independent package tree. Dependency archives were cached. These observations do not establish the same output from a Linux or macOS compiler host, or a security audit.
