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
	ToggleGroup,
	formatDateTime,
} from '@sight/sdk';
import { StreamTaskPanel, type StreamTaskStatus } from '../../../../shared/ui/StreamTaskPanel';
import { RssIcon } from '../icons';
import type { HomeProxySubscription, SubSchedule } from '../logic';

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

	const handleAdd = async () => {
		const ok = await onAddSub(subName, subUrl);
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
		>
			<div class="mb-4 border-b border-border-subtle pb-4">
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
			</div>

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
						disabled={busy || syncing || subUrl.trim() === ''}
						class={BTN_DEFAULT_CLS}
						onClick={() => void handleAdd()}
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
						<div key={s.id} class="sight-hp-row flex items-center justify-between gap-3 px-4 py-3">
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
		</SectionCard>
	);
}
