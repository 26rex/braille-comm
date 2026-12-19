/**
 * 漢語盲文六點位編碼詞典
 *
 * 依據：《國家通用盲文方案》（教育部 2018 年發布），
 * 對照 GB/T 15720-2008《中國盲文》「現行盲文方案」部分
 * 來源：教育部官網方案全文 PDF、中國盲人協會官網
 *
 * 盲文點位編號（左列 1/2/3，右列 4/5/6）：
 *   1 ● 4
 *   2 ● 5
 *   3 ● 6
 *
 * 每個盲文單元以 6 位比特表示，bit0~bit5 依次對應點位 1~6，
 * 1 = 凸起，0 = 平覆。
 *
 * 標調規則：國家通用盲文一般按需標調；本系統採「全標調」模式，
 * 聲調符號：陰平(1) 陽平(2) 上聲(3) 去聲(2,3)，輕聲不設符號。
 */

function dots(...positions: number[]): number {
  let code = 0
  for (const p of positions) {
    code |= 1 << (p - 1)
  }
  return code
}

/**
 * 聲母表（國家通用盲文方案 §5）
 * 註：g/k/h 在 i、ü 前讀作 j/q/x，兩者點位相同
 */
export const INITIAL_MAP: Record<string, number> = {
  b: dots(1, 2),
  p: dots(1, 2, 3, 4),
  m: dots(1, 3, 4),
  f: dots(1, 2, 4),
  d: dots(1, 4, 5),
  t: dots(2, 3, 4, 5),
  n: dots(1, 3, 4, 5),
  l: dots(1, 2, 3),
  g: dots(1, 2, 4, 5),
  k: dots(1, 3),
  h: dots(1, 2, 5),
  j: dots(1, 2, 4, 5),
  q: dots(1, 3),
  x: dots(1, 2, 5),
  zh: dots(3, 4),
  ch: dots(1, 2, 3, 4, 5),
  sh: dots(1, 5, 6),
  r: dots(2, 4, 5),
  z: dots(1, 3, 5, 6),
  c: dots(1, 4),
  s: dots(2, 3, 4),
  // y / w：方案中歸入韻母自成音節的省寫處理，
  // 此處沿用通行對照作兜底
  y: dots(1, 2, 4, 6),
  w: dots(1, 2, 3, 4, 5, 6),
  // 零聲母：不產生聲母方
  '': 0,
}

/**
 * 韻母表（國家通用盲文方案 §6）
 * o / e 共用 26 點
 */
export const FINAL_MAP: Record<string, number> = {
  a: dots(3, 5),
  o: dots(2, 6),
  e: dots(2, 6),
  i: dots(2, 4),
  u: dots(1, 3, 6),
  ü: dots(3, 4, 6),
  er: dots(1, 2, 3, 5),
  ai: dots(2, 4, 6),
  ao: dots(2, 3, 5),
  ei: dots(2, 3, 4, 6),
  ou: dots(1, 2, 3, 5, 6),
  ia: dots(1, 2, 4, 6),
  iao: dots(3, 4, 5),
  ie: dots(1, 5),
  iu: dots(1, 2, 5, 6),      // iou
  ua: dots(1, 2, 3, 4, 5, 6),
  uai: dots(1, 3, 4, 5, 6),
  ui: dots(2, 4, 5, 6),      // uei
  uo: dots(1, 3, 5),
  üe: dots(2, 3, 4, 5, 6),
  an: dots(1, 2, 3, 6),
  ang: dots(2, 3, 6),
  en: dots(3, 5, 6),
  eng: dots(3, 4, 5, 6),
  ian: dots(1, 4, 6),
  iang: dots(1, 3, 4, 6),
  in: dots(1, 2, 6),
  ing: dots(1, 6),
  uan: dots(1, 2, 4, 5, 6),
  uang: dots(2, 3, 5, 6),
  un: dots(2, 5),            // uen
  ong: dots(2, 5, 6),
  ueng: dots(2, 5, 6),
  üan: dots(1, 2, 3, 4, 6),
  ün: dots(4, 5, 6),
  iong: dots(1, 4, 5, 6),
}

