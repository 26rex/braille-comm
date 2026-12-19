/**
 * 硬件顯示分批（純函數，不依賴 Taro，可單元測試）
 *
 * 把編碼結果按 8 格點顯機視窗切成「一步」：
 * - all  ：整段，8 方一屏
 * - char ：一次一字（每個漢字／標點的盲方為一步）
 * - word ：一次一詞（每個詞的盲方為一步；詞長超過 8 方時詞內再分屏）
 *
 * 每幀 payload 固定 8 方、不足補空方：
 * 固件 parseFrame() 只覆寫 payload 內的格，不補零的話上一詞的殘留點會留到尾格。
 */

import { cellsToBytes } from './braille'
import type { BrailleCell, BrailleCharUnit, BrailleWordUnit } from './braille'
import { packFrame } from './protocol'
import { NUMBER_SIGN, CAPITAL_SIGN, LETTER_SIGN } from '../dict/braille-dict'

/** 點顯機格數（SOL-48 / 8 格視窗） */
export const HW_CELLS = 8

export type HwDisplayMode = 'all' | 'char' | 'word'

export const HW_MODE_LABEL: Record<HwDisplayMode, string> = {
  all: '整段',
  char: '一次一字',
  word: '一次一詞'
}

const EMPTY_DOTS = [false, false, false, false, false, false]
const EMPTY_CELL: BrailleCell = { code: 0, dots: EMPTY_DOTS as boolean[] }

/** 一個硬件顯示步驟：一個字或一個詞（可能超過 8 方，需要詞內分屏） */
export interface HwStep {
  /** 該步對應的文字（字／詞／「整段」） */
  label: string
  cells: BrailleCell[]
  pages: BrailleCell[][]
}

/** 8 格視窗：截斷多餘、其餘補空方 */
export function padToHwWindow(cells: BrailleCell[], size: number = HW_CELLS): BrailleCell[] {
  const out = cells.slice(0, size)
  while (out.length < size) out.push(EMPTY_CELL)
  return out
}

function chunkPages(cells: BrailleCell[]): BrailleCell[][] {
  const pages: BrailleCell[][] = []
  for (let off = 0; off < cells.length; off += HW_CELLS) {
    pages.push(cells.slice(off, off + HW_CELLS))
  }
  return pages
}

/**
 * 依模式把編碼結果切成硬件步驟。
 * 沒有分組資料（或選整段）時整體作為一步、按 8 方分屏。
 */
export function buildHwSteps(
  words: BrailleWordUnit[] | undefined,
  allCells: BrailleCell[],
  mode: HwDisplayMode
): HwStep[] {
  if (mode === 'all' || !words || words.length === 0) {
    return allCells.length > 0
      ? [{ label: '整段', cells: allCells, pages: chunkPages(allCells) }]
      : []
  }

  const steps: HwStep[] = []
  const push = (label: string, cells: BrailleCell[]) => {
    if (cells.length === 0) return
    steps.push({ label, cells, pages: chunkPages(cells) })
  }

  if (mode === 'char') {
    // 逐字：直接取每個詞內的逐字分組（空方不要；標點自成一步）
    for (const w of words) {
      for (const ch of w.chars) push(ch.text, charStepCells(ch))
    }
  } else {
    for (const w of words) push(w.text, w.cells)
  }
  return steps
}

function codeToCell(code: number): BrailleCell {
  return {
    code,
    dots: [0, 1, 2, 3, 4, 5].map((i) => !!(code & (1 << i)))
  }
}

/**
 * 一次一字時，數字／字母單獨成一步要補回「數號／字母號」：
 * 同一個數字串的數號只在開頭出現一次，但硬件一次只顯示一格時，
 * 「0」單獨一方會被摸成聲母／字母，所以每個數字步都帶上數號（字母同理）。
 */
function charStepCells(ch: BrailleCharUnit): BrailleCell[] {
  if (ch.cells.length === 0) return ch.cells
  if (/^[0-9０-９]$/.test(ch.text)) {
    if (ch.cells[0].code === NUMBER_SIGN) return ch.cells
    return [codeToCell(NUMBER_SIGN), ...ch.cells]
  }
  if (/^[A-Za-zＡ-Ｚａ-ｚ]$/.test(ch.text)) {
    const isUpper = ch.text === ch.text.toUpperCase()
    const sign = isUpper ? CAPITAL_SIGN : LETTER_SIGN
    if (ch.cells[0].code === sign) return ch.cells
    return [codeToCell(sign), ...ch.cells]
  }
  return ch.cells
}

/** 單屏 → BLE 幀（payload 固定 8 方） */
export function frameForHwPage(page: BrailleCell[]): Uint8Array {
  return packFrame(cellsToBytes(padToHwWindow(page)))
}
