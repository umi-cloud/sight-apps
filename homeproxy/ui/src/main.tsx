import { useEffect, useRef, useState } from 'preact/hooks';
import {
	BTN_DANGER_GHOST_CLS,
	BTN_DEFAULT_CLS,
	BTN_PRIMARY_CLS,
	EmptyState,
	ErrorBanner,
	FormField,
	INPUT_CLS,
	PageHeader,
	SectionCard,
	Tabs,
	createAppApi,
	formatRateBps,
	useQueryTab,
	type AppMountProps,
} from '@sight/sdk';
import {
	interpolate,
	parseShareLink,
	usesPasswordAuth,
	validateHomeProxyConfig,
	type DeviceMode,
	type DiagnoseCheck,
	type HomeProxyConfig,
	type HomeProxyNode,
	type HomeProxyStatus,
	type HomeProxySubscription,
	type HomeProxyTab,
	type OutboundType,
	type ProxyMode,
	type RoutingMode,
} from './logic';

const api = createAppApi('homeproxy');
const HP_TABS: readonly HomeProxyTab[] = [
	'nodes',
	'subscriptions',
	'routing',
	'devices',
	'maintenance',
];

const EMPTY_DRAFT: Omit<HomeProxyNode, 'id'> = {
	label: '',
	type: 'vless',
	server: '',
	server_port: 443,
	secret: '',
	ss_method: '2022-blake3-aes-128-gcm',
	sni: '',
};

