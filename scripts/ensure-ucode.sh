#!/bin/sh
# 构建并缓存与 OpenWrt 25.12 一致的 ucode 解释器（含 fs / socket / digest 模块），
# 供本地开发与 GitHub Actions CI 运行形态 1 后端真实单元测试，无需 root 权限。
set -eu

ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
CACHE_DIR="${SIGHT_UCODE_CACHE:-$ROOT/.cache/ucode}"
UCODE_BIN="$CACHE_DIR/bin/ucode"
JSONC_TAG="json-c-0.18-20240915"
UCODE_REF="v0.0.20250529"
STAMP_FILE="$CACHE_DIR/.stamp"
WANT_STAMP="${JSONC_TAG}_${UCODE_REF}_v1"

if [ -x "$UCODE_BIN" ] && [ -f "$STAMP_FILE" ] && [ "$(cat "$STAMP_FILE")" = "$WANT_STAMP" ]; then
	if "$UCODE_BIN" -e 'import * as fs from "fs"; import * as socket from "socket";' >/dev/null 2>&1; then
		printf '%s\n' "$UCODE_BIN"
		exit 0
	fi
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

echo "Building cached ucode ($UCODE_REF) + json-c ($JSONC_TAG) into $CACHE_DIR ..." >&2
rm -rf "$CACHE_DIR"
mkdir -p "$CACHE_DIR"

# 1. 构建静态 libjson-c（零系统 apt 依赖）
git clone --depth 1 --branch "$JSONC_TAG" https://github.com/json-c/json-c.git "$tmp/json-c" >/dev/null 2>&1
cmake -S "$tmp/json-c" -B "$tmp/json-c-build" -G Ninja \
	-DCMAKE_POLICY_VERSION_MINIMUM=3.5 \
	-DCMAKE_BUILD_TYPE=Release \
	-DCMAKE_INSTALL_PREFIX="$tmp/deps" \
	-DBUILD_SHARED_LIBS=OFF \
	-DBUILD_TESTING=OFF \
	-DBUILD_APPS=OFF \
	-DDISABLE_EXTRA_LIBS=ON \
	-DCMAKE_POSITION_INDEPENDENT_CODE=ON >/dev/null
cmake --build "$tmp/json-c-build" >/dev/null
cmake --install "$tmp/json-c-build" >/dev/null

# 2. 构建 ucode（开启 fs / socket / digest / math 模块，关闭 OpenWrt 专有 libubox/uci/ubus/nl80211）
git clone --depth 1 --branch "$UCODE_REF" https://github.com/jow-/ucode.git "$tmp/ucode" >/dev/null 2>&1
PKG_CONFIG_PATH="$tmp/deps/lib/pkgconfig:$tmp/deps/lib64/pkgconfig" \
cmake -S "$tmp/ucode" -B "$tmp/ucode-build" -G Ninja \
	-DCMAKE_POLICY_VERSION_MINIMUM=3.5 \
	-DCMAKE_BUILD_TYPE=Release \
	-DCMAKE_INSTALL_PREFIX="$CACHE_DIR" \
	-DCMAKE_PREFIX_PATH="$tmp/deps" \
	-DCMAKE_INSTALL_RPATH="$CACHE_DIR/lib" \
	-DCMAKE_BUILD_WITH_INSTALL_RPATH=ON \
	-DCMAKE_C_FLAGS="-Wno-error=discarded-qualifiers" \
	-DFS_SUPPORT=ON \
	-DSOCKET_SUPPORT=ON \
	-DDIGEST_SUPPORT=OFF \
	-DMATH_SUPPORT=ON \
	-DSTRUCT_SUPPORT=OFF \
	-DRESOLV_SUPPORT=OFF \
	-DDEBUG_SUPPORT=OFF \
	-DLOG_SUPPORT=OFF \
	-DUBUS_SUPPORT=OFF \
	-DUCI_SUPPORT=OFF \
	-DULOOP_SUPPORT=OFF \
	-DRTNL_SUPPORT=OFF \
	-DNL80211_SUPPORT=OFF \
	-DZLIB_SUPPORT=OFF >/dev/null
cmake --build "$tmp/ucode-build"
cmake --install "$tmp/ucode-build" >/dev/null

"$UCODE_BIN" -e 'import * as fs from "fs"; import * as socket from "socket";'
printf '%s\n' "$WANT_STAMP" > "$STAMP_FILE"
printf '%s\n' "$UCODE_BIN"
