#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Version LuCI dependencies on G7615V2 optical views without editing the feed."""
import hashlib
import re
import sys
from pathlib import Path
from tempfile import NamedTemporaryFile

VIEW = 'usr/share/ucode/luci/template/view.ut'
FEED_VIEW = 'feeds/luci/modules/luci-base/ucode/template/view.ut'
LAST_UNVERSIONED = '2026123007'
BASE_SHA256 = '5e8489621d1194c162bf766333de8cf798dccd94ad61d6ba8addcbeebcdb5103'
HEADER = "{% include('header') %}"
# Changing only action.version does not affect a view's dependencies or the
# controller loaded later with L.require(). Scope the suffix to this header.
VERSIONED = """{%
    if (index(view, 'zte-fttr/') == 0 || index(view, 'zte-pon/') == 0 || index(view, 'zte-mesh/') == 0)
        include('header', { pkgs_update_time: `${pkgs_update_time}-g7615v2-@BUILD@` });
    else
        include('header');
%}"""


def build_number(pins):
    keys = [v for k, _, v in (s.partition('=') for s in pins.splitlines()) if k == 'G7615V2_BUILD']
    if len(keys) != 1 or not re.fullmatch('[1-9][0-9]{9}', keys[0]):
        raise ValueError('Expected a single G7615V2 build number')
    return keys[0]


def check_view(text, build=None):
    # Accept only the locked original with our exact, reversible edit.
    if build is None:
        match = re.search(r'-g7615v2-([1-9][0-9]{9})`', text)
        if not match:
            raise ValueError('Unmanaged LuCI view override')
        build = match[1]
    hook = VERSIONED.replace('@BUILD@', build)
    original = text.replace(hook, HEADER)
    if text.count(hook) != 1 or hashlib.sha256(original.encode()).hexdigest() != BASE_SHA256:
        raise ValueError('Unexpected LuCI view template or build number')


def prepare(tree, pins, enabled):
    tree = tree.resolve(strict=True)
    dest = tree / 'files' / VIEW
    if dest.is_symlink() or dest.resolve() != dest or (dest.exists() and not dest.is_file()):
        raise ValueError('Refusing a linked LuCI view override')
    if dest.exists():
        check_view(dest.read_bytes().decode())
    # Preserve previous signed images and base/RAM builds when reusing a tree.
    build = build_number(pins.read_text()) if enabled else None
    if not build or build <= LAST_UNVERSIONED:
        dest.unlink(missing_ok=True)
        return
    base = tree / FEED_VIEW
    text = base.read_bytes().decode().replace(HEADER, VERSIONED.replace('@BUILD@', build))
    check_view(text, build)
    dest.parent.mkdir(parents=True, exist_ok=True)
    # A failed build must not leave a partial, unrecognizable override.
    with NamedTemporaryFile(dir=dest.parent, delete=False) as f:
        temp = Path(f.name)
        try:
            f.write(text.encode())
            f.flush()
            temp.chmod(0o644)
            temp.replace(dest)
        finally:
            temp.unlink(missing_ok=True)


if __name__ == '__main__':
    if len(sys.argv) != 4 or sys.argv[3] not in ('0', '1'):
        sys.exit('usage: luci_cache.py BUILD_TREE OPENCLASH_ENV 0|1')
    prepare(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3] == '1')
