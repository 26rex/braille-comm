/**
 * 生成拼音→漢字反向詞典
 * 掃描 CJK 常用字，用 pinyin-pro 拆聲韻調，輸出 JSON：
 *   { "ni3": ["你","尼","泥",...], ... }
 * 鍵格式與 braille-decode.ts 的 syllable.pinyin 一致（initial+final+tone，ü 保留）
 */
import { pinyin } from 'pinyin-pro'
import * as fs from 'fs'

const parseSyllableLocal = (syl: string) => {
  const TONES: Record<string, [string, string]> = {
    ā: ['a', '1'], á: ['a', '2'], ǎ: ['a', '3'], à: ['a', '4'],
    ō: ['o', '1'], ó: ['o', '2'], ǒ: ['o', '3'], ò: ['o', '4'],
    ē: ['e', '1'], é: ['e', '2'], ě: ['e', '3'], è: ['e', '4'],
    ī: ['i', '1'], í: ['i', '2'], ǐ: ['i', '3'], ì: ['i', '4'],
    ū: ['u', '1'], ú: ['u', '2'], ǔ: ['u', '3'], ù: ['u', '4'],
    ǖ: ['ü', '1'], ǘ: ['ü', '2'], ǚ: ['ü', '3'], ǜ: ['ü', '4'],
    ń: ['n', '2'], ň: ['n', '3'], ǹ: ['n', '4'],
  }
  let base = ''
  let tone = '0'
  for (const ch of syl) {
    const m = TONES[ch]
    if (m) { base += m[0]; tone = m[1] } else base += ch
  }
  const two = ['zh', 'ch', 'sh']
  let initial = ''
  let final = base
  for (const ini of two) if (base.startsWith(ini)) { initial = ini; final = base.slice(2); break }
  if (!initial) {
    for (const ini of ['b','p','m','f','d','t','n','l','g','k','h','j','q','x','r','z','c','s','y','w']) {
      if (base.startsWith(ini)) { initial = ini; final = base.slice(1); break }
    }
  }
  if (['j','q','x'].includes(initial) && final.startsWith('u')) final = 'ü' + final.slice(1)
  if (initial === 'y') {
    if (final === 'u') final = 'ü'
    else if (final.startsWith('u')) final = 'ü' + final.slice(1)
  }
  return { initial, final, tone }
}

const map: Record<string, string[]> = {}
/** 3500 常用字表（依常用度粗排），命中的排到候選最前 */
const FREQ = fs.readFileSync('/tmp/c3500.txt', 'utf-8').replace(/\s+/g, '')
const FREQ_SET = new Set(Array.from(FREQ))
const FREQ_RANK = new Map(Array.from(FREQ).map((c, i) => [c, i]))
let count = 0
for (let cp = 0x4e00; cp <= 0x9fa5; cp++) {
  const char = String.fromCodePoint(cp)
  const arr = pinyin(char, { type: 'array', toneType: 'symbol', multiple: true } as any)
  if (!arr || !arr.length) continue
  const parsed = parseSyllableLocal(arr[0])
  if (!parsed.final) continue
  const key = `${parsed.initial}${parsed.final}${parsed.tone === '0' ? '' : parsed.tone}`
  if (!map[key]) map[key] = []
  if (map[key].length >= 16) {
    // 已滿時，常用字可擠掉末位生僻字
    if (FREQ_SET.has(char)) map[key][map[key].length - 1] = char
    continue
  }
  map[key].push(char)
  count++
}
// 每個音節內按常用度排序
for (const key of Object.keys(map)) {
  map[key].sort((a, b) => (FREQ_RANK.get(a) ?? 9999) - (FREQ_RANK.get(b) ?? 9999))
}

const out = JSON.stringify(map)
fs.writeFileSync('src/dict/pinyin-reverse.json', out)
console.log(`字符數: ${count}, 音節鍵數: ${Object.keys(map).length}, 文件大小: ${Buffer.byteLength(out)} bytes`)
