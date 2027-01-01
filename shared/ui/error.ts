// 统一微应用前端错误文案解析：
// - 宿主已本地化的标准错误码继续交由宿主 errorText 输出多语言文案；
// - bad_gateway、未映射错误码或本地表单校验 Error 携带真实 message 时直接透出，避免全部折叠成「发生未知错误」。

const HOST_LOCALIZED_CODES = new Set([
	'invalid_input',
	'unauthorized',
	'forbidden',
	'csrf_invalid',
	'not_found',
	'conflict',
	'payload_too_large',
	'unsupported_capability',
	'rate_limited',
	'gateway_timeout',
	'internal_error',
	'network_error',
]);

function extractDetailMessage(err: unknown): string | null {
	if (!err || typeof err !== 'object') return null;
	if ('message' in err && typeof err.message === 'string') {
		const msg = err.message.trim();
		if (msg && !/^HTTP\s+\d{3}$/.test(msg)) return msg;
	}
	return null;
}

export function hasHostLocalizedError(err: unknown): boolean {
	if (err instanceof TypeError) return true;
	if (err && typeof err === 'object' && 'code' in err && typeof err.code === 'string') {
		return HOST_LOCALIZED_CODES.has(err.code);
	}
	return false;
}

export function resolveErrorMessage(
	err: unknown,
	sdkErrorText: (err: unknown) => string,
): string {
	if (err instanceof TypeError) {
		return sdkErrorText(err);
	}
	if (err && typeof err === 'object' && 'code' in err && typeof err.code === 'string') {
		if (HOST_LOCALIZED_CODES.has(err.code)) {
			return sdkErrorText(err);
		}
		const detail = extractDetailMessage(err);
		if (detail) return detail;
		return sdkErrorText(err);
	}
	const detail = extractDetailMessage(err);
	if (detail) return detail;
	return sdkErrorText(err);
}
