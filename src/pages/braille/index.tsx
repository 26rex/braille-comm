import { useState, useCallback } from 'react'
import { View, Text, Button, Textarea, ScrollView } from '@tarojs/components'
import BrailleCell from '../../components/BrailleCell'
import TabBar from '../../components/TabBar'
import { cleanText } from '../../services/textClean'
import { findMissingChars } from '../../services/pinyin'
import { encodeFullText, cellsToBytes } from '../../services/braille'
import type { BrailleCell as BCell } from '../../services/braille'
import { packFrame } from '../../services/protocol'
import './index.scss'

/** 首屏示範文本：掛載即轉換一次，避免頁面看起來一片空白 */
const DEMO_TEXT = '你好'

interface ConvertResult {
  cleaned: string
  cells: BCell[]
  frames: string[]
  missing: string[]
}

/** 純函數：文本 → 清洗 → 拼音 → 盲文 → BLE 封包 */
function convertText(raw: string): ConvertResult {
  const cleaned = cleanText(raw)
  const missing = findMissingChars(cleaned)
  const cells = encodeFullText(cleaned)
  const frames = cells.length
    ? [
        Array.from(packFrame(cellsToBytes(cells)))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join(' '),
      ]
    : []
  return { cleaned, cells, frames, missing }
}

/**
 * 盲文演示頁：手動輸入文本 → 拼音 → 盲文點陣
 * 用於驗證核心編碼鏈路
 *
 * 初始 state 直接由 DEMO_TEXT 計算，首屏即顯示完整演示結果；
 * 若等使用者按按鈕才轉換，頁面下半部會是一片空白（曾因此被回報「空屏」）。
 */
export default function BraillePage() {
  const [inputText, setInputText] = useState(DEMO_TEXT)
  const [result, setResult] = useState<ConvertResult>(() => convertText(DEMO_TEXT))

  const convert = useCallback(() => {
    setResult(convertText(inputText))
  }, [inputText])

  const hasResult = result.cells.length > 0
  const showEmptyTip = !!result.cleaned && !hasResult

  return (
    <View className='braille-page'>
      <View className='input-section'>
        <Text className='section-title'>輸入漢字文本</Text>
        <Textarea
          className='input-area'
          value={inputText}
          onInput={(e) => setInputText(e.detail.value)}
          placeholder='輸入要轉換的漢字，如：你好'
          maxlength={50}
        />
        <Button className='btn-convert' onClick={convert}>轉換為盲文</Button>
        <Text className='input-hint'>下方已自動示範一次，可改文字再轉換</Text>
      </View>

      {result.missing.length > 0 && (
        <View className='warn-box'>
          <Text>詞典未收錄: {result.missing.join(' ')}</Text>
        </View>
      )}

      {hasResult && (
        <View className='result-section'>
          <Text className='section-title'>清洗後文本</Text>
          <View className='text-box'>{result.cleaned}</View>

          <Text className='section-title'>盲文點陣（{result.cells.length} 單元）</Text>
          <ScrollView scrollX className='braille-scroll'>
            <View className='braille-row'>
              {result.cells.map((c, i) => (
                <View key={i} className='cell-wrap'>
                  <BrailleCell dots={c.dots} size='md' />
                  <Text className='cell-code'>{c.code.toString(2).padStart(6, '0')}</Text>
                </View>
              ))}
            </View>
          </ScrollView>

          <Text className='section-title'>BLE 封包</Text>
          <View className='frame-box'>
            <Text className='frame-text'>{result.frames.join('\n')}</Text>
          </View>
        </View>
      )}

      {showEmptyTip && (
        <View className='empty-tip'>
          <Text>這段文字沒有可編碼的漢字，請換一段再試。</Text>
        </View>
      )}

      <TabBar current='braille' />
    </View>
  )
}