export default function HomeProxyAppPage({ dict }: AppMountProps) {
	const tr = (key: string, params?: Record<string, string | number>) =>
		interpolate(dict, key, params);

	const [tab, setTab] = useQueryTab<HomeProxyTab>(HP_TABS, 'nodes');
	const [status, setStatus] = useState<HomeProxyStatus | null>(null);
	const [cfg, setCfg] = useState<HomeProxyConfig | null>(null);
	const [nodes, setNodes] = useState<HomeProxyNode[]>([]);
	const [subs, setSubs] = useState<HomeProxySubscription[]>([]);
	const [loading, setLoading] = useState(true);
	const [saving, setSaving] = useState(false);
	const [notice, setNotice] = useState<string | null>(null);
	const [error, setError] = useState<unknown>(null);

	// 节点与订阅表单
	const [nodeDraft, setNodeDraft] = useState<Omit<HomeProxyNode, 'id'>>(EMPTY_DRAFT);
	const [shareLink, setShareLink] = useState('');
	const [subName, setSubName] = useState('');
	const [subUrl, setSubUrl] = useState('');

	// 规则更新流、测速与日志诊断
	const [streamBusy, setStreamBusy] = useState(false);
	const [streamPercent, setStreamPercent] = useState(0);
	const [streamLogs, setStreamLogs] = useState<string[]>([]);
	const [diagChecks, setDiagChecks] = useState<DiagnoseCheck[]>([]);
	const [latencies, setLatencies] = useState<Record<string, { ok: boolean; ms: number }>>({});
	const [runtimeLogs, setRuntimeLogs] = useState<string[]>([]);
	const streamCloseRef = useRef<(() => void) | null>(null);

	const loadAll = async () => {
		setLoading(true);
		setError(null);
		try {
			const [st, c, nRes, sRes] = await Promise.all([
				api.action<HomeProxyStatus>('status'),
				api.action<HomeProxyConfig>('get_config'),
				api.action<{ nodes: HomeProxyNode[] }>('nodes'),
				api.action<{ subscriptions: HomeProxySubscription[] }>('subscriptions'),
			]);
			setStatus(st);
			setCfg(c);
			setNodes(nRes.nodes ?? []);
			setSubs(sRes.subscriptions ?? []);
		} catch (err) {
			setError(err);
		} finally {
			setLoading(false);
		}
	};

	useEffect(() => {
		void loadAll();
		return () => {
			streamCloseRef.current?.();
		};
	}, []);

	const runService = async (op: 'start' | 'stop' | 'restart') => {
		setSaving(true);
		setError(null);
		try {
			await api.action('service', { op });
			await loadAll();
		} catch (err) {
			setError(err);
		} finally {
			setSaving(false);
		}
	};

	const saveAndApply = async (nextCfg?: HomeProxyConfig) => {
		const target = nextCfg ?? cfg;
		if (!target) return;
		const validationKey = validateHomeProxyConfig(target);
		if (validationKey) {
			setError(new Error(tr(validationKey)));
			return;
		}
		setSaving(true);
		setError(null);
		setNotice(null);
		try {
			await api.action('save_config', target);
			await api.action('apply');
			setNotice(tr('status.applied'));
			await loadAll();
		} catch (err) {
			setError(err);
		} finally {
			setSaving(false);
		}
	};

	const handleAddNode = async (draft: Omit<HomeProxyNode, 'id'>) => {
		setSaving(true);
		setError(null);
		try {
			await api.action('save_node', draft);
			setNodeDraft(EMPTY_DRAFT);
			await loadAll();
		} catch (err) {
			setError(err);
		} finally {
			setSaving(false);
		}
	};

	const handleImportLink = async () => {
		const parsed = parseShareLink(shareLink);
		if (!parsed) {
			setError(new Error(tr('error.invalid_link')));
			return;
		}
		setShareLink('');
		await handleAddNode(parsed);
	};

	const handleSelectNode = async (id: string) => {
		setSaving(true);
		setError(null);
		try {
			await api.action('select_node', { id });
			await api.action('apply');
			await loadAll();
		} catch (err) {
			setError(err);
		} finally {
			setSaving(false);
		}
	};

	const handleDeleteNode = async (id: string) => {
		setSaving(true);
		setError(null);
		try {
			await api.action('delete_node', { id });
			await loadAll();
		} catch (err) {
			setError(err);
		} finally {
			setSaving(false);
		}
	};

	const handleAddSub = async () => {
		setSaving(true);
		setError(null);
		try {
			await api.action('save_subscription', { name: subName, url: subUrl });
			setSubName('');
			setSubUrl('');
			await loadAll();
		} catch (err) {
			setError(err);
		} finally {
			setSaving(false);
		}
	};

	const handleDeleteSub = async (id: string) => {
		setSaving(true);
		setError(null);
		try {
			await api.action('delete_subscription', { id });
			await loadAll();
		} catch (err) {
			setError(err);
		} finally {
			setSaving(false);
		}
	};

	const handleSyncSubs = async () => {
		setSaving(true);
		setError(null);
		setNotice(null);
		try {
			const res = await api.action<{ synced: number; imported: number }>('sync_subscriptions');
			setNotice(tr('subs.synced', { synced: res.synced ?? 0, imported: res.imported ?? 0 }));
			await loadAll();
		} catch (err) {
			setError(err);
		} finally {
			setSaving(false);
		}
	};

	const handleTestNode = async (id: string) => {
		setSaving(true);
		try {
			const res = await api.action<{ reachable: boolean; latency_ms: number }>('test_node', { id });
			setLatencies(prev => ({
				...prev,
				[id]: { ok: Boolean(res.reachable), ms: Number(res.latency_ms) || 0 },
			}));
		} catch (err) {
			setError(err);
		} finally {
			setSaving(false);
		}
	};

	const loadRuntimeLogs = async () => {
		setSaving(true);
		setError(null);
		try {
			const res = await api.action<{ lines: string[] }>('logs');
			setRuntimeLogs(res.lines ?? []);
		} catch (err) {
			setError(err);
		} finally {
			setSaving(false);
		}
	};

	const runDiagnose = async () => {
		setSaving(true);
		setError(null);
		try {
			const res = await api.action<{ checks: DiagnoseCheck[] }>('diagnose');
			setDiagChecks(res.checks ?? []);
		} catch (err) {
			setError(err);
		} finally {
			setSaving(false);
		}
	};

	const startUpdateRules = () => {
		streamCloseRef.current?.();
		setStreamBusy(true);
		setStreamPercent(0);
		setStreamLogs([]);
		const handle = api.streamAction('update_rules', {
			onFrame(frame) {
				if (frame.type === 'progress') {
					const pct = typeof frame.percent === 'number' ? frame.percent : 0;
					setStreamPercent(pct);
					if (typeof frame.message === 'string') {
						setStreamLogs(prev => [...prev, `[${pct}%] ${frame.message}`]);
					}
				} else if (frame.type === 'log' && typeof frame.line === 'string') {
					setStreamLogs(prev => [...prev, frame.line as string]);
				} else if (frame.type === 'done') {
					setStreamPercent(100);
					setStreamBusy(false);
					setStreamLogs(prev => [...prev, tr('stream.done')]);
					void loadAll();
				} else if (frame.type === 'error' && typeof frame.message === 'string') {
					setStreamBusy(false);
					setStreamLogs(prev => [...prev, `[error] ${frame.message}`]);
				}
			},
			onClose() {
				setStreamBusy(false);
			},
			onError(msg) {
				setStreamBusy(false);
				setStreamLogs(prev => [...prev, `[error] ${msg}`]);
			},
		});
		streamCloseRef.current = handle.close;
	};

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
			{notice && (
				<div class="sight-card border-[var(--status-success-text)] p-3 text-xs text-heading">
					{notice}
				</div>
			)}

			{status && (
				<SectionCard
					title={tr('section.status')}
					actions={
						<div class="flex flex-wrap gap-1.5">
							{status.running ? (
								<button
									type="button"
									disabled={saving}
									class={BTN_DEFAULT_CLS}
									onClick={() => void runService('stop')}
								>
									{tr('action.stop')}
								</button>
							) : (
								<button
									type="button"
									disabled={saving}
									class={BTN_PRIMARY_CLS}
									onClick={() => void runService('start')}
								>
									{tr('action.start')}
								</button>
							)}
							<button
								type="button"
								disabled={saving}
								class={BTN_DEFAULT_CLS}
								onClick={() => void runService('restart')}
							>
								{tr('action.restart')}
							</button>
						</div>
					}
				>
					<div class="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
						<div>
							<div class="text-muted">{tr('section.status')}</div>
							<div class="mt-1 font-semibold text-heading">
								{status.running ? tr('status.running') : tr('status.stopped')}
							</div>
							<div class="text-muted">
								{tr('status.singbox_version', { version: status.singbox_version || '-' })}
							</div>
						</div>
						<div>
							<div class="text-muted">{tr('field.clash_api')}</div>
							<div class="mt-1 font-semibold text-heading">
								{status.clash_api.reachable ? tr('clash.online') : tr('clash.offline')}
							</div>
							<div class="text-muted">
								{tr('status.rules_count', { count: status.rules_count })}
							</div>
						</div>
						<div>
							<div class="text-muted">{tr('clash.connections')}</div>
							<div class="mt-1 text-base font-bold tabular-nums text-heading">
								{status.clash_api.connections}
							</div>
						</div>
						<div>
							<div class="text-muted">{tr('clash.traffic')}</div>
							<div class="mt-1 font-mono text-heading tabular-nums">
								{formatRateBps(status.clash_api.download_bps)} /{' '}
								{formatRateBps(status.clash_api.upload_bps)}
							</div>
						</div>
					</div>
				</SectionCard>
			)}

			<Tabs
				items={[
					{ id: 'nodes', label: tr('tab.nodes') },
					{ id: 'subscriptions', label: tr('tab.subscriptions') },
					{ id: 'routing', label: tr('tab.routing') },
					{ id: 'devices', label: tr('tab.devices') },
					{ id: 'maintenance', label: tr('tab.maintenance') },
				]}
				active={tab}
				onChange={next => setTab(next as HomeProxyTab)}
			/>

			{tab === 'nodes' && (
				<div class="space-y-4">
					<SectionCard title={tr('section.nodes')} flush>
						{nodes.length === 0 ? (
							<EmptyState message={tr('nodes.empty')} />
						) : (
							<div class="overflow-x-auto">
								<table class="w-full text-left text-xs">
									<thead class="border-b border-border-subtle text-muted">
										<tr>
											<th class="px-4 py-2.5">{tr('field.node_label')}</th>
											<th class="px-4 py-2.5">{tr('field.outbound_type')}</th>
											<th class="px-4 py-2.5">{tr('field.server')}</th>
											<th class="px-4 py-2.5 text-right">{tr('section.status')}</th>
										</tr>
									</thead>
									<tbody class="divide-y divide-border-subtle">
										{nodes.map(n => {
											const active = cfg?.active_node === n.id;
											return (
												<tr key={n.id}>
													<td class="px-4 py-2.5 font-medium text-heading">{n.label}</td>
													<td class="px-4 py-2.5 font-mono text-muted">{n.type}</td>
													<td class="px-4 py-2.5 font-mono text-text">
														{n.server}:{n.server_port}
													</td>
													<td class="px-4 py-2.5 text-right">
														<div class="inline-flex items-center gap-1.5">
															{latencies[n.id] && (
																<span class="font-mono text-[11px] text-muted tabular-nums">
																	{latencies[n.id]!.ok
																		? tr('nodes.latency_ms', { ms: latencies[n.id]!.ms })
																		: tr('nodes.timeout')}
																</span>
															)}
															<button
																type="button"
																disabled={saving}
																class={BTN_DEFAULT_CLS}
																onClick={() => void handleTestNode(n.id)}
															>
																{tr('action.test_node')}
															</button>
															{active ? (
																<span class="text-xs font-semibold text-text-accent">
																	{tr('nodes.active')}
																</span>
															) : (
																<button
																	type="button"
																	disabled={saving}
																	class={BTN_PRIMARY_CLS}
																	onClick={() => void handleSelectNode(n.id)}
																>
																	{tr('action.select')}
																</button>
															)}
															<button
																type="button"
																disabled={saving}
																class={BTN_DANGER_GHOST_CLS}
																onClick={() => void handleDeleteNode(n.id)}
															>
																{tr('action.delete')}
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

					<SectionCard title={tr('action.add_node')}>
						<div class="mb-4 flex flex-wrap items-end gap-2">
							<div class="min-w-64 flex-1">
								<FormField label={tr('field.share_link')}>
									<input
										type="text"
										class={INPUT_CLS}
										value={shareLink}
										onInput={e => setShareLink((e.target as HTMLInputElement).value)}
									/>
								</FormField>
							</div>
							<button
								type="button"
								disabled={saving || shareLink.trim() === ''}
								class={BTN_DEFAULT_CLS}
								onClick={() => void handleImportLink()}
							>
								{tr('action.import')}
							</button>
						</div>

						<div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
							<FormField label={tr('field.node_label')}>
								<input
									type="text"
									class={INPUT_CLS}
									value={nodeDraft.label}
									onInput={e =>
										setNodeDraft({ ...nodeDraft, label: (e.target as HTMLInputElement).value })
									}
								/>
							</FormField>
							<FormField label={tr('field.outbound_type')}>
								<select
									class={INPUT_CLS}
									value={nodeDraft.type}
									onChange={e =>
										setNodeDraft({
											...nodeDraft,
											type: (e.target as HTMLSelectElement).value as OutboundType,
										})
									}
								>
									<option value="vless">VLESS</option>
									<option value="vmess">VMess</option>
									<option value="trojan">Trojan</option>
									<option value="shadowsocks">Shadowsocks</option>
									<option value="hysteria2">Hysteria2</option>
								</select>
							</FormField>
							<FormField label={tr('field.server')}>
								<input
									type="text"
									class={INPUT_CLS}
									value={nodeDraft.server}
									onInput={e =>
										setNodeDraft({ ...nodeDraft, server: (e.target as HTMLInputElement).value })
									}
								/>
							</FormField>
							<FormField label={tr('field.server_port')}>
								<input
									type="number"
									class={INPUT_CLS}
									value={nodeDraft.server_port}
									onInput={e =>
										setNodeDraft({
											...nodeDraft,
											server_port: Number((e.target as HTMLInputElement).value) || 443,
										})
									}
								/>
							</FormField>
							<FormField
								label={usesPasswordAuth(nodeDraft.type) ? tr('field.password') : tr('field.uuid')}
							>
								<input
									type="password"
									class={INPUT_CLS}
									value={nodeDraft.secret}
									onInput={e =>
										setNodeDraft({ ...nodeDraft, secret: (e.target as HTMLInputElement).value })
									}
								/>
							</FormField>
							{nodeDraft.type === 'shadowsocks' ? (
								<FormField label={tr('field.ss_method')}>
									<select
										class={INPUT_CLS}
										value={nodeDraft.ss_method}
										onChange={e =>
											setNodeDraft({
												...nodeDraft,
												ss_method: (e.target as HTMLSelectElement).value,
											})
										}
									>
										<option value="2022-blake3-aes-128-gcm">2022-blake3-aes-128-gcm</option>
										<option value="2022-blake3-aes-256-gcm">2022-blake3-aes-256-gcm</option>
										<option value="aes-256-gcm">aes-256-gcm</option>
										<option value="chacha20-ietf-poly1305">chacha20-ietf-poly1305</option>
									</select>
								</FormField>
							) : (
								<FormField label={tr('field.sni')}>
									<input
										type="text"
										class={INPUT_CLS}
										value={nodeDraft.sni}
										onInput={e =>
											setNodeDraft({ ...nodeDraft, sni: (e.target as HTMLInputElement).value })
										}
									/>
								</FormField>
							)}
						</div>
						<div class="mt-3 flex justify-end">
							<button
								type="button"
								disabled={saving || nodeDraft.server.trim() === ''}
								class={BTN_PRIMARY_CLS}
								onClick={() => void handleAddNode(nodeDraft)}
							>
								{tr('action.add_node')}
							</button>
						</div>
					</SectionCard>
				</div>
			)}

			{tab === 'subscriptions' && (
				<SectionCard
					title={tr('section.subscriptions')}
					actions={
						<button
							type="button"
							disabled={saving || subs.length === 0}
							class={BTN_PRIMARY_CLS}
							onClick={() => void handleSyncSubs()}
						>
							{tr('action.sync_subs')}
						</button>
					}
				>
					<div class="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
						<FormField label={tr('field.sub_name')}>
							<input
								type="text"
								class={INPUT_CLS}
								value={subName}
								onInput={e => setSubName((e.target as HTMLInputElement).value)}
							/>
						</FormField>
						<div class="sm:col-span-2 flex items-end gap-2">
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
								disabled={saving || subUrl.trim() === ''}
								class={BTN_PRIMARY_CLS}
								onClick={() => void handleAddSub()}
							>
								{tr('action.add_sub')}
							</button>
						</div>
					</div>
					{subs.length === 0 ? (
						<EmptyState message={tr('subs.empty')} />
					) : (
						<div class="divide-y divide-border-subtle text-xs">
							{subs.map(s => (
								<div key={s.id} class="flex items-center justify-between gap-2 py-2.5">
									<div class="min-w-0">
										<div class="font-medium text-heading">{s.name}</div>
										<div class="truncate font-mono text-muted">{s.url}</div>
									</div>
									<button
										type="button"
										disabled={saving}
										class={BTN_DANGER_GHOST_CLS}
										onClick={() => void handleDeleteSub(s.id)}
									>
										{tr('action.delete')}
									</button>
								</div>
							))}
						</div>
					)}
				</SectionCard>
			)}

			{tab === 'routing' && cfg && (
				<SectionCard
					title={tr('section.routing')}
					actions={
						<button
							type="button"
							disabled={saving}
							class={BTN_PRIMARY_CLS}
							onClick={() => void saveAndApply()}
						>
							{tr('action.apply')}
						</button>
					}
				>
					<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
						<label class="flex items-center gap-2 text-sm text-heading sm:col-span-2">
							<input
								type="checkbox"
								checked={cfg.enabled}
								onChange={e =>
									setCfg({ ...cfg, enabled: (e.target as HTMLInputElement).checked })
								}
							/>
							<span>{tr('field.enabled')}</span>
						</label>

						<FormField label={tr('field.routing_mode')}>
							<select
								class={INPUT_CLS}
								value={cfg.routing_mode}
								onChange={e =>
									setCfg({
										...cfg,
										routing_mode: (e.target as HTMLSelectElement).value as RoutingMode,
									})
								}
							>
								<option value="gfwlist">{tr('mode.gfwlist')}</option>
								<option value="bypass_cn">{tr('mode.bypass_cn')}</option>
								<option value="global">{tr('mode.global')}</option>
								<option value="direct">{tr('mode.direct')}</option>
							</select>
						</FormField>

						<FormField label={tr('field.dns_domestic')}>
							<input
								type="text"
								class={INPUT_CLS}
								value={cfg.dns_domestic}
								onInput={e =>
									setCfg({ ...cfg, dns_domestic: (e.target as HTMLInputElement).value })
								}
							/>
						</FormField>

						<FormField label={tr('field.dns_remote')}>
							<input
								type="text"
								class={INPUT_CLS}
								value={cfg.dns_remote}
								onInput={e =>
									setCfg({ ...cfg, dns_remote: (e.target as HTMLInputElement).value })
								}
							/>
						</FormField>

						<FormField label={tr('field.direct_domains')}>
							<input
								type="text"
								class={INPUT_CLS}
								value={cfg.direct_domains}
								onInput={e =>
									setCfg({ ...cfg, direct_domains: (e.target as HTMLInputElement).value })
								}
							/>
						</FormField>

						<FormField label={tr('field.proxy_domains')}>
							<input
								type="text"
								class={INPUT_CLS}
								value={cfg.proxy_domains}
								onInput={e =>
									setCfg({ ...cfg, proxy_domains: (e.target as HTMLInputElement).value })
								}
							/>
						</FormField>

						<label class="flex items-center gap-2 text-sm text-heading sm:col-span-2">
							<input
								type="checkbox"
								checked={cfg.adblock_ruleset}
								onChange={e =>
									setCfg({
										...cfg,
										adblock_ruleset: (e.target as HTMLInputElement).checked,
									})
								}
							/>
							<span>{tr('field.adblock_ruleset')}</span>
						</label>
					</div>
				</SectionCard>
			)}

			{tab === 'devices' && cfg && (
				<SectionCard
					title={tr('section.devices')}
					actions={
						<button
							type="button"
							disabled={saving}
							class={BTN_PRIMARY_CLS}
							onClick={() => void saveAndApply()}
						>
							{tr('action.apply')}
						</button>
					}
				>
					<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
						<FormField label={tr('device.mode')}>
							<select
								class={INPUT_CLS}
								value={cfg.device_mode}
								onChange={e =>
									setCfg({
										...cfg,
										device_mode: (e.target as HTMLSelectElement).value as DeviceMode,
									})
								}
							>
								<option value="all">{tr('device.all')}</option>
								<option value="whitelist">{tr('device.whitelist')}</option>
								<option value="blacklist">{tr('device.blacklist')}</option>
							</select>
						</FormField>

						{cfg.device_mode !== 'all' && (
							<FormField label={tr('device.ips')}>
								<input
									type="text"
									class={INPUT_CLS}
									value={cfg.device_ips}
									onInput={e =>
										setCfg({ ...cfg, device_ips: (e.target as HTMLInputElement).value })
									}
								/>
							</FormField>
						)}
					</div>
				</SectionCard>
			)}

			{tab === 'maintenance' && cfg && (
				<SectionCard
					title={tr('section.maintenance')}
					actions={
						<div class="flex flex-wrap gap-2">
							<button
								type="button"
								disabled={saving}
								class={BTN_PRIMARY_CLS}
								onClick={() => void saveAndApply()}
							>
								{tr('action.apply')}
							</button>
							<button
								type="button"
								disabled={streamBusy}
								class={BTN_DEFAULT_CLS}
								onClick={startUpdateRules}
							>
								{tr('action.update_rules')}
							</button>
							<button
								type="button"
								disabled={saving}
								class={BTN_DEFAULT_CLS}
								onClick={() => void runDiagnose()}
							>
								{tr('action.diagnose')}
							</button>
							<button
								type="button"
								disabled={saving}
								class={BTN_DEFAULT_CLS}
								onClick={() => void loadRuntimeLogs()}
							>
								{tr('action.load_logs')}
							</button>
						</div>
					}
				>
					<div class="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
						<FormField label={tr('field.proxy_mode')}>
							<select
								class={INPUT_CLS}
								value={cfg.proxy_mode}
								onChange={e =>
									setCfg({
										...cfg,
										proxy_mode: (e.target as HTMLSelectElement).value as ProxyMode,
									})
								}
							>
								<option value="redirect_tproxy">{tr('proxy.redirect_tproxy')}</option>
								<option value="tun">{tr('proxy.tun')}</option>
							</select>
						</FormField>

						<FormField label={tr('field.clash_api')}>
							<input
								type="text"
								class={INPUT_CLS}
								value={cfg.clash_api_addr}
								onInput={e =>
									setCfg({ ...cfg, clash_api_addr: (e.target as HTMLInputElement).value })
								}
							/>
						</FormField>
					</div>

					{diagChecks.length > 0 && (
						<div class="mb-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
							{diagChecks.map(item => (
								<div key={item.name} class="rounded-lg border border-border-subtle p-2.5">
									<div class="font-mono text-muted">{item.name}</div>
									<div class="mt-0.5 font-semibold text-heading">
										{item.ok ? tr('diag.ok') : tr('diag.fail')}
									</div>
								</div>
							))}
						</div>
					)}
					{streamBusy && (
						<p class="mb-2 text-xs text-muted">
							{tr('stream.running', { percent: streamPercent })}
						</p>
					)}
					{streamLogs.length > 0 && <pre class="sight-hp-log">{streamLogs.join('\n')}</pre>}
					{runtimeLogs.length > 0 && <pre class="sight-hp-log mt-2">{runtimeLogs.join('\n')}</pre>}
				</SectionCard>
			)}
		</div>
	);
}
