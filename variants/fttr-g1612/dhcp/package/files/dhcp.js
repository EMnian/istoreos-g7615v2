'use strict';
'require view';
'require rpc';
'require ui';

var readStatus = rpc.declare({ object: 'luci.zte_fttr_dhcp', method: 'status', expect: { '': {} } });
var change = rpc.declare({ object: 'luci.zte_fttr_dhcp', method: 'change', params: ['action', 'confirm'], expect: { '': {} } });
var readLeases = rpc.declare({ object: 'luci-rpc', method: 'getDHCPLeases', params: ['family'], expect: { '': {} } });

function deviceMac(value) {
	var raw = String(value || '').trim().toUpperCase();
	if (!/^(?:[0-9A-F]{2}[:-]){5}[0-9A-F]{2}$|^[0-9A-F]{12}$/.test(raw)) return '';
	var mac = raw.replace(/[:-]/g, '');
	return (parseInt(mac.slice(0, 2), 16) & 1) || mac === '000000000000' ? '' : mac.match(/../g).join(':');
}

// The standard LuCI status RPC reports remaining seconds, or false for no expiry.
// Keep only usable IPv4 records, in this view only. Never infer identity from IP or name.
function leaseSnapshot(data, started) {
	if (!data || !Array.isArray(data.dhcp_leases)) return null;
	var byMac = Object.create(null);
	data.dhcp_leases.forEach(function(row) {
		if (!row || (row.expires !== false && !(Number.isInteger(row.expires) && row.expires > 0))) return;
		var mac = deviceMac(row.macaddr), ip = row.ipaddr;
		if (!mac || typeof ip !== 'string' || !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip) ||
			ip.split('.').some(function(n) { return +n > 255; }) || ip === '0.0.0.0') return;
		if (byMac[mac]) {
			byMac[mac].multiple = true;
			return;
		}
		var name = typeof row.hostname === 'string' ? row.hostname.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 48) : '';
		byMac[mac] = { ip: ip, name: name === '*' ? '' : name, ttl: row.expires };
	});
	return { records: byMac, started: started, finished: performance.now() };
}

function loadState() {
	return readStatus().then(function(status) {
		if (status.meter !== 'on') return { status: status };
		var started = performance.now();
		return readLeases(4).then(function(data) {
			return { status: status, leases: leaseSnapshot(data, started) };
		}).catch(function() { return { status: status, leases: null }; });
	});
}

function leaseResult(first, current, mac) {
	if (!mac) return '请填写这台设备当前使用的 Wi-Fi 或有线 MAC 地址。';
	var before = first.records[mac], now = current.records[mac];
	if (!now) return before ? '主机当前已查不到先前的有效租约。请核对设备是否换用了随机 MAC 地址。' :
		'主机当前没有这个 MAC 的有效 IPv4 租约。请检查设备是否自动获取地址，或是否由其他路由器分配。';
	if (now.multiple) return '主机有多条匹配租约，无法确定该设备使用哪个地址。';
	var result = '主机租约 ' + now.ip + '。';
	if (!before) return result + '本轮新出现。';
	if (before.multiple) return result + '首次读取时有多条匹配租约，无法比较。';
	if (before.ip !== now.ip) return result + '本轮首次读取时为 ' + before.ip + '。';
	// Compare the earliest possible current expiry with the latest possible initial
	// expiry. Allow two seconds for timestamp rounding. Do not claim a DHCP ACK.
	if (now.ttl !== false && before.ttl !== false &&
		current.started + now.ttl * 1000 > first.finished + before.ttl * 1000 + 2000)
		return result + '地址相同，租约到期时间比首次读取时更晚。';
	return result + (first === current ? '请重连后刷新比较。' : '地址未变，未确认本轮是否续租。');
}

