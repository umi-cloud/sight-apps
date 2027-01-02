import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import './page.css';
import {
	ActionMenu,
	BTN_DEFAULT_CLS,
	BTN_PRIMARY_CLS,
	Badge,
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
	formatDateTime,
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
import {
	ClockIcon,
	DownloadIcon,
	ListIcon,
	PowerIcon,
	RefreshIcon,
	ShieldIcon,
	SlidersIcon,
} from './icons';
import {
	findInvalidCustomDomain,
	isSettingsDirty,
	isSourcesDirty,
	mutateDomainLists,
	parseCustomDomains,
	splitSources,
	type AdblockConfig,
	type AdblockSchedule,
	type AdblockStatus,
} from './logic';
import { DomainCheckTab, type CheckDomainResult } from './tabs/DomainCheckTab';
import { SettingsTab } from './tabs/SettingsTab';
import { SourcesTab } from './tabs/SourcesTab';

const api = createAppApi('adblock-fast');
type AdblockTab = 'sources' | 'settings' | 'check';
const ADBLOCK_TABS: readonly AdblockTab[] = ['sources', 'settings', 'check'];
const SCHEDULE_KEYS: Record<AdblockSchedule, string> = {
	off: 'schedule.off',
	daily: 'schedule.daily',
	weekly: 'schedule.weekly',
};

export default function AdblockFastAppPage({ dict }: AppMountProps) {
	const tr = createTranslator(dict);

	const [tab, setTab] = useQueryTab<AdblockTab>(ADBLOCK_TABS, 'sources');
	const [status, setStatus] = useState<AdblockStatus | null>(null);
	const {
		saved: savedCfg,
		draft: cfg,
		syncFromServer,
		setDraft,
		resetDraft,
		markSaved,
	} = useDraftConfig<AdblockConfig>();
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<unknown>(null);
	const busy = useBusySet();
	const reqSeq = useRequestSeq();

	const [streamStatus, setStreamStatus] = useState<StreamTaskStatus>('idle');
	const [streamError, setStreamError] = useState<string | null>(null);
	const [percent, setPercent] = useState(0);
	const [logs, setLogs] = useState<string[]>([]);
	const closeStreamRef = useRef<(() => void) | null>(null);
	const streamTerminalRef = useRef(false);

	const loadStatusOnly = useCallback(async () => {
		try {
			const st = await api.action<AdblockStatus>('status');
			setStatus(st);
		} catch {
			// 后台倒计时轮询不打断前台编辑
		}
	}, []);

	const loadAll = useCallback(
		async (forceDraft = false) => {
			const seq = reqSeq.next();
			setLoading(true);
			setError(null);
			try {
				const [st, c] = await Promise.all([
					api.action<AdblockStatus>('status'),
					api.action<AdblockConfig>('config'),
				]);
				if (!reqSeq.isCurrent(seq)) return;
				setStatus(st);
				syncFromServer(c, forceDraft);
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

	// 限时暂停期间仅轮询 status，绝不覆盖用户正在编辑的草稿配置
	useEffect(() => {
		if (!status?.paused) return;
		const timer = window.setInterval(() => {
			void loadStatusOnly();
		}, 30_000);
		return () => window.clearInterval(timer);
	}, [status?.paused, loadStatusOnly]);

	const updating = streamStatus === 'running';
	const lockMutations = updating || busy.anyBusy;
	const sourcesDirty = isSourcesDirty(savedCfg, cfg);
	const settingsDirty = isSettingsDirty(savedCfg, cfg);
	const isEnabled = Boolean(status?.enabled ?? savedCfg?.enabled);

	const handleToggle = () =>
		busy.runBusy('toggle', async () => {
			setError(null);
			try {
				await api.action('toggle');
				await loadAll(false);
			} catch (err) {
				setError(err);
				pushToast(errorText(err), 'danger');
			}
		});

	const handlePause = (minutes: number) =>
		busy.runBusy('pause', async () => {
			setError(null);
			try {
				await api.action('pause', { minutes });
				await loadAll(false);
			} catch (err) {
				setError(err);
				pushToast(errorText(err), 'danger');
			}
		});

	const commitPatch = (patch: Partial<AdblockConfig>, otherDirty: boolean) =>
		busy.runBusy('apply', async () => {
			setError(null);
			try {
				await api.action('apply', patch);
				if (savedCfg) {
					const nextSaved = { ...savedCfg, ...patch };
					if (otherDirty) {
						setDraft(prev => ({ ...prev, ...patch }));
						syncFromServer(nextSaved, false);
					} else {
						markSaved(nextSaved);
					}
				}
				pushToast(tr(isEnabled ? 'status.applied' : 'status.saved'), 'success');
				await loadStatusOnly();
			} catch (err) {
				setError(err);
				pushToast(errorText(err), 'danger');
			}
		});

	const saveSources = () => {
		if (!cfg) return;
		return commitPatch({ sources: cfg.sources }, settingsDirty);
	};

	const saveSettings = () => {
		if (!cfg) return;
		const badBlocked = findInvalidCustomDomain(cfg.blocked_custom);
		const badAllowed = findInvalidCustomDomain(cfg.allowed_custom);
		if (badBlocked || badAllowed) {
			setError(new Error(tr('error.invalid_domain_item', { domain: (badBlocked ?? badAllowed)! })));
			return;
		}
		return commitPatch(
			{
				mode: cfg.mode,
				force_dns: cfg.force_dns,
				schedule: cfg.schedule,
				schedule_hour: cfg.schedule_hour,
				blocked_custom: cfg.blocked_custom,
				allowed_custom: cfg.allowed_custom,
			},
			sourcesDirty,
		);
	};

	const discardSources = () => {
		if (!savedCfg) return;
		if (!settingsDirty) {
			resetDraft();
			return;
		}
		setDraft(prev => ({ ...prev, sources: savedCfg.sources }));
	};

	const discardSettings = () => {
		if (!savedCfg) return;
		if (!sourcesDirty) {
			resetDraft();
			return;
		}
		setDraft(prev => ({
			...prev,
			mode: savedCfg.mode,
			force_dns: savedCfg.force_dns,
			schedule: savedCfg.schedule,
			schedule_hour: savedCfg.schedule_hour,
			blocked_custom: savedCfg.blocked_custom,
			allowed_custom: savedCfg.allowed_custom,
		}));
	};

	const handleCheckDomain = async (domain: string): Promise<CheckDomainResult | null> => {
		try {
			return await api.action<CheckDomainResult>('check_domain', { domain });
		} catch (err) {
			setError(err);
			return null;
		}
	};

	// 一键拉黑/放行仅基于服务端已保存配置增量修改黑白名单，避免误提交其他标签页半成品草稿
	const handleQuickDomainAction = (
		domain: string,
		action: 'block' | 'allow' | 'unallow',
	): Promise<CheckDomainResult | null> =>
		busy.runBusy('quick', async () => {
			const base = savedCfg ?? cfg;
			if (!base) return null;
			const nextLists = mutateDomainLists(base.blocked_custom, base.allowed_custom, domain, action);
			setError(null);
			try {
				await api.action('apply', {
					blocked_custom: nextLists.blocked_custom,
					allowed_custom: nextLists.allowed_custom,
				});
				const nextSaved = { ...base, ...nextLists };
				if (!sourcesDirty && !settingsDirty) {
					markSaved(nextSaved);
				} else {
					setDraft(prev => ({ ...prev, ...nextLists }));
					syncFromServer(nextSaved, false);
				}
				pushToast(tr(isEnabled ? 'status.applied' : 'status.saved'), 'success');
				await loadStatusOnly();
				return await api.action<CheckDomainResult>('check_domain', { domain });
			} catch (err) {
				setError(err);
				pushToast(errorText(err), 'danger');
				return null;
			}
		});

	const handleUpdateLists = async () => {
		if (lockMutations) return;
		// 规则源有未保存勾选/新增时先落盘再拉取，避免按旧配置更新
		if (sourcesDirty && cfg) {
			let savedOk = false;
			await busy.runBusy('save-sources', async () => {
				try {
					await api.action('apply', { sources: cfg.sources });
					if (savedCfg) {
						const nextSaved = { ...savedCfg, sources: cfg.sources };
						if (settingsDirty) {
							syncFromServer(nextSaved, false);
						} else {
							markSaved(nextSaved);
						}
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
		setPercent(0);
		setLogs([]);
		const handle = api.streamAction('update_lists', {
			onFrame(frame) {
				if (frame.type === 'progress') {
					const pct = typeof frame.percent === 'number' ? frame.percent : 0;
					setPercent(pct);
					if (typeof frame.message === 'string') {
						setLogs(prev => [...prev, `[${pct}%] ${frame.message}`]);
					}
				} else if (frame.type === 'log' && typeof frame.line === 'string') {
					setLogs(prev => [...prev, frame.line as string]);
				} else if (frame.type === 'done') {
					streamTerminalRef.current = true;
					setPercent(100);
					setStreamStatus('done');
					const data = (frame.data ?? {}) as {
						unchanged?: boolean;
						failed_sources?: string[];
					};
					const failed = Array.isArray(data.failed_sources) ? data.failed_sources : [];
					if (failed.length > 0) {
						const msg = tr('stream.done_partial', { sources: failed.join(', ') });
						setLogs(prev => [...prev, msg]);
						pushToast(msg, 'warning');
					} else if (data.unchanged) {
						const msg = tr('stream.done_unchanged');
						setLogs(prev => [...prev, msg]);
						pushToast(msg, 'info');
					} else {
						setLogs(prev => [...prev, tr('stream.done')]);
						pushToast(tr('stream.done'), 'success');
					}
					void loadStatusOnly();
				} else if (frame.type === 'error' && typeof frame.message === 'string') {
					streamTerminalRef.current = true;
					setStreamStatus('error');
					setStreamError(frame.message);
					setLogs(prev => [...prev, `[error] ${frame.message}`]);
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
				setLogs(prev => [...prev, `[error] ${msg}`]);
			},
		});
		closeStreamRef.current = handle.close;
	};

	const effectiveModeLabel =
		status?.effective_mode === 'singbox_ruleset'
			? tr('mode.singbox_ruleset')
			: tr('mode.dnsmasq');
	const enabledSourcesCount = (() => {
		const raw = (cfg ?? savedCfg)?.sources;
		if (raw == null) return undefined;
		const { presets, customList } = splitSources(raw);
		return presets.length + customList.length;
	})();
	const statValues = Object.values(status?.source_stats ?? {});
	const okSourcesCount = statValues.filter(s => s.ok).length;
	const failedSourcesCount = statValues.filter(s => !s.ok).length;
	const customBlockedCount = parseCustomDomains(savedCfg?.blocked_custom ?? '').length;
	const customAllowedCount = parseCustomDomains(savedCfg?.allowed_custom ?? '').length;
	const activeSchedule: AdblockSchedule = savedCfg?.schedule ?? 'off';
	const scheduleHourText = String(savedCfg?.schedule_hour ?? 4).padStart(2, '0');

	return (
		<div class="space-y-4">
			<PageHeader
				title={tr('title')}
				description={tr('subtitle')}
				badge={
					status && (
						<Badge tone="info">
							{tr('status.mode_badge', { mode: effectiveModeLabel })}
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
						tone={!status.enabled ? 'neutral' : status.paused ? 'warning' : 'success'}
						icon={<ShieldIcon />}
						title={
							!status.enabled
								? tr('status.off')
								: status.paused
									? tr('status.paused', {
											mins: Math.max(1, Math.ceil(status.pause_remaining_secs / 60)),
										})
									: tr('status.on')
						}
						badge={effectiveModeLabel}
						subtitle={
							status.homeproxy_active
								? tr('status.homeproxy_detected')
								: tr('status.homeproxy_idle')
						}
						actions={
							<div class="flex flex-wrap items-center gap-1.5">
								<button
									type="button"
									disabled={lockMutations}
									class={BTN_DEFAULT_CLS}
									onClick={() => void handleUpdateLists()}
								>
									<DownloadIcon />
									{tr('action.update_lists')}
								</button>
								{status.enabled &&
									(status.paused ? (
										<button
											type="button"
											disabled={lockMutations}
											class={BTN_PRIMARY_CLS}
											onClick={() => void handlePause(0)}
										>
											{tr('action.resume')}
										</button>
									) : (
										<ActionMenu
											label={tr('action.pause')}
											triggerClass={BTN_DEFAULT_CLS}
											disabled={lockMutations}
											items={[
												{
													id: 'pause-5',
													label: tr('action.pause_5'),
													onSelect: () => void handlePause(5),
												},
												{
													id: 'pause-15',
													label: tr('action.pause_15'),
													onSelect: () => void handlePause(15),
												},
												{
													id: 'pause-30',
													label: tr('action.pause_30'),
													onSelect: () => void handlePause(30),
												},
											]}
										/>
									))}
								<button
									type="button"
									disabled={lockMutations}
									class={status.enabled ? BTN_DEFAULT_CLS : BTN_PRIMARY_CLS}
									onClick={() => void handleToggle()}
								>
									<PowerIcon />
									{status.enabled ? tr('action.disable') : tr('action.enable')}
								</button>
							</div>
						}
					/>

					<StreamTaskPanel
						status={streamStatus}
						percent={percent}
						titleRunning={tr('stream.running', { percent })}
						titleDone={tr('stream.done')}
						titleError={tr('stream.failed')}
						logs={logs}
						errorMessage={streamError}
						closeLabel={tr('action.clear')}
						onClose={() => {
							setStreamStatus('idle');
							setStreamError(null);
							setLogs([]);
						}}
					/>

					<div class="grid grid-cols-2 gap-3 lg:grid-cols-4">
						<StatCard
							label={tr('card.blocked_domains')}
							value={formatNumber(status.blocked_domains)}
							unit={tr('card.unit_entries')}
							sub={
								<span class="truncate">
									{status.last_updated_ts > 0
										? tr('status.last_updated', { time: formatDateTime(status.last_updated_ts) })
										: tr('card.not_updated')}
								</span>
							}
							icon={<ShieldIcon />}
							onClick={() => setTab('check')}
							active={tab === 'check'}
						/>
						<StatCard
							label={tr('card.sources')}
							value={formatNumber(enabledSourcesCount ?? 0)}
							unit={tr('card.unit_sources')}
							sub={
								<span class="truncate">
									{failedSourcesCount > 0
										? tr('card.sources_failed', { count: failedSourcesCount })
										: statValues.length > 0
											? tr('card.sources_ok', { count: okSourcesCount })
											: tr('card.not_updated')}
								</span>
							}
							tone={failedSourcesCount > 0 || (enabledSourcesCount ?? 0) === 0 ? 'warning' : 'normal'}
							icon={<ListIcon />}
							onClick={() => setTab('sources')}
							active={tab === 'sources'}
						/>
						<StatCard
							label={tr('card.custom_rules')}
							value={formatNumber(customBlockedCount + customAllowedCount)}
							unit={tr('card.unit_entries')}
							sub={
								<span class="truncate">
									{tr('card.custom_sub', {
										blocked: customBlockedCount,
										allowed: customAllowedCount,
									})}
								</span>
							}
							icon={<SlidersIcon />}
							onClick={() => setTab('settings')}
							active={tab === 'settings'}
						/>
						<StatCard
							label={tr('card.schedule')}
							value={tr(SCHEDULE_KEYS[activeSchedule])}
							sub={
								<span class="truncate">
									{activeSchedule !== 'off'
										? tr('card.schedule_hour_sub', { hour: scheduleHourText })
										: tr('card.schedule_manual')}
								</span>
							}
							icon={<ClockIcon />}
							onClick={() => setTab('settings')}
						/>
					</div>
				</div>
			)}

			{status && (
				<>
					<Tabs
						items={[
							{ id: 'sources', label: tr('tab.sources'), count: enabledSourcesCount },
							{ id: 'settings', label: tr('tab.settings') },
							{ id: 'check', label: tr('tab.check') },
						]}
						active={tab}
						onChange={next => setTab(next as AdblockTab)}
					/>

					{tab === 'sources' && cfg && (
						<SourcesTab
							tr={tr}
							cfg={cfg}
							sourceStats={status.source_stats}
							dirty={sourcesDirty}
							enabled={isEnabled}
							busy={lockMutations}
							onChange={setDraft}
							onDiscard={discardSources}
							onApply={() => void saveSources()}
							onSaveAndUpdate={() => void handleUpdateLists()}
						/>
					)}

					{tab === 'settings' && cfg && (
						<SettingsTab
							tr={tr}
							cfg={cfg}
							effectiveMode={status.effective_mode}
							dirty={settingsDirty}
							enabled={isEnabled}
							busy={lockMutations}
							onChange={setDraft}
							onDiscard={discardSettings}
							onApply={() => void saveSettings()}
						/>
					)}

					{tab === 'check' && (
						<DomainCheckTab
							tr={tr}
							canMutate={Boolean(savedCfg ?? cfg)}
							mutating={lockMutations}
							onCheck={handleCheckDomain}
							onQuickAction={handleQuickDomainAction}
						/>
					)}
				</>
			)}
		</div>
	);
}
