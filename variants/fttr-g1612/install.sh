#!/usr/bin/env bash
# Run only in a freshly prepared plan-B 7.4 tree with the new LuCI resource key.
set -euo pipefail
here=$(cd -- "$(dirname -- "$0")" && pwd)
test "$(cat .g7615v2-profile)" = sysupgrade
test -f .plan-b-scratch
test -s .config
grep -Fxq 'G7615V2_BUILD=2026123008' package/g7615v2-addons/g7615v2-openclash/openclash.env
grep -Fq -- '-g7615v2-2026123008`' files/usr/share/ucode/luci/template/view.ut
sh "$here/enable-wnm.sh"
python3 -B "$here/prepare-all.py" "$PWD/package/zte" "${OPENONU_ARCHIVE:?supply openonu-r22.tar.gz}"
packages=(zte-meshd luci-app-zte-mesh zte-fttr-dhcp-guard kmod-nft-bridge)
for p in "${packages[@]}"; do
    sed -i -E "/^(# )?CONFIG_PACKAGE_${p}( |=)/d" .config
    printf 'CONFIG_PACKAGE_%s=y\n' "$p" >> .config
done
make defconfig
for p in "${packages[@]}" nftables-json zte-fttrd luci-app-zte-fttr; do
    grep -Fx "CONFIG_PACKAGE_${p}=y" .config
done
