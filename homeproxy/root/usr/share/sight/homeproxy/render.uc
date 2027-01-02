// Sight HomeProxy sing-box JSON 与 nftables 规则渲染器：
// - 完整支持 VLESS Reality/Vision、VMess、Trojan、Shadowsocks、Hysteria2（含 obfs/ALPN）与 urltest 自动故障切换
// - 自动跟随 Adblock-Fast 规则集存在状态、gfwlist 路由/DNS 对称分流、QUIC 代理侧阻断与 IPv4/IPv6 设备边界一致
// - 先写入临时文件并通过 sing-box check / nft -c -f 校验后再原子替换生产文件
'use strict';

import * as fs from 'fs';

function create_renderer(c, paths, storage, parser) {
	function is_ipv4(s) {
		return type(s) == 'string' && !!match(s, /^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$/);
	}

	function is_ipv6(s) {
		return type(s) == 'string' && index(s, ':') >= 0 && !!match(s, /^[0-9a-fA-F:.]+$/);
	}

	function is_ip_literal(s) {
		return is_ipv4(s) || is_ipv6(s);
	}

	function parse_dns_server(raw, tag, detour) {
		let spec = trim(raw || '');
		let out = { type: 'udp', tag, server: '223.5.5.5', server_port: 53 };
		if (length(spec) == 0)
			return out;

		if (substr(spec, 0, 8) == 'https://') {
			let rest = substr(spec, 8);
			let slash = index(rest, '/');
			let hostport = (slash >= 0) ? substr(rest, 0, slash) : rest;
			let path_val = (slash >= 0) ? substr(rest, slash) : '/dns-query';
			let hp = parser.parse_host_port(hostport, 443);
			if (hp) {
				out = { type: 'https', tag, server: hp.host, server_port: hp.port, path: path_val };
			}
		} else if (substr(spec, 0, 6) == 'tls://') {
			let hp = parser.parse_host_port(substr(spec, 6), 853);
			if (hp)
				out = { type: 'tls', tag, server: hp.host, server_port: hp.port };
		} else {
			let rest = replace(spec, /^udp:\/\//, '');
			let hp = parser.parse_host_port(rest, 53);
			if (hp)
				out = { type: 'udp', tag, server: hp.host, server_port: hp.port };
		}

		if (detour && length(detour) > 0)
			out.detour = detour;
		else
			out.routing_mark = 256;
		return out;
	}

	function parse_csv_tokens(raw) {
		let out = [];
		let seen = {};
		if (type(raw) != 'string' || length(trim(raw)) == 0)
			return out;
		for (let item in split(raw, /[[:space:],;]+/)) {
			let v = trim(item);
			if (length(v) == 0)
				continue;
			if (match(v, /^[a-zA-Z0-9._:\/-]+$/) && !seen[v]) {
				seen[v] = true;
				push(out, v);
			}
		}
		return out;
	}

	function parse_ipv4_entries(raw) {
		let out = [];
		let seen = {};
		if (type(raw) != 'string' || length(trim(raw)) == 0)
			return out;
		for (let item in split(raw, /[[:space:],;]+/)) {
			let v = trim(item);
			if (length(v) == 0 || seen[v])
				continue;
			let m = match(v, /^([0-9]+\.[0-9]+\.[0-9]+\.[0-9]+)(\/([0-9]{1,2}))?$/);
			if (!m)
				continue;
			if (m[3]) {
				let pfx = int(m[3]);
				if (pfx < 0 || pfx > 32)
					continue;
			}
			seen[v] = true;
			push(out, v);
		}
		return out;
	}

	function parse_ip_entries(raw) {
		let ipv4 = [];
		let cidrs = [];
		let seen = {};
		if (type(raw) != 'string' || length(trim(raw)) == 0)
			return { ipv4, cidrs };
		for (let item in split(raw, /[[:space:],;]+/)) {
			let v = trim(item);
			if (length(v) == 0 || seen[v])
				continue;
			let m4 = match(v, /^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})(\/([0-9]{1,2}))?$/);
			if (m4) {
				let bad = false;
				for (let i = 1; i <= 4; i++) {
					if (int(m4[i]) > 255)
						bad = true;
				}
				if (m4[6] != null && length(m4[6]) > 0) {
					let pfx = int(m4[6]);
					if (pfx < 0 || pfx > 32)
						bad = true;
				}
				if (!bad) {
					seen[v] = true;
					push(ipv4, v);
					push(cidrs, index(v, '/') >= 0 ? v : (v + '/32'));
				}
				continue;
			}
			if (index(v, ':') >= 0 && match(v, /^[0-9a-fA-F:]+(\/[0-9]{1,3})?$/)) {
				let slash = index(v, '/');
				let pfx_ok = true;
				if (slash >= 0) {
					let pfx = int(substr(v, slash + 1));
					if (pfx < 0 || pfx > 128)
						pfx_ok = false;
				}
				if (pfx_ok) {
					seen[v] = true;
					push(cidrs, slash >= 0 ? v : (v + '/128'));
				}
			}
		}
		return { ipv4, cidrs };
	}

	function to_cidr_list(ips) {
		let out = [];
		for (let ip in ips)
			push(out, index(ip, '/') >= 0 ? ip : (ip + '/32'));
		return out;
	}

	function resolve_active_target(cfg, nodes) {
		let target = {
			type: cfg.outbound_type,
			server: replace(trim(cfg.server || ''), /^\[(.*)\]$/, '$1'),
			server_port: cfg.server_port,
			secret: cfg.uuid,
			ss_method: cfg.ss_method,
			sni: cfg.sni,
			security: '',
			flow: '',
			pbk: '',
			sid: '',
			fp: '',
			transport: 'tcp',
			path: '',
			host: '',
			alpn: '',
			obfs: '',
			obfs_password: '',
			insecure: false,
		};
		if (length(cfg.active_node) > 0) {
			for (let n in nodes) {
				if (n.id == cfg.active_node) {
					target = n;
					break;
				}
			}
		}
		return target;
	}

	function build_proxy_outbound(node, outbound_tag) {
		let tag = outbound_tag || 'proxy';
		let otype = node.type || 'vless';
		let srv = node.server || '';
		let port = int(node.server_port || 443);
		let secret = node.secret || '';
		let sni = (node.sni && length(node.sni) > 0) ? node.sni : srv;
		let sec = lc(trim(node.security || ''));
		let tr = lc(trim(node.transport || 'tcp'));
		let alpn_list = parse_csv_tokens(node.alpn || '');

		let attach_tls = (obj, eff_sec) => {
			if (eff_sec == 'reality' && node.pbk && length(node.pbk) > 0) {
				obj.tls = {
					enabled: true,
					server_name: sni,
					utls: { enabled: true, fingerprint: (node.fp && length(node.fp) > 0) ? node.fp : 'chrome' },
					reality: { enabled: true, public_key: node.pbk, short_id: node.sid || '' },
				};
				if (length(alpn_list) > 0)
					obj.tls.alpn = alpn_list;
			} else if (eff_sec == 'tls') {
				let tls = { enabled: true, server_name: sni };
				if (node.insecure === true)
					tls.insecure = true;
				if (node.fp && length(node.fp) > 0)
					tls.utls = { enabled: true, fingerprint: node.fp };
				if (length(alpn_list) > 0)
					tls.alpn = alpn_list;
				obj.tls = tls;
			}
		};

		let attach_transport = (obj) => {
			if (tr == 'ws') {
				let t = { type: 'ws', path: (node.path && length(node.path) > 0) ? node.path : '/' };
				if (node.host && length(node.host) > 0)
					t.headers = { Host: node.host };
				obj.transport = t;
			} else if (tr == 'grpc') {
				obj.transport = { type: 'grpc', service_name: node.path || '' };
			} else if (tr == 'httpupgrade') {
				let t = { type: 'httpupgrade', path: (node.path && length(node.path) > 0) ? node.path : '/' };
				if (node.host && length(node.host) > 0)
					t.host = node.host;
				obj.transport = t;
			}
		};

		if (otype == 'shadowsocks') {
			return {
				type: 'shadowsocks',
				tag,
				server: srv,
				server_port: port,
				method: (node.ss_method && length(node.ss_method) > 0) ? node.ss_method : '2022-blake3-aes-128-gcm',
				password: secret,
			};
		}
		if (otype == 'trojan') {
			let obj = { type: 'trojan', tag, server: srv, server_port: port, password: secret };
			attach_tls(obj, sec || 'tls');
			attach_transport(obj);
			return obj;
		}
		if (otype == 'hysteria2') {
			let obj = { type: 'hysteria2', tag, server: srv, server_port: port, password: secret };
			if (node.obfs == 'salamander' && node.obfs_password && length(node.obfs_password) > 0)
				obj.obfs = { type: 'salamander', password: node.obfs_password };
			attach_tls(obj, 'tls');
			return obj;
		}
		if (otype == 'vmess') {
			let obj = { type: 'vmess', tag, server: srv, server_port: port, uuid: secret, security: 'auto' };
			attach_tls(obj, sec || 'none');
			attach_transport(obj);
			return obj;
		}
		// 默认 VLESS
		let obj = { type: 'vless', tag, server: srv, server_port: port, uuid: secret };
		if (node.flow && length(node.flow) > 0)
			obj.flow = node.flow;
		let eff_sec = sec || ((node.pbk && length(node.pbk) > 0) ? 'reality' : 'tls');
		attach_tls(obj, eff_sec);
		attach_transport(obj);
		return obj;
	}

	// 从 geoip-cn.srs 反编译提取 CN IPv4 CIDR 列表供内核态 nftables 集合直通（保留硬件 Flow Offload）
	function refresh_cn_ipv4_cache(force) {
		let srs = paths.RULESET_DIR + '/geoip-cn.srs';
		let srs_st = fs.stat(srs);
		if (!srs_st || srs_st.size <= 0)
			return false;
		if (paths.MOCK_MODE || !c.is_executable(paths.SINGBOX_BIN))
			return false;
		let txt_st = fs.stat(paths.CN_IPV4_FILE);
		if (!force && txt_st && txt_st.size > 0 && txt_st.mtime >= srs_st.mtime)
			return true;

		let tmp_json = sprintf('%s/.geoip-cn.%d.json', paths.RUN_DIR, c.now_sec());
		c.mkdir_p(paths.RUN_DIR);
		let ok = false;
		let rc = c.exec_status([paths.SINGBOX_BIN, 'rule-set', 'decompile', srs, '-o', tmp_json]);
		if (rc == 0) {
			let parsed = c.read_json_file(tmp_json, null);
			let cidrs = [];
			if (type(parsed) == 'object' && type(parsed.rules) == 'array') {
				for (let r in parsed.rules) {
					if (type(r) != 'object' || type(r.ip_cidr) != 'array')
						continue;
					for (let entry in r.ip_cidr) {
						if (type(entry) == 'string' && index(entry, ':') < 0)
							push(cidrs, entry);
					}
				}
			}
			if (length(cidrs) > 0)
				ok = c.write_file_atomic(paths.CN_IPV4_FILE, join(', ', cidrs) + '\n', 0o644);
		}
		c.safe_unlink(tmp_json);
		return ok;
	}

	function build_artifacts_content(cfg, nodes) {
		let target = resolve_active_target(cfg, nodes);
		let outbounds = [];
		let server_ipv4_seen = {};
		let server_ipv4s = [];
		let collect_server_ip = (srv) => {
			if (is_ipv4(srv) && !server_ipv4_seen[srv]) {
				server_ipv4_seen[srv] = true;
				push(server_ipv4s, srv);
			}
		};

		let has_valid_server = false;
		if (cfg.outbound_mode == 'urltest') {
			let candidates = [];
			let seen_id = {};
			if (length(cfg.active_node) > 0) {
				for (let n in nodes) {
					if (n.id == cfg.active_node && length(trim(n.server || '')) > 0) {
						push(candidates, n);
						seen_id[n.id] = true;
						break;
					}
				}
			}
			for (let n in nodes) {
				if (length(candidates) >= 64)
					break;
				if (!seen_id[n.id] && length(trim(n.server || '')) > 0) {
					push(candidates, n);
					seen_id[n.id] = true;
				}
			}
			if (length(candidates) >= 2) {
				let member_tags = [];
				let member_obs = [];
				for (let i = 0; i < length(candidates); i++) {
					let mtag = 'proxy-node-' + i;
					push(member_tags, mtag);
					push(member_obs, build_proxy_outbound(candidates[i], mtag));
					collect_server_ip(candidates[i].server);
				}
				push(outbounds, {
					type: 'urltest',
					tag: 'proxy',
					outbounds: member_tags,
					url: 'https://www.gstatic.com/generate_204',
					interval: '5m',
					tolerance: 50,
				});
				for (let ob in member_obs)
					push(outbounds, ob);
				has_valid_server = true;
			} else if (length(candidates) == 1) {
				push(outbounds, build_proxy_outbound(candidates[0], 'proxy'));
				collect_server_ip(candidates[0].server);
				has_valid_server = true;
			}
		}
		if (length(outbounds) == 0) {
			push(outbounds, build_proxy_outbound(target, 'proxy'));
			collect_server_ip(target.server);
			has_valid_server = length(trim(target.server || '')) > 0;
		}
		// 将全部已保存节点的 IPv4 一并纳入直通绕过集合，防止本机 output 链拦截非活跃节点测速或造成回环
		for (let n in nodes) {
			if (length(server_ipv4s) >= 128)
				break;
			collect_server_ip(n.server);
		}
		push(outbounds, { type: 'direct', tag: 'direct' });

		let direct_list = parse_csv_tokens(cfg.direct_domains);
		let proxy_list = parse_csv_tokens(cfg.proxy_domains);
		let direct_ip_parsed = parse_ip_entries(cfg.direct_ips);
		let proxy_ip_parsed = parse_ip_entries(cfg.proxy_ips);
		let direct_ipv4 = direct_ip_parsed.ipv4;
		let direct_cidrs = direct_ip_parsed.cidrs;
		let proxy_ipv4 = proxy_ip_parsed.ipv4;
		let proxy_cidrs = proxy_ip_parsed.cidrs;
		let device_ips = parse_ipv4_entries(cfg.device_ips);
		let ipv6_dns_mode = cfg.ipv6_dns_mode || 'proxy_ipv4_only';
		let block_proxy_aaaa = (ipv6_dns_mode == 'proxy_ipv4_only');
		let block_all_aaaa = (ipv6_dns_mode == 'ipv4_only');
		let allow_lan = cfg.allow_lan === true;

		// 自动跟随 Adblock-Fast 启用状态：只要规则集文件存在且非空即自动加载，消除双开关脑裂
		let rule_sets = [];
		let has_adblock = false;
		let ab_srs = paths.RULESET_DIR + '/adblock.srs';
		let ab_json = paths.RULESET_DIR + '/adblock.json';
		if (fs.stat(ab_srs) && fs.stat(ab_srs).size > 0) {
			push(rule_sets, { tag: 'adblock', type: 'local', format: 'binary', path: ab_srs });
			has_adblock = true;
		} else if (fs.stat(ab_json) && fs.stat(ab_json).size > 0) {
			push(rule_sets, { tag: 'adblock', type: 'local', format: 'source', path: ab_json });
			has_adblock = true;
		}

		let has_geosite_cn = !!(fs.stat(paths.RULESET_DIR + '/geosite-cn.srs') && fs.stat(paths.RULESET_DIR + '/geosite-cn.srs').size > 0);
		if (has_geosite_cn)
			push(rule_sets, { tag: 'geosite-cn', type: 'local', format: 'binary', path: paths.RULESET_DIR + '/geosite-cn.srs' });

		let has_geoip_cn = !!(fs.stat(paths.RULESET_DIR + '/geoip-cn.srs') && fs.stat(paths.RULESET_DIR + '/geoip-cn.srs').size > 0);
		if (has_geoip_cn)
			push(rule_sets, { tag: 'geoip-cn', type: 'local', format: 'binary', path: paths.RULESET_DIR + '/geoip-cn.srs' });

		let has_geosite_noncn = !!(fs.stat(paths.RULESET_DIR + '/geosite-geolocation-!cn.srs') && fs.stat(paths.RULESET_DIR + '/geosite-geolocation-!cn.srs').size > 0);
		if (has_geosite_noncn)
			push(rule_sets, { tag: 'geosite-geolocation-!cn', type: 'local', format: 'binary', path: paths.RULESET_DIR + '/geosite-geolocation-!cn.srs' });

		// DNS 服务器组装：sing-box 1.14 要求域名型 DoH/DoT 在自身显式指定 domain_resolver，补充 IP 引导解析器避免循环依赖
		let dns_remote = parse_dns_server(cfg.dns_remote, 'dns-remote', 'proxy');
		let dns_domestic = parse_dns_server(cfg.dns_domestic, 'dns-domestic', null);
		let dns_local = { type: 'udp', tag: 'dns-local', server: '127.0.0.1', server_port: 53, routing_mark: 256 };
		let dns_servers = [dns_remote, dns_domestic, dns_local];
		let default_resolver = 'dns-domestic';
		if (!is_ip_literal(dns_domestic.server)) {
			push(dns_servers, { type: 'udp', tag: 'dns-bootstrap', server: '223.5.5.5', server_port: 53, routing_mark: 256 });
			default_resolver = 'dns-bootstrap';
			dns_domestic.domain_resolver = 'dns-bootstrap';
		}
		if (!is_ip_literal(dns_remote.server)) {
			dns_remote.domain_resolver = default_resolver;
		}

		// 屏蔽走代理域名的 AAAA 以及 Apple 设备的 SVCB/HTTPS(64/65) 记录，防止 ipv6hint 与 h3 泄漏
		let block_qtypes = ['AAAA', 64, 65];
		let dns_rules = [
			{ domain_suffix: ['lan', 'local', 'arpa'], server: 'dns-local' },
			// 局域网无后缀短主机名（DHCP 设备名）交给本地 dnsmasq 解析，避免发往公网 DNS
			{ domain_regex: ['^[^.]+$'], server: 'dns-local' },
		];
		if (has_adblock)
			push(dns_rules, { rule_set: 'adblock', action: 'predefined', rcode: 'NXDOMAIN' });
		if (block_all_aaaa)
			push(dns_rules, { query_type: block_qtypes, action: 'predefined', rcode: 'NOERROR' });
		if (length(direct_list) > 0)
			push(dns_rules, { domain_suffix: direct_list, server: 'dns-domestic' });
		if (length(proxy_list) > 0) {
			if (block_proxy_aaaa && cfg.routing_mode != 'direct')
				push(dns_rules, { domain_suffix: proxy_list, query_type: block_qtypes, action: 'predefined', rcode: 'NOERROR' });
			push(dns_rules, { domain_suffix: proxy_list, server: 'dns-remote' });
		}

		let dns_final = 'dns-remote';
		if (cfg.routing_mode == 'direct') {
			dns_final = 'dns-domestic';
		} else if (cfg.routing_mode == 'gfwlist' && has_geosite_noncn) {
			// gfwlist 模式下 DNS 与路由对称：仅境外规则集走远程 DNS，国内与未收录域名走本地解析取最优 CDN 与 IPv6
			if (block_proxy_aaaa)
				push(dns_rules, { rule_set: 'geosite-geolocation-!cn', query_type: block_qtypes, action: 'predefined', rcode: 'NOERROR' });
			push(dns_rules, { rule_set: 'geosite-geolocation-!cn', server: 'dns-remote' });
			dns_final = 'dns-domestic';
		} else if (cfg.routing_mode != 'global' && has_geosite_cn) {
			push(dns_rules, { rule_set: 'geosite-cn', server: 'dns-domestic' });
			if (block_proxy_aaaa)
				push(dns_rules, { query_type: block_qtypes, action: 'predefined', rcode: 'NOERROR' });
		} else if (block_proxy_aaaa) {
			push(dns_rules, { query_type: block_qtypes, action: 'predefined', rcode: 'NOERROR' });
		}

		let inbounds = [];
		if (cfg.proxy_mode == 'tun') {
			push(inbounds, {
				type: 'tun',
				tag: 'tun-in',
				interface_name: 'singtun0',
				address: ['172.19.0.1/30'],
				auto_route: true,
				strict_route: false,
				route_exclude_address: [
					'10.0.0.0/8',
					'100.64.0.0/10',
					'172.16.0.0/12',
					'192.168.0.0/16',
					'169.254.0.0/16',
					'224.0.0.0/4',
					'255.255.255.255/32',
					'fc00::/7',
					'fe80::/10',
				],
			});
		} else {
			// 混合透明代理：TCP 走 NAT Redirect（免疫 Docker br_netfilter 且零 TUN 开销），UDP 走 TProxy
			push(inbounds, {
				type: 'redirect',
				tag: 'redirect-in',
				listen: '::',
				listen_port: 7892,
			});
			push(inbounds, {
				type: 'tproxy',
				tag: 'tproxy-in',
				listen: '::',
				listen_port: 7893,
				network: 'udp',
			});
		}
		push(inbounds, { type: 'direct', tag: 'dns-in', listen: '::', listen_port: 5353 });
		push(inbounds, {
			type: 'mixed',
			tag: 'mixed-in',
			listen: allow_lan ? '::' : '127.0.0.1',
			listen_port: 7890,
		});

		let route_rules = [
			// dns-in 先直接 hijack-dns 跳过 sniff 降低热路径开销，再用 protocol:dns 兜底 TUN 透传的 53 端口流量
			{ inbound: 'dns-in', action: 'hijack-dns' },
			{ action: 'sniff' },
			{ protocol: 'dns', action: 'hijack-dns' },
			// 本机回环访问 :7890 供规则集/订阅/镜像搜索回退直走 proxy；开启局域网共享后，LAN 设备接入 :7890 走下方完整分流规则
			allow_lan
				? { inbound: 'mixed-in', source_ip_cidr: ['127.0.0.0/8', '::1/128'], outbound: 'proxy' }
				: { inbound: 'mixed-in', outbound: 'proxy' },
		];
		// TUN 模式下于路由层显式落实设备白/黑名单（含 CIDR）
		if (cfg.proxy_mode == 'tun' && length(device_ips) > 0) {
			let cidrs = to_cidr_list(device_ips);
			if (cfg.device_mode == 'blacklist')
				push(route_rules, { source_ip_cidr: cidrs, outbound: 'direct' });
			else if (cfg.device_mode == 'whitelist')
				push(route_rules, { source_ip_cidr: cidrs, invert: true, outbound: 'direct' });
		}
		if (has_adblock)
			push(route_rules, { rule_set: 'adblock', action: 'reject' });
		let block_quic = cfg.block_quic !== false;
		if (length(direct_list) > 0)
			push(route_rules, { domain_suffix: direct_list, outbound: 'direct' });
		if (length(proxy_list) > 0) {
			if (block_quic && cfg.routing_mode != 'direct')
				push(route_rules, { domain_suffix: proxy_list, protocol: 'quic', action: 'reject' });
			push(route_rules, { domain_suffix: proxy_list, outbound: 'proxy' });
		}
		if (length(direct_cidrs) > 0)
			push(route_rules, { ip_cidr: direct_cidrs, outbound: 'direct' });
		if (length(proxy_cidrs) > 0) {
			if (block_quic && cfg.routing_mode != 'direct')
				push(route_rules, { ip_cidr: proxy_cidrs, protocol: 'quic', action: 'reject' });
			push(route_rules, { ip_cidr: proxy_cidrs, outbound: 'proxy' });
		}

		let route_final = 'proxy';
		if (cfg.routing_mode == 'direct') {
			route_final = 'direct';
		} else if (cfg.routing_mode == 'global') {
			route_final = 'proxy';
		} else if (cfg.routing_mode == 'bypass_cn') {
			route_final = 'proxy';
			let cn_sets = [];
			if (has_geosite_cn) push(cn_sets, 'geosite-cn');
			if (has_geoip_cn) push(cn_sets, 'geoip-cn');
			if (length(cn_sets) > 0)
				push(route_rules, { rule_set: cn_sets, outbound: 'direct' });
		} else {
			// gfwlist：具备 geolocation-!cn 规则集时仅代理境外域名并直连兜底；
			// 尚未下载规则集时回落到 proxy 兜底（若有 CN 规则集先绕过大陆），避免首次启用后境外站点全部直连超时
			if (has_geosite_noncn) {
				if (block_quic)
					push(route_rules, { rule_set: 'geosite-geolocation-!cn', protocol: 'quic', action: 'reject' });
				push(route_rules, { rule_set: 'geosite-geolocation-!cn', outbound: 'proxy' });
				route_final = 'direct';
			} else {
				let cn_sets = [];
				if (has_geosite_cn) push(cn_sets, 'geosite-cn');
				if (has_geoip_cn) push(cn_sets, 'geoip-cn');
				if (length(cn_sets) > 0)
					push(route_rules, { rule_set: cn_sets, outbound: 'direct' });
				route_final = 'proxy';
			}
		}
		push(route_rules, { ip_is_private: true, outbound: 'direct' });
		if (block_quic && route_final == 'proxy')
			push(route_rules, { protocol: 'quic', action: 'reject' });

		let route_block = {
			rules: route_rules,
			final: route_final,
			auto_detect_interface: true,
			default_mark: 256,
			default_domain_resolver: default_resolver,
		};
		if (length(rule_sets) > 0)
			route_block.rule_set = rule_sets;

		let singbox_doc = {
			log: { level: 'warn', timestamp: true },
			dns: {
				servers: dns_servers,
				rules: dns_rules,
				final: dns_final,
				strategy: block_all_aaaa ? 'ipv4_only' : 'prefer_ipv4',
			},
			inbounds,
			outbounds,
			route: route_block,
		};

		// 构建 nftables 规则文本；开启代理路由器本机出站时同步纳入 Docker 网桥 (docker*) 的 DNS 与透明代理
		let include_docker = (cfg.proxy_router !== false);
		let lan_devs = c.detect_lan_devs(getenv('SIGHT_HOMEPROXY_LAN_DEVS'));
		let lan_guard = c.format_nft_lan_guard(lan_devs);
		let iif_guard = include_docker
			? replace(lan_guard, / return$/, ' iifname != "docker*" return')
			: lan_guard;
		let device_rule = '';
		if (length(device_ips) > 0) {
			let ip_set = join(', ', device_ips);
			let dev_prefix = include_docker ? '    iifname != "docker*" ' : '    ';
			if (cfg.device_mode == 'blacklist')
				device_rule = sprintf('%sip saddr { %s } return\n', dev_prefix, ip_set);
			else if (cfg.device_mode == 'whitelist')
				device_rule = sprintf('%sip saddr != { %s } return\n', dev_prefix, ip_set);
		}

		let append_dns_output_chain = (lines) => {
			if (cfg.proxy_router === false || cfg.routing_mode == 'direct')
				return;
			// 路由器本机访问任意本地地址 53 端口（127.0.0.1 / ::1 / 本机 LAN IP）时重定向至 sing-box :5353，
			// 避免 dockerd/curl 拿到 dnsmasq 上游污染的假 IPv4/IPv6；sing-box 直连 DNS 带 mark 0x100 放行，
			// 且 fib daddr type local 不匹配外部上游 DNS，杜绝回环。
			push(lines, '  chain dns_output {');
			push(lines, '    type nat hook output priority dstnat - 10; policy accept;');
			push(lines, '    meta mark 0x100 return');
			push(lines, '    fib daddr type local meta nfproto { ipv4, ipv6 } meta l4proto { tcp, udp } th dport 53 redirect to :5353');
			push(lines, '  }');
		};

		let nft_lines = [];
		push(nft_lines, '#!/usr/sbin/nft -f');
		push(nft_lines, 'table inet sight_homeproxy {');

		if (cfg.proxy_mode == 'tun') {
			push(nft_lines, '  chain dns_redirect {');
			push(nft_lines, '    type nat hook prerouting priority dstnat - 10; policy accept;');
			push(nft_lines, '    meta mark 0x100 return');
			push(nft_lines, iif_guard);
			push(nft_lines, '    meta pkttype { broadcast, multicast } return');
			push(nft_lines, '    udp dport { 67, 68, 546, 547 } return');
			if (length(device_rule) > 0) {
				push(nft_lines, include_docker ? '    iifname != "docker*" meta nfproto != ipv4 return' : '    meta nfproto != ipv4 return');
				push(nft_lines, trim(device_rule, '\n'));
			}
			push(nft_lines, '    meta nfproto { ipv4, ipv6 } meta l4proto { tcp, udp } th dport 53 redirect to :5353');
			push(nft_lines, '  }');
			append_dns_output_chain(nft_lines);
		} else {
			refresh_cn_ipv4_cache(false);
			let cn_raw = '';
			if (cfg.routing_mode != 'global' && cfg.routing_mode != 'direct') {
				let st = fs.stat(paths.CN_IPV4_FILE);
				if (st && st.size > 0)
					cn_raw = trim(fs.readfile(paths.CN_IPV4_FILE) || '');
			}
			let use_cn_set = length(cn_raw) > 0;
			let use_direct_ip_set = length(direct_ipv4) > 0;
			let use_proxy_ip_set = length(proxy_ipv4) > 0 && cfg.routing_mode != 'direct';
			if (use_cn_set) {
				push(nft_lines, '  set cn_ipv4 {');
				push(nft_lines, '    type ipv4_addr;');
				push(nft_lines, '    flags interval;');
				push(nft_lines, '    auto-merge;');
				push(nft_lines, '    elements = { ' + cn_raw + ' }');
				push(nft_lines, '  }');
			}
			if (use_direct_ip_set) {
				push(nft_lines, '  set direct_ipv4 {');
				push(nft_lines, '    type ipv4_addr;');
				push(nft_lines, '    flags interval;');
				push(nft_lines, '    auto-merge;');
				push(nft_lines, '    elements = { ' + join(', ', direct_ipv4) + ' }');
				push(nft_lines, '  }');
			}
			if (use_proxy_ip_set) {
				push(nft_lines, '  set proxy_ipv4 {');
				push(nft_lines, '    type ipv4_addr;');
				push(nft_lines, '    flags interval;');
				push(nft_lines, '    auto-merge;');
				push(nft_lines, '    elements = { ' + join(', ', proxy_ipv4) + ' }');
				push(nft_lines, '  }');
			}
			let append_common_head_bypass = (lines) => {
				push(lines, '    meta pkttype { broadcast, multicast } return');
				push(lines, '    fib daddr type { local, broadcast, multicast } return');
				push(lines, '    ip daddr 127.0.0.0/8 return');
				if (length(server_ipv4s) == 1)
					push(lines, '    ip daddr ' + server_ipv4s[0] + ' return');
				else if (length(server_ipv4s) > 1)
					push(lines, '    ip daddr { ' + join(', ', server_ipv4s) + ' } return');
				if (use_direct_ip_set)
					push(lines, '    ip daddr @direct_ipv4 return');
			};
			let append_common_tail_bypass = (lines) => {
				// 保留地址含 100.64.0.0/10（运营商 CGNAT 与 Tailscale/EasyTier 虚拟网段）
				push(lines, '    ip daddr { 0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12, 192.168.0.0/16, 224.0.0.0/4, 240.0.0.0/4 } return');
				if (use_cn_set)
					push(lines, '    ip daddr @cn_ipv4 return');
			};
			let append_lan_guard_rules = (lines) => {
				push(lines, '    meta mark 0x100 return');
				push(lines, iif_guard);
				if (length(device_rule) > 0)
					push(lines, trim(device_rule, '\n'));
			};
			push(nft_lines, '  chain dns_redirect {');
			push(nft_lines, '    type nat hook prerouting priority dstnat - 10; policy accept;');
			push(nft_lines, '    meta mark 0x100 return');
			push(nft_lines, iif_guard);
			push(nft_lines, '    meta pkttype { broadcast, multicast } return');
			push(nft_lines, '    udp dport { 67, 68, 546, 547 } return');
			if (length(device_rule) > 0) {
				push(nft_lines, include_docker ? '    iifname != "docker*" meta nfproto != ipv4 return' : '    meta nfproto != ipv4 return');
				push(nft_lines, trim(device_rule, '\n'));
			}
			push(nft_lines, '    meta nfproto { ipv4, ipv6 } meta l4proto { tcp, udp } th dport 53 redirect to :5353');
			push(nft_lines, '  }');
			append_dns_output_chain(nft_lines);
			push(nft_lines, '  chain tcp_redirect {');
			push(nft_lines, '    type nat hook prerouting priority dstnat - 5; policy accept;');
			append_lan_guard_rules(nft_lines);
			push(nft_lines, '    meta nfproto ipv4 tcp dport 53 return');
			append_common_head_bypass(nft_lines);
			if (use_proxy_ip_set)
				push(nft_lines, '    ip daddr @proxy_ipv4 meta nfproto ipv4 meta l4proto tcp redirect to :7892');
			append_common_tail_bypass(nft_lines);
			push(nft_lines, '    meta nfproto ipv4 meta l4proto tcp redirect to :7892');
			push(nft_lines, '  }');
			if (cfg.proxy_router !== false && cfg.routing_mode != 'direct') {
				// 路由器本机 TCP 出站透明代理：让 dockerd 搜/拉镜像、curl、apk 等原生按分流规则走代理，
				// sing-box 自身出站与节点测速均带 mark 0x100 严格绕过防回环
				push(nft_lines, '  chain output_redirect {');
				push(nft_lines, '    type nat hook output priority dstnat - 5; policy accept;');
				push(nft_lines, '    meta mark 0x100 return');
				push(nft_lines, '    meta nfproto ipv4 tcp dport 53 return');
				append_common_head_bypass(nft_lines);
				if (use_proxy_ip_set)
					push(nft_lines, '    ip daddr @proxy_ipv4 meta nfproto ipv4 meta l4proto tcp redirect to :7892');
				append_common_tail_bypass(nft_lines);
				push(nft_lines, '    meta nfproto ipv4 meta l4proto tcp redirect to :7892');
				push(nft_lines, '  }');
			}
			push(nft_lines, '  chain prerouting {');
			push(nft_lines, '    type filter hook prerouting priority mangle; policy accept;');
			push(nft_lines, '    udp dport { 53, 67, 68, 546, 547 } return');
			append_lan_guard_rules(nft_lines);
			append_common_head_bypass(nft_lines);
			let kernel_reject_quic = block_quic && (cfg.routing_mode == 'bypass_cn' || cfg.routing_mode == 'global');
			if (use_proxy_ip_set) {
				if (block_quic)
					push(nft_lines, '    ip daddr @proxy_ipv4 meta nfproto ipv4 udp dport 443 reject');
				push(nft_lines, '    ip daddr @proxy_ipv4 meta nfproto ipv4 meta l4proto udp tproxy ip to 127.0.0.1:7893 meta mark set 0x1 accept');
			}
			append_common_tail_bypass(nft_lines);
			if (kernel_reject_quic)
				push(nft_lines, '    meta nfproto ipv4 udp dport 443 reject');
			push(nft_lines, '    meta nfproto ipv4 meta l4proto udp tproxy ip to 127.0.0.1:7893 meta mark set 0x1 accept');
			push(nft_lines, '  }');
		}
		push(nft_lines, '}');

		return {
			singbox_doc,
			singbox_text: sprintf('%.2J\n', singbox_doc),
			nft_text: join('\n', nft_lines) + '\n',
			has_valid_server,
		};
	}

	// 原子渲染：校验模式下先落临时文件跑 sing-box check 与 nft -c -f，全通过后再原子替换
	function render_and_write(cfg, nodes, validate) {
		storage.ensure_dirs();
		let built = build_artifacts_content(cfg, nodes);

		if (validate && !paths.MOCK_MODE && cfg.enabled) {
			if (!built.has_valid_server)
				return { ok: false, code: 'invalid_input', message: 'Please select or configure a valid proxy node server' };
			let tmp_sb = sprintf('%s/.sing-box.check.%d.json', paths.RUN_DIR, c.now_sec());
			let tmp_nft = sprintf('%s/.homeproxy.check.%d.nft', paths.RUN_DIR, c.now_sec());
			let check_err = null;
			try {
				if (!c.write_file_atomic(tmp_sb, built.singbox_text, 0o600))
					check_err = 'Failed to write temp sing-box config';
				else if (!c.write_file_atomic(tmp_nft, built.nft_text, 0o644))
					check_err = 'Failed to write temp nftables file';

				if (!check_err && c.is_executable(paths.SINGBOX_BIN)) {
					let sb_chk = c.exec_capture([paths.SINGBOX_BIN, 'check', '-c', tmp_sb], { merge_stderr: true });
					if (sb_chk.code != 0)
						check_err = 'sing-box check failed: ' + trim(sb_chk.stdout);
				}
				if (!check_err && c.find_bin('nft')) {
					let nft_chk = c.exec_capture(['nft', '-c', '-f', tmp_nft], { merge_stderr: true });
					if (nft_chk.code != 0)
						check_err = 'nftables syntax check failed: ' + trim(nft_chk.stdout);
				}
			} catch (e) {
				check_err = '' + e;
			}
			c.safe_unlink(tmp_sb);
			c.safe_unlink(tmp_nft);
			if (check_err)
				return { ok: false, code: 'invalid_input', message: check_err };
		}

		if (!c.write_file_atomic(paths.SINGBOX_CFG, built.singbox_text, 0o600))
			return { ok: false, code: 'internal_error', message: 'Failed to persist sing-box.json' };
		if (!c.write_file_atomic(paths.NFT_FILE, built.nft_text, 0o644))
			return { ok: false, code: 'internal_error', message: 'Failed to persist homeproxy.nft' };
		return { ok: true, has_valid_server: built.has_valid_server };
	}

	return {
		refresh_cn_ipv4_cache,
		build_artifacts_content,
		render_and_write,
	};
}

return { create_renderer };
