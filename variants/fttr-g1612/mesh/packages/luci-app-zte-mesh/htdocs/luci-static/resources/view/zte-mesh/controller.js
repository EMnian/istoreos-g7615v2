'use strict';
'require view';
'require rpc';
'require ui';

function method(name, params) {
	return rpc.declare({ object: 'luci.zte_mesh', method: name, params: params, expect: { '': {} } });
}

var status = method('get_dashboard', []);
var enable = method('set_enabled', ['enabled']);
var sync = method('sync', ['peer', 'profile2', 'profile5', 'name2', 'name5', 'confirm']);
var cancelSync = method('cancel', []);
var recheck = method('recheck', ['peer', 'bssid', 'local', 'ruid', 'band', 'channel', 'ssid', 'auth', 'confirm']);
var steer = method('steer', ['sta', 'current', 'target', 'confirm']);

function note(message, error) {
	ui.addNotification(null, E('p', {}, [message]), error ? 'danger' : 'info');
}

function button(label, action, disabled, readOnlyAction) {
	disabled = disabled || (!readOnlyAction && !L.hasViewPermission());
	return E('button', { type: 'button', 'class': 'cbi-button cbi-button-action',
		disabled: disabled ? 'disabled' : null, click: ui.createHandlerFn(null, action) }, [label]);
}

function bandName(p) {
	return p.band === '2g' ? '2.4 GHz' : p.band === '5g' ? '5 GHz' : p.device;
}

function plainCheck(value) {
	if (!value || value === '未选择') return '';
	if (value === '新报告中名称一致') return '从猫上报的名称一致';
	if (value === '新报告中名称不符') return '名称还不一致';
	if (value === '未声明 SAE，已拒绝降级') return '从猫未确认支持此加密方式，未同步';
	if (value.indexOf('节点返回拒绝') === 0) return '从猫拒绝了配置，请查看高级设置';
	return value;
}

