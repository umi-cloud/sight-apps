// @sight/sdk v1 权威类型声明（供外部应用仓直接引用，与 web/src/sdk/index.ts 保持一致）。
declare module '@sight/sdk' {
	import type { ComponentChildren, JSX } from 'preact';
	import type { Signal } from '@preact/signals';

	export * from '@sight/sdk/lib';

	export type Locale = 'en' | 'zh-CN';
	export type WsStatus = 'connecting' | 'connected' | 'reconnecting' | 'closed';

	export interface PublicAppInfo {
		id: string;
		version: string;
		sdk: number;
		min_sdk_minor: number;
		mode: 'exec' | 'uds';
		nav: {
			group: string;
			path: string;
			icon: string;
			title: Record<string, string>;
		};
		frontend: {
			entry: string;
			css?: string | null;
			locales: Record<string, string>;
		};
		stream_actions: string[];
		capabilities: string[];
		provides?: string[];
	}

	export interface AppMountProps {
		app: PublicAppInfo;
		locale: string;
		dict: Record<string, string>;
	}

	export class ApiError extends Error {
		readonly status: number;
		readonly code: string;
		readonly details?: unknown;
		constructor(
			message: string,
			opts?: { status?: number; code?: string; details?: unknown },
		);
	}

	export const INPUT_CLS: string;
	export const TEXTAREA_CLS: string;
	export const BTN_PRIMARY_CLS: string;
	export const BTN_PRIMARY_SM_CLS: string;
	export const BTN_DANGER_CLS: string;
	export const BTN_DEFAULT_CLS: string;
	export const BTN_DEFAULT_SM_CLS: string;
	export const BTN_DANGER_GHOST_CLS: string;

	export function PageHeader(props: {
		title: string;
		description?: string;
		badge?: ComponentChildren;
		actions?: ComponentChildren;
	}): JSX.Element;

	export function SectionCard(props: {
		title: string;
		icon?: ComponentChildren;
		actions?: ComponentChildren;
		flush?: boolean;
		children: ComponentChildren;
	}): JSX.Element;

	export type BadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

	export function Badge(props: {
		tone?: BadgeTone;
		dot?: boolean;
		mono?: boolean;
		class?: string;
		children: ComponentChildren;
	}): JSX.Element;

	export type StatCardSize = 'default' | 'compact';

	export interface StatCardProps {
		label: string;
		value: ComponentChildren;
		unit?: string;
		icon: ComponentChildren;
		tone?: 'normal' | 'warning' | 'danger';
		progress?: number | null;
		sub?: ComponentChildren;
		onClick?: () => void;
		active?: boolean;
		size?: StatCardSize;
	}

	export function StatCard(props: StatCardProps): JSX.Element;

	export function SettingRow(props: {
		label: string;
		description?: string;
		htmlFor?: string;
		children: ComponentChildren;
	}): JSX.Element;

	export function ErrorBanner(props: {
		error: unknown;
		onRetry?: () => void;
		onDismiss?: () => void;
	}): JSX.Element;

	export function Callout(props: {
		tone?: 'info' | 'warning' | 'danger' | 'success';
		title?: string;
		children: ComponentChildren;
		action?: ComponentChildren;
		onClose?: () => void;
	}): JSX.Element;

	export function EmptyState(props: {
		message: string;
		icon?: ComponentChildren;
		action?: ComponentChildren;
	}): JSX.Element;

	export function Skeleton(props: { class?: string }): JSX.Element;
	export function PageSkeleton(props: { cards?: number }): JSX.Element;
	export function TableSkeleton(props: { rows?: number }): JSX.Element;

	export function CopyButton(props: {
		text: string;
		label?: string;
		class?: string;
		silent?: boolean;
	}): JSX.Element;

	export type SortDir = 'asc' | 'desc';
	export interface SortState<K extends string = string> {
		key: K;
		dir: SortDir;
	}
	export const sortCollator: Intl.Collator;
	export function toggleSort<K extends string>(
		prev: SortState<K>,
		key: K,
		defaultDir?: SortDir,
	): SortState<K>;
	export function SortableTh<K extends string>(props: {
		col: K;
		sort: SortState<K>;
		onSort: (col: K) => void;
		align?: 'left' | 'right';
		class?: string;
		children: ComponentChildren;
	}): JSX.Element;

	export function SecretInput(props: {
		id?: string;
		value: string;
		placeholder?: string;
		mono?: boolean;
		required?: boolean;
		minLength?: number;
		maxLength?: number;
		autoComplete?: string;
		disabled?: boolean;
		onInput: (value: string) => void;
	}): JSX.Element;

	export function FormField(props: {
		label: string;
		hint?: string;
		error?: string;
		asGroup?: boolean;
		htmlFor?: string;
		children: ComponentChildren;
	}): JSX.Element;

	export function RadioGroup<T extends string>(props: {
		items: ReadonlyArray<{ id: T; label: string }>;
		value: T;
		disabled?: boolean;
		onChange: (value: T) => void;
	}): JSX.Element;

