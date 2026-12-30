#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Verify the actual installed LuCI resources before delivering the G7615V2 image."""
import json
from pathlib import Path
import stat
import sys


def verify(root):
    resources = root / "www/luci-static/resources"
    menu = root / "usr/share/luci/menu.d"
    routes = {}
    for suffix in ("fttr", "fttr-dhcp", "mesh"):
        path = menu / ("luci-app-zte-" + suffix + ".json")
        routes.update(json.loads(path.read_text()))
    expected = {
        **{"zte-fttr/" + name: "zte-fttr/" + name
           for name in ("overview", "provision", "optical", "dhcp")},
        "zte-mesh": "zte-mesh/controller",
    }
    files = ["zte-fttr/" + name for name in ("gateway.svg", "zte-fttr.css", "panel.js", "api.js")]
    for route, view in expected.items():
        action = routes["admin/network/" + route]["action"]
        if route == 'zte-mesh':
            legacy = routes['admin/network/zte-mesh']
            if ('title' in legacy or action != {'type':'alias','path':'admin/network/zte-fttr/provision'}
                    or legacy['depends']['acl'] != ['luci-app-zte-mesh']):
                raise ValueError("Unexpected wireless menu or alias")
        elif action["type"] != "view" or action["path"] != view:
            raise ValueError("Unexpected view for " + route)
        files.append("view/" + view + ".js")
    for name in files:
        path = resources / name
        if path.resolve() != path or not path.is_file() or path.stat().st_size == 0:
            raise ValueError("Missing, empty or linked resource: " + name)
        # uHTTPd refuses static content without the other-read bit even as root.
        if not path.stat().st_mode & stat.S_IROTH:
            raise ValueError("uHTTPd cannot serve " + name)
        for directory in path.parents:
            if directory == root:
                break
            if not directory.stat().st_mode & stat.S_IXOTH:
                raise ValueError("Directory not traversable: " + str(directory.relative_to(root)))
    print("PASS: 4 FTTR tabs, 1 hidden wireless alias and 9 HTTP resources")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage: verify-assets.py <extracted rootfs>")
    verify(Path(sys.argv[1]).resolve(strict=True))
