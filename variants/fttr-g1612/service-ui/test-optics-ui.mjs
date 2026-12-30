#!/usr/bin/env node
// SPDX-License-Identifier: GPL-2.0-only
// Real LuCI modules, Argon and Chinese LMO resources from the firmware.
// Only serve explicitly selected static paths. rpcd replies are test fixtures.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, extname } from 'node:path';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const [browser, base, packages, out] = process.argv.slice(2);
assert(out, 'node test-optics-ui.mjs <chrome> <extracted rootfs> <package/zte or overlay root> <out>');
const mounted = existsSync(join(packages,'www/luci-static'));
const translation = {};
for (const app of ['base','zte-pon']) {
    const buf=readFileSync(join(base,'usr/lib/lua/luci/i18n',app+'.zh-cn.lmo'));
    const end=buf.length-4;
    for (let i=buf.readUInt32BE(end);i<end;i+=16) {
        const off=buf.readUInt32BE(i+8), length=buf.readUInt32BE(i+12);
        translation[buf.readUInt32BE(i).toString(16).padStart(8,'0')]=buf.toString('utf8',off,off+length);
    }
}
const pages = {}, menus = {};
for (const app of ['pon','fttr']) {
    const pkg = 'luci-app-zte-'+app;
    const path = join(mounted ? packages : join(packages,pkg,'root'),'usr/share/luci/menu.d',pkg+'.json');
    const menu=JSON.parse(readFileSync(path,'utf8'));
    menus[app]=Object.values(menu).filter(n=>n.action.type==='view').sort((a,b)=>a.order-b.order);
    for (const n of menus[app]) pages[n.action.path.split('/').pop()]=app;
}
assert.equal(Object.keys(pages).length,6);
// A two-package fixture has no optional menu files. A full firmware must
// provide each destination registered in LuCI and an actual JS view.
const checkedDestinations=[];
for(const [key,route,module,menu,view] of [
    ['zte-mesh','admin/network/zte-mesh','zte-mesh/controller',
     'luci-app-zte-mesh/root/usr/share/luci/menu.d/luci-app-zte-mesh.json',
     'luci-app-zte-mesh/htdocs/luci-static/resources/view/zte-mesh/controller.js'],
    ['zte-fttr-dhcp','admin/network/zte-fttr/dhcp','zte-fttr/dhcp',
     'zte-fttr-dhcp-guard/files/menu.json','zte-fttr-dhcp-guard/files/dhcp.js']
]) {
    const menuPath=join(packages, mounted?'usr/share/luci/menu.d/luci-app-'+key+'.json':menu);
    if(!mounted&&!existsSync(menuPath)) continue;
    const entry=JSON.parse(readFileSync(menuPath,'utf8'))[route];
    assert.equal(entry?.action?.type,'view',menuPath);
    assert.equal(entry.action.path,module,menuPath);
    assert(existsSync(join(packages, mounted?'www/luci-static/resources/view/'+module+'.js':view)),module);
    if(key==='zte-fttr-dhcp') menus.fttr.push(entry);
    checkedDestinations.push(route);
}
const opened=[], writes=[], calls=[];
let current='normal';
const room=(id,name,model,dist,level,online=true)=>({
    onu_id: id, sn:'TEST00'+String(id).padStart(6,'0'), alias:name, model, distance_m:dist, online,
    blocked:false, state:online?'OMCI_SYNCED':'OFFLINE', offline_reason:online?'':'power_off', service_open:online,
    auth_state:'open', whitelisted:true, data_gem:1024+id,
    onu_rx_dbm:level, olt_rx_dbm:level==null?null:level-.8, uptime_s:7713,
    unis:[{port:1,link:online,speed_mbps:2500,vlan_id:0,observed_age_s:3},{port:2,link:false,observed_age_s:8}],
    web: online ? {ip:'192.0.2.'+(id+2),path:'/'} : {}
});
const preservedConfig={enabled:false,auto_bridge:false,hairpin:false,hw_upstream:false,onu_optical_fix:false,
    auth_mode:'whitelist',dba_mode:'hw',guaranteed_mbps:9,max_mbps:630,iptv_vlan:108};
