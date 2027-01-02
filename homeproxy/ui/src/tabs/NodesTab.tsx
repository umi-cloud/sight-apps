import { useEffect, useMemo, useState } from 'preact/hooks';
import {
	ActionMenu,
	BTN_DEFAULT_CLS,
	BTN_DEFAULT_SM_CLS,
	BTN_PRIMARY_CLS,
	BTN_PRIMARY_SM_CLS,
	Badge,
	EmptyState,
	SectionCard,
	SortableTh,
	ToggleGroup,
	Toolbar,
	sortCollator,
	toggleSort,
	type BadgeTone,
	type SortState,
} from '@sight/sdk';
import { LayersIcon, PlusIcon } from '../icons';
import { filterNodes, type HomeProxyNode, type NodeTypeFilter } from '../logic';

interface NodesTabProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	nodes: readonly HomeProxyNode[];
	activeNodeId: string;
	latencies: Record<string, { ok: boolean; ms: number }>;
	autoSortLatencySeq?: number;
	testingAll: boolean;
	busy: boolean;
	isBusy: (key: string) => boolean;
	onAdd: () => void;
	onEdit: (node: HomeProxyNode) => void;
	onSelect: (id: string) => void;
	onTestNode: (id: string) => void;
	onTestAll: () => void;
	onDelete: (node: HomeProxyNode) => void;
}

