#!/usr/bin/env node
// 双语词典与调用点离线校验门禁：校验 en.json / zh-CN.json 键集一致、占位符一致、英文无中文、调用点无动态拼 Key 或孤儿键。
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const APPS = ['docker', 'homeproxy', 'adblock-fast', 'aria2'];

const CJK_RE = /[\u4e00-\u9fff]/;
const PLACEHOLDER_RE = /\{([a-zA-Z0-9_]+)\}/g;

function extractPlaceholders(str) {
	return [...str.matchAll(PLACEHOLDER_RE)].map(m => m[1]).sort();
}

function walkTsFiles(dir, out = []) {
	if (!fs.existsSync(dir)) return out;
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			walkTsFiles(full, out);
		} else if (/\.(ts|tsx)$/.test(entry.name)) {
			out.push(full);
		}
	}
	return out;
}

let errors = 0;
function fail(msg) {
	console.error(`ERROR: ${msg}`);
	errors += 1;
}

for (const pkg of APPS) {
	const locDir = path.join(ROOT, pkg, 'ui', 'locales');
	const enPath = path.join(locDir, 'en.json');
	const zhPath = path.join(locDir, 'zh-CN.json');

	if (!fs.existsSync(enPath) || !fs.existsSync(zhPath)) {
		fail(`${pkg}: missing en.json or zh-CN.json`);
		continue;
	}

	const en = JSON.parse(fs.readFileSync(enPath, 'utf8'));
	const zh = JSON.parse(fs.readFileSync(zhPath, 'utf8'));
	const enKeys = Object.keys(en);
	const zhKeys = Object.keys(zh);
	const enSet = new Set(enKeys);
	const zhSet = new Set(zhKeys);

	for (const k of enKeys) {
		if (!zhSet.has(k)) fail(`${pkg}: key "${k}" missing in zh-CN.json`);
		if (typeof en[k] !== 'string' || en[k].trim() === '') {
			fail(`${pkg}: empty value for "${k}" in en.json`);
		} else if (CJK_RE.test(en[k])) {
			fail(`${pkg}: CJK characters found in en.json key "${k}"`);
		}
	}
	for (const k of zhKeys) {
		if (!enSet.has(k)) fail(`${pkg}: key "${k}" missing in en.json`);
		if (typeof zh[k] !== 'string' || zh[k].trim() === '') {
			fail(`${pkg}: empty value for "${k}" in zh-CN.json`);
		}
	}
	for (const k of enKeys) {
		if (!zhSet.has(k)) continue;
		const pEn = extractPlaceholders(en[k]).join(',');
		const pZh = extractPlaceholders(zh[k]).join(',');
		if (pEn !== pZh) {
			fail(`${pkg}: placeholder mismatch on "${k}" (en=[${pEn}] vs zh-CN=[${pZh}])`);
		}
	}

	// 静态审计源码中的 tr('...') 调用点
	const srcFiles = walkTsFiles(path.join(ROOT, pkg, 'ui', 'src'));
	const usedKeys = new Set();
	for (const file of srcFiles) {
		const content = fs.readFileSync(file, 'utf8');
		// 禁止动态模板字符串拼接 key
		for (const m of content.matchAll(/\btr\(\s*`[^`]*\$\{/g)) {
			fail(`${pkg}: dynamic i18n key in ${path.relative(ROOT, file)}: ${m[0]}`);
		}
		for (const m of content.matchAll(/\btr\(\s*['"]([a-z0-9._-]+)['"]/g)) {
			const key = m[1];
			usedKeys.add(key);
			if (!enSet.has(key)) {
				fail(`${pkg}: unknown i18n key "${key}" in ${path.relative(ROOT, file)}`);
			}
		}
		// 也统计静态字符串映射表中引用的词典键（如 status -> key）
		for (const m of content.matchAll(/['"]([a-z0-9_]+\.[a-z0-9._-]+)['"]/g)) {
			if (enSet.has(m[1])) usedKeys.add(m[1]);
		}
	}
	for (const k of enKeys) {
		if (!usedKeys.has(k)) {
			fail(`${pkg}: unused orphan i18n key "${k}"`);
		}
	}

	// 校验 manifest.json 中的 nav.title 与 description 双语完备性
	const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, pkg, 'manifest.json'), 'utf8'));
	if (!manifest.nav?.title?.en || !manifest.nav?.title?.['zh-CN']) {
		fail(`${pkg}: manifest.json nav.title must provide both "en" and "zh-CN"`);
	}
	if (!manifest.description?.en || !manifest.description?.['zh-CN']) {
		fail(`${pkg}: manifest.json description must provide both "en" and "zh-CN"`);
	}
	console.log(`OK ${pkg}: ${enKeys.length} keys verified`);
}

if (errors > 0) {
	process.exit(1);
}
