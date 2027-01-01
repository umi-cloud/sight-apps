import { useCallback, useState } from 'preact/hooks';

export interface BusySetController {
	busyKeys: ReadonlySet<string>;
	anyBusy: boolean;
	isBusy: (key: string) => boolean;
	runBusy: <R>(key: string, fn: () => Promise<R>) => Promise<R>;
}

/** 细粒度并发操作忙态集合，避免全局单一 saving/busyId 在并发操作间互相清空。 */
export function useBusySet(): BusySetController {
	const [keys, setKeys] = useState<Set<string>>(() => new Set());

	const isBusy = useCallback((key: string) => keys.has(key), [keys]);

	const runBusy = useCallback(async <R,>(key: string, fn: () => Promise<R>): Promise<R> => {
		setKeys(prev => {
			const next = new Set(prev);
			next.add(key);
			return next;
		});
		try {
			return await fn();
		} finally {
			setKeys(prev => {
				if (!prev.has(key)) return prev;
				const next = new Set(prev);
				next.delete(key);
				return next;
			});
		}
	}, []);

	return {
		busyKeys: keys,
		anyBusy: keys.size > 0,
		isBusy,
		runBusy,
	};
}
