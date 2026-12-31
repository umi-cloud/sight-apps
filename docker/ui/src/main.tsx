import { useEffect, useRef, useState } from 'preact/hooks';
import {
	BTN_DANGER_GHOST_CLS,
	BTN_DEFAULT_CLS,
	BTN_DEFAULT_SM_CLS,
	BTN_PRIMARY_CLS,
	BTN_PRIMARY_SM_CLS,
	ConfirmModal,
	CopyButton,
	DescriptionList,
	Drawer,
	EmptyState,
	ErrorBanner,
	FormField,
	INPUT_CLS,
	PageHeader,
	PageSkeleton,
	SectionCard,
	SortableTh,
	StatCard,
	StatusHero,
	Switch,
	TEXTAREA_CLS,
	Tabs,
	ToggleGroup,
	Toolbar,
	createAppApi,
	errorText,
	formatBytes,
	formatNumber,
	pushToast,
	sortCollator,
	toggleSort,
	usePageRefresh,
	useQueryTab,
	useRequestSeq,
	type AppMountProps,
	type SortState,
} from '@sight/sdk';
import {
	buildAppWsUrl,
	filterContainers,
	interpolate,
	isImagePulled,
	isRunningState,
	isValidImageInput,
	primaryImageTag,
	stripAnsi,
	type ContainerAction,
	type ContainerStateFilter,
	type DockerComposeFile,
	type DockerComposeStack,
	type DockerContainer,
	type DockerContainerDetail,
	type DockerContainerStats,
	type DockerImage,
	type DockerImageSearchItem,
	type DockerNetwork,
	type DockerSettings,
	type DockerStatus,
	type DockerTab,
	type DockerVolume,
	type ExecShell,
} from './logic';

const api = createAppApi('docker');
const DOCKER_TABS: readonly DockerTab[] = [
	'containers',
	'images',
	'volumes',
	'networks',
	'compose',
	'settings',
];
const BUILTIN_NETWORKS = new Set(['bridge', 'host', 'none']);
const CONTAINER_STATE_KEYS: Record<string, string> = {
	running: 'state.running',
	exited: 'state.exited',
	paused: 'state.paused',
	restarting: 'state.restarting',
	created: 'state.created',
	dead: 'state.dead',
};

function containerStateTone(state: string): 'success' | 'warning' | 'danger' | undefined {
	const s = state.toLowerCase();
	if (s === 'running') return 'success';
	if (s === 'restarting' || s === 'paused') return 'warning';
	if (s === 'dead') return 'danger';
	return undefined;
}

function RefreshIcon() {
	return (
		<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<path d="M21 12a9 9 0 1 1-2.64-6.36L21 8" />
			<polyline points="21 3 21 8 16 8" />
		</svg>
	);
}

function PlusIcon() {
	return (
		<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<line x1="12" y1="5" x2="12" y2="19" />
			<line x1="5" y1="12" x2="19" y2="12" />
		</svg>
	);
}

function SearchIcon() {
	return (
		<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<circle cx="11" cy="11" r="8" />
			<line x1="21" y1="21" x2="16.65" y2="16.65" />
		</svg>
	);
}

function HardDriveIcon() {
	return (
		<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<line x1="22" y1="12" x2="2" y2="12" />
			<path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
			<line x1="6" y1="16" x2="6.01" y2="16" />
			<line x1="10" y1="16" x2="10.01" y2="16" />
		</svg>
	);
}

function SlidersIcon() {
	return (
		<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<line x1="4" y1="21" x2="4" y2="14" />
			<line x1="4" y1="10" x2="4" y2="3" />
			<line x1="12" y1="21" x2="12" y2="12" />
			<line x1="12" y1="8" x2="12" y2="3" />
			<line x1="20" y1="21" x2="20" y2="16" />
			<line x1="20" y1="12" x2="20" y2="3" />
			<line x1="1" y1="14" x2="7" y2="14" />
			<line x1="9" y1="8" x2="15" y2="8" />
			<line x1="17" y1="16" x2="23" y2="16" />
		</svg>
	);
}

function BoxIcon() {
	return (
		<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
			<polyline points="3.27 6.96 12 12.01 20.73 6.96" />
			<line x1="12" y1="22.08" x2="12" y2="12" />
		</svg>
	);
}

function DiscIcon() {
	return (
		<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<circle cx="12" cy="12" r="10" />
			<circle cx="12" cy="12" r="3" />
		</svg>
	);
}

function NetworkIcon() {
	return (
		<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<rect x="16" y="16" width="6" height="6" rx="1" />
			<rect x="2" y="16" width="6" height="6" rx="1" />
			<rect x="9" y="2" width="6" height="6" rx="1" />
			<path d="M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3" />
			<path d="M12 12V8" />
		</svg>
	);
}

function StackIcon() {
	return (
		<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<polygon points="12 2 2 7 12 12 22 7 12 2" />
			<polyline points="2 17 12 22 22 17" />
			<polyline points="2 12 12 17 22 12" />
		</svg>
	);
}

