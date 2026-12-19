/**
 * H5（瀏覽器）麥克風錄音
 *
 * 微信用戶端／開發者工具模擬器不採集電腦麥克風（官方：模擬器不能錄音）。
 * 要用電腦或手機瀏覽器的麥克風時，用 H5 版（npm run build:h5 → 瀏覽器開）：
 *   getUserMedia 取麥克風 → Web Audio 收 PCM → 降採樣 16k 單聲道 → WAV
 * 瀏覽器要求安全來源：https:// 或 http://localhost。
 */

export interface H5MicSession {
  /** 停止收音並釋放麥克風 */
  stop: () => void
  /** 是否仍在收音 */
  isActive: () => boolean
  /** 目前已錄到的 16k / 16bit / 單聲道 PCM */
  pcm16k: () => Int16Array
  /** 已錄毫秒數 */
  durationMs: () => number
}

/** 瀏覽器是否支援麥克風（需 https 或 localhost） */
export function h5MicSupported(): boolean {
  try {
    return typeof navigator !== 'undefined' && !!(navigator as any).mediaDevices?.getUserMedia
  } catch (e) {
    return false
  }
}

/**
 * 開始收音。失敗時丟出 Error（訊息已翻成中文，可直接顯示）。
 */
export async function startH5Mic(): Promise<H5MicSession> {
  if (!h5MicSupported()) {
    throw new Error('此瀏覽器不支援麥克風；請用 Chrome／Safari，並以 https 或 localhost 開啟')
  }

  let stream: MediaStream
  try {
    stream = await (navigator as any).mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      },
      video: false
    })
  } catch (e: any) {
    const name = e?.name || ''
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      throw new Error('麥克風權限被拒：請在瀏覽器網址列的權限設定允許麥克風後重試')
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      throw new Error('找不到麥克風裝置：請接上麥克風並在系統設定允許瀏覽器使用')
    }
    if (name === 'NotReadableError') {
      throw new Error('麥克風被其他程式佔用（例如微信／會議軟件），請關掉後重試')
    }
    throw new Error(`無法開啟麥克風：${e?.message || name || e}`)
  }

  const AC: any = (window as any).AudioContext || (window as any).webkitAudioContext
  if (!AC) {
    try { stream.getTracks().forEach((t) => t.stop()) } catch (e) { /* ignore */ }
    throw new Error('此瀏覽器不支援 Web Audio，無法錄音')
  }

  const ctx: any = new AC()
  try { await ctx.resume?.() } catch (e) { /* ignore */ }

  const srcRate: number = ctx.sampleRate || 48000
  const source = ctx.createMediaStreamSource(stream)
  let node: any
  try {
    node = ctx.createScriptProcessor(4096, 1, 1)
  } catch (e) {
    node = ctx.createJavaScriptNode ? ctx.createJavaScriptNode(4096, 1, 1) : null
  }
  if (!node) {
    try { stream.getTracks().forEach((t) => t.stop()) } catch (e) { /* ignore */ }
    try { ctx.close?.() } catch (e) { /* ignore */ }
    throw new Error('此瀏覽器不支援 ScriptProcessor，無法錄音')
  }

  const floatChunks: Float32Array[] = []
  let totalFrames = 0
  let active = true
  const startedAt = Date.now()

  node.onaudioprocess = (ev: any) => {
    if (!active) return
    const input: Float32Array = ev.inputBuffer.getChannelData(0)
    floatChunks.push(new Float32Array(input))
    totalFrames += input.length
  }

  // ScriptProcessor 必須接到 destination 才會回調；經靜音 gain，避免把自己的聲音播出來
  const mute = ctx.createGain()
  mute.gain.value = 0
  source.connect(node)
  node.connect(mute)
  mute.connect(ctx.destination)

  const stop = () => {
    if (!active) return
    active = false
    try { node.onaudioprocess = null } catch (e) { /* ignore */ }
    try { source.disconnect(); node.disconnect(); mute.disconnect() } catch (e) { /* ignore */ }
    try { stream.getTracks().forEach((t) => t.stop()) } catch (e) { /* ignore */ }
    try { ctx.close?.() } catch (e) { /* ignore */ }
  }

  const pcm16k = (): Int16Array => {
    const input = new Float32Array(totalFrames)
    let off = 0
    for (const c of floatChunks) {
      input.set(c, off)
      off += c.length
    }
    return downsampleToInt16(input, srcRate, 16000)
  }

  return {
    stop,
    isActive: () => active,
    pcm16k,
    durationMs: () => Date.now() - startedAt
  }
}

/** Float32（任意採樣率）→ 16bit 單聲道（目標採樣率）：窗口平均降採樣，減少混疊 */
export function downsampleToInt16(input: Float32Array, inRate: number, outRate: number): Int16Array {
  if (input.length === 0) return new Int16Array(0)
  if (inRate === outRate) return floatToInt16(input)
  const ratio = inRate / outRate
  const outLen = Math.max(1, Math.floor(input.length / ratio))
  const out = new Int16Array(outLen)
  for (let i = 0; i < outLen; i++) {
    const start = Math.floor(i * ratio)
    const end = Math.min(input.length, Math.max(start + 1, Math.floor((i + 1) * ratio)))
    let sum = 0
    for (let j = start; j < end; j++) sum += input[j]
    const v = sum / (end - start)
    out[i] = Math.max(-1, Math.min(1, v)) * 0x7fff
  }
  return out
}

function floatToInt16(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length)
  for (let i = 0; i < input.length; i++) {
    out[i] = Math.max(-1, Math.min(1, input[i])) * 0x7fff
  }
  return out
}

/** 16bit 單聲道 PCM → WAV（44 bytes 檔頭）；騰訊雲一句話識別可直接吃 wav */
export function encodeWav(pcm: Int16Array, sampleRate = 16000): ArrayBuffer {
  const dataSize = pcm.length * 2
  const buf = new ArrayBuffer(44 + dataSize)
  const view = new DataView(buf)
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i))
  }
  writeStr(0, 'RIFF')
  view.setUint32(4, 36 + dataSize, true)
  writeStr(8, 'WAVE')
  writeStr(12, 'fmt ')
  view.setUint32(16, 16, true)          // fmt chunk size
  view.setUint16(20, 1, true)           // PCM
  view.setUint16(22, 1, true)           // mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true) // byte rate
  view.setUint16(32, 2, true)           // block align
  view.setUint16(34, 16, true)          // bits per sample
  writeStr(36, 'data')
  view.setUint32(40, dataSize, true)
  new Int16Array(buf, 44).set(pcm)
  return buf
}
