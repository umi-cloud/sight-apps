// 供离线 Vitest 单测直接加载的 @sight/sdk/lib 镜像实现，与宿主 /work/Projects/sight/web/src/sdk/lib.ts 保持一致。
export const SDK_VERSION = 1;
export const SDK_MINOR = 0;

const APP_ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
const IPV4_RE = /^(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const MAC_RE = /^[0-9a-fA-F]{2}(?::[0-9a-fA-F]{2}){5}$/;

export function isValidAppId(id: string): boolean {
	return APP_ID_RE.test(id);
}

export function isValidIpv4(ip: string): boolean {
	return IPV4_RE.test(ip.trim());
}

export function isValidMac(mac: string): boolean {
	return MAC_RE.test(mac.trim());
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
		return tpl.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, k: string) =>
			params[k] !== undefined ? String(params[k]) : `{${k}}`,
		);
	};
}
