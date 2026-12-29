// SPDX-License-Identifier: GPL-2.0-only
// Shared by the two LuCI apps. The packager resolves the local API dependency.
'use strict';
'require baseclass';
'require dom';
'require ui';
'require @app@.api as api';

// LuCI treats a bare string child as HTML. Only pass text as array children.
function el(tag, cls, children, attrs) {
	var a = attrs || {};
	if (cls) a['class'] = cls;
	return E(tag, a, (Array.isArray(children) ? children : [ children ]).filter(function(v) {
		return v != null && v !== false && v !== '';
	}));
}

function box(cls, items, attrs) { return el('div', cls, items, attrs); }

var glyphs = {
	refresh: 'M20 10a8.2 8.2 0 0 0-14-4L3 9m0-6v6h6m-5 5a8.2 8.2 0 0 0 14 4l3-3m0 6v-6h-6',
	arrow: 'm9 5 7 7-7 7',
	check: 'm4 12 5 5L20 6',
	pause: 'M8 5v14M16 5v14',
	play: 'M6 4v16l13-8Z',
	settings: 'M3 6h4m4 0h10M3 18h10m4 0h4M9 4a2 2 0 1 0 .01 4A2 2 0 0 0 9 4Zm6 12a2 2 0 1 0 .01 4A2 2 0 0 0 15 16ZM3 12h18',
	link: 'm9 15 6-6m-5 9-1 1a4.95 4.95 0 0 1-7-7l4-4a5 5 0 0 1 7 0m1-2 1-1a4.95 4.95 0 0 1 7 7l-4 4a5 5 0 0 1-7 0',
	nodes: 'M9 3h6v5H9Zm3 5v5M5 16v-3h14v3M2 16h6v5H2Zm14 0h6v5h-6Z',
	pulse: 'M2 12h5l3-9 4 18 3-9h5',
	rx: 'M12 3v13m-6-6 6 6 6-6M4 20h16',
	tx: 'M12 17V4m-6 6 6-6 6 6M4 20h16',
	temp: 'M9 13V5a3 3 0 0 1 6 0v8a5 5 0 1 1-6 0Zm3-4v8m5-11h3m-3 4h2',
	laser: 'M13 2 4 14h7l-1 8 10-13h-8Z',
	info: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0ZM12 11v6m0-10v.2',
	chip: 'M6 5h12a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3M19 9h3m-3 6h3M9 9h6v6H9Z',
	router: 'M3 12h18v8H3Zm3 4h.1m3 0h.1M4 12V4m16 8V4M9 7a5 5 0 0 1 6 0m-4 3a2 2 0 0 1 2 0',
	ports: 'M3 5h18v12h-5v3H8v-3H3ZM7 9v3m3-3v3m4-3v3m3-3v3',
	key: 'M14 3a6 6 0 0 0-5.6 8.2L2 17.6V22h5v-3h3v-3l1-1A6.2 6.2 0 1 0 14 3Zm2.2 4.8h.2',
	box: 'M3 7h18v14H3ZM5 3h14M9 12h6',
	file: 'M5 2h9l5 5v15H5Zm8 0v6h6m-10 4h6m-6 4h5',
	scan: 'M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5M2 12h20',
	tool: 'M21 6a6 6 0 0 1-7 8l-7 7a2.8 2.8 0 0 1-4-4l7-7a6 6 0 0 1 8-7l-4 4 3 3Z',
	wan: 'M2 12h20M12 2a10 10 0 1 1 0 20 10 10 0 1 1 0-20Zm0 0q-8 10 0 20 8-10 0-20Z',
	external: 'M14 3h7v7M21 3 10 14M9 5H3v16h16v-6',
	shield: 'M12 2 3 6v5c0 6 6 10 9 11 3-1 9-5 9-11V6Zm-4 9 3 3 5-5',
	alert: 'M12 3 1.5 21h21ZM12 9v5m0 3v.1',
	off: 'M12 3v9m5-6a8.5 8.5 0 1 1-10 0'
};

function svg(name, attrs) {
	var s = document.createElementNS('http://www.w3.org/2000/svg', name);
	Object.keys(attrs).forEach(function(k) { s.setAttribute(k, attrs[k]); });
	return s;
}

function icon(name) {
	var s = svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false',
		'class': 'op-icon', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8,
		'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
	s.appendChild(svg('path', { d: glyphs[name] }));
	return s;
}

function action(label, glyph, click, style, key) {
	return el('button', 'op-button ' + (style || ''), [glyph && icon(glyph), label], {
		type: 'button', click: click, 'data-op-key': key
	});
}

function jump(label, path, glyph, style) {
	return el('a', 'op-button ' + (style || ''), [ icon(glyph), label ], {
		href: L.url('admin', 'network', '@app@', path), 'data-op-key': path
	});
}

