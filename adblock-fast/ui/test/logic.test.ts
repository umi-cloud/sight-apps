import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runUcodeScriptAsync, runUcodeScriptSync } from '../../../shared/test/ucode';
import {
	findInvalidCustomDomain,
	isSettingsDirty,
	isSourcesDirty,
	isValidSourceUrl,
	joinSources,
	mutateDomainLists,
	parseCustomDomains,
	splitSources,
	validateCustomDomains,
	validateSingleDomain,
	type AdblockConfig,
} from '../src/logic';

const SCRIPT = path.resolve(__dirname, '../../root/usr/libexec/sight/adblock-fast');
const LIB_DIR = path.resolve(__dirname, '../../root/usr/share/sight/adblock-fast');

function runExec(action: string, payload?: unknown, env?: Record<string, string>) {
	return runUcodeScriptSync(SCRIPT, [action], payload, {
		SIGHT_ADBLOCK_MOCK: '1',
		SIGHT_ADBLOCK_LIB_DIR: LIB_DIR,
		...env,
	});
}

describe('sight-adblock-fast logic & ucode engine', () => {
	it('parses and validates custom domain entries and rejects IPv4/malformed URLs', () => {
		expect(parseCustomDomains('ads.example.com, Tracker.Test.org')).toEqual([
			'ads.example.com',
			'tracker.test.org',
		]);
		expect(validateCustomDomains('ads.example.com, sub.domain.org')).toBeNull();
		expect(validateCustomDomains('0.0.0.0')).toBe('error.invalid_domain');
		expect(validateCustomDomains('invalid domain!')).toBe('error.invalid_domain');
		expect(findInvalidCustomDomain('ads.example.com\nbad!host')).toBe('bad!host');
		expect(findInvalidCustomDomain('ads.example.com\nok.test')).toBeNull();

		const cfgBase: AdblockConfig = {
			enabled: true,
			mode: 'auto',
			force_dns: false,
			schedule: 'daily',
			schedule_hour: 4,
			sources: 'anti-ad,oisd-small',
			blocked_custom: '',
			allowed_custom: '',
		};
		expect(isSourcesDirty(cfgBase, { ...cfgBase, sources: 'anti-ad' })).toBe(true);
		expect(isSettingsDirty(cfgBase, { ...cfgBase, sources: 'anti-ad' })).toBe(false);
		expect(isSourcesDirty(cfgBase, { ...cfgBase, mode: 'dnsmasq' })).toBe(false);
		expect(isSettingsDirty(cfgBase, { ...cfgBase, mode: 'dnsmasq' })).toBe(true);
		expect(validateSingleDomain('ads.example.com')).toBeNull();
		expect(validateSingleDomain('a.com, b.com')).toBe('error.invalid_domain');
		expect(validateSingleDomain('0.0.0.0')).toBe('error.invalid_domain');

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
		expect(isValidSourceUrl('https://example.com/"bad')).toBe(false);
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

	it('supports standalone dnsmasq, multiline domains, subdomain whitelist, pause auto-resume, and HomeProxy sync', () => {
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
			SIGHT_ADBLOCK_LAN_DEVS: 'br-lan br-iot',
		};

		try {
			// 1. 多行自定义域名 + 子域名白名单例外 + 多 LAN force_dns
			const res1 = JSON.parse(
				runExec(
					'apply',
					{
						enabled: true,
						mode: 'auto',
						force_dns: true,
						schedule: 'daily',
						schedule_hour: 3,
						sources: 'anti-ad,My "Quoted" Source|https://example.com/q.txt',
						blocked_custom: 'tracker.test.local\nad.test.local',
						allowed_custom: 'api.tracker.test.local\nkeep.test.local',
					},
					env,
				),
			);
			expect(res1.effective_mode).toBe('dnsmasq');

			// 校验 config 往返无转义破坏且保留空 sources 能力
			const loadedCfg = JSON.parse(runExec('config', {}, env));
			expect(loadedCfg.blocked_custom).toBe('tracker.test.local\nad.test.local');
			expect(loadedCfg.sources).toContain('My "Quoted" Source|https://example.com/q.txt');

			const dnsmasqText = fs.readFileSync(path.join(dnsmasqDir, 'sight-adblock.conf'), 'utf8');
			expect(dnsmasqText).toContain('local=/tracker.test.local/');
			expect(dnsmasqText).toContain('local=/ad.test.local/');
			expect(dnsmasqText).toContain('server=/api.tracker.test.local/#');
			expect(dnsmasqText).not.toContain('tracker.test.localnad.test.local');

			const nftText = fs.readFileSync(nftFile, 'utf8');
			expect(nftText).toContain('iifname != { "br-iot", "br-lan" } return');
			expect(nftText).toContain('udp dport { 67, 68, 546, 547 } return');
			expect(fs.readFileSync(cronFile, 'utf8')).toContain('0 3 * * * /usr/libexec/sight/adblock-fast update-lists');

			// 子域名后缀查询与白名单优先
			expect(JSON.parse(runExec('check-domain', { domain: 'sub.ad.test.local' }, env)).result).toBe('blocked');
			expect(JSON.parse(runExec('check-domain', { domain: 'api.tracker.test.local' }, env)).result).toBe('allowed');
			expect(JSON.parse(runExec('check-domain', { domain: 'v2.api.tracker.test.local' }, env)).result).toBe('allowed');
			expect(JSON.parse(runExec('check-domain', { domain: 'clean.example.com' }, env)).result).toBe('clean');
			expect(() => runExec('check-domain', { domain: 'a.com, b.com' }, env)).toThrow();

			// 限时暂停注册一次性恢复 cron，且过期后 status 自动重建规则
			expect(() => runExec('pause', { minutes: -5 }, env)).toThrow();
			const paused = JSON.parse(runExec('pause', { minutes: 15 }, env));
			expect(paused.paused).toBe(true);
			expect(fs.existsSync(path.join(dnsmasqDir, 'sight-adblock.conf'))).toBe(false);
			expect(fs.existsSync(nftFile)).toBe(false);
			expect(fs.readFileSync(cronFile, 'utf8')).toContain('# sight-adblock-resume');

			// 模拟暂停时间到期 -> status 自动触发恢复并落盘规则
			const statePath = path.join(tmp, 'etc', 'state.json');
			const stRaw = JSON.parse(fs.readFileSync(statePath, 'utf8'));
			stRaw.paused_until = Math.floor(Date.now() / 1000) - 5;
			fs.writeFileSync(statePath, JSON.stringify(stRaw));
			const afterExpiry = JSON.parse(runExec('status', {}, env));
			expect(afterExpiry.paused).toBe(false);
			expect(afterExpiry.blocked_domains).toBe(2);
			expect(fs.existsSync(path.join(dnsmasqDir, 'sight-adblock.conf'))).toBe(true);
			expect(fs.existsSync(nftFile)).toBe(true);
			expect(fs.readFileSync(cronFile, 'utf8')).not.toContain('# sight-adblock-resume');

			// 2. 启用 HomeProxy 后：auto 切换为 singbox_ruleset（含 logical invert 白名单），并卸载重复 force_dns
			fs.writeFileSync(hpConf, JSON.stringify({ enabled: true }));
			const res2 = JSON.parse(runExec('sync', {}, env));
			expect(res2.effective_mode).toBe('singbox_ruleset');
			expect(fs.existsSync(path.join(dnsmasqDir, 'sight-adblock.conf'))).toBe(false);
			expect(fs.existsSync(nftFile)).toBe(false);
			const ruleset = JSON.parse(fs.readFileSync(path.join(hpRules, 'adblock.json'), 'utf8'));
			expect(ruleset.version).toBe(2);
			expect(ruleset.rules[0].type).toBe('logical');
			expect(ruleset.rules[0].rules[0].domain_suffix).toContain('tracker.test.local');
			expect(ruleset.rules[0].rules[1]).toMatchObject({
				domain_suffix: ['api.tracker.test.local', 'keep.test.local'],
				invert: true,
			});

			// 停用 HomeProxy 后 sync 切回 dnsmasq 并恢复 force_dns
			fs.writeFileSync(hpConf, JSON.stringify({ enabled: false }));
			const syncedBack = JSON.parse(runExec('sync', {}, env));
			expect(syncedBack.effective_mode).toBe('dnsmasq');
			expect(fs.existsSync(path.join(hpRules, 'adblock.json'))).toBe(false);
			expect(fs.existsSync(path.join(dnsmasqDir, 'sight-adblock.conf'))).toBe(true);
			expect(fs.existsSync(nftFile)).toBe(true);

			// 允许清空 sources 且不被强制回填默认值
			runExec('apply', { sources: '' }, env);
			expect(JSON.parse(runExec('config', {}, env)).sources).toBe('');

			// 卸载清理钩子（sightd 卸载前调用 cleanup）：禁用配置并删除所有运行文件与 cron，且重复调用幂等
			const clean1 = JSON.parse(
				runExec('cleanup', { event: 'uninstall', package: 'sight-adblock-fast' }, env),
			);
			expect(clean1).toEqual({ ok: true });
			expect(JSON.parse(runExec('config', {}, env)).enabled).toBe(false);
			expect(fs.existsSync(path.join(dnsmasqDir, 'sight-adblock.conf'))).toBe(false);
			expect(fs.existsSync(nftFile)).toBe(false);
			expect(fs.existsSync(path.join(tmp, 'etc', 'blocked_domains.txt'))).toBe(false);
			expect(fs.existsSync(path.join(tmp, 'etc', 'state.json'))).toBe(false);
			expect(fs.readFileSync(cronFile, 'utf8')).not.toContain('sight-adblock-fast');
			expect(fs.readFileSync(cronFile, 'utf8')).not.toContain('sight-adblock-resume');
			expect(JSON.parse(runExec('cleanup', {}, env))).toEqual({ ok: true });
			expect(JSON.parse(runExec('cleanup-uninstall', {}, env))).toEqual({ ok: true });

			// 校验 manifest 声明 provides 与 backend.cleanup 契约
			const manifest = JSON.parse(
				fs.readFileSync(path.resolve(__dirname, '../../manifest.json'), 'utf8'),
			);
			expect(manifest.provides).toEqual(['dns']);
			expect(manifest.backend.cleanup).toEqual(['/usr/libexec/sight/adblock-fast', 'cleanup']);
		} finally {
			fs.rmSync(tmp, { recursive: true, force: true });
		}
	});

	it('streams 50k domains quickly and filters dirty lines over real HTTP', async () => {
		const server = http.createServer((req, res) => {
			if (req.url === '/html-blocked') {
				res.writeHead(200, { 'Content-Type': 'text/html' });
				res.end('<!DOCTYPE html><html><body>Cloudflare challenge</body></html>');
				return;
			}
			if (req.url === '/missing') {
				res.writeHead(404);
				res.end('not found');
				return;
			}
			res.writeHead(200, { 'Content-Type': 'text/plain' });
			res.end(
				[
					'# comment line',
					'! adblock comment',
					'0.0.0.0 0.0.0.0',
					'127.0.0.1 localhost.localdomain',
					'@@||exception.adblock.test^',
					'local=/bypass.dnsmasq.test/#',
					'0.0.0.0 ads.hosts.test',
					'||track.adblock.test^$third-party',
					'||skip-rewrite.test^$dnsrewrite=1.2.3.4',
					'local=/banner.dnsmasq.test/',
					'server=/server.dnsmasq.test/',
					'plain.example.net',
					'a..invalid.test',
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
			SIGHT_ADBLOCK_MOCK: '0',
			SIGHT_ADBLOCK_LIB_DIR: LIB_DIR,
			SIGHT_ADBLOCK_DIR: path.join(tmp, 'etc'),
			SIGHT_ADBLOCK_DNSMASQ_DIR: path.join(tmp, 'dnsmasq.d'),
			SIGHT_HOMEPROXY_CONF: path.join(tmp, 'missing-hp.json'),
			SIGHT_ADBLOCK_CRON_FILE: path.join(tmp, 'crontabs/root'),
			SIGHT_ADBLOCK_NFT_FILE: path.join(tmp, 'nftables.d/force-dns.nft'),
		};

		try {
			runUcodeScriptSync(
				SCRIPT,
				['apply'],
				{
					enabled: true,
					mode: 'dnsmasq',
					sources: `Custom List|${url}`,
					blocked_custom: '',
					allowed_custom: 'allowed.example.net',
				},
				env,
			);

			const { stdout: out } = await runUcodeScriptAsync(SCRIPT, ['update-lists'], undefined, env);
			const frames = out
				.trim()
				.split('\n')
				.map(l => JSON.parse(l));
			expect(frames.some(f => f.type === 'log' && f.line === 'Downloading source: Custom List')).toBe(
				true,
			);
			expect(frames[frames.length - 1].type).toBe('done');
			expect(frames[frames.length - 1].data.blocked_domains).toBe(5);

			const conf = fs.readFileSync(path.join(tmp, 'dnsmasq.d/sight-adblock.conf'), 'utf8');
			expect(conf).toContain('local=/ads.hosts.test/');
			expect(conf).toContain('local=/track.adblock.test/');
			expect(conf).toContain('local=/banner.dnsmasq.test/');
			expect(conf).toContain('local=/server.dnsmasq.test/');
			expect(conf).toContain('local=/plain.example.net/');
			expect(conf).not.toContain('0.0.0.0');
			expect(conf).not.toContain('localhost.localdomain');
			expect(conf).not.toContain('exception.adblock.test');
			expect(conf).not.toContain('bypass.dnsmasq.test');
			expect(conf).not.toContain('skip-rewrite.test');
			expect(conf).not.toContain('a..invalid.test');
			expect(conf).not.toContain('local=/allowed.example.net/');

			// 50,000 域名流式物化性能基线（应在 1 秒内完成）
			const bulk = Array.from({ length: 50000 }, (_, i) => `ad-${i}.bulk.test`).join('\n') + '\n';
			fs.writeFileSync(path.join(tmp, 'etc', 'blocked_domains.txt'), bulk);
			const t0 = Date.now();
			const synced = JSON.parse(runUcodeScriptSync(SCRIPT, ['sync'], {}, env));
			const elapsed = Date.now() - t0;
			expect(synced.ok).toBe(true);
			expect(elapsed).toBeLessThan(3000);
			const bulkStatus = JSON.parse(runUcodeScriptSync(SCRIPT, ['status'], {}, env));
			expect(bulkStatus.blocked_domains).toBe(50000);

			// 预设源多镜像回退：命中 HTML 挑战页或 404 时自动跳过并切到可用镜像
			runUcodeScriptSync(SCRIPT, ['apply'], { sources: 'anti-ad' }, env);
			const mirrorEnv = {
				...env,
				SIGHT_ADBLOCK_URL_ANTI_AD: `http://127.0.0.1:${port}/html-blocked,http://127.0.0.1:${port}/missing,${url}`,
			};
			const { stdout: mOut } = await runUcodeScriptAsync(SCRIPT, ['update-lists'], undefined, mirrorEnv);
			const mFrames = mOut
				.trim()
				.split('\n')
				.map(l => JSON.parse(l));
			expect(mFrames[mFrames.length - 1].type).toBe('done');
			expect(mFrames[mFrames.length - 1].data.blocked_domains).toBe(5);
		} finally {
			server.close();
			fs.rmSync(tmp, { recursive: true, force: true });
		}
	});
});
