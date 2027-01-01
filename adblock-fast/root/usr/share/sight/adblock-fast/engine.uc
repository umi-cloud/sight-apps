// Sight Adblock-Fast 核心引擎（OpenWrt 25.12 原生 ucode）：
// - 流式逐行处理 10 万+ 域名（低内存、亚秒级完成，避免 shell 循环超时）
// - 原生 flock + 原子写盘 + 跨应用共享 crontab 锁
// - 支持 pause 到期自动恢复、子域名后缀查询与白名单例外、fw4 check 预校验与卸载清理
'use strict';

import * as fs from 'fs';

const DEFAULT_SOURCES = 'anti-ad,oisd-small';
const MAX_DOWNLOAD_BYTES = 32 * 1024 * 1024;
const LOCAL_PROXY = 'http://127.0.0.1:7890';
const ALLOWED_MODES = { auto: true, dnsmasq: true, singbox_ruleset: true };
const ALLOWED_SCHEDULES = { off: true, daily: true, weekly: true };

// 预编译热路径正则，避免十万行级规则源逐行重复编译开销
const RE_PURE_DOM = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const RE_NUM_TLD = /\.[0-9]+$/;
const RE_AB = /^\|\|([a-zA-Z0-9._-]+)\^(.*)$/;
const RE_AB_SKIP = /(dnsrewrite|denyallow|important=false)/i;
const RE_DM_ALLOW = /^(local|server|address)=\/[^\/]+\/#/i;
const RE_DM = /^(local|server|address)=\/\.?([a-zA-Z0-9._-]+)\//i;
const RE_HOSTS = /^(0\.0\.0\.0|127\.0\.0\.1|::1?|0:0:0:0:0:0:0:0)[[:space:]]+([^[:space:]]+)/;
const SKIP_DOM = {
	'localhost': true,
	'localhost.localdomain': true,
	'localdomain': true,
	'broadcasthost': true,
};

