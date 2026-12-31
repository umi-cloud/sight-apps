export type RoutingMode = 'gfwlist' | 'global' | 'bypass_cn' | 'direct';
export type ProxyMode = 'redirect_tproxy' | 'tun';
export type OutboundType = 'vless' | 'vmess' | 'trojan' | 'shadowsocks' | 'hysteria2';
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
	routing_mode: RoutingMode;
	proxy_mode: ProxyMode;
	outbound_type: OutboundType;
	server: string;
	server_port: number;
	uuid: string;
	ss_method: string;
	sni: string;
	dns_domestic: string;
	dns_remote: string;
	clash_api_addr: string;
	adblock_ruleset: boolean;
	direct_domains: string;
	proxy_domains: string;
	device_mode: DeviceMode;
	device_ips: string;
	sub_schedule?: SubSchedule;
}

export interface DiagnoseCheck {
	name: string;
	ok: boolean;
}

export interface HomeProxyStatus {
	running: boolean;
	enabled: boolean;
	active_node: string;
	nodes_count: number;
	routing_mode: RoutingMode;
	singbox_version: string;
	rules_count: number;
	clash_api: {
		reachable: boolean;
		connections: number;
		upload_bps: number;
		download_bps: number;
	};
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

export function validateHomeProxyConfig(cfg: HomeProxyConfig): string | null {
	if (!Number.isInteger(cfg.server_port) || cfg.server_port < 1 || cfg.server_port > 65535) {
		return 'error.invalid_port';
	}
	if (cfg.enabled && cfg.active_node.trim() === '' && cfg.server.trim() === '') {
		return 'error.server_required';
	}
	return null;
}

/// 解析常见代理分享链接（vless / trojan / hysteria2 / ss）为标准节点结构。
export function parseShareLink(raw: string): Omit<HomeProxyNode, 'id'> | null {
	const line = raw.trim();
	if (!line) return null;
	try {
		if (line.startsWith('vmess://')) {
			const b64 = line.slice(8).replace(/-/g, '+').replace(/_/g, '/');
			const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
			const decoded = new TextDecoder().decode(bytes);
			const obj = JSON.parse(decoded) as Record<string, unknown>;
			const srv = typeof obj.add === 'string' ? obj.add.trim() : '';
			if (!srv) return null;
			const port = Number(obj.port) || 443;
			const ps = typeof obj.ps === 'string' && obj.ps.trim() ? obj.ps.trim() : `${srv}:${port}`;
			const sni =
				(typeof obj.sni === 'string' && obj.sni.trim()) ||
				(typeof obj.host === 'string' && obj.host.trim()) ||
				srv;
			return {
				label: ps,
				type: 'vmess',
				server: srv,
				server_port: port,
				secret: typeof obj.id === 'string' ? obj.id.trim() : '',
				ss_method: '2022-blake3-aes-128-gcm',
				sni,
			};
		}
		if (line.startsWith('vless://') || line.startsWith('trojan://') || line.startsWith('hysteria2://') || line.startsWith('hy2://')) {
			const normalized = line.startsWith('hy2://') ? `hysteria2://${line.slice(6)}` : line;
			const u = new URL(normalized);
			const proto = u.protocol.replace(':', '') as OutboundType;
			const port = Number(u.port) || 443;
			if (!u.hostname) return null;
			return {
				label: decodeURIComponent(u.hash.replace(/^#/, '')) || `${u.hostname}:${port}`,
				type: proto,
				server: u.hostname,
				server_port: port,
				secret: decodeURIComponent(u.username),
				ss_method: '2022-blake3-aes-128-gcm',
				sni: u.searchParams.get('sni') ?? u.hostname,
			};
		}
		if (line.startsWith('ss://')) {
			const u = new URL(line);
			const port = Number(u.port) || 8388;
			let method = 'aes-256-gcm';
			let password = decodeURIComponent(u.password);
			if (!u.password && u.username) {
				const decoded = atob(decodeURIComponent(u.username));
				const sep = decoded.indexOf(':');
				if (sep > 0) {
					method = decoded.slice(0, sep);
					password = decoded.slice(sep + 1);
				}
			} else if (u.username) {
				method = decodeURIComponent(u.username);
			}
			if (!u.hostname) return null;
			return {
				label: decodeURIComponent(u.hash.replace(/^#/, '')) || `${u.hostname}:${port}`,
				type: 'shadowsocks',
				server: u.hostname,
				server_port: port,
				secret: password,
				ss_method: method,
				sni: '',
			};
		}
	} catch {
		return null;
	}
	return null;
}

export function interpolate(
	dict: Record<string, string>,
	key: string,
	params?: Record<string, string | number>,
): string {
	const tpl = dict[key] ?? key;
	if (!params) return tpl;
	return tpl.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, k: string) =>
		params[k] !== undefined ? String(params[k]) : `{${k}}`,
	);
}
