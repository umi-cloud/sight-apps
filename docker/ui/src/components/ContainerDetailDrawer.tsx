import { useCallback, useEffect, useState } from 'preact/hooks';
import {
	BTN_DEFAULT_CLS,
	CopyButton,
	DescriptionList,
	Drawer,
	formatBytes,
	useRequestSeq,
} from '@sight/sdk';
import {
	CONTAINER_STATE_KEYS,
	containerStateTone,
	isRunningState,
	type DockerContainerDetail,
	type DockerContainerStats,
} from '../logic';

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
	const statsSeq = useRequestSeq();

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
				<>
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
				</>
			}
		>
			{detail && (
				<div class="space-y-4 text-xs">
					{stats && (
						<DescriptionList
							cols={2}
							items={[
								{
									label: tr('stats.cpu'),
									value: `${stats.cpu_percent.toFixed(1)}%`,
									mono: true,
								},
								{
									label: tr('stats.memory'),
									value: `${formatBytes(stats.mem_usage_bytes)} · ${stats.mem_percent.toFixed(1)}% · ${tr('stats.pids', { count: stats.pids })}`,
									mono: true,
								},
								{
									label: tr('stats.net_io'),
									value: `↓ ${formatBytes(stats.rx_bytes)} / ↑ ${formatBytes(stats.tx_bytes)}`,
									mono: true,
								},
							]}
						/>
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
					<div class="sight-stream-wrap">
						<div class="sight-stream-bar">
							<span class="sight-stream-title">{tr('detail.env')}</span>
							{detail.env.length > 0 && (
								<div class="sight-stream-bar-actions">
									<CopyButton text={detail.env.join('\n')} />
								</div>
							)}
						</div>
						<pre class="sight-stream-log">{detail.env.join('\n') || '—'}</pre>
					</div>
				</div>
			)}
		</Drawer>
	);
}
