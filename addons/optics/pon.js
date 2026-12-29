// SPDX-License-Identifier: GPL-2.0-only
// Entry point for the original ZWRT PON view. Pass through binding and UCI actions.
function linkState(st, enabled, error) {
	var d = st.driver || {}, p = st.pond || {}, s = st.sn_info || {};
	var tx = api.flagOn(d.tx_enabled);
	var init = api.flagOn(d.initialized) && d.init_stage !== 'disabled';
	var epon = /epon/i.test(d.mode || '') || p.protocol === 'oam';
	var los = api.flagOn(d.rx_los);
	var registered = Number(d.onu_state_num) === 5 ||
		/^(O5\b|EPON_LINK_UP\b|REGISTERED\b|OPERATION\b)/i.test(d.onu_state || '');
	var ready = api.flagOn(d.service_ready) || p.backend_state === 'ready';
	var auth = valueOfNumber(p.authentication_status == null ? d.loid_auth_status : p.authentication_status);
	var mismatch = !epon && (api.flagOn(s.invalid) || (s.driver && s.omci && String(s.driver).toUpperCase() !== String(s.omci).toUpperCase()));
	var noAuth = p.backend_state === 'auth_failed' || [2,3,4].indexOf(auth) >= 0;
	var state = { tone: 'warn', steps: [], useReadings: false };
	function result(title, tone, note) {
		state.title = title;
		state.tone = tone;
		state.note = note;
		return state;
	}
	if (error || (!st.driver && !st.master_switch))
		return result('暂时无法读取光口状态', 'err', '请刷新重试');
	if (!enabled) {
		if (tx) return result('关闭设置尚未生效', 'warn', '光口仍在发光，请在接入设置中保存并应用');
		return result('上行光口已关闭', 'muted', '使用网口上网时，可保持关闭');
	}
	if (!api.flagOn(d.present)) return result('未检测到光口驱动', 'err', '请查看诊断信息');
	if (d.init_stage === 'disabled') return result('光口已暂停', 'warn', '请检查光口开关及维护操作');
	if (!init) return result('光口正在初始化', 'warn', '等待驱动就绪');
	state.useReadings = true;
	var signal = !los && (api.flagOn(d.ds_synced) || registered ||
		[false, 0, '0', 'false'].indexOf(d.rx_los) !== -1);
	var online = signal && tx && registered && !mismatch;
	state.steps = [
		['光信号', los ? '无信号' : signal ? '正常' : '等待中', los ? 'err' : signal ? 'ok' : 'muted'],
		['设备注册', los ? '等待中' : mismatch ? '核对 SN' : noAuth ? '认证失败' : online ? '已注册' : '等待中',
			los ? 'muted' : mismatch ? 'warn' : noAuth ? 'err' : online ? 'ok' : 'muted'],
		['业务下发', online && !noAuth ? (ready ? '已就绪' : '等待中') : '等待中',
			online && !noAuth && ready ? 'ok' : 'muted']
	];
	if (los) return result('未收到光信号', 'err', '请检查入户光纤与上行光口的连接');
	if (!tx) return result('光口未发光', 'warn', '请检查模块校准及光口设置');
	if (mismatch) return result('序列号需要核对', 'warn', '请在接入设置中检查 SN');
	if (noAuth) return result('接入认证失败', 'err',
		({2:'未找到 LOID', 3:'认证密码不匹配', 4:'LOID 重复'})[auth] || '请核对运营商提供的认证信息');
	if (!registered) return result('等待设备注册', 'warn', d.onu_state || '正在检测线路');
	if (!ready) return result('等待业务下发', 'warn', '设备已注册，正在等待运营商配置');
	return result('上行光口已连接', 'ok', epon ? '注册成功' : 'O5 · 注册成功');
}

function connection(steps) {
	return box('op-steps', steps.map(function(s) {
		return box('op-step op-' + s[2], [
			el('span', 'op-step-icon', s[2] === 'ok' ? icon('check') : s[2] === 'err' ? '!' : el('i', 'op-dot')),
			box('op-step-text', [el('span', '', s[0]), el('span', 'op-note', s[1])])
		]);
	}));
}

function meter(kind, label, val) {
	var spec = api.ddmSpec(kind);
	var n = valueOfNumber(val);
	if ((kind === 'tx' || kind === 'rx') && n != null && n <= -35) n = null;
	var tone = n == null ? 'muted' : n < spec.warnMin || n > spec.warnMax ? 'err' :
		n < spec.safeMin || n > spec.safeMax ? 'warn' : 'ok';
	function pct(v) { return Math.max(0, Math.min(100, 100 * (v - spec.min) / (spec.max - spec.min))) + '%'; }
	var range = spec.safeMin + ' ~ ' + spec.safeMax + ' ' + spec.unit;
	return box('op-meter op-' + tone, [
		box('op-meter-label', [icon(kind), label]),
		box('op-reading', reading(n, spec.digits, spec.unit)),
		n == null ? null : box('op-range', [
			el('span', 'op-normal'), el('i', 'op-pin')
		], { 'aria-label': '参考范围 ' + range, title: '参考范围 ' + range,
			style: '--low:' + pct(spec.safeMin) + ';--high:' + pct(spec.safeMax) + ';--pos:' + pct(n) }),
		tone === 'warn' || tone === 'err' ? el('span', 'op-caution', '超出参考范围') : null
	]);
}

