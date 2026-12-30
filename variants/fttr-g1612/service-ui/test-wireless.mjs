// SPDX-License-Identifier: GPL-2.0-only
// Real LuCI modules, Argon and Chinese LMO resources from the firmware.
// Only serve explicitly selected static paths. rpcd replies are test fixtures.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, extname } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';

const [browser, base, packages, out] = process.argv.slice(2);
assert(out, 'node service-ui/test-wireless.mjs <chrome> <extracted rootfs> <package/zte or overlay root> <out>');

const translation = {};
for (const app of ['base','zte-pon']) {
    const buf=readFileSync(join(base,'usr/lib/lua/luci/i18n',app+'.zh-cn.lmo'));
    const end=buf.length-4;
    for (let i=buf.readUInt32BE(end);i<end;i+=16) {
        const off=buf.readUInt32BE(i+8), length=buf.readUInt32BE(i+12);
        translation[buf.readUInt32BE(i).toString(16).padStart(8,'0')]=buf.toString('utf8',off,off+length);
    }
}
const installed = existsSync(join(packages,'www/luci-static'));
const item = (source, target) => join(packages, installed ? target : source);
const readMenu = (f, name) => JSON.parse(readFileSync(item(f, 'usr/share/luci/menu.d/luci-app-zte-'+name+'.json'),'utf8'));
const all = { ...readMenu('luci-app-zte-fttr/root/usr/share/luci/menu.d/luci-app-zte-fttr.json', 'fttr'),
    ...readMenu('zte-fttr-dhcp-guard/files/menu.json', 'fttr-dhcp'),
    ...readMenu('luci-app-zte-mesh/root/usr/share/luci/menu.d/luci-app-zte-mesh.json', 'mesh') };
