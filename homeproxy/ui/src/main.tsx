import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import './page.css';
import {
	BTN_DEFAULT_CLS,
	BTN_DEFAULT_SM_CLS,
	BTN_PRIMARY_CLS,
	Badge,
	Callout,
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
	formatDuration,
	formatNumber,
	pushToast,
	useBusySet,
	useDraftConfig,
	usePageRefresh,
	useQueryTab,
	useRequestSeq,
	type AppMountProps,
	type StreamTaskStatus,
} from '@sight/sdk';
import { NodeDrawer } from './components/NodeDrawer';
import {
	GlobeIcon,
	LayersIcon,
	PlayIcon,
	RefreshIcon,
	RouteIcon,
	RssIcon,
	SquareIcon,
} from './icons';
import {
	isDevicesDirty,
	isRoutingDirty,
	validateDeviceConfig,
	validateRoutingConfig,
	type DeviceMode,
	type DiagnoseCheck,
	type HomeProxyConfig,
	type HomeProxyNode,
	type HomeProxyStatus,
	type HomeProxySubscription,
	type HomeProxyTab,
	type ProxyMode,
	type RoutingMode,
	type SubSchedule,
} from './logic';
import { DevicesTab } from './tabs/DevicesTab';
import { MaintenanceTab } from './tabs/MaintenanceTab';
import { NodesTab } from './tabs/NodesTab';
import { RoutingTab } from './tabs/RoutingTab';
import { SubscriptionsTab } from './tabs/SubscriptionsTab';

const api = createAppApi('homeproxy');
const HP_TABS: readonly HomeProxyTab[] = [
	'nodes',
	'subscriptions',
	'routing',
	'devices',
	'maintenance',
];

const PROXY_MODE_KEYS: Record<ProxyMode, string> = {
	redirect_tproxy: 'proxy.redirect_tproxy',
	tun: 'proxy.tun',
};

const ROUTING_MODE_KEYS: Record<RoutingMode, string> = {
	gfwlist: 'mode.gfwlist',
	bypass_cn: 'mode.bypass_cn',
	global: 'mode.global',
	direct: 'mode.direct',
};

const DEVICE_MODE_KEYS: Record<DeviceMode, string> = {
	all: 'device.all',
	whitelist: 'device.whitelist',
	blacklist: 'device.blacklist',
};

const SUB_SCHEDULE_KEYS: Record<SubSchedule, string> = {
	off: 'subs.schedule_off',
	daily: 'subs.schedule_daily',
	weekly: 'subs.schedule_weekly',
};

