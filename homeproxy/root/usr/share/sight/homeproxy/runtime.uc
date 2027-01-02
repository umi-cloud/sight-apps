// Sight HomeProxy 运行时编排层：
// - 原生 ucode socket + clock(true) 毫秒测速（避免 BusyBox date/nc 差异）
// - 纯 sing-box 编排、订阅拉取（异常保留旧节点不清空）、规则集流式下载、服务启停回滚防黑洞
'use strict';

import * as fs from 'fs';

const MAX_RULESET_BYTES = 32 * 1024 * 1024;
const MAX_SUB_BYTES = 4 * 1024 * 1024;
const LOCAL_FALLBACK_PROXY = 'http://127.0.0.1:7890';
const DEFAULT_GEOSITE_BASES = [
	'https://testingcf.jsdelivr.net/gh/SagerNet/sing-geosite@rule-set',
	'https://fastly.jsdelivr.net/gh/SagerNet/sing-geosite@rule-set',
	'https://cdn.jsdelivr.net/gh/SagerNet/sing-geosite@rule-set',
	'https://raw.githubusercontent.com/SagerNet/sing-geosite/rule-set',
];
const DEFAULT_GEOIP_BASES = [
	'https://testingcf.jsdelivr.net/gh/SagerNet/sing-geoip@rule-set',
	'https://fastly.jsdelivr.net/gh/SagerNet/sing-geoip@rule-set',
	'https://cdn.jsdelivr.net/gh/SagerNet/sing-geoip@rule-set',
	'https://raw.githubusercontent.com/SagerNet/sing-geoip/rule-set',
];

