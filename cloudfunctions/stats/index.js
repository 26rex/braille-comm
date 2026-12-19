// 雲函數：stats
// 匿名使用統計：功能使用次數、常用語句長度等（不記原文，保護私隱）
//
// 兩種入口共用同一段寫入邏輯：
//   ① HTTP 網關 POST /stats（主力，不依賴 wx.cloud）
//      event = { httpMethod, body, headers, ... }，body 為 JSON 字串
//      GET  /stats = 健康檢查，不寫資料
//   ② wx.cloud.callFunction（備用，「改 URL」填 __CLOUD__ 時才用）
//      event = { action, meta }
//
// 身份：HTTP 網關不會注入微信身份，改用前端帶的 anonId（隨機字串、無個資）當 ownerId；
//       若網關有注入 x-wx-openid 則優先。wx.cloud 入口才用 OPENID。
//       ownerId 只做匿名分組／去重，不具身份驗證強度 —— stats 本來就是匿名統計，可接受。
//
// ⚠️ 資料庫：這個 CloudBase 環境（kyminip2627-…，Source=qcloud、Region=ap-singapore）
//    **未開通文檔型資料庫**（DocumentExt=false），`wx-server-sdk` 的 cloud.database()
//    一律回 -501001 resource not found。所以改用環境內建的 PostgreSQL
//    （postgres-bh637qp7，TenantType=SHARED，無公開 host/密碼，只能走 SDK 的 app.rdb()）。
//    表：public.usage_stats。
//
// 環境變數：ASR_HTTP_TOKEN（選填，與 /asr /tts 共用同一個令牌）
//
// 註：底下 HTTP 工具刻意複製到 feedback / history 三份。CloudBase 每個雲函數目錄
//     獨立打包部署，共用檔不會被帶上去，除非另外做 layer，反而更難維護。

const HTTP_TOKEN = process.env.ASR_HTTP_TOKEN || ''

const cloudbase = require('@cloudbase/node-sdk')

let _db = null
/** 延遲初始化 rdb()：SHARED PG 沒有公開 host/密碼，只能透過 SDK 存取。
 *  回傳的是 PostgREST 風格 client（from().insert().select()），不是 knex。 */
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

/** 解析兩種入口，回 { data, ownerId, viaHttp } */
function parseEvent(event = {}) {
  if (!isHttpEvent(event)) {
    // wx.cloud 備用入口：本函數只依賴 @cloudbase/node-sdk（PG 存取需要它），
    // 沒有 wx-server-sdk 就拿不到 OPENID，退化成共用標籤。
    // 該通道在未認證學校本來就不通，HTTP 才是主力。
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

const ALLOWED = ['call_start', 'call_end', 'asr_to_braille', 'text_to_braille', 'edit_to_braille', 'braille_to_speech', 'quick_reply', 'ble_connected']

exports.main = async (event = {}) => {
  const http = isHttpEvent(event)

  if (http && !checkToken(event)) {
    return httpReply(401, { ok: false, msg: '無效的 ASR_HTTP_TOKEN' })
  }

  // 健康檢查：確認路由與函數已部署，不寫入任何資料
  if (http && String(event.httpMethod || '').toUpperCase() === 'GET') {
    return httpReply(200, { ok: true, msg: 'stats HTTP 通道可用', tokenRequired: !!HTTP_TOKEN })
  }

  const { data, ownerId, viaHttp } = parseEvent(event)
  const { action, meta } = data

  if (!ALLOWED.includes(action)) {
    return reply(viaHttp, { ok: false, msg: '未知統計項' }, 400)
  }

  try {
    const database = db()
    const res = await database.from('usage_stats').insert({
      owner_id: ownerId,
      action,
      // meta 只收白名單數值欄位，避免誤存對話原文
      meta: {
        cellCount: Number(meta?.cellCount) || 0,
        durationSec: Number(meta?.durationSec) || 0,
        mockMode: !!meta?.mockMode,
      },
    }).select('id')

    if (res.error) throw new Error(res.error.message || JSON.stringify(res.error))
    const row = Array.isArray(res.data) ? res.data[0] : res.data
    return reply(viaHttp, { ok: true, id: row?.id })
  } catch (e) {
    const out = {
      ok: false,
      msg: `寫入 usage_stats 失敗：${e.message || e}`
    }
    return reply(viaHttp, out, 500)
  }
}
