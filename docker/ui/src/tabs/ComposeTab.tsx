import {
	BTN_DANGER_GHOST_CLS,
	BTN_DEFAULT_CLS,
	BTN_DEFAULT_SM_CLS,
	BTN_PRIMARY_CLS,
	BTN_PRIMARY_SM_CLS,
	Badge,
	Callout,
	EmptyState,
	FormField,
	INPUT_CLS,
	SectionCard,
	StreamTaskPanel,
	TEXTAREA_CLS,
	type StreamTaskStatus,
} from '@sight/sdk';
import { StackIcon } from '../icons';
import {
	isValidComposeProject,
	type ContainerAction,
	type DockerComposeFile,
	type DockerComposeStack,
} from '../logic';

const COMPOSE_TEMPLATES = [
	{
		key: 'compose.tpl_nginx',
		project: 'nginx-web',
		content: [
			'services:',
			'  web:',
			'    image: nginx:alpine',
			'    restart: unless-stopped',
			'    ports:',
			'      - "8080:80"',
			'    volumes:',
			'      - ./html:/usr/share/nginx/html:ro',
		].join('\n'),
	},
	{
		key: 'compose.tpl_openlist',
		project: 'openlist',
		content: [
			'services:',
			'  openlist:',
			'    image: openlistteam/openlist:latest',
			'    restart: unless-stopped',
			'    ports:',
			'      - "5244:5244"',
			'    environment:',
			'      - TZ=Asia/Shanghai',
			'    volumes:',
			'      - ./data:/opt/openlist/data',
		].join('\n'),
	},
	{
		key: 'compose.tpl_qbittorrent',
		project: 'qbittorrent',
		content: [
			'services:',
			'  qbittorrent:',
			'    image: lscr.io/linuxserver/qbittorrent:latest',
			'    restart: unless-stopped',
			'    ports:',
			'      - "8081:8080"',
			'      - "6881:6881"',
			'      - "6881:6881/udp"',
			'    environment:',
			'      - PUID=0',
			'      - PGID=0',
			'      - TZ=Asia/Shanghai',
			'      - WEBUI_PORT=8080',
			'    volumes:',
			'      - ./config:/config',
			'      - /mnt/downloads:/downloads',
		].join('\n'),
	},
] as const;

interface ComposeTabProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	daemonRunning: boolean;
	composeAvailable: boolean;
	stacks: readonly DockerComposeStack[];
	files: readonly DockerComposeFile[];
	composeName: string;
	composeYaml: string;
	streamStatus: StreamTaskStatus;
	streamLogs: readonly string[];
	streamError: string | null;
	busy: boolean;
	isBusy: (key: string) => boolean;
	onChangeName: (v: string) => void;
	onChangeYaml: (v: string) => void;
	onClearStream: () => void;
	onStackAction: (project: string, action: ContainerAction) => void;
	onStackDown: (project: string, hasLocalFile: boolean) => void;
	onSaveFile: (deployAfter: boolean) => void;
	onDeleteFile: (project: string) => void;
}

