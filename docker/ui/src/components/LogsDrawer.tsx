import { useEffect, useRef, useState } from 'preact/hooks';
import { BTN_DEFAULT_CLS, CopyButton, Drawer, formatNumber } from '@sight/sdk';
import type { DockerContainer } from '../logic';

interface LogsDrawerProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	target: DockerContainer | null;
	wsUrl: (subPath: string) => string;
	onClose: () => void;
}

export function LogsDrawer({ tr, target, wsUrl, onClose }: LogsDrawerProps) {
	const [logLines, setLogLines] = useState<string[]>([]);
	const [follow, setFollow] = useState(true);
	const [disconnected, setDisconnected] = useState(false);
	const preRef = useRef<HTMLPreElement | null>(null);

	useEffect(() => {
		if (!target) return;
		setLogLines([]);
		setFollow(true);
		setDisconnected(false);
		const url = wsUrl(`/containers/${encodeURIComponent(target.id)}/logs?tail=200`);
		const ws = new WebSocket(url);
		ws.onmessage = ev => {
			if (typeof ev.data !== 'string') return;
			try {
				const frame = JSON.parse(ev.data) as { type?: string; line?: string; message?: string };
				if (frame.type === 'log' && typeof frame.line === 'string') {
					setLogLines(prev => [...prev.slice(-499), frame.line!]);
				} else if (frame.type === 'error' && typeof frame.message === 'string') {
					setLogLines(prev => [...prev, `[error] ${frame.message}`]);
					setDisconnected(true);
				}
			} catch {
				// 忽略非 JSON 帧
			}
		};
		ws.onerror = () => setDisconnected(true);
		ws.onclose = () => setDisconnected(true);
		return () => {
			ws.close();
		};
	}, [target, wsUrl]);

	useEffect(() => {
		if (follow && preRef.current) {
			preRef.current.scrollTop = preRef.current.scrollHeight;
		}
	}, [logLines, follow]);

	const exportLogs = () => {
		if (!target || logLines.length === 0) return;
		const blob = new Blob([`${logLines.join('\n')}\n`], { type: 'text/plain;charset=utf-8' });
		const href = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = href;
		a.download = `${target.name || target.short_id}.log`;
		document.body.appendChild(a);
		a.click();
		a.remove();
		URL.revokeObjectURL(href);
	};

	return (
		<Drawer
			open={target != null}
			title={target ? tr('logs.title', { name: target.name }) : ''}
			badge={
				<div class="flex items-center gap-1.5">
					<span class="sight-badge">{tr('logs.lines', { count: formatNumber(logLines.length) })}</span>
					{disconnected && (
						<span class="sight-badge" data-tone="warning">
							{tr('logs.disconnected')}
						</span>
					)}
				</div>
			}
			onClose={onClose}
			footer={
				<div class="flex flex-wrap items-center justify-between gap-2">
					<button
						type="button"
						class={BTN_DEFAULT_CLS}
						onClick={() => setFollow(prev => !prev)}
					>
						{follow ? tr('logs.pause_follow') : tr('logs.resume_follow')}
					</button>
					<div class="flex gap-2">
						{logLines.length > 0 && (
							<>
								<button type="button" class={BTN_DEFAULT_CLS} onClick={exportLogs}>
									{tr('action.export_logs')}
								</button>
								<CopyButton text={logLines.join('\n')} />
							</>
						)}
						<button type="button" class={BTN_DEFAULT_CLS} onClick={() => setLogLines([])}>
							{tr('action.clear')}
						</button>
						<button type="button" class={BTN_DEFAULT_CLS} onClick={onClose}>
							{tr('common.close')}
						</button>
					</div>
				</div>
			}
		>
			<div class="sight-stream-wrap">
				<pre ref={preRef} class="sight-stream-log sight-docker-log-fill">
					{logLines.length > 0
						? logLines.join('\n')
						: disconnected
							? tr('logs.disconnected')
							: tr('logs.empty')}
				</pre>
			</div>
		</Drawer>
	);
}
