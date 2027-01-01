import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const REPO_ROOT = path.resolve(__dirname, '../..');
export const SHARED_UCODE_DIR = path.join(REPO_ROOT, 'shared', 'ucode');

export function resolveUcodeBin(): string {
	if (process.env.UCODE_BIN && fs.existsSync(process.env.UCODE_BIN)) {
		return process.env.UCODE_BIN;
	}
	const cached = path.join(REPO_ROOT, '.cache', 'ucode', 'bin', 'ucode');
	if (fs.existsSync(cached)) {
		return cached;
	}
	return 'ucode';
}

export function runUcodeScriptSync(
	scriptPath: string,
	args: string[],
	payload?: unknown,
	env?: Record<string, string>,
): string {
	const bin = resolveUcodeBin();
	const hasPayload = payload !== undefined;
	const res = spawnSync(bin, ['-L', `${SHARED_UCODE_DIR}/*.uc`, scriptPath, ...args], {
		input: hasPayload ? JSON.stringify(payload) : undefined,
		stdio: [hasPayload ? 'pipe' : 'ignore', 'pipe', 'pipe'],
		encoding: 'utf8',
		env: {
			...process.env,
			SIGHT_UCODE_SHARED_DIR: SHARED_UCODE_DIR,
			...env,
		},
	});
	// 与 sightd exec.rs 一致：无参命令可能不读取 stdin 即返回 0，忽略管道写端 EPIPE
	const errCode = (res.error as NodeJS.ErrnoException | undefined)?.code;
	if (res.error && !(errCode === 'EPIPE' && res.status === 0)) {
		throw res.error;
	}
	if (res.status !== 0) {
		throw new Error(
			`ucode exited with code ${res.status ?? 'null'}: ${res.stdout || res.stderr}`,
		);
	}
	return res.stdout || '';
}

export function runUcodeScriptAsync(
	scriptPath: string,
	args: string[],
	payload?: unknown,
	env?: Record<string, string>,
): Promise<{ stdout: string; stderr: string }> {
	const bin = resolveUcodeBin();
	const hasPayload = payload !== undefined;
	return new Promise((resolve, reject) => {
		const child = spawn(bin, ['-L', `${SHARED_UCODE_DIR}/*.uc`, scriptPath, ...args], {
			env: {
				...process.env,
				SIGHT_UCODE_SHARED_DIR: SHARED_UCODE_DIR,
				...env,
			},
			stdio: [hasPayload ? 'pipe' : 'ignore', 'pipe', 'pipe'],
		});
		let stdout = '';
		let stderr = '';
		child.stdout?.setEncoding('utf8');
		child.stderr?.setEncoding('utf8');
		child.stdout?.on('data', chunk => {
			stdout += chunk;
		});
		child.stderr?.on('data', chunk => {
			stderr += chunk;
		});
		child.on('error', reject);
		child.on('close', code => {
			if (code === 0) {
				resolve({ stdout, stderr });
			} else {
				reject(new Error(`ucode exited with code ${code}: ${stdout || stderr}`));
			}
		});
		if (hasPayload && child.stdin) {
			child.stdin.on('error', (err: NodeJS.ErrnoException) => {
				if (err.code !== 'EPIPE') reject(err);
			});
			child.stdin.end(JSON.stringify(payload));
		}
	});
}

export function evalUcodeJson<T = unknown>(code: string, env?: Record<string, string>): T {
	const bin = resolveUcodeBin();
	const out = execFileSync(bin, ['-L', `${SHARED_UCODE_DIR}/*.uc`, '-e', code], {
		encoding: 'utf8',
		env: { ...process.env, ...env },
	});
	return JSON.parse(out) as T;
}
