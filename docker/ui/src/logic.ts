export interface DockerStatus {
	running: boolean;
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
	cmd: string[];
	env: string[];
	mounts: string[];
	networks: string[];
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

export interface MarketImageItem {
	image: string;
	name: string;
	categoryKey: string;
	descKey: string;
}

export const CURATED_MARKET_IMAGES: readonly MarketImageItem[] = [
	{
		image: 'nginx:alpine',
		name: 'Nginx',
		categoryKey: 'market.cat_web',
		descKey: 'market.desc_nginx',
	},
	{
		image: 'xhofe/alist:latest',
		name: 'AList',
		categoryKey: 'market.cat_storage',
		descKey: 'market.desc_alist',
	},
	{
		image: 'portainer/portainer-ce:latest',
		name: 'Portainer CE',
		categoryKey: 'market.cat_ops',
		descKey: 'market.desc_portainer',
	},
	{
		image: 'adguard/adguardhome:latest',
		name: 'AdGuard Home',
		categoryKey: 'market.cat_network',
		descKey: 'market.desc_adguard',
	},
	{
		image: 'linuxserver/qbittorrent:latest',
		name: 'qBittorrent',
		categoryKey: 'market.cat_download',
		descKey: 'market.desc_qbittorrent',
	},
	{
		image: 'louislam/uptime-kuma:latest',
		name: 'Uptime Kuma',
		categoryKey: 'market.cat_ops',
		descKey: 'market.desc_uptime_kuma',
	},
	{
		image: 'containrrr/watchtower:latest',
		name: 'Watchtower',
		categoryKey: 'market.cat_ops',
		descKey: 'market.desc_watchtower',
	},
	{
		image: 'jellyfin/jellyfin:latest',
		name: 'Jellyfin',
		categoryKey: 'market.cat_media',
		descKey: 'market.desc_jellyfin',
	},
	{
		image: 'homeassistant/home-assistant:stable',
		name: 'Home Assistant',
		categoryKey: 'market.cat_smarthome',
		descKey: 'market.desc_homeassistant',
	},
	{
		image: 'redis:alpine',
		name: 'Redis',
		categoryKey: 'market.cat_db',
		descKey: 'market.desc_redis',
	},
];

export type DockerTab = 'containers' | 'images' | 'volumes' | 'networks' | 'compose' | 'settings';
export type ImageSubView = 'local' | 'market';
export type ContainerAction = 'start' | 'stop' | 'restart';
export type ContainerStateFilter = 'all' | 'running' | 'stopped';
export type ExecShell = '/bin/sh' | '/bin/bash' | '/bin/ash';

const ANSI_CSI_RE = /\x1b\[[0-9;?]*[a-zA-Z]|\x1b\][^\x07]*\x07/g;

export function stripAnsi(text: string): string {
	return text.replace(ANSI_CSI_RE, '');
}

export function buildAppWsUrl(
	protocol: string,
	host: string,
	subPath: string,
): string {
	const wsProto = protocol === 'https:' ? 'wss:' : 'ws:';
	const clean = subPath.startsWith('/') ? subPath : `/${subPath}`;
	return `${wsProto}//${host}/api/v1/apps/docker${clean}`;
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
			return lower === normalized || lower === `docker.io/library/${normalized}` || lower === `docker.io/${normalized}`;
		}),
	);
}

export function isValidImageInput(raw: string): boolean {
	const trimmed = raw.trim();
	return trimmed.length > 0 && trimmed.length <= 255 && !trimmed.includes('..') && /^[a-zA-Z0-9/:._@-]+$/.test(trimmed);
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
