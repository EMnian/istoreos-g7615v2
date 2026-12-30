#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-only
# Test the firmware web server on an isolated loopback, with no device nodes.
set -euo pipefail
root=$(realpath "${1:?extracted rootfs required}")
test -x "$root/usr/sbin/uhttpd"
test -f "$root/www/luci-static/resources/view/zte-fttr/dhcp.js"
timeout 40 bwrap --die-with-parent --unshare-all --uid 0 --gid 0 --new-session \
  --ro-bind "$root" / --dev /dev --proc /proc --tmpfs /tmp \
  --ro-bind "$root/etc" /tmp/original-etc --tmpfs /etc --clearenv \
  --setenv PATH /usr/sbin:/usr/bin:/sbin:/bin -- /bin/sh -s <<'SH'
set -eu
cp -a /tmp/original-etc/. /etc/
mkdir -p /tmp/run/ubus /tmp/sysinfo /tmp/lock /tmp/state /tmp/log
echo zte,g7615v2 > /tmp/sysinfo/board_name
echo 'ZTE ZXHN G7615V2' > /tmp/sysinfo/model
ubusd >/tmp/ubusd.log 2>&1 &
for i in 1 2 3 4 5; do [ ! -S /tmp/run/ubus/ubus.sock ] || break; sleep 1; done
test -S /tmp/run/ubus/ubus.sock
rpcd >/tmp/rpcd.log 2>&1 &
uhttpd -f -p 127.0.0.1:8080 -h /www >/tmp/uhttpd.log 2>&1 &
for i in 1 2 3 4 5; do
  if ubus list | grep -Fxq luci.zte_mesh; then break; fi
  sleep 1
done
for path in view/zte-fttr/overview.js view/zte-fttr/provision.js view/zte-fttr/optical.js \
  view/zte-fttr/dhcp.js view/zte-mesh/controller.js zte-fttr/zte-fttr.css zte-fttr/gateway.svg \
  zte-fttr/api.js zte-fttr/panel.js; do
    url=/luci-static/resources/$path
    status=$(curl -q -sS --noproxy '*' --max-time 3 -o /tmp/asset -w '%{http_code}' "http://127.0.0.1:8080$url")
    echo "$path HTTP $status"
    test "$status" = 200
    cmp -s /tmp/asset "/www$url"
done
for api in zte_mesh zte_fttr_dhcp zte_fttr; do
    method=get_dashboard
    if [ "$api" = zte_fttr_dhcp ]; then method=status; fi
    ubus call "luci.$api" "$method" '{}' >/tmp/status
    test -s /tmp/status
    echo "PASS read-only RPC luci.$api $method"
done
SH
