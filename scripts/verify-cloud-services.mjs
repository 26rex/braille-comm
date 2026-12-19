#!/usr/bin/env node
/**
 * 一鍵驗證雲端語音服務是否「真的可用」
 *
 * 用法：
 *   node scripts/verify-cloud-services.mjs
 *   node scripts/verify-cloud-services.mjs --audio /path/to/voice.mp3
 *   ASR_HTTP_BASE=https://<env>.service.tcloudbase.com ASR_HTTP_TOKEN=xxx node scripts/verify-cloud-services.mjs
 *
 * 為甚麼需要這個腳本：
 *   GET /asr、GET /tts 的健康檢查只查「路由 + 雲函數有沒有密鑰」(secretsConfigured)，
 *   查不到兩件最常踩的事：
 *     ① 騰訊雲主帳號是否已開通語音服務        → User is unopened
 *     ② 免費資源包是否已領取／是否已用盡      → resource pack allowance has been exhausted
 *   唯一可靠的判斷是「真的調一次」。
 *
 * 這個腳本不印出任何密鑰，也不印出 base64 音訊內容。
 */

import fs from 'node:fs'

const DEFAULT_BASE = 'https://kyminip2627-d3gtxt01mb781d9b8.service.tcloudbase.com'
const BASE = (process.env.ASR_HTTP_BASE || DEFAULT_BASE).replace(/\/+$/, '')
const TOKEN = process.env.ASR_HTTP_TOKEN || ''
const TIMEOUT = 60000 // 雲函數冷啟動可能超過 15 秒

const argv = process.argv.slice(2)
const audioIdx = argv.indexOf('--audio')
const AUDIO_FILE = audioIdx >= 0 ? argv[audioIdx + 1] : ''

async function call(path, init = {}) {
  const r = await fetch(BASE + path, {
    ...init,
    headers: {
      ...(TOKEN ? { 'x-asr-token': TOKEN } : {}),
      ...(init.headers || {})
    },
    signal: AbortSignal.timeout(TIMEOUT)
  })
  const raw = await r.text()
  let json
  try {
    json = JSON.parse(raw)
  } catch {
    json = { raw: raw.slice(0, 300) }
  }
  return { http: r.status, raw, ...json }
}

const results = []
function record(name, ok, detail, fix = '') {
  results.push({ name, ok })
  console.log(`${ok ? '✅' : '❌'} ${name}：${detail}`)
  if (!ok && fix) console.log(`   → ${fix}`)
}

function classify(res) {
  const s = JSON.stringify(res)
  if (/User is unopened|unopened/i.test(s)) return 'unopened'
  if (/resource pack|allowance|quota|额度|配额|資源包/i.test(s)) return 'quota'
  if (/AuthFailure|SecretId|SecretKey|TENCENT_SECRET/i.test(s)) return 'auth'
  return ''
}

;(async () => {
  console.log(`網關：${BASE}\n`)

  console.log('【1】健康檢查（只查路由與密鑰，不代表服務已開通）')
  for (const p of ['asr', 'tts']) {
    const r = await call(`/${p}`)
    console.log(
      `  GET /${p} → HTTP ${r.http}, secretsConfigured=${r.secretsConfigured}, tokenRequired=${r.tokenRequired}`
    )
    if (r.tokenRequired && !TOKEN) {
      console.log('  ⚠ 網關要求令牌，請設 ASR_HTTP_TOKEN 環境變數（或清掉雲函數上的該變數）')
    }
  }
  console.log('')

  console.log('【2】TTS 真實合成（驗證服務開通 + 免費資源包）')
  let ttsAudio = null
  {
    const r = await call('/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '你好，這是雲端語音服務驗證' })
    })
    const kind = classify(r)
    if (r.ok && r.audio) {
      ttsAudio = Buffer.from(r.audio, 'base64')
      record('TTS', true, `可用，回傳 ${ttsAudio.length} bytes mp3`)
    } else if (kind === 'unopened') {
      record('TTS', false, '語音合成服務尚未開通',
        '用主帳號開 https://console.cloud.tencent.com/tts 完成實名認證後點「立即開通」')
    } else if (kind === 'quota') {
      record('TTS', false, '服務已開通，但免費資源包未領取或已用盡',
        '語音合成控制台 → 資源包管理 → 免費領取「基礎/精品音色資源包」（800 萬字符）；或在語音合成設置開啟後付費')
    } else if (kind === 'auth') {
      record('TTS', false, '密鑰無效或子帳號沒有 TTS 權限',
        '檢查 .env.cloudbase 並執行 bash scripts/push-fn-secrets.sh；確認 CAM 已授 QcloudTTSFullAccess')
    } else {
      record('TTS', false, `HTTP ${r.http}：${r.msg || r.raw || '未知錯誤'}`)
    }
  }
  console.log('')

  console.log('【3】ASR 真實識別（驗證服務開通 + 免費額度）')
  {
    let audio = ttsAudio
    let source = 'TTS 合成音訊'
    if (!audio && AUDIO_FILE) {
      if (!fs.existsSync(AUDIO_FILE)) {
        console.log(`  ⚠ 找不到 --audio 檔案：${AUDIO_FILE}`)
      } else {
        audio = fs.readFileSync(AUDIO_FILE)
        source = AUDIO_FILE
      }
    }
    if (!audio) {
      console.log('  ⏭ 跳過：沒有可用音訊。TTS 修好後會自動拿它的音訊來測，或用 --audio <mp3> 指定。')
    } else {
      const r = await call('/asr', {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: audio
      })
      const kind = classify(r)
      if (r.ok) {
        record('ASR', true, `可用（音訊來源：${source}；識別文字 ${JSON.stringify(r.text ?? '')}）`)
      } else if (kind === 'unopened') {
        record('ASR', false, '語音識別服務尚未開通',
          '用主帳號開 https://console.cloud.tencent.com/asr 完成實名認證後點「立即開通」（會一次打開一句話識別與實時識別）')
      } else if (kind === 'quota') {
        record('ASR', false, '服務已開通，但一句話識別免費額度用盡',
          '語音識別控制台 → 資源包管理查看；當月首次開通當天發放，之後每月 1 日發放，每月 5000 次')
      } else if (kind === 'auth') {
        record('ASR', false, '密鑰無效或子帳號沒有 ASR 權限',
          '檢查 .env.cloudbase 並執行 bash scripts/push-fn-secrets.sh；確認 CAM 已授 QcloudASRFullAccess')
      } else {
        record('ASR', false, `HTTP ${r.http}：${r.msg || r.raw || '未知錯誤'}`)
      }
    }
  }
  console.log('')

  const failed = results.filter((r) => !r.ok)
  console.log('=== 總結 ===')
  if (results.length === 2 && failed.length === 0) {
    console.log('✅ ASR 與 TTS 都已開通且額度可用，可以回小程序實測。')
  } else if (failed.length === 0) {
    console.log('⚠ 部分檢查未完成，請看上面的 ⏭ 提示。')
  } else {
    console.log(`⚠ ${failed.length} 項未通過，依上面的 → 指示處理後再跑一次本腳本。`)
  }
  process.exitCode = failed.length ? 1 : 0
})().catch((e) => {
  console.error(`\n呼叫失敗：${e?.message || e}`)
  console.error('若連不上網關：確認環境沒過期；首次呼叫可能冷啟動超過 15 秒，可再跑一次。')
  process.exitCode = 1
})
