#!/usr/bin/env node
// 构建 Sight v1.0.0 外部应用前端：外部化宿主共享的 6 个 importmap 入口，输出到 <pkg>/dist/web/ 并生成 .gz。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { build } from 'vite';

export const SIGHT_SHARED_EXTERNALS = [
	'preact',
	'preact/hooks',
	'preact/jsx-runtime',
	'@preact/signals',
	'@sight/sdk',
	'@sight/sdk/lib',
];

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const APPS = ['sight-app-docker', 'sight-app-homeproxy', 'sight-app-adblock-fast'];

function precompressDir(dir) {
	let rawTotal = 0;
	let gzTotal = 0;
	let count = 0;
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			const sub = precompressDir(full);
			rawTotal += sub.rawTotal;
			gzTotal += sub.gzTotal;
			count += sub.count;
		} else if (/\.(js|css|json|svg)$/.test(entry.name)) {
			const buf = fs.readFileSync(full);
			const gz = zlib.gzipSync(buf, { level: 9 });
			fs.writeFileSync(`${full}.gz`, gz);
			rawTotal += buf.length;
			gzTotal += gz.length;
			count += 1;
		}
	}
	return { rawTotal, gzTotal, count };
}

function verifyExternals(pageJsPath, appName) {
	const code = fs.readFileSync(pageJsPath, 'utf8');
	const imports = [...code.matchAll(/from\s*["']([^"']+)["']/g)].map(m => m[1]);
	const allowed = new Set(SIGHT_SHARED_EXTERNALS);
	for (const spec of imports) {
		if (!spec.startsWith('./') && !spec.startsWith('../') && !allowed.has(spec)) {
			throw new Error(`${appName}: unexpected external import "${spec}"`);
		}
	}
	if (!imports.some(s => s === 'preact/jsx-runtime' || s === 'preact')) {
		throw new Error(`${appName}: preact runtime was not externalized properly`);
	}
	if (!imports.includes('@sight/sdk')) {
		throw new Error(`${appName}: @sight/sdk was not externalized properly`);
	}
}

async function buildApp(pkgName) {
	const pkgDir = path.join(ROOT, pkgName);
	const manifestPath = path.join(pkgDir, 'manifest.json');
	const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
	const outDir = path.join(pkgDir, 'dist', 'web');
	fs.rmSync(outDir, { recursive: true, force: true });
	fs.mkdirSync(outDir, { recursive: true });

	await build({
		configFile: false,
		root: path.join(pkgDir, 'ui'),
		logLevel: 'warn',
		esbuild: {
			jsx: 'automatic',
			jsxImportSource: 'preact',
			target: 'es2022',
		},
		build: {
			outDir,
			emptyOutDir: true,
			target: 'es2022',
			minify: 'esbuild',
			sourcemap: false,
			cssCodeSplit: false,
			lib: {
				entry: path.join(pkgDir, 'ui', 'src', 'main.tsx'),
				formats: ['es'],
				fileName: () => 'page.js',
			},
			rollupOptions: {
				external: SIGHT_SHARED_EXTERNALS,
				output: {
					chunkFileNames: 'chunk-[hash].js',
					assetFileNames: 'page.[ext]',
				},
			},
		},
	});

	// 复制增量 CSS（如 Vite 未从 JS 导入产出）与双语词典
	const cssSrc = path.join(pkgDir, 'ui', 'src', 'page.css');
	const cssDst = path.join(outDir, manifest.frontend.css || 'page.css');
	if (fs.existsSync(cssSrc) && !fs.existsSync(cssDst)) {
		fs.copyFileSync(cssSrc, cssDst);
	}
	for (const [, file] of Object.entries(manifest.frontend.locales || {})) {
		const src = path.join(pkgDir, 'ui', 'locales', file);
		if (!fs.existsSync(src)) {
			throw new Error(`${pkgName}: missing locale file ${src}`);
		}
		fs.copyFileSync(src, path.join(outDir, file));
	}

	verifyExternals(path.join(outDir, manifest.frontend.entry), pkgName);
	const stats = precompressDir(outDir);
	console.log(
		`OK ${pkgName} (${manifest.id}): ${stats.count} files, raw ${(stats.rawTotal / 1024).toFixed(1)} KiB, gzip ${(stats.gzTotal / 1024).toFixed(2)} KiB`,
	);
}

const targetArgs = process.argv.slice(2);
const targets = targetArgs.length > 0 ? targetArgs : APPS;
for (const pkg of targets) {
	await buildApp(pkg);
}
