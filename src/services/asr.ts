/**
 * 語音識別（ASR）+ 語音合成（TTS）
 *
 * 只走真實音頻，沒有任何 Mock。雲端能力都跑在騰訊雲 CloudBase 雲函數，
 * 有兩種入口（**預設走 HTTP URL，因為教育版學校未認證時 wx.cloud 不可用**）：
 *
 *   A) HTTP URL 直調（預設，不需學校認證）
 *      整段模式：錄音 → wx.request POST 二進位 → HTTP 網關 /asr → 一句話識別
 *      近實時模式：onFrameRecorded 分片 → 前 3 輪每 1.2s、之後每 2.5s
 *                 重送「目前為止的完整 mp3」→ 灰色文字持續刷新
 *                 → 音訊沒增長就跳過該次請求 → 停止時定稿成段落
 *      快捷回覆 → wx.request POST /tts → base64 mp3 → 播放
 *
 *   B) wx.cloud（學校已認證時，在「改 URL」填 __CLOUD__ 即切回；清空則回到內建 HTTP 預設）
 *      錄音 → 雲存儲 → wx.cloud.callFunction('asr') → 騰訊雲一句話識別（僅整段模式）
 *
 * 兩條路最終都是「段落化文本 → 盲文編碼 → BLE」，業務層不用改。
 * 注意：教育版沒有同聲傳譯插件，HTTP 網關也不是 WebSocket 流式接口，
 * 所以「近實時」是短間隔重送一句話識別，不是 100ms 級真流式。
 *
 * 插件（同聲傳譯）只在**編譯期顯式開啟**時才嘗試加載：
 *   bun run dev:weapp:si  → ENABLE_WECHAT_SI=1，app.json 才宣告插件
 *   bun run dev:weapp     → 完全不呼叫 requirePlugin，直接走近實時分片雲函數識別
 * 教育版沒有插件管理入口 / appid 未授權時，這樣可以避免每次操作都在
 * 控制台拋「插件不可用」的紅字。雲開發都不可用時明確提示，不用預置句子假裝識別。
 */

import Taro from '@tarojs/taro'
import { isCloudReady, getCloudError, probeCloud } from './cloud'
import { startH5Mic, h5MicSupported, encodeWav, H5MicSession } from './h5Mic'
import { pingMicBridge, startMicBridgeStream, stopMicBridgeStream, cancelMicBridgeStream, isMicBridgeStreaming } from './micBridge'

/** 雲函數名稱（需先部署 cloudfunctions/asr 與 cloudfunctions/tts） */
const CLOUD_ASR_FUNCTION = 'asr'
const CLOUD_TTS_FUNCTION = 'tts'

/** 錄音上限（毫秒）。一句話識別接口限制 60 秒 / 3MB */
export const MAX_RECORD_MS = 60000

/** 是否為微信開發者工具模擬器：模擬器不採集麥克風，語音識別不會出字 */
function isDevtoolsSimulator(): boolean {
  try {
    return Taro.getEnv() === 'WEAPP' && (Taro.getSystemInfoSync() as any)?.platform === 'devtools'
  } catch (e) { return false }
}

// ============ 零之一、HTTP 網關 base URL（學校未認證時的主力通道） ============

declare const __ASR_HTTP_BASE__: string

/**
 * tcb CLI 建立的環境（ap-shanghai）的 HTTP 訪問服務默認域名。
 *
 * 實測（2026-11-11）：
 *   <env>.service.tcloudbase.com          → INVALID_PATH（環境有效，只差路由）✅
 *   <env>.ap-shanghai.app.tcloudbase.com  → INVALID_ENV（這個環境不適用該域名）❌
 * 所以不要改成 app.tcloudbase.com 格式；若控制台給了別的默認域名，用「改 URL」覆寫。
 */
const DEFAULT_HTTP_BASE = 'https://kyminip2627-d3gtxt01mb781d9b8.service.tcloudbase.com'
const STORAGE_KEY_BASE = 'asrHttpBase'
const STORAGE_KEY_TOKEN = 'asrHttpToken'

const INJECTED_HTTP_BASE = typeof __ASR_HTTP_BASE__ === 'string' ? __ASR_HTTP_BASE__ : ''

// ============ 零之二、識別語言（普通話／粵語／多方言） ============

/** 識別語言：普通話、粵語、多方言 */
export type AsrLanguage = 'zh' | 'yue' | 'dialect'

export interface AsrLanguageOption {
  key: AsrLanguage
  label: string
  engine: string
  note: string
}

/**
 * 騰訊雲 ASR 引擎代碼（一句話識別與實時識別共用同一組引擎名）：
 *   16k_zh         普通話（16k 通用）
 *   16k_ca         粵語
 *   16k_zh_dialect 多方言（23 種，含粵語；普通話也認得，容錯最強）
 *
 * 舊版把引擎寫死 16k_zh，講粵語會被當普通話聽 → 出不到字。
 */
export const ASR_LANGUAGES: Record<AsrLanguage, AsrLanguageOption> = {
  zh: { key: 'zh', label: '普通話', engine: '16k_zh', note: '標準普通話，辨識最準' },
  yue: { key: 'yue', label: '粵語', engine: '16k_ca', note: '廣東話（粵語專用引擎）' },
  dialect: { key: 'dialect', label: '多方言', engine: '16k_zh_dialect', note: '普通話＋23 種方言混合' }
}

const STORAGE_KEY_LANG = 'asrLanguage'

/**
 * 識別語言優先序：本機設定 > 預設多方言。
 * 預設用多方言（16k_zh_dialect）：普通話＋粵語通吃，開箱即用，
 * 不用使用者自己鑽進設定頁切換——舊預設普通話會把粵語當普通話聽，
 * 講「我想食蛋糕」只聽出一個「我」字。
 */
export function getAsrLanguage(): AsrLanguage {
  try {
    const v = Taro.getStorageSync(STORAGE_KEY_LANG)
    if (v === 'zh' || v === 'yue' || v === 'dialect') return v
  } catch (e) { /* ignore */ }
  return 'dialect'
}

export function setAsrLanguage(lang: AsrLanguage): void {
  try { Taro.setStorageSync(STORAGE_KEY_LANG, lang) } catch (e) { /* ignore */ }
}

/** 目前語言對應的騰訊雲引擎代碼，給 /asr 與 /asr-sign 使用 */
export function getAsrEngine(): string {
  return ASR_LANGUAGES[getAsrLanguage()].engine
}

/**
 * HTTP 網關 base URL 優先序：本機設定 > 編譯期注入 > 內建預設。
 * 設為空字串可關閉 HTTP 通道，改回 wx.cloud。
 */
export function getAsrHttpBase(): string {
  let saved = ''
  try {
    const v = Taro.getStorageSync(STORAGE_KEY_BASE)
    if (typeof v === 'string') saved = v.trim()
  } catch (e) {
    /* ignore */
  }
  if (saved === '__CLOUD__') return '' // 特殊值：明確切回 wx.cloud
  if (saved) return saved.replace(/\/+$/, '')
  return (INJECTED_HTTP_BASE || DEFAULT_HTTP_BASE).replace(/\/+$/, '')
}

/** 允許在小程序裡改 URL（例如換環境），也可填 '__CLOUD__' 切回 wx.cloud */
export function setAsrHttpBase(base: string) {
  Taro.setStorageSync(STORAGE_KEY_BASE, (base || '').trim())
}

