// 雲函數：asr-sign
//
// 只做一件事：為騰訊雲「實時語音識別 WebSocket」算簽名 URL。
// 密鑰永遠留在雲端，小程序只拿到一個 5 分鐘有效、綁定唯一 voice_id 的 wss URL，
// 之後音訊幀與識別結果都是小程序 ↔ 騰訊雲 ASR 直連，不經雲函數中轉。
//
// 為什麼不做成 WS 轉發雲函數：CloudBase 的 WebSocket 要改成 Web 函數、
// 監聽 9000 埠、另裝 ws 依賴並處理長連線逾時；這裡沿用既有的事件型雲函數 +
// HTTP 網關即可，少一跳延遲，也不用動現有 asr / tts。
//
// 兩種入口：
//   ① HTTP 網關 POST /asr-sign（教育版未認證時主力）
//      event = { httpMethod, body, headers, ... }
//      body 可是 JSON {"appId":"1300..."} 或空（用環境變數 TENCENT_APP_ID）
//      GET /asr-sign = 健康檢查，不消耗 ASR 次數、不產生簽名
//   ② wx.cloud.callFunction('asr-sign')（學校已認證時）
//      event = { appId }
//
// 環境變數：
//   TENCENT_SECRET_ID / TENCENT_SECRET_KEY  必填（與 asr / tts 同一組 CAM 密鑰）
//   TENCENT_APP_ID                          選填；主帳號 APPID，帳號中心可查
//   ASR_HTTP_TOKEN                          選填；與 asr / tts 共用同一個令牌
//
// 識別語言：POST body 帶 engine（16k_zh 普通話 / 16k_ca 粵語 / 16k_zh_dialect 多方言），
//           白名單外的值退回 16k_zh；簽名 URL 的 engine_model_type 與之保持一致。
//
// 騰訊雲簽名規格（國內站文件 2026-11-03）：
//   簽名原文 = "asr.cloud.tencent.com/asr/v2/<appid>?" +
//              除 signature 外所有參數按「字典序」排成 key=value&...
//   signature = urlencode( Base64( HMAC-SHA1(簽名原文, SecretKey) ) )
//   APPID 在路徑裡，不是 query 參數。

const crypto = require('crypto')

const HTTP_TOKEN = process.env.ASR_HTTP_TOKEN || ''
const ASR_HOST = 'asr.cloud.tencent.com'
/** 簽名 URL 有效期（秒）；一次連線只用一次，5 分鐘足夠且外洩風險低 */
const SIGN_TTL = 300

// 識別語言白名單（與 asr 雲函數一致）
const DEFAULT_ENGINE = '16k_zh'
const ALLOWED_ENGINES = new Set(['16k_zh', '16k_ca', '16k_zh_dialect'])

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

function checkToken(event) {
  if (!HTTP_TOKEN) return true
  const h = event.headers || {}
  const key = Object.keys(h).find((k) => k.toLowerCase() === 'x-asr-token')
  const token = (key && h[key]) || (event.queryStringParameters || {}).token
  return token === HTTP_TOKEN
}

/** 從 event 取出呼叫方指定的 APPID（APPID 不是機密，可由設定頁帶上） */
function parseAppId(event) {
  let raw = event.appId
  if (isHttpEvent(event)) {
    const body = event.body
    if (typeof body === 'string' && body.trim().startsWith('{')) {
      try {
        const obj = JSON.parse(body)
        raw = obj.appId || raw
      } catch (e) { /* 忽略不合法 JSON */ }
    } else if (body && typeof body === 'object') {
      raw = body.appId || raw
    }
  }
  return String(raw || process.env.TENCENT_APP_ID || '').trim()
}

/** 從 event 取出呼叫方指定的引擎（與 parseAppId 同樣要處理 HTTP body 是 JSON 字串） */
function parseEngine(event) {
  let raw = event.engine
  if (isHttpEvent(event)) {
    const body = event.body
    if (typeof body === 'string' && body.trim().startsWith('{')) {
      try {
        const obj = JSON.parse(body)
        raw = obj.engine || raw
      } catch (e) { /* 忽略不合法 JSON */ }
    } else if (body && typeof body === 'object') {
      raw = body.engine || raw
    }
  }
  const v = String(raw || '').trim()
  return ALLOWED_ENGINES.has(v) ? v : DEFAULT_ENGINE
}

/** 產生不重複的 voice_id；每次建立連線都必須重新生成 */
function makeVoiceId() {
  return crypto.randomBytes(16).toString('hex')
}

