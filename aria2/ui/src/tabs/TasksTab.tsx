import { useState } from 'preact/hooks';
import {
	ActionMenu,
	BTN_DEFAULT_CLS,
	BTN_DEFAULT_SM_CLS,
	BTN_PRIMARY_CLS,
	Badge,
	ConfirmModal,
	EmptyState,
	SectionCard,
	TableSkeleton,
	ToggleGroup,
	Toolbar,
	copyToClipboard,
	formatBytes,
	formatDuration,
	getLocale,
	pushToast,
	type ActionMenuItem,
	type BadgeTone,
} from '@sight/sdk';
import { ListIcon, PauseIcon, PlayIcon, PlusIcon, RefreshIcon } from '../icons';
import {
	calcProgress,
	estimateEtaSecs,
	formatSpeedBytes,
	type Aria2Task,
	type TaskStatus,
} from '../logic';

export type TaskGroup = 'active' | 'waiting' | 'stopped';

const STATUS_META: Record<TaskStatus, { key: string; tone: BadgeTone }> = {
	active: { key: 'task.status_active', tone: 'info' },
	waiting: { key: 'task.status_waiting', tone: 'neutral' },
	paused: { key: 'task.status_paused', tone: 'warning' },
	complete: { key: 'task.status_complete', tone: 'success' },
	error: { key: 'task.status_error', tone: 'danger' },
	removed: { key: 'task.status_removed', tone: 'neutral' },
};

interface TasksTabProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	running: boolean;
	loading: boolean;
	busy: boolean;
	group: TaskGroup;
	onChangeGroup: (next: TaskGroup) => void;
	activeTasks: readonly Aria2Task[];
	waitingTasks: readonly Aria2Task[];
	stoppedTasks: readonly Aria2Task[];
	onOpenAdd: () => void;
	onInspectTask: (gid: string) => void;
	onTaskAction: (
		op: 'pause' | 'unpause' | 'remove' | 'remove_files' | 'retry' | 'pause_all' | 'unpause_all' | 'purge_stopped',
		gid?: string,
	) => Promise<void>;
	onStartService: () => void;
}

