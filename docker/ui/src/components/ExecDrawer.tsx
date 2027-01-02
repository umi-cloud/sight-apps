import { useEffect, useRef, useState } from 'preact/hooks';
import {
	BTN_DEFAULT_CLS,
	BTN_DEFAULT_SM_CLS,
	BTN_PRIMARY_CLS,
	Badge,
	Drawer,
	INPUT_CLS,
} from '@sight/sdk';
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
	const [reconnectSeq, setReconnectSeq] = useState(0);
	const wsRef = useRef<WebSocket | null>(null);
	const preRef = useRef<HTMLPreElement | null>(null);
	const inputRef = useRef<HTMLInputElement | null>(null);
	const historyRef = useRef<string[]>([]);
	const historyIdxRef = useRef(-1);

	useEffect(() => {
		if (!target) return;
		setOutput('');
		setConnected(false);
		historyIdxRef.current = -1;
		const url = wsUrl(
			`/containers/${encodeURIComponent(target.id)}/exec?shell=${encodeURIComponent(shell)}`,
		);
		const ws = new WebSocket(url);
		ws.binaryType = 'arraybuffer';
		wsRef.current = ws;

		ws.onopen = () => {
			setConnected(true);
			ws.send(JSON.stringify({ type: 'resize', cols: 100, rows: 28 }));
			inputRef.current?.focus();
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
	}, [target, shell, wsUrl, reconnectSeq]);

	useEffect(() => {
		if (preRef.current) {
			preRef.current.scrollTop = preRef.current.scrollHeight;
		}
	}, [output]);

	const sendCmd = () => {
		const ws = wsRef.current;
		if (!ws || ws.readyState !== WebSocket.OPEN) return;
		const trimmed = input.trim();
		if (trimmed && historyRef.current[historyRef.current.length - 1] !== trimmed) {
			historyRef.current = [...historyRef.current.slice(-49), trimmed];
		}
		historyIdxRef.current = -1;
		ws.send(new TextEncoder().encode(`${input}\n`));
		setInput('');
		inputRef.current?.focus();
	};

	const handleKeyDown = (e: KeyboardEvent) => {
		if (e.key === 'Enter') {
			e.preventDefault();
			sendCmd();
			return;
		}
		const hist = historyRef.current;
		if (hist.length === 0) return;
		if (e.key === 'ArrowUp') {
			e.preventDefault();
			const nextIdx =
				historyIdxRef.current < 0 ? hist.length - 1 : Math.max(0, historyIdxRef.current - 1);
			historyIdxRef.current = nextIdx;
			setInput(hist[nextIdx] ?? '');
		} else if (e.key === 'ArrowDown') {
			if (historyIdxRef.current < 0) return;
			e.preventDefault();
			const nextIdx = historyIdxRef.current + 1;
			if (nextIdx >= hist.length) {
				historyIdxRef.current = -1;
				setInput('');
			} else {
				historyIdxRef.current = nextIdx;
				setInput(hist[nextIdx] ?? '');
			}
		}
	};

	const sendCtrlC = () => {
		const ws = wsRef.current;
		if (!ws || ws.readyState !== WebSocket.OPEN) return;
		ws.send(new Uint8Array([0x03]));
		inputRef.current?.focus();
	};

	return (
		<Drawer
			open={target != null}
			size="lg"
			title={target ? tr('exec.title', { name: target.name }) : ''}
			badge={
				<Badge tone={connected ? 'success' : 'neutral'} dot={!connected}>
					{connected ? tr('exec.connected', { shell }) : tr('exec.disconnected')}
				</Badge>
			}
			onClose={onClose}
			footer={
				<button type="button" class={BTN_DEFAULT_CLS} onClick={onClose}>
					{tr('common.close')}
				</button>
			}
		>
			<div class="space-y-2.5">
				<div class="sight-stream-wrap">
					<div class="sight-stream-bar">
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
						<div class="sight-stream-bar-actions">
							{!connected && (
								<button
									type="button"
									class={BTN_DEFAULT_SM_CLS}
									onClick={() => setReconnectSeq(s => s + 1)}
								>
									{tr('action.reconnect')}
								</button>
							)}
							<button
								type="button"
								disabled={!connected}
								class={BTN_DEFAULT_SM_CLS}
								onClick={sendCtrlC}
							>
								{tr('action.ctrl_c')}
							</button>
							<button type="button" class={BTN_DEFAULT_SM_CLS} onClick={() => setOutput('')}>
								{tr('action.clear')}
							</button>
						</div>
					</div>
					<pre ref={preRef} class="sight-stream-log sight-docker-exec-out">
						{output}
					</pre>
				</div>
				<div class="flex items-center gap-2">
					<input
						ref={inputRef}
						type="text"
						value={input}
						onInput={e => {
							setInput((e.target as HTMLInputElement).value);
							historyIdxRef.current = -1;
						}}
						onKeyDown={handleKeyDown}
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
			</div>
		</Drawer>
	);
}
