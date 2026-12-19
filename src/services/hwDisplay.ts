/**
 * 硬件點顯機播放器
 *
 * 用 hwSteps.ts 切好的「一步」（整段／一次一字／一次一詞）按時間輪流寫入 BLE：
 * 每一步停留 dwell 毫秒，每一屏固定 8 方打包成 [0xAA|len|data|checksum] 送出。
 * 未連接點顯機時仍會走 onStep（螢幕可同步預覽），只記一次提示。
 */

import Taro from '@tarojs/taro'
import { writeData, isConnected } from './ble'
import { frameForHwPage } from './hwSteps'
import type { HwDisplayMode, HwStep } from './hwSteps'
import type { BrailleCell } from './braille'

export { HW_CELLS, HW_MODE_LABEL, buildHwSteps, padToHwWindow, frameForHwPage } from './hwSteps'
export type { HwDisplayMode, HwStep } from './hwSteps'

export const HW_MODE_KEY = 'hwDisplayMode'
export const HW_DWELL_KEY = 'hwStepDwellMs'
export const DEFAULT_HW_DWELL_MS = 2500

/** 讀取使用者選擇的硬件顯示模式（預設一次一詞） */
export function getHwDisplayMode(): HwDisplayMode {
  try {
    const v = Taro.getStorageSync(HW_MODE_KEY)
    if (v === 'all' || v === 'char' || v === 'word') return v
  } catch (e) { /* ignore */ }
  return 'word'
}

export function setHwDisplayMode(mode: HwDisplayMode): void {
  try { Taro.setStorageSync(HW_MODE_KEY, mode) } catch (e) { /* ignore */ }
}

/** 每步基礎停留時間（毫秒） */
export function getHwDwellMs(): number {
  try {
    const v = Number(Taro.getStorageSync(HW_DWELL_KEY))
    if (Number.isFinite(v) && v >= 500 && v <= 10000) return v
  } catch (e) { /* ignore */ }
  return DEFAULT_HW_DWELL_MS
}

/** 各模式實際停留：整段固定 3 秒（對齊螢幕輪播）；一詞比一字多一半時間 */
export function stepDwellMs(mode: HwDisplayMode, baseMs: number = getHwDwellMs()): number {
  if (mode === 'all') return 3000
  if (mode === 'word') return Math.round(baseMs * 1.5)
  return baseMs
}

export interface HwStepInfo {
  step: HwStep
  /** 第幾步（1-based） */
  stepIndex: number
  stepTotal: number
  /** 這一步目前送到硬件的 8 格內容 */
  page: BrailleCell[]
  pageIndex: number
  pageTotal: number
  mode: HwDisplayMode
  dwellMs: number
}

/** 把一屏直接寫到設備（手動翻屏時用，不走播放器） */
export async function pushHwPage(page: BrailleCell[]): Promise<boolean> {
  const frame = frameForHwPage(page)
  try { Taro.setStorageSync('lastFrame', Array.from(frame)) } catch (e) { /* ignore */ }
  if (!isConnected()) return false
  return writeData(new Uint8Array(frame))
}

export interface HwPlaybackOptions {
  mode: HwDisplayMode
  steps: HwStep[]
  /** 自訂每步停留；不傳就用 stepDwellMs() */
  dwellMs?: number
  /** true = 最後一步後從頭循環 */
  loop?: boolean
  onStep?: (info: HwStepInfo) => void
  onDone?: () => void
  onLog?: (msg: string) => void
}

interface ActivePlayback {
  stop: () => void
  setPaused: (paused: boolean) => void
}

let active: ActivePlayback | null = null

/** 停止目前播放（發送新內容、清空、離開頁面時必叫） */
export function stopHwPlayback(): void {
  if (active) {
    active.stop()
    active = null
  }
}

/** 暫停／繼續目前播放 */
export function pauseHwPlayback(paused: boolean): void {
  if (active) active.setPaused(paused)
}

export function isHwPlaying(): boolean {
  return !!active
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * 開始分批播放：每一步停留 dwell 毫秒，逐幀寫入 BLE。
 * 未連接時仍更新 onStep（螢幕可同步預覽），只記一次提示。
 */
export function startHwPlayback(opts: HwPlaybackOptions): void {
  stopHwPlayback()

  const flat: Array<{ step: HwStep; si: number; page: BrailleCell[]; pi: number }> = []
  opts.steps.forEach((step, si) => {
    step.pages.forEach((page, pi) => flat.push({ step, si, page, pi }))
  })
  if (flat.length === 0) {
    opts.onDone?.()
    return
  }

  const dwell = opts.dwellMs && opts.dwellMs > 0 ? opts.dwellMs : stepDwellMs(opts.mode)
  const log = (msg: string) => opts.onLog?.(msg)

  let idx = 0
  let cancelled = false
  let paused = false
  let timer: any = null
  let remaining = dwell
  let dueAt = 0
  let warnedOffline = false
  let finished = false

  const clearTimer = () => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
  }

  const schedule = (ms: number, cb: () => void) => {
    clearTimer()
    remaining = Math.max(0, ms)
    dueAt = Date.now() + remaining
    timer = setTimeout(() => {
      timer = null
      cb()
    }, remaining)
  }

  const emit = (item: { step: HwStep; si: number; page: BrailleCell[]; pi: number }) => {
    opts.onStep?.({
      step: item.step,
      stepIndex: item.si + 1,
      stepTotal: opts.steps.length,
      page: item.page,
      pageIndex: item.pi + 1,
      pageTotal: item.step.pages.length,
      mode: opts.mode,
      dwellMs: dwell
    })
  }

  const writePage = async (page: BrailleCell[]) => {
    const frame = frameForHwPage(page)
    try { Taro.setStorageSync('lastFrame', Array.from(frame)) } catch (e) { /* ignore */ }
    if (!isConnected()) {
      if (!warnedOffline) {
        warnedOffline = true
        log('點顯機未連接：只同步螢幕，未送出藍牙')
      }
      return
    }
    const ok = await writeData(new Uint8Array(frame))
    if (!ok) log('⚠ 藍牙寫入失敗')
    // 兩幀之間留一點時間讓 ESP32 移位鎖存與電磁鐵回落
    await sleep(60)
  }

  const finish = () => {
    if (finished) return
    finished = true
    active = null
    opts.onDone?.()
  }

  const advance = () => {
    if (cancelled) return
    if (paused) { remaining = dwell; return }
    const isLast = idx === flat.length - 1
    if (isLast && !opts.loop) {
      finish()
      return
    }
    idx = (idx + 1) % flat.length
    void run()
  }

  const run = async () => {
    if (cancelled || paused) return
    const item = flat[idx]
    emit(item)
    await writePage(item.page)
    if (cancelled) return
    if (paused) {
      // 寫入期間被暫停：剩下整步時間留待繼續
      remaining = dwell
      return
    }
    schedule(dwell, advance)
  }

  active = {
    stop: () => {
      cancelled = true
      clearTimer()
      active = null
    },
    setPaused: (p: boolean) => {
      if (cancelled) return
      if (p === paused) return
      paused = p
      if (paused) {
        if (timer) {
          remaining = Math.max(0, dueAt - Date.now())
          clearTimer()
        }
      } else if (!timer) {
        schedule(remaining > 0 ? remaining : dwell, advance)
      }
    }
  }

  void run()
}
