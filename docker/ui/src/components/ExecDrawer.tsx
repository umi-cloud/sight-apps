import { useEffect, useRef, useState } from 'preact/hooks';
import { BTN_DEFAULT_CLS, BTN_PRIMARY_CLS, Drawer, INPUT_CLS } from '@sight/sdk';
import { stripAnsi, type DockerContainer, type ExecShell } from '../logic';

interface ExecDrawerProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	target: DockerContainer | null;
	wsUrl: (subPath: string) => string;
	onClose: () => void;
}

export function ExecDrawer({ tr, target, wsUrl, onClose }: ExecDrawerProps) {
	const [shell, setShell] = useState<ExecShell>('/bin/sh');
	const [output, setOutput] = useState('');
	const [connected, setConnected] = useState(false);
	const [input, setInput] = useState('');
	const wsRef = useRef<WebSocket | null>(null);
	const preRef = useRef<HTMLPreElement | null>(null);

	useEffect(() => {
		if (!target) return;
		setOutput('');
		setConnected(false);
		const url = wsUrl(
			`/containers/${encodeURIComponent(target.id)}/exec?shell=${encodeURIComponent(shell)}`,
		);
		const ws = new WebSocket(url);
		ws.binaryType = 'arraybuffer';
		wsRef.current = ws;

		ws.onopen = () => {
			setConnected(true);
			ws.send(JSON.stringify({ type: 'resize', cols: 100, rows: 28 }));
		};
		ws.onmessage = ev => {
			if (ev.data instanceof ArrayBuffer) {
				const text = stripAnsi(new TextDecoder().decode(new Uint8Array(ev.data)));
				setOutput(prev => (prev + text).slice(-65536));
			} else if (typeof ev.data === 'string') {
				try {
					const frame = JSON.parse(ev.data) as { type?: string; message?: string; code?: number };
					if (frame.type === 'error' && frame.message) {
						setOutput(prev => `${prev}\n[error] ${frame.message}\n`);
					} else if (frame.type === 'exit') {
						setOutput(prev => `${prev}\n[exit ${frame.code ?? 0}]\n`);
						setConnected(false);
					}
				} catch {
					// 忽略非 JSON 帧
				}
			}
		};
		ws.onerror = () => setConnected(false);
		ws.onclose = () => {
			if (wsRef.current === ws) {
				setConnected(false);
				wsRef.current = null;
			}
		};

		return () => {
			ws.close();
			if (wsRef.current === ws) wsRef.current = null;
		};
	}, [target, shell, wsUrl]);

	useEffect(() => {
		if (preRef.current) {
			preRef.current.scrollTop = preRef.current.scrollHeight;
		}
	}, [output]);

	const sendCmd = () => {
		const ws = wsRef.current;
		if (!ws || ws.readyState !== WebSocket.OPEN) return;
		ws.send(new TextEncoder().encode(`${input}\n`));
		setInput('');
	};

	const sendCtrlC = () => {
		const ws = wsRef.current;
		if (!ws || ws.readyState !== WebSocket.OPEN) return;
		ws.send(new Uint8Array([0x03]));
	};

	return (
		<Drawer
			open={target != null}
			title={target ? tr('exec.title', { name: target.name }) : ''}
			badge={
				<span class="sight-badge" data-tone={connected ? 'success' : undefined}>
					{connected ? tr('exec.connected', { shell }) : tr('exec.disconnected')}
				</span>
			}
			onClose={onClose}
			footer={
				<div class="flex w-full flex-wrap items-center justify-between gap-2">
					<label class="flex items-center gap-1.5 text-xs text-muted">
						<span>{tr('exec.shell')}</span>
						<select
							class={`${INPUT_CLS} sight-docker-shell-select font-mono`}
							value={shell}
							onChange={e => setShell((e.target as HTMLSelectElement).value as ExecShell)}
						>
							<option value="/bin/sh">/bin/sh</option>
							<option value="/bin/bash">/bin/bash</option>
							<option value="/bin/ash">/bin/ash</option>
						</select>
					</label>
					<div class="flex gap-2">
						<button
							type="button"
							disabled={!connected}
							class={BTN_DEFAULT_CLS}
							onClick={sendCtrlC}
						>
							{tr('action.ctrl_c')}
						</button>
						<button type="button" class={BTN_DEFAULT_CLS} onClick={() => setOutput('')}>
							{tr('action.clear')}
						</button>
						<button type="button" class={BTN_DEFAULT_CLS} onClick={onClose}>
							{tr('common.close')}
						</button>
					</div>
				</div>
			}
		>
			<pre ref={preRef} class="sight-docker-terminal">
				{output}
			</pre>
			<div class="mt-2 flex items-center gap-2">
				<input
					type="text"
					value={input}
					onInput={e => setInput((e.target as HTMLInputElement).value)}
					onKeyDown={e => {
						if (e.key === 'Enter') {
							e.preventDefault();
							sendCmd();
						}
					}}
					placeholder={tr('exec.input_placeholder')}
					class={`${INPUT_CLS} flex-1 font-mono`}
				/>
				<button
					type="button"
					disabled={!connected}
					class={`${BTN_PRIMARY_CLS} shrink-0`}
					onClick={sendCmd}
				>
					{tr('exec.send')}
				</button>
			</div>
		</Drawer>
	);
}
