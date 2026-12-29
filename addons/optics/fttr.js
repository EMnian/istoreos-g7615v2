// SPDX-License-Identifier: GPL-2.0-only
// The in-home FTTR service, room admission and upstream WAN are independent.
function service(data) {
	var o = data.olt || {}, c = data.config || {}, d = data.datapath || {};
	if (data.supported === false)
		return ['未检测到 FTTR 模块', 'muted', '请检查设备是否支持下行光口'];
	if (data.supported !== true || !data.config || typeof c.enabled !== 'boolean')
		return ['暂时无法读取组网状态', 'err', '请刷新重试'];
	if (!c.enabled) return ['全光组网已关闭', 'muted', '开启后可通过光纤连接各房间的从光猫'];
	if (data.service_running === false)
		return ['FTTR 服务未运行', 'warn', '若刚保存设置，请稍后刷新'];
	if (o.bob_id_ok === false && o.hw_ready)
		return ['未识别到下行光模块', 'err', '请检查光路诊断'];
	if (o.cal_loaded === false)
		return ['缺少光模块校准文件', 'err', '请检查光路诊断'];
	if (o.hw_ready === false)
		return ['光模块未就绪', 'warn', '请稍后刷新或查看光路诊断'];
	if (o.laser_on === false)
		return ['下行光口未发光', 'warn', '请检查光路诊断与光口维护'];
	if (o.laser_on !== true) return ['等待光口状态', 'muted', '暂未收到光模块数据'];
	if (c.loid_auth === 'invalid' || o.loid_invalid)
		return ['LOID 设置无效', 'err', '请在组网设置中检查认证信息'];
	if (c.auto_bridge && d.in_br_lan === false)
		return ['下行光口尚未桥接', 'warn', '请检查局域网桥接设置'];
	return ['全光组网运行中', 'ok', null];
}

function nodeState(o) {
	if (o.blocked) return ['已隔离', 'err'];
	if (!o.online) return [o.offline_reason === 'power_off' ? '已断电' :
		o.offline_reason === 'no_signal' ? '无光信号' : '离线', 'muted'];
	if (o.auth_state === 'pending') return ['认证中', 'warn'];
	if (o.auth_state && o.auth_state !== 'ok' && o.auth_state !== 'open')
		return ['认证失败', 'err'];
	if (o.service_open === false) return ['业务未开通', 'warn'];
	return ['在线', 'ok'];
}

function level(v) {
	return api.fmtDbm(v) === '--' ? null : valueOfNumber(v);
}

function distance(o) {
	var n = valueOfNumber(o.distance_m);
	return o.online && n != null && n >= 0 ? n.toFixed(1) + ' m' : '';
}

function nameOf(o) { return o.display_name || o.alias || o.model || o.sn || '从光猫'; }

function validID(o) {
	var id = valueOfNumber(o.onu_id);
	return id != null && id >= 0 && Math.floor(id) === id;
}

function nodeLink(view, container, o) {
	var state = nodeState(o);
	var name = nameOf(o);
	var web = o.online && !o.blocked && api.onuWebUrl(o);
	var rx = o.online ? level(o.onu_rx_dbm) : null;
	var model = o.model && name !== o.model ? o.model : validID(o) ? 'ONU ' + o.onu_id : '';
	var desc = [model, distance(o)].filter(Boolean).join(' · ');
	var signal = rx == null ? '—' : api.fmtDbm(rx);
	var button = el('button', 'op-node-button', [
		el('span', 'op-node-icon', icon('router')),
		el('span', 'op-room', [el('strong', '', name), desc && el('span', 'op-note', desc)]),
		el('span', 'op-level', [
			el('span', 'op-reading-sm', signal),
			rx != null ? api.opticalFixMark(o) : null
		], { title: '从光猫接收光功率' }),
		tag(state[0], state[1]), icon('arrow')
	], {
		type: 'button', 'data-op-key': 'node-' + o.sn,
		'aria-label': name + '，' + state[0] + (rx == null ? '' : '，收光 ' + signal) + '，查看详情',
		click: function() { view.selectedSn = o.sn; view.openOnuModal(o, container); }
	});
	return el('li', 'op-branch op-' + state[1], [
		box('op-node', [button, web ? el('a', 'op-web', icon('external'), {
			href: web, target: '_blank', rel: 'noopener noreferrer',
			title: '打开管理页面', 'aria-label': '管理' + name, 'data-op-key': 'web-' + o.sn
		}) : null])
	]);
}