export function ComposeTab({
	tr,
	daemonRunning,
	composeAvailable,
	stacks,
	files,
	composeName,
	composeYaml,
	streamStatus,
	streamLogs,
	streamError,
	busy,
	isBusy,
	onChangeName,
	onChangeYaml,
	onClearStream,
	onStackAction,
	onStackDown,
	onSaveFile,
	onDeleteFile,
}: ComposeTabProps) {
	const fileSet = new Set(files.map(f => f.project));
	const streaming = streamStatus === 'running';
	const trimmedName = composeName.trim();
	const nameError =
		trimmedName !== '' && !isValidComposeProject(trimmedName)
			? tr('error.invalid_compose_name')
			: undefined;
	const canSubmit = !busy && !streaming && trimmedName !== '' && !nameError && composeYaml.trim() !== '';

	return (
		<div class="space-y-4">
			{daemonRunning && !composeAvailable && (
				<Callout tone="warning" title={tr('compose.unavailable_title')}>
					{tr('compose.unavailable_desc')}
				</Callout>
			)}
			{daemonRunning && (
				<SectionCard title={tr('tab.compose')} icon={<StackIcon />} flush>
					{stacks.length === 0 ? (
						<EmptyState message={tr('compose.empty')} />
					) : (
						<div class="sight-table-wrap">
							<table class="sight-table">
								<thead>
									<tr>
										<th>{tr('compose.project')}</th>
										<th>{tr('compose.services')}</th>
										<th>{tr('compose.workdir')}</th>
										<th class="text-right">{tr('containers.actions')}</th>
									</tr>
								</thead>
								<tbody>
									{stacks.map(st => {
										const rowBusy = isBusy(`compose:${st.project}`) || streaming;
										const servicesText = st.services.join(', ');
										return (
											<tr key={st.project}>
												<td class="whitespace-nowrap">
													<div class="max-w-[14rem] truncate font-medium text-heading" title={st.project}>
														{st.project}
													</div>
													<div class="mt-0.5">
														<Badge tone={st.running === st.total ? 'success' : 'warning'}>
															{tr('compose.running', { running: st.running, total: st.total })}
														</Badge>
													</div>
												</td>
												<td
													class="max-w-[15rem] truncate font-mono text-xs text-muted"
													title={servicesText}
												>
													{servicesText || '—'}
												</td>
												<td
													class="max-w-xs truncate font-mono text-xs text-muted"
													title={st.working_dir || ''}
												>
													{st.working_dir || '—'}
												</td>
												<td class="whitespace-nowrap text-right">
													<div class="inline-flex items-center gap-1">
														<button
															type="button"
															disabled={rowBusy}
															class={BTN_DEFAULT_SM_CLS}
															onClick={() => onStackAction(st.project, 'start')}
														>
															{tr('action.start')}
														</button>
														<button
															type="button"
															disabled={rowBusy}
															class={BTN_DEFAULT_SM_CLS}
															onClick={() => onStackAction(st.project, 'stop')}
														>
															{tr('action.stop')}
														</button>
														<button
															type="button"
															disabled={rowBusy}
															class={BTN_DEFAULT_SM_CLS}
															onClick={() => onStackAction(st.project, 'restart')}
														>
															{tr('action.restart')}
														</button>
														<button
															type="button"
															disabled={rowBusy}
															class={BTN_DANGER_GHOST_CLS}
															onClick={() => onStackDown(st.project, composeAvailable && fileSet.has(st.project))}
														>
															{tr('action.down')}
														</button>
													</div>
												</td>
											</tr>
										);
									})}
								</tbody>
							</table>
						</div>
					)}
				</SectionCard>
			)}

			<StreamTaskPanel
				status={streamStatus}
				percent={streaming ? 50 : streamStatus === 'done' ? 100 : 0}
				titleRunning={tr('compose.stream_running')}
				titleDone={tr('compose.stream_done')}
				titleError={tr('compose.stream_failed')}
				logs={streamLogs}
				errorMessage={streamError}
				closeLabel={tr('action.clear')}
				onClose={onClearStream}
			/>

			<SectionCard
				title={tr('compose.editor_title')}
				icon={<StackIcon />}
				actions={
					<div class="flex flex-wrap items-center gap-2">
						<button
							type="button"
							disabled={!canSubmit}
							class={BTN_DEFAULT_CLS}
							onClick={() => onSaveFile(false)}
						>
							{tr('action.save')}
						</button>
						<button
							type="button"
							disabled={!daemonRunning || !composeAvailable || !canSubmit}
							class={BTN_PRIMARY_CLS}
							onClick={() => onSaveFile(true)}
						>
							{tr('action.deploy')}
						</button>
					</div>
				}
			>
				<div class="space-y-4">
					{files.length > 0 && (
						<div class="flex flex-wrap items-center gap-2 rounded-lg border border-border-subtle bg-surface-muted p-3">
							<span class="text-xs font-medium text-muted">{tr('compose.saved_files')}</span>
							{files.map(f => {
								const selected = trimmedName === f.project;
								return (
									<div key={f.project} class="inline-flex items-center gap-1">
										<button
											type="button"
											class={selected ? BTN_PRIMARY_SM_CLS : BTN_DEFAULT_SM_CLS}
											onClick={() => {
												onChangeName(f.project);
												onChangeYaml(f.content);
											}}
										>
											{f.project}
										</button>
										<button
											type="button"
											class={BTN_DANGER_GHOST_CLS}
											aria-label={`${tr('action.remove')} ${f.project}`}
											onClick={() => onDeleteFile(f.project)}
										>
											×
										</button>
									</div>
								);
							})}
						</div>
					)}

					<div class="flex flex-wrap items-center gap-1.5">
						<span class="text-xs text-muted">{tr('compose.templates')}</span>
						{COMPOSE_TEMPLATES.map(tpl => (
							<button
								key={tpl.project}
								type="button"
								class={BTN_DEFAULT_SM_CLS}
								onClick={() => {
									onChangeName(tpl.project);
									onChangeYaml(tpl.content);
								}}
							>
								{tr(tpl.key)}
							</button>
						))}
					</div>

					<FormField
						label={tr('compose.name')}
						hint={tr('compose.name_hint')}
						error={nameError}
					>
						<input
							type="text"
							class={`${INPUT_CLS} max-w-xs font-mono`}
							placeholder="media"
							value={composeName}
							onInput={e => onChangeName((e.target as HTMLInputElement).value)}
						/>
					</FormField>

					<FormField label={tr('compose.content')}>
						<textarea
							rows={8}
							class={`${TEXTAREA_CLS} font-mono`}
							placeholder={'services:\n  app:\n    image: nginx:alpine\n    restart: unless-stopped'}
							value={composeYaml}
							onInput={e => onChangeYaml((e.target as HTMLTextAreaElement).value)}
						/>
					</FormField>
				</div>
			</SectionCard>
		</div>
	);
}
