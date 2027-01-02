# Sight Apps

Sight v1.0.0 官方外部应用仓库，遵循 Sight 宿主应用体系规范（原生 `importmap` 共享 `@sight/sdk` 与后端两形态运行时）。

## 命名与安装路径约定

- OpenWrt 包名：`sight-<id>`（仓库内目录 `<id>/`）
- 清单路径：`/usr/share/sight/apps/<id>.json`
- 前端静态目录：`/www/apps/<id>/`
- 后端可执行路径：`/usr/libexec/sight/<id>`
- 形态 2 UDS 路径：`/run/sight/apps/<id>.sock`

## 包含应用

| 包名 | 应用 ID | 后端形态 | 架构 | 定位 |
| --- | --- | --- | --- | --- |
| `sight-docker` | `docker` | 形态 2（`uds`，按需 Socket Activation Rust 微应用） | 按架构（首期 `aarch64`） | 容器、镜像、网络、Compose 栈、WS 实时日志与 `docker exec` 终端 |
| `sight-homeproxy` | `homeproxy` | 形态 1（`exec`，0 常驻） | `all` | 自有配置直出 `sing-box` JSON 与 `nftables` 规则，支持订阅/规则集流式同步与设备分流 |
| `sight-adblock-fast` | `adblock-fast` | 形态 1（`exec`，0 常驻） | `all` | 独立 `dnsmasq` 过滤与 HomeProxy `sing-box` 规则集自动协同防冲突 |
| `sight-aria2` | `aria2` | 形态 1（`exec`，0 常驻 + 内置 `aria2c`） | 按架构（首期 `aarch64`） | 多线程直链、磁力/种子下载、BT Tracker 自动更新与局域网 JSON-RPC 网盘推送 |

> 注：终端与 DDNS 已内置于 `sightd` 宿主，不再作为外部应用维护。

## 开发与验收命令

```sh
# 1. 前端依赖安装、类型检查、双语 i18n 门禁、Vitest 单测与 ESM 构建（含 .gz 预压缩）
npm ci --no-audit --no-fund
npm run typecheck
npm run check:i18n
npm test
npm run build:apps

# 2. sight-docker Rust 后端测试与 aarch64-unknown-linux-musl 静态交叉编译
docker compose run --rm docker-rust-test
docker compose run --rm docker-rust-build-arm64

# 3. 生成多架构应用市场目录
python3 scripts/catalog.py . /tmp/catalog.json
```
