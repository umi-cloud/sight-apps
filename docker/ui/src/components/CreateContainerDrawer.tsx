import { useEffect, useState } from 'preact/hooks';
import {
	BTN_DANGER_GHOST_CLS,
	BTN_DEFAULT_CLS,
	BTN_DEFAULT_SM_CLS,
	BTN_PRIMARY_CLS,
	Callout,
	DirPicker,
	Disclosure,
	Drawer,
	FormField,
	INPUT_CLS,
	Switch,
	TEXTAREA_CLS,
	errorText,
	pushToast,
} from '@sight/sdk';
import {
	formatBindRows,
	formatEnvRows,
	formatPortRows,
	parseShellArgs,
	validateCreateContainerDraft,
	type BindRow,
	type CreateContainerDraft,
	type DockerNetwork,
	type EnvRow,
	type PortRow,
} from '../logic';

export const EMPTY_CREATE_DRAFT: CreateContainerDraft = {
	image: '',
	name: '',
	restart_policy: 'unless-stopped',
	network_mode: 'bridge',
	privileged: false,
	memory_mb: '',
	cpus: '',
	devices: '',
	cmd: '',
	ports: [],
	binds: [],
	env: [],
};

interface CreateContainerDrawerProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	open: boolean;
	editingName?: string | null;
	initialDraft: CreateContainerDraft;
	networks: readonly DockerNetwork[];
	busy: boolean;
	onClose: () => void;
	onSubmit: (payload: {
		image: string;
		name: string;
		restart_policy: string;
		network_mode: string;
		privileged: boolean;
		memory_mb?: number;
		cpus?: number;
		devices: string[];
		cmd: string[];
		ports: string[];
		binds: string[];
		env: string[];
	}) => Promise<void>;
}

