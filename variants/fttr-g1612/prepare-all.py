#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Install the FTTR and PON packages on a fresh 3003 plan-B optics tree."""
from pathlib import Path
import base64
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


def embed_devices(stage):
    # Embed both thumbnails in the stylesheet so they can be updated together.
    sheet = stage / 'luci-app-zte-fttr/htdocs/luci-static/resources/zte-fttr/zte-fttr.css'
    css = sheet.read_text()
    for name in ('g7615v2.webp', 'satellite.webp'):
        path = HERE / 'service-ui/devices' / name
        ref = f'url("{name}")'
        data = path.read_bytes()
        if (path.resolve() != path or css.count(ref) != 1 or data[:4] != b'RIFF'
                or data[8:12] != b'WEBP' or len(data) > 32768):
            raise ValueError('Unexpected topology image or reference: ' + name)
        encoded = base64.b64encode(data).decode('ascii')
        css = css.replace(ref, f'url("data:image/webp;base64,{encoded}")')
    sheet.write_text(css)


def install(dest, archive):
    dest = Path(dest).resolve(strict=True)
    orig = ['zte-fttrd','luci-app-zte-fttr','luci-app-zte-pon']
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
        apply(stage, 'service-ui/layout.patch', 'service-ui/layout.sha256')
        embed_devices(stage)
        apply(stage, 'service-ui/pon-layout.patch', 'service-ui/pon-layout.sha256')
        for name, old, release in [('zte-fttrd', 36, 38), ('luci-app-zte-fttr', 13, 17),
                                   ('luci-app-zte-pon', 44, 46)]:
            path = stage/name/'Makefile'
            src = path.read_text()
            key = f'PKG_RELEASE:={old}\n'
            if src.count(key) != 1:
                raise ValueError('Unexpected package baseline: ' + name)
            path.write_text(src.replace(key, f'PKG_RELEASE:={release}\n'))
        apply(stage, 'service-ui/forget.patch', 'service-ui/forget.sha256')
        apply(stage, 'omci-send.patch', 'omci-send.sha256')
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
        print('FTTR and PON packages installed. VEIP, DHCP guard and Mesh disabled by default.')


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit('usage: prepare-all.py <fresh package/zte after prepare-optics> <openonu-r22.tar.gz>')
    install(*sys.argv[1:])
