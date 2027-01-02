import {
	BTN_DEFAULT_CLS,
	Badge,
	Callout,
	DescriptionList,
	Drawer,
	Skeleton,
	formatBytes,
	type BadgeTone,
} from '@sight/sdk';
import {
	calcProgress,
	formatSpeedBytes,
	type Aria2TaskDetail,
	type TaskStatus,
} from '../logic';

const STATUS_META: Record<TaskStatus, { key: string; tone: BadgeTone }> = {
	active: { key: 'task.status_active', tone: 'info' },
	waiting: { key: 'task.status_waiting', tone: 'neutral' },
	paused: { key: 'task.status_paused', tone: 'warning' },
	complete: { key: 'task.status_complete', tone: 'success' },
	error: { key: 'task.status_error', tone: 'danger' },
	removed: { key: 'task.status_removed', tone: 'neutral' },
};

interface TaskDetailDrawerProps {
	open: boolean;
	loading: boolean;
	detail: Aria2TaskDetail | null;
	error: string | null;
	tr: (key: string, params?: Record<string, string | number>) => string;
	onClose: () => void;
}

export function TaskDetailDrawer({
	open,
	loading,
	detail,
	error,
	tr,
	onClose,
}: TaskDetailDrawerProps) {
	const task = detail?.task ?? null;
	const meta = task ? (STATUS_META[task.status] ?? STATUS_META.error) : null;
	const pct = task ? calcProgress(task.completed_length, task.total_length) : 0;

	return (
		<Drawer
			open={open}
			title={task?.name || tr('detail.title')}
			badge={meta ? <Badge tone={meta.tone}>{tr(meta.key)}</Badge> : undefined}
			size="lg"
			error={error}
			onClose={onClose}
			footer={
				<div class="flex justify-end">
					<button type="button" class={BTN_DEFAULT_CLS} onClick={onClose}>
						{tr('common.close')}
					</button>
				</div>
			}
		>
			{loading && !detail ? (
				<div class="space-y-3">
					<Skeleton class="h-24 w-full" />
					<Skeleton class="h-40 w-full" />
				</div>
			) : task && detail ? (
				<div class="space-y-4">
					{task.status === 'error' && task.error_message && (
						<Callout tone="danger" title={tr('detail.error_title')}>
							{task.error_message}
						</Callout>
					)}

					<DescriptionList
						cols={2}
						items={[
							{
								label: tr('detail.progress'),
								value:
									task.total_length > 0
										? `${pct.toFixed(1)}% (${formatBytes(task.completed_length)} / ${formatBytes(task.total_length)})`
										: formatBytes(task.completed_length),
							},
							{
								label: tr('detail.speed'),
								value: `↓ ${formatSpeedBytes(task.download_speed)} · ↑ ${formatSpeedBytes(task.upload_speed)}`,
							},
							{
								label: tr('detail.dir'),
								value: task.dir || '—',
								mono: true,
								copyText: task.dir || undefined,
							},
							{
								label: tr('detail.connections'),
								value: task.is_bt
									? tr('detail.bt_peers', {
											conns: task.connections,
											seeders: task.num_seeders,
										})
									: String(task.connections),
							},
							...(task.uri
								? [
										{
											label: tr('detail.source'),
											value: task.uri,
											mono: true,
											copyText: task.uri,
										},
									]
								: []),
							...(task.info_hash
								? [
										{
											label: 'InfoHash',
											value: task.info_hash,
											mono: true,
											copyText: task.info_hash,
										},
									]
								: []),
							...(detail.announce_count > 0
								? [
										{
											label: tr('detail.trackers'),
											value: String(detail.announce_count),
										},
									]
								: []),
							{
								label: 'GID',
								value: task.gid,
								mono: true,
								copyText: task.gid,
							},
						]}
					/>

					<div class="space-y-2">
						<div class="text-xs font-medium text-muted">
							{tr('detail.files_heading', { count: detail.files.length })}
						</div>
						{detail.files.length > 0 ? (
							<div class="sight-table-wrap rounded-lg border border-border-subtle">
								<table class="sight-table">
									<thead>
										<tr>
											<th>{tr('detail.col_file')}</th>
											<th class="text-right">{tr('detail.col_size')}</th>
											<th class="text-right">{tr('detail.col_done')}</th>
										</tr>
									</thead>
									<tbody>
										{detail.files.map(file => {
											const fPct = calcProgress(file.completed_length, file.length);
											const rel =
												task.dir && file.path.startsWith(`${task.dir}/`)
													? file.path.slice(task.dir.length + 1)
													: file.name || file.path || `#${file.index}`;
											return (
												<tr key={file.index}>
													<td>
														<div class="max-w-[24rem] truncate font-mono text-xs text-heading" title={file.path}>
															{rel}
														</div>
													</td>
													<td class="whitespace-nowrap text-right tabular-nums text-xs text-muted">
														{file.length > 0 ? formatBytes(file.length) : '—'}
													</td>
													<td class="whitespace-nowrap text-right tabular-nums text-xs text-muted">
														{file.length > 0 ? `${fPct.toFixed(0)}%` : '—'}
													</td>
												</tr>
											);
										})}
									</tbody>
								</table>
							</div>
						) : (
							<p class="text-xs text-muted">{tr('detail.files_empty')}</p>
						)}
					</div>
				</div>
			) : null}
		</Drawer>
	);
}
