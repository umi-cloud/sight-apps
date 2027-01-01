import {
	BTN_DEFAULT_CLS,
	BTN_DEFAULT_SM_CLS,
	BTN_PRIMARY_CLS,
	INPUT_CLS,
	SectionCard,
	SettingRow,
	ToggleGroup,
} from '@sight/sdk';
import { StreamTaskPanel, type StreamTaskStatus } from '../../../../shared/ui/StreamTaskPanel';
import { WrenchIcon } from '../icons';
import type { DiagnoseCheck, HomeProxyConfig, ProxyMode } from '../logic';

interface MaintenanceTabProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	cfg: HomeProxyConfig;
	dirty: boolean;
	busy: boolean;
	diagChecks: readonly DiagnoseCheck[];
	streamStatus: StreamTaskStatus;
	streamPercent: number;
	streamLogs: readonly string[];
	streamError: string | null;
	runtimeLogs: readonly string[];
	onChange: (next: HomeProxyConfig) => void;
	onApply: () => void;
	onUpdateRules: () => void;
	onDiagnose: () => void;
	onLoadLogs: () => void;
	onClearStream: () => void;
	onClearRuntimeLogs: () => void;
}

export function MaintenanceTab({
	tr,
	cfg,
	dirty,
	busy,
	diagChecks,
	streamStatus,
	streamPercent,
	streamLogs,
	streamError,
	runtimeLogs,
	onChange,
	onApply,
	onUpdateRules,
	onDiagnose,
	onLoadLogs,
	onClearStream,
	onClearRuntimeLogs,
}: MaintenanceTabProps) {
	const updating = streamStatus === 'running';
	return (
		<SectionCard
			title={tr('section.maintenance')}
			icon={<WrenchIcon />}
			actions={
				<div class="flex flex-wrap items-center gap-2">
					{dirty && (
						<span class="sight-badge" data-tone="warning">
							{tr('status.unsaved')}
						</span>
					)}
					<button
						type="button"
						disabled={updating || busy}
						class={BTN_DEFAULT_CLS}
						onClick={onUpdateRules}
					>
						{tr('action.update_rules')}
					</button>
					<button type="button" disabled={busy} class={BTN_DEFAULT_CLS} onClick={onDiagnose}>
						{tr('action.diagnose')}
					</button>
					<button type="button" disabled={busy} class={BTN_DEFAULT_CLS} onClick={onLoadLogs}>
						{tr('action.load_logs')}
					</button>
					<button
						type="button"
						disabled={busy || updating}
						class={BTN_PRIMARY_CLS}
						onClick={onApply}
					>
						{tr('action.apply')}
					</button>
				</div>
			}
		>
			<div class="space-y-4">
				<div class="divide-y divide-border-subtle">
					<SettingRow label={tr('field.proxy_mode')}>
						<ToggleGroup<ProxyMode>
							value={cfg.proxy_mode}
							onChange={proxy_mode => onChange({ ...cfg, proxy_mode })}
							items={[
								{ id: 'redirect_tproxy', label: tr('proxy.redirect_tproxy') },
								{ id: 'tun', label: tr('proxy.tun') },
							]}
						/>
					</SettingRow>

					<SettingRow label={tr('field.clash_api')} htmlFor="hp-clash-api">
						<input
							id="hp-clash-api"
							type="text"
							class={`${INPUT_CLS} max-w-xs font-mono`}
							value={cfg.clash_api_addr}
							onInput={e =>
								onChange({ ...cfg, clash_api_addr: (e.target as HTMLInputElement).value })
							}
						/>
					</SettingRow>
				</div>

				{diagChecks.length > 0 && (
					<div class="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-4">
						{diagChecks.map(item => (
							<div
								key={item.name}
								class={`sight-hp-diag ${item.ok ? 'sight-hp-diag-ok' : 'sight-hp-diag-fail'}`}
							>
								<div class="truncate font-mono text-[11px] text-muted">{item.name}</div>
								<div class="mt-1.5">
									<span class="sight-badge" data-tone={item.ok ? 'success' : 'danger'}>
										{item.ok ? tr('diag.ok') : tr('diag.fail')}
									</span>
								</div>
							</div>
						))}
					</div>
				)}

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

				{runtimeLogs.length > 0 && (
					<div class="sight-hp-log-wrap">
						<div class="sight-hp-log-bar">
							<span class="text-xs font-medium text-heading">{tr('action.load_logs')}</span>
							<button type="button" class={BTN_DEFAULT_SM_CLS} onClick={onClearRuntimeLogs}>
								{tr('action.clear')}
							</button>
						</div>
						<pre class="sight-hp-log">{runtimeLogs.join('\n')}</pre>
					</div>
				)}
			</div>
		</SectionCard>
	);
}
