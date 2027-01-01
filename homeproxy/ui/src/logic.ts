import { isValidIpOrCidr } from '@sight/sdk/lib';

export type RoutingMode = 'gfwlist' | 'global' | 'bypass_cn' | 'direct';
export type ProxyMode = 'redirect_tproxy' | 'tun';
export type OutboundMode = 'manual' | 'urltest';
export type Ipv6DnsMode = 'proxy_ipv4_only' | 'ipv4_only' | 'dual_stack';
export type OutboundType = 'vless' | 'vmess' | 'trojan' | 'shadowsocks' | 'hysteria2';
export type NodeSecurity = '' | 'tls' | 'reality' | 'none';
export type NodeTransport = 'tcp' | 'ws' | 'grpc' | 'httpupgrade';
export type NodeTypeFilter = 'all' | OutboundType;
export type DeviceMode = 'all' | 'whitelist' | 'blacklist';
export type SubSchedule = 'off' | 'daily' | 'weekly';
export type HomeProxyTab = 'nodes' | 'subscriptions' | 'routing' | 'devices' | 'maintenance';

export interface HomeProxyNode {
	id: string;
	label: string;
	type: OutboundType;
	server: string;
	server_port: number;
	secret: string;
	ss_method: string;
	sni: string;
	security?: NodeSecurity;
	flow?: string;
	pbk?: string;
	sid?: string;
	fp?: string;
	transport?: NodeTransport;
	path?: string;
	host?: string;
	alpn?: string;
	obfs?: string;
	obfs_password?: string;
	insecure?: boolean;
}

export interface HomeProxySubscription {
	id: string;
	name: string;
	url: string;
	updated_ts: number;
}

export interface HomeProxyConfig {
	enabled: boolean;
	active_node: string;
	outbound_mode: OutboundMode;
	routing_mode: RoutingMode;
	proxy_mode: ProxyMode;
	proxy_router: boolean;
	allow_lan: boolean;
	ipv6_dns_mode: Ipv6DnsMode;
	block_quic: boolean;
	outbound_type: OutboundType;
	server: string;
	server_port: number;
	uuid: string;
	ss_method: string;
	sni: string;
	dns_domestic: string;
	dns_remote: string;
	direct_domains: string;
	proxy_domains: string;
	direct_ips: string;
	proxy_ips: string;
	device_mode: DeviceMode;
	device_ips: string;
	sub_schedule?: SubSchedule;
	rules_schedule?: SubSchedule;
}

export interface DiagnoseCheck {
	name: string;
	ok: boolean;
	latency_ms?: number;
}

export interface RulesetItem {
	id: string;
	file: string;
	source: string;
	required: boolean;
	exists: boolean;
	size_bytes: number;
	updated_ts: number;
}

export interface HomeProxyStatus {
	running: boolean;
	enabled: boolean;
	pid: number;
	uptime_secs: number;
	rss_bytes: number;
	nft_active: boolean;
	active_node: string;
	outbound_mode?: OutboundMode;
	nodes_count: number;
	subs_count: number;
	routing_mode: RoutingMode;
	proxy_mode: ProxyMode;
	singbox_version: string;
	rules_count: number;
	ruleset_dir?: string;
	rulesets?: RulesetItem[];
}

export function usesPasswordAuth(otype: OutboundType): boolean {
	return otype === 'trojan' || otype === 'shadowsocks' || otype === 'hysteria2';
}

export function filterNodes(
	nodes: readonly HomeProxyNode[],
	query: string,
	typeFilter: NodeTypeFilter,
): HomeProxyNode[] {
	const q = query.trim().toLowerCase();
	return nodes.filter(n => {
		if (typeFilter !== 'all' && n.type !== typeFilter) return false;
		if (!q) return true;
		return (
			n.label.toLowerCase().includes(q) ||
			n.server.toLowerCase().includes(q) ||
			n.type.toLowerCase().includes(q)
		);
	});
}

export function findInvalidIpOrCidr(raw: string): string | null {
	const tokens = raw
		.split(/[\s,;]+/)
		.map(s => s.trim())
		.filter(Boolean);
	for (const token of tokens) {
		if (token.startsWith('!') || !isValidIpOrCidr(token, 'any')) {
			return token;
		}
	}
	return null;
}

export function validateRoutingConfig(
	cfg: Pick<HomeProxyConfig, 'dns_domestic' | 'dns_remote' | 'direct_ips' | 'proxy_ips'>,
): { field: 'dns_domestic' | 'dns_remote' | 'direct_ips' | 'proxy_ips'; key: string; invalid?: string } | null {
	if (!cfg.dns_domestic.trim() || /\s/.test(cfg.dns_domestic.trim())) {
		return { field: 'dns_domestic', key: 'error.invalid_dns' };
	}
	if (!cfg.dns_remote.trim() || /\s/.test(cfg.dns_remote.trim())) {
		return { field: 'dns_remote', key: 'error.invalid_dns' };
	}
	const badDirectIp = findInvalidIpOrCidr(cfg.direct_ips ?? '');
	if (badDirectIp) {
		return { field: 'direct_ips', key: 'error.invalid_rule_ip', invalid: badDirectIp };
	}
	const badProxyIp = findInvalidIpOrCidr(cfg.proxy_ips ?? '');
	if (badProxyIp) {
		return { field: 'proxy_ips', key: 'error.invalid_rule_ip', invalid: badProxyIp };
	}
	return null;
}