/**
 * 聲調符號（國家通用盲文方案 §7）
 * 陰平(1) 陽平(2) 上聲(3) 去聲(2,3)；輕聲不設符號
 */
export const TONE_MAP: Record<string, number> = {
  '1': dots(1),
  '2': dots(2),
  '3': dots(3),
  '4': dots(2, 3),
  '0': 0,
}

/**
 * 標點符號盲文（國家通用盲文方案 §10）
 * 部分標點佔兩方，故值為編碼數組
 */
export const PUNCT_MAP: Record<string, number[]> = {
  '。': [dots(5), dots(2, 3)],   // 句號
  '，': [dots(5)],               // 逗號
  ',': [dots(5)],
  '、': [dots(4)],               // 頓號
  '；': [dots(5, 6)],            // 分號
  ';': [dots(5, 6)],
  '？': [dots(5), dots(3)],      // 問號
  '?': [dots(5), dots(3)],
  '！': [dots(5, 6), dots(2)],   // 感嘆號
  '!': [dots(5, 6), dots(2)],
  '：': [dots(3, 6)],            // 冒號
  ':': [dots(3, 6)],
  '-': [dots(3, 6)],             // 連接號（GB/T 15720 §4.3，與冒號同碼）
  '－': [dots(3, 6)],
  '—': [dots(6), dots(3, 6)],    // 破折號（§4.3）
}

/** 空方（詞間間隔）：六點全平 */
export const SPACE_CODE = 0

/**
 * 數字與拉丁字母（GB/T 15720-2008《中國盲文》§4.4 數號及阿拉伯數字、§4.1 字母）
 *
 * - 數號：點位 3,4,5,6，置於阿拉伯數字串之前（行文中出現阿拉伯數字必加）
 * - 阿拉伯數字 1~9、0 依次借用拉丁字母 a~j 的點位
 */
export const NUMBER_SIGN = dots(3, 4, 5, 6)

/** 阿拉伯數字（半形字元鍵）→ 六點碼；不含數號，數字串開頭另加 NUMBER_SIGN */
export const DIGIT_MAP: Record<string, number> = {
  '1': dots(1),
  '2': dots(1, 2),
  '3': dots(1, 4),
  '4': dots(1, 4, 5),
  '5': dots(1, 5),
  '6': dots(1, 2, 4),
  '7': dots(1, 2, 4, 5),
  '8': dots(1, 2, 5),
  '9': dots(2, 4),
  '0': dots(2, 4, 5),
}

/**
 * 拉丁字母（§4.1）：大寫號 = 點位 6、小寫號 = 點位 5,6，寫在字母前。
 * 同類型字母連寫時只在第一個字母前加字母號；大小寫交替時各自加號。
 */
export const CAPITAL_SIGN = dots(6)
export const LETTER_SIGN = dots(5, 6)

/** 拉丁字母（小寫字元鍵）→ 六點碼（與英語盲文字母表一致） */
export const LETTER_MAP: Record<string, number> = {
  a: dots(1),
  b: dots(1, 2),
  c: dots(1, 4),
  d: dots(1, 4, 5),
  e: dots(1, 5),
  f: dots(1, 2, 4),
  g: dots(1, 2, 4, 5),
  h: dots(1, 2, 5),
  i: dots(2, 4),
  j: dots(2, 4, 5),
  k: dots(1, 3),
  l: dots(1, 2, 3),
  m: dots(1, 3, 4),
  n: dots(1, 3, 4, 5),
  o: dots(1, 3, 5),
  p: dots(1, 2, 3, 4),
  q: dots(1, 2, 3, 4, 5),
  r: dots(1, 2, 3, 5),
  s: dots(2, 3, 4),
  t: dots(2, 3, 4, 5),
  u: dots(1, 3, 6),
  v: dots(1, 2, 3, 6),
  w: dots(2, 4, 5, 6),
  x: dots(1, 3, 4, 6),
  y: dots(1, 3, 4, 5, 6),
  z: dots(1, 3, 5, 6),
}
