// Sight HomeProxy 原子存储层：
// 管理 config.json、nodes.json、subscriptions.json 与旧版 17 列 TSV 一次性无损迁移，全程受 flock 保护。
'use strict';

import * as fs from 'fs';

const ALLOWED_ROUTING = { gfwlist: true, global: true, bypass_cn: true, direct: true };
const ALLOWED_PROXY = { redirect_tproxy: true, tun: true };
const ALLOWED_OUTBOUND_MODE = { manual: true, urltest: true };
const ALLOWED_IPV6_DNS = { proxy_ipv4_only: true, ipv4_only: true, dual_stack: true };
const ALLOWED_TYPES = { vless: true, vmess: true, trojan: true, shadowsocks: true, hysteria2: true };
const ALLOWED_SEC = { '': true, tls: true, reality: true, none: true };
const ALLOWED_TRANS = { tcp: true, ws: true, grpc: true, httpupgrade: true };
const ALLOWED_DEV_MODE = { all: true, whitelist: true, blacklist: true };
const ALLOWED_SCHED = { off: true, daily: true, weekly: true };

function create_storage(c, paths) {
	function default_config() {
		return {
			enabled: false,
			active_node: '',
			outbound_mode: 'manual',
			routing_mode: 'bypass_cn',
			proxy_mode: 'redirect_tproxy',
			proxy_router: true,
			allow_lan: false,
			ipv6_dns_mode: 'proxy_ipv4_only',
			block_quic: true,
			outbound_type: 'vless',
			server: '',
			server_port: 443,
			uuid: '',
			ss_method: '2022-blake3-aes-128-gcm',
			sni: '',
			dns_domestic: 'https://223.5.5.5/dns-query',
			dns_remote: 'https://1.1.1.1/dns-query',
			direct_domains: '',
			proxy_domains: '',
			direct_ips: '',
			proxy_ips: '',
			device_mode: 'all',
			device_ips: '',
			sub_schedule: 'off',
			rules_schedule: 'off',
		};
	}

	function normalize_config(raw) {
		let d = default_config();
		if (type(raw) != 'object')
			return d;
		d.enabled = raw.enabled === true;
		if (type(raw.active_node) == 'string')
			d.active_node = trim(raw.active_node);
		if (type(raw.outbound_mode) == 'string' && ALLOWED_OUTBOUND_MODE[raw.outbound_mode])
			d.outbound_mode = raw.outbound_mode;
		if (type(raw.routing_mode) == 'string' && ALLOWED_ROUTING[raw.routing_mode])
			d.routing_mode = raw.routing_mode;
		if (type(raw.proxy_mode) == 'string' && ALLOWED_PROXY[raw.proxy_mode])
			d.proxy_mode = raw.proxy_mode;
		if (type(raw.proxy_router) == 'bool')
			d.proxy_router = raw.proxy_router;
		if (type(raw.allow_lan) == 'bool')
			d.allow_lan = raw.allow_lan;
		if (type(raw.ipv6_dns_mode) == 'string' && ALLOWED_IPV6_DNS[raw.ipv6_dns_mode])
			d.ipv6_dns_mode = raw.ipv6_dns_mode;
		if (type(raw.block_quic) == 'bool')
			d.block_quic = raw.block_quic;
		if (type(raw.outbound_type) == 'string' && ALLOWED_TYPES[raw.outbound_type])
			d.outbound_type = raw.outbound_type;
		if (type(raw.server) == 'string')
			d.server = trim(raw.server);
		if (type(raw.server_port) == 'int' || type(raw.server_port) == 'double') {
			let p = int(raw.server_port);
			if (p >= 1 && p <= 65535)
				d.server_port = p;
		}
		if (type(raw.uuid) == 'string')
			d.uuid = raw.uuid;
		if (type(raw.ss_method) == 'string' && length(trim(raw.ss_method)) > 0)
			d.ss_method = trim(raw.ss_method);
		if (type(raw.sni) == 'string')
			d.sni = trim(raw.sni);
		if (type(raw.dns_domestic) == 'string' && length(trim(raw.dns_domestic)) > 0)
			d.dns_domestic = trim(raw.dns_domestic);
		if (type(raw.dns_remote) == 'string' && length(trim(raw.dns_remote)) > 0)
			d.dns_remote = trim(raw.dns_remote);
		if (type(raw.direct_domains) == 'string')
			d.direct_domains = raw.direct_domains;
		if (type(raw.proxy_domains) == 'string')
			d.proxy_domains = raw.proxy_domains;
		if (type(raw.direct_ips) == 'string')
			d.direct_ips = raw.direct_ips;
		if (type(raw.proxy_ips) == 'string')
			d.proxy_ips = raw.proxy_ips;
		if (type(raw.device_mode) == 'string' && ALLOWED_DEV_MODE[raw.device_mode])
			d.device_mode = raw.device_mode;
		if (type(raw.device_ips) == 'string')
			d.device_ips = raw.device_ips;
		if (type(raw.sub_schedule) == 'string' && ALLOWED_SCHED[raw.sub_schedule])
			d.sub_schedule = raw.sub_schedule;
		if (type(raw.rules_schedule) == 'string' && ALLOWED_SCHED[raw.rules_schedule])
			d.rules_schedule = raw.rules_schedule;
		return d;
	}

	function normalize_node(raw, fallback_id) {
		if (type(raw) != 'object')
			return null;
		let server = (type(raw.server) == 'string') ? trim(raw.server) : '';
		// 去除 IPv6 字面量外层方括号，确保 sing-box server 字段合法
		server = replace(server, /^\[(.*)\]$/, '$1');
		if (length(server) == 0 || match(server, /[[:space:][:cntrl:]]/))
			return null;
		let port = int(raw.server_port || 443);
		if (port < 1 || port > 65535)
			port = 443;
		let otype = (type(raw.type) == 'string' && ALLOWED_TYPES[raw.type]) ? raw.type : 'vless';
		let sec = (type(raw.security) == 'string' && ALLOWED_SEC[lc(trim(raw.security))]) ? lc(trim(raw.security)) : '';
		let tr = (type(raw.transport) == 'string' && ALLOWED_TRANS[lc(trim(raw.transport))]) ? lc(trim(raw.transport)) : 'tcp';
		let id = (type(raw.id) == 'string' && length(trim(raw.id)) > 0) ? trim(raw.id) : fallback_id;
		let label = (type(raw.label) == 'string' && length(trim(raw.label)) > 0) ? trim(raw.label) : (server + ':' + port);
		return {
			id,
			label,
			type: otype,
			server,
			server_port: port,
			secret: (type(raw.secret) == 'string') ? raw.secret : '',
			ss_method: (type(raw.ss_method) == 'string' && length(trim(raw.ss_method)) > 0) ? trim(raw.ss_method) : '2022-blake3-aes-128-gcm',
			sni: (type(raw.sni) == 'string') ? trim(raw.sni) : '',
			security: sec,
			flow: (type(raw.flow) == 'string') ? trim(raw.flow) : '',
			pbk: (type(raw.pbk) == 'string') ? trim(raw.pbk) : '',
			sid: (type(raw.sid) == 'string') ? trim(raw.sid) : '',
			fp: (type(raw.fp) == 'string') ? trim(raw.fp) : '',
			transport: tr,
			path: (type(raw.path) == 'string') ? trim(raw.path) : '',
			host: (type(raw.host) == 'string') ? trim(raw.host) : '',
			alpn: (type(raw.alpn) == 'string') ? trim(raw.alpn) : '',
			obfs: (type(raw.obfs) == 'string') ? lc(trim(raw.obfs)) : '',
			obfs_password: (type(raw.obfs_password) == 'string') ? raw.obfs_password : '',
			insecure: raw.insecure === true,
			sub_id: (type(raw.sub_id) == 'string' && length(trim(raw.sub_id)) > 0) ? trim(raw.sub_id) : null,
		};
	}

	function strip_undefined(node) {
		let out = {};
		for (let k in keys(node)) {
			if (node[k] != null)
				out[k] = node[k];
		}
		return out;
	}

	function migrate_legacy_nodes_if_needed() {
		if (fs.stat(paths.NODES_FILE) || !fs.stat(paths.LEGACY_NODES_TSV))
			return;
		let raw = fs.readfile(paths.LEGACY_NODES_TSV) || '';
		let migrated = [];
		for (let line in split(raw, '\n')) {
			if (length(trim(line)) == 0)
				continue;
			let f = split(line, '\t');
			let n = normalize_node({
				id: f[0] || '',
				label: f[1] || '',
				type: f[2] || 'vless',
				server: f[3] || '',
				server_port: int(f[4] || 443),
				secret: f[5] || '',
				ss_method: f[6] || '2022-blake3-aes-128-gcm',
				sni: f[7] || '',
				security: f[8] || '',
				flow: f[9] || '',
				pbk: f[10] || '',
				sid: f[11] || '',
				fp: f[12] || '',
				transport: f[13] || 'tcp',
				path: f[14] || '',
				host: f[15] || '',
				insecure: f[16] == 'true',
			}, sprintf('node-mig-%d', length(migrated) + 1));
			if (n)
				push(migrated, strip_undefined(n));
		}
		if (c.write_json_atomic(paths.NODES_FILE, migrated, 0o600))
			fs.rename(paths.LEGACY_NODES_TSV, paths.LEGACY_NODES_TSV + '.migrated');
	}

	function migrate_legacy_subs_if_needed() {
		if (fs.stat(paths.SUBS_FILE) || !fs.stat(paths.LEGACY_SUBS_TSV))
			return;
		let raw = fs.readfile(paths.LEGACY_SUBS_TSV) || '';
		let migrated = [];
		for (let line in split(raw, '\n')) {
			if (length(trim(line)) == 0)
				continue;
			let f = split(line, '\t');
			let id = trim(f[0] || '');
			let name = trim(f[1] || '');
			let url = trim(f[2] || '');
			let ts = int(f[3] || 0);
			if (length(id) > 0 && c.is_safe_http_url(url))
				push(migrated, { id, name: name || id, url, updated_ts: ts });
		}
		if (c.write_json_atomic(paths.SUBS_FILE, migrated, 0o600))
			fs.rename(paths.LEGACY_SUBS_TSV, paths.LEGACY_SUBS_TSV + '.migrated');
	}

	function ensure_dirs() {
		c.mkdir_p(paths.CONF_DIR);
		c.mkdir_p(paths.RUN_DIR);
		c.mkdir_p(paths.RULESET_DIR);
	}

	function load_config() {
		return normalize_config(c.read_json_file(paths.CONF_FILE, default_config()));
	}

	function save_config(cfg) {
		ensure_dirs();
		let norm = normalize_config(cfg);
		if (!c.write_json_atomic(paths.CONF_FILE, norm, 0o600))
			c.fail_json('internal_error', 'Failed to write HomeProxy config');
		return norm;
	}

	function load_nodes() {
		migrate_legacy_nodes_if_needed();
		let arr = c.read_json_file(paths.NODES_FILE, []);
		if (type(arr) != 'array')
			return [];
		let out = [];
		for (let item in arr) {
			let n = normalize_node(item, sprintf('node-%d', length(out) + 1));
			if (n)
				push(out, strip_undefined(n));
		}
		return out;
	}

	function save_nodes(nodes) {
		ensure_dirs();
		if (!c.write_json_atomic(paths.NODES_FILE, nodes, 0o600))
			c.fail_json('internal_error', 'Failed to write HomeProxy nodes');
	}

	function load_subs() {
		migrate_legacy_subs_if_needed();
		let arr = c.read_json_file(paths.SUBS_FILE, []);
		if (type(arr) != 'array')
			return [];
		let out = [];
		for (let item in arr) {
			if (type(item) != 'object')
				continue;
			let id = (type(item.id) == 'string') ? trim(item.id) : '';
			let url = (type(item.url) == 'string') ? trim(item.url) : '';
			if (length(id) == 0 || !c.is_safe_http_url(url))
				continue;
			let name = (type(item.name) == 'string' && length(trim(item.name)) > 0) ? trim(item.name) : id;
			push(out, { id, name, url, updated_ts: int(item.updated_ts || 0) });
		}
		return out;
	}

	function save_subs(subs) {
		ensure_dirs();
		if (!c.write_json_atomic(paths.SUBS_FILE, subs, 0o600))
			c.fail_json('internal_error', 'Failed to write HomeProxy subscriptions');
	}

	return {
		ensure_dirs,
		default_config,
		normalize_config,
		normalize_node,
		strip_undefined,
		load_config,
		save_config,
		load_nodes,
		save_nodes,
		load_subs,
		save_subs,
	};
}

return { create_storage };
