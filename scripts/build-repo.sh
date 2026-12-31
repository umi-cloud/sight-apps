#!/bin/sh
# 在 OpenWrt / ImmortalWrt SDK 容器内构建全部 Sight v1.0.0 外部应用（包名 sight-<id>），
# 生成签名源 packages.adb 与 catalog.json。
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
	pkg="sight-$app_id"
	echo "编译 $pkg"
	make "package/$pkg/compile" >/dev/null 2>&1 || make "package/$pkg/compile" V=s
done

sdk="$(python3 "$src/scripts/catalog.py" "$src" "$out/catalog.json")"
dest="$out/sdk$sdk"
rm -rf "$dest"
mkdir -p "$dest"
mv "$out/catalog.json" "$dest/"
cp bin/packages/*/sight_apps/sight-*.apk "$dest/"
cd "$dest"
"$apk" mkndx --root "$sdk_root" --keys-dir "$sdk_root" --allow-untrusted --sign "$key" --output packages.adb sight-*.apk
ls -l "$dest"
