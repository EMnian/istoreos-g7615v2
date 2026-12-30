'use strict';
'require baseclass';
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

function renderPanel(s, panel, keepOpen, writable, icon) {
	function button(label, action, disabled, readOnlyAction, accessibleName) {
		disabled = disabled || (!readOnlyAction && !writable);
		return E('button', { type: 'button', 'class': 'op-button ' + (label === '刷新' || label === '关闭控制器' ? '' : 'op-primary'),
			'aria-label': accessibleName || null, disabled: disabled ? 'disabled' : null,
			click: ui.createHandlerFn(null, action) }, [label]);
	}

	var more = E('details', { 'class': 'op-radio-more' }, [
		E('summary', {}, ['高级设置'])
	]);
	if (keepOpen) more.open = true;
	function refresh() {
		return status().then(function(data) {
			if (!data || typeof data.enabled !== 'boolean') throw new Error('mesh status');
			renderPanel(data, panel, more.open, writable && L.hasViewPermission(), icon);
		}).catch(function() { note('刷新失败，保留上次的无线状态。', true); });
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
		E('div', { 'class': 'op-head' }, [
			E('h3', { 'class': 'op-title' }, ['无线管理']),
			E('span', { 'class': 'op-tag ' + (ready ? 'op-ok' : 'op-muted') },
				[ready ? '控制器已就绪' : s.enabled ? '启动中' : '未启用'])
		])
	];
	function notice(title, hint) {
		var items = [];
		if (icon) items.push(E('span', { 'class': 'op-radio-icon' }, [icon('wifi')]));
		items.push(E('div', {}, [E('strong', {}, [title]), E('p', {}, [hint])]));
		body.push(E('div', { 'class': 'op-radio-notice' }, items));
	}

	if (s.enabled && s.remaining)
		body.push(E('div', { 'class': 'op-radio-window' }, [
			E('span', {}, ['等待从猫接收配置，上次刷新时还剩 ' + s.remaining + ' 秒。']),
			button('结束窗口', function() { return run(cancelSync(), '同步窗口已关闭。'); })
		]));
	if (!s.enabled)
		notice('启用控制器可查找从猫', '只有确认同步后，从猫才能获取 Wi-Fi 名称和密码。');
	else if (!ready)
		notice('控制器正在启动', '请稍后刷新，查看可同步的从猫。');
	else if (!usable.length)
		notice('暂未发现可同步 Wi-Fi 的从猫', '请确认从猫支持 EasyMesh，或在从猫上单独设置 Wi-Fi。');
	else if (!profiles.length)
		notice('请先在主机上开启带密码的家庭 Wi-Fi', '开启后请刷新。隐藏、隔离或访客网络不能同步。');

	if (usable.length && profiles.length) {
		var twoOnly = profiles.filter(function(p) { return p.band === '2g'; });
		var fiveOnly = profiles.filter(function(p) { return p.band === '5g'; });
		var preset = profiles.length === 2 && twoOnly.length === 1 && fiveOnly.length === 1 &&
			twoOnly[0].id !== fiveOnly[0].id &&
			(twoOnly[0].ssid !== fiveOnly[0].ssid || twoOnly[0].encryption === fiveOnly[0].encryption);
		var picker = function(band, target) {
			var opts = [E('option', { value: '' }, ['不同步这个频段'])];
			profiles.forEach(function(ap) {
				var duplicate = profiles.some(function(other) {
					return other.id !== ap.id && other.ssid === ap.ssid && bandName(other) === bandName(ap);
				});
				var source = bandName(ap) || ap.id;
				opts.push(E('option', { value: ap.id }, [ap.ssid + ' · ' + source + (duplicate ? ' · ' + ap.id : '')]));
			});
			var field = E('select', { 'class': 'cbi-input-select',
				'aria-label': target + ' 同步使用的主机 Wi-Fi',
				disabled: !writable || s.remaining ? 'disabled' : null }, opts);
			field.value = preset ? band[0].id : '';
			return field;
		};
		var two = picker(twoOnly, '2.4 GHz'), five = picker(fiveOnly, '5 GHz');
		if (!s.remaining) {
			body.push(E('div', { 'class': 'op-radio-bands' }, [
				E('label', {}, ['2.4 GHz', two]),
				E('label', {}, ['5 GHz', five])
			]));
			if (!preset)
				body.push(E('p', { 'class': 'op-radio-hint' }, ['选择主机 Wi-Fi，未选择的频段不会同步。']));
			if (profiles.length === 1)
				body.push(E('div', { 'class': 'op-radio-copy' }, [button('两个频段用同一 Wi-Fi', function() {
					two.value = five.value = profiles[0].id;
				})]));
		} else {
			body.push(E('h4', {}, ['本轮同步进度']));
		}
		var peers = E('div', { 'class': 'op-radio-peers' });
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
			}, !!s.remaining, false, '同步 Wi-Fi 到' + model + ' ' + n.id);
			var identity = E('div', { 'class': 'op-radio-id' }, [
				E('strong', {}, [model]), E('span', {}, [n.id])
			]);
			var row = [identity, push];
			[['2.4 GHz', n.check2], ['5 GHz', n.check5]].forEach(function(check) {
				var result = plainCheck(check[1]);
				if (result) row.push(E('p', {}, [check[0] + '　' + result]));
			});
			peers.appendChild(E('div', { 'class': 'op-radio-peer' }, row));
		});
		body.push(peers);
	}

	var actions = E('div', { 'class': 'op-wireless-actions' }, [
		button('刷新', refresh, false, true),
		button(s.enabled ? '关闭控制器' : '启用控制器', function() {
			return run(enable(!s.enabled), s.enabled ? '控制器已关闭。' : '已请求启动，请稍后刷新。');
		})
	]);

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
	}
	body.push(E('div', { 'class': 'op-radio-tools' }, s.enabled ? [more, actions] : [actions]));
	panel.replaceChildren.apply(panel, body);
}

// A LuCI view clears #view on construction. As a shared module this must
// render only its own subtree inside FTTR settings.
return baseclass.extend({
	load: function() { return status(); },
	render: function(s, canWrite, icon) {
		var panel = E('div', { 'class': 'op-radio-panel' });
		renderPanel(s, panel, false, canWrite === true && L.hasViewPermission(), icon);
		return panel;
	}
});
