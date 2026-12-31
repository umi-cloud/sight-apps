#!/bin/sh
# 在 OpenWrt / ImmortalWrt SDK 容器内构建全部 Sight v1.0.0 外部应用（包名 sight-<id>），
# 按多架构源布局生成 catalog.json、all/packages.adb、aarch64_cortex-a53/packages.adb 与 aarch64_generic/packages.adb。
# 用法：build-repo.sh <应用仓库> <输出目录>；签名私钥（PEM）经环境变量 SIGN_KEY 传入。
set -eu
src="$1" out="$2" sdk_root="$PWD"
apk="$sdk_root/staging_dir/host/bin/apk"
[ -n "${SIGN_KEY:-}" ] || { echo "缺少签名私钥 SIGN_KEY" >&2; exit 1; }

key="$(mktemp)"
trap 'rm -f "$key"' EXIT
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

# 2. 按目标架构分别封装形态 2（sight-docker），确保每个 .apk 包内 arch 元数据与目录架构严格一致
for target_arch in aarch64_cortex-a53 aarch64_generic; do
	echo "编译 sight-docker (PKGARCH=$target_arch)"
	rm -f bin/packages/*/sight_apps/sight-docker-*.apk
	make package/docker/clean >/dev/null 2>&1 || true
	make package/docker/compile "SIGHT_APP_ARCH=$target_arch" >/dev/null 2>&1 \
		|| make package/docker/compile "SIGHT_APP_ARCH=$target_arch" V=s
	for pkg_file in bin/packages/*/sight_apps/sight-docker-*.apk; do
		[ -f "$pkg_file" ] && cp "$pkg_file" "$out/$target_arch/"
	done
	(
		cd "$out/$target_arch"
		"$apk" mkndx --root "$sdk_root" --keys-dir "$sdk_root" --allow-untrusted --sign "$key" --output packages.adb sight-docker-*.apk
		# 强校验包内 arch 元数据，杜绝架构错配
		"$apk" adbdump packages.adb | grep -q "arch: $target_arch" || {
			echo "ERROR: $target_arch/packages.adb arch mismatch!" >&2
			"$apk" adbdump packages.adb >&2 || true
			exit 1
		}
	)
done

find "$out" -maxdepth 2 -ls
