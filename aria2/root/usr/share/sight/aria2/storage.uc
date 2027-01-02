// Sight Aria2 配置持久化、默认值归一、随机 RPC 密钥生成与 Tracker 文件读写。
'use strict';

import * as fs from 'fs';

const SECRET_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
const VALID_ALLOC = { 'none': true, 'trunc': true, 'prealloc': true, 'falloc': true };
const VALID_TRACKER_SOURCES = {
	'xiu2-best': true,
	'xiu2-all': true,
	'ngosang-best': true,
	'custom': true,
};
const VALID_SCHEDULES = { 'off': true, 'daily': true, 'weekly': true };
const VALID_PROXY_MODES = { 'system': true, 'custom': true };

function clamp_int(val, min_v, max_v, fallback) {
	if (val == null || val === '')
		return fallback;
	let n = int(val);
	if (n < min_v)
		return min_v;
	if (n > max_v)
		return max_v;
	return n;
}

function generate_secret(len) {
	let target = len || 24;
	let alpha_len = length(SECRET_ALPHABET);
	let out = '';
	let fh = fs.open('/dev/urandom', 'r');
	if (fh) {
		let bytes = fh.read(target * 2);
		fh.close();
		if (bytes && length(bytes) > 0) {
			for (let i = 0; i < length(bytes) && length(out) < target; i++) {
				let b = ord(bytes, i);
				out += substr(SECRET_ALPHABET, b % alpha_len, 1);
			}
		}
	}
	while (length(out) < target) {
		let c = clock(true);
		let seed = (type(c) == 'array' && length(c) >= 2) ? (c[0] ^ c[1] ^ length(out)) : (time() + length(out) * 31);
		if (seed < 0)
			seed = -seed;
		out += substr(SECRET_ALPHABET, seed % alpha_len, 1);
	}
	return out;
}

function detect_default_download_dir() {
	let override = getenv('SIGHT_ARIA2_DEFAULT_DIR');
	if (override && length(trim(override)) > 0)
		return trim(override);
	let mnt_entries = fs.lsdir('/mnt');
	if (type(mnt_entries) == 'array' && length(mnt_entries) > 0) {
		for (let name in sort(mnt_entries)) {
			if (!name || substr(name, 0, 1) == '.')
				continue;
			let full = '/mnt/' + name;
			let st = fs.stat(full);
			if (st && st.type == 'directory' && fs.access(full, 'w') === true)
				return full + '/Downloads';
		}
	}
	return '/tmp/aria2-downloads';
}

function normalize_speed_limit(raw) {
	if (type(raw) != 'string')
		return '';
	let s = trim(raw);
	if (length(s) == 0 || s == '0')
		return '';
	if (!match(s, /^[0-9]+[KkMm]?$/))
		return null;
	return s;
}

function normalize_seed_ratio(raw) {
	if (raw == null || raw === '')
		return '0.1';
	let s = trim('' + raw);
	if (!match(s, /^[0-9]+(\.[0-9]{1,2})?$/))
		return null;
	return s;
}

function normalize_download_dir(raw) {
	if (type(raw) != 'string')
		return null;
	let s = trim(raw);
	if (length(s) == 0 || length(s) > 512)
		return null;
	if (substr(s, 0, 1) != '/' || match(s, /[[:cntrl:]]/))
		return null;
	if (s == '/' || index(s, '/..') >= 0 || index(s, '../') >= 0)
		return null;
	while (length(s) > 1 && substr(s, length(s) - 1, 1) == '/')
		s = substr(s, 0, length(s) - 1);
	return s;
}

