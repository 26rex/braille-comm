#!/usr/bin/env bash
# 一次輸出全部可打印 STL + 三張預覽圖
# 用法：bash export_stls.sh     （或 OPENSCAD=/path/to/openscad bash export_stls.sh）
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="$HERE/braille_display_48.scad"
OUT="$HERE/stl"
PREVIEW="$HERE/preview"
mkdir -p "$OUT" "$PREVIEW"

CANDIDATES=(
  "${OPENSCAD:-}"
  "/Applications/OpenSCAD.app/Contents/MacOS/OpenSCAD"
  "/tmp/oscd-mnt/OpenSCAD-2021.01.app/Contents/MacOS/OpenSCAD"
)
OSC=""
for c in "${CANDIDATES[@]}"; do
  if [ -n "$c" ] && [ -x "$c" ]; then OSC="$c"; break; fi
done
if [ -z "$OSC" ]; then
  echo "找不到 OpenSCAD。請安裝後重試，或設 OPENSCAD=/path/to/openscad" >&2
  echo "官方下載：https://github.com/openscad/openscad/releases" >&2
  exit 1
fi
echo "使用 OpenSCAD：$OSC"

for p in panel pins cams servo_tray guide_comb case_base case_lid; do
  echo "==> STL  $p"
  "$OSC" -q -D "PART=\"$p\"" -o "$OUT/$p.stl" "$SRC"
done

for v in assembly cutaway internals exploded; do
  echo "==> PNG  $v"
  "$OSC" -q -D "PART=\"$v\"" -o "$PREVIEW/$v.png" \
    --imgsize=1400,1050 --viewall "$SRC"
done

echo "完成：$OUT/*.stl 與 $PREVIEW/*.png"
