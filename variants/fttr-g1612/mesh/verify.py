#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Test the controller offline with simulated UCI, ubus and procd only."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile

from prepare import prepare, HERE


def verify(archive, ucode):
    with tempfile.TemporaryDirectory(prefix='fttr-mesh-') as tmp:
        lab = Path(tmp)
        prepare(lab, archive)
        ui = lab / 'luci-app-zte-mesh'
        for f in ui.rglob('*.json'):
            json.loads(f.read_text())
        subprocess.run(['node', '--check', *ui.rglob('controller.js')], check=True)
        daemon = lab / 'zte-meshd'
        subprocess.run(['node', HERE / 'test-page.cjs', *ui.rglob('controller.js')], check=True)
        # Execute only the added policy branches with inert fixture structs.
        c = (daemon / 'src/zte_mesh_1905.c').read_text()
        t = (daemon / 'src/zte_mesh_transport.c').read_text()
        acl = json.loads(next(ui.rglob('acl.d/luci-app-zte-mesh.json')).read_text())['luci-app-zte-mesh']
        assert acl['read']['ubus'] == {'luci.zte_mesh': ['get_dashboard']}
        assert acl['write']['ubus'] == {'luci.zte_mesh': ['set_enabled','sync','cancel','recheck','steer']}
        mock = (HERE / 'test-gate.c').read_text()
        h = (daemon / 'src/zte_mesh_1905.h').read_text()
        mock = mock.replace('/* REPORT */', h[h.index('struct i1905_peer_radio {'):h.index('struct i1905_peer {')])
        mock = mock.replace('/* REVIEW */', t[t.index('static bool fttr_recent('):t.index('static int net_i1905_action(')])
        mock = mock.replace('/* PICK */', c[c.index('static bool fttr_complete_bss('):c.index('static void handle_controller_wsc_m1(')])
        mock = mock.replace('/* TX */', t[t.index('static bool fttr_tx_allowed('):t.index('static int l2_eth_tx_cb(')])
        opening = c[c.index('/* The standard controller borrows'):]
        selection = c[c.index('/* G7615V2: discovery never'):]
        clearing = t[t.index('static void close_profile(void)'):]
        mock = mock.replace('/* OPEN */', opening[:opening.index('switch (mtype)')])
        mock = mock.replace('/* SELECT */', selection[:selection.index('if (peer) {')])
        mock = mock.replace('/* CLOSE */', clearing[:clearing.index('static void l2_periodic_cb')])
        (lab / 'gate.c').write_text(mock)
        subprocess.run(['cc', '-std=c11', '-Wall', '-Wextra', '-Werror', lab / 'gate.c', '-o', lab / 'gate'], check=True)
        subprocess.run([lab / 'gate'], check=True)
        init = daemon / 'files/zte-meshd.init'
        assert sorted(p.name for p in init.parent.iterdir()) == ['zte-meshd.init', 'zte_mesh.config']
        assert "option enabled '0'" in (init.parent / 'zte_mesh.config').read_text()
        subprocess.run(['sh', '-n', init], check=True)
        subprocess.run(['sh', '-eu', '-c', '''
            uci(){ case "$3" in *.enabled) echo "$enabled";; *.role) echo "$role";; *) echo "$optin";; esac; }
            procd_open_instance(){ start=$((start+1)); }
            procd_set_param(){ :; }
            procd_close_instance(){ :; }
            . "$1"
            enabled=0; role=master; optin=0; start=0; start_service
            enabled=1; start_service
            optin=1; role=agent; start_service
            test "$start" = 0
            role=master; start_service
            test "$start" = 1
        ''', 'test', init], check=True)
        rpc = next(ui.rglob('luci.zte_mesh'))
        subprocess.run([ucode, '-cdynlink=uci,dynlink=ubus', '-o', lab / 'rpc.bc', rpc], check=True)
        body = rpc.read_text().split("import { connect } from 'ubus';")[1].split("return { 'luci.zte_mesh': methods };")[0]
        body = body.replace('system(', 'fake_system(')
        check = (HERE / 'test-controller.uc').read_text().replace('// IMPLEMENTATION', body)
        (lab / 'fixture.uc').write_text(check)
        subprocess.run([ucode, lab / 'fixture.uc'], check=True)
        print('PASS: package assembly, JS, JSON, ucode, default-off and existing UCI role guard')


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit('usage: verify.py <openonu-r22.tar.gz> <host-ucode>')
    verify(*sys.argv[1:])
