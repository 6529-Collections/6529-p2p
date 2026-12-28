# Licenses and source provenance

The [Apache License, Version 2.0](LICENSE) applies to the project's original work except where a component carries its own terms. The [NOTICE](NOTICE) file identifies the main components. Preserve the applicable licenses and notices when redistributing this work.

## MLS device and WebAssembly

The [MLS device](native/mls-wasm/) derives from the [6529 frontend device](https://github.com/6529-Collections/6529seize-frontend/tree/7f02e48d07efff90d30982bbfd704ef2374e121f/native/mls-wasm) and retains its [MIT license](native/mls-wasm/LICENSE). This version supports the experimental group profile described in [Private messages](specs/private.md).

The [build procedure](scripts/check-engine.py) verifies the OpenMLS traits archive, assigns the draft suite identifier before the MLS transcript binds it, compiles the locked device and generates the browser bindings. The loader requires callers to supply verified bytes. The [reproduction guide](specs/reproduction.md) describes the toolchain and the digest check for [the engine](src/engine.wasm).

The [Rust package inventory](notices/rust-packages.json) identifies each third-party package that produced a Cargo artifact during the reference build. Cargo produced WebAssembly target artifacts for 127 dependencies. Of these, 22 also produced host artifacts, including `unicode-ident`. The remaining 18 dependencies produced only host artifacts. The inventory labels a package `wasm32` whenever Cargo emitted a target artifact for it. It includes source URLs, archive checksums, declared licenses and references to the [license texts](notices/rust-licenses.txt). The [Rust standard library notices](notices/rust-std.txt) come from the Rust 1.96.0 distribution. The inventory includes build tools and does not imply that every compiled function appears in the optimized binary.

The engine uses unmodified source from three packages under the [Mozilla Public License 2.0](notices/MPL-2.0.txt). The corresponding source archives are [hpke-rs 0.7.0](https://static.crates.io/crates/hpke-rs/hpke-rs-0.7.0.crate), [hpke-rs-crypto 0.7.0](https://static.crates.io/crates/hpke-rs-crypto/hpke-rs-crypto-0.7.0.crate) and [hpke-rs-rust-crypto 0.7.0](https://static.crates.io/crates/hpke-rs-rust-crypto/hpke-rs-rust-crypto-0.7.0.crate).

## Browser dependencies

The [npm lockfile](package-lock.json) pins the browser libraries and build tools. The browser bundle includes code from Noble [curves](notices/curves.txt), [hashes](notices/hashes.txt) and [post-quantum](notices/post-quantum.txt). Include these notices and the engine notices when distributing a built demo. Playwright, esbuild and Prettier are development tools.

## Integration examples and results

The [AI mailbox example](ai/wave_mail.rs) uses a separate 6529 AI transport. The [Desktop patch](desktop/desktop-port.patch) concerns the public Desktop host. This repository excludes both applications' release binaries and operational configuration.

The network experiments use disposable identities. Published records omit participant addresses, private profiles, message bodies and control endpoints. The [testing history](results/history.md) distinguishes the experiments with retained observations from those for which only aggregate results are available.
