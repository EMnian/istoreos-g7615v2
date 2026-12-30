// SPDX-License-Identifier: GPL-2.0-only
// Run the actual LuCI detail modal with a text-only DOM and no device calls.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

assert(process.argv[2], 'node test-ui.mjs <patched package/zte>');
const source = name => readFileSync(join(process.argv[2], 'luci-app-zte-fttr', name), 'utf8');
const js = source('htdocs/luci-static/resources/view/zte-fttr/overview.js');
const rpc = source('root/usr/share/rpcd/ucode/luci.zte_fttr');
assert.match(rpc, /item\.omci_diag = omci_diagnostics\(o\.omci_diag\)/);

let text, buttons;
function E(tag, attrs, children) {
    if (tag === 'button') buttons.push(children);
    return [children].flat().join(' ');
}
const view = new Function('view', 'ui', 'panel', 'api', 'E', js)(
    { extend: o => o }, { showModal: (_, body) => { text = body.join(' '); } },
    { nodeState: () => ['在线'], validID: () => true, distance: () => '' },
    { pill: (_, label) => label, fmtDbm: () => '--', opticalFixMark: () => '', onuWebUrl: () => '' }, E);
function modal(omci_diag, online = true) {
    buttons = [];
    text = '';
    view.openOnuModal({ sn: 'TEST00000001', onu_id: 1, online, omci_diag, unis: [{port:1,link:true,speed_mbps:1000,vlan_id:0}] });
    assert.deepEqual(buttons, online ? ['重新注册（重测距）', '取消', '保存设置'] : ['取消', '保存设置']);
    assert.match(text, /当前状态.*房间名称.*高级设置与诊断.*设备 SN.*加入白名单/);
    assert.doesNotMatch(text, /能上网|可上网|网络正常|undefined|NaN|PRIVATE/);
    return text;
}

const ok = { guard: 1, finished: true, failed: 0, mib_total: 20, mib_received: 20,
    mib_complete: 1, uni_count: 2, veip: 0, check_total: 2, check_ok: 2,
    check_unknown: 0, check_mismatch: 0, private_extra: 'PRIVATE' };
const partial = { ...ok, mib_received: 3, mib_complete: 0, uni_count: 0, check_total: 0, check_ok: 0 };
const retry = { ...partial, mib_retried: true, first_received: 7, first_total: 20 };
assert.doesNotMatch(modal(), /OMCI 业务下发/);
assert.doesNotMatch(modal(ok, false), /OMCI 业务下发/);
assert.match(modal(ok), /本地 VLAN 设置.*未设置 VLAN/);
assert.doesNotMatch(modal({ ...ok, uni_count: 0 }), /1000 Mbps/);
assert.match(modal({ ...ok, uni_count: 0 }), /未发现物理网口/);
assert.match(modal(ok), /本轮下发结束.*完整 20\/20.*UNI 2 个.*VEIP 未发现.*一致 2\/2/);
assert.match(modal({ ...retry, finished: 0 }), /进行中.*读取中 3\/20.*首次 7\/20.*待检查/);
assert.match(modal({ ...retry, mib_stopped: 1, failed: 1 }), /配置已暂停.*不完整 3\/20.*已重试.*UNI 0 个.*未执行/);
assert.match(modal({ ...partial, guard: false }), /清单不完整，下发可能不全.*重试和回读未启用.*回读.*未启用/);
assert.match(modal({ ...ok, failed: 1, check_total: 0, check_ok: 0 }), /未同步.*未执行/);
assert.match(modal({ ...ok, veip: 1, rejected: 2, reject_result: 3, reject_me: 47, reject_inst: 257 }),
    /部分下发异常.*VEIP 已发现.*明确拒绝 2 次.*ME 47 实例 0x0101.*返回码 3/);
assert.doesNotMatch(modal({ ...ok, rejected: 1, reject_result: 7 }), /拒绝|部分下发异常/);
assert.match(modal({ ...ok, check_ok: 0, check_mismatch: 1, check_unknown: 1, check_inst: 258 }),
    /一致 0\/2.*不符或缺失 1.*无法确认 1.*0x0102（广播光口）/);
assert.match(modal({ ...ok, check_ok: 1, check_unknown: 1, check_inst: 259 }), /尚未全部确认.*无法确认 1.*0x0103/);
assert.match(modal({ ...ok, finished: false, check_ok: 1 }), /进行中.*一致 1\/2.*待完成/);

// Optional host ucode smoke test. Replace all external dependencies with local fixtures.
if (process.env.UCODE) {
    const input = rpc.replace(/^import .* from 'fs';/m, 'const readfile = () => null, access = () => false, popen = () => null;')
        .replace(/^import .* from 'uci';/m, `function cursor() {
            return { load: () => false, get_all: () => ({ enabled: '1' }), get: () => null, foreach: () => null };
        }`)
        .replace(/^import .* from 'ubus';/m, `function connect() {
            return { call: (o, m) => o == 'zte.fttr' && m == 'status' ? { onus: global.fixture } : {} };
        }`)
        .replace("return { 'luci.zte_fttr': methods };", 'print(sprintf("%J", methods.get_dashboard.call().onus));');
    assert.doesNotMatch(input, /^import /m);
    const fixture = [ { online: 1, omci_diag: ok }, { online: 0, omci_diag: ok }, { online: 1 } ];
    const res = spawnSync(process.env.UCODE, ['-D', 'fixture=' + JSON.stringify(fixture), '-'], { input, encoding: 'utf8' });
    assert.equal(res.status, 0, res.error?.message || res.stderr);
    const [active, offline, older] = JSON.parse(res.stdout);
    assert.equal(active.omci_diag.guard, true);
    assert.equal(active.omci_diag.veip, false);
    assert.equal(active.omci_diag.private_extra, undefined);
    assert.equal(offline.omci_diag, undefined);
    assert.equal(older.omci_diag, undefined);
    assert.equal(modal(active.omci_diag), modal(ok));
}
console.log('G1612 OMCI detail modal OK' + (process.env.UCODE ? ' + rpcd fixture OK' : ''));
