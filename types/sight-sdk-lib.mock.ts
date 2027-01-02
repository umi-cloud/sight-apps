// 供离线 Vitest 单测直接加载的 @sight/sdk/lib 镜像实现，与宿主 web/src/sdk/lib.ts 保持一致。

export const SDK_VERSION = 1;
export const SDK_MINOR = 1;

const APP_ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
const IPV4_RE = /^(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const MAC_RE = /^[0-9a-fA-F]{2}(?::[0-9a-fA-F]{2}){5}$/;
const UCI_NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;
const HOST_LABEL_RE = /^[A-Za-z0-9-]+$/;

export function isValidAppId(id: string): boolean {
	return APP_ID_RE.test(id);
}

export function isValidIpv4(ip: string): boolean {
	return IPV4_RE.test(ip.trim());
}

export function isValidIpv6(ip: string): boolean {
	const s = ip.trim();
	if (!s || s.includes('%') || s.length > 45) return false;
	const parts = s.split('::');
	if (parts.length > 2) return false;
	const parseSide = (side: string, allowIpv4Tail: boolean): number | null => {
		if (!side) return 0;
		const segs = side.split(':');
		let count = 0;
		for (let i = 0; i < segs.length; i++) {
			const seg = segs[i] ?? '';
			if (!seg) return null;
			if (allowIpv4Tail && i === segs.length - 1 && seg.includes('.')) {
				if (!isValidIpv4(seg)) return null;
				count += 2;
			} else if (/^[0-9a-fA-F]{1,4}$/.test(seg)) {
				count += 1;
			} else {
				return null;
			}
		}
		return count;
	};
	if (parts.length === 1) {
		return parseSide(parts[0] ?? '', true) === 8;
	}
	const left = parseSide(parts[0] ?? '', false);
	const right = parseSide(parts[1] ?? '', true);
	return left !== null && right !== null && left + right < 8;
}

export function isValidIp(ip: string): boolean {
	return isValidIpv4(ip) || isValidIpv6(ip);
}

export function isValidCidr(raw: string, family: 'ipv4' | 'ipv6' | 'any' = 'any'): boolean {
	const s = raw.trim();
	const slash = s.indexOf('/');
	if (slash <= 0 || s.indexOf('/', slash + 1) !== -1) return false;
	const ip = s.slice(0, slash);
	const pfx = s.slice(slash + 1);
	if (!/^\d{1,3}$/.test(pfx)) return false;
	const n = Number(pfx);
	if (isValidIpv4(ip)) return (family === 'any' || family === 'ipv4') && n >= 0 && n <= 32;
	if (isValidIpv6(ip)) return (family === 'any' || family === 'ipv6') && n >= 0 && n <= 128;
	return false;
}

export function isValidIpOrCidr(raw: string, family: 'ipv4' | 'ipv6' | 'any' = 'any'): boolean {
	const s = raw.trim().replace(/^!/, '');
	if (!s) return false;
	if (s.includes('/')) return isValidCidr(s, family);
	if (family === 'ipv4') return isValidIpv4(s);
	if (family === 'ipv6') return isValidIpv6(s);
	return isValidIp(s);
}

export function isValidMac(mac: string): boolean {
	return MAC_RE.test(mac.trim());
}

export function isValidPort(val: string | number): boolean {
	if (typeof val === 'number') {
		return Number.isInteger(val) && val >= 1 && val <= 65535;
	}
	const s = val.trim();
	if (!/^\d{1,5}$/.test(s)) return false;
	const n = Number(s);
	return n >= 1 && n <= 65535;
}

export function isValidPortSpec(raw: string): boolean {
	const s = raw.trim();
	const dash = s.indexOf('-');
	if (dash >= 0) {
		if (s.indexOf('-', dash + 1) !== -1) return false;
		const a = s.slice(0, dash);
		const b = s.slice(dash + 1);
		return isValidPort(a) && isValidPort(b) && Number(a) <= Number(b);
	}
	return isValidPort(s);
}

export function isValidHostname(raw: string): boolean {
	const s = raw.trim();
	if (!s || s.length > 253) return false;
	return s
		.split('.')
		.every(
			lbl =>
				lbl.length >= 1 &&
				lbl.length <= 63 &&
				!lbl.startsWith('-') &&
				!lbl.endsWith('-') &&
				HOST_LABEL_RE.test(lbl),
		);
}

export function isValidUciName(raw: string): boolean {
	return UCI_NAME_RE.test(raw.trim());
}

export function formatBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
	if (bytes >= 1073741824) return `${(bytes / 1073741824).toFixed(2)} GiB`;
	if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(1)} MiB`;
	if (bytes >= 1024) return `${Math.round(bytes / 1024)} KiB`;
	return `${Math.round(bytes)} B`;
}

export function formatRateBps(bps: number): string {
	if (!Number.isFinite(bps) || bps <= 0) return '0 bps';
	if (bps >= 1_000_000_000) return `${(bps / 1_000_000_000).toFixed(2)} Gbps`;
	if (bps >= 1_000_000) return `${(bps / 1_000_000).toFixed(2)} Mbps`;
	if (bps >= 1_000) return `${(bps / 1_000).toFixed(1)} Kbps`;
	return `${Math.round(bps)} bps`;
}

export function formatDuration(secs: number, locale?: string): string {
	const isZh = Boolean(locale?.toLowerCase().startsWith('zh'));
	if (!Number.isFinite(secs) || secs <= 0) return isZh ? '0 秒' : '0s';
	const s = Math.round(secs);
	if (s >= 86400) {
		const days = Math.floor(s / 86400);
		const hours = Math.floor((s % 86400) / 3600);
		if (isZh) return hours > 0 ? `${days} 天 ${hours} 小时` : `${days} 天`;
		return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
	}
	if (s >= 3600) {
		const hours = Math.floor(s / 3600);
		const mins = Math.floor((s % 3600) / 60);
		if (isZh) return mins > 0 ? `${hours} 小时 ${mins} 分钟` : `${hours} 小时`;
		return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
	}
	if (s >= 60) {
		const mins = Math.floor(s / 60);
		const rem = s % 60;
		if (isZh) return rem > 0 ? `${mins} 分钟 ${rem} 秒` : `${mins} 分钟`;
		return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
	}
	return isZh ? `${s} 秒` : `${s}s`;
}

export type ErrorCategory =
	| 'auth'
	| 'validation'
	| 'conflict'
	| 'unsupported'
	| 'timeout'
	| 'network'
	| 'server';

export function classifyApiError(err: unknown): ErrorCategory {
	if (err && typeof err === 'object' && 'code' in err && typeof err.code === 'string') {
		switch (err.code) {
			case 'unauthorized':
			case 'forbidden':
			case 'csrf_invalid':
				return 'auth';
			case 'invalid_input':
			case 'payload_too_large':
				return 'validation';
			case 'conflict':
				return 'conflict';
			case 'unsupported_capability':
				return 'unsupported';
			case 'gateway_timeout':
				return 'timeout';
			case 'network_error':
				return 'network';
		}
	}
	return 'server';
}

export function createTranslator(
	dict: Record<string, string>,
): (key: string, params?: Record<string, string | number>) => string {
	return (key, params) => {
		const tpl = dict[key] ?? key;
		if (!params) return tpl;
		return tpl.replace(/\{(\w+)\}/g, (match, name: string) => {
			const val = params[name];
			return val === undefined ? match : String(val);
		});
	};
}