	export function DynamicList(props: {
		values: readonly string[];
		onChange: (next: string[]) => void;
		placeholder?: string;
		disabled?: boolean;
		mono?: boolean;
		validate?: (value: string) => string | null;
	}): JSX.Element;

	export interface TabItem {
		id: string;
		label: string;
		count?: number;
	}

	export function Tabs(props: {
		items: readonly TabItem[];
		active: string;
		onChange: (id: string) => void;
	}): JSX.Element;

	export function useQueryTab<T extends string>(
		validTabs: readonly T[],
		defaultTab: T,
	): [T, (next: T) => void];

	export function ToggleGroup<T extends string>(props: {
		items: ReadonlyArray<{ id: T; label: string }>;
		value: T;
		onChange: (value: T) => void;
	}): JSX.Element;

	export function Toolbar(props: {
		query?: string;
		onQueryChange?: (value: string) => void;
		searchPlaceholder?: string;
		filters?: ComponentChildren;
		meta?: ComponentChildren;
		actions?: ComponentChildren;
	}): JSX.Element;

	export function Switch(props: {
		checked: boolean;
		onChange: (checked: boolean) => void;
		label?: string;
		disabled?: boolean;
		ariaLabel?: string;
	}): JSX.Element;

	export interface DescriptionItem {
		label: string;
		value: ComponentChildren;
		mono?: boolean;
		copyText?: string;
	}

	export function DescriptionList(props: {
		items: readonly DescriptionItem[];
		cols?: 2 | 3;
	}): JSX.Element;

	export function Disclosure(props: {
		summary: string;
		defaultOpen?: boolean;
		children: ComponentChildren;
	}): JSX.Element;

	export function StatusHero(props: {
		tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral';
		icon: ComponentChildren;
		title: string;
		subtitle?: string;
		badge?: string;
		actions?: ComponentChildren;
	}): JSX.Element;

	export type DrawerSize = 'sm' | 'md' | 'lg';

	export function Drawer(props: {
		open: boolean;
		title: string;
		badge?: ComponentChildren;
		size?: DrawerSize;
		dirty?: boolean;
		error?: string | null;
		onClearError?: () => void;
		onClose: () => void;
		footer?:
			| ComponentChildren
			| ((actions: { requestClose: () => void }) => ComponentChildren);
		children: ComponentChildren;
	}): JSX.Element;

	export function ConfirmModal(props: {
		open: boolean;
		title: string;
		description: string;
		confirmLabel: string;
		tone?: 'danger' | 'warning';
		busy?: boolean;
		error?: string | null;
		onCancel: () => void;
		onConfirm: () => void;
	}): JSX.Element | null;

	export type StreamTaskStatus = 'idle' | 'running' | 'done' | 'error';

	export interface StreamTaskPanelProps {
		status: StreamTaskStatus;
		percent?: number;
		titleRunning: string;
		titleDone: string;
		titleError: string;
		logs: readonly string[];
		errorMessage?: string | null;
		onClose?: () => void;
		closeLabel?: string;
		extraHeader?: ComponentChildren;
		copyable?: boolean;
	}

	export function StreamTaskPanel(props: StreamTaskPanelProps): JSX.Element | null;

	export type ActionMenuItem =
		| {
				kind?: 'item';
				id?: string;
				label: string;
				icon?: ComponentChildren;
				tone?: 'default' | 'danger';
				disabled?: boolean;
				onSelect: () => void;
		  }
		| { kind: 'divider' };

	export interface ActionMenuProps {
		items: readonly ActionMenuItem[];
		label?: string;
		icon?: ComponentChildren;
		trigger?: ComponentChildren;
		triggerClass?: string;
		ariaLabel?: string;
		align?: 'left' | 'right';
		disabled?: boolean;
	}

	export function ActionMenu(props: ActionMenuProps): JSX.Element | null;

	export interface StickySaveBarProps {
		dirty: boolean;
		busy?: boolean;
		disabled?: boolean;
		message?: string;
		error?: string | null;
		onDiscard?: () => void;
		discardLabel?: string;
		onSave: () => void;
		saveLabel?: string;
		extraActions?: ComponentChildren;
		preventLeave?: boolean;
	}

	export function StickySaveBar(props: StickySaveBarProps): JSX.Element | null;

	export type LogViewerStatus = 'live' | 'paused' | 'disconnected' | 'idle';

	export interface LogViewerProps {
		lines: readonly string[];
		title?: string;
		status?: LogViewerStatus;
		onReconnect?: () => void;
		searchable?: boolean;
		levelFilter?: boolean;
		autoFollow?: boolean;
		copyable?: boolean;
		exportFilename?: string;
		maxHeight?: string;
		emptyMessage?: string;
		headerActions?: ComponentChildren;
	}

	export function LogViewer(props: LogViewerProps): JSX.Element;

	export interface FileRootInfo {
		path: string;
		label: string;
		device: string;
		fs_type: string;
		read_only: boolean;
		total_bytes: number;
		free_bytes: number;
	}

	export interface HostDirEntry {
		path: string;
		name: string;
		mtime: number;
	}

	export interface HostDirList {
		roots: FileRootInfo[];
		current_root: string;
		path: string;
		parent: string | null;
		read_only: boolean;
		dirs: HostDirEntry[];
		truncated: boolean;
	}

