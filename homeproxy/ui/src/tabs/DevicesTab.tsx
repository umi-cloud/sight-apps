import {
	BTN_PRIMARY_CLS,
	FormField,
	SectionCard,
	SettingRow,
	TEXTAREA_CLS,
	ToggleGroup,
} from '@sight/sdk';
import { MonitorIcon } from '../icons';
import type { DeviceMode, HomeProxyConfig } from '../logic';

interface DevicesTabProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	cfg: HomeProxyConfig;
	dirty: boolean;
	busy: boolean;
	onChange: (next: HomeProxyConfig) => void;
	onApply: () => void;
}

export function DevicesTab({ tr, cfg, dirty, busy, onChange, onApply }: DevicesTabProps) {
	return (
		<SectionCard
			title={tr('section.devices')}
			icon={<MonitorIcon />}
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
				<SettingRow label={tr('device.mode')} description={tr('device.mode_desc')}>
					<ToggleGroup<DeviceMode>
						value={cfg.device_mode}
						onChange={device_mode => onChange({ ...cfg, device_mode })}
						items={[
							{ id: 'all', label: tr('device.all') },
							{ id: 'whitelist', label: tr('device.whitelist') },
							{ id: 'blacklist', label: tr('device.blacklist') },
						]}
					/>
				</SettingRow>

				{cfg.device_mode !== 'all' && (
					<div class="border-t border-border-subtle pt-4">
						<FormField label={tr('device.ips')}>
							<textarea
								rows={3}
								class={TEXTAREA_CLS}
								value={cfg.device_ips}
								onInput={e =>
									onChange({ ...cfg, device_ips: (e.target as HTMLTextAreaElement).value })
								}
							/>
						</FormField>
					</div>
				)}
			</div>
		</SectionCard>
	);
}
