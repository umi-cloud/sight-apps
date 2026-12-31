import { useEffect, useRef, useState } from 'preact/hooks';
import {
	BTN_DANGER_GHOST_CLS,
	BTN_DEFAULT_CLS,
	BTN_PRIMARY_CLS,
	ConfirmModal,
	EmptyState,
	ErrorBanner,
	INPUT_CLS,
	PageHeader,
	SectionCard,
	createAppApi,
	formatBytes,
	type AppMountProps,
} from '@sight/sdk';
import {
	buildAppWsUrl,
	filterContainers,
	interpolate,
	isRunningState,
	primaryImageTag,
	type ContainerAction,
	type DockerComposeStack,
	type DockerContainer,
	type DockerImage,
	type DockerNetwork,
	type DockerStatus,
	type DockerTab,
} from './logic';

const api = createAppApi('docker');

export default function DockerAppPage({ dict }: AppMountProps) {
	const tr = (key: string, params?: Record<string, string | number>) =>
		interpolate(dict, key, params);

	const [tab, setTab] = useState<DockerTab>('containers');
	const [status, setStatus] = useState<DockerStatus | null>(null);
	const [containers, setContainers] = useState<DockerContainer[]>([]);
	const [images, setImages] = useState<DockerImage[]>([]);
	const [networks, setNetworks] = useState<DockerNetwork[]>([]);
	const [stacks, setStacks] = useState<DockerComposeStack[]>([]);
	const [search, setSearch] = useState('');
	const [loading, setLoading] = useState(true);
	const [busyId, setBusyId] = useState<string | null>(null);
	const [error, setError] = useState<unknown>(null);

	const [confirmRemove, setConfirmRemove] = useState<
		{ kind: 'container'; id: string; label: string } | { kind: 'image'; id: string; label: string } | null
	>(null);

	// 实时日志抽屉
	const [logsTarget, setLogsTarget] = useState<DockerContainer | null>(null);
	const [logLines, setLogLines] = useState<string[]>([]);
	const logsPreRef = useRef<HTMLPreElement | null>(null);

	// 交互式 exec 终端抽屉
	const [execTarget, setExecTarget] = useState<DockerContainer | null>(null);
	const [execOutput, setExecOutput] = useState('');
	const [execConnected, setExecConnected] = useState(false);
	const [execInput, setExecInput] = useState('');
	const execWsRef = useRef<WebSocket | null>(null);
	const execPreRef = useRef<HTMLPreElement | null>(null);

	const loadAll = async () => {
		setLoading(true);
		setError(null);
		try {
			const st = await api.request<DockerStatus>('/status');
			setStatus(st);
			if (st.running) {
				const [cRes, iRes, nRes, sRes] = await Promise.all([
					api.request<{ containers: DockerContainer[] }>('/containers'),
					api.request<{ images: DockerImage[] }>('/images'),
					api.request<{ networks: DockerNetwork[] }>('/networks'),
					api.request<{ stacks: DockerComposeStack[] }>('/compose'),
				]);
				setContainers(cRes.containers ?? []);
				setImages(iRes.images ?? []);
				setNetworks(nRes.networks ?? []);
				setStacks(sRes.stacks ?? []);
			} else {
				setContainers([]);
				setImages([]);
				setNetworks([]);
				setStacks([]);
			}
		} catch (err) {
			setError(err);
		} finally {
			setLoading(false);
		}
	};

	useEffect(() => {
		void loadAll();
	}, []);

	useEffect(() => {
		if (!logsTarget) return;
		setLogLines([]);
		const url = buildAppWsUrl(
			window.location.protocol,
			window.location.host,
			`/containers/${encodeURIComponent(logsTarget.id)}/logs?tail=200`,
		);
		const ws = new WebSocket(url);
		ws.onmessage = ev => {
			if (typeof ev.data !== 'string') return;
			try {
				const frame = JSON.parse(ev.data) as { type?: string; line?: string; message?: string };
				if (frame.type === 'log' && typeof frame.line === 'string') {
					setLogLines(prev => [...prev.slice(-499), frame.line!]);
				} else if (frame.type === 'error' && typeof frame.message === 'string') {
					setLogLines(prev => [...prev, `[error] ${frame.message}`]);
				}
			} catch {
				// 忽略非法帧
			}
		};
		return () => {
			ws.close();
		};
	}, [logsTarget]);

	useEffect(() => {
		if (logsPreRef.current) {
			logsPreRef.current.scrollTop = logsPreRef.current.scrollHeight;
		}
	}, [logLines]);

	useEffect(() => {
		if (!execTarget) return;
		setExecOutput('');
		setExecConnected(false);
		const url = buildAppWsUrl(
			window.location.protocol,
			window.location.host,
			`/containers/${encodeURIComponent(execTarget.id)}/exec?shell=${encodeURIComponent('/bin/sh')}`,
		);
		const ws = new WebSocket(url);
		ws.binaryType = 'arraybuffer';
		execWsRef.current = ws;
		const decoder = new TextDecoder();

		ws.onopen = () => {
			setExecConnected(true);
			ws.send(JSON.stringify({ type: 'resize', cols: 100, rows: 28 }));
		};
		ws.onmessage = ev => {
			if (ev.data instanceof ArrayBuffer) {
				const text = decoder.decode(new Uint8Array(ev.data), { stream: true });
				setExecOutput(prev => (prev + text).slice(-65536));
			} else if (typeof ev.data === 'string') {
				try {
					const frame = JSON.parse(ev.data) as { type?: string; message?: string };
					if (frame.type === 'exit') {
						setExecConnected(false);
					} else if (frame.type === 'error' && frame.message) {
						setExecOutput(prev => `${prev}\n[error] ${frame.message}\n`);
					}
				} catch {
					// 忽略非法控制帧
				}
			}
		};
		ws.onclose = () => {
			setExecConnected(false);
		};
		return () => {
			ws.close();
			execWsRef.current = null;
		};
	}, [execTarget]);

	useEffect(() => {
		if (execPreRef.current) {
			execPreRef.current.scrollTop = execPreRef.current.scrollHeight;
		}
	}, [execOutput]);

	const runContainerAction = async (id: string, action: ContainerAction) => {
		setBusyId(id);
		setError(null);
		try {
			await api.request(`/containers/${encodeURIComponent(id)}/${action}`, { method: 'POST' });
			await loadAll();
		} catch (err) {
			setError(err);
		} finally {
			setBusyId(null);
		}
	};

	const executeRemove = async () => {
		if (!confirmRemove) return;
		setBusyId(confirmRemove.id);
		setError(null);
		try {
			if (confirmRemove.kind === 'container') {
				await api.request(`/containers/${encodeURIComponent(confirmRemove.id)}?force=true`, {
					method: 'DELETE',
				});
			} else {
				await api.request(`/images/${encodeURIComponent(confirmRemove.id)}?force=true`, {
					method: 'DELETE',
				});
			}
			setConfirmRemove(null);
			await loadAll();
		} catch (err) {
			setError(err);
		} finally {
			setBusyId(null);
		}
	};

	const sendExecCommand = () => {
		const ws = execWsRef.current;
		if (!ws || ws.readyState !== WebSocket.OPEN) return;
		const encoder = new TextEncoder();
		ws.send(encoder.encode(`${execInput}\n`));
		setExecInput('');
	};

	const visibleContainers = filterContainers(containers, search);

	return (
		<div class="space-y-4">
			<PageHeader
				title={tr('title')}
				actions={
					<button
						type="button"
						class={BTN_DEFAULT_CLS}
						disabled={loading}
						onClick={() => void loadAll()}
					>
						{tr('action.refresh')}
					</button>
				}
			/>

			{error != null && <ErrorBanner error={error} onRetry={() => void loadAll()} />}

			{status && !status.running && (
				<section class="sight-card p-5 text-sm text-muted">{tr('daemon.offline')}</section>
			)}

			{status && status.running && (
				<>
					<div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
						<div class="sight-card p-4">
							<div class="text-xs text-muted">{tr('summary.containers')}</div>
							<div class="mt-1 text-xl font-bold tabular-nums text-heading">
								{status.containers_running} / {status.containers_total}
							</div>
						</div>
						<div class="sight-card p-4">
							<div class="text-xs text-muted">{tr('summary.images')}</div>
							<div class="mt-1 text-xl font-bold tabular-nums text-heading">
								{status.images_total}
							</div>
						</div>
						<div class="sight-card p-4">
							<div class="text-xs text-muted">{tr('summary.networks')}</div>
							<div class="mt-1 text-xl font-bold tabular-nums text-heading">
								{status.networks_total}
							</div>
						</div>
						<div class="sight-card p-4">
							<div class="text-xs text-muted">{tr('summary.compose')}</div>
							<div class="mt-1 text-xl font-bold tabular-nums text-heading">
								{status.compose_total}
							</div>
						</div>
					</div>

					<div class="flex flex-wrap items-center justify-between gap-2">
						<div class="sight-docker-tabs">
							{(
								[
									['containers', 'tab.containers'],
									['images', 'tab.images'],
									['networks', 'tab.networks'],
									['compose', 'tab.compose'],
								] as const
							).map(([key, labelKey]) => (
								<button
									key={key}
									type="button"
									class={tab === key ? BTN_PRIMARY_CLS : BTN_DEFAULT_CLS}
									onClick={() => setTab(key)}
								>
									{tr(labelKey)}
								</button>
							))}
						</div>
						<span class="text-xs text-muted">
							{tr('daemon.running', { version: status.version ?? '-' })}
						</span>
					</div>

					{tab === 'containers' && (
						<SectionCard
							title={tr('tab.containers')}
							actions={
								<input
									type="search"
									value={search}
									onInput={e => setSearch((e.target as HTMLInputElement).value)}
									placeholder={tr('containers.search')}
									class={`${INPUT_CLS} max-w-xs`}
								/>
							}
							flush
						>
							{visibleContainers.length === 0 ? (
								<EmptyState message={tr('containers.empty')} />
							) : (
								<div class="overflow-x-auto">
									<table class="w-full text-left text-xs">
										<thead class="border-b border-border-subtle text-muted">
											<tr>
												<th class="px-4 py-2.5">{tr('containers.name')}</th>
												<th class="px-4 py-2.5">{tr('containers.image')}</th>
												<th class="px-4 py-2.5">{tr('containers.state')}</th>
												<th class="px-4 py-2.5">{tr('containers.ports')}</th>
												<th class="px-4 py-2.5 text-right">{tr('containers.actions')}</th>
											</tr>
										</thead>
										<tbody class="divide-y divide-border-subtle">
											{visibleContainers.map(c => {
												const up = isRunningState(c.state);
												const disabled = busyId === c.id;
												return (
													<tr key={c.id}>
														<td class="px-4 py-2.5 font-medium text-heading">
															<div>{c.name}</div>
															<div class="font-mono text-[11px] text-muted">{c.short_id}</div>
														</td>
														<td class="px-4 py-2.5 font-mono text-text">{c.image}</td>
														<td class="px-4 py-2.5">
															<span
																class={`sight-docker-badge ${
																	up ? 'sight-docker-badge-ok' : 'sight-docker-badge-muted'
																}`}
															>
																{c.state}
															</span>
															<div class="mt-0.5 text-[11px] text-muted">{c.status}</div>
														</td>
														<td class="px-4 py-2.5 font-mono text-[11px] text-muted">
															{c.ports.join(', ') || '-'}
														</td>
														<td class="px-4 py-2.5 text-right">
															<div class="inline-flex flex-wrap justify-end gap-1">
																{up ? (
																	<button
																		type="button"
																		disabled={disabled}
																		class={BTN_DEFAULT_CLS}
																		onClick={() => void runContainerAction(c.id, 'stop')}
																	>
																		{tr('action.stop')}
																	</button>
																) : (
																	<button
																		type="button"
																		disabled={disabled}
																		class={BTN_PRIMARY_CLS}
																		onClick={() => void runContainerAction(c.id, 'start')}
																	>
																		{tr('action.start')}
																	</button>
																)}
																<button
																	type="button"
																	disabled={disabled}
																	class={BTN_DEFAULT_CLS}
																	onClick={() => void runContainerAction(c.id, 'restart')}
																>
																	{tr('action.restart')}
																</button>
																<button
																	type="button"
																	class={BTN_DEFAULT_CLS}
																	onClick={() => setLogsTarget(c)}
																>
																	{tr('action.logs')}
																</button>
																{up && (
																	<button
																		type="button"
																		class={BTN_DEFAULT_CLS}
																		onClick={() => setExecTarget(c)}
																	>
																		{tr('action.exec')}
																	</button>
																)}
																<button
																	type="button"
																	disabled={disabled}
																	class={BTN_DANGER_GHOST_CLS}
																	onClick={() =>
																		setConfirmRemove({ kind: 'container', id: c.id, label: c.name })
																	}
																>
																	{tr('action.remove')}
																</button>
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
					)}

					{tab === 'images' && (
						<SectionCard title={tr('tab.images')} flush>
							{images.length === 0 ? (
								<EmptyState message={tr('images.empty')} />
							) : (
								<div class="overflow-x-auto">
									<table class="w-full text-left text-xs">
										<thead class="border-b border-border-subtle text-muted">
											<tr>
												<th class="px-4 py-2.5">{tr('images.tag')}</th>
												<th class="px-4 py-2.5">{tr('images.id')}</th>
												<th class="px-4 py-2.5">{tr('images.size')}</th>
												<th class="px-4 py-2.5 text-right">{tr('containers.actions')}</th>
											</tr>
										</thead>
										<tbody class="divide-y divide-border-subtle">
											{images.map(img => {
												const tag = primaryImageTag(img);
												return (
													<tr key={img.id}>
														<td class="px-4 py-2.5 font-mono text-heading">{tag}</td>
														<td class="px-4 py-2.5 font-mono text-muted">{img.short_id}</td>
														<td class="px-4 py-2.5 tabular-nums text-text">
															{formatBytes(img.size_bytes)}
														</td>
														<td class="px-4 py-2.5 text-right">
															<button
																type="button"
																disabled={busyId === img.id}
																class={BTN_DANGER_GHOST_CLS}
																onClick={() =>
																	setConfirmRemove({ kind: 'image', id: img.id, label: tag })
																}
															>
																{tr('action.remove')}
															</button>
														</td>
													</tr>
												);
											})}
										</tbody>
									</table>
								</div>
							)}
						</SectionCard>
					)}

					{tab === 'networks' && (
						<SectionCard title={tr('tab.networks')} flush>
							{networks.length === 0 ? (
								<EmptyState message={tr('networks.empty')} />
							) : (
								<div class="overflow-x-auto">
									<table class="w-full text-left text-xs">
										<thead class="border-b border-border-subtle text-muted">
											<tr>
												<th class="px-4 py-2.5">{tr('networks.name')}</th>
												<th class="px-4 py-2.5">{tr('networks.driver')}</th>
												<th class="px-4 py-2.5">{tr('networks.scope')}</th>
												<th class="px-4 py-2.5">{tr('networks.containers')}</th>
											</tr>
										</thead>
										<tbody class="divide-y divide-border-subtle">
											{networks.map(net => (
												<tr key={net.id}>
													<td class="px-4 py-2.5 font-medium text-heading">{net.name}</td>
													<td class="px-4 py-2.5 font-mono text-text">{net.driver}</td>
													<td class="px-4 py-2.5 text-muted">{net.scope}</td>
													<td class="px-4 py-2.5 tabular-nums text-text">{net.containers_count}</td>
												</tr>
											))}
										</tbody>
									</table>
								</div>
							)}
						</SectionCard>
					)}

					{tab === 'compose' && (
						<SectionCard title={tr('tab.compose')} flush>
							{stacks.length === 0 ? (
								<EmptyState message={tr('compose.empty')} />
							) : (
								<div class="overflow-x-auto">
									<table class="w-full text-left text-xs">
										<thead class="border-b border-border-subtle text-muted">
											<tr>
												<th class="px-4 py-2.5">{tr('compose.project')}</th>
												<th class="px-4 py-2.5">{tr('containers.state')}</th>
												<th class="px-4 py-2.5">{tr('compose.services')}</th>
												<th class="px-4 py-2.5">{tr('compose.workdir')}</th>
											</tr>
										</thead>
										<tbody class="divide-y divide-border-subtle">
											{stacks.map(st => (
												<tr key={st.project}>
													<td class="px-4 py-2.5 font-semibold text-heading">{st.project}</td>
													<td class="px-4 py-2.5 tabular-nums text-text">
														{tr('compose.running', { running: st.running, total: st.total })}
													</td>
													<td class="px-4 py-2.5 font-mono text-text">
														{st.services.join(', ') || '-'}
													</td>
													<td class="px-4 py-2.5 font-mono text-muted">{st.working_dir ?? '-'}</td>
												</tr>
											))}
										</tbody>
									</table>
								</div>
							)}
						</SectionCard>
					)}
				</>
			)}

			{logsTarget && (
				<SectionCard
					title={tr('logs.title', { name: logsTarget.name })}
					actions={
						<button type="button" class={BTN_DEFAULT_CLS} onClick={() => setLogsTarget(null)}>
							{tr('common.close')}
						</button>
					}
				>
					<pre ref={logsPreRef} class="sight-docker-terminal">
						{logLines.length > 0 ? logLines.join('\n') : tr('logs.empty')}
					</pre>
				</SectionCard>
			)}

			{execTarget && (
				<SectionCard
					title={tr('exec.title', { name: execTarget.name })}
					actions={
						<div class="flex items-center gap-2">
							<span class="text-xs text-muted">
								{execConnected
									? tr('exec.connected', { shell: '/bin/sh' })
									: tr('exec.disconnected')}
							</span>
							<button type="button" class={BTN_DEFAULT_CLS} onClick={() => setExecTarget(null)}>
								{tr('common.close')}
							</button>
						</div>
					}
				>
					<pre ref={execPreRef} class="sight-docker-terminal">
						{execOutput}
					</pre>
					<div class="mt-2 flex gap-2">
						<input
							type="text"
							value={execInput}
							onInput={e => setExecInput((e.target as HTMLInputElement).value)}
							onKeyDown={e => {
								if (e.key === 'Enter') {
									e.preventDefault();
									sendExecCommand();
								}
							}}
							placeholder={tr('exec.input_placeholder')}
							class={INPUT_CLS}
						/>
						<button
							type="button"
							disabled={!execConnected}
							class={BTN_PRIMARY_CLS}
							onClick={sendExecCommand}
						>
							{tr('exec.send')}
						</button>
					</div>
				</SectionCard>
			)}

			<ConfirmModal
				open={confirmRemove != null}
				title={
					confirmRemove?.kind === 'image'
						? tr('images.remove_title')
						: tr('containers.remove_title')
				}
				description={
					confirmRemove?.kind === 'image'
						? tr('images.remove_confirm', { tag: confirmRemove.label })
						: tr('containers.remove_confirm', { name: confirmRemove?.label ?? '' })
				}
				confirmLabel={tr('action.remove')}
				busy={busyId != null}
				onCancel={() => setConfirmRemove(null)}
				onConfirm={() => void executeRemove()}
			/>
		</div>
	);
}
