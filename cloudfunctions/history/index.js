// 雲函數：history
// 對話記錄雲端同步（用戶主動開啟才上傳；涉及對話原文，私隱敏感度最高）
// action: save | list | remove
//
// 兩種入口：
//   ① HTTP 網關 POST /history（主力，不依賴 wx.cloud）
//      GET /history = 健康檢查，不讀寫資料
//   ② wx.cloud.callFunction（備用，「改 URL」填 __CLOUD__ 時才用）
//
// ⚠️ 私隱與身份限制（重要，部署前必讀）
//   HTTP 網關不會注入微信身份，只能用前端自帶的 anonId（隨機字串、無個資）當 ownerId。
//   anonId 由客戶端產生、可被偽造，**不等於身份驗證**：隔離強度明顯低於 wx.cloud 的 OPENID。
//   因此本函數對 list / remove 要求必須帶 anonId，且拒絕共用 'anonymous' 身分讀取；
//   資料只經雲函數以 SDK 管理員身分讀寫，client 端不直接連 PG，RLS 不開放給 client。
//   若正式上線需要真正的「僅本人可讀」，請接入微信登入換 openid 做伺服器端校驗；
//   不要只靠 anonId。
//   另外：涉及未成年人使用場景，雲端同步預設關閉，只在使用者主動開啟時才上傳。
//
// ⚠️ 資料庫：這個 CloudBase 環境未開通文檔型資料庫，改用環境內建的 PostgreSQL
//    （SHARED 型，只能走 SDK 的 app.rdb()，PostgREST 風格 API）。
//    表：public.chat_history。
//
// 環境變數：ASR_HTTP_TOKEN（選填，與 /asr /tts 共用同一個令牌）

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

/** 讀取／刪除需要明確的匿名身分，避免所有人共用 anonymous 撈到彼此記錄 */
function requireIdentity(ownerId, viaHttp) {
  if (!viaHttp) return null // wx.cloud 入口已有固定標籤
  if (!ownerId || ownerId === 'anonymous') {
    return { ok: false, msg: '缺少 anonId，無法讀取對話記錄' }
  }
  return null
}

exports.main = async (event = {}) => {
  const http = isHttpEvent(event)

  if (http && !checkToken(event)) {
    return httpReply(401, { ok: false, msg: '無效的 ASR_HTTP_TOKEN' })
  }

  if (http && String(event.httpMethod || '').toUpperCase() === 'GET') {
    return httpReply(200, { ok: true, msg: 'history HTTP 通道可用', tokenRequired: !!HTTP_TOKEN })
  }

  const { data, ownerId, viaHttp } = parseEvent(event)
  const { action } = data

  // 讀取／刪除先做身份檢查，拒絕時完全不碰資料庫
  if (action === 'list' || action === 'remove') {
    const denied = requireIdentity(ownerId, viaHttp)
    if (denied) return reply(viaHttp, denied, 403)
  }

  try {
    const database = db()

    if (action === 'save') {
      const { text } = data
      if (!text || typeof text !== 'string' || !text.trim()) {
        return reply(viaHttp, { ok: false, msg: '內容不能為空' }, 400)
      }
      const res = await database.from('chat_history').insert({
        owner_id: ownerId,
        text: text.trim().slice(0, 2000),
      }).select('id')

      if (res.error) throw new Error(res.error.message || JSON.stringify(res.error))
      const row = Array.isArray(res.data) ? res.data[0] : res.data
      return reply(viaHttp, { ok: true, id: row?.id })
    }

    if (action === 'list') {
      const res = await database.from('chat_history')
        .select('id, text, created_at')
        .eq('owner_id', ownerId)
        .order('created_at', { ascending: false })
        .limit(50)

      if (res.error) throw new Error(res.error.message || JSON.stringify(res.error))
      const list = (res.data || []).map((r) => ({
        id: r.id,
        text: r.text,
        createdAt: r.created_at,
      }))
      return reply(viaHttp, { ok: true, list })
    }

    if (action === 'remove') {
      const { id } = data
      if (!id) return reply(viaHttp, { ok: false, msg: '缺少 id' }, 400)
      const res = await database.from('chat_history')
        .delete()
        .eq('owner_id', ownerId)
        .eq('id', id)

      if (res.error) throw new Error(res.error.message || JSON.stringify(res.error))
      return reply(viaHttp, { ok: true })
    }

    return reply(viaHttp, { ok: false, msg: '未知操作' }, 400)
  } catch (e) {
    const out = {
      ok: false,
      msg: `操作 chat_history 失敗：${e.message || e}`
    }
    return reply(viaHttp, out, 500)
  }
}
