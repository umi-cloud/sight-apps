#!/bin/sh
# 在 OpenWrt / ImmortalWrt SDK 容器内构建全部 Sight v1.0.0 外部应用（包名 sight-<id>），
# 按多架构源布局生成 catalog.json、all/packages.adb、aarch64_cortex-a53/packages.adb 与 aarch64_generic/packages.adb。
# 用法：build-repo.sh <应用仓库> <输出目录>；签名私钥（PEM）经环境变量 SIGN_KEY 传入。
set -eu
src="$1" out="$2" sdk_root="$PWD"
apk="$sdk_root/staging_dir/host/bin/apk"
[ -n "${SIGN_KEY:-}" ] || { echo "缺少签名私钥 SIGN_KEY" >&2; exit 1; }

# 固定上游 ImmortalWrt 25.12.2 官方 aria2-1.37.0-r3.apk（OpenSSL + BT + WebSocket，仅依赖基础库）与 SHA-256 校验值
ARIA2_UPSTREAM_BASE="https://downloads.immortalwrt.org/releases/25.12.2/packages"
ARIA2_UPSTREAM_PKG="aria2-1.37.0-r3.apk"

aria2_sha256_for_arch() {
	case "$1" in
		aarch64_cortex-a53) echo "4cf8c4589dbad2022cd967107009b88d9a51b08eef05947b6b9d29f9a6378a0c" ;;
		aarch64_generic)    echo "8281a1dd5226f33961af586ecad30de9aa1f89704ca543b243d371db0d94af2f" ;;
		*) return 1 ;;
	esac
}

key="$(mktemp)"
work_tmp="$(mktemp -d)"
trap 'rm -rf "$key" "$work_tmp"' EXIT
printf '%s\n' "$SIGN_KEY" > "$key"

echo "src-link sight_apps $src" > feeds.conf
./scripts/feeds update sight_apps
./scripts/feeds install -a -p sight_apps
make defconfig >/dev/null

mkdir -p "$out/all" "$out/aarch64_cortex-a53" "$out/aarch64_generic"
python3 "$src/scripts/catalog.py" "$src" "$out/catalog.json" >/dev/null

# 1. 编译形态 1（PKGARCH:=all）应用包并签名生成 all/packages.adb
for app_id in homeproxy adblock-fast; do
	echo "编译 sight-$app_id (PKGARCH=all)"
	make "package/$app_id/compile" >/dev/null 2>&1 || make "package/$app_id/compile" V=s
done
for pkg_file in bin/packages/*/sight_apps/sight-homeproxy-*.apk bin/packages/*/sight_apps/sight-adblock-fast-*.apk; do
	[ -f "$pkg_file" ] && cp "$pkg_file" "$out/all/"
done
(
	cd "$out/all"
	"$apk" mkndx --root "$sdk_root" --keys-dir "$sdk_root" --allow-untrusted --sign "$key" --output packages.adb sight-*.apk
)

# 2. 按目标架构分别封装架构相关包（sight-docker、sight-aria2），确保每个 .apk 包内 arch 元数据与目录架构严格一致
for target_arch in aarch64_cortex-a53 aarch64_generic; do
	echo "编译 sight-docker (PKGARCH=$target_arch)"
	rm -f bin/packages/*/sight_apps/sight-docker-*.apk
	make package/docker/clean >/dev/null 2>&1 || true
	make package/docker/compile "SIGHT_APP_ARCH=$target_arch" >/dev/null 2>&1 \
		|| make package/docker/compile "SIGHT_APP_ARCH=$target_arch" V=s

	echo "提取并校验官方 aria2c ($target_arch)"
	aria2_expected_sha="$(aria2_sha256_for_arch "$target_arch")"
	aria2_apk="$work_tmp/aria2-$target_arch.apk"
	aria2_ext="$work_tmp/ext-$target_arch"
	rm -rf "$aria2_ext"
	mkdir -p "$aria2_ext"
	curl -fsSL --retry 3 --retry-delay 2 "$ARIA2_UPSTREAM_BASE/$target_arch/packages/$ARIA2_UPSTREAM_PKG" -o "$aria2_apk"
	printf '%s  %s\n' "$aria2_expected_sha" "$aria2_apk" | sha256sum -c -
	"$apk" extract --allow-untrusted --no-chown --destination "$aria2_ext" "$aria2_apk" >/dev/null
	aria2_bin="$aria2_ext/usr/bin/aria2c"
	[ -f "$aria2_bin" ] || { echo "ERROR: aria2c missing in $aria2_apk" >&2; exit 1; }
	if command -v readelf >/dev/null 2>&1; then
		readelf -h "$aria2_bin" | grep -q 'AArch64' || { echo "ERROR: $aria2_bin is not AArch64" >&2; exit 1; }
	fi

	echo "编译 sight-aria2 (PKGARCH=$target_arch)"
	rm -f bin/packages/*/sight_apps/sight-aria2-*.apk
	make package/aria2/clean >/dev/null 2>&1 || true
	make package/aria2/compile "SIGHT_APP_ARCH=$target_arch" "SIGHT_APP_BUNDLED_BIN=$aria2_bin" >/dev/null 2>&1 \
		|| make package/aria2/compile "SIGHT_APP_ARCH=$target_arch" "SIGHT_APP_BUNDLED_BIN=$aria2_bin" V=s

	for pkg_file in bin/packages/*/sight_apps/sight-docker-*.apk bin/packages/*/sight_apps/sight-aria2-*.apk; do
		[ -f "$pkg_file" ] && cp "$pkg_file" "$out/$target_arch/"
	done
	(
		cd "$out/$target_arch"
		"$apk" mkndx --root "$sdk_root" --keys-dir "$sdk_root" --allow-untrusted --sign "$key" --output packages.adb sight-*.apk
		# 强校验包内 arch 元数据与双包均已入库，杜绝架构错配或漏包
		"$apk" adbdump packages.adb | grep -q "arch: $target_arch" || {
			echo "ERROR: $target_arch/packages.adb arch mismatch!" >&2
			"$apk" adbdump packages.adb >&2 || true
			exit 1
		}
		for required_pkg in sight-docker sight-aria2; do
			"$apk" adbdump packages.adb | grep -q "name: $required_pkg" || {
				echo "ERROR: $required_pkg missing from $target_arch/packages.adb!" >&2
				exit 1
			}
		done
	)
done

find "$out" -maxdepth 2 -ls