function normalize_proxy_url(raw) {
	if (type(raw) != 'string')
		return '';
	let s = trim(raw);
	if (length(s) == 0)
		return '';
	if (length(s) > 512 || match(s, /[[:space:][:cntrl:]"'\\]/))
		return null;
	if (!match(s, /^https?:\/\/[^\/]+/))
		return null;
	return s;
}

function create_storage(c, paths) {
	function default_config() {
		return {
			enabled: false,
			download_dir: detect_default_download_dir(),
			rpc_port: 6800,
			rpc_allow_lan: true,
			rpc_secret: generate_secret(24),
			max_concurrent_downloads: 5,
			max_connection_per_server: 16,
			split: 16,
			min_split_size_mb: 4,
			max_overall_download_limit: '',
			max_overall_upload_limit: '',
			disk_cache_mb: 32,
			file_allocation: 'none',
			continue_download: true,
			user_agent: 'Mozilla/5.0 (compatible; Aria2)',
			bt_port: 6881,
			dht_port: 6881,
			enable_dht: true,
			bt_force_encryption: false,
			seed_ratio: '0.1',
			seed_time: 0,
			tracker_source: 'xiu2-best',
			tracker_custom_urls: '',
			tracker_schedule: 'daily',
			proxy_mode: 'system',
			proxy_url: '',
		};
	}

	function normalize_config(raw, fallback_secret) {
		let d = default_config();
		let obj = (type(raw) == 'object') ? raw : {};
		let dir = normalize_download_dir(obj.download_dir) || d.download_dir;
		let dl_limit = normalize_speed_limit(obj.max_overall_download_limit);
		let ul_limit = normalize_speed_limit(obj.max_overall_upload_limit);
		let seed_ratio = normalize_seed_ratio(obj.seed_ratio);
		let proxy_url = normalize_proxy_url(obj.proxy_url);
		let secret = (type(obj.rpc_secret) == 'string' && length(trim(obj.rpc_secret)) >= 6 && !match(obj.rpc_secret, /[[:space:][:cntrl:]]/))
			? trim(obj.rpc_secret)
			: (fallback_secret || d.rpc_secret);
		let ua = (type(obj.user_agent) == 'string' && !match(obj.user_agent, /[[:cntrl:]]/))
			? trim(obj.user_agent)
			: d.user_agent;
		let custom_urls = (type(obj.tracker_custom_urls) == 'string') ? trim(obj.tracker_custom_urls) : '';

		return {
			enabled: obj.enabled === true,
			download_dir: dir,
			rpc_port: clamp_int(obj.rpc_port, 1024, 65535, d.rpc_port),
			rpc_allow_lan: obj.rpc_allow_lan !== false,
			rpc_secret: secret,
			max_concurrent_downloads: clamp_int(obj.max_concurrent_downloads, 1, 32, d.max_concurrent_downloads),
			max_connection_per_server: clamp_int(obj.max_connection_per_server, 1, 16, d.max_connection_per_server),
			split: clamp_int(obj.split, 1, 64, d.split),
			min_split_size_mb: clamp_int(obj.min_split_size_mb, 1, 64, d.min_split_size_mb),
			max_overall_download_limit: dl_limit != null ? dl_limit : '',
			max_overall_upload_limit: ul_limit != null ? ul_limit : '',
			disk_cache_mb: clamp_int(obj.disk_cache_mb, 0, 256, d.disk_cache_mb),
			file_allocation: VALID_ALLOC[obj.file_allocation] ? obj.file_allocation : d.file_allocation,
			continue_download: obj.continue_download !== false,
			user_agent: length(ua) > 0 ? ua : d.user_agent,
			bt_port: clamp_int(obj.bt_port, 1024, 65535, d.bt_port),
			dht_port: clamp_int(obj.dht_port, 1024, 65535, d.dht_port),
			enable_dht: obj.enable_dht !== false,
			bt_force_encryption: obj.bt_force_encryption === true,
			seed_ratio: seed_ratio != null ? seed_ratio : d.seed_ratio,
			seed_time: clamp_int(obj.seed_time, 0, 10080, d.seed_time),
			tracker_source: VALID_TRACKER_SOURCES[obj.tracker_source] ? obj.tracker_source : d.tracker_source,
			tracker_custom_urls: custom_urls,
			tracker_schedule: VALID_SCHEDULES[obj.tracker_schedule] ? obj.tracker_schedule : d.tracker_schedule,
			proxy_mode: VALID_PROXY_MODES[obj.proxy_mode] ? obj.proxy_mode : d.proxy_mode,
			proxy_url: proxy_url != null ? proxy_url : '',
		};
	}

	function load_config() {
		let raw = c.read_json_file(paths.CONF_FILE, null);
		if (raw != null && type(raw) == 'object')
			return normalize_config(raw, null);
		// 首次读取自动落盘，固定自动生成的 rpc_secret，避免每次刷新随机变动
		let cfg = default_config();
		c.write_json_atomic(paths.CONF_FILE, cfg, 0o600);
		return cfg;
	}

	function save_config(cfg) {
		let normalized = normalize_config(cfg, cfg?.rpc_secret);
		if (!c.write_json_atomic(paths.CONF_FILE, normalized, 0o600))
			c.fail_json('internal_error', 'Failed to write config.json');
		return normalized;
	}

	function load_trackers() {
		let raw = fs.readfile(paths.TRACKERS_FILE);
		if (!raw)
			return [];
		let out = [];
		for (let line in split(raw, '\n')) {
			let s = trim(line);
			if (length(s) > 0 && match(s, /^(udp|https?|wss?):\/\/[^[:space:],]+$/))
				push(out, s);
		}
		return out;
	}

	function save_trackers(list) {
		let content = length(list) > 0 ? (join('\n', list) + '\n') : '';
		return c.write_file_atomic(paths.TRACKERS_FILE, content, 0o644);
	}

	function trackers_mtime() {
		let st = fs.stat(paths.TRACKERS_FILE);
		return st ? int(st.mtime || 0) : 0;
	}

	return {
		generate_secret,
		normalize_speed_limit,
		normalize_seed_ratio,
		normalize_download_dir,
		normalize_proxy_url,
		default_config,
		normalize_config,
		load_config,
		save_config,
		load_trackers,
		save_trackers,
		trackers_mtime,
	};
}

return {
	create_storage,
};