const menus = { fttr:Object.values(all).filter(n => n.action.path?.startsWith('zte-fttr/')).sort((a,b)=>a.order-b.order) };
assert.equal(menus.fttr.length,4);
const pages = { dhcp: 'fttr', controller:'mesh' };
const paths = {
    '/luci-static/resources/zte-fttr/zte-fttr.css': item('luci-app-zte-fttr/htdocs/luci-static/resources/zte-fttr/zte-fttr.css','www/luci-static/resources/zte-fttr/zte-fttr.css'),
    '/luci-static/resources/view/zte-fttr/dhcp.js': item('zte-fttr-dhcp-guard/files/dhcp.js', 'www/luci-static/resources/view/zte-fttr/dhcp.js'),
    '/luci-static/resources/view/zte-mesh/controller.js': item('luci-app-zte-mesh/htdocs/luci-static/resources/view/zte-mesh/controller.js', 'www/luci-static/resources/view/zte-mesh/controller.js')
};
const calls=[], writes=[], opened=[], issues=[];
let current='normal';
const laptop = {macaddr:'02:00:00:00:00:11',hostname:'笔记本',ipaddr:'192.168.100.13',expires:false};
const phone = {macaddr:'02:00:00:00:00:21',hostname:'手机',ipaddr:'192.168.100.36',expires:3600};
let leases=[laptop];
function addr() {
    const a={bridged:true,meter:'on',requests:8,outbound:6,inbound:2,filter:'off',saved:'off',dropped:null};
    if(current==='off') Object.assign(a,{meter:'off',requests:null,outbound:null,inbound:null});
    if(current==='unknown') Object.assign(a,{meter:'unknown',filter:'unknown',saved:'unknown'});
    if(current==='unbridged') a.bridged=false;
    if(current==='waiting') Object.assign(a,{requests:0,inbound:0,outbound:0});
    if(current==='mismatch') Object.assign(a,{filter:'on',saved:'off'});
    if(current==='no-reply') Object.assign(a,{inbound:0,outbound:0});
    if(current==='ok') Object.assign(a,{inbound:0,outbound:8});
    if(current==='filter') Object.assign(a,{filter:'on',saved:'on',dropped:3});
    return a;
}
function mesh() {
    const d={enabled:true,ready:true,remaining:0,
        profiles:[{id:'ap0',ssid:'Home-LAN',encryption:'psk2',device:'radio0'},{id:'ap1',ssid:'Home-LAN-5G',encryption:'sae-mixed',device:'radio1'}],
        nodes:[{id:'02:00:00:00:00:21',model:'模拟 EasyMesh 节点',port:'fttr0',agent:true,direct:true,check2:'新报告中名称一致',check5:'已发送，待新报告'},
            {id:'02:00:00:00:00:31',model:'1905.1',port:'lan3',agent:false,direct:true}],
        local:[{bssid:'02:00:00:00:00:11',ssid:'Home-LAN',btm:true,api:true,channel:6}],
        moves:[{dst_mac:'local',cur_bssid:'02:00:00:00:00:11',sta_mac:'02:00:00:00:00:45',
            target_bssid:'02:00:00:00:00:22',channel:11,opclass:81,to:'02:00:00:00:00:21'}]};
    if(current==='off') Object.assign(d,{enabled:false,ready:false,nodes:[],moves:[],local:[],profiles:[]});
    if(current==='recheck'||current==='approved'){
        d.moves=[];
        Object.assign(d.nodes[0],{check2:'未选择',check5:'未选择',reviews:[{
            local:'02:00:00:00:00:11',bssid:'02:00:00:00:00:22',ruid:'02:00:00:00:00:24',
            band:0,channel:11,ssid:'Home-LAN',auth:'psk2',approved:current==='approved'
        }]});
    }
    if(current==='single') d.profiles.splice(1);
    if(current==='nodirect') d.nodes[0].direct=false;
    if(current==='pending') d.ready=false;
    if(current==='bands') {d.profiles[0].band='2g';d.profiles[1].band='5g';}
    if(current==='empty') Object.assign(d,{nodes:[],moves:[],local:[]});
    if(current==='pairing') d.remaining=52;
    if(current==='long'){
        d.nodes[0].model='ZXHN-SIMULATED-DEVICE-'.repeat(4);
        d.profiles[1].ssid=d.local[0].ssid='V'.repeat(32);
    }
    return d;
}
function rpc(msg) {
    const result=r=>({jsonrpc:'2.0',id:msg.id,result:r});
    if(msg.method==='list') return result([]);
    const [,object,method,args]=msg.params;
    calls.push([object,method]);
    let data={};
    if(object==='luci-rpc'&&method==='getDHCPLeases') {
        assert.deepEqual(args,{family:4});
        return leases===null ? result([6]) : result([0,{dhcp_leases:leases}]);
    }
    if(object==='luci.zte_fttr_dhcp'||object==='luci.zte_mesh'){
        if(method==='status') data=addr();
        else if(method==='get_dashboard') data=mesh();
        else {
            writes.push([method,args]);
            data={ok:true};
            if(method==='change') current=({start:'waiting',stop:'off',protect:'filter',release:'normal'})[args.action];
            if(method==='set_enabled') current=args.enabled?'normal':'off';
            if(method==='sync') current='pairing';
            if(method==='cancel') current='normal';
            if(method==='recheck') current='approved';
        }
    }else if(object==='session'&&method==='access') data={access:current!=='readonly'};
    else if(object==='file'&&method==='list') data={entries:[]};
    else if(method==='dump') data={interface:[]};
    return result([0,data]);
}
function html(name,dark) {
    const app=pages[name], requestpath=app==='mesh'?['admin','network','zte-mesh']:['admin','network','zte-fttr',name];
    const env={requestpath,dispatchpath:requestpath,documentroot:'/www',scriptname:'/cgi-bin/luci',resource:'/luci-static/resources',
        media:'/luci-static/argon',ubuspath:'/ubus/',sessionid:'00000000000000000000000000000001',token:'demo',
        pollinterval:5,nodespec:{satisfied:true,readonly:current==='readonly'},apply_timeout:5,apply_holdoff:4,apply_rollback:90,apply_display:4};
    const tabs=app==='mesh'?'':menus[app].map(n=>{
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
        '<link rel="stylesheet" href="/luci-static/resources/zte-fttr/zte-fttr.css">'+
        '<script>window.L=new LuCI('+JSON.stringify(env)+');L.require("view.zte-'+app+'.'+name+'").then(async v=>{if('+JSON.stringify(app)+'==="mesh"){if(!L.loaded)await new Promise(r=>document.addEventListener("luci-loaded",r,{once:true}));const root=document.getElementById("view");root.className="optics";const radio=document.createElement("div");radio.className="op-wireless op-surface";radio.append(v.render(await v.load(),true));root.append(radio);}window.page=v;}).catch(e=>document.querySelector("#view").textContent=e.stack);</script></body></html>';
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

        const file = paths[path] || join(base,'www',path);
        if(existsSync(file)) return serve(types[extname(path)], readFileSync(file));
    }
    if(path!=='/favicon.ico') console.warn('Missing',path);
    res.writeHead(404);res.end();
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const url = 'http://127.0.0.1:' + server.address().port;
mkdirSync(out, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'g7615-optics-browser-'));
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
    await until('location.href==='+JSON.stringify(href)+'&&document.readyState==="complete" && typeof window.page !== "undefined" && !!document.querySelector("#view h2,#view .op-radio-panel")',4000);

    await evaluate("document.fonts.ready.then(()=>true)");
    await delay(100);
}
async function shot(name) {
    const [width,height]=await evaluate('[innerWidth,Math.ceil(document.querySelector("#view").getBoundingClientRect().bottom+20)]');
    const snap=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:0,y:0,width,height:Math.min(height,2400),scale:1}});
    writeFileSync(join(out,name+'.png'),Buffer.from(snap.data,'base64'));
}
async function read(sel) {return evaluate('document.querySelector('+JSON.stringify(sel)+')?.innerText');}
async function check(name,w) {
    const detail=await evaluate('(()=>{const v=document.querySelector("#view"); const q=[...v.querySelectorAll(".table,.tr,.td,.th,p,button,select,input,.fttr-address,.fd-card,.fd-stats,.fd-stat,summary"),v,document.body,document.querySelector("#tabmenu")]; return q.filter(n=>n.offsetWidth).map(n=>[n.className||n.tagName,n.clientWidth,n.scrollWidth,Math.floor(n.getBoundingClientRect().left),Math.ceil(n.getBoundingClientRect().right)]).filter(x=>x[3]<-1||x[4]>innerWidth+1||x[2]>x[1]+2)})()');
    if(detail.length) issues.push([name,w,detail.slice(0,6)]);
}
async function button(label,accept=false){
    const result=await evaluate('(()=>{window.confirm=m=>{window.confirmMessage=m;return '+accept+'};const b=[...document.querySelectorAll("#view button")].find(n=>n.textContent.includes('+JSON.stringify(label)+'));if(!b||b.disabled||!b.offsetWidth)return false;b.click();return true})()');
    assert(result,'missing/disabled '+label+' '+await read('#view'));
    await delay(250);
}
const query = txt=>'document.querySelector("#view").textContent.includes('+JSON.stringify(txt)+')';
try {
    const {targetId}=await send('Target.createTarget',{url:'about:blank'});
    ({sessionId}=await send('Target.attachToTarget',{targetId,flatten:true}));
    await send('Page.enable');
    await send('Runtime.enable');
    async function advanced(){
        const summary='document.querySelector("#view details > summary")';
        assert(await evaluate('!!'+summary));
        await evaluate('if(!'+summary+'.parentNode.open) '+summary+'.click()');
        await until(summary+'.parentNode.open');
        await delay(100);
    }
    const visible = label=>'Array.from(document.querySelectorAll("#view button")).some(b=>b.textContent.includes('+JSON.stringify(label)+')&&b.checkVisibility())';
    async function counters(expected) {
        const counts=await evaluate('Array.from(document.querySelectorAll(".fttr-address .fd-stats dd")).filter(n=>n.checkVisibility()).map(n=>n.innerText)');
        assert.deepEqual(counts,expected);
        assert.equal(await evaluate('document.querySelectorAll(".fttr-address details .fd-stats").length'),0);
    }
    async function checkColumn(dark) {
        await size(1440);
        await check('dhcp-wide',1440);
        await counters(['8','6','2']);
        const boxes=await evaluate('["#tabmenu",".fttr-address"].map(q=>{const b=document.querySelector(q).getBoundingClientRect();return [Math.round(b.x),Math.round(b.width)]})');
        assert.deepEqual(boxes,[[36,1368],[36,1368]]);
        const colors=await evaluate('Array.from(document.querySelectorAll(".fd-tools button")).map(e=>[getComputedStyle(e).color,getComputedStyle(e).backgroundColor])');
        assert.deepEqual(colors[0],['rgb(255, 255, 255)','rgb(76, 91, 230)']);
        assert.equal(colors[1][0],dark?'rgb(236, 241, 254)':'rgb(32, 44, 69)');
        await shot(dark?'dhcp-1440-dark':'dhcp-1440');
    }
    for(const name of ['dhcp','controller']){
        await page(name);
        assert.equal(await evaluate('document.querySelector("#view details")?.open'),false);
        assert.equal(await evaluate(visible(name==='dhcp'?'开启过滤':'建议切换')),false);
        if(name==='dhcp') await checkColumn(false);
        for (const mode of ['','-advanced']) {
            if(mode) await advanced();
            for (const w of [1096,390,320,768,610,855,1280]) {
                await size(w);await check(name+mode,w);
                if (name==='dhcp') {
                    const tabs=await evaluate('(()=>{const m=document.querySelector("#tabmenu .tabs");return [m.clientWidth,m.scrollWidth]})()');
                    assert(tabs[0] >= tabs[1]-1,'DHCP tabs clipped at '+w);
                }
                if([390,1096,320,1280].includes(w)) await shot(name+mode+'-'+w);
            }
        }
        await page(name,390,'normal',true);
        await check(name+'-dark',390);await shot(name+'-390-dark');
        if(name==='dhcp') { await checkColumn(true); await size(390); }
        await advanced();await shot(name+'-advanced-390-dark');
        await page(name,390,'off');await check(name+'-off',390);await shot(name+'-off-390');
        await page(name,390,'readonly');await advanced();
        const buttons=await evaluate('Array.from(document.querySelectorAll("#view button")).filter(b=>!b.disabled).map(b=>b.innerText)');
        console.log(name+' readonly enabled controls',buttons);
        assert.deepEqual(buttons,['刷新']);
        // A read-only DHCP lease selector filters data in the browser, without changing configuration.
        assert.equal(await evaluate('document.querySelectorAll("#view select:not([disabled])").length'),name==='dhcp'?1:0);
        await button('刷新');
        assert.deepEqual(writes,[]);
    }
    await page('controller',320,'long'); await advanced(); await check('controller-long',320);
    await shot('controller-long-320');
    for(const scenario of ['empty','nodirect','pending']){
        await page('controller',390,scenario);
        assert.equal(await evaluate('document.querySelectorAll("#view select").length'),0);
        assert.equal(await evaluate(visible('同步 Wi-Fi')),false);await shot('controller-'+scenario+'-390');
    }
    await page('controller',390,'bands');
    assert.deepEqual(await evaluate('Array.from(document.querySelectorAll("#view select")).map(s=>s.value)'),['ap0','ap1']);
    await shot('controller-bands-390');
    await page('controller',390,'single');
    await button('两个频段用同一 Wi-Fi');
    assert.deepEqual(await evaluate('Array.from(document.querySelectorAll("#view select")).map(s=>s.value)'),['ap0','ap0']);
    assert.deepEqual(writes,[]);
    await shot('controller-single-390');
    await page('controller',390,'pairing');await advanced();
    assert.equal(await evaluate('document.querySelectorAll("#view select").length'),0);
    assert.equal(await evaluate('Array.from(document.querySelectorAll("#view button:disabled")).length'),2);
    await shot('controller-pairing-390');
    console.log('Width issues:',JSON.stringify(issues));
    console.log('PASS initial loads, no write RPCs.');
    for(const [scenario,match] of [['no-reply','尚未看到主机回复'],['ok','核实实际拿到'],['unbridged','尚未接入'],['unknown','无法读取排查状态'],['filter','不会关闭过滤'],['mismatch','不一致']]){
        await page('dhcp',390,scenario);
        assert((await read('#view')).includes(match));
        await shot('dhcp-'+scenario+'-390');
    }
    async function selectLease(mac){
        await evaluate('(()=>{const s=document.querySelector("#view select");s.value='+JSON.stringify(mac)+';s.dispatchEvent(new Event("change"))})()');
    }
    await page('dhcp',390,'readonly');
    assert.equal(await evaluate('document.querySelector("#view input").checkVisibility()'),false);
    await selectLease('manual');
    await evaluate('(()=>{const s=document.querySelector("#view input");s.value='+JSON.stringify(phone.macaddr)+';s.dispatchEvent(new Event("input"))})()');
    assert((await read('#view')).includes('没有这个 MAC'));
    await check('dhcp-manual',390);await shot('dhcp-manual-390');
    leases=[phone,laptop];await button('刷新');await until(query('本轮新出现'));
    await selectLease(phone.macaddr);
    leases=null;await button('刷新');await until(query('暂时无法读取主机租约'));
    assert(!(await read('#view')).includes(phone.ipaddr));await shot('dhcp-noacl-390');
    assert.deepEqual(writes,[]);
    leases=[laptop];
    await page('dhcp',390,'off');
    assert.equal(await evaluate('document.querySelectorAll("#view select").length'),0);
    await button('开始排查');await until(query('刷新看结果'));
    await counters(['0','0','0']);
    assert.equal(await evaluate(visible('开启过滤')),false);
    await shot('dhcp-waiting-390');
    leases=[laptop,phone];
    current='ok';await button('刷新看结果');await until(query('核实实际拿到'));
    await selectLease(phone.macaddr);
    assert((await read('#view')).includes(phone.ipaddr+'。本轮新出现'));
    for (const width of [320,1096,390]) {
        await size(width);await check('dhcp-device',width);await shot('dhcp-device-'+width);
    }
    await selectLease(laptop.macaddr);
    assert((await read('#view')).includes('未确认本轮是否续租'));
    leases=[{...laptop,ipaddr:'192.168.100.42'},phone];
    await button('刷新看结果');await until(query('192.168.100.42'));
    assert((await read('#view')).includes(laptop.ipaddr));
    await shot('dhcp-changed-390');
    await advanced();
    await button('开启过滤'); assert.equal(writes.length,1);
    await button('开启过滤',true); await until(query('关闭过滤'));
    assert(await evaluate('document.querySelector("#view details").open'));
    await button('关闭过滤'); assert.equal(writes.length,2);
    await button('关闭过滤',true); await until(query('开启过滤'));
    await button('停止并清零'); await until(query('开始排查'));
    assert.equal(await evaluate('document.querySelectorAll("#view select").length'),0);
    await counters([]);
    console.log('PASS light/dark full-width DHCP view and tabs, visible counters and collapsed guard.');
    console.log('PASS per-device DHCP lease comparison, manual lookup, read-only and unavailable RPC.');
    assert.deepEqual(writes.map(([m,a])=>[m,a.action,a.confirm]),[['change','start',false],['change','protect',true],['change','release',true],['change','stop',false]]);
    console.log('PASS DHCP diagnostics, advanced guard controls and 4 simulated RPCs, cancelled confirmations send nothing.');
    await page('controller',390,'off');
    await button('启用控制器');await until(query('同步 Wi-Fi'));
    await button('同步 Wi-Fi');assert.equal(writes.length,5);
    await evaluate('document.querySelectorAll("#view select").forEach((s,i)=>{s.value="ap"+i;s.dispatchEvent(new Event("change"))})');
    await button('同步 Wi-Fi');assert.equal(writes.length,5);
    assert((await evaluate('window.confirmMessage')).includes('Home-LAN-5G'));
    await button('同步 Wi-Fi',true); await until(query('结束窗口'));
    assert.equal(writes.at(-1)[1].profile2,'ap0');assert.equal(writes.at(-1)[1].profile5,'ap1');
    await button('结束窗口');await until('!'+query('结束窗口'));
    await advanced();
    await button('建议切换');assert.equal(writes.length,7);
    await button('建议切换',true);await button('关闭控制器');
    assert.deepEqual(writes.slice(4).map(v=>v[0]),['set_enabled','sync','cancel','steer','set_enabled']);
    assert.deepEqual(opened,[]);
    console.log('PASS dual-band selection, node sync confirmation, close window, steering confirmation and controller toggle via mock RPC.');
    await page('controller',390,'recheck');
    assert(!(await evaluate(visible('重新核对'))));
    await advanced();await shot('recheck-390');
    await size(320); await check('recheck',320);
    const prior=writes.length;
    await button('重新核对');
    assert.equal(writes.length,prior);
    assert.match(await evaluate('window.confirmMessage'),/不会发送密码/);
    await button('重新核对',true);await until(query('已手动核对'));
    assert.deepEqual(writes.slice(prior),[['recheck',{peer:'02:00:00:00:00:21',bssid:'02:00:00:00:00:22',
        local:'02:00:00:00:00:11',ruid:'02:00:00:00:00:24',band:0,channel:11,ssid:'Home-LAN',auth:'psk2',confirm:true}]]);
    assert(!(await evaluate(visible('重新核对'))));
    console.log('PASS optional session-only AP recheck, cancellation and confirmation without sync or steering.');
    writeFileSync(join(out,'checks.json'),JSON.stringify({packages,paths,issues,writes},null,2));
    assert.deepEqual(issues,[]);
    if (failures.length) throw Error(failures.join('\n'));
} catch(error) {
    console.error('Browser failures:',failures.slice(-4),'Recent RPCs',calls.slice(-6));
    throw error;
} finally {
    child.kill('SIGTERM');
    if(child.exitCode==null&&!child.signalCode) await once(child,'exit');
    server.close();
    rmSync(profile,{recursive:true,force:true,maxRetries:5});
}
