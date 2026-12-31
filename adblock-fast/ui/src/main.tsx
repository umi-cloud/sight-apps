import { useEffect, useRef, useState } from 'preact/hooks';
import {
	BTN_DANGER_GHOST_CLS,
	BTN_DEFAULT_CLS,
	BTN_PRIMARY_CLS,
	ErrorBanner,
	FormField,
	INPUT_CLS,
	PageHeader,
	SectionCard,
	createAppApi,
	formatDateTime,
	formatNumber,
	type AppMountProps,
} from '@sight/sdk';
import {
	PRESET_SOURCES,
	PRESET_SOURCE_META,
	interpolate,
	isValidSourceUrl,
	joinSources,
	splitSources,
	validateCustomDomains,
	type AdblockConfig,
	type AdblockMode,
	type AdblockSchedule,
	type AdblockStatus,
	type PresetSource,
} from './logic';

const api = createAppApi('adblock-fast');

export default function AdblockFastAppPage({ dict }: AppMountProps) {
	const tr = (key: string, params?: Record<string, string | number>) =>
		interpolate(dict, key, params);

	const [status, setStatus] = useState<AdblockStatus | null>(null);
	const [cfg, setCfg] = useState<AdblockConfig | null>(null);
	const [loading, setLoading] = useState(true);
	const [saving, setSaving] = useState(false);
	const [notice, setNotice] = useState<string | null>(null);
	const [error, setError] = useState<unknown>(null);

	const [updating, setUpdating] = useState(false);
	const [percent, setPercent] = useState(0);
	const [logs, setLogs] = useState<string[]>([]);
	const [newSourceUrl, setNewSourceUrl] = useState('');
	const [checkInput, setCheckInput] = useState('');
	const [checkResult, setCheckResult] = useState<{
		domain: string;
		result: 'allowed' | 'blocked' | 'clean';
		effective_mode: string;
	} | null>(null);
	const closeStreamRef = useRef<(() => void) | null>(null);

	const loadAll = async () => {
		setLoading(true);
		setError(null);
		try {
			const [st, c] = await Promise.all([
				api.action<AdblockStatus>('status'),
				api.action<AdblockConfig>('config'),
			]);
			setStatus(st);
			setCfg(c);
		} catch (err) {
			setError(err);
		} finally {
			setLoading(false);
		}
	};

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
		setNotice(null);
		try {
			await api.action('apply', { ...cfg, enabled: status?.enabled ?? cfg.enabled });
			setNotice(tr('status.applied'));
			await loadAll();
		} catch (err) {
			setError(err);
		} finally {
			setSaving(false);
		}
	};

	const handleCheckDomain = async () => {
		const target = checkInput.trim();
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
					void loadAll();
				} else if (frame.type === 'error' && typeof frame.message === 'string') {
					setUpdating(false);
					setLogs(prev => [...prev, `[error] ${frame.message}`]);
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

	return (
		<div class="space-y-4">
			<PageHeader
				title={tr('title')}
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
			{notice && (
				<div class="sight-card border-[var(--status-success-text)] p-3 text-xs text-heading">
					{notice}
				</div>
			)}

			{status && (
				<SectionCard
					title={tr('section.status')}
					actions={
						<div class="flex flex-wrap gap-1.5">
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
									<>
										<button
											type="button"
											disabled={saving}
											class={BTN_DEFAULT_CLS}
											onClick={() => void handlePause(5)}
										>
											{tr('action.pause_5')}
										</button>
										<button
											type="button"
											disabled={saving}
											class={BTN_DEFAULT_CLS}
											onClick={() => void handlePause(15)}
										>
											{tr('action.pause_15')}
										</button>
										<button
											type="button"
											disabled={saving}
											class={BTN_DEFAULT_CLS}
											onClick={() => void handlePause(30)}
										>
											{tr('action.pause_30')}
										</button>
									</>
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
				>
					<div class="grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
						<div>
							<div class="text-muted">{tr('section.status')}</div>
							<div class="mt-1 text-base font-bold text-heading">
								{!status.enabled
									? tr('status.off')
									: status.paused
										? tr('status.paused', {
												mins: Math.max(1, Math.ceil(status.pause_remaining_secs / 60)),
											})
										: tr('status.on')}
							</div>
						</div>
						<div>
							<div class="text-muted">{tr('status.effective_mode')}</div>
							<div class="mt-1 font-semibold text-heading">
								{status.effective_mode === 'singbox_ruleset'
									? tr('mode.singbox_ruleset')
									: tr('mode.dnsmasq')}
							</div>
							<div class="text-muted">
								{status.homeproxy_active
									? tr('status.homeproxy_detected')
									: tr('status.homeproxy_idle')}
							</div>
						</div>
						<div>
							<div class="text-muted">{tr('status.domains')}</div>
							<div class="mt-1 text-base font-bold tabular-nums text-heading">
								{formatNumber(status.blocked_domains)}
							</div>
							{status.last_updated_ts > 0 && (
								<div class="text-muted">
									{tr('status.last_updated', {
										time: formatDateTime(status.last_updated_ts),
									})}
								</div>
							)}
						</div>
					</div>
					{updating && (
						<p class="mt-3 text-xs text-muted">{tr('stream.running', { percent })}</p>
					)}
					{logs.length > 0 && <pre class="sight-ab-log mt-2">{logs.join('\n')}</pre>}
				</SectionCard>
			)}

			<SectionCard title={tr('section.check')}>
				<div class="flex flex-wrap gap-2">
					<input
						type="text"
						class={`${INPUT_CLS} max-w-sm`}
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
					<p class="mt-2 text-xs font-medium text-heading">
						{checkResult.result === 'allowed'
							? tr('check.allowed', { domain: checkResult.domain })
							: checkResult.result === 'blocked'
								? tr('check.blocked', {
										domain: checkResult.domain,
										mode: checkResult.effective_mode,
									})
								: tr('check.clean', { domain: checkResult.domain })}
					</p>
				)}
			</SectionCard>

			{cfg && (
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
							if (!customList.includes(url)) {
								setCfg({ ...cfg, sources: joinSources(presets, [...customList, url]) });
							}
							setNewSourceUrl('');
							setError(null);
						};
						const removeCustomSource = (url: string) => {
							setCfg({
								...cfg,
								sources: joinSources(
									presets,
									customList.filter(u => u !== url),
								),
							});
						};
						return (
							<div class="space-y-3">
								<div class="divide-y divide-border-subtle rounded-lg border border-border-subtle">
									{PRESET_SOURCES.map(src => {
										const meta = PRESET_SOURCE_META[src];
										return (
											<label
												key={src}
												class="flex cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
											>
												<div class="flex min-w-0 items-center gap-2.5">
													<input
														type="checkbox"
														checked={presets.includes(src)}
														onChange={() => togglePreset(src)}
													/>
													<div class="min-w-0">
														<div class="font-semibold text-heading">{meta.name}</div>
														<div class="truncate font-mono text-[11px] text-muted">{meta.url}</div>
													</div>
												</div>
											</label>
										);
									})}
									{customList.map(url => (
										<div
											key={url}
											class="flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
										>
											<span class="min-w-0 truncate font-mono text-heading">{url}</span>
											<button
												type="button"
												class={BTN_DANGER_GHOST_CLS}
												onClick={() => removeCustomSource(url)}
											>
												{tr('action.delete')}
											</button>
										</div>
									))}
								</div>
								<div class="flex flex-wrap gap-2">
									<input
										type="url"
										class={`${INPUT_CLS} min-w-64 flex-1`}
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

			{cfg && (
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
					<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
						<FormField label={tr('field.mode')}>
							<select
								class={INPUT_CLS}
								value={cfg.mode}
								onChange={e =>
									setCfg({
										...cfg,
										mode: (e.target as HTMLSelectElement).value as AdblockMode,
									})
								}
							>
								<option value="auto">{tr('mode.auto')}</option>
								<option value="dnsmasq">{tr('mode.dnsmasq')}</option>
								<option value="singbox_ruleset">{tr('mode.singbox_ruleset')}</option>
							</select>
						</FormField>

						<FormField label={tr('field.blocked_custom')}>
							<input
								type="text"
								class={INPUT_CLS}
								value={cfg.blocked_custom}
								onInput={e =>
									setCfg({ ...cfg, blocked_custom: (e.target as HTMLInputElement).value })
								}
							/>
						</FormField>

						<FormField label={tr('field.allowed_custom')}>
							<input
								type="text"
								class={INPUT_CLS}
								value={cfg.allowed_custom}
								onInput={e =>
									setCfg({ ...cfg, allowed_custom: (e.target as HTMLInputElement).value })
								}
							/>
						</FormField>

						<FormField label={tr('field.schedule')}>
							<select
								class={INPUT_CLS}
								value={cfg.schedule}
								onChange={e =>
									setCfg({
										...cfg,
										schedule: (e.target as HTMLSelectElement).value as AdblockSchedule,
									})
								}
							>
								<option value="off">{tr('schedule.off')}</option>
								<option value="daily">{tr('schedule.daily')}</option>
								<option value="weekly">{tr('schedule.weekly')}</option>
							</select>
						</FormField>

						{cfg.schedule !== 'off' && (
							<FormField label={tr('field.schedule_hour')}>
								<input
									type="number"
									min={0}
									max={23}
									class={INPUT_CLS}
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
							</FormField>
						)}

						<label class="flex items-center gap-2 text-sm text-heading sm:col-span-2">
							<input
								type="checkbox"
								checked={cfg.force_dns}
								onChange={e =>
									setCfg({ ...cfg, force_dns: (e.target as HTMLInputElement).checked })
								}
							/>
							<span>{tr('field.force_dns')}</span>
						</label>
					</div>
				</SectionCard>
			)}
		</div>
	);
}
