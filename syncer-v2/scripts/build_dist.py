#!/usr/bin/env python3
"""构建 AstroBox V2 插件并打包成 .abp（zip 根目录包含 manifest.json / entry wasm / icon）。"""
import json
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"
OUT_NAME = "md-reader-syncer-v2.abp"
CRATE_WASM = "md_reader_syncer.wasm"


def main():
    manifest = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
    entry = manifest["entry"]

    result = subprocess.run(["cargo", "build", "--release"], cwd=ROOT)
    if result.returncode != 0:
        sys.exit(result.returncode)

    wasm = ROOT / "target" / "wasm32-wasip2" / "release" / CRATE_WASM
    if not wasm.exists():
        candidates = sorted(
            (ROOT / "target").rglob(CRATE_WASM),
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )
        if not candidates:
            sys.exit(f"wasm artifact not found: {CRATE_WASM}")
        wasm = candidates[0]

    if DIST.exists():
        shutil.rmtree(DIST)
    DIST.mkdir(parents=True)

    shutil.copy2(ROOT / "manifest.json", DIST / "manifest.json")
    shutil.copy2(wasm, DIST / entry)
    icon = manifest.get("icon")
    if icon:
        shutil.copy2(ROOT / icon, DIST / icon)
    for extra in manifest.get("additional_files") or []:
        src = ROOT / extra
        dest = DIST / extra
        if src.is_dir():
            shutil.copytree(src, dest, dirs_exist_ok=True)
        elif src.exists():
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dest)
        else:
            print(f"warning: additional file not found: {extra}")

    out = DIST / OUT_NAME
    with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for path in sorted(DIST.rglob("*")):
            if path.is_file() and path.resolve() != out.resolve():
                zf.write(path, path.relative_to(DIST))

    print(f"built {out} ({out.stat().st_size} bytes, wasm {wasm.stat().st_size} bytes)")

    ws_dist = ROOT.parent / "dist"
    if ws_dist.exists():
        shutil.copy2(out, ws_dist / OUT_NAME)
        print(f"copied to {ws_dist / OUT_NAME}")


if __name__ == "__main__":
    main()
