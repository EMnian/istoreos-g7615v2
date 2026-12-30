// SPDX-License-Identifier: GPL-2.0-only
// UCODE=/path/to/ucode node test.mjs <assembled package/zte>. No live rpcd calls.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const tree = process.argv[2];
assert(tree && process.env.UCODE, 'UCODE=/path/to/ucode node test.mjs <assembled package/zte>');
const load = name => readFileSync(join(tree, 'luci-app-zte-fttr', name), 'utf8');
const js = name => load('htdocs/luci-static/resources/' + name + '.js');
const baseclass = { extend: object => object };
let data, mesh;
const rpc = { declare: spec => async () => spec.object === 'luci.zmesh' ? mesh : data };
const api = new Function('baseclass', 'rpc', 'L', js('zte-fttr/api'))(baseclass, rpc, { resolveDefault: v => v });
const panelJS = js('zte-fttr/panel');
const panel = new Function('baseclass', 'api', panelJS)(baseclass, api);
const service = new Function(panelJS.slice(0, panelJS.indexOf('function deliveryState')) + '\nreturn service;')();
const diag = { finished: true, mib_complete: true, uni_count: 2, guard: true,
    check_total: 4, check_ok: 4, issue: 'none', veip_profile: 'off' };
const sn = 'TEST00000001';
const sample = { online: true, sn, service_open: true, auth_state: 'open', model: 'G1612', onu_id: 3,
    state: 'OMCI_SYNCED', omci_diag: diag };
const node = (patch, overrides = {}) => panel.nodeState({ ...sample, omci_diag: { ...diag, ...patch }, ...overrides });
const cases = [
    [{ recovery_pending: true, mib_stopped: true }, '等待重读'],
    [{ mib_stopped: true }, '配置已暂停'], [{ failed: true }, '未同步'],
    [{ mib_complete: false }, '清单不全'], [{ rejected: 1, reject_result: 3 }, '下发被拒'],
    [{ rejected: 1, reject_result: 7, issue: 'rejected' }, '下发被拒'],
    [{ check_mismatch: 1 }, '桥口不符'], [{ check_unknown: 1 }, '桥口待确认'],
    [{ issue: 'required' }, '下发异常'], [{ uni_count: 0 }, '未发现网口'],
    [{ veip_profile: 'applied', veip_readback: 'mismatch' }, 'VLAN 不符'],
    [{ veip_profile: 'applied', veip_readback: 'unknown' }, 'VLAN 待核'],
    [{ veip_profile: 'applied' }, 'VLAN 待核'],
    ...['partial', 'rejected', 'timeout'].map(veip_profile => [{ veip_profile }, 'VEIP 异常']),
    ...['skipped', 'exists', 'pending'].map(veip_profile => [{ veip_profile }, 'VEIP 待确认'])
];
for (const [patch, label] of cases) {
    const [message, tone] = node(patch);
    assert.equal(message, label);
    assert(['warn', 'err'].includes(tone), JSON.stringify(patch));
}
assert.equal(node({}, { state: 'OMCI_DEGRADED' })[1], 'err');
for (const [issue, label] of Object.entries({ reset:'重置异常', mib:'清单不全', no_port:'无可用端口',
    rejected:'下发被拒', bridge:'桥口待确认', timeout:'下发超时', required:'下发失败', veip:'VEIP 异常' }))
    assert.deepEqual(node({ issue, failed:true }, { state:'OMCI_DEGRADED' }), [label, 'err']);
assert.equal(node({ finished: false })[1], 'muted');
assert.equal(node({}, { omci_diag: null })[1], 'muted');
assert.equal(node({}, { online: false })[1], 'muted');
assert.equal(node({}, { blocked: true })[0], '已隔离');
assert.equal(node({}, { auth_state: 'pending' })[0], '认证中');
assert.equal(node({}, { service_open: false })[0], '业务未开通');
assert.equal(node({ veip_profile: 'applied', veip_readback: 'ok' })[1], 'ok');
assert.equal(node({})[1], 'ok');
assert.match(panelJS, /IPTV VLAN 备注.*不会绑定从光猫端口/);
console.log('PASS: ' + cases.length + ' OMCI/VEIP warning cases, authentication, missing data and successful delivery');

