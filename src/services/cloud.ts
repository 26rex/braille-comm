/**
 * 雲端服務封裝（feedback / stats / history）
 *
 * 主要通道：HTTP 網關 wx.request → https://<env>.service.tcloudbase.com/<fn>
 *   - 與 ASR/TTS 共用同一組「改 URL／令牌」設定（storage: asrHttpBase / asrHttpToken）
 *   - 教育版／未認證學校小程序的 wx.cloud.* 不可用（見 README.md、docs/cloud-asr-setup.md）：
 *     硬打 callFunction 會回 errCode -601034「沒有權限，請先開通雲開發或者雲托管」。
 *     原因是環境由 tcb CLI 建立（騰訊雲側），與小程序 AppID 沒有綁定記錄，
 *     cloud.init() 只寫本地設定、不會報錯，所以錯誤要等到實際呼叫才爆出來。
 *
 * 備用通道：wx.cloud.callFunction
 *   - 只有在設定頁「改 URL」填 __CLOUD__ 明確切回時才啟用（需學校已認證且已開通雲開發）
 *   - initCloud() / probeCloud() / isCloudReady() / getCloudError() 保留給 asr.ts 的 B 通道使用
 *
 * ⚠️ 刻意不 import ./asr：asr.ts 已 import 本模組，雙向依賴會形成循環。
 *    兩邊只共用底下這組 storage key 與網關預設值，改動時請同步 asr.ts。
 *
 * 私隱：HTTP 入口沒有微信身份注入，故由前端帶一個隨機 anonId（不含個資、不可反推 openid）
 *       當 ownerId；stats 為匿名統計，feedback 為匿名反饋。詳見各雲函數註解。
 */

import Taro from '@tarojs/taro'

/**
 * 雲開發環境 ID
 *
 * ⚠️ 小程序運行時沒有 process 全域物件，這裡**不能**寫 process.env.TARO_APP_*。
 * webpack 只會替換 Taro 內建的 process.env.TARO_ENV，自訂變數會原樣留在產物裡，
 * 一載入 app.js 就拋 ReferenceError: process is not defined，連帶所有頁面註冊失敗。
 *
 * 正確做法：由 config/index.ts 的 defineConstants 注入 __CLOUD_ENV_ID__（編譯期字面量）。
 * 用法（不用改代碼）：
 *   TARO_APP_CLOUD_ENV=cloud1-xxxx bun run dev:weapp
 *
 * 當前環境（2026-11-09 由 tcb CLI 建立，region ap-shanghai）：
 *   kyminip2627-d3gtxt01mb781d9b8
 *
 * 注意：現在主要通道是 HTTP 網關，這個值同時也是網關域名前綴與設定頁顯示用的環境 ID。
 */
declare const __CLOUD_ENV_ID__: string

const FALLBACK_ENV = 'kyminip2627-d3gtxt01mb781d9b8'

/** 佔位符：未填真環境 ID 時用它判斷「還沒配置」 */
const PLACEHOLDER_ENV = 'your-env-id'

/** typeof 對未宣告的識別字是安全的，即使沒有注入也不會拋錯 */
const INJECTED_ENV = typeof __CLOUD_ENV_ID__ === 'string' ? __CLOUD_ENV_ID__ : ''

export const CLOUD_ENV = INJECTED_ENV || FALLBACK_ENV

// ============ HTTP 網關通道（與 asr.ts 共用設定，但不 import 以避免循環依賴）============

const DEFAULT_HTTP_BASE = `https://${CLOUD_ENV}.service.tcloudbase.com`
const STORAGE_KEY_BASE = 'asrHttpBase'
const STORAGE_KEY_TOKEN = 'asrHttpToken'
const STORAGE_KEY_ANON_ID = 'cloudAnonId'

/**
 * 網關 base URL 優先序：本機設定 > 內建預設，與 asr.ts 的 getAsrHttpBase() 一致。
 * 回傳空字串代表使用者在「改 URL」填了 __CLOUD__，明確切回 wx.cloud 通道。
 */
function getHttpBase(): string {
  let saved = ''
  try {
    const v = Taro.getStorageSync(STORAGE_KEY_BASE)
    if (typeof v === 'string') saved = v.trim()
  } catch (e) { /* ignore */ }
  if (saved === '__CLOUD__') return ''
  if (saved) return saved.replace(/\/+$/, '')
  return DEFAULT_HTTP_BASE
}

/** 選填的 HTTP 呼叫令牌，對應雲函數環境變數 ASR_HTTP_TOKEN */
function getHttpToken(): string {
  try {
    const v = Taro.getStorageSync(STORAGE_KEY_TOKEN)
    return typeof v === 'string' ? v.trim() : ''
  } catch (e) {
    return ''
  }
}

