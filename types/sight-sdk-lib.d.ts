// @sight/sdk/lib v1 权威类型声明（供外部应用仓直接引用，与 web/src/sdk/lib.ts 保持一致）。
declare module '@sight/sdk/lib' {
	export const SDK_VERSION: number;
	export const SDK_MINOR: number;

	export type ErrorCategory =
		| 'auth'
		| 'validation'
		| 'conflict'
		| 'unsupported'
		| 'timeout'
		| 'network'
		| 'server';

	export function isValidAppId(id: string): boolean;
	export function isValidIpv4(ip: string): boolean;
	export function isValidMac(mac: string): boolean;
	export function formatBytes(bytes: number): string;
	export function formatRateBps(bps: number): string;
	export function classifyApiError(err: unknown): ErrorCategory;
	export function createTranslator(
		dict: Record<string, string>,
	): (key: string, params?: Record<string, string | number>) => string;
}
