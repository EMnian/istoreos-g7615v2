#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Integrate the G7615V2 panels in the two ZWRT LuCI packages only."""
import hashlib
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

SRC = Path(__file__).resolve().parents[1] / 'addons/optics'


def prepare(ztedir):
    # prepare-tree imports a clean git archive before each build. Perform the
    # patch off-tree so a changed upstream view never receives a partial edit.
    with tempfile.TemporaryDirectory(prefix='g7615-optics-') as tmp:
        root = Path(tmp)
        for line in (SRC / 'upstream.sha256').read_text().splitlines():
            digest, name = line.split('  ')
            source = ztedir / name
            if hashlib.sha256(source.read_bytes()).hexdigest() != digest:
                raise ValueError(f'Review ZWRT LuCI changes before applying optics UI to {name}')
            (root / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, root / name)
        subprocess.run(['patch', '-s', '-f', '-F', '0', '-p1', '-i', str(SRC / 'views.patch')],
                       check=True, cwd=root)
        for app in ('pon', 'fttr'):
            ident = 'zte-' + app
            res = Path('luci-app-' + ident) / 'htdocs/luci-static/resources' / ident
            common = (SRC / 'common.js').read_text().replace('@app@', ident)
            (root / res / 'panel.js').write_text(common + '\n' + (SRC / f'{app}.js').read_text())
            css = res / f'{ident}.css'
            (root / css).write_text((ztedir / css).read_text() + '\n' + (SRC / 'optics.css').read_text())
            if app == 'fttr':
                shutil.copyfile(SRC / 'gateway.svg', root / res / 'gateway.svg')
        for item in root.rglob('*'):
            if item.is_file():
                name = item.relative_to(root)
                if item.name != 'Makefile' and item.suffix not in ('.js', '.css', '.json', '.svg'):
                    raise ValueError(f'Unexpected output {name}')
                shutil.copyfile(item, ztedir / name)


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit('usage: prepare-optics.py <freshly imported package/zte>')
    prepare(Path(sys.argv[1]).resolve())
