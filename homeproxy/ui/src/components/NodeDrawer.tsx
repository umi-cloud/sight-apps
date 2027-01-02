import { useEffect, useMemo, useState } from 'preact/hooks';
import {
	BTN_DEFAULT_CLS,
	BTN_PRIMARY_CLS,
	Drawer,
	FormField,
	INPUT_CLS,
	SecretInput,
	Switch,
	TEXTAREA_CLS,
	errorText,
	isValidPort,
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
	alpn: '',
	obfs: '',
	obfs_password: '',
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
		alpn: node.alpn ?? '',
		obfs: node.obfs ?? '',
		obfs_password: node.obfs_password ?? '',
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
	onImportLinks: (text: string) => Promise<void>;
}

export function NodeDrawer({
	tr,
	open,
	editingNode,
	busy,
	onClose,
	onSave,
	onImportLinks,
}: NodeDrawerProps) {
	const initial = useMemo(() => normalizeDraftFromNode(editingNode), [editingNode]);
	const [draft, setDraft] = useState<Omit<HomeProxyNode, 'id'>>(initial);
	const [portText, setPortText] = useState(String(initial.server_port));
	const [shareLink, setShareLink] = useState('');
	const [importError, setImportError] = useState<string | null>(null);
	const [portError, setPortError] = useState<string | null>(null);
	const [submitError, setSubmitError] = useState<string | null>(null);

	useEffect(() => {
		if (!open) return;
		const next = normalizeDraftFromNode(editingNode);
		setDraft(next);
		setPortText(String(next.server_port));
		setShareLink('');
		setImportError(null);
		setPortError(null);
		setSubmitError(null);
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
					alpn: '',
					obfs: '',
					obfs_password: '',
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
				obfs: '',
				obfs_password: '',
			};
		});
	};

	const handleFillFromLink = () => {
		const raw = shareLink.trim();
		if (!raw) return;
		const parsed = parseShareLink(raw);
		if (!parsed) {
			setImportError(tr('error.parse_link_failed'));
			return;
		}
		setImportError(null);
		setPortError(null);
		setSubmitError(null);
		setDraft({
			...EMPTY_NODE_DRAFT,
			...parsed,
			ss_method: parsed.ss_method || '2022-blake3-aes-128-gcm',
			security: parsed.security ?? (parsed.type === 'shadowsocks' ? 'none' : 'tls'),
			transport: parsed.transport ?? 'tcp',
			insecure: Boolean(parsed.insecure),
		});
		setPortText(String(parsed.server_port || 443));
		setShareLink('');
	};

	const handleImportLink = async () => {
		const raw = shareLink.trim();
		if (!raw) return;
		setImportError(null);
		setSubmitError(null);
		try {
			await onImportLinks(raw);
		} catch (err) {
			const msg = errorText(err);
			setImportError(msg);
			setSubmitError(msg);
			pushToast(msg, 'danger');
		}
	};

	const handleSubmit = async () => {
		if (!isValidPort(portText)) {
			setPortError(tr('error.invalid_port'));
			return;
		}
		const portNum = Number(portText.trim());
		setPortError(null);
		setSubmitError(null);
		try {
			await onSave(
				{
					...draft,
					label: draft.label.trim(),
					server: draft.server.trim(),
					server_port: portNum,
					sni: draft.sni.trim(),
					flow: (draft.flow ?? '').trim(),
					pbk: (draft.pbk ?? '').trim(),
					sid: (draft.sid ?? '').trim(),
					fp: (draft.fp ?? '').trim(),
					path: (draft.path ?? '').trim(),
					host: (draft.host ?? '').trim(),
					alpn: (draft.alpn ?? '').trim(),
					obfs: draft.type === 'hysteria2' ? (draft.obfs ?? '').trim() : '',
					obfs_password:
						draft.type === 'hysteria2' && draft.obfs === 'salamander'
							? (draft.obfs_password ?? '')
							: '',
				},
				editingNode?.id ?? null,
			);
		} catch (err) {
			const msg = errorText(err);
			setSubmitError(msg);
			pushToast(msg, 'danger');
		}
	};

	return (
		<Drawer
			open={open}
			size="lg"
			title={editingNode ? tr('action.edit_node') : tr('action.add_node')}
			dirty={dirty}
			error={submitError}
			onClearError={() => setSubmitError(null)}
			onClose={onClose}
			footer={({ requestClose }) => (
				<>
					<button type="button" class={BTN_DEFAULT_CLS} onClick={requestClose}>
						{tr('common.close')}
					</button>
					<button
						type="submit"
						form="hp-node-form"
						disabled={busy || draft.server.trim() === ''}
						class={BTN_PRIMARY_CLS}
					>
						{editingNode ? tr('action.save') : tr('action.add_node')}
					</button>
				</>
			)}
		>
			<div class="space-y-4">
				{!editingNode && (
					<form
						onSubmit={e => {
							e.preventDefault();
							void handleImportLink();
						}}
						class="rounded-lg border border-border-subtle bg-surface-muted p-3"
					>
						<FormField label={tr('field.share_link')} error={importError ?? undefined} asGroup>
							<div class="space-y-2">
								<textarea
									rows={2}
									class={`${TEXTAREA_CLS} font-mono`}
									placeholder={tr('field.share_link_placeholder')}
									value={shareLink}
									onInput={e => {
										setShareLink((e.target as HTMLTextAreaElement).value);
										if (importError) setImportError(null);
									}}
								/>
								<div class="flex flex-wrap justify-end gap-2">
									<button
										type="button"
										disabled={busy || shareLink.trim() === ''}
										class={BTN_DEFAULT_CLS}
										onClick={handleFillFromLink}
									>
										{tr('action.fill_form')}
									</button>
									<button
										type="submit"
										disabled={busy || shareLink.trim() === ''}
										class={BTN_DEFAULT_CLS}
									>
										{tr('action.import')}
									</button>
								</div>
							</div>
						</FormField>
					</form>
				)}

				<form
					id="hp-node-form"
					onSubmit={e => {
						e.preventDefault();
						void handleSubmit();
					}}
					class="space-y-4"
				>
					<div class="space-y-3">
						<h3 class="text-xs font-semibold text-muted">{tr('section.node_basic')}</h3>
						<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
									class={`${INPUT_CLS} font-mono`}
									placeholder="edge.example.com"
									value={draft.server}
									onInput={e => setDraft({ ...draft, server: (e.target as HTMLInputElement).value })}
								/>
							</FormField>
							<FormField label={tr('field.server_port')} error={portError ?? undefined}>
								<input
									type="text"
									inputmode="numeric"
									class={`${INPUT_CLS} font-mono tabular-nums`}
									value={portText}
									onInput={e => {
										setPortText((e.target as HTMLInputElement).value);
										if (portError) setPortError(null);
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
						</div>
					</div>

					<div class="space-y-3 border-t border-border-subtle pt-4">
						<h3 class="text-xs font-semibold text-muted">{tr('section.node_transport')}</h3>
						{draft.type === 'shadowsocks' ? (
							<FormField label={tr('field.ss_method')}>
								<select
									class={`${INPUT_CLS} font-mono`}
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
										class={`${INPUT_CLS} font-mono`}
										placeholder="example.com"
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
											class={`${INPUT_CLS} font-mono`}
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
												class={`${INPUT_CLS} font-mono`}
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
												placeholder="/ws"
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
													class={`${INPUT_CLS} font-mono`}
													placeholder="cdn.example.com"
													value={draft.host ?? ''}
													onInput={e =>
														setDraft({ ...draft, host: (e.target as HTMLInputElement).value })
													}
												/>
											</FormField>
										)}
									</>
								)}

								{draft.type === 'hysteria2' && (
									<>
										<FormField label={tr('field.obfs')}>
											<select
												class={INPUT_CLS}
												value={draft.obfs || ''}
												onChange={e =>
													setDraft({ ...draft, obfs: (e.target as HTMLSelectElement).value })
												}
											>
												<option value="">{tr('field.obfs_none')}</option>
												<option value="salamander">salamander</option>
											</select>
										</FormField>
										{draft.obfs === 'salamander' && (
											<FormField label={tr('field.obfs_password')}>
												<SecretInput
													value={draft.obfs_password ?? ''}
													mono
													onInput={obfs_password => setDraft({ ...draft, obfs_password })}
												/>
											</FormField>
										)}
									</>
								)}

								{draft.security !== 'none' && (
									<FormField label={tr('field.alpn')}>
										<input
											type="text"
											class={`${INPUT_CLS} font-mono`}
											placeholder="h2,http/1.1"
											value={draft.alpn ?? ''}
											onInput={e =>
												setDraft({ ...draft, alpn: (e.target as HTMLInputElement).value })
											}
										/>
									</FormField>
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
				</form>
			</div>
		</Drawer>
	);
}
