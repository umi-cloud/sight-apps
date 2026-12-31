#!/bin/sh
# 在 OpenWrt / ImmortalWrt SDK 容器内构建全部 Sight v1.0.0 新规范应用（含 manifest.json 的包），
# 生成多架构签名源（all 与目标架构目录）与 catalog.json。
# 用法：build-repo.sh <插件仓库> <输出目录>；签名私钥（PEM）经环境变量 SIGN_KEY 传入。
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

for manifest in "$src"/sight-app-*/manifest.json; do
	pkg="$(basename "$(dirname "$manifest")")"
	echo "编译 $pkg"
	make "package/$pkg/compile" >/dev/null 2>&1 || make "package/$pkg/compile" V=s
done

sdk="$(python3 "$src/scripts/catalog.py" "$src" "$out/catalog.json")"
dest="$out/sdk$sdk"
rm -rf "$dest"
mkdir -p "$dest"
mv "$out/catalog.json" "$dest/"
cp bin/packages/*/sight_apps/sight-app-*.apk "$dest/"
cd "$dest"
"$apk" mkndx --root "$sdk_root" --keys-dir "$sdk_root" --allow-untrusted --sign "$key" --output packages.adb sight-app-*.apk
ls -l "$dest"