function devicePanel(observation, current) {
	var title = E('h3', {}, ['核对单台设备']);
	if (!current) return E('div', {'class':'cbi-section'}, [title,
		E('p', {}, ['暂时无法读取主机租约，请确认有查看 DHCP 租约的权限后刷新。'])]);
	var first = observation.first || (observation.first = current);
	var records = Object.assign({}, first.records, current.records);
	if (deviceMac(observation.choice) && !records[observation.choice])
		records[observation.choice] = {};
	var choices = [E('option', {value:''}, ['选择设备，查看主机租约'])];
	Object.keys(records).sort().forEach(function(mac) {
		var row = records[mac];
		var label = (row.name ? row.name + ' · ' : '') + mac;
		if (!current.records[mac]) label += ' · 当前没有租约';
		else if (!first.records[mac]) label += ' · 本轮新增';
		choices.push(E('option', {value:mac}, [label]));
	});
	choices.push(E('option', {value:'manual'}, ['找不到设备？输入 MAC 地址']));
	var style = 'box-sizing:border-box;max-width:calc(100% - 6px)';
	var picker = E('select', {'class':'cbi-input-select','aria-label':'按设备查看主机租约',style:style,change:update}, choices);
	var input = E('input', {type:'text','class':'cbi-input-text','aria-label':'设备 MAC 地址',style:style,
		placeholder:'例如 02:11:22:33:44:55', maxlength:17, autocomplete:'off', input:update});
	var result = E('p', {style:'overflow-wrap:anywhere'}, []);
	function update() {
		observation.choice = picker.value;
		var manual = picker.value === 'manual';
		input.hidden = !manual;
		observation.typed = manual ? input.value : '';
		var mac = manual ? deviceMac(input.value) : picker.value;
		result.textContent = picker.value ? (mac ? mac + ' · ' : '') + leaseResult(first, current, mac) :
			'可按设备名或 MAC 地址核对。主机租约包含所有网络，与全屋报文计数分开。';
	}
	picker.value = observation.choice || '';
	input.value = observation.typed || '';
	update();
	return E('div', {'class':'cbi-section'}, [title, E('p', {}, [picker, input]), result,
		E('p', {}, ['本轮从本页首次读取租约开始。租约无法确认所在房间、上网状态或实际网关，请在设备上核对。'])]);
}

function diagnosis(s) {
	if (!s.bridged) return '室内光口尚未接入主机局域网。请检查光口和 LAN 桥接。';
	if (s.meter !== 'on') return s.meter === 'off' ? '手机或电脑连上从猫后无法上网？先检查它能否从主机获取 IPv4 地址。' : '无法读取排查状态，请刷新重试。';
	if (s.inbound > 0) return '检测到从猫侧发来的地址分配应答。请核对设备的默认网关，并检查下游是否有其他 DHCP 服务器。';
	if (s.requests > 0 && !s.outbound) return '已收到地址申请，尚未看到主机回复。请检查主机的 DHCP 服务、地址池和网桥。';
	if (s.requests > 0) return '看到了地址申请和主机方向的回复。请在设备上核实实际拿到的地址和网关。';
	return '尚未看到地址申请。若已重连，请检查设备能否自动获取地址，并检查从猫网口和光回传。';
}

function renderPanel(box, data, expanded, observation) {
	var s = data.status;
	var write = L.hasViewPermission();
	var active = s.meter === 'on';
	var filtering = s.filter === 'on' || s.saved === 'on';
	var labels = { on: '开启', off: '关闭', unknown: '未确认', invalid: '无效' };
	function refresh() {
		return loadState().then(function(next) { renderPanel(box, next, advanced.open, observation); });
	}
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
	var body = [E('h2', {}, ['FTTR 地址诊断']), E('div', {'class':'cbi-section'}, card)];
	if (active) body.push(devicePanel(observation, data.leases));
	else observation = {};
	body.push(advanced);
	while (box.firstChild) box.removeChild(box.firstChild);
	body.forEach(function(e) { box.appendChild(e); });
}
return view.extend({
	load: loadState,
	render: function(data) { var box = E('div', {}); renderPanel(box, data, false, {}); return box; },
	handleSave: null, handleSaveApply: null, handleReset: null
});
