import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { BTN_DEFAULT_SM_CLS } from '@sight/sdk';
import './stream-task-panel.css';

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

/** 统一流式任务进度与日志面板：明确区分 running / done / error，并使用宿主设计 token 自包含样式。 */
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
	const logRef = useRef<HTMLPreElement | null>(null);

	useEffect(() => {
		if (logRef.current) {
			logRef.current.scrollTop = logRef.current.scrollHeight;
		}
	}, [logs.length]);

	if (status === 'idle' && logs.length === 0) return null;

	const title =
		status === 'running' ? titleRunning : status === 'error' ? titleError : titleDone;

	return (
		<div class="sight-stream-wrap">
			<div class="sight-stream-bar">
				<div class="sight-stream-bar-main">
					<span class="sight-stream-title" data-status={status}>
						{title}
					</span>
					{status === 'running' && !title.includes('%') && percent > 0 && (
						<span class="sight-stream-pct">{Math.round(percent)}%</span>
					)}
				</div>
				<div class="sight-stream-bar-actions">
					{extraHeader}
					{status !== 'running' && onClose && (
						<button type="button" class={BTN_DEFAULT_SM_CLS} onClick={onClose}>
							{closeLabel ?? '×'}
						</button>
					)}
				</div>
			</div>
			{status === 'running' && (
				<div class="sight-stream-progress">
					<div
						class="sight-stream-progress-bar"
						style={{ width: `${Math.max(4, Math.min(100, percent))}%` }}
					/>
				</div>
			)}
			{errorMessage && <div class="sight-stream-error">{errorMessage}</div>}
			{logs.length > 0 && (
				<pre ref={logRef} class="sight-stream-log">
					{logs.join('\n')}
				</pre>
			)}
		</div>
	);
}
