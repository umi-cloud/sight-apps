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

export interface SourceStat {
	ok: boolean;
	cached: boolean;
	count: number;
	updated_ts: number;
	error: string;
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
	source_stats?: Record<string, SourceStat>;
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

export interface CustomSource {
	name: string;
	url: string;
}

const DOMAIN_RE = /^(?![0-9.]+$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

function parseCustomSource(item: string): CustomSource {
	const sep = item.indexOf('|');
	if (sep > 0) {
		const candidateUrl = item.slice(sep + 1).trim();
		if (isValidSourceUrl(candidateUrl)) {
			return { name: item.slice(0, sep).trim(), url: candidateUrl };
		}
	}
	return { name: '', url: item };
}

export function splitSources(raw: string): { presets: PresetSource[]; customList: CustomSource[] } {
	const items = raw
		.split(',')
		.map(s => s.trim())
		.filter(Boolean);
	const presetSet = new Set<string>(PRESET_SOURCES);
	const presets: PresetSource[] = [];
	const customList: CustomSource[] = [];
	const seenUrls = new Set<string>();
	for (const item of items) {
		if (presetSet.has(item)) {
			if (!presets.includes(item as PresetSource)) presets.push(item as PresetSource);
		} else {
			const parsed = parseCustomSource(item);
			if (!seenUrls.has(parsed.url)) {
				seenUrls.add(parsed.url);
				customList.push(parsed);
			}
		}
	}
	return { presets, customList };
}

export function joinSources(
	presets: readonly PresetSource[],
	customList: readonly CustomSource[],
): string {
	const extras = customList
		.map(({ name, url }) => {
			const cleanUrl = url.trim();
			if (!cleanUrl) return '';
			const cleanName = name.replace(/[,|]/g, ' ').trim();
			return cleanName ? `${cleanName}|${cleanUrl}` : cleanUrl;
		})
		.filter(Boolean);
	return [...presets, ...extras].join(',');
}

export function isValidSourceUrl(raw: string): boolean {
	const trimmed = raw.trim();
	return /^https?:\/\/[^\s,'"\\<>]+$/i.test(trimmed) && !/[\x00-\x1f\x7f]/.test(trimmed);
}

export function validateSingleDomain(raw: string): string | null {
	const trimmed = raw.trim().toLowerCase();
	if (!trimmed || /[\s,;]/.test(trimmed) || !DOMAIN_RE.test(trimmed)) {
		return 'error.invalid_domain';
	}
	return null;
}

export function parseCustomDomains(raw: string): string[] {
	return raw
		.split(/[,\n\s]+/)
		.map(s => s.trim().toLowerCase())
		.filter(Boolean);
}

export function mutateDomainLists(
	blockedRaw: string,
	allowedRaw: string,
	domain: string,
	action: 'block' | 'allow' | 'unallow',
): { blocked_custom: string; allowed_custom: string } {
	const d = domain.trim().toLowerCase();
	const blocked = parseCustomDomains(blockedRaw).filter(x => x !== d);
	const allowed = parseCustomDomains(allowedRaw).filter(x => x !== d);
	if (action === 'block') {
		blocked.push(d);
	} else if (action === 'allow') {
		allowed.push(d);
	}
	return {
		blocked_custom: blocked.join(', '),
		allowed_custom: allowed.join(', '),
	};
}

export function findInvalidCustomDomain(raw: string): string | null {
	for (const d of parseCustomDomains(raw)) {
		if (!DOMAIN_RE.test(d)) {
			return d;
		}
	}
	return null;
}

export function validateCustomDomains(raw: string): string | null {
	return findInvalidCustomDomain(raw) ? 'error.invalid_domain' : null;
}

export function isSourcesDirty(saved: AdblockConfig | null, draft: AdblockConfig | null): boolean {
	if (!saved || !draft) return false;
	return saved.sources !== draft.sources;
}

export function isSettingsDirty(
	saved: AdblockConfig | null,
	draft: AdblockConfig | null,
): boolean {
	if (!saved || !draft) return false;
	return (
		saved.mode !== draft.mode ||
		saved.force_dns !== draft.force_dns ||
		saved.schedule !== draft.schedule ||
		saved.schedule_hour !== draft.schedule_hour ||
		saved.blocked_custom !== draft.blocked_custom ||
		saved.allowed_custom !== draft.allowed_custom
	);
}
