import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runUcodeScriptAsync, runUcodeScriptSync } from '../../../shared/test/ucode';
import {
	arrayBufferToBase64,
	buildRpcEndpoint,
	calcProgress,
	estimateEtaSecs,
	formatSpeedBytes,
	isConfigDirty,
	isValidDownloadDir,
	isValidProxyUrl,
	isValidSeedRatio,
	isValidSpeedLimit,
	parseCustomHeaders,
	parseDownloadLinks,
	validateConfigDraft,
	type Aria2Config,
} from '../src/logic';

const SCRIPT = path.resolve(__dirname, '../../root/usr/libexec/sight/aria2');
const LIB_DIR = path.resolve(__dirname, '../../root/usr/share/sight/aria2');

function runExec(action: string, payload?: unknown, env?: Record<string, string>) {
	return runUcodeScriptSync(SCRIPT, [action], payload, {
		SIGHT_ARIA2_MOCK: '1',
		SIGHT_ARIA2_LIB_DIR: LIB_DIR,
		...env,
	});
}

describe('sight-aria2 logic & ucode engine', () => {
	it('validates config fields, links, headers, progress, and RPC endpoint', () => {
		expect(isValidDownloadDir('/mnt/sda1/Downloads')).toBe(true);
		expect(isValidDownloadDir('/')).toBe(false);
		expect(isValidDownloadDir('/mnt/../etc')).toBe(false);
		expect(isValidDownloadDir('relative/path')).toBe(false);

		expect(isValidSpeedLimit('')).toBe(true);
		expect(isValidSpeedLimit('0')).toBe(true);
		expect(isValidSpeedLimit('10M')).toBe(true);
		expect(isValidSpeedLimit('512k')).toBe(true);
		expect(isValidSpeedLimit('10G')).toBe(false);

		expect(isValidSeedRatio('0.1')).toBe(true);
		expect(isValidSeedRatio('1.25')).toBe(true);
		expect(isValidSeedRatio('-1')).toBe(false);

		expect(isValidProxyUrl('http://127.0.0.1:7890')).toBe(true);
		expect(isValidProxyUrl('socks5://127.0.0.1:7890')).toBe(false);

		const links = parseDownloadLinks(
			'https://example.com/a.iso\nmagnet:?xt=urn:btih:0123456789abcdef\nhttps://example.com/a.iso\nnot-a-link',
		);
		expect(links.valid).toEqual([
			'https://example.com/a.iso',
			'magnet:?xt=urn:btih:0123456789abcdef',
		]);
		expect(links.invalid).toEqual(['not-a-link']);

		expect(parseCustomHeaders('Authorization: Bearer abc\nX-Custom: 1')).toEqual({
			headers: ['Authorization: Bearer abc', 'X-Custom: 1'],
			invalid: null,
		});
		expect(parseCustomHeaders('BadHeaderWithoutColon').invalid).toBe('BadHeaderWithoutColon');

		expect(calcProgress(512, 1024)).toBe(50);
		expect(calcProgress(0, 0)).toBe(0);
		expect(estimateEtaSecs(500, 1500, 250)).toBe(4);
		expect(estimateEtaSecs(1500, 1500, 250)).toBeNull();
		expect(formatSpeedBytes(0)).toBe('0 B/s');
		expect(formatSpeedBytes(1048576)).toBe('1.0 MiB/s');
		expect(buildRpcEndpoint(6800, '10.0.10.1')).toBe('http://10.0.10.1:6800/jsonrpc');
		expect(buildRpcEndpoint(6800, 'fd00::1')).toBe('http://[fd00::1]:6800/jsonrpc');
		expect(arrayBufferToBase64(new Uint8Array([65, 66, 67]).buffer)).toBe('QUJD');

		const baseCfg: Aria2Config = {
			enabled: true,
			download_dir: '/mnt/sda1/Downloads',
			rpc_port: 6800,
			rpc_allow_lan: true,
			rpc_secret: 'secret123456',
			max_concurrent_downloads: 5,
			max_connection_per_server: 16,
			split: 16,
			min_split_size_mb: 4,
			max_overall_download_limit: '',
			max_overall_upload_limit: '',
			disk_cache_mb: 32,
			file_allocation: 'none',
			continue_download: true,
			user_agent: 'Mozilla/5.0',
			bt_port: 6881,
			dht_port: 6881,
			enable_dht: true,
			bt_force_encryption: false,
			seed_ratio: '0.1',
			seed_time: 0,
			tracker_source: 'xiu2-best',
			tracker_custom_urls: '',
			tracker_schedule: 'daily',
			proxy_mode: 'system',
			proxy_url: '',
		};
		expect(validateConfigDraft(baseCfg)).toBeNull();
		expect(isConfigDirty(baseCfg, { ...baseCfg })).toBe(false);
		expect(isConfigDirty(baseCfg, { ...baseCfg, split: 8 })).toBe(true);
		expect(validateConfigDraft({ ...baseCfg, rpc_secret: '123' })?.field).toBe('rpc_secret');
		expect(
			validateConfigDraft({ ...baseCfg, proxy_mode: 'custom', proxy_url: '' })?.field,
		).toBe('proxy_url');
	});

	it('persists config with auto-generated secret, renders aria2.conf, manages cron, and cleans up', () => {
		const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sight-aria2-test-'));
		const dlDir = path.join(tmp, 'downloads');
		const cronFile = path.join(tmp, 'crontabs/root');
		const env = {
			SIGHT_ARIA2_DIR: path.join(tmp, 'etc'),
			SIGHT_ARIA2_RUN_DIR: path.join(tmp, 'run'),
			SIGHT_ARIA2_CRON_FILE: cronFile,
			SIGHT_ARIA2_DEFAULT_DIR: dlDir,
		};

		try {
			const cfg1 = JSON.parse(runExec('get-config', {}, env));
			expect(cfg1.rpc_secret.length).toBe(24);
			expect(cfg1.download_dir).toBe(dlDir);
			// 二次读取保持同一密钥，不会每次随机变更
			const cfg2 = JSON.parse(runExec('get-config', {}, env));
			expect(cfg2.rpc_secret).toBe(cfg1.rpc_secret);

			// 保存配置、渲染 aria2.conf 并同步每日 Tracker 定时任务
			const saved = JSON.parse(
				runExec(
					'save-config',
					{
						download_dir: dlDir,
						rpc_port: 6810,
						rpc_allow_lan: true,
						max_connection_per_server: 32, // 应被自动钳位至 aria2 上限 16
						max_overall_download_limit: '20M',
						proxy_mode: 'custom',
						proxy_url: 'http://127.0.0.1:7890',
						tracker_schedule: 'daily',
					},
					env,
				),
			);
			expect(saved.ok).toBe(true);
			const cfg3 = JSON.parse(runExec('get-config', {}, env));
			expect(cfg3.max_connection_per_server).toBe(16);
			expect(cfg3.rpc_port).toBe(6810);

			const confText = fs.readFileSync(path.join(tmp, 'run/aria2.conf'), 'utf8');
			expect(confText).toContain('rpc-listen-port=6810');
			expect(confText).toContain('rpc-listen-all=true');
			expect(confText).toContain('rpc-secret=' + cfg3.rpc_secret);
			expect(confText).toContain('max-connection-per-server=16');
			expect(confText).toContain('max-overall-download-limit=20M');
			expect(confText).toContain('all-proxy=http://127.0.0.1:7890');
			expect(fs.existsSync(path.join(tmp, 'etc/aria2.session'))).toBe(true);
			expect(fs.readFileSync(cronFile, 'utf8')).toContain(
				'20 4 * * * /usr/libexec/sight/aria2 update-trackers',
			);

			// 重新生成密钥
			const regen = JSON.parse(runExec('regenerate-secret', {}, env));
			expect(regen.ok).toBe(true);
			expect(regen.rpc_secret).not.toBe(cfg3.rpc_secret);
			expect(regen.rpc_secret.length).toBe(24);

			// 启停服务与日志查询
			expect(JSON.parse(runExec('service', { op: 'start' }, env)).ok).toBe(true);
			const stRunning = JSON.parse(runExec('status', {}, env));
			expect(stRunning.running).toBe(true);
			expect(stRunning.enabled).toBe(true);
			expect(JSON.parse(runExec('logs', { lines: 50 }, env)).lines.length).toBeGreaterThan(0);

			// 卸载清理不删除用户下载目录，仅停服与移除 cron / 运行配置
			fs.writeFileSync(path.join(dlDir, 'keep-me.bin'), 'user-data');
			expect(JSON.parse(runExec('cleanup', {}, env))).toEqual({ ok: true });
			expect(fs.existsSync(path.join(dlDir, 'keep-me.bin'))).toBe(true);
			expect(fs.existsSync(path.join(tmp, 'run/aria2.conf'))).toBe(false);
			expect(fs.readFileSync(cronFile, 'utf8')).not.toContain('sight-aria2-trackers');

			// 校验 manifest 契约
			const manifest = JSON.parse(
				fs.readFileSync(path.resolve(__dirname, '../../manifest.json'), 'utf8'),
			);
			expect(manifest.id).toBe('aria2');
			expect(manifest.arch).toBe('arch');
			expect(manifest.backend.streamActions).toEqual(['update_trackers']);
			expect(manifest.backend.cleanup).toEqual(['/usr/libexec/sight/aria2', 'cleanup']);
		} finally {
			fs.rmSync(tmp, { recursive: true, force: true });
		}
	});

	it('talks to JSON-RPC server for tasks/add/retry/safe-file-delete and streams tracker updates', async () => {
		const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sight-aria2-rpc-'));
		const dlDir = path.join(tmp, 'downloads');
		const outsideFile = path.join(tmp, 'outside-secret.txt');
		fs.mkdirSync(path.join(dlDir, 'album'), { recursive: true });
		const taskFile = path.join(dlDir, 'album', 'movie.mkv');
		fs.writeFileSync(taskFile, 'video-bytes');
		fs.writeFileSync(`${taskFile}.aria2`, 'ctrl');
		fs.writeFileSync(outsideFile, 'must-not-delete');

		const rpcCalls: Array<{ method: string; params: unknown[] }> = [];
		const addedUris: Array<{ uris: string[]; opts: Record<string, unknown> }> = [];
		let expectedToken = '';

		const server = http.createServer((req, res) => {
			if (req.url === '/trackers-bad') {
				res.writeHead(200, { 'Content-Type': 'text/html' });
				res.end('<html><body>blocked</body></html>');
				return;
			}
			if (req.url === '/trackers.txt') {
				res.writeHead(200, { 'Content-Type': 'text/plain' });
				res.end(
					[
						'# trackers',
						'udp://tracker.opentrackr.org:1337/announce',
						'https://tracker.example.com:443/announce',
						'udp://tracker.opentrackr.org:1337/announce',
						'not-a-tracker',
					].join('\n'),
				);
				return;
			}
			let body = '';
			req.on('data', chunk => {
				body += chunk;
			});
			req.on('end', () => {
				const parsed = JSON.parse(body) as {
					id: string;
					method: string;
					params: unknown[];
				};
				const handleOne = (method: string, params: unknown[]): unknown => {
					rpcCalls.push({ method, params });
					if (expectedToken && params[0] !== `token:${expectedToken}`) {
						throw new Error('Unauthorized');
					}
					const args = expectedToken ? params.slice(1) : params;
					switch (method) {
						case 'aria2.getGlobalStat':
							return {
								downloadSpeed: '2097152',
								uploadSpeed: '65536',
								numActive: '1',
								numWaiting: '0',
								numStopped: '1',
								numStoppedTotal: '1',
							};
						case 'aria2.getVersion':
							return { version: '1.37.0' };
						case 'aria2.tellActive':
							return [
								{
									gid: '0123456789abcdef',
									status: 'active',
									totalLength: '104857600',
									completedLength: '52428800',
									uploadLength: '0',
									downloadSpeed: '2097152',
									uploadSpeed: '0',
									connections: '8',
									numSeeders: '0',
									dir: dlDir,
									files: [
										{
											index: '1',
											path: taskFile,
											length: '104857600',
											completedLength: '52428800',
											selected: 'true',
											uris: [{ uri: 'https://cdn.example.com/movie.mkv' }],
										},
									],
								},
							];
						case 'aria2.tellWaiting':
							return [];
						case 'aria2.tellStopped':
							return [
								{
									gid: 'fedcba9876543210',
									status: 'error',
									totalLength: '1024',
									completedLength: '0',
									downloadSpeed: '0',
									uploadSpeed: '0',
									connections: '0',
									dir: dlDir,
									errorCode: '3',
									errorMessage: 'Resource not found',
									files: [
										{
											index: '1',
											path: '',
											length: '1024',
											completedLength: '0',
											selected: 'true',
											uris: [{ uri: 'https://cdn.example.com/retry.bin' }],
										},
									],
								},
							];
						case 'aria2.tellStatus': {
							const gid = args[0];
							if (gid === 'fedcba9876543210') {
								return {
									gid,
									status: 'error',
									dir: dlDir,
									files: [
										{
											index: '1',
											path: '',
											length: '1024',
											completedLength: '0',
											selected: 'true',
											uris: [{ uri: 'https://cdn.example.com/retry.bin' }],
										},
									],
								};
							}
							return {
								gid,
								status: 'active',
								dir: dlDir,
								files: [
									{
										index: '1',
										path: taskFile,
										length: '104857600',
										completedLength: '52428800',
										selected: 'true',
										uris: [{ uri: 'https://cdn.example.com/movie.mkv' }],
									},
									// 模拟异常路径穿越条目，安全校验必须跳过不删
									{
										index: '2',
										path: outsideFile,
										length: '10',
										completedLength: '10',
										selected: 'true',
										uris: [],
									},
								],
							};
						}
						case 'aria2.addUri':
							addedUris.push({
								uris: args[0] as string[],
								opts: (args[1] ?? {}) as Record<string, unknown>,
							});
							return '1111222233334444';
						case 'aria2.addTorrent':
							return 'aaaa1111bbbb2222';
						case 'aria2.changeGlobalOption':
						case 'aria2.forceRemove':
						case 'aria2.removeDownloadResult':
						case 'aria2.pauseAll':
							return 'OK';
						default:
							return 'OK';
					}
				};

				try {
					let result: unknown;
					if (parsed.method === 'system.multicall') {
						const calls = parsed.params[0] as Array<{ methodName: string; params: unknown[] }>;
						result = calls.map(c => [handleOne(c.methodName, c.params)]);
					} else {
						result = handleOne(parsed.method, parsed.params);
					}
					res.writeHead(200, { 'Content-Type': 'application/json' });
					res.end(JSON.stringify({ jsonrpc: '2.0', id: parsed.id, result }));
				} catch (err) {
					res.writeHead(200, { 'Content-Type': 'application/json' });
					res.end(
						JSON.stringify({
							jsonrpc: '2.0',
							id: parsed.id,
							error: { code: 1, message: String(err) },
						}),
					);
				}
			});
		});

		await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
		const addr = server.address();
		const port = typeof addr === 'object' && addr ? addr.port : 0;
		const rpcUrl = `http://127.0.0.1:${port}/jsonrpc`;

		const env = {
			SIGHT_ARIA2_MOCK: '1',
			SIGHT_ARIA2_LIB_DIR: LIB_DIR,
			SIGHT_ARIA2_DIR: path.join(tmp, 'etc'),
			SIGHT_ARIA2_RUN_DIR: path.join(tmp, 'run'),
			SIGHT_ARIA2_CRON_FILE: path.join(tmp, 'crontabs/root'),
			SIGHT_ARIA2_DEFAULT_DIR: dlDir,
			SIGHT_ARIA2_RPC_URL: rpcUrl,
			SIGHT_ARIA2_TRACKERS_XIU2_BEST: `http://127.0.0.1:${port}/trackers-bad,http://127.0.0.1:${port}/trackers.txt`,
		};

		try {
			const cfg = JSON.parse((await runUcodeScriptAsync(SCRIPT, ['get-config'], {}, env)).stdout);
			expectedToken = cfg.rpc_secret;
			await runUcodeScriptAsync(SCRIPT, ['service'], { op: 'start' }, env);

			// 1. 拉取任务与统计（单次 system.multicall）
			const tasksRes = JSON.parse((await runUcodeScriptAsync(SCRIPT, ['tasks'], {}, env)).stdout);
			expect(tasksRes.running).toBe(true);
			expect(tasksRes.global.download_speed).toBe(2097152);
			expect(tasksRes.active).toHaveLength(1);
			expect(tasksRes.active[0].name).toBe('movie.mkv');
			expect(tasksRes.stopped[0].error_message).toBe('Resource not found');

			// 2. 添加带 Cookie/Referer 的网盘直链 + 上传种子
			const addRes = JSON.parse(
				(
					await runUcodeScriptAsync(
						SCRIPT,
						['add-uri'],
						{
							uris: ['https://pan.example.com/dl/file.zip'],
							dir: dlDir,
							out: 'custom.zip',
							referer: 'https://pan.example.com/',
							cookie: 'sid=xyz',
							max_download_limit: '5M',
						},
						env,
					)
				).stdout,
			);
			expect(addRes.added).toBe(1);
			expect(addedUris[0]?.opts).toMatchObject({
				dir: dlDir,
				out: 'custom.zip',
				referer: 'https://pan.example.com/',
				header: ['Cookie: sid=xyz'],
				'max-download-limit': '5M',
			});

			const torRes = JSON.parse(
				(
					await runUcodeScriptAsync(
						SCRIPT,
						['add-torrent'],
						{ torrent_b64: 'ZDE6YTJl', dir: dlDir },
						env,
					)
				).stdout,
			);
			expect(torRes.gid).toBe('aaaa1111bbbb2222');

			// 3. 失败任务一键重试
			const retryRes = JSON.parse(
				(
					await runUcodeScriptAsync(
						SCRIPT,
						['task-action'],
						{ op: 'retry', gid: 'fedcba9876543210' },
						env,
					)
				).stdout,
			);
			expect(retryRes.new_gid).toBe('1111222233334444');

			// 4. 删除任务及文件：删除任务目录内文件与 .aria2 并清理空子目录，但拒绝越界删除 outsideFile
			const rmRes = JSON.parse(
				(
					await runUcodeScriptAsync(
						SCRIPT,
						['task-action'],
						{ op: 'remove_files', gid: '0123456789abcdef' },
						env,
					)
				).stdout,
			);
			expect(rmRes.deleted_files).toBe(1);
			expect(fs.existsSync(taskFile)).toBe(false);
			expect(fs.existsSync(`${taskFile}.aria2`)).toBe(false);
			expect(fs.existsSync(path.join(dlDir, 'album'))).toBe(false);
			expect(fs.existsSync(dlDir)).toBe(true);
			expect(fs.existsSync(outsideFile)).toBe(true);

			// 5. 流式更新 BT Tracker（跳过 HTML 拦截页，去重后写入 trackers.txt 并热生效）
			const { stdout } = await runUcodeScriptAsync(SCRIPT, ['update-trackers'], undefined, env);
			const frames = stdout
				.trim()
				.split('\n')
				.map(line => JSON.parse(line));
			const doneFrame = frames[frames.length - 1];
			expect(doneFrame.type).toBe('done');
			expect(doneFrame.data.count).toBe(2);
			expect(doneFrame.data.hot_applied).toBe(true);
			expect(
				rpcCalls.some(c => c.method === 'aria2.changeGlobalOption'),
			).toBe(true);
			const trackersText = fs.readFileSync(path.join(tmp, 'etc/trackers.txt'), 'utf8');
			expect(trackersText).toContain('udp://tracker.opentrackr.org:1337/announce');
			expect(trackersText).toContain('https://tracker.example.com:443/announce');
		} finally {
			server.close();
			fs.rmSync(tmp, { recursive: true, force: true });
		}
	});
});
