// Sight HomeProxy 代理分享链接统一解析器（ucode）：
// 支持 vless / vmess / trojan / hysteria2 / hy2 / ss（含 SIP002 与传统整段 Base64）、
// IPv6 字面量 [addr]:port、URL-safe/无填充 Base64、密码含冒号及稳定确定性订阅节点 ID。
'use strict';

function create_parser(c) {
	function parse_host_port(hostport, default_port) {
		let hp = trim(hostport || '');
		if (length(hp) == 0)
			return null;
		let host = '';
		let port = default_port;

		if (substr(hp, 0, 1) == '[') {
			// IPv6 字面量: [2001:db8::1]:443 或 [2001:db8::1]
			let close = index(hp, ']');
			if (close <= 1)
				return null;
			host = substr(hp, 1, close - 1);
			let rest = substr(hp, close + 1);
			if (substr(rest, 0, 1) == ':') {
				let p = int(substr(rest, 1));
				if (p >= 1 && p <= 65535)
					port = p;
			}
		} else {
			let colon = rindex(hp, ':');
			let first_colon = index(hp, ':');
			if (colon > 0 && colon == first_colon) {
				host = substr(hp, 0, colon);
				let p = int(substr(hp, colon + 1));
				if (p >= 1 && p <= 65535)
					port = p;
			} else {
				// 裸 IPv6 或无端口主机名
				host = hp;
			}
		}
		if (length(host) == 0 || match(host, /[[:space:][:cntrl:]\/]/))
			return null;
		return { host, port };
	}

	function parse_query(qs) {
		let params = {};
		if (!qs || length(qs) == 0)
			return params;
		for (let pair in split(qs, '&')) {
			if (length(pair) == 0)
				continue;
			let eq = index(pair, '=');
			let k = (eq >= 0) ? substr(pair, 0, eq) : pair;
			let v = (eq >= 0) ? substr(pair, eq + 1) : '';
			k = c.url_decode(k, true);
			v = c.url_decode(v, true);
			if (length(k) > 0 && params[k] == null)
				params[k] = v;
		}
		return params;
	}

	function stable_node_id(sub_id, node, used_ids) {
		let key = sprintf('%s|%s|%d|%s|%s', node.type, node.server, node.server_port, node.sni || '', node.path || '');
		// 简单确定性 FNV-1a 32-bit 哈希，订阅增删排序时不漂移 active_node
		let h = 2166136261;
		for (let i = 0; i < length(key); i++) {
			h = (h ^ ord(key, i)) & 0xffffffff;
			h = ((h * 16777619) & 0xffffffff);
		}
		let base = sprintf('sub-%s-%08x', sub_id, h);
		let id = base;
		let seq = 2;
		while (used_ids[id]) {
			id = sprintf('%s-%d', base, seq);
			seq += 1;
		}
		used_ids[id] = true;
		return id;
	}

	function parse_vmess(raw, fallback_prefix) {
		let b64 = trim(substr(raw, 8));
		let decoded = c.decode_base64(b64);
		if (!decoded)
			return null;
		let obj;
		try {
			obj = json(decoded);
		} catch (e) {
			return null;
		}
		if (type(obj) != 'object')
			return null;
		let srv = (type(obj.add) == 'string') ? trim(obj.add) : '';
		srv = replace(srv, /^\[(.*)\]$/, '$1');
		if (length(srv) == 0)
			return null;
		let port = int(obj.port || 443);
		if (port < 1 || port > 65535)
			port = 443;
		let ps = (type(obj.ps) == 'string' && length(trim(obj.ps)) > 0) ? trim(obj.ps) : (fallback_prefix + srv + ':' + port);
		let host = (type(obj.host) == 'string') ? trim(obj.host) : '';
		let sni = (type(obj.sni) == 'string' && length(trim(obj.sni)) > 0) ? trim(obj.sni) : (length(host) > 0 ? host : srv);
		let net_raw = (type(obj.net) == 'string') ? lc(trim(obj.net)) : 'tcp';
		let tr = (net_raw == 'ws' || net_raw == 'grpc' || net_raw == 'httpupgrade') ? net_raw : 'tcp';
		let sec = (obj.tls == 'tls') ? 'tls' : 'none';
		return {
			label: ps,
			type: 'vmess',
			server: srv,
			server_port: port,
			secret: (type(obj.id) == 'string') ? trim(obj.id) : '',
			ss_method: '2022-blake3-aes-128-gcm',
			sni,
			security: sec,
			flow: '',
			pbk: '',
			sid: '',
			fp: '',
			transport: tr,
			path: (type(obj.path) == 'string') ? trim(obj.path) : '',
			host,
			insecure: false,
		};
	}

	function parse_ss(raw, fallback_prefix) {
		let rest = substr(raw, 5);
		let label = '';
		let hash = index(rest, '#');
		if (hash >= 0) {
			label = c.url_decode(substr(rest, hash + 1));
			rest = substr(rest, 0, hash);
		}
		let qmark = index(rest, '?');
		if (qmark >= 0)
			rest = substr(rest, 0, qmark);
		rest = trim(rest);

		let userinfo = '';
		let hostport = '';
		let at = rindex(rest, '@');
		if (at >= 0) {
			// SIP002: ss://BASE64(method:pass)@host:port 或 ss://method:pass@host:port
			userinfo = substr(rest, 0, at);
			hostport = substr(rest, at + 1);
		} else {
			// 传统整段 Base64: ss://BASE64(method:pass@host:port)
			let dec = c.decode_base64(rest);
			if (!dec)
				return null;
			let dec_at = rindex(dec, '@');
			if (dec_at < 0)
				return null;
			userinfo = substr(dec, 0, dec_at);
			hostport = substr(dec, dec_at + 1);
		}

		// 去掉尾部路径斜杠
		let slash = index(hostport, '/');
		if (slash >= 0)
			hostport = substr(hostport, 0, slash);

		let hp = parse_host_port(hostport, 8388);
		if (!hp)
			return null;

		let method = 'aes-256-gcm';
		let password = '';
		let ui = c.url_decode(userinfo);
		let colon = index(ui, ':');
		if (colon < 0) {
			let dec_ui = c.decode_base64(ui);
			if (dec_ui && index(dec_ui, ':') > 0)
				ui = dec_ui;
			colon = index(ui, ':');
		}
		if (colon > 0) {
			method = substr(ui, 0, colon);
			password = substr(ui, colon + 1);
		} else {
			password = ui;
		}
		if (length(method) == 0 || length(password) == 0)
			return null;

		return {
			label: length(trim(label)) > 0 ? trim(label) : (fallback_prefix + hp.host + ':' + hp.port),
			type: 'shadowsocks',
			server: hp.host,
			server_port: hp.port,
			secret: password,
			ss_method: method,
			sni: '',
			security: 'none',
			flow: '',
			pbk: '',
			sid: '',
			fp: '',
			transport: 'tcp',
			path: '',
			host: '',
			insecure: false,
		};
	}

	function parse_uri_link(raw, fallback_prefix) {
		let line = trim(raw || '');
		if (length(line) == 0)
			return null;
		if (substr(line, 0, 8) == 'vmess://')
			return parse_vmess(line, fallback_prefix || '');
		if (substr(line, 0, 5) == 'ss://')
			return parse_ss(line, fallback_prefix || '');

		let otype = null;
		let rest = '';
		if (substr(line, 0, 8) == 'vless://') {
			otype = 'vless';
			rest = substr(line, 8);
		} else if (substr(line, 0, 9) == 'trojan://') {
			otype = 'trojan';
			rest = substr(line, 9);
		} else if (substr(line, 0, 12) == 'hysteria2://') {
			otype = 'hysteria2';
			rest = substr(line, 12);
		} else if (substr(line, 0, 6) == 'hy2://') {
			otype = 'hysteria2';
			rest = substr(line, 6);
		} else {
			return null;
		}

		let label = '';
		let hash = index(rest, '#');
		if (hash >= 0) {
			label = c.url_decode(substr(rest, hash + 1));
			rest = substr(rest, 0, hash);
		}
		let qs = '';
		let qmark = index(rest, '?');
		if (qmark >= 0) {
			qs = substr(rest, qmark + 1);
			rest = substr(rest, 0, qmark);
		}

		let secret = '';
		let hostport = rest;
		// 用 rindex 兼容密码内含 @ 或 : 的情况
		let at = rindex(rest, '@');
		if (at >= 0) {
			secret = c.url_decode(substr(rest, 0, at));
			hostport = substr(rest, at + 1);
		}
		let slash = index(hostport, '/');
		if (slash >= 0)
			hostport = substr(hostport, 0, slash);

		let hp = parse_host_port(hostport, 443);
		if (!hp)
			return null;

		let q = parse_query(qs);
		let pbk = q.pbk || '';
		let raw_sec = lc(trim(q.security || ''));
		let sec = '';
		if (raw_sec == 'reality' || raw_sec == 'tls' || raw_sec == 'none')
			sec = raw_sec;
		else if (length(pbk) > 0)
			sec = 'reality';
		else if (otype == 'hysteria2' || otype == 'trojan' || otype == 'vless')
			sec = 'tls';

		let raw_tr = lc(trim(q.type || ''));
		let tr = (raw_tr == 'ws' || raw_tr == 'grpc' || raw_tr == 'httpupgrade') ? raw_tr : 'tcp';
		let raw_insec = lc(trim(q.insecure || q.allowInsecure || ''));
		let insecure = (raw_insec == '1' || raw_insec == 'true');
		let sni = trim(q.sni || q.peer || hp.host);
		let path_val = trim(q.path || q.serviceName || '');
		let host_val = trim(q.host || '');

		return {
			label: length(trim(label)) > 0 ? trim(label) : ((fallback_prefix || '') + hp.host + ':' + hp.port),
			type: otype,
			server: hp.host,
			server_port: hp.port,
			secret,
			ss_method: '2022-blake3-aes-128-gcm',
			sni,
			security: sec,
			flow: trim(q.flow || ''),
			pbk,
			sid: trim(q.sid || ''),
			fp: trim(q.fp || ''),
			transport: tr,
			path: path_val,
			host: host_val,
			insecure,
		};
	}

	function parse_subscription_body(raw_body, sub_id, sub_name) {
		let text = trim(raw_body || '');
		if (length(text) == 0)
			return [];
		// 检测是否直接包含代理 URI；否则尝试整段 Base64 解码（避免 HTML/Clash YAML 含 http:// 跳过解码）
		let has_proxy_uri = match(text, /(vless|vmess|trojan|hysteria2|hy2|ss):\/\//);
		if (!has_proxy_uri) {
			let dec = c.decode_base64(text);
			if (dec && match(dec, /(vless|vmess|trojan|hysteria2|hy2|ss):\/\//))
				text = dec;
			else
				return [];
		}

		let used_ids = {};
		let nodes = [];
		let prefix = (sub_name && length(trim(sub_name)) > 0) ? (trim(sub_name) + '-') : '';
		for (let raw_line in split(text, '\n')) {
			let parsed = parse_uri_link(raw_line, prefix);
			if (!parsed)
				continue;
			parsed.id = stable_node_id(sub_id, parsed, used_ids);
			parsed.sub_id = sub_id;
			push(nodes, parsed);
		}
		return nodes;
	}

	return {
		parse_host_port,
		parse_uri_link,
		parse_subscription_body,
	};
}

return { create_parser };
