import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import {
	isValidSourceUrl,
	joinSources,
	mutateDomainLists,
	parseCustomDomains,
	splitSources,
	validateCustomDomains,
} from '../src/logic';

const execFileAsync = promisify(execFile);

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
		const parsed = splitSources(
			'anti-ad, My List|https://example.com/named.txt, https://example.com/list.txt, oisd-small',
		);
		expect(parsed.presets).toEqual(['anti-ad', 'oisd-small']);
		expect(parsed.customList).toEqual([
			{ name: 'My List', url: 'https://example.com/named.txt' },
			{ name: '', url: 'https://example.com/list.txt' },
		]);
		expect(
			joinSources(
				['anti-ad'],
				[
					{ name: 'My List', url: 'https://example.com/named.txt' },
					{ name: '', url: 'https://example.com/list.txt' },
				],
			),
		).toBe('anti-ad,My List|https://example.com/named.txt,https://example.com/list.txt');
		expect(isValidSourceUrl('https://example.com/ad.txt')).toBe(true);
		expect(isValidSourceUrl('ftp://invalid')).toBe(false);
		expect(mutateDomainLists('a.test', 'b.test', 'b.test', 'block')).toEqual({
			blocked_custom: 'a.test, b.test',
			allowed_custom: '',
		});
		expect(mutateDomainLists('a.test', '', 'a.test', 'allow')).toEqual({
			blocked_custom: '',
			allowed_custom: 'a.test',
		});
		expect(mutateDomainLists('', 'a.test, b.test', 'a.test', 'unallow')).toEqual({
			blocked_custom: '',
			allowed_custom: 'b.test',
		});
	});

	it('supports standalone dnsmasq mode and auto-switches to sing-box ruleset when HomeProxy is enabled', () => {
		const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sight-ab-test-'));
		const hpConf = path.join(tmp, 'homeproxy.json');
		const hpRules = path.join(tmp, 'hp-ruleset');
		const dnsmasqDir = path.join(tmp, 'dnsmasq.d');
		const cronFile = path.join(tmp, 'crontabs/root');
		const nftFile = path.join(tmp, 'nftables.d/force-dns.nft');
		const env = {
			SIGHT_ADBLOCK_DIR: path.join(tmp, 'etc'),
			SIGHT_ADBLOCK_DNSMASQ_DIR: dnsmasqDir,
			SIGHT_HOMEPROXY_CONF: hpConf,
			SIGHT_HOMEPROXY_RULESET_DIR: hpRules,
			SIGHT_ADBLOCK_CRON_FILE: cronFile,
			SIGHT_ADBLOCK_NFT_FILE: nftFile,
		};

		try {
			// 1. 未启用 HomeProxy：auto 自动使用独立 dnsmasq 过滤，并排除白名单域名 + 同步 cron 与 force_dns
			const res1 = JSON.parse(
				runExec(
					'apply',
					{
						enabled: true,
						mode: 'auto',
						force_dns: true,
						schedule: 'daily',
						schedule_hour: 3,
						sources: 'anti-ad',
						blocked_custom: 'ad.test.local,keep.test.local',
						allowed_custom: 'keep.test.local',
					},
					env,
				),
			);
			expect(res1.effective_mode).toBe('dnsmasq');
			expect(fs.existsSync(path.join(dnsmasqDir, 'sight-adblock.conf'))).toBe(true);
			expect(fs.readFileSync(cronFile, 'utf8')).toContain('0 3 * * * /usr/libexec/sight/adblock-fast update-lists');
			expect(fs.existsSync(nftFile)).toBe(true);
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

			// 验证限时暂停与立即恢复
			const paused = JSON.parse(runExec('pause', { minutes: 15 }, env));
			expect(paused.paused).toBe(true);
			expect(fs.existsSync(path.join(dnsmasqDir, 'sight-adblock.conf'))).toBe(false);
			const resumed = JSON.parse(runExec('pause', { minutes: 0 }, env));
			expect(resumed.paused).toBe(false);
			expect(fs.existsSync(path.join(dnsmasqDir, 'sight-adblock.conf'))).toBe(true);

			// 2. 启用 HomeProxy 后：auto 自动切换为 singbox_ruleset 并清理 dnsmasq 规则避免冲突
			fs.writeFileSync(hpConf, JSON.stringify({ enabled: true }));
			const res2 = JSON.parse(runExec('apply', { enabled: true, mode: 'auto', sources: 'anti-ad', blocked_custom: 'ad.test.local', allowed_custom: '' }, env));
			expect(res2.effective_mode).toBe('singbox_ruleset');
			expect(fs.existsSync(path.join(dnsmasqDir, 'sight-adblock.conf'))).toBe(false);
			const ruleset = JSON.parse(fs.readFileSync(path.join(hpRules, 'adblock.json'), 'utf8'));
			expect(ruleset.version).toBe(2);
			expect(ruleset.rules[0].domain_suffix).toContain('ad.test.local');

			// 停用 HomeProxy 后调用 sync：auto 自动切回独立 dnsmasq 并删除 adblock.json
			fs.writeFileSync(hpConf, JSON.stringify({ enabled: false }));
			const syncedBack = JSON.parse(runExec('sync', {}, env));
			expect(syncedBack.effective_mode).toBe('dnsmasq');
			expect(fs.existsSync(path.join(hpRules, 'adblock.json'))).toBe(false);
			expect(fs.existsSync(path.join(dnsmasqDir, 'sight-adblock.conf'))).toBe(true);

			// 再次启用 HomeProxy 以便验证 update-lists 的 singbox_ruleset 输出
			fs.writeFileSync(hpConf, JSON.stringify({ enabled: true }));
			runExec('sync', {}, env);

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

	it('downloads and parses real blocklists (hosts/adblock/plain) over HTTP in non-mock mode', async () => {
		const server = http.createServer((_req, res) => {
			res.writeHead(200, { 'Content-Type': 'text/plain' });
			res.end(
				[
					'# comment line',
					'! adblock comment',
					'0.0.0.0 ads.hosts.test',
					'||track.adblock.test^$third-party',
					'local=/banner.dnsmasq.test/',
					'plain.example.net',
					'allowed.example.net',
				].join('\n'),
			);
		});
		await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
		const addr = server.address();
		const port = typeof addr === 'object' && addr ? addr.port : 0;
		const url = `http://127.0.0.1:${port}/list.txt`;
		const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sight-ab-http-'));
		const env = {
			...process.env,
			SIGHT_ADBLOCK_MOCK: '0',
			SIGHT_ADBLOCK_DIR: path.join(tmp, 'etc'),
			SIGHT_ADBLOCK_DNSMASQ_DIR: path.join(tmp, 'dnsmasq.d'),
			SIGHT_HOMEPROXY_CONF: path.join(tmp, 'missing-hp.json'),
			SIGHT_ADBLOCK_CRON_FILE: path.join(tmp, 'crontabs/root'),
			SIGHT_ADBLOCK_NFT_FILE: path.join(tmp, 'nftables.d/force-dns.nft'),
			SIGHT_ADBLOCK_URL_ANTI_AD: url,
		};

		try {
			execFileSync(SCRIPT, ['apply'], {
				input: JSON.stringify({
					enabled: true,
					mode: 'dnsmasq',
					sources: `Custom List|${url}`,
					blocked_custom: '',
					allowed_custom: 'allowed.example.net',
				}),
				encoding: 'utf8',
				env,
			});

			const { stdout: out } = await execFileAsync(SCRIPT, ['update-lists'], {
				encoding: 'utf8',
				env,
			});
			const frames = out
				.trim()
				.split('\n')
				.map(l => JSON.parse(l));
			expect(frames.some(f => f.type === 'log' && f.line === 'Downloading source: Custom List')).toBe(
				true,
			);
			expect(frames[frames.length - 1].type).toBe('done');
			expect(frames[frames.length - 1].data.blocked_domains).toBe(4);

			const conf = fs.readFileSync(path.join(tmp, 'dnsmasq.d/sight-adblock.conf'), 'utf8');
			expect(conf).toContain('local=/ads.hosts.test/');
			expect(conf).toContain('local=/track.adblock.test/');
			expect(conf).toContain('local=/banner.dnsmasq.test/');
			expect(conf).toContain('local=/plain.example.net/');
			expect(conf).not.toContain('allowed.example.net');
		} finally {
			server.close();
			fs.rmSync(tmp, { recursive: true, force: true });
		}
	});
});
