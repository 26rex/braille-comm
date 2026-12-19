#!/usr/bin/env bash
# 把 .env.cloudbase 裡的密鑰推送進雲函數的環境變數
#
# 原理：tcb 只能從 cloudbaserc.json 讀 envVariables，但密鑰不能進倉庫。
# 所以做法是把密鑰臨時注入 cloudbaserc.json → tcb config update fn --all → 還原。
# 執行完畢後本機的 cloudbaserc.json 不含密鑰，密鑰只存在雲端環境變數裡。
#
# 用法：
#   0. 確認 cloudbaserc.json 裡註冊的每個雲函數都已部署（腳本會自動預檢）
#   1. cp scripts/.env.cloudbase.example .env.cloudbase
#   2. 編輯 .env.cloudbase 填真實 SecretId / SecretKey
#      （逐字流式另可選填 TENCENT_APP_ID，或在小程序設定頁輸入）
#   3. bash scripts/push-fn-secrets.sh
#
# 注意：統一走 scripts/tcb.sh（自動挑 CloudBase CLI 3.x、繞過 fs shim），
# 避免用到系統 yarn 全域的 1.7.0 舊版。
#
# 2026-11-18 修正：`config update fn --all` 會先校驗「所有」已註冊函數都存在於雲端；
# 只要缺一個（例如新加的 asr-sign 還沒 deploy），CLI 會 skip 掉整批更新、
# 連舊函數的環境變數都沒換，卻仍然 exit 0。舊腳本因此印出「✔ 完成」的假成功。
# 現在改成：先預檢函數是否存在，再要求 CLI 輸出明確的成功筆數，否則一律判失敗。

set -euo pipefail
cd "$(dirname "$0")/.."

RC="cloudbaserc.json"
ENV_FILE=".env.cloudbase"

if [ ! -f "$ENV_FILE" ]; then
  echo "❌ 找不到 $ENV_FILE"
  echo "   先執行：cp scripts/.env.cloudbase.example $ENV_FILE"
  echo "   然後填入 TENCENT_SECRET_ID / TENCENT_SECRET_KEY"
  exit 1
fi

# shellcheck disable=SC1090
# set -a：source 進來的變數自動 export，否則下面 node -e 的 process.env 讀不到，
# 會把 envVariables 寫成空物件，腳本看起來成功但雲端完全沒拿到密鑰。
set -a
source "$ENV_FILE"
set +a

if [ -z "${TENCENT_SECRET_ID:-}" ] || [ -z "${TENCENT_SECRET_KEY:-}" ]; then
  echo "❌ $ENV_FILE 缺少 TENCENT_SECRET_ID 或 TENCENT_SECRET_KEY"
  exit 1
fi

