#!/bin/bash
# 在 iOS 模拟器里真正运行一遍：列表、文件夹、编辑、专注、导出 PDF。结果放进 smoke/。
set -euo pipefail
cd "$(dirname "$0")/.."
ID=com.markdownxf.app
APP=$(find src-tauri/gen/apple/build -name 'MarkdownXF.app' -type d | head -1)
[ -d "$APP" ] || { echo "没有找到应用"; exit 1; }
mkdir -p smoke
/usr/libexec/PlistBuddy -c 'Print' "$APP/Info.plist" > smoke/Info.txt

DEV=$(xcrun simctl list devices available -j | python3 -c '
import json, sys
found = [(rt, d["name"], d["udid"]) for rt, ds in json.load(sys.stdin)["devices"].items() if "iOS" in rt for d in ds if d["name"].startswith("iPhone")]
ver = lambda rt: [int(x) for x in rt.split("iOS-")[1].split("-")]
found.sort(key=lambda x: (ver(x[0]), "Pro" in x[1] and "Max" not in x[1]))
print(found[-1][2]); print(found[-1], file=sys.stderr)')
xcrun simctl boot "$DEV" || true
xcrun simctl bootstatus "$DEV" -b > /dev/null
xcrun simctl install "$DEV" "$APP"
xcrun simctl io "$DEV" screenshot smoke/ios-last.png > /dev/null 2>&1 || true # 第一次拍照很慢，先拍掉
DATA=$(xcrun simctl get_app_container "$DEV" $ID data)
mkdir -p "$DATA/Documents/docs"
cp -R tests/fixtures/. "$DATA/Documents/"
printf '# 架构\n\n客户端每十分钟取一次数据。\n' > "$DATA/Documents/docs/架构.md"

for theme in github night paper long; do
  : > smoke/$theme.log
  xcrun simctl terminate "$DEV" $ID 2>/dev/null || true
  # 应用随时在增删缓存，find 可能因为目录中途消失而报错，不算失败
  find "$DATA/Library" -name probe.log -delete 2>/dev/null || true
  SIMCTL_CHILD_MDXF_SCRIPT="$(sed "s/@THEME@/$theme/" tests/ios.js)" xcrun simctl launch --terminate-running-process "$DEV" $ID
  LOG=""; seen=0
  for _ in $(seq 1 900); do
    sleep 0.2
    [ -n "$LOG" ] || LOG=$(find "$DATA/Library" -name probe.log 2>/dev/null | head -1 || true)
    [ -n "$LOG" ] || continue
    now=$(wc -l < "$LOG")
    [ "$now" -gt "$seen" ] || continue
    new=$(sed -n "$((seen + 1)),${now}p" "$LOG"); seen=$now
    echo "$new" | tee -a smoke/$theme.log
    while read -r kind name _; do
      if [ "$kind" = 截图 ]; then xcrun simctl io "$DEV" screenshot "smoke/ios-$theme-$name.png" > /dev/null 2>&1; touch "${LOG%.log}.ack"; fi
    done <<< "$new"
    if grep -q '^结束' <<< "$new"; then break; fi
  done
  PDF=$(find "$DATA/Library/Caches" -name '*.pdf' 2>/dev/null | head -1 || true)
  if [ -n "$PDF" ]; then cp "$PDF" "smoke/ios-$theme.pdf"; rm "$PDF"; fi
done
xcrun simctl io "$DEV" screenshot smoke/ios-last.png > /dev/null 2>&1 || true
cp "$DATA/Documents/docs/架构.md" smoke/edited.md
xcrun simctl shutdown "$DEV" || true

grep -q 手机上写的一行 smoke/edited.md || { echo "修改没有存到文件"; exit 1; }
for theme in github night paper long; do
  grep -q '^结束' smoke/$theme.log || { echo "${theme} 没有跑完"; exit 1; }
  if grep -q '^失败\|^脚本错误' smoke/$theme.log; then exit 1; fi
  [ "$(head -c 4 smoke/ios-$theme.pdf)" = %PDF ] || { echo "${theme} 没有生成 PDF"; exit 1; }
  pages=$(python3 -c 'import re, sys; print(len(re.findall(rb"/Type\s*/Page\b", open(sys.argv[1], "rb").read())))' "smoke/ios-$theme.pdf")
  echo "${theme}: ${pages} 页"
  if [ "$theme" = long ] && [ "$pages" != 1 ]; then echo "长页应该只有一张"; exit 1; fi
done
echo 通过
