// Sight Aria2 运行时编排层：
// 负责服务启停、热重载参数、批量任务读取与控制、带安全校验的文件清理、BT Tracker 流式更新与日志查询。
'use strict';

import * as fs from 'fs';

const MAX_TORRENT_B64_LEN = 6 * 1024 * 1024;
const MAX_TRACKER_BYTES = 2 * 1024 * 1024;
const MAX_TRACKERS = 200;
const LOCAL_FALLBACK_PROXY = 'http://127.0.0.1:7890';

const PRESET_TRACKERS = {
	'xiu2-best': {
		label: 'XIU2 Best Trackers',
		env: 'SIGHT_ARIA2_TRACKERS_XIU2_BEST',
		urls: [
			'https://cf.trackerslist.com/best.txt',
			'https://testingcf.jsdelivr.net/gh/XIU2/TrackersListCollection@master/best.txt',
			'https://fastly.jsdelivr.net/gh/XIU2/TrackersListCollection@master/best.txt',
			'https://raw.githubusercontent.com/XIU2/TrackersListCollection/master/best.txt',
		],
	},
	'xiu2-all': {
		label: 'XIU2 All Trackers',
		env: 'SIGHT_ARIA2_TRACKERS_XIU2_ALL',
		urls: [
			'https://cf.trackerslist.com/all.txt',
			'https://testingcf.jsdelivr.net/gh/XIU2/TrackersListCollection@master/all.txt',
			'https://fastly.jsdelivr.net/gh/XIU2/TrackersListCollection@master/all.txt',
			'https://raw.githubusercontent.com/XIU2/TrackersListCollection/master/all.txt',
		],
	},
	'ngosang-best': {
		label: 'ngosang Best Trackers',
		env: 'SIGHT_ARIA2_TRACKERS_NGOSANG_BEST',
		urls: [
			'https://testingcf.jsdelivr.net/gh/ngosang/trackerslist@master/trackers_best.txt',
			'https://fastly.jsdelivr.net/gh/ngosang/trackerslist@master/trackers_best.txt',
			'https://raw.githubusercontent.com/ngosang/trackerslist/master/trackers_best.txt',
		],
	},
};

function to_int(v) {
	if (v == null || v === '')
		return 0;
	return int(v);
}

function basename_of(p) {
	if (type(p) != 'string' || length(p) == 0)
		return '';
	let s = p;
	while (length(s) > 1 && substr(s, length(s) - 1, 1) == '/')
		s = substr(s, 0, length(s) - 1);
	let slash = rindex(s, '/');
	return slash >= 0 ? substr(s, slash + 1) : s;
}

function first_uri_of(task) {
	let files = task?.files;
	if (type(files) == 'array' && length(files) > 0) {
		let uris = files[0]?.uris;
		if (type(uris) == 'array' && length(uris) > 0 && type(uris[0]?.uri) == 'string')
			return uris[0].uri;
	}
	if (type(task?.infoHash) == 'string' && length(task.infoHash) > 0)
		return 'magnet:?xt=urn:btih:' + task.infoHash;
	return '';
}