export default function DockerAppPage({ dict }: AppMountProps) {
	const tr = (key: string, params?: Record<string, string | number>) =>
		interpolate(dict, key, params);

	const [tab, setTab] = useQueryTab<DockerTab>(DOCKER_TABS, 'containers');
	const [status, setStatus] = useState<DockerStatus | null>(null);
	const [containers, setContainers] = useState<DockerContainer[]>([]);
	const [images, setImages] = useState<DockerImage[]>([]);
	const [volumes, setVolumes] = useState<DockerVolume[]>([]);
	const [networks, setNetworks] = useState<DockerNetwork[]>([]);
	const [stacks, setStacks] = useState<DockerComposeStack[]>([]);
	const [composeFiles, setComposeFiles] = useState<DockerComposeFile[]>([]);
	const [composeName, setComposeName] = useState('');
	const [composeYaml, setComposeYaml] = useState('');
	const [mirrorsText, setMirrorsText] = useState('');
	const [dataRoot, setDataRoot] = useState('');
	const [search, setSearch] = useState('');
	const [imageSearch, setImageSearch] = useState('');
	const [volumeSearch, setVolumeSearch] = useState('');
	const [networkSearch, setNetworkSearch] = useState('');
	const [stateFilter, setStateFilter] = useState<ContainerStateFilter>('all');
	const [loading, setLoading] = useState(true);
	const [busyId, setBusyId] = useState<string | null>(null);
	const [error, setError] = useState<unknown>(null);
	const [containerSort, setContainerSort] = useState<SortState<'name' | 'image' | 'state'>>({
		key: 'name',
		dir: 'asc',
	});
	const [imageSort, setImageSort] = useState<SortState<'tag' | 'size'>>({
		key: 'tag',
		dir: 'asc',
	});
	const reqSeq = useRequestSeq();

	const [confirmRemove, setConfirmRemove] = useState<
		| { kind: 'container'; id: string; label: string }
		| { kind: 'image'; id: string; label: string }
		| { kind: 'volume'; id: string; label: string }
		| { kind: 'network'; id: string; label: string }
		| { kind: 'compose_down'; id: string; label: string }
		| { kind: 'compose_file'; id: string; label: string }
		| null
	>(null);

	// 容器详情与实时资源统计
	const [detail, setDetail] = useState<DockerContainerDetail | null>(null);
	const [detailStats, setDetailStats] = useState<DockerContainerStats | null>(null);
	const [detailStatsLoading, setDetailStatsLoading] = useState(false);

	// 新建容器 / 网络 / 存储卷表单
	const [showCreate, setShowCreate] = useState(false);
	const [createImage, setCreateImage] = useState('');
	const [createName, setCreateName] = useState('');
	const [createRestart, setCreateRestart] = useState('unless-stopped');
	const [createNetworkMode, setCreateNetworkMode] = useState('bridge');
	const [createPrivileged, setCreatePrivileged] = useState(false);
	const [createCmd, setCreateCmd] = useState('');
	const [createPorts, setCreatePorts] = useState('');
	const [createBinds, setCreateBinds] = useState('');
	const [createEnv, setCreateEnv] = useState('');

	const [showCreateNetwork, setShowCreateNetwork] = useState(false);
	const [netName, setNetName] = useState('');
	const [netDriver, setNetDriver] = useState('bridge');
	const [netSubnet, setNetSubnet] = useState('');
	const [netGateway, setNetGateway] = useState('');

	const [showCreateVolume, setShowCreateVolume] = useState(false);
	const [volName, setVolName] = useState('');
	const [volDriver, setVolDriver] = useState('local');

	// 镜像拉取流与仓库搜索
	const [imageQuery, setImageQuery] = useState('');
	const [pulling, setPulling] = useState(false);
	const [pullingRef, setPullingRef] = useState('');
	const [pullLogs, setPullLogs] = useState<string[]>([]);
	const [marketSearching, setMarketSearching] = useState(false);
	const [marketResults, setMarketResults] = useState<DockerImageSearchItem[] | null>(null);
	const pullWsRef = useRef<WebSocket | null>(null);

	// 实时日志抽屉
	const [logsTarget, setLogsTarget] = useState<DockerContainer | null>(null);
	const [logLines, setLogLines] = useState<string[]>([]);
	const [logsFollow, setLogsFollow] = useState(true);
	const logsPreRef = useRef<HTMLPreElement | null>(null);

	// 交互式 exec 终端抽屉
	const [execTarget, setExecTarget] = useState<DockerContainer | null>(null);
	const [execShell, setExecShell] = useState<ExecShell>('/bin/sh');
	const [execOutput, setExecOutput] = useState('');
	const [execConnected, setExecConnected] = useState(false);
	const [execInput, setExecInput] = useState('');
	const execWsRef = useRef<WebSocket | null>(null);
	const execPreRef = useRef<HTMLPreElement | null>(null);

	const loadAll = async () => {
		const seq = reqSeq.next();
		setLoading(true);
		setError(null);
		try {
			const st = await api.request<DockerStatus>('/status');
			if (!reqSeq.isCurrent(seq)) return;
			setStatus(st);
			if (st.running) {
				const [cRes, iRes, vRes, nRes, sRes, fRes, setRes] = await Promise.all([
					api.request<{ containers: DockerContainer[] }>('/containers'),
					api.request<{ images: DockerImage[] }>('/images'),
					api.request<{ volumes: DockerVolume[] }>('/volumes'),
					api.request<{ networks: DockerNetwork[] }>('/networks'),
					api.request<{ stacks: DockerComposeStack[] }>('/compose'),
					api.request<{ files: DockerComposeFile[] }>('/compose/files'),
					api.request<DockerSettings>('/settings'),
				]);
				if (!reqSeq.isCurrent(seq)) return;
				setContainers(cRes.containers ?? []);
				setImages(iRes.images ?? []);
				setVolumes(vRes.volumes ?? []);
				setNetworks(nRes.networks ?? []);
				setStacks(sRes.stacks ?? []);
				setComposeFiles(fRes.files ?? []);
				setMirrorsText((setRes.registry_mirrors ?? []).join('\n'));
				setDataRoot(setRes.data_root ?? '');
			} else {
				setContainers([]);
				setImages([]);
				setVolumes([]);
				setNetworks([]);
				setStacks([]);
			}
		} catch (err) {
			if (!reqSeq.isCurrent(seq)) return;
			setError(err);
		} finally {
			if (reqSeq.isCurrent(seq)) setLoading(false);
		}
	};

	usePageRefresh(loadAll);

	useEffect(() => {
		void loadAll();
		return () => {
			pullWsRef.current?.close();
		};
	}, []);

	useEffect(() => {
		if (!logsTarget) return;
		setLogLines([]);
		const url = buildAppWsUrl(
			window.location.protocol,
			window.location.host,
			`/containers/${encodeURIComponent(logsTarget.id)}/logs?tail=200`,
		);
		const ws = new WebSocket(url);
		ws.onmessage = ev => {
			if (typeof ev.data !== 'string') return;
			try {
				const frame = JSON.parse(ev.data) as { type?: string; line?: string; message?: string };
				if (frame.type === 'log' && typeof frame.line === 'string') {
					setLogLines(prev => [...prev.slice(-499), frame.line!]);
				} else if (frame.type === 'error' && typeof frame.message === 'string') {
					setLogLines(prev => [...prev, `[error] ${frame.message}`]);
				}
			} catch {
				// 忽略非法帧
			}
		};
		return () => {
			ws.close();
		};
	}, [logsTarget]);

	useEffect(() => {
		if (logsFollow && logsPreRef.current) {
			logsPreRef.current.scrollTop = logsPreRef.current.scrollHeight;
		}
	}, [logLines, logsFollow]);

	useEffect(() => {
		if (!execTarget) return;
		setExecOutput('');
		setExecConnected(false);
		const url = buildAppWsUrl(
			window.location.protocol,
			window.location.host,
			`/containers/${encodeURIComponent(execTarget.id)}/exec?shell=${encodeURIComponent(execShell)}`,
		);
		const ws = new WebSocket(url);
		ws.binaryType = 'arraybuffer';
		execWsRef.current = ws;
		const decoder = new TextDecoder();

		ws.onopen = () => {
			setExecConnected(true);
			ws.send(JSON.stringify({ type: 'resize', cols: 100, rows: 28 }));
		};
		ws.onmessage = ev => {
			if (ev.data instanceof ArrayBuffer) {
				const text = stripAnsi(decoder.decode(new Uint8Array(ev.data), { stream: true }));
				setExecOutput(prev => (prev + text).slice(-65536));
			} else if (typeof ev.data === 'string') {
				try {
					const frame = JSON.parse(ev.data) as { type?: string; message?: string };
					if (frame.type === 'exit') {
						setExecConnected(false);
					} else if (frame.type === 'error' && frame.message) {
						setExecOutput(prev => `${prev}\n[error] ${frame.message}\n`);
					}
				} catch {
					// 忽略非法控制帧
				}
			}
		};
		ws.onclose = () => {
			setExecConnected(false);
		};
		return () => {
			ws.close();
			execWsRef.current = null;
		};
	}, [execTarget, execShell]);

	useEffect(() => {
		if (execPreRef.current) {
			execPreRef.current.scrollTop = execPreRef.current.scrollHeight;
		}
	}, [execOutput]);

	const runContainerAction = async (id: string, action: ContainerAction) => {
		setBusyId(id);
		setError(null);
		try {
			await api.request(`/containers/${encodeURIComponent(id)}/${action}`, { method: 'POST' });
			await loadAll();
		} catch (err) {
			setError(err);
		} finally {
			setBusyId(null);
		}
	};

	const loadContainerStats = async (id: string) => {
		setDetailStatsLoading(true);
		try {
			const stats = await api.request<DockerContainerStats>(
				`/containers/${encodeURIComponent(id)}/stats`,
			);
			setDetailStats(stats);
		} catch {
			setDetailStats(null);
		} finally {
			setDetailStatsLoading(false);
		}
	};

	const inspectContainer = async (id: string) => {
		setBusyId(id);
		setError(null);
		setDetailStats(null);
		try {
			const res = await api.request<DockerContainerDetail>(`/containers/${encodeURIComponent(id)}`);
			setDetail(res);
			if (isRunningState(res.state)) {
				void loadContainerStats(id);
			}
		} catch (err) {
			setError(err);
		} finally {
			setBusyId(null);
		}
	};

	const runComposeAction = async (project: string, action: ContainerAction) => {
		setBusyId(`compose:${project}`);
		setError(null);
		try {
			await api.request(`/compose/${encodeURIComponent(project)}/${action}`, { method: 'POST' });
			await loadAll();
		} catch (err) {
			setError(err);
		} finally {
			setBusyId(null);
		}
	};

	const handleSaveCompose = async (deployAfter: boolean) => {
		const project = composeName.trim();
		if (!project || !composeYaml.trim()) return;
		setBusyId('compose:save');
		setError(null);
		try {
			await api.request('/compose/files', {
				method: 'POST',
				body: { project, content: composeYaml },
			});
			if (deployAfter) {
				await api.request(`/compose/${encodeURIComponent(project)}/deploy`, { method: 'POST' });
			}
			pushToast(tr('compose.saved'), 'success');
			await loadAll();
		} catch (err) {
			setError(err);
			pushToast(errorText(err), 'danger');
		} finally {
			setBusyId(null);
		}
	};

	const handleSaveSettings = async () => {
		setBusyId('settings');
		setError(null);
		try {
			const registry_mirrors = mirrorsText
				.split('\n')
				.map(s => s.trim())
				.filter(Boolean);
			await api.request('/settings', {
				method: 'PUT',
				body: { registry_mirrors, data_root: dataRoot.trim() },
			});
			pushToast(tr('settings.saved'), 'success');
			await loadAll();
		} catch (err) {
			setError(err);
			pushToast(errorText(err), 'danger');
		} finally {
			setBusyId(null);
		}
	};

	const handleCreateContainer = async () => {
		const image = createImage.trim();
		if (!isValidImageInput(image)) {
			setError(new Error(tr('images.pull_invalid')));
			return;
		}
		setBusyId('create');
		setError(null);
		try {
			const splitLines = (s: string) =>
				s
					.split('\n')
					.map(l => l.trim())
					.filter(Boolean);
			const cmd = createCmd
				.trim()
				.split(/\s+/)
				.filter(Boolean);
			await api.request('/containers', {
				method: 'POST',
				body: {
					image,
					name: createName.trim(),
					restart_policy: createRestart,
					network_mode: createNetworkMode,
					privileged: createPrivileged,
					cmd,
					ports: splitLines(createPorts),
					binds: splitLines(createBinds),
					env: splitLines(createEnv),
				},
			});
			setShowCreate(false);
			setCreateImage('');
			setCreateName('');
			setCreateNetworkMode('bridge');
			setCreatePrivileged(false);
			setCreateCmd('');
			setCreatePorts('');
			setCreateBinds('');
			setCreateEnv('');
			pushToast(tr('create.done'), 'success');
			await loadAll();
		} catch (err) {
			setError(err);
			pushToast(errorText(err), 'danger');
		} finally {
			setBusyId(null);
		}
	};

	const handleCreateNetwork = async () => {
		const name = netName.trim();
		if (!name) return;
		setBusyId('create-network');
		setError(null);
		try {
			await api.request('/networks', {
				method: 'POST',
				body: {
					name,
					driver: netDriver,
					subnet: netSubnet.trim(),
					gateway: netGateway.trim(),
				},
			});
			setShowCreateNetwork(false);
			setNetName('');
			setNetDriver('bridge');
			setNetSubnet('');
			setNetGateway('');
			pushToast(tr('networks.created'), 'success');
			await loadAll();
		} catch (err) {
			setError(err);
			pushToast(errorText(err), 'danger');
		} finally {
			setBusyId(null);
		}
	};

	const handleCreateVolume = async () => {
		const name = volName.trim();
		if (!name) return;
		setBusyId('create-volume');
		setError(null);
		try {
			await api.request('/volumes', {
				method: 'POST',
				body: { name, driver: volDriver.trim() || 'local' },
			});
			setShowCreateVolume(false);
			setVolName('');
			setVolDriver('local');
			pushToast(tr('volumes.created'), 'success');
			await loadAll();
		} catch (err) {
			setError(err);
			pushToast(errorText(err), 'danger');
		} finally {
			setBusyId(null);
		}
	};

	const handlePrune = async () => {
		setBusyId('prune');
		setError(null);
		try {
			const res = await api.request<{ reclaimed_bytes: number }>('/prune', { method: 'POST' });
			pushToast(tr('prune.done', { size: formatBytes(res.reclaimed_bytes ?? 0) }), 'success');
			await loadAll();
		} catch (err) {
			setError(err);
			pushToast(errorText(err), 'danger');
		} finally {
			setBusyId(null);
		}
	};

	const openCreateWithImage = (imageRef: string) => {
		setCreateImage(imageRef);
		setCreateName('');
		setCreateRestart('unless-stopped');
		setCreateNetworkMode('bridge');
		setCreatePrivileged(false);
		setCreateCmd('');
		setCreatePorts('');
		setCreateBinds('');
		setCreateEnv('');
		setShowCreate(true);
	};

	const cloneDetailToCreate = (d: DockerContainerDetail) => {
		setCreateImage(d.image);
		setCreateName(`${d.name}-copy`);
		setCreateRestart(d.restart_policy || 'unless-stopped');
		setCreateNetworkMode(d.networks[0] || 'bridge');
		setCreatePrivileged(false);
		setCreateCmd(d.cmd.join(' '));
		setCreatePorts('');
		setCreateBinds(d.mounts.map(m => m.replace(/\s+\((rw|ro)\)$/, '')).join('\n'));
		setCreateEnv(d.env.filter(e => !e.endsWith('=***')).join('\n'));
		setDetail(null);
		setDetailStats(null);
		setShowCreate(true);
	};

	const exportContainerLogs = () => {
		if (!logsTarget || logLines.length === 0) return;
		const blob = new Blob([`${logLines.join('\n')}\n`], { type: 'text/plain;charset=utf-8' });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = `${logsTarget.name || logsTarget.short_id}.log`;
		a.click();
		window.setTimeout(() => URL.revokeObjectURL(url), 1000);
	};

	const handleSearchMarket = async () => {
		const term = imageQuery.trim();
		if (!term) {
			setMarketResults(null);
			return;
		}
		setMarketSearching(true);
		setError(null);
		try {
			const res = await api.request<{ results: DockerImageSearchItem[] }>(
				`/images/search?term=${encodeURIComponent(term)}&limit=20`,
			);
			setMarketResults(res.results ?? []);
		} catch (err) {
			setError(err);
			pushToast(errorText(err), 'danger');
		} finally {
			setMarketSearching(false);
		}
	};

	const startPullImage = (overrideRef?: string) => {
		const image = (overrideRef ?? imageQuery).trim();
		if (!isValidImageInput(image)) {
			setError(new Error(tr('images.pull_invalid')));
			return;
		}
		pullWsRef.current?.close();
		setPulling(true);
		setPullingRef(image);
		setPullLogs([]);
		setError(null);
		const url = buildAppWsUrl(
			window.location.protocol,
			window.location.host,
			`/images/pull?image=${encodeURIComponent(image)}`,
		);
		const ws = new WebSocket(url);
		pullWsRef.current = ws;
		ws.onmessage = ev => {
			if (typeof ev.data !== 'string') return;
			try {
				const frame = JSON.parse(ev.data) as { type?: string; line?: string; message?: string };
				if (frame.type === 'log' && typeof frame.line === 'string') {
					setPullLogs(prev => [...prev.slice(-199), frame.line!]);
				} else if (frame.type === 'done') {
					setPulling(false);
					setPullLogs(prev => [...prev, tr('images.pull_done')]);
					pushToast(tr('images.pull_done'), 'success');
					if (!overrideRef) setImageQuery('');
					void loadAll();
				} else if (frame.type === 'error' && typeof frame.message === 'string') {
					setPulling(false);
					setPullLogs(prev => [...prev, `[error] ${frame.message}`]);
					pushToast(frame.message, 'danger');
				}
			} catch {
				// 忽略非法帧
			}
		};
		ws.onclose = () => {
			setPulling(false);
		};
	};

	const executeRemove = async () => {
		if (!confirmRemove) return;
		setBusyId(confirmRemove.id);
		setError(null);
		try {
			if (confirmRemove.kind === 'container') {
				await api.request(`/containers/${encodeURIComponent(confirmRemove.id)}?force=true`, {
					method: 'DELETE',
				});
			} else if (confirmRemove.kind === 'image') {
				await api.request(`/images/${encodeURIComponent(confirmRemove.id)}?force=true`, {
					method: 'DELETE',
				});
			} else if (confirmRemove.kind === 'volume') {
				await api.request(`/volumes/${encodeURIComponent(confirmRemove.id)}`, {
					method: 'DELETE',
				});
			} else if (confirmRemove.kind === 'network') {
				await api.request(`/networks/${encodeURIComponent(confirmRemove.id)}`, {
					method: 'DELETE',
				});
			} else if (confirmRemove.kind === 'compose_down') {
				await api.request(`/compose/${encodeURIComponent(confirmRemove.id)}/down`, {
					method: 'POST',
				});
			} else if (confirmRemove.kind === 'compose_file') {
				await api.request(`/compose/files/${encodeURIComponent(confirmRemove.id)}`, {
					method: 'DELETE',
				});
				if (composeName === confirmRemove.id) {
					setComposeName('');
					setComposeYaml('');
				}
			}
			setConfirmRemove(null);
			pushToast(tr('action.done'), 'success');
			await loadAll();
		} catch (err) {
			setError(err);
			pushToast(errorText(err), 'danger');
		} finally {
			setBusyId(null);
		}
	};

	const sendExecCommand = () => {
		const ws = execWsRef.current;
		if (!ws || ws.readyState !== WebSocket.OPEN) return;
		const encoder = new TextEncoder();
		ws.send(encoder.encode(`${execInput}\n`));
		setExecInput('');
	};

	const sendExecInterrupt = () => {
		const ws = execWsRef.current;
		if (!ws || ws.readyState !== WebSocket.OPEN) return;
		ws.send(new Uint8Array([0x03]));
	};

	const visibleContainers = [...filterContainers(containers, search, stateFilter)].sort((a, b) => {
		const mult = containerSort.dir === 'asc' ? 1 : -1;
		if (containerSort.key === 'image') return sortCollator.compare(a.image, b.image) * mult;
		if (containerSort.key === 'state') return sortCollator.compare(a.state, b.state) * mult;
		return sortCollator.compare(a.name, b.name) * mult;
	});

	const localImageQuery = imageSearch.trim().toLowerCase();
	const sortedImages = images
		.filter(img => {
			if (!localImageQuery) return true;
			const tag = primaryImageTag(img).toLowerCase();
			return tag.includes(localImageQuery) || img.short_id.toLowerCase().includes(localImageQuery);
		})
		.sort((a, b) => {
			const mult = imageSort.dir === 'asc' ? 1 : -1;
			if (imageSort.key === 'size') return (a.size_bytes - b.size_bytes) * mult;
			return sortCollator.compare(primaryImageTag(a), primaryImageTag(b)) * mult;
		});

	const volumeQuery = volumeSearch.trim().toLowerCase();
	const visibleVolumes = volumes.filter(vol => {
		if (!volumeQuery) return true;
		return (
			vol.name.toLowerCase().includes(volumeQuery) ||
			vol.driver.toLowerCase().includes(volumeQuery) ||
			vol.mountpoint.toLowerCase().includes(volumeQuery)
		);
	});

	const networkQuery = networkSearch.trim().toLowerCase();
	const visibleNetworks = networks.filter(net => {
		if (!networkQuery) return true;
		return (
			net.name.toLowerCase().includes(networkQuery) ||
			net.driver.toLowerCase().includes(networkQuery)
		);
	});

	const createDrawerDirty = Boolean(
		createImage.trim() ||
			createName.trim() ||
			createPorts.trim() ||
			createBinds.trim() ||
			createEnv.trim(),
	);

	return (
		<div class="space-y-4">
			<PageHeader
				title={tr('title')}
				description={tr('subtitle')}
				badge={
					status?.running && (
						<span class="sight-badge" data-tone="info">
							{tr('daemon.running', { version: status.version ?? '—' })}
						</span>
					)
				}
				actions={
					<div class="flex flex-wrap gap-2">
						{status?.running && (
							<>
								<button
									type="button"
									class={BTN_PRIMARY_CLS}
									onClick={() => setShowCreate(prev => !prev)}
								>
									<PlusIcon />
									{tr('action.create')}
								</button>
								<button
									type="button"
									class={BTN_DEFAULT_CLS}
									disabled={busyId === 'prune'}
									onClick={() => void handlePrune()}
								>
									{tr('action.prune')}
								</button>
							</>
						)}
						<button
							type="button"
							class={BTN_DEFAULT_CLS}
							disabled={loading}
							onClick={() => void loadAll()}
						>
							<RefreshIcon />
							{tr('action.refresh')}
						</button>
					</div>
				}
			/>

			{error != null && <ErrorBanner error={error} onRetry={() => void loadAll()} />}

			{loading && !status && <PageSkeleton cards={4} />}

			{status && !status.running && (
				<StatusHero
					tone="warning"
					icon={<BoxIcon />}
					title={tr('daemon.offline_title')}
					subtitle={tr('daemon.offline')}
				/>
			)}

			{status && status.running && (
				<>
					<div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
						<StatCard
							label={tr('summary.containers')}
							value={`${formatNumber(status.containers_running)} / ${formatNumber(status.containers_total)}`}
							icon={<BoxIcon />}
						/>
						<StatCard
							label={tr('summary.images')}
							value={formatNumber(status.images_total)}
							icon={<DiscIcon />}
						/>
						<StatCard
							label={tr('summary.networks')}
							value={formatNumber(status.networks_total)}
							icon={<NetworkIcon />}
						/>
						<StatCard
							label={tr('summary.compose')}
							value={formatNumber(status.compose_total)}
							icon={<StackIcon />}
						/>
					</div>

					<Tabs
						items={[
							{ id: 'containers', label: tr('tab.containers') },
							{ id: 'images', label: tr('tab.images') },
							{ id: 'volumes', label: tr('tab.volumes') },
							{ id: 'networks', label: tr('tab.networks') },
							{ id: 'compose', label: tr('tab.compose') },
							{ id: 'settings', label: tr('tab.settings') },
						]}
						active={tab}
						onChange={next => setTab(next as DockerTab)}
					/>

					{tab === 'containers' && (
						<SectionCard title={tr('tab.containers')} icon={<BoxIcon />} flush>
							<div class="border-b border-border-subtle px-5 py-3">
								<Toolbar
									query={search}
									onQueryChange={setSearch}
									searchPlaceholder={tr('containers.search')}
									filters={
										<ToggleGroup<ContainerStateFilter>
											value={stateFilter}
											onChange={setStateFilter}
											items={[
												{ id: 'all', label: tr('containers.filter_all') },
												{ id: 'running', label: tr('containers.filter_running') },
												{ id: 'stopped', label: tr('containers.filter_stopped') },
											]}
										/>
									}
								/>
							</div>
							{visibleContainers.length === 0 ? (
								<EmptyState
									message={tr('containers.empty')}
									action={
										containers.length === 0 ? (
											<button
												type="button"
												class={BTN_PRIMARY_CLS}
												onClick={() => setShowCreate(true)}
											>
												{tr('action.create')}
											</button>
										) : undefined
									}
								/>
							) : (
								<div class="sight-table-wrap">
									<table class="sight-table">
										<thead>
											<tr>
												<SortableTh
													col="name"
													sort={containerSort}
													onSort={col => setContainerSort(prev => toggleSort(prev, col))}
												>
													{tr('containers.name')}
												</SortableTh>
												<SortableTh
													col="image"
													sort={containerSort}
													onSort={col => setContainerSort(prev => toggleSort(prev, col))}
												>
													{tr('containers.image')}
												</SortableTh>
												<SortableTh
													col="state"
													sort={containerSort}
													onSort={col => setContainerSort(prev => toggleSort(prev, col))}
												>
													{tr('containers.state')}
												</SortableTh>
												<th>{tr('containers.ports')}</th>
												<th class="text-right">{tr('containers.actions')}</th>
											</tr>
										</thead>
										<tbody>
											{visibleContainers.map(c => {
												const up = isRunningState(c.state);
												const disabled = busyId === c.id;
												const portsText = c.ports.join(', ');
												const stateKey = CONTAINER_STATE_KEYS[c.state.toLowerCase()];
												const stateLabel = stateKey ? tr(stateKey) : c.state;
												return (
													<tr key={c.id}>
														<td class="max-w-48 font-medium text-heading">
															<div class="truncate" title={c.name}>
																{c.name}
															</div>
															<div class="font-mono text-[11px] text-muted">{c.short_id}</div>
														</td>
														<td class="max-w-52 font-mono text-text">
															<div class="truncate" title={c.image}>
																{c.image}
															</div>
														</td>
														<td>
															<span
																class="sight-badge"
																data-tone={containerStateTone(c.state)}
															>
																{stateLabel}
															</span>
															<div class="mt-0.5 text-[11px] text-muted">{c.status}</div>
														</td>
														<td class="max-w-44 font-mono text-[11px] text-muted">
															<div class="truncate" title={portsText || undefined}>
																{portsText || '—'}
															</div>
														</td>
														<td class="text-right">
															<div class="inline-flex flex-wrap justify-end gap-1">
																{up ? (
																	<button
																		type="button"
																		disabled={disabled}
																		class={BTN_DEFAULT_SM_CLS}
																		onClick={() => void runContainerAction(c.id, 'stop')}
																	>
																		{tr('action.stop')}
																	</button>
																) : (
																	<button
																		type="button"
																		disabled={disabled}
																		class={BTN_PRIMARY_SM_CLS}
																		onClick={() => void runContainerAction(c.id, 'start')}
																	>
																		{tr('action.start')}
																	</button>
																)}
																<button
																	type="button"
																	disabled={disabled}
																	class={BTN_DEFAULT_SM_CLS}
																	onClick={() => void runContainerAction(c.id, 'restart')}
																>
																	{tr('action.restart')}
																</button>
																<button
																	type="button"
																	disabled={disabled}
																	class={BTN_DEFAULT_SM_CLS}
																	onClick={() => void inspectContainer(c.id)}
																>
																	{tr('action.detail')}
																</button>
																<button
																	type="button"
																	class={BTN_DEFAULT_SM_CLS}
																	onClick={() => setLogsTarget(c)}
																>
																	{tr('action.logs')}
																</button>
																{up && (
																	<button
																		type="button"
																		class={BTN_DEFAULT_SM_CLS}
																		onClick={() => setExecTarget(c)}
																	>
																		{tr('action.exec')}
																	</button>
																)}
																<button
																	type="button"
																	disabled={disabled}
																	class={BTN_DANGER_GHOST_CLS}
																	onClick={() =>
																		setConfirmRemove({ kind: 'container', id: c.id, label: c.name })
																	}
																>
																	{tr('action.remove')}
																</button>
															</div>
														</td>
													</tr>
												);
											})}
										</tbody>
									</table>
								</div>
							)}
						</SectionCard>
					)}

					{tab === 'images' && (
						<div class="space-y-4">
							<SectionCard title={tr('market.search_title')} icon={<SearchIcon />}>
								<div class="space-y-3">
									<div class="flex flex-wrap items-center gap-2">
										<input
											type="text"
											class={`${INPUT_CLS} min-w-60 flex-1`}
											value={imageQuery}
											placeholder={tr('market.search_placeholder')}
											onInput={e => setImageQuery((e.target as HTMLInputElement).value)}
											onKeyDown={e => {
												if (e.key === 'Enter') {
													e.preventDefault();
													void handleSearchMarket();
												}
											}}
										/>
										<button
											type="button"
											disabled={marketSearching || imageQuery.trim() === ''}
											class={BTN_DEFAULT_CLS}
											onClick={() => void handleSearchMarket()}
										>
											{marketSearching ? tr('market.searching') : tr('market.search_btn')}
										</button>
										<button
											type="button"
											disabled={pulling || imageQuery.trim() === ''}
											class={BTN_PRIMARY_CLS}
											onClick={() => startPullImage()}
										>
											{tr('action.pull')}
										</button>
										{marketResults !== null && (
											<button
												type="button"
												class={BTN_DEFAULT_CLS}
												onClick={() => {
													setImageQuery('');
													setMarketResults(null);
												}}
											>
												{tr('action.clear')}
											</button>
										)}
									</div>

									{(pulling || pullLogs.length > 0) && (
										<div class="sight-docker-log-wrap">
											<div class="sight-docker-log-bar">
												<span class="truncate font-mono text-xs font-medium text-heading">
													{pulling
														? tr('images.pulling', { image: pullingRef })
														: `${tr('action.pull')}: ${pullingRef}`}
												</span>
												{!pulling && (
													<button
														type="button"
														class={BTN_DEFAULT_SM_CLS}
														onClick={() => setPullLogs([])}
													>
														{tr('action.clear')}
													</button>
												)}
											</div>
											<pre class="sight-docker-terminal sight-docker-terminal-compact">
												{pullLogs.join('\n') || tr('images.pulling', { image: pullingRef })}
											</pre>
										</div>
									)}

									{marketResults !== null && (
										<div class="overflow-hidden rounded-lg border border-border">
											{marketResults.length === 0 ? (
												<EmptyState message={tr('market.no_results')} />
											) : (
												<div class="sight-table-wrap">
													<table class="sight-table">
														<thead>
															<tr>
																<th>{tr('market.col_image')}</th>
																<th>{tr('market.col_desc')}</th>
																<th class="text-right">{tr('market.col_stars')}</th>
																<th class="text-right">{tr('containers.actions')}</th>
															</tr>
														</thead>
														<tbody>
															{marketResults.map(item => {
																const pulled = isImagePulled(images, item.name);
																const pullTarget = `${item.name}:latest`;
																return (
																	<tr key={item.name}>
																		<td class="max-w-52 font-mono font-medium text-heading">
																			<div class="flex items-center gap-1.5">
																				<span class="truncate" title={item.name}>
																					{item.name}
																				</span>
																				{item.is_official && (
																					<span class="sight-badge" data-tone="info">
																						{tr('market.official')}
																					</span>
																				)}
																				{pulled && (
																					<span class="sight-badge" data-tone="success">
																						{tr('market.pulled')}
																					</span>
																				)}
																			</div>
																		</td>
																		<td class="max-w-96 text-muted">
																			<div class="truncate" title={item.description || undefined}>
																				{item.description || '—'}
																			</div>
																		</td>
																		<td class="text-right tabular-nums text-text">
																			{formatNumber(item.star_count)}
																		</td>
																		<td class="text-right">
																			<div class="inline-flex items-center gap-1.5">
																				{pulled && (
																					<button
																						type="button"
																						class={BTN_DEFAULT_SM_CLS}
																						onClick={() => openCreateWithImage(pullTarget)}
																					>
																						{tr('action.run_image')}
																					</button>
																				)}
																				<button
																					type="button"
																					disabled={pulling}
																					class={pulled ? BTN_DEFAULT_SM_CLS : BTN_PRIMARY_SM_CLS}
																					onClick={() => startPullImage(pullTarget)}
																				>
																					{tr('action.pull')}
																				</button>
																			</div>
																		</td>
																	</tr>
																);
															})}
														</tbody>
													</table>
												</div>
											)}
										</div>
									)}
								</div>
							</SectionCard>

							<SectionCard title={tr('tab.images')} icon={<DiscIcon />} flush>
								{images.length > 0 && (
									<div class="border-b border-border-subtle px-5 py-3">
										<Toolbar
											query={imageSearch}
											onQueryChange={setImageSearch}
											searchPlaceholder={tr('images.search')}
										/>
									</div>
								)}
								{sortedImages.length === 0 ? (
									<EmptyState message={tr('images.empty')} />
								) : (
									<div class="sight-table-wrap">
										<table class="sight-table">
											<thead>
												<tr>
													<SortableTh
														col="tag"
														sort={imageSort}
														onSort={col => setImageSort(prev => toggleSort(prev, col))}
													>
														{tr('images.tag')}
													</SortableTh>
													<th>{tr('images.id')}</th>
													<SortableTh
														col="size"
														sort={imageSort}
														onSort={col => setImageSort(prev => toggleSort(prev, col))}
														align="right"
													>
														{tr('images.size')}
													</SortableTh>
													<th class="text-right">{tr('containers.actions')}</th>
												</tr>
											</thead>
											<tbody>
												{sortedImages.map(img => {
													const tag = primaryImageTag(img);
													const runnable = img.repo_tags.length > 0;
													return (
														<tr key={img.id}>
															<td class="max-w-72 font-mono text-heading">
																<div class="truncate" title={tag}>
																	{tag}
																</div>
															</td>
															<td class="font-mono text-muted">{img.short_id}</td>
															<td class="text-right tabular-nums text-text">
																{formatBytes(img.size_bytes)}
															</td>
															<td class="text-right">
																<div class="inline-flex items-center gap-1.5">
																	{runnable && (
																		<button
																			type="button"
																			class={BTN_DEFAULT_SM_CLS}
																			onClick={() => openCreateWithImage(tag)}
																		>
																			{tr('action.run_image')}
																		</button>
																	)}
																	<button
																		type="button"
																		disabled={busyId === img.id}
																		class={BTN_DANGER_GHOST_CLS}
																		onClick={() =>
																			setConfirmRemove({ kind: 'image', id: img.id, label: tag })
																		}
																	>
																		{tr('action.remove')}
																	</button>
																</div>
															</td>
														</tr>
													);
												})}
											</tbody>
										</table>
									</div>
								)}
							</SectionCard>
						</div>
					)}

					{tab === 'volumes' && (
						<SectionCard
							title={tr('tab.volumes')}
							icon={<HardDriveIcon />}
							actions={
								<button
									type="button"
									class={BTN_PRIMARY_CLS}
									onClick={() => setShowCreateVolume(true)}
								>
									<PlusIcon />
									{tr('volumes.create')}
								</button>
							}
							flush
						>
							{volumes.length > 0 && (
								<div class="border-b border-border-subtle px-5 py-3">
									<Toolbar
										query={volumeSearch}
										onQueryChange={setVolumeSearch}
										searchPlaceholder={tr('volumes.search')}
									/>
								</div>
							)}
							{visibleVolumes.length === 0 ? (
								<EmptyState
									message={tr('volumes.empty')}
									action={
										volumes.length === 0 ? (
											<button
												type="button"
												class={BTN_PRIMARY_CLS}
												onClick={() => setShowCreateVolume(true)}
											>
												{tr('volumes.create')}
											</button>
										) : undefined
									}
								/>
							) : (
								<div class="sight-table-wrap">
									<table class="sight-table">
										<thead>
											<tr>
												<th>{tr('volumes.name')}</th>
												<th>{tr('volumes.driver')}</th>
												<th>{tr('volumes.mountpoint')}</th>
												<th class="text-right">{tr('containers.actions')}</th>
											</tr>
										</thead>
										<tbody>
											{visibleVolumes.map(vol => (
												<tr key={vol.name}>
													<td class="max-w-52 font-medium text-heading">
														<div class="truncate" title={vol.name}>
															{vol.name}
														</div>
													</td>
													<td class="font-mono text-text">{vol.driver}</td>
													<td class="max-w-80 font-mono text-[11px] text-muted">
														<div class="flex items-center gap-1.5">
															<span class="truncate" title={vol.mountpoint || undefined}>
																{vol.mountpoint || '—'}
															</span>
															{vol.mountpoint && <CopyButton text={vol.mountpoint} />}
														</div>
													</td>
													<td class="text-right">
														<button
															type="button"
															disabled={busyId === vol.name}
															class={BTN_DANGER_GHOST_CLS}
															onClick={() =>
																setConfirmRemove({ kind: 'volume', id: vol.name, label: vol.name })
															}
														>
															{tr('action.remove')}
														</button>
													</td>
												</tr>
											))}
										</tbody>
									</table>
								</div>
							)}
						</SectionCard>
					)}

					{tab === 'networks' && (
						<SectionCard
							title={tr('tab.networks')}
							icon={<NetworkIcon />}
							actions={
								<button
									type="button"
									class={BTN_PRIMARY_CLS}
									onClick={() => setShowCreateNetwork(true)}
								>
									<PlusIcon />
									{tr('networks.create')}
								</button>
							}
							flush
						>
							{networks.length > 0 && (
								<div class="border-b border-border-subtle px-5 py-3">
									<Toolbar
										query={networkSearch}
										onQueryChange={setNetworkSearch}
										searchPlaceholder={tr('networks.search')}
									/>
								</div>
							)}
							{visibleNetworks.length === 0 ? (
								<EmptyState message={tr('networks.empty')} />
							) : (
								<div class="sight-table-wrap">
									<table class="sight-table">
										<thead>
											<tr>
												<th>{tr('networks.name')}</th>
												<th>{tr('networks.driver')}</th>
												<th>{tr('networks.scope')}</th>
												<th class="text-right">{tr('networks.containers')}</th>
												<th class="text-right">{tr('containers.actions')}</th>
											</tr>
										</thead>
										<tbody>
											{visibleNetworks.map(net => {
												const builtin = BUILTIN_NETWORKS.has(net.name);
												return (
													<tr key={net.id}>
														<td class="font-medium text-heading">{net.name}</td>
														<td class="font-mono text-text">{net.driver}</td>
														<td class="text-muted">{net.scope}</td>
														<td class="text-right tabular-nums text-text">
															{formatNumber(net.containers_count)}
														</td>
														<td class="text-right">
															{!builtin && (
																<button
																	type="button"
																	disabled={busyId === net.id}
																	class={BTN_DANGER_GHOST_CLS}
																	onClick={() =>
																		setConfirmRemove({
																			kind: 'network',
																			id: net.id,
																			label: net.name,
																		})
																	}
																>
																	{tr('action.remove')}
																</button>
															)}
														</td>
													</tr>
												);
											})}
										</tbody>
									</table>
								</div>
							)}
						</SectionCard>
					)}

					{tab === 'compose' && (
						<div class="space-y-4">
							<SectionCard title={tr('tab.compose')} icon={<StackIcon />} flush>
								{stacks.length === 0 ? (
									<EmptyState message={tr('compose.empty')} />
								) : (
									<div class="sight-table-wrap">
										<table class="sight-table">
											<thead>
												<tr>
													<th>{tr('compose.project')}</th>
													<th>{tr('containers.state')}</th>
													<th>{tr('compose.services')}</th>
													<th>{tr('compose.workdir')}</th>
													<th class="text-right">{tr('containers.actions')}</th>
												</tr>
											</thead>
											<tbody>
												{stacks.map(st => {
													const disabled = busyId === `compose:${st.project}`;
													return (
														<tr key={st.project}>
															<td class="font-semibold text-heading">{st.project}</td>
															<td>
																<span
																	class="sight-badge"
																	data-tone={
																		st.total > 0 && st.running === st.total
																			? 'success'
																			: st.running > 0
																				? 'warning'
																				: undefined
																	}
																>
																	{tr('compose.running', { running: st.running, total: st.total })}
																</span>
															</td>
															<td class="font-mono text-text">
																{st.services.join(', ') || '—'}
															</td>
															<td class="max-w-52 font-mono text-muted">
																<div class="truncate" title={st.working_dir ?? undefined}>
																	{st.working_dir ?? '—'}
																</div>
															</td>
															<td class="text-right">
																<div class="inline-flex gap-1">
																	<button
																		type="button"
																		disabled={disabled}
																		class={BTN_DEFAULT_SM_CLS}
																		onClick={() => void runComposeAction(st.project, 'start')}
																	>
																		{tr('action.start')}
																	</button>
																	<button
																		type="button"
																		disabled={disabled}
																		class={BTN_DEFAULT_SM_CLS}
																		onClick={() => void runComposeAction(st.project, 'stop')}
																	>
																		{tr('action.stop')}
																	</button>
																	<button
																		type="button"
																		disabled={disabled}
																		class={BTN_DEFAULT_SM_CLS}
																		onClick={() => void runComposeAction(st.project, 'restart')}
																	>
																		{tr('action.restart')}
																	</button>
																	<button
																		type="button"
																		disabled={disabled}
																		class={BTN_DANGER_GHOST_CLS}
																		onClick={() =>
																			setConfirmRemove({
																				kind: 'compose_down',
																				id: st.project,
																				label: st.project,
																			})
																		}
																	>
																		{tr('action.down')}
																	</button>
																</div>
															</td>
														</tr>
													);
												})}
											</tbody>
										</table>
									</div>
								)}
							</SectionCard>

							<SectionCard
								title={tr('compose.editor_title')}
								actions={
									<div class="flex flex-wrap gap-2">
										{composeFiles.map(f => (
											<div key={f.project} class="inline-flex items-center gap-1">
												<button
													type="button"
													class={BTN_DEFAULT_SM_CLS}
													onClick={() => {
														setComposeName(f.project);
														setComposeYaml(f.content);
													}}
												>
													{f.project}
												</button>
												<button
													type="button"
													class={BTN_DANGER_GHOST_CLS}
													aria-label={`${tr('action.remove')} ${f.project}`}
													onClick={() =>
														setConfirmRemove({
															kind: 'compose_file',
															id: f.project,
															label: f.project,
														})
													}
												>
													×
												</button>
											</div>
										))}
									</div>
								}
							>
								<div class="space-y-3">
									<FormField label={tr('compose.name')}>
										<input
											type="text"
											class={`${INPUT_CLS} max-w-xs`}
											value={composeName}
											onInput={e => setComposeName((e.target as HTMLInputElement).value)}
										/>
									</FormField>
									<FormField label={tr('compose.content')}>
										<textarea
											rows={8}
											class={TEXTAREA_CLS}
											value={composeYaml}
											onInput={e => setComposeYaml((e.target as HTMLTextAreaElement).value)}
										/>
									</FormField>
									<div class="flex justify-end gap-2">
										<button
											type="button"
											disabled={busyId === 'compose:save' || !composeName.trim() || !composeYaml.trim()}
											class={BTN_DEFAULT_CLS}
											onClick={() => void handleSaveCompose(false)}
										>
											{tr('action.save')}
										</button>
										<button
											type="button"
											disabled={busyId === 'compose:save' || !composeName.trim() || !composeYaml.trim()}
											class={BTN_PRIMARY_CLS}
											onClick={() => void handleSaveCompose(true)}
										>
											{tr('action.deploy')}
										</button>
									</div>
								</div>
							</SectionCard>
						</div>
					)}

					{tab === 'settings' && (
						<SectionCard
							title={tr('settings.title')}
							icon={<SlidersIcon />}
							actions={
								<div class="flex gap-2">
									<button
										type="button"
										class={BTN_DEFAULT_CLS}
										onClick={() =>
											setMirrorsText('https://docker.1ms.run\nhttps://docker.m.daocloud.io')
										}
									>
										{tr('settings.preset_mirrors')}
									</button>
									<button
										type="button"
										disabled={busyId === 'settings'}
										class={BTN_PRIMARY_CLS}
										onClick={() => void handleSaveSettings()}
									>
										{tr('action.save')}
									</button>
								</div>
							}
						>
							<div class="space-y-3">
								<FormField label={tr('settings.mirrors')}>
									<textarea
										rows={4}
										class={TEXTAREA_CLS}
										value={mirrorsText}
										onInput={e => setMirrorsText((e.target as HTMLTextAreaElement).value)}
									/>
								</FormField>
								<FormField label={tr('settings.data_root')}>
									<input
										type="text"
										class={`${INPUT_CLS} max-w-md`}
										value={dataRoot}
										onInput={e => setDataRoot((e.target as HTMLInputElement).value)}
									/>
								</FormField>
							</div>
						</SectionCard>
					)}
				</>
			)}

			<Drawer
				open={showCreate && Boolean(status?.running)}
				title={tr('create.title')}
				dirty={createDrawerDirty}
				onClose={() => setShowCreate(false)}
				footer={
					<div class="flex justify-end gap-2">
						<button type="button" class={BTN_DEFAULT_CLS} onClick={() => setShowCreate(false)}>
							{tr('common.close')}
						</button>
						<button
							type="button"
							disabled={busyId === 'create' || createImage.trim() === ''}
							class={BTN_PRIMARY_CLS}
							onClick={() => void handleCreateContainer()}
						>
							{tr('create.submit')}
						</button>
					</div>
				}
			>
				<div class="space-y-3">
					<FormField label={tr('create.image')}>
						<input
							type="text"
							class={INPUT_CLS}
							value={createImage}
							onInput={e => setCreateImage((e.target as HTMLInputElement).value)}
						/>
					</FormField>
					<FormField label={tr('create.name')}>
						<input
							type="text"
							class={INPUT_CLS}
							value={createName}
							onInput={e => setCreateName((e.target as HTMLInputElement).value)}
						/>
					</FormField>
					<FormField label={tr('create.restart')}>
						<select
							class={INPUT_CLS}
							value={createRestart}
							onChange={e => setCreateRestart((e.target as HTMLSelectElement).value)}
						>
							<option value="unless-stopped">unless-stopped</option>
							<option value="always">always</option>
							<option value="on-failure">on-failure</option>
							<option value="no">no</option>
						</select>
					</FormField>
					<FormField label={tr('create.network_mode')}>
						<select
							class={INPUT_CLS}
							value={createNetworkMode}
							onChange={e => setCreateNetworkMode((e.target as HTMLSelectElement).value)}
						>
							<option value="bridge">bridge</option>
							<option value="host">host</option>
							<option value="none">none</option>
							{networks
								.filter(n => !BUILTIN_NETWORKS.has(n.name))
								.map(n => (
									<option key={n.id} value={n.name}>
										{n.name}
									</option>
								))}
						</select>
					</FormField>
					<Switch
						checked={createPrivileged}
						onChange={setCreatePrivileged}
						label={tr('create.privileged')}
					/>
					<FormField label={tr('create.cmd')}>
						<input
							type="text"
							class={INPUT_CLS}
							value={createCmd}
							onInput={e => setCreateCmd((e.target as HTMLInputElement).value)}
						/>
					</FormField>
					<FormField label={tr('create.ports')}>
						<textarea
							rows={3}
							class={TEXTAREA_CLS}
							value={createPorts}
							onInput={e => setCreatePorts((e.target as HTMLTextAreaElement).value)}
						/>
					</FormField>
					<FormField label={tr('create.binds')}>
						<textarea
							rows={3}
							class={TEXTAREA_CLS}
							value={createBinds}
							onInput={e => setCreateBinds((e.target as HTMLTextAreaElement).value)}
						/>
					</FormField>
					<FormField label={tr('create.env')}>
						<textarea
							rows={3}
							class={TEXTAREA_CLS}
							value={createEnv}
							onInput={e => setCreateEnv((e.target as HTMLTextAreaElement).value)}
						/>
					</FormField>
				</div>
			</Drawer>

			<Drawer
				open={detail != null}
				title={detail ? tr('detail.title', { name: detail.name }) : ''}
				badge={
					detail && (
						<span class="sight-badge" data-tone={containerStateTone(detail.state)}>
							{CONTAINER_STATE_KEYS[detail.state.toLowerCase()]
								? tr(CONTAINER_STATE_KEYS[detail.state.toLowerCase()]!)
								: detail.state}
						</span>
					)
				}
				onClose={() => {
					setDetail(null);
					setDetailStats(null);
				}}
				footer={
					<div class="flex flex-wrap justify-end gap-2">
						{detail && (
							<button
								type="button"
								class={BTN_DEFAULT_CLS}
								onClick={() => cloneDetailToCreate(detail)}
							>
								{tr('action.clone_container')}
							</button>
						)}
						{detail && isRunningState(detail.state) && (
							<button
								type="button"
								disabled={detailStatsLoading}
								class={BTN_DEFAULT_CLS}
								onClick={() => void loadContainerStats(detail.id)}
							>
								{tr('action.refresh')}
							</button>
						)}
						<button
							type="button"
							class={BTN_DEFAULT_CLS}
							onClick={() => {
								setDetail(null);
								setDetailStats(null);
							}}
						>
							{tr('common.close')}
						</button>
					</div>
				}
			>
				{detail && (
					<div class="space-y-4 text-xs">
						{detailStats && (
							<div class="grid grid-cols-2 gap-2.5">
								<div class="sight-card p-3">
									<div class="text-[11px] text-muted">{tr('stats.cpu')}</div>
									<div class="mt-0.5 text-base font-bold tabular-nums text-heading">
										{detailStats.cpu_percent.toFixed(1)}%
									</div>
								</div>
								<div class="sight-card p-3">
									<div class="text-[11px] text-muted">{tr('stats.memory')}</div>
									<div class="mt-0.5 text-base font-bold tabular-nums text-heading">
										{formatBytes(detailStats.mem_usage_bytes)}
									</div>
									<div class="text-[11px] tabular-nums text-muted">
										{detailStats.mem_percent.toFixed(1)}% · {tr('stats.pids', { count: detailStats.pids })}
									</div>
								</div>
								<div class="sight-card col-span-2 p-3">
									<div class="text-[11px] text-muted">{tr('stats.net_io')}</div>
									<div class="mt-0.5 font-mono text-xs tabular-nums text-heading">
										↓ {formatBytes(detailStats.rx_bytes)} / ↑ {formatBytes(detailStats.tx_bytes)}
									</div>
								</div>
							</div>
						)}
						<DescriptionList
							cols={2}
							items={[
								{
									label: tr('detail.restart_policy'),
									value: detail.restart_policy || '—',
									mono: true,
								},
								{
									label: tr('detail.networks'),
									value: detail.networks.join(', ') || '—',
									mono: true,
									copyText: detail.networks.join(', ') || undefined,
								},
								{
									label: tr('detail.cmd'),
									value: detail.cmd.join(' ') || '—',
									mono: true,
									copyText: detail.cmd.join(' ') || undefined,
								},
								{
									label: tr('detail.mounts'),
									value: detail.mounts.join(', ') || '—',
									mono: true,
									copyText: detail.mounts.join('\n') || undefined,
								},
							]}
						/>
						<div>
							<div class="mb-1.5 text-muted">{tr('detail.env')}</div>
							<pre class="sight-docker-terminal sight-docker-terminal-compact">
								{detail.env.join('\n') || '—'}
							</pre>
						</div>
					</div>
				)}
			</Drawer>

			<Drawer
				open={logsTarget != null}
				title={logsTarget ? tr('logs.title', { name: logsTarget.name }) : ''}
				badge={
					<span class="sight-badge">
						{tr('logs.lines', { count: formatNumber(logLines.length) })}
					</span>
				}
				onClose={() => {
					setLogsTarget(null);
					setLogsFollow(true);
				}}
				footer={
					<div class="flex flex-wrap items-center justify-between gap-2">
						<button
							type="button"
							class={BTN_DEFAULT_CLS}
							onClick={() => setLogsFollow(prev => !prev)}
						>
							{logsFollow ? tr('logs.pause_follow') : tr('logs.resume_follow')}
						</button>
						<div class="flex gap-2">
							{logLines.length > 0 && (
								<>
									<button
										type="button"
										class={BTN_DEFAULT_CLS}
										onClick={exportContainerLogs}
									>
										{tr('action.export_logs')}
									</button>
									<CopyButton text={logLines.join('\n')} />
								</>
							)}
							<button type="button" class={BTN_DEFAULT_CLS} onClick={() => setLogLines([])}>
								{tr('action.clear')}
							</button>
							<button
								type="button"
								class={BTN_DEFAULT_CLS}
								onClick={() => {
									setLogsTarget(null);
									setLogsFollow(true);
								}}
							>
								{tr('common.close')}
							</button>
						</div>
					</div>
				}
			>
				<pre ref={logsPreRef} class="sight-docker-terminal">
					{logLines.length > 0 ? logLines.join('\n') : tr('logs.empty')}
				</pre>
			</Drawer>

			<Drawer
				open={execTarget != null}
				title={execTarget ? tr('exec.title', { name: execTarget.name }) : ''}
				badge={
					<span class="sight-badge" data-tone={execConnected ? 'success' : undefined}>
						{execConnected
							? tr('exec.connected', { shell: execShell })
							: tr('exec.disconnected')}
					</span>
				}
				onClose={() => setExecTarget(null)}
				footer={
					<div class="flex flex-wrap items-center justify-between gap-2">
						<label class="flex items-center gap-1.5 text-xs text-muted">
							<span>{tr('exec.shell')}</span>
							<select
								class={`${INPUT_CLS} !h-8 !w-auto`}
								value={execShell}
								onChange={e => setExecShell((e.target as HTMLSelectElement).value as ExecShell)}
							>
								<option value="/bin/sh">/bin/sh</option>
								<option value="/bin/bash">/bin/bash</option>
								<option value="/bin/ash">/bin/ash</option>
							</select>
						</label>
						<div class="flex gap-2">
							<button
								type="button"
								disabled={!execConnected}
								class={BTN_DEFAULT_CLS}
								onClick={sendExecInterrupt}
							>
								{tr('action.ctrl_c')}
							</button>
							<button type="button" class={BTN_DEFAULT_CLS} onClick={() => setExecOutput('')}>
								{tr('action.clear')}
							</button>
							<button type="button" class={BTN_DEFAULT_CLS} onClick={() => setExecTarget(null)}>
								{tr('common.close')}
							</button>
						</div>
					</div>
				}
			>
				<pre ref={execPreRef} class="sight-docker-terminal">
					{execOutput}
				</pre>
				<div class="mt-2 flex gap-2">
					<input
						type="text"
						value={execInput}
						onInput={e => setExecInput((e.target as HTMLInputElement).value)}
						onKeyDown={e => {
							if (e.key === 'Enter') {
								e.preventDefault();
								sendExecCommand();
							}
						}}
						placeholder={tr('exec.input_placeholder')}
						class={INPUT_CLS}
					/>
					<button
						type="button"
						disabled={!execConnected}
						class={BTN_PRIMARY_CLS}
						onClick={sendExecCommand}
					>
						{tr('exec.send')}
					</button>
				</div>
			</Drawer>

			<Drawer
				open={showCreateNetwork}
				title={tr('networks.create')}
				dirty={Boolean(netName.trim() || netSubnet.trim() || netGateway.trim())}
				onClose={() => setShowCreateNetwork(false)}
				footer={
					<div class="flex justify-end gap-2">
						<button
							type="button"
							class={BTN_DEFAULT_CLS}
							onClick={() => setShowCreateNetwork(false)}
						>
							{tr('common.close')}
						</button>
						<button
							type="button"
							disabled={busyId === 'create-network' || netName.trim() === ''}
							class={BTN_PRIMARY_CLS}
							onClick={() => void handleCreateNetwork()}
						>
							{tr('networks.create')}
						</button>
					</div>
				}
			>
				<div class="space-y-3">
					<FormField label={tr('networks.name')}>
						<input
							type="text"
							class={INPUT_CLS}
							value={netName}
							onInput={e => setNetName((e.target as HTMLInputElement).value)}
						/>
					</FormField>
					<FormField label={tr('networks.driver')}>
						<select
							class={INPUT_CLS}
							value={netDriver}
							onChange={e => setNetDriver((e.target as HTMLSelectElement).value)}
						>
							<option value="bridge">bridge</option>
							<option value="macvlan">macvlan</option>
							<option value="ipvlan">ipvlan</option>
						</select>
					</FormField>
					<FormField label={tr('networks.subnet')}>
						<input
							type="text"
							class={INPUT_CLS}
							value={netSubnet}
							placeholder="172.28.0.0/16"
							onInput={e => setNetSubnet((e.target as HTMLInputElement).value)}
						/>
					</FormField>
					<FormField label={tr('networks.gateway')}>
						<input
							type="text"
							class={INPUT_CLS}
							value={netGateway}
							placeholder="172.28.0.1"
							onInput={e => setNetGateway((e.target as HTMLInputElement).value)}
						/>
					</FormField>
				</div>
			</Drawer>

			<Drawer
				open={showCreateVolume}
				title={tr('volumes.create')}
				dirty={Boolean(volName.trim())}
				onClose={() => setShowCreateVolume(false)}
				footer={
					<div class="flex justify-end gap-2">
						<button
							type="button"
							class={BTN_DEFAULT_CLS}
							onClick={() => setShowCreateVolume(false)}
						>
							{tr('common.close')}
						</button>
						<button
							type="button"
							disabled={busyId === 'create-volume' || volName.trim() === ''}
							class={BTN_PRIMARY_CLS}
							onClick={() => void handleCreateVolume()}
						>
							{tr('volumes.create')}
						</button>
					</div>
				}
			>
				<div class="space-y-3">
					<FormField label={tr('volumes.name')}>
						<input
							type="text"
							class={INPUT_CLS}
							value={volName}
							onInput={e => setVolName((e.target as HTMLInputElement).value)}
						/>
					</FormField>
					<FormField label={tr('volumes.driver')}>
						<input
							type="text"
							class={INPUT_CLS}
							value={volDriver}
							onInput={e => setVolDriver((e.target as HTMLInputElement).value)}
						/>
					</FormField>
				</div>
			</Drawer>

			<ConfirmModal
				open={confirmRemove != null}
				title={
					confirmRemove?.kind === 'image'
						? tr('images.remove_title')
						: confirmRemove?.kind === 'volume'
							? tr('volumes.remove_title')
							: confirmRemove?.kind === 'network'
								? tr('networks.remove_title')
								: confirmRemove?.kind === 'compose_down'
									? tr('compose.down_title')
									: confirmRemove?.kind === 'compose_file'
										? tr('compose.delete_file_title')
										: tr('containers.remove_title')
				}
				description={
					confirmRemove?.kind === 'image'
						? tr('images.remove_confirm', { tag: confirmRemove.label })
						: confirmRemove?.kind === 'volume'
							? tr('volumes.remove_confirm', { name: confirmRemove.label })
							: confirmRemove?.kind === 'network'
								? tr('networks.remove_confirm', { name: confirmRemove.label })
								: confirmRemove?.kind === 'compose_down'
									? tr('compose.down_confirm', { project: confirmRemove.label })
									: confirmRemove?.kind === 'compose_file'
										? tr('compose.delete_file_confirm', { project: confirmRemove.label })
										: tr('containers.remove_confirm', { name: confirmRemove?.label ?? '' })
				}
				confirmLabel={
					confirmRemove?.kind === 'compose_down' ? tr('action.down') : tr('action.remove')
				}
				busy={busyId != null}
				onCancel={() => setConfirmRemove(null)}
				onConfirm={() => void executeRemove()}
			/>
		</div>
	);
}
