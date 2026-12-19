/**
 * 本機麥克風橋接（開發者工具模擬器用電腦麥克風）
 *
 * 開發者工具模擬器不採集麥克風；電腦上另開 `npm run mic-bridge`（scripts/mic-bridge.mjs）
 * 後，模擬器改為呼叫 http://127.0.0.1:8765 的 /start、/text、/stop：
 *   橋接用 ffmpeg 錄 Mac 麥克風 → 每 0.8s／1.5s 送雲端 /asr → 小程序輪詢 /text 取文字。
 * 真機與 H5 不走這條路（真機用 wx.getRecorderManager，H5 用 getUserMedia）。
 */
import Taro from '@tarojs/taro'

export const MIC_BRIDGE_DEFAULT = 'http://127.0.0.1:8765'

/** 可在「設定」或 storage 用 micBridgeBase 覆寫（例如換埠） */
export function getMicBridgeBase(): string {
  try {
    const v = Taro.getStorageSync('micBridgeBase')
    if (typeof v === 'string' && v) return v.replace(/\/+$/, '')
  } catch (e) { /* ignore */ }
  return MIC_BRIDGE_DEFAULT
}

export interface MicBridgeHandlers {
  onStart?: () => void
  onPartial?: (text: string) => void
  onFinal?: (text: string) => void
  onError?: (msg: string) => void
  onEnd?: () => void
}

let bridgeActive = false
let bridgeStartDone = false
let bridgeStopReq = false
let bridgeLastText = ''
let bridgePollTimer: any = null
let bridgeHandlers: MicBridgeHandlers = {}

function bridgeReq(path: string, method: 'GET' | 'POST', data: any, timeout: number): Promise<any> {
  return new Promise((resolve, reject) => {
    Taro.request({
      url: getMicBridgeBase() + path,
      method,
      data,
      timeout,
      header: data ? { 'content-type': 'application/json' } : undefined,
      success: (res: any) => {
        if (res.statusCode >= 200 && res.statusCode < 300 && res.data && typeof res.data === 'object') {
          resolve(res.data)
        } else {
          reject(new Error(`本機麥克風橋接回應異常（HTTP ${res.statusCode}）`))
        }
      },
      fail: (err: any) => reject(new Error(err?.errMsg || '連不上本機麥克風橋接（127.0.0.1:8765）'))
    } as any)
  })
}

/** 橋接是否在跑（/ping） */
export async function pingMicBridge(timeoutMs = 900): Promise<boolean> {
  try {
    const r = await bridgeReq('/ping', 'GET', undefined, timeoutMs)
    return !!(r && r.ok)
  } catch (e) {
    return false
  }
}

export function isMicBridgeStreaming(): boolean {
  return bridgeActive
}

function clearPoll() {
  if (bridgePollTimer) {
    clearTimeout(bridgePollTimer)
    bridgePollTimer = null
  }
}

function pollText() {
  clearPoll()
  if (!bridgeActive || bridgeStopReq) return
  bridgeReq('/text', 'GET', undefined, 2500).then((r) => {
    if (!bridgeActive || bridgeStopReq) return
    const text = typeof r?.text === 'string' ? r.text.trim() : ''
    if (text && text !== bridgeLastText) {
      bridgeLastText = text
      bridgeHandlers.onPartial?.(text)
    } else if (!text && !bridgeLastText) {
      bridgeHandlers.onPartial?.('正在辨識…')
    }
    if (r?.done) {
      // 橋接自己收尾（例如 60 秒上限）：去 /stop 拿定稿文字
      finishBridge(true)
      return
    }
    bridgePollTimer = setTimeout(pollText, 450)
  }).catch(() => {
    if (!bridgeActive || bridgeStopReq) return
    bridgePollTimer = setTimeout(pollText, 900)
  })
}

function finishBridge(alreadyStoppedServer: boolean) {
  if (!bridgeActive) return
  if (bridgeStopReq && !alreadyStoppedServer) return
  bridgeStopReq = true
  clearPoll()
  const h = bridgeHandlers
  const req = alreadyStoppedServer ? Promise.resolve(null) : bridgeReq('/stop', 'POST', {}, 15000).catch((e: any) => ({ __err: e }))
  void req.then((r: any) => {
    bridgeActive = false
    if (r && r.__err) {
      h.onError?.(r.__err?.message || '本機麥克風橋接停止失敗')
    } else {
      const text = r && typeof r.text === 'string' ? r.text.trim() : (bridgeLastText || '')
      if (text) h.onFinal?.(text)
    }
    h.onEnd?.()
  })
}

/** 開始（走本機麥克風橋接）；請先 pingMicBridge() 確認橋接在跑 */
export function startMicBridgeStream(h: MicBridgeHandlers): boolean {
  cancelMicBridgeStream()
  bridgeActive = true
  bridgeStartDone = false
  bridgeStopReq = false
  bridgeLastText = ''
  bridgeHandlers = h
  void bridgeReq('/start', 'POST', {}, 5000).then((r) => {
    if (!bridgeActive) return
    if (!r || !r.ok) {
      bridgeActive = false
      h.onError?.(r?.msg || '本機麥克風橋接無法開始錄音')
      h.onEnd?.()
      return
    }
    bridgeStartDone = true
    if (bridgeStopReq) {
      finishBridge(false)
      return
    }
    h.onStart?.()
    pollText()
  }).catch((e: any) => {
    if (!bridgeActive) return
    bridgeActive = false
    h.onError?.(e?.message || '連不上本機麥克風橋接')
    h.onEnd?.()
  })
  return true
}

/** 停止並定稿（/stop 回來後 onFinal → onEnd） */
export function stopMicBridgeStream(): void {
  if (!bridgeActive) return
  if (bridgeStopReq) return
  if (!bridgeStartDone) {
    // /start 還在路上：標記後由 start 回應處理
    bridgeStopReq = true
    return
  }
  finishBridge(false)
}

/** 頁面卸載／切換輸入方式：靜默收攤，不再回調 UI */
export function cancelMicBridgeStream(): void {
  const wasActive = bridgeActive
  bridgeActive = false
  bridgeStopReq = true
  bridgeStartDone = false
  bridgeLastText = ''
  bridgeHandlers = {}
  clearPoll()
  if (wasActive) {
    void bridgeReq('/stop', 'POST', {}, 2500).catch(() => null)
  }
}
