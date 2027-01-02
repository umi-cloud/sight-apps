import { useState } from 'preact/hooks';
import {
	BTN_DEFAULT_CLS,
	BTN_DEFAULT_SM_CLS,
	Badge,
	ConfirmModal,
	CopyButton,
	DirPicker,
	FormField,
	INPUT_CLS,
	LogViewer,
	SecretInput,
	SectionCard,
	SettingRow,
	StickySaveBar,
	Switch,
	TEXTAREA_CLS,
	ToggleGroup,
	formatBytes,
	formatDateTime,
	pushToast,
} from '@sight/sdk';
import { GlobeIcon, HardDriveIcon, LinkIcon, SlidersIcon } from '../icons';
import {
	buildRpcEndpoint,
	validateConfigDraft,
	type Aria2Config,
	type Aria2Status,
	type FileAllocation,
	type ProxyMode,
	type TrackerSchedule,
	type TrackerSource,
} from '../logic';

interface SettingsTabProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	cfg: Aria2Config;
	status: Aria2Status;
	dirty: boolean;
	busy: boolean;
	updatingTrackers: boolean;
	runtimeLogs: readonly string[];
	logsOpen: boolean;
	logsLoading: boolean;
	onChange: (next: Aria2Config) => void;
	onDiscard: () => void;
	onSave: () => void;
	onRegenerateSecret: () => Promise<void>;
	onUpdateTrackers: () => void;
	onLoadLogs: () => void;
	onClearLogs: () => void;
}

