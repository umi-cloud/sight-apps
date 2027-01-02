import {
	BTN_DEFAULT_SM_CLS,
	BTN_PRIMARY_CLS,
	Disclosure,
	FormField,
	INPUT_CLS,
	SectionCard,
	SettingRow,
	StickySaveBar,
	Switch,
	TEXTAREA_CLS,
	ToggleGroup,
} from '@sight/sdk';
import { RouteIcon } from '../icons';
import {
	validateRoutingConfig,
	type HomeProxyConfig,
	type Ipv6DnsMode,
	type OutboundMode,
	type ProxyMode,
	type RoutingMode,
} from '../logic';

const DOMESTIC_DNS_PRESETS = [
	{ key: 'dns.preset_ali', value: 'https://223.5.5.5/dns-query' },
	{ key: 'dns.preset_tencent', value: 'https://1.12.12.12/dns-query' },
] as const;

const REMOTE_DNS_PRESETS = [
	{ key: 'dns.preset_cloudflare', value: 'https://1.1.1.1/dns-query' },
	{ key: 'dns.preset_google', value: 'https://8.8.8.8/dns-query' },
] as const;

function countCustomEntries(raw?: string): number {
	if (!raw) return 0;
	return raw
		.split(/[,\n\r]+/)
		.map(s => s.trim())
		.filter(Boolean).length;
}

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
	const customCount =
		countCustomEntries(cfg.direct_domains) +
		countCustomEntries(cfg.proxy_domains) +
		countCustomEntries(cfg.direct_ips) +
		countCustomEntries(cfg.proxy_ips);
	const hasCustomError = err?.field === 'direct_ips' || err?.field === 'proxy_ips';
	const saveLabel = tr(running ? 'action.apply' : 'action.save');

	return (
		<div class="space-y-4">
			<SectionCard
				title={tr('section.routing')}
				icon={<RouteIcon />}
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

						<SettingRow label={tr('field.ipv6_dns_mode')} description={tr('field.ipv6_dns_mode_desc')}>
							<ToggleGroup<Ipv6DnsMode>
								value={cfg.ipv6_dns_mode ?? 'proxy_ipv4_only'}
								onChange={ipv6_dns_mode => onChange({ ...cfg, ipv6_dns_mode })}
								items={[
									{ id: 'proxy_ipv4_only', label: tr('ipv6.proxy_ipv4_only') },
									{ id: 'ipv4_only', label: tr('ipv6.ipv4_only') },
									{ id: 'dual_stack', label: tr('ipv6.dual_stack') },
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

						<SettingRow label={tr('field.allow_lan')} description={tr('field.allow_lan_desc')}>
							<Switch
								checked={Boolean(cfg.allow_lan)}
								onChange={checked => onChange({ ...cfg, allow_lan: checked })}
								ariaLabel={tr('field.allow_lan')}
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
							asGroup
						>
							<div class="space-y-1.5">
								<input
									type="text"
									class={`${INPUT_CLS} font-mono`}
									placeholder="https://223.5.5.5/dns-query"
									value={cfg.dns_domestic}
									onInput={e =>
										onChange({ ...cfg, dns_domestic: (e.target as HTMLInputElement).value })
									}
								/>
								<div class="flex flex-wrap gap-1.5">
									{DOMESTIC_DNS_PRESETS.map(preset => {
										const active = cfg.dns_domestic.trim() === preset.value;
										return (
											<button
												key={preset.value}
												type="button"
												disabled={active}
												class={BTN_DEFAULT_SM_CLS}
												onClick={() => onChange({ ...cfg, dns_domestic: preset.value })}
											>
												{tr(preset.key)}
											</button>
										);
									})}
								</div>
							</div>
						</FormField>

						<FormField
							label={tr('field.dns_remote')}
							error={err?.field === 'dns_remote' ? tr(err.key) : undefined}
							asGroup
						>
							<div class="space-y-1.5">
								<input
									type="text"
									class={`${INPUT_CLS} font-mono`}
									placeholder="https://1.1.1.1/dns-query"
									value={cfg.dns_remote}
									onInput={e =>
										onChange({ ...cfg, dns_remote: (e.target as HTMLInputElement).value })
									}
								/>
								<div class="flex flex-wrap gap-1.5">
									{REMOTE_DNS_PRESETS.map(preset => {
										const active = cfg.dns_remote.trim() === preset.value;
										return (
											<button
												key={preset.value}
												type="button"
												disabled={active}
												class={BTN_DEFAULT_SM_CLS}
												onClick={() => onChange({ ...cfg, dns_remote: preset.value })}
											>
												{tr(preset.key)}
											</button>
										);
									})}
								</div>
							</div>
						</FormField>
					</div>

					<div class="border-t border-border-subtle pt-4">
						<Disclosure
							summary={
								customCount > 0
									? tr('routing.custom_rules_count', { count: customCount })
									: tr('routing.custom_rules')
							}
							defaultOpen={customCount > 0 || hasCustomError}
						>
							<div class="grid grid-cols-1 gap-4 pt-3 sm:grid-cols-2">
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

								<FormField
									label={tr('field.direct_ips')}
									hint={tr('field.ip_multiline_hint')}
									error={
										err?.field === 'direct_ips'
											? tr(err.key, { ip: err.invalid ?? '' })
											: undefined
									}
								>
									<textarea
										rows={3}
										class={`${TEXTAREA_CLS} font-mono`}
										placeholder={'223.5.5.5\n114.114.114.0/24'}
										value={cfg.direct_ips ?? ''}
										onInput={e =>
											onChange({ ...cfg, direct_ips: (e.target as HTMLTextAreaElement).value })
										}
									/>
								</FormField>

								<FormField
									label={tr('field.proxy_ips')}
									hint={tr('field.ip_multiline_hint')}
									error={
										err?.field === 'proxy_ips'
											? tr(err.key, { ip: err.invalid ?? '' })
											: undefined
									}
								>
									<textarea
										rows={3}
										class={`${TEXTAREA_CLS} font-mono`}
										placeholder={'1.1.1.1\n149.154.160.0/20'}
										value={cfg.proxy_ips ?? ''}
										onInput={e =>
											onChange({ ...cfg, proxy_ips: (e.target as HTMLTextAreaElement).value })
										}
									/>
								</FormField>
							</div>
						</Disclosure>
					</div>
				</div>
			</SectionCard>

			<StickySaveBar
				dirty={dirty}
				busy={busy}
				disabled={err != null}
				message={tr('status.unsaved')}
				onDiscard={onDiscard}
				discardLabel={tr('action.discard')}
				onSave={onApply}
				saveLabel={saveLabel}
			/>
		</div>
	);
}
