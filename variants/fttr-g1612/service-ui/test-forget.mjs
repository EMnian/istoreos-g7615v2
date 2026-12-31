// SPDX-License-Identifier: GPL-2.0-only
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const [tree] = process.argv.slice(2);
const pkg = join(tree, 'luci-app-zte-fttr');
const sn = 'TEST00000001';
const ready = { sn, onu_id: 0, alias: '旧从猫', online: false, can_forget: true };
const noSession = { confirmed: false, sn };
const request = { confirmed: true, sn };
const uc = readFileSync(join(pkg, 'root/usr/share/rpcd/ucode/luci.zte_fttr'), 'utf8');
const input = uc.replace(/^import .* from 'fs';/m, 'const readfile = () => null, access = () => false, popen = () => null;')
    .replace(/^import .* from 'uci';/m, 'const cursor = () => null;')
    .replace(/^import .* from 'ubus';/m, `
        const fixture = global.fixture;
        const calls = [];
        const connect = () => ({ call: (object, method, args) => {
            push(calls, [object, method, args]);
            return fixture.reply;
        }, error: () => 'Unavailable' });
    `)
    .replace("return { 'luci.zte_fttr': methods };", `
        const result = methods.forget_onu.call({ args: { payload: fixture.payload } });
        print(sprintf('%J', [result, calls]));
    `);
assert.ok(process.env.UCODE);
assert.doesNotMatch(input, /^import /m);
function run(payload, reply) {
    const fixture = JSON.stringify({ payload, reply });
    const out = spawnSync(process.env.UCODE, ['-D', 'fixture=' + fixture, '-'], { input, encoding: 'utf8' });
    assert.equal(out.status, 0, out.stderr);
    return JSON.parse(out.stdout);
}
for (const payload of [noSession, { ...request, sn: 'TEST00000001; other' }, { ...request, sn: 4 }]) {
    const [result, calls] = run(payload, { ok: true });
    assert.equal(result.ok, false);
    assert.deepEqual(calls, []);
}
assert.deepEqual(run(request, { ok: 1 }), [{ ok: true }, [['zte.fttr', 'forget_onu', { sn }]]]);
assert.match(run(request, { ok: false, reason: 'busy' })[0].error, /状态已变化/);
assert.match(run(request, { ok: false, reason: 'pending' })[0].error, /尚未提交/);
assert.equal(run(request, null)[0].ok, false);

const acl = JSON.parse(readFileSync(join(pkg, 'root/usr/share/rpcd/acl.d/luci-app-zte-fttr.json'), 'utf8'));
assert.ok(acl['luci-app-zte-fttr'].write.ubus['luci.zte_fttr'].includes('forget_onu'));
assert.ok(!acl['luci-app-zte-fttr'].read.ubus['luci.zte_fttr'].includes('forget_onu'));

const panel = readFileSync(join(pkg, 'htdocs/luci-static/resources/zte-fttr/panel.js'), 'utf8');
let confirm, outcome, refreshes = 0;
const api = {
    onuWebUrl: () => null,
    confirmModal: (title, message, label, submit) => { confirm = { title, message, label, submit }; },
    forgetOnu: async payload => { assert.deepEqual(payload, request); return outcome; },
};
const element = (tag, attrs, content) => ({ tag, attrs, content });
const roomActions = new Function('api', 'E', panel.slice(0, panel.indexOf('function duration')) + 'return roomActions;')(api, element);
const view = { refresh: () => { refreshes++; } };
function removeButton(node) {
    return roomActions(view, {}, node).find(el => el?.content?.[0] === '移除设备');
}
assert.equal(removeButton({ ...ready, online: true }), undefined);
assert.equal(removeButton({ ...ready, blocked: true }), undefined);
assert.equal(removeButton({ ...ready, can_forget: false }), undefined);
removeButton(ready).attrs.click();
assert.match(confirm.message, /旧从猫/);
assert.equal(confirm.label, '确认移除');
assert.equal(refreshes, 0);
outcome = { ok: false, error: '设备状态已变化' };
assert.equal(await confirm.submit(), outcome);
assert.equal(refreshes, 0);
outcome = { ok: true };
assert.equal(await confirm.submit(), outcome);
assert.equal(refreshes, 1);
console.log('PASS: offline-only removal UI, confirmation, exact serial, failure, and refresh');
