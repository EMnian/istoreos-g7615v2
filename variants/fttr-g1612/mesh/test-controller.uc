// SPDX-License-Identifier: GPL-2.0-only
'use strict';
const assert_ok = (v) => { if (!v) die('controller assertion failed'); };
let changes = [];
let flags = { enabled:'0', fttr_controller:'0', role:'master' };
let aps = [
 { '.name':'guest', network:'guest', mode:'ap', ssid:'Visitor', device:'radio0', key:'fixture-only', encryption:'psk2' },
 { '.name':'lan0', network:'lan', mode:'ap', ssid:'Fixture', device:'radio0', key:'fixture-only', encryption:'sae-mixed' },
 { '.name':'open', network:'lan', mode:'ap', ssid:'Open', device:'radio0', encryption:'none' }
];
const a = '02:00:00:00:00:01';
const b = '02:00:00:00:00:02';
const sta = '02:00:00:00:00:03';
let peer = { al_mac:a, age_sec:1, model:'fixture', map_profile:2, wsc_provisioned:false,
 radios:[{ruid:'r1', channel:1}, {ruid:'r2', channel:36}],
 bss_detail:[{ruid:'r1', bssid:a, ssid:'test'}, {ruid:'r2', bssid:b, ssid:'test'}],
 stas:[{mac:sta, bssid:a, kv_flags:2}] };
let peers = [];
let logs = [];
let rem = 0;
let send = true;
function cursor() {
 return {
	load: () => true,
	get_all: (name, id) => name == 'zte_mesh' ? flags : { disabled:'0' },
	get: (name,id,k) => k ? flags[k] : 'mesh',
	set: (name,id,k,v) => { assert_ok(name=='zte_mesh' && id=='global'); flags[k]=v; },
	commit: (name) => { assert_ok(name=='zte_mesh'); return true; },
	foreach: (name,t,cb) => { for (let ap in aps) cb(ap); }
 };
}
function fake_system(cmd) { push(changes,cmd); return 0; }
function connect() {
 return { call: (object,method,args) => {
	assert_ok(object=='zte.mesh.net');
	if (method=='status') return { l2_ready:true, pair_remaining:rem };
	if (method=='peers_1905') return { peers:peers };
	push(logs, { method:method, args:args });
	if (method=='configure') { rem=args.pair_sec; return { ok:true,pair_remaining:rem }; }
	return { ok:send };
 } };
}
// IMPLEMENTATION
const run = (m,args) => methods[m].call({args:args || {}});
const dash = () => run('get_dashboard');
const sync = () => run('sync',{confirm:true,peer:a,profile:'lan0'});
assert_ok(!dash().enabled && !sync().ok && !length(logs));
assert_ok(run('set_enabled',{enabled:true}).ok && length(changes)==1);
assert_ok(dash().ready && !sync().ok && !length(logs));
peers = [ {al_mac:a,age_sec:1} ];
assert_ok(!sync().ok);
peers = [peer];
assert_ok(length(dash().profiles)==1 && length(dash().moves)==0);
assert_ok(index(sprintf('%J',dash()),'fixture-only')<0);
assert_ok(!run('sync',{confirm:false,peer:a,profile:'lan0'}).ok);
assert_ok(!run('sync',{confirm:true,peer:b,profile:'lan0'}).ok);
assert_ok(!run('sync',{confirm:true,peer:a,profile:'guest'}).ok);
assert_ok(!run('sync',{confirm:true,peer:a,profile:'open'}).ok && !length(logs));
assert_ok(sync().ok && length(logs)==2);
assert_ok(logs[0].args.fttr_target==a && logs[0].args.wps_gate_1905 && logs[0].args.pair_sec==60);
assert_ok(logs[0].args.bss_slots[0].encryption=='sae-mixed' && logs[1].args.cmd=='renew');
assert_ok(!sync().ok && run('cancel').ok && rem==0);
send = false;
assert_ok(!sync().ok && rem==0);
send = true;
peer.wsc_provisioned=true;
assert_ok(length(dash().moves)==1 && run('steer',{sta:sta,target:b}).ok);
assert_ok(logs[-1].args.cmd=='steer' && logs[-1].args.channel==36);
peer.bss_detail[1].ssid='other';
assert_ok(!run('steer',{sta:sta,target:b}).ok);
peer.age_sec=99;
assert_ok(!length(dash().nodes) && !sync().ok);
assert_ok(run('set_enabled',{enabled:false}).ok && !dash().enabled && length(changes)==2);
assert_ok(changes[0]=='/etc/init.d/zte-meshd restart' && changes[1]=='/etc/init.d/zte-meshd stop');
print('PASS: opt-in, profile filtering, no automatic dispatch, consent, target, cancel, error cleanup and roaming\n');