export function TasksTab({
	tr,
	running,
	loading,
	busy,
	group,
	onChangeGroup,
	activeTasks,
	waitingTasks,
	stoppedTasks,
	onOpenAdd,
	onInspectTask,
	onTaskAction,
	onStartService,
}: TasksTabProps) {
	const [query, setQuery] = useState('');
	const [confirmDelete, setConfirmDelete] = useState<Aria2Task | null>(null);

	const loc = getLocale();
	const currentList =
		group === 'active' ? activeTasks : group === 'waiting' ? waitingTasks : stoppedTasks;
	const kw = query.trim().toLowerCase();
	const visibleTasks = kw
		? currentList.filter(
				item =>
					item.name.toLowerCase().includes(kw) ||
					item.uri.toLowerCase().includes(kw) ||
					item.error_message.toLowerCase().includes(kw),
			)
		: currentList;

	const buildRowMenu = (task: Aria2Task): ActionMenuItem[] => {
		const items: ActionMenuItem[] = [
			{
				id: 'detail',
				label: tr('action.view_detail'),
				onSelect: () => onInspectTask(task.gid),
			},
		];
		if (task.uri) {
			items.push({
				id: 'copy',
				label: tr('action.copy_link'),
				onSelect: () => {
					void copyToClipboard(task.uri).then(ok => {
						if (ok) pushToast(tr('status.copied'), 'success');
					});
				},
			});
		}
		if (task.status === 'error' || task.status === 'removed') {
			items.push({
				id: 'retry',
				label: tr('action.retry'),
				disabled: busy,
				onSelect: () => void onTaskAction('retry', task.gid),
			});
		}
		items.push({ kind: 'divider' });
		items.push({
			id: 'remove',
			label: tr('action.remove_record'),
			disabled: busy,
			onSelect: () => void onTaskAction('remove', task.gid),
		});
		items.push({
			id: 'remove_files',
			label: tr('action.delete_with_files'),
			tone: 'danger',
			disabled: busy,
			onSelect: () => setConfirmDelete(task),
		});
		return items;
	};

	return (
		<div class="space-y-4">
			<SectionCard title={tr('section.tasks')} icon={<ListIcon />} flush>
				<div class="border-b border-border-subtle px-5 py-3">
					<Toolbar
						query={query}
						onQueryChange={setQuery}
						searchPlaceholder={tr('tasks.search_placeholder')}
						filters={
							<ToggleGroup<TaskGroup>
								value={group}
								onChange={onChangeGroup}
								items={[
									{
										id: 'active',
										label: tr('tasks.group_active', { count: activeTasks.length }),
									},
									{
										id: 'waiting',
										label: tr('tasks.group_waiting', { count: waitingTasks.length }),
									},
									{
										id: 'stopped',
										label: tr('tasks.group_stopped', { count: stoppedTasks.length }),
									},
								]}
							/>
						}
						actions={
							running ? (
								<div class="flex flex-wrap items-center gap-1.5">
									{group !== 'stopped' && activeTasks.length > 0 && (
										<button
											type="button"
											class={BTN_DEFAULT_SM_CLS}
											disabled={busy}
											onClick={() => void onTaskAction('pause_all')}
										>
											{tr('action.pause_all')}
										</button>
									)}
									{group !== 'stopped' && waitingTasks.length > 0 && (
										<button
											type="button"
											class={BTN_DEFAULT_SM_CLS}
											disabled={busy}
											onClick={() => void onTaskAction('unpause_all')}
										>
											{tr('action.resume_all')}
										</button>
									)}
									{group === 'stopped' && stoppedTasks.length > 0 && (
										<button
											type="button"
											class={BTN_DEFAULT_SM_CLS}
											disabled={busy}
											onClick={() => void onTaskAction('purge_stopped')}
										>
											{tr('action.purge_stopped')}
										</button>
									)}
								</div>
							) : undefined
						}
					/>
				</div>

				{!running ? (
					<div class="p-6">
						<EmptyState
							message={tr('tasks.service_stopped')}
							action={
								<button
									type="button"
									class={BTN_PRIMARY_CLS}
									disabled={busy}
									onClick={onStartService}
								>
									{tr('action.start')}
								</button>
							}
						/>
					</div>
				) : loading && currentList.length === 0 ? (
					<div class="p-5">
						<TableSkeleton rows={4} />
					</div>
				) : visibleTasks.length === 0 ? (
					<div class="p-6">
						<EmptyState
							message={kw ? tr('tasks.empty_filtered') : tr('tasks.empty')}
							action={
								!kw ? (
									<button type="button" class={BTN_DEFAULT_CLS} onClick={onOpenAdd}>
										<PlusIcon />
										{tr('action.new_task')}
									</button>
								) : undefined
							}
						/>
					</div>
				) : (
					<div class="sight-table-wrap">
						<table class="sight-table">
							<thead>
								<tr>
									<th>{tr('tasks.col_name')}</th>
									<th>{tr('tasks.col_status')}</th>
									<th class="text-right">{tr('tasks.col_progress')}</th>
									<th class="text-right">{tr('tasks.col_speed')}</th>
									<th class="text-right">{tr('tasks.col_actions')}</th>
								</tr>
							</thead>
							<tbody>
								{visibleTasks.map(task => {
									const meta = STATUS_META[task.status] ?? STATUS_META.error;
									const pct = calcProgress(task.completed_length, task.total_length);
									const eta =
										task.status === 'active'
											? estimateEtaSecs(
													task.completed_length,
													task.total_length,
													task.download_speed,
												)
											: null;
									const fillCls =
										task.status === 'complete'
											? 'is-complete'
											: task.status === 'error'
												? 'is-error'
												: task.status === 'paused'
													? 'is-paused'
													: '';
									return (
										<tr key={task.gid} class="sight-a2-task-row">
											<td>
												<div class="max-w-[22rem] space-y-1.5">
													<div class="flex items-center gap-1.5">
														<button
															type="button"
															class="truncate text-left font-medium text-heading hover:underline"
															title={task.name}
															onClick={() => onInspectTask(task.gid)}
														>
															{task.name}
														</button>
														{task.is_bt && <Badge tone="neutral">BT</Badge>}
													</div>
													<div class="sight-a2-progress">
														<div
															class={`sight-a2-progress-fill ${fillCls}`}
															style={{ width: `${pct.toFixed(1)}%` }}
														/>
													</div>
													{task.status === 'error' && task.error_message && (
														<div class="truncate text-xs text-danger" title={task.error_message}>
															{task.error_message}
														</div>
													)}
													{task.is_bt && task.status === 'active' && (
														<div class="text-xs tabular-nums text-muted">
															{tr('tasks.bt_meta', {
																conns: task.connections,
																seeders: task.num_seeders,
															})}
														</div>
													)}
												</div>
											</td>
											<td class="whitespace-nowrap">
												<Badge tone={meta.tone} dot>
													{tr(meta.key)}
												</Badge>
											</td>
											<td class="whitespace-nowrap text-right tabular-nums text-xs">
												<div class="font-medium text-heading">
													{task.total_length > 0 ? `${pct.toFixed(1)}%` : '—'}
												</div>
												<div class="text-muted">
													{task.total_length > 0
														? `${formatBytes(task.completed_length)} / ${formatBytes(task.total_length)}`
														: formatBytes(task.completed_length)}
												</div>
											</td>
											<td class="whitespace-nowrap text-right tabular-nums text-xs">
												{task.status === 'active' ? (
													<>
														<div class="font-medium text-heading">
															↓ {formatSpeedBytes(task.download_speed)}
														</div>
														<div class="text-muted">
															{eta != null
																? tr('tasks.eta', { time: formatDuration(eta, loc) })
																: task.upload_speed > 0
																	? `↑ ${formatSpeedBytes(task.upload_speed)}`
																	: '—'}
														</div>
													</>
												) : (
													<span class="text-muted">—</span>
												)}
											</td>
											<td class="whitespace-nowrap text-right">
												<div class="inline-flex items-center justify-end gap-1.5">
													{task.status === 'active' && (
														<button
															type="button"
															class={BTN_DEFAULT_SM_CLS}
															disabled={busy}
															onClick={() => void onTaskAction('pause', task.gid)}
														>
															<PauseIcon />
															{tr('action.pause')}
														</button>
													)}
													{(task.status === 'paused' || task.status === 'waiting') && (
														<button
															type="button"
															class={BTN_DEFAULT_SM_CLS}
															disabled={busy}
															onClick={() => void onTaskAction('unpause', task.gid)}
														>
															<PlayIcon />
															{tr('action.resume')}
														</button>
													)}
													{task.status === 'error' && (
														<button
															type="button"
															class={BTN_DEFAULT_SM_CLS}
															disabled={busy}
															onClick={() => void onTaskAction('retry', task.gid)}
														>
															<RefreshIcon />
															{tr('action.retry')}
														</button>
													)}
													<ActionMenu
														items={buildRowMenu(task)}
														ariaLabel={tr('tasks.col_actions')}
														disabled={busy}
													/>
												</div>
											</td>
										</tr>
									);
								})}
							</tbody>
						</table>
					</div>
				)}
			</SectionCard>

			<ConfirmModal
				open={confirmDelete != null}
				title={tr('confirm.delete_files_title')}
				description={tr('confirm.delete_files_desc', { name: confirmDelete?.name ?? '' })}
				confirmLabel={tr('action.delete_with_files')}
				tone="danger"
				busy={busy}
				onCancel={() => setConfirmDelete(null)}
				onConfirm={() => {
					if (!confirmDelete) return;
					const gid = confirmDelete.gid;
					setConfirmDelete(null);
					void onTaskAction('remove_files', gid);
				}}
			/>
		</div>
	);
}