# ---------------------------------------------------------------------------
# 前置預檢：`tcb config update fn --all` 會校驗 cloudbaserc.json 裡每一個函數
# 都已經存在於雲端；少一個就整批 skip，但 CLI 仍 exit 0。
# 實測缺 asr-sign 時的輸出：
#   ✖ Function [asr-sign] does not exist, please deploy it first with tcb fn deploy
#   ✖ Function [asr-sign] validation failed, skipped batch update
# 這時連 asr / tts 的新環境變數都沒推上去，所以要在此處先擋下來。
# 特殊情況可用 SKIP_FN_PRECHECK=1 跳過（例如只想在離線環境檢查注入邏輯）。
# ---------------------------------------------------------------------------
if [ "${SKIP_FN_PRECHECK:-0}" != "1" ]; then
  ENV_ID="$(node -p "JSON.parse(require('fs').readFileSync('$RC','utf8')).envId")"
  echo "檢查雲端函數是否已部署…"
  if ! FN_LIST="$(bash scripts/tcb.sh fn list -e "$ENV_ID" 2>&1)"; then
    echo "❌ 無法列出雲端函數，通常是 CLI 登入過期或網絡問題。" >&2
    echo "   先執行：bash scripts/tcb.sh login" >&2
    exit 1
  fi
  MISSING="$(printf '%s' "$FN_LIST" | node -e '
  const fs = require("fs")
  const names = JSON.parse(fs.readFileSync(process.argv[1], "utf8")).functions.map(f => f.name)
  let text = ""
  process.stdin.on("data", (d) => { text += d })
  process.stdin.on("end", () => {
    // CLI 表格帶 ANSI 色彩碼（\x1b[90m 等），不去色會讓欄位永遠比對不到
    const plain = text.replace(/\x1b\[[0-9;]*m/g, "")
    const cells = new Set()
    for (const line of plain.split(/\r?\n/)) {
      for (const cell of line.split(/[│|]/)) cells.add(cell.trim())
    }
    // 表格解析之外再留一層關鍵字兜底，避免日後 CLI 改版換輸出格式
    const missing = names.filter((n) => {
      if (cells.has(n)) return false
      const escaped = n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      return !(new RegExp("(^|[^\\w-])" + escaped + "($|[^\\w-])")).test(plain)
    })
    process.stdout.write(missing.join("\n"))
  })
  ' "$RC")"
  if [ -n "$MISSING" ]; then
    echo "❌ 以下雲函數尚未部署；CLI 會跳過整批環境變數更新（連舊函數也拿不到新值）：" >&2
    for fn in $MISSING; do echo "   - $fn" >&2; done
    echo "" >&2
    echo "請先部署，再重跑本腳本：" >&2
    for fn in $MISSING; do
      echo "   bash scripts/tcb.sh fn deploy $fn --force --install-dependency true --deployMode zip" >&2
    done
    echo "   bash scripts/push-fn-secrets.sh" >&2
    exit 1
  fi
  echo "✔ 已註冊函數皆存在於雲端"
fi

cp "$RC" "$RC.bak"
trap 'mv "$RC.bak" "$RC"' EXIT

# 注入密鑰到所有 functions（不在輸出中打印）
# ASR_HTTP_TOKEN 為選填：HTTP 網關是公開 URL，設了令牌後小程序端也要在「令牌」填同一個值
node -e "
const fs = require('fs')
const rc = JSON.parse(fs.readFileSync('$RC', 'utf8'))
const id = process.env.TENCENT_SECRET_ID
const key = process.env.TENCENT_SECRET_KEY
const token = process.env.ASR_HTTP_TOKEN || ''
const appId = process.env.TENCENT_APP_ID || ''
for (const fn of rc.functions || []) {
  fn.envVariables = Object.assign({}, fn.envVariables, {
    TENCENT_SECRET_ID: id,
    TENCENT_SECRET_KEY: key
  })
  if (token) fn.envVariables.ASR_HTTP_TOKEN = token
  if (appId) fn.envVariables.TENCENT_APP_ID = appId
}
fs.writeFileSync('$RC', JSON.stringify(rc, null, 2))
console.log('已注入環境變數到 ' + (rc.functions || []).map(f => f.name).join('、') +
  (token ? '（含 ASR_HTTP_TOKEN）' : '') + (appId ? '（含 TENCENT_APP_ID）' : ''))
"

echo "推送配置到雲端…"
# CloudBase CLI 3.9.2 的全域 -y/--yes 才是真正的非交互模式：
#   1) 跳過「Update all N cloud function configs ...? No」確認（預設是 No）
#   2) 有環境變數時直接用 overwrite 更新，不再問「覆蓋 / 合併」
# 舊寫法 printf '\n\n' 會選到 No，CLI 回 Operation cancelled 但 exit 0，
# 腳本卻照樣顯示「完成」，造成雲端一直 secretsConfigured:false。
# 輸出再過一層遮罩：即使 CLI 日誌出現密鑰值，也不會進終端或 CI log。
# 同時做「雙重驗收」：先看有沒有已知失敗字串，再要求 CLI 明確回報成功筆數
# 等於 cloudbaserc.json 註冊的函數數；兩者缺一就判失敗，不再印「✔ 完成」。
bash scripts/tcb.sh -y config update fn --all 2>&1 | node -e '
const fs = require("fs")
const rc = JSON.parse(fs.readFileSync(process.argv[1], "utf8"))
const expected = (rc.functions || []).length
const id = process.env.TENCENT_SECRET_ID || ""
const key = process.env.TENCENT_SECRET_KEY || ""
const token = process.env.ASR_HTTP_TOKEN || ""
const appId = process.env.TENCENT_APP_ID || ""
let raw = ""
process.stdin.on("data", (d) => { raw += d })
process.stdin.on("end", () => {
  // 先去 ANSI 色彩碼，再做遮罩與判斷：色彩碼可能插在密鑰值或關鍵字中間
  let text = raw.replace(/\x1b\[[0-9;]*m/g, "")
  for (const secret of [id, key, token, appId]) {
    if (secret) text = text.split(secret).join("***REDACTED***")
  }
  process.stdout.write(text)

  const failures = [
    [/Operation cancelled|已取消操作/i, "CLI 取消了配置更新（確認題預設選了 No）"],
    [/does not exist|validation failed|skipped batch update/i,
      "有雲函數未部署或未通過校驗，CLI 跳過了整批更新；已存在的函數也沒拿到新密鑰"],
    [/No valid identity|Authentication|Unauthorized|login/i,
      "CLI 登入狀態失效，請先執行 bash scripts/tcb.sh login"]
  ]
  let reason = ""
  for (const [re, msg] of failures) {
    if (re.test(text)) { reason = msg; break }
  }
  const m = text.match(/Successfully updated\s+(\d+)\s+function configs/i)
  const updated = m ? Number(m[1]) : 0
  if (!reason && updated < expected) {
    reason = `預期更新 ${expected} 個函數配置，CLI 只回報 ${updated} 個（或沒有成功提示）`
  }
  if (reason) {
    process.stderr.write("\n❌ " + reason + "\n   環境變數可能沒有推送成功；cloudbaserc.json 會自動還原，請修正後重跑。\n")
    process.exitCode = 1
    return
  }
  process.stdout.write("✔ 已確認 " + updated + "/" + expected + " 個函數配置更新成功\n")
})
' "$RC"

echo "✔ 完成。$RC 已還原（不含密鑰）。"
echo "驗證："
echo "  curl https://kyminip2627-d3gtxt01mb781d9b8.service.tcloudbase.com/asr        → \"secretsConfigured\":true"
echo "  curl https://kyminip2627-d3gtxt01mb781d9b8.service.tcloudbase.com/tts        → \"secretsConfigured\":true"
echo "  curl https://kyminip2627-d3gtxt01mb781d9b8.service.tcloudbase.com/asr-sign   → \"appIdConfigured\":true（逐字流式；需先在 HTTP 網關新增 /asr-sign 路由）"
echo "或：bash scripts/tcb.sh fn detail asr -e \$(node -p \"JSON.parse(require('fs').readFileSync('$RC')).envId\") | grep -i 'Environment variables'"
