#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Apply the OMCI service verdict and recovery changes to the assembled 3004 sources."""
import hashlib
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent


def install(dest):
    dest = Path(dest).resolve(strict=True)
    files = []
    for row in (HERE / 'omci-fix.sha256').read_text().splitlines():
        digest, name = row.split('  ', 1)
        path = dest / name
        if (not name.startswith('zte-fttrd/') or path.resolve() != path or
                not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != digest):
            raise ValueError('Unexpected OMCI input: ' + name)
        files.append(name)
    with tempfile.TemporaryDirectory(prefix='omci-fix-') as tmp:
        stage = Path(tmp)
        for name in files:
            (stage / name).parent.mkdir(exist_ok=True, parents=True)
            shutil.copyfile(dest / name, stage / name)
        subprocess.run(['patch', '-s', '-f', '-F', '0', '-p1', '-i', str(HERE / 'omci-fix.patch')],
                       cwd=stage, check=True)
        for name in files:
            shutil.copyfile(stage / name, dest / name)
    print('Installed OMCI service checks, bounded snapshot recovery and ME171 readback')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit('usage: prepare-omci-fix.py <assembled package/zte directory>')
    install(sys.argv[1])
