import { useState } from 'react'
import { View, Text, ScrollView } from '@tarojs/components'
import BrailleCell from '../BrailleCell'
import { decodeCells } from '../../services/braille-decode'
import type { DecodedToken } from '../../services/braille-decode'
import { speakText } from '../../services/asr'
import { recordUsage } from '../../services/cloud'
import reverseDict from '../../dict/pinyin-reverse.json'
import './index.scss'

/** code → 6 位點位狀態 */
const codeToDots = (code: number): boolean[] =>
  [0, 1, 2, 3, 4, 5].map((i) => !!(code & (1 << i)))

/** 解碼結果 → 播報文字（對話內快速回覆取第一候選，完整選字在「工具」頁） */
function tokensToText(tokens: DecodedToken[]): string {
  return tokens
    .map((t) => {
      if (t.kind === 'space') return ' '
      if (t.kind === 'punct') return t.char
      if (t.kind === 'digit') return t.value
      const cands = (reverseDict as Record<string, string[]>)[t.syllable.pinyin] || []
      return cands[0] || t.syllable.pinyin
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
}

interface BrailleKeyboardProps {
  visible: boolean
  onClose: () => void
  /** 成功播報後回傳文字，讓通話頁顯示在「回」區 */
  onSpoken?: (text: string) => void
}

/**
 * 對話內六點鍵盤（底部抽屜）
 * 讓盲聾方不必離開溝通現場就能回一句話，修掉原本「輸入」頁造成的斷線。
 * 完整候選選字仍保留在「工具」頁的盲文輸入器。
 */
export default function BrailleKeyboard({ visible, onClose, onSpoken }: BrailleKeyboardProps) {
  const [dotState, setDotState] = useState<boolean[]>([false, false, false, false, false, false])
  const [cells, setCells] = useState<number[]>([])
  const [decoded, setDecoded] = useState('')
  const [notice, setNotice] = useState('')

  if (!visible) return null

  const draftCode = dotState.reduce((acc, on, i) => (on ? acc | (1 << i) : acc), 0)

  const toggleDot = (i: number) => {
    setDotState((prev) => prev.map((d, k) => (k === i ? !d : d)))
  }

  const confirmCell = () => {
    setCells((prev) => [...prev, draftCode])
    setDotState([false, false, false, false, false, false])
    setNotice(draftCode === 0 ? '已加入空方（詞間分隔）' : `已加入第 ${cells.length + 1} 方`)
  }

  const backspace = () => {
    setCells((prev) => prev.slice(0, -1))
    setNotice('已退回一方')
  }

  const clearAll = () => {
    setCells([])
    setDecoded('')
    setDotState([false, false, false, false, false, false])
    setNotice('已清空')
  }

  const speak = () => {
    if (cells.length === 0) {
      setNotice('請先確認至少一方盲文')
      return
    }
    const tokens = decodeCells(cells.map((code) => ({ code, dots: [] as boolean[] })))
    const text = tokensToText(tokens)
    if (!text) {
      setNotice('這組盲方沒有可播報的文字')
      return
    }
    setDecoded(text)
    setNotice('正在播報…')
    onSpoken?.(text)
    speakText(
      text,
      () => setNotice(`已播報：${text}`),
      (msg) => setNotice(`播報失敗：${msg}`)
    )
    recordUsage('braille_to_speech', { cellCount: cells.length })
  }

  const renderKey = (label: number, index: number) => (
    <View
      key={label}
      className={`dot-key ${dotState[index] ? 'dot-key--on' : ''}`}
      onClick={() => toggleDot(index)}
    >
      <Text className='dot-key-label'>{label}</Text>
    </View>
  )

  return (
    <View className='kb-mask' onClick={onClose}>
      <View className='kb-drawer' onClick={(e) => e.stopPropagation()}>
        <View className='kb-handle' />
        <View className='kb-head'>
          <Text className='kb-title'>六點鍵盤 · 回一句話</Text>
          <Text className='kb-close' onClick={onClose}>收起</Text>
        </View>

        <View className='kb-main'>
          <View className='dot-pad'>
            <View className='dot-row'>{renderKey(1, 0)}{renderKey(4, 3)}</View>
            <View className='dot-row'>{renderKey(2, 1)}{renderKey(5, 4)}</View>
            <View className='dot-row'>{renderKey(3, 2)}{renderKey(6, 5)}</View>
          </View>

          <View className='kb-side'>
            <Text className='kb-side-label'>當前一方</Text>
            <BrailleCell dots={codeToDots(draftCode)} size='lg' />
            <View className='kb-mini-actions'>
              <View className='kb-btn kb-btn--primary' onClick={confirmCell}>確認一方</View>
              <View className='kb-btn' onClick={backspace}>退格</View>
              <View className='kb-btn' onClick={clearAll}>清空</View>
            </View>
          </View>
        </View>

        <ScrollView scrollX className='kb-cells'>
          {cells.length === 0 ? (
            <Text className='kb-empty'>還沒有盲方，點左側點位後按「確認一方」</Text>
          ) : (
            cells.map((code, i) => (
              <BrailleCell key={i} dots={codeToDots(code)} size='sm' />
            ))
          )}
        </ScrollView>

        <View className='kb-readout'>
          <Text className='kb-readout-label'>播報文字</Text>
          <Text className='kb-readout-text'>{decoded || '（解碼後顯示）'}</Text>
        </View>

        <View className='kb-speak' onClick={speak}>
          <Text className='kb-speak-text'>解碼並語音播報</Text>
        </View>
        {!!notice && <Text className='kb-notice'>{notice}</Text>}
      </View>
    </View>
  )
}
