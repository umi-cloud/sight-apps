import { useCallback, useEffect, useState } from 'preact/hooks';
import {
	BTN_DEFAULT_CLS,
	Badge,
	CopyButton,
	DescriptionList,
	Drawer,
	Skeleton,
	Switch,
	formatBytes,
	useRequestSeq,
} from '@sight/sdk';
import {
	CONTAINER_STATE_KEYS,
	RESTART_POLICY_KEYS,
	containerStateTone,
	isRunningState,
	parseClickablePort,
	type DockerContainerDetail,
	type DockerContainerStats,
} from '../logic';

interface ContainerDetailDrawerProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	detail: DockerContainerDetail | null;
	fetchStats: (id: string) => Promise<DockerContainerStats>;
	onClose: () => void;
	onEdit: (detail: DockerContainerDetail) => void;
	onClone: (detail: DockerContainerDetail) => void;
}

export function ContainerDetailDrawer({
	tr,
	detail,
	fetchStats,
	onClose,
	onEdit,
	onClone,
}: ContainerDetailDrawerProps) {
	const [stats, setStats] = useState<DockerContainerStats | null>(null);
	const [statsLoading, setStatsLoading] = useState(false);
	const [autoRefresh, setAutoRefresh] = useState(false);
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
		setAutoRefresh(false);
		if (detail && isRunningState(detail.state)) {
			void loadStats(detail.id);
		}
	}, [detail, loadStats]);

	// 仅在抽屉打开、容器运行中且用户主动开启实时刷新时，在每次请求结束后再排下一次 3s 定时，避免重叠请求拖高路由 CPU
	useEffect(() => {
		if (!autoRefresh || !detail || !isRunningState(detail.state)) return;
		let cancelled = false;
		let timer: ReturnType<typeof setTimeout> | null = null;
		const tick = async () => {
			await loadStats(detail.id);
			if (!cancelled) {
				timer = setTimeout(() => void tick(), 3000);
			}
		};
		timer = setTimeout(() => void tick(), 3000);
		return () => {
			cancelled = true;
			if (timer != null) clearTimeout(timer);
		};
	}, [autoRefresh, detail, loadStats]);

	return (
		<Drawer
			open={detail != null}
			size="lg"
			title={detail ? tr('detail.title', { name: detail.name }) : ''}
			badge={
				detail && (
					<Badge tone={containerStateTone(detail.state)}>
						{CONTAINER_STATE_KEYS[detail.state.toLowerCase()]
							? tr(CONTAINER_STATE_KEYS[detail.state.toLowerCase()]!)
							: detail.state}
					</Badge>
				)
			}
			onClose={onClose}
			footer={
				<>
					{detail && (
						<>
							<button type="button" class={BTN_DEFAULT_CLS} onClick={() => onEdit(detail)}>
								{tr('action.edit')}
							</button>
							<button type="button" class={BTN_DEFAULT_CLS} onClick={() => onClone(detail)}>
								{tr('action.clone_container')}
							</button>
						</>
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
					{isRunningState(detail.state) && (
						<div class="space-y-2">
							<div class="flex items-center justify-between">
								<span class="text-xs font-medium text-muted">{tr('stats.live_title')}</span>
								<Switch
									checked={autoRefresh}
									onChange={setAutoRefresh}
									label={tr('stats.auto_refresh')}
								/>
							</div>
							{stats ? (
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
							) : (
								statsLoading && <Skeleton class="h-24 w-full rounded-lg" />
							)}
						</div>
					)}
					<DescriptionList
						cols={2}
						items={[
							{
								label: tr('detail.image'),
								value: detail.image || '—',
								mono: true,
								copyText: detail.image || undefined,
							},
							{
								label: tr('detail.id'),
								value: detail.id.slice(0, 12) || '—',
								mono: true,
								copyText: detail.id || undefined,
							},
							{
								label: tr('detail.restart_policy'),
								value:
									(RESTART_POLICY_KEYS[detail.restart_policy]
										? tr(RESTART_POLICY_KEYS[detail.restart_policy]!)
										: detail.restart_policy) || '—',
								mono: !RESTART_POLICY_KEYS[detail.restart_policy],
							},
							{
								label: tr('detail.limits'),
								value:
									[
										detail.memory_mb ? `${detail.memory_mb} MiB` : '',
										detail.cpus ? tr('detail.cpus', { count: detail.cpus }) : '',
									]
										.filter(Boolean)
										.join(' · ') || tr('detail.limits_none'),
								mono: true,
							},
							{
								label: tr('detail.ports'),
								value:
									(detail.ports ?? []).length > 0 ? (
										<span class="inline-flex flex-wrap gap-x-2 gap-y-0.5">
											{detail.ports!.map((p, idx) => {
												const hostname =
													typeof window !== 'undefined' ? window.location.hostname : '';
												const link = isRunningState(detail.state)
													? parseClickablePort(p, hostname)
													: null;
												return link ? (
													<a
														key={`${p}-${idx}`}
														href={link.href}
														target="_blank"
														rel="noopener noreferrer"
														class="sight-docker-port-link"
														title={link.href}
													>
														{link.label}
													</a>
												) : (
													<span key={`${p}-${idx}`}>{p}</span>
												);
											})}
										</span>
									) : (
										'—'
									),
								mono: true,
								copyText: (detail.ports ?? []).join('\n') || undefined,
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
							...((detail.devices ?? []).length > 0
								? [
										{
											label: tr('detail.devices'),
											value: detail.devices!.join(', '),
											mono: true,
											copyText: detail.devices!.join('\n'),
										},
									]
								: []),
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