export default function HomeProxyAppPage({ dict, locale }: AppMountProps) {
	const tr = createTranslator(dict);

	const [tab, setTab] = useQueryTab<HomeProxyTab>(HP_TABS, 'nodes');
	const [status, setStatus] = useState<HomeProxyStatus | null>(null);
	const {
		saved: savedCfg,
		draft: cfg,
		syncFromServer,
		setDraft,
		resetDraft,
		markSaved,
	} = useDraftConfig<HomeProxyConfig>();
	const [nodes, setNodes] = useState<HomeProxyNode[]>([]);
	const [subs, setSubs] = useState<HomeProxySubscription[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<unknown>(null);
	const busy = useBusySet();
	const reqSeq = useRequestSeq();

	const [showNodeDrawer, setShowNodeDrawer] = useState(false);
	const [editingNode, setEditingNode] = useState<HomeProxyNode | null>(null);
	const [confirmDelete, setConfirmDelete] = useState<
		{ kind: 'node'; id: string; label: string } | { kind: 'sub'; id: string; label: string } | null
	>(null);
	const [confirmError, setConfirmError] = useState<string | null>(null);

	const [rulesStatus, setRulesStatus] = useState<StreamTaskStatus>('idle');
	const [rulesPercent, setRulesPercent] = useState(0);
	const [rulesLogs, setRulesLogs] = useState<string[]>([]);
	const [rulesError, setRulesError] = useState<string | null>(null);

	const [subSyncStatus, setSubSyncStatus] = useState<StreamTaskStatus>('idle');
	const [subSyncPercent, setSubSyncPercent] = useState(0);
	const [subSyncLogs, setSubSyncLogs] = useState<string[]>([]);
	const [subSyncError, setSubSyncError] = useState<string | null>(null);

	const [diagChecks, setDiagChecks] = useState<DiagnoseCheck[]>([]);
	const [latencies, setLatencies] = useState<Record<string, { ok: boolean; ms: number }>>({});
	const [latencySortSeq, setLatencySortSeq] = useState(0);
	const [testingAll, setTestingAll] = useState(false);
	const [runtimeLogs, setRuntimeLogs] = useState<string[]>([]);
	const [logsOpen, setLogsOpen] = useState(false);

	const rulesCloseRef = useRef<(() => void) | null>(null);
	const rulesTerminalRef = useRef(false);
	const subCloseRef = useRef<(() => void) | null>(null);
	const subTerminalRef = useRef(false);
	const mountedRef = useRef(true);

	const loadAll = useCallback(
		async (forceDraft = false) => {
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
				syncFromServer(c, forceDraft);
				setNodes(nRes.nodes ?? []);
				setSubs(sRes.subscriptions ?? []);
			} catch (err) {
				if (!reqSeq.isCurrent(seq)) return;
				setError(err);
			} finally {
				if (reqSeq.isCurrent(seq)) setLoading(false);
			}
		},
		[reqSeq, syncFromServer],
	);

	usePageRefresh(() => void loadAll(false));

	useEffect(() => {
		mountedRef.current = true;
		void loadAll(true);
		return () => {
			mountedRef.current = false;
			rulesCloseRef.current?.();
			subCloseRef.current?.();
		};
	}, [loadAll]);

	const runService = (op: 'start' | 'stop' | 'restart') =>
		busy.runBusy('service', async () => {
			setError(null);
			try {
				await api.action('service', { op });
				await loadAll(false);
			} catch (err) {
				setError(err);
				pushToast(errorText(err), 'danger');
			}
		});

	const routingDirty = isRoutingDirty(savedCfg, cfg);
	const devicesDirty = isDevicesDirty(savedCfg, cfg);
	const isActive = Boolean(status?.running || savedCfg?.enabled);

	const commitConfigPatch = (patch: Partial<HomeProxyConfig>, otherDirty: boolean) =>
		busy.runBusy('apply', async () => {
			setError(null);
			try {
				await api.action('save_config', patch);
				if (isActive) {
					await api.action('apply');
				}
				if (savedCfg) {
					const nextSaved = { ...savedCfg, ...patch };
					if (otherDirty) {
						setDraft(prev => ({ ...prev, ...patch }));
						syncFromServer(nextSaved, false);
					} else {
						markSaved(nextSaved);
					}
				}
				pushToast(tr(isActive ? 'status.applied' : 'status.saved'), 'success');
				await loadAll(false);
			} catch (err) {
				setError(err);
				pushToast(errorText(err), 'danger');
			}
		});

	const saveRouting = () => {
		if (!cfg) return;
		const err = validateRoutingConfig(cfg);
		if (err) {
			const msg = err.invalid ? tr(err.key, { ip: err.invalid }) : tr(err.key);
			setError(new Error(msg));
			return;
		}
		return commitConfigPatch(
			{
				outbound_mode: cfg.outbound_mode,
				routing_mode: cfg.routing_mode,
				proxy_mode: cfg.proxy_mode,
				proxy_router: cfg.proxy_router,
				allow_lan: cfg.allow_lan,
				ipv6_dns_mode: cfg.ipv6_dns_mode,
				block_quic: cfg.block_quic,
				dns_domestic: cfg.dns_domestic.trim(),
				dns_remote: cfg.dns_remote.trim(),
				direct_domains: cfg.direct_domains,
				proxy_domains: cfg.proxy_domains,
				direct_ips: cfg.direct_ips,
				proxy_ips: cfg.proxy_ips,
			},
			devicesDirty,
		);
	};

	const saveDevices = () => {
		if (!cfg) return;
		const err = validateDeviceConfig(cfg.device_mode, cfg.device_ips);
		if (err) {
			const msg = err.invalid ? tr(err.key, { ip: err.invalid }) : tr(err.key);
			setError(new Error(msg));
			return;
		}
		return commitConfigPatch(
			{
				device_mode: cfg.device_mode,
				device_ips: cfg.device_ips,
			},
			routingDirty,
		);
	};

	const discardRouting = () => {
		if (!savedCfg) return;
		if (!devicesDirty) {
			resetDraft();
			return;
		}
		setDraft(prev => ({
			...prev,
			outbound_mode: savedCfg.outbound_mode,
			routing_mode: savedCfg.routing_mode,
			proxy_mode: savedCfg.proxy_mode,
			proxy_router: savedCfg.proxy_router,
			allow_lan: savedCfg.allow_lan,
			ipv6_dns_mode: savedCfg.ipv6_dns_mode,
			block_quic: savedCfg.block_quic,
			dns_domestic: savedCfg.dns_domestic,
			dns_remote: savedCfg.dns_remote,
			direct_domains: savedCfg.direct_domains,
			proxy_domains: savedCfg.proxy_domains,
			direct_ips: savedCfg.direct_ips,
			proxy_ips: savedCfg.proxy_ips,
		}));
	};

	const discardDevices = () => {
		if (!savedCfg) return;
		if (!routingDirty) {
			resetDraft();
			return;
		}
		setDraft(prev => ({
			...prev,
			device_mode: savedCfg.device_mode,
			device_ips: savedCfg.device_ips,
		}));
	};

	const handleSaveNode = async (draft: Omit<HomeProxyNode, 'id'>, editingId: string | null) => {
		await busy.runBusy('save-node', async () => {
			await api.action('save_node', editingId ? { ...draft, id: editingId } : draft);
			if (
				isActive &&
				(savedCfg?.outbound_mode === 'urltest' ||
					(editingId != null && savedCfg?.active_node === editingId))
			) {
				await api.action('apply');
			}
			setEditingNode(null);
			setShowNodeDrawer(false);
			pushToast(tr(editingId ? 'nodes.updated' : 'nodes.added'), 'success');
			await loadAll(false);
		});
	};

	const handleImportLinks = async (text: string) => {
		await busy.runBusy('save-node', async () => {
			const res = await api.action<{ imported: number }>('import_links', { text });
			if (isActive && savedCfg?.outbound_mode === 'urltest') {
				await api.action('apply');
			}
			setEditingNode(null);
			setShowNodeDrawer(false);
			pushToast(tr('nodes.imported_count', { count: res.imported ?? 1 }), 'success');
			await loadAll(false);
		});
	};

	const handleTestConnectivity = () =>
		busy.runBusy('connectivity', async () => {
			try {
				const res = await api.action<{ ok: boolean; latency_ms: number }>('test_connectivity');
				if (res.ok) {
					pushToast(tr('status.connectivity_ok', { ms: res.latency_ms }), 'success');
				} else {
					pushToast(tr('status.connectivity_fail'), 'warning');
				}
			} catch (err) {
				pushToast(errorText(err), 'danger');
			}
		});

	const handleSelectNode = (id: string) =>
		busy.runBusy(`node:${id}`, async () => {
			setError(null);
			try {
				await api.action('select_node', { id });
				pushToast(tr('status.applied'), 'success');
				await loadAll(false);
			} catch (err) {
				setError(err);
				pushToast(errorText(err), 'danger');
			}
		});

	const executeDelete = () =>
		busy.runBusy('delete', async () => {
			if (!confirmDelete) return;
			const kind = confirmDelete.kind;
			setConfirmError(null);
			try {
				if (kind === 'node') {
					await api.action('delete_node', { id: confirmDelete.id });
				} else {
					await api.action('delete_subscription', { id: confirmDelete.id });
				}
				setConfirmDelete(null);
				pushToast(tr(kind === 'sub' ? 'subs.deleted' : 'nodes.deleted'), 'success');
				await loadAll(false);
			} catch (err) {
				const msg = errorText(err);
				setConfirmError(msg);
				pushToast(msg, 'danger');
			}
		});

	const handleChangeSubSchedule = (sub_schedule: SubSchedule) =>
		busy.runBusy('sub-sched', async () => {
			setError(null);
			try {
				await api.action('save_sub_schedule', { sub_schedule });
				if (savedCfg) {
					const nextSaved = { ...savedCfg, sub_schedule };
					if (!routingDirty && !devicesDirty) {
						markSaved(nextSaved);
					} else {
						syncFromServer(nextSaved, false);
						setDraft(prev => ({ ...prev, sub_schedule }));
					}
				}
				pushToast(tr('subs.schedule_saved'), 'success');
			} catch (err) {
				setError(err);
				pushToast(errorText(err), 'danger');
			}
		});

	const handleChangeRulesSchedule = (rules_schedule: SubSchedule) =>
		busy.runBusy('rules-sched', async () => {
			setError(null);
			try {
				await api.action('save_rules_schedule', { rules_schedule });
				if (savedCfg) {
					const nextSaved = { ...savedCfg, rules_schedule };
					if (!routingDirty && !devicesDirty) {
						markSaved(nextSaved);
					} else {
						syncFromServer(nextSaved, false);
						setDraft(prev => ({ ...prev, rules_schedule }));
					}
				}
				pushToast(tr('rules.schedule_saved'), 'success');
			} catch (err) {
				setError(err);
				pushToast(errorText(err), 'danger');
			}
		});

	const handleSaveSub = async (
		id: string | null,
		name: string,
		url: string,
		syncAfter = false,
	): Promise<boolean> => {
		let ok = false;
		await busy.runBusy('save-sub', async () => {
			setError(null);
			try {
				await api.action('save_subscription', id ? { id, name, url } : { name, url });
				ok = true;
				pushToast(tr(id ? 'subs.updated' : 'subs.added'), 'success');
				await loadAll(false);
			} catch (err) {
				setError(err);
				pushToast(errorText(err), 'danger');
			}
		});
		if (ok && syncAfter && mountedRef.current) {
			startSyncSubsStream();
		}
		return ok;
	};

	const startSyncSubsStream = () => {
		subCloseRef.current?.();
		subTerminalRef.current = false;
		setSubSyncStatus('running');
		setSubSyncError(null);
		setSubSyncPercent(0);
		setSubSyncLogs([]);
		const handle = api.streamAction('sync_subscriptions_stream', {
			onFrame(frame) {
				if (frame.type === 'progress') {
					const pct = typeof frame.percent === 'number' ? frame.percent : 0;
					setSubSyncPercent(pct);
					if (typeof frame.message === 'string') {
						setSubSyncLogs(prev => [...prev, `[${pct}%] ${frame.message}`]);
					}
				} else if (frame.type === 'log' && typeof frame.line === 'string') {
					setSubSyncLogs(prev => [...prev, frame.line as string]);
				} else if (frame.type === 'done') {
					subTerminalRef.current = true;
					setSubSyncPercent(100);
					setSubSyncStatus('done');
					const data = (frame.data ?? {}) as { synced?: number; imported?: number };
					const msg = tr('subs.synced', {
						synced: data.synced ?? 0,
						imported: data.imported ?? 0,
					});
					setSubSyncLogs(prev => [...prev, msg]);
					pushToast(msg, 'success');
					void loadAll(false);
				} else if (frame.type === 'error' && typeof frame.message === 'string') {
					subTerminalRef.current = true;
					setSubSyncStatus('error');
					setSubSyncError(frame.message);
					setSubSyncLogs(prev => [...prev, `[error] ${frame.message}`]);
					pushToast(frame.message, 'danger');
				}
			},
			onClose() {
				if (!subTerminalRef.current) {
					setSubSyncStatus('error');
					setSubSyncError(tr('stream.failed'));
				}
			},
			onError(msg) {
				subTerminalRef.current = true;
				setSubSyncStatus('error');
				setSubSyncError(msg);
				setSubSyncLogs(prev => [...prev, `[error] ${msg}`]);
			},
		});
		subCloseRef.current = handle.close;
	};

	const handleTestNode = (id: string) =>
		busy.runBusy(`node:${id}`, async () => {
			try {
				const res = await api.action<{ reachable?: boolean; ok?: boolean; latency_ms: number }>(
					'test_node',
					{ id },
				);
				if (!mountedRef.current) return;
				const ok = Boolean(res.reachable ?? res.ok);
				setLatencies(prev => ({
					...prev,
					[id]: { ok, ms: Number(res.latency_ms) || 0 },
				}));
			} catch (err) {
				if (mountedRef.current) setError(err);
			}
		});

	const handleTestAllNodes = async () => {
		if (nodes.length === 0 || testingAll) return;
		setTestingAll(true);
		let okCount = 0;
		const queue = [...nodes];
		const worker = async () => {
			while (queue.length > 0 && mountedRef.current) {
				const node = queue.shift();
				if (!node) break;
				try {
					const res = await api.action<{ reachable?: boolean; ok?: boolean; latency_ms: number }>(
						'test_node',
						{ id: node.id },
					);
					if (!mountedRef.current) return;
					const ok = Boolean(res.reachable ?? res.ok);
					if (ok) okCount += 1;
					setLatencies(prev => ({
						...prev,
						[node.id]: { ok, ms: Number(res.latency_ms) || 0 },
					}));
				} catch {
					if (!mountedRef.current) return;
					setLatencies(prev => ({ ...prev, [node.id]: { ok: false, ms: 0 } }));
				}
			}
		};
		try {
			const concurrency = Math.min(4, nodes.length);
			await Promise.all(Array.from({ length: concurrency }, () => worker()));
			if (mountedRef.current) {
				setLatencySortSeq(prev => prev + 1);
				pushToast(tr('nodes.test_all_done', { ok: okCount, total: nodes.length }), 'success');
			}
		} finally {
			if (mountedRef.current) setTestingAll(false);
		}
	};

	const loadRuntimeLogs = () =>
		busy.runBusy('logs', async () => {
			setError(null);
			try {
				const res = await api.action<{ lines: string[] }>('logs');
				setRuntimeLogs(res.lines ?? []);
				setLogsOpen(true);
			} catch (err) {
				setError(err);
				pushToast(errorText(err), 'danger');
			}
		});

	const runDiagnose = () =>
		busy.runBusy('diagnose', async () => {
			setError(null);
			try {
				const res = await api.action<{ checks: DiagnoseCheck[] }>('diagnose');
				setDiagChecks(res.checks ?? []);
			} catch (err) {
				setError(err);
			}
		});

	const startUpdateRules = () => {
		rulesCloseRef.current?.();
		rulesTerminalRef.current = false;
		setRulesStatus('running');
		setRulesError(null);
		setRulesPercent(0);
		setRulesLogs([]);
		const handle = api.streamAction('update_rules', {
			onFrame(frame) {
				if (frame.type === 'progress') {
					const pct = typeof frame.percent === 'number' ? frame.percent : 0;
					setRulesPercent(pct);
					if (typeof frame.message === 'string') {
						setRulesLogs(prev => [...prev, `[${pct}%] ${frame.message}`]);
					}
				} else if (frame.type === 'log' && typeof frame.line === 'string') {
					setRulesLogs(prev => [...prev, frame.line as string]);
				} else if (frame.type === 'done') {
					rulesTerminalRef.current = true;
					setRulesPercent(100);
					setRulesStatus('done');
					setRulesLogs(prev => [...prev, tr('stream.done')]);
					pushToast(tr('stream.done'), 'success');
					void loadAll(false);
				} else if (frame.type === 'error' && typeof frame.message === 'string') {
					rulesTerminalRef.current = true;
					setRulesStatus('error');
					setRulesError(frame.message);
					setRulesLogs(prev => [...prev, `[error] ${frame.message}`]);
					pushToast(frame.message, 'danger');
				}
			},
			onClose() {
				if (!rulesTerminalRef.current) {
					setRulesStatus('error');
					setRulesError(tr('stream.failed'));
				}
			},
			onError(msg) {
				rulesTerminalRef.current = true;
				setRulesStatus('error');
				setRulesError(msg);
				setRulesLogs(prev => [...prev, `[error] ${msg}`]);
			},
		});
		rulesCloseRef.current = handle.close;
	};

	const activeNodeId = savedCfg?.active_node ?? cfg?.active_node ?? '';
	const activeNodeLabel =
		nodes.find(n => n.id === activeNodeId)?.label ??
		(savedCfg?.server ? `${savedCfg.server}:${savedCfg.server_port}` : '');
	const canStart = nodes.length > 0 || Boolean(savedCfg?.server?.trim());
	const requiredRulesets = (status?.rulesets ?? []).filter(r => r.required);
	const readyRequiredRulesets = requiredRulesets.filter(r => r.exists).length;
	const subSchedule: SubSchedule = savedCfg?.sub_schedule ?? cfg?.sub_schedule ?? 'off';
	const deviceMode: DeviceMode = savedCfg?.device_mode ?? cfg?.device_mode ?? 'all';

	return (
		<div class="space-y-4">
			<PageHeader
				title={tr('title')}
				description={tr('subtitle')}
				badge={
					status && (
						<Badge tone={status.running ? 'success' : 'neutral'} dot={!status.running}>
							{tr(status.running ? 'status.singbox_running' : 'status.singbox_stopped', {
								version: status.singbox_version || '—',
							})}
						</Badge>
					)
				}
				actions={
					<button
						type="button"
						class={BTN_DEFAULT_CLS}
						disabled={loading}
						onClick={() => void loadAll(false)}
					>
						<RefreshIcon />
						{tr('action.refresh')}
					</button>
				}
			/>

			{error != null && (
				<ErrorBanner
					error={error}
					onRetry={() => void loadAll(false)}
					onDismiss={() => setError(null)}
				/>
			)}

			{loading && !status && <PageSkeleton cards={4} />}

			{status && (
				<div class="space-y-3">
					<StatusHero
						tone={status.running ? 'success' : 'neutral'}
						icon={<GlobeIcon />}
						title={status.running ? tr('status.running') : tr('status.stopped')}
						badge={tr(PROXY_MODE_KEYS[savedCfg?.proxy_mode ?? status.proxy_mode ?? 'redirect_tproxy'])}
						subtitle={
							!canStart && !status.running
								? tr('status.add_node_first')
								: [
										(savedCfg?.outbound_mode ?? status.outbound_mode) === 'urltest'
											? tr('status.outbound_urltest')
											: activeNodeLabel
												? tr('status.active_node', { name: activeNodeLabel })
												: '',
										status.running && status.rss_bytes > 0
											? formatBytes(status.rss_bytes)
											: '',
										status.running && status.uptime_secs > 0
											? tr('status.uptime', { duration: formatDuration(status.uptime_secs, locale) })
											: '',
									]
										.filter(Boolean)
										.join(' · ')
						}
						actions={
							<div class="flex flex-wrap gap-1.5">
								{status.running ? (
									<>
										<button
											type="button"
											disabled={busy.anyBusy}
											class={BTN_DEFAULT_CLS}
											onClick={() => void handleTestConnectivity()}
										>
											{tr('action.test_connectivity')}
										</button>
										<button
											type="button"
											disabled={busy.anyBusy}
											class={BTN_DEFAULT_CLS}
											onClick={() => void runService('stop')}
										>
											<SquareIcon />
											{tr('action.stop')}
										</button>
										<button
											type="button"
											disabled={busy.anyBusy || !canStart}
											title={!canStart ? tr('status.add_node_first') : undefined}
											class={BTN_DEFAULT_CLS}
											onClick={() => void runService('restart')}
										>
											<RefreshIcon />
											{tr('action.restart')}
										</button>
									</>
								) : (
									<button
										type="button"
										disabled={busy.anyBusy || !canStart}
										title={!canStart ? tr('status.add_node_first') : undefined}
										class={BTN_PRIMARY_CLS}
										onClick={() => void runService('start')}
									>
										<PlayIcon />
										{tr('action.start')}
									</button>
								)}
							</div>
						}
					/>

					{status.running &&
						status.rules_count === 0 &&
						savedCfg?.routing_mode !== 'global' &&
						savedCfg?.routing_mode !== 'direct' && (
							<Callout
								tone="warning"
								title={tr('status.rules_missing_title')}
								action={
									<button
										type="button"
										disabled={rulesStatus === 'running'}
										class={BTN_DEFAULT_SM_CLS}
										onClick={() => {
											setTab('maintenance');
											startUpdateRules();
										}}
									>
										{tr('action.update_rules')}
									</button>
								}
							>
								{tr('status.rules_missing_desc')}
							</Callout>
						)}

					<div class="grid grid-cols-2 gap-3 lg:grid-cols-4">
						<StatCard
							label={tr('card.nodes')}
							value={formatNumber(nodes.length)}
							unit={tr('card.unit_items')}
							sub={
								<span
									class="truncate"
									title={
										(savedCfg?.outbound_mode ?? status.outbound_mode) === 'urltest'
											? tr('outbound.urltest')
											: activeNodeLabel || tr('card.no_active_node')
									}
								>
									{(savedCfg?.outbound_mode ?? status.outbound_mode) === 'urltest'
										? tr('outbound.urltest')
										: activeNodeLabel || tr('card.no_active_node')}
								</span>
							}
							icon={<GlobeIcon />}
							onClick={() => setTab('nodes')}
							active={tab === 'nodes'}
						/>
						<StatCard
							label={tr('card.subscriptions')}
							value={formatNumber(subs.length)}
							unit={tr('card.unit_items')}
							sub={
								<span class="truncate">
									{tr('card.sub_schedule', { sched: tr(SUB_SCHEDULE_KEYS[subSchedule]) })}
								</span>
							}
							icon={<RssIcon />}
							onClick={() => setTab('subscriptions')}
							active={tab === 'subscriptions'}
						/>
						<StatCard
							label={tr('card.routing')}
							value={tr(ROUTING_MODE_KEYS[status.routing_mode])}
							sub={<span class="truncate">{tr(DEVICE_MODE_KEYS[deviceMode])}</span>}
							icon={<RouteIcon />}
							onClick={() => setTab('routing')}
							active={tab === 'routing' || tab === 'devices'}
						/>
						<StatCard
							label={tr('card.rulesets')}
							value={
								requiredRulesets.length > 0
									? `${readyRequiredRulesets} / ${requiredRulesets.length}`
									: formatNumber(status.rules_count)
							}
							tone={
								requiredRulesets.length > 0 && readyRequiredRulesets < requiredRulesets.length
									? 'warning'
									: 'normal'
							}
							sub={
								<span class="truncate">
									{status.rules_count > 0
										? tr('status.rules_count', { count: status.rules_count })
										: tr('rules.status_missing')}
								</span>
							}
							icon={<LayersIcon />}
							onClick={() => setTab('maintenance')}
							active={tab === 'maintenance'}
						/>
					</div>
				</div>
			)}

			{status && (
				<>
					<Tabs
						items={[
							{ id: 'nodes', label: tr('tab.nodes'), count: nodes.length },
							{ id: 'subscriptions', label: tr('tab.subscriptions'), count: subs.length },
							{ id: 'routing', label: tr('tab.routing') },
							{ id: 'devices', label: tr('tab.devices') },
							{ id: 'maintenance', label: tr('tab.maintenance') },
						]}
						active={tab}
						onChange={next => setTab(next as HomeProxyTab)}
					/>

					{tab === 'nodes' && (
						<NodesTab
							tr={tr}
							nodes={nodes}
							activeNodeId={activeNodeId}
							latencies={latencies}
							autoSortLatencySeq={latencySortSeq}
							testingAll={testingAll}
							busy={busy.anyBusy}
							isBusy={busy.isBusy}
							onAdd={() => {
								setEditingNode(null);
								setShowNodeDrawer(true);
							}}
							onEdit={node => {
								setEditingNode(node);
								setShowNodeDrawer(true);
							}}
							onSelect={id => void handleSelectNode(id)}
							onTestNode={id => void handleTestNode(id)}
							onTestAll={() => void handleTestAllNodes()}
							onDelete={node => {
								setConfirmError(null);
								setConfirmDelete({ kind: 'node', id: node.id, label: node.label });
							}}
						/>
					)}

					{tab === 'subscriptions' && (
						<SubscriptionsTab
							tr={tr}
							subs={subs}
							subSchedule={savedCfg?.sub_schedule ?? cfg?.sub_schedule ?? 'off'}
							busy={busy.anyBusy}
							syncStatus={subSyncStatus}
							syncPercent={subSyncPercent}
							syncLogs={subSyncLogs}
							syncError={subSyncError}
							onClearSyncLog={() => {
								setSubSyncStatus('idle');
								setSubSyncError(null);
								setSubSyncLogs([]);
							}}
							onChangeSchedule={sched => void handleChangeSubSchedule(sched)}
							onSaveSub={handleSaveSub}
							onSyncSubs={startSyncSubsStream}
							onDeleteSub={sub => {
								setConfirmError(null);
								setConfirmDelete({ kind: 'sub', id: sub.id, label: sub.name });
							}}
						/>
					)}

					{tab === 'routing' && cfg && (
						<RoutingTab
							tr={tr}
							cfg={cfg}
							dirty={routingDirty}
							running={isActive}
							busy={busy.anyBusy}
							onChange={setDraft}
							onDiscard={discardRouting}
							onApply={() => void saveRouting()}
						/>
					)}

					{tab === 'devices' && cfg && (
						<DevicesTab
							tr={tr}
							cfg={cfg}
							dirty={devicesDirty}
							running={isActive}
							busy={busy.anyBusy}
							onChange={setDraft}
							onDiscard={discardDevices}
							onApply={() => void saveDevices()}
						/>
					)}

					{tab === 'maintenance' && (
						<MaintenanceTab
							tr={tr}
							busy={busy.anyBusy}
							proxyRunning={status.running}
							rulesetDir={status.ruleset_dir ?? ''}
							rulesets={status.rulesets ?? []}
							rulesSchedule={savedCfg?.rules_schedule ?? cfg?.rules_schedule ?? 'off'}
							diagChecks={diagChecks}
							streamStatus={rulesStatus}
							streamPercent={rulesPercent}
							streamLogs={rulesLogs}
							streamError={rulesError}
							runtimeLogs={runtimeLogs}
							logsOpen={logsOpen}
							logsLoading={busy.isBusy('logs')}
							onChangeRulesSchedule={sched => void handleChangeRulesSchedule(sched)}
							onUpdateRules={startUpdateRules}
							onDiagnose={() => void runDiagnose()}
							onLoadLogs={() => void loadRuntimeLogs()}
							onClearStream={() => {
								setRulesStatus('idle');
								setRulesError(null);
								setRulesLogs([]);
							}}
							onClearRuntimeLogs={() => {
								setRuntimeLogs([]);
								setLogsOpen(false);
							}}
						/>
					)}
				</>
			)}

			<NodeDrawer
				tr={tr}
				open={showNodeDrawer}
				editingNode={editingNode}
				busy={busy.isBusy('save-node')}
				onClose={() => {
					setShowNodeDrawer(false);
					setEditingNode(null);
				}}
				onSave={handleSaveNode}
				onImportLinks={handleImportLinks}
			/>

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
				busy={busy.isBusy('delete')}
				error={confirmError}
				onCancel={() => {
					setConfirmError(null);
					setConfirmDelete(null);
				}}
				onConfirm={() => void executeDelete()}
			/>
		</div>
	);
}
