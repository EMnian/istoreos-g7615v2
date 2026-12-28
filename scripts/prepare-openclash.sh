#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-only
set -euo pipefail
umask 022
project=$(cd -- "$(dirname -- "$0")/.." && pwd)
[[ $# = 1 && -f "$1/.g7615v2-build-tree" && $(cat "$1/.g7615v2-profile") = sysupgrade ]] || exit 2
cd -- "$1"
source "$project/config/openclash.env"
[[ $G7615V2_BUILD =~ ^[1-9][0-9]{9}$ ]]
[[ $G7615V2_REPO =~ ^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$ ]]
[[ $(sed -n '2p' "$project/config/ota-release.pub") =~ ^RW[A-Za-z0-9+/]{54}$ ]]
[[ $(wc -l < "$project/config/ota-release.pub") -eq 2 ]]
mkdir -p dl
work=$(mktemp -d "$PWD/.g7615-addons.XXXXXX")
trap 'rm -rf -- "$work"' EXIT
verified_download() {
    local url=$1 name=$2 sha=$3
    if [[ ! -f dl/$name ]]; then
        curl -q --proto '=https' --proto-redir '=https' --retry 3 -fsSL "$url" -o "$work/$name"
        echo "$sha  $work/$name" | sha256sum -c -
        mv "$work/$name" "dl/$name"
    fi
    echo "$sha  dl/$name" | sha256sum -c -
}
src="openclash-${OPENCLASH_COMMIT:0:10}.tar.gz"
gz="mihomo-linux-arm64-v$MIHOMO_VERSION.gz"
verified_download "https://codeload.github.com/vernesong/OpenClash/tar.gz/$OPENCLASH_COMMIT" "$src" "$OPENCLASH_SHA256"
verified_download "https://github.com/MetaCubeX/mihomo/releases/download/v$MIHOMO_VERSION/$gz" "$gz" "$MIHOMO_GZ_SHA256"
tar -xzf "dl/$src" --strip-components=1 -C "$work" "OpenClash-$OPENCLASH_COMMIT/luci-app-openclash"
app=$work/luci-app-openclash
grep -Fxq "PKG_VERSION:=$OPENCLASH_VERSION" "$app/Makefile"
# po2lmo must be available before the upstream Build/Prepare target runs.
sed -i '/^PKG_NAME:=/a PKG_BUILD_DEPENDS+=luci-base/host' "$app/Makefile"
pkg=$work/g7615v2-openclash
cp -R "$project/addons/g7615v2-openclash" "$pkg"
install -m 0644 "$project/config/openclash.env" "$pkg/"
install -m 0644 "$project/config/ota-release.pub" "$pkg/"
gzip -dc "dl/$gz" > "$pkg/mihomo"
echo "$MIHOMO_SHA256  $pkg/mihomo" | sha256sum -c -
dest=package/g7615v2-addons
if [[ -d .g7615-disabled && ! -L .g7615-disabled && -f .g7615-disabled/.g7615v2-managed ]]; then
    mv .g7615-disabled "$work/previous-disabled"
fi
if [[ -e $dest ]]; then
    [[ -f $dest/.g7615v2-managed && ! -L $dest ]]
    mv "$dest" "$work/previous"
fi
mkdir "$dest"
touch "$dest/.g7615v2-managed"
mv "$app" "$pkg" "$dest/"
