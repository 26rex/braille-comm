import { useState } from 'react'
import { View, Text, Button, ScrollView } from '@tarojs/components'
import BrailleCell from '../../components/BrailleCell'
import TabBar from '../../components/TabBar'
import { INITIAL_MAP, FINAL_MAP, TONE_MAP, PUNCT_MAP } from '../../dict/braille-dict'
import './index.scss'

/** 聲調名稱 */
const TONE_NAMES: Record<string, string> = {
  '1': '陰平',
  '2': '陽平',
  '3': '上聲',
  '4': '去聲',
  '0': '輕聲（不設符號）',
}

/** 標點名稱（只列中文符號） */
const PUNCT_NAMES: Record<string, string> = {
  '。': '句號',
  '，': '逗號',
  '、': '頓號',
  '；': '分號',
  '？': '問號',
  '！': '感嘆號',
  '：': '冒號',
}

/** 反查結果 */
interface LookupHit {
  type: '聲母' | '韻母' | '聲調' | '標點'
  label: string
}

/** 類型 → 樣式類名（避免中文類名在 wxss 的兼容風險） */
const CHIP_CLASS: Record<LookupHit['type'], string> = {
  '聲母': 'initial',
  '韻母': 'final',
  '聲調': 'tone',
  '標點': 'punct',
}

/** 數值 → 6 位點位陣列 */
function codeToDots(code: number): boolean[] {
  return Array.from({ length: 6 }, (_, i) => ((code >> i) & 1) === 1)
}

/** 在四張字典表裡反查某個 6 點組合 */
function reverseLookup(code: number): LookupHit[] {
  if (code === 0) return []
  const hits: LookupHit[] = []
  for (const [k, v] of Object.entries(INITIAL_MAP)) if (v === code) hits.push({ type: '聲母', label: k })
  for (const [k, v] of Object.entries(FINAL_MAP)) if (v === code) hits.push({ type: '韻母', label: k })
  for (const [k, v] of Object.entries(TONE_MAP)) {
    if (v === code && k !== '0') hits.push({ type: '聲調', label: TONE_NAMES[k] })
  }
  for (const [k, v] of Object.entries(PUNCT_MAP)) {
    if (v.length === 1 && v[0] === code && PUNCT_NAMES[k]) {
      hits.push({ type: '標點', label: PUNCT_NAMES[k] })
    }
  }
  return hits
}

/** 「你好」兩字的聲韻調分解（取自詞典，保證與編碼一致） */
const WORD_EXAMPLE: Array<{
  char: string
  pinyin: string
  parts: Array<{ kind: '聲母' | '韻母' | '聲調'; label: string; code: number }>
}> = [
  {
    char: '你',
    pinyin: 'nǐ',
    parts: [
      { kind: '聲母', label: 'n', code: INITIAL_MAP['n'] },
      { kind: '韻母', label: 'i', code: FINAL_MAP['i'] },
      { kind: '聲調', label: '上聲(3)', code: TONE_MAP['3'] },
    ],
  },
  {
    char: '好',
    pinyin: 'hǎo',
    parts: [
      { kind: '聲母', label: 'h', code: INITIAL_MAP['h'] },
      { kind: '韻母', label: 'ao', code: FINAL_MAP['ao'] },
      { kind: '聲調', label: '上聲(3)', code: TONE_MAP['3'] },
    ],
  },
]

/** 點位編號說明（左列 1/2/3，右列 4/5/6） */
const DOT_NUMBERS = [
  { n: 1, col: 1, row: 1 },
  { n: 4, col: 2, row: 1 },
  { n: 2, col: 1, row: 2 },
  { n: 5, col: 2, row: 2 },
  { n: 3, col: 1, row: 3 },
  { n: 6, col: 2, row: 3 },
]

