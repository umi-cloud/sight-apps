import { useEffect, useRef, useState } from 'preact/hooks';
import {
	BTN_DANGER_GHOST_CLS,
	BTN_DEFAULT_CLS,
	BTN_DEFAULT_SM_CLS,
	BTN_PRIMARY_CLS,
	BTN_PRIMARY_SM_CLS,
	Callout,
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
	type DockerImage,
	type DockerNetwork,
	type DockerSettings,
	type DockerStatus,
	type DockerTab,
	type ExecShell,
} from './logic';

const api = createAppApi('docker');
const DOCKER_TABS: readonly DockerTab[] = ['containers', 'images', 'networks', 'compose', 'settings'];
const CONTAINER_STATE_KEYS: Record<string, string> = {
	running: 'state.running',
	exited: 'state.exited',
	paused: 'state.paused',
	restarting: 'state.restarting',
	created: 'state.created',
	dead: 'state.dead',
};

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
	const [networks, setNetworks] = useState<DockerNetwork[]>([]);
	const [stacks, setStacks] = useState<DockerComposeStack[]>([]);
	const [composeFiles, setComposeFiles] = useState<DockerComposeFile[]>([]);
	const [composeName, setComposeName] = useState('');
	const [composeYaml, setComposeYaml] = useState('');
	const [mirrorsText, setMirrorsText] = useState('');
	const [dataRoot, setDataRoot] = useState('');
	const [search, setSearch] = useState('');
	const [imageSearch, setImageSearch] = useState('');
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
		{ kind: 'container'; id: string; label: string } | { kind: 'image'; id: string; label: string } | null
	>(null);

	// 容器详情与新建容器表单
	const [detail, setDetail] = useState<DockerContainerDetail | null>(null);
	const [showCreate, setShowCreate] = useState(false);
	const [createImage, setCreateImage] = useState('');
	const [createName, setCreateName] = useState('');
	const [createRestart, setCreateRestart] = useState('unless-stopped');
	const [createPorts, setCreatePorts] = useState('');
	const [createBinds, setCreateBinds] = useState('');
	const [createEnv, setCreateEnv] = useState('');

	// 镜像拉取流
	const [pullRef, setPullRef] = useState('');
	const [pulling, setPulling] = useState(false);
	const [pullLogs, setPullLogs] = useState<string[]>([]);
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
				const [cRes, iRes, nRes, sRes, fRes, setRes] = await Promise.all([
					api.request<{ containers: DockerContainer[] }>('/containers'),
					api.request<{ images: DockerImage[] }>('/images'),
					api.request<{ networks: DockerNetwork[] }>('/networks'),
					api.request<{ stacks: DockerComposeStack[] }>('/compose'),
					api.request<{ files: DockerComposeFile[] }>('/compose/files'),
					api.request<DockerSettings>('/settings'),
				]);
				if (!reqSeq.isCurrent(seq)) return;
				setContainers(cRes.containers ?? []);
				setImages(iRes.images ?? []);
				setNetworks(nRes.networks ?? []);
				setStacks(sRes.stacks ?? []);
				setComposeFiles(fRes.files ?? []);
				setMirrorsText((setRes.registry_mirrors ?? []).join('\n'));
				setDataRoot(setRes.data_root ?? '');
			} else {
				setContainers([]);
				setImages([]);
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

	const inspectContainer = async (id: string) => {
		setBusyId(id);
		setError(null);
		try {
			const res = await api.request<DockerContainerDetail>(`/containers/${encodeURIComponent(id)}`);
			setDetail(res);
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
			await api.request('/containers', {
				method: 'POST',
				body: {
					image,
					name: createName.trim(),
					restart_policy: createRestart,
					ports: splitLines(createPorts),
					binds: splitLines(createBinds),
					env: splitLines(createEnv),
				},
			});
			setShowCreate(false);
			setCreateImage('');
			setCreateName('');
			setCreatePorts('');
			setCreateBinds('');
			setCreateEnv('');
			await loadAll();
		} catch (err) {
			setError(err);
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

	const startPullImage = () => {
		const image = pullRef.trim();
		if (!isValidImageInput(image)) {
			setError(new Error(tr('images.pull_invalid')));
			return;
		}
		pullWsRef.current?.close();
		setPulling(true);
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
					setPullRef('');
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
			} else {
				await api.request(`/images/${encodeURIComponent(confirmRemove.id)}?force=true`, {
					method: 'DELETE',
				});
			}
			setConfirmRemove(null);
			await loadAll();
		} catch (err) {
			setError(err);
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

	const imageQuery = imageSearch.trim().toLowerCase();
	const sortedImages = images
		.filter(img => {
			if (!imageQuery) return true;
			const tag = primaryImageTag(img).toLowerCase();
			return tag.includes(imageQuery) || img.short_id.toLowerCase().includes(imageQuery);
		})
		.sort((a, b) => {
			const mult = imageSort.dir === 'asc' ? 1 : -1;
			if (imageSort.key === 'size') return (a.size_bytes - b.size_bytes) * mult;
			return sortCollator.compare(primaryImageTag(a), primaryImageTag(b)) * mult;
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
						<span class="sight-docker-pill">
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
							{tr('action.refresh')}
						</button>
					</div>
				}
			/>

			{error != null && <ErrorBanner error={error} onRetry={() => void loadAll()} />}

			{loading && !status && <PageSkeleton cards={4} />}

			{status && !status.running && (
				<Callout tone="warning">{tr('daemon.offline')}</Callout>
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
							{ id: 'networks', label: tr('tab.networks') },
							{ id: 'compose', label: tr('tab.compose') },
							{ id: 'settings', label: tr('tab.settings') },
						]}
						active={tab}
						onChange={next => setTab(next as DockerTab)}
					/>

					{tab === 'containers' && (
						<SectionCard title={tr('tab.containers')} flush>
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
								<div class="overflow-x-auto">
									<table class="w-full text-left text-xs">
										<thead class="border-b border-border-subtle text-muted">
											<tr>
												<SortableTh
													col="name"
													sort={containerSort}
													onSort={col => setContainerSort(prev => toggleSort(prev, col))}
													class="px-4 py-2.5 font-medium"
												>
													{tr('containers.name')}
												</SortableTh>
												<SortableTh
													col="image"
													sort={containerSort}
													onSort={col => setContainerSort(prev => toggleSort(prev, col))}
													class="px-4 py-2.5 font-medium"
												>
													{tr('containers.image')}
												</SortableTh>
												<SortableTh
													col="state"
													sort={containerSort}
													onSort={col => setContainerSort(prev => toggleSort(prev, col))}
													class="px-4 py-2.5 font-medium"
												>
													{tr('containers.state')}
												</SortableTh>
												<th class="px-4 py-2.5 font-medium">{tr('containers.ports')}</th>
												<th class="px-4 py-2.5 text-right font-medium">{tr('containers.actions')}</th>
											</tr>
										</thead>
										<tbody class="divide-y divide-border-subtle">
											{visibleContainers.map(c => {
												const up = isRunningState(c.state);
												const disabled = busyId === c.id;
												const portsText = c.ports.join(', ');
												const stateKey = CONTAINER_STATE_KEYS[c.state.toLowerCase()];
												const stateLabel = stateKey ? tr(stateKey) : c.state;
												return (
													<tr key={c.id} class="sight-docker-row">
														<td class="max-w-48 px-4 py-2.5 font-medium text-heading">
															<div class="truncate" title={c.name}>
																{c.name}
															</div>
															<div class="font-mono text-[11px] text-muted">{c.short_id}</div>
														</td>
														<td class="max-w-52 px-4 py-2.5 font-mono text-text">
															<div class="truncate" title={c.image}>
																{c.image}
															</div>
														</td>
														<td class="px-4 py-2.5">
															<span
																class={`sight-docker-badge ${
																	up ? 'sight-docker-badge-ok' : 'sight-docker-badge-muted'
																}`}
															>
																<span
																	class={`sight-docker-dot ${
																		up ? 'sight-docker-dot-ok' : 'sight-docker-dot-muted'
																	}`}
																/>
																{stateLabel}
															</span>
															<div class="mt-0.5 text-[11px] text-muted">{c.status}</div>
														</td>
														<td class="max-w-44 px-4 py-2.5 font-mono text-[11px] text-muted">
															<div class="truncate" title={portsText || undefined}>
																{portsText || '—'}
															</div>
														</td>
														<td class="px-4 py-2.5 text-right">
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
						<SectionCard
							title={tr('tab.images')}
							actions={
								<div class="flex items-center gap-2">
									<input
										type="text"
										value={pullRef}
										onInput={e => setPullRef((e.target as HTMLInputElement).value)}
										placeholder={tr('images.pull_placeholder')}
										class={`${INPUT_CLS} max-w-xs`}
									/>
									<button
										type="button"
										disabled={pulling || pullRef.trim() === ''}
										class={BTN_PRIMARY_CLS}
										onClick={startPullImage}
									>
										{tr('action.pull')}
									</button>
								</div>
							}
							flush
						>
							{pullLogs.length > 0 && (
								<div class="p-4 pb-0">
									<div class="sight-docker-log-wrap">
										<div class="sight-docker-log-bar">
											<span class="text-xs font-medium text-heading">{tr('action.pull')}</span>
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
											{pullLogs.join('\n')}
										</pre>
									</div>
								</div>
							)}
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
								<div class="overflow-x-auto">
									<table class="w-full text-left text-xs">
										<thead class="border-b border-border-subtle text-muted">
											<tr>
												<SortableTh
													col="tag"
													sort={imageSort}
													onSort={col => setImageSort(prev => toggleSort(prev, col))}
													class="px-4 py-2.5 font-medium"
												>
													{tr('images.tag')}
												</SortableTh>
												<th class="px-4 py-2.5 font-medium">{tr('images.id')}</th>
												<SortableTh
													col="size"
													sort={imageSort}
													onSort={col => setImageSort(prev => toggleSort(prev, col))}
													align="right"
													class="px-4 py-2.5 font-medium"
												>
													{tr('images.size')}
												</SortableTh>
												<th class="px-4 py-2.5 text-right font-medium">{tr('containers.actions')}</th>
											</tr>
										</thead>
										<tbody class="divide-y divide-border-subtle">
											{sortedImages.map(img => {
												const tag = primaryImageTag(img);
												return (
													<tr key={img.id} class="sight-docker-row">
														<td class="max-w-72 px-4 py-2.5 font-mono text-heading">
															<div class="truncate" title={tag}>
																{tag}
															</div>
														</td>
														<td class="px-4 py-2.5 font-mono text-muted">{img.short_id}</td>
														<td class="px-4 py-2.5 text-right tabular-nums text-text">
															{formatBytes(img.size_bytes)}
														</td>
														<td class="px-4 py-2.5 text-right">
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

					{tab === 'networks' && (
						<SectionCard title={tr('tab.networks')} flush>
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
								<div class="overflow-x-auto">
									<table class="w-full text-left text-xs">
										<thead class="border-b border-border-subtle text-muted">
											<tr>
												<th class="px-4 py-2.5 font-medium">{tr('networks.name')}</th>
												<th class="px-4 py-2.5 font-medium">{tr('networks.driver')}</th>
												<th class="px-4 py-2.5 font-medium">{tr('networks.scope')}</th>
												<th class="px-4 py-2.5 text-right font-medium">{tr('networks.containers')}</th>
											</tr>
										</thead>
										<tbody class="divide-y divide-border-subtle">
											{visibleNetworks.map(net => (
												<tr key={net.id} class="sight-docker-row">
													<td class="px-4 py-2.5 font-medium text-heading">{net.name}</td>
													<td class="px-4 py-2.5 font-mono text-text">{net.driver}</td>
													<td class="px-4 py-2.5 text-muted">{net.scope}</td>
													<td class="px-4 py-2.5 text-right tabular-nums text-text">
														{formatNumber(net.containers_count)}
													</td>
												</tr>
											))}
										</tbody>
									</table>
								</div>
							)}
						</SectionCard>
					)}

					{tab === 'compose' && (
						<div class="space-y-4">
							<SectionCard title={tr('tab.compose')} flush>
								{stacks.length === 0 ? (
									<EmptyState message={tr('compose.empty')} />
								) : (
									<div class="overflow-x-auto">
										<table class="w-full text-left text-xs">
											<thead class="border-b border-border-subtle text-muted">
												<tr>
													<th class="px-4 py-2.5">{tr('compose.project')}</th>
													<th class="px-4 py-2.5">{tr('containers.state')}</th>
													<th class="px-4 py-2.5">{tr('compose.services')}</th>
													<th class="px-4 py-2.5">{tr('compose.workdir')}</th>
													<th class="px-4 py-2.5 text-right">{tr('containers.actions')}</th>
												</tr>
											</thead>
											<tbody class="divide-y divide-border-subtle">
												{stacks.map(st => {
													const disabled = busyId === `compose:${st.project}`;
													return (
														<tr key={st.project} class="sight-docker-row">
															<td class="px-4 py-2.5 font-semibold text-heading">{st.project}</td>
															<td class="px-4 py-2.5 tabular-nums text-text">
																{tr('compose.running', { running: st.running, total: st.total })}
															</td>
															<td class="px-4 py-2.5 font-mono text-text">
																{st.services.join(', ') || '—'}
															</td>
															<td class="max-w-52 px-4 py-2.5 font-mono text-muted">
																<div class="truncate" title={st.working_dir ?? undefined}>
																	{st.working_dir ?? '—'}
																</div>
															</td>
															<td class="px-4 py-2.5 text-right">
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
											<button
												key={f.project}
												type="button"
												class={BTN_DEFAULT_CLS}
												onClick={() => {
													setComposeName(f.project);
													setComposeYaml(f.content);
												}}
											>
												{f.project}
											</button>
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
				onClose={() => setDetail(null)}
				footer={
					<button type="button" class={BTN_DEFAULT_CLS} onClick={() => setDetail(null)}>
						{tr('common.close')}
					</button>
				}
			>
				{detail && (
					<div class="space-y-4 text-xs">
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
					<span class="sight-docker-pill tabular-nums">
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
							{logLines.length > 0 && <CopyButton text={logLines.join('\n')} />}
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
					<span
						class={`sight-docker-badge ${
							execConnected ? 'sight-docker-badge-ok' : 'sight-docker-badge-muted'
						}`}
					>
						<span
							class={`sight-docker-dot ${
								execConnected ? 'sight-docker-dot-ok' : 'sight-docker-dot-muted'
							}`}
						/>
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

			<ConfirmModal
				open={confirmRemove != null}
				title={
					confirmRemove?.kind === 'image'
						? tr('images.remove_title')
						: tr('containers.remove_title')
				}
				description={
					confirmRemove?.kind === 'image'
						? tr('images.remove_confirm', { tag: confirmRemove.label })
						: tr('containers.remove_confirm', { name: confirmRemove?.label ?? '' })
				}
				confirmLabel={tr('action.remove')}
				busy={busyId != null}
				onCancel={() => setConfirmRemove(null)}
				onConfirm={() => void executeRemove()}
			/>
		</div>
	);
}
