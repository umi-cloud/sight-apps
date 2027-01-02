import {
	BTN_PRIMARY_CLS,
	FormField,
	SectionCard,
	SettingRow,
	StickySaveBar,
	TEXTAREA_CLS,
	ToggleGroup,
} from '@sight/sdk';
import { MonitorIcon } from '../icons';
import { validateDeviceConfig, type DeviceMode, type HomeProxyConfig } from '../logic';

interface DevicesTabProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	cfg: HomeProxyConfig;
	dirty: boolean;
	running: boolean;
	busy: boolean;
	onChange: (next: HomeProxyConfig) => void;
	onDiscard: () => void;
	onApply: () => void;
}

export function DevicesTab({
	tr,
	cfg,
	dirty,
	running,
	busy,
	onChange,
	onDiscard,
	onApply,
}: DevicesTabProps) {
	const err = dirty ? validateDeviceConfig(cfg.device_mode, cfg.device_ips) : null;
	const errorTextMsg = err
		? err.invalid
			? tr(err.key, { ip: err.invalid })
			: tr(err.key)
		: undefined;
	const saveLabel = tr(running ? 'action.apply' : 'action.save');

	return (
		<div class="space-y-4">
			<SectionCard
				title={tr('section.devices')}
				icon={<MonitorIcon />}
				actions={
					<button
						type="button"
						disabled={busy || !dirty || err != null}
						class={BTN_PRIMARY_CLS}
						onClick={onApply}
					>
						{saveLabel}
					</button>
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
							<FormField
								label={tr('device.ips')}
								hint={tr('device.ips_hint')}
								error={errorTextMsg}
							>
								<textarea
									rows={4}
									class={`${TEXTAREA_CLS} font-mono`}
									placeholder={'192.168.1.10\n192.168.2.0/24'}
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

			<StickySaveBar
				dirty={dirty}
				busy={busy}
				disabled={err != null}
				message={tr('status.unsaved')}
				error={errorTextMsg}
				onDiscard={onDiscard}
				discardLabel={tr('action.discard')}
				onSave={onApply}
				saveLabel={saveLabel}
			/>
		</div>
	);
}
