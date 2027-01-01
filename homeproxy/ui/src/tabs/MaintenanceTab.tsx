import { useEffect, useRef } from 'preact/hooks';
import {
	BTN_DEFAULT_CLS,
	BTN_DEFAULT_SM_CLS,
	BTN_PRIMARY_CLS,
	CopyButton,
	SectionCard,
	SettingRow,
	StreamTaskPanel,
	ToggleGroup,
	formatBytes,
	formatDateTime,
	type StreamTaskStatus,
} from '@sight/sdk';
import { LayersIcon, WrenchIcon } from '../icons';
import type { DiagnoseCheck, RulesetItem, SubSchedule } from '../logic';

const DIAG_LABEL_KEYS: Record<string, string> = {
	sing_box_binary: 'diag.sing_box_binary',
	nftables_rules: 'diag.nftables_rules',
	generated_config: 'diag.generated_config',
	service_running: 'diag.service_running',
	dns_listener: 'diag.dns_listener',
	proxy_connectivity: 'diag.proxy_connectivity',
	flow_offload_compat: 'diag.flow_offload_compat',
};

const RULESET_DESC_KEYS: Record<string, string> = {
	'geosite-cn': 'rules.desc_geosite_cn',
	'geosite-noncn': 'rules.desc_geosite_noncn',
	'geoip-cn': 'rules.desc_geoip_cn',
	adblock: 'rules.desc_adblock',
};

interface MaintenanceTabProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	busy: boolean;
	proxyRunning: boolean;
	rulesetDir: string;
	rulesets: readonly RulesetItem[];
	rulesSchedule: SubSchedule;
	diagChecks: readonly DiagnoseCheck[];
	streamStatus: StreamTaskStatus;
	streamPercent: number;
	streamLogs: readonly string[];
	streamError: string | null;
	runtimeLogs: readonly string[];
	logsOpen: boolean;
	logsLoading: boolean;
	onChangeRulesSchedule: (sched: SubSchedule) => void;
	onUpdateRules: () => void;
	onDiagnose: () => void;
	onLoadLogs: () => void;
	onClearStream: () => void;
	onClearRuntimeLogs: () => void;
}

