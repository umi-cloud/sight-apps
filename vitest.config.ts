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
			'sight-app-docker/ui/test/**/*.test.ts',
			'sight-app-homeproxy/ui/test/**/*.test.ts',
			'sight-app-adblock-fast/ui/test/**/*.test.ts',
		],
	},
});