/** 選填的 HTTP 呼叫令牌，對應雲函數環境變數 ASR_HTTP_TOKEN */
export function getAsrHttpToken(): string {
  try {
    const v = Taro.getStorageSync(STORAGE_KEY_TOKEN)
    return typeof v === 'string' ? v.trim() : ''
  } catch (e) {
    return ''
  }
}

export function setAsrHttpToken(token: string) {
  Taro.setStorageSync(STORAGE_KEY_TOKEN, (token || '').trim())
}

function httpUrl(path: string): string {
  return `${getAsrHttpBase()}/${path}`
}

function httpHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const token = getAsrHttpToken()
  return {
    ...(token ? { 'x-asr-token': token } : {}),
    'x-asr-engine': getAsrEngine(),
    ...extra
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

// ============ 零、插件開關（編譯期常量，未注入時 typeof 安全退回 false） ============

declare const __ENABLE_WECHAT_SI__: string

const PLUGIN_ENABLED =
  typeof __ENABLE_WECHAT_SI__ === 'string' && __ENABLE_WECHAT_SI__ === '1'

/** 編譯時是否啟用了同聲傳譯插件 */
export function isPluginEnabled(): boolean {
  return PLUGIN_ENABLED
}

/** 給 UI 看的插件狀態說明 */
export function getPluginStatusText(): string {
  return PLUGIN_ENABLED
    ? '同聲傳譯插件：已啟用（真正的流式實時識別）'
    : '同聲傳譯插件：不可用（教育版無插件入口）→ 近實時雲函數分片識別'
}

// ============ 一、同聲傳譯插件（可選的實時增強） ============

let recognitionManager: any = null

type RecognizeCallback = (text: string, isFinal: boolean) => void
type ErrorCallback = (msg: string) => void

let currentCallback: RecognizeCallback | null = null
let currentError: ErrorCallback | null = null

/**
 * 初始化插件識別管理器
 * @returns 是否成功（false = 插件不可用，應改用錄音 + 雲開發識別）
 */
export function initRealtimeAsr(onResult: RecognizeCallback, onError?: ErrorCallback): boolean {
  // 沒用 dev:weapp:si 編譯就不碰 requirePlugin，避免未授權插件拋錯
  if (!PLUGIN_ENABLED) return false
  if (Taro.getEnv() !== 'WEAPP') return false

  try {
    const plugin = Taro.requirePlugin('WechatSI')
    recognitionManager = plugin.getRecordRecognitionManager()

    currentCallback = onResult
    currentError = onError || null

    recognitionManager.onRecognize((res: any) => {
      currentCallback?.(res.result, false)
    })

    recognitionManager.onStop((res: any) => {
      currentCallback?.(res.result, true)
    })

    recognitionManager.onError((res: any) => {
      currentError?.(`識別錯誤(${res.retcode}): ${res.msg || '未知'}`)
    })

    return true
  } catch (e: any) {
    console.warn('[ASR] 插件不可用：', e?.message || e)
    recognitionManager = null
    return false
  }
}

/** 開始一段實時識別（插件限制單段最長 60s） */
export function startRealtimeRecognition(): boolean {
  if (!recognitionManager) return false
  try {
    recognitionManager.start({ duration: MAX_RECORD_MS, lang: 'zh_CN' })
    return true
  } catch (e) {
    return false
  }
}

/** 結束當前識別段（會觸發 onStop） */
export function stopRealtimeRecognition() {
  try {
    recognitionManager?.stop()
  } catch (e) {
    /* ignore */
  }
}

/** 插件是否可用（用於 UI 判斷走哪條路） */
export function hasPlugin(): boolean {
  return !!recognitionManager
}

// ============ 二、真實錄音機 + 近實時分片識別 ============

export interface RecorderResult {
  tempFilePath: string
  duration: number
  fileSize: number
  /** H5（瀏覽器）整段錄音：service 層已直接辨識，文字隨結果帶回；weapp 沒有這個欄位 */
  text?: string
}

export interface RecorderHandlers {
  onStart?: () => void
  onStop?: (res: RecorderResult) => void
  onError?: (msg: string) => void
}

export interface StreamingHandlers {
  onStart?: () => void
  /** 灰色中間結果：每次重送識別後刷新，不進正式段落 */
  onPartial?: (text: string) => void
  /** 停止後定稿：進正式段落並轉盲文 */
  onFinal?: (text: string) => void
  onError?: (msg: string) => void
  onEnd?: () => void
}

/**
 * 近實時分片刷新速度（可在「設定 → 語音服務 → 近實時刷新速度」切換）
 *
 * 每輪實際週期 = 間隔 + 雲端識別時間（實測 /asr 約 0.6~0.7 秒）。
 * 開頭幾輪用較短間隔，讓「第一個字」快點冒出來，之後回到 steadyMs 省額度。
 */
export type FlushSpeed = 'fast' | 'standard' | 'eco'
export interface FlushPreset { fastMs: number; steadyMs: number; fastRounds: number }

export const FLUSH_PRESETS: Record<FlushSpeed, FlushPreset> = {
  fast: { fastMs: 500, steadyMs: 1100, fastRounds: 4 },
  standard: { fastMs: 800, steadyMs: 1500, fastRounds: 4 },
  eco: { fastMs: 1200, steadyMs: 2500, fastRounds: 3 }
}

export const FLUSH_SPEED_LABEL: Record<FlushSpeed, string> = {
  fast: '快',
  standard: '標準',
  eco: '省額度'
}

const STORAGE_KEY_FLUSH_SPEED = 'asrFlushSpeed'

export function getFlushSpeed(): FlushSpeed {
  try {
    const v = Taro.getStorageSync(STORAGE_KEY_FLUSH_SPEED)
    if (v === 'fast' || v === 'standard' || v === 'eco') return v
  } catch (e) { /* ignore */ }
  return 'standard'
}

export function setFlushSpeed(speed: FlushSpeed): void {
  try { Taro.setStorageSync(STORAGE_KEY_FLUSH_SPEED, speed) } catch (e) { /* ignore */ }
}

export function getFlushPreset(): FlushPreset {
  return FLUSH_PRESETS[getFlushSpeed()]
}

/** 標準速度的常數（相容舊介面／顯示用） */
export const STREAM_FLUSH_MS = FLUSH_PRESETS.standard.steadyMs
export const STREAM_FAST_FLUSH_MS = FLUSH_PRESETS.standard.fastMs
export const STREAM_FAST_ROUNDS = FLUSH_PRESETS.standard.fastRounds
/** 中間輪請求上限：慢請求／卡住的請求不要拖住下一輪刷新，逾時即放棄等下一輪 */
const STREAM_FLUSH_TIMEOUT_MS = 5000
/** 定稿輪給較長時間，寧可多等一會也不要丟掉最後一句 */
const STREAM_FINAL_TIMEOUT_MS = 12000
/** frameSize 單位 KB；48kbps mp3 約 0.67 秒回一幀 */
export const STREAM_FRAME_KB = 4
/** 單次會話上限，配合騰訊雲一句話識別 60 秒限制 */
export const STREAM_MAX_MS = MAX_RECORD_MS

let recorder: any = null
let normalHandlers: RecorderHandlers = {}
let streamHandlers: StreamingHandlers = {}
let bound = false
let recording = false
let activeMode: 'normal' | 'stream' | null = null

let streamFrames: ArrayBuffer[] = []
/** setTimeout handle（自適應間隔，不能再用固定 setInterval） */
let streamTimer: any = null
/** 麥克風無音訊看守：onStart 後 4 秒仍收不到任何 frames 就收攤，避免 UI 一直卡在「即時識別中」 */
let streamWatchTimer: any = null
/** 一直接不到字（沒有可辨識的語音）的收尾計時：避免 UI 長時間停在「正在辨識…」 */
let streamNoTextTimer: any = null
let streamBusy = false
let streamPendingFinal = false
let streamFinalized = false
let streamStopRequested = false
let streamFinalText = ''
/** 已送出過的音頻長度：沒有新幀時跳過該次請求，省下一次 ASR 額度 */
let streamLastByteLength = 0
/** 目前已排程的刷新輪次，用來判斷是否還在「快速出首字」階段 */
let streamRound = 0

function concatArrayBuffers(chunks: ArrayBuffer[]): ArrayBuffer {
  const total = chunks.reduce((n, b) => n + b.byteLength, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const b of chunks) {
    out.set(new Uint8Array(b), offset)
    offset += b.byteLength
  }
  return out.buffer
}

/** 直接把 ArrayBuffer 音頻 POST 到 /asr，與整段錄音共用同一雲函數 */
export async function transcribeBufferByHttp(buffer: ArrayBuffer, timeoutMs: number = STREAM_FINAL_TIMEOUT_MS): Promise<string> {
  const res: any = await Taro.request({
    url: httpUrl('asr'),
    method: 'POST',
    data: buffer,
    header: httpHeaders({ 'Content-Type': 'application/octet-stream' }),
    timeout: timeoutMs
  })
  const result = parseHttpResult(res?.data)
  if (result?.ok && typeof result.text === 'string') return result.text
  throw new Error(result?.msg || `HTTP ${res?.statusCode || '?'} 識別失敗`)
}

function clearStreamTimer() {
  if (streamTimer) {
    clearTimeout(streamTimer)
    streamTimer = null
  }
}

function resetStreamState() {
  clearStreamTimer()
  if (streamWatchTimer) { clearTimeout(streamWatchTimer); streamWatchTimer = null }
  if (streamNoTextTimer) { clearTimeout(streamNoTextTimer); streamNoTextTimer = null }
  streamFrames = []
  streamBusy = false
  streamPendingFinal = false
  streamFinalized = false
  streamStopRequested = false
  streamFinalText = ''
  streamLastByteLength = 0
  streamRound = 0
}

/** 近實時分片重新送完整 mp3 的節奏（更快或更省額度由 FlushPreset 控制） */
function scheduleStreamFlush() {
  clearStreamTimer()
  if (activeMode !== 'stream' || streamFinalized) return
  const preset = getFlushPreset()
  const delay = streamRound < preset.fastRounds ? preset.fastMs : preset.steadyMs
  streamTimer = setTimeout(() => {
    streamTimer = null
    if (activeMode !== 'stream' || streamFinalized) return
    streamRound += 1
    void flushStream(false)
      .catch(() => { /* 回調例外不該中斷排程 */ })
      .then(() => {
        if (activeMode === 'stream' && !streamFinalized) scheduleStreamFlush()
      })
  }, delay)
}

async function flushStream(final = false) {
  // 已定稿／已收攤之後，任何遲到的中間輪都不要再改 UI（之前會把「正在辨識…」留在畫面上）
  if (!final && (streamFinalized || activeMode !== 'stream')) return
  if (streamBusy) {
    if (final) streamPendingFinal = true
    return
  }
  if (final) clearStreamTimer()

  if (streamFrames.length === 0) {
    if (final) {
      if (streamFinalText.trim()) streamHandlers.onFinal?.(streamFinalText.trim())
      streamHandlers.onEnd?.()
      streamFrames = []
      streamLastByteLength = 0
    }
    return
  }

  streamBusy = true
  // 必須在 await 前快照，await 期間還會持續收到新的音頻幀
  const audio = concatArrayBuffers(streamFrames)

  try {
    // 靜音或還沒收到下一幀：音訊沒變就不重送，省下一次一句話識別額度
    if (!final && audio.byteLength === streamLastByteLength) return
    streamLastByteLength = audio.byteLength
    // 已有文字就保留上一輪結果，別把灰色文字閃成「正在辨識…」
    if (!streamFinalText) streamHandlers.onPartial?.('正在辨識…')

    const text = (await transcribeBufferByHttp(audio, final ? STREAM_FINAL_TIMEOUT_MS : STREAM_FLUSH_TIMEOUT_MS)).trim()
    // 頁面可能在這段時間卸載（cancelAllRecording）或已進入定稿：
    // 過期的中間結果不要再覆蓋 UI，交給 pendingFinal 重新送最後一次
    if (activeMode !== 'stream' || (!final && streamFinalized)) return
    if (text) {
      streamFinalText = text
      if (streamNoTextTimer) { clearTimeout(streamNoTextTimer); streamNoTextTimer = null }
      streamHandlers.onPartial?.(text)
    } else if (!streamFinalText) {
      // 整段都還沒出字才清空；曾經出過字就保留，避免靜音帧把文字閃掉
      streamHandlers.onPartial?.('')
    }
    if (final) {
      if (streamFinalText.trim()) streamHandlers.onFinal?.(streamFinalText.trim())
      streamHandlers.onEnd?.()
    } else if (streamFinalized) {
      // 結果回來時已進入定稿：交回 pendingFinal 重送，不要留下半途的 UI 狀態
    }
  } catch (e: any) {
    if (activeMode !== 'stream') return
    const msg = e?.message || String(e)
    streamHandlers.onError?.(msg)
    if (final) {
      // 最後一次識別失敗時，仍把上一次成功的文字定稿，不要整段丟掉
      if (streamFinalText.trim()) streamHandlers.onFinal?.(streamFinalText.trim())
      streamHandlers.onEnd?.()
    }
  } finally {
    streamBusy = false
    if (streamPendingFinal) {
      streamPendingFinal = false
      if (activeMode === 'stream') void flushStream(true)
    }
  }
}

function finalizeStream() {
  if (streamFinalized) return
  streamFinalized = true
  clearStreamTimer()
  if (streamNoTextTimer) { clearTimeout(streamNoTextTimer); streamNoTextTimer = null }
  void flushStream(true)
}

function handleStreamFrame(res: any) {
  if (activeMode !== 'stream' || streamFinalized) return
  if (res?.frameBuffer) {
    if (streamWatchTimer) { clearTimeout(streamWatchTimer); streamWatchTimer = null }
    streamFrames.push(res.frameBuffer)
  }
  if (res?.isLastFrame) finalizeStream()
}

function bindRecorder() {
  if (bound || !recorder) return

  recorder.onStart(() => {
    recording = true
    if (activeMode === 'stream') {
      streamHandlers.onStart?.()
      // 權限已過、錄音已開始：若 4 秒內完全沒有音訊幀（模擬器／麥克風被佔用），主動收攤
      if (streamWatchTimer) clearTimeout(streamWatchTimer)
      streamWatchTimer = setTimeout(() => {
        streamWatchTimer = null
        if (activeMode !== 'stream' || streamFinalized || streamFrames.length > 0) return
        streamHandlers.onError?.('4 秒內收不到麥克風音訊（模擬器收音不穩或麥克風權限被拒）')
        finalizeStream()
      }, 4000)
      // 有收到音訊幀但一直沒有任何文字（模擬器假音訊／麥克風細聲）：限時收尾，不要無限「正在辨識…」
      if (streamNoTextTimer) clearTimeout(streamNoTextTimer)
      const noTextWaitMs = isDevtoolsSimulator() ? 5000 : 15000
      streamNoTextTimer = setTimeout(() => {
        streamNoTextTimer = null
        if (activeMode !== 'stream' || streamFinalized || streamFinalText.trim()) return
        streamHandlers.onError?.(isDevtoolsSimulator()
          ? '模擬器不採集麥克風，5 秒內沒有識別到語音；請改用「鍵盤打字」或真機調試'
          : '15 秒內仍未識別到語音，已停止；請檢查麥克風權限或靠近說話')
        finalizeStream()
      }, noTextWaitMs)
    } else {
      normalHandlers.onStart?.()
    }
  })

  recorder.onStop((res: any) => {
    recording = false
    if (activeMode === 'stream') {
      // onFrameRecorded 的 isLastFrame 可能先觸發；finalizeStream 自己冪等
      finalizeStream()
    } else {
      normalHandlers.onStop?.({
        tempFilePath: res.tempFilePath,
        duration: res.duration,
        fileSize: res.fileSize
      })
    }
  })

  recorder.onError((err: any) => {
    recording = false
    const msg = err?.errMsg || '錄音失敗'
    if (activeMode === 'stream') {
      streamHandlers.onError?.(msg)
      finalizeStream()
    } else {
      normalHandlers.onError?.(msg)
    }
  })

  recorder.onFrameRecorded((res: any) => handleStreamFrame(res))
  bound = true
}

/** 開始整段錄音（mp3 / 16kHz / 單聲道，符合一句話識別要求） */
export function startRecording(h: RecorderHandlers): boolean {
  if (Taro.getEnv() === 'WEB') {
    // 瀏覽器（H5）：getUserMedia 取電腦／手機瀏覽器麥克風，停止後轉 WAV 送 /asr
    h5RecHandlers = h
    void runH5Recording(h)
    return true
  }
  if (Taro.getEnv() !== 'WEAPP') {
    h.onError?.('僅微信小程序或網頁版支持錄音')
    return false
  }
  if (isDevtoolsSimulator()) {
    // 開發者工具模擬器：改用本機麥克風橋接（需先 npm run mic-bridge）
    void startSimBridgeRecord(h)
    return true
  }
  try {
    if (!recorder) recorder = Taro.getRecorderManager()
    activeMode = 'normal'
    normalHandlers = h
    streamHandlers = {}
    resetStreamState()
    bindRecorder()
    recorder.start({
      duration: MAX_RECORD_MS,
      sampleRate: 16000,
      numberOfChannels: 1,
      encodeBitRate: 48000,
      format: 'mp3'
    })
    return true
  } catch (e: any) {
    h.onError?.(e?.errMsg || '錄音啟動失敗')
    return false
  }
}

/**
 * 開始近實時識別：錄音不中斷，每 STREAM_FLUSH_MS 重送目前為止的完整 mp3。
 * 只支援 HTTP 網關通道；wx.cloud 通道仍用整段錄音，避免每幀上傳雲存儲。
 */
export function startStreamingAsr(h: StreamingHandlers): boolean {
  if (Taro.getEnv() === 'WEB') {
    if (getAsrChannel() !== 'http') {
      h.onError?.('即時識別目前只支援 HTTP 網關通道')
      return false
    }
    activeMode = 'stream'
    streamHandlers = h
    normalHandlers = {}
    resetStreamState()
    void runH5Streaming()
    return true
  }
  if (Taro.getEnv() !== 'WEAPP') {
    h.onError?.('僅微信小程序或網頁版支持即時錄音')
    return false
  }
  if (getAsrChannel() !== 'http') {
    h.onError?.('即時識別目前只支援 HTTP 網關通道，請改用整段錄音或切回 URL 直調')
    return false
  }
  if (isDevtoolsSimulator()) {
    // 開發者工具模擬器：改用本機麥克風橋接（需先 npm run mic-bridge）
    activeMode = 'stream'
    streamHandlers = h
    normalHandlers = {}
    resetStreamState()
    void startSimBridgeStream(h)
    return true
  }
  try {
    if (!recorder) recorder = Taro.getRecorderManager()
    activeMode = 'stream'
    streamHandlers = h
    normalHandlers = {}
    resetStreamState()
    bindRecorder()
    recorder.start({
      duration: STREAM_MAX_MS,
      sampleRate: 16000,
      numberOfChannels: 1,
      encodeBitRate: 48000,
      format: 'mp3',
      frameSize: STREAM_FRAME_KB
    })
    scheduleStreamFlush()
    return true
  } catch (e: any) {
    resetStreamState()
    h.onError?.(e?.errMsg || '即時錄音啟動失敗')
    return false
  }
}

/** 停止當前錄音（結果在對應模式的回調） */
export function stopRecording() {
  if (Taro.getEnv() === 'WEB') {
    void finishH5Record()
    return
  }
  if (simBridgeRecord) {
    stopMicBridgeStream()
    return
  }
  try {
    recorder?.stop()
  } catch (e) {
    /* ignore */
  }
}

/** 停止近實時識別；最後一幀與 onStop 會自動定稿 */
export function stopStreamingAsr() {
  // 防重入：連點「停止並定稿」不該反覆呼叫 recorder.stop()
  if (activeMode !== 'stream' || streamStopRequested) return
  streamStopRequested = true
  if (Taro.getEnv() === 'WEB') {
    stopH5Stream()
    return
  }
  if (isMicBridgeStreaming()) {
    stopMicBridgeStream()
    return
  }
  stopRecording()
  // 部分基礎庫不回 isLastFrame / onStop，逾時自行定稿，避免 UI 卡在「停止中」
  setTimeout(() => {
    if (activeMode === 'stream' && !streamFinalized) finalizeStream()
  }, 1200)
}

/**
 * 頁面卸載時靜默收攤所有錄音（整段 / 近實時都適用）。
 * 先清空 handlers 再 stop，避免錄音回調對已卸載的元件 setState。
 */
export function cancelAllRecording() {
  activeMode = null
  normalHandlers = {}
  streamHandlers = {}
  cancelMicBridgeStream()
  simBridgeRecord = false
  simBridgeRecFinal = ''
  resetH5State()
  h5RecActive = false
  h5RecHandlers = {}
  if (h5RecSession) { try { h5RecSession.stop() } catch (e) { /* ignore */ } h5RecSession = null }
  clearStreamTimer()
  streamFrames = []
  streamBusy = false
  streamPendingFinal = false
  streamFinalized = true
  streamStopRequested = true
  streamFinalText = ''
  streamLastByteLength = 0
  streamRound = 0
  if (streamWatchTimer) { clearTimeout(streamWatchTimer); streamWatchTimer = null }
  if (streamNoTextTimer) { clearTimeout(streamNoTextTimer); streamNoTextTimer = null }
  try {
    recorder?.stop()
  } catch (e) {
    /* ignore */
  }
}

export function isRecording(): boolean {
  return recording
}

/** 目前環境能否走近實時分片識別（weapp 分片 mp3；H5 瀏覽器週期重送 WAV） */
export function isStreamingSupported(): boolean {
  const env = Taro.getEnv()
  return (env === 'WEAPP' || env === 'WEB') && getAsrChannel() === 'http'
}

export type MicIssue =
  | 'scope-denied'   // 微信麥克風權限（scope.record）未開啟
  | 'privacy-denied' // 未同意微信「用戶私隱保護指引」
  | 'system-denied'  // 系統層麥克風權限被關／裝置層阻擋
  | 'no-device'      // 找不到麥克風裝置
  | 'busy'           // 麥克風被其他程式佔用
  | 'insecure'       // 非 https／localhost，或瀏覽器不支援
  | 'bridge-off'     // 開發者工具的本機麥克風橋接未啟動
  | 'unknown'

export interface RecordPermResult { ok: boolean; msg?: string; issue?: MicIssue }

/**
 * 錄音前確認麥克風權限：
 *   - weapp（手機／電腦微信）：先過微信「用戶私隱保護指引」授權（若基礎庫有），
 *     再檢查 scope.record；未授權時回傳 issue，由頁面彈引導視窗（去設定／再試一次）。
 *   - H5（電腦／手機瀏覽器）：檢查 getUserMedia 是否可用，實際授權由瀏覽器彈。
 */
export async function ensureRecordReady(): Promise<RecordPermResult> {
  const env = Taro.getEnv()
  if (env === 'WEB') {
    if (!h5MicSupported()) {
      return { ok: false, issue: 'insecure', msg: '此瀏覽器不支援麥克風；請用 Chrome／Safari，並以 https 或 localhost 開啟' }
    }
    return { ok: true }
  }
  if (env !== 'WEAPP') return { ok: false, issue: 'unknown', msg: '此環境不支持錄音' }
  // 開發者工具模擬器：沒有真實麥克風授權流程（authorize 會失敗），直接放行讓流程走到橋接判斷
  if (isDevtoolsSimulator()) return { ok: true }
  const anyTaro = Taro as any
  // 一、微信私隱授權（基礎庫 ≥ 2.32.3 且小程序已配置私隱保護指引時才需要）
  try {
    if (typeof anyTaro.getPrivacySetting === 'function') {
      const ps: any = await anyTaro.getPrivacySetting({})
      if (ps?.needAuthorization && typeof anyTaro.requirePrivacyAuthorize === 'function') {
        await anyTaro.requirePrivacyAuthorize({})
      }
    }
  } catch (e: any) {
    return { ok: false, issue: 'privacy-denied', msg: '需要先同意小程序的私隱保護指引（麥克風）才能錄音' }
  }
  // 二、scope.record 麥克風授權
  try {
    const st: any = await Taro.getSetting()
    const auth = st?.authSetting?.['scope.record']
    if (auth === false) {
      return { ok: false, issue: 'scope-denied', msg: '麥克風權限未開啟' }
    }
    if (auth === undefined) {
      try {
        await Taro.authorize({ scope: 'scope.record' })
      } catch (e2: any) {
        const em = String(e2?.errMsg || e2?.message || '')
        if (/system|未授權系統|系统|not allowed/i.test(em)) {
          return { ok: false, issue: 'system-denied', msg: '系統未允許微信使用麥克風' }
        }
        return { ok: false, issue: 'scope-denied', msg: '麥克風權限被拒' }
      }
    }
    return { ok: true }
  } catch (e: any) {
    return { ok: false, issue: 'scope-denied', msg: '麥克風權限被拒：請在設定中允許使用麥克風' }
  }
}

/** 打開微信設定頁讓用戶開啟麥克風（要由用戶點擊觸發）；回傳是否已授權 */
export async function openRecordSetting(): Promise<boolean> {
  try {
    const os: any = await Taro.openSetting()
    return !!(os?.authSetting?.['scope.record'])
  } catch (e) {
    return false
  }
}

/** 把錯誤訊息歸類成麥克風引導類型（唔係麥克風問題就回 null） */
export function micIssueFromMessage(msg: string): MicIssue | null {
  const m = String(msg || '')
  if (!m) return null
  // 「收不到音訊／沒有識別到語音」是收音問題，不是權限問題：唔彈權限引導
  if (/沒有識別到語音|收不到麥克風|麥克風音訊/.test(m)) return null
  if (/橋接|mic-bridge|本機麥克風/i.test(m)) return 'bridge-off'
  if (/NotAllowed|權限被拒|权限被拒|auth deny|authorize:fail|Permission denied|Permission/i.test(m)) return 'scope-denied'
  if (/NotFound|找不到麥克風|DevicesNotFound/i.test(m)) return 'no-device'
  if (/NotReadable|佔用|占用|busy/i.test(m)) return 'busy'
  if (/https|localhost|不支援麥克風|不支持麥克風|Web Audio|環境不支持|环境不支持/i.test(m)) return 'insecure'
  if (/系統|系统|system/i.test(m) && /麥克風|麦克风|microphone|權限|权限/i.test(m)) return 'system-denied'
  if (/沒有識別到語音|收不到麥克風|麥克風音訊|麥克風權限/.test(m) === false && /麥克風|麦克风|microphone/i.test(m)) return 'unknown'
  return null
}

// ---------- H5（瀏覽器）麥克風：電腦／手機瀏覽器 ----------

let h5Session: H5MicSession | null = null
let h5Timer: any = null
let h5MaxTimer: any = null
let h5NoTextTimer: any = null
let h5Active = false
let h5Busy = false
let h5Round = 0
let h5LastPcmLen = 0
let h5FinalText = ''
let h5PendingFinal = false
let h5StopRequested = false

let h5RecSession: H5MicSession | null = null
let h5RecActive = false
let h5RecStartedAt = 0
let h5RecHandlers: RecorderHandlers = {}

/** 只清「下一輪刷新」計時（重排刷新時用，不可清到 60 秒上限／無文字收尾計時） */
function clearH5Timer() {
  if (h5Timer) { clearTimeout(h5Timer); h5Timer = null }
}

function clearH5Timers() {
  clearH5Timer()
  if (h5MaxTimer) { clearTimeout(h5MaxTimer); h5MaxTimer = null }
  if (h5NoTextTimer) { clearTimeout(h5NoTextTimer); h5NoTextTimer = null }
}

function resetH5State() {
  clearH5Timers()
  if (h5Session) { try { h5Session.stop() } catch (e) { /* ignore */ } h5Session = null }
  h5Active = false
  h5Busy = false
  h5Round = 0
  h5LastPcmLen = 0
  h5FinalText = ''
  h5PendingFinal = false
  h5StopRequested = false
}

function h5StreamEnd() {
  clearH5Timers()
  if (h5Session) { try { h5Session.stop() } catch (e) { /* ignore */ } h5Session = null }
  h5Active = false
  streamHandlers.onEnd?.()
}

async function h5StreamFlush(final: boolean) {
  if (h5Busy) {
    if (final) h5PendingFinal = true
    return
  }
  if (!h5Session) {
    if (final) h5StreamEnd()
    return
  }
  if (!final && (!h5Active || h5StopRequested)) return
  let pcm: Int16Array
  try { pcm = h5Session.pcm16k() } catch (e) { pcm = new Int16Array(0) }
  if (pcm.length === 0) {
    if (final) {
      if (h5FinalText.trim()) streamHandlers.onFinal?.(h5FinalText.trim())
      h5StreamEnd()
    }
    return
  }
  if (!final && pcm.length === h5LastPcmLen) return
  h5LastPcmLen = pcm.length
  h5Busy = true
  try {
    if (!h5FinalText) streamHandlers.onPartial?.('正在辨識…')
    const wav = encodeWav(pcm, 16000)
    const text = (await transcribeBufferByHttp(wav, final ? 12000 : 5000)).trim()
    if (!final && !h5Active) return
    if (text) {
      h5FinalText = text
      if (h5NoTextTimer) { clearTimeout(h5NoTextTimer); h5NoTextTimer = null }
      streamHandlers.onPartial?.(text)
    } else if (!h5FinalText) {
      streamHandlers.onPartial?.('')
    }
    if (final) {
      if (h5FinalText.trim()) streamHandlers.onFinal?.(h5FinalText.trim())
      h5StreamEnd()
    }
  } catch (e: any) {
    if (!h5Active && !final) return
    streamHandlers.onError?.(e?.message || String(e))
    if (final) {
      if (h5FinalText.trim()) streamHandlers.onFinal?.(h5FinalText.trim())
      h5StreamEnd()
    }
  } finally {
    h5Busy = false
    if (h5PendingFinal) {
      h5PendingFinal = false
      if (h5Active) void h5StreamFlush(true)
    }
  }
}

function h5ScheduleNext(delay: number) {
  clearH5Timer()
  h5Timer = setTimeout(() => {
    h5Timer = null
    if (!h5Active) return
    h5Round += 1
    void h5StreamFlush(false).then(() => {
      if (!h5Active) return
      const preset = getFlushPreset()
      const next = h5Round < preset.fastRounds ? preset.fastMs : preset.steadyMs
      h5ScheduleNext(next)
    })
  }, delay)
}

async function runH5Streaming() {
  resetH5State()
  h5Active = true
  let session: H5MicSession | null = null
  try {
    session = await startH5Mic()
  } catch (e: any) {
    h5Active = false
    streamHandlers.onError?.(e?.message || String(e))
    streamHandlers.onEnd?.()
    return
  }
  if (!h5Active || h5StopRequested) {
    try { session.stop() } catch (e) { /* ignore */ }
    if (h5StopRequested) h5StreamEnd()
    return
  }
  h5Session = session
  streamHandlers.onStart?.()
  // 最長 60 秒自動定稿（與 weapp 近實時一致）
  h5MaxTimer = setTimeout(() => {
    h5MaxTimer = null
    if (h5Active && !h5StopRequested) stopH5Stream()
  }, STREAM_MAX_MS)
  // 15 秒完全沒有文字就收尾，避免一直停在「正在辨識…」
  h5NoTextTimer = setTimeout(() => {
    h5NoTextTimer = null
    if (!h5Active || h5FinalText.trim()) return
    streamHandlers.onError?.('15 秒內仍未識別到語音，已停止；請檢查麥克風權限或靠近麥克風')
    stopH5Stream()
  }, 15000)
  const preset = getFlushPreset()
  h5ScheduleNext(preset.fastMs)
}

function stopH5Stream() {
  if (h5StopRequested) return
  h5StopRequested = true
  clearH5Timer()
  if (h5Session) { try { h5Session.stop() } catch (e) { /* ignore */ } }
  void h5StreamFlush(true)
}

async function runH5Recording(h: RecorderHandlers) {
  if (h5RecSession) { try { h5RecSession.stop() } catch (e) { /* ignore */ } h5RecSession = null }
  h5RecActive = true
  h5RecHandlers = h
  let session: H5MicSession | null = null
  try {
    session = await startH5Mic()
  } catch (e: any) {
    h5RecActive = false
    h.onError?.(e?.message || String(e))
    return
  }
  if (!h5RecActive) { try { session.stop() } catch (e) { /* ignore */ } return }
  h5RecSession = session
  h5RecStartedAt = Date.now()
  h.onStart?.()
  setTimeout(() => {
    if (h5RecActive && h5RecSession === session) void finishH5Record(h)
  }, MAX_RECORD_MS)
}

async function finishH5Record(h?: RecorderHandlers) {
  const handlers = h || h5RecHandlers
  if (!h5RecActive || !h5RecSession) return
  h5RecActive = false
  const session = h5RecSession
  h5RecSession = null
  try { session.stop() } catch (e) { /* ignore */ }
  const duration = Date.now() - h5RecStartedAt
  let pcm: Int16Array
  try { pcm = session.pcm16k() } catch (e) { pcm = new Int16Array(0) }
  if (!pcm.length) {
    handlers.onError?.('沒有收到麥克風音訊')
    return
  }
  const wav = encodeWav(pcm, 16000)
  try {
    const text = (await transcribeBufferByHttp(wav, 20000)).trim()
    handlers.onStop?.({ tempFilePath: '', duration, fileSize: wav.byteLength, text })
  } catch (e: any) {
    handlers.onError?.(e?.message || String(e))
  }
}

/**
 * 讓下一次 startRecording / startStreamingAsr 重新綁錄音回調。
 *
 * Taro.getRecorderManager() 回的是**全域單例**，onStart / onFrameRecorded 等
 * 是「設定回調」而非疊加監聽；逐字流式模組也曾綁過同一個單例，
 * 所以從流式降級回分片時必須重綁，否則這個模組收不到任何音訊幀。
 */
export function invalidateRecorderBinding() {
  bound = false
}

// ---------- 開發者工具模擬器：本機麥克風橋接（scripts/mic-bridge.mjs） ----------

let simBridgeRecord = false
let simBridgeRecStarted = 0
let simBridgeRecFinal = ''

async function startSimBridgeStream(h: StreamingHandlers) {
  const avail = await pingMicBridge()
  if (activeMode !== 'stream' || streamFinalized) return
  if (!avail) {
    activeMode = null
    h.onError?.('開發者工具需要本機麥克風橋接：在專案資料夾執行 npm run mic-bridge 後再按一次（或用「鍵盤打字」／H5 網頁版）')
    h.onEnd?.()
    return
  }
  startMicBridgeStream({
    onStart: () => { if (activeMode === 'stream') h.onStart?.() },
    onPartial: (t) => { if (activeMode === 'stream') h.onPartial?.(t) },
    onFinal: (t) => { if (activeMode === 'stream') h.onFinal?.(t) },
    onError: (msg) => { if (activeMode === 'stream') h.onError?.(msg) },
    onEnd: () => { activeMode = null; streamHandlers = {}; h.onEnd?.() }
  })
}

async function startSimBridgeRecord(h: RecorderHandlers) {
  activeMode = 'normal'
  normalHandlers = h
  streamHandlers = {}
  simBridgeRecord = true
  simBridgeRecStarted = Date.now()
  simBridgeRecFinal = ''
  const avail = await pingMicBridge()
  if (!simBridgeRecord || activeMode !== 'normal') return
  if (!avail) {
    simBridgeRecord = false
    h.onError?.('開發者工具需要本機麥克風橋接：在專案資料夾執行 npm run mic-bridge 後再按一次')
    return
  }
  startMicBridgeStream({
    onStart: () => { if (simBridgeRecord) h.onStart?.() },
    onPartial: () => { /* 整段模式不出中間文字 */ },
    onFinal: (text) => { simBridgeRecFinal = text },
    onError: (msg) => { if (simBridgeRecord) h.onError?.(msg) },
    onEnd: () => {
      if (!simBridgeRecord) return
      simBridgeRecord = false
      const text = simBridgeRecFinal
      simBridgeRecFinal = ''
      h.onStop?.({ tempFilePath: '', duration: Date.now() - simBridgeRecStarted, fileSize: 0, text })
    }
  })
}

// ============ 三、雲開發識別 ============

/**
 * 把錄音上傳雲存儲，交給雲函數 `asr` 做一句話識別
 * @returns { text, fileID }
 * @throws 未配置雲環境 / 雲函數報錯時拋出，由調用方提示用戶
 */
export async function transcribeByCloud(filePath: string): Promise<{ text: string; fileID: string }> {
  if (!isCloudReady()) {
    throw new Error(`${getCloudError()}（見 docs/cloud-asr-setup.md）`)
  }

  const cloudPath = `asr/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.mp3`
  const uploaded: any = await Taro.cloud.uploadFile({ cloudPath, filePath })

  const res: any = await Taro.cloud.callFunction({
    name: CLOUD_ASR_FUNCTION,
    data: { fileID: uploaded.fileID, engine: getAsrEngine() }
  })

  const result = res?.result
  if (result?.ok && typeof result.text === 'string') {
    return { text: result.text, fileID: uploaded.fileID }
  }

  throw new Error(result?.msg || '雲端識別失敗')
}

/** 刪除雲端臨時錄音（失敗不影響主流程） */
export async function removeCloudAudio(fileID: string) {
  try {
    if (!isCloudReady()) return
    await Taro.cloud.deleteFile({ fileList: [fileID] })
  } catch (e) {
    /* ignore */
  }
}

// ============ 三之一、HTTP URL 直調（學校未認證時的主力通道） ============

/**
 * 錄音檔 → wx.request POST 二進位 → 雲函數 HTTP 網關 /asr。
 *
 * 用 application/octet-stream 傳 ArrayBuffer 而不是 JSON base64：
 * CloudBase 對「文字類請求體」只給 100KB，60 秒 mp3 的 base64 約 480KB 會被擋；
 * 二進位類型走 6MB 上限，且不額外膨脹 33%。
 */
export async function transcribeByHttp(filePath: string): Promise<string> {
  const fs = Taro.getFileSystemManager()
  const audio: ArrayBuffer = fs.readFileSync(filePath) as ArrayBuffer // 不給 encoding → ArrayBuffer
  return transcribeBufferByHttp(audio)
}

/** 快捷回覆文字 → /tts → base64 mp3 → 播放 */
export async function speakByHttp(text: string): Promise<string> {
  const res: any = await Taro.request({
    url: httpUrl('tts'),
    method: 'POST',
    data: { text },
    header: httpHeaders({ 'Content-Type': 'application/json' }),
    timeout: 20000
  })

  const result = parseHttpResult(res?.data)
  if (!result?.ok || !result.audio) {
    throw new Error(result?.msg || `HTTP ${res?.statusCode || '?'} 語音合成失敗`)
  }
  await playBase64Audio(result.audio)
  return 'http-tts'
}

/** GET /asr 健康檢查，不消耗騰訊雲 ASR 次數 */
export async function probeHttp(): Promise<{ ok: boolean; detail: string }> {
  const url = httpUrl('asr')
  try {
    const res: any = await Taro.request({
      url,
      method: 'GET',
      header: httpHeaders(),
      timeout: 8000
    })
    const result = parseHttpResult(res?.data)
    if (result?.ok) {
      if (result.secretsConfigured === false) {
        return {
          ok: false,
          detail: 'HTTP 網關 /asr 已連通，但雲函數缺少騰訊雲密鑰：填好 .env.cloudbase 後執行 bash scripts/push-fn-secrets.sh，再點「重新檢測」。'
        }
      }
      const keyState = result.secretsConfigured === true
        ? '，密鑰已配置'
        : '（舊版健康檢查，未回報密鑰狀態）'
      return {
        ok: true,
        detail: `HTTP 網關可達：${url}${keyState}${result.tokenRequired ? '，需令牌' : ''}`
      }
    }
    return { ok: false, detail: result?.msg || `HTTP ${res?.statusCode || '?'}` }
  } catch (e: any) {
    return { ok: false, detail: e?.errMsg || e?.message || String(e) }
  }
}

// ============ 四、通道狀態 ============

export type AsrChannel = 'http' | 'cloud' | 'none'

/** 當前通道：有 HTTP base 就走 URL 直調（不需學校認證），否則才看 wx.cloud */
export function getAsrChannel(): AsrChannel {
  if (getAsrHttpBase()) return 'http'
  return isCloudReady() ? 'cloud' : 'none'
}

/** 通道的中文名，用於日誌與狀態列 */
export function getChannelLabel(ch?: AsrChannel): string {
  const current = ch || getAsrChannel()
  if (current === 'none') return '未就緒'
  return current === 'http' ? '近實時雲函數識別' : '錄音＋雲函數識別'
}

/** 給 UI 看的傳輸方式說明 */
export function getTransportText(): string {
  const ch = getAsrChannel()
  if (ch === 'http') {
    const preset = getFlushPreset()
    return `傳輸：wx.request → HTTP 網關 /asr；近實時前 ${preset.fastRounds} 輪每 ${preset.fastMs / 1000}s、之後每 ${preset.steadyMs / 1000}s 刷新（${FLUSH_SPEED_LABEL[getFlushSpeed()]}），不需學校認證`
  }
  if (ch === 'cloud') return '傳輸：wx.cloud 雲存儲 + 雲函數（需學校已認證，僅整段錄音）'
  return '傳輸：未就緒'
}

/** 未就緒時給用戶看的原因 */
export function getAsrNotReadyReason(): string {
  const ch = getAsrChannel()
  if (ch === 'http' || ch === 'cloud') return ''
  return getCloudError() || '未配置任何識別通道'
}

/** 統一探測：HTTP 通道打 GET /asr，wx.cloud 通道打 asr 探針 */
export async function probeAsr(): Promise<{ ok: boolean; detail: string }> {
  const ch = getAsrChannel()
  if (ch === 'http') return probeHttp()
  if (ch === 'cloud') return probeCloud()
  return { ok: false, detail: getAsrNotReadyReason() }
}

/**
 * 把雲開發報錯翻譯成「下一步該做什麼」。
 *
 * 注意：`wx.cloud.init` 即使環境沒導入到小程序端也可能不拋錯，
 * 真正失敗會延後到 uploadFile / callFunction，所以必須在這裡分類，
 * 否則使用者只會看到一句「識別失敗」，分不清是沒綁環境、沒部署還是沒密鑰。
 */
export function explainCloudError(e: any): string {
  const msg = String(e?.errMsg || e?.message || e || '')
  const ch = getAsrChannel()

  // 騰訊雲主帳號尚未開通語音識別服務：與密鑰、通道、程式碼都無關
  if (/User is unopened|ASR_OneSentence|unopened/i.test(msg)) {
    return '騰訊雲主帳號尚未開通「語音識別」服務（不是密鑰或通道問題）。\n' +
      '用主帳號登入 https://console.cloud.tencent.com/asr，完成實名認證後點「立即開通」；\n' +
      '開通會一次打開一句話識別與實時語音識別，並發放免費額度。\n' +
      '子帳號密鑰不用改、雲函數不用重新部署，開通後直接回來重試即可。'
  }

  // HTTP 通道專屬錯誤：學校未認證時最常撞到的是域名白名單
  if (/url not in domain list|不在以下.*合法域名|domain list|非法域名/i.test(msg)) {
    return 'wx.request 被「request 合法域名」白名單擋下。\n' +
      '開發者工具：詳情 → 本地設置 → 勾「不校驗合法域名」（僅模擬器有效）。\n' +
      `體驗版／真機：需把 ${getAsrHttpBase()} 的域名加進小程序後台 request 合法域名；` +
      '教育版若沒有這個入口，就只能走模擬器或改用 H5 版。'
  }
  if (/ASR_HTTP_TOKEN|401|無效的 ASR_HTTP_TOKEN/i.test(msg)) {
    return '雲函數設了 ASR_HTTP_TOKEN，但請求沒帶對應的 x-asr-token：在通話頁設定令牌，或把雲函數上的該環境變數清掉。'
  }
  if (ch === 'http') {
    if (/404|not found|路由|route/i.test(msg)) {
      return 'HTTP 網關沒有 /asr 路由：CloudBase 控制台 → HTTP 網關 → 路由管理 → 新建，路徑 /asr 指向雲函數 asr，/tts 指向 tts。'
    }
    if (/讀取錄音失敗|錄音內容為空/i.test(msg)) {
      return '雲函數已收到請求但讀不到音頻：確認用 POST + application/octet-stream 傳錄音二進位，且路由指向的是**新版** asr 雲函數。'
    }
    if (/TENCENT_SECRET|AuthFailure|SecretId|SecretKey|密鑰/i.test(msg)) {
      return '雲函數缺少騰訊雲密鑰：填好 .env.cloudbase 後執行 bash scripts/push-fn-secrets.sh，再重新部署一次函數。'
    }
    if (/timeout|逾時|ECONNRESET|fail/i.test(msg)) {
      return '連不上 HTTP 網關：確認環境沒過期、路由已建立；開發者工具勾「不校驗合法域名」後再試。'
    }
    return ''
  }

  if (!isCloudReady()) {
    return `雲開發未初始化：${getCloudError()}。\n` +
      '請先完成教育版「學校認證」，再把騰訊雲環境導入小程序端（docs/cloud-asr-setup.md 第一、二步）。'
  }

  if (/env(ironment)?[^a-z]{0,12}(not\s*(found|exist)|不存在|未導入)|環境不存在|環境未|-501000|envId.*invalid|invalid.*env/i.test(msg)) {
    return '雲環境還沒導入到小程序端（不等於雲函數沒部署）。\n' +
      '開發者工具 → 雲開發 → 設置 → 環境設置 → 管理我的環境 → ' +
      '「使用已有騰訊雲環境」→ 選 kyminip2627-d3gtxt01mb781d9b8 → 確認轉換 → 掃碼。\n' +
      '若列表看不到環境，先到騰訊雲「帳號信息 → 登錄方式」把微信公眾平台帳號關聯起來。'
  }
  if (/FunctionNotFound|function not found|函數不存在|找不到.*(雲)?函數|FunctionName/i.test(msg)) {
    return '雲函數 asr 未部署或未生效：在開發者工具右鍵 cloudfunctions/asr → ' +
      '「上傳並部署：雲端安裝依賴」，或跑 tcb fn deploy asr --force。'
  }
  if (/TENCENT_SECRET|AuthFailure|SecretId|SecretKey|密鑰/i.test(msg)) {
    return '雲函數缺少騰訊雲密鑰：填好 .env.cloudbase 後執行 bash scripts/push-fn-secrets.sh。'
  }
  if (/permission|denied|未授權|認證|not\s*authorized/i.test(msg)) {
    return '教育版學校尚未完成認證，或雲開發權限未開通：到 edu.weixin.qq.com 完成「學校認證」。'
  }
  return ''
}

/**
 * 統一入口：識別一段錄音
 * @returns { text, channel, fileID }（fileID 需調用方清理）
 */
export async function transcribeAudio(
  filePath: string
): Promise<{ text: string; channel: AsrChannel; fileID?: string }> {
  const ch = getAsrChannel()

  if (ch === 'http') {
    const text = await transcribeByHttp(filePath)
    return { text, channel: 'http' }
  }

  if (ch === 'cloud') {
    const { text, fileID } = await transcribeByCloud(filePath)
    return { text, channel: 'cloud', fileID }
  }

  throw new Error(`${getAsrNotReadyReason()}（見 docs/cloud-asr-setup.md）`)
}

// ============ 五、TTS（常用語播報給健聽方） ============

/**
 * 播一段 mp3 的 base64（寫成臨時檔再播）
 * 小程序不能直接播 base64，必須落盤
 */
function playBase64Audio(base64: string): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const fs = Taro.getFileSystemManager()
      const filePath = `${Taro.env.USER_DATA_PATH}/tts-${Date.now()}.mp3`
      fs.writeFileSync(filePath, base64, 'base64')

      const audio = Taro.createInnerAudioContext()
      audio.src = filePath
      const cleanup = () => {
        try {
          audio.destroy()
        } catch (e) {
          /* ignore */
        }
      }
      audio.onEnded(() => {
        cleanup()
        resolve()
      })
      audio.onError((err: any) => {
        cleanup()
        reject(new Error(err?.errMsg || '音頻播放失敗'))
      })
      audio.play()
    } catch (e: any) {
      reject(new Error(e?.errMsg || '音頻寫入失敗'))
    }
  })
}

