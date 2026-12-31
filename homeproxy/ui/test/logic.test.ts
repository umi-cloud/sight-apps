import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { validateHomeProxyConfig, type HomeProxyConfig } from '../src/logic';

const execFileAsync = promisify(execFile);

const SCRIPT = path.resolve(__dirname, '../../root/usr/libexec/sight/homeproxy');

function runExec(action: string, payload?: unknown, env?: Record<string, string>) {
	return execFileSync(SCRIPT, [action], {
		input: payload !== undefined ? JSON.stringify(payload) : '{}',
		encoding: 'utf8',
		env: { ...process.env, SIGHT_HOMEPROXY_MOCK: '1', ...env },
	});
}

describe('sight-homeproxy logic & mode-1 exec fixture', () => {
	it('validates port and required server when enabled', () => {
		const base: HomeProxyConfig = {
			enabled: true,
			routing_mode: 'gfwlist',
			proxy_mode: 'redirect_tproxy',
			outbound_type: 'vless',
			server: '',
			server_port: 443,
			uuid: 'u',
			ss_method: '2022-blake3-aes-128-gcm',
			sni: 'example.com',
			dns_domestic: '223.5.5.5',
			dns_remote: 'https://1.1.1.1/dns-query',
			clash_api_addr: '127.0.0.1:9090',
			adblock_ruleset: false,
		};
		expect(validateHomeProxyConfig(base)).toBe('error.server_required');
		expect(validateHomeProxyConfig({ ...base, server: 'edge.example.com', server_port: 70000 })).toBe(
			'error.invalid_port',
		);
		expect(validateHomeProxyConfig({ ...base, server: 'edge.example.com' })).toBeNull();
	});

	it('saves config, generates sing-box JSON & nftables rules, and streams NDJSON', () => {
		const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sight-hp-test-'));
		const env = {
			SIGHT_HOMEPROXY_DIR: path.join(tmp, 'etc'),
			SIGHT_HOMEPROXY_RUN_DIR: path.join(tmp, 'run'),
		};

		try {
			const saved = JSON.parse(
				runExec(
					'save-config',
					{
						enabled: true,
						routing_mode: 'bypass_cn',
						proxy_mode: 'redirect_tproxy',
						outbound_type: 'vless',
						server: 'proxy.example.com',
						server_port: 443,
						uuid: '11111111-2222-3333-4444-555555555555',
						sni: 'proxy.example.com',
						dns_domestic: '223.5.5.5',
						dns_remote: 'https://1.1.1.1/dns-query',
						clash_api_addr: '127.0.0.1:9090',
						adblock_ruleset: true,
					},
					env,
				),
			);
			expect(saved.ok).toBe(true);

			const applied = JSON.parse(runExec('apply', {}, env));
			expect(applied.ok).toBe(true);
			expect(applied.enabled).toBe(true);

			const singboxJson = JSON.parse(fs.readFileSync(applied.singbox_config, 'utf8'));
			expect(singboxJson.outbounds[0].server).toBe('proxy.example.com');
			expect(fs.readFileSync(applied.nft_rules, 'utf8')).toContain('table inet sight_homeproxy');

			const st = JSON.parse(runExec('status', {}, env));
			expect(st.running).toBe(true);
			expect(st.clash_api.reachable).toBe(true);

			// 验证 Shadowsocks 协议正确生成 method + password（不错误输出 uuid）
			runExec(
				'save-config',
				{
					enabled: true,
					routing_mode: 'global',
					proxy_mode: 'redirect_tproxy',
					outbound_type: 'shadowsocks',
					server: 'ss.example.com',
					server_port: 8388,
					uuid: 'ss-pass-123',
					ss_method: 'aes-256-gcm',
					sni: '',
					dns_domestic: '223.5.5.5',
					dns_remote: 'https://1.1.1.1/dns-query',
					clash_api_addr: '127.0.0.1:9090',
					adblock_ruleset: false,
				},
				env,
			);
			const ssApplied = JSON.parse(runExec('apply', {}, env));
			const ssCfg = JSON.parse(fs.readFileSync(ssApplied.singbox_config, 'utf8'));
			expect(ssCfg.outbounds[0].type).toBe('shadowsocks');
			expect(ssCfg.outbounds[0].method).toBe('aes-256-gcm');
			expect(ssCfg.outbounds[0].password).toBe('ss-pass-123');
			expect(ssCfg.outbounds[0].uuid).toBeUndefined();

			// 验证诊断动作
			const diag = JSON.parse(runExec('diagnose', {}, env));
			expect(diag.checks).toHaveLength(4);
			expect(diag.checks.every((c: { ok: boolean }) => c.ok)).toBe(true);

			// 验证 NDJSON 流输出
			const lines = runExec('update-rules', {}, env)
				.trim()
				.split('\n')
				.map(l => JSON.parse(l));
			expect(lines.some(f => f.type === 'progress')).toBe(true);
			expect(lines.some(f => f.type === 'log')).toBe(true);
			expect(lines[lines.length - 1].type).toBe('done');
		} finally {
			fs.rmSync(tmp, { recursive: true, force: true });
		}
	});

	it('downloads real ruleset files atomically over HTTP in non-mock mode', async () => {
		const server = http.createServer((req, res) => {
			if (req.url && req.url.endsWith('.srs')) {
				res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
				res.end(`SRS-DATA:${req.url}`);
			} else {
				res.writeHead(404);
				res.end('not found');
			}
		});
		await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
		const addr = server.address();
		const port = typeof addr === 'object' && addr ? addr.port : 0;
		const base = `http://127.0.0.1:${port}`;
		const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sight-hp-http-'));

		try {
			const { stdout: out } = await execFileAsync(SCRIPT, ['update-rules'], {
				encoding: 'utf8',
				env: {
					...process.env,
					SIGHT_HOMEPROXY_MOCK: '0',
					SIGHT_HOMEPROXY_DIR: path.join(tmp, 'etc'),
					SIGHT_HOMEPROXY_RUN_DIR: path.join(tmp, 'run'),
					SIGHT_HOMEPROXY_GEOSITE_BASE: base,
					SIGHT_HOMEPROXY_GEOIP_BASE: base,
				},
			});
			const frames = out
				.trim()
				.split('\n')
				.map(l => JSON.parse(l));
			expect(frames[frames.length - 1].type).toBe('done');
			expect(fs.readFileSync(path.join(tmp, 'etc/ruleset/geosite-cn.srs'), 'utf8')).toBe(
				'SRS-DATA:/geosite-cn.srs',
			);
			expect(fs.readFileSync(path.join(tmp, 'etc/ruleset/geoip-cn.srs'), 'utf8')).toBe(
				'SRS-DATA:/geoip-cn.srs',
			);
		} finally {
			server.close();
			fs.rmSync(tmp, { recursive: true, force: true });
		}
	});
});
