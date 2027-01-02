import { useMemo, useState } from 'preact/hooks';
import {
	BTN_DANGER_GHOST_CLS,
	BTN_DEFAULT_CLS,
	BTN_DEFAULT_SM_CLS,
	BTN_PRIMARY_CLS,
	Badge,
	Callout,
	FormField,
	INPUT_CLS,
	SectionCard,
	StickySaveBar,
	Switch,
	formatNumber,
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
	type SourceStat,
} from '../logic';

interface SourcesTabProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	cfg: AdblockConfig;
	sourceStats?: Record<string, SourceStat>;
	dirty: boolean;
	enabled: boolean;
	busy: boolean;
	onChange: (next: AdblockConfig) => void;
	onDiscard: () => void;
	onApply: () => void;
	onSaveAndUpdate: () => void;
}

export function SourcesTab({
	tr,
	cfg,
	sourceStats,
	dirty,
	enabled,
	busy,
	onChange,
	onDiscard,
	onApply,
	onSaveAndUpdate,
}: SourcesTabProps) {
	const [newSourceName, setNewSourceName] = useState('');
	const [newSourceUrl, setNewSourceUrl] = useState('');
	const [addError, setAddError] = useState<string | null>(null);
	const [editingSourceUrl, setEditingSourceUrl] = useState<string | null>(null);
	const [editSourceName, setEditSourceName] = useState('');
	const [editSourceUrl, setEditSourceUrl] = useState('');
	const [editError, setEditError] = useState<string | null>(null);

	const { presets, customList } = useMemo(() => splitSources(cfg.sources), [cfg.sources]);
	const enabledCount = presets.length + customList.length;

	const renderStatBadge = (key: string) => {
		const stat = sourceStats?.[key];
		if (!stat) return null;
		if (stat.ok) {
			return (
				<Badge tone="success" class="shrink-0">
					{tr('sources.stat_count', { count: formatNumber(stat.count) })}
				</Badge>
			);
		}
		if (stat.cached) {
			return (
				<span title={stat.error || undefined} class="shrink-0">
					<Badge tone="warning">
						{tr('sources.stat_cached', { count: formatNumber(stat.count) })}
					</Badge>
				</span>
			);
		}
		return (
			<span title={stat.error || undefined} class="shrink-0">
				<Badge tone="danger">{tr('sources.stat_failed')}</Badge>
			</span>
		);
	};

	const togglePreset = (src: PresetSource) => {
		const next = presets.includes(src) ? presets.filter(p => p !== src) : [...presets, src];
		onChange({ ...cfg, sources: joinSources(next, customList) });
	};

	const addCustomSource = (e?: Event) => {
		e?.preventDefault();
		const url = newSourceUrl.trim();
		if (!isValidSourceUrl(url)) {
			setAddError(tr('error.invalid_source_url'));
			return;
		}
		if (customList.some(item => item.url === url)) {
			setAddError(tr('error.duplicate_source_url'));
			return;
		}
		const name = newSourceName.replace(/[,|]/g, ' ').trim();
		onChange({ ...cfg, sources: joinSources(presets, [...customList, { name, url }]) });
		setNewSourceName('');
		setNewSourceUrl('');
		setAddError(null);
	};

	const removeCustomSource = (url: string) => {
		if (editingSourceUrl === url) {
			setEditingSourceUrl(null);
			setEditError(null);
		}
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
		setEditError(null);
	};

	const saveEditSource = (e?: Event) => {
		e?.preventDefault();
		if (!editingSourceUrl) return;
		const url = editSourceUrl.trim();
		if (!isValidSourceUrl(url)) {
			setEditError(tr('error.invalid_source_url'));
			return;
		}
		if (url !== editingSourceUrl && customList.some(item => item.url === url)) {
			setEditError(tr('error.duplicate_source_url'));
			return;
		}
		const name = editSourceName.replace(/[,|]/g, ' ').trim();
		const nextCustom = customList.map(item =>
			item.url === editingSourceUrl ? { name, url } : item,
		);
		onChange({ ...cfg, sources: joinSources(presets, nextCustom) });
		setEditingSourceUrl(null);
		setEditError(null);
	};

	return (
		<div class="space-y-4">
			<SectionCard
				title={tr('section.sources')}
				icon={<ListIcon />}
				actions={
					<div class="flex flex-wrap items-center gap-2">
						<Badge tone={enabledCount > 0 ? 'info' : 'warning'}>
							{tr('sources.enabled_count', { count: enabledCount })}
						</Badge>
						{dirty && enabledCount > 0 ? (
							<>
								<button type="button" disabled={busy} class={BTN_DEFAULT_CLS} onClick={onApply}>
									{tr('action.save_only')}
								</button>
								<button
									type="button"
									disabled={busy}
									class={BTN_PRIMARY_CLS}
									onClick={onSaveAndUpdate}
								>
									{tr('action.save_and_update')}
								</button>
							</>
						) : (
							<button
								type="button"
								disabled={busy || !dirty}
								class={BTN_PRIMARY_CLS}
								onClick={onApply}
							>
								{tr(enabled ? 'action.apply' : 'action.save')}
							</button>
						)}
					</div>
				}
				flush
			>
			{enabledCount === 0 && (
				<div class="border-b border-border-subtle px-5 py-3">
					<Callout tone="warning">{tr('sources.none_warning')}</Callout>
				</div>
			)}

			<div class="divide-y divide-border-subtle text-xs">
				{PRESET_SOURCES.map(src => {
					const meta = PRESET_SOURCE_META[src];
					const checked = presets.includes(src);
					return (
						<div
							key={src}
							class="sight-ab-source-row flex items-center justify-between gap-3 px-5 py-3"
						>
							<div class="min-w-0">
								<div class="flex flex-wrap items-center gap-2">
									<span class="truncate font-semibold text-heading">{meta.name}</span>
									<Badge class="shrink-0">{tr('sources.preset')}</Badge>
									{checked && renderStatBadge(src)}
								</div>
								<div class="mt-0.5 truncate font-mono text-xs text-muted" title={meta.url}>
									{meta.url}
								</div>
							</div>
							<div class="shrink-0">
								<Switch checked={checked} onChange={() => togglePreset(src)} ariaLabel={meta.name} />
							</div>
						</div>
					);
				})}

				{customList.map(item =>
					editingSourceUrl === item.url ? (
						<form
							key={item.url}
							onSubmit={e => saveEditSource(e)}
							class="grid grid-cols-1 gap-3 bg-surface-muted px-5 py-3 sm:grid-cols-3"
						>
							<div>
								<FormField label={tr('field.source_name')}>
									<input
										type="text"
										class={INPUT_CLS}
										value={editSourceName}
										placeholder={tr('field.custom_source_name_placeholder')}
										onInput={e => setEditSourceName((e.target as HTMLInputElement).value)}
									/>
								</FormField>
							</div>
							<div class="sm:col-span-2">
								<FormField label={tr('field.source_url')} error={editError ?? undefined} asGroup>
									<div class="flex items-center gap-2">
										<input
											type="url"
											class={`${INPUT_CLS} flex-1 font-mono`}
											value={editSourceUrl}
											placeholder="https://example.com/blocklist.txt"
											onInput={e => {
												setEditSourceUrl((e.target as HTMLInputElement).value);
												if (editError) setEditError(null);
											}}
										/>
										<button type="submit" class={`${BTN_PRIMARY_CLS} shrink-0`}>
											{tr('action.save')}
										</button>
										<button
											type="button"
											class={`${BTN_DEFAULT_CLS} shrink-0`}
											onClick={() => {
												setEditingSourceUrl(null);
												setEditError(null);
											}}
										>
											{tr('action.cancel')}
										</button>
									</div>
								</FormField>
							</div>
						</form>
					) : (
						<div
							key={item.url}
							class="sight-ab-source-row flex items-center justify-between gap-3 px-5 py-3"
						>
							<div class="min-w-0">
								{item.name ? (
									<>
										<div class="flex flex-wrap items-center gap-2">
											<span class="truncate font-semibold text-heading" title={item.name}>
												{item.name}
											</span>
											<Badge tone="info" class="shrink-0">
												{tr('sources.custom')}
											</Badge>
											{renderStatBadge(item.url)}
										</div>
										<div class="mt-0.5 truncate font-mono text-xs text-muted" title={item.url}>
											{item.url}
										</div>
									</>
								) : (
									<div class="flex flex-wrap items-center gap-2">
										<span class="truncate font-mono text-heading" title={item.url}>
											{item.url}
										</span>
										<Badge tone="info" class="shrink-0">
											{tr('sources.custom')}
										</Badge>
										{renderStatBadge(item.url)}
									</div>
								)}
							</div>
							<div class="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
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

			<form
				onSubmit={e => addCustomSource(e)}
				class="grid grid-cols-1 gap-3 border-t border-border-subtle px-5 py-4 sm:grid-cols-3"
			>
				<div>
					<FormField label={tr('field.source_name')}>
						<input
							type="text"
							class={INPUT_CLS}
							value={newSourceName}
							placeholder={tr('field.custom_source_name_placeholder')}
							onInput={e => setNewSourceName((e.target as HTMLInputElement).value)}
						/>
					</FormField>
				</div>
				<div class="sm:col-span-2">
					<FormField label={tr('field.source_url')} error={addError ?? undefined} asGroup>
						<div class="flex items-center gap-2">
							<input
								type="url"
								class={`${INPUT_CLS} flex-1 font-mono`}
								value={newSourceUrl}
								placeholder="https://example.com/blocklist.txt"
								onInput={e => {
									setNewSourceUrl((e.target as HTMLInputElement).value);
									if (addError) setAddError(null);
								}}
							/>
							<button
								type="submit"
								disabled={newSourceUrl.trim() === ''}
								class={`${BTN_DEFAULT_CLS} shrink-0`}
							>
								{tr('action.add_source')}
							</button>
						</div>
					</FormField>
				</div>
			</form>
			</SectionCard>

			<StickySaveBar
				dirty={dirty}
				busy={busy}
				message={tr('status.unsaved')}
				onDiscard={onDiscard}
				discardLabel={tr('action.discard')}
				onSave={enabledCount > 0 ? onSaveAndUpdate : onApply}
				saveLabel={
					enabledCount > 0
						? tr('action.save_and_update')
						: tr(enabled ? 'action.apply' : 'action.save')
				}
				extraActions={
					enabledCount > 0 ? (
						<button type="button" disabled={busy} class={BTN_DEFAULT_CLS} onClick={onApply}>
							{tr('action.save_only')}
						</button>
					) : undefined
				}
			/>
		</div>
	);
}
