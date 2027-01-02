import { useEffect, useState } from 'preact/hooks';
import {
	BTN_DEFAULT_CLS,
	BTN_PRIMARY_CLS,
	Callout,
	Drawer,
	FormField,
	INPUT_CLS,
	Switch,
	TEXTAREA_CLS,
	pushToast,
} from '@sight/sdk';
import { formatAppError } from '../../../../shared/ui/AppErrorBanner';
import {
	parseShellArgs,
	validateCreateContainerDraft,
	type CreateContainerDraft,
	type DockerNetwork,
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
	ports: '',
	binds: '',
	env: '',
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
		field: 'image' | 'memory_mb' | 'cpus' | 'devices';
		message: string;
	} | null>(null);
	const [submitError, setSubmitError] = useState<string | null>(null);

	useEffect(() => {
		if (!open) return;
		setDraft(initialDraft);
		setFieldError(null);
		setSubmitError(null);
	}, [open, initialDraft]);

	const dirty = JSON.stringify(draft) !== JSON.stringify(initialDraft);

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
				ports: draft.ports
					.split('\n')
					.map(s => s.trim())
					.filter(Boolean),
				binds: draft.binds
					.split('\n')
					.map(s => s.trim())
					.filter(Boolean),
				env: draft.env
					.split('\n')
					.map(s => s.trim())
					.filter(Boolean),
			});
		} catch (err) {
			const msg = formatAppError(err);
			setSubmitError(msg);
			pushToast(msg, 'danger');
		}
	};

	const isEditing = Boolean(editingName);

	return (
		<Drawer
			open={open}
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
						<FormField label={tr('create.restart')}>
							<select
								class={INPUT_CLS}
								value={draft.restart_policy}
								onChange={e =>
									setDraft({ ...draft, restart_policy: (e.target as HTMLSelectElement).value })
								}
							>
								<option value="unless-stopped">unless-stopped</option>
								<option value="always">always</option>
								<option value="on-failure">on-failure</option>
								<option value="no">no</option>
							</select>
						</FormField>
					</div>
				</div>

				<div class="space-y-3 border-t border-border-subtle pt-4">
					<h3 class="text-xs font-semibold text-muted">{tr('create.section_runtime')}</h3>
					<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
						<FormField label={tr('create.network_mode')}>
							<select
								class={INPUT_CLS}
								value={draft.network_mode}
								onChange={e =>
									setDraft({ ...draft, network_mode: (e.target as HTMLSelectElement).value })
								}
							>
								<option value="bridge">bridge</option>
								<option value="host">host</option>
								<option value="none">none</option>
								{networks
									.filter(n => !['bridge', 'host', 'none'].includes(n.name))
									.map(n => (
										<option key={n.id} value={n.name}>
											{n.name} ({n.driver})
										</option>
									))}
							</select>
						</FormField>
						<FormField label={tr('create.cmd')}>
							<input
								type="text"
								class={`${INPUT_CLS} font-mono`}
								placeholder='nginx -g "daemon off;"'
								value={draft.cmd}
								onInput={e => setDraft({ ...draft, cmd: (e.target as HTMLInputElement).value })}
							/>
						</FormField>
					</div>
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
					<Switch
						checked={draft.privileged}
						onChange={privileged => setDraft({ ...draft, privileged })}
						label={tr('create.privileged')}
					/>
				</div>

				<div class="space-y-3 border-t border-border-subtle pt-4">
					<h3 class="text-xs font-semibold text-muted">{tr('create.section_storage_env')}</h3>
					<FormField
						label={tr('create.ports')}
						hint={
							draft.network_mode === 'host'
								? tr('create.ports_host_hint')
								: tr('create.multiline_hint')
						}
					>
						<textarea
							rows={2}
							class={`${TEXTAREA_CLS} font-mono`}
							placeholder={'8080:80/tcp\n8443:443/tcp'}
							value={draft.ports}
							onInput={e => setDraft({ ...draft, ports: (e.target as HTMLTextAreaElement).value })}
						/>
					</FormField>
					<FormField label={tr('create.binds')} hint={tr('create.multiline_hint')}>
						<textarea
							rows={2}
							class={`${TEXTAREA_CLS} font-mono`}
							placeholder="/mnt/data:/data"
							value={draft.binds}
							onInput={e => setDraft({ ...draft, binds: (e.target as HTMLTextAreaElement).value })}
						/>
					</FormField>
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
					<FormField label={tr('create.env')} hint={tr('create.multiline_hint')}>
						<textarea
							rows={3}
							class={`${TEXTAREA_CLS} font-mono`}
							placeholder={'TZ=Asia/Shanghai\nNODE_ENV=production'}
							value={draft.env}
							onInput={e => setDraft({ ...draft, env: (e.target as HTMLTextAreaElement).value })}
						/>
					</FormField>
				</div>
			</form>
		</Drawer>
	);
}
