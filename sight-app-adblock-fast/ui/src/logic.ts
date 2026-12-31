export type AdblockMode = 'auto' | 'dnsmasq' | 'singbox_ruleset';
export type EffectiveAdblockMode = 'dnsmasq' | 'singbox_ruleset';

export interface AdblockConfig {
	enabled: boolean;
	mode: AdblockMode;
	sources: string;
	blocked_custom: string;
	allowed_custom: string;
}

export interface AdblockStatus {
	enabled: boolean;
	configured_mode: AdblockMode;
	effective_mode: EffectiveAdblockMode;
	homeproxy_active: boolean;
	blocked_domains: number;
	last_updated_ts: number;
}

const DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

export function parseCustomDomains(raw: string): string[] {
	return raw
		.split(/[,\n\s]+/)
		.map(s => s.trim().toLowerCase())
		.filter(Boolean);
}

export function validateCustomDomains(raw: string): string | null {
	for (const d of parseCustomDomains(raw)) {
		if (!DOMAIN_RE.test(d)) {
			return 'error.invalid_domain';
		}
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
