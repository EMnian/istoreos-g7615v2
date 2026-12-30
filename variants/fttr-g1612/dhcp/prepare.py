#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Install one self-contained package into a fresh OpenWrt package/zte tree."""
from pathlib import Path
import shutil
import sys
import tempfile

HERE = Path(__file__).resolve().parent
NAME = 'zte-fttr-dhcp-guard'


def prepare(ztedir):
    dest = Path(ztedir).resolve(strict=True)
    if not (dest / 'zte-fttrd' / 'Makefile').is_file():
        raise ValueError('Expected package/zte containing zte-fttrd')
    pkg = dest / NAME
    if pkg.exists() or pkg.is_symlink():
        raise FileExistsError(f'Refuse to replace {pkg}')
    with tempfile.TemporaryDirectory(dir=dest) as tmp:
        new = Path(tmp) / NAME
        shutil.copytree(HERE / 'package', new)
        new.rename(pkg)
    print(f'Installed {NAME} package sources, guard disabled by default')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit('usage: prepare.py <build tree/package/zte>')
    prepare(sys.argv[1])