function renderPanel(s, panel, keepOpen) {
	var more = E('details', { style: 'margin-top:1em;overflow-wrap:anywhere' }, [
		E('summary', { style: 'cursor:pointer;padding:.6em 0' }, ['高级设置'])
	]);
	if (keepOpen) more.open = true;
	function refresh() {
		return status().then(function(data) { renderPanel(data, panel, more.open); });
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

	var ready = s.enabled && s.ready;
	var nodes = ready ? (s.nodes || []) : [];
	var usable = nodes.filter(function(n) { return n.agent && n.direct && n.id; });
	var profiles = (s.profiles || []).filter(function(p) {
		return p.id && p.ssid && ['psk2','sae','sae-mixed'].indexOf(p.encryption) !== -1;
	});
	var moves = usable.length ? (s.moves || []) : [];
	var body = [
		E('h2', {}, ['FTTR 无线管理']),
		E('p', {}, [!s.enabled ? '先启用控制器，查找可以同步 Wi-Fi 的从猫。启用后不会自动发送密码。' :
			!ready ? '正在启动，请稍后刷新。' :
			!usable.length ? '尚未发现可以同步的从猫。请确认室内光纤已接好、从猫已通电，再点刷新。' :
			'已找到 ' + usable.length + ' 台可尝试同步的设备。请核对名称和地址，确认是你要设置的从猫。']),
		E('p', {}, [button(s.enabled ? '关闭控制器' : '启用控制器', function() {
			return run(enable(!s.enabled), s.enabled ? '控制器已关闭。' : '已请求启动，请稍后刷新。');
		}), ' ', button('刷新', refresh, false, true)])
	];
	if (s.enabled && s.remaining)
		body.push(E('p', {}, ['等待从猫接收配置。上次刷新时还剩 ' + s.remaining + ' 秒。', button('结束窗口', function() {
			return run(cancelSync(), '同步窗口已关闭。');
		})]));
	if (ready && !usable.length)
		body.push(E('p', {}, ['在「FTTR 全光组网」能看到从猫，但这里一直没有？这台从猫可能需要单独设置 Wi-Fi。']));

	if (usable.length && !profiles.length)
		body.push(E('p', {}, ['请先在主机上开启带密码的家庭 Wi-Fi，再刷新本页。隐藏、隔离或访客网络不能同步。']));
	if (usable.length && profiles.length) {
		var twoOnly = profiles.filter(function(p) { return p.band === '2g'; });
		var fiveOnly = profiles.filter(function(p) { return p.band === '5g'; });
		var preset = profiles.length === 2 && twoOnly.length === 1 && fiveOnly.length === 1 &&
			twoOnly[0].id !== fiveOnly[0].id &&
			(twoOnly[0].ssid !== fiveOnly[0].ssid || twoOnly[0].encryption === fiveOnly[0].encryption);
		var picker = function(band) {
			var opts = [E('option', { value: '' }, ['不同步这个频段'])];
			profiles.forEach(function(ap) {
				var duplicate = profiles.some(function(other) {
					return other.id !== ap.id && other.ssid === ap.ssid && bandName(other) === bandName(ap);
				});
				var source = bandName(ap) || ap.id;
				opts.push(E('option', { value: ap.id }, [ap.ssid + ' · ' + source + (duplicate ? ' · ' + ap.id : '')]));
			});
			var field = E('select', { 'class': 'cbi-input-select',
				disabled: !L.hasViewPermission() || s.remaining ? 'disabled' : null,
				style: 'box-sizing:border-box;max-width:calc(100% - 6px)' }, opts);
			field.value = preset ? band[0].id : '';
			return field;
		};
		var two = picker(twoOnly), five = picker(fiveOnly);
		if (!s.remaining) {
			body.push(E('h3', {}, ['1. 选择要同步的主机 Wi-Fi']));
			body.push(E('p', {}, [preset ? '已按主机的两个频段选好，确认下方名称即可。' :
				'确认同步后，允许从猫读取所选 Wi-Fi 的名称和密码。没选的频段不会同步。']));
			if (profiles.length === 1)
				body.push(E('p', {}, [button('两个频段用同一 Wi-Fi', function() {
					two.value = five.value = profiles[0].id;
				}, !!s.remaining)]));
			body.push(E('p', {}, [E('label', {}, ['2.4 GHz　', two])]), E('p', {}, [E('label', {}, ['5 GHz　', five])]));
			body.push(E('h3', {}, ['2. 选择从猫并确认']));
		} else {
			body.push(E('h3', {}, ['本轮同步进度']));
		}
		usable.forEach(function(n) {
			var model = (n.model && !/^(IEEE )?1905\.1( Device)?$/.test(n.model)) ? n.model : '从猫';
			var push = button('同步 Wi-Fi', function() {
				var a = profiles.find(function(p) { return p.id === two.value; });
				var b = profiles.find(function(p) { return p.id === five.value; });
				if (!a && !b) {
					note('请先选择至少一个频段的主机 Wi-Fi。', true);
					return;
				}
				if (window.confirm('请只在可信且隔离的局域网中操作，核对从猫身份。地址不能单独证明身份。\n' +
					model + '　' + n.id + '\n将允许这台从猫在 60 秒内申请以下 Wi-Fi 的名称和密码。连接它的设备可能短暂断网。\n' +
					'2.4 GHz　' + (a ? a.ssid + ' · ' + a.encryption : '不同步') + '\n' +
					'5 GHz　' + (b ? b.ssid + ' · ' + b.encryption : '不同步') + '\n确认继续？'))
					return run(sync(n.id, a ? a.id : '', b ? b.id : '', a ? a.ssid : '', b ? b.ssid : '', true),
						'已请求同步。请稍后刷新，再用手机连接从猫试试能否上网。');
			}, !!s.remaining);
			var row = [
				E('strong', {}, [model]), E('br'), n.id, E('br'), push
			];
			if (plainCheck(n.check2)) row.push(E('br'), '2.4 GHz　' + plainCheck(n.check2));
			if (plainCheck(n.check5)) row.push(E('br'), '5 GHz　' + plainCheck(n.check5));
			body.push(E('p', { style: 'overflow-wrap:anywhere;line-height:1.8' }, row));
		});
		body.push(E('p', {}, ['同步后请刷新，再连接从猫测试上网。名称一致也要确认密码能用。']));
	}

	if (s.enabled) {
		var extra = [
			E('p', {}, ['需从猫支持 EasyMesh Agent。仅有 OMCI 注册或仅发现 1905.1 的设备无法同步。主机的无线、DHCP 和 WAN 保持原样。'])
		];
		nodes.forEach(function(n) {
			extra.push(E('p', {}, [n.id + ' · ' + (n.port || '接口未知') + ' · ' +
				(!n.direct ? '未确认直连或地址不一致' : !n.agent ? '仅发现 1905.1' :
				'2.4 GHz ' + (n.check2 || '未选择') + ' · 5 GHz ' + (n.check5 || '未选择'))]));
		});
		if (usable.length) {
			extra.push(E('p', {}, ['主机两栏的名称、密码和认证方式都相同时会合并发送。纯 SAE 不自动降级，混合模式允许 WPA2。']));
			extra.push(E('h3', {}, ['漫游引导']));
			extra.push(E('p', {}, ['仅在名称核对成功且有信道和终端能力报告时提供同名 AP 建议。请确认目标网络的密码和认证模式一致。不会强制断开，最终由终端决定。']));
			if (!(s.local || []).length)
				extra.push(E('p', {}, ['未读取到符合条件的本机 LAN AP，请检查无线状态。']));
			(s.local || []).forEach(function(ap) {
				extra.push(E('p', {}, [ap.ssid + ' · ' + ap.bssid + ' · ' + (ap.btm ? '本机引导接口可用' :
					ap.api ? '仅可作为目标。请在对应 AP 上手动启用 802.11v BSS 转换（bss_transition）。' :
					'仅可作为目标。本机无线服务未提供 802.11v 引导接口。')]));
			});
			usable.forEach(function(n) {
				if (!s.remaining && n.review_hint)
					extra.push(E('p', {}, [n.id + ' · 暂不能重新核对。' + n.review_hint]));
				(n.reviews || []).forEach(function(v) {
					var desc = n.id + ' · ' + (v.band === 0 ? '2.4 GHz' : '5 GHz') + ' · ' + v.ssid;
					if (v.approved) {
						extra.push(E('p', {}, [desc + ' · 已手动核对，仅限本次运行。']));
						return;
					}
					if (s.remaining) return;
					extra.push(E('p', {}, [desc + ' · 已有同名 Wi-Fi。重启后可在这里恢复手动建议。 ',
						button('重新核对', function() {
							if (window.confirm(desc + '\n从猫 AP ' + v.bssid + ' ↔ 主机 AP ' + v.local +
								'\n名称和地址不能证明身份，系统无法核对密码。请确认这是可信从猫，且两端密码和认证方式（' +
								v.auth + '）相同。\n只恢复这对 AP 的手动建议，不会发送密码或切换终端。确认继续？'))
								return run(recheck(n.id, v.bssid, v.local, v.ruid, v.band, v.channel, v.ssid, v.auth, true),
									'已记录本次核对。仅在有可用终端报告时提供手动建议。');
						})]));
				});
				if (n.last)
					extra.push(E('p', {}, ['节点 ' + n.id + ' 最近一次引导 · ' + n.last]));
			});
			if (!moves.length)
				extra.push(E('p', {}, ['暂无可引导的终端。']));
			moves.forEach(function(m) {
				var path = m.sta_mac + '　' + (m.dst_mac === 'local' ? '主机' : '节点') + ' ' + m.cur_bssid +
					' → ' + (m.to === 'local' ? '主机' : '节点') + ' ' + m.target_bssid + ' · 信道 ' + m.channel;
				extra.push(E('p', { style: 'overflow-wrap:anywhere' }, [path + ' ',
					button('建议切换', function() {
						if (window.confirm('请确认同名网络的密码与认证模式一致。是否发出本次切换建议？\n' + path))
							return run(steer(m.sta_mac, m.cur_bssid, m.target_bssid, true), m.dst_mac === 'local' ? '本机已提交建议，请到终端列表核对实际关联。' : '已发送建议，请刷新查看节点回复并核对实际关联。');
					}, !!s.remaining)]));
			});
		}
		extra.forEach(function(item) { more.appendChild(item); });
		body.push(more);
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
