import { formatBytes, isValidPort } from '@sight/sdk/lib';

export type FileAllocation = 'none' | 'trunc' | 'prealloc' | 'falloc';
export type TrackerSource = 'xiu2-best' | 'xiu2-all' | 'ngosang-best' | 'custom';
export type TrackerSchedule = 'off' | 'daily' | 'weekly';
export type ProxyMode = 'system' | 'custom';
export type TaskStatus = 'active' | 'waiting' | 'paused' | 'complete' | 'error' | 'removed';

export interface Aria2Status {
	running: boolean;
	enabled: boolean;
	pid: number;
	uptime_secs: number;
	rss_bytes: number;
	binary_found: boolean;
	version: string;
	rpc_reachable: boolean;
	rpc_port: number;
	rpc_allow_lan: boolean;
	download_dir: string;
	download_dir_exists: boolean;
	download_dir_writable: boolean;
	download_dir_on_flash: boolean;
	free_bytes: number;
	total_bytes: number;
	download_speed: number;
	upload_speed: number;
	num_active: number;
	num_waiting: number;
	num_stopped: number;
	trackers_count: number;
	trackers_updated_ts: number;
}

export interface Aria2Config {
	enabled: boolean;
	download_dir: string;
	rpc_port: number;
	rpc_allow_lan: boolean;
	rpc_secret: string;
	max_concurrent_downloads: number;
	max_connection_per_server: number;
	split: number;
	min_split_size_mb: number;
	max_overall_download_limit: string;
	max_overall_upload_limit: string;
	disk_cache_mb: number;
	file_allocation: FileAllocation;
	continue_download: boolean;
	user_agent: string;
	bt_port: number;
	dht_port: number;
	enable_dht: boolean;
	bt_force_encryption: boolean;
	seed_ratio: string;
	seed_time: number;
	tracker_source: TrackerSource;
	tracker_custom_urls: string;
	tracker_schedule: TrackerSchedule;
	proxy_mode: ProxyMode;
	proxy_url: string;
}

export interface Aria2Task {
	gid: string;
	name: string;
	status: TaskStatus;
	total_length: number;
	completed_length: number;
	upload_length: number;
	download_speed: number;
	upload_speed: number;
	connections: number;
	num_seeders: number;
	dir: string;
	error_code: string;
	error_message: string;
	is_bt: boolean;
	info_hash: string;
	uri: string;
	files_count: number;
	followed_by: string;
}

export interface Aria2TasksResponse {
	running: boolean;
	global: {
		download_speed: number;
		upload_speed: number;
		num_active: number;
		num_waiting: number;
		num_stopped: number;
	};
	active: Aria2Task[];
	waiting: Aria2Task[];
	stopped: Aria2Task[];
}

export interface Aria2TaskFile {
	index: number;
	path: string;
	name: string;
	length: number;
	completed_length: number;
	selected: boolean;
	uris: string[];
}

export interface Aria2TaskDetail {
	task: Aria2Task;
	files: Aria2TaskFile[];
	piece_length: number;
	num_pieces: number;
	announce_count: number;
}

export interface ConfigValidationError {
	field: keyof Aria2Config;
	key: string;
}