/** nonce 為最長 10 位的隨機正整數 */
function makeNonce() {
  return String(crypto.randomInt(1000000, 2147483647))
}

/**
 * 依官方規格產生簽名 URL。
 * 字典序用 sort()（參數名全為小寫 ASCII，等價於 byte 序）。
 */
function buildSignedUrl({ appId, secretId, secretKey, voiceId, engine, timestamp: tsOverride, nonce: nonceOverride }) {
  const timestamp = tsOverride || Math.floor(Date.now() / 1000)
  const params = {
    secretid: secretId,
    timestamp: String(timestamp),
    expired: String(timestamp + SIGN_TTL),
    nonce: nonceOverride || makeNonce(),
    engine_model_type: engine || '16k_zh',
    voice_id: voiceId,
    voice_format: '1',          // 1 = pcm，16k / 16bit / 單聲道
    needvad: '1',               // 開 VAD 才會逐句回 slice_type=2 穩態結果
    filter_punc: '0',           // 保留標點
    filter_modal: '0',
    filter_dirty: '0',
    filter_empty_result: '1',
    convert_num_mode: '1',
    word_info: '0'
  }

  const keys = Object.keys(params).sort()
  const canonical = keys.map((k) => `${k}=${params[k]}`).join('&')
  const original = `${ASR_HOST}/asr/v2/${appId}?${canonical}`
  const signature = crypto
    .createHmac('sha1', secretKey)
    .update(original)
    .digest('base64')

  // encodeURIComponent 會正確處理 + / =，官方明確要求必須 URL 編碼
  const query = `${canonical}&signature=${encodeURIComponent(signature)}`
  return {
    url: `wss://${ASR_HOST}/asr/v2/${appId}?${query}`,
    expiresAt: timestamp + SIGN_TTL,
    timestamp
  }
}

exports.main = async (event = {}) => {
  const http = isHttpEvent(event)

  if (http && !checkToken(event)) {
    return httpReply(401, { ok: false, msg: '無效的 ASR_HTTP_TOKEN' })
  }

  const secretId = process.env.TENCENT_SECRET_ID
  const secretKey = process.env.TENCENT_SECRET_KEY
  const secretsConfigured = !!(secretId && secretKey)
  const appId = parseAppId(event)
  const appIdConfigured = /^\d{6,}$/.test(appId)

  // 健康檢查：只回布林狀態，不回傳或印出任何密鑰，也不產生簽名
  if (http && String(event.httpMethod || '').toUpperCase() === 'GET') {
    return httpReply(200, {
      ok: true,
      msg: 'asr-sign HTTP 通道可用',
      secretsConfigured,
      appIdConfigured,
      tokenRequired: !!HTTP_TOKEN,
      signTtl: SIGN_TTL
    })
  }

  if (!secretsConfigured) {
    const out = { ok: false, msg: '雲函數未配置 TENCENT_SECRET_ID / TENCENT_SECRET_KEY，請執行 bash scripts/push-fn-secrets.sh' }
    return http ? httpReply(500, out) : out
  }

  if (!appIdConfigured) {
    const out = {
      ok: false,
      code: 'APPID_MISSING',
      msg: '缺少騰訊雲 APPID。到 https://console.cloud.tencent.com/developer 帳號中心複製 APPID，填進「設定 → 語音服務 → 騰訊雲 APPID」，或寫入 .env.cloudbase 的 TENCENT_APP_ID 後重新推送。'
    }
    return http ? httpReply(400, out) : out
  }

  const voiceId = makeVoiceId()
  const engine = parseEngine(event)
  try {
    const signed = buildSignedUrl({
      appId,
      secretId,
      secretKey,
      voiceId,
      engine
    })
    const out = {
      ok: true,
      url: signed.url,
      voiceId,
      engine,
      expiresAt: signed.expiresAt,
      /** 前端推流節奏：16k PCM 每 200ms 送 6400 bytes（1:1 實時率） */
      pcmBytesPerTick: 6400,
      tickMs: 200
    }
    return http ? httpReply(200, out) : out
  } catch (e) {
    const out = { ok: false, msg: `簽名產生失敗: ${e.message || e}` }
    return http ? httpReply(500, out) : out
  }
}

// 讓本機單元測試可以驗證簽名演算法（官方文件範例對照）
exports._test = { buildSignedUrl, ASR_HOST, parseEngine }
