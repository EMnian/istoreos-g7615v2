#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Make an isolated project for testing 7.4. Leave the release tree as is."""
import re
import shutil
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
BASE = HERE.parents[1]
INPUTS = ('config', 'addons', 'scripts', 'tests', 'overlay', 'overlay-sysupgrade', 'variants/plan-b-7.4')


def read_pins(path):
    return dict(line.split('=', 1) for line in path.read_text().splitlines() if line and not line.startswith('#'))


def change(path, before, after):
    data = path.read_text()
    if data.count(before) != 1:
        raise SystemExit(f'Review required for {path}')
    path.write_text(data.replace(before, after))


def stage(dest):
    pins = read_pins(HERE / 'candidate.env')
    version = pins.pop('G7615V2_BUILD')
    if not re.fullmatch('[1-9][0-9]{9}', version) or int(version) <= 2026122902:
        raise SystemExit('Invalid local build number')
    if (BASE / '.plan-b-project').exists() or any(dest.is_relative_to(BASE / part) for part in INPUTS):
        raise SystemExit('Run once from the original project into a new directory')
    base_pins = read_pins(BASE / 'config/sources.env')
    if (base_pins['ISTOREOS_COMMIT'] != '1face012db45c60465ee7c038e192989dcc06d05' or
            base_pins['ZWRT_COMMIT'] != '357a899b0bf523a15bd54599cfa7c78432c957d7'):
        raise SystemExit('Review kernel patches against new sources first')
    dest.mkdir(parents=True, exist_ok=False)
    for name in INPUTS:
        shutil.copytree(BASE / name, dest / name, symlinks=True,
                        ignore=shutil.ignore_patterns('__pycache__', '*.pyc', '.DS_Store'))
    src = dest / 'config/sources.env'
    src.write_text(src.read_text().rstrip() + '\n' + ''.join(f'{k}={v}\n' for k, v in pins.items()) +
                   'G7615_KERNEL_PLAN=B74\n')
    change(dest / 'config/openclash.env', 'G7615V2_BUILD=2026122902\n', f'G7615V2_BUILD={version}\n')
    prep = dest / 'scripts/prepare-tree.sh'
    change(prep, 'build=$3\n', 'build=$3\n'
           ': "${OPENONU_ARCHIVE:?Specify a pinned r22 source tarball}"\n'
           '[[ -f "$OPENONU_ARCHIVE" ]] || exit 2\n'
           'if [[ -L "$build" || ( -e "$build" && ! -f "$build/.plan-b-scratch" ) || '
           '-e "$build/target/linux/generic/kernel-7.4" ]]; then\n'
           '    echo "Choose a new Plan B build directory" >&2; exit 2\nfi\n')
    change(prep, '    touch "$build/.g7615v2-build-tree"', '    touch "$build/.g7615v2-build-tree" "$build/.plan-b-scratch"')
    marker = 'install -m 0644 "$project/config/feeds.conf" "$build/feeds.conf"'
    hook = 'python3 "$project/variants/plan-b-7.4/prepare.py" "$build" "$donor" "$OPENONU_ARCHIVE"\n'
    change(dest / 'scripts/prepare-tree.sh', marker, hook + marker)
    # profiles.json uses the upstream archive version. Require both exact identifiers.
    change(dest / 'tests/test-release.py', '    version = report["linux_kernel"]["version"]',
           '    require(report["linux_kernel"]["version"] == "7.4", "Expected the 7.4 source archive")\n'
           '    version = "7.4.0"')
    (dest / '.plan-b-project').write_text(version + '\n')
    print('Staged local build', version, 'at', dest)


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit('usage: stage.py NEW_PROJECT')
    stage(Path(sys.argv[1]).resolve())
