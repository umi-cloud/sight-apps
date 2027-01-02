import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import './page.css';
import {
	BTN_DEFAULT_CLS,
	BTN_PRIMARY_CLS,
	Badge,
	Callout,
	ErrorBanner,
	PageHeader,
	PageSkeleton,
	StatCard,
	StatusHero,
	StreamTaskPanel,
	Tabs,
	createAppApi,
	createTranslator,
	errorText,
	formatBytes,
	formatDuration,
	formatNumber,
	getLocale,
	pushToast,
	useBusySet,
	useDraftConfig,
	usePageRefresh,
	useQueryTab,
	useRequestSeq,
	type AppMountProps,
	type StreamTaskStatus,
} from '@sight/sdk';
import { AddTaskDrawer, type AddTorrentPayload, type AddUriPayload } from './components/AddTaskDrawer';
import { TaskDetailDrawer } from './components/TaskDetailDrawer';
import {
	ArrowDownIcon,
	ArrowUpIcon,
	DownloadCloudIcon,
	HardDriveIcon,
	ListIcon,
	PlusIcon,
	PowerIcon,
	RefreshIcon,
} from './icons';
import {
	formatSpeedBytes,
	isConfigDirty,
	splitUnitText,
	validateConfigDraft,
	type Aria2Config,
	type Aria2Status,
	type Aria2Task,
	type Aria2TaskDetail,
	type Aria2TasksResponse,
} from './logic';
import { SettingsTab } from './tabs/SettingsTab';
import { TasksTab, type TaskGroup } from './tabs/TasksTab';

const api = createAppApi('aria2');
type Aria2Tab = 'tasks' | 'settings';
const ARIA2_TABS: readonly Aria2Tab[] = ['tasks', 'settings'];

