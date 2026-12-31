#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Assemble the pinned local QuickStart package inputs from built upstream sources."""

import argparse
import gzip
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import shutil
import tarfile


HERE = Path(__file__).resolve().parent
PACKAGE = "quickstart-binary-0.18.1"
BACKEND_SHA256 = "a35590a7013903333c91439855d617f8fcf149d778e1125cf745b5603c8b7eed"
ARCHIVE_SHA256 = "58f2bdb5b056cb60ebdd8a24b5de7b42741adc899f3f4dc3427966a644bfdb8b"
BUNDLE = "feed/luci-app-quickstart/htdocs/luci-static/quickstart/"


def read(path, expected):
    if not path.is_file() or path.resolve() != path:
        raise ValueError(f"Expected a regular file at {path}")
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != expected:
        raise ValueError(f"Unexpected SHA-256 for {path}")
    return data


def add(archive, name, data, mode):
    entry = tarfile.TarInfo(f"{PACKAGE}/{name}")
    entry.uname = entry.gname = "root"
    entry.mode = mode
    entry.size = len(data)
    archive.addfile(entry, io.BytesIO(data))


def assemble(binary, frontend, output):
    binary_data = read(binary, BACKEND_SHA256)
    assets = {}
    for line in (HERE / "frontend-assets.sha256").read_text().splitlines():
        digest, name = line.split("  ", 1)
        rel = PurePosixPath(name)
        if rel.is_absolute() or ".." in rel.parts or name in assets:
            raise ValueError(f"Invalid frontend asset {name}")
        assets[name] = read(frontend / name, digest)

    compressed = io.BytesIO()
    with gzip.GzipFile(filename="", fileobj=compressed, mode="wb", mtime=0) as zipped:
        with tarfile.open(mode="w", fileobj=zipped, format=tarfile.USTAR_FORMAT) as tar:
            add(tar, "MANIFEST", (HERE / "MANIFEST").read_bytes(), 0o644)
            add(tar, "quickstart.aarch64", binary_data, 0o755)
            for name, data in sorted(assets.items()):
                add(tar, f"web/luci-static/quickstart/{name}", data, 0o644)
    archive = compressed.getvalue()
    if hashlib.sha256(archive).hexdigest() != ARCHIVE_SHA256:
        raise ValueError("The generated QuickStart archive differs from the published build")

    mapping = json.loads((HERE / "apply-map.json").read_text())
    changes = {}
    for target, local in mapping["changes"].items():
        after = mapping["expected"][target][1]
        if local.startswith(BUNDLE):
            data = assets[local.removeprefix(BUNDLE)]
            if hashlib.sha256(data).hexdigest() != after:
                raise ValueError(f"Staging hash for {local} differs from the asset lock")
        else:
            data = read(HERE / local, after)
        changes[local] = data

    output.mkdir()
    for name in ["apply-map.json", "apply.sh"]:
        shutil.copy2(HERE / name, output / name)
    for name, content in {**changes, f"dl/{PACKAGE}.tar.gz": archive}.items():
        file = output / name
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_bytes(content)
    print(f"Verified {len(assets)} frontend assets and QuickStart archive {ARCHIVE_SHA256}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("quickstart_arm64", type=Path)
    parser.add_argument("frontend", type=Path, help="dist/luci-static/quickstart")
    parser.add_argument("output", type=Path, help="new folder for installation inputs")
    args = parser.parse_args()
    assemble(args.quickstart_arm64.resolve(), args.frontend.resolve(), args.output.resolve())