export function CreateContainerDrawer({
	tr,
	open,
	editingName,
	initialDraft,
	networks,
	busy,
	onClose,
	onSubmit,
}: CreateContainerDrawerProps) {
	const [draft, setDraft] = useState<CreateContainerDraft>(initialDraft);
	const [fieldError, setFieldError] = useState<{
		field: 'image' | 'ports' | 'binds' | 'env' | 'memory_mb' | 'cpus' | 'devices';
		message: string;
	} | null>(null);
	const [submitError, setSubmitError] = useState<string | null>(null);
	const [pickingBindIdx, setPickingBindIdx] = useState<number | null>(null);

	useEffect(() => {
		if (!open) return;
		setDraft(initialDraft);
		setFieldError(null);
		setSubmitError(null);
		setPickingBindIdx(null);
	}, [open, initialDraft]);

	const dirty = JSON.stringify(draft) !== JSON.stringify(initialDraft);
	const isEditing = Boolean(editingName);
	const isHostNetwork = draft.network_mode.trim() === 'host';
	const hasAdvancedInitial = Boolean(
		initialDraft.cmd.trim() ||
			initialDraft.memory_mb.trim() ||
			initialDraft.cpus.trim() ||
			initialDraft.devices.trim() ||
			initialDraft.privileged,
	);

	const updatePort = (idx: number, patch: Partial<PortRow>) => {
		setDraft(prev => ({
			...prev,
			ports: prev.ports.map((row, i) => (i === idx ? { ...row, ...patch } : row)),
		}));
		if (fieldError?.field === 'ports') setFieldError(null);
	};

	const removePort = (idx: number) => {
		setDraft(prev => ({ ...prev, ports: prev.ports.filter((_, i) => i !== idx) }));
		if (fieldError?.field === 'ports') setFieldError(null);
	};

	const addPort = () => {
		setDraft(prev => ({
			...prev,
			ports: [...prev.ports, { host: '', container: '', proto: 'tcp' }],
		}));
	};

	const updateBind = (idx: number, patch: Partial<BindRow>) => {
		setDraft(prev => ({
			...prev,
			binds: prev.binds.map((row, i) => (i === idx ? { ...row, ...patch } : row)),
		}));
		if (fieldError?.field === 'binds') setFieldError(null);
	};

	const removeBind = (idx: number) => {
		setDraft(prev => ({ ...prev, binds: prev.binds.filter((_, i) => i !== idx) }));
		if (pickingBindIdx === idx) setPickingBindIdx(null);
		else if (pickingBindIdx != null && pickingBindIdx > idx) setPickingBindIdx(pickingBindIdx - 1);
		if (fieldError?.field === 'binds') setFieldError(null);
	};

	const addBind = () => {
		setDraft(prev => ({
			...prev,
			binds: [...prev.binds, { host: '', container: '', readonly: false }],
		}));
	};

	const updateEnv = (idx: number, patch: Partial<EnvRow>) => {
		setDraft(prev => ({
			...prev,
			env: prev.env.map((row, i) => (i === idx ? { ...row, ...patch } : row)),
		}));
		if (fieldError?.field === 'env') setFieldError(null);
	};

	const removeEnv = (idx: number) => {
		setDraft(prev => ({ ...prev, env: prev.env.filter((_, i) => i !== idx) }));
		if (fieldError?.field === 'env') setFieldError(null);
	};

	const addEnv = () => {
		setDraft(prev => ({ ...prev, env: [...prev.env, { key: '', value: '' }] }));
	};

	const handleSubmit = async () => {
		const err = validateCreateContainerDraft(draft);
		if (err) {
			const msg = err.invalid ? tr(err.key, { device: err.invalid }) : tr(err.key);
			setFieldError({ field: err.field, message: msg });
			return;
		}
		setFieldError(null);
		setSubmitError(null);
		const memTrim = draft.memory_mb.trim();
		const cpuTrim = draft.cpus.trim();
		try {
			await onSubmit({
				image: draft.image.trim(),
				name: draft.name.trim(),
				restart_policy: draft.restart_policy,
				network_mode: draft.network_mode.trim(),
				privileged: draft.privileged,
				memory_mb: memTrim ? Number(memTrim) : undefined,
				cpus: cpuTrim ? Number(cpuTrim) : undefined,
				devices: draft.devices
					.split('\n')
					.map(s => s.trim())
					.filter(Boolean),
				cmd: parseShellArgs(draft.cmd.trim()),
				ports: isHostNetwork ? [] : formatPortRows(draft.ports),
				binds: formatBindRows(draft.binds),
				env: formatEnvRows(draft.env),
			});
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
			title={isEditing ? tr('edit.title', { name: editingName ?? '' }) : tr('create.title')}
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
						form="docker-create-container-form"
						disabled={busy || draft.image.trim() === ''}
						class={BTN_PRIMARY_CLS}
					>
						{tr(isEditing ? 'edit.submit' : 'create.submit')}
					</button>
				</>
			)}
		>
			<form
				id="docker-create-container-form"
				onSubmit={e => {
					e.preventDefault();
					void handleSubmit();
				}}
				class="space-y-4"
			>
				{isEditing && <Callout tone="info">{tr('edit.recreate_hint')}</Callout>}

				<div class="space-y-3">
					<h3 class="text-xs font-semibold text-muted">{tr('create.section_basic')}</h3>
					<FormField
						label={tr('create.image')}
						error={fieldError?.field === 'image' ? fieldError.message : undefined}
					>
						<input
							type="text"
							class={`${INPUT_CLS} font-mono`}
							placeholder="nginx:alpine"
							value={draft.image}
							onInput={e => {
								setDraft({ ...draft, image: (e.target as HTMLInputElement).value });
								if (fieldError?.field === 'image') setFieldError(null);
							}}
						/>
					</FormField>
					<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
						<FormField label={tr('create.name')}>
							<input
								type="text"
								class={`${INPUT_CLS} font-mono`}
								placeholder="my-nginx"
								value={draft.name}
								onInput={e => setDraft({ ...draft, name: (e.target as HTMLInputElement).value })}
							/>
						</FormField>
						<FormField label={tr('create.network_mode')}>
							<select
								class={INPUT_CLS}
								value={draft.network_mode}
								onChange={e =>
									setDraft({ ...draft, network_mode: (e.target as HTMLSelectElement).value })
								}
							>
								<option value="bridge">{tr('create.network_bridge')}</option>
								<option value="host">{tr('create.network_host')}</option>
								<option value="none">{tr('create.network_none')}</option>
								{networks
									.filter(n => !['bridge', 'host', 'none'].includes(n.name))
									.map(n => (
										<option key={n.id} value={n.name}>
											{n.name} ({n.driver})
										</option>
									))}
							</select>
						</FormField>
					</div>
					<FormField label={tr('create.restart')}>
						<select
							class={INPUT_CLS}
							value={draft.restart_policy}
							onChange={e =>
								setDraft({ ...draft, restart_policy: (e.target as HTMLSelectElement).value })
							}
						>
							<option value="unless-stopped">{tr('create.restart_unless_stopped')}</option>
							<option value="always">{tr('create.restart_always')}</option>
							<option value="on-failure">{tr('create.restart_on_failure')}</option>
							<option value="no">{tr('create.restart_no')}</option>
						</select>
					</FormField>
				</div>

				<div class="space-y-4 border-t border-border-subtle pt-4">
					<h3 class="text-xs font-semibold text-muted">{tr('create.section_storage_env')}</h3>

					<FormField
						label={tr('create.ports')}
						hint={isHostNetwork ? undefined : tr('create.ports_row_hint')}
						error={fieldError?.field === 'ports' ? fieldError.message : undefined}
						asGroup
					>
						{isHostNetwork ? (
							<Callout tone="warning">{tr('create.ports_host_hint')}</Callout>
						) : (
							<div class="space-y-2">
								{draft.ports.length > 0 && (
									<div class="sight-docker-port-row sight-docker-row-head">
										<span>{tr('create.col_port_host')}</span>
										<span class="sight-docker-row-sep" />
										<span>{tr('create.col_port_container')}</span>
										<span>{tr('create.port_proto')}</span>
										<span />
									</div>
								)}
								{draft.ports.map((row, idx) => (
									<div key={idx} class="sight-docker-port-row">
										<input
											type="text"
											inputmode="numeric"
											class={`${INPUT_CLS} font-mono tabular-nums`}
											placeholder={tr('create.port_host_ph')}
											aria-label={tr('create.port_host_ph')}
											value={row.host}
											onInput={e =>
												updatePort(idx, { host: (e.target as HTMLInputElement).value })
											}
										/>
										<span class="sight-docker-row-sep text-xs text-muted">→</span>
										<input
											type="text"
											inputmode="numeric"
											class={`${INPUT_CLS} font-mono tabular-nums`}
											placeholder={tr('create.port_container_ph')}
											aria-label={tr('create.port_container_ph')}
											value={row.container}
											onInput={e =>
												updatePort(idx, { container: (e.target as HTMLInputElement).value })
											}
										/>
										<select
											class={`${INPUT_CLS} font-mono`}
											value={row.proto}
											aria-label={tr('create.port_proto')}
											onChange={e =>
												updatePort(idx, {
													proto: (e.target as HTMLSelectElement).value === 'udp' ? 'udp' : 'tcp',
												})
											}
										>
											<option value="tcp">TCP</option>
											<option value="udp">UDP</option>
										</select>
										<button
											type="button"
											class={BTN_DANGER_GHOST_CLS}
											aria-label={tr('action.remove')}
											onClick={() => removePort(idx)}
										>
											×
										</button>
									</div>
								))}
								<div>
									<button type="button" class={BTN_DEFAULT_SM_CLS} onClick={addPort}>
										+ {tr('create.add_port')}
									</button>
								</div>
							</div>
						)}
					</FormField>

					<FormField
						label={tr('create.binds')}
						hint={tr('create.binds_row_hint')}
						error={fieldError?.field === 'binds' ? fieldError.message : undefined}
						asGroup
					>
						<div class="space-y-2">
							{draft.binds.length > 0 && (
								<div class="sight-docker-bind-row sight-docker-row-head">
									<span>{tr('create.col_bind_host')}</span>
									<span />
									<span class="sight-docker-row-sep" />
									<span>{tr('create.col_bind_container')}</span>
									<span>{tr('create.bind_mode')}</span>
									<span />
								</div>
							)}
							{draft.binds.map((row, idx) => (
								<div key={idx} class="space-y-2">
									<div class="sight-docker-bind-row">
										<input
											type="text"
											class={`${INPUT_CLS} font-mono`}
											placeholder={tr('create.bind_host_ph')}
											aria-label={tr('create.bind_host_ph')}
											value={row.host}
											onInput={e => updateBind(idx, { host: (e.target as HTMLInputElement).value })}
										/>
										<button
											type="button"
											class={BTN_DEFAULT_SM_CLS}
											onClick={() => setPickingBindIdx(prev => (prev === idx ? null : idx))}
										>
											{tr('action.browse_dir')}
										</button>
										<span class="sight-docker-row-sep text-xs text-muted">→</span>
										<input
											type="text"
											class={`${INPUT_CLS} font-mono`}
											placeholder={tr('create.bind_container_ph')}
											aria-label={tr('create.bind_container_ph')}
											value={row.container}
											onInput={e =>
												updateBind(idx, { container: (e.target as HTMLInputElement).value })
											}
										/>
										<select
											class={INPUT_CLS}
											value={row.readonly ? 'ro' : 'rw'}
											aria-label={tr('create.bind_mode')}
											onChange={e =>
												updateBind(idx, {
													readonly: (e.target as HTMLSelectElement).value === 'ro',
												})
											}
										>
											<option value="rw">{tr('create.bind_rw')}</option>
											<option value="ro">{tr('create.bind_ro')}</option>
										</select>
										<button
											type="button"
											class={BTN_DANGER_GHOST_CLS}
											aria-label={tr('action.remove')}
											onClick={() => removeBind(idx)}
										>
											×
										</button>
									</div>
									{pickingBindIdx === idx && (
										<div class="rounded-lg border border-border-subtle bg-surface-muted p-3">
											<DirPicker
												value={row.host}
												onChange={path => updateBind(idx, { host: path })}
												writableOnly={!row.readonly}
												showInput={false}
												onError={msg => pushToast(msg, 'danger')}
											/>
										</div>
									)}
								</div>
							))}
							<div>
								<button type="button" class={BTN_DEFAULT_SM_CLS} onClick={addBind}>
									+ {tr('create.add_bind')}
								</button>
							</div>
						</div>
					</FormField>

					<FormField
						label={tr('create.env')}
						hint={isEditing ? tr('create.env_edit_hint') : tr('create.env_row_hint')}
						error={fieldError?.field === 'env' ? fieldError.message : undefined}
						asGroup
					>
						<div class="space-y-2">
							{draft.env.length > 0 && (
								<div class="sight-docker-env-row sight-docker-row-head">
									<span>{tr('create.col_env_key')}</span>
									<span class="sight-docker-row-sep" />
									<span>{tr('create.col_env_val')}</span>
									<span />
								</div>
							)}
							{draft.env.map((row, idx) => (
								<div key={idx} class="sight-docker-env-row">
									<input
										type="text"
										class={`${INPUT_CLS} font-mono`}
										placeholder="TZ"
										aria-label={tr('create.env_key_ph')}
										value={row.key}
										onInput={e => updateEnv(idx, { key: (e.target as HTMLInputElement).value })}
									/>
									<span class="sight-docker-row-sep text-xs text-muted">=</span>
									<input
										type="text"
										class={`${INPUT_CLS} font-mono`}
										placeholder="Asia/Shanghai"
										aria-label={tr('create.env_val_ph')}
										value={row.value}
										onInput={e => updateEnv(idx, { value: (e.target as HTMLInputElement).value })}
									/>
									<button
										type="button"
										class={BTN_DANGER_GHOST_CLS}
										aria-label={tr('action.remove')}
										onClick={() => removeEnv(idx)}
									>
										×
									</button>
								</div>
							))}
							<div>
								<button type="button" class={BTN_DEFAULT_SM_CLS} onClick={addEnv}>
									+ {tr('create.add_env')}
								</button>
							</div>
						</div>
					</FormField>
				</div>

				<div class="border-t border-border-subtle pt-4">
					<Disclosure
						key={`${open ? '1' : '0'}-${editingName ?? 'new'}-${hasAdvancedInitial ? 'adv' : 'std'}`}
						summary={tr('create.section_advanced')}
						defaultOpen={hasAdvancedInitial}
					>
						<div class="space-y-3 pt-2">
							<FormField label={tr('create.cmd')}>
								<input
									type="text"
									class={`${INPUT_CLS} font-mono`}
									placeholder='nginx -g "daemon off;"'
									value={draft.cmd}
									onInput={e => setDraft({ ...draft, cmd: (e.target as HTMLInputElement).value })}
								/>
							</FormField>
							<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
								<FormField
									label={tr('create.memory_mb')}
									hint={tr('create.memory_mb_hint')}
									error={fieldError?.field === 'memory_mb' ? fieldError.message : undefined}
								>
									<input
										type="number"
										min={4}
										step={16}
										class={`${INPUT_CLS} font-mono`}
										placeholder="256"
										value={draft.memory_mb}
										onInput={e => {
											setDraft({ ...draft, memory_mb: (e.target as HTMLInputElement).value });
											if (fieldError?.field === 'memory_mb') setFieldError(null);
										}}
									/>
								</FormField>
								<FormField
									label={tr('create.cpus')}
									hint={tr('create.cpus_hint')}
									error={fieldError?.field === 'cpus' ? fieldError.message : undefined}
								>
									<input
										type="number"
										min={0.1}
										step={0.5}
										class={`${INPUT_CLS} font-mono`}
										placeholder="1"
										value={draft.cpus}
										onInput={e => {
											setDraft({ ...draft, cpus: (e.target as HTMLInputElement).value });
											if (fieldError?.field === 'cpus') setFieldError(null);
										}}
									/>
								</FormField>
							</div>
							<FormField
								label={tr('create.devices')}
								hint={tr('create.devices_hint')}
								error={fieldError?.field === 'devices' ? fieldError.message : undefined}
							>
								<textarea
									rows={2}
									class={`${TEXTAREA_CLS} font-mono`}
									placeholder="/dev/net/tun"
									value={draft.devices}
									onInput={e => {
										setDraft({ ...draft, devices: (e.target as HTMLTextAreaElement).value });
										if (fieldError?.field === 'devices') setFieldError(null);
									}}
								/>
							</FormField>
							<Switch
								checked={draft.privileged}
								onChange={privileged => setDraft({ ...draft, privileged })}
								label={tr('create.privileged')}
							/>
						</div>
					</Disclosure>
				</div>
			</form>
		</Drawer>
	);
}
