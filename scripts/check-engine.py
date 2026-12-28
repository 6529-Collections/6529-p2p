"""Compare the included test engine with a fresh, locked build in a temporary directory."""
import argparse
import hashlib
import io
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile
from urllib.request import urlopen

root = Path(__file__).resolve().parents[1]
package = "openmls_traits-0.6.0"
checksum = "ac13edad8698eb1917cbc1dab99591fa1594d84320904fe3fc5121854f95831c"
args = argparse.ArgumentParser()
args.add_argument("--offline", action="store_true")
args.add_argument("--exact", action="store_true", help="Also require identical WebAssembly bytes")
options = args.parse_args()
offline = options.offline
home = Path(os.environ.get("CARGO_HOME", Path.home() / ".cargo"))
archive = next((home / "registry/cache").glob(f"*/{package}.crate"), None)
if archive:
    data = archive.read_bytes()
elif offline:
    raise SystemExit("Missing cached OpenMLS traits package")
else:
    with urlopen(f"https://static.crates.io/crates/openmls_traits/{package}.crate", timeout=30) as response:
        data = response.read(4*1024*1024)
if hashlib.sha256(data).hexdigest() != checksum:
    raise SystemExit("Unexpected OpenMLS traits package")

(root / "target").mkdir(exist_ok=True)
def build(base):
    crate = base / "native/mls-wasm"
    shutil.copytree(root / "native/mls-wasm", crate, ignore=shutil.ignore_patterns("target"))
    with tarfile.open(fileobj=io.BytesIO(data)) as archive_file:
        archive_file.extractall(base, filter="data")
    # The lab assigns its draft suite identifier before MLS transcript binding.
    types = base / package / "src/types.rs"
    original = types.read_bytes().replace(b"\r\n", b"\n")
    if original.count(b"0x0052") != 2:
        raise SystemExit("Unexpected suite definitions")
    types.write_bytes(original.replace(b"0x0052", b"0x0020"))
    env = dict(os.environ, RAYON_NUM_THREADS="1")
    env["CARGO_TARGET_DIR"] = str(base / "target")
    env["RUSTFLAGS"] = " ".join(f"--remap-path-prefix={p}={alias}" for p, alias in
                                [(Path.home(), "/home"), (home, "/cargo"), (base, "/isolated")])
    def run(*cmd):
        return subprocess.check_output(cmd, cwd=crate, env=env, stdin=subprocess.DEVNULL)
    if run("wasm-bindgen", "--version").strip() != b"wasm-bindgen 0.2.129":
        raise SystemExit("Expected wasm-bindgen 0.2.129")
    run("cargo", "build", "--locked", "--release", "--lib", "-j", "4",
        "--target", "wasm32-unknown-unknown", *(["--offline"] if offline else []))
    run("wasm-bindgen", "--target", "web", "--out-name", "mls_wasm", "--out-dir", base,
        base / "target/wasm32-unknown-unknown/release/mls_wasm.wasm")
    js = (base / "mls_wasm.js").read_text(encoding="utf-8")
    deny = "throw new Error('E2EE_WASM:BAD_INPUT: pass the verified wasm bytes to init');"
    js = js.replace("module_or_path = new URL('mls_wasm_bg.wasm', import.meta.url);", deny)
    js = js.replace("module_or_path = fetch(module_or_path);", deny)
    if js != (root / "src/glue.mjs").read_text(encoding="utf-8").split("\n", 2)[2]:
        raise SystemExit("Generated bindings differ")
    wasm = (base / "mls_wasm_bg.wasm").read_bytes()
    same = wasm == (root / "src/engine.wasm").read_bytes()
    print("Bindings match. Rebuilt SHA-256", hashlib.sha256(wasm).hexdigest(), flush=True)
    print("WebAssembly byte match", same, flush=True)
    subprocess.run(["node", root / "tests/engine-cross.mjs", base / "mls_wasm_bg.wasm"],
                   cwd=root, check=True, stdin=subprocess.DEVNULL)
    if options.exact and not same:
        raise SystemExit("WebAssembly byte match required")

with tempfile.TemporaryDirectory(dir=root / "target", prefix="peer-engine-") as tmp:
    build(Path(tmp))
