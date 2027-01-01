import { useCallback, useEffect, useState } from 'preact/hooks';
import {
	BTN_DEFAULT_CLS,
	DescriptionList,
	Drawer,
	formatBytes,
} from '@sight/sdk';
import { useStableRequestSeq } from '../../../../shared/ui/useStableRequestSeq';
import {
	isRunningState,
	type DockerContainerDetail,
	type DockerContainerStats,
} from '../logic';

const CONTAINER_STATE_KEYS: Record<string, string> = {
	running: 'state.running',
	exited: 'state.exited',
	paused: 'state.paused',
	restarting: 'state.restarting',
	created: 'state.created',
	dead: 'state.dead',
};

function containerStateTone(state: string): 'success' | 'warning' | 'danger' | undefined {
	const s = state.toLowerCase();
	if (s === 'running') return 'success';
	if (s === 'restarting' || s === 'paused') return 'warning';
	if (s === 'dead') return 'danger';
	return undefined;
}

interface ContainerDetailDrawerProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	detail: DockerContainerDetail | null;
	fetchStats: (id: string) => Promise<DockerContainerStats>;
	onClose: () => void;
	onClone: (detail: DockerContainerDetail) => void;
}

export function ContainerDetailDrawer({
	tr,
	detail,
	fetchStats,
	onClose,
	onClone,
}: ContainerDetailDrawerProps) {
	const [stats, setStats] = useState<DockerContainerStats | null>(null);
	const [statsLoading, setStatsLoading] = useState(false);
	const statsSeq = useStableRequestSeq();

	const loadStats = useCallback(
		async (id: string) => {
			const seq = statsSeq.next();
			setStatsLoading(true);
			try {
				const s = await fetchStats(id);
				if (statsSeq.isCurrent(seq)) setStats(s);
			} catch {
				if (statsSeq.isCurrent(seq)) setStats(null);
			} finally {
				if (statsSeq.isCurrent(seq)) setStatsLoading(false);
			}
		},
		[fetchStats, statsSeq],
	);

	useEffect(() => {
		setStats(null);
		if (detail && isRunningState(detail.state)) {
			void loadStats(detail.id);
		}
	}, [detail, loadStats]);

	return (
		<Drawer
			open={detail != null}
			title={detail ? tr('detail.title', { name: detail.name }) : ''}
			badge={
				detail && (
					<span class="sight-badge" data-tone={containerStateTone(detail.state)}>
						{CONTAINER_STATE_KEYS[detail.state.toLowerCase()]
							? tr(CONTAINER_STATE_KEYS[detail.state.toLowerCase()]!)
							: detail.state}
					</span>
				)
			}
			onClose={onClose}
			footer={
				<div class="flex flex-wrap justify-end gap-2">
					{detail && (
						<button type="button" class={BTN_DEFAULT_CLS} onClick={() => onClone(detail)}>
							{tr('action.clone_container')}
						</button>
					)}
					{detail && isRunningState(detail.state) && (
						<button
							type="button"
							disabled={statsLoading}
							class={BTN_DEFAULT_CLS}
							onClick={() => void loadStats(detail.id)}
						>
							{tr('action.refresh')}
						</button>
					)}
					<button type="button" class={BTN_DEFAULT_CLS} onClick={onClose}>
						{tr('common.close')}
					</button>
				</div>
			}
		>
			{detail && (
				<div class="space-y-4 text-xs">
					{stats && (
						<div class="grid grid-cols-2 gap-2.5">
							<div class="sight-card p-3">
								<div class="text-[11px] text-muted">{tr('stats.cpu')}</div>
								<div class="mt-0.5 text-base font-bold tabular-nums text-heading">
									{stats.cpu_percent.toFixed(1)}%
								</div>
							</div>
							<div class="sight-card p-3">
								<div class="text-[11px] text-muted">{tr('stats.memory')}</div>
								<div class="mt-0.5 text-base font-bold tabular-nums text-heading">
									{formatBytes(stats.mem_usage_bytes)}
								</div>
								<div class="text-[11px] tabular-nums text-muted">
									{stats.mem_percent.toFixed(1)}% · {tr('stats.pids', { count: stats.pids })}
								</div>
							</div>
							<div class="sight-card col-span-2 p-3">
								<div class="text-[11px] text-muted">{tr('stats.net_io')}</div>
								<div class="mt-0.5 font-mono text-xs tabular-nums text-heading">
									↓ {formatBytes(stats.rx_bytes)} / ↑ {formatBytes(stats.tx_bytes)}
								</div>
							</div>
						</div>
					)}
					<DescriptionList
						cols={2}
						items={[
							{
								label: tr('detail.restart_policy'),
								value: detail.restart_policy || '—',
								mono: true,
							},
							{
								label: tr('detail.networks'),
								value: detail.networks.join(', ') || '—',
								mono: true,
								copyText: detail.networks.join(', ') || undefined,
							},
							{
								label: tr('detail.cmd'),
								value: detail.cmd.join(' ') || '—',
								mono: true,
								copyText: detail.cmd.join(' ') || undefined,
							},
							{
								label: tr('detail.mounts'),
								value: detail.mounts.join(', ') || '—',
								mono: true,
								copyText: detail.mounts.join('\n') || undefined,
							},
						]}
					/>
					<div>
						<div class="mb-1.5 text-muted">{tr('detail.env')}</div>
						<pre class="sight-docker-terminal sight-docker-terminal-compact">
							{detail.env.join('\n') || '—'}
						</pre>
					</div>
				</div>
			)}
		</Drawer>
	);
}
