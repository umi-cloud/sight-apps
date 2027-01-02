#!/usr/bin/env python3
"""生成 Sight v1.0.0 多架构应用市场目录 catalog.json（方案 A：目录名 <id>/，包名 sight-<id>）。
用法：catalog.py <应用仓库> <输出文件>；标准输出打印最高 SDK 版本号。"""
import json
import pathlib
import sys

root, output = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
apps, sdks = [], set()

for manifest_path in sorted(root.glob("*/manifest.json")):
    app_dir = manifest_path.parent
    dir_name = app_dir.name
    m = json.loads(manifest_path.read_text(encoding="utf-8"))
    app_id = m["id"]
    if dir_name != app_id:
        sys.exit(f"{manifest_path}: directory name {dir_name} does not match id {app_id}")

    sdks.add(m["sdk"])
    backend_mode = m.get("backend", {}).get("mode", "exec")
    arch = m.get("arch") or ("all" if backend_mode == "exec" else "arch")

    apps.append(
        {
            "id": app_id,
            "package": f"sight-{app_id}",
            "version": m["version"],
            "sdk": m["sdk"],
            "minSdkMinor": m.get("minSdkMinor", 0),
            "mode": backend_mode,
            "arch": arch,
            "icon": m["nav"]["icon"],
            "path": m["nav"]["path"],
            "title": m["nav"]["title"],
            "description": m.get("description", {}),
        }
    )

if not apps or len(sdks) != 1:
    sys.exit(f"Invalid or mismatched SDK versions across apps: {sorted(sdks)}")

sdk = sdks.pop()
output.write_text(
    json.dumps({"sdk": sdk, "apps": apps}, ensure_ascii=False, indent=2) + "\n",
    encoding="utf-8",
)
print(sdk)
