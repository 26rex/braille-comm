/**
 * 盲文編碼服務
 * 將拼音聲母+韻母+聲調合成為 2-3 個六點位盲文單元
 * 符合 GB/T 15720 中國通用盲文方案
 */

import { INITIAL_MAP, FINAL_MAP, TONE_MAP, PUNCT_MAP, SPACE_CODE,
  NUMBER_SIGN, DIGIT_MAP, LETTER_MAP, CAPITAL_SIGN, LETTER_SIGN } from '../dict/braille-dict'
import { COMMON_WORDS, MAX_WORD_LEN } from '../dict/common-words'
import { parseSyllable } from './pinyin'
import { pinyin } from 'pinyin-pro'

export interface BrailleCell {
  /** 該盲文單元的 6 位二進制編碼 */
  code: number
  /** 點位凸起狀態數組，index 0~5 對應點位 1~6 */
  dots: boolean[]
}

/**
 * 將拼音拆分為聲母、韻母、聲調，合成盲文單元序列
 * @param initial 聲母（可為空字符串）
 * @param final 韻母
 * @param tone 聲調 '1'|'2'|'3'|'4'
 * @returns 盲文單元數組（1~3 個）
 */
export function encodeSyllable(initial: string, final: string, tone: string): BrailleCell[] {
  const cells: BrailleCell[] = []

  // 聲母（零聲母不產生聲母方，符合國家通用盲文省寫規則）
  if (initial && INITIAL_MAP[initial]) {
    cells.push(makeCell(INITIAL_MAP[initial]))
  }

  // 韻母
  if (final && FINAL_MAP[final] !== undefined) {
    cells.push(makeCell(FINAL_MAP[final]))
  }

  // 聲調（全標調模式：去聲/陰平等均按方案符號輸出；輕聲不設）
  const toneCode = TONE_MAP[tone]
  if (toneCode) {
    cells.push(makeCell(toneCode))
  }

  return cells
}

/**
 * 將整段文本（已逐字拆分為拼音）轉換為連續盲文單元序列
 * @param syllables 拼音音節數組
 */
export function encodeText(syllables: Array<{ initial: string; final: string; tone: string }>): BrailleCell[] {
  const result: BrailleCell[] = []
  for (const s of syllables) {
    result.push(...encodeSyllable(s.initial, s.final, s.tone))
  }
  return result
}

/** 單字（或單一標點）的盲方，供「一次一字」硬件顯示分組 */
export interface BrailleCharUnit {
  text: string
  cells: BrailleCell[]
}

/** 一個詞的盲方，供「一次一詞」硬件顯示分組 */
export interface BrailleWordUnit {
  text: string
  /** 詞內全部盲方（含標點、不含詞間空方） */
  cells: BrailleCell[]
  /** 逐字拆分（保留每字順序與對應盲方） */
  chars: BrailleCharUnit[]
  /** 是否為單一標點 */
  isPunct: boolean
}

/** 完整編碼結果：平面序列 + 詞／字分組（硬件步進顯示用） */
export interface BrailleDetail {
  cells: BrailleCell[]
  words: BrailleWordUnit[]
}

/**
 * 全文盲文編碼（分詞連寫 + 標點），並回傳詞／字分組
 *
 * 規則：
 * - 漢字 → 聲母 + 韻母 + 聲調（全標調）
 * - 標點 → PUNCT_MAP 對應單元（可佔兩方）
 * - 阿拉伯數字 → 數號（3,4,5,6）＋ 數字方（借用 a~j）；全形數字自動轉半形
 * - 拉丁字母 → 小寫號（5,6）／大寫號（6）＋ 字母方；同類連寫只加一次字母號
 * - 數字與漢字／字母相鄰時補空方，避免數字方被讀成聲母
 * - 詞與詞之間插入空方（分詞連寫規則），標點前後不加空方
 * - 優先使用 Intl.Segmenter 中文分詞；不支持時用常用詞表做最大匹配
 */
