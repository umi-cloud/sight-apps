import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import './page.css';
import {
	BTN_DEFAULT_CLS,
	BTN_DEFAULT_SM_CLS,
	BTN_PRIMARY_CLS,
	ErrorBanner,
	PageHeader,
	PageSkeleton,
	StatusHero,
	Tabs,
	createAppApi,
	createTranslator,
	errorText,
	formatDateTime,
	formatNumber,
	pushToast,
	usePageRefresh,
	useQueryTab,
	type AppMountProps,
} from '@sight/sdk';
import { StreamTaskPanel, type StreamTaskStatus } from '../../../shared/ui/StreamTaskPanel';
import { useBusySet } from '../../../shared/ui/useBusySet';
import { useDraftConfig } from '../../../shared/ui/useDraftConfig';
import { useStableRequestSeq } from '../../../shared/ui/useStableRequestSeq';
import { DownloadIcon, PowerIcon, RefreshIcon, ShieldIcon } from './icons';
import {
	mutateDomainLists,
	validateCustomDomains,
	type AdblockConfig,
	type AdblockStatus,
} from './logic';
import { DomainCheckTab, type CheckDomainResult } from './tabs/DomainCheckTab';
import { SettingsTab } from './tabs/SettingsTab';
import { SourcesTab } from './tabs/SourcesTab';

const api = createAppApi('adblock-fast');
type AdblockTab = 'sources' | 'settings' | 'check';
const ADBLOCK_TABS: readonly AdblockTab[] = ['sources', 'settings', 'check'];

export default function AdblockFastAppPage({ dict }: AppMountProps) {
	const tr = createTranslator(dict);

	const [tab, setTab] = useQueryTab<AdblockTab>(ADBLOCK_TABS, 'sources');
	const [status, setStatus] = useState<AdblockStatus | null>(null);
	const {
		saved: savedCfg,
		draft: cfg,
		dirty,
		syncFromServer,
		setDraft,
		markSaved,
	} = useDraftConfig<AdblockConfig>();
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<unknown>(null);
	const busy = useBusySet();
	const reqSeq = useStableRequestSeq();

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

	const handleApply = () =>
		busy.runBusy('apply', async () => {
			if (!cfg) return;
			const badBlocked = validateCustomDomains(cfg.blocked_custom);
			const badAllowed = validateCustomDomains(cfg.allowed_custom);
			if (badBlocked || badAllowed) {
				setError(new Error(tr(badBlocked ?? badAllowed!)));
				return;
			}
			setError(null);
			try {
				const payload: AdblockConfig = { ...cfg, enabled: status?.enabled ?? cfg.enabled };
				await api.action('apply', payload);
				markSaved(payload);
				pushToast(tr('status.applied'), 'success');
				await loadStatusOnly();
			} catch (err) {
				setError(err);
				pushToast(errorText(err), 'danger');
			}
		});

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
				if (!dirty) {
					markSaved({ ...base, ...nextLists });
				} else if (cfg) {
					setDraft({ ...cfg, ...nextLists });
				}
				pushToast(tr('status.applied'), 'success');
				await loadStatusOnly();
				return await api.action<CheckDomainResult>('check_domain', { domain });
			} catch (err) {
				setError(err);
				pushToast(errorText(err), 'danger');
				return null;
			}
		});

	const handleUpdateLists = () => {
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
					setLogs(prev => [...prev, tr('stream.done')]);
					pushToast(tr('stream.done'), 'success');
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

	return (
		<div class="space-y-4">
			<PageHeader
				title={tr('title')}
				description={tr('subtitle')}
				badge={
					status && (
						<span class="sight-badge" data-tone="info">
							{tr('status.mode_badge', { mode: effectiveModeLabel })}
						</span>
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

			{error != null && <ErrorBanner error={error} onRetry={() => void loadAll(false)} />}

			{loading && !status && <PageSkeleton cards={2} />}

			{status && (
				<div class="space-y-2.5">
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
						badge={tr('status.domains_badge', { count: formatNumber(status.blocked_domains) })}
						subtitle={`${
							status.homeproxy_active
								? tr('status.homeproxy_detected')
								: tr('status.homeproxy_idle')
						}${
							status.last_updated_ts > 0
								? ` · ${tr('status.last_updated', { time: formatDateTime(status.last_updated_ts) })}`
								: ''
						}`}
						actions={
							<div class="flex flex-wrap items-center gap-1.5">
								<button
									type="button"
									disabled={lockMutations}
									class={BTN_DEFAULT_CLS}
									onClick={handleUpdateLists}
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
										<div class="inline-flex items-center gap-1">
											<button
												type="button"
												disabled={lockMutations}
												class={BTN_DEFAULT_SM_CLS}
												onClick={() => void handlePause(5)}
											>
												{tr('action.pause_5')}
											</button>
											<button
												type="button"
												disabled={lockMutations}
												class={BTN_DEFAULT_SM_CLS}
												onClick={() => void handlePause(15)}
											>
												{tr('action.pause_15')}
											</button>
											<button
												type="button"
												disabled={lockMutations}
												class={BTN_DEFAULT_SM_CLS}
												onClick={() => void handlePause(30)}
											>
												{tr('action.pause_30')}
											</button>
										</div>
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
				</div>
			)}

			{status && (
				<>
					<Tabs
						items={[
							{ id: 'sources', label: tr('tab.sources') },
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
							dirty={dirty}
							busy={lockMutations}
							onChange={setDraft}
							onApply={() => void handleApply()}
							onError={setError}
						/>
					)}

					{tab === 'settings' && cfg && (
						<SettingsTab
							tr={tr}
							cfg={cfg}
							dirty={dirty}
							busy={lockMutations}
							onChange={setDraft}
							onApply={() => void handleApply()}
						/>
					)}

					{tab === 'check' && (
						<DomainCheckTab
							tr={tr}
							canMutate={Boolean(savedCfg ?? cfg)}
							mutating={lockMutations}
							onCheck={handleCheckDomain}
							onQuickAction={handleQuickDomainAction}
							onError={setError}
						/>
					)}
				</>
			)}
		</div>
	);
}
