/**
 * 拼音轉換服務
 * 基於 pinyin-pro 完整詞庫，輸出盲文編碼所需的聲母 + 韻母 + 聲調
 */

import { pinyin } from 'pinyin-pro'

export interface PinyinEntry {
  initial: string
  final: string
  tone: string
}

/** 帶聲調字母 → 無聲調字母 + 聲調數字 */
const TONE_MAP: Record<string, [string, string]> = {
  ā: ['a', '1'], á: ['a', '2'], ǎ: ['a', '3'], à: ['a', '4'],
  ō: ['o', '1'], ó: ['o', '2'], ǒ: ['o', '3'], ò: ['o', '4'],
  ē: ['e', '1'], é: ['e', '2'], ě: ['e', '3'], è: ['e', '4'],
  ī: ['i', '1'], í: ['i', '2'], ǐ: ['i', '3'], ì: ['i', '4'],
  ū: ['u', '1'], ú: ['u', '2'], ǔ: ['u', '3'], ù: ['u', '4'],
  ǖ: ['ü', '1'], ǘ: ['ü', '2'], ǚ: ['ü', '3'], ǜ: ['ü', '4'],
  ń: ['n', '2'], ň: ['n', '3'], ǹ: ['n', '4'],
}

/** 解析單個帶調音節，拆成聲母 / 韻母 / 聲調 */
export function parseSyllable(syl: string): PinyinEntry | null {
  if (!syl) return null

  let base = ''
  let tone = '0'
  for (const ch of syl) {
    const mapped = TONE_MAP[ch]
    if (mapped) {
      base += mapped[0]
      tone = mapped[1]
    } else {
      base += ch
    }
  }

  // 拆分聲母（複合聲母優先）
  const twoCharInitials = ['zh', 'ch', 'sh']
  const oneCharInitials = ['b', 'p', 'm', 'f', 'd', 't', 'n', 'l',
    'g', 'k', 'h', 'j', 'q', 'x', 'r', 'z', 'c', 's', 'y', 'w']

  let initial = ''
  let final = base

  for (const ini of twoCharInitials) {
    if (base.startsWith(ini)) {
      initial = ini
      final = base.slice(2)
      break
    }
  }
  if (!initial) {
    for (const ini of oneCharInitials) {
      if (base.startsWith(ini)) {
        initial = ini
        final = base.slice(1)
        break
      }
    }
  }

  // ü 的省略寫法還原：ju/qu/xu/yu → jü/qü/xü/ü
  if (['j', 'q', 'x'].includes(initial) && final.startsWith('u')) {
    final = 'ü' + final.slice(1)
  }
  if (initial === 'y') {
    if (final === 'u') final = 'ü'
    else if (final.startsWith('u')) final = 'ü' + final.slice(1)
  }

  return { initial, final, tone }
}

/**
 * 將漢字文本轉換為拼音音節序列
 * 非漢字字符（標點、空格、數字）會被跳過
 */
export function textToPinyin(text: string): PinyinEntry[] {
  const result: PinyinEntry[] = []

  for (const char of text) {
    if (!/[\u4e00-\u9fa5]/.test(char)) continue

    const arr = pinyin(char, { type: 'array', toneType: 'symbol' })
    const syl = arr?.[0]
    if (!syl) continue

    const parsed = parseSyllable(syl)
    if (parsed) result.push(parsed)
  }

  return result
}

/**
 * 檢查文本中是否有無法轉換的字符
 */
export function findMissingChars(text: string): string[] {
  const missing: string[] = []
  for (const char of text) {
    if (!/[\u4e00-\u9fa5]/.test(char)) continue
    const arr = pinyin(char, { type: 'array', toneType: 'symbol' })
    if (!arr?.[0] && !missing.includes(char)) missing.push(char)
  }
  return missing
}
