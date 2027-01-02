import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import './page.css';
import {
	BTN_DEFAULT_CLS,
	BTN_PRIMARY_CLS,
	Badge,
	ConfirmModal,
	ErrorBanner,
	PageHeader,
	PageSkeleton,
	StatCard,
	StatusHero,
	Tabs,
	createAppApi,
	createTranslator,
	errorText,
	formatBytes,
	formatNumber,
	pushToast,
	useBusySet,
	useDraftConfig,
	usePageRefresh,
	useQueryTab,
	useRequestSeq,
	type AppMountProps,
	type StreamTaskStatus,
	type TabItem,
} from '@sight/sdk';
import { ContainerDetailDrawer } from './components/ContainerDetailDrawer';
import { CreateContainerDrawer, EMPTY_CREATE_DRAFT } from './components/CreateContainerDrawer';
import { ExecDrawer } from './components/ExecDrawer';
import { LogsDrawer } from './components/LogsDrawer';
import { CreateNetworkDrawer, CreateVolumeDrawer } from './components/ResourceDrawers';
import {
	BoxIcon,
	DiscIcon,
	NetworkIcon,
	PlusIcon,
	StackIcon,
} from './icons';
import {
	detailToCreateDraft,
	detailToEditDraft,
	imageMetaToCreateDraft,
	isValidComposeProject,
	isValidImageInput,
	primaryImageTag,
	validateSettingsDraft,
	type ContainerAction,
	type CreateContainerDraft,
	type DockerComposeFile,
	type DockerComposeStack,
	type DockerContainer,
	type DockerContainerDetail,
	type DockerContainerStats,
	type DockerImage,
	type DockerImageInspect,
	type DockerImageSearchItem,
	type DockerNetwork,
	type DockerSettings,
	type DockerStatus,
	type DockerTab,
	type DockerVolume,
} from './logic';
import { ComposeTab } from './tabs/ComposeTab';
import { ContainersTab } from './tabs/ContainersTab';
import { ImagesTab } from './tabs/ImagesTab';
import { NetworksTab, VolumesTab } from './tabs/ResourceTabs';
import { SettingsTab, type SettingsDraft } from './tabs/SettingsTab';

const api = createAppApi('docker');
const DOCKER_TABS: readonly DockerTab[] = [
	'containers',
	'images',
	'volumes',
	'networks',
	'compose',
	'settings',
];

