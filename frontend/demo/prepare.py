"""Collects everything the static demo needs in demo/public/engine.

Usage: python demo/prepare.py   (needs the backend installed or on PYTHONPATH)

All files are served by the demo itself, so it makes no third-party requests.
"""

import hashlib
import json
import shutil
import urllib.request
import zipfile
from pathlib import Path

from airflowfactory.catalog import ACTIVITY_TYPES

FRONTEND = Path(__file__).resolve().parent.parent
BACKEND = FRONTEND.parent / "backend" / "airflowfactory"
PYODIDE = FRONTEND / "node_modules" / "pyodide"
TARGET = FRONTEND / "demo" / "public" / "engine"
PACKAGES = ["pydantic", "tzdata", "python-dateutil"]
CRONITER = "croniter-7.0.0-py3-none-any.whl"


def download(url: str, sha256: str) -> None:
    path = TARGET / url.rsplit("/", 1)[1]
    with urllib.request.urlopen(url, timeout=60) as response:
        data = response.read()
    if hashlib.sha256(data).hexdigest() != sha256:
        raise SystemExit(f"Checksum mismatch: {url}")
    path.write_bytes(data)


def main() -> None:
    shutil.rmtree(TARGET, ignore_errors=True)
    TARGET.mkdir(parents=True)
    for name in ("pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip",
                 "pyodide-lock.json"):
        shutil.copy(PYODIDE / name, TARGET)

    lock = json.loads((PYODIDE / "pyodide-lock.json").read_text())["packages"]
    version = json.loads((PYODIDE / "package.json").read_text())["version"]
    todo, wanted = list(PACKAGES), {}
    while todo:
        package = lock[todo.pop().lower().replace("_", "-")]
        if package["name"] not in wanted:
            wanted[package["name"]] = package
            todo += package["depends"]
    for package in wanted.values():
        download(f"https://cdn.jsdelivr.net/pyodide/v{version}/full/{package['file_name']}",
                 package["sha256"])

    with urllib.request.urlopen("https://pypi.org/pypi/croniter/7.0.0/json", timeout=60) as reply:
        release = next(u for u in json.load(reply)["urls"] if u["filename"] == CRONITER)
    download(release["url"], release["digests"]["sha256"])

    wheels = [p["file_name"] for p in wanted.values()] + [CRONITER]
    (TARGET / "manifest.json").write_text(json.dumps({"wheels": wheels}))
    (TARGET / "catalog.json").write_text(
        json.dumps([a.public() for a in ACTIVITY_TYPES.values()], ensure_ascii=False),
        encoding="utf-8",
    )
    with zipfile.ZipFile(TARGET / "airflowfactory.zip", "w", zipfile.ZIP_DEFLATED) as archive:
        for path in sorted(BACKEND.glob("*.py")):
            archive.write(path, f"airflowfactory/{path.name}")


main()
