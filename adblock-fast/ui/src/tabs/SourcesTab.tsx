import { useMemo, useState } from 'preact/hooks';
import {
	BTN_DANGER_GHOST_CLS,
	BTN_DEFAULT_CLS,
	BTN_DEFAULT_SM_CLS,
	BTN_PRIMARY_CLS,
	Callout,
	INPUT_CLS,
	SectionCard,
	Switch,
	pushToast,
} from '@sight/sdk';
import { ListIcon } from '../icons';
import {
	PRESET_SOURCES,
	PRESET_SOURCE_META,
	isValidSourceUrl,
	joinSources,
	splitSources,
	type AdblockConfig,
	type PresetSource,
} from '../logic';

interface SourcesTabProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	cfg: AdblockConfig;
	dirty: boolean;
	busy: boolean;
	onChange: (next: AdblockConfig) => void;
	onApply: () => void;
	onError: (err: unknown) => void;
}

export function SourcesTab({
	tr,
	cfg,
	dirty,
	busy,
	onChange,
	onApply,
	onError,
}: SourcesTabProps) {
	const [newSourceName, setNewSourceName] = useState('');
	const [newSourceUrl, setNewSourceUrl] = useState('');
	const [editingSourceUrl, setEditingSourceUrl] = useState<string | null>(null);
	const [editSourceName, setEditSourceName] = useState('');
	const [editSourceUrl, setEditSourceUrl] = useState('');

	const { presets, customList } = useMemo(() => splitSources(cfg.sources), [cfg.sources]);
	const enabledCount = presets.length + customList.length;

	const togglePreset = (src: PresetSource) => {
		const next = presets.includes(src) ? presets.filter(p => p !== src) : [...presets, src];
		onChange({ ...cfg, sources: joinSources(next, customList) });
	};

	const addCustomSource = () => {
		const url = newSourceUrl.trim();
		if (!isValidSourceUrl(url)) {
			const msg = tr('error.invalid_source_url');
			onError(new Error(msg));
			pushToast(msg, 'danger');
			return;
		}
		if (customList.some(item => item.url === url)) {
			pushToast(tr('error.duplicate_source_url'), 'warning');
			return;
		}
		const name = newSourceName.replace(/[,|]/g, ' ').trim();
		onChange({ ...cfg, sources: joinSources(presets, [...customList, { name, url }]) });
		setNewSourceName('');
		setNewSourceUrl('');
		onError(null);
	};

	const removeCustomSource = (url: string) => {
		if (editingSourceUrl === url) setEditingSourceUrl(null);
		onChange({
			...cfg,
			sources: joinSources(
				presets,
				customList.filter(item => item.url !== url),
			),
		});
	};

	const startEditSource = (item: { name: string; url: string }) => {
		setEditingSourceUrl(item.url);
		setEditSourceName(item.name);
		setEditSourceUrl(item.url);
		onError(null);
	};

	const saveEditSource = () => {
		if (!editingSourceUrl) return;
		const url = editSourceUrl.trim();
		if (!isValidSourceUrl(url)) {
			const msg = tr('error.invalid_source_url');
			onError(new Error(msg));
			pushToast(msg, 'danger');
			return;
		}
		if (url !== editingSourceUrl && customList.some(item => item.url === url)) {
			pushToast(tr('error.duplicate_source_url'), 'warning');
			return;
		}
		const name = editSourceName.replace(/[,|]/g, ' ').trim();
		const nextCustom = customList.map(item =>
			item.url === editingSourceUrl ? { name, url } : item,
		);
		onChange({ ...cfg, sources: joinSources(presets, nextCustom) });
		setEditingSourceUrl(null);
		onError(null);
	};

	return (
		<SectionCard
			title={tr('section.sources')}
			icon={<ListIcon />}
			actions={
				<div class="flex items-center gap-2">
					{dirty && (
						<span class="sight-badge" data-tone="warning">
							{tr('status.unsaved')}
						</span>
					)}
					<span class="sight-badge" data-tone={enabledCount > 0 ? 'info' : 'warning'}>
						{tr('sources.enabled_count', { count: enabledCount })}
					</span>
					<button
						type="button"
						disabled={busy}
						class={BTN_PRIMARY_CLS}
						onClick={onApply}
					>
						{tr('action.apply')}
					</button>
				</div>
			}
		>
			<div class="space-y-4">
				{enabledCount === 0 && <Callout tone="warning">{tr('sources.none_warning')}</Callout>}
				<div class="divide-y divide-border-subtle rounded-lg border border-border-subtle">
					{PRESET_SOURCES.map(src => {
						const meta = PRESET_SOURCE_META[src];
						const enabled = presets.includes(src);
						return (
							<div
								key={src}
								class="sight-ab-source-row flex items-center justify-between gap-3 px-4 py-3 text-xs"
							>
								<div class="min-w-0">
									<div class="flex items-center gap-2">
										<span class="font-semibold text-heading">{meta.name}</span>
										<span class="sight-badge">{tr('sources.preset')}</span>
									</div>
									<div class="mt-0.5 truncate font-mono text-[11px] text-muted" title={meta.url}>
										{meta.url}
									</div>
								</div>
								<Switch checked={enabled} onChange={() => togglePreset(src)} ariaLabel={meta.name} />
							</div>
						);
					})}
					{customList.map(item =>
						editingSourceUrl === item.url ? (
							<div key={item.url} class="flex flex-wrap items-center gap-2 px-4 py-3 text-xs">
								<input
									type="text"
									class={`${INPUT_CLS} w-full sm:w-40`}
									value={editSourceName}
									placeholder={tr('field.custom_source_name_placeholder')}
									onInput={e => setEditSourceName((e.target as HTMLInputElement).value)}
								/>
								<input
									type="url"
									class={`${INPUT_CLS} min-w-52 flex-1`}
									value={editSourceUrl}
									placeholder={tr('field.custom_source_placeholder')}
									onInput={e => setEditSourceUrl((e.target as HTMLInputElement).value)}
									onKeyDown={e => {
										if (e.key === 'Enter') {
											e.preventDefault();
											saveEditSource();
										}
									}}
								/>
								<button type="button" class={BTN_PRIMARY_CLS} onClick={saveEditSource}>
									{tr('action.save')}
								</button>
								<button
									type="button"
									class={BTN_DEFAULT_CLS}
									onClick={() => setEditingSourceUrl(null)}
								>
									{tr('action.cancel')}
								</button>
							</div>
						) : (
							<div
								key={item.url}
								class="sight-ab-source-row flex items-center justify-between gap-3 px-4 py-3 text-xs"
							>
								<div class="min-w-0">
									{item.name ? (
										<>
											<div class="flex items-center gap-2">
												<span class="font-semibold text-heading">{item.name}</span>
												<span class="sight-badge" data-tone="info">
													{tr('sources.custom')}
												</span>
											</div>
											<div
												class="mt-0.5 truncate font-mono text-[11px] text-muted"
												title={item.url}
											>
												{item.url}
											</div>
										</>
									) : (
										<div class="flex items-center gap-2">
											<span class="truncate font-mono text-heading" title={item.url}>
												{item.url}
											</span>
											<span class="sight-badge" data-tone="info">
												{tr('sources.custom')}
											</span>
										</div>
									)}
								</div>
								<div class="flex items-center gap-1.5">
									<button
										type="button"
										class={BTN_DEFAULT_SM_CLS}
										onClick={() => startEditSource(item)}
									>
										{tr('action.edit')}
									</button>
									<button
										type="button"
										class={BTN_DANGER_GHOST_CLS}
										onClick={() => removeCustomSource(item.url)}
									>
										{tr('action.delete')}
									</button>
								</div>
							</div>
						),
					)}
				</div>
				<div class="flex flex-wrap items-center gap-2">
					<input
						type="text"
						class={`${INPUT_CLS} w-full sm:w-44`}
						value={newSourceName}
						placeholder={tr('field.custom_source_name_placeholder')}
						onInput={e => setNewSourceName((e.target as HTMLInputElement).value)}
						onKeyDown={e => {
							if (e.key === 'Enter') {
								e.preventDefault();
								if (newSourceUrl.trim() !== '') addCustomSource();
							}
						}}
					/>
					<input
						type="url"
						class={`${INPUT_CLS} min-w-60 flex-1`}
						value={newSourceUrl}
						placeholder={tr('field.custom_source_placeholder')}
						onInput={e => setNewSourceUrl((e.target as HTMLInputElement).value)}
						onKeyDown={e => {
							if (e.key === 'Enter') {
								e.preventDefault();
								addCustomSource();
							}
						}}
					/>
					<button
						type="button"
						disabled={newSourceUrl.trim() === ''}
						class={BTN_DEFAULT_CLS}
						onClick={addCustomSource}
					>
						{tr('action.add_source')}
					</button>
				</div>
			</div>
		</SectionCard>
	);
}
