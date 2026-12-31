#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-only
set -euo pipefail
umask 022

project=$(cd -- "$(dirname -- "$0")/.." && pwd)
if [[ $# != 1 || ! -f "$1/.g7615v2-build-tree" ]]; then
    printf 'Usage: %s <prepared build tree>\n' "$0" >&2
    exit 2
fi

cd -- "$1"
profile=ram
if [[ -f .g7615v2-profile ]]; then
    profile=$(cat .g7615v2-profile)
fi
[[ "$profile" == ram || "$profile" == sysupgrade ]] || exit 2
flavor=${G7615_OPENCLASH:-0}
[[ $flavor = 0 || ( $flavor = 1 && $profile = sysupgrade ) ]] || exit 2
if [[ $flavor = 0 && -f package/g7615v2-addons/.g7615v2-managed ]]; then
    # OpenClash supplies firewall-wide Kconfig defaults even when unselected.
    # Keep its makefiles outside package/ when returning to the base flavor.
    [[ ! -e .g7615-disabled && ! -L .g7615-disabled ]]
    mv package/g7615v2-addons .g7615-disabled
fi
if [[ ${G7615_OFFLINE_FEEDS:-0} == 1 ]]; then
    ./scripts/feeds update -i -a
else
    ./scripts/feeds update -a
fi
while read -r type name source; do
    if [[ $type != src-git || $(git -C "feeds/$name" rev-parse HEAD) != "${source##*^}" ]]; then
        printf 'Feed %s is not at its locked commit\n' "$name" >&2
        exit 1
    fi
done < "$project/config/feeds.conf"

./scripts/feeds install luci luci-compat luci-theme-argon luci-app-store luci-app-quickstart
# Generate a single rootfs override from the locked QuickStart template.
# Keep feed sources and the versioned Vue bundle intact.
python3 - "$project" "$flavor" <<'QUICKSTART'
from pathlib import Path
import sys
project, enabled = Path(sys.argv[1]), sys.argv[2] == "1"
output = Path("files/usr/lib/lua/luci/view/quickstart/main.htm")
marker = '<script id="g7615-wan-speedtest">'
known = (marker, '<script id="g7615-ustc-speedtest">')
if output.is_symlink() or (output.exists() and not any(m in output.read_text() for m in known)):
    sys.exit("Refusing to replace an unmanaged QuickStart override")
if enabled:
    app = Path("package/feeds/linkease_nas_luci/luci-app-quickstart")
    page = (app / "luasrc/view/quickstart/main.htm").read_text()
    bundle = (app / "htdocs/luci-static/quickstart/app.js").read_text()
    hook = (project / "addons/quickstart/wan-speedtest.htm").read_text()
    if (page.count('<div id="app">') != 1 or page.count('<%+footer%>') != 1 or
            '"data-home-speed"' not in bundle or any(m in page for m in known) or hook.count(marker) != 1):
        sys.exit("Recheck the QuickStart speed button before packaging")
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(page.replace('<%+footer%>', hook + '<%+footer%>'))
elif output.exists():
    output.unlink()
QUICKSTART
# LuCI derives every required module URL from the script URL in the header.
# Keep the normal package timestamp, but distinguish reproducible OTA images.
python3 -B "$project/scripts/luci_cache.py" "$PWD" "$project/config/openclash.env" "$flavor"
if [[ $flavor = 1 ]]; then
    ./scripts/feeds install ruby ruby-yaml unzip ttyd
    bash "$project/scripts/prepare-terminal.sh" "$PWD"
    bash "$project/scripts/prepare-openclash.sh" "$PWD"
fi
# On a fresh tree the feeds scripts can run Kconfig before optional packages
# are installed. Re-apply the requested packages once all links are present.
seed=".g7615v2-resolved.seed"
install -m 0644 "$project/config/g7615v2-$profile.seed" "$seed"
if [[ $flavor = 1 ]]; then
    sed -i '/^CONFIG_PACKAGE_dnsmasq=y$/d' "$seed"
    cat "$project/config/openclash.seed" >> "$seed"
fi
install -m 0644 "$seed" .config
make defconfig

while IFS= read -r setting; do
    if [[ $setting == '# CONFIG_'*' is not set' ]]; then
        symbol=${setting#\# }
        symbol=${symbol% is not set}
        if grep -Eq "^${symbol}=[ym]$" .config; then
            printf 'Disabled configuration was selected: %s\n' "$symbol" >&2
            exit 1
        fi
    elif ! grep -Fqx -- "$setting" .config; then
        printf 'Required configuration did not resolve: %s\n' "$setting" >&2
        exit 1
    fi
done < "$seed"
