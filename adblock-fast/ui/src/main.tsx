import { useEffect, useRef, useState } from 'preact/hooks';
import {
	BTN_DANGER_GHOST_CLS,
	BTN_DEFAULT_CLS,
	BTN_DEFAULT_SM_CLS,
	BTN_PRIMARY_CLS,
	Callout,
	ErrorBanner,
	FormField,
	INPUT_CLS,
	PageHeader,
	PageSkeleton,
	SectionCard,
	SettingRow,
	StatusHero,
	Switch,
	TEXTAREA_CLS,
	Tabs,
	ToggleGroup,
	createAppApi,
	errorText,
	formatDateTime,
	formatNumber,
	pushToast,
	usePageRefresh,
	useQueryTab,
	useRequestSeq,
	type AppMountProps,
} from '@sight/sdk';
import {
	PRESET_SOURCES,
	PRESET_SOURCE_META,
	interpolate,
	isValidSourceUrl,
	joinSources,
	mutateDomainLists,
	splitSources,
	validateCustomDomains,
	type AdblockConfig,
	type AdblockMode,
	type AdblockSchedule,
	type AdblockStatus,
	type PresetSource,
} from './logic';

const api = createAppApi('adblock-fast');
type AdblockTab = 'sources' | 'settings' | 'check';
const ADBLOCK_TABS: readonly AdblockTab[] = ['sources', 'settings', 'check'];

function ShieldIcon() {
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
			<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
			<path d="m9 12 2 2 4-4" />
		</svg>
	);
}

