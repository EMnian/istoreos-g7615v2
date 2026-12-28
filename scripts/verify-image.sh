#!/usr/bin/env sh
# SPDX-License-Identifier: GPL-2.0-only
set -eu

if [ "$#" -ne 1 ]; then
    printf 'Usage: %s <bin/targets/zte/zx279133 directory>\n' "$0" >&2
    exit 2
fi

exec python3 "$(dirname "$0")/verify-ram.py" "$1"
