import { useState } from 'preact/hooks';
import {
	BTN_DANGER_GHOST_CLS,
	BTN_DEFAULT_CLS,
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
	onAddSub: (name: string, url: string) => Promise<boolean>;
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
	onAddSub,
	onSyncSubs,
	onDeleteSub,
}: SubscriptionsTabProps) {
	const [subName, setSubName] = useState('');
	const [subUrl, setSubUrl] = useState('');
	const [urlError, setUrlError] = useState<string | null>(null);

	const handleAdd = async (e?: Event) => {
		e?.preventDefault();
		if (!validateSubUrl(subUrl)) {
			setUrlError(tr('error.invalid_sub_url'));
			return;
		}
		setUrlError(null);
		const ok = await onAddSub(subName.trim(), subUrl.trim());
		if (ok) {
			setSubName('');
			setSubUrl('');
		}
	};

	const syncing = syncStatus === 'running';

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
					onSubmit={e => void handleAdd(e)}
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
							<div class="flex items-center gap-2">
								<input
									type="url"
									class={`${INPUT_CLS} flex-1 font-mono`}
									placeholder="https://example.com/sub"
									value={subUrl}
									onInput={e => {
										setSubUrl((e.target as HTMLInputElement).value);
										if (urlError) setUrlError(null);
									}}
								/>
								<button
									type="submit"
									disabled={busy || syncing || subUrl.trim() === ''}
									class={`${BTN_DEFAULT_CLS} shrink-0`}
								>
									{tr('action.add_sub')}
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
						{subs.map(s => (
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
								<div class="flex shrink-0 items-center gap-1">
									<CopyButton text={s.url} />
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
						))}
					</div>
				)}
			</div>
		</SectionCard>
	);
}
