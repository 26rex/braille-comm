/**
 * 逐字流式語音識別（騰訊雲實時語音識別 WebSocket）
 *
 * 與 asr.ts 的「近實時分片」不同：這裡不是每 2.5 秒重送整段 mp3，
 * 而是建立一條真正的 WebSocket，把 16k PCM 音訊以 1:1 實時率（每 200ms 送 6400 bytes）
 * 持續推給騰訊雲，雲端回 slice_type：
 *   1 = 非穩態中間結果 → onPartial（逐字冒出來，可能再修正）
 *   2 = 句尾穩態結果   → onFinal（進正式段落、編盲文、發 BLE）
 *
 * 密鑰安全：小程序不持有 SecretKey。先打一次雲函數 /asr-sign 拿到
 * 「5 分鐘有效、綁唯一 voice_id」的簽名 wss URL，之後音訊與結果都直連騰訊雲 ASR，
 * 不經雲函數中轉（少一跳延遲、也不用改造成 Web/WS 雲函數）。
 *
 * 平台門檻（連不上會 onFallback，由通話頁自動降級回近實時分片）：
 *   - 小程序後台「socket 合法域名」需加入 wss://asr.cloud.tencent.com
 *   - CloudBase HTTP 網關需有 /asr-sign 路由指向 asr-sign 雲函數
 *   - 需騰訊雲主帳號 APPID（可寫進雲函數環境變數，或在設定頁輸入）
 *   - 教育版體驗版／真機強制校驗合法域名；開發者工具可勾「不校驗合法域名」先測
 */

import Taro from '@tarojs/taro'
import {
  getAsrHttpBase,
  getAsrHttpToken,
  getAsrChannel,
  getAsrEngine,
  invalidateRecorderBinding,
  StreamingHandlers
} from './asr'

/** 16kHz × 16bit × 單聲道 = 32000 bytes/s；200ms = 6400 bytes（1:1 實時率） */
export const LIVE_TICK_MS = 200
export const LIVE_BYTES_PER_TICK = 6400
/** 雲函數簽名 URL 有效期 5 分鐘；超過就重新要一次 */
const MAX_SESSION_MS = 60000
/** 等 final:1 的上限，逾時自行收攤避免 UI 卡住 */
const FINAL_WAIT_MS = 2000
const STOP_FLUSH_WAIT_MS = 800
/** 連上 WebSocket 的上限：域名被擋／網絡卡住時盡快降級，不要讓主鍵一直轉圈 */
const CONNECT_TIMEOUT_MS = 6000
/** 取簽名 URL 的請求上限 */
const SIGN_TIMEOUT_MS = 6000

const STORAGE_KEY_APP_ID = 'asrAppId'
const STORAGE_KEY_ENABLED = 'liveStreamEnabled'

export interface LiveHandlers extends StreamingHandlers {
  /** 連線／服務不可用時呼叫，通話頁據此降級回近實時分片 */
  onFallback?: (reason: string) => void
}

type LiveState = 'idle' | 'connecting' | 'live' | 'ending' | 'closed'

/** ---------- 設定 ---------- */

export function getAsrAppId(): string {
  try {
    const v = Taro.getStorageSync(STORAGE_KEY_APP_ID)
    return typeof v === 'string' ? v.trim() : ''
  } catch (e) { return '' }
}

export function setAsrAppId(id: string) {
  Taro.setStorageSync(STORAGE_KEY_APP_ID, (id || '').trim())
}

/** 預設開啟：使用者明確要求逐字流式；連不上會自動降級，不會卡死 */
export function isLiveStreamEnabled(): boolean {
  try { return Taro.getStorageSync(STORAGE_KEY_ENABLED) !== false } catch (e) { return true }
}

export function setLiveStreamEnabled(on: boolean) {
  Taro.setStorageSync(STORAGE_KEY_ENABLED, !!on)
}

export function isLiveStreamSupported(): boolean {
  return Taro.getEnv() === 'WEAPP' && getAsrChannel() === 'http'
}

/** ---------- HTTP 工具（與 asr.ts 的網關回傳格式相容） ---------- */

function httpHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const token = getAsrHttpToken()
  return { ...(token ? { 'x-asr-token': token } : {}), ...extra }
}