export function validateDeviceConfig(
	mode: DeviceMode,
	rawIps: string,
): { key: string; invalid?: string } | null {
	if (mode === 'all') return null;
	const tokens = rawIps
		.split(/[\s,;]+/)
		.map(s => s.trim())
		.filter(Boolean);
	if (mode === 'whitelist' && tokens.length === 0) {
		return { key: 'error.device_ips_required' };
	}
	for (const token of tokens) {
		if (token.startsWith('!') || !isValidIpOrCidr(token, 'ipv4')) {
			return { key: 'error.invalid_device_ip', invalid: token };
		}
	}
	return null;
}

export function validateSubUrl(raw: string): boolean {
	const s = raw.trim();
	return /^https?:\/\/[^\s"'<>\\]+$/.test(s);
}

export function isRoutingDirty(saved: HomeProxyConfig | null, draft: HomeProxyConfig | null): boolean {
	if (!saved || !draft) return false;
	return (
		saved.outbound_mode !== draft.outbound_mode ||
		saved.routing_mode !== draft.routing_mode ||
		saved.proxy_mode !== draft.proxy_mode ||
		saved.proxy_router !== draft.proxy_router ||
		saved.allow_lan !== draft.allow_lan ||
		saved.ipv6_dns_mode !== draft.ipv6_dns_mode ||
		saved.block_quic !== draft.block_quic ||
		saved.dns_domestic !== draft.dns_domestic ||
		saved.dns_remote !== draft.dns_remote ||
		saved.direct_domains !== draft.direct_domains ||
		saved.proxy_domains !== draft.proxy_domains ||
		saved.direct_ips !== draft.direct_ips ||
		saved.proxy_ips !== draft.proxy_ips
	);
}

export function isDevicesDirty(saved: HomeProxyConfig | null, draft: HomeProxyConfig | null): boolean {
	if (!saved || !draft) return false;
	return saved.device_mode !== draft.device_mode || saved.device_ips !== draft.device_ips;
}

/** 将秒数格式化为紧凑运行时长（如 45s、12m、2h 15m、3d 4h）。 */
export function formatDurationShort(secs: number): string {
	if (!Number.isFinite(secs) || secs <= 0) return '—';
	const total = Math.floor(secs);
	const d = Math.floor(total / 86400);
	const h = Math.floor((total % 86400) / 3600);
	const m = Math.floor((total % 3600) / 60);
	const s = total % 60;
	if (d > 0) return h > 0 ? `${d}d ${h}h` : `${d}d`;
	if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
	if (m > 0) return `${m}m`;
	return `${s}s`;
}

function decodeBase64Utf8(raw: string): string | null {
	const cleaned = raw.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
	if (!cleaned) return '';
	const mod = cleaned.length % 4;
	if (mod === 1) return null;
	const padded = mod === 2 ? `${cleaned}==` : mod === 3 ? `${cleaned}=` : cleaned;
	const bytes = Uint8Array.from(atob(padded), c => c.charCodeAt(0));
	return new TextDecoder().decode(bytes);
}

function stripIpv6Brackets(host: string): string {
	return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
}

/// 解析常见代理分享链接（vless / vmess / trojan / hysteria2 / ss）为标准节点结构（与后端 parser.uc 保持一致）。
export function parseShareLink(raw: string): Omit<HomeProxyNode, 'id'> | null {
	const line = raw.trim();
	if (!line) return null;
	try {
		if (line.startsWith('vmess://')) {
			const decoded = decodeBase64Utf8(line.slice(8));
			if (!decoded) return null;
			const obj = JSON.parse(decoded) as Record<string, unknown>;
			const srv = typeof obj.add === 'string' ? stripIpv6Brackets(obj.add.trim()) : '';
			if (!srv) return null;
			const port = Number(obj.port) || 443;
			const ps = typeof obj.ps === 'string' && obj.ps.trim() ? obj.ps.trim() : `${srv}:${port}`;
			const host = typeof obj.host === 'string' ? obj.host.trim() : '';
			const sni = (typeof obj.sni === 'string' && obj.sni.trim()) || host || srv;
			const netRaw = typeof obj.net === 'string' ? obj.net.trim() : 'tcp';
			const transport: NodeTransport =
				netRaw === 'ws' || netRaw === 'grpc' || netRaw === 'httpupgrade' ? netRaw : 'tcp';
			const security: NodeSecurity = obj.tls === 'tls' ? 'tls' : 'none';
			const alpn =
				typeof obj.alpn === 'string'
					? obj.alpn.trim()
					: Array.isArray(obj.alpn)
						? obj.alpn.map(x => String(x)).join(',')
						: '';
			return {
				label: ps,
				type: 'vmess',
				server: srv,
				server_port: port,
				secret: typeof obj.id === 'string' ? obj.id.trim() : '',
				ss_method: '2022-blake3-aes-128-gcm',
				sni,
				security,
				flow: '',
				pbk: '',
				sid: '',
				fp: typeof obj.fp === 'string' ? obj.fp.trim() : '',
				transport,
				path: typeof obj.path === 'string' ? obj.path.trim() : '',
				host,
				alpn,
				obfs: '',
				obfs_password: '',
				insecure: false,
			};
		}
		if (
			line.startsWith('vless://') ||
			line.startsWith('trojan://') ||
			line.startsWith('hysteria2://') ||
			line.startsWith('hy2://')
		) {
			const normalized = line.startsWith('hy2://') ? `hysteria2://${line.slice(6)}` : line;
			const u = new URL(normalized);
			const proto = u.protocol.replace(':', '') as OutboundType;
			const port = Number(u.port) || 443;
			const host = stripIpv6Brackets(u.hostname);
			if (!host) return null;
			// 兼容 Trojan / Hysteria2 密码含冒号（URL 解析会拆成 username + password）
			const rawSecret = u.password
				? `${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`
				: decodeURIComponent(u.username);
			const pbk = u.searchParams.get('pbk') ?? '';
			const rawSec = (u.searchParams.get('security') ?? '').toLowerCase();
			const security: NodeSecurity =
				rawSec === 'reality' || rawSec === 'tls' || rawSec === 'none'
					? rawSec
					: pbk
						? 'reality'
						: 'tls';
			const rawType = (u.searchParams.get('type') ?? '').toLowerCase();
			const transport: NodeTransport =
				rawType === 'ws' || rawType === 'grpc' || rawType === 'httpupgrade' ? rawType : 'tcp';
			const rawInsec = u.searchParams.get('insecure') ?? u.searchParams.get('allowInsecure') ?? '';
			return {
				label: decodeURIComponent(u.hash.replace(/^#/, '')) || `${host}:${port}`,
				type: proto,
				server: host,
				server_port: port,
				secret: rawSecret,
				ss_method: '2022-blake3-aes-128-gcm',
				sni: u.searchParams.get('sni') ?? u.searchParams.get('peer') ?? host,
				security,
				flow: u.searchParams.get('flow') ?? '',
				pbk,
				sid: u.searchParams.get('sid') ?? '',
				fp: u.searchParams.get('fp') ?? '',
				transport,
				path: u.searchParams.get('path') ?? u.searchParams.get('serviceName') ?? '',
				host: u.searchParams.get('host') ?? '',
				alpn: u.searchParams.get('alpn') ?? '',
				obfs: proto === 'hysteria2' ? (u.searchParams.get('obfs') ?? '').toLowerCase() : '',
				obfs_password:
					proto === 'hysteria2'
						? (u.searchParams.get('obfs-password') ?? u.searchParams.get('obfs_password') ?? '')
						: '',
				insecure: rawInsec === '1' || rawInsec.toLowerCase() === 'true',
			};
		}
		if (line.startsWith('ss://')) {
			let rest = line.slice(5);
			let label = '';
			const hashIdx = rest.indexOf('#');
			if (hashIdx >= 0) {
				label = decodeURIComponent(rest.slice(hashIdx + 1));
				rest = rest.slice(0, hashIdx);
			}
			const qIdx = rest.indexOf('?');
			if (qIdx >= 0) rest = rest.slice(0, qIdx);

			let normalized = `ss://${rest}`;
			if (!rest.includes('@')) {
				const decAll = decodeBase64Utf8(rest);
				if (!decAll || !decAll.includes('@')) return null;
				const at = decAll.lastIndexOf('@');
				const ui = decAll.slice(0, at);
				const hp = decAll.slice(at + 1);
				const sep = ui.indexOf(':');
				if (sep <= 0) return null;
				const m = encodeURIComponent(ui.slice(0, sep));
				const p = encodeURIComponent(ui.slice(sep + 1));
				normalized = `ss://${m}:${p}@${hp}`;
			}
			const u = new URL(normalized);
			const host = stripIpv6Brackets(u.hostname);
			if (!host) return null;
			const port = Number(u.port) || 8388;
			let method = 'aes-256-gcm';
			let password = decodeURIComponent(u.password);
			if (!u.password && u.username) {
				const decoded = decodeBase64Utf8(decodeURIComponent(u.username));
				if (decoded && decoded.includes(':')) {
					const sep = decoded.indexOf(':');
					method = decoded.slice(0, sep);
					password = decoded.slice(sep + 1);
				} else {
					password = decodeURIComponent(u.username);
				}
			} else if (u.username) {
				method = decodeURIComponent(u.username);
			}
			return {
				label: label || `${host}:${port}`,
				type: 'shadowsocks',
				server: host,
				server_port: port,
				secret: password,
				ss_method: method,
				sni: '',
				security: 'none',
				flow: '',
				pbk: '',
				sid: '',
				fp: '',
				transport: 'tcp',
				path: '',
				host: '',
				insecure: false,
			};
		}
	} catch {
		return null;
	}
	return null;
}