	export interface DirPickerProps {
		value: string;
		onChange: (nextPath: string) => void;
		roots?: readonly FileRootInfo[];
		writableOnly?: boolean;
		disabled?: boolean;
		showInput?: boolean;
		placeholder?: string;
		onError?: (msg: string) => void;
	}

	export function DirPicker(props: DirPickerProps): JSX.Element;

	export const locale: Signal<Locale>;
	export function getLocale(): Locale;
	export function t(key: string, params?: Record<string, string | number>): string;
	export function errorText(err: unknown): string;
	export function formatDateTime(ts: number): string;
	export function formatNumber(val: number, opts?: Intl.NumberFormatOptions): string;

	export type ToastTone = 'success' | 'info' | 'warning' | 'danger';
	export function pushToast(
		message: string,
		tone?: ToastTone,
		opts?: { durationMs?: number },
	): number;
	export function dismissToast(id: number): void;
	export function copyToClipboard(text: string): Promise<boolean>;
	export function usePageRefresh(handler: () => Promise<void> | void): void;
	export function useRequestSeq(): {
		next: () => number;
		isCurrent: (seq: number) => boolean;
	};

	export interface BusySetController {
		busyKeys: ReadonlySet<string>;
		anyBusy: boolean;
		isBusy: (key: string) => boolean;
		runBusy: <R>(key: string, fn: () => Promise<R>) => Promise<R>;
	}
	export function useBusySet(): BusySetController;

	export interface DraftState<T> {
		saved: T | null;
		draft: T | null;
		dirty: boolean;
		syncFromServer: (next: T, force?: boolean) => void;
		setDraft: (updater: T | ((prev: T) => T)) => void;
		resetDraft: () => void;
		markSaved: (next: T) => void;
	}
	export function useDraftConfig<T>(): DraftState<T>;
	export function useBeforeUnload(dirty: boolean): void;

	export interface AppStreamCallbacks {
		onFrame: (frame: Record<string, unknown>) => void;
		onClose?: () => void;
		onError?: (message: string) => void;
	}

	export interface AppApiClient {
		request: <T = unknown>(
			subPath: string,
			init?: {
				method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
				body?: unknown;
				signal?: AbortSignal;
			},
		) => Promise<T>;
		wsUrl: (subPath: string) => string;
		action: <T = unknown>(action: string, payload?: unknown) => Promise<T>;
		streamAction: (action: string, cb: AppStreamCallbacks) => { close: () => void };
	}

	export function createAppApi(appId: string): AppApiClient;

	export interface EventsSocketOptions {
		topics: string[];
		issueTicket: () => Promise<{ ticket: string; expires_in_secs: number }>;
		onEvent: (topic: string, data: unknown) => void;
		onStatus?: (status: WsStatus) => void;
		onUnauthorized?: () => void;
	}

	export interface TerminalSocketOptions {
		issueTicket: () => Promise<{ ticket: string; expires_in_secs: number }>;
		cols?: number;
		rows?: number;
		onData: (chunk: string) => void;
		onStatus?: (status: WsStatus) => void;
		onExit?: (code: number) => void;
		onError?: (message: string, code?: string) => void;
		onUnauthorized?: () => void;
	}

	export interface TerminalConnection {
		sendInput: (data: string) => void;
		resize: (cols: number, rows: number) => void;
		close: () => void;
	}

	export interface SessionResponse {
		username: string;
		csrf_token: string;
		expires_in_secs: number;
		password_empty: boolean;
	}

	export interface PendingChange {
		package: string;
		summary: string;
	}

	export interface ActiveTransaction {
		id: string;
		deadline_ts: number;
		remaining_secs: number;
		packages: string[];
	}

	export interface PendingState {
		changes: PendingChange[];
		revisions: Record<string, string>;
		active_tx: ActiveTransaction | null;
	}

	export interface UploadResult {
		target: string;
		size_bytes: number;
		sha256: string;
		file_count?: number;
		files?: string[];
	}

	export const session: Signal<SessionResponse | null>;
	export const pendingState: Signal<PendingState>;
	export const hasChanges: Signal<boolean>;
	export function syncPending(view: PendingState): void;
	export function refreshPending(): Promise<void>;
	export function applyPending(opts?: {
		rollbackSecs?: number;
		noRollback?: boolean;
	}): Promise<boolean>;
	export function upload(
		target: 'firmware' | 'backup' | 'apk',
		file: File,
		onProgress?: (pct: number) => void,
	): Promise<UploadResult>;
	export const hostApi: {
		issueWsTicket: (
			kind: 'events' | 'terminal' | 'app_stream',
			meta?: { app_id?: string; action?: string },
		) => Promise<{ ticket: string; expires_in_secs: number }>;
		uploadFile: typeof upload;
		listDirs: (path?: string) => Promise<HostDirList>;
	};

	export function subscribe(opts: EventsSocketOptions): { close: () => void };
	export function openTerminal(opts: TerminalSocketOptions): TerminalConnection;
	export function markUnauthorized(): void;
}
