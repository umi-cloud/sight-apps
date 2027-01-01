import type { ComponentChildren } from 'preact';

export type StreamTaskStatus = 'idle' | 'running' | 'done' | 'error';

export interface StreamTaskPanelProps {
	status: StreamTaskStatus;
	percent: number;
	titleRunning: string;
	titleDone: string;
	titleError: string;
	logs: readonly string[];
	errorMessage?: string | null;
	onClose?: () => void;
	closeLabel?: string;
	extraHeader?: ComponentChildren;
}

/** 统一流式任务进度与日志面板：明确区分 running / done / error，避免失败或断连仍显示完成。 */
export function StreamTaskPanel({
	status,
	percent,
	titleRunning,
	titleDone,
	titleError,
	logs,
	errorMessage,
	onClose,
	closeLabel,
	extraHeader,
}: StreamTaskPanelProps) {
	if (status === 'idle' && logs.length === 0) return null;

	const title =
		status === 'running' ? titleRunning : status === 'error' ? titleError : titleDone;
	const toneClass =
		status === 'error'
			? 'text-[var(--danger)]'
			: status === 'done'
				? 'text-[var(--success)]'
				: 'text-[var(--text-1)]';

	return (
		<div class="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-2)] p-4 mb-4">
			<div class="flex items-center justify-between gap-2 mb-2">
				<div class="flex items-center gap-2 min-w-0">
					<span class={`text-sm font-medium truncate ${toneClass}`}>{title}</span>
					{status === 'running' && (
						<span class="text-xs font-mono text-[var(--text-3)]">{Math.round(percent)}%</span>
					)}
				</div>
				<div class="flex items-center gap-2 shrink-0">
					{extraHeader}
					{status !== 'running' && onClose && (
						<button type="button" class="btn-compact" onClick={onClose}>
							{closeLabel ?? '×'}
						</button>
					)}
				</div>
			</div>
			{status === 'running' && (
				<div class="h-1.5 w-full rounded-full bg-[var(--surface-3)] overflow-hidden mb-3">
					<div
						class="h-full bg-[var(--accent)] transition-all duration-200"
						style={{ width: `${Math.max(4, Math.min(100, percent))}%` }}
					/>
				</div>
			)}
			{errorMessage && (
				<div class="text-xs text-[var(--danger)] mb-2 break-all">{errorMessage}</div>
			)}
			{logs.length > 0 && (
				<pre class="max-h-48 overflow-auto rounded-[var(--radius-sm)] bg-[var(--surface-1)] border border-[var(--border)] p-2.5 text-xs font-mono text-[var(--text-2)] whitespace-pre-wrap break-all">
					{logs.join('\n')}
				</pre>
			)}
		</div>
	);
}
