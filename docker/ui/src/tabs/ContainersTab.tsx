import { useMemo, useState } from 'preact/hooks';
import {
	ActionMenu,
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
	type ActionMenuItem,
	type SortState,
} from '@sight/sdk';
import { BoxIcon } from '../icons';
import {
	CONTAINER_STATE_KEYS,
	canStopState,
	containerStateTone,
	filterContainers,
	isRunningState,
	parseClickablePort,
	type ContainerAction,
	type ContainerStateFilter,
	type DockerContainer,
} from '../logic';

interface ContainersTabProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	containers: readonly DockerContainer[];
	isBusy: (key: string) => boolean;
	onCreate: () => void;
	onAction: (id: string, action: ContainerAction) => void;
	onInspect: (id: string) => void;
	onEdit: (id: string) => void;
	onLogs: (c: DockerContainer) => void;
	onExec: (c: DockerContainer) => void;
	onRemove: (c: DockerContainer) => void;
}

export function ContainersTab({
	tr,
	containers,
	isBusy,
	onCreate,
	onAction,
	onInspect,
	onEdit,
	onLogs,
	onExec,
	onRemove,
}: ContainersTabProps) {
	const [search, setSearch] = useState('');
	const [stateFilter, setStateFilter] = useState<ContainerStateFilter>('all');
	const [sort, setSort] = useState<SortState<'name' | 'image' | 'state'>>({
		key: 'name',
		dir: 'asc',
	});

	const visible = useMemo(() => {
		const filtered = filterContainers(containers, search, stateFilter);
		return [...filtered].sort((a, b) => {
			const mult = sort.dir === 'asc' ? 1 : -1;
			if (sort.key === 'image') return sortCollator.compare(a.image, b.image) * mult;
			if (sort.key === 'state') return sortCollator.compare(a.state, b.state) * mult;
			return sortCollator.compare(a.name, b.name) * mult;
		});
	}, [containers, search, stateFilter, sort]);

	return (
		<SectionCard title={tr('tab.containers')} icon={<BoxIcon />} flush>
			<div class="border-b border-border-subtle px-5 py-3">
				<Toolbar
					query={search}
					onQueryChange={setSearch}
					searchPlaceholder={tr('containers.search')}
					filters={
						<ToggleGroup<ContainerStateFilter>
							value={stateFilter}
							onChange={setStateFilter}
							items={[
								{ id: 'all', label: tr('containers.filter_all') },
								{ id: 'running', label: tr('containers.filter_running') },
								{ id: 'stopped', label: tr('containers.filter_stopped') },
							]}
						/>
					}
				/>
			</div>
			{visible.length === 0 ? (
				<EmptyState
					message={tr('containers.empty')}
					action={
						containers.length === 0 ? (
							<button type="button" class={BTN_PRIMARY_CLS} onClick={onCreate}>
								{tr('action.create')}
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
									col="name"
									sort={sort}
									onSort={col => setSort(prev => toggleSort(prev, col))}
								>
									{tr('containers.name')}
								</SortableTh>
								<SortableTh
									col="image"
									sort={sort}
									onSort={col => setSort(prev => toggleSort(prev, col))}
								>
									{tr('containers.image')}
								</SortableTh>
								<SortableTh
									col="state"
									sort={sort}
									onSort={col => setSort(prev => toggleSort(prev, col))}
								>
									{tr('containers.state')}
								</SortableTh>
								<th>{tr('containers.ports')}</th>
								<th class="text-right">{tr('containers.actions')}</th>
							</tr>
						</thead>
						<tbody>
							{visible.map(c => {
								const running = isRunningState(c.state);
								const stoppable = canStopState(c.state);
								const rowBusy = isBusy(`container:${c.id}`);
								const stateKey = CONTAINER_STATE_KEYS[c.state.toLowerCase()];
								const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
								return (
									<tr key={c.id}>
										<td>
											<button
												type="button"
												class="block max-w-[14rem] truncate text-left font-medium text-heading hover:underline"
												title={tr('containers.view_detail', { name: c.name })}
												onClick={() => onInspect(c.id)}
											>
												{c.name}
											</button>
											<div class="max-w-[14rem] truncate font-mono text-xs text-muted">
												{c.short_id}
												{c.compose_project ? ` · ${c.compose_project}` : ''}
											</div>
										</td>
										<td class="max-w-[15rem] truncate font-mono text-xs text-text" title={c.image}>
											{c.image}
										</td>
										<td class="whitespace-nowrap">
											<Badge tone={containerStateTone(c.state)}>
												{stateKey ? tr(stateKey) : c.state}
											</Badge>
											{c.status && (
												<div class="mt-0.5 text-xs text-muted">{c.status}</div>
											)}
										</td>
										<td
											class="max-w-[14rem] truncate font-mono text-xs text-muted"
											title={c.ports.join(', ')}
										>
											{c.ports.length > 0 ? (
												<div class="flex flex-wrap items-center gap-x-2 gap-y-0.5">
													{c.ports.map((p, idx) => {
														const link = running ? parseClickablePort(p, hostname) : null;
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
												</div>
											) : (
												'—'
											)}
										</td>
										<td class="whitespace-nowrap text-right">
											<div class="inline-flex items-center justify-end gap-1">
												{running ? (
													<>
														<button
															type="button"
															class={BTN_DEFAULT_SM_CLS}
															onClick={() => onExec(c)}
														>
															{tr('action.exec')}
														</button>
														<button
															type="button"
															class={BTN_DEFAULT_SM_CLS}
															onClick={() => onLogs(c)}
														>
															{tr('action.logs')}
														</button>
														<button
															type="button"
															disabled={rowBusy}
															class={BTN_DEFAULT_SM_CLS}
															onClick={() => onAction(c.id, 'stop')}
														>
															{tr('action.stop')}
														</button>
													</>
												) : stoppable ? (
													<>
														<button
															type="button"
															disabled={rowBusy}
															class={BTN_DEFAULT_SM_CLS}
															onClick={() => onAction(c.id, 'stop')}
														>
															{tr('action.stop')}
														</button>
														<button
															type="button"
															class={BTN_DEFAULT_SM_CLS}
															onClick={() => onLogs(c)}
														>
															{tr('action.logs')}
														</button>
													</>
												) : (
													<>
														<button
															type="button"
															disabled={rowBusy}
															class={BTN_PRIMARY_SM_CLS}
															onClick={() => onAction(c.id, 'start')}
														>
															{tr('action.start')}
														</button>
														<button
															type="button"
															class={BTN_DEFAULT_SM_CLS}
															onClick={() => onLogs(c)}
														>
															{tr('action.logs')}
														</button>
													</>
												)}
												<ActionMenu
													ariaLabel={tr('action.more')}
													items={
														[
															...(running
																? [
																		{
																			id: 'restart',
																			label: tr('action.restart'),
																			disabled: rowBusy,
																			onSelect: () => onAction(c.id, 'restart'),
																		} as ActionMenuItem,
																	]
																: []),
															{
																id: 'edit',
																label: tr('action.edit'),
																disabled: isBusy(`edit:${c.id}`),
																onSelect: () => onEdit(c.id),
															},
															{
																id: 'detail',
																label: tr('action.detail'),
																onSelect: () => onInspect(c.id),
															},
															{ kind: 'divider' },
															{
																id: 'remove',
																label: tr('action.remove'),
																tone: 'danger',
																disabled: rowBusy,
																onSelect: () => onRemove(c),
															},
														] satisfies ActionMenuItem[]
													}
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
