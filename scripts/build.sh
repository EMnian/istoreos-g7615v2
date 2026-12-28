#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-only
set -euo pipefail
umask 022

project=$(cd -- "$(dirname -- "$0")/.." && pwd)
if [[ $# -lt 1 || $# -gt 2 || ! -f "$1/.g7615v2-build-tree" ]]; then
    printf 'Usage: %s <configured build tree> [jobs]\n' "$0" >&2
    exit 2
fi
if [[ $(uname -s) != Linux || $(id -u) == 0 ]]; then
    printf 'Build as a regular user on a case-sensitive Linux filesystem.\n' >&2
    exit 1
fi

cd -- "$1"
jobs=${2:-$(nproc)}
grep -Fqx 'CONFIG_TARGET_zte_zx279133_DEVICE_zte_g7615v2=y' .config
profile=ram
if [[ -f .g7615v2-profile ]]; then
    profile=$(cat .g7615v2-profile)
fi
case "$profile" in
    ram)
        grep -Fqx 'CONFIG_TARGET_ROOTFS_INITRAMFS_SEPARATE=y' .config
        verify=verify-image.sh
        ;;
    sysupgrade)
        grep -Fqx 'CONFIG_TARGET_ROOTFS_SQUASHFS=y' .config
        grep -Fqx 'CONFIG_NAND_SUPPORT=y' .config
        if grep -Fqx 'CONFIG_TARGET_ROOTFS_INITRAMFS=y' .config; then exit 1; fi
        verify=verify-sysupgrade.py
        ;;
    *) exit 2 ;;
esac
make download -j"$jobs"
make -j"$jobs" V=s
"$project/scripts/$verify" "$PWD/bin/targets/zte/zx279133"
