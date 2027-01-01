import { describe, expect, it } from 'vitest';
import { hasHostLocalizedError, resolveErrorMessage } from '../error';

const mockSdkErrorText = (err: unknown): string => {
	if (err instanceof TypeError) return 'network_failed';
	if (err && typeof err === 'object' && 'code' in err) {
		if (err.code === 'gateway_timeout') return 'upstream_timeout';
		if (err.code === 'invalid_input') return 'invalid_params';
	}
	return 'unknown_error';
};

describe('shared ui error formatting', () => {
	it('preserves host localized messages for standard error codes and network TypeErrors', () => {
		const timeoutErr = { code: 'gateway_timeout', message: 'Docker request timed out' };
		expect(hasHostLocalizedError(timeoutErr)).toBe(true);
		expect(resolveErrorMessage(timeoutErr, mockSdkErrorText)).toBe('upstream_timeout');

		const netErr = new TypeError('Failed to fetch');
		expect(hasHostLocalizedError(netErr)).toBe(true);
		expect(resolveErrorMessage(netErr, mockSdkErrorText)).toBe('network_failed');
	});

	it('exposes real detail for bad_gateway and local validation Errors instead of falling back to unknown', () => {
		const gwErr = {
			code: 'bad_gateway',
			message: 'Get "https://index.docker.io/v1/search": connection reset by peer',
		};
		expect(hasHostLocalizedError(gwErr)).toBe(false);
		expect(resolveErrorMessage(gwErr, mockSdkErrorText)).toBe(gwErr.message);

		const bareHttp = { code: 'bad_gateway', message: 'HTTP 502' };
		expect(resolveErrorMessage(bareHttp, mockSdkErrorText)).toBe('unknown_error');

		const localErr = new Error('镜像名称格式无效（示例：nginx:alpine）');
		expect(hasHostLocalizedError(localErr)).toBe(false);
		expect(resolveErrorMessage(localErr, mockSdkErrorText)).toBe(
			'镜像名称格式无效（示例：nginx:alpine）',
		);

		expect(resolveErrorMessage(null, mockSdkErrorText)).toBe('unknown_error');
	});
});