export function encodeFullDetail(text: string): BrailleDetail {
  const words = segmentWords(text)
  const result: BrailleCell[] = []
  const wordUnits: BrailleWordUnit[] = []
  let lastWasPunct = false

  for (const word of words) {
    const wordCells: BrailleCell[] = []
    const charUnits: BrailleCharUnit[] = []
    const isPunctWord = word.length === 1 && !!PUNCT_MAP[word]
    /** 詞內上一個有意義字符的類別，用於數字／字母邊界補空方與數字號 */
    let lastKind: 'none' | 'han' | 'digit' | 'latin' | 'punct' = 'none'
    /** 連續拉丁字母的大小寫（同類連寫只加一次字母號） */
    let latinCase: '' | 'lower' | 'upper' = ''

    /** 邊界空方：同時記進上一個字的分組，保持「逐字拼回詞」不變式 */
    const pushBoundarySpace = () => {
      wordCells.push(makeCell(SPACE_CODE))
      if (charUnits.length > 0) charUnits[charUnits.length - 1].cells.push(makeCell(SPACE_CODE))
    }

    for (const rawChar of word) {
      const ch = toHalfWidthAlnum(rawChar)

      if (PUNCT_MAP[ch]) {
        const punctCells = PUNCT_MAP[ch].map(makeCell)
        wordCells.push(...punctCells)
        charUnits.push({ text: rawChar, cells: punctCells })
        lastKind = 'punct'
        latinCase = ''
        continue
      }

      if (/^[0-9]$/.test(ch)) {
        if (lastKind === 'han' || lastKind === 'latin') pushBoundarySpace()
        const digitCells: BrailleCell[] = []
        if (lastKind !== 'digit') digitCells.push(makeCell(NUMBER_SIGN))
        digitCells.push(makeCell(DIGIT_MAP[ch]))
        wordCells.push(...digitCells)
        charUnits.push({ text: rawChar, cells: digitCells })
        lastKind = 'digit'
        latinCase = ''
        continue
      }

      if (/^[A-Za-z]$/.test(ch)) {
        if (lastKind === 'han' || lastKind === 'digit') pushBoundarySpace()
        const upper = ch === ch.toUpperCase()
        const letterCells: BrailleCell[] = []
        if (lastKind !== 'latin' || latinCase !== (upper ? 'upper' : 'lower')) {
          letterCells.push(makeCell(upper ? CAPITAL_SIGN : LETTER_SIGN))
        }
        letterCells.push(makeCell(LETTER_MAP[ch.toLowerCase()]))
        wordCells.push(...letterCells)
        charUnits.push({ text: rawChar, cells: letterCells })
        lastKind = 'latin'
        latinCase = upper ? 'upper' : 'lower'
        continue
      }

      if (!/[一-龥]/.test(ch)) {
        // 未支援的符號（emoji、'/' 等）略過；中斷數字串，令下一個數字重新加數號
        if (lastKind === 'digit') lastKind = 'none'
        latinCase = ''
        continue
      }

      if (lastKind === 'digit' || lastKind === 'latin') pushBoundarySpace()
      const arr = pinyin(ch, { type: 'array', toneType: 'symbol' })
      const syl = arr?.[0]
      if (!syl) continue
      const parsed = parseSyllable(syl)
      if (parsed) {
        const charCells = encodeSyllable(parsed.initial, parsed.final, parsed.tone)
        wordCells.push(...charCells)
        charUnits.push({ text: rawChar, cells: charCells })
        lastKind = 'han'
        latinCase = ''
      }
    }

    if (wordCells.length === 0) continue

    // 詞間空方：標點前後均不加空方
    if (result.length > 0 && !isPunctWord && !lastWasPunct && result[result.length - 1].code !== SPACE_CODE) {
      result.push(makeCell(SPACE_CODE))
    }
    result.push(...wordCells)
    wordUnits.push({ text: word, cells: wordCells, chars: charUnits, isPunct: isPunctWord })
    lastWasPunct = isPunctWord
  }

  return { cells: result, words: wordUnits }
}

