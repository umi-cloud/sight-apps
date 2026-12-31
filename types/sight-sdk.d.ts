declare module '@sight/sdk' {
	import type { ComponentChildren } from 'preact';
	import type { Signal } from '@preact/signals';

	export * from '@sight/sdk/lib';

	export type Locale = 'en' | 'zh-CN';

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
	export const BTN_DANGER_CLS: string;
	export const BTN_DEFAULT_CLS: string;
	export const BTN_DANGER_GHOST_CLS: string;

	export function PageHeader(props: {
		title: string;
		description?: string;
		badge?: ComponentChildren;
		actions?: ComponentChildren;
	}): preact.JSX.Element;

	export function Callout(props: {
		tone?: 'info' | 'warning' | 'danger' | 'success';
		children: ComponentChildren;
		action?: ComponentChildren;
	}): preact.JSX.Element;

	export function StatusHero(props: {
		tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral';
		icon: ComponentChildren;
		title: string;
		subtitle?: string;
		badge?: string;
		actions?: ComponentChildren;
	}): preact.JSX.Element;

	export function Switch(props: {
		checked: boolean;
		onChange: (checked: boolean) => void;
		label?: string;
		disabled?: boolean;
		ariaLabel?: string;
	}): preact.JSX.Element;

	export function ToggleGroup<T extends string>(props: {
		items: ReadonlyArray<{ id: T; label: string }>;
		value: T;
		onChange: (value: T) => void;
	}): preact.JSX.Element;

	export function Toolbar(props: {
		query?: string;
		onQueryChange?: (value: string) => void;
		searchPlaceholder?: string;
		filters?: ComponentChildren;
		meta?: ComponentChildren;
		actions?: ComponentChildren;
	}): preact.JSX.Element;

	export function Drawer(props: {
		open: boolean;
		title: string;
		badge?: ComponentChildren;
		onClose: () => void;
		footer?: ComponentChildren;
		children: ComponentChildren;
	}): preact.JSX.Element;

	export function SectionCard(props: {
		title: string;
		icon?: ComponentChildren;
		actions?: ComponentChildren;
		flush?: boolean;
		children: ComponentChildren;
	}): preact.JSX.Element;

	export function ErrorBanner(props: {
		error: unknown;
		onRetry?: () => void;
	}): preact.JSX.Element;

	export function EmptyState(props: { message: string }): preact.JSX.Element;

	export function FormField(props: {
		label: string;
		children: ComponentChildren;
	}): preact.JSX.Element;

	export interface TabItem {
		id: string;
		label: string;
		count?: number;
	}

	export function Tabs(props: {
		items: readonly TabItem[];
		active: string;
		onChange: (id: string) => void;
	}): preact.JSX.Element;

	export function useQueryTab<T extends string>(
		validTabs: readonly T[],
		defaultTab: T,
	): [T, (next: T) => void];

	export function ConfirmModal(props: {
		open: boolean;
		title: string;
		description: string;
		confirmLabel: string;
		busy?: boolean;
		onCancel: () => void;
		onConfirm: () => void;
	}): preact.JSX.Element | null;

	export const locale: Signal<Locale>;
	export function getLocale(): Locale;
	export function t(key: string, params?: Record<string, string | number>): string;
	export function errorText(err: unknown): string;
	export function formatDateTime(ts: number): string;
	export function formatNumber(val: number): string;

	export interface AppStreamCallbacks {
		onFrame: (frame: Record<string, unknown>) => void;
		onClose?: () => void;
		onError?: (message: string) => void;
	}

	export interface AppApiClient {
		request: <T = unknown>(
			subPath: string,
			init?: { method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; body?: unknown },
		) => Promise<T>;
		action: <T = unknown>(action: string, payload?: unknown) => Promise<T>;
		streamAction: (action: string, cb: AppStreamCallbacks) => { close: () => void };
	}

	export function createAppApi(appId: string): AppApiClient;
}
