// Sight 形态 1（mode: "exec"）应用公共 ucode 运行时基座：
// 提供统一 JSON I/O、flock 并发锁、原子写盘、跨应用共享 crontab 锁、安全 HTTP 下载、
// Base64/URL 解码与 OpenWrt fw4 局域网接口探测。
'use strict';

import * as fs from 'fs';

let _tmp_seq = 0;

function unique_suffix() {
	_tmp_seq += 1;
	let c = clock(true);
	if (type(c) == 'array' && length(c) >= 2)
		return sprintf('%d.%d.%d', c[0], c[1], _tmp_seq);
	return sprintf('%d.%d', time(), _tmp_seq);
}

function now_sec() {
	return time();
}

function now_ms() {
	let c = clock(true);
	if (type(c) == 'array' && length(c) >= 2)
		return c[0] * 1000 + int(c[1] / 1000000);
	return time() * 1000;
}

function emit_json(obj) {
	fs.stdout.write(sprintf('%J\n', obj));
	fs.stdout.flush();
}

function emit_ndjson(obj) {
	fs.stdout.write(sprintf('%J\n', obj));
	fs.stdout.flush();
}

function fail_json(code, message, exit_code) {
	emit_json({ code: code || 'internal_error', message: message || 'Operation failed' });
	exit(exit_code || 1);
}

function read_stdin_json() {
	let raw = fs.stdin.read('all');
	if (raw == null)
		return {};
	let trimmed = trim(raw);
	if (length(trimmed) == 0)
		return {};
	let parsed;
	try {
		parsed = json(trimmed);
	} catch (e) {
		fail_json('invalid_input', 'Malformed JSON request body');
	}
	if (type(parsed) != 'object')
		fail_json('invalid_input', 'Request body must be a JSON object');
	return parsed;
}

function mkdir_p(dir_path) {
	if (!dir_path || dir_path == '/' || dir_path == '.')
		return true;
	let st = fs.stat(dir_path);
	if (st && st.type == 'directory')
		return true;
	let parent = fs.dirname(dir_path);
	if (parent && parent != dir_path)
		mkdir_p(parent);
	fs.mkdir(dir_path, 0o755);
	st = fs.stat(dir_path);
	return !!(st && st.type == 'directory');
}

function safe_unlink(path) {
	if (!path)
		return;
	fs.unlink(path);
}

// 逐块比对两文件内容是否完全一致（先比大小再 64KB 分块，零子进程开销、低内存）
function files_equal(path_a, path_b) {
	let sa = fs.stat(path_a);
	let sb = fs.stat(path_b);
	if (!sa || !sb || sa.type != 'file' || sb.type != 'file')
		return false;
	if (sa.size != sb.size)
		return false;
	if (sa.size == 0)
		return true;
	let fa = fs.open(path_a, 'r');
	let fb = fs.open(path_b, 'r');
	if (!fa || !fb) {
		if (fa) fa.close();
		if (fb) fb.close();
		return false;
	}
	let eq = true;
	while (true) {
		let ca = fa.read(65536);
		let cb = fb.read(65536);
		if (ca != cb) {
			eq = false;
			break;
		}
		if (ca == null || length(ca) == 0)
			break;
	}
	fa.close();
	fb.close();
	return eq;
}

function with_lock(lock_path, fn, timeout_ms) {
	mkdir_p(fs.dirname(lock_path));
	// 使用 'ae'（O_CLOEXEC | O_APPEND | O_CREAT），确保子进程绝不继承锁文件描述符，避免父进程被强杀后孤儿进程永久占锁
	let fh = fs.open(lock_path, 'ae', 0o600);
	if (!fh)
		fail_json('internal_error', 'Failed to open lock file: ' + lock_path);

	let max_wait = int(timeout_ms || getenv('SIGHT_LOCK_TIMEOUT_MS') || 15000);
	if (max_wait < 50)
		max_wait = 50;
	let deadline = now_ms() + max_wait;
	let locked = false;
	while (true) {
		if (fh.lock('xn')) {
			locked = true;
			break;
		}
		if (now_ms() >= deadline)
			break;
		sleep(50);
	}
	if (!locked) {
		fh.close();
		fail_json('conflict', 'Lock timeout: ' + lock_path);
	}

	let res;
	let caught = null;
	try {
		res = fn();
	} catch (e) {
		caught = e;
	}
	fh.lock('u');
	fh.close();
	if (caught != null)
		die(caught);
	return res;
}