export function SettingsTab({
	tr,
	cfg,
	status,
	dirty,
	busy,
	updatingTrackers,
	runtimeLogs,
	logsOpen,
	logsLoading,
	onChange,
	onDiscard,
	onSave,
	onRegenerateSecret,
	onUpdateTrackers,
	onLoadLogs,
	onClearLogs,
}: SettingsTabProps) {
	const [browseDir, setBrowseDir] = useState(false);
	const [confirmRegen, setConfirmRegen] = useState(false);

	const validationErr = dirty ? validateConfigDraft(cfg) : null;
	const fieldErr = (field: keyof Aria2Config): string | undefined =>
		validationErr?.field === field ? tr(validationErr.key) : undefined;

	const host = typeof window !== 'undefined' ? window.location.hostname : '127.0.0.1';
	const rpcUrl = buildRpcEndpoint(cfg.rpc_port, host);

	const clampNum = (raw: string, min: number, max: number, fallback: number): number => {
		const n = Number(raw);
		if (!Number.isFinite(n)) return fallback;
		return Math.min(max, Math.max(min, Math.trunc(n)));
	};

	return (
		<div class="space-y-4">
			<SectionCard title={tr('section.rpc')} icon={<LinkIcon />}>
				<div class="space-y-4">
					<SettingRow label={tr('field.rpc_allow_lan')} description={tr('field.rpc_allow_lan_desc')}>
						<Switch
							checked={cfg.rpc_allow_lan}
							disabled={busy}
							onChange={checked => onChange({ ...cfg, rpc_allow_lan: checked })}
							ariaLabel={tr('field.rpc_allow_lan')}
						/>
					</SettingRow>

					<div class="grid grid-cols-1 gap-4 border-t border-border-subtle pt-4 sm:grid-cols-2">
						<FormField label={tr('field.rpc_endpoint')} hint={tr('field.rpc_endpoint_hint')} asGroup>
							<div class="flex items-center gap-2">
								<input type="text" readOnly class={`${INPUT_CLS} flex-1 font-mono`} value={rpcUrl} />
								<CopyButton text={rpcUrl} label={tr('action.copy')} />
							</div>
						</FormField>

						<FormField label={tr('field.rpc_port')} error={fieldErr('rpc_port')}>
							<input
								type="number"
								min={1024}
								max={65535}
								class={`${INPUT_CLS} font-mono tabular-nums`}
								value={cfg.rpc_port}
								onInput={e =>
									onChange({
										...cfg,
										rpc_port: clampNum((e.target as HTMLInputElement).value, 1, 65535, 6800),
									})
								}
							/>
						</FormField>
					</div>

					<FormField
						label={tr('field.rpc_secret')}
						hint={tr('field.rpc_secret_hint')}
						error={fieldErr('rpc_secret')}
						asGroup
					>
						<div class="flex flex-wrap items-center gap-2">
							<div class="min-w-[14rem] flex-1">
								<SecretInput
									value={cfg.rpc_secret}
									mono
									disabled={busy}
									onInput={val => onChange({ ...cfg, rpc_secret: val })}
								/>
							</div>
							<CopyButton text={cfg.rpc_secret} label={tr('action.copy')} />
							<button
								type="button"
								class={BTN_DEFAULT_SM_CLS}
								disabled={busy}
								onClick={() => setConfirmRegen(true)}
							>
								{tr('action.regenerate_secret')}
							</button>
						</div>
					</FormField>
				</div>
			</SectionCard>

			<SectionCard title={tr('section.storage_perf')} icon={<HardDriveIcon />}>
				<div class="space-y-4">
					<FormField
						label={tr('field.download_dir')}
						hint={
							status.total_bytes > 0
								? tr('field.download_dir_space', {
										free: formatBytes(status.free_bytes),
										total: formatBytes(status.total_bytes),
									})
								: tr('field.download_dir_hint')
						}
						error={fieldErr('download_dir')}
						asGroup
					>
						<div class="space-y-2">
							<div class="flex flex-wrap items-center gap-2">
								<input
									type="text"
									class={`${INPUT_CLS} max-w-lg flex-1 font-mono`}
									placeholder="/mnt/sda1/Downloads"
									value={cfg.download_dir}
									onInput={e =>
										onChange({ ...cfg, download_dir: (e.target as HTMLInputElement).value })
									}
								/>
								<button
									type="button"
									class={BTN_DEFAULT_SM_CLS}
									disabled={busy}
									onClick={() => setBrowseDir(prev => !prev)}
								>
									{tr('action.browse_dir')}
								</button>
							</div>
							{browseDir && (
								<div class="max-w-xl rounded-lg border border-border-subtle bg-surface-muted p-3">
									<DirPicker
										value={cfg.download_dir}
										onChange={nextPath => onChange({ ...cfg, download_dir: nextPath })}
										writableOnly
										showInput={false}
										disabled={busy}
										onError={msg => pushToast(msg, 'danger')}
									/>
								</div>
							)}
						</div>
					</FormField>

					<div class="grid grid-cols-1 gap-4 border-t border-border-subtle pt-4 sm:grid-cols-2 lg:grid-cols-4">
						<FormField label={tr('field.max_concurrent')}>
							<input
								type="number"
								min={1}
								max={32}
								class={`${INPUT_CLS} font-mono tabular-nums`}
								value={cfg.max_concurrent_downloads}
								onInput={e =>
									onChange({
										...cfg,
										max_concurrent_downloads: clampNum(
											(e.target as HTMLInputElement).value,
											1,
											32,
											5,
										),
									})
								}
							/>
						</FormField>

						<FormField label={tr('field.max_conn_per_server')} hint={tr('field.max_conn_hint')}>
							<input
								type="number"
								min={1}
								max={16}
								class={`${INPUT_CLS} font-mono tabular-nums`}
								value={cfg.max_connection_per_server}
								onInput={e =>
									onChange({
										...cfg,
										max_connection_per_server: clampNum(
											(e.target as HTMLInputElement).value,
											1,
											16,
											16,
										),
									})
								}
							/>
						</FormField>

						<FormField label={tr('field.split')}>
							<input
								type="number"
								min={1}
								max={64}
								class={`${INPUT_CLS} font-mono tabular-nums`}
								value={cfg.split}
								onInput={e =>
									onChange({
										...cfg,
										split: clampNum((e.target as HTMLInputElement).value, 1, 64, 16),
									})
								}
							/>
						</FormField>

						<FormField label={tr('field.disk_cache')}>
							<input
								type="number"
								min={0}
								max={256}
								class={`${INPUT_CLS} font-mono tabular-nums`}
								value={cfg.disk_cache_mb}
								onInput={e =>
									onChange({
										...cfg,
										disk_cache_mb: clampNum((e.target as HTMLInputElement).value, 0, 256, 32),
									})
								}
							/>
						</FormField>
					</div>

					<div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
						<FormField
							label={tr('field.dl_limit')}
							hint={tr('settings.speed_hint')}
							error={fieldErr('max_overall_download_limit')}
						>
							<input
								type="text"
								class={`${INPUT_CLS} font-mono`}
								placeholder="0"
								value={cfg.max_overall_download_limit}
								onInput={e =>
									onChange({
										...cfg,
										max_overall_download_limit: (e.target as HTMLInputElement).value,
									})
								}
							/>
						</FormField>

						<FormField
							label={tr('field.ul_limit')}
							hint={tr('settings.speed_hint')}
							error={fieldErr('max_overall_upload_limit')}
						>
							<input
								type="text"
								class={`${INPUT_CLS} font-mono`}
								placeholder="0"
								value={cfg.max_overall_upload_limit}
								onInput={e =>
									onChange({
										...cfg,
										max_overall_upload_limit: (e.target as HTMLInputElement).value,
									})
								}
							/>
						</FormField>

						<FormField label={tr('field.file_allocation')}>
							<select
								class={INPUT_CLS}
								value={cfg.file_allocation}
								onChange={e =>
									onChange({
										...cfg,
										file_allocation: (e.target as HTMLSelectElement).value as FileAllocation,
									})
								}
							>
								<option value="none">{tr('alloc.none')}</option>
								<option value="trunc">{tr('alloc.trunc')}</option>
								<option value="falloc">{tr('alloc.falloc')}</option>
								<option value="prealloc">{tr('alloc.prealloc')}</option>
							</select>
						</FormField>
					</div>

					<div class="border-t border-border-subtle pt-3">
						<SettingRow label={tr('field.continue_download')} description={tr('field.continue_desc')}>
							<Switch
								checked={cfg.continue_download}
								disabled={busy}
								onChange={checked => onChange({ ...cfg, continue_download: checked })}
								ariaLabel={tr('field.continue_download')}
							/>
						</SettingRow>
					</div>

					<FormField label={tr('field.user_agent')}>
						<input
							type="text"
							class={`${INPUT_CLS} font-mono`}
							value={cfg.user_agent}
							onInput={e => onChange({ ...cfg, user_agent: (e.target as HTMLInputElement).value })}
						/>
					</FormField>
				</div>
			</SectionCard>

			<SectionCard
				title={tr('section.bt_trackers')}
				icon={<GlobeIcon />}
				actions={
					<div class="flex flex-wrap items-center gap-2">
						<Badge tone={status.trackers_count > 0 ? 'success' : 'neutral'}>
							{tr('trackers.count_badge', { count: status.trackers_count })}
						</Badge>
						<button
							type="button"
							class={BTN_DEFAULT_CLS}
							disabled={busy || updatingTrackers}
							onClick={onUpdateTrackers}
						>
							{tr('action.update_trackers')}
						</button>
					</div>
				}
			>
				<div class="space-y-4">
					<SettingRow
						label={tr('field.tracker_source')}
						description={
							status.trackers_updated_ts > 0
								? tr('trackers.last_updated', { time: formatDateTime(status.trackers_updated_ts) })
								: tr('trackers.source_desc')
						}
					>
						<ToggleGroup<TrackerSource>
							value={cfg.tracker_source}
							onChange={tracker_source => onChange({ ...cfg, tracker_source })}
							items={[
								{ id: 'xiu2-best', label: tr('trackers.xiu2_best') },
								{ id: 'xiu2-all', label: tr('trackers.xiu2_all') },
								{ id: 'ngosang-best', label: tr('trackers.ngosang_best') },
								{ id: 'custom', label: tr('trackers.custom') },
							]}
						/>
					</SettingRow>

					<FormField
						label={tr('field.tracker_custom')}
						hint={tr('field.tracker_custom_hint')}
						error={fieldErr('tracker_custom_urls')}
					>
						<textarea
							rows={2}
							class={`${TEXTAREA_CLS} font-mono`}
							placeholder="https://example.com/trackers.txt"
							value={cfg.tracker_custom_urls}
							onInput={e =>
								onChange({ ...cfg, tracker_custom_urls: (e.target as HTMLTextAreaElement).value })
							}
						/>
					</FormField>

					<SettingRow label={tr('field.tracker_schedule')} description={tr('field.tracker_schedule_desc')}>
						<ToggleGroup<TrackerSchedule>
							value={cfg.tracker_schedule}
							onChange={tracker_schedule => onChange({ ...cfg, tracker_schedule })}
							items={[
								{ id: 'off', label: tr('schedule.off') },
								{ id: 'daily', label: tr('schedule.daily') },
								{ id: 'weekly', label: tr('schedule.weekly') },
							]}
						/>
					</SettingRow>

					<div class="grid grid-cols-1 gap-4 border-t border-border-subtle pt-4 sm:grid-cols-2 lg:grid-cols-4">
						<FormField label={tr('field.bt_port')} error={fieldErr('bt_port')}>
							<input
								type="number"
								min={1024}
								max={65535}
								class={`${INPUT_CLS} font-mono tabular-nums`}
								value={cfg.bt_port}
								onInput={e =>
									onChange({
										...cfg,
										bt_port: clampNum((e.target as HTMLInputElement).value, 1, 65535, 6881),
									})
								}
							/>
						</FormField>

						<FormField label={tr('field.dht_port')} error={fieldErr('dht_port')}>
							<input
								type="number"
								min={1024}
								max={65535}
								class={`${INPUT_CLS} font-mono tabular-nums`}
								value={cfg.dht_port}
								onInput={e =>
									onChange({
										...cfg,
										dht_port: clampNum((e.target as HTMLInputElement).value, 1, 65535, 6881),
									})
								}
							/>
						</FormField>

						<FormField
							label={tr('field.seed_ratio')}
							hint={tr('field.seed_ratio_hint')}
							error={fieldErr('seed_ratio')}
						>
							<input
								type="text"
								class={`${INPUT_CLS} font-mono tabular-nums`}
								placeholder="0.1"
								value={cfg.seed_ratio}
								onInput={e => onChange({ ...cfg, seed_ratio: (e.target as HTMLInputElement).value })}
							/>
						</FormField>

						<FormField label={tr('field.seed_time')} hint={tr('field.seed_time_hint')}>
							<input
								type="number"
								min={0}
								max={10080}
								class={`${INPUT_CLS} font-mono tabular-nums`}
								value={cfg.seed_time}
								onInput={e =>
									onChange({
										...cfg,
										seed_time: clampNum((e.target as HTMLInputElement).value, 0, 10080, 0),
									})
								}
							/>
						</FormField>
					</div>

					<div class="border-t border-border-subtle pt-3">
						<SettingRow label={tr('field.enable_dht')} description={tr('field.enable_dht_desc')}>
							<Switch
								checked={cfg.enable_dht}
								disabled={busy}
								onChange={checked => onChange({ ...cfg, enable_dht: checked })}
								ariaLabel={tr('field.enable_dht')}
							/>
						</SettingRow>
						<SettingRow label={tr('field.bt_encryption')} description={tr('field.bt_encryption_desc')}>
							<Switch
								checked={cfg.bt_force_encryption}
								disabled={busy}
								onChange={checked => onChange({ ...cfg, bt_force_encryption: checked })}
								ariaLabel={tr('field.bt_encryption')}
							/>
						</SettingRow>
					</div>
				</div>
			</SectionCard>

			<SectionCard
				title={tr('section.proxy_logs')}
				icon={<SlidersIcon />}
				actions={
					<button type="button" class={BTN_DEFAULT_CLS} disabled={busy} onClick={onLoadLogs}>
						{tr('action.load_logs')}
					</button>
				}
			>
				<div class="space-y-4">
					<SettingRow label={tr('field.proxy_mode')} description={tr('field.proxy_mode_desc')}>
						<ToggleGroup<ProxyMode>
							value={cfg.proxy_mode}
							onChange={proxy_mode => onChange({ ...cfg, proxy_mode })}
							items={[
								{ id: 'system', label: tr('proxy.system') },
								{ id: 'custom', label: tr('proxy.custom') },
							]}
						/>
					</SettingRow>

					{cfg.proxy_mode === 'custom' && (
						<FormField
							label={tr('field.proxy_url')}
							hint={tr('field.proxy_url_hint')}
							error={fieldErr('proxy_url')}
						>
							<input
								type="text"
								class={`${INPUT_CLS} max-w-lg font-mono`}
								placeholder="http://127.0.0.1:7890"
								value={cfg.proxy_url}
								onInput={e => onChange({ ...cfg, proxy_url: (e.target as HTMLInputElement).value })}
							/>
						</FormField>
					)}

					{logsOpen && (
						<LogViewer
							lines={runtimeLogs}
							title={tr('action.load_logs')}
							status="idle"
							searchable
							levelFilter
							autoFollow
							copyable
							exportFilename="aria2.log"
							maxHeight="max(20rem, calc(100dvh - 26rem))"
							emptyMessage={tr('logs.empty')}
							headerActions={
								<>
									<button
										type="button"
										disabled={logsLoading}
										class={BTN_DEFAULT_SM_CLS}
										onClick={onLoadLogs}
									>
										{tr('action.refresh')}
									</button>
									<button type="button" class={BTN_DEFAULT_SM_CLS} onClick={onClearLogs}>
										{tr('common.close')}
									</button>
								</>
							}
						/>
					)}
				</div>
			</SectionCard>

			<StickySaveBar
				dirty={dirty}
				busy={busy}
				disabled={validationErr != null}
				message={tr('status.unsaved')}
				onDiscard={onDiscard}
				discardLabel={tr('action.discard')}
				onSave={onSave}
				saveLabel={tr('action.save')}
			/>

			<ConfirmModal
				open={confirmRegen}
				title={tr('confirm.regen_secret_title')}
				description={tr('confirm.regen_secret_desc')}
				confirmLabel={tr('action.regenerate_secret')}
				tone="warning"
				busy={busy}
				onCancel={() => setConfirmRegen(false)}
				onConfirm={() => {
					setConfirmRegen(false);
					void onRegenerateSecret();
				}}
			/>
		</div>
	);
}