const peer = { role: 'agent', backhaul_type: 'fttr', fttr_onu_id: 3, ip: '192.0.2.33', model: 'ZXHN G1612 V2' };
async function enrich(...nodes) {
    data = { onus: [{ ...sample }] };
    mesh = { nodes };
    return (await api.getDashboard()).onus[0];
}
assert.equal((await enrich(peer)).web, undefined);
assert.equal((await enrich({ ...peer, fttr_sn: 'TEST00000002' })).web, undefined);
assert.equal((await enrich({ ...peer, fttr_sn: sn }, { ...peer, fttr_sn: sn })).web, undefined);
const same = await enrich({ ...peer, fttr_sn: sn });
assert.equal(same.model, 'G1612');
assert.equal(api.onuWebUrl(same), 'http://192.0.2.33/');
const input = load('root/usr/share/rpcd/ucode/luci.zte_fttr')
    .replace(/^import .* from 'fs';/m, String.raw`
        const f = global.fixture;
        const readfile = p => p == '/proc/device-tree/compatible' ? 'zte,g7615v2' + chr(0) :
            p == '/sys/kernel/debug/zx279133-fttr-fdb' ? '00:00:5e:00:53:40 vid=0 gem=0x0103 onu=3' + f.age :
            p == '/tmp/dhcp.leases' ? f.expires + ' 00:00:5e:00:53:40 192.0.2.34 ZTE-G1612 *' : null;
        const access = p => p == '/sys/class/net/br-lan/brif' ? f.live != null :
            p == '/sys/class/net/br-lan/brif/fttr0' ? f.live : false;
        const popen = () => null;`)
    .replace(/^import .* from 'uci';/m, `
        function cursor() {
            return { load: n => n == 'zte_fttr' || n == 'network', get: () => null,
                get_all: () => ({ enabled: '1', auto_bridge: '1' }),
                foreach: (n, s, cb) => {
                    if (n == 'network' && s == 'device') cb({name:'br-lan', ports:f.configured ? ['fttr0'] : []});
                }};
        }`)
    .replace(/^import .* from 'ubus';/m, `
        const actions = [];
        function connect() {
            return { call: (o, m, args) => {
                if (o == 'zte.fttr' && m == 'status') return { onus: [f.onu] };
                if (o == 'zte.fttr' && m == 'action') { push(actions, args); return { ok: true }; }
                return {};
            }};
        }`)
    .replace("return { 'luci.zte_fttr': methods };", `
        const status = methods.get_dashboard.call();
        const action = methods.olt_action.call({ args: { payload: f.payload } });
        print(sprintf("%J", [status.onus[0], status.datapath, actions, action.ok]));`);
assert.doesNotMatch(input, /^import /m);
const run = (overrides = {}, fields = {}) => {
    const fixture = { onu: { ...sample, ...fields }, configured: true, live: true,
        payload: { cmd: 'reboot_onu', sn, onu_id: 3 }, age: ' age=42', expires: 0, ...overrides };
    const r = spawnSync(process.env.UCODE, ['-D', 'fixture=' + JSON.stringify(fixture), '-'], { input, encoding: 'utf8' });
    assert.equal(r.status, 0, r.error?.message || r.stderr);
    return JSON.parse(r.stdout);
};
const [active, dp, actions, success] = run();
const stale = run({}, {onu_rx_dbm:-16,onu_tx_dbm:2,optics_current:false,olt_rx_dbm:-40})[0];
assert.equal(stale.onu_rx_dbm,null);
assert.equal(stale.onu_tx_dbm,null);
assert.equal(stale.olt_rx_dbm,null);
const recent = run({}, {onu_rx_dbm:-16,onu_tx_dbm:2,optics_current:true,losses_60s:0,timeouts_60s:3})[0];
assert.equal(recent.onu_rx_dbm,-16);
assert.equal(recent.losses_60s,0);
assert.equal(recent.timeouts_60s,3);
assert.equal(success, true);
assert.deepEqual(actions, [{ cmd:'reboot_onu', onu_id:3 }]);
for (const fields of [{sn:'TEST00000002'}, {blocked:true}, {online:false}, {onu_id:1}]) {
    const [, , attempts, ok] = run({}, fields);
    assert.deepEqual(attempts, []);
    assert.equal(ok, false);
}
assert.equal(dp.configured_br_lan, true);
assert.equal(dp.in_br_lan, true);
const svc = opts => service({ config: { enabled: true, auto_bridge: true }, supported: true,
    service_running: true, datapath: run(opts)[1], olt: { laser_on: true, hw_ready: true } });
