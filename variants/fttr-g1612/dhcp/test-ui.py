#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Exercise the LuCI diagnostic controller offline with no device calls."""
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

files = Path(__file__).resolve().parent / 'package/files'
if len(sys.argv) == 2:
    root = Path(sys.argv[1])
    ctl = root/'usr/share/rpcd/ucode/luci.zte_fttr_dhcp'
    view = root/'www/luci-static/resources/view/zte-fttr/dhcp.js'
    acl = root/'usr/share/rpcd/acl.d/luci-app-zte-fttr-dhcp.json'
else:
    ctl, view, acl = (files / f for f in ['luci.zte_fttr_dhcp', 'dhcp.js', 'acl.json'])
policy = json.loads(acl.read_text())['luci-app-zte-fttr-dhcp']
for mode, methods in [('read',['status']), ('write',['change'])]:
    assert policy[mode] == {'ubus': {'luci.zte_fttr_dhcp': methods}}
code = ctl.read_text().split("from 'fs';")[1].split("return { 'luci.zte_fttr_dhcp':")[0]
code = code.replace('system(', 'call_fixture(')
mock = r"""
'use strict';
let met = 'off', protect = false, online = true, calls = 0, broken = false;
function access(path) { return online && path == '/sys/class/net/br-lan/brif/fttr0'; }
function popen(cmd, mode) {
 let out = met;
 if (index(cmd,'/usr/sbin/fttr-dhcp-guard status') == 0)
    out = protect ? 'configured=on ingress=fttr0 bridge=br-lan\ncounter packets 2 bytes 310 drop comment "fttr-bootreply-v1" # handle 2' :
                    'configured=off ingress=fttr0 bridge=br-lan\nruntime=off';
 return {read: (how) => out, close: () => broken ? 1 : 0};
}
function call_fixture(cmd) {
 calls++;
 if (cmd == '/usr/sbin/fttr-dhcp-meter start') met='4 2 3';
 else if (cmd == '/usr/sbin/fttr-dhcp-meter stop') met='off';
 else if (cmd == '/usr/sbin/fttr-dhcp-guard on --confirm-fttr0-br-lan') protect=true;
 else if (cmd == '/usr/sbin/fttr-dhcp-guard off') protect=false;
 else die('invalid call');
 return 0;
}
"""
tests = """
function check(ok) { if (!ok) die('unexpected state'); }
function act(op, yes) { return change({ args: { action:op,confirm:yes } }).ok; }
check(get_state().meter=='off' && get_state().filter=='off' && calls==0);
check(!act('protect',false) && !act('bad',true) && calls==0);
online=false;
check(!act('start',false) && !act('protect',true) && calls==0);
online=true;
check(act('start',false) && !act('start',false) && calls==1);
let d=get_state();
check(d.requests==4 && d.inbound==2 && d.outbound==3 && d.filter=='off');
check(act('protect',true) && get_state().dropped==2 && get_state().saved=='on');
check(!act('release',false) && calls==2);
online=false;
check(act('release',true) && act('stop',false) && calls==4);
broken=true;online=true;
check(get_state().meter=='unknown' && get_state().filter=='unknown' && !act('protect',true));
print('PASS DHCP RPC permissions, counters, no write on load, opt-in, stale states and offline recovery\\n');
"""
with tempfile.TemporaryDirectory() as temp:
    path = Path(temp)/'offline.uc'
    path.write_text(mock + code + tests)
    subprocess.run([os.environ['UCODE'],path],check=True)

