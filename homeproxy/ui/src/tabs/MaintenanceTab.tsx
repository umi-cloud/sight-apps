import { useEffect, useRef } from 'preact/hooks';
import {
	BTN_DEFAULT_CLS,
	BTN_DEFAULT_SM_CLS,
	BTN_PRIMARY_CLS,
	CopyButton,
	SectionCard,
	StreamTaskPanel,
	type StreamTaskStatus,
} from '@sight/sdk';
import { WrenchIcon } from '../icons';
import type { DiagnoseCheck } from '../logic';

const DIAG_LABEL_KEYS: Record<string, string> = {
	sing_box_binary: 'diag.sing_box_binary',
	nftables_rules: 'diag.nftables_rules',
	generated_config: 'diag.generated_config',
	service_running: 'diag.service_running',
};

interface MaintenanceTabProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	busy: boolean;
	diagChecks: readonly DiagnoseCheck[];
	streamStatus: StreamTaskStatus;
	streamPercent: number;
	streamLogs: readonly string[];
	streamError: string | null;
	runtimeLogs: readonly string[];
	logsOpen: boolean;
	logsLoading: boolean;
	onUpdateRules: () => void;
	onDiagnose: () => void;
	onLoadLogs: () => void;
	onClearStream: () => void;
	onClearRuntimeLogs: () => void;
}

export function MaintenanceTab({
	tr,
	busy,
	diagChecks,
	streamStatus,
	streamPercent,
	streamLogs,
	streamError,
	runtimeLogs,
	logsOpen,
	logsLoading,
	onUpdateRules,
	onDiagnose,
	onLoadLogs,
	onClearStream,
	onClearRuntimeLogs,
}: MaintenanceTabProps) {
	const updating = streamStatus === 'running';
	const hasPanel =
		diagChecks.length > 0 || streamStatus !== 'idle' || streamLogs.length > 0 || logsOpen;
	const logPreRef = useRef<HTMLPreElement | null>(null);

	useEffect(() => {
		if (logsOpen && logPreRef.current) {
			logPreRef.current.scrollTop = logPreRef.current.scrollHeight;
		}
	}, [logsOpen, runtimeLogs]);

	return (
		<SectionCard
			title={tr('section.maintenance')}
			icon={<WrenchIcon />}
			actions={
				<div class="flex flex-wrap items-center gap-2">
					<button type="button" disabled={busy} class={BTN_DEFAULT_CLS} onClick={onDiagnose}>
						{tr('action.diagnose')}
					</button>
					<button type="button" disabled={busy} class={BTN_DEFAULT_CLS} onClick={onLoadLogs}>
						{tr('action.load_logs')}
					</button>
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
		>
			<div class="space-y-4">
				{!hasPanel && <p class="text-xs text-muted">{tr('maintenance.hint')}</p>}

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
											{item.ok ? tr('diag.ok') : tr('diag.fail')}
										</span>
									</div>
								</div>
							);
						})}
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
	);
}
