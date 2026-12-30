#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Apply only to a fresh, isolated package/zte AFTER scripts/prepare-optics.py."""
import hashlib
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent


def prepare(ztedir):
    ztedir = Path(ztedir).resolve()
    with tempfile.TemporaryDirectory(prefix='g1612-diff-') as tmp:
        lab = Path(tmp)
        names = []
        for line in (HERE / 'upstream.sha256').read_text().splitlines():
            sha, name = line.split('  ', 1)
            source = ztedir / name
            if not source.is_file() or source.resolve() != source:
                raise ValueError(f'Missing or linked source: {name}')
            if hashlib.sha256(source.read_bytes()).hexdigest() != sha:
                raise ValueError(f'Unexpected input: {name}. Check r36 and prepare-optics order.')
            names.append(name)
            (lab / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, lab / name)
        for diff in ['omci.patch', 'ui.patch']:
            subprocess.run(['patch', '-s', '-f', '-F', '0', '-p1', '-i', str(HERE / diff)],
                           check=True, cwd=lab)
        if sorted(names) != sorted(str(p.relative_to(lab)) for p in lab.rglob('*') if p.is_file()):
            raise ValueError('Unexpected patch results')
        # Check every preimage and both patches before touching the build tree.
        for name in names:
            shutil.copyfile(lab / name, ztedir / name)
        print(f'G1612 experiment applied to {len(names)} files. Active profile off by default.')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit('usage: prepare.py <fresh plan B tree/package/zte>')
    prepare(sys.argv[1])
