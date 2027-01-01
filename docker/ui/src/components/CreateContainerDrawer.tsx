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
	errorText,
	pushToast,
} from '@sight/sdk';
import {
	isValidImageInput,
	parseShellArgs,
	type CreateContainerDraft,
	type DockerNetwork,
} from '../logic';

export const EMPTY_CREATE_DRAFT: CreateContainerDraft = {
	image: '',
	name: '',
	restart_policy: 'unless-stopped',
	network_mode: 'bridge',
	privileged: false,
	cmd: '',
	ports: '',
	binds: '',
	env: '',
};

interface CreateContainerDrawerProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	open: boolean;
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
		cmd: string[];
		ports: string[];
		binds: string[];
		env: string[];
	}) => Promise<void>;
}

export function CreateContainerDrawer({
	tr,
	open,
	initialDraft,
	networks,
	busy,
	onClose,
	onSubmit,
}: CreateContainerDrawerProps) {
	const [draft, setDraft] = useState<CreateContainerDraft>(initialDraft);
	const [localError, setLocalError] = useState<string | null>(null);

	useEffect(() => {
		if (!open) return;
		setDraft(initialDraft);
		setLocalError(null);
	}, [open, initialDraft]);

	const dirty = JSON.stringify(draft) !== JSON.stringify(initialDraft);

	const handleSubmit = async () => {
		const image = draft.image.trim();
		if (!isValidImageInput(image)) {
			const msg = tr('images.pull_invalid');
			setLocalError(msg);
			pushToast(msg, 'danger');
			return;
		}
		setLocalError(null);
		try {
			await onSubmit({
				image,
				name: draft.name.trim(),
				restart_policy: draft.restart_policy,
				network_mode: draft.network_mode.trim(),
				privileged: draft.privileged,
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
			const msg = errorText(err);
			setLocalError(msg);
			pushToast(msg, 'danger');
		}
	};

	return (
		<Drawer
			open={open}
			title={tr('create.title')}
			dirty={dirty}
			onClose={onClose}
			footer={
				<div class="flex justify-end gap-2">
					<button type="button" class={BTN_DEFAULT_CLS} onClick={onClose}>
						{tr('common.close')}
					</button>
					<button
						type="button"
						disabled={busy || draft.image.trim() === ''}
						class={BTN_PRIMARY_CLS}
						onClick={() => void handleSubmit()}
					>
						{tr('create.submit')}
					</button>
				</div>
			}
		>
			<div class="space-y-3">
				{localError && <Callout tone="danger">{localError}</Callout>}
				<FormField label={tr('create.image')}>
					<input
						type="text"
						class={INPUT_CLS}
						value={draft.image}
						onInput={e => {
							setDraft({ ...draft, image: (e.target as HTMLInputElement).value });
							setLocalError(null);
						}}
					/>
				</FormField>
				<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
					<FormField label={tr('create.name')}>
						<input
							type="text"
							class={INPUT_CLS}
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
						value={draft.cmd}
						onInput={e => setDraft({ ...draft, cmd: (e.target as HTMLInputElement).value })}
					/>
				</FormField>
				<FormField label={tr('create.ports')}>
					<textarea
						rows={2}
						class={TEXTAREA_CLS}
						value={draft.ports}
						onInput={e => setDraft({ ...draft, ports: (e.target as HTMLTextAreaElement).value })}
					/>
				</FormField>
				<FormField label={tr('create.binds')}>
					<textarea
						rows={2}
						class={TEXTAREA_CLS}
						value={draft.binds}
						onInput={e => setDraft({ ...draft, binds: (e.target as HTMLTextAreaElement).value })}
					/>
				</FormField>
				<FormField label={tr('create.env')}>
					<textarea
						rows={3}
						class={TEXTAREA_CLS}
						value={draft.env}
						onInput={e => setDraft({ ...draft, env: (e.target as HTMLTextAreaElement).value })}
					/>
				</FormField>
				<Switch
					checked={draft.privileged}
					onChange={privileged => setDraft({ ...draft, privileged })}
					label={tr('create.privileged')}
				/>
			</div>
		</Drawer>
	);
}