function tag(text, tone) {
	return el('span', 'op-tag op-' + tone, [el('i', 'op-dot'), text]);
}

function alertLine(text, tone) {
	return box('op-notice op-' + (tone || 'warn'), [icon(tone === 'muted' ? 'info' : 'alert'), el('span', '', text)],
		{ role: tone === 'err' ? 'alert' : 'status' });
}

function cardTitle(title, right) {
	return box('op-head', [el('h3', 'op-title', title), right]);
}

function field(label, value, hint) {
	return box('op-field', [box('op-label', label), box('op-value', value == null || value === '' ? '—' : value),
		hint && box('op-note', hint)]);
}

function valueOfNumber(v) {
	if (v == null || typeof v === 'boolean' || String(v).trim() === '') return null;
	var n = Number(v);
	return isFinite(n) ? n : null;
}

function reading(v, digits, unit) {
	var n = valueOfNumber(v);
	return n == null ? '—' : [n.toFixed(digits), el('span', 'op-unit', unit)];
}

// Keep each view's expansion state in memory, never in the router's configuration.
function fold(view, key, glyph, title, meta, children, initial) {
	var state = view.optOpen || (view.optOpen = Object.create(null));
	var open = key in state ? state[key] : !!initial;
	var panel = box('op-inside');
	var wrapper = el('details', 'op-fold', [
		el('summary', 'op-summary', [icon(glyph), el('span', 'op-summary-title', title),
			meta && el('span', 'op-summary-meta', meta), icon('arrow')], { 'data-op-key': key }),
		panel
	], { open: open ? '' : null, 'data-optic': key });
	var loaded = false;
	function reveal() {
		if (loaded) return;
		var body = typeof children === 'function' ? children() : children;
		dom.content(panel, (Array.isArray(body) ? body : [body]).filter(function(v) { return v != null && v !== false; }));
		loaded = true;
	}
	if (open || typeof children !== 'function') reveal();
	wrapper.addEventListener('toggle', function() {
		if (!wrapper.isConnected) return;
		state[key] = wrapper.open;
		if (wrapper.open) reveal();
	});
	return wrapper;
}

function group(children) { return box('op-surface op-group', children); }

function refresh(root, next) {
	var focus = document.activeElement;
	var controls = 'summary,button,a[href],select,input,textarea';
	var index = -1, key = null;
	if (focus && root.contains(focus)) {
		key = focus.getAttribute('data-op-key');
		if (key == null) index = Array.prototype.indexOf.call(root.querySelectorAll(controls), focus);
	}
	var left = [];
	root.querySelectorAll('.zpon-table-wrap,.zfttr-table-wrap,.op-scroll').forEach(function(node) {
		left.push(node.scrollLeft);
	});
	dom.content(root, next);
	root.querySelectorAll('.zpon-table-wrap,.zfttr-table-wrap,.op-scroll').forEach(function(node, i) {
		if (left[i]) node.scrollLeft = left[i];
	});
	var target;
	if (key != null) {
		root.querySelectorAll('[data-op-key]').forEach(function(node) {
			if (node.getAttribute('data-op-key') === key) target = node;
		});
	}
	else if (index >= 0) {
		var replacement = root.querySelectorAll(controls)[index];
		if (replacement && focus.tagName === replacement.tagName && focus.textContent === replacement.textContent)
			target = replacement;
	}
	if (target && target.offsetWidth) target.focus({ preventScroll: true });
}

function msg(error) {
	ui.addTimeLimitedNotification(null, el('p', '', String(error && error.message || error || '操作失败，请重试')), 4500, 'danger');
}

function controls(view, reload) {
	var button = action('', 'refresh', function() {
		button.disabled = true;
		button.classList.add('op-refreshing');
		Promise.resolve().then(reload).catch(msg).finally(function() {
			button.disabled = false;
			button.classList.remove('op-refreshing');
		});
	}, 'op-square', 'refresh');
	button.title = '刷新';
	button.setAttribute('aria-label', button.title);
	var toggle = action('', 'pause', function() {
		view.autoPoll = view.autoPoll === false;
		setToggle();
	}, 'op-square', 'pause');
	function setToggle() {
		var paused = view.autoPoll === false;
		toggle.title = paused ? '恢复自动刷新' : '暂停自动刷新（每 5 秒）';
		toggle.setAttribute('aria-label', toggle.title);
		dom.content(toggle, icon(paused ? 'play' : 'pause'));
	}
	setToggle();
	return box('op-actions', [toggle, button]);
}

function summary(glyph, title, tone, subtitle, tools) {
	return box('op-lead', [box('op-emblem op-' + tone, icon(glyph)),
		box('op-heading', [el('h2', 'op-heading-title', title), subtitle && box('op-note', subtitle)]), tools]);
}

function stack(name, contents) {
	return box('optics op-' + name, contents);
}