function create_runtime(c, paths, storage, parser, renderer) {
	function sync_sub_cron(sched) {
		let line = null;
		if (sched == 'daily')
			line = '30 4 * * * /usr/libexec/sight/homeproxy sync-subscriptions >/dev/null 2>&1';
		else if (sched == 'weekly')
			line = '30 4 * * 0 /usr/libexec/sight/homeproxy sync-subscriptions >/dev/null 2>&1';
		c.sync_cron_entry(paths.CRON_FILE, 'sight-homeproxy-sub', line, !paths.MOCK_MODE);
	}

	function sync_rules_cron(sched) {
		let line = null;
		if (sched == 'daily')
			line = '15 4 * * * /usr/libexec/sight/homeproxy update-rules >/dev/null 2>&1';
		else if (sched == 'weekly')
			line = '15 4 * * 0 /usr/libexec/sight/homeproxy update-rules >/dev/null 2>&1';
		c.sync_cron_entry(paths.CRON_FILE, 'sight-homeproxy-rules', line, !paths.MOCK_MODE);
	}

	function notify_adblock_sync() {
		if (paths.MOCK_MODE || getenv('SIGHT_SKIP_ADBLOCK_NOTIFY') == '1')
			return;
		if (!c.is_executable(paths.ADBLOCK_BIN))
			return;
		let had_srs = fs.stat(paths.RULESET_DIR + '/adblock.srs') != null
			|| fs.stat(paths.RULESET_DIR + '/adblock.json') != null;
		c.exec_capture([
			'env', 'SIGHT_SKIP_HOMEPROXY_NOTIFY=1',
			paths.ADBLOCK_BIN, 'sync'
		], { quiet_stderr: true });
		let has_srs = fs.stat(paths.RULESET_DIR + '/adblock.srs') != null
			|| fs.stat(paths.RULESET_DIR + '/adblock.json') != null;
		if (!had_srs && has_srs && is_running()) {
			let should_reload = c.with_lock(paths.LOCK_FILE, () => {
				let cfg = storage.load_config();
				let nodes = storage.load_nodes();
				if (!cfg.enabled)
					return false;
				let r = renderer.render_and_write(cfg, nodes, false);
				return !!r.ok;
			});
			if (should_reload)
				apply_service_state(true);
		}
	}

	function get_singbox_pid() {
		if (paths.MOCK_MODE)
			return fs.stat(paths.RUN_DIR + '/mock.running') != null ? 1234 : 0;
		let r = c.exec_capture(['pidof', 'sing-box'], { quiet_stderr: true });
		if (r.code != 0)
			return 0;
		let first = split(trim(r.stdout), /[[:space:]]+/)[0];
		return (first && match(first, /^[0-9]+$/)) ? int(first) : 0;
	}

	function is_running() {
		return get_singbox_pid() > 0;
	}

	function get_proc_metrics(pid) {
		if (pid <= 0)
			return { rss_bytes: 0, uptime_secs: 0 };
		if (paths.MOCK_MODE)
			return { rss_bytes: 18874368, uptime_secs: 3720 };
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

	function is_nft_table_loaded() {
		if (paths.MOCK_MODE)
			return is_running();
		if (!c.find_bin('nft'))
			return false;
		let r = c.exec_capture(['nft', 'list', 'table', 'inet', 'sight_homeproxy'], { quiet_stderr: true });
		return r.code == 0;
	}

	function get_singbox_version() {
		if (paths.MOCK_MODE)
			return '1.14.0-mock';
		if (!c.is_executable(paths.SINGBOX_BIN))
			return '';
		let r = c.exec_capture([paths.SINGBOX_BIN, 'version'], { quiet_stderr: true });
		if (r.code != 0)
			return '';
		let m = match(r.stdout, /sing-box version ([0-9.a-zA-Z_-]+)/);
		return m ? m[1] : '';
	}

	function get_rulesets_info() {
		let specs = [
			{ id: 'geosite-cn', file: 'geosite-cn.srs', source: 'SagerNet/sing-geosite', required: true },
			{ id: 'geosite-noncn', file: 'geosite-geolocation-!cn.srs', source: 'SagerNet/sing-geosite', required: true },
			{ id: 'geoip-cn', file: 'geoip-cn.srs', source: 'SagerNet/sing-geoip', required: true },
		];
		let items = [];
		for (let sp in specs) {
			let st = fs.stat(paths.RULESET_DIR + '/' + sp.file);
			let exists = !!(st && st.size > 0);
			push(items, {
				id: sp.id,
				file: sp.file,
				source: sp.source,
				required: true,
				exists,
				size_bytes: exists ? st.size : 0,
				updated_ts: exists ? int(st.mtime || 0) : 0,
			});
		}
		let ab_file = 'adblock.srs';
		let ab_st = fs.stat(paths.RULESET_DIR + '/adblock.srs');
		if (!ab_st || ab_st.size <= 0) {
			let json_st = fs.stat(paths.RULESET_DIR + '/adblock.json');
			if (json_st && json_st.size > 0) {
				ab_st = json_st;
				ab_file = 'adblock.json';
			}
		}
		let ab_exists = !!(ab_st && ab_st.size > 0);
		push(items, {
			id: 'adblock',
			file: ab_file,
			source: 'Adblock-Fast',
			required: false,
			exists: ab_exists,
			size_bytes: ab_exists ? ab_st.size : 0,
			updated_ts: ab_exists ? int(ab_st.mtime || 0) : 0,
		});
		return items;
	}

	function count_rulesets() {
		let files = fs.glob(paths.RULESET_DIR + '/*.srs') || [];
		let n = length(files);
		if (fs.stat(paths.RULESET_DIR + '/adblock.json') && !fs.stat(paths.RULESET_DIR + '/adblock.srs'))
			n += 1;
		return n;
	}

	function apply_service_state(want_enabled) {
		if (paths.MOCK_MODE) {
			if (want_enabled)
				c.write_file_atomic(paths.RUN_DIR + '/mock.running', '1\n');
			else
				c.safe_unlink(paths.RUN_DIR + '/mock.running');
			return { ok: true };
		}
		let init_script = paths.INIT_SCRIPT || '/etc/init.d/homeproxy';
		if (!c.is_executable(init_script))
			return { ok: true };
		if (!want_enabled) {
			c.exec_capture([init_script, 'stop'], { quiet_stderr: true });
			return { ok: true };
		}
		let res = c.exec_capture(['env', 'SIGHT_HOMEPROXY_SKIP_RENDER=1', init_script, 'restart'], { merge_stderr: true });
		if (res.code != 0) {
			c.exec_capture([init_script, 'stop'], { quiet_stderr: true });
			return { ok: false, message: trim(res.stdout) || 'Failed to start homeproxy service' };
		}
		// 轮询确认 sing-box 已实际存活（最长 1.5s），若闪退立即停服删表，杜绝 LAN 黑洞
		for (let i = 0; i < 6; i++) {
			if (is_running())
				return { ok: true };
			sleep(250);
		}
		c.exec_capture([init_script, 'stop'], { quiet_stderr: true });
		return { ok: false, message: 'sing-box failed to stay running after start; nftables rolled back' };
	}

	function tcp_probe_ms(host, port, timeout_ms) {
		let t0 = c.now_ms();
		try {
			let sock_mod = require('socket');
			let infos = sock_mod.addrinfo(host, '' + port, { socktype: sock_mod.SOCK_STREAM });
			if (!infos || length(infos) == 0)
				return { ok: false, latency_ms: 0 };
			for (let info in infos) {
				let s = sock_mod.create(info.family, sock_mod.SOCK_STREAM | sock_mod.SOCK_NONBLOCK, info.protocol);
				if (!s)
					continue;
				// 标记 SO_MARK=0x100 绕过本机 output_redirect，确保节点直连测速不被本地 :7892 误劫持
				try {
					s.setopt(sock_mod.SOL_SOCKET, sock_mod.SO_MARK || 36, 256);
				} catch (e) {}
				let connected = s.connect(info.addr);
				let ok = false;
				if (connected) {
					ok = true;
				} else {
					let polled = sock_mod.poll(timeout_ms, [s, sock_mod.POLLOUT]);
					if (polled && length(polled) > 0) {
						let err = s.getopt(sock_mod.SOL_SOCKET, sock_mod.SO_ERROR);
						if (err == 0)
							ok = true;
					}
				}
				s.close();
				if (ok) {
					let dt = c.now_ms() - t0;
					return { ok: true, latency_ms: dt < 1 ? 1 : dt };
				}
			}
			return { ok: false, latency_ms: 0 };
		} catch (e) {
			// 若未安装 ucode-mod-socket，回落 curl telnet 探测（支持 IPv6 方括号，带 --max-time）
			let curl = c.find_bin('curl');
			if (!curl)
				return { ok: false, latency_ms: 0 };
			let target_host = (index(host, ':') >= 0) ? ('[' + host + ']') : host;
			let r = c.exec_capture([
				curl, '--connect-timeout', '3', '--max-time', '4', '-fsS', '--',
				sprintf('telnet://%s:%d', target_host, port)
			], { quiet_stderr: true });
			let dt = c.now_ms() - t0;
			// curl telnet 连上后可能因超时/协议返回 0 或 28(连接已建但无输出) 以外的码；仅在连上时计 ok
			if (r.code == 0)
				return { ok: true, latency_ms: dt < 1 ? 1 : dt };
			return { ok: false, latency_ms: 0 };
		}
	}

	function cmd_status() {
		let cfg = storage.load_config();
		let nodes = storage.load_nodes();
		let subs = storage.load_subs();
		let pid = get_singbox_pid();
		let metrics = get_proc_metrics(pid);
		return {
			running: pid > 0,
			enabled: cfg.enabled,
			pid,
			uptime_secs: metrics.uptime_secs,
			rss_bytes: metrics.rss_bytes,
			nft_active: pid > 0 ? is_nft_table_loaded() : false,
			active_node: cfg.active_node,
			outbound_mode: cfg.outbound_mode,
			nodes_count: length(nodes),
			subs_count: length(subs),
			routing_mode: cfg.routing_mode,
			proxy_mode: cfg.proxy_mode,
			singbox_version: get_singbox_version(),
			rules_count: count_rulesets(),
			ruleset_dir: paths.RULESET_DIR,
			rulesets: get_rulesets_info(),
		};
	}

	function cmd_get_config() {
		return storage.load_config();
	}

	function is_valid_ipv4_cidr_token(v) {
		let m = match(v, /^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})(\/([0-9]{1,2}))?$/);
		if (!m)
			return false;
		for (let i = 1; i <= 4; i++) {
			if (int(m[i]) > 255)
				return false;
		}
		if (m[6] != null && length(m[6]) > 0) {
			let pfx = int(m[6]);
			if (pfx < 0 || pfx > 32)
				return false;
		}
		return true;
	}

	function is_valid_ipv6_cidr_token(v) {
		let addr = v;
		let slash = index(v, '/');
		if (slash >= 0) {
			if (rindex(v, '/') != slash)
				return false;
			addr = substr(v, 0, slash);
			let pfx_str = substr(v, slash + 1);
			if (!match(pfx_str, /^[0-9]{1,3}$/))
				return false;
			let pfx = int(pfx_str);
			if (pfx < 0 || pfx > 128)
				return false;
		}
		if (length(addr) == 0 || length(addr) > 45 || index(addr, ':') < 0)
			return false;
		if (!match(addr, /^[0-9a-fA-F:]+$/))
			return false;
		let parts = split(addr, '::');
		if (length(parts) > 2)
			return false;
		let count_side = (side) => {
			if (length(side) == 0)
				return 0;
			let segs = split(side, ':');
			for (let seg in segs) {
				if (!match(seg, /^[0-9a-fA-F]{1,4}$/))
					return -1;
			}
			return length(segs);
		};
		if (length(parts) == 1)
			return count_side(parts[0]) == 8;
		let left = count_side(parts[0]);
		let right = count_side(parts[1]);
		return left >= 0 && right >= 0 && (left + right) < 8;
	}

	function validate_ipv4_cidr_list(raw) {
		if (type(raw) != 'string' || length(trim(raw)) == 0)
			return { ok: true, count: 0 };
		let count = 0;
		for (let item in split(raw, /[[:space:],;]+/)) {
			let v = trim(item);
			if (length(v) == 0)
				continue;
			if (!is_valid_ipv4_cidr_token(v))
				return { ok: false, invalid: v };
			count += 1;
		}
		return { ok: true, count };
	}

	function validate_ip_cidr_list(raw) {
		if (type(raw) != 'string' || length(trim(raw)) == 0)
			return { ok: true, count: 0 };
		let count = 0;
		for (let item in split(raw, /[[:space:],;]+/)) {
			let v = trim(item);
			if (length(v) == 0)
				continue;
			if (!is_valid_ipv4_cidr_token(v) && !is_valid_ipv6_cidr_token(v))
				return { ok: false, invalid: v };
			count += 1;
		}
		return { ok: true, count };
	}

	function cmd_save_config(body) {
		return c.with_lock(paths.LOCK_FILE, () => {
			let prev = storage.load_config();
			let merged = {};
			for (let k in keys(prev))
				merged[k] = prev[k];
			for (let k in keys(body))
				merged[k] = body[k];
			if (type(merged.dns_domestic) != 'string' || length(trim(merged.dns_domestic)) == 0 || match(merged.dns_domestic, /[[:space:][:cntrl:]]/))
				c.fail_json('invalid_input', 'Domestic DNS must be a valid IP or DoH/DoT URL');
			if (type(merged.dns_remote) != 'string' || length(trim(merged.dns_remote)) == 0 || match(merged.dns_remote, /[[:space:][:cntrl:]]/))
				c.fail_json('invalid_input', 'Remote DNS must be a valid IP or DoH/DoT URL');
			if (merged.ipv6_dns_mode != null && merged.ipv6_dns_mode != 'proxy_ipv4_only' && merged.ipv6_dns_mode != 'ipv4_only' && merged.ipv6_dns_mode != 'dual_stack')
				c.fail_json('invalid_input', 'Invalid ipv6_dns_mode');
			let direct_ip_chk = validate_ip_cidr_list(merged.direct_ips || '');
			if (!direct_ip_chk.ok)
				c.fail_json('invalid_input', 'Invalid direct IP/CIDR entry: ' + direct_ip_chk.invalid);
			let proxy_ip_chk = validate_ip_cidr_list(merged.proxy_ips || '');
			if (!proxy_ip_chk.ok)
				c.fail_json('invalid_input', 'Invalid proxy IP/CIDR entry: ' + proxy_ip_chk.invalid);
			if (merged.device_mode == 'whitelist' || merged.device_mode == 'blacklist') {
				let chk = validate_ipv4_cidr_list(merged.device_ips || '');
				if (!chk.ok)
					c.fail_json('invalid_input', 'Invalid IPv4/CIDR entry: ' + chk.invalid);
				if (merged.device_mode == 'whitelist' && chk.count == 0)
					c.fail_json('invalid_input', 'Allowlist mode requires at least one valid IPv4 or CIDR');
			}
			let saved = storage.save_config(merged);
			sync_sub_cron(saved.sub_schedule);
			sync_rules_cron(saved.rules_schedule);
			return { ok: true };
		});
	}

	function cmd_save_sub_schedule(body) {
		let sched = (type(body.sub_schedule) == 'string') ? body.sub_schedule : '';
		if (sched != 'off' && sched != 'daily' && sched != 'weekly')
			c.fail_json('invalid_input', 'sub_schedule must be off, daily, or weekly');
		return c.with_lock(paths.LOCK_FILE, () => {
			let cfg = storage.load_config();
			cfg.sub_schedule = sched;
			storage.save_config(cfg);
			sync_sub_cron(sched);
			return { ok: true, sub_schedule: sched };
		});
	}

	function cmd_save_rules_schedule(body) {
		let sched = (type(body.rules_schedule) == 'string') ? body.rules_schedule : '';
		if (sched != 'off' && sched != 'daily' && sched != 'weekly')
			c.fail_json('invalid_input', 'rules_schedule must be off, daily, or weekly');
		return c.with_lock(paths.LOCK_FILE, () => {
			let cfg = storage.load_config();
			cfg.rules_schedule = sched;
			storage.save_config(cfg);
			sync_rules_cron(sched);
			return { ok: true, rules_schedule: sched };
		});
	}

	function cmd_render() {
		return c.with_lock(paths.LOCK_FILE, () => {
			let cfg = storage.load_config();
			let nodes = storage.load_nodes();
			let r = renderer.render_and_write(cfg, nodes, false);
			if (!r.ok)
				c.fail_json(r.code || 'internal_error', r.message);
			return { ok: true, config_path: paths.SINGBOX_CFG, nft_path: paths.NFT_FILE };
		});
	}

	function cmd_apply() {
		let prepared = c.with_lock(paths.LOCK_FILE, () => {
			let cfg = storage.load_config();
			let nodes = storage.load_nodes();
			let r = renderer.render_and_write(cfg, nodes, true);
			if (!r.ok)
				c.fail_json(r.code || 'invalid_input', r.message);
			return { enabled: cfg.enabled };
		});
		// 释放配置锁后再操作外部服务与联动脚本，避免 init.d 回调 render 或跨插件联动产生自死锁
		let svc = apply_service_state(prepared.enabled);
		if (!svc.ok)
			c.fail_json('bad_gateway', svc.message);
		notify_adblock_sync();
		return {
			ok: true,
			enabled: prepared.enabled,
			singbox_config: paths.SINGBOX_CFG,
			nft_rules: paths.NFT_FILE,
		};
	}

	function cmd_service(body) {
		let op = (type(body.op) == 'string') ? body.op : '';
		if (op != 'start' && op != 'stop' && op != 'restart')
			c.fail_json('invalid_input', 'op must be start, stop, or restart');
		let want_enabled = (op != 'stop');
		c.with_lock(paths.LOCK_FILE, () => {
			let cfg = storage.load_config();
			let nodes = storage.load_nodes();
			if (want_enabled) {
				let active_exists = false;
				if (length(cfg.active_node) > 0) {
					for (let n in nodes) {
						if (n.id == cfg.active_node) {
							active_exists = true;
							break;
						}
					}
				}
				if (!active_exists && length(trim(cfg.server || '')) == 0 && length(nodes) > 0)
					cfg.active_node = nodes[0].id;
			}
			cfg.enabled = want_enabled;
			cfg = storage.save_config(cfg);
			if (cfg.enabled) {
				let r = renderer.render_and_write(cfg, nodes, true);
				if (!r.ok) {
					cfg.enabled = false;
					storage.save_config(cfg);
					c.fail_json(r.code || 'invalid_input', r.message);
				}
			}
		});
		let svc = apply_service_state(want_enabled);
		if (!svc.ok) {
			c.with_lock(paths.LOCK_FILE, () => {
				let cfg = storage.load_config();
				cfg.enabled = false;
				storage.save_config(cfg);
			});
			c.fail_json('bad_gateway', svc.message);
		}
		notify_adblock_sync();
		return { ok: true, op };
	}

	function cmd_nodes() {
		return { nodes: storage.load_nodes() };
	}

	function cmd_save_node(body) {
		return c.with_lock(paths.LOCK_FILE, () => {
			let nodes = storage.load_nodes();
			let id = (type(body.id) == 'string' && length(trim(body.id)) > 0)
				? trim(body.id)
				: sprintf('node-%d-%d', c.now_sec(), c.now_ms() % 10000);
			let node = storage.normalize_node(body, id);
			if (!node)
				c.fail_json('invalid_input', 'server is required and must be valid');
			node = storage.strip_undefined(node);

			let replaced = false;
			for (let i = 0; i < length(nodes); i++) {
				if (nodes[i].id == node.id) {
					nodes[i] = node;
					replaced = true;
					break;
				}
			}
			if (!replaced)
				push(nodes, node);
			storage.save_nodes(nodes);
			return { ok: true, id: node.id };
		});
	}

	function cmd_import_links(body) {
		let text = (type(body.text) == 'string') ? trim(body.text) : '';
		if (length(text) == 0)
			c.fail_json('invalid_input', 'Share links text is required');
		let parsed = parser.parse_links_batch(text, '');
		if (length(parsed) == 0)
			c.fail_json('invalid_input', 'No valid proxy share links found');
		return c.with_lock(paths.LOCK_FILE, () => {
			let nodes = storage.load_nodes();
			let ids = [];
			let base_sec = c.now_sec();
			let base_ms = c.now_ms() % 10000;
			for (let i = 0; i < length(parsed); i++) {
				let id = sprintf('node-%d-%d-%d', base_sec, base_ms, i);
				let node = storage.normalize_node(parsed[i], id);
				if (!node)
					continue;
				node = storage.strip_undefined(node);
				push(nodes, node);
				push(ids, node.id);
			}
			if (length(ids) == 0)
				c.fail_json('invalid_input', 'No valid proxy share links found');
			storage.save_nodes(nodes);
			return { ok: true, imported: length(ids), ids };
		});
	}

	function cmd_delete_node(body) {
		let id = (type(body.id) == 'string') ? trim(body.id) : '';
		if (length(id) == 0)
			c.fail_json('invalid_input', 'id is required');
		let res = c.with_lock(paths.LOCK_FILE, () => {
			let nodes = storage.load_nodes();
			let next = [];
			for (let n in nodes) {
				if (n.id != id)
					push(next, n);
			}
			storage.save_nodes(next);
			let cfg = storage.load_config();
			let cleared_active = false;
			let need_stop = false;
			let need_reload = false;
			if (cfg.outbound_mode == 'urltest') {
				if (cfg.active_node == id) {
					cfg.active_node = '';
					cleared_active = true;
				}
				if (length(next) == 0 && cfg.enabled) {
					cfg.enabled = false;
					need_stop = true;
				} else if (cfg.enabled) {
					let r = renderer.render_and_write(cfg, next, true);
					need_reload = !!r.ok;
				}
				if (cleared_active || need_stop)
					storage.save_config(cfg);
			} else if (cfg.active_node == id) {
				cfg.active_node = '';
				if (cfg.enabled) {
					cfg.enabled = false;
					need_stop = true;
				}
				storage.save_config(cfg);
				cleared_active = true;
			}
			return { ok: true, id, cleared_active, need_stop, need_reload };
		});
		if (res.need_stop || (res.cleared_active && !res.need_reload && is_running())) {
			apply_service_state(false);
			notify_adblock_sync();
		} else if (res.need_reload && is_running()) {
			apply_service_state(true);
		}
		return { ok: true, id: res.id, cleared_active: res.cleared_active };
	}

	function cmd_select_node(body) {
		let id = (type(body.id) == 'string') ? trim(body.id) : '';
		if (length(id) == 0)
			c.fail_json('invalid_input', 'id is required');
		c.with_lock(paths.LOCK_FILE, () => {
			let nodes = storage.load_nodes();
			let found = false;
			for (let n in nodes) {
				if (n.id == id) {
					found = true;
					break;
				}
			}
			if (!found)
				c.fail_json('not_found', 'Node not found: ' + id);
			let cfg = storage.load_config();
			cfg.outbound_mode = 'manual';
			cfg.active_node = id;
			cfg.enabled = true;
			cfg = storage.save_config(cfg);
			let r = renderer.render_and_write(cfg, nodes, true);
			if (!r.ok)
				c.fail_json(r.code || 'invalid_input', r.message);
		});
		let svc = apply_service_state(true);
		if (!svc.ok)
			c.fail_json('bad_gateway', svc.message);
		notify_adblock_sync();
		return { ok: true, active_node: id, enabled: true };
	}

	function cmd_subscriptions() {
		return { subscriptions: storage.load_subs() };
	}

	function cmd_save_subscription(body) {
		let url = (type(body.url) == 'string') ? trim(body.url) : '';
		if (!c.is_safe_http_url(url))
			c.fail_json('invalid_input', 'Valid http:// or https:// subscription url is required');
		let name = (type(body.name) == 'string' && length(trim(body.name)) > 0) ? trim(body.name) : 'Subscription';
		return c.with_lock(paths.LOCK_FILE, () => {
			let subs = storage.load_subs();
			let id = (type(body.id) == 'string' && length(trim(body.id)) > 0)
				? trim(body.id)
				: sprintf('sub-%d-%d', c.now_sec(), c.now_ms() % 10000);
			let replaced = false;
			for (let i = 0; i < length(subs); i++) {
				if (subs[i].id == id) {
					subs[i] = { id, name, url, updated_ts: subs[i].updated_ts || 0 };
					replaced = true;
					break;
				}
			}
			if (!replaced)
				push(subs, { id, name, url, updated_ts: 0 });
			storage.save_subs(subs);
			return { ok: true, id };
		});
	}

	function cmd_delete_subscription(body) {
		let id = (type(body.id) == 'string') ? trim(body.id) : '';
		if (length(id) == 0)
			c.fail_json('invalid_input', 'id is required');
		let res = c.with_lock(paths.LOCK_FILE, () => {
			let subs = storage.load_subs();
			let next_subs = [];
			for (let s in subs) {
				if (s.id != id)
					push(next_subs, s);
			}
			storage.save_subs(next_subs);
			let prefix = 'sub-' + id + '-';
			let nodes = storage.load_nodes();
			let next_nodes = [];
			let removed_ids = {};
			for (let n in nodes) {
				if (n.sub_id == id || substr(n.id, 0, length(prefix)) == prefix) {
					removed_ids[n.id] = true;
					continue;
				}
				push(next_nodes, n);
			}
			storage.save_nodes(next_nodes);
			let cfg = storage.load_config();
			let cleared_active = false;
			let need_stop = false;
			let need_reload = false;
			if (cfg.outbound_mode == 'urltest') {
				if (length(cfg.active_node) > 0 && removed_ids[cfg.active_node]) {
					cfg.active_node = '';
					cleared_active = true;
				}
				if (length(next_nodes) == 0 && cfg.enabled) {
					cfg.enabled = false;
					need_stop = true;
				} else if (cfg.enabled) {
					let r = renderer.render_and_write(cfg, next_nodes, true);
					need_reload = !!r.ok;
				}
				if (cleared_active || need_stop)
					storage.save_config(cfg);
			} else if (length(cfg.active_node) > 0 && removed_ids[cfg.active_node]) {
				cfg.active_node = '';
				if (cfg.enabled) {
					cfg.enabled = false;
					need_stop = true;
				}
				storage.save_config(cfg);
				cleared_active = true;
			}
			return { ok: true, id, cleared_active, need_stop, need_reload };
		});
		if (res.need_stop || (res.cleared_active && !res.need_reload && is_running())) {
			apply_service_state(false);
			notify_adblock_sync();
		} else if (res.need_reload && is_running()) {
			apply_service_state(true);
		}
		return { ok: true, id: res.id, cleared_active: res.cleared_active };
	}

	// 网络拉取放锁外执行，避免阻塞并发操作；解析成功才在短锁内原子合并（失败或 0 节点保留旧有效节点）
	function run_sync_subscriptions(stream_mode) {
		let subs = storage.load_subs();
		if (stream_mode)
			c.emit_ndjson({ type: 'progress', percent: 5, message: 'Preparing subscription sync' });

		if (length(subs) == 0) {
			let res = { ok: true, synced: 0, imported: 0, failed: 0, errors: [] };
			if (stream_mode) {
				c.emit_ndjson({ type: 'progress', percent: 100, message: 'No subscriptions configured' });
				c.emit_ndjson({ type: 'done', data: res });
				return;
			}
			return res;
		}

		let tmp_dir = sprintf('/tmp/sight-hp-sub-%d', c.now_sec());
		c.mkdir_p(tmp_dir);
		let results = {};
		let errors = [];
		let synced = 0;
		let imported = 0;
		let total = length(subs);

		let caught = null;
		try {
			for (let i = 0; i < total; i++) {
				let sub = subs[i];
				if (stream_mode)
					c.emit_ndjson({ type: 'log', level: 'info', line: 'Fetching subscription: ' + sub.name });
				let tmp_file = sprintf('%s/%d.txt', tmp_dir, i);
				let running_now = !paths.MOCK_MODE && is_running();
				let dl = c.download_file(sub.url, tmp_file, {
					connect_timeout_sec: running_now ? 5 : 10,
					timeout_sec: running_now ? 12 : 25,
					max_bytes: MAX_SUB_BYTES,
					user_agent: 'v2rayN/6.50',
				});
				if (!dl.ok && running_now) {
					if (stream_mode)
						c.emit_ndjson({ type: 'log', level: 'info', line: 'Direct fetch failed; retrying via local proxy' });
					dl = c.download_file(sub.url, tmp_file, {
						connect_timeout_sec: 10,
						timeout_sec: 30,
						max_bytes: MAX_SUB_BYTES,
						proxy: LOCAL_FALLBACK_PROXY,
						user_agent: 'v2rayN/6.50',
					});
				}
				if (!dl.ok) {
					let msg = sprintf('%s: %s', sub.name, dl.error);
					push(errors, msg);
					if (stream_mode)
						c.emit_ndjson({ type: 'log', level: 'warn', line: 'Download failed: ' + msg });
				} else {
					let raw = fs.readfile(tmp_file) || '';
					c.safe_unlink(tmp_file);
					let parsed = parser.parse_subscription_body(raw, sub.id, sub.name);
					if (length(parsed) == 0) {
						let msg = sprintf('%s: no valid proxy nodes found (preserved existing nodes)', sub.name);
						push(errors, msg);
						if (stream_mode)
							c.emit_ndjson({ type: 'log', level: 'warn', line: msg });
					} else {
						results[sub.id] = { nodes: parsed, ts: c.now_sec() };
						synced += 1;
						imported += length(parsed);
						if (stream_mode)
							c.emit_ndjson({ type: 'log', level: 'info', line: sprintf('%s: imported %d nodes', sub.name, length(parsed)) });
					}
				}
				if (stream_mode) {
					let pct = 10 + int(((i + 1) * 80) / total);
					c.emit_ndjson({ type: 'progress', percent: pct, message: sprintf('Processed %d/%d subscriptions', i + 1, total) });
				}
			}
		} catch (e) {
			caught = e;
		}
		for (let f in (fs.glob(tmp_dir + '/*') || []))
			c.safe_unlink(f);
		fs.rmdir(tmp_dir);
		if (caught != null)
			die(caught);

		// 短锁原子合并：仅替换成功同步且解析出有效节点的订阅
		let need_reload_active = false;
		if (synced > 0) {
			need_reload_active = c.with_lock(paths.LOCK_FILE, () => {
				let cur_nodes = storage.load_nodes();
				let next_nodes = [];
				for (let n in cur_nodes) {
					let belong_updated = false;
					for (let sid in keys(results)) {
						let prefix = 'sub-' + sid + '-';
						if (n.sub_id == sid || substr(n.id, 0, length(prefix)) == prefix) {
							belong_updated = true;
							break;
						}
					}
					if (!belong_updated)
						push(next_nodes, n);
				}
				for (let sid in keys(results)) {
					for (let n in results[sid].nodes)
						push(next_nodes, storage.strip_undefined(n));
				}
				storage.save_nodes(next_nodes);

				let cur_subs = storage.load_subs();
				for (let i = 0; i < length(cur_subs); i++) {
					let r = results[cur_subs[i].id];
					if (r)
						cur_subs[i].updated_ts = r.ts;
				}
				storage.save_subs(cur_subs);

				let cfg = storage.load_config();
				if (cfg.enabled && is_running()) {
					let should_rerender = (cfg.outbound_mode == 'urltest');
					if (!should_rerender && length(cfg.active_node) > 0) {
						for (let sid in keys(results)) {
							for (let n in results[sid].nodes) {
								if (n.id == cfg.active_node) {
									should_rerender = true;
									break;
								}
							}
							if (should_rerender)
								break;
						}
					}
					if (should_rerender) {
						let r = renderer.render_and_write(cfg, next_nodes, true);
						return !!r.ok;
					}
				}
				return false;
			});
			if (need_reload_active && !paths.MOCK_MODE) {
				let init_script = paths.INIT_SCRIPT || '/etc/init.d/homeproxy';
				if (c.is_executable(init_script)) {
					if (stream_mode)
						c.emit_ndjson({ type: 'log', level: 'info', line: 'Reloading sing-box with updated active node' });
					c.exec_capture(['env', 'SIGHT_HOMEPROXY_SKIP_RENDER=1', init_script, 'reload'], { quiet_stderr: true });
				}
			}
		}

		let summary = {
			ok: synced > 0 || length(errors) == 0,
			synced,
			imported,
			failed: length(errors),
			errors,
		};
		if (stream_mode) {
			if (!summary.ok) {
				c.emit_ndjson({ type: 'error', code: 'bad_gateway', message: join('; ', errors) });
				exit(1);
			}
			c.emit_ndjson({ type: 'progress', percent: 100, message: 'Subscription sync complete' });
			c.emit_ndjson({ type: 'done', data: summary });
			return;
		}
		if (!summary.ok)
			c.fail_json('bad_gateway', join('; ', errors));
		return summary;
	}

	function cmd_test_node(body) {
		let id = (type(body.id) == 'string') ? trim(body.id) : '';
		let srv = (type(body.server) == 'string') ? replace(trim(body.server), /^\[(.*)\]$/, '$1') : '';
		let port = int(body.server_port || 0);
		if (length(id) > 0) {
			for (let n in storage.load_nodes()) {
				if (n.id == id) {
					srv = n.server;
					port = n.server_port;
					break;
				}
			}
		}
		if (port < 1 || port > 65535)
			port = 443;
		if (length(srv) == 0)
			c.fail_json('invalid_input', 'Node server is required');

		let probe = tcp_probe_ms(srv, port, 3000);
		return {
			ok: probe.ok,
			reachable: probe.ok,
			id,
			server: srv,
			server_port: port,
			latency_ms: probe.latency_ms,
		};
	}

	function probe_proxy_http_ms() {
		if (!is_running())
			return { ok: false, latency_ms: 0, url: '' };
		if (paths.MOCK_MODE)
			return { ok: true, latency_ms: 88, url: 'https://www.gstatic.com/generate_204' };
		let curl = c.find_bin('curl');
		if (!curl)
			return { ok: false, latency_ms: 0, url: '' };
		let env_url = getenv('SIGHT_HOMEPROXY_PROBE_URL');
		let urls = (env_url && length(trim(env_url)) > 0)
			? [trim(env_url)]
			: ['https://www.gstatic.com/generate_204', 'https://cp.cloudflare.com/generate_204'];
		for (let url in urls) {
			let t0 = c.now_ms();
			let r = c.exec_capture([
				curl, '-fsS',
				'--proxy', LOCAL_FALLBACK_PROXY,
				'--connect-timeout', '4',
				'--max-time', '6',
				'-o', '/dev/null',
				'-w', '%{http_code}',
				'--', url
			], { quiet_stderr: true });
			let code = trim(r.stdout);
			if (r.code == 0 && (code == '204' || code == '200')) {
				let dt = c.now_ms() - t0;
				return { ok: true, latency_ms: dt < 1 ? 1 : dt, url };
			}
		}
		return { ok: false, latency_ms: 0, url: urls[0] };
	}

	function cmd_test_connectivity() {
		return probe_proxy_http_ms();
	}

	function is_br_netfilter_iptables_enabled() {
		let env_val = getenv('SIGHT_HOMEPROXY_BR_NETFILTER');
		if (env_val != null && length(env_val) > 0)
			return env_val == '1';
		if (paths.MOCK_MODE)
			return false;
		let v4 = trim(fs.readfile('/proc/sys/net/bridge/bridge-nf-call-iptables') || '');
		let v6 = trim(fs.readfile('/proc/sys/net/bridge/bridge-nf-call-ip6tables') || '');
		return v4 == '1' || v6 == '1';
	}

	function cmd_logs(body) {
		let max_lines = int(body.lines || 200);
		if (max_lines < 10) max_lines = 10;
		if (max_lines > 500) max_lines = 500;
		let ansi_re = regexp(chr(27) + '\\[[0-9;]*[a-zA-Z]', 'g');
		let filter_lines = (raw) => {
			let matched = [];
			if (!raw || length(raw) == 0)
				return matched;
			for (let line in split(trim(raw, '\n'), '\n')) {
				if (match(line, /sing-box|homeproxy/i))
					push(matched, replace(line, ansi_re, ''));
			}
			let start = length(matched) > max_lines ? (length(matched) - max_lines) : 0;
			return slice(matched, start);
		};
		let lines = [];

		if (paths.MOCK_MODE) {
			let mock_log = paths.RUN_DIR + '/mock.log';
			let raw = fs.readfile(mock_log);
			if (raw) {
				let all = split(trim(raw, '\n'), '\n');
				let clean = [];
				for (let l in all)
					push(clean, replace(l, ansi_re, ''));
				let start = length(clean) > max_lines ? (length(clean) - max_lines) : 0;
				lines = slice(clean, start);
			}
		} else {
			// OpenWrt ubox logread 的 -e 仅支持 POSIX BRE（不支持 | 分支）且 -l 先于过滤截断，
			// 因此完整读取环形缓冲后在 ucode 侧用 ERE 过滤并清理 ANSI 颜色转义码
			let logread = c.find_bin('logread');
			if (logread) {
				let r = c.exec_capture([logread], { quiet_stderr: true });
				if (r.code == 0 && length(r.stdout) > 0)
					lines = filter_lines(r.stdout);
			}
		}
		return { lines };
	}

	function cmd_diagnose() {
		let cfg = storage.load_config();
		let running = is_running();
		let dns_ok = running ? (paths.MOCK_MODE ? true : tcp_probe_ms('127.0.0.1', 5353, 800).ok) : false;
		let conn = running ? probe_proxy_http_ms() : { ok: false, latency_ms: 0, url: '' };
		let br_nf_conflict = (cfg.proxy_mode == 'redirect_tproxy') && is_br_netfilter_iptables_enabled();
		let checks = [
			{ name: 'sing_box_binary', ok: paths.MOCK_MODE || c.is_executable(paths.SINGBOX_BIN) },
			{ name: 'nftables_rules', ok: running ? is_nft_table_loaded() : (paths.MOCK_MODE || c.find_bin('nft') != null) },
			{ name: 'generated_config', ok: fs.stat(paths.SINGBOX_CFG) != null },
			{ name: 'service_running', ok: running },
			{ name: 'dns_listener', ok: dns_ok },
			{
				name: 'proxy_connectivity',
				ok: conn.ok,
				latency_ms: conn.ok ? conn.latency_ms : 0,
			},
			{
				name: 'br_netfilter_compat',
				ok: !br_nf_conflict,
			},
		];
		return { checks };
	}

	function cmd_update_rules() {
		storage.ensure_dirs();
		c.emit_ndjson({ type: 'progress', percent: 10, message: 'Preparing ruleset directory' });
		c.emit_ndjson({ type: 'log', level: 'info', line: 'Target directory: ' + paths.RULESET_DIR });

		let changed = 0;
		if (paths.MOCK_MODE) {
			let mock_files = [
				{ name: 'geosite-cn.srs', body: 'SRS-mock-cn\n' },
				{ name: 'geosite-geolocation-!cn.srs', body: 'SRS-mock-noncn\n' },
				{ name: 'geoip-cn.srs', body: 'SRS-mock-geoip\n' },
			];
			for (let mf in mock_files) {
				let dest = paths.RULESET_DIR + '/' + mf.name;
				if ((fs.readfile(dest) || '') != mf.body) {
					c.write_file_atomic(dest, mf.body);
					changed += 1;
				}
			}
			c.emit_ndjson({ type: 'progress', percent: 70, message: 'Verified mock rulesets' });
			c.emit_ndjson({ type: 'log', level: 'info', line: changed > 0 ? 'Updated geosite-cn.srs, geosite-geolocation-!cn.srs and geoip-cn.srs' : 'All rulesets are already up to date; skipped reload' });
		} else {
			let resolve_bases = (raw, defaults) => {
				if (type(raw) == 'string' && length(trim(raw)) > 0) {
					let out = [];
					for (let b in split(raw, ',')) {
						let s = replace(trim(b), /\/+$/, '');
						if (length(s) > 0)
							push(out, s);
					}
					if (length(out) > 0)
						return out;
				}
				return defaults;
			};
			let is_valid_srs = (file_path) => {
				let fp = fs.open(file_path, 'r');
				if (!fp)
					return false;
				let head = fp.read(3) || '';
				fp.close();
				return head == 'SRS';
			};
			let geosite_bases = resolve_bases(paths.GEOSITE_BASE, DEFAULT_GEOSITE_BASES);
			let geoip_bases = resolve_bases(paths.GEOIP_BASE, DEFAULT_GEOIP_BASES);
			let items = [
				{ name: 'geosite-cn.srs', bases: geosite_bases, pct: 40 },
				{ name: 'geosite-geolocation-!cn.srs', bases: geosite_bases, pct: 65 },
				{ name: 'geoip-cn.srs', bases: geoip_bases, pct: 90 },
			];
			let updated = 0;
			for (let item in items) {
				let dest = paths.RULESET_DIR + '/' + item.name;
				let tmp_dest = sprintf('%s/.%s.%d.tmp', paths.RULESET_DIR, item.name, c.now_sec());
				c.emit_ndjson({ type: 'log', level: 'info', line: 'Downloading ' + item.name });
				let ok = false;
				let item_changed = false;
				let last_err = 'All mirrors failed';
				let try_download = (url, proxy) => {
					let dl = c.download_file(url, tmp_dest, {
						connect_timeout_sec: 10,
						timeout_sec: 45,
						max_bytes: MAX_RULESET_BYTES,
						proxy,
					});
					if (!dl.ok) {
						last_err = dl.error;
						return false;
					}
					if (!is_valid_srs(tmp_dest)) {
						c.safe_unlink(tmp_dest);
						last_err = 'Downloaded file is not a valid SRS ruleset';
						return false;
					}
					if (c.files_equal(tmp_dest, dest)) {
						c.safe_unlink(tmp_dest);
						return true;
					}
					if (!fs.rename(tmp_dest, dest)) {
						c.safe_unlink(tmp_dest);
						last_err = 'Failed to replace ' + item.name;
						return false;
					}
					item_changed = true;
					return true;
				};
				// 节点在运行时优先经当前代理节点直连 GitHub 官方源，未启动或节点异常时再按序回落国内镜像
				if (is_running()) {
					let upstream = item.bases[length(item.bases) - 1] + '/' + item.name;
					c.emit_ndjson({ type: 'log', level: 'info', line: 'Fetching ' + item.name + ' from upstream via active proxy node' });
					if (try_download(upstream, LOCAL_FALLBACK_PROXY)) {
						ok = true;
					} else {
						c.emit_ndjson({ type: 'log', level: 'warn', line: 'Proxy fetch failed, falling back to direct mirrors: ' + last_err });
					}
				}
				if (!ok) {
					for (let base in item.bases) {
						let url = base + '/' + item.name;
						if (try_download(url, null)) {
							ok = true;
							break;
						}
						c.emit_ndjson({ type: 'log', level: 'warn', line: sprintf('Mirror failed (%s): %s', base, last_err) });
					}
				}
				c.safe_unlink(tmp_dest);
				if (!ok) {
					c.emit_ndjson({ type: 'error', code: 'bad_gateway', message: sprintf('Failed to download %s: %s', item.name, last_err) });
					exit(1);
				}
				updated += 1;
				if (item_changed)
					changed += 1;
				c.emit_ndjson({ type: 'progress', percent: item.pct, message: (item_changed ? 'Updated ' : 'Unchanged ') + item.name });
			}
			let need_cn_rebuild = !!(fs.stat(paths.RULESET_DIR + '/geoip-cn.srs') && !fs.stat(paths.CN_IPV4_FILE));
			if (changed == 0 && !need_cn_rebuild) {
				c.emit_ndjson({ type: 'log', level: 'info', line: 'All rulesets are already up to date; skipped reload' });
			} else {
				c.emit_ndjson({ type: 'log', level: 'info', line: sprintf('Checked %d ruleset files (%d updated)', updated, changed) });
				let should_reload = c.with_lock(paths.LOCK_FILE, () => {
					if (changed > 0)
						c.safe_unlink(paths.CN_IPV4_FILE);
					renderer.refresh_cn_ipv4_cache(changed > 0);
					let cfg = storage.load_config();
					if (!cfg.enabled || !is_running())
						return false;
					let nodes = storage.load_nodes();
					let r = renderer.render_and_write(cfg, nodes, true);
					return !!r.ok;
				});
				if (should_reload) {
					c.emit_ndjson({ type: 'log', level: 'info', line: 'Reloading sing-box with updated rulesets' });
					let init_script = paths.INIT_SCRIPT || '/etc/init.d/homeproxy';
					if (c.is_executable(init_script))
						c.exec_capture(['env', 'SIGHT_HOMEPROXY_SKIP_RENDER=1', init_script, 'reload'], { quiet_stderr: true });
				}
			}
		}
		c.emit_ndjson({ type: 'progress', percent: 100, message: 'Ruleset update complete' });
		c.emit_ndjson({ type: 'done', data: { updated: changed > 0, changed, ruleset_dir: paths.RULESET_DIR } });
	}

	function cmd_cleanup_uninstall() {
		c.with_lock(paths.LOCK_FILE, () => {
			c.sync_cron_entry(paths.CRON_FILE, 'sight-homeproxy-sub', null, !paths.MOCK_MODE);
			c.sync_cron_entry(paths.CRON_FILE, 'sight-homeproxy-rules', null, !paths.MOCK_MODE);
			if (fs.stat(paths.CONF_FILE) != null) {
				let cfg = storage.load_config();
				if (cfg.enabled) {
					cfg.enabled = false;
					storage.save_config(cfg);
				}
			}
			c.safe_unlink(paths.SINGBOX_CFG);
			c.safe_unlink(paths.NFT_FILE);
			c.safe_unlink(paths.CN_IPV4_FILE);
		});
		// 释放配置锁后停止服务并清理内核 nftables/策略路由，最后通知 adblock-fast 切回 dnsmasq
		apply_service_state(false);
		if (!paths.MOCK_MODE) {
			if (c.find_bin('nft'))
				c.exec_capture(['nft', 'delete', 'table', 'inet', 'sight_homeproxy'], { quiet_stderr: true });
			if (c.find_bin('ip')) {
				for (let i = 0; i < 16; i++) {
					let r = c.exec_capture(['ip', 'rule', 'del', 'fwmark', '0x1', 'table', '100'], { quiet_stderr: true });
					if (r.code != 0)
						break;
				}
				c.exec_capture(['ip', 'route', 'flush', 'table', '100'], { quiet_stderr: true });
			}
		}
		notify_adblock_sync();
		return { ok: true };
	}

	return {
		cmd_status,
		cmd_get_config,
		cmd_save_config,
		cmd_save_sub_schedule,
		cmd_save_rules_schedule,
		cmd_render,
		cmd_apply,
		cmd_service,
		cmd_nodes,
		cmd_save_node,
		cmd_import_links,
		cmd_delete_node,
		cmd_select_node,
		cmd_subscriptions,
		cmd_save_subscription,
		cmd_delete_subscription,
		cmd_sync_subscriptions: () => run_sync_subscriptions(false),
		cmd_sync_subscriptions_stream: () => run_sync_subscriptions(true),
		cmd_test_node,
		cmd_test_connectivity,
		cmd_logs,
		cmd_diagnose,
		cmd_update_rules,
		cmd_cleanup_uninstall,
	};
}

return { create_runtime };
