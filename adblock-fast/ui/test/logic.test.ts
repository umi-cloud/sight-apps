import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCustomDomains, validateCustomDomains } from '../src/logic';

const SCRIPT = path.resolve(__dirname, '../../root/usr/libexec/sight/adblock-fast');

function runExec(action: string, payload?: unknown, env?: Record<string, string>) {
	return execFileSync(SCRIPT, [action], {
		input: payload !== undefined ? JSON.stringify(payload) : '{}',
		encoding: 'utf8',
		env: { ...process.env, SIGHT_ADBLOCK_MOCK: '1', ...env },
	});
}

describe('sight-adblock-fast logic & mode-1 exec fixture', () => {
	it('parses and validates custom domain entries', () => {
		expect(parseCustomDomains('ads.example.com, Tracker.Test.org')).toEqual([
			'ads.example.com',
			'tracker.test.org',
		]);
		expect(validateCustomDomains('ads.example.com, sub.domain.org')).toBeNull();
		expect(validateCustomDomains('invalid domain!')).toBe('error.invalid_domain');
	});

	it('supports standalone dnsmasq mode and auto-switches to sing-box ruleset when HomeProxy is enabled', () => {
		const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sight-ab-test-'));
		const hpConf = path.join(tmp, 'homeproxy.json');
		const hpRules = path.join(tmp, 'hp-ruleset');
		const dnsmasqDir = path.join(tmp, 'dnsmasq.d');
		const env = {
			SIGHT_ADBLOCK_DIR: path.join(tmp, 'etc'),
			SIGHT_ADBLOCK_DNSMASQ_DIR: dnsmasqDir,
			SIGHT_HOMEPROXY_CONF: hpConf,
			SIGHT_HOMEPROXY_RULESET_DIR: hpRules,
		};

		try {
			// 1. 未启用 HomeProxy：auto 自动使用独立 dnsmasq 过滤，并排除白名单域名
			const res1 = JSON.parse(
				runExec(
					'apply',
					{
						enabled: true,
						mode: 'auto',
						sources: 'anti-ad',
						blocked_custom: 'ad.test.local,keep.test.local',
						allowed_custom: 'keep.test.local',
					},
					env,
				),
			);
			expect(res1.effective_mode).toBe('dnsmasq');
			expect(fs.existsSync(path.join(dnsmasqDir, 'sight-adblock.conf'))).toBe(true);
			const dnsmasqText = fs.readFileSync(path.join(dnsmasqDir, 'sight-adblock.conf'), 'utf8');
			expect(dnsmasqText).toContain('local=/ad.test.local/');
			expect(dnsmasqText).not.toContain('local=/keep.test.local/');

			// 验证域名拦截查询（blocked / allowed / clean）
			expect(JSON.parse(runExec('check-domain', { domain: 'ad.test.local' }, env)).result).toBe(
				'blocked',
			);
			expect(JSON.parse(runExec('check-domain', { domain: 'keep.test.local' }, env)).result).toBe(
				'allowed',
			);
			expect(JSON.parse(runExec('check-domain', { domain: 'clean.example.com' }, env)).result).toBe(
				'clean',
			);

			// 2. 启用 HomeProxy 后：auto 自动切换为 singbox_ruleset 并清理 dnsmasq 规则避免冲突
			fs.writeFileSync(hpConf, JSON.stringify({ enabled: true }));
			const res2 = JSON.parse(runExec('apply', { enabled: true, mode: 'auto', sources: 'anti-ad', blocked_custom: 'ad.test.local', allowed_custom: '' }, env));
			expect(res2.effective_mode).toBe('singbox_ruleset');
			expect(fs.existsSync(path.join(dnsmasqDir, 'sight-adblock.conf'))).toBe(false);
			const ruleset = JSON.parse(fs.readFileSync(path.join(hpRules, 'adblock.json'), 'utf8'));
			expect(ruleset.rules[0].domain_suffix).toContain('ad.test.local');

			// 3. 验证 update-lists NDJSON 实时流输出
			const frames = runExec('update-lists', {}, env)
				.trim()
				.split('\n')
				.map(l => JSON.parse(l));
			expect(frames.some(f => f.type === 'progress')).toBe(true);
			expect(frames[frames.length - 1].type).toBe('done');
			expect(frames[frames.length - 1].data.effective_mode).toBe('singbox_ruleset');
		} finally {
			fs.rmSync(tmp, { recursive: true, force: true });
		}
	});
});
