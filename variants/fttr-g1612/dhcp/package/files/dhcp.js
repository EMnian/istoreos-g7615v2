'use strict';
'require view';
'require rpc';
'require ui';

var readStatus = rpc.declare({ object: 'luci.zte_fttr_dhcp', method: 'status', expect: { '': {} } });
var change = rpc.declare({ object: 'luci.zte_fttr_dhcp', method: 'change', params: ['action', 'confirm'], expect: { '': {} } });

function diagnosis(s) {
	if (!s.bridged) return '室内光口尚未接入主机局域网。请检查光口和 LAN 桥接。';
	if (s.meter !== 'on') return s.meter === 'off' ? '手机或电脑连上从猫后无法上网？先检查它能否从主机获取 IPv4 地址。' : '无法读取排查状态，请刷新重试。';
	if (s.inbound > 0) return '检测到从猫侧发来的地址分配应答。请核对设备的默认网关，并检查下游是否有其他 DHCP 服务器。';
	if (s.requests > 0 && !s.outbound) return '已收到地址申请，尚未看到主机回复。请检查主机的 DHCP 服务、地址池和网桥。';
	if (s.requests > 0) return '看到了地址申请和主机方向的回复。请在设备上核实实际拿到的地址和网关。';
	return '尚未看到地址申请。若已重连，请检查设备能否自动获取地址，并检查从猫网口和光回传。';
}

function renderPanel(box, s, expanded) {
	var write = L.hasViewPermission();
	var active = s.meter === 'on';
	var filtering = s.filter === 'on' || s.saved === 'on';
	var labels = { on: '开启', off: '关闭', unknown: '未确认', invalid: '无效' };
	function refresh() { return readStatus().then(function(next) { renderPanel(box, next, advanced.open); }); }
	function notify(text) { ui.addNotification(null, E('p', {}, [text]), 'danger'); }
	function button(label, cb, disabled) {
		return E('button', {type:'button', 'class':'cbi-button cbi-button-action',
			disabled:disabled ? 'disabled' : null, click:ui.createHandlerFn(null, function() {
				return Promise.resolve().then(cb).catch(function() { notify('服务未响应，请刷新后重试。'); });
			})}, [label]);
	}
	function apply(action, confirm) {
		return change(action, confirm).then(function(r) {
			if (!r || !r.ok) notify((r && r.error) || '操作失败，请核对状态。');
			return refresh();
		});
	}
	function toggleGuard() {
		var text = filtering ? '确认关闭所有从猫的 IPv4 DHCP 应答过滤？' :
			'仅当所有从猫及其下游都不应提供 DHCP 时开启。将持续拦截从 fttr0 进入主机 LAN 的 DHCPv4 应答，可能影响其他房间。确认开启并保存？';
		if (window.confirm(text)) return apply(filtering ? 'release' : 'protect', true);
	}
	var rows = [['从猫侧传来的申请', s.requests], ['发往从猫侧的应答', s.outbound], ['从猫侧传回的应答', s.inbound]];
	var guardState = '从猫侧应答过滤 · 当前' + (labels[s.filter] || '未确认') + ' · 保存设置' + (labels[s.saved] || '未确认');
	var advanced = E('details', {'class':'cbi-section', open:expanded ? 'open' : null}, [
		E('summary', {style:'padding:1rem;cursor:pointer'}, ['高级设置 · 计数与过滤']),
		E('h3', {}, ['临时计数 · ' + (labels[s.meter] || '未确认')]),
		E('p', {}, ['仅统计 br-lan 与 fttr0 之间的 IPv4 DHCP 报文，不记录地址或内容。硬件转发、从猫内部流量和 IPv6 不在统计范围内。停止排查或重启后清零。']),
		E('div', {'class':'table'}, rows.map(function(r) {
			return E('div', {'class':'tr'}, [E('div', {'class':'td'}, [r[0]]),
				E('div', {'class':'td'}, [active && r[1] != null ? String(r[1]) : '—'])]);
		})),
		E('h3', {}, ['从猫侧应答过滤']),
		E('p', {}, [guardState + (s.dropped != null ? ' · 已拦截 ' + s.dropped + ' 个报文' : '')]),
		E('p', {}, ['过滤只保护主机网桥，无法关闭从猫自己的 DHCP。若设备拿到从猫网关，请先检查从猫桥接模式和本地 DHCP。']),
		write ? E('p', {}, [button(filtering ? '关闭过滤' : '开启过滤', toggleGuard,
			!filtering && (!s.bridged || s.filter === 'unknown' || s.saved === 'unknown'))]) : ''
	]);
	var actions = [];
	if (write && !active && s.bridged && s.meter === 'off')
		actions.push(button('开始排查', function() { return apply('start', false); }));
	if (write && active)
		actions.push(button('刷新看结果', refresh), ' ', button('停止并清零', function() { return apply('stop', false); }));
	else
		actions.push(' ', button('刷新', refresh), write ? '' : ' 只读');
	var card = [E('h3', {}, [active ? '正在排查 · 所有房间合计' : '检查从猫下的设备能否获取地址'])];
	if (active && s.bridged)
		card.push(E('p', {}, ['让手机重新连接从猫的 Wi-Fi，或重新插拔电脑网线，再刷新查看结果。']));
	card.push(E('p', {}, [diagnosis(s)]), E('p', {}, actions));
	if (s.filter !== 'off' || s.saved !== 'off')
		card.push(E('p', {}, [guardState + (s.filter !== s.saved ? '。运行与保存设置不一致，请检查高级设置。' :
			s.filter === 'on' ? '。停止排查不会关闭过滤。' : '。请检查高级设置。')]));
	var body = [E('h2', {}, ['FTTR 地址诊断']), E('div', {'class':'cbi-section'}, card), advanced];
	while (box.firstChild) box.removeChild(box.firstChild);
	body.forEach(function(e) { box.appendChild(e); });
}
return view.extend({
	load: readStatus,
	render: function(s) { var box = E('div', {}); renderPanel(box, s); return box; },
	handleSave: null, handleSaveApply: null, handleReset: null
});
