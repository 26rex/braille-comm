// 雲函數：asr
//
// 兩種入口共用同一段騰訊雲一句話識別邏輯：
//
//   ① wx.cloud.callFunction（需小程序端開通雲開發 / 學校已認證）
//      event = { fileID } → 用 wx-server-sdk 從雲存儲下載錄音
//
//   ② HTTP 網關 POST /asr（學校未認證也能用，不依賴 wx.cloud）
//      event = { httpMethod, body, isBase64Encoded, headers, ... }
//      body 可以是：
//        - 錄音二進位（Content-Type: application/octet-stream）
//        - JSON 字串 {"audio": "<base64 mp3>"}
//        - 純 base64 字串
//      GET /asr = 健康檢查，不消耗 ASR 次數
//
// 環境變數：
//   TENCENT_SECRET_ID / TENCENT_SECRET_KEY   必填（騰訊雲子帳號，僅授 ASR）
//   ASR_HTTP_TOKEN                           選填；設定後 HTTP 請求須帶 x-asr-token
//
// 識別語言：HTTP 請求帶 header x-asr-engine，wx.cloud 帶 event.engine：
//   16k_zh（普通話，預設）/ 16k_ca（粵語）/ 16k_zh_dialect（多方言）
//   白名單外的 value 一律退回 16k_zh。
//
// 限制：一句話識別 ≤60 秒、≤3MB，格式 mp3/wav/pcm。
// CloudBase HTTP 網關請求體：文字類型 100KB、其他類型 6MB，
// 所以用 application/octet-stream 傳二進位，不要用 JSON 傳 base64 大檔。

const tencentcloud = require('tencentcloud-sdk-nodejs-asr')

const AsrClient = tencentcloud.asr.v20190614.Client
const MAX_BYTES = 3 * 1024 * 1024
const HTTP_TOKEN = process.env.ASR_HTTP_TOKEN || ''

// 識別語言 → 騰訊雲引擎（一句話識別與實時識別共用同一組引擎名）
// 只接受白名單，避免前端傳入任意值導致 SDK 報錯或意外計費
const DEFAULT_ENGINE = '16k_zh'
const ALLOWED_ENGINES = new Set(['16k_zh', '16k_ca', '16k_zh_dialect'])

/** HTTP 網關從 header x-asr-engine 讀；wx.cloud 通道從 event.engine 讀 */
function parseEngine(event) {
  let raw = ''
  if (isHttpEvent(event)) {
    const h = event.headers || {}
    const key = Object.keys(h).find((k) => k.toLowerCase() === 'x-asr-engine')
    raw = (key && h[key]) || (event.queryStringParameters || {}).engine || ''
  } else {
    raw = event.engine || ''
  }
  const v = String(raw || '').trim()
  return ALLOWED_ENGINES.has(v) ? v : DEFAULT_ENGINE
}

function isHttpEvent(event) {
  return !!(event && (event.httpMethod || event.requestContext || event.path))
}

function httpReply(statusCode, obj) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(obj)
  }
}

/** 從 HTTP event 取出音頻 Buffer */
function parseHttpAudio(event) {
  const raw = event.body
  if (raw === undefined || raw === null || raw === '') return null

  // 網關對二進位 body 會標 isBase64Encoded
  if (event.isBase64Encoded) {
    return Buffer.from(String(raw), 'base64')
  }

  if (Buffer.isBuffer(raw)) return raw

  if (typeof raw === 'object') {
    const a = raw.audio || raw.data || raw.base64
    return a ? Buffer.from(String(a), 'base64') : null
  }

  const s = String(raw)

  // JSON：{"audio":"<base64>"}
  if (s.trim().startsWith('{')) {
    try {
      const obj = JSON.parse(s)
      const a = obj.audio || obj.data || obj.base64
      if (a) return Buffer.from(String(a), 'base64')
      return null
    } catch (e) {
      return null
    }
  }

  // 純 base64 字串
  if (s.length > 64 && /^[A-Za-z0-9+/=\s]+$/.test(s)) {
    return Buffer.from(s.replace(/\s/g, ''), 'base64')
  }

  // 網關把二進位當 latin1 字串傳的情況
  return Buffer.from(s, 'binary')
}

function checkToken(event) {
  if (!HTTP_TOKEN) return true
  const h = event.headers || {}
  const key = Object.keys(h).find((k) => k.toLowerCase() === 'x-asr-token')
  const token = (key && h[key]) || (event.queryStringParameters || {}).token
  return token === HTTP_TOKEN
}

