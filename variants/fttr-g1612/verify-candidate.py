#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Compare UI-only builds to their pinned predecessor, without flashing."""
import csv
import gzip
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tarfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / 'scripts'))
from fit_image import check_g7615_xpcs, fit_payload, read_fdt, require

from luci_cache import build_number

BASELINES = {
    '2026123006': (
        '363c52cdf4ccfc34a3b53af513b2404187eb80bed9407324ecd62221a8e2dfcb',
        '2026123007',
        {'luci-app-zte-fttr': '1.0.0-r16', 'luci-app-zte-pon': '3.0.0-r45',
         'luci-app-zte-mesh': '3.0.0-r8', 'zte-fttr-dhcp-guard': '1.0.0-r4'}),
    '2026123007': (
        'b97ffdf11f39ee9b964e7e0b5ed39c4e3d5be30e5344dc70ee25445d60afc19e',
        '2026123008',
        {'luci-app-zte-fttr': '1.0.0-r17', 'luci-app-zte-pon': '3.0.0-r46',
         'zte-fttr-dhcp-guard': '1.0.0-r5'}),
}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def inspect(folder, reference=None):
    image, = folder.glob('*-sysupgrade.bin')
    manifest, = folder.glob('*.manifest')
    sha = digest(image.read_bytes())
    if reference is not None:
        require(sha == reference, 'Unexpected reference image')
    report = json.loads((folder / 'profiles.json').read_text())
    profile = report['profiles']['zte_g7615v2']
    entry, = profile.pop('images')
    require(entry['sha256'] == sha and entry['name'] == image.name and
            entry['size'] == image.stat().st_size, 'Incorrect image manifest')
    with tarfile.open(image, 'r:') as archive:
        nodes = read_fdt(archive.extractfile('sysupgrade-zte_g7615v2/kernel').read())
    cfg = nodes['/configurations/config-1']
    dtb = fit_payload(nodes, cfg['fdt'], b'flat_dt')['data']
    kernel = gzip.decompress(fit_payload(nodes, cfg['kernel'], b'kernel')['data'])
    check_g7615_xpcs(kernel)
    require(b'Linux version 7.4.0 ' in kernel, 'Incorrect kernel version')
    print(image.name, sha)
    print('ARM64 Image', len(kernel), digest(kernel), 'DTB', digest(dtb))
    packages = manifest.read_text().splitlines()
    installed = dict(row.split(' - ', 1) for row in packages)
    require(len(installed) == len(packages), 'Duplicate package')
    metadata = json.loads(subprocess.check_output(['fwtool', '-i', '-', image]))
    require(metadata.get('g7615v2_upgrade') == 'ubi-root-first-v1', 'Incompatible upgrade layout')
    return (report, metadata, dtb, kernel), installed


def verify(previous, candidate):
    pins = (previous / 'openclash.env').read_text()
    build = build_number(pins)
    require(build in BASELINES, 'Unexpected reference build')
    reference, target, changes = BASELINES[build]
    ref, old = inspect(previous, reference)
    new, installed = inspect(candidate)
    require(ref == new, 'Kernel, DTB, profile or fwtool metadata changed')
    require(set(old) == set(installed), 'Package set differs')
    diff = {p: v for p, v in installed.items() if old[p] != v}
    require(diff == changes, 'Unexpected package differences: ' + repr(diff))
    for name in sorted(diff):
        print(name, old[name], '->', installed[name])
    for name in ('openwrt.config', 'kernel.config', 'ota-release.pub', 'sources.env',
                 'config.buildinfo', 'version.buildinfo', 'feeds.buildinfo','expected.sha256'):
        require((candidate / name).read_bytes() == (previous / name).read_bytes(),
                'Changed build input: ' + name)
    expected = pins.replace('G7615V2_BUILD=' + build, 'G7615V2_BUILD=' + target)
    require(pins != expected and (candidate / 'openclash.env').read_text() == expected,
            'Add-on pins or build number mismatch')
    with (candidate / 'package-inventory.tsv').open() as f:
        rows = list(csv.DictReader(f, delimiter='\t'))
        require(len(rows) == len(installed) and
                {r['image_package']:r['installed_version'] for r in rows} == installed,
                'Inventory mismatch')
    print('PASS: unchanged ARM64 kernel, XPCS, DTB, layout, profile, feed pins, key and package selection.')
    print('PASS:', len(installed), 'packages,', len(diff), 'expected UI package changes.')


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit('usage: verify-candidate.py <previous artifact dir> <candidate artifact dir>')
    verify(*map(Path, sys.argv[1:]))
