#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-only
set -euo pipefail
umask 022

project=$(cd -- "$(dirname -- "$0")/.." && pwd)
source "$project/config/sources.env"

profile=${4:-sysupgrade}
if [[ $# -lt 3 || $# -gt 4 || ! "$profile" =~ ^(ram|sysupgrade)$ ]]; then
    printf 'Usage: %s <iStoreOS checkout> <ZWRT checkout> <build tree> [ram|sysupgrade]\n' "$0" >&2
    exit 2
fi

base=$(cd -- "$1" && pwd)
donor=$(cd -- "$2" && pwd)
build=$3
: "${OPENONU_ARCHIVE:?Specify a pinned r22 source tarball}"
[[ -f "$OPENONU_ARCHIVE" ]] || exit 2
if [[ -L "$build" || ( -e "$build" && ! -f "$build/.plan-b-scratch" ) || -e "$build/target/linux/generic/kernel-7.4" ]]; then
    echo "Choose a new Plan B build directory" >&2; exit 2
fi

for checkout in "$base:$ISTOREOS_COMMIT" "$donor:$ZWRT_COMMIT"; do
    path=${checkout%:*}
    commit=${checkout##*:}
    if [[ $(git -C "$path" rev-parse HEAD) != "$commit" || -n $(git -C "$path" status --porcelain --untracked-files=no) ]]; then
        printf 'Expected an unmodified checkout of %s at %s\n' "$commit" "$path" >&2
        exit 1
    fi
done

if [[ ! -e "$build" ]]; then
    git clone --no-hardlinks -- "$base" "$build"
    touch "$build/.g7615v2-build-tree" "$build/.plan-b-scratch"
    printf '%s\n' "$profile" > "$build/.g7615v2-profile"
fi
build=$(cd -- "$build" && pwd)
if [[ ! -f "$build/.g7615v2-build-tree" || $(git -C "$build" rev-parse HEAD) != "$ISTOREOS_COMMIT" ]]; then
    printf 'Use a dedicated G7615 V2 build tree at %s\n' "$build" >&2
    exit 1
fi
previous=ram
if [[ -f "$build/.g7615v2-profile" ]]; then
    previous=$(cat "$build/.g7615v2-profile")
fi
if [[ "$previous" != "$profile" ]]; then
    printf 'Refusing to mix %s and %s in %s. Use a separate tree.\n' "$previous" "$profile" "$build" >&2
    exit 1
fi

target=target/linux/zte
dts=$target/files/arch/arm64/boot/dts/zte
subtarget=$target/zx279133
firmware_dir=package/firmware/zte

# Import the SoC patch stack, the one board, and the user-space drivers used by it.
# Existing vendor flash/image scripts and automatic UBI setup are excluded.
git -C "$donor" archive HEAD -- \
    "$target/patches-7.3" \
    "$target/files/sound/soc/zte" \
    "$dts/Makefile" "$dts/zx279133.dtsi" "$dts/zx279133-xgpon-onu.dtsi" "$dts/zx279133-zte-g7615v2.dts" \
    "$subtarget/config-7.3" \
    "$subtarget/base-files/etc/board.d/01_leds" \
    "$subtarget/base-files/etc/board.d/02_network" \
    "$subtarget/base-files/etc/hotplug.d/firmware/11-mt7916-caldata" \
    "$subtarget/base-files/etc/hotplug.d/ieee80211/09-zte-mt76-mac" \
    package/libs/libbpf/patches/110-linux73-u128-types.patch \
    package/network/config/wifi-scripts/files-ucode/usr/share/schema/wireless.wifi-iface.json \
    package/network/config/wifi-scripts/files-ucode/usr/share/ucode/wifi/ap.uc \
    package/network/utils/linux-atm/Makefile \
    package/network/utils/linux-atm/compat-include \
    package/network/utils/linux-atm/patches/702-linux73-legacy-ioctl-abi.patch \
    package/zte/zte-core package/zte/zte-wlan-caldata package/zte/zte-pon-tools \
    package/zte/luci-app-zte-pon package/zte/zte-fttrd package/zte/luci-app-zte-fttr \
    | tar -xf - -C "$build"

install -d "$build/$firmware_dir"
git -C "$donor" show "HEAD:$firmware_dir/flies/zx279133-npu.bin" > "$build/$firmware_dir/zx279133-npu.bin"
git -C "$base" show HEAD:package/istoreos-files/Makefile > "$build/package/istoreos-files/Makefile"

cp -R "$project/overlay/." "$build/"
bash "$project/scripts/prepare-kernel.sh" "$build" "$donor"
python3 "$project/scripts/prepare-wifi.py" "$base" "$donor" "$build"
python3 -B "$project/scripts/prepare-optics.py" "$build/package/zte"
if [[ "$profile" == ram ]]; then
    python3 "$project/scripts/prepare-ram-dts.py" "$build/$dts/zx279133-zte-g7615v2.dts"
else
    cp -R "$project/overlay-sysupgrade/." "$build/"
    install -d "$build/$target/base-files/etc"
    install -m 0644 "$project/config/sources.env" "$build/$target/base-files/etc/g7615v2-build"
fi

python3 - "$build" "$profile" <<'PY'
from pathlib import Path
import re
import sys

tree = Path(sys.argv[1])
target = tree / 'target/linux/zte'
if sys.argv[2] == 'ram':
    config = target / 'zx279133/config-7.3'
    text = config.read_text()
    for symbol in ('MTD_UBI', 'ZTE_ZX279133_ROOTFS'):
        text, count = re.subn(rf'^CONFIG_{symbol}=y$', f'# CONFIG_{symbol} is not set', text, flags=re.M)
        if count != 1:
            raise SystemExit(f'Unexpected configuration for {symbol}')
    text, count = re.subn(r'^CONFIG_CMDLINE=.*$',
                          'CONFIG_CMDLINE="earlycon console=ttyAMA0,115200n8 pci=pcie_bus_safe"', text, flags=re.M)
    if count != 1:
        raise SystemExit('Unexpected kernel command line')
    config.write_text(text)
else:
    # Match the read-only factory dbus partition on the observed board.
    dts = target / 'files/arch/arm64/boot/dts/zte/zx279133-zte-g7615v2.dts'
    text = dts.read_text()
    if text.count('label = "preplugin";') != 1:
        raise SystemExit('Unexpected factory partition name')
    dts.write_text(text.replace('preplugin', 'dbus'))

pon = tree / 'package/zte/zte-pon-tools/files/pon.config'
text, count = re.subn(r"^\s*option enabled '1'$", "\toption enabled '0'", pon.read_text(), count=1, flags=re.M)
if count != 1:
    raise SystemExit('Unexpected PON enable default')
pon.write_text(text)

# Let iStoreOS assign its usual LAN management address.
network = tree / 'package/zte/zte-pon-tools/files/99-zte-onu-network'
text, count = re.subn(r'(?m)^uci -q set network\.lan\.ipaddr=192\.168\.1\.1\n', '', network.read_text())
if count != 1:
    raise SystemExit('Unexpected ZTE LAN address default')
network.write_text(text)

# Keep only architecture-wide userspace feeds. Both the target package index
# and the kernel module index would point at an unpublished custom target.
istore = tree / 'package/istoreos-files/Makefile'
text = istore.read_text()
entry = r'\#/\(base\|kmods/.*'
if text.count(entry) != 1:
    raise SystemExit('Unexpected iStoreOS APK feed filter')
istore.write_text(text.replace(entry, r'\#/packages/[^/]*/\(base', 1))
PY

python3 "$project/variants/plan-b-7.4/prepare.py" "$build" "$donor" "$OPENONU_ARCHIVE"
install -m 0644 "$project/config/feeds.conf" "$build/feeds.conf"
install -m 0644 "$project/config/g7615v2-$profile.seed" "$build/.config"
printf 'Prepared G7615 V2 %s target at %s\n' "$profile" "$build"
