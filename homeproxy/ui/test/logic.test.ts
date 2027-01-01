import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import {
	filterNodes,
	parseShareLink,
	validateHomeProxyConfig,
	type HomeProxyConfig,
	type HomeProxyNode,
} from '../src/logic';

const execFileAsync = promisify(execFile);

const SCRIPT = path.resolve(__dirname, '../../root/usr/libexec/sight/homeproxy');

function runExec(action: string, payload?: unknown, env?: Record<string, string>) {
	return execFileSync(SCRIPT, [action], {
		input: payload !== undefined ? JSON.stringify(payload) : '{}',
		encoding: 'utf8',
		env: { ...process.env, SIGHT_HOMEPROXY_MOCK: '1', ...env },
	});
}

describe('sight-homeproxy logic & mode-1 exec fixture', () => {
	it('validates port and required server when enabled', () => {
		const base: HomeProxyConfig = {
			enabled: true,
			active_node: '',
			routing_mode: 'gfwlist',
			proxy_mode: 'redirect_tproxy',
			outbound_type: 'vless',
			server: '',
			server_port: 443,
			uuid: 'u',
			ss_method: '2022-blake3-aes-128-gcm',
			sni: 'example.com',
			dns_domestic: '223.5.5.5',
			dns_remote: 'https://1.1.1.1/dns-query',
			clash_api_addr: '127.0.0.1:9090',
			adblock_ruleset: false,
			direct_domains: '',
			proxy_domains: '',
			device_mode: 'all',
			device_ips: '',
		};
		expect(validateHomeProxyConfig(base)).toBe('error.server_required');
		const sampleNodes: HomeProxyNode[] = [
			{
				id: '1',
				label: 'Tokyo Edge',
				type: 'vless',
				server: 'jp.example.com',
				server_port: 443,
				secret: 'u',
				ss_method: '',
				sni: '',
			},
			{
				id: '2',
				label: 'US Fast',
				type: 'trojan',
				server: 'us.example.com',
				server_port: 443,
				secret: 'p',
				ss_method: '',
				sni: '',
			},
		];
		expect(filterNodes(sampleNodes, 'tokyo', 'all').map(n => n.id)).toEqual(['1']);
		expect(filterNodes(sampleNodes, '', 'trojan').map(n => n.id)).toEqual(['2']);
		expect(validateHomeProxyConfig({ ...base, server: 'edge.example.com', server_port: 70000 })).toBe(
			'error.invalid_port',
		);
		expect(validateHomeProxyConfig({ ...base, server: 'edge.example.com' })).toBeNull();

		const vless = parseShareLink('vless://uuid-123@hk.example.com:443?sni=cdn.example.com#HK-01');
		expect(vless).toMatchObject({
			label: 'HK-01',
			type: 'vless',
			server: 'hk.example.com',
			server_port: 443,
			secret: 'uuid-123',
			sni: 'cdn.example.com',
		});
		const ss = parseShareLink('ss://YWVzLTI1Ni1nY206cGFzc3dvcmQ=@ss.example.com:8388#SS-Node');
		expect(ss).toMatchObject({
			label: 'SS-Node',
			type: 'shadowsocks',
			server: 'ss.example.com',
			server_port: 8388,
			ss_method: 'aes-256-gcm',
			secret: 'password',
		});
	});

	it('saves config, generates sing-box JSON & nftables rules, and streams NDJSON', () => {
		const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sight-hp-test-'));
		const env = {
			SIGHT_HOMEPROXY_DIR: path.join(tmp, 'etc'),
			SIGHT_HOMEPROXY_RUN_DIR: path.join(tmp, 'run'),
		};

		try {
			const saved = JSON.parse(
				runExec(
					'save-config',
					{
						enabled: true,
						routing_mode: 'bypass_cn',
						proxy_mode: 'redirect_tproxy',
						outbound_type: 'vless',
						server: 'proxy.example.com',
						server_port: 443,
						uuid: '11111111-2222-3333-4444-555555555555',
						sni: 'proxy.example.com',
						dns_domestic: '223.5.5.5',
						dns_remote: 'https://1.1.1.1/dns-query',
						clash_api_addr: '127.0.0.1:9090',
						adblock_ruleset: true,
					},
					env,
				),
			);
			expect(saved.ok).toBe(true);

			const applied = JSON.parse(runExec('apply', {}, env));
			expect(applied.ok).toBe(true);
			expect(applied.enabled).toBe(true);

			const singboxJson = JSON.parse(fs.readFileSync(applied.singbox_config, 'utf8'));
			expect(singboxJson.outbounds[0].server).toBe('proxy.example.com');
			expect(fs.readFileSync(applied.nft_rules, 'utf8')).toContain('table inet sight_homeproxy');

			const st = JSON.parse(runExec('status', {}, env));
			expect(st.running).toBe(true);
			expect(st.clash_api.reachable).toBe(true);

			// 验证 Shadowsocks 协议正确生成 method + password（不错误输出 uuid）
			runExec(
				'save-config',
				{
					enabled: true,
					routing_mode: 'global',
					proxy_mode: 'redirect_tproxy',
					outbound_type: 'shadowsocks',
					server: 'ss.example.com',
					server_port: 8388,
					uuid: 'ss-pass-123',
					ss_method: 'aes-256-gcm',
					sni: '',
					dns_domestic: '223.5.5.5',
					dns_remote: 'https://1.1.1.1/dns-query',
					clash_api_addr: '127.0.0.1:9090',
					adblock_ruleset: false,
				},
				env,
			);
			const ssApplied = JSON.parse(runExec('apply', {}, env));
			const ssCfg = JSON.parse(fs.readFileSync(ssApplied.singbox_config, 'utf8'));
			expect(ssCfg.outbounds[0].type).toBe('shadowsocks');
			expect(ssCfg.outbounds[0].method).toBe('aes-256-gcm');
			expect(ssCfg.outbounds[0].password).toBe('ss-pass-123');
			expect(ssCfg.outbounds[0].uuid).toBeUndefined();

			// 验证多节点添加、选中节点与设备白名单规则直出
			const added = JSON.parse(
				runExec(
					'save-node',
					{
						label: 'SG-01',
						type: 'trojan',
						server: 'sg.example.com',
						server_port: 443,
						secret: 'trj-pass',
						sni: 'sg.example.com',
					},
					env,
				),
			);
			expect(added.ok).toBe(true);
			runExec('select-node', { id: added.id }, env);
			runExec(
				'save-config',
				{
					enabled: true,
					active_node: added.id,
					routing_mode: 'gfwlist',
					proxy_mode: 'redirect_tproxy',
					outbound_type: 'vless',
					server: '',
					server_port: 443,
					uuid: '',
					ss_method: '2022-blake3-aes-128-gcm',
					sni: '',
					dns_domestic: '223.5.5.5',
					dns_remote: 'https://1.1.1.1/dns-query',
					clash_api_addr: '127.0.0.1:9090',
					adblock_ruleset: false,
					direct_domains: 'cn.example.com',
					proxy_domains: 'openai.com',
					device_mode: 'whitelist',
					device_ips: '192.168.1.10,192.168.1.20',
				},
				env,
			);
			const nodeApplied = JSON.parse(runExec('apply', {}, env));
			const nodeCfg = JSON.parse(fs.readFileSync(nodeApplied.singbox_config, 'utf8'));
			expect(nodeCfg.outbounds[0].type).toBe('trojan');
			expect(nodeCfg.outbounds[0].server).toBe('sg.example.com');
			expect(fs.readFileSync(nodeApplied.nft_rules, 'utf8')).toContain(
				'ip saddr != { 192.168.1.10, 192.168.1.20 } return',
			);

			// 验证诊断动作
			const diag = JSON.parse(runExec('diagnose', {}, env));
			expect(diag.checks).toHaveLength(4);
			expect(diag.checks.every((c: { ok: boolean }) => c.ok)).toBe(true);

			// 验证 NDJSON 流输出
			const lines = runExec('update-rules', {}, env)
				.trim()
				.split('\n')
				.map(l => JSON.parse(l));
			expect(lines.some(f => f.type === 'progress')).toBe(true);
			expect(lines.some(f => f.type === 'log')).toBe(true);
			expect(lines[lines.length - 1].type).toBe('done');
		} finally {
			fs.rmSync(tmp, { recursive: true, force: true });
		}
	});

	it('downloads real ruleset files atomically over HTTP in non-mock mode', async () => {
		const server = http.createServer((req, res) => {
			if (req.url && req.url.endsWith('.srs')) {
				res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
				res.end(`SRS-DATA:${req.url}`);
			} else {
				res.writeHead(404);
				res.end('not found');
			}
		});
		await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
		const addr = server.address();
		const port = typeof addr === 'object' && addr ? addr.port : 0;
		const base = `http://127.0.0.1:${port}`;
		const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sight-hp-http-'));

		try {
			const { stdout: out } = await execFileAsync(SCRIPT, ['update-rules'], {
				encoding: 'utf8',
				env: {
					...process.env,
					SIGHT_HOMEPROXY_MOCK: '0',
					SIGHT_HOMEPROXY_DIR: path.join(tmp, 'etc'),
					SIGHT_HOMEPROXY_RUN_DIR: path.join(tmp, 'run'),
					SIGHT_HOMEPROXY_GEOSITE_BASE: base,
					SIGHT_HOMEPROXY_GEOIP_BASE: base,
				},
			});
			const frames = out
				.trim()
				.split('\n')
				.map(l => JSON.parse(l));
			expect(frames[frames.length - 1].type).toBe('done');
			expect(fs.readFileSync(path.join(tmp, 'etc/ruleset/geosite-cn.srs'), 'utf8')).toBe(
				'SRS-DATA:/geosite-cn.srs',
			);
			expect(fs.readFileSync(path.join(tmp, 'etc/ruleset/geoip-cn.srs'), 'utf8')).toBe(
				'SRS-DATA:/geoip-cn.srs',
			);
		} finally {
			server.close();
			fs.rmSync(tmp, { recursive: true, force: true });
		}
	});

	it('syncs Base64 subscriptions over HTTP, tests node latency, and reads logs', async () => {
		const vmessPayload = Buffer.from(
			JSON.stringify({ add: 'vm.example.com', port: '8443', id: 'vm-uuid', ps: '新加坡-03', sni: 'vm.example.com' }),
			'utf8',
		).toString('base64');
		expect(parseShareLink(`vmess://${vmessPayload}`)).toMatchObject({
			label: '新加坡-03',
			type: 'vmess',
			server: 'vm.example.com',
			server_port: 8443,
			secret: 'vm-uuid',
		});
		const realityLink =
			'vless://u1@173.242.120.232:2053?encryption=none&flow=xtls-rprx-vision&security=reality&sni=www.apple.com&fp=chrome&pbk=TEST_PBK_KEY&sid=1a2b&type=tcp#%E9%A6%99%E6%B8%AF-01';
		expect(parseShareLink(realityLink)).toMatchObject({
			label: '香港-01',
			type: 'vless',
			server: '173.242.120.232',
			server_port: 2053,
			security: 'reality',
			flow: 'xtls-rprx-vision',
			pbk: 'TEST_PBK_KEY',
			sid: '1a2b',
			fp: 'chrome',
			sni: 'www.apple.com',
		});
		const rawLinks = [
			realityLink,
			'trojan://pw2@us.example.com:443?sni=us.example.com&type=ws&path=%2Fws&host=cdn.example.com#US-02',
			`vmess://${vmessPayload}`,
		].join('\n');
		const b64 = Buffer.from(rawLinks, 'utf8').toString('base64');
		const server = http.createServer((_req, res) => {
			res.writeHead(200, { 'Content-Type': 'text/plain' });
			res.end(b64);
		});
		await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
		const addr = server.address();
		const port = typeof addr === 'object' && addr ? addr.port : 0;
		const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sight-hp-sub-'));
		const logFile = path.join(tmp, 'singbox.log');
		fs.writeFileSync(logFile, 'sing-box started\nlistening tproxy :7893\n');
		const env = {
			...process.env,
			SIGHT_HOMEPROXY_MOCK: '1',
			SIGHT_HOMEPROXY_DIR: path.join(tmp, 'etc'),
			SIGHT_HOMEPROXY_RUN_DIR: path.join(tmp, 'run'),
			SIGHT_HOMEPROXY_CRON_FILE: path.join(tmp, 'crontabs/root'),
			SIGHT_HOMEPROXY_LOG_FILE: logFile,
		};

		try {
			execFileSync(SCRIPT, ['save-subscription'], {
				input: JSON.stringify({ name: 'MainSub', url: `http://127.0.0.1:${port}/sub` }),
				encoding: 'utf8',
				env,
			});
			const { stdout: syncOut } = await execFileAsync(SCRIPT, ['sync-subscriptions'], {
				encoding: 'utf8',
				env,
			});
			const synced = JSON.parse(syncOut);
			expect(synced.synced).toBe(1);
			expect(synced.imported).toBe(3);

			const nodes = JSON.parse(runExec('nodes', {}, env)).nodes;
			expect(nodes).toHaveLength(3);
			expect(nodes[0]).toMatchObject({
				label: '香港-01',
				server: '173.242.120.232',
				security: 'reality',
				flow: 'xtls-rprx-vision',
				pbk: 'TEST_PBK_KEY',
				sid: '1a2b',
				fp: 'chrome',
			});
			expect(nodes[1]).toMatchObject({
				type: 'trojan',
				transport: 'ws',
				path: '/ws',
				host: 'cdn.example.com',
			});
			expect(nodes[2]).toMatchObject({
				label: '新加坡-03',
				type: 'vmess',
				server: 'vm.example.com',
				server_port: 8443,
			});

			runExec('save-config', { enabled: false, server_port: 443, sub_schedule: 'daily' }, env);
			expect(fs.readFileSync(path.join(tmp, 'crontabs/root'), 'utf8')).toContain(
				'sync-subscriptions >/dev/null 2>&1 # sight-homeproxy-sub',
			);

			const ping = JSON.parse(runExec('test-node', { id: nodes[0].id }, env));
			expect(ping.reachable).toBe(true);
			expect(ping.latency_ms).toBe(42);

			const logs = JSON.parse(runExec('logs', {}, env));
			expect(logs.lines).toContain('sing-box started');

			// 模拟缺少 active_node 字段且 enabled=false 的旧 config.json，验证 select-node 能正确写入并启用，且 sing-box 配置符合 1.12+ 规范
			fs.writeFileSync(
				path.join(tmp, 'etc/config.json'),
				JSON.stringify({
					enabled: false,
					routing_mode: 'gfwlist',
					dns_domestic: '223.5.5.5',
					dns_remote: 'https://1.1.1.1/dns-query',
				}),
			);
			const sel = JSON.parse(runExec('select-node', { id: nodes[0].id }, env));
			expect(sel.ok).toBe(true);
			expect(sel.active_node).toBe(nodes[0].id);
			expect(sel.enabled).toBe(true);

			// 模拟已下载分流规则集、CN IPv4 硬件加速直通集合与 Adblock-Fast 规则集，验证完整生成
			fs.mkdirSync(path.join(tmp, 'etc/ruleset'), { recursive: true });
			fs.writeFileSync(path.join(tmp, 'etc/ruleset/geosite-cn.srs'), 'srs');
			fs.writeFileSync(path.join(tmp, 'etc/ruleset/geoip-cn.srs'), 'srs');
			fs.writeFileSync(path.join(tmp, 'etc/ruleset/geosite-geolocation-!cn.srs'), 'srs');
			fs.writeFileSync(path.join(tmp, 'etc/ruleset/cn_ipv4.txt'), '1.0.1.0/24, 114.114.114.0/24\n');
			fs.writeFileSync(
				path.join(tmp, 'etc/ruleset/adblock.json'),
				JSON.stringify({ version: 2, rules: [{ domain_suffix: ['ads.test'] }] }),
			);

			const applied = JSON.parse(
				runExec('apply', {}, { ...env, SIGHT_HOMEPROXY_LAN_DEVS: 'br-lan br-iot' }),
			);
			expect(applied.enabled).toBe(true);
			const sbCfg = JSON.parse(fs.readFileSync(path.join(tmp, 'run/sing-box.json'), 'utf8'));
			expect(sbCfg.outbounds[0]).toMatchObject({
				type: 'vless',
				flow: 'xtls-rprx-vision',
				tls: {
					enabled: true,
					server_name: 'www.apple.com',
					utls: { enabled: true, fingerprint: 'chrome' },
					reality: { enabled: true, public_key: 'TEST_PBK_KEY', short_id: '1a2b' },
				},
			});
			expect(sbCfg.dns.strategy).toBe('ipv4_only');
			expect(sbCfg.dns.servers[2]).toMatchObject({
				type: 'udp',
				tag: 'dns-local',
				server: '127.0.0.1',
				server_port: 53,
			});
			expect(sbCfg.dns.rules).toEqual(
				expect.arrayContaining([
					{ domain_suffix: ['lan', 'local', 'arpa'], server: 'dns-local' },
					{ rule_set: 'adblock', action: 'reject' },
					{ rule_set: 'geosite-cn', server: 'dns-domestic' },
				]),
			);
			expect(sbCfg.route.rule_set.map((r: { tag: string }) => r.tag)).toEqual(
				expect.arrayContaining(['adblock', 'geosite-cn', 'geoip-cn', 'geosite-geolocation-!cn']),
			);
			expect(sbCfg.route.final).toBe('direct');
			expect(sbCfg.route.rules).toEqual(
				expect.arrayContaining([
					{ action: 'sniff' },
					{ protocol: 'dns', action: 'hijack-dns' },
					{ rule_set: 'adblock', action: 'reject' },
					{ rule_set: 'geosite-geolocation-!cn', outbound: 'proxy' },
				]),
			);
			expect(sbCfg.dns.servers[0]).toMatchObject({
				type: 'https',
				tag: 'dns-remote',
				server: '1.1.1.1',
				path: '/dns-query',
				detour: 'proxy',
			});
			expect(sbCfg.dns.servers[1]).toMatchObject({
				type: 'udp',
				tag: 'dns-domestic',
				server: '223.5.5.5',
			});
			expect(sbCfg.inbounds[0].sniff).toBeUndefined();
			expect(sbCfg.inbounds[1]).toMatchObject({
				type: 'direct',
				tag: 'dns-in',
				listen: '::',
				listen_port: 5353,
			});
			expect(sbCfg.route.default_mark).toBe(256);
			expect(sbCfg.outbounds.some((o: { type: string }) => o.type === 'block')).toBe(false);
			const nftText = fs.readFileSync(path.join(tmp, 'run/homeproxy.nft'), 'utf8');
			expect(nftText).toContain('iifname != { "br-lan", "br-iot" } return');
			expect(nftText).toContain('meta pkttype { broadcast, multicast } return');
			expect(nftText).toContain('udp dport { 67, 68, 546, 547 } return');
			expect(nftText).toContain('th dport 53 redirect to :5353');
			expect(nftText).toContain('set cn_ipv4');
			expect(nftText).toContain('ip daddr @cn_ipv4 return');
			expect(nftText).toContain('ip daddr 173.242.120.232 return');
			expect(nftText).toContain('tproxy ip to 127.0.0.1:7893 meta mark set 0x1 accept');

			// 验证 render 动作可独立重新渲染且 TUN 模式关闭 strict_route 并显式排除局域网与广播地址
			runExec(
				'save-config',
				{
					enabled: true,
					active_node: nodes[0].id,
					routing_mode: 'bypass_cn',
					proxy_mode: 'tun',
					server_port: 443,
				},
				env,
			);
			const rendered = JSON.parse(runExec('render', {}, env));
			expect(rendered.ok).toBe(true);
			const tunCfg = JSON.parse(fs.readFileSync(path.join(tmp, 'run/sing-box.json'), 'utf8'));
			expect(tunCfg.inbounds[0]).toMatchObject({
				type: 'tun',
				strict_route: false,
			});
			expect(tunCfg.inbounds[0].route_exclude_address).toEqual(
				expect.arrayContaining(['10.0.0.0/8', '192.168.0.0/16', '255.255.255.255/32']),
			);
			const tunNft = fs.readFileSync(path.join(tmp, 'run/homeproxy.nft'), 'utf8');
			expect(tunNft).toContain('iifname != "br-lan" return');
			expect(tunNft).toContain('th dport 53 redirect to :5353');
		} finally {
			server.close();
			fs.rmSync(tmp, { recursive: true, force: true });
		}
	});
});