function scan(view, container) {
	var btn = action('扫描设备', 'scan', function() {
		if (view.busy) return;
		btn.disabled = view.busy = true;
		++view.refreshSeq;
		btn.lastChild.textContent = '扫描中';
		api.oltAction({ cmd: 'rescan', onu_id: -1 }).then(function(res) {
			if (res && res.ok === false) throw new Error(res.error || '扫描失败');
			ui.addTimeLimitedNotification(null, el('p', '', '已发起扫描，列表将自动更新'), 2500, 'notice');
		}).catch(msg).finally(function() {
			btn.disabled = view.busy = false;
			btn.lastChild.textContent = '扫描设备';
			view.refresh(container);
		});
	}, 'op-quiet', 'scan');
	return btn;
}

function maintenance(view, container, olt) {
	var label = olt.laser_on ? '关闭下行激光器' : '开启下行激光器';
	var btn = action(label, 'off', function() {
		var close = olt.laser_on;
		api.confirmModal(label, close ? '所有从光猫都会断开连接。确认关闭？' :
			'下行光口将开始发光。确认开启？', close ? '确认关闭' : '确认开启', function() {
			view.busy = true;
			++view.refreshSeq;
			return api.oltAction({ cmd: close ? 'laser_off' : 'laser_on', onu_id: -1 })
				.finally(function() { view.busy = false; view.refresh(container); });
		});
	}, olt.laser_on ? 'op-danger' : '');
	if (typeof olt.laser_on !== 'boolean' || (!olt.laser_on && (olt.hw_ready !== true || !olt.calibrated)))
		btn.disabled = true;
	return fold(view, 'laser', 'tool', '光口维护', olt.laser_on ? '发光中' : '未发光', btn);
}

function topology(view, container, data, nodes) {
	var d = data.datapath || {}, o = data.olt || {};
	var canScan = data.service_running !== false && o.hw_ready !== false && o.laser_on === true;
	var master = box('op-master', [
		box('op-hardware', null, { 'aria-hidden': 'true' }),
		el('strong', '', '主光猫'), el('span', 'op-note', String(data.board_model || 'G7615V2').replace(/^ZTE\s+(ZXHN\s+)?/i, '')),
		d.in_br_lan ? tag('已桥接 LAN', 'ok') : d.in_br_lan === false ? tag('未桥接 LAN', 'warn') : null
	]);
	var content = nodes.length ? box('op-tree', [
		master, el('ul', 'op-branches', nodes.map(function(node) { return nodeLink(view, container, node); }))
	]) : box('op-empty', [icon('nodes'), el('strong', '', '暂未发现从光猫'),
		canScan ? box('op-note', '检查房间光纤和从光猫供电后，重新扫描') : null]);
	return box('op-surface op-topology', [
		cardTitle('房间拓扑', canScan ? scan(view, container) : null), content
	]);
}

