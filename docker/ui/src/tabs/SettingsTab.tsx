import {
	BTN_DEFAULT_CLS,
	BTN_PRIMARY_CLS,
	FormField,
	INPUT_CLS,
	SectionCard,
	TEXTAREA_CLS,
} from '@sight/sdk';
import { SlidersIcon } from '../icons';

export interface SettingsDraft {
	mirrorsText: string;
	dataRoot: string;
}

interface SettingsTabProps {
	tr: (key: string, params?: Record<string, string | number>) => string;
	draft: SettingsDraft;
	dirty: boolean;
	busy: boolean;
	onChange: (next: SettingsDraft) => void;
	onSave: () => void;
}

export function SettingsTab({ tr, draft, dirty, busy, onChange, onSave }: SettingsTabProps) {
	return (
		<SectionCard
			title={tr('settings.title')}
			icon={<SlidersIcon />}
			actions={
				<div class="flex flex-wrap items-center gap-2">
					{dirty && (
						<span class="sight-badge" data-tone="warning">
							{tr('status.unsaved')}
						</span>
					)}
					<button
						type="button"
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
					<button type="button" disabled={busy} class={BTN_PRIMARY_CLS} onClick={onSave}>
						{tr('action.save')}
					</button>
				</div>
			}
		>
			<div class="space-y-4">
				<FormField label={tr('settings.mirrors')}>
					<textarea
						rows={4}
						class={TEXTAREA_CLS}
						value={draft.mirrorsText}
						onInput={e =>
							onChange({ ...draft, mirrorsText: (e.target as HTMLTextAreaElement).value })
						}
					/>
				</FormField>
				<FormField label={tr('settings.data_root')}>
					<input
						type="text"
						class={`${INPUT_CLS} max-w-md font-mono`}
						value={draft.dataRoot}
						onInput={e => onChange({ ...draft, dataRoot: (e.target as HTMLInputElement).value })}
					/>
				</FormField>
			</div>
		</SectionCard>
	);
}
