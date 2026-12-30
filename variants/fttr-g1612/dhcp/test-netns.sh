#!/usr/bin/env bash
# Run only in a new disposable Linux network namespace with no external links.
set -euo pipefail
test -n "$ORIGNET" && test "$(readlink /proc/self/ns/net)" != "$ORIGNET"
test "$(ls /sys/class/net)" = lo
test -z "$(nft list tables bridge)"
umask 077
d=$(mktemp -d)
trap 'rm -f "$d/meter" "$d/guard";rmdir "$d" || :' EXIT
sed "s@/var/lock@$d@g" "$1" > "$d/meter"
sed -n '/^create table bridge /,/^NFT$/p' "$2" | sed '$d' >"$d/guard"
ip link add br-lan type bridge
ip link set br-lan up
ip link add fttr0 type veth peer name room
ip link add lan3 type veth peer name wired
for dev in fttr0 lan3; do
 ip link set "$dev" master br-lan
 ip link set "$dev" up
done
ip link set room up
ip link set wired up
ip addr add 192.0.2.1/24 dev br-lan
ip addr add 192.0.2.2/24 dev room
ip addr add 192.0.2.3/24 dev wired
meter(){ sh "$d/meter" "$@"; }
test "$(meter status)" = off
meter start
meter start
nft -a -n list table bridge zte_fttr_dhcp_meter
test "$(meter status)" = '0 0 0'
send(){
 python3 - "$@" <<'PY'
import socket,sys
iface,ip,op=sys.argv[1:]
sock=socket.socket(socket.AF_INET,socket.SOCK_DGRAM)
sock.setsockopt(socket.SOL_SOCKET,socket.SO_BINDTODEVICE,iface.encode())
sock.setsockopt(socket.SOL_SOCKET,socket.SO_BROADCAST,1)
sock.bind((ip,68 if op=='1' else 67))
sock.sendto(bytes([int(op)])+bytes(235)+bytes.fromhex('63825363')+bytes(48),('192.0.2.255',67 if op=='1' else 68))
PY
}
check_count(){
 sleep .15
 read -r a b c <<<"$(meter status)"
 echo "observed: $a $b $c; expected: $*"
 test "$a $b $c" = "$*"
}
send room 192.0.2.2 1
check_count 1 0 0
send br-lan 192.0.2.1 2
check_count 1 0 1
send room 192.0.2.2 2
check_count 1 1 1
nft -f "$d/guard"
send room 192.0.2.2 2
check_count 1 2 1
send br-lan 192.0.2.1 2
check_count 1 2 2
send wired 192.0.2.3 1
check_count 1 2 2
meter stop
meter stop
test "$(meter status)" = off
nft -n list table bridge zte_fttr_dhcp_guard |grep -E 'counter packets 1 bytes [0-9]+ drop'
nft 'create table bridge zte_fttr_dhcp_meter { comment "foreign"; }'
! meter stop
nft list table bridge zte_fttr_dhcp_meter |grep -F 'foreign'
echo 'PASS: isolated bridge, counters, protection, repeated start/stop, foreign table preserved.'
