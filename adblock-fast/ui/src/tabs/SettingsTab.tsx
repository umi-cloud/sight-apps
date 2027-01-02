import {
	BTN_PRIMARY_CLS,
	FormField,
	INPUT_CLS,
	SectionCard,
	SettingRow,
	StickySaveBar,
	Switch,
	TEXTAREA_CLS,
	ToggleGroup,
} from '@sight/sdk';
import { SlidersIcon } from '../icons';
import {
	findInvalidCustomDomain,
	type AdblockConfig,
	type AdblockMode,
	type AdblockSchedule,
	type EffectiveAdblockMode,
} from '../logic';

interface SettingsTabProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	cfg: AdblockConfig;
	effectiveMode?: EffectiveAdblockMode;
	dirty: boolean;
	enabled: boolean;
	busy: boolean;
	onChange: (next: AdblockConfig) => void;
	onDiscard: () => void;
	onApply: () => void;
}

export function SettingsTab({
	tr,
	cfg,
	effectiveMode,
	dirty,
	enabled,
	busy,
	onChange,
	onDiscard,
	onApply,
}: SettingsTabProps) {
	const badBlocked = dirty ? findInvalidCustomDomain(cfg.blocked_custom) : null;
	const badAllowed = dirty ? findInvalidCustomDomain(cfg.allowed_custom) : null;
	const hasError = badBlocked != null || badAllowed != null;
	const delegatedToHomeProxy = effectiveMode === 'singbox_ruleset';
	const saveLabel = tr(enabled ? 'action.apply' : 'action.save');

	return (
		<div class="space-y-4">
			<SectionCard
				title={tr('section.config')}
				icon={<SlidersIcon />}
				actions={
					<button
						type="button"
						disabled={busy || !dirty || hasError}
						class={BTN_PRIMARY_CLS}
						onClick={onApply}
					>
						{saveLabel}
					</button>
				}
			>
				<div class="space-y-5">
					<div>
						<SettingRow label={tr('field.mode')} description={tr('field.mode_desc')}>
							<ToggleGroup<AdblockMode>
								value={cfg.mode}
								onChange={mode => onChange({ ...cfg, mode })}
								items={[
									{ id: 'auto', label: tr('mode.auto') },
									{ id: 'dnsmasq', label: tr('mode.dnsmasq') },
									{ id: 'singbox_ruleset', label: tr('mode.singbox_ruleset') },
								]}
							/>
						</SettingRow>

						<SettingRow label={tr('field.schedule')} description={tr('field.schedule_desc')}>
							<div class="flex flex-wrap items-center gap-2">
								<ToggleGroup<AdblockSchedule>
									value={cfg.schedule}
									onChange={schedule => onChange({ ...cfg, schedule })}
									items={[
										{ id: 'off', label: tr('schedule.off') },
										{ id: 'daily', label: tr('schedule.daily') },
										{ id: 'weekly', label: tr('schedule.weekly') },
									]}
								/>
								{cfg.schedule !== 'off' && (
									<label class="inline-flex items-center gap-1.5 text-xs text-muted">
										<span>{tr('field.schedule_hour')}</span>
										<input
											type="number"
											min={0}
											max={23}
											class={`${INPUT_CLS} sight-ab-hour-input font-mono tabular-nums`}
											value={cfg.schedule_hour}
											onInput={e =>
												onChange({
													...cfg,
													schedule_hour: Math.min(
														23,
														Math.max(0, Number((e.target as HTMLInputElement).value) || 0),
													),
												})
											}
										/>
									</label>
								)}
							</div>
						</SettingRow>

						<SettingRow
							label={tr('field.force_dns')}
							description={tr(
								delegatedToHomeProxy ? 'field.force_dns_delegated' : 'field.force_dns_desc',
							)}
						>
							<Switch
								checked={cfg.force_dns}
								disabled={delegatedToHomeProxy}
								onChange={checked => onChange({ ...cfg, force_dns: checked })}
								ariaLabel={tr('field.force_dns')}
							/>
						</SettingRow>
					</div>

					<div class="grid grid-cols-1 gap-4 border-t border-border-subtle pt-4 sm:grid-cols-2">
						<FormField
							label={tr('field.blocked_custom')}
							hint={tr('field.multiline_hint')}
							error={badBlocked ? tr('error.invalid_domain_item', { domain: badBlocked }) : undefined}
						>
							<textarea
								rows={3}
								class={`${TEXTAREA_CLS} font-mono`}
								placeholder={'ads.example.com\ntracker.example.net'}
								value={cfg.blocked_custom}
								onInput={e =>
									onChange({ ...cfg, blocked_custom: (e.target as HTMLTextAreaElement).value })
								}
							/>
						</FormField>

						<FormField
							label={tr('field.allowed_custom')}
							hint={tr('field.multiline_hint')}
							error={badAllowed ? tr('error.invalid_domain_item', { domain: badAllowed }) : undefined}
						>
							<textarea
								rows={3}
								class={`${TEXTAREA_CLS} font-mono`}
								placeholder="api.example.com"
								value={cfg.allowed_custom}
								onInput={e =>
									onChange({ ...cfg, allowed_custom: (e.target as HTMLTextAreaElement).value })
								}
							/>
						</FormField>
					</div>
				</div>
			</SectionCard>

			<StickySaveBar
				dirty={dirty}
				busy={busy}
				disabled={hasError}
				message={tr('status.unsaved')}
				onDiscard={onDiscard}
				discardLabel={tr('action.discard')}
				onSave={onApply}
				saveLabel={saveLabel}
			/>
		</div>
	);
}