export default function AdblockFastAppPage({ dict }: AppMountProps) {
	const tr = (key: string, params?: Record<string, string | number>) =>
		interpolate(dict, key, params);

	const [tab, setTab] = useQueryTab<AdblockTab>(ADBLOCK_TABS, 'sources');
	const [status, setStatus] = useState<AdblockStatus | null>(null);
	const [cfg, setCfg] = useState<AdblockConfig | null>(null);
	const [loading, setLoading] = useState(true);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<unknown>(null);
	const reqSeq = useRequestSeq();

	const [updating, setUpdating] = useState(false);
	const [percent, setPercent] = useState(0);
	const [logs, setLogs] = useState<string[]>([]);
	const [newSourceName, setNewSourceName] = useState('');
	const [newSourceUrl, setNewSourceUrl] = useState('');
	const [checkInput, setCheckInput] = useState('');
	const [checkResult, setCheckResult] = useState<{
		domain: string;
		result: 'allowed' | 'blocked' | 'clean';
		effective_mode: string;
	} | null>(null);
	const closeStreamRef = useRef<(() => void) | null>(null);

	const loadAll = async () => {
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
			setCfg(c);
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
			closeStreamRef.current?.();
		};
	}, []);

	const handleToggle = async () => {
		setSaving(true);
		setError(null);
		try {
			await api.action('toggle');
			await loadAll();
		} catch (err) {
			setError(err);
		} finally {
			setSaving(false);
		}
	};

	const handlePause = async (minutes: number) => {
		setSaving(true);
		setError(null);
		try {
			await api.action('pause', { minutes });
			await loadAll();
		} catch (err) {
			setError(err);
		} finally {
			setSaving(false);
		}
	};

	const handleApply = async () => {
		if (!cfg) return;
		const badBlocked = validateCustomDomains(cfg.blocked_custom);
		const badAllowed = validateCustomDomains(cfg.allowed_custom);
		if (badBlocked || badAllowed) {
			setError(new Error(tr(badBlocked ?? badAllowed!)));
			return;
		}
		setSaving(true);
		setError(null);
		try {
			await api.action('apply', { ...cfg, enabled: status?.enabled ?? cfg.enabled });
			pushToast(tr('status.applied'), 'success');
			await loadAll();
		} catch (err) {
			setError(err);
			pushToast(errorText(err), 'danger');
		} finally {
			setSaving(false);
		}
	};

	const handleCheckDomain = async (overrideDomain?: string) => {
		const target = (overrideDomain ?? checkInput).trim();
		const invalid = validateCustomDomains(target);
		if (!target || invalid) {
			setError(new Error(tr('error.invalid_domain')));
			return;
		}
		setSaving(true);
		setError(null);
		try {
			const res = await api.action<{
				domain: string;
				result: 'allowed' | 'blocked' | 'clean';
				effective_mode: string;
			}>('check_domain', { domain: target });
			setCheckResult(res);
		} catch (err) {
			setError(err);
		} finally {
			setSaving(false);
		}
	};

	const handleQuickDomainAction = async (
		domain: string,
		action: 'block' | 'allow' | 'unallow',
	) => {
		if (!cfg) return;
		const nextLists = mutateDomainLists(cfg.blocked_custom, cfg.allowed_custom, domain, action);
		const nextCfg: AdblockConfig = { ...cfg, ...nextLists };
		setSaving(true);
		setError(null);
		try {
			await api.action('apply', { ...nextCfg, enabled: status?.enabled ?? nextCfg.enabled });
			setCfg(nextCfg);
			pushToast(tr('status.applied'), 'success');
			await loadAll();
			const res = await api.action<{
				domain: string;
				result: 'allowed' | 'blocked' | 'clean';
				effective_mode: string;
			}>('check_domain', { domain });
			setCheckResult(res);
		} catch (err) {
			setError(err);
			pushToast(errorText(err), 'danger');
		} finally {
			setSaving(false);
		}
	};

	const handleUpdateLists = () => {
		closeStreamRef.current?.();
		setUpdating(true);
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
					setPercent(100);
					setUpdating(false);
					setLogs(prev => [...prev, tr('stream.done')]);
					pushToast(tr('stream.done'), 'success');
					void loadAll();
				} else if (frame.type === 'error' && typeof frame.message === 'string') {
					setUpdating(false);
					setLogs(prev => [...prev, `[error] ${frame.message}`]);
					pushToast(frame.message, 'danger');
				}
			},
			onClose() {
				setUpdating(false);
			},
			onError(msg) {
				setUpdating(false);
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
						onClick={() => void loadAll()}
					>
						{tr('action.refresh')}
					</button>
				}
			/>

			{error != null && <ErrorBanner error={error} onRetry={() => void loadAll()} />}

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
									disabled={updating}
									class={BTN_DEFAULT_CLS}
									onClick={handleUpdateLists}
								>
									{tr('action.update_lists')}
								</button>
								{status.enabled &&
									(status.paused ? (
										<button
											type="button"
											disabled={saving}
											class={BTN_PRIMARY_CLS}
											onClick={() => void handlePause(0)}
										>
											{tr('action.resume')}
										</button>
									) : (
										<div class="inline-flex items-center gap-1">
											<button
												type="button"
												disabled={saving}
												class={BTN_DEFAULT_SM_CLS}
												onClick={() => void handlePause(5)}
											>
												{tr('action.pause_5')}
											</button>
											<button
												type="button"
												disabled={saving}
												class={BTN_DEFAULT_SM_CLS}
												onClick={() => void handlePause(15)}
											>
												{tr('action.pause_15')}
											</button>
											<button
												type="button"
												disabled={saving}
												class={BTN_DEFAULT_SM_CLS}
												onClick={() => void handlePause(30)}
											>
												{tr('action.pause_30')}
											</button>
										</div>
									))}
								<button
									type="button"
									disabled={saving}
									class={status.enabled ? BTN_DEFAULT_CLS : BTN_PRIMARY_CLS}
									onClick={() => void handleToggle()}
								>
									{status.enabled ? tr('action.disable') : tr('action.enable')}
								</button>
							</div>
						}
					/>

					{(updating || logs.length > 0) && (
						<div class="sight-ab-log-wrap">
							<div class="sight-ab-log-bar">
								<span class="text-xs font-medium text-heading">
									{updating ? tr('stream.running', { percent }) : tr('stream.done')}
								</span>
								{!updating && (
									<button
										type="button"
										class={BTN_DEFAULT_SM_CLS}
										onClick={() => setLogs([])}
									>
										{tr('action.clear')}
									</button>
								)}
							</div>
							{updating && (
								<div class="sight-ab-progress">
									<div
										class="sight-ab-progress-bar"
										style={{ width: `${Math.min(100, Math.max(4, percent))}%` }}
									/>
								</div>
							)}
							{logs.length > 0 && <pre class="sight-ab-log">{logs.join('\n')}</pre>}
						</div>
					)}
				</div>
			)}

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
				<SectionCard
					title={tr('section.sources')}
					actions={
						<button
							type="button"
							disabled={saving}
							class={BTN_PRIMARY_CLS}
							onClick={() => void handleApply()}
						>
							{tr('action.apply')}
						</button>
					}
				>
					{(() => {
						const { presets, customList } = splitSources(cfg.sources);
						const togglePreset = (src: PresetSource) => {
							const next = presets.includes(src)
								? presets.filter(p => p !== src)
								: [...presets, src];
							setCfg({ ...cfg, sources: joinSources(next, customList) });
						};
						const addCustomSource = () => {
							const url = newSourceUrl.trim();
							if (!isValidSourceUrl(url)) {
								setError(new Error(tr('error.invalid_source_url')));
								return;
							}
							const name = newSourceName.replace(/[,|]/g, ' ').trim();
							if (!customList.some(item => item.url === url)) {
								setCfg({
									...cfg,
									sources: joinSources(presets, [...customList, { name, url }]),
								});
							}
							setNewSourceName('');
							setNewSourceUrl('');
							setError(null);
						};
						const removeCustomSource = (url: string) => {
							setCfg({
								...cfg,
								sources: joinSources(
									presets,
									customList.filter(item => item.url !== url),
								),
							});
						};
						return (
							<div class="space-y-4">
								<div class="divide-y divide-border-subtle rounded-lg border border-border-subtle">
									{PRESET_SOURCES.map(src => {
										const meta = PRESET_SOURCE_META[src];
										const enabled = presets.includes(src);
										return (
											<div
												key={src}
												class="sight-ab-source-row flex items-center justify-between gap-3 px-4 py-3 text-xs"
											>
												<div class="min-w-0">
													<div class="font-semibold text-heading">{meta.name}</div>
													<div
														class="mt-0.5 truncate font-mono text-[11px] text-muted"
														title={meta.url}
													>
														{meta.url}
													</div>
												</div>
												<Switch
													checked={enabled}
													onChange={() => togglePreset(src)}
													ariaLabel={meta.name}
												/>
											</div>
										);
									})}
									{customList.map(item => (
										<div
											key={item.url}
											class="sight-ab-source-row flex items-center justify-between gap-3 px-4 py-3 text-xs"
										>
											<div class="min-w-0">
												{item.name ? (
													<>
														<div class="font-semibold text-heading">{item.name}</div>
														<div
															class="mt-0.5 truncate font-mono text-[11px] text-muted"
															title={item.url}
														>
															{item.url}
														</div>
													</>
												) : (
													<div class="truncate font-mono text-heading" title={item.url}>
														{item.url}
													</div>
												)}
											</div>
											<button
												type="button"
												class={BTN_DANGER_GHOST_CLS}
												onClick={() => removeCustomSource(item.url)}
											>
												{tr('action.delete')}
											</button>
										</div>
									))}
								</div>
								<div class="flex flex-wrap items-center gap-2">
									<input
										type="text"
										class={`${INPUT_CLS} w-full sm:w-44`}
										value={newSourceName}
										placeholder={tr('field.custom_source_name_placeholder')}
										onInput={e => setNewSourceName((e.target as HTMLInputElement).value)}
										onKeyDown={e => {
											if (e.key === 'Enter') {
												e.preventDefault();
												if (newSourceUrl.trim() !== '') addCustomSource();
											}
										}}
									/>
									<input
										type="url"
										class={`${INPUT_CLS} min-w-60 flex-1`}
										value={newSourceUrl}
										placeholder={tr('field.custom_source_placeholder')}
										onInput={e => setNewSourceUrl((e.target as HTMLInputElement).value)}
										onKeyDown={e => {
											if (e.key === 'Enter') {
												e.preventDefault();
												addCustomSource();
											}
										}}
									/>
									<button
										type="button"
										disabled={newSourceUrl.trim() === ''}
										class={BTN_DEFAULT_CLS}
										onClick={addCustomSource}
									>
										{tr('action.add_source')}
									</button>
								</div>
							</div>
						);
					})()}
				</SectionCard>
			)}

			{tab === 'settings' && cfg && (
				<SectionCard
					title={tr('section.config')}
					actions={
						<button
							type="button"
							disabled={saving}
							class={BTN_PRIMARY_CLS}
							onClick={() => void handleApply()}
						>
							{tr('action.apply')}
						</button>
					}
				>
					<div class="space-y-4">
						<div class="divide-y divide-border-subtle">
							<SettingRow label={tr('field.mode')} description={tr('field.mode_desc')}>
								<ToggleGroup<AdblockMode>
									value={cfg.mode}
									onChange={mode => setCfg({ ...cfg, mode })}
									items={[
										{ id: 'auto', label: tr('mode.auto') },
										{ id: 'dnsmasq', label: tr('mode.dnsmasq') },
										{ id: 'singbox_ruleset', label: tr('mode.singbox_ruleset') },
									]}
								/>
							</SettingRow>

							<SettingRow label={tr('field.schedule')}>
								<div class="flex flex-wrap items-center gap-2">
									<ToggleGroup<AdblockSchedule>
										value={cfg.schedule}
										onChange={schedule => setCfg({ ...cfg, schedule })}
										items={[
											{ id: 'off', label: tr('schedule.off') },
											{ id: 'daily', label: tr('schedule.daily') },
											{ id: 'weekly', label: tr('schedule.weekly') },
										]}
									/>
									{cfg.schedule !== 'off' && (
										<label class="inline-flex items-center gap-1.5 text-xs text-muted">
											<span>{tr('field.schedule_hour')}</span>
											<input
												type="number"
												min={0}
												max={23}
												class={`${INPUT_CLS} !w-20 tabular-nums`}
												value={cfg.schedule_hour}
												onInput={e =>
													setCfg({
														...cfg,
														schedule_hour: Math.min(
															23,
															Math.max(0, Number((e.target as HTMLInputElement).value) || 0),
														),
													})
												}
											/>
										</label>
									)}
								</div>
							</SettingRow>

							<SettingRow label={tr('field.force_dns')}>
								<Switch
									checked={cfg.force_dns}
									onChange={checked => setCfg({ ...cfg, force_dns: checked })}
									ariaLabel={tr('field.force_dns')}
								/>
							</SettingRow>
						</div>

						<div class="grid grid-cols-1 gap-4 border-t border-border-subtle pt-4 sm:grid-cols-2">
							<FormField label={tr('field.blocked_custom')}>
								<textarea
									rows={3}
									class={TEXTAREA_CLS}
									value={cfg.blocked_custom}
									onInput={e =>
										setCfg({ ...cfg, blocked_custom: (e.target as HTMLTextAreaElement).value })
									}
								/>
							</FormField>

							<FormField label={tr('field.allowed_custom')}>
								<textarea
									rows={3}
									class={TEXTAREA_CLS}
									value={cfg.allowed_custom}
									onInput={e =>
										setCfg({ ...cfg, allowed_custom: (e.target as HTMLTextAreaElement).value })
									}
								/>
							</FormField>
						</div>
					</div>
				</SectionCard>
			)}

			{tab === 'check' && (
				<SectionCard title={tr('section.check')}>
					<div class="space-y-3">
						<div class="flex flex-wrap items-center gap-2">
							<input
								type="text"
								class={`${INPUT_CLS} max-w-md flex-1`}
								value={checkInput}
								placeholder={tr('check.placeholder')}
								onInput={e => setCheckInput((e.target as HTMLInputElement).value)}
								onKeyDown={e => {
									if (e.key === 'Enter') {
										e.preventDefault();
										void handleCheckDomain();
									}
								}}
							/>
							<button
								type="button"
								disabled={saving || checkInput.trim() === ''}
								class={BTN_PRIMARY_CLS}
								onClick={() => void handleCheckDomain()}
							>
								{tr('action.check')}
							</button>
						</div>
						{checkResult && (
							<Callout
								tone={
									checkResult.result === 'allowed'
										? 'success'
										: checkResult.result === 'blocked'
											? 'warning'
											: 'info'
								}
								action={
									cfg && (
										<button
											type="button"
											disabled={saving}
											class={BTN_DEFAULT_SM_CLS}
											onClick={() =>
												void handleQuickDomainAction(
													checkResult.domain,
													checkResult.result === 'allowed'
														? 'unallow'
														: checkResult.result === 'blocked'
															? 'allow'
															: 'block',
												)
											}
										>
											{checkResult.result === 'allowed'
												? tr('check.action_unallow')
												: checkResult.result === 'blocked'
													? tr('check.action_allow')
													: tr('check.action_block')}
										</button>
									)
								}
							>
								{checkResult.result === 'allowed'
									? tr('check.allowed', { domain: checkResult.domain })
									: checkResult.result === 'blocked'
										? tr('check.blocked', {
												domain: checkResult.domain,
												mode:
													checkResult.effective_mode === 'singbox_ruleset'
														? tr('mode.singbox_ruleset')
														: tr('mode.dnsmasq'),
											})
										: tr('check.clean', { domain: checkResult.domain })}
							</Callout>
						)}
					</div>
				</SectionCard>
			)}
		</div>
	);
}
