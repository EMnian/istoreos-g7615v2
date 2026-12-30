'use strict';
'require view';
'require rpc';
'require ui';

function method(name, params) {
	return rpc.declare({ object: 'luci.zte_mesh', method: name, params: params, expect: { '': {} } });
}

var status = method('get_dashboard', []);
var enable = method('set_enabled', ['enabled']);
var sync = method('sync', ['peer', 'profile', 'confirm']);
var cancelSync = method('cancel', []);
var steer = method('steer', ['sta', 'target']);

function note(message, error) {
	ui.addNotification(null, E('p', {}, [message]), error ? 'danger' : 'info');
}

function button(label, action, disabled) {
	return E('button', { type: 'button', 'class': 'cbi-button cbi-button-action',
		disabled: disabled ? 'disabled' : null, click: ui.createHandlerFn(null, action) }, [label]);
}

function renderPanel(s, panel) {
	function refresh() {
		return status().then(function(data) { renderPanel(data, panel); });
	}

	function run(job, msg) {
		return job.then(function(r) {
			if (!r || !r.ok)
				note((r && r.error) || '请求未成功，请刷新后重试。', true);
			else
				note(msg);
			return refresh();
		}).catch(function() { note('服务未响应，请检查控制器状态。', true); });
	}

	var nodes = s.nodes || [];
	var profiles = s.profiles || [];
	var moves = s.moves || [];
	var opts = [E('option', { value: '' }, ['选择主机上的 LAN 无线网络'])];
	profiles.forEach(function(ap) {
		opts.push(E('option', { value: ap.id }, [ap.ssid + ' · ' + ap.device]));
	});
	var selector = E('select', { 'class': 'cbi-input-select' }, opts);
	var rows = [
		E('div', { 'class': 'tr table-titles' }, ['节点', '接入接口', '状态', '操作'].map(function(label) {
			return E('div', { 'class': 'th' }, [label]);
		}))
	];

	nodes.forEach(function(n) {
		var push = button('同步 Wi-Fi', function() {
			var ap = profiles.find(function(p) { return p.id === selector.value; });
			if (!ap) {
				note('请先选择要同步的 LAN 无线网络。', true);
				return;
			}
			if (window.confirm('请核对受信任局域网中的目标节点 ' + n.id +
				'。将在 60 秒内允许此节点申请网络“' + ap.ssid +
				'”的名称和密码，可能断开该节点下的终端。确认继续？'))
				return run(sync(n.id, ap.id, true), '已请求同步。请检查节点广播和实际连接，发送请求不能证明配置已生效。');
		}, !s.ready || !!s.remaining || !profiles.length);
		rows.push(E('div', { 'class': 'tr' }, [
			E('div', { 'class': 'td' }, [n.model, E('br'), n.id]),
			E('div', { 'class': 'td' }, [n.port || '未知']),
			E('div', { 'class': 'td' }, [n.sent ? '曾发出配置，待核实' : n.agent ? '候选节点' : '仅发现 1905.1']),
			E('div', { 'class': 'td' }, [n.agent ? push : '未确认控制能力'])
		]));
	});

	var body = [
		E('h2', {}, ['FTTR 无线管理']),
		E('p', {}, ['适用于通过 LAN 或光回传接入的 EasyMesh 节点。仅有 OMCI 注册的从猫请在 FTTR 页面查看。']),
		E('h3', {}, [s.ready ? '控制器已就绪' : s.enabled ? '已启用，等待控制器就绪' : '控制器已关闭']),
		E('p', {}, ['启用后发现节点，手动选择目标后才同步。主机的无线、DHCP 和 WAN 配置保持原样。']),
		E('p', {}, [button(s.enabled ? '关闭控制器' : '启用控制器', function() {
			return run(enable(!s.enabled), s.enabled ? '控制器已关闭。' : '已提交启动请求，请刷新查看节点。');
		}), ' ', button('刷新', refresh)])
	];

	if (s.enabled) {
		body.push(E('h3', {}, ['无线配置同步']));
		body.push(E('p', {}, ['仅在受信任且隔离的局域网操作。节点地址用于限定目标，无法单独证明设备身份。选中的一份配置用于从节点的 2.4 GHz 和 5 GHz。']));
		body.push(E('p', {}, [selector]));
		if (s.remaining)
			body.push(E('p', {}, ['上次刷新时窗口剩余 ' + s.remaining + ' 秒。', button('结束窗口', function() {
				return run(cancelSync(), '同步窗口已关闭。');
			})]));
		body.push(nodes.length ? E('div', { 'class': 'table' }, rows) :
			E('p', {}, ['尚未发现 1905.1 节点。请确认从机支持 EasyMesh Agent 并开启对应功能。']));
		body.push(E('h3', {}, ['漫游引导']));
		body.push(E('p', {}, ['需节点上报无线网络、信道以及支持 802.11v 的终端。可选择同名网络发出切换建议，最终由终端决定。']));
		if (!moves.length)
			body.push(E('p', {}, ['暂无可引导的终端。']));
		moves.forEach(function(m) {
			body.push(E('p', {}, [m.sta_mac + ' → ' + m.target_bssid + ' · 信道 ' + m.channel + ' ',
				button('建议切换', function() {
					return run(steer(m.sta_mac, m.target_bssid), '已提交引导请求，请刷新检查实际关联。');
				})]));
		});
	}
	panel.replaceChildren.apply(panel, body);
}

return view.extend({
	load: function() { return status(); },
	render: function(s) {
		var panel = E('div', { 'class': 'cbi-map' });
		renderPanel(s, panel);
		return panel;
	},
	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