function httpHeaders(): Record<string, string> {
  const token = getHttpToken()
  return {
    'Content-Type': 'application/json',
    ...(token ? { 'x-asr-token': token } : {})
  }
}

/** 相容 HTTP 網關回傳：可能是物件、JSON 字串，或 {statusCode, body} 包一層 */
function parseHttpResult(data: any): any {
  if (!data) return null
  if (typeof data === 'string') {
    try {
      return JSON.parse(data)
    } catch (e) {
      return { ok: false, msg: data.slice(0, 160) }
    }
  }
  if (typeof data === 'object') {
    if (typeof data.body === 'string') {
      try {
        return JSON.parse(data.body)
      } catch (e) {
        return { ok: false, msg: data.body.slice(0, 160) }
      }
    }
    return data
  }
  return null
}

/**
 * 匿名設備 ID：HTTP 網關不會注入微信身份，用它當後端 ownerId。
 * 純隨機字串，不含 openid／裝置識別碼／個資；清除小程式資料就會換一個。
 */
function getAnonId(): string {
  try {
    const v = Taro.getStorageSync(STORAGE_KEY_ANON_ID)
    if (typeof v === 'string' && v) return v
    const id = 'a_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10)
    Taro.setStorageSync(STORAGE_KEY_ANON_ID, id)
    return id
  } catch (e) {
    return 'anonymous'
  }
}

/** 同一支函數只提示一次，避免 recordUsage 每次動作都洗版 */
const warned = new Set<string>()
function warnOnce(name: string, detail: string) {
  if (warned.has(name)) return
  warned.add(name)
  console.warn(`[cloud] ${name} 調用失敗（之後不再重複提示）：${detail}`)
}

// ============ wx.cloud 備用通道狀態（供 asr.ts 的 B 通道使用）============

let cloudReady = false
let lastError = ''

/** 啟動時初始化雲環境（H5 自動跳過；HTTP 通道不需要它） */
export function initCloud(): boolean {
  if (Taro.getEnv() !== 'WEAPP') {
    lastError = '當前不是小程序環境'
    return false
  }
  if (cloudReady) return true // 冪等：設定完雲開發後重複檢測不會二次 init
  if (!CLOUD_ENV || CLOUD_ENV === PLACEHOLDER_ENV) {
    lastError = '未配置雲開發環境 ID'
    console.warn('[cloud] 未配置雲環境 ID，雲功能停用')
    return false
  }

  const cloud: any = (Taro as any).cloud
  if (!cloud || typeof cloud.init !== 'function') {
    lastError = '開發者工具尚未開通雲開發（基礎庫未提供 wx.cloud，需基礎庫 ≥ 2.2.3）'
    console.warn('[cloud]', lastError)
    return false
  }

  try {
    cloud.init({ env: CLOUD_ENV, traceUser: true })
    cloudReady = true
    lastError = ''
    return true
  } catch (e: any) {
    lastError = e?.errMsg || String(e)
    console.warn('[cloud] 初始化失敗', e)
    return false
  }
}

/**
 * 主動探測雲開發「是不是真的設好了」。
 *
 * 關鍵：wx.cloud.init 只是寫入環境設定，**環境沒導入到小程序端時也可能不報錯**，
 * 所以 cloudReady=true 不代表能用。這裡用一次幾乎零成本的 callFunction 探針
 * （asr 收到 {probe:true} 會直接回 {ok:false,msg:'缺少 fileID'}，不會下載、
 * 不會調騰訊雲、不計 ASR 次數），能區分「沒開通／沒導入／沒部署／沒密鑰」。
 */
export async function probeCloud(): Promise<{ ok: boolean; detail: string }> {
  if (Taro.getEnv() !== 'WEAPP') {
    return { ok: false, detail: '當前不是小程序環境' }
  }
  const cloud: any = (Taro as any).cloud
  if (!cloud || typeof cloud.callFunction !== 'function') {
    lastError = '開發者工具尚未開通雲開發（基礎庫未提供 wx.cloud）'
    return { ok: false, detail: lastError }
  }
  if (!cloudReady) initCloud()
  if (!cloudReady) return { ok: false, detail: lastError }

  try {
    // 沒開通雲開發時 callFunction 有可能既不 resolve 也不 reject，加超時避免 UI 卡在「檢測中」
    const res: any = await Promise.race([
      cloud.callFunction({ name: 'asr', data: { probe: true } }),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('雲開發探測逾時（多為尚未開通雲開發或環境未導入）')), 6000)
      )
    ])
    const r = res?.result
    if (r?.secretsConfigured === false || (r?.msg && /TENCENT_SECRET/.test(r.msg))) {
      lastError = '雲函數已可達，但尚未配置騰訊雲密鑰'
      return {
        ok: false,
        detail: '雲環境與 asr 函數已可達，但密鑰未配置：執行 bash scripts/push-fn-secrets.sh'
      }
    }
    if (r?.probe === true && r?.ok === false) {
      lastError = r?.msg || '雲函數探針回報未就緒'
      return { ok: false, detail: lastError }
    }
    lastError = ''
    return { ok: true, detail: `雲環境與 asr 函數可達${r?.msg ? `（${r.msg}）` : ''}` }
  } catch (e: any) {
    lastError = e?.errMsg || e?.message || String(e)
    return { ok: false, detail: lastError }
  }
}

