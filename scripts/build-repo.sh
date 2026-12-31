#!/bin/sh
# 在 OpenWrt / ImmortalWrt SDK 容器内构建全部 Sight v1.0.0 外部应用（包名 sight-<id>），
# 按多架构源布局生成 catalog.json、all/packages.adb 与 <arch>/packages.adb。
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

for manifest in "$src"/*/manifest.json; do
	app_id="$(basename "$(dirname "$manifest")")"
	echo "编译 sight-$app_id (package/$app_id/compile)"
	make "package/$app_id/compile" >/dev/null 2>&1 || make "package/$app_id/compile" V=s
done

mkdir -p "$out/all"
python3 "$src/scripts/catalog.py" "$src" "$out/catalog.json" >/dev/null

# 归类 PKGARCH=all 与按架构编译的 .apk，分别签名生成 packages.adb
for arch_dir in bin/packages/*/sight_apps; do
	[ -d "$arch_dir" ] || continue
	arch="$(basename "$(dirname "$arch_dir")")"
	arch_out="$out/$arch"
	mkdir -p "$arch_out"
	for pkg_file in "$arch_dir"/sight-*.apk; do
		[ -f "$pkg_file" ] || continue
		base="$(basename "$pkg_file")"
		case "$base" in
			sight-homeproxy-*.apk|sight-adblock-fast-*.apk)
				cp "$pkg_file" "$out/all/"
				;;
			*)
				cp "$pkg_file" "$arch_out/"
				;;
		esac
	done
	if ls "$arch_out"/sight-*.apk >/dev/null 2>&1; then
		(
			cd "$arch_out"
			"$apk" mkndx --root "$sdk_root" --keys-dir "$sdk_root" --allow-untrusted --sign "$key" --output packages.adb sight-*.apk
		)
		# 纯静态 aarch64-musl 二进制同步镜像至 aarch64_cortex-a53 目录，兼容主力 arm64 路由机型
		if [ "$arch" = "aarch64_generic" ]; then
			mkdir -p "$out/aarch64_cortex-a53"
			cp "$arch_out"/sight-*.apk "$out/aarch64_cortex-a53/"
			(
				cd "$out/aarch64_cortex-a53"
				"$apk" mkndx --root "$sdk_root" --keys-dir "$sdk_root" --allow-untrusted --sign "$key" --output packages.adb sight-*.apk
			)
		fi
	else
		rmdir "$arch_out" 2>/dev/null || true
	fi
done

if ls "$out/all"/sight-*.apk >/dev/null 2>&1; then
	(
		cd "$out/all"
		"$apk" mkndx --root "$sdk_root" --keys-dir "$sdk_root" --allow-untrusted --sign "$key" --output packages.adb sight-*.apk
	)
fi

find "$out" -maxdepth 2 -ls
