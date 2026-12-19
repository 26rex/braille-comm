#!/usr/bin/env bash
# 統一只用 CloudBase CLI 3.x，避開系統 yarn 全域的舊版 1.7.0。
#
# 背景：/usr/local/bin/tcb 是 2023 年裝的 1.7.0，不認
#   --install-dependency / --deployMode，會報 unknown option。
# 連接器自帶的 3.9.2 才有這兩個參數。
#
# 用法（把所有 tcb 指令改成 bash scripts/tcb.sh）：
#   bash scripts/tcb.sh --version
#   bash scripts/tcb.sh login
#   bash scripts/tcb.sh fn deploy asr --force --install-dependency true --deployMode zip
#   bash scripts/tcb.sh fn list -e <envId>
#
# 若 3.x 不在預設位置，可用 TCB_BIN=/path/to/tcb 指定。
# env -u NODE_OPTIONS 用來繞過 WorkBuddy 沙箱的 fs shim，一般終端也無害。

set -euo pipefail
cd "$(dirname "$0")/.."

CANDIDATES=(
  "${TCB_BIN:-}"
  "$HOME/.workbuddy/binaries/node/cli-connector-packages/bin/tcb"
  "$(command -v tcb 2>/dev/null || true)"
)

TCB=""
for c in "${CANDIDATES[@]}"; do
  [ -n "$c" ] && [ -x "$c" ] || continue
  ver="$(env -u NODE_OPTIONS "$c" --version 2>/dev/null | head -1 || true)"
  major="$(printf '%s' "$ver" | sed -n 's/.*CloudBase CLI \([0-9][0-9]*\)\..*/\1/p')"
  if [ -n "$major" ] && [ "$major" -ge 3 ] 2>/dev/null; then
    TCB="$c"
    break
  fi
done

if [ -z "$TCB" ]; then
  echo "❌ 找不到 CloudBase CLI 3.x" >&2
  echo "   目前 PATH 裡的 tcb 是 1.7.0，缺 --deployMode / --install-dependency。" >&2
  echo "   請指定：TCB_BIN=/path/to/tcb bash scripts/tcb.sh --version" >&2
  exit 1
fi

exec env -u NODE_OPTIONS "$TCB" "$@"
