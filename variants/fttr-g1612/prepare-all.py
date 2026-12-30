#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Install the 3006 packages on a fresh 3003 plan-B optics tree."""
from pathlib import Path
import hashlib
import shutil
import subprocess
import sys
import tempfile
from prepare import HERE, prepare


def apply(tree, patch, sums):
    for line in (HERE / sums).read_text().splitlines():
        sha, name = line.split('  ', 1)
        src = tree / name
        if src.resolve() != src or hashlib.sha256(src.read_bytes()).hexdigest() != sha:
            raise ValueError('Unexpected preimage: ' + name)
    subprocess.run(['patch','-s','-f','-F','0','-p1','-i',str(HERE / patch)], cwd=tree, check=True)


def install(dest, archive):
    dest = Path(dest).resolve(strict=True)
    orig = ['zte-fttrd','luci-app-zte-fttr']
    new = ['zte-meshd','luci-app-zte-mesh','zte-fttr-dhcp-guard']
    if any((dest / n).exists() or (dest / n).is_symlink() for n in new + ['.fttr-3004']):
        raise ValueError('Use a fresh 3003 optics tree')
    with tempfile.TemporaryDirectory(dir=dest) as tmp:
        stage = Path(tmp)
        for name in orig:
            if (dest/name).is_symlink():
                raise ValueError('Refusing linked package')
            shutil.copytree(dest/name, stage/name, symlinks=True)
        prepare(stage)
        apply(stage, 'veip.patch', 'veip.sha256')
        apply(stage, 'settings/settings.patch', 'settings/upstream.sha256')
        apply(stage, 'ethernet.patch', 'ethernet.sha256')
        apply(stage, 'mobile.patch', 'mobile.sha256')
        for script in ['prepare-omci-fix.py', 'service-ui/prepare.py']:
            subprocess.run([sys.executable, '-B', str(HERE/script), str(stage)], check=True)
        apply(stage, 'service-ui/basic.patch', 'service-ui/basic.sha256')
        apply(stage, 'service-ui/health.patch', 'service-ui/health.sha256')
        for name, old in [('zte-fttrd', 36), ('luci-app-zte-fttr', 13)]:
            path = stage/name/'Makefile'
            src = path.read_text()
            key = f'PKG_RELEASE:={old}\n'
            if src.count(key) != 1:
                raise ValueError('Unexpected package baseline: ' + name)
            path.write_text(src.replace(key, f'PKG_RELEASE:={old + 2}\n'))
        for subdir, args in [('mesh',[archive]),('dhcp',[])]:
            subprocess.run([sys.executable,'-B',str(HERE/subdir/'prepare.py'),str(stage),*args], check=True)
        for name in orig:
            for f in sorted((stage/name).rglob('*')):
                if f.is_file() and not f.is_symlink():
                    out = dest/f.relative_to(stage)
                    if out.is_symlink() or out.resolve() != out:
                        raise ValueError('Refusing linked file')
                    if out.read_bytes() != f.read_bytes():
                        shutil.copyfile(f,out)
        for name in new:
            (stage/name).rename(dest/name)
        print('3006 installed. VEIP, DHCP guard and Mesh disabled by default.')


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit('usage: prepare-all.py <fresh package/zte after prepare-optics> <openonu-r22.tar.gz>')
    install(*sys.argv[1:])
