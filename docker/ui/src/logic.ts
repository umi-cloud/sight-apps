import { isValidCidr, isValidIpv4 } from '@sight/sdk/lib';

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
	ports?: string[];
	port_specs?: string[];
	memory_mb?: number;
	cpus?: number;
	devices?: string[];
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
	log_max_size?: string;
	log_max_file?: string;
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

export interface DockerImageInspect {
	exposed_ports: string[];
	volumes: string[];
}

export interface PortRow {
	host: string;
	container: string;
	proto: 'tcp' | 'udp';
}

export interface BindRow {
	host: string;
	container: string;
	readonly: boolean;
}

export interface EnvRow {
	key: string;
	value: string;
}

export interface CreateContainerDraft {
	image: string;
	name: string;
	restart_policy: string;
	network_mode: string;
	privileged: boolean;
	memory_mb: string;
	cpus: string;
	devices: string;
	cmd: string;
	ports: PortRow[];
	binds: BindRow[];
	env: EnvRow[];
}

export type DockerTab = 'containers' | 'images' | 'volumes' | 'networks' | 'compose' | 'settings';
export type ContainerAction = 'start' | 'stop' | 'restart';
export type ContainerStateFilter = 'all' | 'running' | 'stopped';
export type ExecShell = '/bin/sh' | '/bin/bash' | '/bin/ash';

const ANSI_ESC_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;

export function stripAnsi(text: string): string {
	return text.replace(ANSI_ESC_RE, '').replace(/\r\n/g, '\n');
}

export const CONTAINER_STATE_KEYS: Record<string, string> = {
	running: 'state.running',
	exited: 'state.exited',
	paused: 'state.paused',
	restarting: 'state.restarting',
	created: 'state.created',
	dead: 'state.dead',
};

export const RESTART_POLICY_KEYS: Record<string, string> = {
	'unless-stopped': 'create.restart_unless_stopped',
	always: 'create.restart_always',
	'on-failure': 'create.restart_on_failure',
	no: 'create.restart_no',
};

export function containerStateTone(state: string): 'success' | 'warning' | 'danger' | undefined {
	const s = state.toLowerCase();
	if (s === 'running') return 'success';
	if (s === 'restarting' || s === 'paused') return 'warning';
	if (s === 'dead') return 'danger';
	return undefined;
}

export function isRunningState(state: string): boolean {
	return state.toLowerCase() === 'running';
}