function write_file_atomic(path, content, mode) {
	let dir = fs.dirname(path);
	mkdir_p(dir);
	let tmp = sprintf('%s/.tmp.%s', dir, unique_suffix());
	let fh = fs.open(tmp, 'we', mode || 0o644);
	if (!fh)
		return false;
	let ok = true;
	if (content != null && length(content) > 0) {
		let written = fh.write(content);
		if (written != length(content))
			ok = false;
	}
	if (ok)
		fh.flush();
	fh.close();
	if (!ok || !fs.rename(tmp, path)) {
		fs.unlink(tmp);
		return false;
	}
	return true;
}

function read_json_file(path, fallback, strict) {
	let raw = fs.readfile(path);
	if (raw == null)
		return fallback;
	let trimmed = trim(raw);
	if (length(trimmed) == 0)
		return fallback;
	try {
		let parsed = json(trimmed);
		if (parsed == null)
			return fallback;
		return parsed;
	} catch (e) {
		if (strict)
			die('Invalid JSON in ' + path + ': ' + e);
		return fallback;
	}
}

function write_json_atomic(path, data, mode) {
	return write_file_atomic(path, sprintf('%.2J\n', data), mode || 0o644);
}

function shell_quote(arg) {
	let s = '' + (arg == null ? '' : arg);
	if (index(s, chr(0)) >= 0)
		die('NUL byte is not allowed in command argument');
	return "'" + replace(s, "'", "'\\''") + "'";
}

function is_executable(path) {
	if (!path)
		return false;
	let st = fs.stat(path);
	if (!st || st.type != 'file')
		return false;
	return fs.access(path, 'x') === true;
}

function find_bin(name) {
	if (!name)
		return null;
	if (index(name, '/') >= 0)
		return is_executable(name) ? name : null;
	let path_env = getenv('PATH') || '/usr/sbin:/usr/bin:/sbin:/bin';
	for (let dir in split(path_env, ':')) {
		if (!dir)
			continue;
		let full = dir + '/' + name;
		if (is_executable(full))
			return full;
	}
	return null;
}

function exec_capture(argv, opts) {
	if (type(argv) != 'array' || length(argv) == 0)
		return { code: 127, stdout: '' };
	let parts = [];
	for (let a in argv)
		push(parts, shell_quote(a));
	let cmd = join(' ', parts);
	if (opts && opts.merge_stderr)
		cmd += ' 2>&1';
	else if (opts && opts.quiet_stderr)
		cmd += ' 2>/dev/null';
	let p = fs.popen(cmd, 'r');
	if (!p)
		return { code: 127, stdout: '' };
	let out = p.read('all') || '';
	let rc = p.close();
	return { code: rc, stdout: out };
}

function exec_status(argv) {
	if (type(argv) != 'array' || length(argv) == 0)
		return 127;
	let rc = system(argv);
	return rc == null ? 127 : rc;
}

