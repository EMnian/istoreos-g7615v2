#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Install optional controller packages in a fresh package/zte build tree."""
import hashlib
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile

HERE = Path(__file__).resolve().parent
PIN = 'abe4283fcd7a231184958242e5f16f396862a067a53f90324a9b1bde464333a2'
PREFIX = 'OpenONU-233d68ff4cac388f5f2771e16e7750dc91735ceb/package/zte/'
DAEMON = 'zte-meshd'
UI = 'luci-app-zte-mesh'


def prepare(dest, archive):
    dest = Path(dest).resolve(strict=True)
    if any((dest / name).exists() or (dest / name).is_symlink() for name in (DAEMON, UI)):
        raise ValueError('Use a fresh package/zte without Mesh packages')
    with open(archive, 'rb') as data, tempfile.TemporaryDirectory(dir=dest) as tmp:
        if hashlib.sha256(data.read()).hexdigest() != PIN:
            raise ValueError('Wrong OpenONU r22 archive')
        data.seek(0)
        out = Path(tmp)
        shutil.copytree(HERE / 'packages', out, dirs_exist_ok=True)
        with tarfile.open(fileobj=data, mode='r:gz') as tf:
            for path in ['zte-meshd/Makefile', 'luci-app-zte-mesh/Makefile'] + [
                'zte-meshd/src/zte_mesh_' + name + ext
                for name in ['1905', 'lldp', 'crypto', 'transport']
                for ext in ['.c', '.h'] if (name, ext) != ('transport', '.h')
            ]:
                member = tf.getmember(PREFIX + path)
                if not member.isfile():
                    raise ValueError(path)
                (out / path).parent.mkdir(parents=True, exist_ok=True)
                (out / path).write_bytes(tf.extractfile(member).read())
        subprocess.run(['patch', '-s', '-f', '-F', '0', '-p1', '-i', str(HERE / 'controller.patch')],
                       check=True, cwd=out)
        for name in (DAEMON, UI):
            (out / name).rename(dest / name)


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit('usage: prepare.py <fresh package/zte> <openonu-r22.tar.gz>')
    prepare(*sys.argv[1:])
