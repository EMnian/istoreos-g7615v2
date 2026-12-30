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
const local_ap = '02:00:00:00:00:04';
const local_sta = '02:00:00:00:00:05';
const clients = {};
let api = true, err = null;
clients[local_sta] = { assoc: true, authorized: true, extended_capabilities: [0,0,8] };
aps[1].bss_transition = '1';
aps[1].ssid = 'test';
push(aps, { '.name':'lan1', network:['lan'], mode:'ap', ssid:'five', device:'radio1', key:'other-fixture', encryption:'sae' });
push(aps, { '.name':'hidden', network:'lan', mode:'ap', ssid:'invisible', device:'radio1', hidden:'1', key:'hidden-fixture', encryption:'sae' });
function connect() {
 return {
	list: (obj) => api ? [{bss_transition_request:{addr:3,neighbors:1}}] : [{}],
	error: () => err,
	call: (object,method,args) => {
	if (object=='network.wireless') return {radio0:{up:true,interfaces:[
		{section:'lan0',ifname:'phy0-ap0'}, {section:'guest',ifname:'guest'},
		{section:'hidden',ifname:'hidden'}]}};
	if (object=='hostapd.phy0-ap0') {
		if (method=='get_status') return { status:'ENABLED', ssid:'test', bssid:local_ap, channel:6, freq:2437 };
		if (method=='get_clients') return { clients:clients };
		assert_ok(method=='bss_transition_request');
		push(logs,{method:method,args:args});
		return null;
	}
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
const sync = () => run('sync',{confirm:true,peer:a,profile2:'lan0',profile5:'lan1',name2:'test',name5:'five'});
const home = () => run('steer',{confirm:true,sta:sta,current:a,target:local_ap});
const away = () => run('steer',{confirm:true,sta:local_sta,current:local_ap,target:a});
assert_ok(!dash().enabled && !sync().ok && !length(logs));
assert_ok(run('set_enabled',{enabled:true}).ok && length(changes)==1);
assert_ok(dash().ready && !sync().ok && !length(logs));
peers = [ {al_mac:a,age_sec:1} ];
assert_ok(!sync().ok);
peers = [peer];
assert_ok(!sync().ok);
peer.fttr_direct=true;
assert_ok(length(dash().profiles)==2 && length(dash().moves)==0);
assert_ok(index(sprintf('%J',dash()),'fixture')>=0 && index(sprintf('%J',dash()),'fixture-only')<0);
assert_ok(!run('sync',{confirm:false,peer:a,profile2:'lan0',name2:'test'}).ok);
assert_ok(!run('sync',{confirm:true,peer:b,profile2:'lan0',name2:'test'}).ok);
assert_ok(!run('sync',{confirm:true,peer:a,profile2:'lan0',name2:'old-name'}).ok);
assert_ok(!run('sync',{confirm:true,peer:a,profile2:'guest',name2:'Visitor'}).ok);
assert_ok(!run('sync',{confirm:true,peer:a,profile2:'hidden',name2:'invisible'}).ok);
assert_ok(!run('sync',{confirm:true,peer:a,profile2:'open',name2:'Open'}).ok && !length(logs));
assert_ok(sync().ok && length(logs)==2);
assert_ok(logs[0].args.fttr_target==a && logs[0].args.wps_gate_1905 && logs[0].args.pair_sec==60);
assert_ok(logs[0].args.bss_slots[0].encryption=='sae-mixed' && logs[1].args.cmd=='renew' && logs[1].args.dst_mac==a);
assert_ok(logs[0].args.bss_slots[0].band_mask==1 && logs[0].args.bss_slots[1].band_mask==2 &&
	logs[0].args.bss_slots[1].encryption=='sae');
assert_ok(!sync().ok && run('cancel').ok && rem==0);
assert_ok(run('sync',{confirm:true,peer:a,profile2:'lan0',profile5:'lan0',name2:'test',name5:'test'}).ok);
assert_ok(length(logs[-2].args.bss_slots)==1 && logs[-2].args.bss_slots[0].band_mask==3);
assert_ok(run('cancel').ok);
assert_ok(run('sync',{confirm:true,peer:a,profile5:'lan1',name5:'five'}).ok);
assert_ok(length(logs[-2].args.bss_slots)==1 && logs[-2].args.bss_slots[0].band_mask==2);
assert_ok(run('cancel').ok);
assert_ok(!run('sync',{confirm:true,peer:a,profile2:'lan0',profile5:'lan1',name2:'test',name5:'test'}).ok);
send = false;
assert_ok(!sync().ok && rem==0);
send = true;
peer.wsc_provisioned=true;
peer.fttr_requested=3; peer.fttr_sent=1; peer.fttr_no_sae=2;
peer.fttr_ssid2='test'; peer.fttr_ssid5='five'; peer.fttr_bss_age=1;
peer.radios[0].band=0; peer.radios[0].band_verified=true;
peer.radios[1].band=1; peer.radios[1].band_verified=true;
assert_ok(!length(dash().moves) && dash().nodes[0].check5=='未声明 SAE，已拒绝降级');
peer.fttr_observed=1;
assert_ok(dash().nodes[0].check2=='新报告中名称一致');
peer.fttr_nack=true; peer.fttr_nack_code=12;
assert_ok(!length(dash().moves) && dash().nodes[0].check2=='节点返回拒绝，WSC 错误 12');
peer.fttr_nack=false;
assert_ok(length(dash().moves)==2 && home().ok && away().ok);
assert_ok(logs[-2].args.cmd=='steer' && logs[-2].args.channel==6 && logs[-2].args.opclass==81);
assert_ok(logs[-1].method=='bss_transition_request' && logs[-1].args.addr==local_sta &&
	!logs[-1].args.disassociation_imminent && logs[-1].args.neighbors[0]=='020000000001000000005101070301ff');
assert_ok(!run('steer',{confirm:false,sta:local_sta,current:local_ap,target:a}).ok);
assert_ok(!run('steer',{confirm:true,sta:local_sta,current:b,target:a}).ok);
peer.fttr_steered_sta=sta; peer.fttr_btm_reported=true; peer.fttr_btm_status=7;
assert_ok(index(dash().nodes[0].last, '终端拒绝，状态码 7')>=0);
send=false;
assert_ok(!home().ok);
send=true;
err='unavailable';
assert_ok(!away().ok);
err=null;
api=false;
assert_ok(!away().ok && home().ok && !dash().local[0].api);
api=true; aps[1].bss_transition='0';
assert_ok(!away().ok && home().ok);
aps[1].bss_transition='1';
clients[local_sta].extended_capabilities=[0,0,0];
assert_ok(!away().ok && home().ok);
clients[local_sta].extended_capabilities=[0,0,8];
peer.bss_detail[0].ssid='other';
assert_ok(!home().ok && !away().ok && dash().nodes[0].check2=='新报告中名称不符');
peer.bss_detail[0].ssid='test';
peer.fttr_bss_age=46;
assert_ok(!home().ok && !away().ok);
peer.fttr_bss_age=0; peer.fttr_sent=3; peer.fttr_observed=3; peer.fttr_no_sae=0; peer.fttr_ssid5='test';
assert_ok(run('steer',{confirm:true,sta:sta,current:a,target:b}).ok);
assert_ok(logs[-1].args.channel==36 && logs[-1].args.opclass==115);
// Two independent UCI sections with identical credentials must serve a dual-band M1.
let saved = aps[3];
aps[3] = { '.name':'lan1', network:'lan', mode:'ap', ssid:'test', device:'radio1',
           key:'fixture-only', encryption:'sae-mixed' };
const both = () => run('sync',{confirm:true,peer:a,profile2:'lan0',profile5:'lan1',name2:'test',name5:'test'});
assert_ok(both().ok && rem==60 && logs[-2].args.fttr_target==a);
assert_ok(length(logs[-2].args.bss_slots)==1 && logs[-2].args.bss_slots[0].band_mask==3);
assert_ok(run('cancel').ok);
let before = length(logs);
aps[3].key = 'fixture-different';
assert_ok(!both().ok);
aps[3].key = 'fixture-only'; aps[3].encryption = 'sae';
assert_ok(!both().ok && before==length(logs) && rem==0);
aps[1].encryption = 'sae';
assert_ok(both().ok && length(logs[-2].args.bss_slots)==1 && logs[-2].args.bss_slots[0].encryption=='sae');
assert_ok(run('cancel').ok);
aps[1].encryption = 'sae-mixed';
aps[3] = saved;

// Simulate daemon restart. Review only a single verified AP pair, never issue a
// WSC, send a BTM, authorize a different BSSID or guess another frequency.
peer.fttr_requested=0; peer.fttr_observed=0; peer.fttr_sent=0;
peer.fttr_sta_recent=true;
peer.radios[0].ruid=a; peer.bss_detail[0].ruid=a;
peer.radios[1].ruid=b; peer.bss_detail[1].ruid=b;
const args={confirm:true,peer:a,bssid:a,local:local_ap,ssid:'test',auth:'sae-mixed',ruid:a,channel:1,band:0};
const review = () => run('recheck',args);
before = length(logs);
assert_ok(!length(dash().nodes[0].reviews) && !review().ok);
peer.radios[0].fttr_channel_recent=true;
peer.radios[1].fttr_channel_recent=true;
assert_ok(length(dash().nodes[0].reviews)==1 && !dash().nodes[0].reviews[0].approved);
assert_ok(!length(dash().moves) && !home().ok && !away().ok);
for (let k,v in {confirm:false,peer:b,bssid:b,local:b,ssid:'changed',auth:'sae',ruid:b,channel:6,band:1}) {
	const old = args[k]; args[k] = v; assert_ok(!review().ok); args[k] = old;
}
for (let k,v in {fttr_bss_age:46,fttr_direct:false,fttr_nack:true,fttr_requested:3,fttr_sent:1,age_sec:90}) {
	const old = peer[k]; peer[k] = v; assert_ok(!review().ok); peer[k] = old;
}
rem=60; assert_ok(!review().ok); rem=0;
peer.radios[0].band_verified=false; assert_ok(!review().ok); peer.radios[0].band_verified=true;
peer.bss_detail[1].bssid=a; assert_ok(!review().ok); peer.bss_detail[1].bssid=b;
assert_ok(length(logs)==before);
send=false; assert_ok(!review().ok); send=true;
assert_ok(review().ok && rem==0 && length(logs)==before+2);
for (let log in [logs[-2],logs[-1]]) {
	assert_ok(log.method=='i1905_action' && log.args.cmd=='fttr_recheck' &&
		log.args.dst_mac==a && log.args.cur_bssid==a && log.args.target_bssid==local_ap &&
		log.args.confirm===true && !exists(log.args,'key') && !exists(log.args,'bss_slots') &&
		index(sprintf('%J',log),'fixture-only')<0);
}
assert_ok(!length(dash().moves));
peer.bss_detail[0].fttr_local=local_ap; peer.bss_detail[0].fttr_auth='sae-mixed';
assert_ok(dash().nodes[0].reviews[0].approved && !review().ok && length(dash().moves)==2);
assert_ok(index(sprintf('%J',dash()),'fixture-only')<0 && index(sprintf('%J',dash()),'hostapd.')<0);
assert_ok(home().ok && away().ok && !run('steer',{confirm:true,sta:sta,current:a,target:b}).ok);
peer.fttr_sta_recent=false; assert_ok(!home().ok && away().ok); peer.fttr_sta_recent=true;
peer.bss_detail[0].fttr_auth='sae'; assert_ok(!home().ok && !away().ok);
peer.bss_detail[0].fttr_auth='sae-mixed';
peer.bss_detail[0].fttr_local=b; assert_ok(!home().ok && !away().ok);
peer.bss_detail[0].fttr_local=local_ap;
peer.fttr_bss_age=-1; assert_ok(!home().ok && !away().ok); peer.fttr_bss_age=0;
peer.radios[0].fttr_channel_recent=false; assert_ok(!home().ok && !away().ok);
peer.radios[0].fttr_channel_recent=true;
print('PASS: identical independent LAN profiles, mismatched auth/key refused, restart review requires fresh, explicit pair and cannot pair or steer on its own\n');
peer.age_sec=99;
assert_ok(!length(dash().nodes) && !sync().ok && !home().ok);
assert_ok(run('set_enabled',{enabled:false}).ok && !dash().enabled && length(changes)==2);
assert_ok(changes[0]=='/etc/init.d/zte-meshd restart' && changes[1]=='/etc/init.d/zte-meshd stop');
print('PASS: separate/combined/single bands, name checks, SAE failure, explicit direct target, local and remote steering, missing WNM, stale reports and no automatic dispatch\n');