/** 全形數字／字母 → 半形（０-９ Ａ-Ｚ ａ-ｚ）；其他字元原樣返回 */
function toHalfWidthAlnum(ch: string): string {
  if (ch.length !== 1) return ch
  const code = ch.charCodeAt(0)
  if (code >= 0xFF10 && code <= 0xFF19) return String.fromCharCode(code - 0xFF10 + 0x30) // ０-９
  if (code >= 0xFF21 && code <= 0xFF3A) return String.fromCharCode(code - 0xFF21 + 0x41) // Ａ-Ｚ
  if (code >= 0xFF41 && code <= 0xFF5A) return String.fromCharCode(code - 0xFF41 + 0x61) // ａ-ｚ
  return ch
}

/** 全文盲文編碼（只要平面序列時使用；行為與舊版一致） */
export function encodeFullText(text: string): BrailleCell[] {
  return encodeFullDetail(text).cells
}

/** 分詞：Intl.Segmenter 優先，失敗時用常用詞表最大匹配（真機無 Segmenter 時仍能按詞分組） */
function segmentWords(text: string): string[] {
  try {
    const Seg = (Intl as any).Segmenter
    if (!Seg) throw new Error('no segmenter')
    const seg = new Seg('zh', { granularity: 'word' }) as {
      segment(s: string): Iterable<{ segment: string; isWordLike: boolean }>
    }
    const words: string[] = []
    for (const item of seg.segment(text)) {
      const s = item.segment
      if (!s.trim()) continue
      words.push(s)
    }
    return words
  } catch {
    return segmentByDictionary(text)
  }
}

/** 離線後備分詞：正向最大匹配（詞表只覆蓋常用詞，其餘單字自成一段） */
export function segmentByDictionary(text: string): string[] {
  const chars = Array.from(text)
  const out: string[] = []
  let i = 0
  while (i < chars.length) {
    const ch = chars[i]
    if (/\s/.test(ch)) { i++; continue }
    if (!/[一-龥]/.test(ch)) {
      // 連續的數字／拉丁字母（含全形）合成一個詞，其餘非漢字（標點）各自成段
      if (/[0-9A-Za-z０-９Ａ-Ｚａ-ｚ]/.test(ch)) {
        let j = i + 1
        while (j < chars.length && /[0-9A-Za-z０-９Ａ-Ｚａ-ｚ]/.test(chars[j])) j++
        out.push(chars.slice(i, j).join(''))
        i = j
        continue
      }
      out.push(ch)
      i++
      continue
    }
    let matched = ''
    const maxLen = Math.min(MAX_WORD_LEN, chars.length - i)
    for (let len = maxLen; len >= 2; len--) {
      const candidate = chars.slice(i, i + len).join('')
      if (/^[一-龥]+$/.test(candidate) && COMMON_WORDS.has(candidate)) {
        matched = candidate
        break
      }
    }
    if (matched) {
      out.push(matched)
      i += Array.from(matched).length
    } else {
      out.push(ch)
      i++
    }
  }
  return out
}

function makeCell(code: number): BrailleCell {
  return {
    code,
    dots: [
      !!(code & 0b000001), // 點位 1
      !!(code & 0b000010), // 點位 2
      !!(code & 0b000100), // 點位 3
      !!(code & 0b001000), // 點位 4
      !!(code & 0b010000), // 點位 5
      !!(code & 0b100000), // 點位 6
    ]
  }
}

/**
 * 將盲文單元序列編碼為字節流（供 BLE 傳輸）
 * 每個單元 1 字節，低 6 位有效
 */
export function cellsToBytes(cells: BrailleCell[]): Uint8Array {
  const bytes = new Uint8Array(cells.length)
  cells.forEach((c, i) => {
    bytes[i] = c.code & 0x3f
  })
  return bytes
}
