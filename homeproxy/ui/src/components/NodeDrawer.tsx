import { useEffect, useMemo, useState } from 'preact/hooks';
import {
	BTN_DEFAULT_CLS,
	BTN_PRIMARY_CLS,
	Callout,
	Drawer,
	FormField,
	INPUT_CLS,
	SecretInput,
	Switch,
	pushToast,
} from '@sight/sdk';
import {
	parseShareLink,
	usesPasswordAuth,
	type HomeProxyNode,
	type NodeSecurity,
	type NodeTransport,
	type OutboundType,
} from '../logic';

export const EMPTY_NODE_DRAFT: Omit<HomeProxyNode, 'id'> = {
	label: '',
	type: 'vless',
	server: '',
	server_port: 443,
	secret: '',
	ss_method: '2022-blake3-aes-128-gcm',
	sni: '',
	security: 'tls',
	flow: '',
	pbk: '',
	sid: '',
	fp: '',
	transport: 'tcp',
	path: '',
	host: '',
	insecure: false,
};

function normalizeDraftFromNode(node: HomeProxyNode | null): Omit<HomeProxyNode, 'id'> {
	if (!node) return EMPTY_NODE_DRAFT;
	return {
		label: node.label,
		type: node.type,
		server: node.server,
		server_port: node.server_port,
		secret: node.secret,
		ss_method: node.ss_method || '2022-blake3-aes-128-gcm',
		sni: node.sni || '',
		security: node.security ?? (node.type === 'shadowsocks' ? 'none' : 'tls'),
		flow: node.flow ?? '',
		pbk: node.pbk ?? '',
		sid: node.sid ?? '',
		fp: node.fp ?? '',
		transport: node.transport ?? 'tcp',
		path: node.path ?? '',
		host: node.host ?? '',
		insecure: Boolean(node.insecure),
	};
}

interface NodeDrawerProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	open: boolean;
	editingNode: HomeProxyNode | null;
	busy: boolean;
	onClose: () => void;
	onSave: (draft: Omit<HomeProxyNode, 'id'>, editingId: string | null) => Promise<void>;
}

