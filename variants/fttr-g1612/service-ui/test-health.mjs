// SPDX-License-Identifier: GPL-2.0-only
// Check both the functional data and the allowlist of the local text export.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
const res = file => readFileSync(join(process.argv[2], 'luci-app-zte-fttr/htdocs/luci-static/resources', file), 'utf8');
const panel = Function('baseclass', res('zte-fttr/panel.js').replace('boot: boot,', 'wanLabel: wanLabel, boot: boot,'))({ extend:v=>v });
const src = res('view/zte-fttr/overview.js');
const { reportText, rate, ports } = Function('panel', src.split('return view.extend(')[0] +
    '\nreturn {reportText,rate,ports};')(panel);
const olt = {hw_ready:true, laser_on:true, online_count:1, bip_recent:19, bip_span_s:42};
assert.deepEqual(panel.backhaul(olt), ['有误码','近 42 秒 BIP 误码 19 次','warn']);
for(const patch of [{online_count:0},{laser_on:false},{hw_ready:false},{bip_recent:null},{bip_recent:-1},
    {bip_recent:'2'},{bip_span_s:61},{bip_span_s:0},{bip_span_s:null}])
    assert.equal(panel.backhaul({...olt,...patch})[2],'muted');
assert.equal(panel.backhaul({...olt,bip_recent:0,bip_span_s:2})[0],'采样中');
assert.equal(panel.backhaul({...olt,bip_recent:0})[0],'未见误码');
for (const [speed,label] of [[2500,'2.5 Gbps'],[1000,'1 Gbps'],[100,'100 Mbps'],[null,'已连接']]) {
    assert.equal(panel.wanLabel({wan_up:true,speed_mbps:speed}),label);
    assert.equal(panel.wanLabel({wan_up:false,speed_mbps:speed}),'未连接');
}
const a={port:1,link:true,speed_mbps:100,max_speed_mbps:2500,observed_age_s:1};
assert.equal(rate(a)[1],'warn');
assert.equal(rate({...a,max_speed_mbps:0})[0],'100 Mbps');
assert.equal(rate({...a,link:false})[0],'未连接');
for (const speed of [0,undefined,NaN,'100',555,-1,'SECRET'])
    assert.deepEqual(rate({...a,speed_mbps:speed}),['已连接，速率待确认','muted']);
for (const age of [91,undefined,-1,null])
    assert.deepEqual(rate({...a,observed_age_s:age}), ['状态待确认','muted']);
const room={sn:'SECRET',alias:'SECRET',online:true,blocked:false,model:'SECRET',ssid:'SECRET',
    auth_state:'open',state:'OMCI_SYNCED',omci_diag:{issue:'none',finished:true,uni_count:2,mib_complete:true},
    unis:[a,{...a,port:2,speed_mbps:0}],losses_60s:3,timeouts_60s:4};
for(const patch of [{online:false},{blocked:true},{omci_diag:{uni_count:0}}])
    assert.equal(ports({...room,...patch}).length,0);
const txt=reportText({config:{enabled:true,loid:'SECRET'},service_running:true,olt,onus:[room],
    upstream_pon:{ethernet_wan:true,speed_mbps:2500,wan_ip:'192.0.2.1'},datapath:{in_br_lan:true}},
    {meter:'on',inbound:8,outbound:2,requests:5,leases:['SECRET']},
    {ready:true,enabled:true,profiles:[{ssid:'SECRET'}],nodes:[{agent:true,id:'02:00:00:00:00:01',key:'SECRET'}]});
assert.match(txt,/BIP 误码 19 次/);
assert.match(txt,/失联 3 次 · 下发超时 4 次/);
assert.match(txt,/从猫方向回复 8/);
assert.match(txt,/兼容直连节点 1/);
assert.match(txt,/UNI 1 +100 Mbps · 低于端口上限/);
assert.match(txt,/UNI 2 +已连接，速率待确认/);
assert.doesNotMatch(txt,/SECRET|192\.0\.2\.1|02:00:|undefined|NaN|\b0 Mbps/);
assert.match(reportText({},{},{}),/地址排查  未知.*高级过滤  未知/);
console.log('PASS: optical sampling validity, real WAN rate, stale/offline ports, unknown speeds and report privacy');
const placeholder = reportText({olt:{laser_on:false,tx_dbm:2.25},onus:[{...room,olt_rx_dbm:-40}]},{},{});
assert.match(placeholder,/发光功率  未知/);
assert.match(placeholder,/主猫收光  未知/);
assert.doesNotMatch(placeholder,/-40\.00|2\.25/);
