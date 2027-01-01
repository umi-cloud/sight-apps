export interface DockerStatus {
	running: boolean;
	compose_available?: boolean;
	reason?: string;
	version?: string;
	storage_driver?: string;
	docker_root?: string;
	containers_total: number;
	containers_running: number;
	images_total: number;
	networks_total: number;
	compose_total: number;
}

export interface DockerContainer {
	id: string;
	short_id: string;
	name: string;
	image: string;
	state: string;
	status: string;
	created_ts: number;
	ports: string[];
	compose_project?: string;
	compose_service?: string;
}

export interface DockerImage {
	id: string;
	short_id: string;
	repo_tags: string[];
	size_bytes: number;
	created_ts: number;
}

export interface DockerNetwork {
	id: string;
	short_id: string;
	name: string;
	driver: string;
	scope: string;
	internal: boolean;
	containers_count: number;
}

export interface DockerComposeStack {
	project: string;
	working_dir?: string;
	total: number;
	running: number;
	services: string[];
}

export interface DockerContainerDetail {
	id: string;
	name: string;
	image: string;
	state: string;
	restart_policy: string;
	network_mode?: string;
	privileged?: boolean;
	cmd: string[];
	env: string[];
	mounts: string[];
	mount_specs?: string[];
	networks: string[];
	network_names?: string[];
}

export interface DockerComposeFile {
	project: string;
	path: string;
	content: string;
}

export interface DockerSettings {
	registry_mirrors: string[];
	data_root: string;
}

export interface DockerVolume {
	name: string;
	driver: string;
	mountpoint: string;
	scope: string;
	created_at: string;
}

export interface DockerContainerStats {
	cpu_percent: number;
	mem_usage_bytes: number;
	mem_limit_bytes: number;
	mem_percent: number;
	rx_bytes: number;
	tx_bytes: number;
	pids: number;
}

export interface DockerImageSearchItem {
	name: string;
	description: string;
	star_count: number;
	is_official: boolean;
	is_automated: boolean;
}

export interface CreateContainerDraft {
	image: string;
	name: string;
	restart_policy: string;
	network_mode: string;
	privileged: boolean;
	cmd: string;
	ports: string;
	binds: string;
	env: string;
}

export type DockerTab = 'containers' | 'images' | 'volumes' | 'networks' | 'compose' | 'settings';
export type ContainerAction = 'start' | 'stop' | 'restart';
export type ContainerStateFilter = 'all' | 'running' | 'stopped';
export type ExecShell = '/bin/sh' | '/bin/bash' | '/bin/ash';

const ANSI_ESC_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;

export function stripAnsi(text: string): string {
	return text.replace(ANSI_ESC_RE, '').replace(/\r\n/g, '\n');
}

export function isRunningState(state: string): boolean {
	return state.toLowerCase() === 'running';
}

export function primaryImageTag(img: DockerImage): string {
	return img.repo_tags[0] ?? `<none> (${img.short_id})`;
}

export function isImagePulled(images: readonly DockerImage[], imageRef: string): boolean {
	const target = imageRef.trim().toLowerCase();
	const normalized = target.includes(':') ? target : `${target}:latest`;
	return images.some(img =>
		img.repo_tags.some(tag => {
			const lower = tag.toLowerCase();
			return (
				lower === normalized ||
				lower === `docker.io/library/${normalized}` ||
				lower === `docker.io/${normalized}`
			);
		}),
	);
}

export function isValidImageInput(raw: string): boolean {
	const trimmed = raw.trim();
	return (
		trimmed.length > 0 &&
		trimmed.length <= 255 &&
		!trimmed.includes('..') &&
		/^[a-zA-Z0-9][a-zA-Z0-9/:._@-]*$/.test(trimmed)
	);
}

export function isValidComposeProject(raw: string): boolean {
	const trimmed = raw.trim();
	return trimmed.length > 0 && trimmed.length <= 64 && /^[a-z0-9][a-z0-9_-]*$/.test(trimmed);
}

