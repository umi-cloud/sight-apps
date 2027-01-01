import {
	BTN_DEFAULT_CLS,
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
import {
	validateRoutingConfig,
	type HomeProxyConfig,
	type OutboundMode,
	type ProxyMode,
	type RoutingMode,
} from '../logic';

interface RoutingTabProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	cfg: HomeProxyConfig;
	dirty: boolean;
	running: boolean;
	busy: boolean;
	onChange: (next: HomeProxyConfig) => void;
	onDiscard: () => void;
	onApply: () => void;
}

export function RoutingTab({
	tr,
	cfg,
	dirty,
	running,
	busy,
	onChange,
	onDiscard,
	onApply,
}: RoutingTabProps) {
	const err = dirty ? validateRoutingConfig(cfg) : null;

	return (
		<SectionCard
			title={tr('section.routing')}
			icon={<RouteIcon />}
			actions={
				<div class="flex items-center gap-2">
					{dirty && (
						<>
							<span class="sight-badge" data-tone="warning">
								{tr('status.unsaved')}
							</span>
							<button type="button" disabled={busy} class={BTN_DEFAULT_CLS} onClick={onDiscard}>
								{tr('action.discard')}
							</button>
						</>
					)}
					<button
						type="button"
						disabled={busy || !dirty || err != null}
						class={BTN_PRIMARY_CLS}
						onClick={onApply}
					>
						{tr(running ? 'action.apply' : 'action.save')}
					</button>
				</div>
			}
		>
			<div class="space-y-5">
				<div>
					<SettingRow label={tr('field.routing_mode')} description={tr('field.routing_mode_desc')}>
						<ToggleGroup<RoutingMode>
							value={cfg.routing_mode}
							onChange={routing_mode => onChange({ ...cfg, routing_mode })}
							items={[
								{ id: 'bypass_cn', label: tr('mode.bypass_cn') },
								{ id: 'gfwlist', label: tr('mode.gfwlist') },
								{ id: 'global', label: tr('mode.global') },
								{ id: 'direct', label: tr('mode.direct') },
							]}
						/>
					</SettingRow>

					<SettingRow label={tr('field.proxy_mode')} description={tr('field.proxy_mode_desc')}>
						<ToggleGroup<ProxyMode>
							value={cfg.proxy_mode}
							onChange={proxy_mode => onChange({ ...cfg, proxy_mode })}
							items={[
								{ id: 'redirect_tproxy', label: tr('proxy.redirect_tproxy') },
								{ id: 'tun', label: tr('proxy.tun') },
							]}
						/>
					</SettingRow>

					<SettingRow label={tr('field.outbound_mode')} description={tr('field.outbound_mode_desc')}>
						<ToggleGroup<OutboundMode>
							value={cfg.outbound_mode}
							onChange={outbound_mode => onChange({ ...cfg, outbound_mode })}
							items={[
								{ id: 'manual', label: tr('outbound.manual') },
								{ id: 'urltest', label: tr('outbound.urltest') },
							]}
						/>
					</SettingRow>

					<SettingRow label={tr('field.proxy_router')} description={tr('field.proxy_router_desc')}>
						<Switch
							checked={cfg.proxy_router}
							onChange={checked => onChange({ ...cfg, proxy_router: checked })}
							ariaLabel={tr('field.proxy_router')}
						/>
					</SettingRow>

					<SettingRow label={tr('field.block_quic')} description={tr('field.block_quic_desc')}>
						<Switch
							checked={cfg.block_quic}
							onChange={checked => onChange({ ...cfg, block_quic: checked })}
							ariaLabel={tr('field.block_quic')}
						/>
					</SettingRow>
				</div>

				<div class="grid grid-cols-1 gap-4 border-t border-border-subtle pt-4 sm:grid-cols-2">
					<FormField
						label={tr('field.dns_domestic')}
						error={err?.field === 'dns_domestic' ? tr(err.key) : undefined}
					>
						<input
							type="text"
							class={`${INPUT_CLS} font-mono`}
							placeholder="https://223.5.5.5/dns-query"
							value={cfg.dns_domestic}
							onInput={e =>
								onChange({ ...cfg, dns_domestic: (e.target as HTMLInputElement).value })
							}
						/>
					</FormField>

					<FormField
						label={tr('field.dns_remote')}
						error={err?.field === 'dns_remote' ? tr(err.key) : undefined}
					>
						<input
							type="text"
							class={`${INPUT_CLS} font-mono`}
							placeholder="https://1.1.1.1/dns-query"
							value={cfg.dns_remote}
							onInput={e =>
								onChange({ ...cfg, dns_remote: (e.target as HTMLInputElement).value })
							}
						/>
					</FormField>

					<FormField label={tr('field.direct_domains')} hint={tr('field.multiline_hint')}>
						<textarea
							rows={3}
							class={`${TEXTAREA_CLS} font-mono`}
							placeholder="example.com"
							value={cfg.direct_domains}
							onInput={e =>
								onChange({ ...cfg, direct_domains: (e.target as HTMLTextAreaElement).value })
							}
						/>
					</FormField>

					<FormField label={tr('field.proxy_domains')} hint={tr('field.multiline_hint')}>
						<textarea
							rows={3}
							class={`${TEXTAREA_CLS} font-mono`}
							placeholder="openai.com"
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
