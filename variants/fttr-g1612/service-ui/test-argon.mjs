// SPDX-License-Identifier: GPL-2.0-only
// Exercise the installed Argon stylesheet inside its real layout hierarchy.
// All state, including navigation, is local. No router or session is used.
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

export function shell(markup, app) {
    const items = ['接口','网口配置','无线','PON 光口接入','FTTR 全光组网','DHCP','DNS','网络诊断','防火墙'];
    const children = items.map((title,i)=>'<li class="'+(i===(app==='fttr'?4:3)?'active':'')+'"><a data-title="'+title.replace(' ','_')+'" href="#">'+title+'</a></li>').join('');
    const menu = [['Home','首页'],['Wizard','网络向导'],['Status','状态'],['System','系统'],['iStore','iStore'],['Services','服务'],['NAS','网络存储'],['Network','网络'],['Logout','退出']].map(([id,title],i)=>{
        const slide = i>=2 && i<8, active = i===7?' active':'';
        return '<li class="'+(slide?'slide':'')+active+'"><a class="'+(slide?'menu':'')+active+'" data-title="'+id+'" href="#">'+title+'</a>'+
            (active?'<ul class="slide-menu active">'+children+'</ul>':'')+'</li>';
    }).join('');
    const before = '<div class="main"><div class="main-left" id="mainmenu">'+
        '<div class="sidenav-header d-flex align-items-center"><a class="brand" href="#">iStoreOS</a></div>'+
        '<div style="display:flex;flex-direction:column;position:relative;align-items:center"><input id="menu_search" type="text" placeholder="搜索菜单"></div>'+
        '<ul class="nav active">'+menu+'</ul></div><div class="main-right">'+
        '<header class="bg-primary"><div class="fill"><div class="container">'+
        '<div class="flex1"><a class="showSide"></a><a class="brand" href="#">iStoreOS</a></div>'+
        '<div class="status" id="indicators"></div></div></div></header><div class="darkMask"></div>';
    const after = '<footer class="mobile-hide"><div><a>Powered by LuCI (no branch) branch (26.356.49588~826749d)</a> / <a>ArgonTheme v2.2.12.4-r20260813</a> / iStoreOS 25.12.7 r0-1face01</div></footer>';
    return markup.replace(/<style>.*?<\/style>/,'<link rel="stylesheet" href="/luci-static/resources/easepi/easeicon.css">')
        .replace('<div id="indicators"></div>',before)
        .replace('<div id="view"></div></div></div>', '<div id="view"></div></div>'+after+'</div></div></div>');
}

export function rooms(d,current,room) {
    if (current==='tewa') {
        d.onus[0].distance_m=1.8;
        Object.assign(d.olt,{bip_span_s:58,bias_ma:22.57,temp_c:45,vcc_v:3.233});
    }
    if (current==='many') {
        d.onus=Array.from({length:6},(_,i)=>room(i,'房间 '+(i+1),'G1612',12+i,-16-i));
        d.olt.online_count=6;
    }
    if (current==='measurements' || current==='no-laser') {
        d.olt.tx_dbm=-2.46;
        d.olt.laser_on=current!=='no-laser';
        d.onus=[room(1,'客厅','G1612',15,-14.2),room(2,'书房','G1612',3,-39.5),
            room(3,'未连接','G1612',8,-12.2,false),room(4,'房间名称'.repeat(8),'G1612',18,0.001)];
        Object.assign(d.onus[0],{onu_optical_fixed:true,onu_rx_raw_dbm:15.8,onu_tx_dbm:1.15,onu_tx_raw_dbm:31.15});
        Object.assign(d.onus[2],{blocked:true,onu_tx_dbm:1.5});
        Object.assign(d.onus[3],{auth_state:'pending',onu_tx_dbm:null});
    }
    if (current==='paths') {
        Object.assign(d.olt,{online_count:1,tx_dbm:-2.456,bias_ma:22.57,temp_c:45,vcc_v:3.233});
        d.onus=[room(0,'FTTR-ONU-1','',3,null,false),room(1,'FTTR-ONU-TXC','',96.3,-4.874)];
        d.onus[0].offline_reason='';
        Object.assign(d.onus[1],{olt_rx_dbm:null,web:{},omci_diag:{finished:true,mib_complete:true,uni_count:4,mib_received:410,mib_total:410,issue:'none'}});
    }
}
const routes=[['overview','tewa'],['optical','paths'],['provision','tewa'],['dhcp','normal'],
    ['status','normal'],['config','normal'],['diagnostics','normal']];
