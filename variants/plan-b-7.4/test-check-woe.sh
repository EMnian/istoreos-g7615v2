#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-only
# Run the read-only probe with the sysupgrade image's own BusyBox and UCI.
set -euo pipefail
[[ $# = 1 && -s "$1" && "$(id -u)" != 0 ]] || exit 2
here=$(cd -- "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
tar -xOf "$1" sysupgrade-zte_g7615v2/root > "$tmp/r.sq"
unsquashfs -no-xattrs -no-progress -d "$tmp/root" -excludes "$tmp/r.sq" dev/console >/dev/null
mkdir -p "$tmp"/{sys,proc,config,tmp/sysinfo,tmp/.uci}
touch "$tmp/tmp/probe"
printf "config interface 'wan'\n\toption device 'lan1'\n" > "$tmp/config/network"
probe() {
    timeout 12 bwrap --die-with-parent --new-session --unshare-all --uid 0 --gid 0 \
        --ro-bind "$tmp/root" / --dev /dev --ro-bind "$tmp/tmp" /tmp \
        --ro-bind "$tmp/sys" /sys --ro-bind "$tmp/proc" /proc --ro-bind "$tmp/config" /etc/config \
        --ro-bind "$here/check-woe.sh" /tmp/probe \
        --clearenv --setenv PATH /usr/sbin:/usr/bin:/sbin:/bin -- /bin/sh /tmp/probe
}
echo not-this-board > "$tmp/tmp/sysinfo/board_name"
ret=0
probe >"$tmp/wrong" 2>&1 || ret=$?
[[ "$ret" = 2 ]] && grep -Fqx 'Expected G7615V2 board ID' "$tmp/wrong" || { cat "$tmp/wrong"; exit 1; }
echo zte,g7615v2 > "$tmp/tmp/sysinfo/board_name"
probe > "$tmp/no-radio"
for row in phys=0 mt7915e=not_observed zte_woe_en=unavailable woe_audit=unavailable; do
    grep -Fxq "$row" "$tmp/no-radio"
done
cd "$tmp"
mkdir -p sys/class/{net/lan1,ieee80211/{phy0,phy1}} sys/module/{mt7915e/parameters,mt76,npu} tmp/zte-wlan
echo 2500 > sys/class/net/lan1/speed
echo 'mock-nonempty' > tmp/zte-wlan/mt7916_eeprom.bin
echo 'mtd3: 00200000 00020000 "wlan"' > proc/mtd
for key in en hw_reorder reorder_heal dyn_amsdu_en host_tok_cap_en host_light_wmm_en; do
    echo Y >sys/module/mt7915e/parameters/zte_woe_"$key"
done
echo 512 >sys/module/mt7915e/parameters/zte_woe_ps_clamp_kbps
dir=sys/kernel/debug/ieee80211/phy0/mt76
mkdir -p "$dir"
cat >"$dir/zte_woe_audit" <<'LAB'
state=ACTIVE(3) active=1 topo=EXAMPLE engine=ON dual_hif=1 undisclosed=MASKED
eq4_hw_reorder: ok=1 active_sessions=6
eq5_reorder_wa: ok=1 hw_ba_active=6 sw_ba_active=1 dual_owner_err=0
smoothness: host_tok_thr=9 host_light_vi=15 dyn_amsdu=1(t8=2,t2=3,off=1,down=10,up=3) device=MASKED
audit_result=PASS eq1_rx_slab=1 eq2_tx_token=1
LAB
cat >"$dir/zte_woe_reorder" <<'LAB'
params: hw_reorder=1 heal=1 sw_hold_s=60 desync_ms=200 reorder_ready=1
heal: hw2sw=3 sw2hw=2 sw2hw_fail=1
stations: addr=MASKED
LAB
probe >active
if grep -q 'MASKED' active; then exit 1; fi
expected=$(grep -xE 'G7615V2_BUILD=[1-9][0-9]{9}' "$here/candidate.env")
[[ "$expected" =~ ^G7615V2_BUILD=[1-9][0-9]{9}$ ]]
for row in "$expected" phys=2 'mtd_count=1 wlan_partition=1' \
        mt7916_staged_eeprom=present mt7915e=loaded npu=loaded zte_woe_en=Y \
        zte_woe_ps_clamp_kbps=512 zte_woe_dyn_amsdu_en=Y zte_woe_host_tok_cap_en=Y \
        active=1 dual_hif=1 active_sessions=6 hw_ba_active=6 sw_ba_active=1 host_tok_thr=9 \
        host_light_vi=15 dyn_amsdu=1 t8=2 t2=3 off=1 down=10 up=3 audit_result=PASS \
        reorder_ready=1 hw2sw=3 sw2hw=2 sw2hw_fail=1 wan_device=lan1 lan1_link_mbps=2500; do
    grep -Fxq "$row" active || { echo "Missing $row"; cat active; exit 1; }
done
echo 'PASS read-only probe in packaged ARM64 shell, mock board identity, missing debugfs, WOE, aggregate counters, redaction, WAN speed'