export function NodesTab({
	tr,
	nodes,
	activeNodeId,
	latencies,
	autoSortLatencySeq = 0,
	testingAll,
	busy,
	isBusy,
	onAdd,
	onEdit,
	onSelect,
	onTestNode,
	onTestAll,
	onDelete,
}: NodesTabProps) {
	const [nodeSearch, setNodeSearch] = useState('');
	const [nodeTypeFilter, setNodeTypeFilter] = useState<NodeTypeFilter>('all');
	const [nodeSort, setNodeSort] = useState<SortState<'label' | 'type' | 'server' | 'latency'>>({
		key: 'label',
		dir: 'asc',
	});

	useEffect(() => {
		if (autoSortLatencySeq > 0) {
			setNodeSort({ key: 'latency', dir: 'asc' });
		}
	}, [autoSortLatencySeq]);

	const sortedNodes = useMemo(() => {
		const visible = filterNodes(nodes, nodeSearch, nodeTypeFilter);
		return [...visible].sort((a, b) => {
			const mult = nodeSort.dir === 'asc' ? 1 : -1;
			if (nodeSort.key === 'type') return sortCollator.compare(a.type, b.type) * mult;
			if (nodeSort.key === 'server') return sortCollator.compare(a.server, b.server) * mult;
			if (nodeSort.key === 'latency') {
				const la = latencies[a.id];
				const lb = latencies[b.id];
				const va = la?.ok ? la.ms : Number.POSITIVE_INFINITY;
				const vb = lb?.ok ? lb.ms : Number.POSITIVE_INFINITY;
				return (va - vb) * mult;
			}
			return sortCollator.compare(a.label, b.label) * mult;
		});
	}, [nodes, nodeSearch, nodeTypeFilter, nodeSort, latencies]);

	return (
		<SectionCard
			title={tr('section.nodes')}
			icon={<LayersIcon />}
			actions={
				<div class="flex flex-wrap gap-2">
					{nodes.length > 0 && (
						<button
							type="button"
							disabled={testingAll || busy}
							class={BTN_DEFAULT_CLS}
							onClick={onTestAll}
						>
							{testingAll ? tr('action.testing_all') : tr('action.test_all')}
						</button>
					)}
					<button type="button" class={BTN_PRIMARY_CLS} onClick={onAdd}>
						<PlusIcon />
						{tr('action.add_node')}
					</button>
				</div>
			}
			flush
		>
			{nodes.length > 0 && (
				<div class="border-b border-border-subtle px-5 py-3">
					<Toolbar
						query={nodeSearch}
						onQueryChange={setNodeSearch}
						searchPlaceholder={tr('nodes.search')}
						filters={
							<ToggleGroup<NodeTypeFilter>
								value={nodeTypeFilter}
								onChange={setNodeTypeFilter}
								items={[
									{ id: 'all', label: tr('nodes.filter_all') },
									{ id: 'vless', label: 'VLESS' },
									{ id: 'vmess', label: 'VMess' },
									{ id: 'trojan', label: 'Trojan' },
									{ id: 'shadowsocks', label: 'SS' },
									{ id: 'hysteria2', label: 'Hy2' },
								]}
							/>
						}
					/>
				</div>
			)}
			{sortedNodes.length === 0 ? (
				<EmptyState
					message={tr('nodes.empty')}
					action={
						nodes.length === 0 ? (
							<button type="button" class={BTN_PRIMARY_CLS} onClick={onAdd}>
								{tr('action.add_node')}
							</button>
						) : undefined
					}
				/>
			) : (
				<div class="sight-table-wrap">
					<table class="sight-table">
						<thead>
							<tr>
								<SortableTh
									col="label"
									sort={nodeSort}
									onSort={col => setNodeSort(prev => toggleSort(prev, col))}
								>
									{tr('field.node_label')}
								</SortableTh>
								<SortableTh
									col="type"
									sort={nodeSort}
									onSort={col => setNodeSort(prev => toggleSort(prev, col))}
								>
									{tr('field.outbound_type')}
								</SortableTh>
								<SortableTh
									col="server"
									sort={nodeSort}
									onSort={col => setNodeSort(prev => toggleSort(prev, col))}
								>
									{tr('field.server')}
								</SortableTh>
								<SortableTh
									col="latency"
									sort={nodeSort}
									onSort={col => setNodeSort(prev => toggleSort(prev, col))}
									align="right"
								>
									{tr('nodes.latency')}
								</SortableTh>
								<th class="text-right">{tr('nodes.actions')}</th>
							</tr>
						</thead>
						<tbody>
							{sortedNodes.map(n => {
								const active = activeNodeId === n.id;
								const lat = latencies[n.id];
								const latTone: BadgeTone = !lat
									? 'neutral'
									: !lat.ok || lat.ms >= 400
										? 'danger'
										: lat.ms >= 150
											? 'warning'
											: 'success';
								const rowBusy = isBusy(`node:${n.id}`);
								return (
									<tr key={n.id} class={active ? 'sight-hp-node-active' : undefined}>
										<td class="font-medium text-heading">
											<div class="flex max-w-[14rem] items-center gap-2">
												<span class="truncate" title={n.label}>
													{n.label}
												</span>
												{active && (
													<Badge tone="success" class="shrink-0">
														{tr('nodes.active')}
													</Badge>
												)}
											</div>
										</td>
										<td class="whitespace-nowrap">
											<div class="flex flex-wrap items-center gap-1">
												<Badge mono class="uppercase">
													{n.type}
												</Badge>
												{n.security === 'reality' && <Badge tone="info">Reality</Badge>}
												{n.transport && n.transport !== 'tcp' && (
													<Badge mono class="uppercase">
														{n.transport}
													</Badge>
												)}
											</div>
										</td>
										<td
											class="max-w-[15rem] truncate font-mono text-text tabular-nums"
											title={`${n.server}:${n.server_port}`}
										>
											{n.server}:{n.server_port}
										</td>
										<td class="whitespace-nowrap text-right tabular-nums">
											{lat ? (
												<Badge tone={latTone}>
													{lat.ok ? tr('nodes.latency_ms', { ms: lat.ms }) : tr('nodes.timeout')}
												</Badge>
											) : (
												<span class="text-xs text-muted">—</span>
											)}
										</td>
										<td class="whitespace-nowrap text-right">
											<div class="inline-flex items-center gap-1.5">
												<button
													type="button"
													disabled={rowBusy || testingAll}
													class={BTN_DEFAULT_SM_CLS}
													onClick={() => onTestNode(n.id)}
												>
													{tr('action.test_node')}
												</button>
												{!active && (
													<button
														type="button"
														disabled={rowBusy || busy}
														class={BTN_PRIMARY_SM_CLS}
														onClick={() => onSelect(n.id)}
													>
														{tr('action.select')}
													</button>
												)}
												<ActionMenu
													ariaLabel={tr('action.more')}
													items={[
														{
															id: 'edit',
															label: tr('action.edit'),
															disabled: rowBusy || busy,
															onSelect: () => onEdit(n),
														},
														{ kind: 'divider' },
														{
															id: 'delete',
															label: tr('action.delete'),
															tone: 'danger',
															disabled: rowBusy || busy || testingAll,
															onSelect: () => onDelete(n),
														},
													]}
												/>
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
	);
}
