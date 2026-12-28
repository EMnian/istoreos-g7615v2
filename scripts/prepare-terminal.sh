#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-only
# Use a local recipe for this dedicated build. Keep the upstream feed unchanged.
set -euo pipefail
[[ $# == 1 && -f "$1/.g7615v2-build-tree" && $(cat "$1/.g7615v2-profile") = sysupgrade ]] || exit 2
project=$(cd -- "$(dirname -- "$0")/.." && pwd)
cd "$1"
source_dir=$PWD/feeds/packages/utils/ttyd
link=package/feeds/packages/ttyd
managed=$PWD/.g7615v2-ttyd/ttyd
[[ -L "$link" && ( $(realpath "$link") = "$source_dir" || $(realpath "$link") = "$managed" ) ]]
[[ ! -L "$PWD/.g7615v2-ttyd" && ! -L "$managed" ]]
if [[ -e "$managed" ]]; then test -f "$managed/.g7615v2-managed"; fi
grep -Fxq 'PKG_VERSION:=1.7.7' "$source_dir/Makefile"
grep -Fxq 'PKG_RELEASE:=1' "$source_dir/Makefile"
mkdir -p "$managed"
touch "$managed/.g7615v2-managed"
cp -R "$source_dir/." "$managed/"
install -m 0644 "$project/addons/ttyd/110-g7615v2-lan.patch" "$managed/patches/"
install -m 0644 "$project/addons/ttyd/ttyd.config" "$managed/files/"
install -m 0755 "$project/addons/ttyd/"{ttyd.init,terminal-login} "$managed/files/"
python3 - "$managed/Makefile" <<'PY'
from pathlib import Path
import sys
makefile = Path(sys.argv[1])
text = makefile.read_text()
marker = "\t$(INSTALL_BIN) ./files/ttyd.init $(1)/etc/init.d/ttyd\n"
if text.count(marker) != 1 or text.count("+libwebsockets-full") != 1:
    raise SystemExit("Review upstream ttyd recipe")
text = text.replace("PKG_RELEASE:=1\n", "PKG_RELEASE:=2\n")
text = text.replace("+libwebsockets-full", "+libwebsockets-full +openssl-util +libopenssl-conf")
text = text.replace(marker, marker + "\t$(INSTALL_DIR) $(1)/usr/libexec/g7615v2\n"
                    "\t$(INSTALL_BIN) ./files/terminal-login $(1)/usr/libexec/g7615v2/terminal-login\n")
makefile.write_text(text)
PY
ln -sfn "$managed" "$link"