function overview(view, data, container) {
	data = data || {};
	var cfg = data.config || {}, olt = data.olt || {}, dp = data.datapath || {}, up = data.upstream_pon || {};
	var svc = service(data);
	var nodes = Array.isArray(data.onus) ? data.onus : [];
	var available = data.supported === true && data.config;
	var enabled = available && cfg.enabled === true;
	var running = enabled && data.service_running !== false;
	var active = nodes.filter(function(o) { return nodeState(o)[1] === 'ok'; }).length;
	var issues = nodes.filter(function(o) { return nodeState(o)[1] !== 'ok'; });
	var path = api.upstreamPath(data);
	var hw = olt.hw_upstream_active;
	var hint = svc[2];
	if (!hint && issues.length) hint = issues.length === 1 ?
		nameOf(issues[0]) + ' · ' + nodeState(issues[0])[0] : issues.length + ' 台从光猫需要关注';
	var tools = box('op-actions', [controls(view, function() { return view.refresh(container); }),
		available && jump('组网设置', 'provision', 'settings', 'op-primary')]);
	var head = box('op-surface op-hero', [
		summary('nodes', svc[0], svc[1], hint, tools),
		running ? box('op-metrics', [
			field('在线从光猫', [String(active), el('span', 'op-total', ' / ' + nodes.length)]),
			field('下行发光功率', reading(olt.laser_on ? level(olt.tx_dbm) : null, 2, 'dBm')),
			field('上行转发', hw == null ? '—' : hw ? 'NPU 硬件' : 'CPU 软件')
		]) : null
	]);
	var content = [head];
	if (enabled) {
		if (path.tone === 'warn' && running) content.push(alertLine(path.text));
		if (running) content.push(topology(view, container, data, nodes));
		content.push(group([
			fold(view, 'traffic', 'pulse', '链路详情', '', [
				box('op-detail-grid', [
					field('主网关 WAN', up.wan_up == null ? '—' : up.wan_up ? '已连接' : '未连接'),
					field('上行 PON', up.online == null ? '—' : up.online ? (up.mode || 'PON').toUpperCase() + ' · 在线' : '未连接'),
					field('从光猫上行', path.text),
					field('局域网桥接', dp.in_br_lan == null ? '—' : dp.in_br_lan ? 'br-lan' : '未加入 br-lan'),
					field('累计下行', dp.tx_bytes == null ? '—' : api.fmtBytes(dp.tx_bytes)),
					field('累计上行', dp.rx_bytes == null ? '—' : api.fmtBytes(dp.rx_bytes))
				])
			]),
			running && maintenance(view, container, olt)
		]));
	}
	return stack('fttr', content);
}

function isolate(view, o, container) {
	var blocked = !!o.blocked;
	var label = blocked ? '解除隔离' : '隔离设备';
	if (!validID(o) || (!o.online && !blocked)) return null;
	return action(label, 'shield', function() {
		api.confirmModal(label, (blocked ? '恢复该设备的接入。' : '隔离后这个房间的网络将中断。') +
			'确认操作「' + nameOf(o) + '」？', label, function() {
			view.busy = true;
			++view.refreshSeq;
			return api.oltAction({ cmd: blocked ? 'unisolate_onu' : 'isolate_onu', onu_id: o.onu_id })
				.finally(function() { view.busy = false; view.refresh(container); });
		});
	}, blocked ? '' : 'op-danger', 'isolate-' + o.sn);
}

