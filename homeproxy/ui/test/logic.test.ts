import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
	SHARED_UCODE_DIR,
	resolveUcodeBin,
	runUcodeScriptAsync,
	runUcodeScriptSync,
} from '../../../shared/test/ucode';
import { formatDuration } from '@sight/sdk/lib';
import {
	filterNodes,
	isDevicesDirty,
	isRoutingDirty,
	parseShareLink,
	validateDeviceConfig,
	validateRoutingConfig,
	validateSubUrl,
	type HomeProxyConfig,
	type HomeProxyNode,
} from '../src/logic';

const SCRIPT = path.resolve(__dirname, '../../root/usr/libexec/sight/homeproxy');
const LIB_DIR = path.resolve(__dirname, '../../root/usr/share/sight/homeproxy');

function runExec(action: string, payload?: unknown, env?: Record<string, string>) {
	return runUcodeScriptSync(SCRIPT, [action], payload, {
		SIGHT_HOMEPROXY_MOCK: '1',
		SIGHT_HOMEPROXY_LIB_DIR: LIB_DIR,
		...env,
	});
}

describe('sight-homeproxy logic & ucode engine', () => {
	it('validates config and parses VLESS/IPv6/Trojan-colon/legacy-SS share links', () => {
		const base: HomeProxyConfig = {
			enabled: true,
			active_node: '',
			outbound_mode: 'manual',
			routing_mode: 'gfwlist',
			proxy_mode: 'redirect_tproxy',
			proxy_router: true,
			allow_lan: false,
			ipv6_dns_mode: 'proxy_ipv4_only',
			block_quic: true,
			outbound_type: 'vless',
			server: '',
			server_port: 443,
			uuid: 'u',
			ss_method: '2022-blake3-aes-128-gcm',
			sni: 'example.com',
			dns_domestic: '223.5.5.5',
			dns_remote: 'https://1.1.1.1/dns-query',
			direct_domains: '',
			proxy_domains: '',
			direct_ips: '',
			proxy_ips: '',
			device_mode: 'all',
			device_ips: '',
		};
		expect(validateRoutingConfig(base)).toBeNull();
		expect(
			validateRoutingConfig({
				...base,
				direct_ips: '223.5.5.5\n114.114.114.0/24\n2400:3200::1',
				proxy_ips: '1.1.1.1, 149.154.160.0/20, 2606:4700::/32',
			}),
		).toBeNull();
		expect(validateRoutingConfig({ ...base, direct_ips: '999.1.1.1' })).toEqual({
			field: 'direct_ips',
			key: 'error.invalid_rule_ip',
			invalid: '999.1.1.1',
		});
		expect(validateRoutingConfig({ ...base, proxy_ips: '!1.1.1.1' })).toEqual({
			field: 'proxy_ips',
			key: 'error.invalid_rule_ip',
			invalid: '!1.1.1.1',
		});
		expect(validateRoutingConfig({ ...base, dns_domestic: '  ' })).toEqual({
			field: 'dns_domestic',
			key: 'error.invalid_dns',
		});
		expect(validateRoutingConfig({ ...base, dns_remote: 'https://1.1.1.1 /dns' })).toEqual({
			field: 'dns_remote',
			key: 'error.invalid_dns',
		});

		expect(validateDeviceConfig('all', 'anything')).toBeNull();
		expect(validateDeviceConfig('whitelist', '')).toEqual({ key: 'error.device_ips_required' });
		expect(validateDeviceConfig('blacklist', '')).toBeNull();
		expect(validateDeviceConfig('whitelist', '192.168.1.10\n10.0.0.0/24')).toBeNull();
		expect(validateDeviceConfig('whitelist', '192.168.1.256')).toEqual({
			key: 'error.invalid_device_ip',
			invalid: '192.168.1.256',
		});
		expect(validateDeviceConfig('blacklist', '10.0.0.0/33')).toEqual({
			key: 'error.invalid_device_ip',
			invalid: '10.0.0.0/33',
		});
		expect(validateDeviceConfig('whitelist', '!192.168.1.10')).toEqual({
			key: 'error.invalid_device_ip',
			invalid: '!192.168.1.10',
		});

		expect(validateSubUrl('https://sub.example.com/list')).toBe(true);
		expect(validateSubUrl('ftp://sub.example.com/list')).toBe(false);
		expect(validateSubUrl('https://sub.example.com/a b')).toBe(false);

		// 分流与设备草稿脏状态互相独立
		expect(isRoutingDirty(base, { ...base, device_mode: 'whitelist' })).toBe(false);
		expect(isDevicesDirty(base, { ...base, device_mode: 'whitelist' })).toBe(true);
		expect(isRoutingDirty(base, { ...base, proxy_mode: 'tun' })).toBe(true);
		expect(isRoutingDirty(base, { ...base, proxy_router: false })).toBe(true);
		expect(isRoutingDirty(base, { ...base, allow_lan: true })).toBe(true);
		expect(isRoutingDirty(base, { ...base, ipv6_dns_mode: 'dual_stack' })).toBe(true);
		expect(isRoutingDirty(base, { ...base, direct_ips: '223.5.5.5' })).toBe(true);
		expect(isRoutingDirty(base, { ...base, proxy_ips: '1.1.1.1' })).toBe(true);
		expect(isDevicesDirty(base, { ...base, proxy_mode: 'tun' })).toBe(false);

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
		expect(formatDuration(0)).toBe('0s');
		expect(formatDuration(45)).toBe('45s');
		expect(formatDuration(3725)).toBe('1h 2m');
		expect(formatDuration(90061, 'zh-CN')).toBe('1 天 1 小时');

		// IPv6 字面量应去掉外层方括号
		const vlessIpv6 = parseShareLink('vless://uuid-123@[2001:db8::1]:8443?sni=cdn.example.com#IPv6-HK');
		expect(vlessIpv6).toMatchObject({
			label: 'IPv6-HK',
			type: 'vless',
			server: '2001:db8::1',
			server_port: 8443,
			secret: 'uuid-123',
			sni: 'cdn.example.com',
		});

		// Trojan 密码含冒号不被截断
		const trojanColon = parseShareLink('trojan://user:pass-part@trj.example.com:443#TRJ');
		expect(trojanColon).toMatchObject({
			type: 'trojan',
			secret: 'user:pass-part',
			server: 'trj.example.com',
		});

		// SIP002 + 无填充 Base64 SS 链接
		const ssSip002 = parseShareLink('ss://YWVzLTI1Ni1nY206cGFzc3dvcmQ@ss.example.com:8388#SS-Node');
		expect(ssSip002).toMatchObject({
			label: 'SS-Node',
			type: 'shadowsocks',
			server: 'ss.example.com',
			server_port: 8388,
			ss_method: 'aes-256-gcm',
			secret: 'password',
		});

		// 传统整段 Base64 SS 链接
		const ssLegacyB64 = Buffer.from('chacha20-ietf-poly1305:my:secret@legacy.ss.test:9443').toString('base64').replace(/=+$/, '');
		const ssLegacy = parseShareLink(`ss://${ssLegacyB64}#Legacy-SS`);
		expect(ssLegacy).toMatchObject({
			label: 'Legacy-SS',
			type: 'shadowsocks',
			server: 'legacy.ss.test',
			server_port: 9443,
			ss_method: 'chacha20-ietf-poly1305',
			secret: 'my:secret',
		});

		// Hysteria2 含 obfs=salamander、obfs-password 与 alpn
		const hy2 = parseShareLink(
			'hy2://hy-pass@hy.example.com:8443?sni=hy.example.com&obfs=salamander&obfs-password=s-key&alpn=h3#HY2-JP',
		);
		expect(hy2).toMatchObject({
			label: 'HY2-JP',
			type: 'hysteria2',
			server: 'hy.example.com',
			server_port: 8443,
			secret: 'hy-pass',
			obfs: 'salamander',
			obfs_password: 's-key',
			alpn: 'h3',
		});
	});

	it('migrates legacy TSV, handles CIDR/multiline rules, DoH bootstrap, adblock toggle, and TUN device filtering', () => {
		const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sight-hp-test-'));
		const env = {
			SIGHT_HOMEPROXY_DIR: path.join(tmp, 'etc'),
			SIGHT_HOMEPROXY_RUN_DIR: path.join(tmp, 'run'),
			SIGHT_HOMEPROXY_CRON_FILE: path.join(tmp, 'crontabs/root'),
		};

		try {
			// 验证旧版 17 列 nodes.tsv 自动无损迁移至 nodes.json
			fs.mkdirSync(path.join(tmp, 'etc'), { recursive: true });
			fs.writeFileSync(
				path.join(tmp, 'etc/nodes.tsv'),
				'legacy-1\tOld HK\ttrojan\thk.old.test\t443\ttrj-sec\t2022-blake3-aes-128-gcm\thk.old.test\ttls\t\t\t\t\tws\t/ws\tcdn.old.test\tfalse\n',
			);
			const migrated = JSON.parse(runExec('nodes', {}, env)).nodes;
			expect(migrated).toHaveLength(1);
			expect(migrated[0]).toMatchObject({
				id: 'legacy-1',
				label: 'Old HK',
				type: 'trojan',
				transport: 'ws',
				path: '/ws',
				host: 'cdn.old.test',
			});
			expect(fs.existsSync(path.join(tmp, 'etc/nodes.json'))).toBe(true);

			// 独立保存订阅与规则集定时任务不改变代理启用状态
			const schedRes = JSON.parse(runExec('save-sub-schedule', { sub_schedule: 'daily' }, env));
			expect(schedRes).toEqual({ ok: true, sub_schedule: 'daily' });
			expect(fs.readFileSync(path.join(tmp, 'crontabs/root'), 'utf8')).toContain('# sight-homeproxy-sub');
			const rulesSchedRes = JSON.parse(runExec('save-rules-schedule', { rules_schedule: 'weekly' }, env));
			expect(rulesSchedRes).toEqual({ ok: true, rules_schedule: 'weekly' });
			expect(fs.readFileSync(path.join(tmp, 'crontabs/root'), 'utf8')).toContain('# sight-homeproxy-rules');

			// 无规则集文件时，gfwlist 与 bypass_cn 均回落 final=proxy 避免首次启用境外站点全直连超时
			runExec(
				'save-config',
				{
					enabled: true,
					active_node: 'legacy-1',
					routing_mode: 'gfwlist',
					proxy_mode: 'redirect_tproxy',
				},
				env,
			);
			const gfwNoRules = JSON.parse(runExec('render', {}, env));
			const gfwNoRulesDoc = JSON.parse(fs.readFileSync(gfwNoRules.config_path, 'utf8'));
			expect(gfwNoRulesDoc.route.final).toBe('proxy');

			// 准备规则集并验证 gfwlist 下 DNS 与路由对称（geolocation-!cn 走 dns-remote，其余走 dns-domestic）
			fs.mkdirSync(path.join(tmp, 'etc/ruleset'), { recursive: true });
			fs.writeFileSync(path.join(tmp, 'etc/ruleset/geosite-geolocation-!cn.srs'), 'srs');
			const gfwWithRules = JSON.parse(runExec('render', {}, env));
			const gfwWithRulesDoc = JSON.parse(fs.readFileSync(gfwWithRules.config_path, 'utf8'));
			expect(gfwWithRulesDoc.route.final).toBe('direct');
			expect(gfwWithRulesDoc.dns.final).toBe('dns-domestic');
			expect(gfwWithRulesDoc.dns.independent_cache).toBeUndefined();
			expect(gfwWithRulesDoc.dns.servers.find((s: { tag: string }) => s.tag === 'dns-domestic')).toMatchObject({
				type: 'https',
				server: '223.5.5.5',
				path: '/dns-query',
			});
			expect(gfwWithRulesDoc.dns.rules).toEqual(
				expect.arrayContaining([
					{ domain_regex: ['^[^.]+$'], server: 'dns-local' },
					{
						rule_set: 'geosite-geolocation-!cn',
						query_type: ['AAAA', 64, 65],
						action: 'predefined',
						rcode: 'NOERROR',
					},
					{ rule_set: 'geosite-geolocation-!cn', server: 'dns-remote' },
				]),
			);
			expect(gfwWithRulesDoc.dns.strategy).toBe('prefer_ipv4');
			expect(gfwWithRulesDoc.route.rules).toEqual(
				expect.arrayContaining([
					{ rule_set: 'geosite-geolocation-!cn', protocol: 'quic', action: 'reject' },
					{ rule_set: 'geosite-geolocation-!cn', outbound: 'proxy' },
				]),
			);

			fs.writeFileSync(path.join(tmp, 'etc/ruleset/geosite-cn.srs'), 'srs');
			fs.writeFileSync(path.join(tmp, 'etc/ruleset/geoip-cn.srs'), 'srs');
			fs.writeFileSync(path.join(tmp, 'etc/ruleset/cn_ipv4.txt'), '1.0.1.0/24, 114.114.114.0/24\n');
			fs.writeFileSync(
				path.join(tmp, 'etc/ruleset/adblock.json'),
				JSON.stringify({ version: 2, rules: [{ domain_suffix: ['ads.test'] }] }),
			);

			runExec(
				'save-config',
				{
					enabled: true,
					active_node: 'legacy-1',
					routing_mode: 'bypass_cn',
					proxy_mode: 'redirect_tproxy',
					allow_lan: true,
					ipv6_dns_mode: 'proxy_ipv4_only',
					block_quic: true,
					dns_domestic: 'https://dns.alidns.com/dns-query',
					dns_remote: 'https://[2606:4700:4700::1111]/dns-query',
					direct_domains: 'cn1.test\ncn2.test',
					proxy_domains: 'openai.com\nclaude.ai',
					direct_ips: '223.5.5.5\n2400:3200::/32',
					proxy_ips: '114.114.114.114\n149.154.160.0/20\n2606:4700::1111',
					device_mode: 'whitelist',
					device_ips: '192.168.1.10\n192.168.2.0/24',
				},
				env,
			);
			const applied = JSON.parse(
				runExec('apply', {}, { ...env, SIGHT_HOMEPROXY_LAN_DEVS: 'br-lan br-iot' }),
			);
			expect(applied.ok).toBe(true);

			const sbCfg = JSON.parse(fs.readFileSync(applied.singbox_config, 'utf8'));
			// sing-box 1.14 通过 CLI --disable-color 禁用色码，log JSON 中不可包含无效字段 disable_color
			expect(sbCfg.log).toEqual({ level: 'warn', timestamp: true });
			// 默认 redirect_tproxy 模式：TCP 走 Redirect (:7892)，UDP 走 TProxy (:7893)
			expect(sbCfg.inbounds[0]).toMatchObject({
				type: 'redirect',
				tag: 'redirect-in',
				listen_port: 7892,
			});
			expect(sbCfg.inbounds[1]).toMatchObject({
				type: 'tproxy',
				tag: 'tproxy-in',
				listen_port: 7893,
				network: 'udp',
			});
			// allow_lan=true 时 mixed-in 监听 :: 并仅对回环直走 proxy，LAN 客户端走常规分流
			expect(sbCfg.inbounds.find((i: { tag: string }) => i.tag === 'mixed-in')).toMatchObject({
				type: 'mixed',
				listen: '::',
				listen_port: 7890,
			});
			expect(sbCfg.route.rules).toEqual(
				expect.arrayContaining([
					{ inbound: 'mixed-in', source_ip_cidr: ['127.0.0.0/8', '::1/128'], outbound: 'proxy' },
					{ ip_cidr: ['223.5.5.5/32', '2400:3200::/32'], outbound: 'direct' },
					{
						ip_cidr: ['114.114.114.114/32', '149.154.160.0/20', '2606:4700::1111/128'],
						outbound: 'proxy',
					},
				]),
			);
			// bypass_cn + proxy_ipv4_only：geosite-cn 走国内保留双栈，随后统一屏蔽走远程的 AAAA
			expect(sbCfg.dns.strategy).toBe('prefer_ipv4');
			const cnDnsIdx = sbCfg.dns.rules.findIndex((r: { rule_set?: string }) => r.rule_set === 'geosite-cn');
			const tailAaaaIdx = sbCfg.dns.rules.findIndex(
				(r: { query_type?: string[]; domain_suffix?: string[] }) =>
					Array.isArray(r.query_type) && r.query_type.includes('AAAA') && !r.domain_suffix,
			);
			expect(cnDnsIdx).toBeGreaterThanOrEqual(0);
			expect(tailAaaaIdx).toBeGreaterThan(cnDnsIdx);
			expect(sbCfg.dns.servers.find((s: { tag: string }) => s.tag === 'dns-local')).toMatchObject({
				type: 'udp',
				server: '127.0.0.1',
				server_port: 53,
				routing_mark: 256,
			});
			expect(sbCfg.dns.servers.find((s: { tag: string }) => s.tag === 'dns-domestic')).toMatchObject({
				routing_mark: 256,
				domain_resolver: 'dns-bootstrap',
			});
			expect(sbCfg.dns.servers.find((s: { tag: string }) => s.tag === 'dns-bootstrap')).toMatchObject({
				routing_mark: 256,
			});
			expect(sbCfg.route.rules[0]).toEqual({ inbound: 'dns-in', action: 'hijack-dns' });
			expect(sbCfg.route.rules[1]).toEqual({ action: 'sniff' });
			// 专注纯 sing-box，不生成 experimental.clash_api
			expect(sbCfg.experimental).toBeUndefined();
			// 自动跟随 Adblock-Fast：adblock.json 存在即自动挂载，DNS 层返回 NXDOMAIN 避免客户端重试风暴
			expect(sbCfg.route.rule_set.map((r: { tag: string }) => r.tag)).toContain('adblock');
			expect(sbCfg.dns.rules).toEqual(
				expect.arrayContaining([
					{ domain_regex: ['^[^.]+$'], server: 'dns-local' },
					{ rule_set: 'adblock', action: 'predefined', rcode: 'NXDOMAIN' },
				]),
			);
			// bypass_cn + block_quic=true 时在 ip_is_private 之后注入 QUIC reject
			expect(sbCfg.route.rules).toEqual(
				expect.arrayContaining([{ protocol: 'quic', action: 'reject' }]),
			);
			// 域名型国内 DoH 自动注入 IP 引导解析器避免循环依赖
			expect(sbCfg.route.default_domain_resolver).toBe('dns-bootstrap');
			expect(sbCfg.dns.servers.some((s: { tag: string }) => s.tag === 'dns-bootstrap')).toBe(true);
			// IPv6 DoH 远端 DNS 解析正常
			expect(sbCfg.dns.servers[0]).toMatchObject({
				type: 'https',
				server: '2606:4700:4700::1111',
				path: '/dns-query',
				detour: 'proxy',
			});
			// proxy_domains 与 direct_domains 均进入 DNS 规则且无换行拼接损坏
			expect(sbCfg.dns.rules).toEqual(
				expect.arrayContaining([
					{ domain_suffix: ['lan', 'local', 'arpa'], server: 'dns-local' },
					{ domain_suffix: ['cn1.test', 'cn2.test'], server: 'dns-domestic' },
					{ domain_suffix: ['openai.com', 'claude.ai'], server: 'dns-remote' },
				]),
			);

			const nftText = fs.readFileSync(applied.nft_rules, 'utf8');
			expect(nftText).toContain('iifname != { "br-iot", "br-lan" } iifname != "docker*" return');
			expect(nftText).toContain('meta pkttype { broadcast, multicast } return');
			expect(nftText).toContain('udp dport { 67, 68, 546, 547 } return');
			expect(nftText).toContain('set cn_ipv4');
			expect(nftText).toContain('set direct_ipv4');
			expect(nftText).toContain('set proxy_ipv4');
			expect(nftText).toContain('ip daddr @direct_ipv4 return');
			expect(nftText).toContain('ip daddr @proxy_ipv4 meta nfproto ipv4 meta l4proto tcp redirect to :7892');
			expect(nftText).toContain('ip daddr @cn_ipv4 return');
			// @proxy_ipv4 必须在 @cn_ipv4 return 之前命中，确保强制代理的 CN IP 不被绕过
			expect(nftText.indexOf('ip daddr @proxy_ipv4')).toBeLessThan(nftText.indexOf('ip daddr @cn_ipv4 return'));
			// 设备白名单开启时，dns_redirect 必须拦截非 IPv4 防止排除设备的 IPv6 DNS 穿透劫持（docker* 豁免于 LAN 设备名单）
			expect(nftText).toContain('iifname != "docker*" meta nfproto != ipv4 return');
			// TCP 走 dstnat redirect :7892，路由器本机 DNS 与 TCP 出站走 dns_output / output_redirect，UDP 走 mangle tproxy :7893
			expect(nftText).toContain('chain dns_output');
			expect(nftText).toContain(
				'fib daddr type local meta nfproto { ipv4, ipv6 } meta l4proto { tcp, udp } th dport 53 redirect to :5353',
			);
			expect(nftText).toContain('100.64.0.0/10');
			expect(nftText).toContain('meta nfproto ipv4 udp dport 443 reject');
			expect(nftText).toContain('chain tcp_redirect');
			expect(nftText).toContain('chain output_redirect');
			expect(nftText).toContain('type nat hook output priority dstnat - 5; policy accept;');
			expect(nftText).toContain('meta nfproto ipv4 meta l4proto tcp redirect to :7892');
			expect(nftText).toContain(
				'meta nfproto ipv4 meta l4proto udp tproxy ip to 127.0.0.1:7893 meta mark set 0x1 accept',
			);
			// 设备白名单含 CIDR 且同时作用于 dns_redirect、tcp_redirect 与 prerouting 三条 LAN 链（不限制 docker* 与本机 output_redirect）
			const cidrMatches =
				nftText.match(/iifname != "docker\*" ip saddr != \{ 192\.168\.1\.10, 192\.168\.2\.0\/24 \} return/g) ?? [];
			expect(cidrMatches.length).toBe(3);

			// 关闭 proxy_router / allow_lan 并切换 ipv6_dns_mode=ipv4_only 与 dual_stack
			runExec('save-config', { proxy_router: false, allow_lan: false, ipv6_dns_mode: 'ipv4_only' }, env);
			const noRouterOut = JSON.parse(runExec('render', {}, env));
			const noRouterNft = fs.readFileSync(noRouterOut.nft_path, 'utf8');
			expect(noRouterNft).not.toContain('chain output_redirect');
			expect(noRouterNft).not.toContain('chain dns_output');
			expect(noRouterNft).not.toContain('docker*');
			const ipv4OnlyDoc = JSON.parse(fs.readFileSync(noRouterOut.config_path, 'utf8'));
			expect(ipv4OnlyDoc.dns.strategy).toBe('ipv4_only');
			expect(ipv4OnlyDoc.inbounds.find((i: { tag: string }) => i.tag === 'mixed-in').listen).toBe('127.0.0.1');
			runExec('save-config', { ipv6_dns_mode: 'dual_stack' }, env);
			const dualDoc = JSON.parse(fs.readFileSync(JSON.parse(runExec('render', {}, env)).config_path, 'utf8'));
			expect(dualDoc.dns.strategy).toBe('prefer_ipv4');
			expect(dualDoc.dns.rules.some((r: { query_type?: string[] }) => Array.isArray(r.query_type))).toBe(false);
			runExec('save-config', { proxy_router: true, ipv6_dns_mode: 'proxy_ipv4_only' }, env);

			// 验证 TUN 模式落实 source_ip_cidr 设备白名单 + strict_route=false + route_exclude_address + dns_output + 关闭 QUIC 阻断
			runExec('save-config', { proxy_mode: 'tun', block_quic: false }, env);
			const rendered = JSON.parse(runExec('render', {}, env));
			expect(rendered.ok).toBe(true);
			expect(fs.readFileSync(rendered.nft_path, 'utf8')).toContain('chain dns_output');
			const tunCfg = JSON.parse(fs.readFileSync(rendered.config_path, 'utf8'));
			expect(tunCfg.inbounds[0]).toMatchObject({ type: 'tun', strict_route: false });
			expect(tunCfg.inbounds[0].route_exclude_address).toEqual(
				expect.arrayContaining(['10.0.0.0/8', '100.64.0.0/10', '192.168.0.0/16', '255.255.255.255/32']),
			);
			expect(tunCfg.route.rules).toEqual(
				expect.arrayContaining([
					{ source_ip_cidr: ['192.168.1.10/32', '192.168.2.0/24'], invert: true, outbound: 'direct' },
					{ rule_set: 'adblock', action: 'reject' },
				]),
			);
			expect(tunCfg.route.rules.some((r: { protocol?: string }) => r.protocol === 'quic')).toBe(
				false,
			);

			// 删除 adblock.json 后自动跟随卸载 adblock 规则集
			fs.unlinkSync(path.join(tmp, 'etc/ruleset/adblock.json'));
			const noAbRender = JSON.parse(runExec('render', {}, env));
			const noAbDoc = JSON.parse(fs.readFileSync(noAbRender.config_path, 'utf8'));
			expect(noAbDoc.route.rule_set.map((r: { tag: string }) => r.tag)).not.toContain('adblock');

			// 批量导入多行分享链接与 Clash YAML（含 Hysteria2 obfs + ALPN）并验证 urltest 自动故障切换渲染
			const imported = JSON.parse(
				runExec(
					'import-links',
					{
						text: [
							'proxies:',
							'  - name: "HY2-Obfs"',
							'    type: hysteria2',
							'    server: 198.51.100.10',
							'    port: 8443',
							'    password: hy-secret',
							'    sni: hy.example.com',
							'    obfs: salamander',
							'    obfs-password: obfs-pw',
							'    alpn:',
							'      - h3',
							'  - { name: "VLESS-Flow", type: vless, server: 198.51.100.20, port: 443, uuid: "u-flow", tls: true, servername: "www.apple.com", client-fingerprint: "chrome", flow: "xtls-rprx-vision", reality-opts: { public-key: "PBK_FLOW", short-id: "12ab" } }',
						].join('\n'),
					},
					env,
				),
			);
			expect(imported.ok).toBe(true);
			expect(imported.imported).toBe(2);

			runExec('save-config', { proxy_mode: 'redirect_tproxy', outbound_mode: 'urltest' }, env);
			const urltestRender = JSON.parse(runExec('render', {}, env));
			const urltestDoc = JSON.parse(fs.readFileSync(urltestRender.config_path, 'utf8'));
			expect(urltestDoc.outbounds[0]).toMatchObject({
				type: 'urltest',
				tag: 'proxy',
				interval: '5m',
			});
			expect(urltestDoc.outbounds[0].outbounds.length).toBeGreaterThanOrEqual(3);
			const hy2Ob = urltestDoc.outbounds.find((o: { type: string }) => o.type === 'hysteria2');
			expect(hy2Ob).toMatchObject({
				server: '198.51.100.10',
				obfs: { type: 'salamander', password: 'obfs-pw' },
				tls: { enabled: true, server_name: 'hy.example.com', alpn: ['h3'] },
			});
			const urltestNft = fs.readFileSync(urltestRender.nft_path, 'utf8');
			expect(urltestNft).toContain('ip daddr { 198.51.100.10, 198.51.100.20 } return');
			// 切回手动模式方便后续单节点删除断言
			runExec('save-config', { outbound_mode: 'manual', proxy_mode: 'tun' }, env);

			// 局部保存不覆盖未传入字段（enabled / active_node / sub_schedule），且校验非法 IP/CIDR 与空白名单
			runExec('save-config', { routing_mode: 'global' }, env);
			const afterPartial = JSON.parse(runExec('get-config', {}, env));
			expect(afterPartial).toMatchObject({
				enabled: true,
				active_node: 'legacy-1',
				sub_schedule: 'daily',
				routing_mode: 'global',
				proxy_mode: 'tun',
			});
			expect(() =>
				runExec('save-config', { device_mode: 'whitelist', device_ips: '192.168.1.999' }, env),
			).toThrow();
			expect(() =>
				runExec('save-config', { device_mode: 'whitelist', device_ips: '' }, env),
			).toThrow();
			expect(() =>
				runExec('save-config', { dns_domestic: '223.5.5.5 8.8.8.8' }, env),
			).toThrow();
			expect(() =>
				runExec('save-config', { direct_ips: 'not-an-ip' }, env),
			).toThrow();
			expect(() =>
				runExec('save-config', { proxy_ips: '2001:db8::/129' }, env),
			).toThrow();
			expect(() =>
				runExec('save-config', { ipv6_dns_mode: 'bad_mode' }, env),
			).toThrow();

			// 删除当前活跃节点应自动清理 config.active_node、停用并停止服务
			const del = JSON.parse(runExec('delete-node', { id: 'legacy-1' }, env));
			expect(del.cleared_active).toBe(true);
			const afterDelCfg = JSON.parse(runExec('get-config', {}, env));
			expect(afterDelCfg.active_node).toBe('');
			expect(afterDelCfg.enabled).toBe(false);
			expect(JSON.parse(runExec('status', {}, env)).running).toBe(false);

			// 诊断（7 项检查，含 TProxy + br_netfilter 冲突检测）与外网连通性探测 + NDJSON 规则更新流
			const diag = JSON.parse(
				runExec(
					'diagnose',
					{},
					{ ...env, SIGHT_HOMEPROXY_BR_NETFILTER: '1' },
				),
			);
			expect(diag.checks).toHaveLength(7);
			expect(diag.checks.find((c: { name: string }) => c.name === 'service_running')?.ok).toBe(false);
			// TUN 模式下 br_netfilter 不冲突；切回 TProxy 应报冲突
			expect(diag.checks.find((c: { name: string }) => c.name === 'br_netfilter_compat')?.ok).toBe(true);
			runExec('save-config', { proxy_mode: 'redirect_tproxy' }, env);
			const diagTproxy = JSON.parse(
				runExec('diagnose', {}, { ...env, SIGHT_HOMEPROXY_BR_NETFILTER: '1' }),
			);
			expect(
				diagTproxy.checks.find((c: { name: string }) => c.name === 'br_netfilter_compat')?.ok,
			).toBe(false);

			// 校验 init.d 脚本使用 --disable-color 启动且在 TProxy 模式下自动清理 br_netfilter 冲突
			const initScript = fs.readFileSync(
				path.resolve(__dirname, '../../root/etc/init.d/homeproxy'),
				'utf8',
			);
			expect(initScript).toContain('START=99');
			expect(initScript).toContain('"$SINGBOX_BIN" --disable-color run -c "$SINGBOX_CFG"');
			expect(initScript).toContain('net.bridge.bridge-nf-call-iptables=0');

			const connStopped = JSON.parse(runExec('test-connectivity', {}, env));
			expect(connStopped.ok).toBe(false);

			const lines = runExec('update-rules', {}, env)
				.trim()
				.split('\n')
				.map(l => JSON.parse(l));
			expect(lines[lines.length - 1].type).toBe('done');
			expect(lines[lines.length - 1].data.changed).toBe(3);

			// 再次更新规则集内容未变时应跳过覆写与重载
			const lines2 = runExec('update-rules', {}, env)
				.trim()
				.split('\n')
				.map(l => JSON.parse(l));
			expect(lines2[lines2.length - 1].data.changed).toBe(0);
			expect(lines2[lines2.length - 1].data.updated).toBe(false);

			// status 应返回规则集目录与 4 项规则集状态明细
			const stRules = JSON.parse(runExec('status', {}, env));
			expect(stRules.ruleset_dir).toBe(path.join(tmp, 'etc/ruleset'));
			expect(stRules.rulesets).toHaveLength(4);
			expect(
				stRules.rulesets.filter((r: { required: boolean; exists: boolean }) => r.required && r.exists),
			).toHaveLength(3);

			// 卸载清理钩子（sightd 卸载前调用 cleanup）：停止服务、禁用配置、清除 cron 与运行产物，且重复调用幂等
			runExec('save-node', { id: 'cleanup-node', label: 'Cleanup', type: 'vless', server: '1.2.3.4', server_port: 443, secret: 'u' }, env);
			runExec('select-node', { id: 'cleanup-node' }, env);
			expect(JSON.parse(runExec('status', {}, env)).running).toBe(true);
			const clean1 = JSON.parse(
				runExec('cleanup', { event: 'uninstall', package: 'sight-homeproxy' }, env),
			);
			expect(clean1).toEqual({ ok: true });
			expect(JSON.parse(runExec('status', {}, env)).running).toBe(false);
			expect(JSON.parse(runExec('get-config', {}, env)).enabled).toBe(false);
			expect(fs.existsSync(path.join(tmp, 'run/sing-box.json'))).toBe(false);
			expect(fs.existsSync(path.join(tmp, 'run/homeproxy.nft'))).toBe(false);
			expect(fs.existsSync(path.join(tmp, 'etc/ruleset/cn_ipv4.txt'))).toBe(false);
			const cronAfter = fs.readFileSync(path.join(tmp, 'crontabs/root'), 'utf8');
			expect(cronAfter).not.toContain('sight-homeproxy-sub');
			expect(cronAfter).not.toContain('sight-homeproxy-rules');
			// 幂等校验：prerm 再次触发 cleanup / cleanup-uninstall 不报错
			expect(JSON.parse(runExec('cleanup', {}, env))).toEqual({ ok: true });
			expect(JSON.parse(runExec('cleanup-uninstall', {}, env))).toEqual({ ok: true });

			// 校验 manifest 声明 provides 与 backend.cleanup 契约
			const manifest = JSON.parse(
				fs.readFileSync(path.resolve(__dirname, '../../manifest.json'), 'utf8'),
			);
			expect(manifest.provides).toEqual(['dns', 'proxy']);
			expect(manifest.backend.cleanup).toEqual(['/usr/libexec/sight/homeproxy', 'cleanup']);
		} finally {
			fs.rmSync(tmp, { recursive: true, force: true });
		}
	});

	it('syncs subscriptions safely over HTTP, preserves old nodes on error, and probes real TCP latency', async () => {
		let failSub = false;
		const vmessJson = JSON.stringify({
			v: '2',
			ps: '东京 VMess',
			add: 'jp.vmess.test',
			port: '443',
			id: 'vmess-uuid-1',
			net: 'ws',
			host: 'cdn.vmess.test',
			path: '/vm',
			tls: 'tls',
		});
		const ssLegacyB64 = Buffer.from('aes-256-gcm:pw:colon@ss.legacy.test:8388')
			.toString('base64')
			.replace(/=+$/, '');
		const subText = [
			'vless://uuid-1@173.242.120.232:443?security=reality&flow=xtls-rprx-vision&sni=www.apple.com&pbk=TEST_PBK_KEY&sid=1a2b&fp=chrome#%E9%A6%99%E6%B8%AF-01',
			`vmess://${Buffer.from(vmessJson).toString('base64').replace(/=+$/, '')}`,
			`ss://${ssLegacyB64}#Legacy-SS`,
		].join('\n');
		const subB64 = Buffer.from(subText).toString('base64').replace(/=+$/, '');

		const httpSrv = http.createServer((req, res) => {
			if (req.url === '/sub') {
				if (failSub) {
					res.writeHead(200, { 'Content-Type': 'text/html' });
					res.end('<html><body>https://error.example.com expired</body></html>');
					return;
				}
				res.writeHead(200, { 'Content-Type': 'text/plain' });
				res.end(subB64);
			} else if (req.url && req.url.startsWith('/bad-html/')) {
				res.writeHead(200, { 'Content-Type': 'text/html' });
				res.end('<html>blocked</html>');
			} else if (req.url && req.url.startsWith('/missing/')) {
				res.writeHead(404);
				res.end('not found');
			} else if (req.url && req.url.startsWith('/good/') && req.url.endsWith('.srs')) {
				res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
				res.end(`SRS:${req.url.slice('/good'.length)}`);
			} else if (req.url && req.url.endsWith('.srs')) {
				res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
				res.end(`SRS:${req.url}`);
			} else {
				res.writeHead(404);
				res.end('not found');
			}
		});
		await new Promise<void>(resolve => httpSrv.listen(0, '127.0.0.1', resolve));
		const httpPort = (httpSrv.address() as net.AddressInfo).port;

		const tcpSrv = net.createServer(sock => sock.end());
		await new Promise<void>(resolve => tcpSrv.listen(0, '127.0.0.1', resolve));
		const tcpPort = (tcpSrv.address() as net.AddressInfo).port;

		const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sight-hp-sub-'));
		const env = {
			SIGHT_HOMEPROXY_MOCK: '1',
			SIGHT_HOMEPROXY_LIB_DIR: LIB_DIR,
			SIGHT_HOMEPROXY_DIR: path.join(tmp, 'etc'),
			SIGHT_HOMEPROXY_RUN_DIR: path.join(tmp, 'run'),
			SIGHT_HOMEPROXY_CRON_FILE: path.join(tmp, 'crontabs/root'),
		};

		try {
			const sub = JSON.parse(
				runExec('save-subscription', { name: 'Airport', url: `http://127.0.0.1:${httpPort}/sub` }, env),
			);
			expect(sub.ok).toBe(true);

			const synced = JSON.parse(
				(await runUcodeScriptAsync(SCRIPT, ['sync-subscriptions'], {}, env)).stdout,
			);
			expect(synced).toMatchObject({ ok: true, synced: 1, imported: 3, failed: 0 });
			const nodes = JSON.parse(runExec('nodes', {}, env)).nodes;
			expect(nodes).toHaveLength(3);
			expect(nodes[0]).toMatchObject({
				label: '香港-01',
				type: 'vless',
				server: '173.242.120.232',
				security: 'reality',
				flow: 'xtls-rprx-vision',
				pbk: 'TEST_PBK_KEY',
				sid: '1a2b',
				fp: 'chrome',
			});
			expect(nodes[1]).toMatchObject({
				label: '东京 VMess',
				type: 'vmess',
				transport: 'ws',
				path: '/vm',
			});
			expect(nodes[2]).toMatchObject({
				label: 'Legacy-SS',
				type: 'shadowsocks',
				ss_method: 'aes-256-gcm',
				secret: 'pw:colon',
			});

			// 订阅返回 HTML 错误页时必须保留原有 3 个有效节点不清空
			failSub = true;
			await expect(
				runUcodeScriptAsync(SCRIPT, ['sync-subscriptions'], {}, env),
			).rejects.toThrow();
			expect(JSON.parse(runExec('nodes', {}, env)).nodes).toHaveLength(3);

			// 启用订阅节点后删除该订阅应自动停止服务并清空 active_node / enabled
			const activeSubNodeId = nodes[0].id;
			runExec('select-node', { id: activeSubNodeId }, env);
			expect(JSON.parse(runExec('status', {}, env)).running).toBe(true);
			const delSub = JSON.parse(runExec('delete-subscription', { id: sub.id }, env));
			expect(delSub.cleared_active).toBe(true);
			expect(JSON.parse(runExec('get-config', {}, env))).toMatchObject({
				active_node: '',
				enabled: false,
			});
			expect(JSON.parse(runExec('status', {}, env)).running).toBe(false);

			// 真实 ucode socket TCP 测速：开放端口返回 >=1ms，关闭端口返回 ok: false
			const probeOk = JSON.parse(
				(
					await runUcodeScriptAsync(
						SCRIPT,
						['test-node'],
						{ server: '127.0.0.1', server_port: tcpPort },
						env,
					)
				).stdout,
			);
			expect(probeOk.ok).toBe(true);
			expect(probeOk.latency_ms).toBeGreaterThanOrEqual(1);

			const probeClosed = JSON.parse(
				(
					await runUcodeScriptAsync(
						SCRIPT,
						['test-node'],
						{ server: '127.0.0.1', server_port: 1 },
						env,
					)
				).stdout,
			);
			expect(probeClosed.ok).toBe(false);

			// 真实 HTTP 规则集下载（验证坏镜像/HTML 被拒后自动切到备用镜像）
			const base = `http://127.0.0.1:${httpPort}`;
			const { stdout: rsOut } = await runUcodeScriptAsync(SCRIPT, ['update-rules'], undefined, {
				SIGHT_HOMEPROXY_MOCK: '0',
				SIGHT_HOMEPROXY_LIB_DIR: LIB_DIR,
				SIGHT_HOMEPROXY_DIR: path.join(tmp, 'etc'),
				SIGHT_HOMEPROXY_RUN_DIR: path.join(tmp, 'run'),
				SIGHT_HOMEPROXY_GEOSITE_BASE: `${base}/bad-html,${base}/missing,${base}/good`,
				SIGHT_HOMEPROXY_GEOIP_BASE: `${base}/bad-html,${base}/good`,
			});
			const rsFrames = rsOut
				.trim()
				.split('\n')
				.map(l => JSON.parse(l));
			expect(rsFrames[rsFrames.length - 1].type).toBe('done');
			expect(fs.readFileSync(path.join(tmp, 'etc/ruleset/geosite-cn.srs'), 'utf8')).toBe(
				'SRS:/geosite-cn.srs',
			);
		} finally {
			httpSrv.close();
			tcpSrv.close();
			fs.rmSync(tmp, { recursive: true, force: true });
		}
	});

	it('does not deadlock when init.d invokes homeproxy render during apply/service/select-node', async () => {
		const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sight-hp-lock-'));
		try {
			const binDir = path.join(tmp, 'bin');
			fs.mkdirSync(binDir, { recursive: true });
			const initLog = path.join(tmp, 'init.log');

			// 构造模拟 sing-box、nft、pidof 与 init.d/homeproxy（在 restart 期间刻意反向回调 homeproxy render 验证无锁重入死锁）
			const fakeSingbox = path.join(binDir, 'sing-box');
			fs.writeFileSync(fakeSingbox, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
			const fakeNft = path.join(binDir, 'nft');
			fs.writeFileSync(fakeNft, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
			const fakePidof = path.join(binDir, 'pidof');
			fs.writeFileSync(fakePidof, '#!/bin/sh\necho 4242\nexit 0\n', { mode: 0o755 });

			const ucodeBin = resolveUcodeBin();
			const fakeInit = path.join(binDir, 'init-homeproxy');
			fs.writeFileSync(
				fakeInit,
				[
					'#!/bin/sh',
					`echo "op=$1 skip=${'${SIGHT_HOMEPROXY_SKIP_RENDER:-0}'}" >> "${initLog}"`,
					'if [ "$1" = "restart" ]; then',
					`  "${ucodeBin}" -L "${SHARED_UCODE_DIR}/*.uc" "${SCRIPT}" render </dev/null >/dev/null || exit 1`,
					'fi',
					'exit 0',
				].join('\n') + '\n',
				{ mode: 0o755 },
			);

			const env: Record<string, string> = {
				PATH: `${binDir}:${process.env.PATH || ''}`,
				SIGHT_HOMEPROXY_MOCK: '0',
				SIGHT_HOMEPROXY_LIB_DIR: LIB_DIR,
				SIGHT_HOMEPROXY_DIR: path.join(tmp, 'etc'),
				SIGHT_HOMEPROXY_RUN_DIR: path.join(tmp, 'run'),
				SIGHT_HOMEPROXY_CRON_FILE: path.join(tmp, 'crontabs/root'),
				SIGHT_SINGBOX_BIN: fakeSingbox,
				SIGHT_HOMEPROXY_INIT_SCRIPT: fakeInit,
				SIGHT_HOMEPROXY_LAN_DEVS: 'br-lan',
				SIGHT_SKIP_ADBLOCK_NOTIFY: '1',
			};

			const savedNode = JSON.parse(
				(
					await runUcodeScriptAsync(
						SCRIPT,
						['save-node'],
						{
							label: 'Deadlock-Check',
							type: 'vless',
							server: '1.2.3.4',
							server_port: 443,
							secret: 'uuid-lock',
						},
						env,
					)
				).stdout,
			);
			expect(savedNode.ok).toBe(true);

			const selected = JSON.parse(
				(await runUcodeScriptAsync(SCRIPT, ['select-node'], { id: savedNode.id }, env)).stdout,
			);
			expect(selected.ok).toBe(true);

			const applied = JSON.parse(
				(await runUcodeScriptAsync(SCRIPT, ['apply'], undefined, env)).stdout,
			);
			expect(applied.ok).toBe(true);

			const restarted = JSON.parse(
				(await runUcodeScriptAsync(SCRIPT, ['service'], { op: 'restart' }, env)).stdout,
			);
			expect(restarted.ok).toBe(true);

			const logLines = fs.readFileSync(initLog, 'utf8').trim().split('\n');
			expect(logLines).toEqual([
				'op=restart skip=1',
				'op=restart skip=1',
				'op=restart skip=1',
			]);

			// 验证 logs 动作不依赖 OpenWrt logread -e（POSIX BRE 不支持 |），能正确过滤 sing-box/homeproxy 并剥离 ANSI 颜色码
			const fakeLogread = path.join(binDir, 'logread');
			fs.writeFileSync(
				fakeLogread,
				[
					'#!/bin/sh',
					'printf "Fri Jan 1 20:00:10 2027 daemon.info dnsmasq[1]: ignored\\n"',
					'printf "Fri Jan 1 20:00:11 2027 daemon.err sing-box[4486]: \\033[31mERROR\\033[0m dial failed\\n"',
					'printf "Fri Jan 1 20:00:12 2027 daemon.err sight-homeproxy: started ok\\n"',
				].join('\n') + '\n',
				{ mode: 0o755 },
			);
			const logsRes = JSON.parse(
				(await runUcodeScriptAsync(SCRIPT, ['logs'], { lines: 20 }, env)).stdout,
			);
			expect(logsRes.lines).toEqual([
				'Fri Jan 1 20:00:11 2027 daemon.err sing-box[4486]: ERROR dial failed',
				'Fri Jan 1 20:00:12 2027 daemon.err sight-homeproxy: started ok',
			]);

			// 实机链路 cleanup 钩子应停服、清 nft/策略路由并通知 adblock-fast 切回 dnsmasq
			const cleanupLog = path.join(tmp, 'cleanup.log');
			fs.writeFileSync(
				fakeNft,
				`#!/bin/sh\necho "nft $*" >> "${cleanupLog}"\nexit 0\n`,
				{ mode: 0o755 },
			);
			const fakeIp = path.join(binDir, 'ip');
			fs.writeFileSync(
				fakeIp,
				`#!/bin/sh\necho "ip $*" >> "${cleanupLog}"\n[ "$1" = "rule" ] && exit 1\nexit 0\n`,
				{ mode: 0o755 },
			);
			const fakeAdblock = path.join(binDir, 'adblock-fast');
			fs.writeFileSync(
				fakeAdblock,
				`#!/bin/sh\necho "adblock $*" >> "${cleanupLog}"\nexit 0\n`,
				{ mode: 0o755 },
			);
			const cleanupRes = JSON.parse(
				(
					await runUcodeScriptAsync(
						SCRIPT,
						['cleanup'],
						{ event: 'uninstall', package: 'sight-homeproxy' },
						{
							...env,
							SIGHT_SKIP_ADBLOCK_NOTIFY: '0',
							SIGHT_ADBLOCK_BIN: fakeAdblock,
						},
					)
				).stdout,
			);
			expect(cleanupRes).toEqual({ ok: true });
			const initAfterCleanup = fs.readFileSync(initLog, 'utf8').trim().split('\n');
			expect(initAfterCleanup[initAfterCleanup.length - 1]).toBe('op=stop skip=0');
			const cleanEvents = fs.readFileSync(cleanupLog, 'utf8').trim().split('\n');
			expect(cleanEvents).toEqual([
				'nft delete table inet sight_homeproxy',
				'ip rule del fwmark 0x1 table 100',
				'ip route flush table 100',
				'adblock sync',
			]);
		} finally {
			fs.rmSync(tmp, { recursive: true, force: true });
		}
	});
});
