#!/usr/bin/env node
/**
 * 本機麥克風橋接（開發者工具模擬器用電腦麥克風）
 *
 * 背景：微信用戶端與開發者工具模擬器不會採集電腦麥克風（官方限制）。
 * Windows 版：用 ffmpeg（dshow）錄 Windows 麥克風。原 mic-bridge.mjs 是 Mac
 * （avfoundation）專用，這份改為 dshow，自動尋找 winget 安裝的 ffmpeg。
 *
 * 這個小服務在 127.0.0.1:8765 跑，錄音 → 16k/16bit/單聲道 WAV →
 * 每 0.8s（前 4 輪）／1.5s 送雲端 /asr →
 * 小程序（開發者工具模擬器）用 wx.request 輪詢 /text 取得文字。
 *
 * 用法：
 *   node scripts/mic-bridge-win.mjs                    # 用預設麥克風
 *   MIC_DEVICE="audio=xxx" node scripts/mic-bridge-win.mjs  # 換麥克風
 *   查裝置：ffmpeg -list_devices true -f dshow -i dummy
 *
 * HTTP：
 *   GET  /ping   → { ok, ffmpeg, device, active }
 *   POST /start  → 開始錄音（會先停掉上一個 session）
 *   GET  /text   → { ok, active, done, text, elapsedMs }（小程式每 ~450ms 輪詢）
 *   POST /stop   → 停止並定稿 → { ok, text, final: true }
 */
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'

const PORT = Number(process.env.BRIDGE_PORT || 8765)
const HOST = '127.0.0.1'
const ASR_BASE = (process.env.ASR_BASE || 'https://kyminip2627-d3gtxt01mb781d9b8.service.tcloudbase.com').replace(/\/+$/, '')
// Windows dshow 輸入裝置名；用 ffmpeg -list_devices true -f dshow -i dummy 查詢
// 中文裝置名含括號，作為單一 -i 參數傳入即可（spawn 陣列不用額外引號）
const MIC_DEVICE = process.env.MIC_DEVICE || 'audio=麥克風排列 (Realtek(R) Audio)'
const MAX_MS = 60000

function findFfmpeg() {
  const cands = []
  if (process.env.MIC_BRIDGE_FFMPEG) cands.push(process.env.MIC_BRIDGE_FFMPEG)
  const pathDirs = (process.env.PATH || '').split(/[:;]/)
  for (const d of pathDirs) {
    cands.push(path.join(d, 'ffmpeg'))
    cands.push(path.join(d, 'ffmpeg.exe'))
  }
  cands.push('/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg')
  // Windows winget 安裝的 ffmpeg（Gyan.FFmpeg）
  try {
    const wg = path.join(os.homedir(), 'AppData', 'Local', 'Microsoft', 'WinGet', 'Packages')
    for (const pkg of fs.readdirSync(wg)) {
      if (!/FFmpeg/i.test(pkg)) continue
      const base = path.join(wg, pkg)
      const walk = (dir, depth) => {
        if (depth > 4) return
        for (const name of fs.readdirSync(dir)) {
          const p = path.join(dir, name)
          let st
          try { st = fs.statSync(p) } catch (e) { continue }
          if (st.isDirectory()) walk(p, depth + 1)
          else if (/^ffmpeg\.exe$/i.test(name)) cands.push(p)
        }
      }
      walk(base, 0)
    }
  } catch (e) { /* ignore */ }
  try {
    const tools = path.join(os.homedir(), '.hermes', 'tools')
    for (const name of fs.readdirSync(tools)) {
      if (/^ffmpeg/i.test(name)) cands.push(path.join(tools, name, 'ffmpeg'))
    }
  } catch (e) { /* ignore */ }
  for (const c of cands) {
    try {
      if (c && fs.existsSync(c) && fs.statSync(c).isFile()) return c
    } catch (e) { /* ignore */ }
  }
  return ''
}

const FFMPEG = findFfmpeg()
if (!FFMPEG) {
  console.error('❌ 找不到 ffmpeg（可設環境變數 MIC_BRIDGE_FFMPEG=/path/to/ffmpeg）')
  process.exit(1)
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function buildWav(pcm, sampleRate = 16000) {
  const buf = Buffer.alloc(44 + pcm.length)
  buf.write('RIFF', 0, 'ascii')
  buf.writeUInt32LE(36 + pcm.length, 4)
  buf.write('WAVE', 8, 'ascii')
  buf.write('fmt ', 12, 'ascii')
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36, 'ascii')
  buf.writeUInt32LE(pcm.length, 40)
  pcm.copy(buf, 44)
  return buf
}

async function postAsr(wav, timeoutMs) {
  const r = await fetch(`${ASR_BASE}/asr`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: wav,
    signal: AbortSignal.timeout(timeoutMs)
  })
  const j = await r.json().catch(() => null)
  if (!j || !j.ok) throw new Error((j && j.msg) || `ASR HTTP ${r.status}`)
  return String(j.text || '').trim()
}

/* ---------------- session ---------------- */
let session = null

function newSession() {
  return {
    proc: null,
    chunks: [],
    bytes: 0,
    lastSentBytes: 0,
    text: '',
    busy: false,
    finalizing: false,
    done: false,
    timer: null,
    autoStop: null,
    round: 0,
    exitPromise: null,
    stderr: '',
    startedAt: Date.now()
  }
}

