// Sight HomeProxy 代理分享链接与订阅统一解析器（ucode）：
// 支持 vless / vmess / trojan / hysteria2 / hy2 / ss（含 SIP002、传统整段 Base64 与 Clash YAML）、
// IPv6 字面量 [addr]:port、URL-safe/无填充 Base64、密码含冒号、ALPN/Hysteria2 obfs 及稳定确定性订阅节点 ID。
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
		let alpn_val = '';
		if (type(obj.alpn) == 'string')
			alpn_val = trim(obj.alpn);
		else if (type(obj.alpn) == 'array')
			alpn_val = join(',', obj.alpn);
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
			fp: (type(obj.fp) == 'string') ? trim(obj.fp) : '',
			transport: tr,
			path: (type(obj.path) == 'string') ? trim(obj.path) : '',
			host,
			alpn: alpn_val,
			obfs: '',
			obfs_password: '',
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
			alpn: '',
			obfs: '',
			obfs_password: '',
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
		let alpn_val = trim(q.alpn || '');
		let obfs_val = (otype == 'hysteria2') ? lc(trim(q.obfs || '')) : '';
		let obfs_pw = (otype == 'hysteria2') ? (q['obfs-password'] || q.obfs_password || '') : '';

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
			alpn: alpn_val,
			obfs: obfs_val,
			obfs_password: obfs_pw,
			insecure,
		};
	}

	function unquote_yaml(raw) {
		let s = trim(raw || '');
		let len = length(s);
		if (len >= 2) {
			let first = substr(s, 0, 1);
			let last = substr(s, len - 1, 1);
			if ((first == '"' && last == '"') || (first == "'" && last == "'"))
				return substr(s, 1, len - 2);
		}
		// 去除未加引号值尾部的行内注释
		let hash = index(s, ' #');
		if (hash >= 0)
			s = trim(substr(s, 0, hash));
		return s;
	}

	function split_flow_items(inner) {
		let items = [];
		let cur = '';
		let depth = 0;
		let quote = null;
		let len = length(inner);
		for (let i = 0; i < len; i++) {
			let ch = substr(inner, i, 1);
			if (quote) {
				cur += ch;
				if (ch == quote && (i == 0 || substr(inner, i - 1, 1) != '\\'))
					quote = null;
				continue;
			}
			if (ch == '"' || ch == "'") {
				quote = ch;
				cur += ch;
			} else if (ch == '{' || ch == '[') {
				depth += 1;
				cur += ch;
			} else if (ch == '}' || ch == ']') {
				if (depth > 0) depth -= 1;
				cur += ch;
			} else if (ch == ',' && depth == 0) {
				push(items, trim(cur));
				cur = '';
			} else {
				cur += ch;
			}
		}
		if (length(trim(cur)) > 0)
			push(items, trim(cur));
		return items;
	}

	function parse_flow_map(raw) {
		let s = trim(raw || '');
		if (substr(s, 0, 1) == '{' && substr(s, length(s) - 1, 1) == '}')
			s = substr(s, 1, length(s) - 2);
		let out = {};
		for (let pair in split_flow_items(s)) {
			let col = index(pair, ':');
			if (col <= 0)
				continue;
			let k = unquote_yaml(substr(pair, 0, col));
			let v = trim(substr(pair, col + 1));
			if (substr(v, 0, 1) == '{' && substr(v, length(v) - 1, 1) == '}') {
				out[k] = parse_flow_map(v);
			} else if (substr(v, 0, 1) == '[' && substr(v, length(v) - 1, 1) == ']') {
				let arr = [];
				for (let elem in split_flow_items(substr(v, 1, length(v) - 2)))
					push(arr, unquote_yaml(elem));
				out[k] = arr;
			} else {
				out[k] = unquote_yaml(v);
			}
		}
		return out;
	}

	function convert_clash_proxy(m, fallback_prefix) {
		if (type(m) != 'object')
			return null;
		let raw_type = lc(trim(m.type || ''));
		let otype = null;
		if (raw_type == 'vless' || raw_type == 'vmess' || raw_type == 'trojan')
			otype = raw_type;
		else if (raw_type == 'ss' || raw_type == 'shadowsocks')
			otype = 'shadowsocks';
		else if (raw_type == 'hysteria2' || raw_type == 'hy2')
			otype = 'hysteria2';
		else
			return null;

		let srv = replace(trim(m.server || ''), /^\[(.*)\]$/, '$1');
		if (length(srv) == 0)
			return null;
		let port = int(m.port || (otype == 'shadowsocks' ? 8388 : 443));
		if (port < 1 || port > 65535)
			port = (otype == 'shadowsocks' ? 8388 : 443);

		let label = (type(m.name) == 'string' && length(trim(m.name)) > 0)
			? trim(m.name)
			: ((fallback_prefix || '') + srv + ':' + port);
		let secret = '';
		if (otype == 'vless' || otype == 'vmess')
			secret = trim(m.uuid || '');
		else
			secret = '' + (m.password || '');
		let ss_method = trim(m.cipher || '2022-blake3-aes-128-gcm');

		let reality = (type(m['reality-opts']) == 'object') ? m['reality-opts'] : {};
		let ws_opts = (type(m['ws-opts']) == 'object') ? m['ws-opts'] : {};
		let ws_headers = (type(ws_opts.headers) == 'object') ? ws_opts.headers : {};
		let grpc_opts = (type(m['grpc-opts']) == 'object') ? m['grpc-opts'] : {};

		let pbk = trim(reality['public-key'] || '');
		let sid = trim(reality['short-id'] || '');
		let tls_flag = lc('' + (m.tls || ''));
		let sec = '';
		if (otype == 'shadowsocks') {
			sec = 'none';
		} else if (otype == 'hysteria2') {
			sec = 'tls';
		} else if (length(pbk) > 0) {
			sec = 'reality';
		} else if (tls_flag == 'true' || tls_flag == '1') {
			sec = 'tls';
		} else if (tls_flag == 'false' || tls_flag == '0') {
			sec = 'none';
		} else {
			sec = (otype == 'vmess') ? 'none' : 'tls';
		}

		let net_raw = lc(trim(m.network || 'tcp'));
		let tr = (net_raw == 'ws' || net_raw == 'grpc' || net_raw == 'httpupgrade') ? net_raw : 'tcp';
		let path_val = '';
		let host_val = '';
		if (tr == 'ws' || tr == 'httpupgrade') {
			path_val = trim(ws_opts.path || '');
			host_val = trim(ws_headers.Host || ws_headers.host || '');
		} else if (tr == 'grpc') {
			path_val = trim(grpc_opts['grpc-service-name'] || '');
		}
		let alpn_val = '';
		if (type(m.alpn) == 'array')
			alpn_val = join(',', m.alpn);
		else if (type(m.alpn) == 'string')
			alpn_val = trim(m.alpn);
		let sni = trim(m.servername || m.sni || (otype == 'shadowsocks' ? '' : srv));
		let insec_raw = lc('' + (m['skip-cert-verify'] || ''));
		let insecure = (insec_raw == 'true' || insec_raw == '1');

		return {
			label,
			type: otype,
			server: srv,
			server_port: port,
			secret,
			ss_method,
			sni,
			security: sec,
			flow: trim(m.flow || ''),
			pbk,
			sid,
			fp: trim(m['client-fingerprint'] || m.fp || ''),
			transport: tr,
			path: path_val,
			host: host_val,
			alpn: alpn_val,
			obfs: (otype == 'hysteria2') ? lc(trim(m.obfs || '')) : '',
			obfs_password: (otype == 'hysteria2') ? ('' + (m['obfs-password'] || '')) : '',
			insecure,
		};
	}

	// 纯 ucode 轻量解析 Clash YAML proxies: 节点段落（同时兼容单行流式 { ... } 与缩进块式）
	function parse_clash_yaml(raw_text, fallback_prefix) {
		let nodes = [];
		let in_proxies = false;
		let cur = null;
		let sub_key = null;
		let sub_sub_key = null;
		let item_indent = -1;

		let flush_cur = () => {
			if (!cur)
				return;
			let n = convert_clash_proxy(cur, fallback_prefix);
			if (n)
				push(nodes, n);
			cur = null;
			sub_key = null;
			sub_sub_key = null;
		};

		for (let raw_line in split(raw_text, '\n')) {
			let line = replace(raw_line, /\r$/, '');
			let trimmed = trim(line);
			if (length(trimmed) == 0 || substr(trimmed, 0, 1) == '#')
				continue;

			let m_indent = match(line, /^( *)/);
			let indent = m_indent ? length(m_indent[1]) : 0;

			if (indent == 0 && substr(trimmed, 0, 1) != '-') {
				if (match(trimmed, /^proxies[[:space:]]*:/)) {
					in_proxies = true;
					continue;
				}
				if (in_proxies) {
					flush_cur();
					in_proxies = false;
				}
				continue;
			}
			if (!in_proxies)
				continue;

			// 顶层列表项：- { ... } 或 - name: ...
			if (substr(trimmed, 0, 2) == '- ' && (item_indent < 0 || indent <= item_indent)) {
				flush_cur();
				item_indent = indent;
				let rest = trim(substr(trimmed, 2));
				if (substr(rest, 0, 1) == '{') {
					let parsed_flow = parse_flow_map(rest);
					let n = convert_clash_proxy(parsed_flow, fallback_prefix);
					if (n)
						push(nodes, n);
					continue;
				}
				cur = {};
				let col = index(rest, ':');
				if (col > 0) {
					let k = unquote_yaml(substr(rest, 0, col));
					let v = trim(substr(rest, col + 1));
					cur[k] = unquote_yaml(v);
				}
				continue;
			}

			if (!cur)
				continue;

			// 列表形式子值（例如 alpn: 下方缩进 - h2）
			if (substr(trimmed, 0, 2) == '- ' && sub_key == 'alpn') {
				if (type(cur.alpn) != 'array')
					cur.alpn = [];
				push(cur.alpn, unquote_yaml(substr(trimmed, 2)));
				continue;
			}

			let col = index(trimmed, ':');
			if (col <= 0)
				continue;
			let k = unquote_yaml(substr(trimmed, 0, col));
			let v = trim(substr(trimmed, col + 1));

			if (indent <= item_indent + 2) {
				sub_key = null;
				sub_sub_key = null;
				if (length(v) == 0) {
					if (k == 'alpn') {
						cur.alpn = [];
						sub_key = 'alpn';
					} else {
						cur[k] = {};
						sub_key = k;
					}
				} else if (substr(v, 0, 1) == '{' && substr(v, length(v) - 1, 1) == '}') {
					cur[k] = parse_flow_map(v);
				} else if (substr(v, 0, 1) == '[' && substr(v, length(v) - 1, 1) == ']') {
					let arr = [];
					for (let elem in split_flow_items(substr(v, 1, length(v) - 2)))
						push(arr, unquote_yaml(elem));
					cur[k] = arr;
				} else {
					cur[k] = unquote_yaml(v);
				}
			} else if (sub_key && type(cur[sub_key]) == 'object') {
				if (indent <= item_indent + 4) {
					sub_sub_key = null;
					if (length(v) == 0) {
						cur[sub_key][k] = {};
						sub_sub_key = k;
					} else if (substr(v, 0, 1) == '{' && substr(v, length(v) - 1, 1) == '}') {
						cur[sub_key][k] = parse_flow_map(v);
					} else {
						cur[sub_key][k] = unquote_yaml(v);
					}
				} else if (sub_sub_key && type(cur[sub_key][sub_sub_key]) == 'object') {
					cur[sub_key][sub_sub_key][k] = unquote_yaml(v);
				}
			}
		}
		flush_cur();
		return nodes;
	}

	function parse_links_batch(raw_body, fallback_prefix) {
		let text = trim(raw_body || '');
		if (length(text) == 0)
			return [];
		let prefix = (fallback_prefix && length(trim(fallback_prefix)) > 0) ? (trim(fallback_prefix) + '-') : '';

		let has_proxy_uri = match(text, /(vless|vmess|trojan|hysteria2|hy2|ss):\/\//);
		if (!has_proxy_uri) {
			if (match(text, /(^|\n)proxies[[:space:]]*:/))
				return parse_clash_yaml(text, prefix);
			let dec = c.decode_base64(text);
			if (dec && match(dec, /(vless|vmess|trojan|hysteria2|hy2|ss):\/\//)) {
				text = dec;
			} else if (dec && match(dec, /(^|\n)proxies[[:space:]]*:/)) {
				return parse_clash_yaml(dec, prefix);
			} else {
				return [];
			}
		}

		let nodes = [];
		for (let raw_line in split(text, '\n')) {
			let parsed = parse_uri_link(raw_line, prefix);
			if (parsed)
				push(nodes, parsed);
		}
		return nodes;
	}

	function parse_subscription_body(raw_body, sub_id, sub_name) {
		let parsed_list = parse_links_batch(raw_body, sub_name);
		let used_ids = {};
		let nodes = [];
		for (let parsed in parsed_list) {
			parsed.id = stable_node_id(sub_id, parsed, used_ids);
			parsed.sub_id = sub_id;
			push(nodes, parsed);
		}
		return nodes;
	}

	return {
		parse_host_port,
		parse_uri_link,
		parse_clash_yaml,
		parse_links_batch,
		parse_subscription_body,
	};
}

return { create_parser };