subprocess.run(['node','-e',r"""
const src = require('fs').readFileSync(process.argv[1], 'utf8');
const assert = require('assert/strict');
let write = false, approve = false, calls = [], reads = 0, tick = 0;
let leases = [];
const s={bridged:true, meter:'off',saved:'off',filter:'off'};
const E=(tag,props,kids)=>({tag,props,kids:kids||[],appendChild(el){this.kids.push(el)},removeChild(){this.kids.shift()},get firstChild(){return this.kids[0]}});
const app=new Function('view','rpc','ui','L','window','E','performance',src)(
 {extend:x=>x},{declare:m=>async(...a)=>{
   if(m.method=='status')return {...s};
   if(m.object=='luci-rpc' && m.method=='getDHCPLeases') {
     assert.deepEqual(a,[4]);reads++;
     if(leases === 'denied') throw Error('access denied');
     return {dhcp_leases:leases};
   }
   assert.equal(m.method,'change');calls.push(a);return {ok:true};
 }},
 {createHandlerFn:(_,fn)=>fn,addNotification:()=>{}},{hasViewPermission:()=>write},{confirm:()=>approve},E,{now:()=>tick});
const buttons=t=>!t?.tag?[]:[...(t.tag=='button'?[t]:[]),...t.kids.flatMap(buttons)];
(async()=>{
 const page=app.render(await app.load());
 assert.equal(buttons(page).length,1);
 write=true;
 const box=app.render(await app.load());
 const click=name=>buttons(box).find(b=>b.kids[0]==name).props.click();
 const text=t=>JSON.stringify(t);
 const main=()=>box.kids[1], advanced=()=>box.kids.at(-1);
 const stats=()=>main().kids.find(e=>e.tag==='dl');
 const values=()=>stats().kids.map(row=>row.kids[1].kids[0]);
 assert.equal(stats(),undefined);
 assert.equal(box.props.class,'fttr-address');
 assert.equal(advanced().tag,'details');assert.equal(advanced().props.open,null);
 assert(!text(main()).includes('过滤'));assert(!text(page).includes('开始排查'));
 assert.equal(buttons(advanced())[0].kids[0],'开启过滤');
 advanced().open=true;
 await click('开启过滤');assert.deepEqual(calls,[]);
 approve=true;await click('开启过滤'); assert.deepEqual(calls,[['protect',true]]);
 assert.equal(advanced().props.open,'open');
 await click('开始排查');assert.deepEqual(calls[1],['start',false]);
 Object.assign(s,{meter:'on',inbound:1,filter:'on',saved:'on'});await click('刷新');
 assert.ok(text(main()).includes('检测到从猫侧') && text(main()).includes('停止排查不会关闭过滤'));
 assert.ok(text(main()).includes('重新连接'));
 assert.deepEqual(values(),['—','—','1']);
 assert(!text(advanced()).includes('从猫侧传来的申请'));
 s.inbound=0;s.requests=2;s.outbound=0;await click('刷新看结果');
 assert.ok(text(main()).includes('尚未看到主机回复'));
 assert.deepEqual(values(),['2','0','0']);
 assert.equal(stats().kids.length,3);
 s.outbound=1;s.saved='off';await click('刷新看结果');
 assert.ok(text(main()).includes('核实实际拿到') && text(main()).includes('不一致'));
 approve=false;await click('关闭过滤');assert.equal(calls.length,2);
 approve=true;await click('关闭过滤');assert.deepEqual(calls[2],['release',true]);
 s.bridged=false;await click('停止并清零');assert.deepEqual(calls[3],['stop',false]);
 s.meter='off';s.filter='unknown';s.saved='unknown';await click('刷新看结果');
 assert.equal(stats(),undefined);
 assert.ok(!text(main()).includes('开始排查') && text(main()).includes('未确认'));
 assert.equal(buttons(advanced())[0].props.disabled,'disabled');
 console.log('PASS DHCP visible counters, missing values, hidden filter, simple flow, read-only, advanced settings, confirm/cancel, mismatch and offline recovery');
 const writesBefore = calls.length;
 const mac='02:11:22:33:44:55', alt='02:11:22:33:44:56';
 const phone={macaddr:mac,ipaddr:'192.168.100.47',expires:3600,hostname:'phone'};
 const tablet={macaddr:alt,ipaddr:'192.168.100.48',expires:false,hostname:'phone'};
 Object.assign(s,{meter:'off',bridged:true,filter:'off',saved:'off',requests:20,outbound:20,inbound:0});
 write=false;reads=0;
 const check=app.render(await app.load());
 assert.equal(reads,0);assert(!text(check).includes('核对单台'));
 const refresh=()=>buttons(check)[0].props.click();
 const device=()=>check.kids[2];
 const picker=()=>device().kids[1].kids[0];
 const manual=()=>device().kids[1].kids[1];
 const result=()=>device().kids[2].textContent;
 const choose=value=>{const el=picker();el.value=value;el.props.change()};
 const type=value=>{const el=manual();el.value=value;el.props.input()};
 s.meter='on';leases='denied';await refresh();
 assert(text(device()).includes('无法读取主机租约'));
 assert(text(check.kids[1]).includes('核实实际拿到'));
 leases=null;await refresh();assert(text(device()).includes('无法读取主机租约'));
 leases=[phone,{...tablet,expires:0},{...phone,ipaddr:'192.168.4.999'},
   {...phone,expires:-1},{...phone,macaddr:'ff:ff:ff:ff:ff:ff'},null];
 await refresh();assert.equal(reads,3);assert.equal(picker().kids.length,3);
 assert.equal(buttons(check).length,1);assert.equal(manual().hidden,true);
 choose(mac);assert(result().includes('重连后刷新') && result().includes(phone.ipaddr));
 tick+=30000;leases=[{...phone,expires:3570},tablet];await refresh();
 assert.equal(picker().value,mac);assert(result().includes('未确认本轮是否续租'));
 choose(alt);assert(result().includes('本轮新出现') && result().includes(tablet.ipaddr));
 leases=[{...phone,expires:3600}];await refresh();
 assert.equal(picker().value,alt);assert(result().includes('没有这个 MAC'));
 choose(mac);assert(result().includes('更晚'));
 leases=[{...phone,ipaddr:'192.168.100.70'}];await refresh();
 assert(result().includes('192.168.100.70') && result().includes(phone.ipaddr));
 leases=[phone, {...phone,ipaddr:'192.168.100.71'}];await refresh();
 assert(result().includes('多条匹配租约'));
 leases='denied';await refresh();
 assert(text(device()).includes('无法读取主机租约') && !text(device()).includes(phone.ipaddr));
 leases=[{...tablet,ipaddr:phone.ipaddr}];await refresh();
 assert(result().includes('已查不到') && !result().includes(phone.ipaddr));
 choose('manual');assert.equal(manual().hidden,false);
 type('ff:ff:ff:ff:ff:ff');assert(result().includes('请填写'));
 type(alt.replace(/:/g,'-'));assert(result().includes('本轮新出现'));
 await refresh();assert.equal(picker().value,'manual');assert.equal(manual().value,alt.replace(/:/g,'-'));
 assert(text(device()).includes('实际网关') && text(device()).includes('所在房间'));
 s.meter='off';await refresh();assert(!text(check).includes('核对单台'));
 s.meter='on';await refresh();assert.equal(picker().value,'');
 choose(alt);assert(result().includes('重连后刷新'));await refresh();
 assert(result().includes('未确认本轮是否续租'));
 assert.equal(calls.length,writesBefore);
 console.log('PASS device leases, MAC matching, comparison, expiry, ambiguity, missing ACL, no cross-device inference or extra writes');
})().catch(e=>{console.error(e);process.exit(1)});
""", view],check=True)