export function isValidMirrorUrl(raw: string): boolean {
	const trimmed = raw.trim();
	return /^https?:\/\/[^\s"'<>\\]+$/i.test(trimmed) && !/[\x00-\x1f\x7f]/.test(trimmed);
}

export function validateSettingsDraft(
	mirrorsText: string,
	dataRoot: string,
): { field: 'mirrorsText' | 'dataRoot'; key: string; invalid?: string } | null {
	for (const line of mirrorsText.split('\n')) {
		const url = line.trim();
		if (!url) continue;
		if (!isValidMirrorUrl(url)) {
			return { field: 'mirrorsText', key: 'error.invalid_mirror_url', invalid: url };
		}
	}
	const root = dataRoot.trim();
	if (root && (!root.startsWith('/') || root.includes('..') || /[\x00-\x1f\x7f]/.test(root))) {
		return { field: 'dataRoot', key: 'error.invalid_data_root' };
	}
	return null;
}

function isValidIpv4Parts(a: string, b: string, c: string, d: string): boolean {
	return [a, b, c, d].every(p => {
		const n = Number(p);
		return Number.isInteger(n) && n >= 0 && n <= 255;
	});
}

export function isValidIpv4(raw: string): boolean {
	const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(raw.trim());
	return m != null && isValidIpv4Parts(m[1]!, m[2]!, m[3]!, m[4]!);
}

export function isValidIpv4Cidr(raw: string): boolean {
	const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/.exec(raw.trim());
	if (!m || !isValidIpv4Parts(m[1]!, m[2]!, m[3]!, m[4]!)) return false;
	const pfx = Number(m[5]);
	return Number.isInteger(pfx) && pfx >= 0 && pfx <= 32;
}

export function validateNetworkDraft(
	subnet: string,
	gateway: string,
): { field: 'subnet' | 'gateway'; key: string } | null {
	if (subnet.trim() && !isValidIpv4Cidr(subnet)) {
		return { field: 'subnet', key: 'error.invalid_subnet' };
	}
	if (gateway.trim() && !isValidIpv4(gateway)) {
		return { field: 'gateway', key: 'error.invalid_gateway' };
	}
	return null;
}

export function parseShellArgs(raw: string): string[] {
	const out: string[] = [];
	let cur = '';
	let quote: '"' | "'" | null = null;
	let hasToken = false;
	for (let i = 0; i < raw.length; i += 1) {
		const ch = raw[i]!;
		if (quote) {
			if (ch === quote) {
				quote = null;
			} else if (ch === '\\' && quote === '"' && i + 1 < raw.length) {
				i += 1;
				cur += raw[i]!;
			} else {
				cur += ch;
			}
			hasToken = true;
		} else if (ch === '"' || ch === "'") {
			quote = ch;
			hasToken = true;
		} else if (/\s/.test(ch)) {
			if (hasToken) {
				out.push(cur);
				cur = '';
				hasToken = false;
			}
		} else {
			cur += ch;
			hasToken = true;
		}
	}
	if (hasToken) out.push(cur);
	return out;
}

export function formatShellArgs(args: readonly string[]): string {
	return args
		.map(arg => (/[\s"'\\]/.test(arg) ? `"${arg.replace(/(["\\])/g, '\\$1')}"` : arg))
		.join(' ');
}

/** 将容器详情安全转换为新建容器表单预设：保留真实网络名、`:ro` 挂载与带空格启动参数。 */
export function detailToCreateDraft(d: DockerContainerDetail): CreateContainerDraft {
	const netName =
		(d.network_mode && d.network_mode.trim()) ||
		(d.network_names && d.network_names[0]) ||
		(d.networks[0] ? d.networks[0].replace(/\s+\([^)]*\)$/, '').trim() : '') ||
		'bridge';

	const bindLines =
		d.mount_specs && d.mount_specs.length > 0
			? d.mount_specs
			: d.mounts.map(m => {
					if (m.endsWith(' (ro)')) return `${m.slice(0, -5)}:ro`;
					if (m.endsWith(' (rw)')) return m.slice(0, -5);
					return m;
				});

	return {
		image: d.image,
		name: `${d.name}-copy`,
		restart_policy: d.restart_policy || 'unless-stopped',
		network_mode: netName,
		privileged: Boolean(d.privileged),
		cmd: formatShellArgs(d.cmd),
		ports: '',
		binds: bindLines.join('\n'),
		env: d.env.filter(e => !e.endsWith('=***')).join('\n'),
	};
}

export function filterContainers(
	list: readonly DockerContainer[],
	query: string,
	stateFilter: ContainerStateFilter = 'all',
): DockerContainer[] {
	const q = query.trim().toLowerCase();
	return list.filter(c => {
		if (stateFilter === 'running' && !isRunningState(c.state)) return false;
		if (stateFilter === 'stopped' && isRunningState(c.state)) return false;
		if (!q) return true;
		return (
			c.name.toLowerCase().includes(q) ||
			c.image.toLowerCase().includes(q) ||
			c.short_id.toLowerCase().includes(q) ||
			(c.compose_project?.toLowerCase().includes(q) ?? false)
		);
	});
}