function parseResult(data: any): any {
  if (!data) return null
  if (typeof data === 'string') {
    try { return JSON.parse(data) } catch (e) { return { ok: false, msg: data.slice(0, 160) } }
  }
  if (typeof data === 'object') {
    if (typeof data.body === 'string') {
      try { return JSON.parse(data.body) } catch (e) { return { ok: false, msg: data.body.slice(0, 160) } }
    }
    return data
  }
  return null
}

/** 低成本探測：GET /asr-sign，不產生簽名、不消耗 ASR 次數 */
export async function probeAsrSign(): Promise<{ ok: boolean; detail: string }> {
  const url = `${getAsrHttpBase()}/asr-sign`
  try {
    const res: any = await Taro.request({ url, method: 'GET', header: httpHeaders(), timeout: 8000 })
    const r = parseResult(res?.data)
    if (!r?.ok) return { ok: false, detail: r?.msg || `HTTP ${res?.statusCode || '?'}` }
    if (!r.secretsConfigured) {
      return { ok: false, detail: 'asr-sign 已連通，但雲函數缺少騰訊雲密鑰：執行 bash scripts/push-fn-secrets.sh' }
    }
    const appIdState = r.appIdConfigured ? 'APPID 已配置' : 'APPID 未配置（可在設定頁輸入）'
    return { ok: true, detail: `簽名服務可達：${appIdState}${r.tokenRequired ? '，需令牌' : ''}` }
  } catch (e: any) {
    return { ok: false, detail: e?.errMsg || e?.message || String(e) }
  }
}

/**
 * 把騰訊雲 ASR 的錯誤碼／平台錯誤翻成「下一步該做什麼」。
 * 這層很重要：socket 合法域名沒配時，微信給的錯誤訊息很含糊，
 * 不翻譯使用者只會看到「連線失敗」，不知道要去後台加域名。
 */