function dashboard() {
    const d={ supported:true, service_running:true, board_model:'ZTE ZXHN G7615V2',
        config:{enabled:true,auto_bridge:true,hairpin:true,hw_upstream:true,onu_optical_fix:true,
            auth_mode:'auto',loid_auth:'legacy',loid_me:'auto',loid_profile:'ct_fttr',dba_mode:'static',
            max_mbps:0,guaranteed_mbps:0,iptv_vlan:0,loid_retry_sec:30},
        upstream_pon:{mode:'xgpon',online:false,wan_up:true},
        datapath:{netdev_present:true,in_br_lan:true,rx_bytes:2456237744,tx_bytes:56974003421},
        mgmt:{enabled:false,lan_access:true,vid:4000,ipaddr:'172.31.254.1',netmask:'255.255.255.0'},
        olt:{hw_ready:true,laser_on:true,calibrated:true,cal_loaded:true,bob_id_ok:true,bob_chip:'UX3326',
            tx_dbm:3.21,bias_ma:17.56,vcc_v:3.31,temp_c:47.2,cal_file:'example.cal',cal_crc32:'0x01234567',
            hw_upstream_active:true,online_count:2,dba_mode_active:'static'},
        onus:[room(0,'客厅','G1612',8.6,-16.32),room(1,'书房','G1615',16.8,-18.65),room(2,'主卧','G1612',12.3,null,false)] };
    if(current==='normal') {
        d.upstream_pon.ethernet_wan=true;
        d.upstream_pon.speed_mbps=1000;
        Object.assign(d.olt,{bip_recent:0,bip_span_s:58});
        Object.assign(d.onus[0],{losses_60s:1,timeouts_60s:2});
        d.onus[0].unis[1]={port:2,link:true,speed_mbps:0,observed_age_s:2};
        d.onus[0].omci_settings={mode:'guard',eligible:true,occupied:false};
        d.onus[0].omci_diag={veip_profile:'off',guard:true,finished:true,mib_retried:true,first_received:246,first_total:403,
            mib_received:403,mib_total:403,mib_complete:true,uni_count:2,veip:true,rejected:1,reject_me:47,
            reject_inst:257,reject_result:3,check_total:6,check_mismatch:1,check_unknown:0,check_inst:257,check_ok:5};
        d.onus[0].unis[0].speed_mbps=1000; d.onus[0].data_gem=256;
    }
    if(current==='service') {
        Object.assign(d.onus[0],{state:'OMCI_DEGRADED', last_offline_age_s:0, last_offline_reason:'silent',
            web:{ip:'192.0.2.102',source:'stock-lan',stale:true}, omci_settings:{mode:'veip',eligible:true,occupied:false},
            omci_diag:{issue:'veip', failed:true, finished:true, recovery_count:2, mib_complete:true, mib_received:403, mib_total:403,
                veip_profile:'applied', veip_readback:'mismatch', veip_stage:'read_rows', check_ok:5, check_total:5, guard:true, uni_count:2, veip:true}});
    }
    if(current==='alias') d.onus[0].whitelisted=false;
    if(current==='preserve') {
        Object.assign(d.config, preservedConfig);
        d.service_running=false;
    }
    if(current==='missing') return {};
    if(current==='empty') d.onus=[];
    if(current==='one') d.onus=d.onus.slice(0,1);
    if(current==='unauthorized') d.onus[0].auth_state='rejected';
    if(current==='pending') { d.onus[0].service_open=false; d.onus[1].auth_state='pending'; }
    if(current==='weak') { d.onus[0].onu_rx_dbm=null; d.onus[0].distance_m=null; d.onus[1].onu_rx_dbm=-40; }
    if(current==='long') { d.onus[0].alias='<b>房间名</b>Test0123456789012'; d.onus[0].web.ip='invalid'; d.onus[1].auth_state='rejected'; d.onus[2].blocked=true; }
    if(current==='fallback') { d.olt.hw_upstream_active=false; d.olt.hw_upstream_error='unknown'; }
    if(current==='off') { d.config.enabled=false; d.service_running=false; d.olt.laser_on=false; d.olt.hw_ready=false; }
    if(current==='unsupported') d.supported=false;
    if(current==='idle') d.service_running=false;
    if(current==='laser') { d.olt.laser_on=false; d.olt.calibrated=false; d.olt.cal_loaded=false; }
    if(current==='invalid') { d.config.loid_auth='invalid'; d.olt.loid_invalid=true; }
    return d;
}
function pon() {
    const d={master_switch:{enabled:true},factory:{model:'G7615V2',sn:'TEST00000003'},
        sn_info:{driver:'TEST00000003',omci:'TEST00000003',invalid:false},capabilities:{dual_bob:false},
        driver:{mode:'xgpon',present:true,initialized:true,tx_enabled:true,rx_los:false,ds_synced:true,
            onu_state:'O5',onu_state_num:5,onu_id:4,service_ready:true,init_stage:'ready'},
        pond:{backend_state:'ready',authentication_status:1},netdevs:{pon:{name:'pon'}},
        datapath:{candidates:[]},
        optical:{chip:'GN28L97',calib_status:'applied',calibrated:true,ddm_valid:true,a2_status:'raw',
            rx_power_dbm:-18.42,tx_power_dbm:2.86,temp_c:46.3,bias_ma:18.2,vcc_v:3.3}};
    if(current==='off'||current==='still-on') {
        d.master_switch.enabled=false;
        if(current==='off') {d.driver.tx_enabled=false;d.driver.init_stage='disabled';}
    }
    if(current==='los') {d.driver.rx_los='1';d.driver.ds_synced=false;d.optical.rx_power_dbm=null;}
    if(current==='auth') d.pond.authentication_status=3;
    if(current==='wait') { d.driver.service_ready='0'; d.pond.backend_state='waiting'; }
    if(current==='uncal') d.optical.calibrated=false;
    if(current==='mismatch') d.sn_info.invalid=true;
    if(current==='epon') {d.driver.mode='10gepon_asym';d.driver.onu_state_num=null;d.driver.onu_state='EPON_LINK_UP';d.pond.protocol='oam';}
    if(current==='cold') d.driver.initialized=false;
    if(current==='invalid-power') {d.optical.tx_power_dbm=null;d.optical.temp_c=82;d.optical.rx_power_dbm=-31;}
    return d;
}
const events=[
    {seq:12,timestamp_ms:1704096382000,kind:'link',message:'收到下行光信号'},
    {seq:13,timestamp_ms:1704096386000,kind:'authentication',message:'设备注册成功'},
    {seq:14,timestamp_ms:1704096394000,kind:'service',message:'业务配置已下发'}
];
function rpc(msg) {
    const result=r=>({jsonrpc:'2.0',id:msg.id,result:r});
    if(msg.method==='list') return result([]);
    const [,object,method,args]=msg.params;
    calls.push([object,method]);
    let data={};
    if(object==='luci.zte_fttr') {
        if(method==='get_dashboard') data=dashboard();
        else if(method==='get_mgmt_leases') data={
            iface:{present:false},leases:[{hostname:'room',ip:'192.0.2.10',mac:'02:00:00:00:00:11'}],
            slaves:[{sn:'TEST00000000',onu_id:0,zwrt:false,kind:'stock',online:true,model:'G1612',mgmt_state:'stock',lan:{state:'found',address:'192.0.2.2'}}]};
        else {writes.push([method,args.payload]);data={ok:current!=='refuse',error:current==='refuse'?'未能保存租约':undefined};}
    } else if(object==='luci.zte_fttr_dhcp' && method==='status') {
        data={meter:'on',inbound:4,outbound:5,requests:7,filter:'off',hostname:'PRIVATE'};
    } else if(object==='luci.zte_mesh' && method==='get_dashboard') {
        data={enabled:true,ready:true,nodes:[{agent:true,ssid:'PRIVATE'}]};
    } else if(object==='luci.zte-pon') {
        const outputs={status_json:pon(),bind_context:{ok:true,pon_dev:'pon',wan:{exists:true,device:'eth0',proto:'dhcp'},firewall_wan_zone_exists:true},
            events,peers_json:{peers:[]},capture_omci_json:{total_captured:0,count:0,frames:[]},l2br_json:{}};
        if(!(method in outputs)) writes.push([method,args]);
        data={code:0,stdout:JSON.stringify(outputs[method]||{}),stderr:''};
        if(method==='status_json'&&current==='missing') data={code:1,stderr:'模拟状态读取失败'};
    } else if(object==='uci') {
        if(method==='get') data={values:args.config==='pon'?{main:{'.name':'main','.type':'pon','.index':0,'.anonymous':false,
            enabled:current==='off'?'0':'1',mode:'xgpon',device:'pon',auto_calibrate:'1',ddm_tx_offset:'0',ddm_rx_offset:'0',
            ge_ports:'4',operator_id:'CTC',epon_auth_mode:'auto',enh_sec_mode:'auto',mgmt_vlan:'auto'}}:{}};
        else if(method==='changes') data={changes:{}};
        else writes.push([method,args]);
    } else if(object==='session'&&method==='access') data={access:true};
    else if(object==='file'&&method==='list') data={entries:[]};
    else if(method==='dump') data={interface:[]};
    return result([0,data]);
}
function html(name,dark) {
    const app=pages[name], requestpath=['admin','network','zte-'+app,name];
    const env={requestpath,dispatchpath:requestpath,documentroot:'/www',scriptname:'/cgi-bin/luci',resource:'/luci-static/resources',
        media:'/luci-static/argon',ubuspath:'/ubus/',sessionid:'00000000000000000000000000000001',token:'demo',
        pollinterval:5,nodespec:{satisfied:true,readonly:false},apply_timeout:5,apply_holdoff:4,apply_rollback:90,apply_display:4};
    const tabs=menus[app].map(n=>{
        const page=n.action.path.split('/').pop();
        return '<li class="tabmenu-item-'+page+(name===page?' active':'')+'"><a href="/'+page+'">'+n.title+'</a></li>';
    }).join('');
    return '<!doctype html><html lang="zh-cn"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
        '<link rel="stylesheet" href="/luci-static/argon/css/cascade.css">'+
        (dark?'<link rel="stylesheet" href="/luci-static/argon/css/dark.css">':'')+
        '<style>:root{--primary:#4c5ae1}body{margin:0}#maincontent>.container{max-width:100%;padding:18px 2.5%;margin:auto}#indicators{display:none}</style>'+
        '<script src="/translation.js"></script><script src="/luci-static/resources/cbi.js"></script>'+
        '<script src="/luci-static/argon/js/jquery.min.js"></script></head>'+
        '<body theme="'+(dark?'dark':'light')+'" data-page="'+requestpath.join('-')+'" class="lang_zh-cn logged-in">'+
        '<div id="indicators"></div><div id="maincontent"><div class="container"><div id="tabmenu"><ul class="tabs">'+tabs+
        '</ul></div><div id="view"></div></div></div><script src="/luci-static/resources/luci.js?v=preview"></script>'+
        '<script>window.L=new LuCI('+JSON.stringify(env)+');L.require("view.zte-'+app+'.'+name+'").then(v=>window.page=v).catch(e=>document.querySelector("#view").textContent=e.stack);</script></body></html>';
}
const types={'.js':'text/javascript; charset=utf-8','.css':'text/css','.svg':'image/svg+xml','.woff':'font/woff','.woff2':'font/woff2','.ttf':'font/ttf','.png':'image/png'};
const server=createServer(async(req,res)=>{
    const path=new URL(req.url,'http://127.0.0.1').pathname;
    const serve=(mime,text)=>{res.writeHead(200,{'content-type':mime,'cache-control':'no-store'});res.end(text);};
    if(path.startsWith('/ubus/')&&req.method==='POST') {
        let str=''; for await(const chunk of req)str+=chunk;
        const r=JSON.parse(str);
        return serve('application/json',JSON.stringify(Array.isArray(r)?r.map(rpc):rpc(r)));
    }
    if(path==='/translation.js') return serve(types['.js'],'window.TR='+JSON.stringify(translation));
    if(Object.hasOwn(pages,path.slice(1))) return serve('text/html',html(path.slice(1),req.url.endsWith('?dark')));
    if(/^\/luci-static\/[a-zA-Z0-9./_-]+$/.test(path)&&types[extname(path)]) {
        const m=path.match(/\/(zte-pon|zte-fttr)\//);
        const file = m ? join(packages,mounted?'www':'luci-app-'+m[1]+'/htdocs',path) : join(base,'www',path);
        if(existsSync(file)) return serve(types[extname(path)],readFileSync(file));
    }
    if(path!=='/favicon.ico') console.warn('Missing',path);
    res.writeHead(404);res.end();
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const url = 'http://127.0.0.1:' + server.address().port;
mkdirSync(out, { recursive: true });
const profile = mkdtempSync(join(resolve(out), 'chrome-'));
const child = spawn(browser, [
    '--headless=new', '--disable-background-networking', '--disable-sync', '--no-first-run',
    '--no-default-browser-check', '--disable-extensions', '--disable-gpu', '--remote-debugging-pipe', '--no-proxy-server',
    '--user-data-dir=' + profile, '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', 'about:blank'
], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
let next = 0, sessionId, buffer = '';
const pending = new Map(), failures = [];
child.stdio[4].setEncoding('utf8');
child.stdio[4].on('data', chunk => {
    buffer += chunk;
    let pos;
    while ((pos = buffer.indexOf('\0')) >= 0) {
        const msg = JSON.parse(buffer.slice(0, pos));
        buffer = buffer.slice(pos + 1);
        if (pending.has(msg.id)) {
            pending.get(msg.id)(msg);
            pending.delete(msg.id);
        }
        if (msg.method === 'Runtime.exceptionThrown') failures.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
        if (msg.method === 'Page.windowOpen') opened.push(msg.params);
    }
});
function send(method, params = {}) {
    const id = ++next;
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error(method + ' timed out')), 10000);
        pending.set(id, msg => {
            clearTimeout(timer);
            if (msg.error) reject(Error(JSON.stringify(msg.error)));
            else resolve(msg.result);
        });
        child.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
    });
}
async function evaluate(expression) {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    assert(!r.exceptionDetails, JSON.stringify(r.exceptionDetails));
    return r.result.value;
}
async function until(expression, ms = 8500) {
    const end = Date.now() + ms;
    do {
        try { if (await evaluate(expression)) return; } catch (e) {
            if (!/context|navigat/i.test(e.message)) throw e;
        }
        await delay(60);
    } while (Date.now() < end);
    throw Error(expression + ' timed out. Page: ' + await evaluate('document.body.innerText'));
}