const SPEED_LIMIT_RE = /^\d+[KkMm]?$/;
const SEED_RATIO_RE = /^\d+(?:\.\d{1,2})?$/;
const PROXY_URL_RE = /^https?:\/\/[^\s/"'<>\\]+(?::\d{1,5})?(?:\/[^\s"'<>\\]*)?$/i;
const DOWNLOAD_LINK_RE = /^(?:https?|ftp):\/\/[^\s/"'<>\\]+/i;
const MAGNET_RE = /^magnet:\?\S+$/i;
const HTTP_URL_RE = /^https?:\/\/[^\s/"'<>\\]+/i;

export function isValidDownloadDir(raw: string): boolean {
	const s = raw.trim();
	if (!s || s.length > 512) return false;
	if (!s.startsWith('/') || s === '/') return false;
	if (/[\x00-\x1f\x7f]/.test(s)) return false;
	if (s.includes('/..') || s.includes('../')) return false;
	return true;
}

export function isValidSpeedLimit(raw: string): boolean {
	const s = raw.trim();
	if (!s || s === '0') return true;
	return SPEED_LIMIT_RE.test(s);
}

export function isValidSeedRatio(raw: string): boolean {
	const s = raw.trim();
	if (!s) return true;
	return SEED_RATIO_RE.test(s);
}

export function isValidProxyUrl(raw: string): boolean {
	const s = raw.trim();
	if (!s || s.length > 512) return false;
	return PROXY_URL_RE.test(s);
}

export function isValidTrackerUrl(raw: string): boolean {
	const s = raw.trim();
	if (!s || s.length > 2048) return false;
	return HTTP_URL_RE.test(s);
}

export function parseDownloadLinks(raw: string): { valid: string[]; invalid: string[] } {
	const valid: string[] = [];
	const invalid: string[] = [];
	const seen = new Set<string>();
	for (const line of raw.split(/\r?\n/)) {
		const s = line.trim();
		if (!s) continue;
		if (/[\x00-\x1f\x7f]/.test(s)) {
			invalid.push(s);
			continue;
		}
		if (MAGNET_RE.test(s) || DOWNLOAD_LINK_RE.test(s)) {
			if (!seen.has(s)) {
				seen.add(s);
				valid.push(s);
			}
		} else {
			invalid.push(s);
		}
	}
	return { valid, invalid };
}

export function parseCustomHeaders(raw: string): { headers: string[]; invalid: string | null } {
	const headers: string[] = [];
	for (const line of raw.split(/\r?\n/)) {
		const s = line.trim();
		if (!s) continue;
		const colon = s.indexOf(':');
		if (colon <= 0 || /[\x00-\x1f\x7f]/.test(s)) {
			return { headers: [], invalid: s };
		}
		headers.push(s);
	}
	return { headers, invalid: null };
}

export function validateConfigDraft(draft: Aria2Config): ConfigValidationError | null {
	if (!isValidDownloadDir(draft.download_dir)) {
		return { field: 'download_dir', key: 'error.invalid_dir' };
	}
	if (!isValidPort(draft.rpc_port) || draft.rpc_port < 1024) {
		return { field: 'rpc_port', key: 'error.invalid_port' };
	}
	const secret = draft.rpc_secret.trim();
	if (secret.length < 6 || /[\s\x00-\x1f\x7f]/.test(secret)) {
		return { field: 'rpc_secret', key: 'error.invalid_secret' };
	}
	if (!isValidSpeedLimit(draft.max_overall_download_limit)) {
		return { field: 'max_overall_download_limit', key: 'error.invalid_speed' };
	}
	if (!isValidSpeedLimit(draft.max_overall_upload_limit)) {
		return { field: 'max_overall_upload_limit', key: 'error.invalid_speed' };
	}
	if (!isValidPort(draft.bt_port) || draft.bt_port < 1024) {
		return { field: 'bt_port', key: 'error.invalid_port' };
	}
	if (!isValidPort(draft.dht_port) || draft.dht_port < 1024) {
		return { field: 'dht_port', key: 'error.invalid_port' };
	}
	if (!isValidSeedRatio(draft.seed_ratio)) {
		return { field: 'seed_ratio', key: 'error.invalid_seed_ratio' };
	}
	if (draft.tracker_custom_urls.trim()) {
		for (const item of draft.tracker_custom_urls.split(/[\r\n,]+/)) {
			const u = item.trim();
			if (u && !isValidTrackerUrl(u)) {
				return { field: 'tracker_custom_urls', key: 'error.invalid_tracker_url' };
			}
		}
	}
	if (draft.proxy_mode === 'custom' && !isValidProxyUrl(draft.proxy_url)) {
		return { field: 'proxy_url', key: 'error.invalid_proxy_url' };
	}
	return null;
}

export function isConfigDirty(saved: Aria2Config | null, draft: Aria2Config | null): boolean {
	if (!saved || !draft) return false;
	return (
		saved.download_dir !== draft.download_dir ||
		saved.rpc_port !== draft.rpc_port ||
		saved.rpc_allow_lan !== draft.rpc_allow_lan ||
		saved.rpc_secret !== draft.rpc_secret ||
		saved.max_concurrent_downloads !== draft.max_concurrent_downloads ||
		saved.max_connection_per_server !== draft.max_connection_per_server ||
		saved.split !== draft.split ||
		saved.min_split_size_mb !== draft.min_split_size_mb ||
		saved.max_overall_download_limit !== draft.max_overall_download_limit ||
		saved.max_overall_upload_limit !== draft.max_overall_upload_limit ||
		saved.disk_cache_mb !== draft.disk_cache_mb ||
		saved.file_allocation !== draft.file_allocation ||
		saved.continue_download !== draft.continue_download ||
		saved.user_agent !== draft.user_agent ||
		saved.bt_port !== draft.bt_port ||
		saved.dht_port !== draft.dht_port ||
		saved.enable_dht !== draft.enable_dht ||
		saved.bt_force_encryption !== draft.bt_force_encryption ||
		saved.seed_ratio !== draft.seed_ratio ||
		saved.seed_time !== draft.seed_time ||
		saved.tracker_source !== draft.tracker_source ||
		saved.tracker_custom_urls !== draft.tracker_custom_urls ||
		saved.tracker_schedule !== draft.tracker_schedule ||
		saved.proxy_mode !== draft.proxy_mode ||
		saved.proxy_url !== draft.proxy_url
	);
}

export function calcProgress(completed: number, total: number): number {
	if (!Number.isFinite(total) || total <= 0) return 0;
	const pct = (completed / total) * 100;
	return Math.max(0, Math.min(100, pct));
}

export function estimateEtaSecs(completed: number, total: number, speedBytes: number): number | null {
	if (!Number.isFinite(total) || total <= 0 || completed >= total) return null;
	if (!Number.isFinite(speedBytes) || speedBytes <= 0) return null;
	const rem = Math.ceil((total - completed) / speedBytes);
	return rem > 0 ? rem : 1;
}

export function formatSpeedBytes(bytesPerSec: number): string {
	if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0 B/s';
	return `${formatBytes(bytesPerSec)}/s`;
}

export function splitUnitText(formatted: string): { value: string; unit?: string } {
	const idx = formatted.indexOf(' ');
	if (idx <= 0) return { value: formatted };
	return { value: formatted.slice(0, idx), unit: formatted.slice(idx + 1) };
}

export function buildRpcEndpoint(rpcPort: number, hostname?: string): string {
	const host = hostname?.trim() || '127.0.0.1';
	const formattedHost = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
	return `http://${formattedHost}:${rpcPort}/jsonrpc`;
}

export function arrayBufferToBase64(buf: ArrayBuffer): string {
	const bytes = new Uint8Array(buf);
	const chunks: string[] = [];
	const step = 0x8000;
	for (let i = 0; i < bytes.length; i += step) {
		const slice = bytes.subarray(i, i + step);
		let part = '';
		for (let j = 0; j < slice.length; j++) {
			part += String.fromCharCode(slice[j] ?? 0);
		}
		chunks.push(part);
	}
	return btoa(chunks.join(''));
}
