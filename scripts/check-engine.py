"""Compare the included test engine with a fresh, locked build in a temporary directory."""
import argparse
from datetime import datetime, timezone
import hashlib
import io
import json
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
args.add_argument("--exact", action="store_true", help="Accepted for compatibility. Byte equality is mandatory.")
args.add_argument("--report", type=Path, help="Write a new JSON receipt after all checks pass")
args.add_argument("--repeat", type=int, choices=range(1, 6), default=1,
                  help="Number of clean builds in independent directories")
options = args.parse_args()
if options.report and options.report.exists():
    raise SystemExit("Report already exists")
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

def digest(value):
    return hashlib.sha256(value).hexdigest()


def build(base):
    started = datetime.now(timezone.utc)
    crate = base / "native/mls-wasm"
    shutil.copytree(root / "native/mls-wasm", crate, ignore=shutil.ignore_patterns("target", package))
    with tarfile.open(fileobj=io.BytesIO(data)) as archive_file:
        # A path dependency outside the package root includes the temporary
        # absolute location in Cargo's package identity. Keep it relative.
        archive_file.extractall(crate, filter="data")
    # The lab assigns its draft suite identifier before MLS transcript binding.
    types = crate / package / "src/types.rs"
    original = types.read_bytes().replace(b"\r\n", b"\n")
    if original.count(b"0x0052") != 2:
        raise SystemExit("Unexpected suite definitions")
    types.write_bytes(original.replace(b"0x0052", b"0x0020"))
    env = dict(os.environ, RAYON_NUM_THREADS="1")
    env["CARGO_TARGET_DIR"] = str(base / "target")
    env.pop("RUSTFLAGS", None)
    env["CARGO_ENCODED_RUSTFLAGS"] = "\x1f".join(
        f"--remap-path-prefix={p}={alias}"
        for p, alias in [(Path.home(), "/home"), (home, "/cargo")]
    )
    def run(*cmd):
        return subprocess.check_output(cmd, cwd=crate, env=env, stdin=subprocess.DEVNULL)
    rust = run("rustc", "-vV").decode().splitlines()
    fields = dict(line.split(": ", 1) for line in rust if ": " in line)
    if fields["release"] != "1.96.0":
        raise SystemExit("Expected rustc 1.96.0")
    if run("wasm-bindgen", "--version").strip() != b"wasm-bindgen 0.2.129":
        raise SystemExit("Expected wasm-bindgen 0.2.129")
    run("cargo", "build", "--quiet", "--locked", "--release", "--lib", "-j", "4",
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
    if not same:
        raise SystemExit("WebAssembly byte match required")
    subprocess.run(["node", root / "tests/engine-cross.mjs", base / "mls_wasm_bg.wasm"],
                   cwd=root, check=True, stdin=subprocess.DEVNULL)
    return {
        "started": started.isoformat(timespec="milliseconds"),
        "finished": datetime.now(timezone.utc).isoformat(timespec="milliseconds"),
        "rustc": rust[0], "host": fields["host"], "llvm": fields["LLVM version"],
        "cargo": run("cargo", "-V").decode().strip(),
        "target": "wasm32-unknown-unknown", "wasmBindgen": "0.2.129",
        "traitsArchive": checksum, "lock": digest((crate / "Cargo.lock").read_bytes()),
        "engine": digest(wasm), "bytes": len(wasm),
        "normalizedBindings": digest(js.encode()),
        "crossBuildPassed": True,
    }


builds = []
for attempt in range(options.repeat):
    print("Clean build", attempt + 1, "of", options.repeat, flush=True)
    with tempfile.TemporaryDirectory(dir=root / "target", prefix="peer-engine-") as tmp:
        builds.append(build(Path(tmp)))
if options.report:
    with options.report.open("x", encoding="utf-8", newline="\n") as report:
        json.dump({"cleanBuilds": builds}, report, indent=2)
        report.write("\n")
