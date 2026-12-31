#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-only
# Stage the local QuickStart candidate in a prepared sysupgrade build tree.
set -euo pipefail
if [[ $# != 1 ]]; then
    printf 'Usage: %s <prepared G7615V2 sysupgrade build tree>\n' "$0" >&2
    exit 2
fi

candidate_dir="$(cd -- "$(dirname -- "$0")" && pwd -P)"
exec python3 -B - "$1" "$candidate_dir" <<'QUICKSTART_STAGE_PY'
from pathlib import Path, PurePosixPath
import hashlib
import json
import os
import stat
import sys
import tempfile


def check(condition, message):
    if not condition:
        raise SystemExit(message)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def confined(root, name):
    rel = PurePosixPath(name)
    check(not rel.is_absolute() and ".." not in rel.parts, f"Invalid path {name}")
    path = root / rel
    check(path.resolve() == path and not path.is_symlink(), f"Unexpected symlink {path}")
    return path


def copy_atomic(source, destination, mode):
    descriptor, name = tempfile.mkstemp(prefix=".quickstart-", dir=destination.parent)
    temporary = Path(name)
    try:
        with os.fdopen(descriptor, "wb") as output:
            output.write(source.read_bytes())
            os.fchmod(output.fileno(), mode)
        temporary.replace(destination)
    finally:
        temporary.unlink(missing_ok=True)


tree, candidate = (Path(arg).resolve(strict=True) for arg in sys.argv[1:])
check((tree / ".g7615v2-build-tree").is_file(), "Expected a prepared G7615V2 build tree")
check((tree / ".g7615v2-profile").read_text().strip() == "sysupgrade", "Expected the sysupgrade profile")
check(tree != candidate and not candidate.is_relative_to(tree), "The build tree may not contain its staging input")
mapping = confined(candidate, "apply-map.json")
check(
    digest(mapping) == "ec4438f14aee411407f09712b646f3ca50af4283c46d5d29880bbe2297ab7336",
    "Candidate staging map hash differs",
)
record = json.loads(mapping.read_text())
expected = record["expected"]
changed = record["changes"]

archive_name = "quickstart-binary-0.18.1.tar.gz"
source_archive = confined(candidate, "dl/" + archive_name)
check(
    digest(source_archive) == "58f2bdb5b056cb60ebdd8a24b5de7b42741adc899f3f4dc3427966a644bfdb8b",
    "The local QuickStart binary archive hash differs",
)
archive = confined(tree, "dl/" + archive_name)
check(archive.parent.is_dir(), "Expected the prepared build download directory")
if archive.exists():
    check(archive.is_file() and digest(archive) == digest(source_archive), "Conflicting local QuickStart archive")

copies = []
for name, (before, after) in sorted(expected.items()):
    destination = confined(tree, name)
    check(destination.is_file(), f"Missing pinned feed file {name}")
    current = digest(destination)
    check(current in {before, after}, f"Unexpected content in {name}")
    if name in changed:
        source = confined(candidate, changed[name])
        check(source.is_file() and digest(source) == after, f"Candidate content differs for {name}")
        if current != after:
            copies.append((source, destination, stat.S_IMODE(destination.stat().st_mode)))

if not archive.exists():
    copy_atomic(source_archive, archive, 0o644)
check(digest(archive) == digest(source_archive), "QuickStart archive staging failed")
# Publish the package versions after their local input and webpage resources are in place.
for source, destination, mode in sorted(copies, key=lambda pair: pair[1].name == "Makefile"):
    copy_atomic(source, destination, mode)
    print("Updated", destination.relative_to(tree))

for path, (_, after) in expected.items():
    check(digest(confined(tree, path)) == after, f"Verification failed for {path}")

print(f"QuickStart 0.18.1 staged. Verified {len(expected)} feed files and the ARM64 archive.")
print("Run the project's configure-tree.sh in OpenClash mode to regenerate the custom homepage template.")
QUICKSTART_STAGE_PY
