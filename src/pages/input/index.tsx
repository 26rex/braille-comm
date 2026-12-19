/**
 * 盲文輸入頁（反向鏈路）：6 點鍵盤組盲方 → 解碼拼音 → 候選漢字 → TTS 播報
 * 模擬盲聾人士在硬件盲文鍵盤上主動輸入、系統轉成語音講給健聽方聽
 */

import { useState, useCallback } from 'react'
import { View, Text } from '@tarojs/components'
import Taro from '@tarojs/taro'
// 共用元件的 import 順序須與其餘頁面一致（BrailleCell → TabBar）。
// 各頁 entry 的 CSS 模組順序若互相矛盾，mini-css-extract-plugin 會拋
// "Conflicting order"；兩支 scss 選擇器互不重疊，順序不影響外觀，但必須全域一致。
import BrailleCell from '../../components/BrailleCell'
import TabBar from '../../components/TabBar'
import { decodeCells } from '../../services/braille-decode'
import type { DecodedToken } from '../../services/braille-decode'
import { speakText } from '../../services/asr'
import { recordUsage } from '../../services/cloud'
import reverseDict from '../../dict/pinyin-reverse.json'
import './index.scss'

/** code → 6 位點位狀態 */
const codeToDots = (code: number): boolean[] =>
  [0, 1, 2, 3, 4, 5].map((i) => !!(code & (1 << i)))

/** 每個音節最多展示的候選字數 */
const MAX_CANDIDATES = 8

interface SlotState {
  tokens: DecodedToken[]
  /** 每個音節槽已選字符（空 = 未選，用第一候選） */
  picked: Array<string | null>
}