function create_engine(c) {
	const CONF_DIR = getenv('SIGHT_ADBLOCK_DIR') || '/etc/sight-adblock';
	const CONF_FILE = CONF_DIR + '/config.json';
	const STATE_FILE = CONF_DIR + '/state.json';
	const LOCK_FILE = CONF_DIR + '/.lock';
	const DOMAINS_FILE = CONF_DIR + '/blocked_domains.txt';
	const HOMEPROXY_CONF = getenv('SIGHT_HOMEPROXY_CONF') || '/etc/sight-homeproxy/config.json';
	const HOMEPROXY_RULESET_DIR = getenv('SIGHT_HOMEPROXY_RULESET_DIR') || '/etc/sight-homeproxy/ruleset';
	const HOMEPROXY_BIN = getenv('SIGHT_HOMEPROXY_BIN') || '/usr/libexec/sight/homeproxy';
	const SINGBOX_RULESET_JSON = HOMEPROXY_RULESET_DIR + '/adblock.json';
	const SINGBOX_RULESET_BIN = HOMEPROXY_RULESET_DIR + '/adblock.srs';
	const SINGBOX_BIN = getenv('SIGHT_SINGBOX_BIN') || '/usr/bin/sing-box';
	const CRON_FILE = getenv('SIGHT_ADBLOCK_CRON_FILE') || '/etc/crontabs/root';
	const FORCE_DNS_NFT = getenv('SIGHT_ADBLOCK_NFT_FILE') || '/etc/nftables.d/sight-adblock-force-dns.nft';
	const CACHE_DIR = getenv('SIGHT_ADBLOCK_CACHE_DIR') || '/tmp/sight-adblock-cache';
	const MOCK_MODE = (getenv('SIGHT_ADBLOCK_MOCK') || '0') == '1';

	function source_cache_path(src_key) {
		let s = '' + (src_key || '');
		let h = 2166136261;
		for (let i = 0; i < length(s); i++) {
			h = (h ^ ord(s, i)) & 0xffffffff;
			h = ((h * 16777619) & 0xffffffff);
		}
		return sprintf('%s/%08x.txt', CACHE_DIR, h);
	}

	function resolve_preset_urls(env_val, defaults) {
		if (env_val && length(trim(env_val)) > 0) {
			let out = [];
			for (let u in split(env_val, ',')) {
				let s = trim(u);
				if (c.is_safe_http_url(s))
					push(out, s);
			}
			if (length(out) > 0)
				return out;
		}
		return defaults;
	}

	const PRESET_URL_CANDIDATES = {
		'anti-ad': resolve_preset_urls(getenv('SIGHT_ADBLOCK_URL_ANTI_AD'), [
			'https://testingcf.jsdelivr.net/gh/privacy-protection-tools/anti-AD@master/anti-ad-domains.txt',
			'https://fastly.jsdelivr.net/gh/privacy-protection-tools/anti-AD@master/anti-ad-domains.txt',
			'https://cdn.jsdelivr.net/gh/privacy-protection-tools/anti-AD@master/anti-ad-domains.txt',
			'https://anti-ad.net/domains.txt',
			'https://raw.githubusercontent.com/privacy-protection-tools/anti-AD/master/anti-ad-domains.txt',
		]),
		'oisd-small': resolve_preset_urls(getenv('SIGHT_ADBLOCK_URL_OISD_SMALL'), [
			'https://testingcf.jsdelivr.net/gh/sjhgvr/oisd@main/domainswild2_small.txt',
			'https://fastly.jsdelivr.net/gh/sjhgvr/oisd@main/domainswild2_small.txt',
			'https://small.oisd.nl/domainswild2',
			'https://raw.githubusercontent.com/sjhgvr/oisd/main/domainswild2_small.txt',
		]),
		'adguard-dns': resolve_preset_urls(getenv('SIGHT_ADBLOCK_URL_ADGUARD'), [
			'https://testingcf.jsdelivr.net/gh/AdguardTeam/AdguardSDNSFilter@gh-pages/Filters/filter.txt',
			'https://fastly.jsdelivr.net/gh/AdguardTeam/AdguardSDNSFilter@gh-pages/Filters/filter.txt',
			'https://cdn.jsdelivr.net/gh/AdguardTeam/AdguardSDNSFilter@gh-pages/Filters/filter.txt',
			'https://adguardteam.github.io/AdGuardSDNSFilter/Filters/filter.txt',
		]),
	};

	function resolve_dnsmasq_dir() {
		let env_dir = getenv('SIGHT_ADBLOCK_DNSMASQ_DIR');
		if (env_dir && length(env_dir) > 0)
			return env_dir;
		let files = fs.glob('/var/etc/dnsmasq.conf.*') || [];
		for (let path in sort(files)) {
			let raw = fs.readfile(path);
			if (!raw)
				continue;
			for (let line in split(raw, '\n')) {
				let m = match(trim(line), /^conf-dir=(.+)$/);
				if (m && m[1]) {
					let dir = trim(split(m[1], ',')[0]);
					if (length(dir) > 0 && substr(dir, 0, 1) == '/')
						return dir;
				}
			}
		}
		return '/tmp/dnsmasq.d';
	}

	function dnsmasq_conf_path() {
		return resolve_dnsmasq_dir() + '/sight-adblock.conf';
	}

	function default_config() {
		return {
			enabled: false,
			mode: 'auto',
			force_dns: false,
			schedule: 'daily',
			schedule_hour: 4,
			sources: DEFAULT_SOURCES,
			blocked_custom: '',
			allowed_custom: '',
		};
	}

	function normalize_config(raw) {
		let d = default_config();
		if (type(raw) != 'object')
			return d;
		d.enabled = raw.enabled === true;
		if (type(raw.mode) == 'string' && ALLOWED_MODES[raw.mode])
			d.mode = raw.mode;
		d.force_dns = raw.force_dns === true;
		if (type(raw.schedule) == 'string' && ALLOWED_SCHEDULES[raw.schedule])
			d.schedule = raw.schedule;
		if (type(raw.schedule_hour) == 'int' || type(raw.schedule_hour) == 'double') {
			let h = int(raw.schedule_hour);
			if (h >= 0 && h <= 23)
				d.schedule_hour = h;
		}
		if (type(raw.sources) == 'string')
			d.sources = raw.sources;
		if (type(raw.blocked_custom) == 'string')
			d.blocked_custom = raw.blocked_custom;
		if (type(raw.allowed_custom) == 'string')
			d.allowed_custom = raw.allowed_custom;
		return d;
	}

	function load_config() {
		return normalize_config(c.read_json_file(CONF_FILE, default_config()));
	}

	function save_config(cfg) {
		let norm = normalize_config(cfg);
		if (!c.write_json_atomic(CONF_FILE, norm))
			c.fail_json('internal_error', 'Failed to write adblock config');
		return norm;
	}

	function load_state() {
		let st = c.read_json_file(STATE_FILE, {});
		if (type(st) != 'object')
			st = {};
		let source_stats = (type(st.source_stats) == 'object') ? st.source_stats : {};
		return {
			paused_until: (type(st.paused_until) == 'int' || type(st.paused_until) == 'double') ? int(st.paused_until) : 0,
			last_updated_ts: (type(st.last_updated_ts) == 'int' || type(st.last_updated_ts) == 'double') ? int(st.last_updated_ts) : 0,
			blocked_domains: (type(st.blocked_domains) == 'int' || type(st.blocked_domains) == 'double') ? int(st.blocked_domains) : 0,
			source_stats,
		};
	}

	function save_state(st) {
		c.write_json_atomic(STATE_FILE, {
			paused_until: int(st.paused_until || 0),
			last_updated_ts: int(st.last_updated_ts || 0),
			blocked_domains: int(st.blocked_domains || 0),
			source_stats: (type(st.source_stats) == 'object') ? st.source_stats : {},
		});
	}

	function is_homeproxy_active() {
		let hp = c.read_json_file(HOMEPROXY_CONF, null);
		if (type(hp) != 'object' || hp.enabled !== true)
			return false;
		if (MOCK_MODE)
			return true;
		// 实机环境以 sing-box 进程真实在跑为准，避免 HomeProxy 仅残留 enabled/active_node 导致广告过滤两头落空
		let ps = c.exec_capture(['pidof', 'sing-box'], { quiet_stderr: true });
		return ps.code == 0 && length(trim(ps.stdout)) > 0;
	}

	function resolve_effective_mode(configured_mode) {
		if (configured_mode == 'dnsmasq')
			return 'dnsmasq';
		if (configured_mode == 'singbox_ruleset')
			return 'singbox_ruleset';
		return is_homeproxy_active() ? 'singbox_ruleset' : 'dnsmasq';
	}

	function parse_domain_csv(raw) {
		let out = [];
		let seen = {};
		if (type(raw) != 'string' || length(trim(raw)) == 0)
			return out;
		for (let item in split(raw, /[[:space:],;]+/)) {
			let d = c.normalize_domain(item);
			if (d && !seen[d]) {
				seen[d] = true;
				push(out, d);
			}
		}
		return sort(out);
	}

	function domain_suffixes(domain) {
		let parts = split(domain, '.');
		let out = [];
		for (let i = 0; i <= length(parts) - 2; i++)
			push(out, join('.', slice(parts, i)));
		return out;
	}

	function matches_suffix_set(domain, set) {
		if (!set || length(keys(set)) == 0)
			return false;
		for (let suf in domain_suffixes(domain)) {
			if (set[suf])
				return true;
		}
		return false;
	}

	// 严格解析 hosts / AdGuard(||domain^) / dnsmasq(local=/server=/address=) / 纯域名行；
	// 常见纯小写域名走单次正则热路径，十万行级列表可在嵌入式 CPU 上数秒内完成
	function extract_domain_from_line(raw_line) {
		let line = trim(raw_line);
		let len = length(line);
		if (len < 3)
			return null;
		let first = substr(line, 0, 1);
		if (first == '#' || first == '!')
			return null;
		if (len <= 253 && match(line, RE_PURE_DOM)) {
			if (!match(line, RE_NUM_TLD) && !SKIP_DOM[line])
				return line;
			return null;
		}
		// 跳过 AdGuard 例外规则 @@||...
		if (first == '@' && substr(line, 0, 2) == '@@')
			return null;

		let candidate = null;
		if (first == '|') {
			let m_ab = match(line, RE_AB);
			if (!m_ab || (m_ab[2] && match(m_ab[2], RE_AB_SKIP)))
				return null;
			candidate = m_ab[1];
		} else if (index(line, '=/') > 0) {
			// 跳过 dnsmasq 放行规则 local=/domain/# 或 server=/domain/#
			if (match(line, RE_DM_ALLOW))
				return null;
			let m_dm = match(line, RE_DM);
			if (m_dm)
				candidate = m_dm[2];
		} else {
			let no_comment = trim(split(line, '#')[0]);
			let m_hosts = match(no_comment, RE_HOSTS);
			if (m_hosts) {
				candidate = m_hosts[2];
			} else if (index(no_comment, ' ') < 0 && index(no_comment, '\t') < 0 && index(no_comment, '/') < 0) {
				candidate = (substr(no_comment, 0, 2) == '*.') ? substr(no_comment, 2) : no_comment;
			}
		}

		if (!candidate)
			return null;
		let dom = lc(trim(candidate));
		if (substr(dom, length(dom) - 1) == '.')
			dom = replace(dom, /\.+$/, '');
		if (length(dom) < 3 || length(dom) > 253 || !match(dom, RE_PURE_DOM) || match(dom, RE_NUM_TLD) || SKIP_DOM[dom])
			return null;
		return dom;
	}

	function restart_dnsmasq() {
		if (MOCK_MODE)
			return;
		if (c.is_executable('/etc/init.d/dnsmasq'))
			c.exec_capture(['/etc/init.d/dnsmasq', 'restart'], { quiet_stderr: true });
	}

	function notify_homeproxy_reload() {
		if (MOCK_MODE || getenv('SIGHT_SKIP_HOMEPROXY_NOTIFY') == '1')
			return;
		if (c.is_executable(HOMEPROXY_BIN) && is_homeproxy_active()) {
			c.exec_capture([
				'env', 'SIGHT_SKIP_ADBLOCK_NOTIFY=1',
				HOMEPROXY_BIN, 'apply'
			], { quiet_stderr: true });
		}
	}

	function sync_cron(cfg) {
		let line = null;
		if (cfg.enabled && cfg.schedule == 'daily')
			line = sprintf('0 %d * * * /usr/libexec/sight/adblock-fast update-lists >/dev/null 2>&1', cfg.schedule_hour);
		else if (cfg.enabled && cfg.schedule == 'weekly')
			line = sprintf('0 %d * * 0 /usr/libexec/sight/adblock-fast update-lists >/dev/null 2>&1', cfg.schedule_hour);
		c.sync_cron_entry(CRON_FILE, 'sight-adblock-fast', line, !MOCK_MODE);
	}

	function sync_resume_cron(paused_until) {
		if (!paused_until || paused_until <= c.now_sec()) {
			c.sync_cron_entry(CRON_FILE, 'sight-adblock-resume', null, !MOCK_MODE);
			return;
		}
		let tm = localtime(paused_until);
		if (!tm)
			return;
		// 一次性到期恢复任务：到点触发 reconcile-pause 重建规则并自动移除自身 cron 条目
		let line = sprintf(
			'%d %d %d %d * /usr/libexec/sight/adblock-fast reconcile-pause >/dev/null 2>&1',
			tm.min, tm.hour, tm.mday, tm.mon
		);
		c.sync_cron_entry(CRON_FILE, 'sight-adblock-resume', line, !MOCK_MODE);
	}

	function sync_force_dns(cfg, eff_mode, paused) {
		// HomeProxy 联动模式下已由 homeproxy dns_redirect (dstnat - 10) 统一接管，避免重复劫持冲突
		let want = cfg.enabled && !paused && cfg.force_dns && eff_mode == 'dnsmasq';
		let prev = fs.readfile(FORCE_DNS_NFT);

		if (!want) {
			if (prev != null) {
				c.safe_unlink(FORCE_DNS_NFT);
				if (!MOCK_MODE && c.is_executable('/etc/init.d/firewall'))
					c.exec_capture(['/etc/init.d/firewall', 'reload'], { quiet_stderr: true });
			}
			return true;
		}

		let lan_devs = c.detect_lan_devs(getenv('SIGHT_ADBLOCK_LAN_DEVS'));
		let lan_guard = c.format_nft_lan_guard(lan_devs);
		let next =
			'chain sight_adblock_force_dns {\n' +
			'  type nat hook prerouting priority dstnat - 5; policy accept;\n' +
			'  meta mark 0x100 return\n' +
			lan_guard + '\n' +
			'  meta pkttype { broadcast, multicast } return\n' +
			'  udp dport { 67, 68, 546, 547 } return\n' +
			'  meta nfproto { ipv4, ipv6 } meta l4proto { tcp, udp } th dport 53 redirect to :53\n' +
			'}\n';

		if (prev == next)
			return true;

		if (!c.write_file_atomic(FORCE_DNS_NFT, next, 0o644))
			return false;

		if (!MOCK_MODE && c.find_bin('fw4')) {
			let chk = c.exec_capture(['fw4', 'check'], { merge_stderr: true });
			if (chk.code != 0) {
				// 校验失败立即回滚，绝不破坏路由器主防火墙
				if (prev != null)
					c.write_file_atomic(FORCE_DNS_NFT, prev, 0o644);
				else
					c.safe_unlink(FORCE_DNS_NFT);
				return false;
			}
		}

		if (!MOCK_MODE && c.is_executable('/etc/init.d/firewall'))
			c.exec_capture(['/etc/init.d/firewall', 'reload'], { quiet_stderr: true });
		return true;
	}

	// 流式物化规则：仅在内存持有白名单与少量自定义黑名单，逐行读写 10 万+ 域名（<2MB 内存）
	function materialize_rules(cfg, state) {
		let eff = resolve_effective_mode(cfg.mode);
		let now = c.now_sec();
		let paused = state.paused_until > now;
		let dm_conf = dnsmasq_conf_path();
		let had_dm = fs.stat(dm_conf) != null;
		let had_sb = (fs.stat(SINGBOX_RULESET_JSON) != null) || (fs.stat(SINGBOX_RULESET_BIN) != null);

		if (!cfg.enabled || paused) {
			c.safe_unlink(dm_conf);
			c.safe_unlink(SINGBOX_RULESET_JSON);
			c.safe_unlink(SINGBOX_RULESET_BIN);
			if (had_dm)
				restart_dnsmasq();
			sync_force_dns(cfg, eff, paused);
			return { effective_mode: eff, blocked_count: 0, need_homeproxy_reload: had_sb };
		}

		let allowed_list = parse_domain_csv(cfg.allowed_custom);
		let allowed_set = {};
		for (let a in allowed_list)
			allowed_set[a] = true;
		let has_allowed = length(allowed_list) > 0;

		let custom_blocked = parse_domain_csv(cfg.blocked_custom);
		let custom_seen = {};
		for (let b in custom_blocked)
			custom_seen[b] = true;

		let count = 0;
		let need_hp_reload = false;

		if (eff == 'singbox_ruleset') {
			c.safe_unlink(dm_conf);
			if (had_dm)
				restart_dnsmasq();

			c.mkdir_p(HOMEPROXY_RULESET_DIR);
			let tmp_src = sprintf('%s/.adblock.src.%d.json', HOMEPROXY_RULESET_DIR, now);
			let tmp_bin = sprintf('%s/.adblock.bin.%d.srs', HOMEPROXY_RULESET_DIR, now);
			let out = fs.open(tmp_src, 'w', 0o644);
			if (!out)
				c.fail_json('internal_error', 'Failed to open temp sing-box ruleset');

			let caught = null;
			try {
				if (length(allowed_list) > 0) {
					out.write('{\n  "version": 2,\n  "rules": [\n    {\n      "type": "logical",\n      "mode": "and",\n      "rules": [\n        {\n          "domain_suffix": [\n');
				} else {
					out.write('{\n  "version": 2,\n  "rules": [\n    {\n      "domain_suffix": [\n');
				}

				let first = true;
				let batch = [];
				let flush_batch = () => {
					if (length(batch) == 0)
						return;
					if (!first)
						out.write(',\n');
					first = false;
					out.write('            ' + join(',\n            ', batch));
					batch = [];
				};
				let write_entry = (d) => {
					push(batch, '"' + d + '"');
					count += 1;
					if (length(batch) >= 512)
						flush_batch();
				};

				let src_fp = fs.open(DOMAINS_FILE, 'r');
				if (src_fp) {
					let line;
					while ((line = src_fp.read('line')) != null) {
						let d = trim(line);
						if (length(d) == 0 || custom_seen[d] || (has_allowed && matches_suffix_set(d, allowed_set)))
							continue;
						write_entry(d);
					}
					src_fp.close();
				}
				for (let b in custom_blocked) {
					if (has_allowed && matches_suffix_set(b, allowed_set))
						continue;
					write_entry(b);
				}
				flush_batch();

				if (length(allowed_list) > 0) {
					out.write('\n          ]\n        },\n        {\n          "domain_suffix": ');
					out.write(sprintf('%J', allowed_list));
					out.write(',\n          "invert": true\n        }\n      ]\n    }\n  ]\n}\n');
				} else {
					out.write('\n      ]\n    }\n  ]\n}\n');
				}
				out.flush();
				out.close();
				out = null;

				if (count == 0) {
					c.safe_unlink(tmp_src);
					c.safe_unlink(SINGBOX_RULESET_JSON);
					c.safe_unlink(SINGBOX_RULESET_BIN);
				} else if (!MOCK_MODE && c.is_executable(SINGBOX_BIN)) {
					let rc = c.exec_status([SINGBOX_BIN, 'rule-set', 'compile', tmp_src, '-o', tmp_bin]);
					if (rc == 0 && fs.stat(tmp_bin) && fs.stat(tmp_bin).size > 0) {
						fs.rename(tmp_bin, SINGBOX_RULESET_BIN);
						c.safe_unlink(tmp_src);
						c.safe_unlink(SINGBOX_RULESET_JSON);
					} else {
						c.safe_unlink(tmp_bin);
						c.safe_unlink(SINGBOX_RULESET_BIN);
						fs.rename(tmp_src, SINGBOX_RULESET_JSON);
					}
				} else {
					c.safe_unlink(SINGBOX_RULESET_BIN);
					fs.rename(tmp_src, SINGBOX_RULESET_JSON);
				}
			} catch (e) {
				caught = e;
			}
			if (out)
				out.close();
			c.safe_unlink(tmp_src);
			c.safe_unlink(tmp_bin);
			if (caught != null)
				die(caught);

			need_hp_reload = true;
		} else {
			c.safe_unlink(SINGBOX_RULESET_JSON);
			c.safe_unlink(SINGBOX_RULESET_BIN);
			if (had_sb)
				need_hp_reload = true;

			let dm_dir = resolve_dnsmasq_dir();
			c.mkdir_p(dm_dir);
			let tmp_dm = sprintf('%s/.sight-adblock.conf.tmp.%d', dm_dir, now);
			let out = fs.open(tmp_dm, 'w', 0o644);
			if (!out)
				c.fail_json('internal_error', 'Failed to open temp dnsmasq config');

			let caught = null;
			try {
				out.write('# Generated by sight-adblock-fast\n');
				let dm_batch = [];
				let flush_dm = () => {
					if (length(dm_batch) == 0)
						return;
					out.write(join('\n', dm_batch) + '\n');
					dm_batch = [];
				};
				let src_fp = fs.open(DOMAINS_FILE, 'r');
				if (src_fp) {
					let line;
					while ((line = src_fp.read('line')) != null) {
						let d = trim(line);
						if (length(d) == 0 || custom_seen[d] || (has_allowed && matches_suffix_set(d, allowed_set)))
							continue;
						push(dm_batch, 'local=/' + d + '/');
						count += 1;
						if (length(dm_batch) >= 512)
							flush_dm();
					}
					src_fp.close();
				}
				for (let b in custom_blocked) {
					if (has_allowed && matches_suffix_set(b, allowed_set))
						continue;
					push(dm_batch, 'local=/' + b + '/');
					count += 1;
					if (length(dm_batch) >= 512)
						flush_dm();
				}
				flush_dm();
				// 白名单子域名显式放行回上游 DNS（例如拦截 tracker.com 时仍放行 api.tracker.com）
				for (let a in allowed_list)
					out.write('server=/' + a + '/#\n');
				out.flush();
				out.close();
				out = null;

				// 内容完全未变则跳过覆写与 dnsmasq 重启，避免局域网 DNS 抖动
				if (had_dm && c.files_equal(tmp_dm, dm_conf)) {
					c.safe_unlink(tmp_dm);
				} else {
					let dm_bak = sprintf('%s/.sight-adblock.conf.bak.%d', dm_dir, now);
					if (had_dm)
						fs.rename(dm_conf, dm_bak);
					if (!fs.rename(tmp_dm, dm_conf)) {
						if (had_dm)
							fs.rename(dm_bak, dm_conf);
						c.safe_unlink(tmp_dm);
						c.fail_json('internal_error', 'Failed to install dnsmasq adblock config');
					}
					// 实机部署前执行 dnsmasq --test 语法预校验，失败立即回滚防断网
					if (!MOCK_MODE && c.find_bin('dnsmasq')) {
						let chk = c.exec_capture(['dnsmasq', '--test'], { merge_stderr: true });
						if (chk.code != 0) {
							c.safe_unlink(dm_conf);
							if (had_dm)
								fs.rename(dm_bak, dm_conf);
							c.fail_json('internal_error', 'dnsmasq config check failed: ' + trim(chk.stdout));
						}
					}
					c.safe_unlink(dm_bak);
					restart_dnsmasq();
				}
			} catch (e) {
				caught = e;
			}
			if (out)
				out.close();
			c.safe_unlink(tmp_dm);
			if (caught != null)
				die(caught);
		}

		sync_force_dns(cfg, eff, paused);
		state.blocked_domains = count;
		save_state(state);
		return { effective_mode: eff, blocked_count: count, need_homeproxy_reload: need_hp_reload };
	}

	function reconcile_pause_locked() {
		let cfg = load_config();
		let st = load_state();
		if (st.paused_until > 0 && st.paused_until <= c.now_sec()) {
			st.paused_until = 0;
			save_state(st);
			sync_resume_cron(0);
			let mat = materialize_rules(cfg, st);
			return { resumed: true, need_homeproxy_reload: mat.need_homeproxy_reload };
		}
		return { resumed: false, need_homeproxy_reload: false };
	}

	function check_domain_locked(raw_domain) {
		if (type(raw_domain) != 'string' || match(raw_domain, /[[:space:],;]/))
			c.fail_json('invalid_input', 'Please provide a single valid domain name');
		let dom = c.normalize_domain(raw_domain);
		if (!dom)
			c.fail_json('invalid_input', 'Invalid domain name');

		let cfg = load_config();
		let allowed_set = {};
		for (let a in parse_domain_csv(cfg.allowed_custom))
			allowed_set[a] = true;
		if (matches_suffix_set(dom, allowed_set))
			return { domain: dom, result: 'allowed', effective_mode: resolve_effective_mode(cfg.mode) };

		let custom_blocked_set = {};
		for (let b in parse_domain_csv(cfg.blocked_custom))
			custom_blocked_set[b] = true;
		if (matches_suffix_set(dom, custom_blocked_set))
			return { domain: dom, result: 'blocked', effective_mode: resolve_effective_mode(cfg.mode) };

		let target_suffixes = {};
		for (let s in domain_suffixes(dom))
			target_suffixes[s] = true;

		let fp = fs.open(DOMAINS_FILE, 'r');
		if (fp) {
			let line;
			while ((line = fp.read('line')) != null) {
				let d = trim(line);
				if (target_suffixes[d]) {
					fp.close();
					return { domain: dom, result: 'blocked', effective_mode: resolve_effective_mode(cfg.mode) };
				}
			}
			fp.close();
		}
		return { domain: dom, result: 'clean', effective_mode: resolve_effective_mode(cfg.mode) };
	}

	function parse_sources_list(raw) {
		let out = [];
		if (type(raw) != 'string' || length(trim(raw)) == 0)
			return out;
		for (let token in split(raw, ',')) {
			let item = trim(token);
			if (length(item) == 0)
				continue;
			let preset_urls = PRESET_URL_CANDIDATES[item] || null;
			if (preset_urls) {
				push(out, { key: item, label: item, urls: preset_urls });
				continue;
			}
			let label = item;
			let url = item;
			let bar = index(item, '|');
			if (bar > 0) {
				label = trim(substr(item, 0, bar));
				url = trim(substr(item, bar + 1));
			}
			if (c.is_safe_http_url(url))
				push(out, { key: url, label, urls: [url] });
		}
		return out;
	}

	function cmd_status() {
		let out = c.with_lock(LOCK_FILE, () => {
			let rec = reconcile_pause_locked();
			let cfg = load_config();
			let st = load_state();
			let now = c.now_sec();
			let rem = st.paused_until > now ? (st.paused_until - now) : 0;
			let hp_active = is_homeproxy_active();
			let eff = resolve_effective_mode(cfg.mode);
			return {
				need_reload: rec.need_homeproxy_reload,
				payload: {
					enabled: cfg.enabled,
					paused: rem > 0,
					pause_remaining_secs: rem,
					configured_mode: cfg.mode,
					effective_mode: eff,
					homeproxy_active: hp_active,
					blocked_domains: (cfg.enabled && rem == 0) ? st.blocked_domains : 0,
					last_updated_ts: st.last_updated_ts,
					source_stats: st.source_stats,
				},
			};
		});
		if (out.need_reload)
			notify_homeproxy_reload();
		return out.payload;
	}

	function cmd_config() {
		return load_config();
	}

	function cmd_apply(body) {
		let out = c.with_lock(LOCK_FILE, () => {
			let prev = load_config();
			let next = {
				enabled: (type(body.enabled) == 'bool') ? body.enabled : prev.enabled,
				mode: (type(body.mode) == 'string' && ALLOWED_MODES[body.mode]) ? body.mode : prev.mode,
				force_dns: (type(body.force_dns) == 'bool') ? body.force_dns : prev.force_dns,
				schedule: (type(body.schedule) == 'string' && ALLOWED_SCHEDULES[body.schedule]) ? body.schedule : prev.schedule,
				schedule_hour: (type(body.schedule_hour) == 'int' || type(body.schedule_hour) == 'double')
					? int(body.schedule_hour) : prev.schedule_hour,
				sources: (type(body.sources) == 'string') ? body.sources : prev.sources,
				blocked_custom: (type(body.blocked_custom) == 'string') ? body.blocked_custom : prev.blocked_custom,
				allowed_custom: (type(body.allowed_custom) == 'string') ? body.allowed_custom : prev.allowed_custom,
			};
			if (next.schedule_hour < 0 || next.schedule_hour > 23)
				next.schedule_hour = prev.schedule_hour;

			next = save_config(next);
			let st = load_state();
			if (st.paused_until > 0 && st.paused_until <= c.now_sec()) {
				st.paused_until = 0;
				save_state(st);
				sync_resume_cron(0);
			}
			sync_cron(next);
			let mat = materialize_rules(next, st);
			return {
				need_reload: mat.need_homeproxy_reload,
				payload: { ok: true, enabled: next.enabled, effective_mode: mat.effective_mode },
			};
		});
		if (out.need_reload)
			notify_homeproxy_reload();
		return out.payload;
	}

	function cmd_toggle(body) {
		let out = c.with_lock(LOCK_FILE, () => {
			let cfg = load_config();
			cfg.enabled = (type(body.enabled) == 'bool') ? body.enabled : !cfg.enabled;
			cfg = save_config(cfg);
			let st = load_state();
			if (cfg.enabled && st.paused_until > 0) {
				st.paused_until = 0;
				save_state(st);
				sync_resume_cron(0);
			}
			sync_cron(cfg);
			let mat = materialize_rules(cfg, st);
			return {
				need_reload: mat.need_homeproxy_reload,
				payload: { ok: true, enabled: cfg.enabled, effective_mode: mat.effective_mode },
			};
		});
		if (out.need_reload)
			notify_homeproxy_reload();
		return out.payload;
	}

	function cmd_pause(body) {
		if (type(body.minutes) != 'int' && type(body.minutes) != 'double')
			c.fail_json('invalid_input', 'minutes must be an integer between 0 and 10080');
		let minutes = int(body.minutes);
		if (minutes < 0 || minutes > 10080)
			c.fail_json('invalid_input', 'minutes must be between 0 and 10080');
		let out = c.with_lock(LOCK_FILE, () => {
			let cfg = load_config();
			let st = load_state();
			if (minutes == 0) {
				st.paused_until = 0;
			} else {
				st.paused_until = c.now_sec() + minutes * 60;
			}
			save_state(st);
			sync_resume_cron(st.paused_until);
			let mat = materialize_rules(cfg, st);
			let rem = st.paused_until > c.now_sec() ? (st.paused_until - c.now_sec()) : 0;
			return {
				need_reload: mat.need_homeproxy_reload,
				payload: { ok: true, paused: rem > 0, pause_remaining_secs: rem },
			};
		});
		if (out.need_reload)
			notify_homeproxy_reload();
		return out.payload;
	}

	function cmd_sync() {
		let out = c.with_lock(LOCK_FILE, () => {
			let cfg = load_config();
			let st = load_state();
			if (st.paused_until > 0 && st.paused_until <= c.now_sec()) {
				st.paused_until = 0;
				save_state(st);
				sync_resume_cron(0);
			}
			let mat = materialize_rules(cfg, st);
			return {
				need_reload: mat.need_homeproxy_reload,
				payload: { ok: true, effective_mode: mat.effective_mode },
			};
		});
		if (out.need_reload)
			notify_homeproxy_reload();
		return out.payload;
	}

	function cmd_reconcile_pause() {
		let rec = c.with_lock(LOCK_FILE, () => reconcile_pause_locked());
		if (rec.need_homeproxy_reload)
			notify_homeproxy_reload();
		return { ok: true, resumed: rec.resumed };
	}

	function cmd_cleanup_runtime() {
		return c.with_lock(LOCK_FILE, () => {
			let dm_conf = dnsmasq_conf_path();
			let had_dm = fs.stat(dm_conf) != null;
			c.safe_unlink(dm_conf);
			c.safe_unlink(SINGBOX_RULESET_JSON);
			c.safe_unlink(SINGBOX_RULESET_BIN);
			if (fs.stat(FORCE_DNS_NFT) != null) {
				c.safe_unlink(FORCE_DNS_NFT);
				if (!MOCK_MODE && c.is_executable('/etc/init.d/firewall'))
					c.exec_capture(['/etc/init.d/firewall', 'reload'], { quiet_stderr: true });
			}
			if (had_dm)
				restart_dnsmasq();
			return { ok: true };
		});
	}

	function cmd_cleanup_uninstall() {
		let state = c.with_lock(LOCK_FILE, () => {
			c.sync_cron_entry(CRON_FILE, 'sight-adblock-fast', null, !MOCK_MODE);
			c.sync_cron_entry(CRON_FILE, 'sight-adblock-resume', null, !MOCK_MODE);
			if (fs.stat(CONF_FILE) != null) {
				let cfg = load_config();
				if (cfg.enabled) {
					cfg.enabled = false;
					save_config(cfg);
				}
			}
			let dm_conf = dnsmasq_conf_path();
			let had_dm = fs.stat(dm_conf) != null;
			let had_sb = (fs.stat(SINGBOX_RULESET_JSON) != null) || (fs.stat(SINGBOX_RULESET_BIN) != null);
			let had_nft = fs.stat(FORCE_DNS_NFT) != null;
			c.safe_unlink(dm_conf);
			c.safe_unlink(SINGBOX_RULESET_JSON);
			c.safe_unlink(SINGBOX_RULESET_BIN);
			c.safe_unlink(DOMAINS_FILE);
			c.safe_unlink(STATE_FILE);
			c.safe_unlink(FORCE_DNS_NFT);
			for (let cf in (fs.glob(CACHE_DIR + '/*.txt') || []))
				c.safe_unlink(cf);
			return { had_dm, had_sb, had_nft };
		});
		if (state.had_nft && !MOCK_MODE && c.is_executable('/etc/init.d/firewall'))
			c.exec_capture(['/etc/init.d/firewall', 'reload'], { quiet_stderr: true });
		if (state.had_dm)
			restart_dnsmasq();
		if (state.had_sb)
			notify_homeproxy_reload();
		return { ok: true };
	}

	function is_html_file(file_path) {
		let fp = fs.open(file_path, 'r');
		if (!fp)
			return true;
		let head = lc(trim(fp.read(512) || ''));
		fp.close();
		return substr(head, 0, 9) == '<!doctype' || substr(head, 0, 5) == '<html' || substr(head, 0, 5) == '<?xml';
	}

	function cmd_update_lists() {
		c.mkdir_p(CONF_DIR);
		let init_cfg = load_config();
		let prev_state = load_state();
		let sources = parse_sources_list(init_cfg.sources);
		let next_source_stats = {};
		c.emit_ndjson({ type: 'progress', percent: 10, message: 'Preparing blocklist sources' });

		// 网络下载、解析与去重剪枝在锁外执行，避免阻塞前台 status 轮询触发 Lock timeout
		let prepared_file = null;
		let prepared_empty = false;
		let tmp_dir = null;
		let failed_sources = [];

		let copy_file_to_fp = (src_path, dst_fp) => {
			let rf = fs.open(src_path, 'r');
			if (!rf)
				return 0;
			let count = 0;
			let buf = [];
			let line;
			while ((line = rf.read('line')) != null) {
				let d = trim(line);
				if (length(d) == 0)
					continue;
				push(buf, d);
				count += 1;
				if (length(buf) >= 512) {
					dst_fp.write(join('\n', buf) + '\n');
					buf = [];
				}
			}
			if (length(buf) > 0)
				dst_fp.write(join('\n', buf) + '\n');
			rf.close();
			return count;
		};

		let save_source_cache = (src_key, src_parsed_path) => {
			if (!c.mkdir_p(CACHE_DIR))
				return;
			let dst = source_cache_path(src_key);
			let tmp_c = dst + '.tmp';
			let rf = fs.open(src_parsed_path, 'r');
			let wf = fs.open(tmp_c, 'we', 0o644);
			if (!rf || !wf) {
				if (rf) rf.close();
				if (wf) wf.close();
				c.safe_unlink(tmp_c);
				return;
			}
			let ok = true;
			let chunk;
			while ((chunk = rf.read(65536)) != null && length(chunk) > 0) {
				if (wf.write(chunk) != length(chunk)) {
					ok = false;
					break;
				}
			}
			rf.close();
			if (ok) wf.flush();
			wf.close();
			if (ok)
				fs.rename(tmp_c, dst);
			else
				c.safe_unlink(tmp_c);
		};

		if (MOCK_MODE) {
			c.emit_ndjson({ type: 'log', level: 'info', line: 'Mock updating sources: ' + init_cfg.sources });
			tmp_dir = sprintf('/tmp/sight-adblock-upd-%d', c.now_sec());
			c.mkdir_p(tmp_dir);
			prepared_file = tmp_dir + '/sorted.txt';
			let mock_domains = ['ads.example.com', 'tracker.example.net', 'telemetry.example.org'];
			c.write_file_atomic(prepared_file, join('\n', mock_domains) + '\n');
			let now_ts = c.now_sec();
			for (let src in sources) {
				next_source_stats[src.key] = { ok: true, cached: false, count: length(mock_domains), updated_ts: now_ts, error: '' };
			}
			c.emit_ndjson({ type: 'progress', percent: 70, message: 'Processed mock rules' });
		} else if (length(sources) == 0) {
			c.emit_ndjson({ type: 'log', level: 'info', line: 'No remote sources configured; applying custom rules only' });
			prepared_empty = true;
			c.emit_ndjson({ type: 'progress', percent: 70, message: 'Cleared remote list cache' });
		} else {
			tmp_dir = sprintf('/tmp/sight-adblock-upd-%d', c.now_sec());
			c.mkdir_p(tmp_dir);
			let tmp_raw = tmp_dir + '/raw.txt';
			let tmp_src_parsed = tmp_dir + '/src_parsed.txt';
			let tmp_parsed = tmp_dir + '/parsed.txt';
			let tmp_sorted = tmp_dir + '/sorted.txt';
			let parsed_fp = null;

			let cleanup_upd = () => {
				if (parsed_fp) {
					parsed_fp.close();
					parsed_fp = null;
				}
				c.safe_unlink(tmp_raw);
				c.safe_unlink(tmp_src_parsed);
				c.safe_unlink(tmp_parsed);
				c.safe_unlink(tmp_sorted);
				if (tmp_dir)
					fs.rmdir(tmp_dir);
			};

			let caught = null;
			try {
				parsed_fp = fs.open(tmp_parsed, 'w', 0o644);
				if (!parsed_fp) {
					cleanup_upd();
					c.emit_ndjson({ type: 'error', code: 'internal_error', message: 'Failed to create temp buffer' });
					exit(1);
				}

				let try_fetch_source = (src_key, label, url, proxy) => {
					let dl = c.download_file(url, tmp_raw, {
						connect_timeout_sec: 8,
						timeout_sec: 25,
						max_bytes: MAX_DOWNLOAD_BYTES,
						proxy,
					});
					if (!dl.ok)
						return { ok: false, error: dl.error };
					if (is_html_file(tmp_raw)) {
						c.safe_unlink(tmp_raw);
						return { ok: false, error: 'Downloaded file looks like HTML instead of a blocklist' };
					}
					c.emit_ndjson({
						type: 'log',
						level: 'info',
						line: sprintf('Downloaded %s (%d KB), parsing domains...', label, int((dl.size + 1023) / 1024)),
					});
					let rf = fs.open(tmp_raw, 'r');
					let sf = fs.open(tmp_src_parsed, 'w', 0o644);
					if (!rf || !sf) {
						if (rf) rf.close();
						if (sf) sf.close();
						c.safe_unlink(tmp_raw);
						c.safe_unlink(tmp_src_parsed);
						return { ok: false, error: 'Failed to parse downloaded blocklist' };
					}
					let added = 0;
					let buf = [];
					let line;
					while ((line = rf.read('line')) != null) {
						let dom = extract_domain_from_line(line);
						if (dom) {
							push(buf, dom);
							added += 1;
							if (length(buf) >= 512) {
								sf.write(join('\n', buf) + '\n');
								buf = [];
							}
						}
					}
					if (length(buf) > 0)
						sf.write(join('\n', buf) + '\n');
					rf.close();
					sf.flush();
					sf.close();
					c.safe_unlink(tmp_raw);
					if (added == 0) {
						c.safe_unlink(tmp_src_parsed);
						return { ok: false, error: 'No valid domains parsed from source' };
					}
					// 将本次成功解析结果写入 RAM tmpfs 分源缓存，单源临时超时时可保底沿用
					save_source_cache(src_key, tmp_src_parsed);
					let copy_rf = fs.open(tmp_src_parsed, 'r');
					if (copy_rf) {
						let chunk;
						while ((chunk = copy_rf.read(65536)) != null && length(chunk) > 0)
							parsed_fp.write(chunk);
						copy_rf.close();
					}
					c.safe_unlink(tmp_src_parsed);
					return { ok: true, added };
				};

				let ok_count = 0;
				let total = length(sources);
				let hp_active = is_homeproxy_active();
				for (let i = 0; i < total; i++) {
					let src = sources[i];
					c.emit_ndjson({ type: 'log', level: 'info', line: 'Downloading source: ' + src.label });
					let res = { ok: false, error: 'All mirrors failed' };

					// HomeProxy 在运行时优先经本地代理拉取官方源，失败后再按序回落国内镜像与直连
					if (hp_active) {
						let upstream = src.urls[length(src.urls) - 1];
						c.emit_ndjson({ type: 'log', level: 'info', line: sprintf('Fetching %s via local proxy (%s)', src.label, upstream) });
						res = try_fetch_source(src.key, src.label, upstream, LOCAL_PROXY);
						if (!res.ok)
							c.emit_ndjson({ type: 'log', level: 'warn', line: 'Proxy fetch failed, falling back to direct mirrors: ' + res.error });
					}
					if (!res.ok) {
						for (let u in src.urls) {
							res = try_fetch_source(src.key, src.label, u, null);
							if (res.ok)
								break;
							c.emit_ndjson({ type: 'log', level: 'warn', line: sprintf('Mirror failed (%s): %s', u, res.error) });
						}
					}

					let prev_stat = prev_state.source_stats ? prev_state.source_stats[src.key] : null;
					if (res.ok) {
						ok_count += 1;
						next_source_stats[src.key] = {
							ok: true,
							cached: false,
							count: res.added,
							updated_ts: c.now_sec(),
							error: '',
						};
						let pct = 15 + int(((i + 1) * 55) / total);
						c.emit_ndjson({ type: 'progress', percent: pct, message: sprintf('Parsed %d entries from %s', res.added, src.label) });
					} else {
						push(failed_sources, src.label);
						let cache_file = source_cache_path(src.key);
						let cached_count = (fs.stat(cache_file) && fs.stat(cache_file).size > 0)
							? copy_file_to_fp(cache_file, parsed_fp)
							: 0;
						if (cached_count > 0) {
							ok_count += 1;
							next_source_stats[src.key] = {
								ok: false,
								cached: true,
								count: cached_count,
								updated_ts: (prev_stat && prev_stat.updated_ts) ? prev_stat.updated_ts : 0,
								error: res.error,
							};
							c.emit_ndjson({
								type: 'log',
								level: 'warn',
								line: sprintf('Failed to fetch %s; reused %d cached domains (%s)', src.label, cached_count, res.error),
							});
						} else {
							next_source_stats[src.key] = {
								ok: false,
								cached: false,
								count: 0,
								updated_ts: (prev_stat && prev_stat.updated_ts) ? prev_stat.updated_ts : 0,
								error: res.error,
							};
							c.emit_ndjson({ type: 'log', level: 'warn', line: sprintf('Failed to download %s: %s', src.label, res.error) });
						}
					}
				}
				parsed_fp.flush();
				parsed_fp.close();
				parsed_fp = null;

				if (ok_count == 0) {
					c.with_lock(LOCK_FILE, () => {
						let st = load_state();
						st.source_stats = next_source_stats;
						save_state(st);
					});
					cleanup_upd();
					c.emit_ndjson({ type: 'error', code: 'bad_gateway', message: 'Failed to download any configured blocklist source' });
					exit(1);
				}

				c.emit_ndjson({ type: 'progress', percent: 78, message: 'Deduplicating and pruning redundant subdomains' });
				// 使用空格(ASCII 32 < '-' 45)作为倒序标签分隔符：所有子域必然紧随父域之后，
				// 单遍线性扫描即可等价剔除被父域覆盖的冗余子域，同时兼容无 sort -o 的 OpenWrt BusyBox
				let sort_script = c.find_bin('awk')
					? 'LC_ALL=C awk -F. \'{out=$NF; for(i=NF-1;i>=1;i--) out=out" "$i; print out}\' "$1" | LC_ALL=C sort -u | LC_ALL=C awk \'{if(prev!="" && index($0, prev" ")==1) next; prev=$0; n=split($0,a," "); out=a[n]; for(i=n-1;i>=1;i--) out=out"."a[i]; print out}\' | LC_ALL=C sort > "$2"'
					: 'LC_ALL=C sort -u "$1" > "$2"';
				let sort_cmd = c.exec_capture(['sh', '-c', sort_script, '_', tmp_parsed, tmp_sorted], { merge_stderr: true });
				c.safe_unlink(tmp_parsed);
				if (sort_cmd.code != 0) {
					cleanup_upd();
					c.emit_ndjson({ type: 'error', code: 'internal_error', message: 'Failed to sort domains: ' + trim(sort_cmd.stdout) });
					exit(1);
				}
				let sorted_st = fs.stat(tmp_sorted);
				if (!sorted_st || sorted_st.size <= 0) {
					cleanup_upd();
					c.emit_ndjson({ type: 'error', code: 'internal_error', message: 'Sorted domains file is missing or empty' });
					exit(1);
				}
				prepared_file = tmp_sorted;
			} catch (e) {
				caught = e;
			}
			if (caught != null) {
				cleanup_upd();
				die(caught);
			}
		}

		// 短锁原子落盘与物化规则：若域名列表未变且目标规则已就绪则跳过重写与服务重启，保护闪存且零断流
		let done_res = c.with_lock(LOCK_FILE, () => {
			c.mkdir_p(CONF_DIR);
			let cfg = load_config();
			let st = load_state();
			let now = c.now_sec();
			let eff = resolve_effective_mode(cfg.mode);
			let paused = st.paused_until > now;

			let domains_unchanged = false;
			if (prepared_empty) {
				let cur_st = fs.stat(DOMAINS_FILE);
				domains_unchanged = !cur_st || cur_st.size == 0;
			} else if (prepared_file) {
				domains_unchanged = c.files_equal(prepared_file, DOMAINS_FILE);
			}

			let has_active_artifact = !cfg.enabled || paused || (
				eff == 'singbox_ruleset'
					? (fs.stat(SINGBOX_RULESET_BIN) != null || fs.stat(SINGBOX_RULESET_JSON) != null)
					: (fs.stat(dnsmasq_conf_path()) != null)
			);

			if (domains_unchanged && has_active_artifact) {
				if (prepared_file)
					c.safe_unlink(prepared_file);
				if (tmp_dir)
					fs.rmdir(tmp_dir);
				st.last_updated_ts = now;
				st.source_stats = next_source_stats;
				save_state(st);
				c.emit_ndjson({ type: 'log', level: 'info', line: 'Blocklist unchanged; skipped rewrite and service reload' });
				return {
					mat: { effective_mode: eff, blocked_count: st.blocked_domains, need_homeproxy_reload: false },
					last_updated_ts: st.last_updated_ts,
					unchanged: true,
				};
			}

			if (prepared_empty) {
				c.write_file_atomic(DOMAINS_FILE, '');
			} else if (prepared_file) {
				if (!fs.rename(prepared_file, DOMAINS_FILE)) {
					let dest_tmp = sprintf('%s/.domains.tmp.%d', CONF_DIR, c.now_sec());
					let rf = fs.open(prepared_file, 'r');
					if (!rf) {
						let err = fs.error() || 'open failed';
						c.safe_unlink(prepared_file);
						if (tmp_dir) fs.rmdir(tmp_dir);
						c.emit_ndjson({ type: 'error', code: 'internal_error', message: sprintf('Failed to read sorted domains (%s): %s', prepared_file, err) });
						exit(1);
					}
					let wf = fs.open(dest_tmp, 'we', 0o644);
					if (!wf) {
						let err = fs.error() || 'open failed';
						rf.close();
						c.safe_unlink(dest_tmp);
						c.safe_unlink(prepared_file);
						if (tmp_dir) fs.rmdir(tmp_dir);
						c.emit_ndjson({ type: 'error', code: 'internal_error', message: sprintf('Failed to create temp domains (%s): %s', dest_tmp, err) });
						exit(1);
					}
					let write_err = null;
					let chunk;
					while ((chunk = rf.read(65536)) != null && length(chunk) > 0) {
						let written = wf.write(chunk);
						if (written != length(chunk)) {
							write_err = fs.error() || 'short write';
							break;
						}
					}
					rf.close();
					if (!write_err)
						wf.flush();
					wf.close();
					c.safe_unlink(prepared_file);
					if (write_err) {
						c.safe_unlink(dest_tmp);
						if (tmp_dir) fs.rmdir(tmp_dir);
						c.emit_ndjson({ type: 'error', code: 'internal_error', message: sprintf('Failed to write domains list (%s): %s', dest_tmp, write_err) });
						exit(1);
					}
					if (!fs.rename(dest_tmp, DOMAINS_FILE)) {
						let err = fs.error() || 'rename failed';
						c.safe_unlink(dest_tmp);
						if (tmp_dir) fs.rmdir(tmp_dir);
						c.emit_ndjson({ type: 'error', code: 'internal_error', message: sprintf('Failed to finalize domains list (%s): %s', DOMAINS_FILE, err) });
						exit(1);
					}
				}
			}
			if (tmp_dir)
				fs.rmdir(tmp_dir);

			st.last_updated_ts = now;
			st.source_stats = next_source_stats;
			save_state(st);
			c.emit_ndjson({ type: 'progress', percent: 90, message: 'Materializing filtering rules' });
			let mat = materialize_rules(cfg, st);
			return { mat, last_updated_ts: st.last_updated_ts, unchanged: false };
		});

		if (done_res && done_res.mat && done_res.mat.need_homeproxy_reload)
			notify_homeproxy_reload();
		c.emit_ndjson({ type: 'progress', percent: 100, message: 'Blocklist update complete' });
		c.emit_ndjson({
			type: 'done',
			data: {
				updated: !done_res.unchanged,
				unchanged: !!done_res.unchanged,
				effective_mode: done_res.mat.effective_mode,
				blocked_domains: done_res.mat.blocked_count,
				last_updated_ts: done_res.last_updated_ts,
				failed_sources,
			},
		});
	}

	return {
		cmd_status,
		cmd_config,
		cmd_apply,
		cmd_toggle,
		cmd_pause,
		cmd_sync,
		cmd_reconcile_pause,
		cmd_cleanup_runtime,
		cmd_cleanup_uninstall,
		cmd_update_lists,
		check_domain: (domain) => c.with_lock(LOCK_FILE, () => check_domain_locked(domain)),
	};
}

return { create_engine };
