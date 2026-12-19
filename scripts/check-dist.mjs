/**
 * 檢查 dist/ 是否為一份完整、可供微信開發者工具載入的小程序產物
 *
 * 用法：node scripts/check-dist.mjs
 *
 * 常見的「Page "pages/xxx" has not been registered yet.」多數不是 app.json 少了頁面，
 * 而是 Taro watch 重寫 dist 的瞬間開發者工具讀到半成品（或工具快取舊版）。
 * 先跑這個腳本確認磁碟上的產物是好的，再去清工具快取，省得改錯地方。
 */

import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const DIST = path.join(ROOT, 'dist')
const problems = []
const ok = (msg) => console.log(`  ✅ ${msg}`)
const bad = (msg) => { problems.push(msg); console.log(`  ❌ ${msg}`) }

console.log(`檢查目錄：${DIST}\n`)

// 1. 必要檔案
const REQUIRED = ['app.js', 'app.json', 'app.wxss', 'common.js', 'vendors.js', 'taro.js', 'runtime.js', 'comp.js']
for (const f of REQUIRED) {
  const p = path.join(DIST, f)
  if (fs.existsSync(p) && fs.statSync(p).size > 0) ok(`${f}`)
  else bad(`${f} 不存在或為空`)
}

// 2. app.json 合法性與頁面註冊
const appJsonPath = path.join(DIST, 'app.json')
let app = null
try {
  app = JSON.parse(fs.readFileSync(appJsonPath, 'utf8'))
  ok('app.json 可解析')
} catch (e) {
  bad(`app.json 解析失敗：${e.message}`)
}

if (app) {
  const pages = app.pages || []
  console.log(`\n  app.json 宣告 ${pages.length} 個頁面：`)
  for (const page of pages) {
    const missing = ['.js', '.json', '.wxml'].filter((ext) => {
      const p = path.join(DIST, page + ext)
      return !fs.existsSync(p) || fs.statSync(p).size === 0
    })
    if (missing.length) {
      bad(`${page} 缺 ${missing.join(' / ')}`)
      continue
    }
    const js = fs.readFileSync(path.join(DIST, page + '.js'), 'utf8')
    if (!/\bPage\s*\(/.test(js)) bad(`${page}.js 沒有呼叫 Page()`)
    else ok(`${page}（檔案齊全、有 Page() 呼叫）`)
  }

  if (app.plugins) console.log(`\n  ℹ 已宣告插件：${Object.keys(app.plugins).join('、')}`)
  if (app.permission) console.log('\n  ℹ app.json 含 permission（注意：僅 scope.userLocation 系列合法）')
}

// 3. JS 語法（交給 node --check 的那層，這裡只做粗檢：括號平衡由 Node 判斷）
const { execFileSync } = await import('node:child_process')
for (const f of ['app.js', 'common.js', 'vendors.js', 'runtime.js', 'taro.js']) {
  const p = path.join(DIST, f)
  if (!fs.existsSync(p)) continue
  try {
    execFileSync(process.execPath, ['--check', p], { stdio: 'pipe' })
    ok(`${f} 語法 OK`)
  } catch (e) {
    bad(`${f} 語法錯誤：${String(e.stderr || e.message).slice(0, 200)}`)
  }
}

// 4. 原始碼裡不得有裸 process.env（小程序運行時沒有 process）
//    app.config.ts 是在 Node 裡被 CLI 讀取的設定檔，不在此限
console.log('\n  原始碼 process 檢查：')
const SRC_DIRS = ['src/services', 'src/pages', 'src/components']
const srcFiles = []
const walk = (dir) => {
  if (!fs.existsSync(dir)) return
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name)
    if (ent.isDirectory()) walk(p)
    else if (/\.(ts|tsx|js|jsx)$/.test(ent.name)) srcFiles.push(p)
  }
}
SRC_DIRS.forEach(walk)
srcFiles.push(path.join(ROOT, 'src/app.tsx'))