function is_safe_http_url(url) {
	if (type(url) != 'string')
		return false;
	if (length(url) == 0 || length(url) > 2048)
		return false;
	if (!match(url, /^https?:\/\/[^\/"'<>\\[:space:][:cntrl:]]+/))
		return false;
	if (match(url, /[[:cntrl:]"'\\]/))
		return false;
	return true;
}

function download_file(url, dest_path, opts) {
	if (!is_safe_http_url(url))
		return { ok: false, error: 'Invalid URL' };
	let timeout_sec = (opts && opts.timeout_sec) ? int(opts.timeout_sec) : 60;
	let connect_timeout_sec = (opts && opts.connect_timeout_sec) ? int(opts.connect_timeout_sec) : 15;
	let max_bytes = (opts && opts.max_bytes) ? int(opts.max_bytes) : (64 * 1024 * 1024);
	let proxy_url = (opts && type(opts.proxy) == 'string' && match(opts.proxy, /^(socks5h?|http):\/\/127\.0\.0\.1:[0-9]{1,5}$/))
		? opts.proxy
		: null;
	let user_agent = (opts && type(opts.user_agent) == 'string' && length(trim(opts.user_agent)) > 0 && !match(opts.user_agent, /[[:cntrl:]]/))
		? trim(opts.user_agent)
		: null;
	let dir = fs.dirname(dest_path);
	mkdir_p(dir);
	let tmp = sprintf('%s/.dl.%s', dir, unique_suffix());

	let curl = find_bin('curl');
	let uclient = find_bin('uclient-fetch');
	let rc = 127;
	if (curl) {
		let argv = [
			curl, '-fsSL',
			'--proto', '=http,https',
			'--proto-redir', '=http,https',
			'--max-redirs', '5',
			'--connect-timeout', '' + connect_timeout_sec,
			'--max-time', '' + timeout_sec,
			'--speed-limit', '1024',
			'--speed-time', '12',
			'--max-filesize', '' + max_bytes,
		];
		if (user_agent) {
			push(argv, '-A');
			push(argv, user_agent);
		}
		if (proxy_url) {
			push(argv, '--proxy');
			push(argv, proxy_url);
		}
		push(argv, '-o', tmp, '--', url);
		let r = exec_capture(argv, { merge_stderr: true });
		rc = r.code;
		if (rc != 0) {
			safe_unlink(tmp);
			return { ok: false, error: trim(r.stdout) || ('curl exited with code ' + rc) };
		}
	} else if (uclient && !proxy_url) {
		let argv = [uclient, '-q', '-T', '' + timeout_sec];
		if (user_agent) {
			push(argv, '-U');
			push(argv, user_agent);
		}
		push(argv, '-O', tmp, '--', url);
		let r = exec_capture(argv, { merge_stderr: true });
		rc = r.code;
		if (rc != 0) {
			safe_unlink(tmp);
			return { ok: false, error: trim(r.stdout) || ('uclient-fetch exited with code ' + rc) };
		}
	} else {
		return { ok: false, error: 'Neither curl nor uclient-fetch is available' };
	}

	let st = fs.stat(tmp);
	if (!st || st.size <= 0 || st.size > max_bytes) {
		safe_unlink(tmp);
		return { ok: false, error: 'Downloaded file is empty or exceeds size limit' };
	}
	if (!fs.rename(tmp, dest_path)) {
		safe_unlink(tmp);
		return { ok: false, error: 'Failed to atomically move downloaded file' };
	}
	return { ok: true, size: st.size };
}

function decode_base64(raw) {
	if (type(raw) != 'string')
		return null;
	let s = replace(raw, /[\r\n\t ]+/g, '');
	if (length(s) == 0)
		return '';
	s = replace(s, /-/g, '+');
	s = replace(s, /_/g, '/');
	let mod = length(s) % 4;
	if (mod == 1)
		return null;
	if (mod == 2)
		s += '==';
	else if (mod == 3)
		s += '=';
	return b64dec(s);
}

function url_decode(raw, plus_as_space) {
	if (type(raw) != 'string' || length(raw) == 0)
		return '';
	let s = plus_as_space ? replace(raw, /\+/g, ' ') : raw;
	return replace(s, /%([0-9a-fA-F]{2})/g, (m, hex) => hexdec(hex));
}

// 跨应用共享锁管理 /etc/crontabs/root，避免 homeproxy 与 adblock-fast 并发覆写彼此的定时任务
function sync_cron_entry(cron_file, tag, cron_line, reload_service) {
	let lock_path = cron_file + '.sight.lock';
	let marker = '# ' + tag;
	return with_lock(lock_path, () => {
		if (!cron_line && !fs.stat(cron_file))
			return true;
		let content = fs.readfile(cron_file) || '';
		let out = [];
		for (let line in split(content, '\n')) {
			if (index(line, marker) >= 0)
				continue;
			if (length(trim(line)) > 0)
				push(out, line);
		}
		if (cron_line && length(trim(cron_line)) > 0)
			push(out, trim(cron_line) + ' ' + marker);
		let next = length(out) > 0 ? (join('\n', out) + '\n') : '';
		if (next == content)
			return true;
		if (!write_file_atomic(cron_file, next, 0o600))
			return false;
		if (reload_service && is_executable('/etc/init.d/cron'))
			exec_capture(['/etc/init.d/cron', 'reload'], { quiet_stderr: true });
		return true;
	});
}

// 自动探测 OpenWrt fw4 中 input=ACCEPT 的非 WAN 局域网三层接口，兼容多 LAN/VLAN 且排除 docker0/veth/singtun
function detect_lan_devs(env_override) {
	if (env_override && length(trim(env_override)) > 0) {
		let devs = [];
		for (let d in split(trim(env_override), /[[:space:],]+/)) {
			if (length(d) > 0 && match(d, /^[a-zA-Z0-9._-]+$/))
				push(devs, d);
		}
		if (length(devs) > 0)
			return uniq(sort(devs));
	}
	let found = {};
	try {
		let uci = require('uci');
		let ubus = require('ubus');
		let cur = uci.cursor();
		let ub = ubus.connect();
		cur.foreach('firewall', 'zone', (z) => {
			if (z.input != 'ACCEPT' || z.masq == '1')
				return;
			let nets = (type(z.network) == 'array') ? z.network : (z.network ? [z.network] : []);
			for (let n in nets) {
				let st = ub ? ub.call('network.interface.' + n, 'status') : null;
				let d = (st && st.l3_device) ? st.l3_device : (st ? st.device : null);
				if (d)
					found[d] = true;
			}
			let zdevs = (type(z.device) == 'array') ? z.device : (z.device ? [z.device] : []);
			for (let d in zdevs) {
				if (d)
					found[d] = true;
			}
		});
		if (ub)
			ub.disconnect();
	} catch (e) {
		// 非 OpenWrt 开发/CI 环境无 uci/ubus，回落 br-lan
	}
	let out = [];
	for (let d in keys(found)) {
		if (d == 'lo' || match(d, /^(docker|veth|singtun)/))
			continue;
		if (match(d, /^[a-zA-Z0-9._-]+$/))
			push(out, d);
	}
	if (length(out) > 0)
		return sort(out);
	return ['br-lan'];
}

function format_nft_lan_guard(devs) {
	let list = (type(devs) == 'array' && length(devs) > 0) ? devs : ['br-lan'];
	if (length(list) == 1)
		return sprintf('    iifname != "%s" return', list[0]);
	let quoted = [];
	for (let d in list)
		push(quoted, sprintf('"%s"', d));
	return sprintf('    iifname != { %s } return', join(', ', quoted));
}

function normalize_domain(raw) {
	if (type(raw) != 'string')
		return null;
	let d = lc(trim(raw));
	d = replace(d, /\.+$/, '');
	if (length(d) < 3 || length(d) > 253)
		return null;
	if (index(d, '..') >= 0)
		return null;
	// 拒绝纯 IPv4 字面量（如 0.0.0.0）
	if (match(d, /^[0-9.]+$/))
		return null;
	let labels = split(d, '.');
	if (length(labels) < 2)
		return null;
	for (let lbl in labels) {
		if (length(lbl) == 0 || length(lbl) > 63)
			return null;
		if (!match(lbl, /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/))
			return null;
	}
	let tld = labels[length(labels) - 1];
	if (match(tld, /^[0-9]+$/))
		return null;
	return d;
}

return {
	now_sec,
	now_ms,
	emit_json,
	emit_ndjson,
	fail_json,
	read_stdin_json,
	mkdir_p,
	safe_unlink,
	files_equal,
	with_lock,
	write_file_atomic,
	read_json_file,
	write_json_atomic,
	shell_quote,
	is_executable,
	find_bin,
	exec_capture,
	exec_status,
	is_safe_http_url,
	download_file,
	decode_base64,
	url_decode,
	sync_cron_entry,
	detect_lan_devs,
	format_nft_lan_guard,
	normalize_domain,
};
