import { useEffect, useRef, useState } from 'preact/hooks';
import {
	BTN_DANGER_GHOST_CLS,
	BTN_DEFAULT_CLS,
	BTN_DEFAULT_SM_CLS,
	BTN_PRIMARY_CLS,
	BTN_PRIMARY_SM_CLS,
	ConfirmModal,
	CopyButton,
	Drawer,
	EmptyState,
	ErrorBanner,
	FormField,
	INPUT_CLS,
	PageHeader,
	PageSkeleton,
	SecretInput,
	SectionCard,
	SettingRow,
	SortableTh,
	StatCard,
	StatusHero,
	Switch,
	TEXTAREA_CLS,
	Tabs,
	ToggleGroup,
	Toolbar,
	createAppApi,
	createTranslator,
	errorText,
	formatDateTime,
	formatNumber,
	formatRateBps,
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
	filterNodes,
	parseShareLink,
	usesPasswordAuth,
	validateHomeProxyConfig,
	type DeviceMode,
	type DiagnoseCheck,
	type HomeProxyConfig,
	type HomeProxyNode,
	type HomeProxyStatus,
	type HomeProxySubscription,
	type HomeProxyTab,
	type NodeSecurity,
	type NodeTransport,
	type NodeTypeFilter,
	type OutboundType,
	type ProxyMode,
	type RoutingMode,
	type SubSchedule,
} from './logic';

const api = createAppApi('homeproxy');
const HP_TABS: readonly HomeProxyTab[] = [
	'nodes',
	'subscriptions',
	'routing',
	'devices',
	'maintenance',
];

const EMPTY_DRAFT: Omit<HomeProxyNode, 'id'> = {
	label: '',
	type: 'vless',
	server: '',
	server_port: 443,
	secret: '',
	ss_method: '2022-blake3-aes-128-gcm',
	sni: '',
	security: 'tls',
	flow: '',
	pbk: '',
	sid: '',
	fp: '',
	transport: 'tcp',
	path: '',
	host: '',
	insecure: false,
};

function GlobeIcon() {
	return (
		<svg
			width="18"
			height="18"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			stroke-width="2"
			stroke-linecap="round"
			stroke-linejoin="round"
			aria-hidden="true"
		>
			<circle cx="12" cy="12" r="10" />
			<path d="M2 12h20" />
			<path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
		</svg>
	);
}

function LinkIcon() {
	return (
		<svg
			width="16"
			height="16"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			stroke-width="2"
			stroke-linecap="round"
			stroke-linejoin="round"
			aria-hidden="true"
		>
			<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
			<path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
		</svg>
	);
}

function ActivityIcon() {
	return (
		<svg
			width="16"
			height="16"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			stroke-width="2"
			stroke-linecap="round"
			stroke-linejoin="round"
			aria-hidden="true"
		>
			<polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
		</svg>
	);
}

