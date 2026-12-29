#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# Read-only G7615V2 status. No mounts, sysfs writes, service restarts or packets.
set -u
export LC_ALL=C
name=$(cat /tmp/sysinfo/board_name 2>/dev/null || :)
case "$name" in
    zte,g7615v2|zte,zxhn-g7615v2) ;;
    *) echo 'Expected G7615V2 board ID' >&2; exit 2 ;;
esac
printf 'board=%s\nkernel=%s\n' "$name" "$(uname -r)"
for prefix in /rom ''; do
    if [ -f "$prefix/usr/libexec/g7615v2/openclash.env" ]; then
        grep -E '^G7615V2_BUILD=[1-9][0-9]{9}$' "$prefix/usr/libexec/g7615v2/openclash.env" || :
        break
    fi
done
if [ -r /proc/mtd ]; then
    awk '/^mtd[0-9]+:/ {total++} /"wlan"$/ {wlan++} END {printf "mtd_count=%u wlan_partition=%u\n",total,wlan}' /proc/mtd
else
    echo 'mtd_count=unavailable'
fi
if [ -s /tmp/zte-wlan/mt7916_eeprom.bin ]; then
    echo 'mt7916_staged_eeprom=present'
else
    echo 'mt7916_staged_eeprom=not_observed'
fi
count=0
for phy in /sys/class/ieee80211/phy[0-9]*; do
    [ -d "$phy" ] && count=$((count+1))
done
printf 'phys=%u\n' "$count"
for mod in mt7915e mt76 npu; do
    if [ -d "/sys/module/$mod" ]; then
        printf '%s=loaded\n' "$mod"
    else
        printf '%s=not_observed\n' "$mod"
    fi
done
for opt in en hw_reorder reorder_heal dyn_amsdu_en host_tok_cap_en host_light_wmm_en ps_clamp_kbps; do
    value=$(cat "/sys/module/mt7915e/parameters/zte_woe_$opt" 2>/dev/null || :)
    case "$value" in
        Y|N) ;;
        ''|*[!0-9]*) value=unavailable ;;
    esac
    printf 'zte_woe_%s=%s\n' "$opt" "$value"
done
found=0
for phy in /sys/kernel/debug/ieee80211/phy[0-9]*; do
    dir=$phy/mt76
    [ -r "$dir/zte_woe_audit" ] || continue
    found=1
    printf 'woe_phy=%s\n' "${phy##*/}"
    # Only export aggregate numeric counters. Some other lines contain station IDs.
    if ! awk '
        /^state=/ || /^eq[45]_/ || /^audit_result=/ || /^smoothness:/ || /^telemetry:/ {
            gsub(/[(),]/," ")
            for (i=1; i<=NF; i++) {
                if ($i ~ /^audit_result=(PASS|FAIL)$/ ||
                    $i ~ /^(active|dual_hif|active_sessions|hw_ba_active|sw_ba_active|dual_owner_err|hw_to_sw_downgrades|sw_fallback_trips|host_tok_thr|host_light_vi|dyn_amsdu|t8|t2|off|down|up)=[0-9]+$/) {
                    print $i
                    seen++
                }
            }
        }
        END {if (!seen) exit 1}
    ' "$dir/zte_woe_audit" 2>/dev/null; then
        echo 'woe_audit=unavailable'
    fi
    if ! awk '
        /^params:/ || /^heal:/ {
            for (i=1; i<=NF; i++) {
                if ($i ~ /^(reorder_ready|hw2sw|sw2hw|sw2hw_fail)=[0-9]+$/) {
                    print $i
                    seen++
                }
            }
        }
        END {if (!seen) exit 1}
    ' "$dir/zte_woe_reorder" 2>/dev/null; then
        echo 'woe_reorder=unavailable'
    fi
done
if [ "$found" = 0 ]; then
    echo 'woe_audit=unavailable'
fi
if [ "$(uci -q get network.wan.device 2>/dev/null || :)" = lan1 ]; then
    echo 'wan_device=lan1'
    speed=$(cat /sys/class/net/lan1/speed 2>/dev/null || :)
    case "$speed" in ''|*[!0-9]*) speed=unavailable ;; esac
    printf 'lan1_link_mbps=%s\n' "$speed"
fi
