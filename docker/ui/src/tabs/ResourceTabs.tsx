import { useMemo, useState } from 'preact/hooks';
import {
	BTN_DANGER_GHOST_CLS,
	BTN_PRIMARY_CLS,
	EmptyState,
	SectionCard,
	Toolbar,
} from '@sight/sdk';
import { HardDriveIcon, NetworkIcon, PlusIcon } from '../icons';
import type { DockerNetwork, DockerVolume } from '../logic';

const BUILTIN_NETWORKS = new Set(['bridge', 'host', 'none']);

interface VolumesTabProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	volumes: readonly DockerVolume[];
	isBusy: (key: string) => boolean;
	onCreate: () => void;
	onRemove: (vol: DockerVolume) => void;
}

export function VolumesTab({ tr, volumes, isBusy, onCreate, onRemove }: VolumesTabProps) {
	const [search, setSearch] = useState('');
	const visible = useMemo(() => {
		const q = search.trim().toLowerCase();
		if (!q) return volumes;
		return volumes.filter(
			v =>
				v.name.toLowerCase().includes(q) ||
				v.driver.toLowerCase().includes(q) ||
				v.mountpoint.toLowerCase().includes(q),
		);
	}, [volumes, search]);

	return (
		<SectionCard
			title={tr('tab.volumes')}
			icon={<HardDriveIcon />}
			actions={
				<button type="button" class={BTN_PRIMARY_CLS} onClick={onCreate}>
					<PlusIcon />
					{tr('volumes.create')}
				</button>
			}
			flush
		>
			{volumes.length > 0 && (
				<div class="border-b border-border-subtle px-5 py-3">
					<Toolbar
						query={search}
						onQueryChange={setSearch}
						searchPlaceholder={tr('volumes.search')}
					/>
				</div>
			)}
			{visible.length === 0 ? (
				<EmptyState message={tr('volumes.empty')} />
			) : (
				<div class="sight-table-wrap">
					<table class="sight-table">
						<thead>
							<tr>
								<th>{tr('volumes.name')}</th>
								<th>{tr('volumes.driver')}</th>
								<th>{tr('volumes.mountpoint')}</th>
								<th class="text-right">{tr('containers.actions')}</th>
							</tr>
						</thead>
						<tbody>
							{visible.map(vol => (
								<tr key={vol.name}>
									<td
										class="max-w-[15rem] truncate font-mono font-medium text-heading"
										title={vol.name}
									>
										{vol.name}
									</td>
									<td class="whitespace-nowrap">
										<span class="sight-badge">{vol.driver}</span>
									</td>
									<td class="max-w-md truncate font-mono text-xs text-muted" title={vol.mountpoint}>
										{vol.mountpoint || '—'}
									</td>
									<td class="whitespace-nowrap text-right">
										<button
											type="button"
											disabled={isBusy(`volume:${vol.name}`)}
											class={BTN_DANGER_GHOST_CLS}
											onClick={() => onRemove(vol)}
										>
											{tr('action.remove')}
										</button>
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
		</SectionCard>
	);
}

interface NetworksTabProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	networks: readonly DockerNetwork[];
	isBusy: (key: string) => boolean;
	onCreate: () => void;
	onRemove: (net: DockerNetwork) => void;
}

export function NetworksTab({ tr, networks, isBusy, onCreate, onRemove }: NetworksTabProps) {
	const [search, setSearch] = useState('');
	const visible = useMemo(() => {
		const q = search.trim().toLowerCase();
		if (!q) return networks;
		return networks.filter(
			n => n.name.toLowerCase().includes(q) || n.driver.toLowerCase().includes(q),
		);
	}, [networks, search]);

	return (
		<SectionCard
			title={tr('tab.networks')}
			icon={<NetworkIcon />}
			actions={
				<button type="button" class={BTN_PRIMARY_CLS} onClick={onCreate}>
					<PlusIcon />
					{tr('networks.create')}
				</button>
			}
			flush
		>
			{networks.length > 0 && (
				<div class="border-b border-border-subtle px-5 py-3">
					<Toolbar
						query={search}
						onQueryChange={setSearch}
						searchPlaceholder={tr('networks.search')}
					/>
				</div>
			)}
			{visible.length === 0 ? (
				<EmptyState message={tr('networks.empty')} />
			) : (
				<div class="sight-table-wrap">
					<table class="sight-table">
						<thead>
							<tr>
								<th>{tr('networks.name')}</th>
								<th>{tr('networks.driver')}</th>
								<th>{tr('networks.scope')}</th>
								<th class="text-right">{tr('networks.containers')}</th>
								<th class="text-right">{tr('containers.actions')}</th>
							</tr>
						</thead>
						<tbody>
							{visible.map(net => {
								const builtin = BUILTIN_NETWORKS.has(net.name);
								return (
									<tr key={net.id}>
										<td
											class="max-w-[14rem] truncate font-medium text-heading"
											title={net.name}
										>
											{net.name}
										</td>
										<td class="whitespace-nowrap">
											<span class="sight-badge">{net.driver}</span>
										</td>
										<td class="whitespace-nowrap text-xs text-muted">{net.scope}</td>
										<td class="whitespace-nowrap text-right tabular-nums text-xs text-muted">
											{net.containers_count}
										</td>
										<td class="whitespace-nowrap text-right">
											{!builtin && (
												<button
													type="button"
													disabled={isBusy(`network:${net.id}`)}
													class={BTN_DANGER_GHOST_CLS}
													onClick={() => onRemove(net)}
												>
													{tr('action.remove')}
												</button>
											)}
										</td>
									</tr>
								);
							})}
						</tbody>
					</table>
				</div>
			)}
		</SectionCard>
	);
}
