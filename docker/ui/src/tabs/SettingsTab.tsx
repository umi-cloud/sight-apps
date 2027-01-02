import {
	BTN_DEFAULT_CLS,
	BTN_PRIMARY_CLS,
	FormField,
	INPUT_CLS,
	SectionCard,
	TEXTAREA_CLS,
} from '@sight/sdk';
import { SlidersIcon } from '../icons';
import { validateSettingsDraft } from '../logic';

export interface SettingsDraft {
	mirrorsText: string;
	dataRoot: string;
	logMaxSize: string;
	logMaxFile: string;
}

interface SettingsTabProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	draft: SettingsDraft;
	dirty: boolean;
	busy: boolean;
	daemonRunning: boolean;
	daemonBusy: boolean;
	onChange: (next: SettingsDraft) => void;
	onDiscard: () => void;
	onSave: () => void;
	onSaveAndRestart: () => void;
	onDaemonAction: (action: 'start' | 'restart') => void;
}

export function SettingsTab({
	tr,
	draft,
	dirty,
	busy,
	daemonRunning,
	daemonBusy,
	onChange,
	onDiscard,
	onSave,
	onSaveAndRestart,
	onDaemonAction,
}: SettingsTabProps) {
	const err = dirty
		? validateSettingsDraft(draft.mirrorsText, draft.dataRoot, draft.logMaxSize, draft.logMaxFile)
		: null;
	const mirrorError =
		err?.field === 'mirrorsText'
			? tr(err.key, { url: err.invalid ?? '' })
			: undefined;
	const dataRootError = err?.field === 'dataRoot' ? tr(err.key) : undefined;
	const logMaxSizeError = err?.field === 'logMaxSize' ? tr(err.key) : undefined;
	const logMaxFileError = err?.field === 'logMaxFile' ? tr(err.key) : undefined;

	return (
		<SectionCard
			title={tr('settings.title')}
			icon={<SlidersIcon />}
			actions={
				<div class="flex flex-wrap items-center gap-2">
					{dirty && (
						<>
							<span class="sight-badge" data-tone="warning">
								{tr('status.unsaved')}
							</span>
							<button type="button" disabled={busy} class={BTN_DEFAULT_CLS} onClick={onDiscard}>
								{tr('action.discard')}
							</button>
						</>
					)}
					<button
						type="button"
						disabled={busy}
						class={BTN_DEFAULT_CLS}
						onClick={() =>
							onChange({
								...draft,
								mirrorsText: 'https://docker.1ms.run\nhttps://docker.m.daocloud.io',
							})
						}
					>
						{tr('settings.preset_mirrors')}
					</button>
					<button
						type="button"
						disabled={daemonBusy || (dirty && daemonRunning && (busy || err != null))}
						class={BTN_DEFAULT_CLS}
						onClick={() => {
							if (dirty && daemonRunning) {
								onSaveAndRestart();
							} else {
								onDaemonAction(daemonRunning ? 'restart' : 'start');
							}
						}}
					>
						{tr(
							dirty && daemonRunning
								? 'action.save_and_restart_daemon'
								: daemonRunning
									? 'action.restart_daemon'
									: 'action.start_daemon',
						)}
					</button>
					<button
						type="button"
						disabled={busy || !dirty || err != null}
						class={BTN_PRIMARY_CLS}
						onClick={onSave}
					>
						{tr('action.save')}
					</button>
				</div>
			}
		>
			<div class="space-y-4">
				<FormField
					label={tr('settings.mirrors')}
					hint={tr('settings.mirrors_hint')}
					error={mirrorError}
				>
					<textarea
						rows={4}
						class={`${TEXTAREA_CLS} font-mono`}
						placeholder={'https://docker.1ms.run\nhttps://docker.m.daocloud.io'}
						value={draft.mirrorsText}
						onInput={e =>
							onChange({ ...draft, mirrorsText: (e.target as HTMLTextAreaElement).value })
						}
					/>
				</FormField>
				<FormField
					label={tr('settings.data_root')}
					hint={tr('settings.data_root_hint')}
					error={dataRootError}
				>
					<input
						type="text"
						class={`${INPUT_CLS} max-w-md font-mono`}
						placeholder="/mnt/disk/docker"
						value={draft.dataRoot}
						onInput={e => onChange({ ...draft, dataRoot: (e.target as HTMLInputElement).value })}
					/>
				</FormField>
				<div class="grid grid-cols-1 gap-4 border-t border-border-subtle pt-4 sm:grid-cols-2">
					<FormField
						label={tr('settings.log_max_size')}
						hint={tr('settings.log_max_size_hint')}
						error={logMaxSizeError}
					>
						<input
							type="text"
							class={`${INPUT_CLS} font-mono`}
							placeholder="10m"
							value={draft.logMaxSize}
							onInput={e =>
								onChange({ ...draft, logMaxSize: (e.target as HTMLInputElement).value })
							}
						/>
					</FormField>
					<FormField
						label={tr('settings.log_max_file')}
						hint={tr('settings.log_max_file_hint')}
						error={logMaxFileError}
					>
						<input
							type="number"
							min={1}
							max={100}
							class={`${INPUT_CLS} font-mono`}
							placeholder="3"
							value={draft.logMaxFile}
							onInput={e =>
								onChange({ ...draft, logMaxFile: (e.target as HTMLInputElement).value })
							}
						/>
					</FormField>
				</div>
			</div>
		</SectionCard>
	);
}