export function MaintenanceTab({
	tr,
	busy,
	proxyRunning,
	rulesetDir,
	rulesets,
	rulesSchedule,
	diagChecks,
	streamStatus,
	streamPercent,
	streamLogs,
	streamError,
	runtimeLogs,
	logsOpen,
	logsLoading,
	onChangeRulesSchedule,
	onUpdateRules,
	onDiagnose,
	onLoadLogs,
	onClearStream,
	onClearRuntimeLogs,
}: MaintenanceTabProps) {
	const updating = streamStatus === 'running';
	const hasDiagOrLogs = diagChecks.length > 0 || logsOpen;
	const logPreRef = useRef<HTMLPreElement | null>(null);

	const requiredRulesets = rulesets.filter(r => r.required);
	const readyRequired = requiredRulesets.filter(r => r.exists).length;

	useEffect(() => {
		if (logsOpen && logPreRef.current) {
			logPreRef.current.scrollTop = logPreRef.current.scrollHeight;
		}
	}, [logsOpen, runtimeLogs]);

	return (
		<div class="space-y-4">
			<SectionCard
				title={tr('section.rulesets')}
				icon={<LayersIcon />}
				actions={
					<div class="flex flex-wrap items-center gap-2">
						{requiredRulesets.length > 0 && (
							<span
								class="sight-badge"
								data-tone={readyRequired === requiredRulesets.length ? 'success' : 'warning'}
							>
								{tr('rules.ready_badge', {
									ready: readyRequired,
									total: requiredRulesets.length,
								})}
							</span>
						)}
						<button
							type="button"
							disabled={updating || busy}
							class={BTN_PRIMARY_CLS}
							onClick={onUpdateRules}
						>
							{tr('action.update_rules')}
						</button>
					</div>
				}
				flush
			>
				<div class="space-y-3 border-b border-border-subtle px-5 py-4">
					<SettingRow
						label={tr('rules.schedule')}
						description={tr(proxyRunning ? 'rules.channel_proxy' : 'rules.channel_direct', {
							dir: rulesetDir || '/etc/sight-homeproxy/ruleset',
						})}
					>
						<ToggleGroup<SubSchedule>
							value={rulesSchedule}
							onChange={next => {
								if (!busy) onChangeRulesSchedule(next);
							}}
							items={[
								{ id: 'off', label: tr('subs.schedule_off') },
								{ id: 'daily', label: tr('subs.schedule_daily') },
								{ id: 'weekly', label: tr('subs.schedule_weekly') },
							]}
						/>
					</SettingRow>

					<StreamTaskPanel
						status={streamStatus}
						percent={streamPercent}
						titleRunning={tr('stream.running', { percent: streamPercent })}
						titleDone={tr('stream.done')}
						titleError={tr('stream.failed')}
						logs={streamLogs}
						errorMessage={streamError}
						closeLabel={tr('action.clear')}
						onClose={onClearStream}
					/>
				</div>

				{rulesets.length > 0 && (
					<div class="sight-table-wrap">
						<table class="sight-table">
							<thead>
								<tr>
									<th>{tr('rules.col_file')}</th>
									<th>{tr('rules.col_purpose')}</th>
									<th>{tr('rules.col_status')}</th>
									<th class="text-right">{tr('rules.col_size')}</th>
									<th class="text-right">{tr('rules.col_updated')}</th>
								</tr>
							</thead>
							<tbody>
								{rulesets.map(item => {
									const descKey = RULESET_DESC_KEYS[item.id];
									return (
										<tr key={item.id}>
											<td>
												<div
													class="max-w-[16rem] truncate font-mono font-medium text-heading"
													title={item.file}
												>
													{item.file}
												</div>
												<div class="text-xs text-muted">{item.source}</div>
											</td>
											<td class="text-xs text-text">{descKey ? tr(descKey) : item.id}</td>
											<td class="whitespace-nowrap">
												{item.exists ? (
													<span class="sight-badge" data-tone="success">
														{tr('rules.status_ready')}
													</span>
												) : item.required ? (
													<span class="sight-badge" data-tone="warning">
														{tr('rules.status_missing')}
													</span>
												) : (
													<span class="sight-badge">{tr('rules.status_optional')}</span>
												)}
											</td>
											<td class="whitespace-nowrap text-right tabular-nums text-xs text-muted">
												{item.exists ? formatBytes(item.size_bytes) : '—'}
											</td>
											<td class="whitespace-nowrap text-right tabular-nums text-xs text-muted">
												{item.exists && item.updated_ts > 0
													? formatDateTime(item.updated_ts)
													: '—'}
											</td>
										</tr>
									);
								})}
							</tbody>
						</table>
					</div>
				)}
			</SectionCard>

			<SectionCard
				title={tr('section.diagnostics')}
				icon={<WrenchIcon />}
				actions={
					<div class="flex flex-wrap items-center gap-2">
						<button type="button" disabled={busy} class={BTN_DEFAULT_CLS} onClick={onDiagnose}>
							{tr('action.diagnose')}
						</button>
						<button type="button" disabled={busy} class={BTN_DEFAULT_CLS} onClick={onLoadLogs}>
							{tr('action.load_logs')}
						</button>
					</div>
				}
			>
				<div class="space-y-4">
					{!hasDiagOrLogs && <p class="text-xs text-muted">{tr('maintenance.diag_hint')}</p>}

					{diagChecks.length > 0 && (
						<div class="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-4">
							{diagChecks.map(item => {
								const key = DIAG_LABEL_KEYS[item.name];
								return (
									<div
										key={item.name}
										class={`sight-hp-diag ${item.ok ? 'sight-hp-diag-ok' : 'sight-hp-diag-fail'}`}
									>
										<div class="truncate text-xs text-muted">{key ? tr(key) : item.name}</div>
										<div class="mt-1.5">
											<span class="sight-badge" data-tone={item.ok ? 'success' : 'danger'}>
												{item.ok
													? item.name === 'proxy_connectivity' && (item.latency_ms ?? 0) > 0
														? tr('nodes.latency_ms', { ms: item.latency_ms ?? 0 })
														: tr('diag.ok')
													: item.name === 'flow_offload_compat'
														? tr('diag.flow_offload_conflict')
														: tr('diag.fail')}
											</span>
										</div>
									</div>
								);
							})}
						</div>
					)}

					{logsOpen && (
						<div class="sight-hp-log-wrap">
							<div class="sight-hp-log-bar">
								<span class="text-xs font-medium text-heading">{tr('action.load_logs')}</span>
								<div class="flex items-center gap-1.5">
									{runtimeLogs.length > 0 && <CopyButton text={runtimeLogs.join('\n')} />}
									<button
										type="button"
										disabled={logsLoading}
										class={BTN_DEFAULT_SM_CLS}
										onClick={onLoadLogs}
									>
										{tr('action.refresh')}
									</button>
									<button type="button" class={BTN_DEFAULT_SM_CLS} onClick={onClearRuntimeLogs}>
										{tr('action.clear')}
									</button>
								</div>
							</div>
							<pre
								ref={logPreRef}
								class={`sight-hp-log ${runtimeLogs.length === 0 ? 'sight-hp-log-empty' : ''}`}
							>
								{runtimeLogs.length > 0 ? runtimeLogs.join('\n') : tr('logs.empty')}
							</pre>
						</div>
					)}
				</div>
			</SectionCard>
		</div>
	);
}