export function NodeDrawer({
	tr,
	open,
	editingNode,
	busy,
	onClose,
	onSave,
}: NodeDrawerProps) {
	const initial = useMemo(() => normalizeDraftFromNode(editingNode), [editingNode]);
	const [draft, setDraft] = useState<Omit<HomeProxyNode, 'id'>>(initial);
	const [portText, setPortText] = useState(String(initial.server_port));
	const [shareLink, setShareLink] = useState('');
	const [localError, setLocalError] = useState<string | null>(null);

	useEffect(() => {
		if (!open) return;
		const next = normalizeDraftFromNode(editingNode);
		setDraft(next);
		setPortText(String(next.server_port));
		setShareLink('');
		setLocalError(null);
	}, [open, editingNode]);

	const dirty = useMemo(() => {
		if (shareLink.trim() !== '') return true;
		if (portText !== String(initial.server_port)) return true;
		return JSON.stringify(draft) !== JSON.stringify(initial);
	}, [draft, initial, portText, shareLink]);

	const switchProtocol = (nextType: OutboundType) => {
		setDraft(prev => {
			if (nextType === 'shadowsocks') {
				return {
					...prev,
					type: nextType,
					security: 'none',
					transport: 'tcp',
					flow: '',
					pbk: '',
					sid: '',
					fp: '',
					path: '',
					host: '',
					sni: '',
					insecure: false,
				};
			}
			if (nextType === 'hysteria2') {
				return {
					...prev,
					type: nextType,
					security: 'tls',
					transport: 'tcp',
					flow: '',
					pbk: '',
					sid: '',
					fp: '',
					path: '',
					host: '',
				};
			}
			const nextSec: NodeSecurity =
				nextType !== 'vless' && prev.security === 'reality'
					? 'tls'
					: prev.security || (nextType === 'vmess' ? 'none' : 'tls');
			return {
				...prev,
				type: nextType,
				security: nextSec,
				flow: nextType === 'vless' ? prev.flow : '',
				pbk: nextType === 'vless' && nextSec === 'reality' ? prev.pbk : '',
				sid: nextType === 'vless' && nextSec === 'reality' ? prev.sid : '',
			};
		});
	};

	const handleImportLink = async () => {
		const parsed = parseShareLink(shareLink);
		if (!parsed) {
			const msg = tr('error.invalid_link');
			setLocalError(msg);
			pushToast(msg, 'danger');
			return;
		}
		setLocalError(null);
		await onSave(parsed, null);
	};

	const handleSubmit = async () => {
		const portNum = Number(portText.trim());
		if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
			const msg = tr('error.invalid_port');
			setLocalError(msg);
			return;
		}
		setLocalError(null);
		await onSave({ ...draft, server_port: portNum }, editingNode?.id ?? null);
	};

	return (
		<Drawer
			open={open}
			title={editingNode ? tr('action.edit_node') : tr('action.add_node')}
			dirty={dirty}
			onClose={onClose}
			footer={
				<div class="flex justify-end gap-2">
					<button type="button" class={BTN_DEFAULT_CLS} onClick={onClose}>
						{tr('common.close')}
					</button>
					<button
						type="button"
						disabled={busy || draft.server.trim() === ''}
						class={BTN_PRIMARY_CLS}
						onClick={() => void handleSubmit()}
					>
						{editingNode ? tr('action.save') : tr('action.add_node')}
					</button>
				</div>
			}
		>
			<div class="space-y-4">
				{localError && <Callout tone="danger">{localError}</Callout>}

				{!editingNode && (
					<div class="flex items-end gap-2">
						<div class="flex-1">
							<FormField label={tr('field.share_link')}>
								<input
									type="text"
									class={INPUT_CLS}
									value={shareLink}
									onInput={e => {
										setShareLink((e.target as HTMLInputElement).value);
										setLocalError(null);
									}}
								/>
							</FormField>
						</div>
						<button
							type="button"
							disabled={busy || shareLink.trim() === ''}
							class={BTN_DEFAULT_CLS}
							onClick={() => void handleImportLink()}
						>
							{tr('action.import')}
						</button>
					</div>
				)}

				<div
					class={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${
						editingNode ? '' : 'border-t border-border-subtle pt-4'
					}`}
				>
					<FormField label={tr('field.node_label')}>
						<input
							type="text"
							class={INPUT_CLS}
							value={draft.label}
							onInput={e => setDraft({ ...draft, label: (e.target as HTMLInputElement).value })}
						/>
					</FormField>
					<FormField label={tr('field.outbound_type')}>
						<select
							class={INPUT_CLS}
							value={draft.type}
							onChange={e => switchProtocol((e.target as HTMLSelectElement).value as OutboundType)}
						>
							<option value="vless">VLESS</option>
							<option value="vmess">VMess</option>
							<option value="trojan">Trojan</option>
							<option value="shadowsocks">Shadowsocks</option>
							<option value="hysteria2">Hysteria2</option>
						</select>
					</FormField>
					<FormField label={tr('field.server')}>
						<input
							type="text"
							class={INPUT_CLS}
							value={draft.server}
							onInput={e => setDraft({ ...draft, server: (e.target as HTMLInputElement).value })}
						/>
					</FormField>
					<FormField label={tr('field.server_port')}>
						<input
							type="text"
							inputmode="numeric"
							class={`${INPUT_CLS} tabular-nums`}
							value={portText}
							onInput={e => {
								setPortText((e.target as HTMLInputElement).value);
								setLocalError(null);
							}}
						/>
					</FormField>
					<div class="sm:col-span-2">
						<FormField
							label={usesPasswordAuth(draft.type) ? tr('field.password') : tr('field.uuid')}
						>
							<SecretInput
								value={draft.secret}
								mono
								onInput={secret => setDraft({ ...draft, secret })}
							/>
						</FormField>
					</div>
					<div class="sm:col-span-2">
						{draft.type === 'shadowsocks' ? (
							<FormField label={tr('field.ss_method')}>
								<select
									class={INPUT_CLS}
									value={draft.ss_method}
									onChange={e =>
										setDraft({ ...draft, ss_method: (e.target as HTMLSelectElement).value })
									}
								>
									<option value="2022-blake3-aes-128-gcm">2022-blake3-aes-128-gcm</option>
									<option value="2022-blake3-aes-256-gcm">2022-blake3-aes-256-gcm</option>
									<option value="aes-256-gcm">aes-256-gcm</option>
									<option value="chacha20-ietf-poly1305">chacha20-ietf-poly1305</option>
								</select>
							</FormField>
						) : (
							<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
								<FormField label={tr('field.sni')}>
									<input
										type="text"
										class={INPUT_CLS}
										value={draft.sni}
										onInput={e =>
											setDraft({ ...draft, sni: (e.target as HTMLInputElement).value })
										}
									/>
								</FormField>
								<FormField label={tr('field.security')}>
									<select
										class={INPUT_CLS}
										value={draft.security || 'tls'}
										onChange={e =>
											setDraft({
												...draft,
												security: (e.target as HTMLSelectElement).value as NodeSecurity,
											})
										}
									>
										<option value="tls">TLS</option>
										{draft.type === 'vless' && <option value="reality">Reality</option>}
										{draft.type !== 'hysteria2' && (
											<option value="none">{tr('field.security_none')}</option>
										)}
									</select>
								</FormField>

								{draft.type !== 'hysteria2' && (
									<FormField label={tr('field.transport')}>
										<select
											class={INPUT_CLS}
											value={draft.transport || 'tcp'}
											onChange={e =>
												setDraft({
													...draft,
													transport: (e.target as HTMLSelectElement).value as NodeTransport,
												})
											}
										>
											<option value="tcp">TCP</option>
											<option value="ws">WebSocket</option>
											<option value="grpc">gRPC</option>
											<option value="httpupgrade">HTTPUpgrade</option>
										</select>
									</FormField>
								)}

								{draft.type === 'vless' && (
									<FormField label={tr('field.flow')}>
										<input
											type="text"
											class={INPUT_CLS}
											value={draft.flow ?? ''}
											placeholder="xtls-rprx-vision"
											onInput={e =>
												setDraft({ ...draft, flow: (e.target as HTMLInputElement).value })
											}
										/>
									</FormField>
								)}

								{draft.type === 'vless' && draft.security === 'reality' && (
									<>
										<div class="sm:col-span-2">
											<FormField label={tr('field.pbk')}>
												<input
													type="text"
													class={`${INPUT_CLS} font-mono`}
													value={draft.pbk ?? ''}
													onInput={e =>
														setDraft({ ...draft, pbk: (e.target as HTMLInputElement).value })
													}
												/>
											</FormField>
										</div>
										<FormField label={tr('field.sid')}>
											<input
												type="text"
												class={`${INPUT_CLS} font-mono`}
												value={draft.sid ?? ''}
												onInput={e =>
													setDraft({ ...draft, sid: (e.target as HTMLInputElement).value })
												}
											/>
										</FormField>
										<FormField label={tr('field.fp')}>
											<input
												type="text"
												class={INPUT_CLS}
												value={draft.fp ?? ''}
												placeholder="chrome"
												onInput={e =>
													setDraft({ ...draft, fp: (e.target as HTMLInputElement).value })
												}
											/>
										</FormField>
									</>
								)}

								{draft.type !== 'hysteria2' && draft.transport && draft.transport !== 'tcp' && (
									<>
										<FormField label={tr('field.transport_path')}>
											<input
												type="text"
												class={`${INPUT_CLS} font-mono`}
												value={draft.path ?? ''}
												onInput={e =>
													setDraft({ ...draft, path: (e.target as HTMLInputElement).value })
												}
											/>
										</FormField>
										{draft.transport !== 'grpc' && (
											<FormField label={tr('field.transport_host')}>
												<input
													type="text"
													class={INPUT_CLS}
													value={draft.host ?? ''}
													onInput={e =>
														setDraft({ ...draft, host: (e.target as HTMLInputElement).value })
													}
												/>
											</FormField>
										)}
									</>
								)}

								{draft.security !== 'none' && draft.security !== 'reality' && (
									<div class="sm:col-span-2">
										<Switch
											checked={Boolean(draft.insecure)}
											onChange={insecure => setDraft({ ...draft, insecure })}
											label={tr('field.insecure')}
										/>
									</div>
								)}
							</div>
						)}
					</div>
				</div>
			</div>
		</Drawer>
	);
}
