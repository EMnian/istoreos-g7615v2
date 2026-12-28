# SPDX-License-Identifier: GPL-2.0-only
"""Check base profiles and the optional G7615V2 add-ons as a complete set."""
from pathlib import Path
import re

from fit_image import require

CONFIG = Path(__file__).resolve().parents[1] / "config"


def check_packages(profile, packages):
    def selected(name):
        return set(re.findall(r"^CONFIG_PACKAGE_([^=]+)=y$", (CONFIG / name).read_text(), re.M))

    required = selected(f"g7615v2-{profile}.seed")
    addons = bool({"luci-app-openclash", "g7615v2-openclash"} & packages)
    if addons:
        require(profile == "sysupgrade", "Unexpected add-ons in non-upgrade profile")
        required.remove("dnsmasq")
        # dnsmasq_full_nftset is a feature of dnsmasq-full, not a package.
        required |= selected("openclash.seed") - {"dnsmasq_full_nftset"}
        require(not ({"dnsmasq", "luci-app-ota"} & packages), "Conflicting DNS or OTA packages")
    require(not required - packages, f"Missing packages: {sorted(required - packages)}")
    return addons