/** 走雲函數 `tts` 合成並播放（教育版沒有插件時的必經之路） */
export async function speakByCloud(text: string): Promise<string> {
  if (!isCloudReady()) {
    throw new Error(`${getCloudError()}（見 docs/cloud-asr-setup.md）`)
  }
  const res: any = await Taro.cloud.callFunction({
    name: CLOUD_TTS_FUNCTION,
    data: { text }
  })
  const result = res?.result
  if (!result?.ok || !result.audio) {
    throw new Error(result?.msg || '語音合成失敗')
  }
  await playBase64Audio(result.audio)
  return 'cloud-tts'
}

/**
 * 文字轉語音
 * weapp：HTTP 通道 → POST /tts；wx.cloud 通道 → callFunction('tts')；
 *        只有顯式啟用插件時才先試 textToSpeech
 * H5：瀏覽器 speechSynthesis
 */
export function speakText(
  text: string,
  onSuccess?: (filePath: string) => void,
  onError?: (msg: string) => void
) {
  if (Taro.getEnv() === 'WEAPP') {
    // 主力通道：HTTP URL 直調 /tts（學校未認證也能用）
    if (getAsrChannel() === 'http') {
      speakByHttp(text)
        .then((p) => onSuccess?.(p))
        .catch((e) => onError?.(e.message))
      return
    }

    // 教育版／未授權：不呼叫 requirePlugin，直接 wx.cloud 雲函數合成
    if (!PLUGIN_ENABLED) {
      speakByCloud(text)
        .then((p) => onSuccess?.(p))
        .catch((e) => onError?.(e.message))
      return
    }

    let pluginOk = false
    try {
      const plugin = Taro.requirePlugin('WechatSI')
      pluginOk = !!plugin
      plugin.textToSpeech({
        lang: 'zh_CN',
        content: text,
        success: (res: any) => {
          const audio = Taro.createInnerAudioContext()
          audio.src = res.filename
          audio.play()
          onSuccess?.(res.filename)
        },
        fail: () => {
          // 插件在但調用失敗，改用雲端合成
          speakByCloud(text).then((p) => onSuccess?.(p)).catch((e) => onError?.(e.message))
        }
      })
    } catch (e: any) {
      pluginOk = false
    }

    if (!pluginOk) {
      speakByCloud(text)
        .then((p) => onSuccess?.(p))
        .catch((e) => onError?.(e.message))
    }
  } else {
    try {
      const utterance = new SpeechSynthesisUtterance(text)
      utterance.lang = 'zh-CN'
      window.speechSynthesis.speak(utterance)
      onSuccess?.('')
    } catch (e: any) {
      onError?.('此環境不支持語音合成')
    }
  }
}