function optical(view, data, container) {
	data = data || {};
	var olt = data.olt || {};
	var svc = service(data);
	var tools = box('op-actions', [controls(view, function() { return view.refresh(container); }),
		data.supported === true && jump('组网设置', 'provision', 'settings', 'op-primary')]);
	if (!data.supported || !data.config || !data.config.enabled || data.service_running === false)
		return stack('optical', box('op-surface op-hero', summary('pulse', svc[0], svc[1], svc[2], tools)));
	var tx = olt.laser_on ? level(olt.tx_dbm) : null;
	var entries = (data.onus || []).map(function(o) {
		var rx = o.online ? level(o.onu_rx_dbm) : null;
		var diff = rx == null || tx == null ? null : tx - rx;
		var state = nodeState(o);
		return fold(view, 'opt-' + (o.sn || o.onu_id), 'router', nameOf(o), [
			diff != null && el('span', 'op-loss', '光衰 ' + diff.toFixed(2) + ' dB'),
			tag(state[0], state[1])
		], [
			box('op-detail-grid', [
				field('光纤距离', distance(o) || '—'),
				field('从光猫收光', reading(rx, 2, 'dBm'), rx != null && api.opticalFixMark(o)),
				field('主光猫收光', reading(o.online ? level(o.olt_rx_dbm) : null, 2, 'dBm')),
				field('下行光衰', reading(diff, 2, 'dB'))
			]), isolate(view, o, container)
		]);
	});
	var cal = olt.calibrated == null ? '校准状态未知' : olt.calibrated ? '已校准' : '未校准';
	return stack('optical', [
		box('op-surface op-hero', [
			summary('pulse', '主光猫光模块', svc[1], [olt.bob_chip, cal].filter(Boolean).join(' · '), tools),
			svc[2] && alertLine(svc[0] + '，' + svc[2], svc[1]),
			box('op-metrics op-four', [
				field('发送光功率', reading(tx, 2, 'dBm')),
				field('偏置电流', reading(olt.bias_ma, 2, 'mA')),
				field('模块温度', reading(olt.temp_c, 1, '°C')),
				field('供电电压', reading(olt.vcc_v, 3, 'V'))
			])
		]),
		box('op-surface op-paths', [
			cardTitle('房间光路'),
			entries.length ? box('op-entries', entries) : box('op-empty', '暂无从光猫数据')
		]),
		group([fold(view, 'cal', 'chip', '校准信息', cal,
			box('op-detail-grid', [field('光模块', olt.bob_chip), field('校准文件', olt.cal_file), field('CRC32', olt.cal_crc32)]))])
	]);
}

function reloadLive(view, root, render) {
	if (view.busy) return Promise.resolve();
	var seq = ++view.refreshSeq;
	return api.getDashboard().then(function(data) {
		if (seq !== view.refreshSeq || view.busy) return;
		refresh(root, render.call(view, data, root));
	}).catch(function(err) {
		if (seq !== view.refreshSeq || view.busy) return;
		refresh(root, stack('failure', box('op-surface op-hero',
			summary('alert', '暂时无法读取组网状态', 'err', '请检查服务后重试', controls(view, function() { return view.refresh(root); })))));
	});
}

function boot(view, data, render, poll) {
	var root = box('zfttr-root');
	view.autoPoll = true;
	view.refresh = function(container) { return reloadLive(view, container, render); };
	dom.content(root, render.call(view, data, root));
	poll.add(function() {
		return view.autoPoll === false || document.body.classList.contains('modal-overlay-active') ? Promise.resolve() : view.refresh(root);
	}, 5);
	return root;
}

