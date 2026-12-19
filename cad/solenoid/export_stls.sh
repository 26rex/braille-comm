#!/usr/bin/env bash
# SOL-48 电磁铁版：批量导出 STL 与预览图
# 用法：bash cad/solenoid/export_stls.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="$HERE/braille_display_solenoid.scad"
OUT="$HERE/stl"
PRE="$HERE/preview"
mkdir -p "$OUT" "$PRE"

if [ -n "${OPENSCAD:-}" ]; then
  OSC="$OPENSCAD"
elif [ -x "/Applications/OpenSCAD.app/Contents/MacOS/OpenSCAD" ]; then
  OSC="/Applications/OpenSCAD.app/Contents/MacOS/OpenSCAD"
elif [ -x "/tmp/oscd-mnt/OpenSCAD-2021.01.app/Contents/MacOS/OpenSCAD" ]; then
  OSC="/tmp/oscd-mnt/OpenSCAD-2021.01.app/Contents/MacOS/OpenSCAD"
else
  echo "找不到 OpenSCAD，请设置 OPENSCAD 环境变量" >&2
  exit 1
fi

echo "OpenSCAD: $OSC"

# v3 零件清單（faceplate = 面板+限位板+支柱 三合一；clamp_bar = 卡爪條）
PARTS="faceplate pins solenoid_card clamp_bar guide_fan case_base case_lid pcb_holder"
for p in $PARTS; do
  echo "==> STL  $p"
  "$OSC" -q -D "PART=\"$p\"" -o "$OUT/$p.stl" "$SRC"
done

VIEWS="assembly cutaway internals bowden exploded force plan"
for v in $VIEWS; do
  echo "==> PNG  $v"
  "$OSC" -q -D "PART=\"$v\"" -o "$PRE/$v.png" \
    --imgsize=1600,1000 --viewall --autocenter --colorscheme=Tomorrow "$SRC"
done

echo "完成：STL -> $OUT ; PNG -> $PRE"