function derive_task_name(task) {
	let bt_name = task?.bittorrent?.info?.name;
	if (type(bt_name) == 'string' && length(trim(bt_name)) > 0)
		return trim(bt_name);
	let files = task?.files;
	if (type(files) == 'array' && length(files) > 0) {
		let fpath = files[0]?.path;
		if (type(fpath) == 'string' && length(fpath) > 0) {
			let b = basename_of(fpath);
			if (length(b) > 0)
				return b;
		}
		let uri = first_uri_of(task);
		if (length(uri) > 0) {
			if (substr(uri, 0, 7) == 'magnet:') {
				let dn = match(uri, /[?&]dn=([^&]+)/);
				if (dn)
					return c_url_name(dn[1]);
			}
			let stripped = replace(uri, /[?#].*$/, '');
			let b = basename_of(stripped);
			if (length(b) > 0 && !match(b, /^https?:$/))
				return b;
			return uri;
		}
	}
	return task?.gid || 'unknown';
}

function c_url_name(raw) {
	let s = replace(raw, /\+/g, ' ');
	return replace(s, /%([0-9a-fA-F]{2})/g, (m, hex) => hexdec(hex));
}

function summarize_task(task) {
	let files = (type(task?.files) == 'array') ? task.files : [];
	let is_bt = !!(task?.bittorrent || (type(task?.infoHash) == 'string' && length(task.infoHash) > 0));
	let followed = (type(task?.followedBy) == 'array' && length(task.followedBy) > 0) ? task.followedBy[0] : '';
	return {
		gid: '' + (task?.gid || ''),
		name: derive_task_name(task),
		status: '' + (task?.status || 'error'),
		total_length: to_int(task?.totalLength),
		completed_length: to_int(task?.completedLength),
		upload_length: to_int(task?.uploadLength),
		download_speed: to_int(task?.downloadSpeed),
		upload_speed: to_int(task?.uploadSpeed),
		connections: to_int(task?.connections),
		num_seeders: to_int(task?.numSeeders),
		dir: '' + (task?.dir || ''),
		error_code: '' + (task?.errorCode || ''),
		error_message: '' + (task?.errorMessage || ''),
		is_bt,
		info_hash: '' + (task?.infoHash || ''),
		uri: first_uri_of(task),
		files_count: length(files),
		followed_by: followed,
	};
}

function is_safe_download_uri(raw) {
	if (type(raw) != 'string')
		return false;
	let s = trim(raw);
	if (length(s) == 0 || length(s) > 4096 || match(s, /[[:cntrl:]]/))
		return false;
	if (match(s, /^magnet:\?[^\s]+$/i))
		return true;
	return !!match(s, /^(https?|ftp):\/\/[^\/"'<>\\[:space:]]+/i);
}

function is_path_inside(file_path, base_dir) {
	if (type(file_path) != 'string' || type(base_dir) != 'string')
		return false;
	if (length(file_path) == 0 || length(base_dir) < 2)
		return false;
	if (index(file_path, '/..') >= 0 || index(file_path, '../') >= 0)
		return false;
	let b = base_dir;
	while (length(b) > 1 && substr(b, length(b) - 1, 1) == '/')
		b = substr(b, 0, length(b) - 1);
	let prefix = b + '/';
	return length(file_path) > length(prefix) && substr(file_path, 0, length(prefix)) == prefix;
}

function create_runtime(c, paths, storage, rpc, renderer) {
	function resolve_aria2_bin() {
		if (paths.ARIA2_BIN && length(paths.ARIA2_BIN) > 0)
			return c.is_executable(paths.ARIA2_BIN) ? paths.ARIA2_BIN : null;
		if (c.is_executable('/usr/libexec/sight/aria2c'))
			return '/usr/libexec/sight/aria2c';
		return c.find_bin('aria2c');
	}

	function get_aria2_pid() {
		if (paths.MOCK_MODE)
			return fs.stat(paths.RUN_DIR + '/mock.running') != null ? 2468 : 0;
		let r = c.exec_capture(['pidof', 'aria2c'], { quiet_stderr: true });
		if (r.code != 0)
			return 0;
		let first = split(trim(r.stdout), /[[:space:]]+/)[0];
		return (first && match(first, /^[0-9]+$/)) ? int(first) : 0;
	}

	function is_running() {
		return get_aria2_pid() > 0;
	}

	function get_proc_metrics(pid) {
		if (pid <= 0)
			return { rss_bytes: 0, uptime_secs: 0 };
		if (paths.MOCK_MODE)
			return { rss_bytes: 8388608, uptime_secs: 1840 };
		let rss_bytes = 0;
		let st = fs.readfile('/proc/' + pid + '/status');
		if (st) {
			let m = match(st, /VmRSS:[[:space:]]*([0-9]+)[[:space:]]*kB/);
			if (m)
				rss_bytes = int(m[1]) * 1024;
		}
		let uptime_secs = 0;
		let up_raw = fs.readfile('/proc/uptime');
		let pstat = fs.readfile('/proc/' + pid + '/stat');
		if (up_raw && pstat) {
			let sys_up = int(split(trim(up_raw), ' ')[0] || 0);
			let rp = rindex(pstat, ')');
			if (rp > 0) {
				let fields = split(trim(substr(pstat, rp + 1)), /[[:space:]]+/);
				if (length(fields) > 19) {
					let start_sec = int(int(fields[19]) / 100);
					if (sys_up >= start_sec)
						uptime_secs = sys_up - start_sec;
				}
			}
		}
		return { rss_bytes, uptime_secs };
	}

	function get_aria2_version() {
		if (paths.MOCK_MODE)
			return '1.37.0-mock';
		let bin = resolve_aria2_bin();
		if (!bin)
			return '';
		let r = c.exec_capture([bin, '--version'], { quiet_stderr: true });
		if (r.code != 0)
			return '';
		let m = match(r.stdout, /aria2 version ([0-9.a-zA-Z_-]+)/);
		return m ? m[1] : '';
	}

	function probe_download_dir(dir) {
		let st = fs.stat(dir);
		let exists = !!(st && st.type == 'directory');
		let probe_target = dir;
		if (!exists) {
			let p = fs.dirname(dir);
			while (p && p != '/' && !fs.stat(p))
				p = fs.dirname(p);
			probe_target = (p && fs.stat(p)) ? p : '/';
		}
		let writable = exists
			? (fs.access(dir, 'w') === true)
			: (fs.access(probe_target, 'w') === true);
		let total_bytes = 0;
		let free_bytes = 0;
		let on_flash = false;
		let df = c.exec_capture(['df', '-P', '-k', probe_target], { quiet_stderr: true });
		if (df.code == 0) {
			let lines = split(trim(df.stdout), '\n');
			if (length(lines) >= 2) {
				let cols = split(trim(lines[length(lines) - 1]), /[[:space:]]+/);
				if (length(cols) >= 6) {
					total_bytes = to_int(cols[1]) * 1024;
					free_bytes = to_int(cols[3]) * 1024;
					let mount_pt = cols[5];
					if (mount_pt == '/' || mount_pt == '/overlay' || mount_pt == '/tmp' || mount_pt == '/var')
						on_flash = true;
				}
			}
		}
		if (total_bytes > 0 && total_bytes < (512 * 1024 * 1024))
			on_flash = true;
		return { exists, writable, on_flash, total_bytes, free_bytes };
	}

	function is_homeproxy_running() {
		if (paths.MOCK_MODE)
			return false;
		let hp = c.read_json_file(paths.HOMEPROXY_CONF, null);
		if (!hp || hp.enabled !== true)
			return false;
		let r = c.exec_capture(['pidof', 'sing-box'], { quiet_stderr: true });
		return r.code == 0 && length(trim(r.stdout)) > 0;
	}

	function sync_tracker_cron(sched) {
		let line = null;
		if (sched == 'daily')
			line = '20 4 * * * /usr/libexec/sight/aria2 update-trackers >/dev/null 2>&1';
		else if (sched == 'weekly')
			line = '20 4 * * 0 /usr/libexec/sight/aria2 update-trackers >/dev/null 2>&1';
		c.sync_cron_entry(paths.CRON_FILE, 'sight-aria2-trackers', line, !paths.MOCK_MODE);
	}

	function apply_service_state(want_enabled, cfg) {
		if (paths.MOCK_MODE) {
			if (want_enabled)
				c.write_file_atomic(paths.RUN_DIR + '/mock.running', '1\n');
			else
				c.safe_unlink(paths.RUN_DIR + '/mock.running');
			return { ok: true };
		}
		if (!c.is_executable(paths.INIT_SCRIPT))
			return { ok: true };
		if (!want_enabled) {
			c.exec_capture([paths.INIT_SCRIPT, 'stop'], { quiet_stderr: true });
			return { ok: true };
		}
		c.mkdir_p(cfg.download_dir);
		let res = c.exec_capture(['env', 'SIGHT_ARIA2_SKIP_RENDER=1', paths.INIT_SCRIPT, 'restart'], { merge_stderr: true });
		if (res.code != 0) {
			c.exec_capture([paths.INIT_SCRIPT, 'stop'], { quiet_stderr: true });
			return { ok: false, message: trim(res.stdout) || 'Failed to start aria2 service' };
		}
		for (let i = 0; i < 8; i++) {
			if (is_running()) {
				let ping = rpc.call(cfg, 'aria2.getVersion', [], 2);
				if (ping.ok)
					return { ok: true };
			}
			sleep(250);
		}
		if (is_running())
			return { ok: true };
		return { ok: false, message: 'aria2c failed to stay running after start' };
	}

	function build_hot_options(cfg, trackers) {
		let opts = {
			'dir': cfg.download_dir,
			'max-concurrent-downloads': '' + cfg.max_concurrent_downloads,
			'max-overall-download-limit': cfg.max_overall_download_limit || '0',
			'max-overall-upload-limit': cfg.max_overall_upload_limit || '0',
			'bt-tracker': (type(trackers) == 'array') ? join(',', trackers) : '',
			'all-proxy': (cfg.proxy_mode == 'custom' && cfg.proxy_url) ? cfg.proxy_url : '',
			'user-agent': cfg.user_agent,
		};
		return opts;
	}

	function needs_restart(prev, next) {
		return prev.rpc_port != next.rpc_port
			|| prev.rpc_allow_lan != next.rpc_allow_lan
			|| prev.rpc_secret != next.rpc_secret
			|| prev.max_connection_per_server != next.max_connection_per_server
			|| prev.split != next.split
			|| prev.min_split_size_mb != next.min_split_size_mb
			|| prev.disk_cache_mb != next.disk_cache_mb
			|| prev.file_allocation != next.file_allocation
			|| prev.continue_download != next.continue_download
			|| prev.bt_port != next.bt_port
			|| prev.dht_port != next.dht_port
			|| prev.enable_dht != next.enable_dht
			|| prev.bt_force_encryption != next.bt_force_encryption
			|| prev.seed_ratio != next.seed_ratio
			|| prev.seed_time != next.seed_time;
	}

	function cmd_status() {
		let cfg = storage.load_config();
		let bin = resolve_aria2_bin();
		let pid = get_aria2_pid();
		let metrics = get_proc_metrics(pid);
		let dir_info = probe_download_dir(cfg.download_dir);
		let trackers = storage.load_trackers();

		let rpc_reachable = false;
		let download_speed = 0;
		let upload_speed = 0;
		let num_active = 0;
		let num_waiting = 0;
		let num_stopped = 0;
		let rpc_version = '';

		if (pid > 0 || (paths.RPC_URL_OVERRIDE && length(paths.RPC_URL_OVERRIDE) > 0)) {
			let res = rpc.multicall(cfg, [
				{ method: 'aria2.getGlobalStat', params: [] },
				{ method: 'aria2.getVersion', params: [] },
			], 3);
			if (res.ok && type(res.result) == 'array' && length(res.result) >= 1) {
				let stat_wrap = res.result[0];
				if (type(stat_wrap) == 'array' && type(stat_wrap[0]) == 'object') {
					let st = stat_wrap[0];
					rpc_reachable = true;
					download_speed = to_int(st.downloadSpeed);
					upload_speed = to_int(st.uploadSpeed);
					num_active = to_int(st.numActive);
					num_waiting = to_int(st.numWaiting);
					num_stopped = to_int(st.numStoppedTotal || st.numStopped);
				}
				let ver_wrap = res.result[1];
				if (type(ver_wrap) == 'array' && type(ver_wrap[0]) == 'object' && ver_wrap[0].version)
					rpc_version = '' + ver_wrap[0].version;
			}
		}

		return {
			running: pid > 0,
			enabled: cfg.enabled,
			pid,
			uptime_secs: metrics.uptime_secs,
			rss_bytes: metrics.rss_bytes,
			binary_found: paths.MOCK_MODE ? true : (bin != null),
			version: length(rpc_version) > 0 ? rpc_version : get_aria2_version(),
			rpc_reachable,
			rpc_port: cfg.rpc_port,
			rpc_allow_lan: cfg.rpc_allow_lan,
			download_dir: cfg.download_dir,
			download_dir_exists: dir_info.exists,
			download_dir_writable: dir_info.writable,
			download_dir_on_flash: dir_info.on_flash,
			free_bytes: dir_info.free_bytes,
			total_bytes: dir_info.total_bytes,
			download_speed,
			upload_speed,
			num_active,
			num_waiting,
			num_stopped,
			trackers_count: length(trackers),
			trackers_updated_ts: storage.trackers_mtime(),
		};
	}

	function cmd_get_config() {
		return storage.load_config();
	}

	function cmd_save_config(body) {
		let state = c.with_lock(paths.LOCK_FILE, () => {
			let prev = storage.load_config();
			let merged = {};
			for (let k in keys(prev))
				merged[k] = prev[k];
			for (let k in keys(body))
				merged[k] = body[k];

			if (body.download_dir != null && !storage.normalize_download_dir(body.download_dir))
				c.fail_json('invalid_input', 'Download directory must be a valid absolute path');
			if (body.max_overall_download_limit != null && storage.normalize_speed_limit(body.max_overall_download_limit) == null)
				c.fail_json('invalid_input', 'Invalid download speed limit format (e.g. 10M or 500K)');
			if (body.max_overall_upload_limit != null && storage.normalize_speed_limit(body.max_overall_upload_limit) == null)
				c.fail_json('invalid_input', 'Invalid upload speed limit format (e.g. 2M or 500K)');
			if (body.seed_ratio != null && storage.normalize_seed_ratio(body.seed_ratio) == null)
				c.fail_json('invalid_input', 'Invalid seed ratio');
			if (merged.proxy_mode == 'custom') {
				let pu = storage.normalize_proxy_url(merged.proxy_url);
				if (!pu || length(pu) == 0)
					c.fail_json('invalid_input', 'Custom proxy requires a valid http:// or https:// URL');
			}
			if (body.rpc_secret != null) {
				if (type(body.rpc_secret) != 'string' || length(trim(body.rpc_secret)) < 6 || match(body.rpc_secret, /[[:space:][:cntrl:]]/))
					c.fail_json('invalid_input', 'RPC secret must be at least 6 non-whitespace characters');
			}

			let saved = storage.save_config(merged);
			c.mkdir_p(saved.download_dir);
			let rr = renderer.render_and_write(saved);
			if (!rr.ok)
				c.fail_json('internal_error', rr.message);
			sync_tracker_cron(saved.tracker_schedule);
			return { prev, saved, restart_needed: needs_restart(prev, saved) };
		});

		let reloaded = 'none';
		if (is_running() && state.saved.enabled) {
			if (state.restart_needed) {
				let svc = apply_service_state(true, state.saved);
				if (!svc.ok)
					c.fail_json('bad_gateway', svc.message);
				reloaded = 'restart';
			} else if (!paths.MOCK_MODE || length(paths.RPC_URL_OVERRIDE) > 0) {
				let trackers = storage.load_trackers();
				let hot = rpc.call(state.saved, 'aria2.changeGlobalOption', [build_hot_options(state.saved, trackers)], 4);
				reloaded = hot.ok ? 'hot' : 'pending';
			}
		}
		return { ok: true, reloaded };
	}

	function cmd_regenerate_secret() {
		let cfg = c.with_lock(paths.LOCK_FILE, () => {
			let cur = storage.load_config();
			cur.rpc_secret = storage.generate_secret(24);
			let saved = storage.save_config(cur);
			let rr = renderer.render_and_write(saved);
			if (!rr.ok)
				c.fail_json('internal_error', rr.message);
			return saved;
		});
		if (is_running() && cfg.enabled) {
			let svc = apply_service_state(true, cfg);
			if (!svc.ok)
				c.fail_json('bad_gateway', svc.message);
		}
		return { ok: true, rpc_secret: cfg.rpc_secret };
	}

	function cmd_render() {
		return c.with_lock(paths.LOCK_FILE, () => {
			let cfg = storage.load_config();
			c.mkdir_p(cfg.download_dir);
			let rr = renderer.render_and_write(cfg);
			if (!rr.ok)
				c.fail_json('internal_error', rr.message);
			return { ok: true, conf_path: rr.conf_path };
		});
	}

	function cmd_service(body) {
		let op = (type(body.op) == 'string') ? body.op : '';
		if (op != 'start' && op != 'stop' && op != 'restart')
			c.fail_json('invalid_input', 'op must be start, stop, or restart');
		let want_enabled = (op != 'stop');

		let cfg = c.with_lock(paths.LOCK_FILE, () => {
			let cur = storage.load_config();
			if (want_enabled && !paths.MOCK_MODE && !resolve_aria2_bin())
				c.fail_json('not_found', 'aria2c binary not found');
			cur.enabled = want_enabled;
			let saved = storage.save_config(cur);
			if (want_enabled) {
				c.mkdir_p(saved.download_dir);
				let rr = renderer.render_and_write(saved);
				if (!rr.ok) {
					saved.enabled = false;
					storage.save_config(saved);
					c.fail_json('internal_error', rr.message);
				}
			}
			sync_tracker_cron(saved.tracker_schedule);
			return saved;
		});

		let svc = apply_service_state(want_enabled, cfg);
		if (!svc.ok) {
			c.with_lock(paths.LOCK_FILE, () => {
				let cur = storage.load_config();
				cur.enabled = false;
				storage.save_config(cur);
			});
			c.fail_json('bad_gateway', svc.message);
		}
		return { ok: true, op };
	}

	function cmd_tasks() {
		let cfg = storage.load_config();
		if (!is_running() && length(paths.RPC_URL_OVERRIDE) == 0) {
			return {
				running: false,
				global: {
					download_speed: 0,
					upload_speed: 0,
					num_active: 0,
					num_waiting: 0,
					num_stopped: 0,
				},
				active: [],
				waiting: [],
				stopped: [],
			};
		}
		let keys_list = [
			'gid', 'status', 'totalLength', 'completedLength', 'uploadLength',
			'downloadSpeed', 'uploadSpeed', 'connections', 'numSeeders',
			'dir', 'errorCode', 'errorMessage', 'files', 'bittorrent',
			'infoHash', 'followedBy',
		];
		let res = rpc.multicall(cfg, [
			{ method: 'aria2.getGlobalStat', params: [] },
			{ method: 'aria2.tellActive', params: [keys_list] },
			{ method: 'aria2.tellWaiting', params: [0, 200, keys_list] },
			{ method: 'aria2.tellStopped', params: [0, 200, keys_list] },
		], 5);
		if (!res.ok)
			c.fail_json('bad_gateway', res.error || 'Failed to query Aria2 tasks');
		let arr = (type(res.result) == 'array') ? res.result : [];
		let stat = (type(arr[0]) == 'array' && type(arr[0][0]) == 'object') ? arr[0][0] : {};
		let active_raw = (type(arr[1]) == 'array' && type(arr[1][0]) == 'array') ? arr[1][0] : [];
		let waiting_raw = (type(arr[2]) == 'array' && type(arr[2][0]) == 'array') ? arr[2][0] : [];
		let stopped_raw = (type(arr[3]) == 'array' && type(arr[3][0]) == 'array') ? arr[3][0] : [];

		let map_list = (list) => {
			let out = [];
			for (let item in list)
				push(out, summarize_task(item));
			return out;
		};
		return {
			running: true,
			global: {
				download_speed: to_int(stat.downloadSpeed),
				upload_speed: to_int(stat.uploadSpeed),
				num_active: to_int(stat.numActive),
				num_waiting: to_int(stat.numWaiting),
				num_stopped: to_int(stat.numStoppedTotal || stat.numStopped),
			},
			active: map_list(active_raw),
			waiting: map_list(waiting_raw),
			stopped: map_list(stopped_raw),
		};
	}

	function cmd_task_detail(body) {
		let gid = (type(body.gid) == 'string') ? trim(body.gid) : '';
		if (!match(gid, /^[0-9a-fA-F]{16}$/))
			c.fail_json('invalid_input', 'Invalid task GID');
		let cfg = storage.load_config();
		let res = rpc.call(cfg, 'aria2.tellStatus', [gid], 4);
		if (!res.ok)
			c.fail_json('bad_gateway', res.error || 'Failed to fetch task detail');
		let task = res.result || {};
		let files = [];
		for (let f in (task.files || [])) {
			let uris = [];
			for (let u in (f.uris || [])) {
				if (type(u?.uri) == 'string')
					push(uris, u.uri);
			}
			push(files, {
				index: to_int(f.index),
				path: '' + (f.path || ''),
				name: basename_of(f.path || ''),
				length: to_int(f.length),
				completed_length: to_int(f.completedLength),
				selected: f.selected === 'true' || f.selected === true,
				uris,
			});
		}
		return {
			task: summarize_task(task),
			files,
			piece_length: to_int(task.pieceLength),
			num_pieces: to_int(task.numPieces),
			announce_count: (type(task?.bittorrent?.announceList) == 'array') ? length(task.bittorrent.announceList) : 0,
		};
	}

	function cmd_add_uri(body) {
		let raw_uris = (type(body.uris) == 'array') ? body.uris : [];
		let uris = [];
		for (let u in raw_uris) {
			let s = (type(u) == 'string') ? trim(u) : '';
			if (length(s) == 0)
				continue;
			if (!is_safe_download_uri(s))
				c.fail_json('invalid_input', 'Unsupported or invalid download link: ' + substr(s, 0, 80));
			push(uris, s);
		}
		if (length(uris) == 0)
			c.fail_json('invalid_input', 'At least one download link is required');
		if (length(uris) > 50)
			c.fail_json('invalid_input', 'Too many links in a single batch (max 50)');

		let cfg = storage.load_config();
		let opts = {};
		if (body.dir != null && length(trim('' + body.dir)) > 0) {
			let dir = storage.normalize_download_dir(body.dir);
			if (!dir)
				c.fail_json('invalid_input', 'Download directory must be a valid absolute path');
			c.mkdir_p(dir);
			opts.dir = dir;
		} else {
			c.mkdir_p(cfg.download_dir);
		}
		if (length(uris) == 1 && type(body.out) == 'string' && length(trim(body.out)) > 0) {
			let out_name = trim(body.out);
			if (index(out_name, '/') >= 0 || index(out_name, '..') >= 0 || match(out_name, /[[:cntrl:]]/))
				c.fail_json('invalid_input', 'Output filename cannot contain path separators');
			opts.out = out_name;
		}
		if (type(body.user_agent) == 'string' && length(trim(body.user_agent)) > 0) {
			if (match(body.user_agent, /[[:cntrl:]]/))
				c.fail_json('invalid_input', 'Invalid User-Agent header');
			opts['user-agent'] = trim(body.user_agent);
		}
		if (type(body.referer) == 'string' && length(trim(body.referer)) > 0) {
			if (match(body.referer, /[[:cntrl:]]/))
				c.fail_json('invalid_input', 'Invalid Referer header');
			opts.referer = trim(body.referer);
		}
		let headers = [];
		if (type(body.cookie) == 'string' && length(trim(body.cookie)) > 0) {
			if (match(body.cookie, /[[:cntrl:]]/))
				c.fail_json('invalid_input', 'Invalid Cookie header');
			push(headers, 'Cookie: ' + trim(body.cookie));
		}
		if (type(body.headers) == 'array') {
			for (let h in body.headers) {
				if (type(h) != 'string')
					continue;
				let hs = trim(h);
				if (length(hs) == 0)
					continue;
				if (match(hs, /[[:cntrl:]]/) || index(hs, ':') <= 0)
					c.fail_json('invalid_input', 'Invalid custom header: ' + hs);
				push(headers, hs);
			}
		}
		if (length(headers) > 0)
			opts.header = headers;
		if (body.max_download_limit != null && length(trim('' + body.max_download_limit)) > 0) {
			let lim = storage.normalize_speed_limit(body.max_download_limit);
			if (lim == null)
				c.fail_json('invalid_input', 'Invalid task speed limit');
			if (length(lim) > 0)
				opts['max-download-limit'] = lim;
		}

		let calls = [];
		for (let u in uris)
			push(calls, { method: 'aria2.addUri', params: [[u], opts] });
		let res = rpc.multicall(cfg, calls, 8);
		if (!res.ok)
			c.fail_json('bad_gateway', res.error || 'Failed to add download task');
		let gids = [];
		let errors = [];
		for (let item in (res.result || [])) {
			if (type(item) == 'array' && type(item[0]) == 'string')
				push(gids, item[0]);
			else if (type(item) == 'object' && item.message)
				push(errors, '' + item.message);
		}
		if (length(gids) == 0 && length(errors) > 0)
			c.fail_json('bad_gateway', errors[0]);
		return { ok: true, added: length(gids), gids, errors };
	}

	function cmd_add_torrent(body) {
		let b64 = (type(body.torrent_b64) == 'string') ? replace(body.torrent_b64, /[\r\n\t ]+/g, '') : '';
		if (length(b64) == 0 || length(b64) > MAX_TORRENT_B64_LEN)
			c.fail_json('invalid_input', 'Torrent file is empty or exceeds size limit');
		if (!match(b64, /^[A-Za-z0-9+/=]+$/))
			c.fail_json('invalid_input', 'Invalid Base64 torrent payload');
		let cfg = storage.load_config();
		let opts = {};
		if (body.dir != null && length(trim('' + body.dir)) > 0) {
			let dir = storage.normalize_download_dir(body.dir);
			if (!dir)
				c.fail_json('invalid_input', 'Download directory must be a valid absolute path');
			c.mkdir_p(dir);
			opts.dir = dir;
		} else {
			c.mkdir_p(cfg.download_dir);
		}
		if (body.max_download_limit != null && length(trim('' + body.max_download_limit)) > 0) {
			let lim = storage.normalize_speed_limit(body.max_download_limit);
			if (lim == null)
				c.fail_json('invalid_input', 'Invalid task speed limit');
			if (length(lim) > 0)
				opts['max-download-limit'] = lim;
		}
		let res = rpc.call(cfg, 'aria2.addTorrent', [b64, [], opts], 10);
		if (!res.ok)
			c.fail_json('bad_gateway', res.error || 'Failed to add torrent task');
		return { ok: true, gid: '' + (res.result || '') };
	}

	function cleanup_task_files(task) {
		let dir = '' + (task?.dir || '');
		let deleted = 0;
		let dirs_to_prune = {};
		for (let f in (task?.files || [])) {
			let fp = '' + (f?.path || '');
			if (!is_path_inside(fp, dir))
				continue;
			if (fs.stat(fp) && fs.unlink(fp))
				deleted += 1;
			let ctrl = fp + '.aria2';
			if (fs.stat(ctrl))
				fs.unlink(ctrl);
			let parent = fs.dirname(fp);
			while (is_path_inside(parent, dir)) {
				dirs_to_prune[parent] = true;
				parent = fs.dirname(parent);
			}
		}
		// 由深到浅清理任务专属空目录，绝不删除根下载目录本身
		let dir_list = sort(keys(dirs_to_prune), (a, b) => length(b) - length(a));
		for (let d in dir_list) {
			let entries = fs.lsdir(d);
			if (type(entries) == 'array' && length(entries) == 0)
				fs.rmdir(d);
		}
		return deleted;
	}

	function cmd_task_action(body) {
		let op = (type(body.op) == 'string') ? body.op : '';
		let cfg = storage.load_config();
		if (op == 'pause_all') {
			let r = rpc.call(cfg, 'aria2.pauseAll', [], 5);
			if (!r.ok)
				c.fail_json('bad_gateway', r.error);
			return { ok: true, op };
		}
		if (op == 'unpause_all') {
			let r = rpc.call(cfg, 'aria2.unpauseAll', [], 5);
			if (!r.ok)
				c.fail_json('bad_gateway', r.error);
			return { ok: true, op };
		}
		if (op == 'purge_stopped') {
			let r = rpc.call(cfg, 'aria2.purgeDownloadResult', [], 5);
			if (!r.ok)
				c.fail_json('bad_gateway', r.error);
			return { ok: true, op };
		}

		let gid = (type(body.gid) == 'string') ? trim(body.gid) : '';
		if (!match(gid, /^[0-9a-fA-F]{16}$/))
			c.fail_json('invalid_input', 'Invalid task GID');

		if (op == 'pause') {
			let r = rpc.call(cfg, 'aria2.pause', [gid], 5);
			if (!r.ok)
				r = rpc.call(cfg, 'aria2.forcePause', [gid], 5);
			if (!r.ok)
				c.fail_json('bad_gateway', r.error);
			return { ok: true, op, gid };
		}
		if (op == 'unpause') {
			let r = rpc.call(cfg, 'aria2.unpause', [gid], 5);
			if (!r.ok)
				c.fail_json('bad_gateway', r.error);
			return { ok: true, op, gid };
		}
		if (op == 'remove' || op == 'remove_files') {
			let detail = rpc.call(cfg, 'aria2.tellStatus', [gid], 4);
			let task = detail.ok ? detail.result : null;
			let st = task?.status || '';
			if (st == 'active' || st == 'waiting' || st == 'paused') {
				let rm = rpc.call(cfg, 'aria2.forceRemove', [gid], 5);
				if (!rm.ok)
					c.fail_json('bad_gateway', rm.error);
			}
			rpc.call(cfg, 'aria2.removeDownloadResult', [gid], 5);
			let deleted_files = (op == 'remove_files' && task) ? cleanup_task_files(task) : 0;
			return { ok: true, op, gid, deleted_files };
		}
		if (op == 'retry') {
			let detail = rpc.call(cfg, 'aria2.tellStatus', [gid], 4);
			if (!detail.ok || !detail.result)
				c.fail_json('bad_gateway', detail.error || 'Failed to inspect task before retry');
			let task = detail.result;
			let uri = first_uri_of(task);
			if (!is_safe_download_uri(uri))
				c.fail_json('invalid_input', 'Task has no retryable download URI');
			let opts = {};
			if (task.dir && storage.normalize_download_dir(task.dir))
				opts.dir = task.dir;
			let add = rpc.call(cfg, 'aria2.addUri', [[uri], opts], 6);
			if (!add.ok)
				c.fail_json('bad_gateway', add.error || 'Failed to re-add task');
			rpc.call(cfg, 'aria2.removeDownloadResult', [gid], 4);
			return { ok: true, op, gid, new_gid: '' + (add.result || '') };
		}
		c.fail_json('invalid_input', 'Unknown task action: ' + op);
	}

	function parse_tracker_lines(content) {
		let seen = {};
		let out = [];
		for (let line in split(content || '', /\r?\n/)) {
			for (let token in split(trim(line), ',')) {
				let s = trim(token);
				if (length(s) == 0 || substr(s, 0, 1) == '#')
					continue;
				if (!match(s, /^(udp|https?|wss?):\/\/[^[:space:]"'<>]+$/i))
					continue;
				if (!seen[s]) {
					seen[s] = true;
					push(out, s);
				}
			}
		}
		return out;
	}

	function resolve_tracker_sources(cfg) {
		let groups = [];
		if (cfg.tracker_source != 'custom') {
			let preset = PRESET_TRACKERS[cfg.tracker_source] || PRESET_TRACKERS['xiu2-best'];
			let env_urls = preset.env ? getenv(preset.env) : null;
			let urls = [];
			if (env_urls && length(trim(env_urls)) > 0) {
				for (let u in split(trim(env_urls), ',')) {
					if (c.is_safe_http_url(trim(u)))
						push(urls, trim(u));
				}
			}
			if (length(urls) == 0)
				urls = preset.urls;
			push(groups, { name: preset.label, urls });
		}
		if (cfg.tracker_custom_urls && length(trim(cfg.tracker_custom_urls)) > 0) {
			let idx = 0;
			for (let line in split(cfg.tracker_custom_urls, /[\r\n,]+/)) {
				let u = trim(line);
				if (c.is_safe_http_url(u)) {
					idx += 1;
					push(groups, { name: 'Custom #' + idx, urls: [u] });
				}
			}
		}
		return groups;
	}

	function cmd_update_trackers() {
		let cfg = storage.load_config();
		let groups = resolve_tracker_sources(cfg);
		c.emit_ndjson({ type: 'progress', percent: 5, message: 'Preparing BT tracker sources' });
		if (length(groups) == 0) {
			c.emit_ndjson({ type: 'error', message: 'No valid tracker source URL configured' });
			exit(1);
		}

		let tmp_dir = sprintf('/tmp/sight-aria2-trk-%d', c.now_ms());
		c.mkdir_p(tmp_dir);
		let use_hp_fallback = is_homeproxy_running();
		let collected = {};
		let all_trackers = [];
		let succeeded = 0;
		let total = length(groups);

		for (let i = 0; i < total; i++) {
			let g = groups[i];
			c.emit_ndjson({ type: 'log', level: 'info', line: 'Fetching tracker source: ' + g.name });
			let got_text = null;
			let last_err = '';
			for (let u in g.urls) {
				let tmp_file = sprintf('%s/%d.txt', tmp_dir, i);
				let dl = c.download_file(u, tmp_file, {
					connect_timeout_sec: 8,
					timeout_sec: 15,
					max_bytes: MAX_TRACKER_BYTES,
					user_agent: 'Sight-Aria2/1.0',
				});
				if (!dl.ok && use_hp_fallback) {
					c.emit_ndjson({ type: 'log', level: 'info', line: 'Retrying via local HomeProxy: ' + u });
					dl = c.download_file(u, tmp_file, {
						connect_timeout_sec: 8,
						timeout_sec: 20,
						max_bytes: MAX_TRACKER_BYTES,
						proxy: LOCAL_FALLBACK_PROXY,
						user_agent: 'Sight-Aria2/1.0',
					});
				}
				if (dl.ok) {
					let raw = fs.readfile(tmp_file) || '';
					c.safe_unlink(tmp_file);
					if (match(raw, /<\s*(!doctype|html)\b/i)) {
						last_err = 'Received HTML page instead of tracker list';
						continue;
					}
					let parsed = parse_tracker_lines(raw);
					if (length(parsed) > 0) {
						got_text = parsed;
						break;
					}
					last_err = 'No valid tracker entries found';
				} else {
					c.safe_unlink(tmp_file);
					last_err = dl.error || 'Download failed';
				}
			}
			let pct = 10 + int(((i + 1) * 70) / total);
			if (got_text) {
				succeeded += 1;
				for (let t in got_text) {
					if (!collected[t] && length(all_trackers) < MAX_TRACKERS) {
						collected[t] = true;
						push(all_trackers, t);
					}
				}
				c.emit_ndjson({
					type: 'progress',
					percent: pct,
					message: sprintf('Parsed %d trackers from %s', length(got_text), g.name),
				});
			} else {
				c.emit_ndjson({ type: 'log', level: 'warn', line: sprintf('Failed %s: %s', g.name, last_err) });
			}
		}
		fs.rmdir(tmp_dir);

		if (succeeded == 0 || length(all_trackers) == 0) {
			c.emit_ndjson({ type: 'error', message: 'Failed to fetch any valid BT trackers' });
			exit(1);
		}

		c.emit_ndjson({ type: 'progress', percent: 85, message: sprintf('Saving %d unique trackers', length(all_trackers)) });
		let hot_applied = false;
		c.with_lock(paths.LOCK_FILE, () => {
			if (!storage.save_trackers(all_trackers)) {
				c.emit_ndjson({ type: 'error', message: 'Failed to save trackers.txt' });
				exit(1);
			}
			let cur = storage.load_config();
			renderer.render_and_write(cur);
		});

		if (is_running() || length(paths.RPC_URL_OVERRIDE) > 0) {
			let cur = storage.load_config();
			let hot = rpc.call(cur, 'aria2.changeGlobalOption', [{ 'bt-tracker': join(',', all_trackers) }], 5);
			hot_applied = !!hot.ok;
		}
		c.emit_ndjson({ type: 'progress', percent: 100, message: hot_applied ? 'Trackers updated and hot-applied' : 'Trackers updated' });
		c.emit_ndjson({
			type: 'done',
			data: {
				ok: true,
				count: length(all_trackers),
				hot_applied,
			},
		});
	}

	function cmd_logs(body) {
		let limit = (body && body.lines) ? int(body.lines) : 200;
		if (limit < 20)
			limit = 20;
		if (limit > 500)
			limit = 500;
		let ansi_re = regexp(chr(27) + '\\[[0-9;]*[a-zA-Z]', 'g');
		if (paths.MOCK_MODE) {
			return {
				lines: [
					'2027-01-02 22:00:00 [NOTICE] IPv4 RPC: listening on TCP port 6800',
					'2027-01-02 22:00:01 [NOTICE] Loaded session file /etc/sight-aria2/aria2.session',
				],
			};
		}
		// OpenWrt ubox logread 的 -e 仅支持 POSIX BRE 且 -l 先于过滤截断，在 ucode 侧完整读取后过滤
		let logread = c.find_bin('logread');
		if (!logread)
			return { lines: [] };
		let r = c.exec_capture([logread], { quiet_stderr: true });
		if (r.code != 0 || length(trim(r.stdout)) == 0)
			return { lines: [] };
		let matched = [];
		for (let ln in split(trim(r.stdout, '\n'), '\n')) {
			if (match(ln, /aria2c|sight-aria2/i))
				push(matched, replace(ln, ansi_re, ''));
		}
		let start = length(matched) > limit ? (length(matched) - limit) : 0;
		return { lines: slice(matched, start) };
	}

	function cmd_cleanup() {
		if (!paths.MOCK_MODE && c.is_executable(paths.INIT_SCRIPT))
			c.exec_capture([paths.INIT_SCRIPT, 'stop'], { quiet_stderr: true });
		c.with_lock(paths.LOCK_FILE, () => {
			if (fs.stat(paths.CONF_FILE)) {
				let cur = storage.load_config();
				cur.enabled = false;
				storage.save_config(cur);
			}
			c.safe_unlink(paths.ARIA2_CONF);
			c.safe_unlink(paths.RUN_DIR + '/mock.running');
		});
		sync_tracker_cron('off');
		return { ok: true };
	}

	return {
		cmd_status,
		cmd_get_config,
		cmd_save_config,
		cmd_regenerate_secret,
		cmd_render,
		cmd_service,
		cmd_tasks,
		cmd_task_detail,
		cmd_add_uri,
		cmd_add_torrent,
		cmd_task_action,
		cmd_update_trackers,
		cmd_logs,
		cmd_cleanup,
	};
}

return {
	create_runtime,
};