assert.equal(svc({})[1], 'ok');
assert.equal(svc({ live: false })[1], 'warn');
assert.equal(svc({ live: null })[1], 'warn');
assert.equal(svc({ configured: false })[1], 'warn');
assert.equal(api.onuWebUrl(active), 'http://192.0.2.34/');
for (const f of [{age:' age=301'}, {age:''}, {expires:1}]) {
    const [old] = run(f);
    assert.equal(old.web.stale, true);
    assert.equal(api.onuWebUrl(old), '');
}
assert.equal(api.onuWebUrl(run({ age:' age=43201' })[0]), '');
for (const model of [' G1612 ', 'ZXHN G1612', '  ZXHN G1612  '])
    assert.equal(run({}, { model })[0].omci_settings.eligible, true, model);
for (const model of ['ZTE G1612', 'G1612-PRO', 'G16120', 'G1612\t', 'g1612', 'ZXHN  G1612', 'G1612 V2'])
    assert.equal(run({}, { model })[0].omci_settings, undefined, model);
const [filtered] = run({}, { omci_diag: { ...diag, issue:'unknown', veip_stage:'garbage',
    veip_readback:'bogus', recovery_count:-1 }, last_offline_age_s: 1, last_offline_reason:'garbage' });
assert.equal(filtered.last_offline_age_s, undefined);
for (const key of ['issue', 'veip_stage', 'veip_readback', 'recovery_count']) assert.equal(filtered.omci_diag[key], undefined);
const [recovered] = run({}, { omci_diag: { ...diag, veip_profile:'applied', veip_stage:'read_rows',
    veip_readback:'ok', recovery_count:1 }, last_offline_age_s:0, last_offline_reason:'silent' });
assert.equal(recovered.last_offline_age_s, 0);
assert.equal(recovered.last_offline_reason, 'silent');
assert.equal(recovered.omci_diag.recovery_count, 1);
assert.equal(recovered.omci_diag.veip_stage, 'read_rows');
assert.equal(recovered.omci_diag.veip_readback, 'ok');
console.log('PASS: rpcd model matching, re-registration identity, stale leases, mesh identity, offline history, actual bridge vs UCI');

// The fixtures above go through the real view too. No DOM or controller is contacted.
let text;
const E = (tag, attrs, children) => [children].flat().join(' ');
const view = new Function('view', 'ui', 'panel', 'api', 'E', js('view/zte-fttr/overview'))(
    baseclass, { showModal: (_, body) => { text = body.join(' '); } }, panel,
    { ...api, pill: (_, label) => label, opticalFixMark: () => '' }, E);
function modal(row) {
    text = '';
    view.openOnuModal(row);
    assert.doesNotMatch(text, /undefined|NaN|已成功上网/);
    return text;
}
assert.match(modal(recovered), /上次失联.*从光猫无响应.*0 秒前.*额外重读.*1 次.*核对规则内容.*三条规则一致/);
assert.match(modal(run({age:' age=301'})[0]), /历史租约.*重新核对管理地址/);
assert.doesNotMatch(modal(run({age:' age=301'})[0]), /http:/);
assert.match(modal({ ...active, last_offline_reason:'no_signal', last_offline_age_s:3600,
    unis:[{port:4, link:true, speed_mbps:1000, vlan_id:100}] }),
    /无光信号.*1 小时前.*VLAN 100（仅备注）.*不能重启从光猫系统/);
assert.match(modal({ ...active, omci_diag:{ ...diag, recovery_pending:true, failed:true } }),
    /等待最后一次清单重读/);
assert.match(modal({ ...active, omci_diag:{ ...diag, rejected:1, reject_result:7,
    reject_me:47, reject_inst:257, issue:'rejected' } }), /明确拒绝.*返回码 7/);
assert.match(modal({ ...active, omci_diag:{ ...diag, veip_profile:'applied', veip_readback:'mismatch' } }),
    /VLAN 已写入，回读未确认.*与写入值不符/);
console.log('PASS: OMCI modal history, risk labels, write versus readback, old-address and IPTV annotations');
