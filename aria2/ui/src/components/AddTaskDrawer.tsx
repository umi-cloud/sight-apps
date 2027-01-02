import { useEffect, useState } from 'preact/hooks';
import {
	BTN_DEFAULT_CLS,
	BTN_DEFAULT_SM_CLS,
	BTN_PRIMARY_CLS,
	DirPicker,
	Disclosure,
	Drawer,
	FormField,
	INPUT_CLS,
	TEXTAREA_CLS,
	ToggleGroup,
	errorText,
	formatBytes,
	pushToast,
} from '@sight/sdk';
import {
	arrayBufferToBase64,
	isValidDownloadDir,
	isValidSpeedLimit,
	parseCustomHeaders,
	parseDownloadLinks,
} from '../logic';

type AddMode = 'links' | 'torrent';

export interface AddUriPayload {
	uris: string[];
	dir?: string;
	out?: string;
	user_agent?: string;
	referer?: string;
	cookie?: string;
	headers?: string[];
	max_download_limit?: string;
}

export interface AddTorrentPayload {
	torrent_b64: string;
	dir?: string;
	max_download_limit?: string;
}

interface AddTaskDrawerProps {
	open: boolean;
	defaultDir: string;
	busy: boolean;
	tr: (key: string, params?: Record<string, string | number>) => string;
	onClose: () => void;
	onSubmitLinks: (payload: AddUriPayload) => Promise<boolean>;
	onSubmitTorrent: (payload: AddTorrentPayload) => Promise<boolean>;
}

const MAX_TORRENT_BYTES = 4 * 1024 * 1024;

