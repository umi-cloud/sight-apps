import { useCallback, useRef, useState } from 'preact/hooks';

export interface DraftState<T> {
	saved: T | null;
	draft: T | null;
	dirty: boolean;
	/** 从服务端拉取最新快照：默认保留未保存的本地草稿，仅在 force=true 或当前干净时覆盖。 */
	syncFromServer: (next: T, force?: boolean) => void;
	/** 更新本地草稿并标记为脏状态。 */
	setDraft: (updater: T | ((prev: T) => T)) => void;
	/** 放弃未保存修改，回退到最近一次服务端快照。 */
	resetDraft: () => void;
	/** 提交成功后同时更新 saved 与 draft 并清除脏标记。 */
	markSaved: (next: T) => void;
}

export function useDraftConfig<T>(): DraftState<T> {
	const [saved, setSaved] = useState<T | null>(null);
	const [draft, setDraftInner] = useState<T | null>(null);
	const [dirty, setDirty] = useState(false);
	const dirtyRef = useRef(false);

	const syncFromServer = useCallback((next: T, force = false) => {
		setSaved(next);
		if (force || !dirtyRef.current) {
			setDraftInner(next);
			dirtyRef.current = false;
			setDirty(false);
		}
	}, []);

	const setDraft = useCallback((updater: T | ((prev: T) => T)) => {
		setDraftInner(prev => {
			if (typeof updater === 'function') {
				if (prev === null) return prev;
				return (updater as (p: T) => T)(prev);
			}
			return updater;
		});
		dirtyRef.current = true;
		setDirty(true);
	}, []);

	const resetDraft = useCallback(() => {
		setDraftInner(saved);
		dirtyRef.current = false;
		setDirty(false);
	}, [saved]);

	const markSaved = useCallback((next: T) => {
		setSaved(next);
		setDraftInner(next);
		dirtyRef.current = false;
		setDirty(false);
	}, []);

	return { saved, draft, dirty, syncFromServer, setDraft, resetDraft, markSaved };
}
