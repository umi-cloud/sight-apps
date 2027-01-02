import { useEffect, useState } from 'preact/hooks';
import {
	BTN_DEFAULT_CLS,
	BTN_DEFAULT_SM_CLS,
	Badge,
	Drawer,
	LogViewer,
	formatNumber,
} from '@sight/sdk';
import type { DockerContainer } from '../logic';

interface LogsDrawerProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	target: DockerContainer | null;
	wsUrl: (subPath: string) => string;
	onClose: () => void;
}

export function LogsDrawer({ tr, target, wsUrl, onClose }: LogsDrawerProps) {
	const [logLines, setLogLines] = useState<string[]>([]);
	const [disconnected, setDisconnected] = useState(false);
	const [reconnectSeq, setReconnectSeq] = useState(0);

	useEffect(() => {
		if (!target) return;
		setLogLines([]);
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
	}, [target, wsUrl, reconnectSeq]);

	return (
		<Drawer
			open={target != null}
			size="lg"
			title={target ? tr('logs.title', { name: target.name }) : ''}
			badge={<Badge>{tr('logs.lines', { count: formatNumber(logLines.length) })}</Badge>}
			onClose={onClose}
			footer={
				<button type="button" class={BTN_DEFAULT_CLS} onClick={onClose}>
					{tr('common.close')}
				</button>
			}
		>
			<LogViewer
				lines={logLines}
				status={disconnected ? 'disconnected' : 'live'}
				onReconnect={() => setReconnectSeq(s => s + 1)}
				searchable
				levelFilter
				autoFollow
				copyable
				exportFilename={target ? `${target.name || target.short_id}.log` : undefined}
				maxHeight="max(22rem, calc(100dvh - 14.5rem))"
				emptyMessage={tr('logs.empty')}
				headerActions={
					logLines.length > 0 ? (
						<button type="button" class={BTN_DEFAULT_SM_CLS} onClick={() => setLogLines([])}>
							{tr('action.clear')}
						</button>
					) : undefined
				}
			/>
		</Drawer>
	);
}