function power(st, active) {
	var o = st.optical || {};
	var calibrated = typeof o.calibrated === 'boolean' ? o.calibrated :
		o.calib_status === 'applied' || o.calib_status === 'already_calibrated';
	if (!active) return null;
	if (api.flagOn(o.calib_busy)) return alertLine('光模块正在校准', 'muted');
	if (!calibrated || (o.ddm_valid != null && !api.flagOn(o.ddm_valid)) || o.a2_status !== 'raw')
		return alertLine(calibrated ? '暂时无法读取光功率' : '光模块尚未完成校准，暂不显示读数', 'warn');
	return box('op-meters', [meter('rx', '接收光功率', o.rx_power_dbm), meter('tx', '发送光功率', api.flagOn((st.driver || {}).tx_enabled) ? o.tx_power_dbm : null),
		meter('temp', '模块温度', o.temp_c)]);
}

function dashboard(view, st, enabled, mode) {
	var d = st.driver || {};
	var status = linkState(st, enabled, view.loadError);
	var line = api.modeLabel(d.mode || mode || '').split(' (')[0];
	var brief = status.note;
	if (status.tone === 'ok') brief = [line === '-' ? null : line, brief].filter(Boolean).join(' · ');
	var flows = (st.datapath && Array.isArray(st.datapath.candidates)) ? st.datapath.candidates : [];
	var detail = group([
		fold(view, 'flow', 'nodes', '业务与 VLAN', flows.length ? flows.length + ' 条业务' : '', function() {
			return [view.buildFlowsCard(st), view.buildL2BridgeCard(st)];
		}),
		fold(view, 'net', 'ports', '网络接口', '', function() { return view.buildNetdevsCard(st); }),
		fold(view, 'optical', 'pulse', '光模块详情', (st.optical || {}).chip, function() { return view.buildOpticalCard(st); }),
		fold(view, 'hardware', 'chip', '设备信息与统计', line === '-' ? '' : line, function() {
			return [view.buildHeroCard(st), view.buildTelemetryGrid(st)];
		})
	]);
	var tools = box('op-actions', [
		controls(view, function() { return view.refreshView(); }),
		jump('接入设置', 'config', 'settings', 'op-primary')
	]);
	var top = box('op-surface op-hero', [
		summary('link', status.title, status.tone, brief, tools),
		status.steps.length && !view.loadError ? connection(status.steps) : null,
		power(st, status.useReadings)
	]);
	var rows = [top];
	if (view.loadError) {
		rows.push(fold(view, 'error', 'info', '读取错误', '', el('pre', 'op-error', String(view.loadError))));
		// Never present a cached sample as live, or attach actions to a stale link.
		return stack('pon', rows);
	}
	return stack('pon', rows.concat(view.buildFirewallDiagBanners(st, flows), [detail, group([
		fold(view, 'service', 'tool', '光口维护', '', function() {
			return box('op-service', [
				action('应用设置', 'check', function() { view.runAction('apply', '应用设置', '重新应用光口设置，可能短暂中断光纤连接。继续吗？'); }),
				action('重新注册', 'refresh', function() { view.runAction('register', '重新注册', '重新注册会短暂断开光纤连接。继续吗？'); }),
				action('校准光模块', 'settings', function() { view.runAction('calibrate', '校准光模块', '确认重新校准光模块？'); }),
				action('重新初始化', 'laser', function() { view.runAction('reinit', '重新初始化', '光纤连接和 PPPoE 会话会暂时断开。继续吗？'); }),
				action('停止发光', 'off', function() { view.runAction('stop', '停止发光', '将停止 PON 服务并关闭上行激光器，重新应用配置后才能恢复。继续吗？'); }, 'op-danger')
			]);
		})
	])]));
}

// Keep every native LuCI field, validator and dependency. Long per-field help
// is one click away. A validation error stays outside the help disclosure.
function config(view, map) {
	var btn = action('参数说明', 'info', function() {
		var visible = root.classList.toggle('op-help');
		btn.setAttribute('aria-pressed', String(visible));
		btn.lastChild.textContent = visible ? '收起说明' : '参数说明';
	}, 'op-quiet');
	btn.setAttribute('aria-pressed', 'false');
	var root = stack('config', [
		box('op-surface op-form', [
			cardTitle('接入设置', btn),
			view.loadError ? alertLine('暂时无法读取设备信息。' + view.loadError, 'err') : null,
			view.modeWarnBanner, map
		]),
		group([fold(view, 'factory', 'chip', '出厂信息与同步', (view.statusData.factory || {}).model, view.buildFactoryStrip(view.statusData))])
	]);
	return root;
}

function diagnostics(view, cards) {
	return stack('diagnostics', [
		view.loadError && alertLine('部分数据读取失败。' + view.loadError, 'warn'),
		group([
			fold(view, 'events', 'file', '运行日志', view.eventsData.length + ' 条', cards.events, true),
			fold(view, 'backup', 'box', '备份与导出', '', cards.backup),
			fold(view, 'peers', 'nodes', '同一光口的设备', '', cards.peers),
			fold(view, 'omci', 'pulse', 'OMCI 抓包', '', cards.omci),
			fold(view, 'regs', 'chip', '硬件寄存器', '', cards.regs)
		])
	]);
}

return baseclass.extend({
	dashboard: dashboard,
	config: config,
	diagnostics: diagnostics,
	refresh: refresh
});