export function AddTaskDrawer({
	open,
	defaultDir,
	busy,
	tr,
	onClose,
	onSubmitLinks,
	onSubmitTorrent,
}: AddTaskDrawerProps) {
	const [mode, setMode] = useState<AddMode>('links');
	const [linksText, setLinksText] = useState('');
	const [dir, setDir] = useState(defaultDir);
	const [browseDir, setBrowseDir] = useState(false);
	const [outName, setOutName] = useState('');
	const [userAgent, setUserAgent] = useState('');
	const [referer, setReferer] = useState('');
	const [cookie, setCookie] = useState('');
	const [headersText, setHeadersText] = useState('');
	const [speedLimit, setSpeedLimit] = useState('');
	const [torrentFile, setTorrentFile] = useState<{ name: string; size: number; b64: string } | null>(
		null,
	);
	const [formError, setFormError] = useState<string | null>(null);

	useEffect(() => {
		if (!open) return;
		setDir(defaultDir);
		setBrowseDir(false);
		setFormError(null);
	}, [open, defaultDir]);

	const parsedLinks = parseDownloadLinks(linksText);
	const isDirty = Boolean(
		linksText.trim() ||
			torrentFile ||
			outName.trim() ||
			userAgent.trim() ||
			referer.trim() ||
			cookie.trim() ||
			headersText.trim() ||
			speedLimit.trim() ||
			(dir.trim() && dir.trim() !== defaultDir),
	);

	const resetAndClose = () => {
		setLinksText('');
		setOutName('');
		setUserAgent('');
		setReferer('');
		setCookie('');
		setHeadersText('');
		setSpeedLimit('');
		setTorrentFile(null);
		setFormError(null);
		onClose();
	};

	const handleSelectTorrent = async (file: File | undefined) => {
		if (!file) return;
		if (file.size === 0 || file.size > MAX_TORRENT_BYTES) {
			setFormError(tr('error.torrent_size'));
			return;
		}
		try {
			const buf = await file.arrayBuffer();
			setTorrentFile({
				name: file.name,
				size: file.size,
				b64: arrayBufferToBase64(buf),
			});
			setFormError(null);
		} catch (err) {
			setFormError(errorText(err));
		}
	};

	const handleSubmit = async () => {
		setFormError(null);
		const targetDir = dir.trim();
		if (targetDir && !isValidDownloadDir(targetDir)) {
			setFormError(tr('error.invalid_dir'));
			return;
		}
		if (!isValidSpeedLimit(speedLimit)) {
			setFormError(tr('error.invalid_speed'));
			return;
		}

		if (mode === 'torrent') {
			if (!torrentFile) {
				setFormError(tr('error.torrent_required'));
				return;
			}
			const ok = await onSubmitTorrent({
				torrent_b64: torrentFile.b64,
				dir: targetDir || undefined,
				max_download_limit: speedLimit.trim() || undefined,
			});
			if (ok) resetAndClose();
			return;
		}

		if (parsedLinks.invalid.length > 0) {
			setFormError(tr('error.invalid_link', { link: parsedLinks.invalid[0] ?? '' }));
			return;
		}
		if (parsedLinks.valid.length === 0) {
			setFormError(tr('error.links_required'));
			return;
		}
		if (parsedLinks.valid.length > 50) {
			setFormError(tr('error.links_limit'));
			return;
		}
		const trimmedOut = outName.trim();
		if (trimmedOut && (trimmedOut.includes('/') || trimmedOut.includes('..'))) {
			setFormError(tr('error.invalid_out_name'));
			return;
		}
		const parsedHeaders = parseCustomHeaders(headersText);
		if (parsedHeaders.invalid) {
			setFormError(tr('error.invalid_header', { header: parsedHeaders.invalid }));
			return;
		}

		const ok = await onSubmitLinks({
			uris: parsedLinks.valid,
			dir: targetDir || undefined,
			out: parsedLinks.valid.length === 1 && trimmedOut ? trimmedOut : undefined,
			user_agent: userAgent.trim() || undefined,
			referer: referer.trim() || undefined,
			cookie: cookie.trim() || undefined,
			headers: parsedHeaders.headers.length > 0 ? parsedHeaders.headers : undefined,
			max_download_limit: speedLimit.trim() || undefined,
		});
		if (ok) resetAndClose();
	};

	return (
		<Drawer
			open={open}
			title={tr('add.title')}
			size="lg"
			dirty={isDirty}
			error={formError}
			onClearError={() => setFormError(null)}
			onClose={resetAndClose}
			footer={({ requestClose }) => (
				<div class="flex items-center justify-end gap-2">
					<button type="button" class={BTN_DEFAULT_CLS} disabled={busy} onClick={requestClose}>
						{tr('common.cancel')}
					</button>
					<button
						type="button"
						class={BTN_PRIMARY_CLS}
						disabled={busy}
						onClick={() => void handleSubmit()}
					>
						{tr('add.submit')}
					</button>
				</div>
			)}
		>
			<div class="space-y-4">
				<ToggleGroup<AddMode>
					value={mode}
					onChange={next => {
						setMode(next);
						setFormError(null);
					}}
					items={[
						{ id: 'links', label: tr('add.mode_links') },
						{ id: 'torrent', label: tr('add.mode_torrent') },
					]}
				/>

				{mode === 'links' ? (
					<>
						<FormField
							label={tr('add.links_label')}
							hint={
								parsedLinks.valid.length > 0
									? tr('add.links_detected', { count: parsedLinks.valid.length })
									: tr('add.links_hint')
							}
						>
							<textarea
								rows={5}
								class={`${TEXTAREA_CLS} font-mono`}
								placeholder={'https://example.com/archive.iso\nmagnet:?xt=urn:btih:...'}
								value={linksText}
								onInput={e => setLinksText((e.target as HTMLTextAreaElement).value)}
							/>
						</FormField>

						{parsedLinks.valid.length <= 1 && (
							<FormField label={tr('add.out_label')} hint={tr('add.out_hint')}>
								<input
									type="text"
									class={`${INPUT_CLS} font-mono`}
									placeholder="movie.mkv"
									value={outName}
									onInput={e => setOutName((e.target as HTMLInputElement).value)}
								/>
							</FormField>
						)}
					</>
				) : (
					<FormField label={tr('add.torrent_label')} hint={tr('add.torrent_hint')} asGroup>
						<label class="sight-a2-file-drop">
							<input
								type="file"
								accept=".torrent,application/x-bittorrent"
								class="sr-only"
								onChange={e =>
									void handleSelectTorrent((e.target as HTMLInputElement).files?.[0])
								}
							/>
							<span class="text-sm font-medium text-heading">
								{torrentFile ? torrentFile.name : tr('add.torrent_pick')}
							</span>
							<span class="text-xs text-muted">
								{torrentFile ? formatBytes(torrentFile.size) : tr('add.torrent_limit')}
							</span>
						</label>
					</FormField>
				)}

				<FormField label={tr('add.dir_label')} hint={tr('add.dir_hint')} asGroup>
					<div class="space-y-2">
						<div class="flex flex-wrap items-center gap-2">
							<input
								type="text"
								class={`${INPUT_CLS} flex-1 font-mono`}
								placeholder="/mnt/sda1/Downloads"
								value={dir}
								onInput={e => setDir((e.target as HTMLInputElement).value)}
							/>
							<button
								type="button"
								class={BTN_DEFAULT_SM_CLS}
								disabled={busy}
								onClick={() => setBrowseDir(prev => !prev)}
							>
								{tr('action.browse_dir')}
							</button>
						</div>
						{browseDir && (
							<div class="rounded-lg border border-border-subtle bg-surface-muted p-3">
								<DirPicker
									value={dir}
									onChange={nextPath => setDir(nextPath)}
									writableOnly
									showInput={false}
									disabled={busy}
									onError={msg => pushToast(msg, 'danger')}
								/>
							</div>
						)}
					</div>
				</FormField>

				<Disclosure summary={tr('add.advanced_summary')}>
					<div class="space-y-3 pt-2">
						{mode === 'links' && (
							<>
								<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
									<FormField label="User-Agent">
										<input
											type="text"
											class={`${INPUT_CLS} font-mono`}
											placeholder="Mozilla/5.0 ..."
											value={userAgent}
											onInput={e => setUserAgent((e.target as HTMLInputElement).value)}
										/>
									</FormField>
									<FormField label="Referer">
										<input
											type="text"
											class={`${INPUT_CLS} font-mono`}
											placeholder="https://pan.example.com/"
											value={referer}
											onInput={e => setReferer((e.target as HTMLInputElement).value)}
										/>
									</FormField>
								</div>

								<FormField label="Cookie" hint={tr('add.cookie_hint')}>
									<input
										type="text"
										class={`${INPUT_CLS} font-mono`}
										placeholder="token=abc; uid=123"
										value={cookie}
										onInput={e => setCookie((e.target as HTMLInputElement).value)}
									/>
								</FormField>

								<FormField label={tr('add.headers_label')} hint={tr('add.headers_hint')}>
									<textarea
										rows={2}
										class={`${TEXTAREA_CLS} font-mono`}
										placeholder="Authorization: Bearer ..."
										value={headersText}
										onInput={e => setHeadersText((e.target as HTMLTextAreaElement).value)}
									/>
								</FormField>
							</>
						)}

						<FormField label={tr('add.speed_limit')} hint={tr('settings.speed_hint')}>
							<input
								type="text"
								class={`${INPUT_CLS} max-w-xs font-mono`}
								placeholder="5M"
								value={speedLimit}
								onInput={e => setSpeedLimit((e.target as HTMLInputElement).value)}
							/>
						</FormField>
					</div>
				</Disclosure>
			</div>
		</Drawer>
	);
}
