# SPDX-License-Identifier: GPL-2.0-only
"""Exercise actual ucode selection from the package, including absent optical WAN."""
import subprocess
import sys
from pathlib import Path
code = (Path(sys.argv[1]) / 'luci-app-zte-fttr/root/usr/share/rpcd/ucode/luci.zte_fttr').read_text()
body = code[code.index('function query_upstream_pon'):code.index('function query_fttr_bridge')]
program = """
'use strict';
let fixture = {};
function bus_call(obj, method) { return fixture[obj]; }
function access(path) { return false; }
function has_pon_dual_bob() { return false; }
function read_ponctl_status_json() { return null; }
""" + body + """
function check(low, upper, wired, online) {
    fixture = { 'network.interface.wan':low, 'network.interface.WAN':upper };
    const v = query_upstream_pon({ load: () => false });
    assert(v.online === false);
    assert(v.ethernet_wan === wired);
    assert(v.wan_up === online);
}
const eth = { up: true, device:'lan1', proto:'dhcp' };
const other = { up:true, device:'pon' };
check(null, eth, true, true);
check(eth, null, true, true);
check(other, eth, true, true);
check(other, { up:false, l3_device:'lan1' }, true, false);
check(other, null, false, true);
check(null, null, false, null);
print('PASS: LAN1 Ethernet WAN/wan selection, missing PON, offline and unknown status\\n');
"""
subprocess.run([sys.argv[2], '-'], input=program, text=True, check=True)