export default function Aria2AppPage({ dict }: AppMountProps) {
	const tr = createTranslator(dict);
	const loc = getLocale();

	const [tab, setTab] = useQueryTab<Aria2Tab>(ARIA2_TABS, 'tasks');
	const [taskGroup, setTaskGroup] = useState<TaskGroup>('active');
	const [status, setStatus] = useState<Aria2Status | null>(null);
	const [activeTasks, setActiveTasks] = useState<Aria2Task[]>([]);
	const [waitingTasks, setWaitingTasks] = useState<Aria2Task[]>([]);
	const [stoppedTasks, setStoppedTasks] = useState<Aria2Task[]>([]);
	const {
		saved: savedCfg,
		draft: cfg,
		syncFromServer,
		setDraft,
		resetDraft,
		markSaved,
	} = useDraftConfig<Aria2Config>();

	const [loading, setLoading] = useState(true);
	const [tasksLoading, setTasksLoading] = useState(false);
	const [error, setError] = useState<unknown>(null);
	const busy = useBusySet();
	const reqSeq = useRequestSeq();

	const [addOpen, setAddOpen] = useState(false);
	const [detailGid, setDetailGid] = useState<string | null>(null);
	const [detailData, setDetailData] = useState<Aria2TaskDetail | null>(null);
	const [detailLoading, setDetailLoading] = useState(false);
	const [detailError, setDetailError] = useState<string | null>(null);

	const [streamStatus, setStreamStatus] = useState<StreamTaskStatus>('idle');
	const [streamError, setStreamError] = useState<string | null>(null);
	const [streamPercent, setStreamPercent] = useState(0);
	const [streamLogs, setStreamLogs] = useState<string[]>([]);
	const closeStreamRef = useRef<(() => void) | null>(null);
	const streamTerminalRef = useRef(false);

	const [runtimeLogs, setRuntimeLogs] = useState<string[]>([]);
	const [logsOpen, setLogsOpen] = useState(false);
	const [logsLoading, setLogsLoading] = useState(false);

	const loadTasks = useCallback(async (silent = false) => {
		if (!silent) setTasksLoading(true);
		try {
			const res = await api.action<Aria2TasksResponse>('tasks');
			setActiveTasks(res.active ?? []);
			setWaitingTasks(res.waiting ?? []);
			setStoppedTasks(res.stopped ?? []);
			setStatus(prev =>
				prev
					? {
							...prev,
							running: res.running,
							rpc_reachable: res.running,
							download_speed: res.global.download_speed,
							upload_speed: res.global.upload_speed,
							num_active: res.global.num_active,
							num_waiting: res.global.num_waiting,
							num_stopped: res.global.num_stopped,
						}
					: prev,
			);
		} catch (err) {
			if (!silent) setError(err);
		} finally {
			if (!silent) setTasksLoading(false);
		}
	}, []);

	const loadAll = useCallback(
		async (forceDraft = false) => {
			const seq = reqSeq.next();
			setLoading(true);
			setError(null);
			try {
				const [st, c] = await Promise.all([
					api.action<Aria2Status>('status'),
					api.action<Aria2Config>('get_config'),
				]);
				if (!reqSeq.isCurrent(seq)) return;
				setStatus(st);
				syncFromServer(c, forceDraft);
				if (st.running) {
					const tRes = await api.action<Aria2TasksResponse>('tasks');
					if (!reqSeq.isCurrent(seq)) return;
					setActiveTasks(tRes.active ?? []);
					setWaitingTasks(tRes.waiting ?? []);
					setStoppedTasks(tRes.stopped ?? []);
				} else {
					setActiveTasks([]);
					setWaitingTasks([]);
					setStoppedTasks([]);
				}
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
		void loadAll(true);
		return () => {
			closeStreamRef.current?.();
		};
	}, [loadAll]);

	// 仅在服务运行且位于任务页、标签页可见时按 2.5 秒轻轮询，切后台或切配置页自动停轮询
	useEffect(() => {
		if (!status?.running || tab !== 'tasks') return;
		const timer = window.setInterval(() => {
			if (typeof document !== 'undefined' && document.hidden) return;
			void loadTasks(true);
		}, 2500);
		return () => window.clearInterval(timer);
	}, [status?.running, tab, loadTasks]);

	const dirty = isConfigDirty(savedCfg, cfg);
	const updatingTrackers = streamStatus === 'running';
	const lockMutations = busy.anyBusy || updatingTrackers;

	const handleService = (op: 'start' | 'stop' | 'restart') =>
		busy.runBusy('service', async () => {
			setError(null);
			try {
				await api.action('service', { op });
				pushToast(
					tr(
						op === 'stop'
							? 'status.stopped_ok'
							: op === 'restart'
								? 'status.restarted_ok'
								: 'status.started_ok',
					),
					'success',
				);
				await loadAll(false);
			} catch (err) {
				setError(err);
				pushToast(errorText(err), 'danger');
			}
		});

	const handleSaveConfig = () => {
		if (!cfg) return;
		const err = validateConfigDraft(cfg);
		if (err) {
			setError(new Error(tr(err.key)));
			return;
		}
		void busy.runBusy('save', async () => {
			setError(null);
			try {
				const res = await api.action<{ ok: boolean; reloaded?: string }>('save_config', cfg);
				markSaved(cfg);
				pushToast(
					tr(res.reloaded === 'restart' ? 'status.saved_restarted' : 'status.saved'),
					'success',
				);
				await loadAll(false);
			} catch (e) {
				setError(e);
				pushToast(errorText(e), 'danger');
			}
		});
	};

	const handleRegenerateSecret = () =>
		busy.runBusy('regen-secret', async () => {
			setError(null);
			try {
				const res = await api.action<{ ok: boolean; rpc_secret: string }>('regenerate_secret');
				if (savedCfg) {
					const nextSaved = { ...savedCfg, rpc_secret: res.rpc_secret };
					if (dirty) {
						setDraft(prev => ({ ...prev, rpc_secret: res.rpc_secret }));
						syncFromServer(nextSaved, false);
					} else {
						markSaved(nextSaved);
					}
				}
				pushToast(tr('status.secret_regenerated'), 'success');
			} catch (err) {
				setError(err);
				pushToast(errorText(err), 'danger');
			}
		});

	const handleAddLinks = async (payload: AddUriPayload): Promise<boolean> => {
		let ok = false;
		await busy.runBusy('add-uri', async () => {
			setError(null);
			try {
				const res = await api.action<{ added: number; errors?: string[] }>('add_uri', payload);
				ok = true;
				pushToast(tr('status.tasks_added', { count: res.added }), 'success');
				await loadTasks(false);
			} catch (err) {
				pushToast(errorText(err), 'danger');
			}
		});
		return ok;
	};

	const handleAddTorrent = async (payload: AddTorrentPayload): Promise<boolean> => {
		let ok = false;
		await busy.runBusy('add-torrent', async () => {
			setError(null);
			try {
				await api.action('add_torrent', payload);
				ok = true;
				pushToast(tr('status.tasks_added', { count: 1 }), 'success');
				await loadTasks(false);
			} catch (err) {
				pushToast(errorText(err), 'danger');
			}
		});
		return ok;
	};

	const handleTaskAction = (
		op:
			| 'pause'
			| 'unpause'
			| 'remove'
			| 'remove_files'
			| 'retry'
			| 'pause_all'
			| 'unpause_all'
			| 'purge_stopped',
		gid?: string,
	) =>
		busy.runBusy(`task-${op}`, async () => {
			setError(null);
			try {
				await api.action('task_action', gid ? { op, gid } : { op });
				if (op === 'remove' || op === 'remove_files') {
					pushToast(
						tr(op === 'remove_files' ? 'status.deleted_with_files' : 'status.removed'),
						'success',
					);
				} else if (op === 'purge_stopped') {
					pushToast(tr('status.purged'), 'success');
				} else if (op === 'retry') {
					pushToast(tr('status.retried'), 'success');
				}
				await loadTasks(true);
			} catch (err) {
				setError(err);
				pushToast(errorText(err), 'danger');
			}
		});

	const handleInspectTask = async (gid: string) => {
		setDetailGid(gid);
		setDetailData(null);
		setDetailError(null);
		setDetailLoading(true);
		try {
			const res = await api.action<Aria2TaskDetail>('task_detail', { gid });
			setDetailData(res);
		} catch (err) {
			setDetailError(errorText(err));
		} finally {
			setDetailLoading(false);
		}
	};

	const handleUpdateTrackers = async () => {
		if (lockMutations) return;
		if (dirty && cfg) {
			const vErr = validateConfigDraft(cfg);
			if (vErr) {
				setError(new Error(tr(vErr.key)));
				return;
			}
			let savedOk = false;
			await busy.runBusy('save-trackers', async () => {
				try {
					await api.action('save_config', {
						tracker_source: cfg.tracker_source,
						tracker_custom_urls: cfg.tracker_custom_urls,
						tracker_schedule: cfg.tracker_schedule,
					});
					if (savedCfg) {
						const nextSaved = {
							...savedCfg,
							tracker_source: cfg.tracker_source,
							tracker_custom_urls: cfg.tracker_custom_urls,
							tracker_schedule: cfg.tracker_schedule,
						};
						syncFromServer(nextSaved, false);
					}
					savedOk = true;
				} catch (err) {
					setError(err);
					pushToast(errorText(err), 'danger');
				}
			});
			if (!savedOk) return;
		}
		closeStreamRef.current?.();
		streamTerminalRef.current = false;
		setStreamStatus('running');
		setStreamError(null);
		setStreamPercent(0);
		setStreamLogs([]);
		const handle = api.streamAction('update_trackers', {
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
					streamTerminalRef.current = true;
					setStreamPercent(100);
					setStreamStatus('done');
					const data = (frame.data ?? {}) as { count?: number };
					const msg = tr('stream.done_count', { count: data.count ?? 0 });
					setStreamLogs(prev => [...prev, msg]);
					pushToast(msg, 'success');
					void loadAll(false);
				} else if (frame.type === 'error' && typeof frame.message === 'string') {
					streamTerminalRef.current = true;
					setStreamStatus('error');
					setStreamError(frame.message);
					setStreamLogs(prev => [...prev, `[error] ${frame.message}`]);
					pushToast(frame.message, 'danger');
				}
			},
			onClose() {
				if (!streamTerminalRef.current) {
					setStreamStatus('error');
					setStreamError(tr('stream.failed'));
				}
			},
			onError(msg) {
				streamTerminalRef.current = true;
				setStreamStatus('error');
				setStreamError(msg);
				setStreamLogs(prev => [...prev, `[error] ${msg}`]);
			},
		});
		closeStreamRef.current = handle.close;
	};

	const handleLoadLogs = async () => {
		setLogsOpen(true);
		setLogsLoading(true);
		try {
			const res = await api.action<{ lines: string[] }>('logs', { lines: 200 });
			setRuntimeLogs(res.lines ?? []);
		} catch (err) {
			pushToast(errorText(err), 'danger');
		} finally {
			setLogsLoading(false);
		}
	};

	const heroSubtitle = (() => {
		if (!status) return '';
		const parts: string[] = [];
		if (status.running) {
			if (status.rss_bytes > 0) parts.push(formatBytes(status.rss_bytes));
			if (status.uptime_secs > 0) {
				parts.push(tr('status.uptime', { time: formatDuration(status.uptime_secs, loc) }));
			}
			parts.push(tr('status.dir_summary', { dir: status.download_dir }));
			if (status.trackers_count > 0) {
				parts.push(tr('trackers.count_badge', { count: status.trackers_count }));
			}
		} else {
			parts.push(tr('status.dir_summary', { dir: status.download_dir }));
		}
		return parts.join(' · ');
	})();

	const activeAndWaitingCount = (status?.num_active ?? 0) + (status?.num_waiting ?? 0);
	const activeUploadCount = activeTasks.filter(item => item.upload_speed > 0).length;
	const failedCount = stoppedTasks.filter(item => item.status === 'error').length;
	const dlLimit = savedCfg?.max_overall_download_limit?.trim() || '';
	const ulLimit = savedCfg?.max_overall_upload_limit?.trim() || '';
	const dlSpeedParts = status?.running
		? splitUnitText(formatSpeedBytes(status.download_speed))
		: { value: '—' };
	const ulSpeedParts = status?.running
		? splitUnitText(formatSpeedBytes(status.upload_speed))
		: { value: '—' };
	const storageParts =
		status && status.total_bytes > 0
			? splitUnitText(formatBytes(status.free_bytes))
			: { value: '—' };
	const storageUsedPct =
		status && status.total_bytes > 0
			? Math.min(
					100,
					Math.max(0, Math.round(((status.total_bytes - status.free_bytes) / status.total_bytes) * 100)),
				)
			: null;
	const storageTone =
		storageUsedPct != null && storageUsedPct >= 90
			? 'danger'
			: status?.download_dir_on_flash || (storageUsedPct != null && storageUsedPct >= 80)
				? 'warning'
				: 'normal';

	const openTaskGroup = (nextGroup: TaskGroup) => {
		setTab('tasks');
		setTaskGroup(nextGroup);
	};

	return (
		<div class="space-y-4">
			<PageHeader
				title={tr('title')}
				description={tr('subtitle')}
				badge={
					status?.version ? <Badge tone="info">{`Aria2 ${status.version}`}</Badge> : undefined
				}
				actions={
					<div class="flex flex-wrap items-center gap-2">
						{status?.running && (
							<button
								type="button"
								class={BTN_PRIMARY_CLS}
								disabled={lockMutations}
								onClick={() => setAddOpen(true)}
							>
								<PlusIcon />
								{tr('action.new_task')}
							</button>
						)}
						<button
							type="button"
							class={BTN_DEFAULT_CLS}
							disabled={loading}
							onClick={() => void loadAll(false)}
						>
							<RefreshIcon />
							{tr('action.refresh')}
						</button>
					</div>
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

			{status && !status.binary_found && (
				<Callout tone="danger" title={tr('warn.binary_missing_title')}>
					{tr('warn.binary_missing_desc')}
				</Callout>
			)}

			{status && status.binary_found && status.download_dir_on_flash && (
				<Callout
					tone="warning"
					title={tr('warn.flash_dir_title')}
					action={
						tab !== 'settings' ? (
							<button
								type="button"
								class={BTN_DEFAULT_CLS}
								onClick={() => setTab('settings')}
							>
								{tr('action.go_settings')}
							</button>
						) : undefined
					}
				>
					{tr('warn.flash_dir_desc', { dir: status.download_dir })}
				</Callout>
			)}

			{status && (
				<div class="space-y-2.5">
					<StatusHero
						tone={!status.running ? 'neutral' : status.rpc_reachable ? 'success' : 'warning'}
						icon={<DownloadCloudIcon />}
						title={
							!status.running
								? tr('status.stopped')
								: status.rpc_reachable
									? tr('status.running')
									: tr('status.rpc_starting')
						}
						badge={
							status.running
								? tr(status.rpc_allow_lan ? 'status.rpc_lan' : 'status.rpc_local', {
										port: status.rpc_port,
									})
								: undefined
						}
						subtitle={heroSubtitle}
						actions={
							<div class="flex flex-wrap items-center gap-1.5">
								{status.running ? (
									<>
										<button
											type="button"
											class={BTN_DEFAULT_CLS}
											disabled={lockMutations}
											onClick={() => void handleService('restart')}
										>
											<RefreshIcon />
											{tr('action.restart')}
										</button>
										<button
											type="button"
											class={BTN_DEFAULT_CLS}
											disabled={lockMutations}
											onClick={() => void handleService('stop')}
										>
											<PowerIcon />
											{tr('action.stop')}
										</button>
									</>
								) : (
									<button
										type="button"
										class={BTN_PRIMARY_CLS}
										disabled={lockMutations || !status.binary_found}
										onClick={() => void handleService('start')}
									>
										<PowerIcon />
										{tr('action.start')}
									</button>
								)}
							</div>
						}
					/>

					<StreamTaskPanel
						status={streamStatus}
						percent={streamPercent}
						titleRunning={tr('stream.running', { percent: streamPercent })}
						titleDone={tr('stream.done')}
						titleError={tr('stream.failed')}
						logs={streamLogs}
						errorMessage={streamError}
						closeLabel={tr('action.clear')}
						onClose={() => {
							setStreamStatus('idle');
							setStreamError(null);
							setStreamLogs([]);
						}}
					/>

					<div class="grid grid-cols-2 gap-3 lg:grid-cols-4">
						<StatCard
							label={tr('card.download_speed')}
							value={dlSpeedParts.value}
							unit={dlSpeedParts.unit}
							sub={
								<span class="truncate">
									{!status.running
										? tr('status.stopped')
										: dlLimit
											? tr('card.dl_limit_sub', { active: status.num_active, limit: dlLimit })
											: tr('card.dl_active_sub', { active: status.num_active })}
								</span>
							}
							icon={<ArrowDownIcon />}
							onClick={() => openTaskGroup('active')}
						/>
						<StatCard
							label={tr('card.upload_speed')}
							value={ulSpeedParts.value}
							unit={ulSpeedParts.unit}
							sub={
								<span class="truncate">
									{!status.running
										? tr('status.stopped')
										: ulLimit
											? tr('card.ul_limit_sub', { limit: ulLimit })
											: activeUploadCount > 0
												? tr('card.ul_active_sub', { count: activeUploadCount })
												: tr('card.limit_none')}
								</span>
							}
							icon={<ArrowUpIcon />}
							onClick={() => openTaskGroup('active')}
						/>
						<StatCard
							label={tr('card.queue')}
							value={status.running ? formatNumber(activeAndWaitingCount) : '—'}
							unit={status.running ? tr('card.unit_tasks') : undefined}
							sub={
								<span class="truncate">
									{!status.running
										? tr('card.queue_idle')
										: failedCount > 0
											? tr('card.queue_failed_sub', {
													waiting: status.num_waiting,
													stopped: status.num_stopped,
													failed: failedCount,
												})
											: tr('card.queue_sub', {
													waiting: status.num_waiting,
													stopped: status.num_stopped,
												})}
								</span>
							}
							tone={status.running && failedCount > 0 ? 'warning' : 'normal'}
							icon={<ListIcon />}
							onClick={() =>
								openTaskGroup(
									status.num_active > 0
										? 'active'
										: status.num_waiting > 0
											? 'waiting'
											: status.num_stopped > 0
												? 'stopped'
												: 'active',
								)
							}
							active={tab === 'tasks'}
						/>
						<StatCard
							label={tr('card.storage')}
							value={storageParts.value}
							unit={storageParts.unit}
							sub={
								<span class="truncate" title={status.download_dir}>
									{status.total_bytes > 0
										? tr('card.storage_sub', { total: formatBytes(status.total_bytes) })
										: status.download_dir}
								</span>
							}
							progress={storageUsedPct}
							tone={storageTone}
							icon={<HardDriveIcon />}
							onClick={() => setTab('settings')}
							active={tab === 'settings'}
						/>
					</div>
				</div>
			)}

			{status && (
				<>
					<Tabs
						items={[
							{
								id: 'tasks',
								label: tr('tab.tasks'),
								count: status.running ? activeAndWaitingCount : undefined,
							},
							{ id: 'settings', label: tr('tab.settings') },
						]}
						active={tab}
						onChange={next => setTab(next as Aria2Tab)}
					/>

					{tab === 'tasks' && (
						<TasksTab
							tr={tr}
							running={status.running}
							loading={tasksLoading}
							busy={lockMutations}
							group={taskGroup}
							onChangeGroup={setTaskGroup}
							activeTasks={activeTasks}
							waitingTasks={waitingTasks}
							stoppedTasks={stoppedTasks}
							onOpenAdd={() => setAddOpen(true)}
							onInspectTask={gid => void handleInspectTask(gid)}
							onTaskAction={handleTaskAction}
							onStartService={() => void handleService('start')}
						/>
					)}

					{tab === 'settings' && cfg && (
						<SettingsTab
							tr={tr}
							cfg={cfg}
							status={status}
							dirty={dirty}
							busy={lockMutations}
							updatingTrackers={updatingTrackers}
							runtimeLogs={runtimeLogs}
							logsOpen={logsOpen}
							logsLoading={logsLoading}
							onChange={setDraft}
							onDiscard={resetDraft}
							onSave={handleSaveConfig}
							onRegenerateSecret={handleRegenerateSecret}
							onUpdateTrackers={() => void handleUpdateTrackers()}
							onLoadLogs={() => void handleLoadLogs()}
							onClearLogs={() => {
								setLogsOpen(false);
								setRuntimeLogs([]);
							}}
						/>
					)}
				</>
			)}

			<AddTaskDrawer
				open={addOpen}
				defaultDir={savedCfg?.download_dir ?? status?.download_dir ?? '/mnt'}
				busy={lockMutations}
				tr={tr}
				onClose={() => setAddOpen(false)}
				onSubmitLinks={handleAddLinks}
				onSubmitTorrent={handleAddTorrent}
			/>

			<TaskDetailDrawer
				open={detailGid != null}
				loading={detailLoading}
				detail={detailData}
				error={detailError}
				tr={tr}
				onClose={() => {
					setDetailGid(null);
					setDetailData(null);
					setDetailError(null);
				}}
			/>
		</div>
	);
}
