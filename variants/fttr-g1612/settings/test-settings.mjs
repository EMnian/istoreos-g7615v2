// SPDX-License-Identifier: GPL-2.0-only
// node test-settings.mjs <patched package/zte>. Set UCODE for the offline rpcd fixtures.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

assert(process.argv[2], 'node test-settings.mjs <patched package/zte>');
const source = name => readFileSync(join(process.argv[2], 'luci-app-zte-fttr', name), 'utf8');
const js = source('htdocs/luci-static/resources/view/zte-fttr/overview.js');
const acl = JSON.parse(source('root/usr/share/rpcd/acl.d/luci-app-zte-fttr.json'));
const rpcd = source('root/usr/share/rpcd/ucode/luci.zte_fttr');
const method = 'set_omci_g1612';
const sn = 'TEST00000001', other = 'TEST00000002';
assert.deepEqual(acl['luci-app-zte-fttr-g1612-admin'], {
    description: assertString(acl['luci-app-zte-fttr-g1612-admin'].description),
    write: { ubus: { 'luci.zte_fttr': [method] } }
});
function assertString(value) { assert.equal(typeof value, 'string'); return value; }
assert.equal(JSON.stringify(acl).split(method).length, 2);
assert.doesNotMatch(rpcd.slice(rpcd.indexOf(method + ':'), rpcd.indexOf('save_onu:')),
    /system\(|popen\(|reboot|restart|bus_call\('session'|bus_call\('zte.fttr', 'action'/);

let perm, aclAccess, confirm = false, nodes, body, refreshes = 0;
const writes = [];
const E = (tag, attrs, children) => {
    const el = { tag, attrs, children, addEventListener(event, fn) { this[event] = fn; } };
    nodes.push(el);
    return el;
};
const label = e => Array.isArray(e) ? e.map(label).join(' ') :
    typeof e === 'object' && e ? label(e.children) : String(e ?? '');
const rpc = { declare: spec => async (...args) => {
    if (spec.object === 'session') {
        assert.equal(spec.method, 'access');
        assert.deepEqual(args, ['ubus', 'luci.zte_fttr', method]);
        return aclAccess;
    }
    assert.equal(spec.method, method);
    writes.push(args[0]);
    return { ok: true, reloaded: false };
} };
const view = new Function('view', 'ui', 'panel', 'api', 'E', 'L', 'rpc', 'window', js)(
    { extend: obj => obj }, { showModal: (_, items) => { body = label(items); } },
    { nodeState: () => ['在线'], validID: () => true, distance: () => '' },
    { ensureCss() {}, getDashboard: async () => ({}), fmtDbm: () => '--', opticalFixMark: () => '',
        onuWebUrl: () => '', pill: (_, text) => text }, E, { hasViewPermission: () => perm }, rpc,
    { confirm: prompt => { assert.match(prompt, /暂停配置.*断网/); return confirm; } });
view.refresh = () => refreshes++;
async function modal(readWrite, hasACL, settings, state = 'off') {
    perm = readWrite;
    aclAccess = hasACL;
    nodes = [];
    await view.load();
    view.openOnuModal({ sn, online: true, omci_settings: settings,
        omci_diag: { finished: false, uni_count: 0, veip_profile: state, veip_result: state === 'exists' ? 7 : 0 } });
    return nodes.find(n => n.tag === 'button' && n.children === '仅保存实验选项');
}
const free = { eligible: true, occupied: false, mode: 'off' };
assert.equal(await modal(true, true, undefined), undefined);
for (const [rw, write] of [[false,true], [null,true], [true,false]]) {
    assert.equal(await modal(rw, write, free), undefined);
    assert.match(body, /只读/);
}
assert.equal(await modal(true, true, { ...free, occupied: true }), undefined);
assert.match(body, /原设备详情中关闭/);
for (const [state, expected] of Object.entries({ off: '未启用', pending: '等待处理', skipped: '已跳过',
    applied: '已下发', rejected: '拒绝', exists: '未覆盖', timeout: '超时', partial: '部分下发' })) {
    await modal(true, true, free, state);
    assert.ok(body.includes('本轮 VEIP 透明 VLAN') && body.includes(expected), state);
    if (state === 'exists') assert.doesNotMatch(body, /返回码 7|从光猫拒绝/);
}
await modal(true, true, { ...free, mode: 'guard', eligible: false });
assert.deepEqual(nodes.filter(n => n.tag === 'option').map(n => n.attrs.value), ['off', 'guard']);
const button = await modal(true, true, { ...free });
const select = nodes.find(n => n.tag === 'select');
assert.equal(button.attrs.disabled, 'disabled');
select.value = 'veip';
select.change();
assert.equal(button.disabled, false);
await button.attrs.click();
assert.deepEqual(writes, []);
confirm = true;
await button.attrs.click();
assert.deepEqual(writes, [{ sn, mode: 'veip', previous: 'off', confirmed: true }]);
assert.equal(refreshes, 1);
assert.equal(button.disabled, true);
assert.match(nodes.find(n => n.attrs.role === 'status').textContent, /未确认 FTTR 重载/);
console.log('G1612 modal, ACL and save confirmation OK');

if (process.env.UCODE) {
    const input = rpcd.replace(/^import .* from 'fs';/m, `
        const readfile = (path) => path == '/proc/device-tree/compatible' ? global.f.board + chr(0) + 'fallback' : null;
        const access = () => false, popen = () => null;`)
        .replace(/^import .* from 'uci';/m, `
        const f = global.f;
        const calls = [];
        function cursor() {
            return {
                load: n => n == 'zte_fttr',
                get: (n, s) => s == 'global' ? 'fttr' : null,
                get_all: (n, s) => s == 'global' ? f.config : {},
                changes: () => f.changes || {},
                foreach: () => null,
                set: (n, s, k, v) => { push(calls, [n, s, k, v]); return true; },
                delete: (n, s, k) => { push(calls, [n, s, k]); return true; },
                commit: n => { push(calls, ['commit', n]); return !f.fail; }
            };
        }`)
        .replace(/^import .* from 'ubus';/m, `function connect() {
            return { call: (o, m) => {
                if (o == 'zte.fttr' && m == 'status') return { onus: f.onus };
                if ((o == 'network.interface.wan' || o == 'network.interface.WAN') && m == 'status') return {};
                push(calls, [o, m]);
                return { ok: !f.no_reload };
            } };
        }`)
        .replace("return { 'luci.zte_fttr': methods };", `
            const onus = methods.get_dashboard.call().onus;
            const result = methods.set_omci_g1612.call({ args: { payload: f.payload } });
            print(sprintf("%J", { onus, result, calls }));`);
    assert.doesNotMatch(input, /^import /m);
    const onu = { sn, online: true, model: 'ZXHN G1612', zwrt: false, omci_diag: {
        finished: true, veip_profile: 'exists', veip_result: 7, extra: 'PRIVATE' } };
    function run(payload = {}, config = {}, overrides = {}) {
        const f = { board: 'zte,g7615v2', config: { enabled: '1', loid_password: 'PRIVATE', ...config },
            onus: [onu], payload: { sn, previous: 'off', mode: 'guard', confirmed: true, ...payload }, ...overrides };
        const r = spawnSync(process.env.UCODE, ['-D', 'f=' + JSON.stringify(f), '-'], { input, encoding: 'utf8' });
        assert.equal(r.status, 0, r.error?.message || r.stderr);
        assert.doesNotMatch(r.stdout, /PRIVATE/);
        return JSON.parse(r.stdout);
    }
    const target = { omci_g1612_sn: sn, omci_g1612_veip: '0' };
    const write = (mode) => [
        ['zte_fttr', 'global', 'omci_g1612_sn', ...(mode === 'off' ? [] : [sn])],
        ['zte_fttr', 'global', 'omci_g1612_veip', mode === 'veip' ? '1' : '0'],
        ['commit', 'zte_fttr'], ['zte.fttr', 'reload']
    ];
    const basic = run();
    assert.deepEqual(basic.calls, write('guard'));
    assert.deepEqual(basic.result, { ok: true, reloaded: true });
    assert.deepEqual(basic.onus[0].omci_settings, free);
    assert.equal(basic.onus[0].omci_diag.veip_profile, 'exists');
    assert.equal(basic.onus[0].omci_diag.veip_result, 7);
    assert.deepEqual(run({ previous: 'guard', mode: 'veip' }, target).calls, write('veip'));
    const cleared = run({ previous: 'veip', mode: 'off' }, { ...target, omci_g1612_veip: '1' }, { onus: [] });
    assert.deepEqual(cleared.calls, write('off'));
    assert.equal(cleared.onus[0].omci_settings.eligible, false);
    assert.equal(cleared.onus[0].omci_settings.mode, 'veip');
    assert.deepEqual(run({}, {}, { no_reload: true }).result, { ok: true, reloaded: false });
    assert.deepEqual(run({}, {}, { fail: true }).calls, write('guard').slice(0, -1));
    const busy = run({}, { omci_g1612_sn: other });
    assert.equal(busy.onus[0].omci_settings.occupied, true);
    const legacy = run({}, {}, { onus: [{ ...onu, omci_diag: { finished: 1 } }] });
    assert.equal(legacy.onus[0].omci_settings, undefined);
    for (const result of [busy, legacy, run({ sn: other }), run({ sn: '../bad' }), run({ mode: 'unsafe' }),
        run({ confirmed: false }), run({ previous: 'veip' }), run({}, target), run({}, { enabled: '0' }),
        run({}, {}, { board: 'zte,g7615av5' }), run({}, {}, { changes: { zte_fttr: [['set']] } }),
        ...[{ online: 0 }, { blocked: 1 }, { zwrt: 1 }, { model: 'G1615' }, { model: 'G16120' }].map(delta =>
            run({}, {}, { onus: [{ ...onu, ...delta }] }))]) {
        assert.equal(result.result.ok, false);
        assert.deepEqual(result.calls, []);
    }
    console.log('G1612 rpcd fixtures, UCI isolation, stale-target and model checks OK');
}
