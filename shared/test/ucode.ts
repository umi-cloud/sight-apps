import { execFileSync, spawn } from 'node:child_process';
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
	return execFileSync(bin, ['-L', `${SHARED_UCODE_DIR}/*.uc`, scriptPath, ...args], {
		input: payload !== undefined ? JSON.stringify(payload) : '{}',
		encoding: 'utf8',
		env: {
			...process.env,
			SIGHT_UCODE_SHARED_DIR: SHARED_UCODE_DIR,
			...env,
		},
	});
}

export function runUcodeScriptAsync(
	scriptPath: string,
	args: string[],
	payload?: unknown,
	env?: Record<string, string>,
): Promise<{ stdout: string; stderr: string }> {
	const bin = resolveUcodeBin();
	return new Promise((resolve, reject) => {
		const child = spawn(bin, ['-L', `${SHARED_UCODE_DIR}/*.uc`, scriptPath, ...args], {
			env: {
				...process.env,
				SIGHT_UCODE_SHARED_DIR: SHARED_UCODE_DIR,
				...env,
			},
			stdio: ['pipe', 'pipe', 'pipe'],
		});
		let stdout = '';
		let stderr = '';
		child.stdout.setEncoding('utf8');
		child.stderr.setEncoding('utf8');
		child.stdout.on('data', chunk => {
			stdout += chunk;
		});
		child.stderr.on('data', chunk => {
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
		child.stdin.end(payload !== undefined ? JSON.stringify(payload) : '{}');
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
