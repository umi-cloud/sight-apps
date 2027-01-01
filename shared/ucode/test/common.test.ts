import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SHARED_UCODE_DIR, evalUcodeJson, resolveUcodeBin } from '../../test/ucode';

describe('shared/ucode/common.uc', () => {
	it('decodes standard, unpadded, and URL-safe base64 and UTF-8 percent encoding', () => {
		const res = evalUcodeJson<{
			b64_std: string;
			b64_unpadded: string;
			b64_urlsafe: string;
			b64_invalid: unknown;
			utf8_label: string;
			plus_space: string;
		}>(`
			let c = require('common');
			c.emit_json({
				b64_std: c.decode_base64('aGVsbG8='),
				b64_unpadded: c.decode_base64('aGVsbG8'),
				b64_urlsafe: c.decode_base64('YWVzLTI1Ni1nY206cGFzcy0_X34'),
				b64_invalid: c.decode_base64('a'),
				utf8_label: c.url_decode('%E9%A6%99%E6%B8%AF-01'),
				plus_space: c.url_decode('HK+Node%2001', true)
			});
		`);
		expect(res.b64_std).toBe('hello');
		expect(res.b64_unpadded).toBe('hello');
		expect(res.b64_urlsafe).toBe('aes-256-gcm:pass-?_~');
		expect(res.b64_invalid).toBeNull();
		expect(res.utf8_label).toBe('香港-01');
		expect(res.plus_space).toBe('HK Node 01');
	});

	it('validates domains strictly and rejects IPv4 literals and malformed labels', () => {
		const res = evalUcodeJson<Record<string, string | null>>(`
			let c = require('common');
			c.emit_json({
				ok1: c.normalize_domain('  ADS.Example.COM.  '),
				ok2: c.normalize_domain('sub-1.a.co'),
				ipv4: c.normalize_domain('0.0.0.0'),
				dots: c.normalize_domain('a..b.com'),
				dash: c.normalize_domain('-bad.com'),
				num_tld: c.normalize_domain('host.123'),
				single: c.normalize_domain('localhost')
			});
		`);
		expect(res.ok1).toBe('ads.example.com');
		expect(res.ok2).toBe('sub-1.a.co');
		expect(res.ipv4).toBeNull();
		expect(res.dots).toBeNull();
		expect(res.dash).toBeNull();
		expect(res.num_tld).toBeNull();
		expect(res.single).toBeNull();
	});

	it('performs atomic JSON writes, flock locking, LAN guard formatting, and shared crontab isolation', () => {
		const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sight-uc-common-'));
		try {
			const cfgPath = path.join(tmp, 'conf', 'config.json');
			const cronPath = path.join(tmp, 'crontabs', 'root');
			const res = evalUcodeJson<{
				loaded: { text: string; enabled: boolean };
				cron_both: string;
				cron_after_rm: string;
				guard_single: string;
				guard_multi: string;
				url_ok: boolean;
				url_file: boolean;
				url_quote: boolean;
				eq_same: boolean;
				eq_diff_content: boolean;
				eq_diff_size: boolean;
				eq_missing: boolean;
			}>(
				`
				let c = require('common');
				let fs = require('fs');
				c.with_lock(getenv('T_CFG') + '.lock', () => {
					c.write_json_atomic(getenv('T_CFG'), { text: "line1\\nline2\\"q\\"", enabled: true });
				});
				let loaded = c.read_json_file(getenv('T_CFG'), {});
				c.sync_cron_entry(getenv('T_CRON'), 'sight-homeproxy-sub', '30 4 * * * /bin/hp', false);
				c.sync_cron_entry(getenv('T_CRON'), 'sight-adblock-fast', '0 4 * * * /bin/ab', false);
				let cron_both = fs.readfile(getenv('T_CRON')) || '';
				c.sync_cron_entry(getenv('T_CRON'), 'sight-adblock-fast', null, false);
				let cron_after_rm = fs.readfile(getenv('T_CRON')) || '';
				let f1 = getenv('T_CFG') + '.1';
				let f2 = getenv('T_CFG') + '.2';
				let f3 = getenv('T_CFG') + '.3';
				let f4 = getenv('T_CFG') + '.4';
				c.write_file_atomic(f1, 'abcd1234');
				c.write_file_atomic(f2, 'abcd1234');
				c.write_file_atomic(f3, 'abcd1235');
				c.write_file_atomic(f4, 'abc');
				c.emit_json({
					loaded,
					cron_both,
					cron_after_rm,
					guard_single: c.format_nft_lan_guard(c.detect_lan_devs('br-lan')),
					guard_multi: c.format_nft_lan_guard(c.detect_lan_devs('br-iot br-lan')),
					url_ok: c.is_safe_http_url('https://example.com/list.txt?a=1'),
					url_file: c.is_safe_http_url('file:///etc/passwd'),
					url_quote: c.is_safe_http_url('https://example.com/"bad'),
					eq_same: c.files_equal(f1, f2),
					eq_diff_content: c.files_equal(f1, f3),
					eq_diff_size: c.files_equal(f1, f4),
					eq_missing: c.files_equal(f1, f1 + '.missing')
				});
			`,
				{ T_CFG: cfgPath, T_CRON: cronPath },
			);
			expect(res.loaded).toEqual({ text: 'line1\nline2"q"', enabled: true });
			expect(res.cron_both).toContain('# sight-homeproxy-sub');
			expect(res.cron_both).toContain('# sight-adblock-fast');
			expect(res.cron_after_rm).toContain('# sight-homeproxy-sub');
			expect(res.cron_after_rm).not.toContain('# sight-adblock-fast');
			expect(res.guard_single).toBe('    iifname != "br-lan" return');
			expect(res.guard_multi).toBe('    iifname != { "br-iot", "br-lan" } return');
			expect(res.url_ok).toBe(true);
			expect(res.url_file).toBe(false);
			expect(res.url_quote).toBe(false);
			expect(res.eq_same).toBe(true);
			expect(res.eq_diff_content).toBe(false);
			expect(res.eq_diff_size).toBe(false);
			expect(res.eq_missing).toBe(false);
		} finally {
			fs.rmSync(tmp, { recursive: true, force: true });
		}
	});

	it('sets O_CLOEXEC on lock FD and fails cleanly on lock timeout instead of hanging', async () => {
		const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sight-uc-lock-'));
		const lockPath = path.join(tmp, 'test.lock');
		try {
			// 1. 验证 with_lock 内部派生的子进程不会继承锁 FD（O_CLOEXEC）
			const cloexec = evalUcodeJson<{ child_saw_lock: boolean }>(
				`
				let c = require('common');
				let lp = getenv('T_LOCK');
				let out = c.with_lock(lp, () => {
					let r = c.exec_capture(['sh', '-c', 'ls -l /proc/self/fd 2>/dev/null || true']);
					return index(r.stdout, lp) >= 0;
				});
				c.emit_json({ child_saw_lock: out });
			`,
				{ T_LOCK: lockPath },
			);
			expect(cloexec.child_saw_lock).toBe(false);

			// 2. 验证另一进程持有锁时，with_lock 在超时后干净返回 conflict JSON 而非无限死等
			const bin = resolveUcodeBin();
			const holder = spawn(
				bin,
				[
					'-L',
					`${SHARED_UCODE_DIR}/*.uc`,
					'-e',
					`import * as fs from 'fs'; let c = require('common'); c.with_lock(getenv('T_LOCK'), () => { print("LOCKED\\n"); fs.stdout.flush(); sleep(3000); });`,
				],
				{
					env: { ...process.env, T_LOCK: lockPath },
					stdio: ['ignore', 'pipe', 'pipe'],
				},
			);
			try {
				await new Promise<void>((resolve, reject) => {
					let buf = '';
					holder.stdout.on('data', chunk => {
						buf += chunk.toString('utf8');
						if (buf.includes('LOCKED')) resolve();
					});
					holder.on('error', reject);
					holder.on('exit', code => {
						if (!buf.includes('LOCKED')) {
							reject(new Error(`lock holder exited early: ${code}`));
						}
					});
				});

				const contender = spawnSync(
					bin,
					[
						'-L',
						`${SHARED_UCODE_DIR}/*.uc`,
						'-e',
						`let c = require('common'); c.with_lock(getenv('T_LOCK'), () => { c.emit_json({ ok: true }); }, 200);`,
					],
					{
						encoding: 'utf8',
						env: { ...process.env, T_LOCK: lockPath },
						timeout: 5000,
					},
				);
				expect(contender.status).toBe(1);
				const payload = JSON.parse(contender.stdout);
				expect(payload.code).toBe('conflict');
				expect(payload.message).toContain('Lock timeout');
			} finally {
				holder.kill('SIGKILL');
				await new Promise<void>(resolve => holder.once('close', () => resolve()));
			}
		} finally {
			fs.rmSync(tmp, { recursive: true, force: true });
		}
	});
});
