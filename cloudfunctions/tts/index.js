/**
 * 雲函數：語音合成（TTS）
 *
 * 兩種入口：
 *   ① wx.cloud.callFunction：event = { text, voiceType? }
 *   ② HTTP 網關 POST /tts：event.body 為 JSON 字串 {"text":"...","voiceType":...}
 *      GET /tts = 健康檢查
 *
 * 出參：{ ok: true, audio: <base64 mp3>, requestId } | { ok: false, msg }
 *
 * 環境變數：
 *   TENCENT_SECRET_ID / TENCENT_SECRET_KEY   必填
 *   ASR_HTTP_TOKEN                           選填；設定後 HTTP 請求須帶 x-asr-token
 *
 * 注意：這裡完全不需要 wx-server-sdk —— 沒有用到雲存儲、數據庫或微信上下文，
 * 所以學校未認證、小程序端沒有雲開發也能透過 HTTP 網關調用。
 */

const tencentcloud = require('tencentcloud-sdk-nodejs-tts')

const TtsClient = tencentcloud.tts.v20190823.Client
const MAX_TEXT = 150
const DEFAULT_VOICE_TYPE = 101001
const HTTP_TOKEN = process.env.ASR_HTTP_TOKEN || ''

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

function parseEvent(event, http) {
  if (!http) return event || {}
  if (event.body === undefined || event.body === null || event.body === '') return {}
  if (typeof event.body === 'object') return event.body
  try {
    return JSON.parse(String(event.body))
  } catch (e) {
    return { text: String(event.body) }
  }
}

function checkToken(event) {
  if (!HTTP_TOKEN) return true
  const h = event.headers || {}
  const key = Object.keys(h).find((k) => k.toLowerCase() === 'x-asr-token')
  const token = (key && h[key]) || (event.queryStringParameters || {}).token
  return token === HTTP_TOKEN
}

exports.main = async (event = {}) => {
  const http = isHttpEvent(event)

  if (http && !checkToken(event)) {
    return httpReply(401, { ok: false, msg: '無效的 ASR_HTTP_TOKEN' })
  }

  const secretsConfigured = !!(process.env.TENCENT_SECRET_ID && process.env.TENCENT_SECRET_KEY)

  if (http && String(event.httpMethod || '').toUpperCase() === 'GET') {
    return httpReply(200, {
      ok: true,
      msg: 'tts HTTP 通道可用',
      maxText: MAX_TEXT,
      secretsConfigured
    })
  }

  const params = parseEvent(event, http)
  const text = String(params.text || '').trim()
  const fail = (msg, code = 400) => (http ? httpReply(code, { ok: false, msg }) : { ok: false, msg })

  if (!text) return fail('文本為空')
  if (text.length > MAX_TEXT) return fail(`文本過長（${text.length} 字，上限 ${MAX_TEXT}），請分段播報`)

  const secretId = process.env.TENCENT_SECRET_ID
  const secretKey = process.env.TENCENT_SECRET_KEY
  if (!secretId || !secretKey) return fail('雲函數未配置 TENCENT_SECRET_ID / TENCENT_SECRET_KEY', 500)

  try {
    const client = new TtsClient({
      credential: { secretId, secretKey },
      region: 'ap-guangzhou',
      profile: {
        httpProfile: { endpoint: 'tts.tencentcloudapi.com', reqTimeout: 15 }
      }
    })

    const res = await client.TextToVoice({
      Text: text,
      SessionId: `braille-${Date.now()}`,
      Volume: 2,
      Speed: 0,
      ProjectId: 0,
      ModelType: 1,
      VoiceType: Number(params.voiceType) || DEFAULT_VOICE_TYPE,
      PrimaryLanguage: 1,
      SampleRate: 16000,
      Codec: 'mp3'
    })

    if (!res.Audio) return fail('合成結果為空', 500)

    const out = { ok: true, audio: res.Audio, requestId: res.RequestId, length: text.length }
    return http ? httpReply(200, out) : out
  } catch (e) {
    console.error('[tts] 失敗', e)
    return fail(e?.message || '語音合成失敗', 500)
  }
}