function LayersIcon() {
	return (
		<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<polygon points="12 2 2 7 12 12 22 7 12 2" />
			<polyline points="2 17 12 22 22 17" />
			<polyline points="2 12 12 17 22 12" />
		</svg>
	);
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

function PlayIcon() {
	return (
		<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<polygon points="5 3 19 12 5 21 5 3" />
		</svg>
	);
}

function SquareIcon() {
	return (
		<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<rect x="4" y="4" width="16" height="16" rx="2" />
		</svg>
	);
}

function RssIcon() {
	return (
		<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<path d="M4 11a9 9 0 0 1 9 9" />
			<path d="M4 4a16 16 0 0 1 16 16" />
			<circle cx="5" cy="19" r="1" />
		</svg>
	);
}

function RouteIcon() {
	return (
		<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<circle cx="6" cy="19" r="3" />
			<path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15" />
			<circle cx="18" cy="5" r="3" />
		</svg>
	);
}

function MonitorIcon() {
	return (
		<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<rect x="2" y="3" width="20" height="14" rx="2" />
			<line x1="8" y1="21" x2="16" y2="21" />
			<line x1="12" y1="17" x2="12" y2="21" />
		</svg>
	);
}

function WrenchIcon() {
	return (
		<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
		</svg>
	);
}

export default function HomeProxyAppPage({ dict }: AppMountProps) {
	const tr = createTranslator(dict);

	const [tab, setTab] = useQueryTab<HomeProxyTab>(HP_TABS, 'nodes');
	const [status, setStatus] = useState<HomeProxyStatus | null>(null);
	const [cfg, setCfg] = useState<HomeProxyConfig | null>(null);
	const [nodes, setNodes] = useState<HomeProxyNode[]>([]);
	const [subs, setSubs] = useState<HomeProxySubscription[]>([]);
	const [loading, setLoading] = useState(true);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<unknown>(null);
	const [nodeSearch, setNodeSearch] = useState('');
	const [nodeTypeFilter, setNodeTypeFilter] = useState<NodeTypeFilter>('all');
	const [nodeSort, setNodeSort] = useState<SortState<'label' | 'type' | 'server' | 'latency'>>({
		key: 'label',
		dir: 'asc',
	});
	const reqSeq = useRequestSeq();

	// 节点抽屉、订阅表单与删除确认
	const [showAddNode, setShowAddNode] = useState(false);
	const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
	const [nodeDraft, setNodeDraft] = useState<Omit<HomeProxyNode, 'id'>>(EMPTY_DRAFT);
	const [shareLink, setShareLink] = useState('');
	const [subName, setSubName] = useState('');
	const [subUrl, setSubUrl] = useState('');
	const [confirmDelete, setConfirmDelete] = useState<
		{ kind: 'node'; id: string; label: string } | { kind: 'sub'; id: string; label: string } | null
	>(null);

	// 规则更新流、测速与日志诊断
	const [streamBusy, setStreamBusy] = useState(false);
	const [streamPercent, setStreamPercent] = useState(0);
	const [streamLogs, setStreamLogs] = useState<string[]>([]);
	const [diagChecks, setDiagChecks] = useState<DiagnoseCheck[]>([]);
	const [latencies, setLatencies] = useState<Record<string, { ok: boolean; ms: number }>>({});
	const [testingAll, setTestingAll] = useState(false);
	const [runtimeLogs, setRuntimeLogs] = useState<string[]>([]);
	const streamCloseRef = useRef<(() => void) | null>(null);

	const loadAll = async () => {
		const seq = reqSeq.next();
		setLoading(true);
		setError(null);
		try {
			const [st, c, nRes, sRes] = await Promise.all([
				api.action<HomeProxyStatus>('status'),
				api.action<HomeProxyConfig>('get_config'),
				api.action<{ nodes: HomeProxyNode[] }>('nodes'),
				api.action<{ subscriptions: HomeProxySubscription[] }>('subscriptions'),
			]);
			if (!reqSeq.isCurrent(seq)) return;
			setStatus(st);
			setCfg(c);
			setNodes(nRes.nodes ?? []);
			setSubs(sRes.subscriptions ?? []);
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
			streamCloseRef.current?.();
		};
	}, []);

	const runService = async (op: 'start' | 'stop' | 'restart') => {
		setSaving(true);
		setError(null);
		try {
			await api.action('service', { op });
			await loadAll();
		} catch (err) {
			setError(err);
		} finally {
			setSaving(false);
		}
	};

	const saveAndApply = async (nextCfg?: HomeProxyConfig) => {
		const target = nextCfg ?? cfg;
		if (!target) return;
		const validationKey = validateHomeProxyConfig(target);
		if (validationKey) {
			setError(new Error(tr(validationKey)));
			return;
		}
		setSaving(true);
		setError(null);
		try {
			await api.action('save_config', target);
			await api.action('apply');
			pushToast(tr('status.applied'), 'success');
			await loadAll();
		} catch (err) {
			setError(err);
			pushToast(errorText(err), 'danger');
		} finally {
			setSaving(false);
		}
	};

	const openAddNode = () => {
		setEditingNodeId(null);
		setNodeDraft(EMPTY_DRAFT);
		setShareLink('');
		setShowAddNode(true);
	};

	const openEditNode = (node: HomeProxyNode) => {
		setEditingNodeId(node.id);
		setNodeDraft({
			label: node.label,
			type: node.type,
			server: node.server,
			server_port: node.server_port,
			secret: node.secret,
			ss_method: node.ss_method,
			sni: node.sni,
			security: node.security ?? (node.type === 'shadowsocks' ? 'none' : 'tls'),
			flow: node.flow ?? '',
			pbk: node.pbk ?? '',
			sid: node.sid ?? '',
			fp: node.fp ?? '',
			transport: node.transport ?? 'tcp',
			path: node.path ?? '',
			host: node.host ?? '',
			insecure: Boolean(node.insecure),
		});
		setShareLink('');
		setShowAddNode(true);
	};

	const handleAddNode = async (draft: Omit<HomeProxyNode, 'id'>, id?: string | null) => {
		setSaving(true);
		setError(null);
		try {
			await api.action('save_node', id ? { ...draft, id } : draft);
			if (id && cfg?.active_node === id) {
				await api.action('apply');
			}
			setNodeDraft(EMPTY_DRAFT);
			setEditingNodeId(null);
			setShowAddNode(false);
			pushToast(tr(id ? 'nodes.updated' : 'nodes.added'), 'success');
			await loadAll();
		} catch (err) {
			setError(err);
			pushToast(errorText(err), 'danger');
		} finally {
			setSaving(false);
		}
	};

	const handleImportLink = async () => {
		const parsed = parseShareLink(shareLink);
		if (!parsed) {
			setError(new Error(tr('error.invalid_link')));
			return;
		}
		setShareLink('');
		await handleAddNode(parsed);
	};

	const handleSelectNode = async (id: string) => {
		setSaving(true);
		setError(null);
		try {
			await api.action('select_node', { id });
			await api.action('apply');
			pushToast(tr('status.applied'), 'success');
			await loadAll();
		} catch (err) {
			setError(err);
			pushToast(errorText(err), 'danger');
		} finally {
			setSaving(false);
		}
	};

	const executeDelete = async () => {
		if (!confirmDelete) return;
		setSaving(true);
		setError(null);
		try {
			if (confirmDelete.kind === 'node') {
				await api.action('delete_node', { id: confirmDelete.id });
			} else {
				await api.action('delete_subscription', { id: confirmDelete.id });
			}
			setConfirmDelete(null);
			await loadAll();
		} catch (err) {
			setError(err);
		} finally {
			setSaving(false);
		}
	};

	const handleAddSub = async () => {
		setSaving(true);
		setError(null);
		try {
			await api.action('save_subscription', { name: subName, url: subUrl });
			setSubName('');
			setSubUrl('');
			await loadAll();
		} catch (err) {
			setError(err);
		} finally {
			setSaving(false);
		}
	};

	const handleSyncSubs = async () => {
		setSaving(true);
		setError(null);
		try {
			const res = await api.action<{ synced: number; imported: number }>('sync_subscriptions');
			pushToast(
				tr('subs.synced', { synced: res.synced ?? 0, imported: res.imported ?? 0 }),
				'success',
			);
			await loadAll();
		} catch (err) {
			setError(err);
			pushToast(errorText(err), 'danger');
		} finally {
			setSaving(false);
		}
	};

	const handleTestNode = async (id: string) => {
		setSaving(true);
		try {
			const res = await api.action<{ reachable: boolean; latency_ms: number }>('test_node', { id });
			setLatencies(prev => ({
				...prev,
				[id]: { ok: Boolean(res.reachable), ms: Number(res.latency_ms) || 0 },
			}));
		} catch (err) {
			setError(err);
		} finally {
			setSaving(false);
		}
	};

	const handleTestAllNodes = async () => {
		if (nodes.length === 0 || testingAll) return;
		setTestingAll(true);
		let okCount = 0;
		const queue = [...nodes];
		const worker = async () => {
			while (queue.length > 0) {
				const node = queue.shift();
				if (!node) break;
				try {
					const res = await api.action<{ reachable: boolean; latency_ms: number }>('test_node', {
						id: node.id,
					});
					const ok = Boolean(res.reachable);
					if (ok) okCount += 1;
					setLatencies(prev => ({
						...prev,
						[node.id]: { ok, ms: Number(res.latency_ms) || 0 },
					}));
				} catch {
					setLatencies(prev => ({ ...prev, [node.id]: { ok: false, ms: 0 } }));
				}
			}
		};
		try {
			const concurrency = Math.min(4, nodes.length);
			await Promise.all(Array.from({ length: concurrency }, () => worker()));
			pushToast(tr('nodes.test_all_done', { ok: okCount, total: nodes.length }), 'success');
		} finally {
			setTestingAll(false);
		}
	};

	const loadRuntimeLogs = async () => {
		setSaving(true);
		setError(null);
		try {
			const res = await api.action<{ lines: string[] }>('logs');
			setRuntimeLogs(res.lines ?? []);
		} catch (err) {
			setError(err);
		} finally {
			setSaving(false);
		}
	};

	const runDiagnose = async () => {
		setSaving(true);
		setError(null);
		try {
			const res = await api.action<{ checks: DiagnoseCheck[] }>('diagnose');
			setDiagChecks(res.checks ?? []);
		} catch (err) {
			setError(err);
		} finally {
			setSaving(false);
		}
	};

	const startUpdateRules = () => {
		streamCloseRef.current?.();
		setStreamBusy(true);
		setStreamPercent(0);
		setStreamLogs([]);
		const handle = api.streamAction('update_rules', {
			onFrame(frame) {
				if (frame.type === 'progress') {
					const pct = typeof frame.percent === 'number' ? frame.percent : 0;
					setStreamPercent(pct);
					if (typeof frame.message === 'string') {
						setStreamLogs(prev => [...prev, `[${pct}%] ${frame.message}`]);
					}
				} else if (frame.type === 'log' && typeof frame.line === 'string') {
					setStreamLogs(prev => [...prev, frame.line as string]);
				} else if (frame.type === 'done') {
					setStreamPercent(100);
					setStreamBusy(false);
					setStreamLogs(prev => [...prev, tr('stream.done')]);
					pushToast(tr('stream.done'), 'success');
					void loadAll();
				} else if (frame.type === 'error' && typeof frame.message === 'string') {
					setStreamBusy(false);
					setStreamLogs(prev => [...prev, `[error] ${frame.message}`]);
					pushToast(frame.message, 'danger');
				}
			},
			onClose() {
				setStreamBusy(false);
			},
			onError(msg) {
				setStreamBusy(false);
				setStreamLogs(prev => [...prev, `[error] ${msg}`]);
			},
		});
		streamCloseRef.current = handle.close;
	};

	const visibleNodes = filterNodes(nodes, nodeSearch, nodeTypeFilter);
	const sortedNodes = [...visibleNodes].sort((a, b) => {
		const mult = nodeSort.dir === 'asc' ? 1 : -1;
		if (nodeSort.key === 'type') return sortCollator.compare(a.type, b.type) * mult;
		if (nodeSort.key === 'server') return sortCollator.compare(a.server, b.server) * mult;
		if (nodeSort.key === 'latency') {
			const la = latencies[a.id];
			const lb = latencies[b.id];
			const va = la?.ok ? la.ms : Number.POSITIVE_INFINITY;
			const vb = lb?.ok ? lb.ms : Number.POSITIVE_INFINITY;
			return (va - vb) * mult;
		}
		return sortCollator.compare(a.label, b.label) * mult;
	});

	const nodeDrawerDirty = Boolean(
		shareLink.trim() ||
			nodeDraft.label.trim() ||
			nodeDraft.server.trim() ||
			nodeDraft.secret.trim() ||
			nodeDraft.sni.trim(),
	);

	const activeNodeLabel =
		nodes.find(n => n.id === cfg?.active_node)?.label ??
		(cfg?.server ? `${cfg.server}:${cfg.server_port}` : '');

	return (
		<div class="space-y-4">
			<PageHeader
				title={tr('title')}
				description={tr('subtitle')}
				badge={
					status && (
						<span class="sight-badge" data-tone="info">
							{tr('status.singbox_version', { version: status.singbox_version || '—' })}
						</span>
					)
				}
				actions={
					<button
						type="button"
						class={BTN_DEFAULT_CLS}
						disabled={loading}
						onClick={() => void loadAll()}
					>
						<RefreshIcon />
						{tr('action.refresh')}
					</button>
				}
			/>

			{error != null && <ErrorBanner error={error} onRetry={() => void loadAll()} />}

			{loading && !status && <PageSkeleton cards={3} />}

			{status && (
				<div class="space-y-3">
					<StatusHero
						tone={status.running ? 'success' : 'neutral'}
						icon={<GlobeIcon />}
						title={status.running ? tr('status.running') : tr('status.stopped')}
						badge={status.clash_api.reachable ? tr('clash.online') : tr('clash.offline')}
						subtitle={`${
							activeNodeLabel
								? `${tr('status.active_node', { name: activeNodeLabel })} · `
								: ''
						}${tr('status.rules_count', { count: status.rules_count })}`}
						actions={
							<div class="flex flex-wrap gap-1.5">
								{status.running ? (
									<button
										type="button"
										disabled={saving}
										class={BTN_DEFAULT_CLS}
										onClick={() => void runService('stop')}
									>
										<SquareIcon />
										{tr('action.stop')}
									</button>
								) : (
									<button
										type="button"
										disabled={saving}
										class={BTN_PRIMARY_CLS}
										onClick={() => void runService('start')}
									>
										<PlayIcon />
										{tr('action.start')}
									</button>
								)}
								<button
									type="button"
									disabled={saving}
									class={BTN_DEFAULT_CLS}
									onClick={() => void runService('restart')}
								>
									<RefreshIcon />
									{tr('action.restart')}
								</button>
							</div>
						}
					/>

					<div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
						<StatCard
							label={tr('clash.connections')}
							value={formatNumber(status.clash_api.connections)}
							icon={<LinkIcon />}
						/>
						<StatCard
							label={tr('clash.traffic')}
							value={`${formatRateBps(status.clash_api.download_bps)} / ${formatRateBps(status.clash_api.upload_bps)}`}
							icon={<ActivityIcon />}
						/>
						<StatCard
							label={tr('section.nodes')}
							value={formatNumber(nodes.length)}
							icon={<LayersIcon />}
						/>
					</div>
				</div>
			)}

			<Tabs
				items={[
					{ id: 'nodes', label: tr('tab.nodes') },
					{ id: 'subscriptions', label: tr('tab.subscriptions') },
					{ id: 'routing', label: tr('tab.routing') },
					{ id: 'devices', label: tr('tab.devices') },
					{ id: 'maintenance', label: tr('tab.maintenance') },
				]}
				active={tab}
				onChange={next => setTab(next as HomeProxyTab)}
			/>

			{tab === 'nodes' && (
				<SectionCard
					title={tr('section.nodes')}
					icon={<LayersIcon />}
					actions={
						<div class="flex flex-wrap gap-2">
							{nodes.length > 0 && (
								<button
									type="button"
									disabled={testingAll || saving}
									class={BTN_DEFAULT_CLS}
									onClick={() => void handleTestAllNodes()}
								>
									{testingAll ? tr('action.testing_all') : tr('action.test_all')}
								</button>
							)}
							<button type="button" class={BTN_PRIMARY_CLS} onClick={openAddNode}>
								<PlusIcon />
								{tr('action.add_node')}
							</button>
						</div>
					}
					flush
				>
					{nodes.length > 0 && (
						<div class="border-b border-border-subtle px-5 py-3">
							<Toolbar
								query={nodeSearch}
								onQueryChange={setNodeSearch}
								searchPlaceholder={tr('nodes.search')}
								filters={
									<ToggleGroup<NodeTypeFilter>
										value={nodeTypeFilter}
										onChange={setNodeTypeFilter}
										items={[
											{ id: 'all', label: tr('nodes.filter_all') },
											{ id: 'vless', label: 'VLESS' },
											{ id: 'vmess', label: 'VMess' },
											{ id: 'trojan', label: 'Trojan' },
											{ id: 'shadowsocks', label: 'SS' },
											{ id: 'hysteria2', label: 'Hy2' },
										]}
									/>
								}
							/>
						</div>
					)}
					{sortedNodes.length === 0 ? (
						<EmptyState
							message={tr('nodes.empty')}
							action={
								nodes.length === 0 ? (
									<button type="button" class={BTN_PRIMARY_CLS} onClick={openAddNode}>
										{tr('action.add_node')}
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
											col="label"
											sort={nodeSort}
											onSort={col => setNodeSort(prev => toggleSort(prev, col))}
										>
											{tr('field.node_label')}
										</SortableTh>
										<SortableTh
											col="type"
											sort={nodeSort}
											onSort={col => setNodeSort(prev => toggleSort(prev, col))}
										>
											{tr('field.outbound_type')}
										</SortableTh>
										<SortableTh
											col="server"
											sort={nodeSort}
											onSort={col => setNodeSort(prev => toggleSort(prev, col))}
										>
											{tr('field.server')}
										</SortableTh>
										<SortableTh
											col="latency"
											sort={nodeSort}
											onSort={col => setNodeSort(prev => toggleSort(prev, col))}
											align="right"
										>
											{tr('nodes.actions')}
										</SortableTh>
									</tr>
								</thead>
								<tbody>
									{sortedNodes.map(n => {
										const active = cfg?.active_node === n.id;
										const lat = latencies[n.id];
										const latTone = !lat
											? undefined
											: !lat.ok || lat.ms >= 400
												? 'danger'
												: lat.ms >= 150
													? 'warning'
													: 'success';
										return (
											<tr key={n.id}>
												<td class="font-medium text-heading">
													<div class="flex items-center gap-2">
														<span class="truncate" title={n.label}>
															{n.label}
														</span>
														{active && (
															<span class="sight-badge" data-tone="success">
																{tr('nodes.active')}
															</span>
														)}
													</div>
												</td>
												<td>
													<div class="flex flex-wrap items-center gap-1">
														<span class="sight-badge font-mono uppercase">{n.type}</span>
														{n.security === 'reality' && (
															<span class="sight-badge" data-tone="info">
																Reality
															</span>
														)}
														{n.transport && n.transport !== 'tcp' && (
															<span class="sight-badge font-mono uppercase">{n.transport}</span>
														)}
													</div>
												</td>
												<td class="font-mono text-text tabular-nums">
													{n.server}:{n.server_port}
												</td>
												<td class="text-right">
													<div class="inline-flex items-center gap-1.5">
														{lat && (
															<span class="sight-badge" data-tone={latTone}>
																{lat.ok
																	? tr('nodes.latency_ms', { ms: lat.ms })
																	: tr('nodes.timeout')}
															</span>
														)}
														<button
															type="button"
															disabled={saving || testingAll}
															class={BTN_DEFAULT_SM_CLS}
															onClick={() => void handleTestNode(n.id)}
														>
															{tr('action.test_node')}
														</button>
														<button
															type="button"
															disabled={saving}
															class={BTN_DEFAULT_SM_CLS}
															onClick={() => openEditNode(n)}
														>
															{tr('action.edit')}
														</button>
														{!active && (
															<button
																type="button"
																disabled={saving}
																class={BTN_PRIMARY_SM_CLS}
																onClick={() => void handleSelectNode(n.id)}
															>
																{tr('action.select')}
															</button>
														)}
														<button
															type="button"
															disabled={saving}
															class={BTN_DANGER_GHOST_CLS}
															onClick={() =>
																setConfirmDelete({ kind: 'node', id: n.id, label: n.label })
															}
														>
															{tr('action.delete')}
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

			{tab === 'subscriptions' && (
				<SectionCard
					title={tr('section.subscriptions')}
					icon={<RssIcon />}
					actions={
						<button
							type="button"
							disabled={saving || subs.length === 0}
							class={BTN_PRIMARY_CLS}
							onClick={() => void handleSyncSubs()}
						>
							{tr('action.sync_subs')}
						</button>
					}
				>
					{cfg && (
						<div class="mb-4 border-b border-border-subtle pb-4">
							<SettingRow label={tr('subs.schedule')}>
								<ToggleGroup<SubSchedule>
									value={cfg.sub_schedule ?? 'off'}
									onChange={sub_schedule => {
										const next = { ...cfg, sub_schedule };
										setCfg(next);
										void saveAndApply(next);
									}}
									items={[
										{ id: 'off', label: tr('subs.schedule_off') },
										{ id: 'daily', label: tr('subs.schedule_daily') },
										{ id: 'weekly', label: tr('subs.schedule_weekly') },
									]}
								/>
							</SettingRow>
						</div>
					)}
					<div class="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
						<FormField label={tr('field.sub_name')}>
							<input
								type="text"
								class={INPUT_CLS}
								value={subName}
								onInput={e => setSubName((e.target as HTMLInputElement).value)}
							/>
						</FormField>
						<div class="flex items-end gap-2 sm:col-span-2">
							<div class="flex-1">
								<FormField label={tr('field.sub_url')}>
									<input
										type="url"
										class={INPUT_CLS}
										value={subUrl}
										onInput={e => setSubUrl((e.target as HTMLInputElement).value)}
									/>
								</FormField>
							</div>
							<button
								type="button"
								disabled={saving || subUrl.trim() === ''}
								class={BTN_DEFAULT_CLS}
								onClick={() => void handleAddSub()}
							>
								{tr('action.add_sub')}
							</button>
						</div>
					</div>
					{subs.length === 0 ? (
						<EmptyState message={tr('subs.empty')} />
					) : (
						<div class="divide-y divide-border-subtle rounded-lg border border-border-subtle text-xs">
							{subs.map(s => (
								<div
									key={s.id}
									class="sight-hp-row flex items-center justify-between gap-3 px-4 py-3"
								>
									<div class="min-w-0">
										<div class="flex items-center gap-2">
											<span class="font-semibold text-heading">{s.name}</span>
											{s.updated_ts > 0 && (
												<span class="text-[11px] text-muted">
													{tr('subs.updated_at', { time: formatDateTime(s.updated_ts) })}
												</span>
											)}
										</div>
										<div class="mt-0.5 truncate font-mono text-[11px] text-muted" title={s.url}>
											{s.url}
										</div>
									</div>
									<div class="flex items-center gap-1">
										<CopyButton text={s.url} />
										<button
											type="button"
											disabled={saving}
											class={BTN_DANGER_GHOST_CLS}
											onClick={() => setConfirmDelete({ kind: 'sub', id: s.id, label: s.name })}
										>
											{tr('action.delete')}
										</button>
									</div>
								</div>
							))}
						</div>
					)}
				</SectionCard>
			)}

			{tab === 'routing' && cfg && (
				<SectionCard
					title={tr('section.routing')}
					icon={<RouteIcon />}
					actions={
						<button
							type="button"
							disabled={saving}
							class={BTN_PRIMARY_CLS}
							onClick={() => void saveAndApply()}
						>
							{tr('action.apply')}
						</button>
					}
				>
					<div class="space-y-4">
						<div class="divide-y divide-border-subtle">
							<SettingRow label={tr('field.enabled')}>
								<Switch
									checked={cfg.enabled}
									onChange={checked => setCfg({ ...cfg, enabled: checked })}
									ariaLabel={tr('field.enabled')}
								/>
							</SettingRow>

							<SettingRow label={tr('field.routing_mode')}>
								<ToggleGroup<RoutingMode>
									value={cfg.routing_mode}
									onChange={routing_mode => setCfg({ ...cfg, routing_mode })}
									items={[
										{ id: 'gfwlist', label: tr('mode.gfwlist') },
										{ id: 'bypass_cn', label: tr('mode.bypass_cn') },
										{ id: 'global', label: tr('mode.global') },
										{ id: 'direct', label: tr('mode.direct') },
									]}
								/>
							</SettingRow>

							<SettingRow label={tr('field.adblock_ruleset')}>
								<Switch
									checked={cfg.adblock_ruleset}
									onChange={checked => setCfg({ ...cfg, adblock_ruleset: checked })}
									ariaLabel={tr('field.adblock_ruleset')}
								/>
							</SettingRow>
						</div>

						<div class="grid grid-cols-1 gap-4 border-t border-border-subtle pt-4 sm:grid-cols-2">
							<FormField label={tr('field.dns_domestic')}>
								<input
									type="text"
									class={INPUT_CLS}
									value={cfg.dns_domestic}
									onInput={e =>
										setCfg({ ...cfg, dns_domestic: (e.target as HTMLInputElement).value })
									}
								/>
							</FormField>

							<FormField label={tr('field.dns_remote')}>
								<input
									type="text"
									class={INPUT_CLS}
									value={cfg.dns_remote}
									onInput={e =>
										setCfg({ ...cfg, dns_remote: (e.target as HTMLInputElement).value })
									}
								/>
							</FormField>

							<FormField label={tr('field.direct_domains')}>
								<textarea
									rows={3}
									class={TEXTAREA_CLS}
									value={cfg.direct_domains}
									onInput={e =>
										setCfg({ ...cfg, direct_domains: (e.target as HTMLTextAreaElement).value })
									}
								/>
							</FormField>

							<FormField label={tr('field.proxy_domains')}>
								<textarea
									rows={3}
									class={TEXTAREA_CLS}
									value={cfg.proxy_domains}
									onInput={e =>
										setCfg({ ...cfg, proxy_domains: (e.target as HTMLTextAreaElement).value })
									}
								/>
							</FormField>
						</div>
					</div>
				</SectionCard>
			)}

			{tab === 'devices' && cfg && (
				<SectionCard
					title={tr('section.devices')}
					icon={<MonitorIcon />}
					actions={
						<button
							type="button"
							disabled={saving}
							class={BTN_PRIMARY_CLS}
							onClick={() => void saveAndApply()}
						>
							{tr('action.apply')}
						</button>
					}
				>
					<div class="space-y-4">
						<SettingRow label={tr('device.mode')} description={tr('device.mode_desc')}>
							<ToggleGroup<DeviceMode>
								value={cfg.device_mode}
								onChange={device_mode => setCfg({ ...cfg, device_mode })}
								items={[
									{ id: 'all', label: tr('device.all') },
									{ id: 'whitelist', label: tr('device.whitelist') },
									{ id: 'blacklist', label: tr('device.blacklist') },
								]}
							/>
						</SettingRow>

						{cfg.device_mode !== 'all' && (
							<div class="border-t border-border-subtle pt-4">
								<FormField label={tr('device.ips')}>
									<textarea
										rows={3}
										class={TEXTAREA_CLS}
										value={cfg.device_ips}
										onInput={e =>
											setCfg({ ...cfg, device_ips: (e.target as HTMLTextAreaElement).value })
										}
									/>
								</FormField>
							</div>
						)}
					</div>
				</SectionCard>
			)}

			{tab === 'maintenance' && cfg && (
				<SectionCard
					title={tr('section.maintenance')}
					icon={<WrenchIcon />}
					actions={
						<div class="flex flex-wrap gap-2">
							<button
								type="button"
								disabled={streamBusy}
								class={BTN_DEFAULT_CLS}
								onClick={startUpdateRules}
							>
								{tr('action.update_rules')}
							</button>
							<button
								type="button"
								disabled={saving}
								class={BTN_DEFAULT_CLS}
								onClick={() => void runDiagnose()}
							>
								{tr('action.diagnose')}
							</button>
							<button
								type="button"
								disabled={saving}
								class={BTN_DEFAULT_CLS}
								onClick={() => void loadRuntimeLogs()}
							>
								{tr('action.load_logs')}
							</button>
							<button
								type="button"
								disabled={saving}
								class={BTN_PRIMARY_CLS}
								onClick={() => void saveAndApply()}
							>
								{tr('action.apply')}
							</button>
						</div>
					}
				>
					<div class="space-y-4">
						<div class="divide-y divide-border-subtle">
							<SettingRow label={tr('field.proxy_mode')}>
								<ToggleGroup<ProxyMode>
									value={cfg.proxy_mode}
									onChange={proxy_mode => setCfg({ ...cfg, proxy_mode })}
									items={[
										{ id: 'redirect_tproxy', label: tr('proxy.redirect_tproxy') },
										{ id: 'tun', label: tr('proxy.tun') },
									]}
								/>
							</SettingRow>

							<SettingRow label={tr('field.clash_api')} htmlFor="hp-clash-api">
								<input
									id="hp-clash-api"
									type="text"
									class={`${INPUT_CLS} max-w-xs font-mono`}
									value={cfg.clash_api_addr}
									onInput={e =>
										setCfg({ ...cfg, clash_api_addr: (e.target as HTMLInputElement).value })
									}
								/>
							</SettingRow>
						</div>

						{diagChecks.length > 0 && (
							<div class="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-4">
								{diagChecks.map(item => (
									<div
										key={item.name}
										class={`sight-hp-diag ${item.ok ? 'sight-hp-diag-ok' : 'sight-hp-diag-fail'}`}
									>
										<div class="truncate font-mono text-[11px] text-muted">{item.name}</div>
										<div class="mt-1.5">
											<span
												class="sight-badge"
												data-tone={item.ok ? 'success' : 'danger'}
											>
												{item.ok ? tr('diag.ok') : tr('diag.fail')}
											</span>
										</div>
									</div>
								))}
							</div>
						)}

						{(streamBusy || streamLogs.length > 0) && (
							<div class="sight-hp-log-wrap">
								<div class="sight-hp-log-bar">
									<span class="text-xs font-medium text-heading">
										{streamBusy
											? tr('stream.running', { percent: streamPercent })
											: tr('stream.done')}
									</span>
									{!streamBusy && (
										<button
											type="button"
											class={BTN_DEFAULT_SM_CLS}
											onClick={() => setStreamLogs([])}
										>
											{tr('action.clear')}
										</button>
									)}
								</div>
								{streamBusy && (
									<div class="sight-hp-progress">
										<div
											class="sight-hp-progress-bar"
											style={{ width: `${Math.min(100, Math.max(4, streamPercent))}%` }}
										/>
									</div>
								)}
								{streamLogs.length > 0 && <pre class="sight-hp-log">{streamLogs.join('\n')}</pre>}
							</div>
						)}

						{runtimeLogs.length > 0 && (
							<div class="sight-hp-log-wrap">
								<div class="sight-hp-log-bar">
									<span class="text-xs font-medium text-heading">{tr('action.load_logs')}</span>
									<button
										type="button"
										class={BTN_DEFAULT_SM_CLS}
										onClick={() => setRuntimeLogs([])}
									>
										{tr('action.clear')}
									</button>
								</div>
								<pre class="sight-hp-log">{runtimeLogs.join('\n')}</pre>
							</div>
						)}
					</div>
				</SectionCard>
			)}

			<Drawer
				open={showAddNode}
				title={editingNodeId ? tr('action.edit_node') : tr('action.add_node')}
				dirty={nodeDrawerDirty}
				onClose={() => {
					setShowAddNode(false);
					setEditingNodeId(null);
				}}
				footer={
					<div class="flex justify-end gap-2">
						<button
							type="button"
							class={BTN_DEFAULT_CLS}
							onClick={() => {
								setShowAddNode(false);
								setEditingNodeId(null);
							}}
						>
							{tr('common.close')}
						</button>
						<button
							type="button"
							disabled={saving || nodeDraft.server.trim() === ''}
							class={BTN_PRIMARY_CLS}
							onClick={() => void handleAddNode(nodeDraft, editingNodeId)}
						>
							{editingNodeId ? tr('action.save') : tr('action.add_node')}
						</button>
					</div>
				}
			>
				<div class="space-y-4">
					{!editingNodeId && (
						<div class="flex items-end gap-2">
							<div class="flex-1">
								<FormField label={tr('field.share_link')}>
									<input
										type="text"
										class={INPUT_CLS}
										value={shareLink}
										onInput={e => setShareLink((e.target as HTMLInputElement).value)}
									/>
								</FormField>
							</div>
							<button
								type="button"
								disabled={saving || shareLink.trim() === ''}
								class={BTN_DEFAULT_CLS}
								onClick={() => void handleImportLink()}
							>
								{tr('action.import')}
							</button>
						</div>
					)}

					<div
						class={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${
							editingNodeId ? '' : 'border-t border-border-subtle pt-4'
						}`}
					>
						<FormField label={tr('field.node_label')}>
							<input
								type="text"
								class={INPUT_CLS}
								value={nodeDraft.label}
								onInput={e =>
									setNodeDraft({ ...nodeDraft, label: (e.target as HTMLInputElement).value })
								}
							/>
						</FormField>
						<FormField label={tr('field.outbound_type')}>
							<select
								class={INPUT_CLS}
								value={nodeDraft.type}
								onChange={e =>
									setNodeDraft({
										...nodeDraft,
										type: (e.target as HTMLSelectElement).value as OutboundType,
									})
								}
							>
								<option value="vless">VLESS</option>
								<option value="vmess">VMess</option>
								<option value="trojan">Trojan</option>
								<option value="shadowsocks">Shadowsocks</option>
								<option value="hysteria2">Hysteria2</option>
							</select>
						</FormField>
						<FormField label={tr('field.server')}>
							<input
								type="text"
								class={INPUT_CLS}
								value={nodeDraft.server}
								onInput={e =>
									setNodeDraft({ ...nodeDraft, server: (e.target as HTMLInputElement).value })
								}
							/>
						</FormField>
						<FormField label={tr('field.server_port')}>
							<input
								type="number"
								class={`${INPUT_CLS} tabular-nums`}
								value={nodeDraft.server_port}
								onInput={e =>
									setNodeDraft({
										...nodeDraft,
										server_port: Number((e.target as HTMLInputElement).value) || 443,
									})
								}
							/>
						</FormField>
						<div class="sm:col-span-2">
							<FormField
								label={usesPasswordAuth(nodeDraft.type) ? tr('field.password') : tr('field.uuid')}
							>
								<SecretInput
									value={nodeDraft.secret}
									mono
									onInput={secret => setNodeDraft({ ...nodeDraft, secret })}
								/>
							</FormField>
						</div>
						<div class="sm:col-span-2">
							{nodeDraft.type === 'shadowsocks' ? (
								<FormField label={tr('field.ss_method')}>
									<select
										class={INPUT_CLS}
										value={nodeDraft.ss_method}
										onChange={e =>
											setNodeDraft({
												...nodeDraft,
												ss_method: (e.target as HTMLSelectElement).value,
											})
										}
									>
										<option value="2022-blake3-aes-128-gcm">2022-blake3-aes-128-gcm</option>
										<option value="2022-blake3-aes-256-gcm">2022-blake3-aes-256-gcm</option>
										<option value="aes-256-gcm">aes-256-gcm</option>
										<option value="chacha20-ietf-poly1305">chacha20-ietf-poly1305</option>
									</select>
								</FormField>
							) : (
								<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
									<FormField label={tr('field.sni')}>
										<input
											type="text"
											class={INPUT_CLS}
											value={nodeDraft.sni}
											onInput={e =>
												setNodeDraft({ ...nodeDraft, sni: (e.target as HTMLInputElement).value })
											}
										/>
									</FormField>
									<FormField label={tr('field.security')}>
										<select
											class={INPUT_CLS}
											value={nodeDraft.security || 'tls'}
											onChange={e =>
												setNodeDraft({
													...nodeDraft,
													security: (e.target as HTMLSelectElement).value as NodeSecurity,
												})
											}
										>
											<option value="tls">TLS</option>
											{nodeDraft.type === 'vless' && <option value="reality">Reality</option>}
											<option value="none">{tr('field.security_none')}</option>
										</select>
									</FormField>

									{nodeDraft.type !== 'hysteria2' && (
										<FormField label={tr('field.transport')}>
											<select
												class={INPUT_CLS}
												value={nodeDraft.transport || 'tcp'}
												onChange={e =>
													setNodeDraft({
														...nodeDraft,
														transport: (e.target as HTMLSelectElement).value as NodeTransport,
													})
												}
											>
												<option value="tcp">TCP</option>
												<option value="ws">WebSocket</option>
												<option value="grpc">gRPC</option>
												<option value="httpupgrade">HTTPUpgrade</option>
											</select>
										</FormField>
									)}

									{nodeDraft.type === 'vless' && (
										<FormField label={tr('field.flow')}>
											<input
												type="text"
												class={INPUT_CLS}
												value={nodeDraft.flow ?? ''}
												placeholder="xtls-rprx-vision"
												onInput={e =>
													setNodeDraft({ ...nodeDraft, flow: (e.target as HTMLInputElement).value })
												}
											/>
										</FormField>
									)}

									{nodeDraft.type === 'vless' && nodeDraft.security === 'reality' && (
										<>
											<div class="sm:col-span-2">
												<FormField label={tr('field.pbk')}>
													<input
														type="text"
														class={`${INPUT_CLS} font-mono`}
														value={nodeDraft.pbk ?? ''}
														onInput={e =>
															setNodeDraft({
																...nodeDraft,
																pbk: (e.target as HTMLInputElement).value,
															})
														}
													/>
												</FormField>
											</div>
											<FormField label={tr('field.sid')}>
												<input
													type="text"
													class={`${INPUT_CLS} font-mono`}
													value={nodeDraft.sid ?? ''}
													onInput={e =>
														setNodeDraft({ ...nodeDraft, sid: (e.target as HTMLInputElement).value })
													}
												/>
											</FormField>
											<FormField label={tr('field.fp')}>
												<input
													type="text"
													class={INPUT_CLS}
													value={nodeDraft.fp ?? ''}
													placeholder="chrome"
													onInput={e =>
														setNodeDraft({ ...nodeDraft, fp: (e.target as HTMLInputElement).value })
													}
												/>
											</FormField>
										</>
									)}

									{nodeDraft.transport && nodeDraft.transport !== 'tcp' && (
										<>
											<FormField label={tr('field.transport_path')}>
												<input
													type="text"
													class={`${INPUT_CLS} font-mono`}
													value={nodeDraft.path ?? ''}
													onInput={e =>
														setNodeDraft({ ...nodeDraft, path: (e.target as HTMLInputElement).value })
													}
												/>
											</FormField>
											{nodeDraft.transport !== 'grpc' && (
												<FormField label={tr('field.transport_host')}>
													<input
														type="text"
														class={INPUT_CLS}
														value={nodeDraft.host ?? ''}
														onInput={e =>
															setNodeDraft({
																...nodeDraft,
																host: (e.target as HTMLInputElement).value,
															})
														}
													/>
												</FormField>
											)}
										</>
									)}

									{nodeDraft.security !== 'none' && nodeDraft.security !== 'reality' && (
										<div class="sm:col-span-2">
											<Switch
												checked={Boolean(nodeDraft.insecure)}
												onChange={insecure => setNodeDraft({ ...nodeDraft, insecure })}
												label={tr('field.insecure')}
											/>
										</div>
									)}
								</div>
							)}
						</div>
					</div>
				</div>
			</Drawer>

			<ConfirmModal
				open={confirmDelete != null}
				title={
					confirmDelete?.kind === 'sub' ? tr('subs.delete_title') : tr('nodes.delete_title')
				}
				description={
					confirmDelete?.kind === 'sub'
						? tr('subs.delete_confirm', { name: confirmDelete.label })
						: tr('nodes.delete_confirm', { name: confirmDelete?.label ?? '' })
				}
				confirmLabel={tr('action.delete')}
				busy={saving}
				onCancel={() => setConfirmDelete(null)}
				onConfirm={() => void executeDelete()}
			/>
		</div>
	);
}
