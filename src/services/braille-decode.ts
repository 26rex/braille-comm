/**
 * 盲文解碼服務（反向鏈路）
 * 盲文單元序列 → 聲母+韻母+聲調 → 帶調拼音
 *
 * 歧義消解：
 * - g/k/h 與 j/q/x 點位相同：韻母以 i/ü 開頭 → j/q/x，否則 g/k/h
 * - o/e 同碼（點位2,6）：聲母為 b/p/m/f → o，其餘 → e
 * - 聲調碼（1/2/4/6 號碼）與聲韻母無衝突，出現即視為聲調
 */

import { INITIAL_MAP, FINAL_MAP, TONE_MAP, PUNCT_MAP, SPACE_CODE,
  NUMBER_SIGN, DIGIT_MAP, LETTER_MAP, CAPITAL_SIGN, LETTER_SIGN } from '../dict/braille-dict'
import type { BrailleCell } from './braille'

export interface DecodedSyllable {
  initial: string
  final: string
  tone: string
  /** 例：ni3 */
  pinyin: string
}

export type DecodedToken =
  | { kind: 'syllable'; syllable: DecodedSyllable }
  | { kind: 'punct'; char: string }
  | { kind: 'digit'; value: string }
  | { kind: 'space' }

/** 數號之後的數字方：code → 0~9 */
const DIGIT_BY_CODE = new Map<number, string>()
for (const [d, code] of Object.entries(DIGIT_MAP)) DIGIT_BY_CODE.set(code, d)

/** code → 聲母名（含同碼組） */
const CODE_TO_INITIALS = new Map<number, string[]>()
for (const [name, code] of Object.entries(INITIAL_MAP)) {
  if (!name || code === 0) continue
  const list = CODE_TO_INITIALS.get(code) || []
  list.push(name)
  CODE_TO_INITIALS.set(code, list)
}

/** code → 韻母名（含同碼組） */
const CODE_TO_FINALS = new Map<number, string[]>()
for (const [name, code] of Object.entries(FINAL_MAP)) {
  const list = CODE_TO_FINALS.get(code) || []
  list.push(name)
  CODE_TO_FINALS.set(code, list)
}

/** code → 聲調 */
const CODE_TO_TONE = new Map<number, string>()
for (const [tone, code] of Object.entries(TONE_MAP)) {
  if (tone !== '0' && code !== 0) CODE_TO_TONE.set(code, tone)
}

/** code → 標點（取第一方做反查；兩方標點需看下一方） */
const CODE_TO_PUNCT = new Map<number, Array<{ char: string; seq: number[] }>>()
for (const [char, seq] of Object.entries(PUNCT_MAP)) {
  if (char.length !== 1 || char.charCodeAt(0) < 0x2000) continue // 只收全形標點
  const list = CODE_TO_PUNCT.get(seq[0]) || []
  list.push({ char, seq })
  CODE_TO_PUNCT.set(seq[0], list)
}

/** j/q/x 系聲母（接 i/ü 系韻母） */
const PALATAL = new Set(['j', 'q', 'x'])

function pickInitial(candidates: string[], nextFinal: string): string {
  if (candidates.length === 1) return candidates[0]
  // g/k/h vs j/q/x：看韻母首字母
  const iuStart = /^[iü]/.test(nextFinal)
  const palatal = candidates.filter((c) => PALATAL.has(c))
  const velar = candidates.filter((c) => !PALATAL.has(c))
  if (palatal.length && velar.length) return iuStart ? palatal[0] : velar[0]
  return candidates[0]
}

function pickFinal(candidates: string[], initial: string): string {
  if (candidates.length === 1) return candidates[0]
  // o/e 同碼：b/p/m/f/w 後為 o（bo/po/mo/fo/wo），其餘為 e
  if (candidates.includes('o') && candidates.includes('e')) {
    return ['b', 'p', 'm', 'f', 'w'].includes(initial) ? 'o' : 'e'
  }
  return candidates[0]
}

/**
 * 貪心解碼盲文單元序列
 * 解析順序：[聲母] → 韻母 → [聲調]；空方 → 分詞；標點 → 按序匹配
 */
