import { useMemo, useRef } from 'preact/hooks';
import { useRequestSeq } from '@sight/sdk';

/**
 * 包装宿主 @sight/sdk 的 useRequestSeq，确保返回对象引用在重渲染间保持稳定，
 * 避免写入 useCallback/useEffect 依赖数组时触发无限请求循环。
 */
export function useStableRequestSeq(): {
	next: () => number;
	isCurrent: (seq: number) => boolean;
} {
	const raw = useRequestSeq();
	const ref = useRef(raw);
	ref.current = raw;
	return useMemo(
		() => ({
			next: () => ref.current.next(),
			isCurrent: (seq: number) => ref.current.isCurrent(seq),
		}),
		[],
	);
}