export function explainLiveError(e: any): string {
  const raw = String(e?.errMsg || e?.message || e || '')
  if (/url not in domain list|不在以下.*合法域名|domain list|非法域名|socket.*domain/i.test(raw)) {
    return 'wx.connectSocket 被「socket 合法域名」白名單擋下。\n' +
      '小程序後台 → 開發管理 → 開發設定 → 伺服器域名 → socket 合法域名，加入 wss://asr.cloud.tencent.com；\n' +
      '開發者工具可先勾「不校驗合法域名」在模擬器測試。'
  }
  const m = raw.match(/(?:code["':\s]*|錯誤\()(\d{4})/)
  const code = m ? Number(m[1]) : 0
  const table: Record<number, string> = {
    4000: '音訊推送超過 1:1 實時率（1 秒內送了超過 3 秒音訊）。檢查 200ms／6400 bytes 節流。',
    4001: '請求參數不合法：確認 APPID、voice_id、engine_model_type 與簽名原文一致。',
    4002: '騰訊雲簽名鑑權失敗：確認 APPID 與 SecretId／SecretKey 屬於同一個主帳號，且雲函數時間正確。',
    4003: '這個 APPID 尚未開通語音識別服務：到 https://console.cloud.tencent.com/asr 點「立即開通」（會一次打開一句話識別與實時語音識別）。',
    4004: '即時識別資源包額度已用盡：到語音識別控制台領免费資源包或開啟後付費。',
    4005: '騰訊雲帳號欠費停止服務。',
    4006: '即時識別並發超限（單帳號預設 200 路）。',
    4007: '音訊解碼失敗：確認送到的是 16kHz／16bit／單聲道 PCM，且 voice_format=1。',
    4008: '超過 15 秒沒收到音訊，騰訊雲已主動斷線。',
    4009: 'WebSocket 連線中斷，可能是網絡不穩。',
    4010: '上傳了未知的文字訊息；音訊必須用 binary message 傳。',
    5000: '騰訊雲側負載過高或網絡抖動，重新開始一次識別即可。',
    5001: '騰訊雲側負載過高或網絡抖動，重新開始一次識別即可。',
    5002: '騰訊雲側負載過高或網絡抖動，重新開始一次識別即可。'
  }
  if (code && table[code]) return table[code]
  if (/APPID_MISSING|缺少騰訊雲 APPID/.test(raw)) {
    return '缺少騰訊雲 APPID：到「設定 → 語音服務 → 騰訊雲 APPID」輸入主帳號 APPID（帳號中心可查，純數字）。'
  }
  if (/asr-sign|404|not found|路由/i.test(raw)) {
    return '找不到 /asr-sign：CloudBase 控制台 → HTTP 網關 → 路由管理 → 新增路徑 /asr-sign 指向雲函數 asr-sign，並部署該函數。'
  }
  return raw || '逐字流式連線失敗'
}

/** ---------- 串流狀態 ---------- */

let state: LiveState = 'idle'
let handlers: LiveHandlers = {}
let recorder: any = null
let bound = false
let socket: any = null
let pushTimer: any = null
let finalizeTimer: any = null
let endTimer: any = null
let sessionTimer: any = null
let connectTimer: any = null
/** 麥克風無音訊看守：錄音開始後 4 秒仍推不出任何 bytes 就降級 */
let frameWatchTimer: any = null
let stopRequested = false
let ended = false
let fallbackSent = false

/** 音訊佇列：以 Uint8Array 片段保存，避免每 200ms 反覆搬整段大陣列 */
let chunks: Uint8Array[] = []
let queued = 0
let sentBytes = 0

function clearTimers() {
  if (pushTimer) clearInterval(pushTimer)
  for (const t of [finalizeTimer, endTimer, sessionTimer, connectTimer, frameWatchTimer]) {
    if (t) clearTimeout(t)
  }
  pushTimer = finalizeTimer = endTimer = sessionTimer = connectTimer = frameWatchTimer = null
}

function reset() {
  clearTimers()
  chunks = []
  queued = 0
  sentBytes = 0
  stopRequested = false
  ended = false
  fallbackSent = false
  socket = null
  // 與 asr.ts 共用同一個 RecorderManager 單例，每次啟動都要重新設定回調
  bound = false
  state = 'idle'
}

function pushFrame(buf: ArrayBuffer) {
  const a = new Uint8Array(buf)
  if (!a.length) return
  chunks.push(a)
  queued += a.length
}

/** 從佇列取出恰好 n bytes；不足回 null（維持 1:1，不補靜音、不超前推流） */
function take(n: number): Uint8Array | null {
  if (queued < n) return null
  const out = new Uint8Array(n)
  let off = 0
  while (off < n) {
    const c = chunks[0]
    const need = n - off
    if (c.length <= need) {
      out.set(c, off); off += c.length
      chunks.shift(); queued -= c.length
    } else {
      out.set(c.subarray(0, need), off); off += need
      chunks[0] = c.subarray(need); queued -= need
    }
  }
  return out
}

function drainAll(): Uint8Array | null {
  if (queued === 0) return null
  const out = new Uint8Array(queued)
  let off = 0
  for (const c of chunks) { out.set(c, off); off += c.length }
  chunks = []
  queued = 0
  return out
}

function socketSend(data: ArrayBuffer | string) {
  if (!socket) return
  try {
    const p = socket.send({ data })
    if (p && typeof p.catch === 'function') p.catch(() => { /* onError 統一處理 */ })
  } catch (e) { /* ignore */ }
}

function sendBinary(data: Uint8Array) {
  // ending 階段仍要送完最後一段音訊，不能只允許 live
  if (!socket || (state !== 'live' && state !== 'ending')) return
  // 明確複製成全新的 ArrayBuffer：
  // data.buffer 可能是 SharedArrayBuffer，且 slice 會連底層多餘區間一起帶上
  const ab = new ArrayBuffer(data.byteLength)
  new Uint8Array(ab).set(data)
  socketSend(ab)
  sentBytes += data.byteLength
  if (frameWatchTimer) { clearTimeout(frameWatchTimer); frameWatchTimer = null }
}

function sendText(text: string) {
  socketSend(text)
}

function closeSocket() {
  try { socket?.close({ code: 1000, reason: 'done' }) } catch (e) { /* ignore */ }
  socket = null
}

function emitEnd() {
  if (ended) return
  ended = true
  clearTimers()
  // 先設 closed 再 close：close 若同步觸發 onClose，才不會被誤判成「提前關閉」
  state = 'closed'
  const h = handlers
  handlers = {}
  closeSocket()
  invalidateRecorderBinding()
  try { h.onEnd?.() } catch (e) { /* ignore */ }
}

/** 不可用時只降級一次，避免每次連線都先失敗一輪 */
function fallback(reason: string) {
  if (fallbackSent) return
  fallbackSent = true
  const hint = explainLiveError(reason)
  state = 'closed'
  const h = handlers
  handlers = {}
  try { h.onError?.(hint) } catch (e) { /* ignore */ }
  closeSocket()
  try { recorder?.stop() } catch (e) { /* ignore */ }
  clearTimers()
  // 把 RecorderManager 單例的回調還給 asr.ts，降級後才收得到音訊幀
  invalidateRecorderBinding()
  // 降級會由 onFallback 直接接管並繼續錄音，這裡刻意不發 onEnd：
  // 否則 onEnd 先把 recording 設 false，會覆蓋掉降級流程的狀態
  try { h.onFallback?.(hint) } catch (e) { /* ignore */ }
}

/** 把錄音機綁上回調（只綁一次，與 asr.ts 的 recorder 是同一個單例） */
function bindRecorder() {
  if (bound || !recorder) return
  recorder.onStart(() => {
    state = 'live'
    if (frameWatchTimer) clearTimeout(frameWatchTimer)
    frameWatchTimer = setTimeout(() => {
      frameWatchTimer = null
      if (state === 'live' && sentBytes === 0) {
        fallback('4 秒內收不到麥克風音訊（模擬器收音不穩或麥克風權限被拒）')
      }
    }, 4000)
    try { handlers.onStart?.() } catch (e) { /* ignore */ }
  })
  recorder.onFrameRecorded((res: any) => {
    if (state !== 'live' && state !== 'ending') return
    if (res?.frameBuffer) pushFrame(res.frameBuffer)
    if (res?.isLastFrame) void finishStream()
  })
  recorder.onStop(() => { void finishStream() })
  recorder.onError((err: any) => {
    fallback(err?.errMsg || '錄音失敗')
  })
  bound = true
}

/** 每 200ms 推一包 6400 bytes；不足就等下一幀，不補靜音、不超前 */
function startPushing() {
  pushTimer = setInterval(() => {
    if (state !== 'live') return
    const packet = take(LIVE_BYTES_PER_TICK)
    if (packet) sendBinary(packet)
  }, LIVE_TICK_MS)
}

function handleMessage(raw: any) {
  if (typeof raw !== 'string') return
  let msg: any
  try { msg = JSON.parse(raw) } catch (e) { return }

  if (msg.code !== undefined && msg.code !== 0) {
    fallback(`騰訊雲 ASR 錯誤 code ${msg.code}: ${msg.message || ''}`)
    return
  }
  if (msg.final === 1) { emitEnd(); return }

  const r = msg.result
  if (!r || typeof r.slice_type === 'undefined') return
  const text = String(r.voice_text_str || '').trim()
  if (r.slice_type === 1 && text) {
    try { handlers.onPartial?.(text) } catch (e) { /* ignore */ }
  } else if (r.slice_type === 2 && text) {
    try { handlers.onFinal?.(text) } catch (e) { /* ignore */ }
  }
  // slice_type 0 是句首，不必動 UI
}

/** 停止錄音 → 送完剩餘音訊 → {"type":"end"} → 等 final:1 */
async function finishStream() {
  if (state !== 'live' && state !== 'ending') return
  if (state === 'ending') return
  state = 'ending'
  if (pushTimer) { clearInterval(pushTimer); pushTimer = null }
  if (finalizeTimer) { clearTimeout(finalizeTimer); finalizeTimer = null }

  const rest = drainAll()
  if (rest && rest.length) sendBinary(rest)
  sendText('{"type":"end"}')

  endTimer = setTimeout(() => emitEnd(), FINAL_WAIT_MS)
}

/** ---------- 對外 API ---------- */

/**
 * 開始逐字流式識別。整個連線流程非同步；失敗會走 onFallback。
 * @returns false 代表當下環境不支援（呼叫端應直接改走近實時分片）
 */
export function startLiveAsr(h: LiveHandlers): boolean {
  if (!isLiveStreamSupported() || !isLiveStreamEnabled()) return false
  if (state === 'connecting' || state === 'live') return false

  reset()
  handlers = h
  state = 'connecting'

  void (async () => {
    let signed: any
    try {
      const res: any = await Taro.request({
        url: `${getAsrHttpBase()}/asr-sign`,
        method: 'POST',
        data: { appId: getAsrAppId(), engine: getAsrEngine() },
        header: httpHeaders({ 'Content-Type': 'application/json' }),
        timeout: SIGN_TIMEOUT_MS
      })
      signed = parseResult(res?.data)
      if (!signed?.ok || !signed.url) {
        fallback(signed?.msg || `HTTP ${res?.statusCode || '?'} 簽名失敗`)
        return
      }
    } catch (e: any) {
      fallback(e?.errMsg || e?.message || String(e))
      return
    }

    if (state !== 'connecting') return // 期間已被 cancelLiveAsr()

    // 連線逾時：不要無限期停在「正在連線語音服務…」，逾時即降級近實時分片
    connectTimer = setTimeout(() => {
      connectTimer = null
      if (state === 'connecting') fallback('WebSocket 連線逾時（6 秒）')
    }, CONNECT_TIMEOUT_MS)

    try {
      socket = await Taro.connectSocket({ url: signed.url })
    } catch (e: any) {
      fallback(e?.errMsg || e?.message || String(e))
      return
    }
    if (state !== 'connecting') { closeSocket(); return }

    socket.onOpen(() => {
      if (connectTimer) { clearTimeout(connectTimer); connectTimer = null }
      if (state !== 'connecting') return
      try {
        if (!recorder) recorder = Taro.getRecorderManager()
        bindRecorder()
        recorder.start({
          duration: MAX_SESSION_MS,
          sampleRate: 16000,
          numberOfChannels: 1,
          format: 'PCM',
          frameSize: 4
        })
        startPushing()
        sessionTimer = setTimeout(() => { void stopLiveAsr() }, MAX_SESSION_MS + 500)
      } catch (e: any) {
        fallback(e?.errMsg || 'PCM 錄音啟動失敗')
      }
    })

    socket.onMessage((res: any) => handleMessage(res?.data))
    socket.onError((err: any) => fallback(err?.errMsg || 'WebSocket 連線失敗'))
    socket.onClose(() => {
      if (state === 'live' || state === 'ending' || state === 'connecting') {
        // 非預期關閉：交給 fallback 降級；正常收攤時 state 已是 closed
        fallback('WebSocket 提前關閉（socket 合法域名／網絡／騰訊雲服務）')
      }
    })
  })()

  return true
}

/** 停止並定稿；最後一幀、{"type":"end"}、final:1 都會自動處理 */
export function stopLiveAsr() {
  if (state !== 'live' && state !== 'connecting' && state !== 'ending') return
  if (stopRequested) return
  stopRequested = true
  if (state === 'connecting') {
    // 還沒連上就按停止：直接關閉，不啟動降級重試
    ended = true
    state = 'closed'
    closeSocket()
    clearTimers()
    invalidateRecorderBinding()
    const h = handlers
    handlers = {}
    try { h.onEnd?.() } catch (e) { /* ignore */ }
    return
  }
  try { recorder?.stop() } catch (e) { /* ignore */ }
  // 部分基礎庫不回 isLastFrame / onStop，逾時自行收尾
  finalizeTimer = setTimeout(() => { void finishStream() }, STOP_FLUSH_WAIT_MS)
}

/** 頁面卸載時靜默收攤，不觸發降級與 setState */
export function cancelLiveAsr() {
  const wasActive = state !== 'idle' && state !== 'closed'
  handlers = {}
  state = 'closed'
  reset()
  invalidateRecorderBinding()
  if (wasActive) {
    try { recorder?.stop() } catch (e) { /* ignore */ }
  }
}

export function isLiveActive(): boolean {
  return state === 'live' || state === 'connecting' || state === 'ending'
}

/** 診斷用：目前已推送的音訊 bytes */
export function getLiveSentBytes(): number { return sentBytes }
