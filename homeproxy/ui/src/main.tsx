import { useEffect, useRef, useState } from 'preact/hooks';
import {
	BTN_DEFAULT_CLS,
	BTN_PRIMARY_CLS,
	ErrorBanner,
	FormField,
	INPUT_CLS,
	PageHeader,
	SectionCard,
	createAppApi,
	formatRateBps,
	type AppMountProps,
} from '@sight/sdk';
import {
	interpolate,
	usesPasswordAuth,
	validateHomeProxyConfig,
	type DiagnoseCheck,
	type HomeProxyConfig,
	type HomeProxyStatus,
	type OutboundType,
	type ProxyMode,
	type RoutingMode,
} from './logic';

const api = createAppApi('homeproxy');

export default function HomeProxyAppPage({ dict }: AppMountProps) {
	const tr = (key: string, params?: Record<string, string | number>) =>
		interpolate(dict, key, params);

	const [status, setStatus] = useState<HomeProxyStatus | null>(null);
	const [cfg, setCfg] = useState<HomeProxyConfig | null>(null);
	const [loading, setLoading] = useState(true);
	const [saving, setSaving] = useState(false);
	const [notice, setNotice] = useState<string | null>(null);
	const [error, setError] = useState<unknown>(null);

	// 流式任务输出（update_rules / update_singbox）
	const [streamBusy, setStreamBusy] = useState(false);
	const [streamPercent, setStreamPercent] = useState(0);
	const [streamLogs, setStreamLogs] = useState<string[]>([]);
	const [diagChecks, setDiagChecks] = useState<DiagnoseCheck[]>([]);
	const streamCloseRef = useRef<(() => void) | null>(null);

	const loadAll = async () => {
		setLoading(true);
		setError(null);
		try {
			const [st, c] = await Promise.all([
				api.action<HomeProxyStatus>('status'),
				api.action<HomeProxyConfig>('get_config'),
			]);
			setStatus(st);
			setCfg(c);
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

	const saveAndApply = async () => {
		if (!cfg) return;
		const validationKey = validateHomeProxyConfig(cfg);
		if (validationKey) {
			setError(new Error(tr(validationKey)));
			return;
		}
		setSaving(true);
		setError(null);
		setNotice(null);
		try {
			await api.action('save_config', cfg);
			await api.action('apply');
			setNotice(tr('status.applied'));
			await loadAll();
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

	const startStream = (actionName: 'update_rules') => {
		streamCloseRef.current?.();
		setStreamBusy(true);
		setStreamPercent(0);
		setStreamLogs([]);
		const handle = api.streamAction(actionName, {
			onFrame(frame) {
				const typ = frame.type;
				if (typ === 'progress') {
					const pct = typeof frame.percent === 'number' ? frame.percent : 0;
					setStreamPercent(pct);
					if (typeof frame.message === 'string') {
						setStreamLogs(prev => [...prev, `[${pct}%] ${frame.message}`]);
					}
				} else if (typ === 'log' && typeof frame.line === 'string') {
					setStreamLogs(prev => [...prev, frame.line as string]);
				} else if (typ === 'done') {
					setStreamPercent(100);
					setStreamBusy(false);
					setStreamLogs(prev => [...prev, tr('stream.done')]);
					void loadAll();
				} else if (typ === 'error' && typeof frame.message === 'string') {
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

			{cfg && (
				<SectionCard
					title={tr('section.config')}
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

						<FormField label={tr('field.outbound_type')}>
							<select
								class={INPUT_CLS}
								value={cfg.outbound_type}
								onChange={e =>
									setCfg({
										...cfg,
										outbound_type: (e.target as HTMLSelectElement).value as OutboundType,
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
								value={cfg.server}
								onInput={e => setCfg({ ...cfg, server: (e.target as HTMLInputElement).value })}
							/>
						</FormField>

						<FormField label={tr('field.server_port')}>
							<input
								type="number"
								class={INPUT_CLS}
								value={cfg.server_port}
								onInput={e =>
									setCfg({
										...cfg,
										server_port: Number((e.target as HTMLInputElement).value) || 0,
									})
								}
							/>
						</FormField>

						<FormField
							label={usesPasswordAuth(cfg.outbound_type) ? tr('field.password') : tr('field.uuid')}
						>
							<input
								type="password"
								class={INPUT_CLS}
								value={cfg.uuid}
								onInput={e => setCfg({ ...cfg, uuid: (e.target as HTMLInputElement).value })}
							/>
						</FormField>

						{cfg.outbound_type === 'shadowsocks' ? (
							<FormField label={tr('field.ss_method')}>
								<select
									class={INPUT_CLS}
									value={cfg.ss_method}
									onChange={e =>
										setCfg({ ...cfg, ss_method: (e.target as HTMLSelectElement).value })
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
									value={cfg.sni}
									onInput={e => setCfg({ ...cfg, sni: (e.target as HTMLInputElement).value })}
								/>
							</FormField>
						)}

						<details class="rounded-lg border border-border-subtle p-3 sm:col-span-2">
							<summary class="cursor-pointer text-xs font-semibold text-heading">
								{tr('section.advanced')}
							</summary>
							<div class="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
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
						</details>
					</div>
				</SectionCard>
			)}

			<SectionCard
				title={tr('section.maintenance')}
				actions={
					<div class="flex flex-wrap gap-2">
						<button
							type="button"
							disabled={streamBusy}
							class={BTN_DEFAULT_CLS}
							onClick={() => startStream('update_rules')}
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
					</div>
				}
			>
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
			</SectionCard>
		</div>
	);
}
