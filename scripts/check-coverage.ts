import { textToPinyin } from '../src/services/pinyin'
import { FINAL_MAP, INITIAL_MAP } from '../src/dict/braille-dict'

const sample = '我們現在開始上課請問大家聽得清楚嗎今天天氣很好一起學習吧'
const syls = textToPinyin(sample)
const badInit = new Set<string>()
const badFinal = new Set<string>()
syls.forEach(s => {
  if (s.initial && INITIAL_MAP[s.initial] === undefined) badInit.add(s.initial)
  if (s.final && FINAL_MAP[s.final] === undefined) badFinal.add(s.final)
})
console.log('音節數:', syls.length)
console.log('未覆蓋聲母:', [...badInit])
console.log('未覆蓋韻母:', [...badFinal])
console.log('樣本:', syls.slice(0, 6).map(s => `${s.initial}+${s.final}(${s.tone})`).join(' '))
