// Sight Aria2 本机 JSON-RPC 2.0 客户端：
// 通过临时 0600 请求体文件调用 curl，避免 rpc-secret 暴露在进程命令行，并支持 system.multicall 单次批量查询。
'use strict';

import * as fs from 'fs';

let _rpc_seq = 0;

function create_rpc(c, paths) {
	function endpoint(cfg) {
		if (paths.RPC_URL_OVERRIDE && length(paths.RPC_URL_OVERRIDE) > 0)
			return paths.RPC_URL_OVERRIDE;
		return sprintf('http://127.0.0.1:%d/jsonrpc', cfg.rpc_port || 6800);
	}

	function post_json(cfg, payload, timeout_sec) {
		let curl = c.find_bin('curl');
		if (!curl)
			return { ok: false, error: 'curl is not available' };
		_rpc_seq += 1;
		c.mkdir_p(paths.RUN_DIR);
		let req_file = sprintf('%s/.rpc-%d-%d.json', paths.RUN_DIR, c.now_ms(), _rpc_seq);
		let body_str = sprintf('%J', payload);
		if (!c.write_file_atomic(req_file, body_str, 0o600))
			return { ok: false, error: 'Failed to prepare JSON-RPC payload' };

		let r = c.exec_capture([
			curl, '-fsS',
			'--noproxy', '*',
			'--connect-timeout', '2',
			'--max-time', '' + (timeout_sec || 5),
			'-H', 'Content-Type: application/json',
			'--data-binary', '@' + req_file,
			'--', endpoint(cfg),
		], { merge_stderr: true });
		c.safe_unlink(req_file);

		if (r.code != 0)
			return { ok: false, unreachable: true, error: trim(r.stdout) || ('RPC request failed (code ' + r.code + ')') };

		let parsed;
		try {
			parsed = json(trim(r.stdout));
		} catch (e) {
			return { ok: false, error: 'Invalid JSON-RPC response' };
		}
		if (type(parsed) != 'object')
			return { ok: false, error: 'Unexpected JSON-RPC response shape' };
		if (parsed.error) {
			let msg = (type(parsed.error) == 'object' && parsed.error.message) ? parsed.error.message : 'Aria2 RPC error';
			return { ok: false, rpc_code: parsed.error.code, error: msg };
		}
		return { ok: true, result: parsed.result };
	}

	function with_token(cfg, params) {
		let out = [];
		if (cfg.rpc_secret && length(cfg.rpc_secret) > 0)
			push(out, 'token:' + cfg.rpc_secret);
		for (let p in (params || []))
			push(out, p);
		return out;
	}

	function call(cfg, method, params, timeout_sec) {
		return post_json(cfg, {
			jsonrpc: '2.0',
			id: 'sight',
			method,
			params: with_token(cfg, params),
		}, timeout_sec);
	}

	// 单次 HTTP 往返执行多条 RPC 指令，降低 ARM 路由器频繁轮询的进程与调度开销
	function multicall(cfg, calls, timeout_sec) {
		let items = [];
		for (let item in calls) {
			push(items, {
				methodName: item.method,
				params: with_token(cfg, item.params || []),
			});
		}
		return post_json(cfg, {
			jsonrpc: '2.0',
			id: 'sight-multi',
			method: 'system.multicall',
			params: [items],
		}, timeout_sec);
	}

	return {
		call,
		multicall,
	};
}

return {
	create_rpc,
};
