#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Apply the delivery-status UI after assembling the 3004 optics packages."""
from pathlib import Path
import hashlib
import shutil
import subprocess
import sys
import tempfile


HERE = Path(__file__).resolve().parent


def install(tree):
    tree = Path(tree).resolve(strict=True)
    names = []
    with tempfile.TemporaryDirectory(prefix='fttr-service-') as tmp:
        stage = Path(tmp)
        for line in (HERE / 'upstream.sha256').read_text().splitlines():
            digest, name = line.split('  ', 1)
            src = tree / name
            if not name.startswith('luci-app-zte-fttr/') or src.resolve() != src or not src.is_file():
                raise ValueError('Missing or linked input: ' + name)
            if hashlib.sha256(src.read_bytes()).hexdigest() != digest:
                raise ValueError('Expected 3004 LuCI preimage: ' + name)
            (stage / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, stage / name)
            names.append(name)
        subprocess.run(['patch', '-s', '-f', '-F', '0', '-p1', '-i', str(HERE / 'service.patch')],
                       cwd=stage, check=True)
        if sorted(names) != sorted(str(f.relative_to(stage)) for f in stage.rglob('*') if f.is_file()):
            raise ValueError('Unexpected LuCI patch output')
        for name in names:
            shutil.copyfile(stage / name, tree / name)
    print('FTTR delivery diagnostics and bridge status installed')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit('usage: prepare.py <assembled package/zte>')
    install(sys.argv[1])