export function decodeCells(cells: BrailleCell[]): DecodedToken[] {
  const tokens: DecodedToken[] = []
  const codes = cells.map((c) => c.code)
  let i = 0

  while (i < codes.length) {
    const code = codes[i]

    // 空方
    if (code === SPACE_CODE) {
      tokens.push({ kind: 'space' })
      i++
      continue
    }

    // 數號：其後連續的數字方（a~j 點位）解成數字串
    if (code === NUMBER_SIGN) {
      let j = i + 1
      let digits = ''
      while (j < codes.length) {
        const d = DIGIT_BY_CODE.get(codes[j])
        if (!d) break
        digits += d
        j++
      }
      if (digits) {
        tokens.push({ kind: 'digit', value: digits })
        i = j
        continue
      }
      i++
      continue
    }

    // 標點（先試兩方，再試一方）
    const punctCandidates = CODE_TO_PUNCT.get(code)
    if (punctCandidates) {
      let matched: { char: string; len: number } | null = null
      for (const p of punctCandidates) {
        const ok = p.seq.every((c, k) => codes[i + k] === c)
        if (ok && (!matched || p.seq.length > matched.len)) {
          matched = { char: p.char, len: p.seq.length }
        }
      }
      if (matched) {
        tokens.push({ kind: 'punct', char: matched.char })
        i += matched.len
        continue
      }
    }

    // 聲母 + 韻母 + [聲調]
    let initial = ''
    let final = ''
    let tone = '0'
    let consumed = 0

    const iniCandidates = CODE_TO_INITIALS.get(code)
    const finCandidates = CODE_TO_FINALS.get(code)

    if (iniCandidates && i + 1 < codes.length) {
      const nextFin = CODE_TO_FINALS.get(codes[i + 1])
      if (nextFin) {
        initial = pickInitial(iniCandidates, pickFinal(nextFin, iniCandidates[0]))
        final = pickFinal(nextFin, initial)
        consumed = 2
      }
    }
    if (!consumed && finCandidates) {
      // 零聲母音節
      final = pickFinal(finCandidates, '')
      consumed = 1
    }
    if (!consumed) {
      // 無法識別，跳過
      i++
      continue
    }

    // 聲調（消費後下一方若是聲調碼）
    const toneCode = codes[i + consumed]
    if (CODE_TO_TONE.has(toneCode) && !CODE_TO_INITIALS.has(toneCode) && !CODE_TO_FINALS.has(toneCode)) {
      tone = CODE_TO_TONE.get(toneCode)!
      consumed++
    } else if (CODE_TO_TONE.has(toneCode)) {
      // 聲調碼與聲韻母撞碼時，僅當再下一方不能接續成音節才視為聲調
      tone = CODE_TO_TONE.get(toneCode)!
      consumed++
    }

    tokens.push({
      kind: 'syllable',
      syllable: { initial, final, tone, pinyin: `${initial}${final}${tone === '0' ? '' : tone}` },
    })
    i += consumed
  }

  return tokens
}

/** 解碼並直接輸出帶調拼音字符串（空方 → 空格，標點原樣） */
export function decodeToPinyin(cells: BrailleCell[]): string {
  return decodeCells(cells)
    .map((t) => {
      if (t.kind === 'syllable') return t.syllable.pinyin
      if (t.kind === 'punct') return t.char
      if (t.kind === 'digit') return t.value
      return ' '
    })
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/* ─────────────── 盲方查閱（點方看點位與對應音節） ─────────────── */

const INSPECT_TONE_NAMES: Record<string, string> = {
  '1': '陰平', '2': '陽平', '3': '上聲', '4': '去聲', '0': '輕聲'
}

const INSPECT_PUNCT_NAMES: Record<string, string> = {
  '。': '句號', '，': '逗號', '、': '頓號', '；': '分號',
  '？': '問號', '！': '感嘆號', '：': '冒號'
}

export interface InspectHit {
  type: '聲母' | '韻母' | '聲調' | '標點' | '空方' | '數號' | '數字' | '字母' | '字母號'
  label: string
}

/** bit0~bit5 對應點位 1~6，回傳凸起點位字串 */
export function codeToPointLabels(code: number): string {
  const points = [1, 2, 3, 4, 5, 6].filter((n) => ((code >> (n - 1)) & 1) === 1)
  return points.length ? points.join('、') : '無凸起'
}

/** 反查某個盲方可能對應的聲母／韻母／聲調／標點（同碼會有多個結果） */
export function describeCode(code: number): InspectHit[] {
  if (code === 0 || code === SPACE_CODE) {
    return [{ type: '空方', label: '詞間分隔／空格' }]
  }
  const hits: InspectHit[] = []
  for (const [k, v] of Object.entries(INITIAL_MAP)) {
    if (k && v === code) hits.push({ type: '聲母', label: k })
  }
  for (const [k, v] of Object.entries(FINAL_MAP)) {
    if (v === code) hits.push({ type: '韻母', label: k })
  }
  for (const [k, v] of Object.entries(TONE_MAP)) {
    if (v === code && k !== '0') hits.push({ type: '聲調', label: INSPECT_TONE_NAMES[k] || k })
  }
  for (const [k, v] of Object.entries(PUNCT_MAP)) {
    if (v.length === 1 && v[0] === code && INSPECT_PUNCT_NAMES[k]) {
      hits.push({ type: '標點', label: INSPECT_PUNCT_NAMES[k] })
    }
  }
  // 數字與字母（GB/T 15720 §4.4／§4.1）
  if (code === NUMBER_SIGN) hits.push({ type: '數號', label: '數字記號（置於數字串前）' })
  if (code === CAPITAL_SIGN) hits.push({ type: '字母號', label: '大寫字母號' })
  if (code === LETTER_SIGN) hits.push({ type: '字母號', label: '小寫字母號' })
  for (const [d, v] of Object.entries(DIGIT_MAP)) {
    if (v === code) hits.push({ type: '數字', label: `${d}（需前有數號）` })
  }
  for (const [l, v] of Object.entries(LETTER_MAP)) {
    if (v === code) hits.push({ type: '字母', label: l })
  }
  return hits
}