/** 只有 wx.cloud 入口才需要 wx-server-sdk，改成按需載入 */
async function downloadFromCloud(fileID) {
  const cloud = require('wx-server-sdk')
  cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
  const file = await cloud.downloadFile({ fileID })
  return file.fileContent
}

exports.main = async (event = {}) => {
  const http = isHttpEvent(event)

  if (http && !checkToken(event)) {
    return httpReply(401, { ok: false, msg: '無效的 ASR_HTTP_TOKEN' })
  }

  const secretId = process.env.TENCENT_SECRET_ID
  const secretKey = process.env.TENCENT_SECRET_KEY
  const secretsConfigured = !!(secretId && secretKey)

  // wx.cloud 通道探針：不下載音頻、不調騰訊雲、不計 ASR 次數。
  // probe:true 讓小程序端能區分「舊版函數回缺少 fileID」與真正的探針結果。
  if (!http && event.probe) {
    return {
      ok: secretsConfigured,
      probe: true,
      secretsConfigured,
      msg: secretsConfigured
        ? 'asr 雲函數探針可用'
        : '雲函數已可達，但尚未配置 TENCENT_SECRET_ID / TENCENT_SECRET_KEY'
    }
  }

  // 健康檢查：給小程序端「重新檢測」與 curl 驗證用，不產生騰訊雲調用。
  // 只回布林值，不回傳或印出任何密鑰內容。
  if (http && String(event.httpMethod || '').toUpperCase() === 'GET') {
    return httpReply(200, {
      ok: true,
      msg: 'asr HTTP 通道可用',
      maxBytes: MAX_BYTES,
      tokenRequired: !!HTTP_TOKEN,
      secretsConfigured
    })
  }

  if (!secretsConfigured) {
    const out = { ok: false, msg: '雲函數未配置 TENCENT_SECRET_ID / TENCENT_SECRET_KEY' }
    return http ? httpReply(500, out) : out
  }

  let buffer
  try {
    if (http) {
      buffer = parseHttpAudio(event)
    } else {
      const fileID = event.fileID
      if (!fileID || typeof fileID !== 'string') {
        return { ok: false, msg: '缺少 fileID（HTTP 入口請 POST 錄音內容）' }
      }
      buffer = await downloadFromCloud(fileID)
    }
  } catch (e) {
    const out = { ok: false, msg: `讀取錄音失敗: ${e.message || e}` }
    return http ? httpReply(400, out) : out
  }

  const empty = { ok: false, msg: '錄音內容為空（HTTP 入口請用 POST 傳二進位或 {"audio":"<base64>"}）' }
  if (!buffer || buffer.length === 0) return http ? httpReply(400, empty) : empty

  const tooBig = { ok: false, msg: '錄音超過 3MB，請縮短到 60 秒以內' }
  if (buffer.length > MAX_BYTES) return http ? httpReply(413, tooBig) : tooBig

  const engine = parseEngine(event)

  const client = new AsrClient({
    credential: { secretId, secretKey },
    region: 'ap-shanghai',
    profile: {
      httpProfile: { endpoint: 'asr.tencentcloudapi.com', reqTimeout: 30 }
    }
  })

  // 依檔頭自動判斷音頻格式：RIFF/WAVE → wav（H5 瀏覽器麥克風錄的是 WAV），其餘沿用 mp3
  const isWav = buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WAVE'

  try {
    const res = await client.SentenceRecognition({
      ProjectId: 0,
      SubServiceType: 1,        // 1 = 通用場景（16k）
      EngSerViceType: engine,   // 16k_zh 普通話 / 16k_ca 粵語 / 16k_zh_dialect 多方言
      SourceType: 1,            // 1 = 音頻數據直傳
      VoiceFormat: isWav ? 'wav' : 'mp3',
      Data: buffer.toString('base64'),
      DataLen: buffer.length,
      FilterPunc: 0,            // 保留標點，段落更自然
      ConvertNumMode: 1         // 數字轉阿拉伯數字
    })
    const out = { ok: true, text: (res.Result || '').trim(), requestId: res.RequestId }
    return http ? httpReply(200, out) : out
  } catch (e) {
    const out = { ok: false, msg: `ASR 調用失敗: ${e.message || e.code || e}` }
    return http ? httpReply(500, out) : out
  }
}
