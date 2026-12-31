#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-only
# Use the shipping userspace and LuCI sessions on an isolated loopback.
# $1 is an extracted ARM64 image, $2 is the test-only loopback worker.
set -euo pipefail
root=$(realpath "$1")
fixture=$(realpath "$2")
test -x "$fixture"
test -x "$root/usr/libexec/g7615v2/wan-speed"
timeout 75 bwrap --die-with-parent --new-session --unshare-all --uid 0 --gid 0 \
    --ro-bind "$root" / --dev /dev --proc /proc --tmpfs /tmp \
    --ro-bind "$root/etc" /tmp/orig --tmpfs /etc --ro-bind "$fixture" /tmp/test-worker \
    --ro-bind "$root/usr/libexec/g7615v2/wan-speed" /tmp/production \
    --tmpfs /usr/libexec/g7615v2 --clearenv \
    --setenv PATH /usr/sbin:/usr/bin:/sbin:/bin -- /bin/sh -s <<'SH'
set -eu
umask 022
step=bootstrap
trap 'rc=$?; if [ "$rc" != 0 ]; then echo "FAILED $step (HTTP ${code:-none})"; tail -n 6 /tmp/board.log /tmp/web.log /tmp/test-server.log 2>/dev/null | cut -c1-160; fi' EXIT
cp -a /tmp/orig/. /etc/
mkdir -p /tmp/run/ubus /tmp/sysinfo /tmp/lock /tmp/state /tmp/log /tmp/site/cgi-bin
echo zte,g7615v2 > /tmp/sysinfo/board_name
echo 'ZTE ZXHN G7615V2' > /tmp/sysinfo/model
for theme in 30_luci-theme-argon 30_luci-theme-bootstrap 99_theme; do
    sh "/etc/uci-defaults/$theme"
