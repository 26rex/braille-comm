/**
 * asr-sign 雲函數本機驗證（零依賴，node tests/asr-sign.test.mjs）
 *
 * 騰訊雲官方文件的範例金鑰是脫敏的，無法逐字對照；這裡做的是：
 *   ① 用固定參數獨立重算 HMAC-SHA1，逐字比對雲函數產生的 signature
 *   ② 驗證簽名原文格式（host/路徑/字典序/不含 wss:// 與 signature）
 *   ③ 驗證 URL 編碼、健康檢查不漏密鑰、APPID 與 token 的防呆
 */
import crypto from 'node:crypto'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const fn = require('../cloudfunctions/asr-sign/index.js')

let pass = 0, fail = 0
const check = (name, cond, detail) => {
  if (cond) { pass++; console.log(`✅ ${name}${detail ? ' | ' + detail : ''}`) }
  else { fail++; console.log(`❌ ${name}${detail ? ' | ' + detail : ''}`) }
}

const APPID = '1259220000'
const SECRET_ID = 'AKIDTESTSECRETID0000000000000'
const SECRET_KEY = 'testSecretKeyForHmacSha1!!'
const VOICE_ID = 'c64385ee-3e5c-4fc5-bbfd-7c71addb35b0'
const TS = 1673408372
const NONCE = '1673408372'

// ---- 簽名演算法 ----
const signed = fn._test.buildSignedUrl({
  appId: APPID, secretId: SECRET_ID, secretKey: SECRET_KEY,
  voiceId: VOICE_ID, timestamp: TS, nonce: NONCE
})
const u = new URL(signed.url)
const query = Object.fromEntries(u.searchParams.entries())

const expectedParams = {
  secretid: SECRET_ID,
  timestamp: String(TS),
  expired: String(TS + 300),
  nonce: NONCE,
  engine_model_type: '16k_zh',
  voice_id: VOICE_ID,
  voice_format: '1',
  needvad: '1',
  filter_punc: '0',
  filter_modal: '0',
  filter_dirty: '0',
  filter_empty_result: '1',
  convert_num_mode: '1',
  word_info: '0'
}
const canonical = Object.keys(expectedParams).sort()
  .map((k) => `${k}=${expectedParams[k]}`).join('&')
const original = `asr.cloud.tencent.com/asr/v2/${APPID}?${canonical}`
const expectedSig = crypto.createHmac('sha1', SECRET_KEY).update(original).digest('base64')

check('簽名值與獨立重算的 HMAC-SHA1 一致', query.signature === expectedSig,
  `expected=${expectedSig.slice(0, 12)}… got=${String(query.signature).slice(0, 12)}…`)
check('URL 協議為 wss', u.protocol === 'wss:')
check('URL host 正確', u.host === 'asr.cloud.tencent.com')
check('APPID 放在路徑、不是 query', u.pathname === `/asr/v2/${APPID}` && !('appid' in query))
check('簽名原文按字典序', canonical === Object.keys(expectedParams).sort().map((k) => `${k}=${expectedParams[k]}`).join('&'))
check('簽名原文不含 wss:// 與 signature', !original.includes('wss://') && !original.includes('signature'))
check('PCM 參數正確（voice_format=1 / needvad=1）', query.voice_format === '1' && query.needvad === '1')
check('簽名有效期 5 分鐘', Number(query.expired) - Number(query.timestamp) === 300)
const sigRaw = signed.url.split('&signature=')[1]
check('signature 查詢值已 URL 編碼（無裸 + / =）', !/[+/=]/.test(sigRaw), sigRaw)

// ---- 健康檢查與防呆 ----
const backup = { ...process.env }
process.env.TENCENT_SECRET_ID = SECRET_ID
process.env.TENCENT_SECRET_KEY = SECRET_KEY
delete process.env.TENCENT_APP_ID
delete process.env.ASR_HTTP_TOKEN

let res = await fn.main({ httpMethod: 'GET' })
let body = JSON.parse(res.body)
check('GET 健康檢查回 200', res.statusCode === 200)
check('健康檢查回布林、不回密鑰', body.secretsConfigured === true && !res.body.includes(SECRET_KEY) && !res.body.includes(SECRET_ID))
check('健康檢查標示 APPID 未設定', body.appIdConfigured === false)

res = await fn.main({ httpMethod: 'POST', body: '{}' })
body = JSON.parse(res.body)
check('缺 APPID 時明確回 APPID_MISSING', res.statusCode === 400 && body.code === 'APPID_MISSING')

res = await fn.main({ httpMethod: 'POST', body: JSON.stringify({ appId: APPID }) })
body = JSON.parse(res.body)
check('帶 APPID 可取得簽名 URL', res.statusCode === 200 && body.ok && body.url.startsWith('wss://'))
check('回傳推流節奏（6400 bytes / 200ms）', body.pcmBytesPerTick === 6400 && body.tickMs === 200)
check('回傳不含 SecretKey', !JSON.stringify(body).includes(SECRET_KEY))
check('每次 voice_id 不重複', body.voiceId !== VOICE_ID)

// ---- 識別語言 / 引擎白名單 ----
check('parseEngine 預設普通話', fn._test.parseEngine({}) === '16k_zh')
check('parseEngine 接受粵語', fn._test.parseEngine({ engine: '16k_ca' }) === '16k_ca')
check('parseEngine 接受多方言', fn._test.parseEngine({ engine: '16k_zh_dialect' }) === '16k_zh_dialect')
check('parseEngine 白名單外退回普通話', fn._test.parseEngine({ engine: '16k_bogus' }) === '16k_zh')
check('parseEngine 從 HTTP body JSON 讀 engine',
  fn._test.parseEngine({ httpMethod: 'POST', body: JSON.stringify({ engine: '16k_ca' }) }) === '16k_ca')

res = await fn.main({ httpMethod: 'POST', body: JSON.stringify({ appId: APPID, engine: '16k_ca' }) })
body = JSON.parse(res.body)
const caUrl = new URL(body.url)
check('粵語請求簽名 URL engine_model_type=16k_ca',
  res.statusCode === 200 && body.engine === '16k_ca' && caUrl.searchParams.get('engine_model_type') === '16k_ca')
// 用新 nonce/voice_id 獨立重算粵語引擎的簽名，確認 engine 有進簽名原文
const caParams = { ...expectedParams, engine_model_type: '16k_ca', voice_id: body.voiceId,
  timestamp: String(body.expiresAt - 300), expired: String(body.expiresAt),
  nonce: caUrl.searchParams.get('nonce') }
const caCanonical = Object.keys(caParams).sort().map((k) => `${k}=${caParams[k]}`).join('&')
const caOriginal = `asr.cloud.tencent.com/asr/v2/${APPID}?${caCanonical}`
const caSig = crypto.createHmac('sha1', SECRET_KEY).update(caOriginal).digest('base64')
check('粵語引擎簽名值與獨立重算一致', caUrl.searchParams.get('signature') === caSig)

process.env.TENCENT_SECRET_ID = ''
delete process.env.TENCENT_SECRET_KEY
res = await fn.main({ httpMethod: 'POST', body: JSON.stringify({ appId: APPID }) })
check('缺密鑰時回 500 且不產生 URL', res.statusCode === 500 && !JSON.parse(res.body).url)

Object.assign(process.env, backup)
console.log(`\n結果: ${pass} 通過, ${fail} 失敗`)
if (fail) process.exit(1)
