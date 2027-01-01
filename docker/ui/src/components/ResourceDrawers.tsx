import { useEffect, useState } from 'preact/hooks';
import { BTN_DEFAULT_CLS, BTN_PRIMARY_CLS, Drawer, FormField, INPUT_CLS } from '@sight/sdk';
import { validateNetworkDraft } from '../logic';

interface CreateNetworkDrawerProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	open: boolean;
	busy: boolean;
	onClose: () => void;
	onSubmit: (payload: {
		name: string;
		driver: string;
		subnet: string;
		gateway: string;
	}) => Promise<boolean>;
}

export function CreateNetworkDrawer({
	tr,
	open,
	busy,
	onClose,
	onSubmit,
}: CreateNetworkDrawerProps) {
	const [name, setName] = useState('');
	const [driver, setDriver] = useState('bridge');
	const [subnet, setSubnet] = useState('');
	const [gateway, setGateway] = useState('');

	useEffect(() => {
		if (!open) return;
		setName('');
		setDriver('bridge');
		setSubnet('');
		setGateway('');
	}, [open]);

	const netErr = validateNetworkDraft(subnet, gateway);

	const handleSubmit = async () => {
		if (name.trim() === '' || netErr != null) return;
		const ok = await onSubmit({ name, driver, subnet, gateway });
		if (ok) onClose();
	};

	return (
		<Drawer
			open={open}
			title={tr('networks.create')}
			dirty={Boolean(name.trim() || subnet.trim() || gateway.trim())}
			onClose={onClose}
			footer={
				<div class="flex justify-end gap-2">
					<button type="button" class={BTN_DEFAULT_CLS} onClick={onClose}>
						{tr('common.close')}
					</button>
					<button
						type="submit"
						form="docker-create-network-form"
						disabled={busy || name.trim() === '' || netErr != null}
						class={BTN_PRIMARY_CLS}
					>
						{tr('networks.create')}
					</button>
				</div>
			}
		>
			<form
				id="docker-create-network-form"
				onSubmit={e => {
					e.preventDefault();
					void handleSubmit();
				}}
				class="space-y-3"
			>
				<FormField label={tr('networks.name')}>
					<input
						type="text"
						class={`${INPUT_CLS} font-mono`}
						placeholder="app-net"
						value={name}
						onInput={e => setName((e.target as HTMLInputElement).value)}
					/>
				</FormField>
				<FormField label={tr('networks.driver')}>
					<select
						class={INPUT_CLS}
						value={driver}
						onChange={e => setDriver((e.target as HTMLSelectElement).value)}
					>
						<option value="bridge">bridge</option>
						<option value="macvlan">macvlan</option>
						<option value="ipvlan">ipvlan</option>
					</select>
				</FormField>
				<FormField
					label={tr('networks.subnet')}
					error={netErr?.field === 'subnet' ? tr(netErr.key) : undefined}
				>
					<input
						type="text"
						class={`${INPUT_CLS} font-mono`}
						value={subnet}
						placeholder="172.28.0.0/16"
						onInput={e => setSubnet((e.target as HTMLInputElement).value)}
					/>
				</FormField>
				<FormField
					label={tr('networks.gateway')}
					error={netErr?.field === 'gateway' ? tr(netErr.key) : undefined}
				>
					<input
						type="text"
						class={`${INPUT_CLS} font-mono`}
						value={gateway}
						placeholder="172.28.0.1"
						onInput={e => setGateway((e.target as HTMLInputElement).value)}
					/>
				</FormField>
			</form>
		</Drawer>
	);
}

interface CreateVolumeDrawerProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	open: boolean;
	busy: boolean;
	onClose: () => void;
	onSubmit: (payload: { name: string; driver: string }) => Promise<boolean>;
}

export function CreateVolumeDrawer({
	tr,
	open,
	busy,
	onClose,
	onSubmit,
}: CreateVolumeDrawerProps) {
	const [name, setName] = useState('');
	const [driver, setDriver] = useState('local');

	useEffect(() => {
		if (!open) return;
		setName('');
		setDriver('local');
	}, [open]);

	const handleSubmit = async () => {
		if (name.trim() === '') return;
		const ok = await onSubmit({ name, driver });
		if (ok) onClose();
	};

	return (
		<Drawer
			open={open}
			title={tr('volumes.create')}
			dirty={Boolean(name.trim())}
			onClose={onClose}
			footer={
				<div class="flex justify-end gap-2">
					<button type="button" class={BTN_DEFAULT_CLS} onClick={onClose}>
						{tr('common.close')}
					</button>
					<button
						type="submit"
						form="docker-create-volume-form"
						disabled={busy || name.trim() === ''}
						class={BTN_PRIMARY_CLS}
					>
						{tr('volumes.create')}
					</button>
				</div>
			}
		>
			<form
				id="docker-create-volume-form"
				onSubmit={e => {
					e.preventDefault();
					void handleSubmit();
				}}
				class="space-y-3"
			>
				<FormField label={tr('volumes.name')}>
					<input
						type="text"
						class={`${INPUT_CLS} font-mono`}
						placeholder="app-data"
						value={name}
						onInput={e => setName((e.target as HTMLInputElement).value)}
					/>
				</FormField>
				<FormField label={tr('volumes.driver')}>
					<input
						type="text"
						class={`${INPUT_CLS} font-mono`}
						placeholder="local"
						value={driver}
						onInput={e => setDriver((e.target as HTMLInputElement).value)}
					/>
				</FormField>
			</form>
		</Drawer>
	);
}
