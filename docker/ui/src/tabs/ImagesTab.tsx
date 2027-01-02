import { useMemo, useState } from 'preact/hooks';
import {
	BTN_DANGER_GHOST_CLS,
	BTN_DEFAULT_CLS,
	BTN_DEFAULT_SM_CLS,
	BTN_PRIMARY_CLS,
	BTN_PRIMARY_SM_CLS,
	Callout,
	EmptyState,
	FormField,
	INPUT_CLS,
	SectionCard,
	SortableTh,
	StreamTaskPanel,
	Toolbar,
	formatBytes,
	formatNumber,
	sortCollator,
	toggleSort,
	type SortState,
	type StreamTaskStatus,
} from '@sight/sdk';
import { DiscIcon, SearchIcon } from '../icons';
import {
	isImagePulled,
	isValidImageInput,
	primaryImageTag,
	type DockerImage,
	type DockerImageSearchItem,
} from '../logic';

interface ImagesTabProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	images: readonly DockerImage[];
	pullStatus: StreamTaskStatus;
	pullRef: string;
	pullLogs: readonly string[];
	pullError: string | null;
	marketSearching: boolean;
	marketResults: readonly DockerImageSearchItem[] | null;
	marketError: string | null;
	isBusy: (key: string) => boolean;
	onSearchMarket: (term: string) => void;
	onClearMarketError: () => void;
	onPullImage: (imageRef: string) => void;
	onClearPull: () => void;
	onRunImage: (tag: string) => void;
	onRemoveImage: (img: DockerImage) => void;
}