export default function DockerAppPage({ dict }: AppMountProps) {
	const tr = createTranslator(dict);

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

	const {
		draft: settingsDraft,
		dirty: settingsDirty,
		syncFromServer: syncSettings,
		setDraft: setSettingsDraft,
		resetDraft: resetSettingsDraft,
		markSaved: markSettingsSaved,
	} = useDraftConfig<SettingsDraft>();

	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<unknown>(null);
	const busy = useBusySet();
	const reqSeq = useRequestSeq();

	const [confirmRemove, setConfirmRemove] = useState<
		| { kind: 'container'; id: string; label: string }
		| { kind: 'image'; id: string; label: string }
		| { kind: 'volume'; id: string; label: string }
		| { kind: 'network'; id: string; label: string }
		| { kind: 'compose_down'; id: string; label: string; hasLocalFile: boolean }
		| { kind: 'compose_file'; id: string; label: string }
		| { kind: 'daemon_restart'; id: string; label: string }
		| null
	>(null);
	const [confirmError, setConfirmError] = useState<string | null>(null);

	const [detail, setDetail] = useState<DockerContainerDetail | null>(null);
	const [showCreate, setShowCreate] = useState(false);
	const [editingTarget, setEditingTarget] = useState<{ id: string; name: string } | null>(null);
	const [createPreset, setCreatePreset] = useState<CreateContainerDraft>(EMPTY_CREATE_DRAFT);
	const [showCreateNetwork, setShowCreateNetwork] = useState(false);
	const [showCreateVolume, setShowCreateVolume] = useState(false);
	const [logsTarget, setLogsTarget] = useState<DockerContainer | null>(null);
	const [execTarget, setExecTarget] = useState<DockerContainer | null>(null);

	const [pullStatus, setPullStatus] = useState<StreamTaskStatus>('idle');
	const [pullRef, setPullRef] = useState('');
	const [pullLogs, setPullLogs] = useState<string[]>([]);
	const [pullError, setPullError] = useState<string | null>(null);
	const [marketSearching, setMarketSearching] = useState(false);
	const [marketResults, setMarketResults] = useState<DockerImageSearchItem[] | null>(null);
	const [marketError, setMarketError] = useState<string | null>(null);
	const pullWsRef = useRef<WebSocket | null>(null);
	const pullTerminalRef = useRef(false);

	const [composeStreamStatus, setComposeStreamStatus] = useState<StreamTaskStatus>('idle');
	const [composeStreamLogs, setComposeStreamLogs] = useState<string[]>([]);
	const [composeStreamError, setComposeStreamError] = useState<string | null>(null);
	const composeWsRef = useRef<WebSocket | null>(null);
	const composeTerminalRef = useRef(false);
	const mountedRef = useRef(true);

	const requestConfirmRemove = (next: typeof confirmRemove) => {
		setConfirmError(null);
		setConfirmRemove(next);
	};

	// 按当前激活 Tab 按需拉取数据，消除旧版每次操作触发 8 个 HTTP 瀑布请求的问题
	const loadTabData = useCallback(
		async (targetTab: DockerTab, running: boolean, seq: number, forceSettings = false) => {
			const effectiveTab: DockerTab =
				!running && targetTab !== 'settings' && targetTab !== 'compose' ? 'settings' : targetTab;
			if (effectiveTab === 'settings') {
				const setRes = await api.request<DockerSettings>('/settings');
				if (!reqSeq.isCurrent(seq)) return;
				syncSettings(
					{
						mirrorsText: (setRes.registry_mirrors ?? []).join('\n'),
						dataRoot: setRes.data_root ?? '',
						logMaxSize: setRes.log_max_size ?? '',
						logMaxFile: setRes.log_max_file ?? '',
					},
					forceSettings,
				);
				return;
			}
			if (effectiveTab === 'compose') {
				const tasks: Promise<unknown>[] = [
					api.request<{ files: DockerComposeFile[] }>('/compose/files').then(r => {
						if (reqSeq.isCurrent(seq)) setComposeFiles(r.files ?? []);
					}),
				];
				if (running) {
					tasks.push(
						api.request<{ stacks: DockerComposeStack[] }>('/compose').then(r => {
							if (reqSeq.isCurrent(seq)) setStacks(r.stacks ?? []);
						}),
					);
				} else {
					setStacks([]);
				}
				await Promise.all(tasks);
				return;
			}
			if (!running) {
				setContainers([]);
				setImages([]);
				setVolumes([]);
				setNetworks([]);
				setStacks([]);
				return;
			}
			if (targetTab === 'containers') {
				const [cRes, nRes] = await Promise.all([
					api.request<{ containers: DockerContainer[] }>('/containers'),
					api.request<{ networks: DockerNetwork[] }>('/networks'),
				]);
				if (!reqSeq.isCurrent(seq)) return;
				setContainers(cRes.containers ?? []);
				setNetworks(nRes.networks ?? []);
			} else if (targetTab === 'images') {
				const iRes = await api.request<{ images: DockerImage[] }>('/images');
				if (reqSeq.isCurrent(seq)) setImages(iRes.images ?? []);
			} else if (targetTab === 'volumes') {
				const vRes = await api.request<{ volumes: DockerVolume[] }>('/volumes');
				if (reqSeq.isCurrent(seq)) setVolumes(vRes.volumes ?? []);
			} else if (targetTab === 'networks') {
				const nRes = await api.request<{ networks: DockerNetwork[] }>('/networks');
				if (reqSeq.isCurrent(seq)) setNetworks(nRes.networks ?? []);
			}
		},
		[reqSeq, syncSettings],
	);

	const loadCurrent = useCallback(
		async (forceSettings = false) => {
			const seq = reqSeq.next();
			setLoading(true);
			setError(null);
			try {
				const st = await api.request<DockerStatus>('/status');
				if (!reqSeq.isCurrent(seq)) return;
				setStatus(st);
				await loadTabData(tab, st.running, seq, forceSettings);
			} catch (err) {
				if (!reqSeq.isCurrent(seq)) return;
				setError(err);
			} finally {
				if (reqSeq.isCurrent(seq)) setLoading(false);
			}
		},
		[loadTabData, reqSeq, tab],
	);

	usePageRefresh(() => void loadCurrent(false));

	useEffect(() => {
		void loadCurrent(false);
	}, [loadCurrent]);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			pullWsRef.current?.close();
			composeWsRef.current?.close();
		};
	}, []);

	// 离线时自动引导至可恢复的 settings/compose 标签（仅首次停留在需在线标签时提示，不锁死界面）
	const daemonRunning = Boolean(status?.running);

	const handleContainerAction = (id: string, action: ContainerAction) =>
		busy.runBusy(`container:${id}`, async () => {
			setError(null);
			try {
				await api.request(`/containers/${encodeURIComponent(id)}/${action}`, { method: 'POST' });
				pushToast(tr('action.done'), 'success');
				await loadCurrent(false);
			} catch (err) {
				setError(err);
				pushToast(errorText(err), 'danger');
			}
		});

	const handleInspect = (id: string) =>
		busy.runBusy(`inspect:${id}`, async () => {
			setError(null);
			try {
				const d = await api.request<DockerContainerDetail>(`/containers/${encodeURIComponent(id)}`);
				setDetail(d);
			} catch (err) {
				setError(err);
				pushToast(errorText(err), 'danger');
			}
		});

	const handleEditContainer = (id: string) =>
		busy.runBusy(`edit:${id}`, async () => {
			setError(null);
			try {
				const d = await api.request<DockerContainerDetail>(`/containers/${encodeURIComponent(id)}`);
				setEditingTarget({ id: d.id, name: d.name });
				setCreatePreset(detailToEditDraft(d));
				setShowCreate(true);
			} catch (err) {
				setError(err);
				pushToast(errorText(err), 'danger');
			}
		});

	const fetchContainerStats = useCallback(
		(id: string) =>
			api.request<DockerContainerStats>(`/containers/${encodeURIComponent(id)}/stats`),
		[],
	);

	const handleCreateContainer = async (payload: {
		image: string;
		name: string;
		restart_policy: string;
		network_mode: string;
		privileged: boolean;
		memory_mb?: number;
		cpus?: number;
		devices: string[];
		cmd: string[];
		ports: string[];
		binds: string[];
		env: string[];
	}) => {
		const target = editingTarget;
		await busy.runBusy('create-container', async () => {
			if (target) {
				await api.request(`/containers/${encodeURIComponent(target.id)}`, {
					method: 'PUT',
					body: payload,
				});
			} else {
				await api.request('/containers', { method: 'POST', body: payload });
			}
			setShowCreate(false);
			setEditingTarget(null);
			setCreatePreset(EMPTY_CREATE_DRAFT);
			pushToast(tr(target ? 'edit.done' : 'create.done'), 'success');
			await loadCurrent(false);
		});
	};

	const handlePrune = () =>
		busy.runBusy('prune', async () => {
			setError(null);
			try {
				const res = await api.request<{ reclaimed_bytes: number }>('/prune', { method: 'POST' });
				pushToast(tr('prune.done', { size: formatBytes(res.reclaimed_bytes ?? 0) }), 'success');
				await loadCurrent(false);
			} catch (err) {
				setError(err);
				pushToast(errorText(err), 'danger');
			}
		});

	const handleSearchMarket = async (rawTerm: string) => {
		const term = rawTerm.trim();
		if (!term) return;
		setMarketSearching(true);
		setMarketError(null);
		try {
			const res = await api.request<{ results: DockerImageSearchItem[] }>(
				`/images/search?term=${encodeURIComponent(term)}&limit=25`,
			);
			setMarketResults(res.results ?? []);
		} catch (err) {
			const msg = errorText(err);
			setMarketError(msg);
			pushToast(msg, 'danger');
		} finally {
			setMarketSearching(false);
		}
	};

	const startPullImage = (rawRef: string) => {
		const imageRef = rawRef.trim();
		if (!isValidImageInput(imageRef)) {
			const msg = tr('images.pull_invalid');
			setMarketError(msg);
			pushToast(msg, 'danger');
			return;
		}
		setMarketError(null);
		pullWsRef.current?.close();
		pullTerminalRef.current = false;
		setPullStatus('running');
		setPullRef(imageRef);
		setPullError(null);
		setPullLogs([]);

		const ws = new WebSocket(api.wsUrl(`/images/pull?image=${encodeURIComponent(imageRef)}`));
		pullWsRef.current = ws;

		ws.onmessage = ev => {
			if (pullWsRef.current !== ws || typeof ev.data !== 'string') return;
			try {
				const frame = JSON.parse(ev.data) as { type?: string; line?: string; message?: string };
				if (frame.type === 'log' && typeof frame.line === 'string') {
					setPullLogs(prev => [...prev.slice(-199), frame.line!]);
				} else if (frame.type === 'done') {
					pullTerminalRef.current = true;
					setPullStatus('done');
					pushToast(tr('images.pull_done'), 'success');
					void loadCurrent(false);
				} else if (frame.type === 'error' && typeof frame.message === 'string') {
					pullTerminalRef.current = true;
					setPullStatus('error');
					setPullError(frame.message);
					setPullLogs(prev => [...prev, `[error] ${frame.message}`]);
					pushToast(frame.message, 'danger');
				}
			} catch {
				// 忽略非法帧
			}
		};
		ws.onerror = () => {
			if (pullWsRef.current !== ws) return;
			if (!pullTerminalRef.current) {
				pullTerminalRef.current = true;
				setPullStatus('error');
				setPullError(tr('images.pull_failed'));
			}
		};
		ws.onclose = () => {
			if (pullWsRef.current !== ws) return;
			pullWsRef.current = null;
			if (!pullTerminalRef.current) {
				setPullStatus('error');
				setPullError(tr('images.pull_failed'));
			}
		};
	};

	const startComposeStream = (project: string, action: 'deploy' | 'down') => {
		composeWsRef.current?.close();
		composeTerminalRef.current = false;
		setComposeStreamStatus('running');
		setComposeStreamError(null);
		setComposeStreamLogs([]);

		const ws = new WebSocket(
			api.wsUrl(`/compose/${encodeURIComponent(project)}/${action}/stream`),
		);
		composeWsRef.current = ws;

		ws.onmessage = ev => {
			if (composeWsRef.current !== ws || typeof ev.data !== 'string') return;
			try {
				const frame = JSON.parse(ev.data) as { type?: string; line?: string; message?: string };
				if (frame.type === 'log' && typeof frame.line === 'string') {
					setComposeStreamLogs(prev => [...prev.slice(-299), frame.line!]);
				} else if (frame.type === 'done') {
					composeTerminalRef.current = true;
					setComposeStreamStatus('done');
					pushToast(tr('compose.stream_done'), 'success');
					void loadCurrent(false);
				} else if (frame.type === 'error' && typeof frame.message === 'string') {
					composeTerminalRef.current = true;
					setComposeStreamStatus('error');
					setComposeStreamError(frame.message);
					setComposeStreamLogs(prev => [...prev, `[error] ${frame.message}`]);
					pushToast(frame.message, 'danger');
				}
			} catch {
				// 忽略非法帧
			}
		};
		ws.onerror = () => {
			if (composeWsRef.current !== ws) return;
			if (!composeTerminalRef.current) {
				composeTerminalRef.current = true;
				setComposeStreamStatus('error');
				setComposeStreamError(tr('compose.stream_failed'));
			}
		};
		ws.onclose = () => {
			if (composeWsRef.current !== ws) return;
			composeWsRef.current = null;
			if (!composeTerminalRef.current) {
				setComposeStreamStatus('error');
				setComposeStreamError(tr('compose.stream_failed'));
			}
		};
	};

	const handleComposeAction = (project: string, action: ContainerAction) =>
		busy.runBusy(`compose:${project}`, async () => {
			setError(null);
			try {
				await api.request(`/compose/${encodeURIComponent(project)}/${action}`, {
					method: 'POST',
				});
				pushToast(tr('action.done'), 'success');
				await loadCurrent(false);
			} catch (err) {
				setError(err);
				pushToast(errorText(err), 'danger');
			}
		});

	const handleSaveCompose = (deployAfter: boolean) =>
		busy.runBusy('compose:save', async () => {
			const project = composeName.trim();
			if (!isValidComposeProject(project)) {
				setError(new Error(tr('error.invalid_compose_name')));
				return;
			}
			if (!composeYaml.trim()) return;
			setError(null);
			try {
				await api.request('/compose/files', {
					method: 'POST',
					body: { project, content: composeYaml },
				});
				pushToast(tr('compose.saved'), 'success');
				await loadCurrent(false);
				if (deployAfter) {
					startComposeStream(project, 'deploy');
				}
			} catch (err) {
				setError(err);
				pushToast(errorText(err), 'danger');
			}
		});

	const handleRunImage = (tag: string) =>
		busy.runBusy('run-image', async () => {
			let meta: DockerImageInspect | null = null;
			try {
				meta = await api.request<DockerImageInspect>(
					`/images/inspect?image=${encodeURIComponent(tag)}`,
				);
			} catch {
				// 拉取标签或元信息不可用时回退普通空表单，不阻断创建流程
			}
			setEditingTarget(null);
			setCreatePreset(imageMetaToCreateDraft(tag, meta));
			setShowCreate(true);
		});

	const handleSaveSettings = async (): Promise<boolean> => {
		let saved = false;
		await busy.runBusy('settings', async () => {
			const cur = settingsDraft ?? { mirrorsText: '', dataRoot: '', logMaxSize: '', logMaxFile: '' };
			const err = validateSettingsDraft(cur.mirrorsText, cur.dataRoot, cur.logMaxSize, cur.logMaxFile);
			if (err) {
				const msg = err.invalid ? tr(err.key, { url: err.invalid }) : tr(err.key);
				setError(new Error(msg));
				return;
			}
			const mirrors = cur.mirrorsText
				.split('\n')
				.map(s => s.trim())
				.filter(Boolean);
			const logMaxSize = cur.logMaxSize.trim().toLowerCase();
			const logMaxFile = cur.logMaxFile.trim();
			setError(null);
			try {
				await api.request('/settings', {
					method: 'PUT',
					body: {
						registry_mirrors: mirrors,
						data_root: cur.dataRoot.trim(),
						log_max_size: logMaxSize,
						log_max_file: logMaxFile,
					},
				});
				markSettingsSaved({
					mirrorsText: mirrors.join('\n'),
					dataRoot: cur.dataRoot.trim(),
					logMaxSize,
					logMaxFile,
				});
				pushToast(tr('settings.saved'), 'success');
				saved = true;
			} catch (err) {
				setError(err);
				pushToast(errorText(err), 'danger');
			}
		});
		return saved;
	};

	const handleSaveAndRestartDaemon = async () => {
		const ok = await handleSaveSettings();
		if (ok) {
			requestDaemonAction('restart');
		}
	};

	const runDaemonAction = (action: 'start' | 'restart') =>
		busy.runBusy('daemon', async () => {
			setError(null);
			try {
				const res = await api.request<{ ok: boolean; pending?: boolean; running?: boolean }>(
					`/daemon/${action}`,
					{ method: 'POST' },
				);
				if (res.pending || !res.running) {
					pushToast(
						tr(action === 'restart' ? 'daemon.restarting' : 'daemon.starting'),
						'info',
					);
					for (let i = 0; i < 10 && mountedRef.current; i += 1) {
						await new Promise(resolve => setTimeout(resolve, 1500));
						if (!mountedRef.current) return;
						try {
							const st = await api.request<DockerStatus>('/status');
							if (st.running) {
								if (mountedRef.current) {
									pushToast(
										tr(action === 'restart' ? 'daemon.restarted' : 'daemon.started'),
										'success',
									);
									await loadCurrent(false);
								}
								return;
							}
						} catch {
							// 重启窗口内短暂不可达，继续轮询
						}
					}
					if (mountedRef.current) {
						await loadCurrent(false);
					}
					return;
				}
				pushToast(
					tr(action === 'restart' ? 'daemon.restarted' : 'daemon.started'),
					'success',
				);
				await loadCurrent(false);
			} catch (err) {
				setError(err);
				pushToast(errorText(err), 'danger');
			}
		});

	const requestDaemonAction = (action: 'start' | 'restart') => {
		if (action === 'restart') {
			requestConfirmRemove({ kind: 'daemon_restart', id: 'dockerd', label: 'dockerd' });
			return;
		}
		void runDaemonAction('start');
	};

	const handleCreateNetwork = async (payload: {
		name: string;
		driver: string;
		subnet: string;
		gateway: string;
	}) => {
		await busy.runBusy('create-network', async () => {
			await api.request('/networks', {
				method: 'POST',
				body: {
					name: payload.name.trim(),
					driver: payload.driver.trim() || 'bridge',
					subnet: payload.subnet.trim(),
					gateway: payload.gateway.trim(),
				},
			});
			pushToast(tr('networks.created'), 'success');
			await loadCurrent(false);
		});
	};

	const handleCreateVolume = async (payload: { name: string; driver: string }) => {
		await busy.runBusy('create-volume', async () => {
			await api.request('/volumes', {
				method: 'POST',
				body: {
					name: payload.name.trim(),
					driver: payload.driver.trim() || 'local',
				},
			});
			pushToast(tr('volumes.created'), 'success');
			await loadCurrent(false);
		});
	};

	const executeRemove = () =>
		busy.runBusy('remove', async () => {
			if (!confirmRemove) return;
			setConfirmError(null);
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
					const proj = confirmRemove.id;
					const hasFile = confirmRemove.hasLocalFile;
					setConfirmRemove(null);
					if (hasFile) {
						startComposeStream(proj, 'down');
						return;
					}
					await api.request(`/compose/${encodeURIComponent(proj)}/down`, { method: 'POST' });
				} else if (confirmRemove.kind === 'compose_file') {
					await api.request(`/compose/files/${encodeURIComponent(confirmRemove.id)}`, {
						method: 'DELETE',
					});
					if (composeName === confirmRemove.id) {
						setComposeName('');
						setComposeYaml('');
					}
				} else if (confirmRemove.kind === 'daemon_restart') {
					setConfirmRemove(null);
					await runDaemonAction('restart');
					return;
				}
				setConfirmRemove(null);
				pushToast(tr('action.done'), 'success');
				await loadCurrent(false);
			} catch (err) {
				const msg = errorText(err);
				setConfirmError(msg);
				pushToast(msg, 'danger');
			}
		});

	const visibleTabs: TabItem[] = daemonRunning
		? [
				{ id: 'containers', label: tr('tab.containers'), count: status?.containers_total },
				{ id: 'images', label: tr('tab.images'), count: status?.images_total },
				{
					id: 'volumes',
					label: tr('tab.volumes'),
					count: volumes.length > 0 ? volumes.length : undefined,
				},
				{ id: 'networks', label: tr('tab.networks'), count: status?.networks_total },
				{ id: 'compose', label: tr('tab.compose'), count: status?.compose_total },
				{ id: 'settings', label: tr('tab.settings') },
			]
		: [
				{ id: 'settings', label: tr('tab.settings') },
				{ id: 'compose', label: tr('tab.compose') },
			];

	const activeTab: DockerTab =
		!daemonRunning && tab !== 'settings' && tab !== 'compose' ? 'settings' : tab;

	return (
		<div class="space-y-4">
			<PageHeader
				title={tr('title')}
				description={tr('subtitle')}
				badge={
					status?.running && (
						<Badge tone="info">
							{tr('daemon.running', { version: status.version ?? '—' })}
						</Badge>
					)
				}
				actions={
					daemonRunning ? (
						<div class="flex flex-wrap gap-2">
							<button
								type="button"
								class={BTN_PRIMARY_CLS}
								onClick={() => {
									setEditingTarget(null);
									setCreatePreset(EMPTY_CREATE_DRAFT);
									setShowCreate(true);
								}}
							>
								<PlusIcon />
								{tr('action.create')}
							</button>
							<button
								type="button"
								class={BTN_DEFAULT_CLS}
								disabled={busy.isBusy('prune')}
								onClick={() => void handlePrune()}
							>
								{tr('action.prune')}
							</button>
						</div>
					) : undefined
				}
			/>

			{error != null && (
				<ErrorBanner
					error={error}
					onRetry={() => void loadCurrent(false)}
					onDismiss={() => setError(null)}
				/>
			)}

			{loading && !status && <PageSkeleton cards={4} />}

			{status && !status.running && (
				<StatusHero
					tone="warning"
					icon={<BoxIcon />}
					title={tr('daemon.offline_title')}
					subtitle={status.reason || tr('daemon.offline')}
					actions={
						<button
							type="button"
							class={BTN_PRIMARY_CLS}
							disabled={busy.isBusy('daemon')}
							onClick={() => requestDaemonAction('start')}
						>
							{tr('action.start_daemon')}
						</button>
					}
				/>
			)}

			{status && status.running && (
				<div class="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
					<StatCard
						size="compact"
						label={tr('summary.containers')}
						value={`${formatNumber(status.containers_running)} / ${formatNumber(status.containers_total)}`}
						sub={
							<span class="truncate">
								{status.containers_total === 0
									? tr('summary.containers_empty')
									: status.containers_running === status.containers_total
										? tr('summary.containers_all_running')
										: tr('summary.containers_stopped', {
												count: Math.max(0, status.containers_total - status.containers_running),
											})}
							</span>
						}
						icon={<BoxIcon />}
						onClick={() => setTab('containers')}
						active={activeTab === 'containers'}
					/>
					<StatCard
						size="compact"
						label={tr('summary.images')}
						value={formatNumber(status.images_total)}
						unit={tr('summary.unit_items')}
						icon={<DiscIcon />}
						onClick={() => setTab('images')}
						active={activeTab === 'images'}
					/>
					<StatCard
						size="compact"
						label={tr('summary.networks')}
						value={formatNumber(status.networks_total)}
						unit={tr('summary.unit_items')}
						icon={<NetworkIcon />}
						onClick={() => setTab('networks')}
						active={activeTab === 'networks'}
					/>
					<StatCard
						size="compact"
						label={tr('summary.compose')}
						value={formatNumber(status.compose_total)}
						unit={tr('summary.unit_items')}
						icon={<StackIcon />}
						onClick={() => setTab('compose')}
						active={activeTab === 'compose'}
					/>
				</div>
			)}

			{/* 引擎离线时依然开放 Settings 与本地 Compose 文件编辑，防止误配 daemon.json 导致死锁 */}
			{status && (
				<>
					<Tabs
						items={visibleTabs}
						active={activeTab}
						onChange={next => setTab(next as DockerTab)}
					/>

					{activeTab === 'containers' && daemonRunning && (
						<ContainersTab
							tr={tr}
							containers={containers}
							isBusy={busy.isBusy}
							onCreate={() => {
								setEditingTarget(null);
								setCreatePreset(EMPTY_CREATE_DRAFT);
								setShowCreate(true);
							}}
							onAction={(id, act) => void handleContainerAction(id, act)}
							onInspect={id => void handleInspect(id)}
							onEdit={id => void handleEditContainer(id)}
							onLogs={setLogsTarget}
							onExec={setExecTarget}
							onRemove={c => requestConfirmRemove({ kind: 'container', id: c.id, label: c.name })}
						/>
					)}

					{activeTab === 'images' && daemonRunning && (
						<ImagesTab
							tr={tr}
							images={images}
							pullStatus={pullStatus}
							pullRef={pullRef}
							pullLogs={pullLogs}
							pullError={pullError}
							marketSearching={marketSearching}
							marketResults={marketResults}
							marketError={marketError}
							isBusy={busy.isBusy}
							onSearchMarket={term => void handleSearchMarket(term)}
							onClearMarketError={() => setMarketError(null)}
							onPullImage={startPullImage}
							onClearPull={() => {
								setPullStatus('idle');
								setPullError(null);
								setPullLogs([]);
							}}
							onRunImage={tag => void handleRunImage(tag)}
							onRemoveImage={img =>
								requestConfirmRemove({ kind: 'image', id: img.id, label: primaryImageTag(img) })
							}
						/>
					)}

					{activeTab === 'volumes' && daemonRunning && (
						<VolumesTab
							tr={tr}
							volumes={volumes}
							isBusy={busy.isBusy}
							onCreate={() => setShowCreateVolume(true)}
							onRemove={vol =>
								requestConfirmRemove({ kind: 'volume', id: vol.name, label: vol.name })
							}
						/>
					)}

					{activeTab === 'networks' && daemonRunning && (
						<NetworksTab
							tr={tr}
							networks={networks}
							isBusy={busy.isBusy}
							onCreate={() => setShowCreateNetwork(true)}
							onRemove={net =>
								requestConfirmRemove({ kind: 'network', id: net.id, label: net.name })
							}
						/>
					)}

					{activeTab === 'compose' && (
						<ComposeTab
							tr={tr}
							daemonRunning={daemonRunning}
							composeAvailable={Boolean(status.compose_available)}
							stacks={stacks}
							files={composeFiles}
							composeName={composeName}
							composeYaml={composeYaml}
							streamStatus={composeStreamStatus}
							streamLogs={composeStreamLogs}
							streamError={composeStreamError}
							busy={busy.isBusy('compose:save')}
							isBusy={busy.isBusy}
							onChangeName={setComposeName}
							onChangeYaml={setComposeYaml}
							onClearStream={() => {
								setComposeStreamStatus('idle');
								setComposeStreamError(null);
								setComposeStreamLogs([]);
							}}
							onStackAction={(proj, act) => void handleComposeAction(proj, act)}
							onStackDown={(proj, hasLocalFile) =>
								requestConfirmRemove({ kind: 'compose_down', id: proj, label: proj, hasLocalFile })
							}
							onSaveFile={deploy => void handleSaveCompose(deploy)}
							onDeleteFile={proj =>
								requestConfirmRemove({ kind: 'compose_file', id: proj, label: proj })
							}
						/>
					)}

					{activeTab === 'settings' && (
						<SettingsTab
							tr={tr}
							draft={settingsDraft ?? { mirrorsText: '', dataRoot: '', logMaxSize: '', logMaxFile: '' }}
							dirty={settingsDirty}
							busy={busy.isBusy('settings')}
							daemonRunning={daemonRunning}
							daemonBusy={busy.isBusy('daemon')}
							onChange={setSettingsDraft}
							onDiscard={resetSettingsDraft}
							onSave={() => void handleSaveSettings()}
							onSaveAndRestart={() => void handleSaveAndRestartDaemon()}
							onDaemonAction={requestDaemonAction}
						/>
					)}
				</>
			)}

			<CreateContainerDrawer
				tr={tr}
				open={showCreate}
				editingName={editingTarget?.name ?? null}
				initialDraft={createPreset}
				networks={networks}
				busy={busy.isBusy('create-container')}
				onClose={() => {
					setShowCreate(false);
					setEditingTarget(null);
				}}
				onSubmit={handleCreateContainer}
			/>

			<ContainerDetailDrawer
				tr={tr}
				detail={detail}
				fetchStats={fetchContainerStats}
				onClose={() => setDetail(null)}
				onEdit={d => {
					setDetail(null);
					setEditingTarget({ id: d.id, name: d.name });
					setCreatePreset(detailToEditDraft(d));
					setShowCreate(true);
				}}
				onClone={d => {
					setDetail(null);
					setEditingTarget(null);
					setCreatePreset(detailToCreateDraft(d));
					setShowCreate(true);
				}}
			/>

			<LogsDrawer tr={tr} target={logsTarget} wsUrl={api.wsUrl} onClose={() => setLogsTarget(null)} />

			<ExecDrawer tr={tr} target={execTarget} wsUrl={api.wsUrl} onClose={() => setExecTarget(null)} />

			<CreateNetworkDrawer
				tr={tr}
				open={showCreateNetwork}
				busy={busy.isBusy('create-network')}
				onClose={() => setShowCreateNetwork(false)}
				onSubmit={handleCreateNetwork}
			/>

			<CreateVolumeDrawer
				tr={tr}
				open={showCreateVolume}
				busy={busy.isBusy('create-volume')}
				onClose={() => setShowCreateVolume(false)}
				onSubmit={handleCreateVolume}
			/>

			<ConfirmModal
				open={confirmRemove != null}
				tone={confirmRemove?.kind === 'daemon_restart' ? 'warning' : 'danger'}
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
										: confirmRemove?.kind === 'daemon_restart'
											? tr('daemon.restart_title')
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
										: confirmRemove?.kind === 'daemon_restart'
											? tr('daemon.restart_confirm')
											: tr('containers.remove_confirm', { name: confirmRemove?.label ?? '' })
				}
				confirmLabel={
					confirmRemove?.kind === 'compose_down'
						? tr('action.down')
						: confirmRemove?.kind === 'daemon_restart'
							? tr('action.restart_daemon')
							: tr('action.remove')
				}
				busy={busy.isBusy('remove')}
				error={confirmError}
				onCancel={() => {
					setConfirmError(null);
					setConfirmRemove(null);
				}}
				onConfirm={() => void executeRemove()}
			/>
		</div>
	);
}