const metrics = `(()=>{
    const rect = n=>{const b=n.getBoundingClientRect();return [b.x,b.y,b.width,b.height].map(Math.round)};
    const $ = s=>document.querySelector(s);
    const area = $('.optics, .fttr-address');
    const container = $('#maincontent > .container');
    const visible = el=>el.checkVisibility() && el.offsetWidth > 0;
    const boxes = [...area.children].flatMap(n=>getComputedStyle(n).display==='contents'?[...n.children]:[n]).filter(visible).map(n=>[n.className||n.tagName,...rect(n)]);
    const c = rect(container), css=getComputedStyle(container);
    const left = Math.round(c[0]+parseFloat(css.paddingLeft)), right = Math.round(c[0]+c[2]-parseFloat(css.paddingRight));
    const overflow = [...document.querySelectorAll('#tabmenu, #tabmenu li, #view, .optics, .fttr-address, .op-surface, .op-row, .op-summary-title, .op-radio-peer, .op-heading-title, .op-value, .op-button, .fd-card, .fd-tools, .op-heading, .op-tag, .op-node, .op-meter, .op-detail-grid, .op-room, .op-entries, .op-entries td, .op-identity, .op-room-tools, .op-topology, .op-connection, .op-link-group, .op-route, .op-room-info, .op-room-title, .op-room-heading, .op-choose, .op-watts, .op-light-path, .op-lanes, .op-direction, .op-focus, .op-uni, .op-stats, .op-span, .op-beam, .op-pick, .cbi-page-actions')].filter(visible).filter(n=>{
        const r=n.getBoundingClientRect();
        return r.left < left-2 || r.right>right+2 || n.scrollWidth>n.clientWidth+2;
    }).map(n=>[n.className||n.tagName,rect(n),n.scrollWidth]);
    return {left,right,sidebar:rect($('#mainmenu'))[2],tabs:rect($('#tabmenu')),root:rect(area),boxes,overflow,
        screen:innerWidth,body:document.documentElement.scrollWidth};
})()`;

