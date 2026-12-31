export type AdblockMode = 'auto' | 'dnsmasq' | 'singbox_ruleset';
export type EffectiveAdblockMode = 'dnsmasq' | 'singbox_ruleset';
export type AdblockSchedule = 'off' | 'daily' | 'weekly';

export interface AdblockConfig {
	enabled: boolean;
	mode: AdblockMode;
	force_dns: boolean;
	schedule: AdblockSchedule;
	schedule_hour: number;
	sources: string;
	blocked_custom: string;
	allowed_custom: string;
}

export interface AdblockStatus {
	enabled: boolean;
	paused: boolean;
	pause_remaining_secs: number;
	configured_mode: AdblockMode;
	effective_mode: EffectiveAdblockMode;
	homeproxy_active: boolean;
	blocked_domains: number;
	last_updated_ts: number;
}

export const PRESET_SOURCES = ['anti-ad', 'oisd-small', 'adguard-dns'] as const;
export type PresetSource = (typeof PRESET_SOURCES)[number];

const DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

export function splitSources(raw: string): { presets: PresetSource[]; custom: string } {
	const items = raw
		.split(',')
		.map(s => s.trim())
		.filter(Boolean);
	const presetSet = new Set<string>(PRESET_SOURCES);
	const presets: PresetSource[] = [];
	const custom: string[] = [];
	for (const item of items) {
		if (presetSet.has(item)) {
			if (!presets.includes(item as PresetSource)) presets.push(item as PresetSource);
		} else {
			custom.push(item);
		}
	}
	return { presets, custom: custom.join(', ') };
}

export function joinSources(presets: readonly PresetSource[], custom: string): string {
	const extras = custom
		.split(',')
		.map(s => s.trim())
		.filter(Boolean);
	return [...presets, ...extras].join(',');
}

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
