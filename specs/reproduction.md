# Reproducing the experiments

Start with [the local suite](../README.md#run-the-checks). The default checks use synthetic participants, independent browser processes and a temporary in-memory mailbox. They require no 6529 user, wallet, deployed service or cloud credentials. The application signature tests use Node's OpenSSL support for ML-DSA and SLH-DSA. Use the stated Node version with these algorithms enabled.

## Run the optional AI peers

Use an authorized checkout of `6529-Collections/6529-ai` at `dbc9894d79b2a70d655b3c5abf2329dd78173eb0`. The external networking library and its build environment are separate dependencies.

1. In a disposable copy, put [wave_mail.rs](../ai/wave_mail.rs) at `crates/ai-net/examples/wave_mail.rs`. Its LF SHA-256 is `e524e7a3f44f8180d7488e858ccba779ed09e6e71b2deb06959655739279facb`.
2. From that checkout, run `cargo +1.96.0 build --locked -p ai-net --example wave_mail`.
3. From this repository, run `node tests/restart.cjs /absolute/path/to/target/debug/examples/wave_mail`, adding `.exe` on Windows.

[The adapter](../ai/pair.cjs) starts two processes with separate scratch folders. It exchanges peer IDs and uses a local transport. The same browser test must recover a missing response, retain the outbox, reject duplicate application delivery and rediscover the peer. This exercises the Rust mailbox on loopback. It does not replicate two internet connections.

## Check the WebAssembly engine

The demo checks the exact installed-test SHA-256 of [engine.wasm](../src/engine.wasm) before bundling it.

```text
4f0209df1aa451cfb693b84c4f095340b39fbb69361595082c511b98008dd22e
```

Use Python 3.12+, Node 24.16+, rustup with Rust 1.96.0, the `wasm32-unknown-unknown` target, and `wasm-bindgen-cli` 0.2.129. After installing npm dependencies, run the following commands from the root.

```sh
rustup target add --toolchain 1.96.0 wasm32-unknown-unknown
cargo +1.96.0 install --locked wasm-bindgen-cli --version 0.2.129
python -I scripts/check-engine.py --repeat 2
```

[The checker](../scripts/check-engine.py) builds in a temporary directory. It verifies the archived OpenMLS traits 0.6.0 checksum, changes both experimental suite identifiers from `0x0052` to `0x0020` in that copy and builds against the lockfile. Running Cargo on the bare source directory skips this preparation and will fail to resolve the local patch. The checker removes the generated default URL and fetch paths to require caller-supplied bytes. It checks the normalized JS bindings, requires exact bytes and then runs [cross-build tests](../tests/engine-cross.mjs) in both creator directions. The bundled engine stays untouched. Each repetition uses a new directory and a separate Cargo target, sharing only the dependency cache and toolchain.

* `--offline` uses cached crates. Provision the toolchain and target first.
* `--repeat 2` runs two clean builds. The default is one. All runs enforce byte identity, including when using the older `--exact` option.
* `--report target/rebuild.json` saves a new receipt only after all checks pass. Use a different filename for each run.

### Why the old builds differed

The patched traits crate used to live **outside** the MLS package root. Moving it between temporary directories changed the Cargo identity of that path dependency. In the two original builds, 123 of 128 compiled library filenames matched. Only the traits crate and its four OpenMLS dependents differed. Removing the variable path from the compiler flags alone still produced two different binaries.

The checker now unpacks the verified archive inside the temporary package. The manifest refers to it as `./openmls_traits-0.6.0`. Compiler path remaps cover the home and registry directories without including the randomized build location. The JS bindings and binary are checked independently. No generated Wasm sections are dropped or reordered to manufacture equality.

See the [five rebuild receipts and the mismatch control](../results/engine/README.md).

The reference build host is `x86_64-pc-windows-msvc` with Rust 1.96.0 and LLVM 22.1.2. The browser target is `wasm32-unknown-unknown`. The same binary runs on Linux Web and Windows Desktop. Recompiling on another host operating system is a separate claim. The first five installed rounds remain evidence for the earlier engine at commit `98bd99ebbb0eb25cb34b364bb4e7840247a064cf`.

## Review the Desktop change

[desktop-port.patch](../desktop/desktop-port.patch) targets `src-tauri/src/web_server/origin.rs` at blob `41a37a8db5489af0f3aeaee0f702882aa90a9cf8` in `6529-Collections/6529-desktop` commit `eb97a4d80ade6c393c48158a103902ca909c76ea`. From a clean copy at that revision, run `git apply --check /absolute/path/to/desktop/desktop-port.patch`. This checks applicability without installing or changing Desktop. Do not replace a profile's pinned origin to force startup.

## Repeating an installed-client run

The original lab controllers and packaged clients are excluded. This is the procedure for an independent implementation.

1. Start with fresh profiles on separate Windows WebView2 and Linux Chromium machines. Use isolated test identities and two opt-in AI peers. Keep the same profiles through restarts in a round. Supply pairing and pins out of band.
2. For each mode and each sender, exercise an unavailable mailbox, sender restart and repeated deposit. Stop both apps and both peers for one long outage per mode. Use 125, 185, 245, 365 and 605 seconds in successive rounds. Verify the same item and signed receipt after restart.
3. Interrupt receipt handling around writes and removals. Confirm the recipient advances exactly once. Test a saved-boundary worker exit and a page closing during evaluation. A failed driver command must return failure without implicit replay.
4. Rediscover the known device through its peer. Shut down both mailbox workers and verify a direct UDP route at each endpoint. Hide both applications for at least 35 seconds while exchanging and saving probes. Record every latency, including stalls.
5. Let a third participant forward a message and help repair a lost edge. Compare group tips, disconnect that participant and check 30 more messages. Alternate the group mode starting with private.
6. Retain all failures separately. Record versioned, redacted observations and counts, then check them against the [auditor](../scripts/audit.mjs). Avoid retaining payloads, profiles, invitations or transport addresses in shared logs.
