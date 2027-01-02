import { useState } from 'preact/hooks';
import {
	BTN_DANGER_GHOST_CLS,
	BTN_DEFAULT_CLS,
	BTN_DEFAULT_SM_CLS,
	BTN_PRIMARY_CLS,
	CopyButton,
	EmptyState,
	FormField,
	INPUT_CLS,
	SectionCard,
	SettingRow,
	StreamTaskPanel,
	ToggleGroup,
	formatDateTime,
	type StreamTaskStatus,
} from '@sight/sdk';
import { RssIcon } from '../icons';
import { validateSubUrl, type HomeProxySubscription, type SubSchedule } from '../logic';

interface SubscriptionsTabProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	subs: readonly HomeProxySubscription[];
	subSchedule: SubSchedule;
	busy: boolean;
	syncStatus: StreamTaskStatus;
	syncPercent: number;
	syncLogs: readonly string[];
	syncError: string | null;
	onClearSyncLog: () => void;
	onChangeSchedule: (sched: SubSchedule) => void;
	onSaveSub: (
		id: string | null,
		name: string,
		url: string,
		syncAfter?: boolean,
	) => Promise<boolean>;
	onSyncSubs: () => void;
	onDeleteSub: (sub: HomeProxySubscription) => void;
}

export function SubscriptionsTab({
	tr,
	subs,
	subSchedule,
	busy,
	syncStatus,
	syncPercent,
	syncLogs,
	syncError,
	onClearSyncLog,
	onChangeSchedule,
	onSaveSub,
	onSyncSubs,
	onDeleteSub,
}: SubscriptionsTabProps) {
	const [subName, setSubName] = useState('');
	const [subUrl, setSubUrl] = useState('');
	const [urlError, setUrlError] = useState<string | null>(null);
	const [editingSubId, setEditingSubId] = useState<string | null>(null);
	const [editName, setEditName] = useState('');
	const [editUrl, setEditUrl] = useState('');
	const [editUrlError, setEditUrlError] = useState<string | null>(null);

	const handleAdd = async (syncAfter: boolean, e?: Event) => {
		e?.preventDefault();
		if (!validateSubUrl(subUrl)) {
			setUrlError(tr('error.invalid_sub_url'));
			return;
		}
		setUrlError(null);
		const ok = await onSaveSub(null, subName.trim(), subUrl.trim(), syncAfter);
		if (ok) {
			setSubName('');
			setSubUrl('');
		}
	};

	const startEdit = (sub: HomeProxySubscription) => {
		setEditingSubId(sub.id);
		setEditName(sub.name);
		setEditUrl(sub.url);
		setEditUrlError(null);
	};

	const cancelEdit = () => {
		setEditingSubId(null);
		setEditUrlError(null);
	};

	const handleSaveEdit = async (e?: Event) => {
		e?.preventDefault();
		if (!editingSubId) return;
		if (!validateSubUrl(editUrl)) {
			setEditUrlError(tr('error.invalid_sub_url'));
			return;
		}
		setEditUrlError(null);
		const ok = await onSaveSub(editingSubId, editName.trim(), editUrl.trim(), false);
		if (ok) {
			setEditingSubId(null);
		}
	};

	const syncing = syncStatus === 'running';
	const canAdd = !busy && !syncing && subUrl.trim() !== '';

	return (
		<SectionCard
			title={tr('section.subscriptions')}
			icon={<RssIcon />}
			actions={
				<button
					type="button"
					disabled={busy || syncing || subs.length === 0}
					class={BTN_PRIMARY_CLS}
					onClick={onSyncSubs}
				>
					{tr('action.sync_subs')}
				</button>
			}
			flush
		>
			<div class="space-y-4 px-5 py-4">
				<SettingRow label={tr('subs.schedule')}>
					<ToggleGroup<SubSchedule>
						value={subSchedule}
						onChange={next => {
							if (!busy) onChangeSchedule(next);
						}}
						items={[
							{ id: 'off', label: tr('subs.schedule_off') },
							{ id: 'daily', label: tr('subs.schedule_daily') },
							{ id: 'weekly', label: tr('subs.schedule_weekly') },
						]}
					/>
				</SettingRow>

				<StreamTaskPanel
					status={syncStatus}
					percent={syncPercent}
					titleRunning={tr('stream.running', { percent: syncPercent })}
					titleDone={tr('stream.done')}
					titleError={tr('stream.failed')}
					logs={syncLogs}
					errorMessage={syncError}
					closeLabel={tr('action.clear')}
					onClose={onClearSyncLog}
				/>

				<form
					onSubmit={e => void handleAdd(false, e)}
					class="grid grid-cols-1 gap-3 border-t border-border-subtle pt-4 sm:grid-cols-3"
				>
					<div>
						<FormField label={tr('field.sub_name')}>
							<input
								type="text"
								class={INPUT_CLS}
								placeholder={tr('field.sub_name_placeholder')}
								value={subName}
								onInput={e => setSubName((e.target as HTMLInputElement).value)}
							/>
						</FormField>
					</div>
					<div class="sm:col-span-2">
						<FormField label={tr('field.sub_url')} error={urlError ?? undefined} asGroup>
							<div class="flex flex-wrap items-center gap-2">
								<input
									type="url"
									class={`${INPUT_CLS} min-w-[12rem] flex-1 font-mono`}
									placeholder="https://example.com/sub"
									value={subUrl}
									onInput={e => {
										setSubUrl((e.target as HTMLInputElement).value);
										if (urlError) setUrlError(null);
									}}
								/>
								<button
									type="submit"
									disabled={!canAdd}
									class={`${BTN_DEFAULT_CLS} shrink-0`}
								>
									{tr('action.add_sub')}
								</button>
								<button
									type="button"
									disabled={!canAdd}
									class={`${BTN_DEFAULT_CLS} shrink-0`}
									onClick={() => void handleAdd(true)}
								>
									{tr('action.add_and_sync')}
								</button>
							</div>
						</FormField>
					</div>
				</form>
			</div>

			<div class="border-t border-border-subtle">
				{subs.length === 0 ? (
					<EmptyState message={tr('subs.empty')} />
				) : (
					<div class="divide-y divide-border-subtle text-xs">
						{subs.map(s =>
							editingSubId === s.id ? (
								<form
									key={s.id}
									onSubmit={e => void handleSaveEdit(e)}
									class="grid grid-cols-1 gap-3 bg-surface-muted px-5 py-3 sm:grid-cols-3"
								>
									<div>
										<FormField label={tr('field.sub_name')}>
											<input
												type="text"
												class={INPUT_CLS}
												placeholder={tr('field.sub_name_placeholder')}
												value={editName}
												onInput={e => setEditName((e.target as HTMLInputElement).value)}
											/>
										</FormField>
									</div>
									<div class="sm:col-span-2">
										<FormField
											label={tr('field.sub_url')}
											error={editUrlError ?? undefined}
											asGroup
										>
											<div class="flex flex-wrap items-center gap-2">
												<input
													type="url"
													class={`${INPUT_CLS} min-w-[12rem] flex-1 font-mono`}
													placeholder="https://example.com/sub"
													value={editUrl}
													onInput={e => {
														setEditUrl((e.target as HTMLInputElement).value);
														if (editUrlError) setEditUrlError(null);
													}}
												/>
												<button
													type="submit"
													disabled={busy || syncing || editUrl.trim() === ''}
													class={`${BTN_PRIMARY_CLS} shrink-0`}
												>
													{tr('action.save')}
												</button>
												<button
													type="button"
													disabled={busy || syncing}
													class={`${BTN_DEFAULT_CLS} shrink-0`}
													onClick={cancelEdit}
												>
													{tr('action.cancel')}
												</button>
											</div>
										</FormField>
									</div>
								</form>
							) : (
								<div
									key={s.id}
									class="sight-hp-row flex items-center justify-between gap-3 px-5 py-3"
								>
									<div class="min-w-0">
										<div class="flex items-center gap-2">
											<span class="truncate font-semibold text-heading">{s.name}</span>
											{s.updated_ts > 0 && (
												<span class="shrink-0 text-xs text-muted tabular-nums">
													{tr('subs.updated_at', { time: formatDateTime(s.updated_ts) })}
												</span>
											)}
										</div>
										<div class="mt-0.5 truncate font-mono text-xs text-muted" title={s.url}>
											{s.url}
										</div>
									</div>
									<div class="flex shrink-0 items-center gap-1.5">
										<CopyButton text={s.url} />
										<button
											type="button"
											disabled={busy || syncing}
											class={BTN_DEFAULT_SM_CLS}
											onClick={() => startEdit(s)}
										>
											{tr('action.edit')}
										</button>
										<button
											type="button"
											disabled={busy || syncing}
											class={BTN_DANGER_GHOST_CLS}
											onClick={() => onDeleteSub(s)}
										>
											{tr('action.delete')}
										</button>
									</div>
								</div>
							),
						)}
					</div>
				)}
			</div>
		</SectionCard>
	);
}