export function ImagesTab({
	tr,
	images,
	pullStatus,
	pullRef,
	pullLogs,
	pullError,
	marketSearching,
	marketResults,
	marketError,
	isBusy,
	onSearchMarket,
	onClearMarketError,
	onPullImage,
	onClearPull,
	onRunImage,
	onRemoveImage,
}: ImagesTabProps) {
	const [imageQuery, setImageQuery] = useState('');
	const [queryError, setQueryError] = useState<string | null>(null);
	const [localSearch, setLocalSearch] = useState('');
	const [imageSort, setImageSort] = useState<SortState<'tag' | 'size'>>({
		key: 'tag',
		dir: 'asc',
	});

	const sortedImages = useMemo(() => {
		const q = localSearch.trim().toLowerCase();
		return images
			.filter(img => {
				if (!q) return true;
				const tag = primaryImageTag(img).toLowerCase();
				return tag.includes(q) || img.short_id.toLowerCase().includes(q);
			})
			.sort((a, b) => {
				const mult = imageSort.dir === 'asc' ? 1 : -1;
				if (imageSort.key === 'size') return (a.size_bytes - b.size_bytes) * mult;
				return sortCollator.compare(primaryImageTag(a), primaryImageTag(b)) * mult;
			});
	}, [images, localSearch, imageSort]);

	const pulling = pullStatus === 'running';

	const handlePullDirect = () => {
		const target = imageQuery.trim();
		if (!isValidImageInput(target)) {
			setQueryError(tr('images.pull_invalid'));
			return;
		}
		setQueryError(null);
		onPullImage(target);
	};

	const handleSearch = (e?: Event) => {
		e?.preventDefault();
		const target = imageQuery.trim();
		if (!target) return;
		setQueryError(null);
		onSearchMarket(target);
	};

	return (
		<div class="space-y-4">
			<SectionCard title={tr('market.search_title')} icon={<SearchIcon />} flush>
				<div class="space-y-3 px-5 py-4">
					<form onSubmit={e => handleSearch(e)}>
						<FormField label={tr('market.query_label')} error={queryError ?? undefined} asGroup>
							<div class="flex flex-wrap items-center gap-2">
								<input
									type="text"
									class={`${INPUT_CLS} min-w-44 flex-1 font-mono`}
									value={imageQuery}
									placeholder={tr('market.search_placeholder')}
									onInput={e => {
										setImageQuery((e.target as HTMLInputElement).value);
										if (queryError) setQueryError(null);
									}}
								/>
								<button
									type="submit"
									disabled={marketSearching || imageQuery.trim() === ''}
									class={`${BTN_DEFAULT_CLS} shrink-0`}
								>
									{marketSearching ? tr('market.searching') : tr('market.search_btn')}
								</button>
								<button
									type="button"
									disabled={pulling || imageQuery.trim() === ''}
									class={`${BTN_PRIMARY_CLS} shrink-0`}
									onClick={handlePullDirect}
								>
									{tr('action.pull')}
								</button>
							</div>
						</FormField>
					</form>

					{marketError && (
						<Callout tone="danger" title={tr('market.search_failed')} onClose={onClearMarketError}>
							<div>{marketError}</div>
							<p class="mt-1 text-xs opacity-90">{tr('market.search_error_hint')}</p>
						</Callout>
					)}

					<StreamTaskPanel
						status={pullStatus}
						percent={pulling ? 50 : pullStatus === 'done' ? 100 : 0}
						titleRunning={tr('images.pulling', { image: pullRef })}
						titleDone={tr('images.pull_done')}
						titleError={tr('images.pull_failed')}
						logs={pullLogs}
						errorMessage={pullError}
						extraHeader={
							pullStatus === 'done' && pullRef ? (
								<button
									type="button"
									class={BTN_PRIMARY_SM_CLS}
									onClick={() => onRunImage(pullRef)}
								>
									{tr('action.run_pulled_image')}
								</button>
							) : undefined
						}
						closeLabel={tr('action.clear')}
						onClose={onClearPull}
					/>
				</div>

				{marketResults !== null && (
					<div class="border-t border-border-subtle">
						{marketResults.length === 0 ? (
							<EmptyState message={tr('market.no_results')} />
						) : (
							<div class="sight-table-wrap">
								<table class="sight-table">
									<thead>
										<tr>
											<th>{tr('market.col_image')}</th>
											<th>{tr('market.col_desc')}</th>
											<th class="text-right">{tr('market.col_stars')}</th>
											<th class="text-right">{tr('containers.actions')}</th>
										</tr>
									</thead>
									<tbody>
										{marketResults.map(item => {
											const pulled = isImagePulled(images, item.name);
											return (
												<tr key={item.name}>
													<td>
														<div class="flex max-w-[16rem] items-center gap-1.5">
															<span
																class="truncate font-mono font-medium text-heading"
																title={item.name}
															>
																{item.name}
															</span>
															{item.is_official && (
																<span class="sight-badge shrink-0" data-tone="info">
																	{tr('market.official')}
																</span>
															)}
															{pulled && (
																<span class="sight-badge shrink-0" data-tone="success">
																	{tr('market.pulled')}
																</span>
															)}
														</div>
													</td>
													<td class="max-w-md truncate text-xs text-muted" title={item.description}>
														{item.description || '—'}
													</td>
													<td class="whitespace-nowrap text-right tabular-nums text-xs text-muted">
														{formatNumber(item.star_count)}
													</td>
													<td class="whitespace-nowrap text-right">
														<div class="inline-flex items-center gap-1.5">
															{pulled && (
																<button
																	type="button"
																	class={BTN_DEFAULT_SM_CLS}
																	onClick={() =>
																		onRunImage(item.name.includes(':') ? item.name : `${item.name}:latest`)
																	}
																>
																	{tr('action.run_image')}
																</button>
															)}
															<button
																type="button"
																disabled={pulling}
																class={BTN_PRIMARY_SM_CLS}
																onClick={() => onPullImage(item.name)}
															>
																{tr('action.pull')}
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
					</div>
				)}
			</SectionCard>

			<SectionCard title={tr('tab.images')} icon={<DiscIcon />} flush>
				{images.length > 0 && (
					<div class="border-b border-border-subtle px-5 py-3">
						<Toolbar
							query={localSearch}
							onQueryChange={setLocalSearch}
							searchPlaceholder={tr('images.search')}
						/>
					</div>
				)}
				{sortedImages.length === 0 ? (
					<EmptyState message={tr('images.empty')} />
				) : (
					<div class="sight-table-wrap">
						<table class="sight-table">
							<thead>
								<tr>
									<SortableTh
										col="tag"
										sort={imageSort}
										onSort={col => setImageSort(prev => toggleSort(prev, col))}
									>
										{tr('images.tag')}
									</SortableTh>
									<th>{tr('images.id')}</th>
									<SortableTh
										col="size"
										sort={imageSort}
										onSort={col => setImageSort(prev => toggleSort(prev, col))}
										align="right"
									>
										{tr('images.size')}
									</SortableTh>
									<th class="text-right">{tr('containers.actions')}</th>
								</tr>
							</thead>
							<tbody>
								{sortedImages.map(img => {
									const tag = primaryImageTag(img);
									const rowBusy = isBusy(`image:${img.id}`);
									return (
										<tr key={img.id}>
											<td class="max-w-[16rem] truncate font-mono font-medium text-heading" title={tag}>
												{tag}
											</td>
											<td class="whitespace-nowrap font-mono text-xs text-muted">{img.short_id}</td>
											<td class="whitespace-nowrap text-right tabular-nums text-xs text-muted">
												{formatBytes(img.size_bytes)}
											</td>
											<td class="whitespace-nowrap text-right">
												<div class="inline-flex items-center gap-1.5">
													{img.repo_tags[0] && (
														<button
															type="button"
															class={BTN_DEFAULT_SM_CLS}
															onClick={() => onRunImage(img.repo_tags[0]!)}
														>
															{tr('action.run_image')}
														</button>
													)}
													<button
														type="button"
														disabled={rowBusy}
														class={BTN_DANGER_GHOST_CLS}
														onClick={() => onRemoveImage(img)}
													>
														{tr('action.remove')}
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
		</div>
	);
}
