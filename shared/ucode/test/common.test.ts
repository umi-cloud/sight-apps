import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { evalUcodeJson } from '../../test/ucode';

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
				c.emit_json({
					loaded,
					cron_both,
					cron_after_rm,
					guard_single: c.format_nft_lan_guard(c.detect_lan_devs('br-lan')),
					guard_multi: c.format_nft_lan_guard(c.detect_lan_devs('br-iot br-lan')),
					url_ok: c.is_safe_http_url('https://example.com/list.txt?a=1'),
					url_file: c.is_safe_http_url('file:///etc/passwd'),
					url_quote: c.is_safe_http_url('https://example.com/"bad')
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
		} finally {
			fs.rmSync(tmp, { recursive: true, force: true });
		}
	});
});
