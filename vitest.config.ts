import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	resolve: {
		alias: {
			'@sight/sdk/lib': path.resolve(__dirname, 'types/sight-sdk-lib.mock.ts'),
		},
	},
	test: {
		environment: 'node',
		include: [
			'shared/**/test/**/*.test.ts',
			'docker/ui/test/**/*.test.ts',
			'homeproxy/ui/test/**/*.test.ts',
			'adblock-fast/ui/test/**/*.test.ts',
			'aria2/ui/test/**/*.test.ts',
		],
	},
});
