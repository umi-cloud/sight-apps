export type RoutingMode = 'gfwlist' | 'global' | 'bypass_cn' | 'direct';
export type ProxyMode = 'redirect_tproxy' | 'tun';
export type OutboundType = 'vless' | 'vmess' | 'trojan' | 'shadowsocks' | 'hysteria2';

export interface HomeProxyConfig {
	enabled: boolean;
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
}

export interface DiagnoseCheck {
	name: string;
	ok: boolean;
}

export function usesPasswordAuth(otype: OutboundType): boolean {
	return otype === 'trojan' || otype === 'shadowsocks' || otype === 'hysteria2';
}

export interface HomeProxyStatus {
	running: boolean;
	enabled: boolean;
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

export function validateHomeProxyConfig(cfg: HomeProxyConfig): string | null {
	if (!Number.isInteger(cfg.server_port) || cfg.server_port < 1 || cfg.server_port > 65535) {
		return 'error.invalid_port';
	}
	if (cfg.enabled && cfg.server.trim() === '') {
		return 'error.server_required';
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