const offenders = []
for (const f of srcFiles) {
  const src = fs.readFileSync(f, 'utf8')
  // 去掉區塊註解與行註解，只檢查真正的程式碼
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
  if (/process\.env\./.test(code)) offenders.push(path.relative(ROOT, f))
}
if (offenders.length) {
  bad(`src/ 裡仍有裸 process.env：${offenders.join('、')}（改用 config/index.ts 的 defineConstants）`)
} else {
  ok('src/ 無裸 process.env（app.config.ts 屬 Node 設定檔，不計）')
}

// 5. 盲文視窗不得回到「固定 rpx 累加」造成出界
//    可用寬約 618rpx，8 格若各自固定 76rpx + 左右 4rpx margin = 672rpx，會溢出 54rpx。
//    正確做法是 .braille-window 內 .cell-tap 用 flex:1 1 0 + min-width:0 彈性平分，
//    .braille-cell--xl 用 width:100%，視窗再加 overflow:hidden 兜底。
console.log('\n  盲文視窗版面檢查：')
const callWxssPath = path.join(DIST, 'pages/call/index.wxss')
const commonWxssPath = path.join(DIST, 'common.wxss')
const callWxss = fs.existsSync(callWxssPath) ? fs.readFileSync(callWxssPath, 'utf8') : ''
const commonWxss = fs.existsSync(commonWxssPath) ? fs.readFileSync(commonWxssPath, 'utf8') : ''

// watch 產出的 WXSS 未壓縮（選擇器後有空格、屬性值前有空格），
// 上線壓縮版則沒有；這裡用 \s* 同時相容兩種格式，避免對未壓縮產物誤報。
const winRule = callWxss.match(/\.braille-window\s*\{[^}]*\}/)?.[0] || ''
const tapRule = callWxss.match(/\.braille-window \.cell-tap\s*\{[^}]*\}/)?.[0] || ''
const xlRule = commonWxss.match(/\.braille-cell--xl\s*\{[^}]*\}/)?.[0] || ''

if (!winRule || !tapRule || !xlRule) {
  bad('找不到 .braille-window / .cell-tap / .braille-cell--xl 的編譯後規則')
} else {
  if (/overflow\s*:\s*hidden/.test(winRule)) ok('視窗有 overflow:hidden 兜底')
  else bad('.braille-window 缺 overflow:hidden')

  if (/flex\s*:\s*1 1 0/.test(tapRule) && /min-width\s*:\s*0/.test(tapRule)) ok('8 格由 flex 彈性平分（flex:1 1 0 + min-width:0）')
  else bad('.braille-window .cell-tap 未使用彈性平分，會再次出界')

  if (/width\s*:\s*100%/.test(xlRule) && !/width\s*:\s*\d/.test(xlRule.replace(/width\s*:\s*100%/, ''))) ok('xl 盲方寬度跟隨容器（width:100%）')
  else bad('.braille-cell--xl 仍是固定寬度，會再次出界')
}

// 6. project.config.json 路徑指引
console.log('\n  項目配置：')
const rootCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'project.config.json'), 'utf8'))
const distCfgPath = path.join(DIST, 'project.config.json')
console.log(`    根目錄  miniprogramRoot = "${rootCfg.miniprogramRoot}"`)
if (fs.existsSync(distCfgPath)) {
  const distCfg = JSON.parse(fs.readFileSync(distCfgPath, 'utf8'))
  console.log(`    dist/   miniprogramRoot = "${distCfg.miniprogramRoot}"`)
  console.log('    ⚠ 若把 dist/ 當項目根目錄匯入，容易與根目錄設定打架；請匯入「項目根目錄」。')
}

console.log('')
if (problems.length) {
  console.log(`❌ 共 ${problems.length} 個問題：重新執行 bun run build:weapp 後再檢查。\n`)
  process.exit(1)
}
console.log('✅ 產物完整。若開發者工具仍報「has not been registered yet」，\n')
console.log('   就是工具端快取 / 編譯時序問題，請依序：')
console.log('   1) 工具「清緩存 → 全部清除」')
console.log('   2) 確認匯入的是項目根目錄（不是 dist/）')
console.log('   3) 檢查「自定義編譯模式」的啟動頁面是否在 app.json 裡')
console.log('   4) 點「編譯」重新載入一次\n')