export async function run({page,evaluate,send,until,click,writes,failures,out,mode}) {
    const full=mode==='--argon', baseline=mode==='--baseline';
    const records=[];
    const capture = async (name,w,height)=>{
        const h=await evaluate('Math.ceil(document.querySelector("#maincontent").getBoundingClientRect().bottom+scrollY+10)');
        if(h>height) {
            // Argon's scroller lives inside the page. Extend the viewport to show the entire form.
            await viewport(w,h);
        }
        const clip = {x:0,y:0,width:w,height:Math.max(height,h),scale:1};
        const img=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip});
        writeFileSync(join(out,name+'.png'),Buffer.from(img.data,'base64'));
        if (w===2560 && !full) {
            const thumb=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,
                clip:{...clip,height:Math.max(h,950),scale:0.55}});
            writeFileSync(join(out,name+'-small.png'),Buffer.from(thumb.data,'base64'));
        }
    };
    async function viewport(width,height) {
        await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<640});
        await delay(65);
        await evaluate(`Promise.all([document.fonts.ready,...document.getAnimations()
            .filter(a=>a.effect.getTiming().iterations!==Infinity && a.effect.getTiming().duration<500)
            .map(a=>a.finished.catch(()=>null))]).then(()=>true)`);
    }
    const widths=full?[2560,1920,1760,1699,1512,1440,1366,1280,1080,1024,900,768,650,600,430,390,360,320]:[2560];
    const frames=full?routes.concat([['overview','normal'],['overview','many'],['overview','empty'],['overview','off'],
        ['overview','idle'],['overview','long'],['optical','tewa'],['provision','radio-edit'],['dhcp','idle'],
        ['status','off'],['status','provisioned'],['provision','radio-ready'],
        ['optical','measurements'],['optical','no-laser'],['overview','measurements']]):routes;
    for(const dark of full?[false,true]:[false]) for (const [name,scenario] of frames) {
        const primary=routes.some(([n,s])=>n===name&&s===scenario);
        const key=name+(primary?'':'-'+scenario)+(dark?'-dark':'');
        await page(name,2560,scenario,dark);
        if(name==='provision') {
            await until('!!document.querySelector("#wireless .op-radio-panel")');
            if(scenario.startsWith('radio-')) await until('document.querySelectorAll("#wireless select").length>=2');
        }
        await evaluate('document.querySelector(".main-right").scrollTop=0');
        for (const w of primary?widths:[2560,1800,1440,960,390,320]) {
            const h=w===2560?1271:w>=1280?980:w>=600?1000:844;
            await viewport(w,h);
            const r=await evaluate(metrics);
            const record={name,scenario,dark,...r};
            records.push(record);
            if (w===2560) console.log(key,r.left,r.right,r.root,'overflow',r.overflow.length);
            if (([2560,1440,390].includes(w) && (primary || ['many','radio-ready','tewa','normal','empty'].includes(scenario))) || (!primary && w===2560 && !dark) || r.overflow.length)
                await capture(key+'-'+w,w,h);
            if (baseline) continue;
            const aligned=b=>Math.abs(r.left-b[0])<=2 && Math.abs(r.right-b[0]-b[2])<=2;
            assert(aligned(r.tabs) && aligned(r.root), JSON.stringify(record));
            assert(!r.overflow.length && r.body<=w+1,JSON.stringify(record));
            if(w===2560) {
                assert.equal(r.sidebar,240);
                assert.equal(r.left,260);
                assert(r.right>=2528 && r.right<=2540);
            }
            if(name==='provision') {
                const cards=r.boxes;
                assert.equal(cards.length,3);
                for(const [i,[c,x,y,width,height]] of cards.entries()) {
                    assert(aligned([x,y,width,height]) && c.includes(['op-basic','op-wireless','op-access'][i]),JSON.stringify(record));
                    if (i>0) assert(y>=cards[i-1][2]+cards[i-1][4]+12,JSON.stringify(record));
                }
            }
            if(['measurements','no-laser'].includes(scenario)) {
                const x=await evaluate(`[...document.querySelectorAll('.op-entries tbody tr')].map(row=>({
                    data:[...row.cells].map(c=>c.textContent.trim()),marked:!!row.querySelector('.zfttr-pill'),
                    action:row.cells[7].querySelector('button')?.checkVisibility(),
                    offline:row.cells[3].checkVisibility(),hiddenLink:!!row.querySelector('.op-web')
                }))`);
                assert.equal(x.length,4);
                assert.equal(x[0].marked,true);
                assert.match(x[0].data[4],/-14.20 dBm已纠偏/);
                assert.equal(x[0].data[6],scenario==='no-laser'?'—':'11.74dB');
                if(name==='optical') {
                    assert.equal(x[0].data[2],'1.15dBm');
                    assert.match(await evaluate("document.querySelector('.op-reverse').textContent"),
                        /主光猫收光-15.00 dBm上行光衰16.15dB从光猫发光1.15dBm/);
                }
                assert.equal(x[1].data[4],'—');
                assert.equal(x[1].data[6],'—');
                assert.deepEqual(x[2].data.slice(1,7),['已隔离','—','—','—','—','—']);
                assert.equal(x[2].hiddenLink,false);
                assert(x[2].action);
                assert.equal(x[2].offline,r.root[2]>1000);
                assert.match(x[3].data.join(''),/认证中/);
                assert.equal(x[3].data[4],'待核实');
                assert.equal(x[3].data[6],'—');
            }
            if(name==='overview' && scenario==='tewa') {
                const focus = await evaluate(`(()=>{
                    const one=s=>document.querySelector(s);
                    const rect=s=>{const b=one(s).getBoundingClientRect();return [b.x,b.y,b.right,b.bottom]};
                    return {path:rect('.op-route'),room:rect('.op-room-info'),title:rect('.op-title'),
                        tools:rect('.op-room-tools'),devices:one('.op-route').textContent,
                        cols:document.querySelectorAll('.op-link-group').length,
                        ports:document.querySelectorAll('.op-uni').length,
                        details:one('.op-room-info').textContent,
                        wan:one('.op-uplink').checkVisibility(),
                        gateway:rect('.op-photo .op-hardware'),remote:rect('.op-photo .op-device-art')};
                })()`);
                assert.match(focus.devices,/电口 WAN.*G7615V2.*1.8 m.*收光 待核实.*TEWA-272G/s);
                assert.match(focus.details,/在线.*下发结束.*4 分 38 秒/);
                assert.equal(focus.ports,4);
                assert.equal(focus.cols,4);
                assert.equal(focus.wan,r.root[2]>660);
                assert(focus.gateway[2]<focus.remote[0]);
                if(r.root[2]>980) assert(focus.path[2]<focus.room[0]);
                else assert(focus.path[3]<=focus.room[1]);
                if(r.root[2]>800) assert(focus.title[2]<focus.tools[0] && Math.abs(focus.title[1]-focus.tools[1])<10);
            }
            if(name==='optical' && ['paths','tewa'].includes(scenario)) {
                const optics=await evaluate(`[...document.querySelectorAll('.op-direction')].map(n=>n.textContent)`);
                assert.equal(optics.length,2);
                if(scenario==='paths') assert.match(optics[0],/主光猫发光-2.46dBm下行光衰2.42dB从光猫收光-4.87 dBm/);
                else assert.match(optics[0],/下行暂不计光衰从光猫收光待核实/);
                assert.match(optics[1],/主光猫收光—上行暂无数据从光猫发光—/);
                const rows=await evaluate(`(()=>{
                    const table=document.querySelector('table.op-entries');
                    if(!table) return null;
                    const at=n=>{const b=n.getBoundingClientRect();return [b.x,b.y,b.width,b.height].map(Math.round)};
                    const data=[...table.rows].slice(1);
                    const tools=document.querySelector('.op-room-tools');
                    return {box:at(table),rows:data.map(row=>[...row.cells].map(at)),
                        title:at(document.querySelector('.op-head .op-title')),tools:tools&&at(tools),
                        text:data.map(row=>[...row.cells].map(td=>td.textContent.trim()))};
                })()`);
                assert(rows && aligned(rows.box),JSON.stringify([record,rows]));
                assert.equal(rows.rows.length,scenario==='paths'?2:1);
                for(const [i,cells] of rows.rows.entries()) {
                    assert.equal(cells.length,8);
                    if(r.root[2]>1000) {
                        for(const [j,[x,y,ww,hh]] of cells.entries()) {
                            assert(Math.abs(y-cells[0][1])<2 && Math.abs(hh-cells[0][3])<2);
                            if(j>0) assert(Math.abs(x-cells[j-1][0]-cells[j-1][2])<2);
                        }
                    }
                    if(scenario==='tewa') {
                        assert.match(rows.text[i][0],/TEWA-272G/);
                        assert.deepEqual(rows.text[i].slice(3,7),['1.8 m','待核实','—','—']);
                    } else if(!i) assert.deepEqual(rows.text[i].slice(1,7),['离线','—','—','—','—','—']);
                    else assert.deepEqual(rows.text[i].slice(3,7),['96.3 m','-4.87 dBm','—','2.42dB']);
                }
                if(r.root[2]>800 && rows.tools)
                    assert(rows.title[0]+rows.title[2]<rows.tools[0] && Math.abs(rows.title[1]-rows.tools[1])<10);
            }
        }
    }
    writeFileSync(join(out,'argon.json'),JSON.stringify(records,null,2));
    assert.deepEqual(writes,[]);
    assert.deepEqual(failures,[]);
    console.log('PASS Argon shell, '+records.length+' measurements, no write RPCs or exceptions.');
}