async function flushSession(s, final) {
  if (s.busy) return // 定稿時由 stopSession 先等 busy 結束再呼叫
  if (!final && (s.finalizing || s.done)) return
  const pcm = Buffer.concat(s.chunks)
  if (pcm.length < 1600) { // < 0.05 秒先不送
    return
  }
  if (!final && pcm.length === s.lastSentBytes) return
  s.lastSentBytes = pcm.length
  s.busy = true
  try {
    const wav = buildWav(pcm, 16000)
    const text = await postAsr(wav, final ? 15000 : 8000)
    // 空結果不要蓋掉已辨識到的文字（長靜音時一句話識別偶爾回空）
    if (text) s.text = text
  } catch (e) {
    s.lastError = String((e && e.message) || e)
  } finally {
    s.busy = false
  }
}

function scheduleFlush(s, delay) {
  clearTimeout(s.timer)
  s.timer = setTimeout(() => {
    if (session !== s || s.finalizing || s.done) return
    s.round += 1
    const next = s.round < 4 ? 800 : 1500
    void flushSession(s, false).then(() => {
      if (session === s && !s.finalizing && !s.done) scheduleFlush(s, next)
    })
  }, delay)
}

async function startSession() {
  if (session) await stopSession()
  const s = newSession()
  session = s
  const args = [
    '-hide_banner', '-loglevel', 'error',
    '-f', 'dshow', '-i', MIC_DEVICE,
    '-ar', '16000', '-ac', '1', '-f', 's16le', 'pipe:1'
  ]
  const proc = spawn(FFMPEG, args, { stdio: ['ignore', 'pipe', 'pipe'] })
  s.proc = proc
  proc.stdout.on('data', (buf) => {
    s.chunks.push(buf)
    s.bytes += buf.length
  })
  proc.stderr.on('data', (d) => {
    const t = String(d).trim()
    if (t) s.stderr = (s.stderr + '\n' + t).slice(-400)
  })
  s.exitPromise = new Promise((resolve) => proc.on('close', () => resolve()))
  await new Promise((resolve, reject) => {
    let settled = false
    proc.once('error', (e) => {
      if (!settled) { settled = true; reject(new Error('無法啟動 ffmpeg 麥克風：' + e.message)) }
    })
    proc.once('close', (code) => {
      if (!settled) {
        settled = true
        reject(new Error(`ffmpeg 麥克風啟動失敗（exit ${code}）${s.stderr ? '：' + s.stderr.replace(/\s+/g, ' ').slice(0, 160) : ''}`))
      }
    })
    setTimeout(() => {
      if (!settled) { settled = true; resolve() }
    }, 450)
  })
  if (session !== s) throw new Error('已被新的錄音取代')
  scheduleFlush(s, 800)
  s.autoStop = setTimeout(() => { if (session === s) void stopSession() }, MAX_MS)
  return s
}

async function stopSession() {
  const s = session
  if (!s) return { ok: true, text: '', final: true }
  if (s.finalizing && s.finalPromise) return s.finalPromise
  s.finalizing = true
  s.finalPromise = (async () => {
    clearTimeout(s.timer)
    clearTimeout(s.autoStop)
    try { s.proc && s.proc.kill('SIGTERM') } catch (e) { /* ignore */ }
    await Promise.race([s.exitPromise || sleep(0), sleep(900)])
    const t0 = Date.now()
    while (s.busy && Date.now() - t0 < 9000) await sleep(60)
    try { await flushSession(s, true) } catch (e) { /* ignore */ }
    s.done = true
    return { ok: true, text: (s.text || '').trim(), final: true }
  })()
  return s.finalPromise
}

/* ---------------- HTTP ---------------- */
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS'
}
function reply(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', ...CORS })
  res.end(JSON.stringify(obj))
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${HOST}:${PORT}`)
    if (req.method === 'OPTIONS') { res.writeHead(204, CORS); res.end(); return }

    if (url.pathname === '/ping') {
      return reply(res, 200, { ok: true, name: 'braille-mic-bridge', ffmpeg: FFMPEG, device: MIC_DEVICE, active: !!session && !session.done })
    }
    if (url.pathname === '/start' && req.method === 'POST') {
      try {
        const s = await startSession()
        return reply(res, 200, { ok: true, device: MIC_DEVICE, startedAt: s.startedAt || Date.now() })
      } catch (e) {
        return reply(res, 200, { ok: false, msg: String((e && e.message) || e) })
      }
    }
    if (url.pathname === '/text') {
      const s = session
      return reply(res, 200, {
        ok: true,
        active: !!(s && !s.done),
        done: !!(s && s.done),
        text: s ? s.text || '' : '',
        bytes: s ? s.bytes : 0,
        busy: s ? s.busy : false,
        elapsedMs: s ? Date.now() - s.startedAt : 0,
        error: s && s.lastError ? s.lastError : undefined
      })
    }
    if (url.pathname === '/stop' && req.method === 'POST') {
      const out = await stopSession()
      return reply(res, 200, out)
    }
    return reply(res, 404, { ok: false, msg: 'not found' })
  } catch (e) {
    return reply(res, 500, { ok: false, msg: String((e && e.message) || e) })
  }
})

server.listen(PORT, HOST, () => {
  console.log(`🎤 本機麥克風橋接已啟動：http://${HOST}:${PORT}`)
  console.log(`   ffmpeg：${FFMPEG}`)
  console.log(`   麥克風裝置：${MIC_DEVICE}（換裝置：MIC_DEVICE=":1" npm run mic-bridge）`)
  console.log(`   雲端 ASR：${ASR_BASE}/asr`)
  console.log('   現在可在開發者工具模擬器按「開始說話」→ 會用這台電腦的麥克風；Ctrl+C 結束')
})