export function canStopState(state: string): boolean {
	const s = state.toLowerCase();
	return s === 'running' || s === 'restarting' || s === 'paused';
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

export function isValidLogMaxSize(raw: string): boolean {
	const s = raw.trim();
	return /^[1-9]\d*[kmgKMG]$/.test(s) && s.length <= 12;
}

export function isValidLogMaxFile(raw: string): boolean {
	const s = raw.trim();
	if (!/^\d{1,3}$/.test(s)) return false;
	const n = Number(s);
	return Number.isInteger(n) && n >= 1 && n <= 100;
}

export function isValidDeviceMapping(raw: string): boolean {
	const s = raw.trim();
	if (!s || /[\s\x00-\x1f\x7f]/.test(s)) return false;
	const parts = s.split(':');
	if (parts.length < 1 || parts.length > 3) return false;
	const isDevPath = (p: string) => p.startsWith('/dev/') && p.length > 5 && p.length <= 256 && !p.includes('..');
	if (!isDevPath(parts[0]!)) return false;
	if (parts.length >= 2 && !isDevPath(parts[1]!)) return false;
	if (parts.length === 3 && !/^[rwm]{1,3}$/.test(parts[2]!)) return false;
	return true;
}

export function parsePortSpecs(specs: readonly string[]): PortRow[] {
	const out: PortRow[] = [];
	for (const raw of specs) {
		const s = raw.trim();
		if (!s) continue;
		const colon = s.indexOf(':');
		if (colon < 0) continue;
		const host = s.slice(0, colon).trim();
		const rest = s.slice(colon + 1).trim();
		const slash = rest.indexOf('/');
		const container = (slash >= 0 ? rest.slice(0, slash) : rest).trim();
		const protoRaw = (slash >= 0 ? rest.slice(slash + 1) : 'tcp').trim().toLowerCase();
		out.push({
			host,
			container,
			proto: protoRaw === 'udp' ? 'udp' : 'tcp',
		});
	}
	return out;
}

export function formatPortRows(rows: readonly PortRow[]): string[] {
	const out: string[] = [];
	for (const row of rows) {
		const host = row.host.trim();
		const container = row.container.trim();
		if (!host) continue;
		out.push(`${host}:${container}/${row.proto}`);
	}
	return out;
}

export function parseBindSpecs(specs: readonly string[]): BindRow[] {
	const out: BindRow[] = [];
	for (const raw of specs) {
		const s = raw.trim();
		if (!s) continue;
		const parts = s.split(':');
		if (parts.length < 2) continue;
		const last = parts[parts.length - 1]?.trim().toLowerCase();
		const hasMode = parts.length >= 3 && (last === 'ro' || last === 'rw');
		const host = parts[0]!.trim();
		const container = (hasMode ? parts.slice(1, -1) : parts.slice(1)).join(':').trim();
		out.push({ host, container, readonly: hasMode && last === 'ro' });
	}
	return out;
}

export function formatBindRows(rows: readonly BindRow[]): string[] {
	const out: string[] = [];
	for (const row of rows) {
		const host = row.host.trim();
		const container = row.container.trim();
		if (!host) continue;
		out.push(row.readonly ? `${host}:${container}:ro` : `${host}:${container}`);
	}
	return out;
}

export function parseEnvSpecs(specs: readonly string[]): EnvRow[] {
	const out: EnvRow[] = [];
	for (const raw of specs) {
		const eq = raw.indexOf('=');
		if (eq <= 0) continue;
		out.push({ key: raw.slice(0, eq).trim(), value: raw.slice(eq + 1) });
	}
	return out;
}

export function formatEnvRows(rows: readonly EnvRow[]): string[] {
	const out: string[] = [];
	for (const row of rows) {
		const key = row.key.trim();
		if (!key) continue;
		out.push(`${key}=${row.value}`);
	}
	return out;
}

function isValidPortNum(raw: string): boolean {
	if (!/^\d{1,5}$/.test(raw)) return false;
	const n = Number(raw);
	return Number.isInteger(n) && n >= 1 && n <= 65535;
}

export function validateCreateContainerDraft(
	draft: Pick<
		CreateContainerDraft,
		'image' | 'network_mode' | 'memory_mb' | 'cpus' | 'devices' | 'ports' | 'binds' | 'env'
	>,
): {
	field: 'image' | 'ports' | 'binds' | 'env' | 'memory_mb' | 'cpus' | 'devices';
	key: string;
	invalid?: string;
} | null {
	if (!isValidImageInput(draft.image)) {
		return { field: 'image', key: 'images.pull_invalid' };
	}
	if (draft.network_mode.trim() !== 'host') {
		for (const row of draft.ports) {
			const host = row.host.trim();
			const container = row.container.trim();
			// 留空宿主机端口表示跳过该预设端口不发布；一旦填写宿主机端口则两端均须为 1-65535 合法端口
			if (!host) continue;
			if (!isValidPortNum(host) || !isValidPortNum(container)) {
				return { field: 'ports', key: 'error.invalid_port_row' };
			}
		}
	}
	for (const row of draft.binds) {
		const host = row.host.trim();
		const container = row.container.trim();
		if (!host) continue;
		if (!container || !container.startsWith('/') || host.includes('..') || container.includes('..')) {
			return { field: 'binds', key: 'error.invalid_bind_row' };
		}
	}
	for (const row of draft.env) {
		const key = row.key.trim();
		const val = row.value.trim();
		if (!key && !val) continue;
		if (!key || /[\s=]/.test(key)) {
			return { field: 'env', key: 'error.invalid_env_row' };
		}
	}
	const memStr = draft.memory_mb.trim();
	if (memStr) {
		if (!/^\d+$/.test(memStr)) {
			return { field: 'memory_mb', key: 'error.invalid_memory_mb' };
		}
		const mem = Number(memStr);
		if (!Number.isInteger(mem) || mem < 4 || mem > 1_048_576) {
			return { field: 'memory_mb', key: 'error.invalid_memory_mb' };
		}
	}
	const cpuStr = draft.cpus.trim();
	if (cpuStr) {
		const cpu = Number(cpuStr);
		if (!Number.isFinite(cpu) || cpu <= 0 || cpu > 128) {
			return { field: 'cpus', key: 'error.invalid_cpus' };
		}
	}
	for (const line of draft.devices.split('\n')) {
		const dev = line.trim();
		if (!dev) continue;
		if (!isValidDeviceMapping(dev)) {
			return { field: 'devices', key: 'error.invalid_device_mapping', invalid: dev };
		}
	}
	return null;
}

/** 将已发布的 TCP 宿主机端口（如 `8080->80/tcp`）转为可点击的访问链接。 */
export function parseClickablePort(
	portLabel: string,
	hostname: string,
): { label: string; href: string } | null {
	const host = hostname.trim();
	if (!host) return null;
	const m = /^(\d+)->(\d+)\/tcp$/i.exec(portLabel.trim());
	if (!m) return null;
	const pubPort = m[1]!;
	const contPort = m[2]!;
	const scheme = pubPort === '443' || contPort === '443' ? 'https' : 'http';
	const formattedHost = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
	return { label: portLabel, href: `${scheme}://${formattedHost}:${pubPort}` };
}

/** 根据镜像元信息生成新建容器表单预设：自动填入镜像声明的容器端口与挂载路径（宿主机侧留空供用户按需填写）。 */
export function imageMetaToCreateDraft(
	tag: string,
	meta: DockerImageInspect | null,
): CreateContainerDraft {
	const ports: PortRow[] = (meta?.exposed_ports ?? []).slice(0, 8).map(spec => {
		const [portPart, protoPart] = spec.split('/');
		return {
			host: '',
			container: (portPart ?? '').trim(),
			proto: protoPart?.toLowerCase() === 'udp' ? 'udp' : 'tcp',
		};
	});
	const binds: BindRow[] = (meta?.volumes ?? []).slice(0, 8).map(vol => ({
		host: '',
		container: vol,
		readonly: false,
	}));
	return {
		image: tag,
		name: '',
		restart_policy: 'unless-stopped',
		network_mode: 'bridge',
		privileged: false,
		memory_mb: '',
		cpus: '',
		devices: '',
		cmd: '',
		ports,
		binds,
		env: [],
	};
}

export function validateSettingsDraft(
	mirrorsText: string,
	dataRoot: string,
	logMaxSize = '',
	logMaxFile = '',
): { field: 'mirrorsText' | 'dataRoot' | 'logMaxSize' | 'logMaxFile'; key: string; invalid?: string } | null {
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
	if (logMaxSize.trim() && !isValidLogMaxSize(logMaxSize)) {
		return { field: 'logMaxSize', key: 'error.invalid_log_max_size' };
	}
	if (logMaxFile.trim() && !isValidLogMaxFile(logMaxFile)) {
		return { field: 'logMaxFile', key: 'error.invalid_log_max_file' };
	}
	return null;
}

export function validateNetworkDraft(
	subnet: string,
	gateway: string,
): { field: 'subnet' | 'gateway'; key: string } | null {
	if (subnet.trim() && !isValidCidr(subnet, 'ipv4')) {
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
		memory_mb: d.memory_mb != null && d.memory_mb > 0 ? String(d.memory_mb) : '',
		cpus: d.cpus != null && d.cpus > 0 ? String(d.cpus) : '',
		devices: (d.devices ?? []).join('\n'),
		cmd: formatShellArgs(d.cmd),
		ports: parsePortSpecs(d.port_specs ?? []),
		binds: parseBindSpecs(bindLines),
		env: parseEnvSpecs(d.env.filter(e => !e.endsWith('=***'))),
	};
}

/** 将容器详情转换为编辑重建草稿：保留原容器名与脱敏占位环境变量（后端重建时自动回填原值）。 */
export function detailToEditDraft(d: DockerContainerDetail): CreateContainerDraft {
	const base = detailToCreateDraft(d);
	return {
		...base,
		name: d.name,
		env: parseEnvSpecs(d.env),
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
