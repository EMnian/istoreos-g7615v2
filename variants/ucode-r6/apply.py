#!/usr/bin/env python3
"""Apply the reviewed ucode r6 fix to a prepared iStoreOS 3008 build tree."""

import argparse
from hashlib import sha256
import os
from pathlib import Path
from tempfile import NamedTemporaryFile

CANDIDATE = Path(__file__).resolve().parent
PACKAGE = Path("package/utils/ucode")
PATCH = "100-fix-nl80211-ubus-vm-memory-leaks.patch"
RECIPE_R5 = "17d87ef9a60d2ca536a6a813c851721ae02a50028389dcc448504a32e3eac316"
RECIPE_R6 = "6b5c33c2a2b399aa03497b6eb97ff782ecf62a9c4e941a4d4d845b277cd05fe5"
PATCH_SHA256 = "a285e3e281a09ffad075b13b6d331f0feaabc2968c22996080f1a0c421ab2004"

def verified_file(path: Path, expected: str) -> bytes:
    if not path.is_file() or path.is_symlink():
        raise ValueError(f"Expected a regular file at {path}")
    data = path.read_bytes()
    if sha256(data).hexdigest() != expected:
        raise ValueError(f"Unexpected content at {path}")
    return data

def write_file(path: Path, data: bytes) -> None:
    with NamedTemporaryFile(dir=path.parent, prefix=".ucode-r6-", delete=False) as temp:
        staged = Path(temp.name)
        try:
            temp.write(data)
            temp.flush()
            os.fchmod(temp.fileno(), 0o644)
            staged.replace(path)
        finally:
            staged.unlink(missing_ok=True)

def apply(tree: Path) -> None:
    recipe = tree / PACKAGE / "Makefile"
    patch = tree / PACKAGE / "patches" / PATCH
    if not recipe.is_file() or recipe.is_symlink() or not patch.parent.is_dir():
        raise ValueError("Expected the locked ucode package from the prepared build tree")
    if recipe.resolve() != recipe or patch.parent.resolve() != patch.parent:
        raise ValueError("The ucode recipe and patch directory must not resolve through symlinks")

    baseline = verified_file(CANDIDATE / "inputs/Makefile.r5", RECIPE_R5)
    new = verified_file(CANDIDATE / "inputs/Makefile.upstream-r6", RECIPE_R6)
    if baseline.count(b"PKG_RELEASE:=5\n") != 1 or new != baseline.replace(
        b"PKG_RELEASE:=5\n", b"PKG_RELEASE:=6\n", 1
    ):
        raise ValueError("The upstream recipe must change only PKG_RELEASE")
    if recipe.read_bytes() not in (baseline, new):
        raise ValueError(f"Unrecognized ucode recipe at {recipe}")

    existing_patches = set()
    for line in (CANDIDATE / "input-3008.sha256").read_text().splitlines():
        checksum, name = line.split()
        relative = Path(name).relative_to(PACKAGE / "patches")
        if relative.name != str(relative):
            raise ValueError("Invalid original patch path")
        verified_file(tree / name, checksum)
        existing_patches.add(relative.name)
    actual = {entry.name for entry in patch.parent.iterdir()} - {PATCH}
    if actual != existing_patches:
        raise ValueError("Original ucode patch set has unexpected entries")
    payload = verified_file(CANDIDATE / "payload" / PATCH, PATCH_SHA256)
    if patch.exists() or patch.is_symlink():
        verified_file(patch, PATCH_SHA256)
    else:
        write_file(patch, payload)
    if recipe.read_bytes() == baseline:
        write_file(recipe, new)
    verified_file(recipe, RECIPE_R6)
    verified_file(patch, PATCH_SHA256)
    print("Verified 3008 inputs and installed ucode r6 with ABI 20230711.")

def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tree", type=Path, help="prepared build tree or isolated overlay")
    args = parser.parse_args()
    try:
        apply(args.tree.resolve(strict=True))
    except (OSError, ValueError) as error:
        parser.exit(1, f"ucode r6: {error}\n")

if __name__ == "__main__":
    main()
