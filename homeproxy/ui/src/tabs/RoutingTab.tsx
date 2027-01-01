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
import { RouteIcon } from '../icons';
import type { HomeProxyConfig, RoutingMode } from '../logic';

interface RoutingTabProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	cfg: HomeProxyConfig;
	dirty: boolean;
	busy: boolean;
	onChange: (next: HomeProxyConfig) => void;
	onApply: () => void;
}

export function RoutingTab({ tr, cfg, dirty, busy, onChange, onApply }: RoutingTabProps) {
	return (
		<SectionCard
			title={tr('section.routing')}
			icon={<RouteIcon />}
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
					<SettingRow label={tr('field.enabled')}>
						<Switch
							checked={cfg.enabled}
							onChange={checked => onChange({ ...cfg, enabled: checked })}
							ariaLabel={tr('field.enabled')}
						/>
					</SettingRow>

					<SettingRow label={tr('field.routing_mode')}>
						<ToggleGroup<RoutingMode>
							value={cfg.routing_mode}
							onChange={routing_mode => onChange({ ...cfg, routing_mode })}
							items={[
								{ id: 'gfwlist', label: tr('mode.gfwlist') },
								{ id: 'bypass_cn', label: tr('mode.bypass_cn') },
								{ id: 'global', label: tr('mode.global') },
								{ id: 'direct', label: tr('mode.direct') },
							]}
						/>
					</SettingRow>

					<SettingRow label={tr('field.adblock_ruleset')}>
						<Switch
							checked={cfg.adblock_ruleset}
							onChange={checked => onChange({ ...cfg, adblock_ruleset: checked })}
							ariaLabel={tr('field.adblock_ruleset')}
						/>
					</SettingRow>
				</div>

				<div class="grid grid-cols-1 gap-4 border-t border-border-subtle pt-4 sm:grid-cols-2">
					<FormField label={tr('field.dns_domestic')}>
						<input
							type="text"
							class={INPUT_CLS}
							value={cfg.dns_domestic}
							onInput={e =>
								onChange({ ...cfg, dns_domestic: (e.target as HTMLInputElement).value })
							}
						/>
					</FormField>

					<FormField label={tr('field.dns_remote')}>
						<input
							type="text"
							class={INPUT_CLS}
							value={cfg.dns_remote}
							onInput={e => onChange({ ...cfg, dns_remote: (e.target as HTMLInputElement).value })}
						/>
					</FormField>

					<FormField label={tr('field.direct_domains')}>
						<textarea
							rows={3}
							class={TEXTAREA_CLS}
							value={cfg.direct_domains}
							onInput={e =>
								onChange({ ...cfg, direct_domains: (e.target as HTMLTextAreaElement).value })
							}
						/>
					</FormField>

					<FormField label={tr('field.proxy_domains')}>
						<textarea
							rows={3}
							class={TEXTAREA_CLS}
							value={cfg.proxy_domains}
							onInput={e =>
								onChange({ ...cfg, proxy_domains: (e.target as HTMLTextAreaElement).value })
							}
						/>
					</FormField>
				</div>
			</div>
		</SectionCard>
	);
}