export function isCloudReady(): boolean {
  return cloudReady
}

/** 未就緒的具體原因，供 UI 提示 */
export function getCloudError(): string {
  return lastError || '雲環境未就緒'
}

/**
 * 一次 HTTP POST（含重試）。
 *
 * 為什麼要重試：HTTP 網關背後是**多個實例輪詢**（本環境 DNS 解析出
 * 110.40.162.120 / 111.231.184.212 兩台），新建路由時配置同步到各實例會有時間差，
 * 打到還沒同步到的那台會回 `INVALID_PATH`（404）。
 * 實測 10 次 POST 會有 1 次落到未同步的實例 → 重試一次即可實質消除這個錯誤。
 */
async function httpPost(
  base: string,
  name: string,
  data: Record<string, any>
): Promise<{ status: number; result: any }> {
  let status = 0
  let result: any = null

  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) {
      await new Promise((r) => setTimeout(r, 600))
    }
    try {
      const res: any = await Taro.request({
        url: `${base}/${name}`,
        method: 'POST',
        data: { ...data, anonId: getAnonId() },
        header: httpHeaders(),
        timeout: 10000
      })
      status = res?.statusCode || 0
      result = parseHttpResult(res?.data)
      if (status < 400) return { status, result }
    } catch (e: any) {
      status = 0
      result = { ok: false, msg: e?.errMsg || e?.message || String(e) }
    }
  }
  return { status, result }
}

/**
 * 統一雲函數調用。
 *
 * - 預設走 HTTP 網關（不需 wx.cloud、不需學校認證）
 * - 「改 URL」填 __CLOUD__ 時才走 wx.cloud.callFunction
 * - H5 預覽維持 no-op（沿用原本的安全降級，見 docs/cloud-setup.md）
 * - 任何失敗都回 null，讓 UI 顯示「雲功能未就緒」，不拋錯中斷業務流程
 */
async function call<T = any>(name: string, data: Record<string, any>): Promise<T | null> {
  if (Taro.getEnv() !== 'WEAPP') return null

  const base = getHttpBase()

  if (!base) {
    // 明確切回 wx.cloud：學校已認證且已開通雲開發時才可用
    if (!cloudReady) return null
    try {
      const res = await (Taro as any).cloud.callFunction({ name, data })
      return res.result as T
    } catch (e: any) {
      warnOnce(name, e?.errMsg || String(e))
      return null
    }
  }

  const { status, result } = await httpPost(base, name, data)

  if (status >= 400) {
    warnOnce(name, `HTTP ${status}（網關是否已建立 /${name} 路由？）${result?.msg || ''}`)
    return null
  }
  if (!result) {
    warnOnce(name, `空回應 HTTP ${status || '?'}`)
    return null
  }
  return result as T
}

/** 提交用戶反饋 */
export function submitFeedback(content: string, scene: string, contact = '') {
  return call<{ ok: boolean; msg?: string }>('feedback', { content, scene, contact })
}

/** 匿名使用統計（不記對話原文） */
export function recordUsage(
  action: 'call_start' | 'call_end' | 'asr_to_braille' | 'text_to_braille' | 'edit_to_braille' | 'braille_to_speech' | 'quick_reply' | 'ble_connected',
  meta?: { cellCount?: number; durationSec?: number; mockMode?: boolean }
) {
  return call('stats', { action, meta })
}

/** 對話記錄雲端保存（用戶開啟同步才調用） */
export function saveHistoryCloud(text: string) {
  return call<{ ok: boolean; id?: number }>('history', { action: 'save', text })
}

/** 讀取本人雲端對話記錄 */
export function listHistoryCloud() {
  return call<{ ok: boolean; list: Array<{ id: number; text: string; createdAt: string }> }>('history', { action: 'list' })
}