done
# On this namespace there is only lo. Verify netifd's simulated real WAN name
# reaches the worker before substituting the local fixture interface.
cat >/usr/libexec/g7615v2/wan-speed <<'EOF'
#!/bin/sh
[ "$1" = lan1 ] && [ "$#" = 1 ] || exit 1
echo accepted >> /tmp/calls
exec /tmp/test-worker lo
EOF
chmod 755 /usr/libexec/g7615v2/wan-speed
cat >/tmp/site/cgi-bin/hello <<'EOF'
#!/bin/sh
printf 'Content-Type: text/plain\r\n\r\nhello 2.9\n'
EOF
cat >/tmp/site/cgi-bin/download <<'EOF'
#!/bin/sh
size=$(echo "$QUERY_STRING" | sed 's/^size=//;s/&.*//')
printf 'Content-Type: application/octet-stream\r\n\r\n'
head -c "$size" /dev/zero
EOF
cat >/tmp/site/cgi-bin/upload <<'EOF'
#!/bin/sh
size=$(wc -c)
printf 'Content-Type: text/plain\r\n\r\nsize=%d\n' "$size"
EOF
chmod +x /tmp/site/cgi-bin/*
ubusd >/tmp/ubusd.log 2>&1 &
for i in 1 2 3 4 5; do [ ! -S /tmp/run/ubus/ubus.sock ] || break; sleep 1; done
test -S /tmp/run/ubus/ubus.sock
# Only signal the dashboard's presence. The UI and the HTTP handlers are real.
printf '#!/bin/sh\nsleep 120 &\nwait\n' >/tmp/quickstart
chmod 755 /tmp/quickstart
/tmp/quickstart &
cat >/tmp/board.uc <<'UC'
import * as uloop from 'uloop';
import { connect } from 'ubus';
import { access } from 'fs';
uloop.init();
let bus = connect();
let board = bus.publish('system', { board:{ args:{}, call: function(){
    return { hostname:'G7615V2', model:'ZTE ZXHN G7615V2', board_name:'zte,g7615v2',
        rootfs_type:'squashfs', release:{ distribution:'iStoreOS' } };
} } });
let wan = bus.publish('network.interface.wan', { status:{ args:{}, call: function(){
    return {up: !!access('/tmp/wan-up'), l3_device:'lan1'};
} } });
uloop.run();
UC
ucode /tmp/board.uc >/tmp/board.log 2>&1 &
rpcd >/tmp/rpc.log 2>&1 &
uhttpd -f -p 127.0.0.1:8080 -h /www -x /cgi-bin -u /ubus >/tmp/web.log 2>&1 &
uhttpd -f -n 8 -p 127.0.0.1:8889 -h /tmp/site -x /cgi-bin >/tmp/test-server.log 2>&1 &
for i in 1 2 3 4 5; do ubus list | grep -Fxq session && break; sleep 1; done
step=network-object
ubus list | grep -Fxq network.interface.wan
step=login-form
url=http://127.0.0.1:8080/cgi-bin/luci
code=$(curl -sS --max-time 8 -o /tmp/page -w '%{http_code}' "$url/")
grep -q luci_username /tmp/page || { wc -c /tmp/page; head -c 180 /tmp/page; echo; exit 1; }
grep -q luci_password /tmp/page
step=login
grep -q ' /etc tmpfs ' /proc/mounts
umask 077
password=$(hexdump -n 20 -v -e '1/1 "%02x"' /dev/urandom)
test -n "$password"
printf 'root:%s\n' "$password" | /usr/sbin/chpasswd
code=$(curl -sS --max-time 8 -o /tmp/page -c /tmp/cookie -w '%{http_code}' \
    --data "luci_username=root&luci_password=$password" "$url/")
unset password
test "$code" = 302 || { grep -q luci_username /tmp/page && echo 'Login form returned'; tail -4 /tmp/rpc.log; exit 1; }
step=dashboard
curl -fsSL --max-time 8 -b /tmp/cookie -o /tmp/page "$url/admin/quickstart/overview"
grep -q '/admin/network/g7615speed' /tmp/page || { grep -oE 'data-page="[^"]+"|g7615-wan-speedtest|<title>[^<]*' /tmp/page | head; exit 1; }
step=csrf
token=$(sed -n 's/.*window.token = "\([^"]*\)";.*/\1/p' /tmp/page | head -1)
test -n "$token"
endpoint=$url/admin/network/g7615speed
call() { curl -sS --max-time 8 -o /tmp/state.json -w '%{http_code}' "$@" "$endpoint"; }
post() {
    code=$(call -b /tmp/cookie -d "token=$token" -d "action=$1" -d "id=$2")
    if [ "$code" != 200 ]; then echo "FAIL POST $1 HTTP $code"; tail -n 8 /tmp/web.log; exit 1; fi
}
get() { jsonfilter -i /tmp/state.json -e "@.$1"; }
step=auth
code=$(call -d action=start); test "$code" = 403
step=get
code=$(call -b /tmp/cookie); test "$code" = 405
step=token
code=$(call -b /tmp/cookie -d action=start); test "$code" = 403
step=action
code=$(call -b /tmp/cookie -d "token=$token" -d action=bad); test "$code" = 400
step=wan
post start ''
test "$(get error)" = wan
test ! -f /tmp/calls
echo 'PASS real LuCI login, QuickStart token, authentication, POST, CSRF and WAN checks'
touch /tmp/wan-up
step=start
post start ''
id=$(get id)
test -n "$id" || { cat /tmp/state.json; exit 1; }
post start ''
test "$(get id)" = "$id"
step=stale-cancel
post cancel 000
test "$(get error)" = replaced
step=result
for i in $(seq 1 10); do
    post status "$id"
    case "$(get phase)" in connecting|download|upload) sleep 1;; *) break;; esac
done
cat /tmp/state.json; echo
test "$(get phase)" = done
echo 'PASS ARM64 LuCI to real libcurl worker, authenticated result and single-flight'
step=cancel
# Remove just the isolated cooldown in tmpfs so cancellation is tested immediately.
: >/var/run/g7615-wanspeed/lock
post start ''
id=$(get id)
post cancel "$id"
sleep 1
post status "$id"
test "$(get phase)" = cancelled || { cat /tmp/state.json; exit 1; }
echo 'PASS stop requests match the job ID'
step=offline
# Confirm that the production binary cannot invent a result when offline.
: >/var/run/g7615-wanspeed/lock
test "$(/tmp/production lo)" = started
for i in $(seq 1 35); do
    sleep 1
    phase=$(jsonfilter -i /var/run/g7615-wanspeed/state -e '@.phase')
    [ "$phase" = connecting ] || break
done
test "$phase" = error
echo 'PASS production ARM64 binary fails cleanly without a WAN'
SH