// Reuse the driver's form controls and value mappings. Global, LOID, VLAN and
// per-room changes keep their separate rpcd transactions.
function settings(view, data, container, f) {
	data = data || {};
	var cfg = data.config || {}, olt = data.olt || {}, mg = data.mgmt || {};
	var allowed = data.supported === true && typeof cfg.enabled === 'boolean';
	var seq = 0;
	if (!data.config || !allowed)
		return stack('settings', box('op-surface op-hero',
			summary('nodes', service(data)[0], service(data)[1], service(data)[2],
				action('重试', 'refresh', function() { view.reloadView(container); }, 'op-quiet'))));
	function row(key, title, control, help) {
		var id = 'g7615-opt-' + key;
		control.id = id;
		var field = control;
		if (control.type === 'checkbox') {
			control.classList.add('op-toggle');
			control.setAttribute('role', 'switch');
		}
		return box('op-row', [
			box('op-caption', [el('label', '', title, { 'for': id }), help && box('op-note', help)]),
			box('op-control', field)
		]);
	}
	function showIf(node, inputs, visible) {
		function update() { node.hidden = !visible(); }
		inputs.forEach(function(input) { input.addEventListener('change', update); });
		update();
		return node;
	}
	function table(labels, rows, empty) {
		if (!rows.length) return box('op-empty op-mini', empty);
		rows.forEach(function(tr) {
			Array.prototype.forEach.call(tr.cells, function(td, i) { td.setAttribute('data-label', labels[i]); });
		});
		return box('zfttr-table-wrap op-data', el('table', 'zfttr-table', [
			el('thead', '', el('tr', '', labels.map(function(l) { return el('th', '', l, { scope: 'col' }); }))),
			el('tbody', '', rows)
		]));
	}
	function apply(scope, label, rpc, payload, success, confirmation) {
		var btn = action(label, null, function() {
			if (btn.disabled) return;
			var panel = btn.closest('[data-opt-form]');
			var invalid = panel.querySelector('input:invalid,select:invalid');
			if (invalid) {
				var fold = invalid.closest('details');
				if (fold) fold.open = true;
				if (invalid.closest('[hidden]')) {
					msg('隐藏的参数无效，请检查高级设置');
					return;
				}
				invalid.reportValidity();
				return;
			}
			var values = payload();
			if (!values) return;
			var warning = confirmation && confirmation(values);
			function save() {
				if (btn.disabled) return;
				btn.disabled = true;
				var start = panel.opChanges || 0;
				return Promise.resolve().then(function() { return rpc(values); }).then(function(res) {
					if (!res || !res.ok) throw new Error(res && res.error || '设置未保存，请重试');
					if (panel.opChanges === start || (!start && !panel.opChanges)) {
						panel.removeAttribute('data-opt-draft');
						if (scope === 'loid') { f.lpwIn.value = ''; f.lpwClr.checked = false; }
						if (scope === 'whitelist') { f.newSn.value = ''; f.newAlias.value = ''; }
					}
					ui.addTimeLimitedNotification(null, el('p', '', res.restarted ? '设置已保存，FTTR 正在重启' : success), 3000, 'notice');
					if (scope === 'global')
						window.setTimeout(function() { if (container.isConnected) view.reloadView(container); }, 3000);
					else
						view.reloadView(container);
					return res;
				}).finally(function() { btn.disabled = false; });
			}
			if (warning) api.confirmModal('确认更改', warning, '确认应用', save);
			else save().catch(msg);
		}, 'op-primary', scope + '-save');
		return box('op-save', btn);
	}

	function section(scope, body) {
		var group = box('op-editor', body, { 'data-opt-form': scope });
		function changed() {
			group.opChanges = ++seq;
			group.setAttribute('data-opt-draft', '1');
		}
		group.addEventListener('input', changed);
		group.addEventListener('change', changed);
		return group;
	}

	var extra = fold(view, 'network', 'settings', '高级设置', '', [
		row('hairpin', '允许从光猫互访', f.hpInput),
		row('optical-fix', '自动修正异常光功率', f.ofInput, '仅对已知读数偏高的型号生效'),
		row('iptv', 'IPTV 组播 VLAN', f.iptvVid, '0 表示关闭'),
		row('dba', '上行带宽分配', f.dbaSel, f.dbaStatus),
		showIf(box('op-subform', [
			row('min-rate', '保证带宽（Mbps）', f.gMbps, '每台从光猫，0 使用默认值 1.6'),
			row('max-rate', '带宽上限（Mbps）', f.mMbps, '每台从光猫，0 使用默认值 1230')
		]), [f.dbaSel], function() { return f.dbaSel.value !== 'static'; })
	]);
	var main = section('global', [
		cardTitle('组网设置'),
		row('service', '启用 FTTR', f.enInput),
		row('bridge', '自动桥接到局域网', f.brInput),
		row('hardware', '硬件转发', f.upInput, cfg.enabled && api.upstreamPath(data).tone === 'warn' ? api.upstreamPath(data).text : null),
		row('approval', '新设备接入', f.authSel),
		extra,
		apply('global', '保存并应用', api.setGlobal, function() {
			var iptv = Number(f.iptvVid.value);
			if (iptv >= 59 && iptv <= 62) return msg('IPTV 不能使用保留的 VLAN 59 至 62');
			var min = f.mbpsOut(f.gMbps), max = f.mbpsOut(f.mMbps);
			if (min && max && min > max) return msg('保证带宽不能大于带宽上限');
			return {
				enabled: f.enInput.checked, auto_bridge: f.brInput.checked, hairpin: f.hpInput.checked,
				hw_upstream: f.upInput.checked, onu_optical_fix: f.ofInput.checked, auth_mode: f.authSel.value,
				dba_mode: f.dbaSel.value, guaranteed_mbps: min, max_mbps: max,
				iptv_vlan: iptv
			};
		}, '组网设置已保存', function(values) {
			if (cfg.enabled && !values.enabled) return '关闭 FTTR 会断开所有从光猫。确认关闭？';
			if (cfg.enabled && values.dba_mode !== f.dbaMode) return '更改带宽分配会重启 FTTR 服务，房间网络将短暂中断。';
			if (cfg.enabled && cfg.auto_bridge && !values.auto_bridge) return '关闭自动桥接后，房间设备可能无法访问局域网。';
			if (values.auth_mode === 'whitelist' && cfg.auth_mode !== 'whitelist')
				return '只有加入白名单的从光猫才能接入，请先确认需要保留的设备已登记。';
		})
	]);
	var auth = section('loid', [
		(olt.loid_invalid || cfg.loid_auth === 'invalid') && alertLine('当前认证设置无效，新设备只能访问管理通道。', 'err'),
		row('auth', '认证方式', f.laSel),
		showIf(box('op-subform', [
			row('profile', '认证预设', f.lpSel),
			showIf(box('op-subform', [
				row('loid', 'LOID', f.loidIn),
				row('password', 'LOID 密码', f.lpwIn),
				row('clear', '删除已保存的密码', f.lpwClr),
				row('duplicate', '拒绝重复 LOID', f.ldInput)
			]), [f.lpSel], function() { return f.lpSel.value === 'custom'; }),
			showIf(box('op-note', '电信预设使用 subGateway。ZWRT 从光猫需启用 fttr_slave，才能上报预设凭据。'),
				[f.lpSel], function() { return f.lpSel.value === 'ct_fttr'; })
		]), [f.laSel], function() { return ['loid', 'loid_pw'].indexOf(f.laSel.value) !== -1; }),
		showIf(box('op-subform', [
			row('entity', '读取方式', f.lmSel),
			row('retry', '重试间隔（秒）', f.lrIn, '5 至 600 秒')
		]), [f.laSel], function() { return f.laSel.value !== 'legacy'; }),
		apply('loid', '保存认证设置', api.setLoid, function() {
			var mode = f.laSel.value;
			if (mode === 'invalid') return msg('请选择认证方式');
			var useProfile = mode === 'loid' || mode === 'loid_pw';
			var custom = useProfile && f.lpSel.value === 'custom';
			if (custom && !f.loidIn.value.trim()) return msg('请输入 LOID');
			if (custom && f.lpwClr.checked && f.lpwIn.value) return msg('输入新密码时请取消删除密码');
			if (custom && mode === 'loid_pw' && (f.lpwClr.checked || (!cfg.loid_password_set && !f.lpwIn.value)))
				return msg('校验 LOID 和密码时需要保留或填写密码');
			return { loid_auth: mode, loid_profile: useProfile ? f.lpSel.value : cfg.loid_profile || 'ct_fttr',
				loid: custom ? f.loidIn.value : cfg.loid || '',
				loid_password: custom ? f.lpwIn.value : '', clear_loid_password: custom && f.lpwClr.checked,
				loid_me: mode === 'legacy' ? cfg.loid_me || 'auto' : f.lmSel.value,
				loid_dup_check: custom ? f.ldInput.checked : !!cfg.loid_dup_check,
				loid_retry_sec: mode === 'legacy' ? cfg.loid_retry_sec || 30 : Number(f.lrIn.value) };
		}, '认证设置已保存', function(v) {
			if (v.clear_loid_password) return '将删除已保存的 LOID 密码。确认删除？';
			if (cfg.enabled) return '保存后，从光猫将按新规则重新认证，房间网络可能短暂中断。';
		})
	]);
	var management = section('mgmt', [
		row('management', '启用管理 VLAN', f.mgEn),
		showIf(box('op-subform', [
			row('vid', 'VLAN ID', f.mgVid, '2 至 4094，避开已有 VLAN 和保留值 59 至 62'),
			row('address', '主光猫管理地址', f.mgIp),
			row('mask', '子网掩码', f.mgMask),
			row('lan', '允许局域网访问', f.mgLan),
			box('op-note', '从光猫需支持管理 VLAN。ZWRT 从光猫需启用 fttr_slave 并重新注册。')
		]), [f.mgEn], function() { return f.mgEn.checked; }),
		apply('mgmt', '保存管理设置', api.setMgmt, function() {
			var vid = Number(f.mgVid.value);
			if (!Number.isInteger(vid) || vid < 2 || vid > 4094 || (vid >= 59 && vid <= 62))
				return msg('请选择有效的管理 VLAN ID');
			if (!api.validIPv4(f.mgIp.value.trim())) return msg('请输入有效的 IPv4 地址');
			return { enabled: f.mgEn.checked, vid: vid, ipaddr: f.mgIp.value.trim(),
				netmask: f.mgMask.value, lan_access: f.mgLan.checked };
		}, '管理设置已保存', function(v) {
			if (v.enabled !== !!mg.enabled || (v.enabled && v.vid !== mg.vid))
				return '管理 VLAN 变更会重新下发配置，网络可能短暂中断。';
		}),
		box('op-note', f.mgIfText),
		table(['主机名', 'IP 地址', 'MAC 地址', '管理网页'], f.mlRows, '暂无 DHCP 租约'),
		f.mlSlaves && table(['从光猫', '类型', '管理 VLAN', '地址'], f.slRows, '暂无从光猫')
	]);
	var rooms = section('whitelist', [
		row('sn', '序列号（SN）', f.newSn),
		row('alias', '房间名称', f.newAlias),
		apply('whitelist', '添加至白名单', api.saveOnu, function() {
			var sn = f.newSn.value.trim().toUpperCase();
			if (!sn) return msg('请填写从光猫序列号');
			return { sn: sn, alias: f.newAlias.value.trim(), whitelisted: true };
		}, '已加入白名单'),
		table(['序列号', '房间', '白名单', '认证', '操作'], f.wlRows, '暂无设备记录')
	]);
	return stack('settings', [
		box('op-surface op-basic', main),
		group([
			fold(view, 'rooms', 'router', '设备白名单', (data.onus || []).filter(function(o) { return o.whitelisted; }).length + ' 台', rooms),
			fold(view, 'loid', 'key', 'LOID 认证', f.laSel.options[f.laSel.selectedIndex].text, auth, olt.loid_invalid || cfg.loid_auth === 'invalid'),
			fold(view, 'mgmt', 'ports', '管理 VLAN', mg.enabled ? 'VLAN ' + mg.vid : '未开启', management)
		])
	]);
}

function refreshSettings(root, next) {
	if (!next.querySelector('[data-opt-form]') && root.querySelector('[data-opt-form]')) {
		msg('读取最新设置失败，已保留当前表单');
		return;
	}
	// Restore only unsaved editors. Never store LOID or passwords in attributes,
	// UCI or localStorage as a side effect of switching panels or delayed refresh.
	root.querySelectorAll('[data-opt-draft]').forEach(function(old) {
		var name = old.getAttribute('data-opt-form');
		var replacement = next.querySelector('[data-opt-form="' + name + '"]');
		if (!replacement) return;
		old.querySelectorAll('input[id],select[id]').forEach(function(field) {
			var control = replacement.querySelector('#' + field.id);
			if (!control) return;
			if (field.type === 'checkbox') control.checked = field.checked;
			else control.value = field.value;
			control.dispatchEvent(new Event('change', { bubbles: true }));
		});
	});
	refresh(root, next);
}

return baseclass.extend({
	boot: boot,
	overview: overview,
	optical: optical,
	settings: settings,
	refreshSettings: refreshSettings,
	validID: validID,
	distance: distance,
	nodeState: nodeState,
	msg: msg
});
