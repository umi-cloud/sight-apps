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

export const PRESET_SOURCE_META: Record<PresetSource, { name: string; url: string }> = {
	'anti-ad': { name: 'anti-AD (CN)', url: 'https://anti-ad.net/domains.txt' },
	'oisd-small': { name: 'OISD Small', url: 'https://small.oisd.nl/domainswild2' },
	'adguard-dns': {
		name: 'AdGuard DNS Filter',
		url: 'https://adguardteam.github.io/AdGuardSDNSFilter/Filters/filter.txt',
	},
};

const DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

export function splitSources(raw: string): { presets: PresetSource[]; customList: string[] } {
	const items = raw
		.split(',')
		.map(s => s.trim())
		.filter(Boolean);
	const presetSet = new Set<string>(PRESET_SOURCES);
	const presets: PresetSource[] = [];
	const customList: string[] = [];
	for (const item of items) {
		if (presetSet.has(item)) {
			if (!presets.includes(item as PresetSource)) presets.push(item as PresetSource);
		} else if (!customList.includes(item)) {
			customList.push(item);
		}
	}
	return { presets, customList };
}

export function joinSources(presets: readonly PresetSource[], customList: readonly string[]): string {
	const extras = customList.map(s => s.trim()).filter(Boolean);
	return [...presets, ...extras].join(',');
}

export function isValidSourceUrl(raw: string): boolean {
	const trimmed = raw.trim();
	return /^https?:\/\/[^\s,]+$/i.test(trimmed);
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
