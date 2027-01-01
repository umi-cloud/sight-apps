import {
	BTN_DANGER_GHOST_CLS,
	BTN_DEFAULT_CLS,
	BTN_DEFAULT_SM_CLS,
	BTN_PRIMARY_CLS,
	EmptyState,
	FormField,
	INPUT_CLS,
	SectionCard,
	TEXTAREA_CLS,
} from '@sight/sdk';
import { StreamTaskPanel, type StreamTaskStatus } from '../../../../shared/ui/StreamTaskPanel';
import { StackIcon } from '../icons';
import type { ContainerAction, DockerComposeFile, DockerComposeStack } from '../logic';

interface ComposeTabProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	daemonRunning: boolean;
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

	return (
		<div class="space-y-4">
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
										return (
											<tr key={st.project}>
												<td>
													<div class="font-medium text-heading">{st.project}</div>
													<div class="mt-0.5">
														<span
															class="sight-badge"
															data-tone={st.running === st.total ? 'success' : 'warning'}
														>
															{tr('compose.running', { running: st.running, total: st.total })}
														</span>
													</div>
												</td>
												<td class="font-mono text-xs text-muted">
													{st.services.join(', ') || '—'}
												</td>
												<td
													class="max-w-xs truncate font-mono text-xs text-muted"
													title={st.working_dir || ''}
												>
													{st.working_dir || '—'}
												</td>
												<td class="text-right">
													<div class="inline-flex flex-wrap justify-end gap-1">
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
															onClick={() => onStackDown(st.project, fileSet.has(st.project))}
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
					<div class="flex flex-wrap gap-2">
						{files.map(f => (
							<div key={f.project} class="inline-flex items-center gap-1">
								<button
									type="button"
									class={BTN_DEFAULT_SM_CLS}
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
						))}
					</div>
				}
			>
				<div class="space-y-3">
					<FormField label={tr('compose.name')}>
						<input
							type="text"
							class={`${INPUT_CLS} max-w-xs`}
							value={composeName}
							onInput={e => onChangeName((e.target as HTMLInputElement).value)}
						/>
					</FormField>
					<FormField label={tr('compose.content')}>
						<textarea
							rows={8}
							class={TEXTAREA_CLS}
							value={composeYaml}
							onInput={e => onChangeYaml((e.target as HTMLTextAreaElement).value)}
						/>
					</FormField>
					<div class="flex justify-end gap-2">
						<button
							type="button"
							disabled={busy || streaming || !composeName.trim() || !composeYaml.trim()}
							class={BTN_DEFAULT_CLS}
							onClick={() => onSaveFile(false)}
						>
							{tr('action.save')}
						</button>
						<button
							type="button"
							disabled={
								!daemonRunning || busy || streaming || !composeName.trim() || !composeYaml.trim()
							}
							class={BTN_PRIMARY_CLS}
							onClick={() => onSaveFile(true)}
						>
							{tr('action.deploy')}
						</button>
					</div>
				</div>
			</SectionCard>
		</div>
	);
}
