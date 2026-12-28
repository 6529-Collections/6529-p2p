# Source provenance and distribution review

This private review snapshot contains experimental source and a pinned test engine. No repository-wide license has been selected. Keep upstream notices intact. Check redistribution rights, attribution and the compiled dependency inventory before any public release.

| Component | Source and review boundary |
| --- | --- |
| MLS device | Adapted from the 6529 frontend native MLS work at `7f02e48d07efff90d30982bbfd704ef2374e121f` with the experimental device profile. The crate retains its [MIT declaration](native/mls-wasm/Cargo.toml). |
| WebAssembly | [Locked Rust dependencies](native/mls-wasm/Cargo.lock), OpenMLS 0.9.1, a temporary traits patch and wasm-bindgen 0.2.129. The [rebuild check](specs/reproduction.md#check-the-webassembly-engine) checks byte equality on the reference toolchain. |
| JS dependencies | [npm lockfile](package-lock.json). See the upstream notices for [post-quantum](notices/post-quantum.txt), [hashes](notices/hashes.txt) and [curves](notices/curves.txt). esbuild, Playwright and Prettier are development dependencies. |
| AI mailbox | Local test example for the separate 6529 AI transport. The AI project, binaries and operational configuration are excluded. |
| Desktop | A standalone source patch for the public Desktop host. No release assets, signing material or test visibility controls are included. |
| Experiments | Adapted from the internal Wave lab. The installed run records are projections of retained private observations. The lab history, cloud scripts, real user data and machine images are excluded. |

Before distributing the WebAssembly or a bundled demo, verify the exact object provenance, satisfy the notice requirements of all linked components and review the experimental cryptographic profile. The project is configured to prevent accidental npm publication.