async function size(width) {
    await send('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:false});
    await evaluate('document.fonts.ready.then(()=>true)');
    await delay(40);
}
async function page(name,width=1096,scenario='normal',dark=false) {
    await size(width);
    current=scenario;
    const href=url+'/'+name+(dark?'?dark':'');
    await send('Page.navigate',{url:href});
    await until('location.href==='+JSON.stringify(href)+'&&document.readyState==="complete" && typeof window.page !== "undefined" && !!document.querySelector(".optics")',4000);
    await until('getComputedStyle(document.querySelector(".optics")).display==="grid"');
    await evaluate("document.fonts.ready.then(()=>true)");
    await delay(100);
}
async function shot(name) {
    const [width,height]=await evaluate('[innerWidth,Math.ceil(document.querySelector("#view").getBoundingClientRect().bottom+20)]');
    const snap=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:0,y:0,width,height:Math.min(height,2400),scale:1}});
    writeFileSync(join(out,name+'.png'),Buffer.from(snap.data,'base64'));
}
async function read(sel) {return evaluate('document.querySelector('+JSON.stringify(sel)+')?.innerText');}
async function click(sel) {
    await evaluate('document.querySelector('+JSON.stringify(sel)+').click()');
    await delay(60);
}
async function checkWidth(name) {
    // Measure after native tab and chevron transitions, never in a rotating frame.
    await evaluate('Promise.all(document.querySelector(".optics").getAnimations({subtree:true}).filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>null))).then(()=>true)');
    const overflow=await evaluate('(()=>{const out=[];for (const n of document.querySelectorAll("#view,.optics,.op-node,.op-tag,.op-button,.op-heading-title,.op-summary, .op-editor input, .op-editor select, .cbi-value-field, .cbi-tabmenu, .op-meter, .op-reading, #tabmenu")) {const b=n.getBoundingClientRect();if(b.width && (b.right>innerWidth+1 || b.left< -1 || n.scrollWidth>n.clientWidth+2))out.push([n.className,n.offsetWidth,n.scrollWidth,b.left,b.right]);}return out})()');
    assert(!overflow.length,name+' overflow '+JSON.stringify(overflow.slice(0,3)));
}
try {
    const {targetId}=await send('Target.createTarget',{url:'about:blank'});
    ({sessionId}=await send('Target.attachToTarget',{targetId,flatten:true}));
    await send('Page.enable');
    await send('Runtime.enable');
    const openedFold = key=>'document.querySelector(\'[data-optic="'+key+'"]\').open';
    const visible = sel=>'document.querySelector('+JSON.stringify(sel)+')?.checkVisibility()===true';
    const button = key=>'[data-op-key="'+key+'"]';
    const fold = async key=>{
        await click('details[data-optic="'+key+'"] > summary');
        assert(await evaluate(openedFold(key)),key+' did not expand');
    };
    const set = async (id,val)=>evaluate('(()=>{let f=document.getElementById("g7615-opt-'+id+'");f.value='+JSON.stringify(val)+';f.dispatchEvent(new Event("change",{bubbles:true}));return f.value})()');
    const field = id=>'document.getElementById("g7615-opt-'+id+'")';
    const count = sel=>evaluate('document.querySelectorAll('+JSON.stringify(sel)+').length');
    const cancel = async (kind='.zfttr-btn')=>{
        await until(visible('#modal_overlay .modal '+kind));
        await click('#modal_overlay .modal '+kind);
        await until('!document.body.classList.contains("modal-overlay-active")');
    };
    const setAndPoll = async (key,scenario)=>{
        current=scenario;
        await click(button('refresh'));
        await until('document.querySelector(".op-heading-title")?.textContent==='+JSON.stringify(key));
    };
    const defaultSettings = async () => {
        const visibleControls = await evaluate('Array.from(document.querySelectorAll(".optics input,.optics select,.optics button,.optics textarea")).filter(e=>e.checkVisibility()).map(e=>e.id||e.dataset.opKey||e.innerText)');
        assert.deepEqual(visibleControls,['g7615-opt-service','global-save']);
        assert.equal(await count('.optics details[open]'),0);
        assert.match(await read('.optics'),/启用 FTTR/);
        assert.match(await read(button('global-save')), /保存/);
        for(const key of ['network','special']) {
            assert.equal(await count('details[data-optic='+key+']'),1);
            assert(await evaluate(visible('details[data-optic='+key+']>summary')));
        }
        for(const id of ['bridge','hardware','approval','dba','iptv','hairpin','optical-fix']) {
            assert.equal(await count('[data-optic=network] #g7615-opt-'+id),1);
            assert.equal(await evaluate(visible('#g7615-opt-'+id)),false);
        }
        for(const key of ['rooms','loid','mgmt'])
            assert.equal(await count('[data-optic=special] details[data-optic='+key+']'),1);
    };
    const modalShot = async name => {
        await delay(550);
        await evaluate('Promise.all(document.querySelector("#modal_overlay").getAnimations({subtree:true}).filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>null))).then(()=>true)');
        const snap=await send('Page.captureScreenshot',{format:'png'});
        writeFileSync(join(out,name+'.png'),Buffer.from(snap.data,'base64'));
    };
    const openAdvanced = async scenario => {
        const advanced='#modal_overlay details[data-optic=onu-advanced]';
        await until(visible('#op-alias'));
        assert.equal(await count(advanced),1);
        assert.equal(await evaluate(openedFold('onu-advanced')), false);
        assert(await evaluate(visible(advanced+'>summary')));
        assert(await evaluate(visible('#modal_overlay .button-row .zfttr-btn-primary')));
        assert.match(await read('#modal_overlay'),/当前状态/);
        assert.doesNotMatch(await read('#modal_overlay'),/ONU 0|GEM:|OMCI_|设备 SN|双端光功率|G1612 实验选项|重新注册|加入白名单|本地 VLAN/);
        const controls=['#op-whitelist','select[aria-label]','button.zfttr-btn-danger','table'];
        for(const ctrl of controls) {
            assert.equal(await count(advanced+' '+ctrl),1,ctrl);
            assert.equal(await evaluate(visible(advanced+' '+ctrl)),false,ctrl);
        }
        if(scenario==='service'){
            assert.match(await read('#modal_overlay'),/历史租约/);
            assert.equal(await count('#modal_overlay a[target=_blank]'),0);
        }
        await modalShot(scenario+'-basic-'+await evaluate('innerWidth'));
        await fold('onu-advanced');
        for(const ctrl of controls) assert(await evaluate(visible(advanced+' '+ctrl)),ctrl);
        assert.match(await read(advanced),/重新注册/);
        assert.match(await read(advanced),/G1612 实验选项/);
    };
    await page('provision',390);
    await shot('provision-mobile');
    await defaultSettings();
    if(mounted) assert.deepEqual(await evaluate('Array.from(document.querySelectorAll("#tabmenu li")).map(e=>e.innerText.trim())'),
        ['组网概览','组网设置','光路诊断','地址诊断']);
    assert.doesNotMatch(await read('.optics'),/硬件转发|新设备接入|自动桥接|IPTV|LOID|管理 VLAN|设备白名单|上行带宽分配/);
    for(const w of [320,768,1096]) {
        await size(w);
        await defaultSettings();
        await checkWidth('provision default '+w);
    }
    await shot('provision');
    for(const key of ['network','special','rooms','loid','mgmt']) await fold(key);
    for(const id of ['bridge','hardware','approval','dba','iptv','alias','auth','management'])
        assert(await evaluate(visible('#g7615-opt-'+id)),id);
    await shot('provision-expanded');
    await size(390);
    await shot('provision-expanded-mobile');
    assert.deepEqual(writes,[]);
    console.log('PASS collapsed provision only shows service and save; all advanced groups can be opened. Screenshots ready.');
    await page('provision',390,'preserve');
    await defaultSettings();
    assert.match(await read('.optics'),/自动桥接已关闭/);
    assert.match(await read('.optics'),/已限制新设备接入/);
    assert.equal(await evaluate(field('service')+'.checked'),false);
    await click('#g7615-opt-service');
    assert.equal(await evaluate(field('service')+'.checked'),true);
    assert.equal(await count('.optics details[open]'),0);
    await click(button('global-save'));
    await until('!document.querySelector("[data-opt-draft]")');
    assert.deepEqual(writes,[['set_global',{...preservedConfig, enabled:true}]]);
    writeFileSync(join(out,'enable-rpc.json'),JSON.stringify({original:preservedConfig,request:writes[0]},null,2));
    console.log('PASS enabling FTTR with both advanced groups closed preserves all 9 custom values:', JSON.stringify(writes[0]));
    writes.length=0;
    await page('overview',390);
    await shot('overview-mobile');
    assert.match(await read('.op-metrics'),/电口 WAN.*1 Gbps.*全屋回传.*未见误码/s);
    await evaluate(`window.captured=[]; HTMLAnchorElement.prototype.click=function() {
        if (this.download) fetch(this.href).then(r=>r.text()).then(t=>window.captured.push([this.download,t]));
    }; true`);
    await click(button('report'));
    await until('window.captured.length===1');
    const [file,txt]=await evaluate('window.captured[0]');
    assert.match(file,/^FTTR-[0-9]+[.]txt$/);
    assert.match(txt,/全屋回传  近 58 秒 BIP 误码 0 次/);
    assert.match(txt,/从猫方向回复 4/);
    assert.match(txt,/失联 1 次 · 下发超时 2 次/);
    assert.match(txt,/UNI 2 +已连接，速率待确认/);
    assert.doesNotMatch(txt,/PRIVATE|TEST00|192[.]0|客厅|书房|主卧|undefined|NaN|\b0 Mbps/);
    assert.deepEqual(writes,[]);
    writeFileSync(join(out,'sample-report.txt'),txt);
    console.log('PASS rate, passive history and one-click redacted report without writes');
    const links=await evaluate('Array.from(document.querySelectorAll(".optics a")).filter(a=>a.checkVisibility()).map(a=>[a.innerText.trim(),a.getAttribute("href")])');
    for(const [label,path] of [['组网设置','/admin/network/zte-fttr/provision'],['同步 Wi-Fi','/admin/network/zte-mesh'],['排查上网','/admin/network/zte-fttr/dhcp']])
        assert(links.some(([text,url])=>text===label&&url.endsWith(path)),JSON.stringify(links));
    await click('.op-node-button');
    await until(visible('#op-alias'));
    assert.match(await read('#modal_overlay'),/有线网口.*速率待确认/s);
    assert.doesNotMatch(await read('#modal_overlay'),/\b0 Mbps/);
    await modalShot('room-status-390');
    await openAdvanced('normal');
    await modalShot('normal-advanced-390');
    const retrySelector='#modal_overlay details[data-optic=onu-advanced] button.zfttr-btn-danger';
    await evaluate('document.querySelector('+JSON.stringify(retrySelector)+').scrollIntoView({behavior:"instant",block:"center"})');
    await modalShot('normal-actions-390');
    assert(await evaluate('(()=>{const el=document.querySelector('+JSON.stringify(retrySelector)+');const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()'),'Registration control must be reachable on mobile');
    await click('#modal_overlay details[data-optic=onu-advanced] button.zfttr-btn-danger');
    assert.match(await read('#modal_overlay'),/短暂中断/);
    await click('#modal_overlay .zfttr-btn');
    await until(visible('#op-alias'));
    assert.equal(await evaluate(openedFold('onu-advanced')),false);
    await cancel('.button-row .zfttr-btn');
    assert.deepEqual(writes,[]);
    console.log('PASS overview links, collapsed room details and registration cancellation.');
    await page('overview',390,'alias');
    await click('.op-node-button');
    await until(visible('#op-alias'));
    assert.equal(await evaluate(openedFold('onu-advanced')),false);
    await evaluate('document.getElementById("op-alias").value="客厅别名"');
    await click('#modal_overlay .button-row .zfttr-btn-primary');
    await until('!document.body.classList.contains("modal-overlay-active")');
    assert.deepEqual(writes,[['save_onu',{sn:'TEST00000000',alias:'客厅别名',whitelisted:false}]]);
    writes.length=0;
    console.log('PASS room rename with advanced settings closed preserves a disabled whitelist flag.');
    await page('provision',390,'invalid');
    for(const key of ['special','loid']) assert(await evaluate(openedFold(key)),key);
    assert(await evaluate(visible('#g7615-opt-auth')));
    assert.match(await read('.optics'),/当前认证设置无效/);
    await page('provision',390);
    await fold('network');
    await set('iptv',59);
    await click('details[data-optic=network]>summary');
    assert.equal(await evaluate(openedFold('network')),false);
    await click(button('global-save'));
    assert(await evaluate(openedFold('network')));
    assert.deepEqual(writes,[]);
    console.log('PASS invalid LOID and reserved IPTV automatically reveal their controls.');
    for(const name of ['overview','status','config','provision','optical','diagnostics']) {
        await page(name);
        await shot(name);
        for (const w of [390,320,768,610,855,1096]) {
            await size(w);
            if(w===390) await shot(name+'-mobile');
            await checkWidth(name+'@'+w);
        }
        assert.deepEqual(writes,[]);
    }

    console.log('PASS 6 views × 6 widths. No writes during initial rendering.');
    await page('status');
    assert((await evaluate('document.querySelector(".op-lead a").getAttribute("href")')).endsWith('/admin/network/zte-pon/config'));
    await click(button('pause'));
    assert.equal(await evaluate('window.page.autoPoll'),false);
    for(const key of ['flow','net','optical','hardware','service']) await fold(key);
    assert.equal(await count('details[open]'),5);
    await click('.op-service .op-danger');
    assert.match(await read('#modal_overlay'),/激光/);
    await cancel('.zpon-btn');
    await click(button('refresh'));
    await until('!!document.querySelector("details[open] .zpon-table-wrap,details[open] .zpon-card")');
    assert.equal(await count('details[open]'),5);
    assert.equal(await evaluate('page.autoPoll'),false);
    await size(360);
    await checkWidth('PON expanded 360');
    await setAndPoll('暂时无法读取光口状态','missing');
    assert.equal(await count('.op-meter,.op-service'),0);
    await setAndPoll('上行光口已连接','normal');
    assert.equal(await count('details[open]'),5);
    await page('status');
    for(const [state,headline] of Object.entries({
        off:'上行光口已关闭','still-on':'关闭设置尚未生效',los:'未收到光信号',auth:'接入认证失败',wait:'等待业务下发',
        uncal:'上行光口已连接',mismatch:'序列号需要核对',epon:'上行光口已连接',cold:'光口正在初始化','invalid-power':'上行光口已连接'
    })) {
        await setAndPoll(headline,state);
        if(['off','still-on','uncal','cold'].includes(state)) assert.equal(await count('.op-meter'),0);
        if(state==='auth') assert.match(await read('.op-hero'),/认证密码不匹配/);
        if(state==='epon') assert.doesNotMatch(await read('.op-hero'),/O5/);
        if(state==='mismatch') assert.doesNotMatch(await read('.op-steps'),/已注册|已就绪/);
        if(state==='invalid-power') {assert.equal(await count('.op-caution'),2);assert.match(await read('.op-meters'),/—/);}
        if(['off','los'].includes(state)) await shot('status-'+state);
    }
    await page('overview');
    assert.equal(await count('.op-node'),3);
    assert.equal(await count('.op-web'),2);
    assert.equal(await read('.op-heading-title'),'全光组网运行中');
    assert.match(await read('.op-lead'),/主卧/);
    assert.doesNotMatch(await read('.op-hero'),/PON|GPON|未就绪/);
    assert((await evaluate('document.querySelector(".op-lead a").getAttribute("href")')).endsWith('/admin/network/zte-fttr/provision'));
    await fold('traffic');
    assert.match(await read('[data-optic="traffic"]'),/未连接/);
    assert.match(await read('[data-optic="traffic"]'),/电口 WAN · lan1.*已连接.*电口上网可不接/s);
    await fold('laser');
    await click('[data-optic="laser"] .op-danger');
    await cancel();
    await click('.op-node-button');
    await openAdvanced('normal');
    assert.match(await read('#modal_overlay'),/客厅/);
    assert.match(await read('#modal_overlay'),/ONU 0/);
    assert.match(await read('#modal_overlay'),/部分下发异常/);
    assert.match(await read('#modal_overlay'),/G1612 实验选项/);
    assert(await evaluate('!!document.querySelector("#modal_overlay select[aria-label]")'));
    for (const w of [1096,390,320,1096]) {
        await size(w);
        await delay(550);
        assert(await evaluate('Array.from(document.querySelectorAll(".zfttr-modal,.zfttr-row")).every(e=>e.scrollWidth<=e.clientWidth+1 && e.getBoundingClientRect().right<=innerWidth+1)'));
        const snap=await send('Page.captureScreenshot',{format:'png'});
        writeFileSync(join(out,'omci-'+w+'.png'),Buffer.from(snap.data,'base64'));
    }
    console.log("PASS G1612 readback dialog with synthetic refusal and retry at 1096, 390 and 320px.");
    await cancel('.button-row .zfttr-btn');
    await evaluate('document.querySelector(".op-node-button").focus()');
    await evaluate('page.refresh(document.querySelector(".zfttr-root"))');
    assert.equal(await evaluate('document.activeElement.className'),'op-node-button');
    assert.equal(await count('.optics details[open]'),2);
    await setAndPoll('暂时无法读取组网状态','missing');
    assert.equal(await count('.op-node,.op-metrics,.op-danger'),0);
    await setAndPoll('全光组网运行中','normal');
    await page('overview',390,'service');
    assert.match(await read('.op-node-button'), /VLAN 不符/);
    assert.equal(await count('.op-web'),1);
    await click('.op-node-button');
    await openAdvanced('service');
    for(const label of ['未确认','结果','核对规则内容','从光猫无响应','额外重读','与写入值不符','历史租约'].filter(x=>x!=='结果'))
        assert((await read('#modal_overlay')).includes(label), label);
    for(const w of [320,390,1096]){
        await size(w); await delay(550);
        assert(await evaluate('Array.from(document.querySelectorAll(".zfttr-modal,.zfttr-row")).every(e=>e.scrollWidth<=e.clientWidth+1 && e.getBoundingClientRect().right<=innerWidth+1)'));
        const snap=await send('Page.captureScreenshot',{format:'png'});
        writeFileSync(join(out,'service-'+w+'.png'),Buffer.from(snap.data,'base64'));
    }
    await cancel('.button-row .zfttr-btn');
    console.log('PASS FTTR last loss, old address, actual VEIP mismatch at three sizes');
    await page('overview',390,'long');
    assert.match(await read('.op-room'),/<b>房间名<\/b>/);
    assert.equal(await count('.op-room b'),0);
    assert.equal(await count('.op-web'),1);
    await checkWidth('long alias 390');
    await size(320);
    await checkWidth('long alias 320');
    await page('overview',390,'off');
    assert.equal(await count('.op-node,.op-metrics,.op-danger'),0);
    assert.match(await read('.op-hero'),/已关闭/);
    for(const [state,expected] of Object.entries({unsupported:'未检测到 FTTR 模块',idle:'FTTR 服务未运行',laser:'缺少光模块校准文件',empty:'暂未发现从光猫',pending:'业务未开通',unauthorized:'认证失败',fallback:'仍走 CPU',invalid:'LOID 设置无效'})) {
        current=state;
        await evaluate('page.refresh(document.querySelector(".zfttr-root"))');
        assert((await read('.optics')).includes(expected),state+' missing '+expected);
        if(state==='laser') await evaluate('document.querySelector("[data-optic=laser] .op-button").disabled').then(x=>assert(x));
        if(state==='empty') await shot('overview-empty-mobile');
    }
    await page('optical',390,'weak');
    assert.equal(await count('.op-loss'),0);
    await fold('opt-TEST00000000');
    assert.doesNotMatch(await read('[data-optic="opt-TEST00000000"]'),/NaN|0\.00dB|0\.0 m/);
    await click('[data-optic="opt-TEST00000000"] .op-danger');
    await cancel();
    await page('config',390);
    assert.equal(await count('.cbi-tabmenu li'),4);
    assert.equal(await count('[data-tab="general"] .cbi-value'),6);
    assert(await evaluate('!document.querySelector("[data-name=enabled] input[type=checkbox]").disabled'));
    assert.equal(await evaluate(visible('[data-name=serial_number] .cbi-value-description')),false);
    await click('.op-quiet');
    assert(await evaluate(visible('[data-name=serial_number] .cbi-value-description')));
    await checkWidth('config help 390');
    await click('.op-quiet');
    for(let i=1;i<=4;i++){
        await click('.cbi-tabmenu li:nth-child('+i+') a');
        await checkWidth('config tab '+i);
        assert.equal(await count('[data-tab-active="true"]'),1);
    }
    await fold('factory');
    await checkWidth('config factory 390');
    await page('diagnostics',390);
    for(const key of ['backup','peers','omci','regs']) await fold(key);
    await checkWidth('diagnostics expanded');
    assert.deepEqual(writes,[]);
    assert.deepEqual(opened,[]);
    console.log('PASS simulated PON, FTTR, authentication, power and RPC states, nested details, tab changes, focus, cancel and retry.');
    for (const name of ['overview','status','provision','config','optical','diagnostics']) {
        await page(name,1096,'normal',true);
        await shot(name+'-dark');
        await size(390);
        await checkWidth(name+' dark');
    }
    await page('provision',390);
    await fold('network');
    assert.equal(await evaluate(visible('#g7615-opt-min-rate')),false);
    await set('dba','hw');
    assert(await evaluate(visible('#g7615-opt-min-rate')));
    await set('dba','static');
    await fold('special');
    await fold('rooms');
    await fold('loid');
    await fold('mgmt');
    await checkWidth('all settings at 390');
    await size(320);
    await checkWidth('all settings at 320');
    await size(1096);
    await checkWidth('all settings at 1096');
    await click('#g7615-opt-service');
    await click(button('global-save'));
    assert.match(await read('#modal_overlay'),/断开/);
    await cancel();
    await click('#g7615-opt-service');
    await click('#g7615-opt-management');
    await set('vid',60);
    await click(button('mgmt-save'));
    await set('vid',4010);
    await click(button('mgmt-save'));
    await cancel();
    await set('auth','loid_pw');
    await set('profile','custom');
    await set('loid','sample');
    await click(button('loid-save'));
    await set('password','fixture');
    await click(button('loid-save'));
    await cancel();
    await set('alias','次卧');
    await set('sn','TEST00000009');
    await set('iptv',59);
    await click(button('global-save'));
    await set('iptv',100);
    assert.deepEqual(writes,[]);
    await click(button('whitelist-save'));
    await until(field('sn')+'.value===""');
    assert.deepEqual(writes,[['save_onu',{sn:'TEST00000009',alias:'次卧',whitelisted:true}]]);
    assert.equal(await count('[data-opt-draft]'),3);
    for(const [id,value] of Object.entries({vid:'4010',password:'fixture',iptv:'100',auth:'loid_pw'}))
        assert.equal(await evaluate(field(id)+'.value'),value);
    for(const key of ['network','special','rooms','loid','mgmt']) assert(await evaluate(openedFold(key)),key);
    assert(!(await evaluate('document.documentElement.outerHTML.includes("fixture")')));
    await click(button('loid-save'));
    await click('#modal_overlay .zfttr-btn-danger');
    await until(field('password')+'.value===""');
    assert.deepEqual(writes.at(-1),['set_loid',{loid_auth:'loid_pw',loid_profile:'custom',loid:'sample',loid_password:'fixture',
        clear_loid_password:false,loid_me:'auto',loid_dup_check:false,loid_retry_sec:30}]);
    assert.equal(await evaluate(field('vid')+'.value'),'4010');
    await click(button('mgmt-save'));
    await click('#modal_overlay .zfttr-btn-danger');
    await until('document.querySelectorAll("[data-opt-draft]").length===1');
    assert.deepEqual(writes.at(-1),['set_mgmt',{enabled:true,vid:4010,ipaddr:'172.31.254.1',netmask:'255.255.255.0',lan_access:true}]);
    await click(button('global-save'));
    await until('!document.querySelector("[data-opt-draft]")');
    assert.deepEqual(writes.at(-1),['set_global',{enabled:true,auto_bridge:true,hairpin:true,hw_upstream:true,onu_optical_fix:true,
        auth_mode:'auto',dba_mode:'static',guaranteed_mbps:0,max_mbps:0,iptv_vlan:100}]);
    assert.equal(writes.length,4);
    await page('provision',390,'refuse');
    await fold('network');
    await set('iptv','101');
    await click(button('global-save'));
    await until('document.body.innerText.includes("未能保存租约")');
    assert.equal(await evaluate(field('iptv')+'.value'),'101');
    assert.equal(await count('[data-opt-draft]'),1);
    assert.equal(writes.length,5);
    assert.deepEqual(opened,[]);
    console.log('PASS dark layouts, FTTR four isolated mock transactions, invalid value refusal, unsaved inputs and failed saves.');
    if (failures.length) throw Error(failures.join('\n'));
    writeFileSync(join(out,'report.json'),JSON.stringify({
        status:'pass', source:resolve(packages), base:resolve(base), mounted, browser,
        browserVersion:(await send('Browser.getVersion')).product,
        scenario:'local LuCI with simulated RPC', testedAt:new Date().toISOString(),
        widths:[320,390,610,768,855,1096], views:pages, fttrTabs:menus.fttr.map(m=>m.title), links, checkedDestinations,
        serviceEnabledWithOnlyBasicForm:true, hiddenSettingsPreserved:9,
        registrationCancelledWithoutRpcWrite:true, aliasPreservedWhitelist:true, defaultControls:['g7615-opt-service','global-save'],
        isolatedMockWrites:writes.map(w=>w[0]), externalWindows:opened.length, uncaughtErrors:failures
    },null,2));
} catch(error) {
    console.error('Browser failures:',failures.slice(-4),'Recent RPCs',calls.slice(-6));
    throw error;
} finally {
    child.kill('SIGTERM');
    if(child.exitCode==null&&!child.signalCode) await once(child,'exit');
    server.close();
    rmSync(profile,{recursive:true,force:true,maxRetries:5});
}
