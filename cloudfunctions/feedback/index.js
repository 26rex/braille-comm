// 雲函數：feedback
// 收集用戶反饋（盲文轉換錯誤回報、功能建議等）
//
// 兩種入口：
//   ① HTTP 網關 POST /feedback（主力，不依賴 wx.cloud）
//      GET /feedback = 健康檢查，不寫資料
//   ② wx.cloud.callFunction（備用，「改 URL」填 __CLOUD__ 時才用）
//
// 身份：HTTP 網關沒有微信身份注入，用前端 anonId（隨機、無個資）當 ownerId。
//       反饋本來就是匿名提交，可接受；contact 由使用者自願填寫。
//
// ⚠️ 資料庫：這個 CloudBase 環境未開通文檔型資料庫，改用環境內建的 PostgreSQL
//    （SHARED 型，只能走 SDK 的 app.rdb()，PostgREST 風格 API）。
//    表：public.feedback。
//
// 環境變數：ASR_HTTP_TOKEN（選填，與 /asr /tts 共用同一個令牌）
//
// 註：HTTP 工具刻意複製到 stats / history，因為每個雲函數目錄獨立打包部署。

const HTTP_TOKEN = process.env.ASR_HTTP_TOKEN || ''

const cloudbase = require('@cloudbase/node-sdk')

let _db = null
/** 延遲初始化 rdb()：SHARED PG 沒有公開 host/密碼，只能透過 SDK 存取 */
function db() {
  if (!_db) {
    const app = cloudbase.init({ env: cloudbase.SYMBOL_CURRENT_ENV })
    _db = app.rdb()
  }
  return _db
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

function checkToken(event) {
  if (!HTTP_TOKEN) return true
  const h = event.headers || {}
  const key = Object.keys(h).find((k) => k.toLowerCase() === 'x-asr-token')
  const token = (key && h[key]) || (event.queryStringParameters || {}).token
  return token === HTTP_TOKEN
}

function parseEvent(event = {}) {
  if (!isHttpEvent(event)) {
    // wx.cloud 備用入口：本函數只依賴 @cloudbase/node-sdk，沒有 wx-server-sdk
    // 就拿不到 OPENID，退化成共用標籤。HTTP 才是主力。
    return { data: event, ownerId: 'wxcloud', viaHttp: false }
  }

  let body = event.body
  if (event.isBase64Encoded) {
    body = Buffer.from(String(body || ''), 'base64').toString('utf8')
  }
  if (typeof body === 'string') {
    try { body = JSON.parse(body) } catch (e) { body = {} }
  }
  if (!body || typeof body !== 'object') body = {}

  const h = event.headers || {}
  const openidKey = Object.keys(h).find((k) => k.toLowerCase() === 'x-wx-openid')
  const ownerId = String(body.anonId || (openidKey && h[openidKey]) || 'anonymous').slice(0, 64)
  return { data: body, ownerId, viaHttp: true }
}

function reply(viaHttp, out, statusCode = 200) {
  return viaHttp ? httpReply(statusCode, out) : out
}

exports.main = async (event = {}) => {
  const http = isHttpEvent(event)

  if (http && !checkToken(event)) {
    return httpReply(401, { ok: false, msg: '無效的 ASR_HTTP_TOKEN' })
  }

  if (http && String(event.httpMethod || '').toUpperCase() === 'GET') {
    return httpReply(200, { ok: true, msg: 'feedback HTTP 通道可用', tokenRequired: !!HTTP_TOKEN })
  }

  const { data, ownerId, viaHttp } = parseEvent(event)
  const { content, contact, scene } = data

  if (!content || typeof content !== 'string' || !content.trim()) {
    return reply(viaHttp, { ok: false, msg: '內容不能為空' }, 400)
  }
  if (content.length > 500) {
    return reply(viaHttp, { ok: false, msg: '內容過長（上限 500 字）' }, 400)
  }

  try {
    const database = db()
    const res = await database.from('feedback').insert({
      owner_id: ownerId,
      content: content.trim(),
      contact: String(contact || '').slice(0, 100),
      scene: scene || 'unknown', // 來源頁面：call / input / braille / device / settings
    }).select('id')

    if (res.error) throw new Error(res.error.message || JSON.stringify(res.error))
    const row = Array.isArray(res.data) ? res.data[0] : res.data
    return reply(viaHttp, { ok: true, id: row?.id })
  } catch (e) {
    const out = {
      ok: false,
      msg: `寫入 feedback 失敗：${e.message || e}`
    }
    return reply(viaHttp, out, 500)
  }
}
