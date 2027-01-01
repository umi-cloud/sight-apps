import {
	BTN_PRIMARY_CLS,
	FormField,
	INPUT_CLS,
	SectionCard,
	SettingRow,
	Switch,
	TEXTAREA_CLS,
	ToggleGroup,
} from '@sight/sdk';
import { SlidersIcon } from '../icons';
import type { AdblockConfig, AdblockMode, AdblockSchedule } from '../logic';

interface SettingsTabProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	cfg: AdblockConfig;
	dirty: boolean;
	busy: boolean;
	onChange: (next: AdblockConfig) => void;
	onApply: () => void;
}

export function SettingsTab({ tr, cfg, dirty, busy, onChange, onApply }: SettingsTabProps) {
	return (
		<SectionCard
			title={tr('section.config')}
			icon={<SlidersIcon />}
			actions={
				<div class="flex items-center gap-2">
					{dirty && (
						<span class="sight-badge" data-tone="warning">
							{tr('status.unsaved')}
						</span>
					)}
					<button type="button" disabled={busy} class={BTN_PRIMARY_CLS} onClick={onApply}>
						{tr('action.apply')}
					</button>
				</div>
			}
		>
			<div class="space-y-4">
				<div class="divide-y divide-border-subtle">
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

					<SettingRow label={tr('field.schedule')}>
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
										class={`${INPUT_CLS} !w-20 tabular-nums`}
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

					<SettingRow label={tr('field.force_dns')}>
						<Switch
							checked={cfg.force_dns}
							onChange={checked => onChange({ ...cfg, force_dns: checked })}
							ariaLabel={tr('field.force_dns')}
						/>
					</SettingRow>
				</div>

				<div class="grid grid-cols-1 gap-4 border-t border-border-subtle pt-4 sm:grid-cols-2">
					<FormField label={tr('field.blocked_custom')}>
						<textarea
							rows={3}
							class={TEXTAREA_CLS}
							value={cfg.blocked_custom}
							onInput={e =>
								onChange({ ...cfg, blocked_custom: (e.target as HTMLTextAreaElement).value })
							}
						/>
					</FormField>

					<FormField label={tr('field.allowed_custom')}>
						<textarea
							rows={3}
							class={TEXTAREA_CLS}
							value={cfg.allowed_custom}
							onInput={e =>
								onChange({ ...cfg, allowed_custom: (e.target as HTMLTextAreaElement).value })
							}
						/>
					</FormField>
				</div>
			</div>
		</SectionCard>
	);
}
