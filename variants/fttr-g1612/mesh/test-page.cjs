// SPDX-License-Identifier: GPL-2.0-only
const { readFileSync } = require('node:fs');
const assert = require('node:assert/strict');
const source = readFileSync(process.argv[2], 'utf8');
const calls = [];
const state = { enabled: false, profiles: [], nodes: [], moves: [] };
const rpc = { declare: spec => (...args) => {
	assert.equal(spec.object, 'luci.zte_mesh');
	if (spec.method === 'get_dashboard') return Promise.resolve(state);
	calls.push([spec.method, ...args]);
	if (spec.method === 'set_enabled') state.enabled = args[0];
	return Promise.resolve({ok: true});
}};
const E = (tag, props = {}, kids = []) => ({
	tag, props, kids, replaceChildren(...items) { this.kids = items; }
});
let allow = false;
const ui = { addNotification() {}, createHandlerFn: (_, f) => f };
const app = new Function('view', 'rpc', 'ui', 'E', 'window', source)(
	{extend: o => o}, rpc, ui, E, {confirm: () => allow});
function all(el) {
	return el && el.tag ? [el, ...el.kids.flatMap(all)] : [];
}

(async () => {
	const panel = app.render(await app.load());
	const getButton = text => all(panel).find(e => e.tag === 'button' && e.kids[0] === text);
	const click = text => getButton(text).props.click();
	assert.equal(calls.length, 0);
	assert(!getButton('同步 Wi-Fi'));
	await click('启用控制器');
	assert.deepEqual(calls, [['set_enabled', true]]);
	state.ready = true;
	state.profiles = [{id:'ap0',ssid:'test',device:'r0'}];
	state.nodes = [{ id:'optical', model:'光节点', agent:false }];
	await click('刷新');
	assert(!getButton('同步 Wi-Fi'));
	state.nodes.push({id:'node1',model:'兼容节点',agent:true});
	await click('刷新');
	await click('同步 Wi-Fi');
	all(panel).find(e => e.tag === 'select').value='ap0';
	await click('同步 Wi-Fi');
	assert.equal(calls.length, 1);
	allow = true;
	await click('同步 Wi-Fi');
	assert.deepEqual(calls[1], ['sync','node1','ap0',true]);
	state.remaining = 50;
	state.moves = [{sta_mac:'station1',target_bssid:'target1',channel:36}];
	await click('刷新');
	assert.equal(getButton('同步 Wi-Fi').props.disabled, 'disabled');
	await click('结束窗口');
	await click('建议切换');
	assert.deepEqual(calls.slice(2), [['cancel'],['steer','station1','target1']]);
	console.log('PASS: page does not dispatch automatically, checks target, confirmation and steering');
})().catch(e => { console.error(e); process.exitCode = 1; });