/** 本作品的數據流步驟 */
const FLOW_STEPS = [
  { title: '語音輸入', desc: '健聽方說話，實時識別為文字' },
  { title: '文本清洗', desc: '過濾語氣詞、斷句、去重' },
  { title: '漢字轉拼音', desc: '拆解為聲母＋韻母＋聲調' },
  { title: '盲文編碼', desc: '逐個映射為六點位單元' },
  { title: 'BLE 傳輸', desc: '封包 [0xAA|長度|數據|校驗] 發送' },
  { title: '觸覺閱讀', desc: '硬件點陣凸起，指尖逐屏閱讀' },
]

/**
 * 盲文科普頁：從六點位原理到漢語盲文方案
 */
export default function IntroPage() {
  const [dots, setDots] = useState<boolean[]>([false, false, false, false, false, false])

  const code = dots.reduce((acc, d, i) => (d ? acc | (1 << i) : acc), 0)
  const hits = reverseLookup(code)

  const toggle = (i: number) => {
    setDots(prev => prev.map((d, idx) => (idx === i ? !d : d)))
  }

  const reset = () => setDots([false, false, false, false, false, false])

  return (
    <View className='intro-page'>
      {/* Hero：什麼是盲文 */}
      <View className='hero'>
        <Text className='hero-title'>認識盲文</Text>
        <Text className='hero-sub'>
          盲文（Braille）不是一種語言，而是一套「用指尖閱讀」的文字編碼。
          1824 年，15 歲的法國少年路易·布萊葉（Louis Braille）從軍隊夜間通信的凸點符號獲得靈感，
          發明了六點位盲文，沿用至今兩百年。
        </Text>
        <View className='hero-num-row'>
          <View className='hero-num'>
            <Text className='hero-num-val'>6</Text>
            <Text className='hero-num-label'>個點位</Text>
          </View>
          <View className='hero-num'>
            <Text className='hero-num-val'>63</Text>
            <Text className='hero-num-label'>種組合</Text>
          </View>
          <View className='hero-num'>
            <Text className='hero-num-val'>2⁶-1</Text>
            <Text className='hero-num-label'>數學原理</Text>
          </View>
        </View>
      </View>

      {/* 六點位原理 */}
      <View className='card'>
        <Text className='card-title'>六點位的座標系</Text>
        <Text className='card-text'>
          每個盲文單元（一方）由左右兩列、每列三個共 6 個點位組成，編號固定：
          左列自上而下是 1、2、3，右列是 4、5、6。凸起的點組合即代表不同意義——
          理論上可表示 2⁶−1 = 63 種符號，剩下的「全平」是空方，作字詞分隔。
        </Text>
        <View className='dot-number-grid'>
          {DOT_NUMBERS.map(d => (
            <View key={d.n} className='dot-number-cell' style={{ gridColumn: d.col, gridRow: d.row }}>
              <View className='dot-number-circle' />
              <Text className='dot-number-text'>{d.n}</Text>
            </View>
          ))}
        </View>
      </View>

      {/* 互動：點一點 */}
      <View className='card'>
        <Text className='card-title'>動手試：點一點，看它是什麼</Text>
        <Text className='card-text'>
          點擊下方圓點切換凸起／平覆，看看每個組合在漢語盲文方案裡代表什麼。
        </Text>
        <View className='play-grid'>
          {dots.map((d, i) => (
            <View
              key={i}
              className={`play-dot ${d ? 'play-dot--on' : ''}`}
              onClick={() => toggle(i)}
            >
              <View className={`play-circle ${d ? 'play-circle--on' : ''}`} />
              <Text className='play-index'>{i + 1}</Text>
            </View>
          ))}
        </View>

        <View className='code-readout'>
          <View className='code-row'>
            <Text className='code-label'>點位</Text>
            <Text className='code-val'>{dots.map(d => (d ? '●' : '○')).join(' ')}</Text>
          </View>
          <View className='code-row'>
            <Text className='code-label'>二進制</Text>
            <Text className='code-val mono'>{code.toString(2).padStart(6, '0')}</Text>
          </View>
          <View className='code-row'>
            <Text className='code-label'>字節(hex)</Text>
            <Text className='code-val mono'>0x{code.toString(16).padStart(2, '0')}</Text>
          </View>
        </View>

        <View className='hit-area'>
          {code === 0 ? (
            <Text className='hit-empty'>全平 = 空方，用於字詞之間的分隔</Text>
          ) : hits.length > 0 ? (
            <View className='hit-chips'>
              {hits.map((h, i) => (
                <View key={i} className={`chip chip--${CHIP_CLASS[h.type]}`}>
                  <Text className='chip-text'>{h.type} · {h.label}</Text>
                </View>
              ))}
            </View>
          ) : (
            <Text className='hit-empty'>這個組合在國家通用盲文中未被使用</Text>
          )}
        </View>

        <Button className='btn-reset' size='mini' onClick={reset}>重置</Button>
      </View>

      {/* 漢字 → 盲文 */}
      <View className='card'>
        <Text className='card-title'>一個漢字，怎麼變成盲文？</Text>
        <Text className='card-text'>
          漢語盲文以「拼音」為橋樑：每個字拆成聲母、韻母、聲調，各佔一方（零聲母字只需兩方）。
          下方以「你好」為例，每方下方標注它代表的成分：
        </Text>
        {WORD_EXAMPLE.map(w => (
          <View key={w.char} className='word-row'>
            <View className='word-char'>
              <Text className='word-char-text'>{w.char}</Text>
              <Text className='word-pinyin'>{w.pinyin}</Text>
            </View>
            <View className='word-cells'>
              {w.parts.map((p, i) => (
                <View key={i} className='word-cell'>
                  <BrailleCell dots={codeToDots(p.code)} size='md' />
                  <Text className={`word-part word-part--${p.kind}`}>{p.kind} {p.label}</Text>
                </View>
              ))}
            </View>
          </View>
        ))}
        <Text className='card-note'>
          聲調用單獨一方表示：陰平=1、陽平=2、上聲=3、去聲=2+3 兩點同時凸起，
          本系統採「全標調」模式以消除同音歧義。
        </Text>
      </View>

      {/* 國家通用盲文方案 */}
      <View className='card'>
        <Text className='card-title'>國家通用盲文方案</Text>
        <View className='fact-list'>
          <View className='fact-item'>
            <Text className='fact-dot' />
            <Text className='fact-text'>2018 年由教育部等部門發布，成為國家語言文字規範標準</Text>
          </View>
          <View className='fact-item'>
            <Text className='fact-dot' />
            <Text className='fact-text'>與 GB/T 15720-2008《中國盲文》的「現行盲文方案」點位一致</Text>
          </View>
          <View className='fact-item'>
            <Text className='fact-dot' />
            <Text className='fact-text'>核心改進：按需標調 → 默認標調（讀音準確、減少歧義）</Text>
          </View>
          <View className='fact-item'>
            <Text className='fact-dot' />
            <Text className='fact-text'>收錄聲母 21 個、韻母 35 個，本項目已全覆蓋 407 個音節</Text>
          </View>
        </View>
      </View>

      {/* 本作品的盲文之路 */}
      <View className='card'>
        <Text className='card-title'>本作品：從語音到指尖</Text>
        <View className='flow-list'>
          {FLOW_STEPS.map((s, i) => (
            <View key={i} className='flow-item'>
              <View className='flow-num'>
                <Text className='flow-num-text'>{i + 1}</Text>
              </View>
              <View className='flow-body'>
                <Text className='flow-title'>{s.title}</Text>
                <Text className='flow-desc'>{s.desc}</Text>
              </View>
            </View>
          ))}
        </View>
        <ScrollView scrollX className='flow-demo'>
          <Text className='flow-demo-text'>
            你好 → n ǐ h ǎo → [n][i][聲調3][h][ao][聲調3] → 6 方 → BLE 幀 0xAA…
          </Text>
        </ScrollView>
      </View>

      <TabBar current='intro' />
    </View>
  )
}