export default function InputPage() {
  const [dotState, setDotState] = useState<boolean[]>([false, false, false, false, false, false])
  const [draftCells, setDraftCells] = useState<number[]>([])
  const [committed, setCommitted] = useState<SlotState>({ tokens: [], picked: [] })
  const [log, setLog] = useState<string[]>([])

  const addLog = (msg: string) => setLog((prev) => [...prev.slice(-8), msg])

  const toggleDot = (i: number) => {
    setDotState((prev) => prev.map((d, k) => (k === i ? !d : d)))
  }

  /** 計算當前草稿方的編碼 */
  const draftCode = dotState.reduce((acc, on, i) => (on ? acc | (1 << i) : acc), 0)

  /** 確認一方：加入序列 */
  const confirmCell = () => {
    if (draftCode === 0) {
      addLog('空方（詞間分隔）')
    }
    setDraftCells((prev) => [...prev, draftCode])
    setDotState([false, false, false, false, false, false])
  }

  /** 撤銷最後一方 */
  const backspace = () => {
    setDraftCells((prev) => prev.slice(0, -1))
  }

  /** 語句轉字符：解碼 + 默認取第一候選 */
  const tokensToText = useCallback((state: SlotState): string => {
    return state.tokens
      .map((t, idx) => {
        if (t.kind === 'space') return ' '
        if (t.kind === 'punct') return t.char
        if (t.kind === 'digit') return t.value
        const key = t.syllable.pinyin
        const cands = (reverseDict as Record<string, string[]>)[key] || []
        const picked = state.picked[idx]
        return picked || cands[0] || key
      })
      .join('')
      .replace(/\s+/g, ' ')
  }, [])

  /** 依當前已提交盲方更新解碼槽 */
  const refreshDecode = useCallback((cells: number[]): SlotState => {
    const tokens = decodeCells(cells.map((code) => ({ code, dots: [] as boolean[] })))
    return { tokens, picked: tokens.map(() => null) }
  }, [])

  /** 結束一句：提交解碼 */
  const finishSentence = () => {
    if (draftCells.length === 0) return
    const cells = draftCells
    setDraftCells([])
    const state = refreshDecode(cells)
    setCommitted((prev) => {
      // 逐句追加：前一併合併（簡化：每次 finish 覆蓋展示，句子以空方分隔由用戶自行輸入）
      return state
    })
    addLog(`解碼：${tokensToText(state)}`)
  }

  /** 清空全部 */
  const clearAll = () => {
    setDraftCells([])
    setCommitted({ tokens: [], picked: [] })
    addLog('已清空')
  }

  /** 選字 */
  const pickCandidate = (tokenIdx: number, char: string) => {
    setCommitted((prev) => {
      const picked = [...prev.picked]
      picked[tokenIdx] = char
      return { ...prev, picked }
    })
  }

  /** 播報當前語句 */
  const speak = () => {
    const text = tokensToText(committed).trim()
    if (!text) {
      addLog('無可播報內容')
      return
    }
    speakText(
      text,
      () => addLog(`已播報: ${text}`),
      (msg) => addLog(`⚠ 播報失敗: ${msg}`)
    )
    recordUsage('braille_to_speech', { cellCount: text.length })
  }

  /** 語句候選區渲染 */
  const renderCandidates = () => {
    return committed.tokens.map((t, idx) => {
      if (t.kind === 'space') {
        return <Text key={idx} className='cand-space'> </Text>
      }
      if (t.kind === 'punct') {
        return <Text key={idx} className='cand-punct'>{t.char}</Text>
      }
      if (t.kind === 'digit') {
        return <Text key={idx} className='cand-punct'>{t.value}</Text>
      }
      const cands = (reverseDict as Record<string, string[]>)[t.syllable.pinyin] || []
      const shown = cands.slice(0, MAX_CANDIDATES)
      return (
        <View key={idx} className='cand-group'>
          <View className='cand-pinyin'>{t.syllable.pinyin}</View>
          <View className='cand-chars'>
            {shown.map((c) => (
              <Text
                key={c}
                className={`cand-char ${committed.picked[idx] === c ? 'cand-char--on' : ''}`}
                onClick={() => pickCandidate(idx, c)}
              >
                {c}
              </Text>
            ))}
            {!shown.length && <Text className='cand-none'>?</Text>}
          </View>
        </View>
      )
    })
  }

  const DOT_LABELS = [1, 2, 3, 4, 5, 6]

  return (
    <View className='input-page'>
      <View className='page-header'>
        <Text className='page-title'>盲文輸入 → 語音播報</Text>
        <Text className='page-sub'>點選六點組成盲方，完成後按「結束一句」解碼</Text>
      </View>

      {/* 六點鍵盤 */}
      <View className='kb-section'>
        <View className='dot-pad'>
          {DOT_LABELS.map((label, i) => (
            <View
              key={label}
              className={`dot-key dot-key--${label} ${dotState[i] ? 'dot-key--on' : ''}`}
              onClick={() => toggleDot(i)}
            >
              <Text className='dot-key-label'>{label}</Text>
            </View>
          ))}
        </View>

        <View className='kb-actions'>
          <View className='kb-btn' onClick={confirmCell}>確認一方</View>
          <View className='kb-btn kb-btn--warn' onClick={backspace}>退格</View>
          <View className='kb-btn kb-btn--primary' onClick={finishSentence}>結束一句</View>
        </View>

        {/* 草稿預覽 */}
        <View className='draft-preview'>
          <Text className='draft-title'>當前一方預覽</Text>
          <View className='draft-cell'>
            <BrailleCell dots={codeToDots(draftCode)} size='lg' />
          </View>
        </View>
      </View>

      {/* 已輸入盲方 */}
      {draftCells.length > 0 && (
        <View className='committed-section'>
          <Text className='section-title'>已輸入盲方（{draftCells.length} 方）</Text>
          <View className='committed-cells'>
            {draftCells.map((code, i) => (
              <View key={i} className='committed-cell'>
                <BrailleCell dots={codeToDots(code)} size='sm' />
              </View>
            ))}
          </View>
        </View>
      )}

      {/* 解碼結果 */}
      {committed.tokens.length > 0 && (
        <View className='result-section'>
          <Text className='section-title'>解碼候選（點字選擇）</Text>
          <View className='cand-flow'>{renderCandidates()}</View>

          <View className='final-text'>
            <Text className='final-label'>播報文本</Text>
            <Text className='final-content'>{tokensToText(committed)}</Text>
          </View>

          <View className='speak-actions'>
            <View className='kb-btn kb-btn--success' onClick={speak}>語音播報</View>
            <View className='kb-btn kb-btn--warn' onClick={clearAll}>清空</View>
          </View>
        </View>
      )}

      {/* 日誌 */}
      {log.length > 0 && (
        <View className='log-box'>
          {log.map((l, i) => (
            <Text key={i} className='log-line'>{l}</Text>
          ))}
        </View>
      )}

      <TabBar current='input' />
    </View>
  )
}
