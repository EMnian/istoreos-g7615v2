#!/bin/sh
# One known pinned iStoreOS 25.12 input. Keep wpad-basic and all other options.
set -eu
file=package/network/services/hostapd/files/hostapd-basic.config
test -f "$file" && test ! -L "$file"
grep -Fxq CONFIG_PACKAGE_wpad-basic-mbedtls=y .config
echo "127291e9d9e0389be04f17698705a12e779097a64557a6df279548382483cc19  $file" | sha256sum -c -
sed -i 's/^#CONFIG_WNM=y$/CONFIG_WNM=y/' "$file"
grep -Fx CONFIG_WNM=y "$file"

