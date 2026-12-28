#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Port the ZWRT AP defaults while retaining the iStoreOS SSID and radio setup."""
from pathlib import Path
import subprocess
import sys


def prepare(base, donor, build):
    if not (build / ".g7615v2-build-tree").is_file():
        raise ValueError("Not a dedicated G7615V2 tree")
    wifi = Path("package/network/config/wifi-scripts")
    for name, updates in {
        "files/lib/netifd/hostapd.sh": [
            ("set_default max_inactivity 0\n", "set_default max_inactivity 300\n"),
            ("set_default iw_qos_map_set 0,0,2,16,", "set_default iw_qos_map_set 0,0,8,1,2,16,"),
        ],
        "files/lib/wifi/mac80211.uc": [
            ("\t\tprint(`set ${s}=wifi-device\n",
             "\t\tif (band_name == '2g')\n\t\t\tid += `\\nset ${s}.legacy_rates='0'`;\n\n"
             "\t\tprint(`set ${s}=wifi-device\n"),
        ],
    }.items():
        rel = wifi / name
        original = subprocess.check_output(["git", "-C", base, "show", f"HEAD:{rel}"], text=True)
        upstream = (donor / rel).read_text()
        for before, after in updates:
            change = after.split("\n\n")[0]
            if original.count(before) != 1 or change not in upstream:
                raise ValueError(f"Review updated upstream Wi-Fi setting in {rel}")
            original = original.replace(before, after)
        (build / rel).write_text(original)


if __name__ == "__main__":
    prepare(*(Path(arg).resolve(strict=True) for arg in sys.argv[1:]))
