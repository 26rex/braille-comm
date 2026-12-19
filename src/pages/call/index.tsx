import { useState, useRef, useCallback, useEffect } from 'react'
import { View, Text, ScrollView, Textarea } from '@tarojs/components'
import Taro, { useDidShow } from '@tarojs/taro'
import BrailleCell from '../../components/BrailleCell'
import BrailleKeyboard from '../../components/BrailleKeyboard'
import TabBar from '../../components/TabBar'
import GuideModal from '../../components/GuideModal'
import { isConnected } from '../../services/ble'
import {
  initRealtimeAsr,
  startRealtimeRecognition,
  stopRealtimeRecognition,
  startRecording,
  stopRecording,
  ensureRecordReady,
  openRecordSetting,
  micIssueFromMessage,
  startStreamingAsr,
  stopStreamingAsr,
  cancelAllRecording,
  isStreamingSupported,
  isPluginEnabled,
  transcribeAudio,
  removeCloudAudio,
  getAsrChannel,
  getAsrNotReadyReason,
  explainCloudError,
  probeAsr,
  speakText
} from '../../services/asr'
import type { MicIssue } from '../../services/asr'
import {
  startLiveAsr,
  stopLiveAsr,
  cancelLiveAsr,
  probeAsrSign,
  isLiveStreamSupported,
  isLiveStreamEnabled
} from '../../services/asrStream'
import { cleanText } from '../../services/textClean'
import { findMissingChars } from '../../services/pinyin'
import { recordUsage, saveHistoryCloud } from '../../services/cloud'
import { encodeFullDetail, encodeFullText, BrailleCell as BCell } from '../../services/braille'
import type { BrailleWordUnit } from '../../services/braille'
import { describeCode, codeToPointLabels } from '../../services/braille-decode'
import {
  buildHwSteps,
  startHwPlayback,
  stopHwPlayback,
  pauseHwPlayback,
  pushHwPage,
  getHwDisplayMode,
  setHwDisplayMode,
  getHwDwellMs,
  stepDwellMs,
  HW_MODE_LABEL,
  HwDisplayMode,
  HwStepInfo
} from '../../services/hwDisplay'
import './index.scss'

/** 硬件陣列視窗格數（DIY 點顯機 8 格） */
const WINDOW_SIZE = 8

/** 啟動錄音的等待上限：連線卡住時不要讓主鍵一直轉圈 */
const START_TIMEOUT_MS = 20000

/** 是否為微信開發者工具模擬器：錄音幀／PCM 在模擬器不可靠，需真機調試 */
function isDevtoolsSimulator(): boolean {
  try {
    return Taro.getEnv() === 'WEAPP' && (Taro.getSystemInfoSync() as any)?.platform === 'devtools'
  } catch (e) { return false }
}

/** 常用語預設值；可在「設定 → 常用語」自訂 */
const DEFAULT_QUICK_REPLIES = ['好', '不好', '謝謝', '請再說一次', '明白了', '需要幫助']

/** live = WebSocket 逐字流式；realtime = 插件；stream = 近實時分片；record = 整段錄音 */
type CallMode = 'live' | 'realtime' | 'stream' | 'record'

interface HistoryItem { time: string; text: string }

const EMPTY_DOTS = [false, false, false, false, false, false]

const formatElapsed = (sec: number) =>
  `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`

/**
 * 通話頁（雙軌對話）
 *
 * 版面單位是「一次對話來回」：01 聽 → 流向 → 02 讀 → 底部固定操作帶（回）。
 * 技術診斷、歷史、雲同步、BLE、反饋已全部搬到 pages/settings，本頁只做溝通。
 * ASR／BLE／TTS 的業務邏輯沿用原實作，未改動 services。
 */
/** 麥克風引導彈窗狀態（權限未開／裝置問題時顯示） */
interface MicGuideState {
  issue: MicIssue
  title: string
  lines: string[]
  primary: string
  secondary?: string
}

/** 瀏覽器麥克風權限的引導文案（依瀏覽器） */
function browserMicSteps(): string {
  try {
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
    if (/Edg\//.test(ua)) return 'Edge：網址列左邊的「鎖」圖示 → 網站權限 → 麥克風 → 允許'
    if (/Firefox\//.test(ua)) return 'Firefox：網址列左邊的「鎖」圖示 → 清除「已封鎖麥克風」'
    if (/Chrome\//.test(ua)) return 'Chrome：網址列左邊的圖示 → 網站設定 → 麥克風 → 允許'
    if (/Safari\//.test(ua)) return 'Safari：選單 Safari → 設定 → 網站 → 麥克風 → 允許'
  } catch (e) { /* ignore */ }
  return '在瀏覽器網址列的權限設定中允許麥克風'
}

export default function CallPage() {
  /**
   * live = WebSocket 逐字流式（優先）；失敗時自動降級 stream。
   * 關鍵：開發者工具模擬器的 WebSocket 逐字流式收不到麥克風（只會出「我。」），
   * 而本機麥克風橋接（mic-bridge）只服務 stream 模式 —— 所以模擬器強制走 stream。
   */
  const [mode, setMode] = useState<CallMode>(() => {
    if (isDevtoolsSimulator()) return isStreamingSupported() ? 'stream' : 'record'
    return isLiveStreamSupported() && isLiveStreamEnabled()
      ? 'live'
      : isStreamingSupported() ? 'stream' : 'record'
  })
  const [recording, setRecording] = useState(false)
  /** 啟動中：按下主鍵 → 錄音 onStart（逐字流式要先簽名＋連 WebSocket，可能數秒） */
  const [starting, setStarting] = useState(false)
  /** 收尾中：按下停止 → 定稿／識別完成 */
  const [stopping, setStopping] = useState(false)
  const [recognizing, setRecognizing] = useState(false)
  /** 已確認的識別結果，一段一行 */
  const [paragraphs, setParagraphs] = useState<string[]>([])
  /** 未確認的中間結果（灰色） */
  const [interim, setInterim] = useState('')
  const [allCells, setAllCells] = useState<BCell[]>([])
  const [windowCells, setWindowCells] = useState<BCell[]>([])
  const [screenNo, setScreenNo] = useState(1)
  const [deviceConnected, setDeviceConnected] = useState(false)
  const [showGuide, setShowGuide] = useState(false)
  const [lastReply, setLastReply] = useState('')
  const [cloudStatus, setCloudStatus] = useState<'idle' | 'checking' | 'ok' | 'fail'>('idle')
  const [probeDetail, setProbeDetail] = useState('')
  /** 近實時開關由設定頁寫入 storage，本頁讀取 */
  const [streamingEnabled, setStreamingEnabled] = useState(true)
  const [reduceMotion, setReduceMotion] = useState(false)
  const [showKeyboard, setShowKeyboard] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  /** 點陣輪播暫停（手動翻屏時自動暫停） */
  const [paused, setPaused] = useState(false)
  /** 目前點選查閱的盲方索引 */
  const [inspectIndex, setInspectIndex] = useState<number | null>(null)
  /** 放大閱讀模式 */
  const [zoomOpen, setZoomOpen] = useState(false)
  /** 麥克風權限／裝置引導彈窗（未開權限時提示並帶領開啟） */
  const [micGuide, setMicGuide] = useState<MicGuideState | null>(null)
  /**
   * 說話中的草稿盲方：由灰色即時文字同步編碼而來。
   * 只畫在讀區供預覽，不進 paragraphs、不發 BLE——中間結果會被改寫，
   * 過早推到點顯機會讓觸覺畫面一直抖動、誤導盲聾方。
   */
  const [draftCells, setDraftCells] = useState<BCell[]>([])
  /** 自訂常用語 */
  const [quickReplies, setQuickReplies] = useState<string[]>(DEFAULT_QUICK_REPLIES)
  /** 逐字流式開關（設定頁寫入） */
  const [liveEnabled, setLiveEnabled] = useState(true)
  /** 輸入方式：語音或鍵盤打字（兩者共用同一條「文字 → 盲文 → 點顯機」鏈路） */
  const [inputMode, setInputMode] = useState<'voice' | 'text'>('voice')
  const [textDraft, setTextDraft] = useState('')
  const [textFocused, setTextFocused] = useState(false)
  /** 正在修改的識別段落索引（null = 沒有編輯中）；修改錯字用 */
  const [editingIndex, setEditingIndex] = useState<number | null>(null)
  const [editDraft, setEditDraft] = useState('')
  /** 硬件顯示模式：整段／一次一字／一次一詞（預設一次一詞） */
  const [hwMode, setHwMode] = useState<HwDisplayMode>(() => getHwDisplayMode())
  /** 硬件播放進度（播放中才有值） */
  const [hwInfo, setHwInfo] = useState<HwStepInfo | null>(null)
  /** 硬件目前這一步的 8 格內容（螢幕同步顯示用；null = 顯示一般輪播視窗） */
  const [hwPageCells, setHwPageCells] = useState<BCell[] | null>(null)
  const [hwDwell, setHwDwell] = useState<number>(() => getHwDwellMs())

  const logRef = useRef('')
  const hwModeRef = useRef<HwDisplayMode>(hwMode)
  /** 最近一次編碼結果（切換硬件模式時可立即重播） */
  const lastEncodeRef = useRef<{ cells: BCell[]; words: BrailleWordUnit[] } | null>(null)
  const pausedRef = useRef(false)
  const scrollTimerRef = useRef<any>(null)
  const tickRef = useRef<any>(null)
  /** 啟動逾時計時器 */
  const startTimerRef = useRef<any>(null)
  const sessionRef = useRef(false)
  /** 本次掛載已降級過：不再反覆嘗試連線，避免每按一次都先失敗一輪 */
  const liveFailedRef = useRef(false)
  /** 主鍵 onClick 的最新版本（引導彈窗按「重試」時用） */
  const toggleRecordRef = useRef<() => void>(() => {})
  const micGuideRetryRef = useRef<(() => void) | null>(null)

  const streamingReady = isStreamingSupported() && cloudStatus !== 'fail'
  const totalScreens = Math.max(Math.ceil(allCells.length / WINDOW_SIZE), 1)

  /** 日誌同步寫入 storage，設定頁才讀得到 */
  const addLog = useCallback((msg: string) => {
    const next = `[${new Date().toLocaleTimeString()}] ${msg}\n${logRef.current}`.slice(0, 2000)
    logRef.current = next
    try { Taro.setStorageSync('callLog', next) } catch (e) { /* ignore */ }
  }, [])

  /**
   * 進入「啟動中」：按下瞬間就給視覺回饋，並擋住連點。
   * 逐字流式在 onStart 之前還要打 /asr-sign、連 WebSocket，體感最容易卡在這一段。
   */
  const beginStarting = useCallback(() => {
    setStarting(true)
    if (startTimerRef.current) clearTimeout(startTimerRef.current)
    startTimerRef.current = setTimeout(() => {
      startTimerRef.current = null
      setStarting(false)
      addLog('⚠ 語音服務啟動逾時，請檢查網絡後重試')
      Taro.showToast({ title: '啟動逾時，請重試', icon: 'none' })
    }, START_TIMEOUT_MS)
  }, [addLog])

  const finishStarting = useCallback(() => {
    if (startTimerRef.current) {
      clearTimeout(startTimerRef.current)
      startTimerRef.current = null
    }
    setStarting(false)
  }, [])

  /** 服務未連通：白話提示，技術排查導向設定頁 */
  const showNotReady = useCallback((detail: string) => {
    void detail
    Taro.showModal({
      title: '語音辨識暫時不可用',
      content: '暫時無法連接語音辨識服務，請檢查網絡後重試。若持續發生，可到「設定」查看服務狀態。',
      confirmText: '打開設定',
      cancelText: '稍後',
      success: (r: any) => {
        if (r.confirm) Taro.navigateTo({ url: '/pages/settings/index' })
      }
    })
  }, [])

  /** 低成本探測：GET /asr 健康檢查或 wx.cloud 探針 */
  const recheckCloud = useCallback(async (silent = true) => {
    setCloudStatus('checking')
    const res = await probeAsr()
    setCloudStatus(res.ok ? 'ok' : 'fail')
    setProbeDetail(res.detail)
    addLog(res.ok ? `雲函數通道檢測通過：${res.detail}` : `雲函數通道未連通：${res.detail}`)
    if (!silent && !res.ok) showNotReady(res.detail)
    return res
  }, [addLog, showNotReady])

  useDidShow(() => {
    setDeviceConnected(isConnected())
    const seen = Taro.getStorageSync('guideShown')
    if (!seen) setShowGuide(true)
    const se = Taro.getStorageSync('streamingEnabled') !== false
    const le = isLiveStreamEnabled()
    setStreamingEnabled(se)
    setLiveEnabled(le)
    setReduceMotion(!!Taro.getStorageSync('reduceMotion'))
    const saved = Taro.getStorageSync('quickReplies')
    setQuickReplies(Array.isArray(saved) && saved.length ? saved : DEFAULT_QUICK_REPLIES)
    const savedHwMode = getHwDisplayMode()
    hwModeRef.current = savedHwMode
    setHwMode(savedHwMode)
    setHwDwell(getHwDwellMs())
    setMode((prev) => {
      if (prev === 'realtime') return prev
      // 模擬器 WebSocket 逐字流式收不到聲，強制走 stream（本機橋接）, 唔好打回 live
      if (isDevtoolsSimulator()) return se && streamingReady ? 'stream' : 'record'
      if (le && !liveFailedRef.current && isLiveStreamSupported()) return 'live'
      return se && streamingReady ? 'stream' : 'record'
    })
  })

  /**
   * 開發者工具熱重載會保留舊 state（mode 可能仍是 live）→ 這裡即時糾正為 stream。
   * 逐字流式 WebSocket 在模擬器收不到麥克風（只出「我。」），必須走 bridge 所在的 stream。
   */
  useEffect(() => {
    if (isDevtoolsSimulator() && mode === 'live') {
      setMode('stream')
      addLog('ℹ️ 開發者工具模擬器：已切換近實時識別（使用本機麥克風橋接）')
    }
  }, [mode, addLog])

  /**
   * 掛載時探測 /asr-sign：只記錄原因給設定頁看，不改 mode。
   * 真正的連線失敗由 startLiveAsr 的 onFallback 即時降級，避免多一層狀態競爭。
   */
  useEffect(() => {
    void recheckCloud(true)
    if (!isLiveStreamEnabled() || !isLiveStreamSupported()) return
    void probeAsrSign().then((r) => {
      try { Taro.setStorageSync('liveSignDetail', r.detail) } catch (e) { /* ignore */ }
      addLog(r.ok ? `逐字流式簽名服務可達：${r.detail}` : `逐字流式未就緒：${r.detail}`)
    })
  }, [recheckCloud, addLog])

  /** 錄音計時（狀態帶右側） */
  useEffect(() => {
    if (tickRef.current) clearInterval(tickRef.current)
    if (recording) {
      setElapsed(0)
      tickRef.current = setInterval(() => setElapsed((v) => v + 1), 1000)
    }
    return () => { if (tickRef.current) clearInterval(tickRef.current) }
  }, [recording])

  /** 開始一輪硬件播放：依模式把盲方分批送 8 格點顯機，並同步螢幕視窗 */
  const startHwFor = useCallback((cells: BCell[], words: BrailleWordUnit[] | undefined, mode: HwDisplayMode) => {
    const steps = buildHwSteps(words, cells, mode)
    if (steps.length === 0) {
      setHwInfo(null)
      setHwPageCells(null)
      return
    }
    const dwell = stepDwellMs(mode)
    startHwPlayback({
      mode,
      steps,
      onStep: (info) => {
        setHwInfo(info)
        setHwPageCells(info.page)
        setInspectIndex(null)
      },
      onDone: () => {
        // 最後一步留在點顯機上，螢幕也停在同一頁；只收起「播放中」標記
        setHwInfo(null)
      },
      onLog: (msg) => addLog(`硬件顯示：${msg}`)
    })
    addLog(`硬件顯示 ${HW_MODE_LABEL[mode]}：${steps.length} 步，每步 ${(dwell / 1000).toFixed(1)} 秒`)
  }, [addLog])

  /** 單元序列 → 視窗顯示 + 硬件分批播放 */
  const displayAndSend = useCallback((cells: BCell[], label: string, words?: BrailleWordUnit[]) => {
    // 新內容進來先停掉上一輪播放，避免舊步驟覆蓋新內容
    stopHwPlayback()
    setHwInfo(null)
    setHwPageCells(null)
    lastEncodeRef.current = { cells, words: words || [] }

    setAllCells(cells)
    setWindowCells(cells.slice(0, WINDOW_SIZE))
    setScreenNo(1)
    setInspectIndex(null)
    pausedRef.current = false
    setPaused(false)

    if (scrollTimerRef.current) clearInterval(scrollTimerRef.current)
    scrollTimerRef.current = null

    const screens = Math.ceil(cells.length / WINDOW_SIZE)
    const mode = hwModeRef.current

    // 整段模式：螢幕按 3 秒自動換屏（一次一字／一次一詞由硬件播放器帶動同步）
    if (mode === 'all' && screens > 1) {
      let offset = 0
      scrollTimerRef.current = setInterval(() => {
        if (pausedRef.current) return
        offset += WINDOW_SIZE
        if (offset >= cells.length) {
          clearInterval(scrollTimerRef.current)
          scrollTimerRef.current = null
          return
        }
        setWindowCells(cells.slice(offset, offset + WINDOW_SIZE))
        setScreenNo(Math.floor(offset / WINDOW_SIZE) + 1)
        setInspectIndex(null)
      }, 3000)
    }

    startHwFor(cells, words, mode)
    addLog(`${label}: ${cells.length} 單元，分 ${screens} 屏顯示`)
  }, [addLog, startHwFor])

  /** 切換硬件顯示模式：寫入 storage，並用新模式立即重播目前內容 */
  const changeHwMode = useCallback((m: HwDisplayMode) => {
    if (m === hwModeRef.current) return
    hwModeRef.current = m
    setHwMode(m)
    setHwDisplayMode(m)
    addLog(`硬件顯示模式：${HW_MODE_LABEL[m]}`)
    const last = lastEncodeRef.current
    if (!last || last.cells.length === 0) return
    stopHwPlayback()
    if (scrollTimerRef.current) { clearInterval(scrollTimerRef.current); scrollTimerRef.current = null }
    pausedRef.current = false
    setPaused(false)
    setHwInfo(null)
    setHwPageCells(null)
    setInspectIndex(null)
    setWindowCells(last.cells.slice(0, WINDOW_SIZE))
    setScreenNo(1)
    startHwFor(last.cells, last.words, m)
  }, [addLog, startHwFor])

  /** 重播目前內容（同一模式再送一次給點顯機） */
  const replayHw = useCallback(() => {
    const last = lastEncodeRef.current
    if (!last || last.cells.length === 0) return
    stopHwPlayback()
    setHwInfo(null)
    setHwPageCells(null)
    setInspectIndex(null)
    pausedRef.current = false
    setPaused(false)
    setWindowCells(last.cells.slice(0, WINDOW_SIZE))
    setScreenNo(1)
    startHwFor(last.cells, last.words, hwModeRef.current)
  }, [startHwFor])

  /** 手動翻屏：翻頁即暫停輪播，讓使用者用自己的速度讀；整段模式同步把該屏寫到點顯機 */
  const goScreen = useCallback((delta: number) => {
    if (allCells.length === 0) return
    const max = Math.max(Math.ceil(allCells.length / WINDOW_SIZE), 1)
    const next = Math.min(Math.max(screenNo + delta, 1), max)
    pausedRef.current = true
    setPaused(true)
    stopHwPlayback()
    setHwInfo(null)
    setHwPageCells(null)
    setScreenNo(next)
    setInspectIndex(null)
    const page = allCells.slice((next - 1) * WINDOW_SIZE, next * WINDOW_SIZE)
    setWindowCells(page)
    if (hwModeRef.current === 'all') {
      void pushHwPage(page).then((ok) => {
        if (!ok) addLog('點顯機未連接：手動翻屏只更新螢幕')
      })
    }
  }, [allCells, screenNo, addLog])

  const togglePause = useCallback(() => {
    pausedRef.current = !pausedRef.current
    setPaused(pausedRef.current)
    pauseHwPlayback(pausedRef.current)
  }, [])

  /** 重聽最近一段：確認 ASR 有沒有聽錯 */
  const replayLast = useCallback(() => {
    const last = paragraphs[paragraphs.length - 1]
    if (!last) return
    speakText(
      last,
      () => addLog(`已重聽：${last}`),
      (msg) => addLog(`⚠ 重聽失敗：${msg}`)
    )
  }, [paragraphs, addLog])

  /** 複製全部轉寫文字 */
  const copyTranscript = useCallback(() => {
    if (paragraphs.length === 0) return
    Taro.setClipboardData({
      data: paragraphs.join('\n'),
      success: () => Taro.showToast({ title: '已複製轉寫文字', icon: 'none' })
    })
  }, [paragraphs])

  /** 處理一段文本（語音識別或鍵盤打字）：清洗 → 拼音 → 盲文編碼 → 視窗 + 硬件分批播放 */
  const processText = useCallback((raw: string, isFinal: boolean, source: 'voice' | 'text' = 'voice') => {
    const text = (raw || '').trim()
    if (!text) return

    if (!isFinal) {
      setInterim(text)
      // 邊說邊把即時文字也編成盲方，讀區跟著長（草稿態，不定稿、不發 BLE）
      const preview = cleanText(text) || text
      if (preview.trim()) {
        try {
          setDraftCells(encodeFullText(preview))
        } catch (e) {
          setDraftCells([])
        }
      } else {
        setDraftCells([])
      }
      return
    }

    setDraftCells([])
    setInterim('')
    const cleaned = cleanText(text) || text
    addLog(source === 'text' ? `鍵盤輸入: ${text}` : `原始識別: ${text}`)
    if (cleaned !== text) addLog(`清洗後: ${cleaned}`)

    setParagraphs(prev => [...prev, cleaned])

    const detail = encodeFullDetail(cleaned)
    const cells = detail.cells
    if (cells.length === 0) {
      const missing = findMissingChars(cleaned)
      addLog(`⚠ 無可編碼內容${missing.length ? ': ' + missing.join(' ') : ''}，跳過`)
      return
    }
    const missing = findMissingChars(cleaned)
    if (missing.length > 0) addLog(`⚠ 未收錄字: ${missing.join(' ')}`)

    displayAndSend(cells, source === 'text' ? '文字' : '編碼', detail.words)
    recordUsage(source === 'text' ? 'text_to_braille' : 'asr_to_braille', { cellCount: cells.length })
  }, [addLog, displayAndSend])

  /** 顯式啟用插件的編譯版本才會碰 requirePlugin */
  useEffect(() => {
    if (!isPluginEnabled()) return
    const ok = initRealtimeAsr(
      (text, isFinal) => processText(text, isFinal),
      (msg) => addLog(`⚠ ${msg}`)
    )
    if (!ok) {
      addLog('同聲傳譯插件初始化失敗 → 改用雲函數識別')
      setMode(isStreamingSupported() ? 'stream' : 'record')
      return
    }
    setMode('realtime')
    addLog('已接入同聲傳譯實時識別（插件模式）')
    // 只在掛載時初始化一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** 錄音 → HTTP 網關 / wx.cloud 雲函數 asr → 併入段落 */
  const recognizeFile = useCallback(async (filePath: string) => {
    setRecognizing(true)
    addLog('錄音 → 雲函數 asr 識別中…')
    try {
      const { text, fileID } = await transcribeAudio(filePath)
      if (fileID) removeCloudAudio(fileID)
      if (!text) {
        addLog('⚠ 未識別到語音內容')
        return
      }
      processText(text, true)
    } catch (e: any) {
      const msg = e?.message || String(e)
      addLog(`⚠ 識別失敗: ${msg}`)
      const hint = explainCloudError(e)
      if (hint) {
        addLog(`💡 ${hint.replace(/\n/g, ' ')}`)
        Taro.showModal({
          title: /User is unopened|unopened/i.test(msg) ? '語音辨識服務尚未開通' : '語音辨識服務未就緒',
          content: hint,
          showCancel: false,
          confirmText: '知道了'
        })
      }
    } finally {
      setRecognizing(false)
    }
  }, [addLog, processText])

  /** 顯示麥克風引導彈窗；retry 預設會重新按一次主鍵（重跑權限檢查→開始錄音） */
  const showMicGuide = (issue: MicIssue, retry?: () => void) => {
    const isWeb = Taro.getEnv() === 'WEB'
    micGuideRetryRef.current = retry || (() => { setTimeout(() => { toggleRecordRef.current() }, 60) })
    let g: MicGuideState
    switch (issue) {
      case 'scope-denied':
        g = isWeb
          ? { issue, title: '瀏覽器封鎖了麥克風', lines: ['麥克風權限被瀏覽器擋住了。', browserMicSteps(), '改好之後按「重試」就會重新開始。'], primary: '重試', secondary: '關閉' }
          : { issue, title: '麥克風權限未開啟', lines: ['語音輸入需要使用麥克風。', '按「去設定」→ 打開「麥克風」開關 → 返回後會自動開始錄音。'], primary: '去設定', secondary: '關閉' }
        break
      case 'privacy-denied':
        g = { issue, title: '需要同意私隱保護指引', lines: ['語音輸入需要你同意小程序的《用戶私隱保護指引》（麥克風用途）。', '按「再試一次」會再彈出授權視窗，選「同意」即可。'], primary: '再試一次', secondary: '關閉' }
        break
      case 'system-denied':
        g = { issue, title: '系統未允許使用麥克風', lines: ['請到手機的系統設定開啟權限：', 'iPhone：設定 → 微信 → 麥克風 → 開啟', 'Android：設定 → 應用程式 → 微信 → 權限 → 麥克風 → 允許', '開好後按「重試」。'], primary: '重試', secondary: '關閉' }
        break
      case 'no-device':
        g = { issue, title: '找不到麥克風', lines: ['沒有偵測到麥克風裝置。', '接上麥克風或檢查藍牙耳機連線後，按「重試」。'], primary: '重試', secondary: '關閉' }
        break
      case 'busy':
        g = { issue, title: '麥克風被佔用了', lines: ['有其他程式正在使用麥克風（通話、會議軟件…）。', '把它關掉之後按「重試」。'], primary: '重試', secondary: '關閉' }
        break
      case 'insecure':
        g = { issue, title: '需要用 https 或 localhost 開啟', lines: ['瀏覽器只會在 https:// 或 http://localhost 允許使用麥克風。', '請用 http://localhost:10086 開啟（npm run serve:h5），或部署到 https 後再試。'], primary: '知道了', secondary: '用鍵盤打字' }
        break
      case 'bridge-off':
        g = { issue, title: '開發者工具要用電腦麥克風', lines: ['模擬器不會自己收音，要先開本機麥克風橋接：', '1）在專案資料夾的終端機執行：npm run mic-bridge', '2）按「重試」，就會用這台電腦的麥克風。', '（不想用語音，可以先按「用鍵盤打字」）'], primary: '重試', secondary: '用鍵盤打字' }
        break
      default:
        g = { issue, title: '麥克風暫時用不了', lines: ['請檢查麥克風權限／裝置後再試一次。'], primary: '重試', secondary: '關閉' }
    }
    setMicGuide(g)
    // 瀏覽器：用戶去網址列改完權限（permission 變 granted）就自動關掉並重試
    if (isWeb && issue === 'scope-denied') {
      try {
        const nav: any = navigator
        if (nav.permissions?.query) {
          nav.permissions.query({ name: 'microphone' }).then((st: any) => {
            st.onchange = () => {
              if (st.state === 'granted') {
                setMicGuide(null)
                const r = micGuideRetryRef.current
                micGuideRetryRef.current = null
                if (r) r()
              }
            }
          }).catch(() => { /* ignore */ })
        }
      } catch (e) { /* ignore */ }
    }
  }

  /** 引導彈窗主鍵：weapp 權限未開 → 開設定頁；其他 → 重試 */
  const onMicGuidePrimary = async () => {
    const g = micGuide
    if (!g) return
    const retry = micGuideRetryRef.current
    if (g.issue === 'scope-denied' && Taro.getEnv() === 'WEAPP' && !isDevtoolsSimulator()) {
      const granted = await openRecordSetting()
      if (granted) {
        setMicGuide(null)
        micGuideRetryRef.current = null
        addLog('✅ 麥克風權限已開啟，繼續語音輸入')
        if (retry) retry()
      } else {
        setMicGuide({ ...g, lines: g.lines.concat(['⚠ 麥克風開關仍然是關的，請打開它（綠色）再返回。']) })
      }
      return
    }
    setMicGuide(null)
    micGuideRetryRef.current = null
    if (g.primary === '知道了') return
    if (retry) retry()
  }

  /** 引導彈窗次鍵：關閉；「用鍵盤打字」就切去鍵盤 */
  const onMicGuideSecondary = () => {
    const g = micGuide
    setMicGuide(null)
    micGuideRetryRef.current = null
    if (g && g.secondary === '用鍵盤打字') {
      setInputMode('text')
      addLog('已切換到鍵盤打字')
    }
  }

  /** 主鍵：一顆按鈕完成開始／停止，移除原本「開始語音溝通 → 開始錄音」兩段式 */
  const toggleRecord = () => {
    // 啟動／收尾／識別中一律忽略連點，避免重複啟動錄音或狀態互相覆蓋
    if (starting || stopping || (mode === 'record' && recognizing)) return

    if (recording) {
      setStopping(true)
      if (mode === 'live') stopLiveAsr()
      else if (mode === 'stream') stopStreamingAsr()
      else if (mode === 'realtime') { stopRealtimeRecognition(); setRecording(false); setStopping(false) }
      else stopRecording()
      return
    }

    // 瀏覽器非安全來源（非 https／localhost）：getUserMedia 不存在，先清楚提示要用 https/localhost
    if (Taro.getEnv() === 'WEB' && !(typeof navigator !== 'undefined' && (navigator as any).mediaDevices?.getUserMedia)) {
      addLog('⚠ 瀏覽器需要 https 或 localhost 才能用麥克風')
      showMicGuide('insecure')
      return
    }

    if (getAsrChannel() === 'none' || cloudStatus === 'fail') {
      addLog('⚠ 雲函數通道未連通，先完成設定再錄音')
      showNotReady(probeDetail || getAsrNotReadyReason())
      return
    }

    const proceed = () => {
      // 按下瞬間就進「啟動中」，不要再等 onStart 才改 UI
      beginStarting()
      const sim = isDevtoolsSimulator()
      // 熱重載會保留舊 state（mode 可能仍是 live），effect 非同步糾正不及時。
      // 這裡在真正開始收音這刻強制用 stream，避開逐字流式 WebSocket 在模擬器收不到聲（只出「我。」）。
      const effectiveMode = sim && mode === 'live' ? 'stream' : mode
      if (sim && mode === 'live') setMode('stream')
      if (sim) {
        addLog('ℹ️ 開發者工具模擬器：語音經本機麥克風橋接（需先執行 npm run mic-bridge）')
        Taro.showToast({ title: '模擬器用電腦麥克風：請先執行 npm run mic-bridge', icon: 'none', duration: 2500 })
      }

      if (!sessionRef.current) {
        sessionRef.current = true
        recordUsage('call_start')
        addLog('語音溝通已建立')
      }

      if (effectiveMode === 'realtime') {
        setInterim('')
        startRealtimeRecognition()
        finishStarting()
        setRecording(true)
        return
      }

      /**
       * 近實時分片啟動器：直接進 stream 與「逐字流式降級」共用。
       * onPartial 必須走 processText(text, false)，即時文字才會同步長出草稿盲方。
       */
      const beginStream = () => {
        startStreamingAsr({
          onStart: () => {
            finishStarting()
            setStopping(false)
            setRecording(true)
            addLog('近實時識別中…邊說邊刷新文字與盲文預覽，最長 60 秒')
          },
          onPartial: (text) => processText(text, false),
          onFinal: (text) => processText(text, true),
          onError: (msg) => {
            finishStarting()
            addLog(`⚠ 即時識別失敗: ${msg}`)
            const hint = explainCloudError(msg)
            if (hint) addLog(`💡 ${hint.replace(/\n/g, ' ')}`)
            const micIssue = micIssueFromMessage(msg)
            if (micIssue) {
              showMicGuide(micIssue)
              return
            }
            if (/沒有識別到語音|收不到麥克風|麥克風音訊|麥克風權限/.test(msg)) {
              Taro.showToast({ title: msg.slice(0, 26), icon: 'none', duration: 3000 })
            }
          },
          onEnd: () => {
            finishStarting()
            setRecording(false)
            setRecognizing(false)
            setStopping(false)
            // 收尾一定把「正在辨識…」與草稿盲方清掉，避免看起來仍在識別
            setInterim('')
            setDraftCells([])
            addLog('即時識別已停止並定稿')
          }
        })
      }

      setInterim('')

      // 逐字流式（WebSocket）：連不上就自動降級；模擬器已強制改用 stream，不會進這裡
      if (effectiveMode === 'live' && liveEnabled) {
        const ok = startLiveAsr({
          onStart: () => {
            finishStarting()
            setStopping(false)
            setRecording(true)
            addLog('逐字流式識別中…邊說邊出字，說完一句就定稿成盲文')
          },
          onPartial: (text) => processText(text, false),
          onFinal: (text) => processText(text, true),
          // fallback() 會先發 onError 再發 onFallback，這裡只記 log，
          // 讓「啟動中」一路保持到降級後的新錄音 onStart，轉圈不中斷
          onError: (msg) => addLog(`⚠ 逐字流式：${msg.replace(/\n/g, ' ')}`),
          onEnd: () => {
            finishStarting()
            setRecording(false)
            setRecognizing(false)
            setStopping(false)
            setInterim('')
            setDraftCells([])
            addLog('逐字流式已結束')
          },
          onFallback: (reason) => {
            liveFailedRef.current = true
            setMode('stream')
            try { Taro.setStorageSync('liveSignDetail', reason) } catch (e) { /* ignore */ }
            addLog(`逐字流式不可用 → 自動降級近實時分片：${reason.replace(/\n/g, ' ')}`)
            Taro.showToast({ title: '已切換即時識別', icon: 'none' })
            beginStarting()
            beginStream()
          }
        })
        if (ok) return
        liveFailedRef.current = true
        setMode('stream')
        beginStream()
        return
      }

      if (effectiveMode === 'stream' && streamingEnabled && streamingReady) {
        beginStream()
        return
      }

      startRecording({
        onStart: () => {
          finishStarting()
          setStopping(false)
          setRecording(true)
          addLog('錄音中…（最長 60 秒，說完按停止）')
        },
        onStop: async (res) => {
          setRecording(false)
          addLog(`錄音完成: ${(res.duration / 1000).toFixed(1)} 秒 / ${(res.fileSize / 1024).toFixed(0)} KB`)
          if (typeof res.text === 'string') {
            // H5 網頁版／開發者工具麥克風橋接：文字已在 service 層辨識完成
            if (res.text.trim()) processText(res.text, true)
            else addLog('⚠ 未識別到語音內容，請再試一次或靠近麥克風')
            setStopping(false)
            return
          }
          await recognizeFile(res.tempFilePath)
          setStopping(false)
        },
        onError: (msg) => {
          finishStarting()
          setStopping(false)
          setRecording(false)
          addLog(`⚠ ${msg}`)
          const micIssue = micIssueFromMessage(msg)
          if (micIssue) showMicGuide(micIssue)
        }
      })
    }

    // 先確認麥克風權限（weapp：微信私隱＋scope.record；H5：由瀏覽器彈授權），通過才開始
    void ensureRecordReady().then((perm) => {
      if (perm.ok) {
        proceed()
        return
      }
      const issue: MicIssue = perm.issue || micIssueFromMessage(perm.msg || '') || 'unknown'
      addLog(`⚠ ${perm.msg || '麥克風不可用'}`)
      showMicGuide(issue)
    })

  }

  toggleRecordRef.current = toggleRecord

  /** 畫面上是否還有可清的內容（決定「清空」按鈕是否啟用） */
  const hasContent =
    paragraphs.length > 0 || !!interim || allCells.length > 0 || !!lastReply

  /** 停止當前識別／錄音（不保存） */
  const stopCapture = useCallback(() => {
    finishStarting()
    setStopping(false)
    if (!recording) return
    if (mode === 'live') stopLiveAsr()
    else if (mode === 'stream') stopStreamingAsr()
    else if (mode === 'realtime') stopRealtimeRecognition()
    else stopRecording()
    setRecording(false)
  }, [recording, mode, finishStarting])

  /** 鍵盤打字送出：與語音定稿走同一條「清洗 → 盲文 → 顯示 + 點顯機」鏈路 */
  const submitText = useCallback(() => {
    const text = textDraft.trim()
    if (!text) {
      setTextFocused(true)
      Taro.showToast({ title: '請先輸入文字', icon: 'none' })
      return
    }
    // 打字送出時先收掉錄音，避免語音與文字兩段同時寫入
    stopCapture()
    processText(text, true, 'text')
    setTextDraft('')
  }, [textDraft, processText, stopCapture])

  /** 打開「修改識別文字」：停止錄音，把該段原文放進編輯框 */
  const openEdit = useCallback((index: number) => {
    const original = paragraphs[index]
    if (original === undefined) return
    stopCapture()
    setEditingIndex(index)
    setEditDraft(original)
  }, [paragraphs, stopCapture])

  /**
   * 儲存修改：更新段落 → 重新清洗／編碼 → 重畫盲文、重送點顯機。
   * 與 processText 不同的地方是不再 append 新段落，而是原地覆蓋。
   */
  const saveEdit = useCallback(() => {
    if (editingIndex === null) return
    const text = editDraft.trim()
    if (!text) {
      Taro.showToast({ title: '文字不能為空', icon: 'none' })
      return
    }
    const cleaned = cleanText(text) || text
    setParagraphs(prev => prev.map((p, i) => i === editingIndex ? cleaned : p))
    addLog(`修改第 ${editingIndex + 1} 段：${text}${cleaned !== text ? ` → ${cleaned}` : ''}`)
    setEditingIndex(null)
    setEditDraft('')

    const detail = encodeFullDetail(cleaned)
    if (detail.cells.length === 0) {
      const missing = findMissingChars(cleaned)
      addLog(`⚠ 修改後無可編碼內容${missing.length ? ': ' + missing.join(' ') : ''}`)
      return
    }
    const missing = findMissingChars(cleaned)
    if (missing.length > 0) addLog(`⚠ 修改後未收錄字: ${missing.join(' ')}`)
    displayAndSend(detail.cells, '修改後', detail.words)
    recordUsage('edit_to_braille', { cellCount: detail.cells.length })
  }, [editingIndex, editDraft, addLog, displayAndSend])

  /** 關閉編輯框（不儲存） */
  const cancelEdit = useCallback(() => {
    setEditingIndex(null)
    setEditDraft('')
  }, [])

  /**
   * 清空本次畫面：轉寫文字、盲文點陣、草稿與最近回覆。
   * 與「結束」不同——不寫入歷史、不傳雲端，只把現場歸零，方便重新開始一段對話。
   */
  const clearScreen = useCallback(() => {
    if (!hasContent) return
    Taro.showModal({
      title: '清空本次畫面？',
      content: '將清除畫面上的轉寫文字與盲文點陣，已儲存的對話記錄不受影響。',
      confirmText: '清空',
      confirmColor: '#a83a2b',
      cancelText: '取消',
      success: (r) => {
        if (!r.confirm) return
        stopCapture()
        stopHwPlayback()
        setHwInfo(null)
        setHwPageCells(null)
        lastEncodeRef.current = null
        if (scrollTimerRef.current) {
          clearInterval(scrollTimerRef.current)
          scrollTimerRef.current = null
        }
        setParagraphs([])
        setInterim('')
        setDraftCells([])
        setAllCells([])
        setWindowCells([])
        setScreenNo(1)
        setInspectIndex(null)
        setLastReply('')
        setPaused(false)
        pausedRef.current = false
        setElapsed(0)
        setZoomOpen(false)
        addLog('畫面已清空（未儲存）')
      }
    })
  }, [hasContent, stopCapture, addLog])

  /** 結束對話並保存歷史 */
  const endSession = useCallback(() => {
    finishStarting()
    setStopping(false)
    if (recording) {
      if (mode === 'live') stopLiveAsr()
      else if (mode === 'stream') stopStreamingAsr()
      else if (mode === 'realtime') stopRealtimeRecognition()
      else stopRecording()
      setRecording(false)
    }
    setInterim('')
    setDraftCells([])
    stopHwPlayback()
    setHwInfo(null)
    setHwPageCells(null)
    if (scrollTimerRef.current) clearInterval(scrollTimerRef.current)
    stopRealtimeRecognition()

    const fullText = paragraphs.join('\n')
    if (fullText.trim()) {
      const item: HistoryItem = { time: new Date().toLocaleString(), text: fullText }
      const prev: HistoryItem[] = Taro.getStorageSync('chatHistory') || []
      Taro.setStorageSync('chatHistory', [item, ...prev].slice(0, 50))
      if (Taro.getStorageSync('cloudSyncEnabled')) {
        saveHistoryCloud(fullText).then((res) => {
          if (res?.ok) addLog('已同步到雲端')
        })
      }
    }
    recordUsage('call_end')
    addLog('本次對話已結束並儲存')
    Taro.showToast({ title: '對話已儲存', icon: 'none' })
  }, [recording, mode, paragraphs, addLog, finishStarting])

  /** 快捷回覆：轉盲文顯示 + TTS 播報 */
  const quickReply = (text: string) => {
    setLastReply(text)
    addLog(`快捷回覆: ${text}`)

    const detail = encodeFullDetail(text)
    if (detail.cells.length > 0) {
      displayAndSend(detail.cells, '回覆', detail.words)
      recordUsage('quick_reply', { cellCount: detail.cells.length })
    }

    speakText(
      text,
      () => addLog(`已播報: ${text}`),
      (msg) => {
        addLog(`⚠ 播報失敗: ${msg}`)
        const hint = explainCloudError(msg)
        if (hint) addLog(`💡 ${hint.replace(/\n/g, ' ')}`)
      }
    )
  }

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current) clearInterval(scrollTimerRef.current)
      if (tickRef.current) clearInterval(tickRef.current)
      if (startTimerRef.current) clearTimeout(startTimerRef.current)
      stopHwPlayback()
      cancelLiveAsr()
      cancelAllRecording()
      stopRealtimeRecognition()
    }
  }, [])

  /** 主鍵是否有非同步工作進行中：轉圈＋文案，按下立刻有反應 */
  const busy = starting || stopping || recognizing

  const statusText = starting
    ? mode === 'live' ? '正在連線語音服務…' : '正在啟動錄音…'
    : stopping
      ? '正在定稿…'
      : recognizing
        ? '正在識別…'
        : recording
          ? mode === 'live' ? '逐字流式 · 邊說邊出字'
            : mode === 'stream' ? '即時識別中' : mode === 'realtime' ? '正在聆聽' : '錄音中'
          : cloudStatus === 'fail'
            ? '語音服務未連通'
            : mode === 'live' ? '逐字流式待命'
              : mode === 'stream' ? '即時識別待命' : '錄音識別待命'

  const mainLabel = starting
    ? mode === 'live' ? '正在連線…' : '正在準備…'
    : stopping
      ? '正在定稿…'
      : recognizing
        ? '正在識別…'
        : recording
          ? mode === 'live' ? '停止並定稿'
            : mode === 'stream' ? '停止並定稿' : mode === 'realtime' ? '停止聆聽' : '停止並識別'
          : mode === 'live' ? '按一下開始說話'
            : mode === 'stream' ? '按一下開始說話' : mode === 'realtime' ? '開始聆聽' : '開始錄音'

  const isTextMode = inputMode === 'text'
  /** 鍵盤模式：同一顆大鍵變成「送出文字」，單手也能用 */
  const mainOnClick = isTextMode ? submitText : toggleRecord
  const mainDisplayLabel = isTextMode
    ? (textDraft.trim() ? '送出文字 → 盲文' : '請在上方打字')
    : mainLabel
  const bandText = isTextMode && !recording && !busy ? '鍵盤打字 · 送出即轉盲文' : statusText

  const visibleParagraphs = paragraphs.slice(-2)
  /** 說話中優先顯示草稿盲方的最新一屏；定稿後顯示硬件播放中的那一屏，否則一般輪播畫面 */
  const isPreview = draftCells.length > 0
  const previewCells = isPreview
    ? draftCells.slice(-WINDOW_SIZE)
    : (hwPageCells ?? windowCells)
  const previewOffset = isPreview
    ? draftCells.length - previewCells.length
    : hwPageCells ? 0 : (screenNo - 1) * WINDOW_SIZE
  const inspectedCell = inspectIndex === null ? null : previewCells[inspectIndex]
  const inspectedCode = inspectedCell?.code ?? 0
  const inspectHits = inspectedCell ? describeCode(inspectedCode) : []
  const inspectTitle = inspectIndex === null
    ? ''
    : `第 ${previewOffset + inspectIndex + 1} 方 · 點位 ${codeToPointLabels(inspectedCode)}`

  const renderCells = (size: 'xl' | 'lg', cells: BCell[] = windowCells) =>
    Array.from({ length: WINDOW_SIZE }).map((_, i) => (
      <View
        key={i}
        className={`cell-tap ${inspectIndex === i ? 'is-active' : ''}`}
        onClick={() => setInspectIndex(i)}
      >
        <BrailleCell dots={cells[i]?.dots || EMPTY_DOTS} size={size} />
      </View>
    ))

  const renderPager = () => (
    <View className='pager'>
      <Text className={`pager-btn ${screenNo <= 1 ? 'is-disabled' : ''}`} onClick={() => goScreen(-1)}>上一屏</Text>
      <Text className='pager-info'>第 {screenNo}/{totalScreens} 屏</Text>
      <Text className={`pager-btn ${screenNo >= totalScreens ? 'is-disabled' : ''}`} onClick={() => goScreen(1)}>下一屏</Text>
      <Text className={`pager-btn ${paused ? 'is-on' : ''}`} onClick={togglePause}>
        {paused ? '繼續輪播' : '暫停輪播'}
      </Text>
    </View>
  )

  const renderInspect = () => inspectIndex === null ? null : (
    <View className='inspect-card'>
      <Text className='inspect-title'>{inspectTitle}</Text>
      <Text className='inspect-hits'>
        {inspectHits.length
          ? inspectHits.map((h) => `${h.type} ${h.label}`).join('　')
          : '詞典未收錄此點位組合'}
      </Text>
      <Text className='inspect-close' onClick={() => setInspectIndex(null)}>收起</Text>
    </View>
  )

  return (
    <View className='call-page'>
      {/* 精簡狀態帶：文字＋形狀雙重表意，不靠純色點 */}
      <View className='top-band'>
        <View className={`band-mark ${recording ? 'is-live' : ''} ${reduceMotion ? 'no-motion' : ''}`} />
        <Text className='band-text'>{bandText}</Text>
        <Text className='band-device'>{deviceConnected ? '設備已連接' : '設備未連接'}</Text>
        <Text className='band-timer'>{formatElapsed(elapsed)}</Text>
        <Text
          className={`band-clear ${hasContent ? '' : 'is-disabled'}`}
          onClick={clearScreen}
        >
          清空
        </Text>
        <Text className='band-end' onClick={endSession}>結束</Text>
      </View>

      {/* 01 聽 */}
      <View className='track'>
        <View className='track-head'>
          <Text className='track-no'>01 / 聽</Text>
          <Text className='track-name'>對方說</Text>
          <Text className='track-meta'>{paragraphs.length} 段</Text>
        </View>
        <View className='listen-box'>
          {paragraphs.length === 0 && !interim ? (
            <Text className='listen-empty'>
              {isTextMode
                ? '在下方輸入文字，按大鍵送出；文字會出現在這裡並轉成盲文'
                : '按下方按鈕開始說話，文字會出現在這裡；也可以切到「鍵盤打字」'}
            </Text>
          ) : (
            <View className='listen-paras'>
              {visibleParagraphs.map((p, i) => {
                // visibleParagraphs 是末尾兩段，換算回 paragraphs 的真實索引才能正確修改
                const realIndex = paragraphs.length - visibleParagraphs.length + i
                return (
                  <View key={realIndex} className='listen-para-row'>
                    <Text className='listen-para'>{p}</Text>
                    <Text
                      className='listen-para-edit'
                      onClick={() => openEdit(realIndex)}
                    >✎ 修改</Text>
                  </View>
                )
              })}
            </View>
          )}
          {/* 即時文字獨立成醒目區塊：邊說邊刷新，不再只是不起眼的灰色斜體 */}
          {!!interim && (
            <View className={`listen-live ${reduceMotion ? 'no-motion' : ''}`}>
              <View className='live-dot' />
              <View className='listen-live-body'>
                <Text className='listen-live-tag'>即時 · 邊說邊出字</Text>
                <Text className='listen-interim'>{interim}</Text>
              </View>
            </View>
          )}
        </View>
        {/* 輸入方式：語音以外再提供鍵盤打字，兩者共用同一條轉盲文鏈路 */}
        <View className='input-switch'>
          <Text
            className={`input-chip ${inputMode === 'voice' ? 'is-on' : ''}`}
            onClick={() => { setInputMode('voice'); setTextFocused(false) }}
          >🎤 語音輸入</Text>
          <Text
            className={`input-chip input-chip--text ${inputMode === 'text' ? 'is-on' : ''}`}
            onClick={() => { setInputMode('text'); setTextFocused(true) }}
          >⌨️ 鍵盤打字</Text>
          <Text className='input-switch-hint'>
            {isTextMode ? '送出後同樣轉盲文、送點顯機' : '唔想講嘢？直接打字，一樣轉盲文'}
          </Text>
        </View>
        {isTextMode && (
          <View className='text-panel'>
            <Textarea
              className='text-input'
              value={textDraft}
              focus={textFocused}
              autoHeight
              maxlength={500}
              placeholder='在這裡打字，按下方大鍵送出'
              onInput={(e) => setTextDraft(e.detail.value)}
              onBlur={() => setTextFocused(false)}
              onConfirm={() => submitText()}
            />
            <View className='text-actions'>
              <Text className='tool-btn' onClick={() => setTextDraft('')}>清空</Text>
              <Text className='tool-btn tool-btn--primary' onClick={submitText}>送出並轉盲文</Text>
            </View>
          </View>
        )}
        {paragraphs.length > 0 && (
          <View className='track-tools'>
            <Text className='tool-btn' onClick={replayLast}>重聽最近一段</Text>
            <Text className='tool-btn' onClick={copyTranscript}>複製全部轉寫</Text>
          </View>
        )}
        {paragraphs.length > 2 && (
          <Text className='track-foot'>另有 {paragraphs.length - 2} 段，完整記錄在「設定 → 對話記錄」</Text>
        )}
      </View>

      {/* 聽 → 讀 的流向 */}
      <View className='flow'>
        <View className='flow-line' />
        <Text className='flow-text'>轉為觸覺 · 第 {screenNo}/{totalScreens} 屏</Text>
        <View className='flow-line' />
      </View>

      {/* 02 讀：盲文點陣主角化 */}
      <View className='track'>
        <View className='track-head'>
          <Text className='track-no'>02 / 讀</Text>
          <Text className='track-name'>盲文點陣</Text>
          <Text className='track-meta'>
            {isPreview
              ? `預覽 ${draftCells.length} 方`
              : hwInfo
                ? `硬件 ${hwInfo.stepIndex}/${hwInfo.stepTotal} ${hwInfo.mode === 'char' ? '字' : '詞'}`
                : `${windowCells.length}/${allCells.length}`}
          </Text>
          <Text className='track-action' onClick={() => setZoomOpen(true)}>放大</Text>
        </View>
        <View className='read-box'>
          {isPreview && <Text className='draft-badge'>即時預覽 · 內容可能變動</Text>}
          {!isPreview && hwInfo && (
            <Text className='hw-badge'>
              {HW_MODE_LABEL[hwInfo.mode]} · 第 {hwInfo.stepIndex}/{hwInfo.stepTotal} 步：{hwInfo.step.label}
            </Text>
          )}
          <View className={`braille-window ${isPreview ? 'is-preview' : ''}`}>
            {renderCells('xl', previewCells)}
          </View>
          <Text className='read-hint'>
            {isPreview
              ? '跟著語音同步轉盲文；按「停止並定稿」才會送到點顯機'
              : hwInfo
                ? `「${hwInfo.step.label}」· 每步 ${(hwInfo.dwellMs / 1000).toFixed(1)} 秒${hwInfo.pageTotal > 1 ? ` · 詞內第 ${hwInfo.pageIndex}/${hwInfo.pageTotal} 屏` : ''}`
                : allCells.length > WINDOW_SIZE
                  ? `${paused ? '已暫停' : hwMode === 'all' ? '每 3 秒自動換屏' : '可按「重播」再送一次'} · 點一下盲方可查點位`
                  : allCells.length > 0 ? '點一下盲方可查點位' : '等待語音或輸入文字…'}
          </Text>
        </View>
        {renderPager()}
        {/* 硬件顯示方式：整段輪播 / 一次一字 / 一次一詞 */}
        <View className='hw-row'>
          <Text className='hw-label'>硬件顯示</Text>
          {(['all', 'char', 'word'] as HwDisplayMode[]).map((m) => (
            <Text
              key={m}
              className={`hw-chip ${hwMode === m ? 'is-on' : ''}`}
              onClick={() => changeHwMode(m)}
            >
              {HW_MODE_LABEL[m]}
            </Text>
          ))}
          {allCells.length > 0 && (
            <Text className='hw-replay' onClick={replayHw}>重播</Text>
          )}
        </View>
        <Text className='hw-note'>
          {hwMode === 'all'
            ? '整段：8 格一屏，每 3 秒換屏'
            : hwMode === 'char'
              ? `一次一字：每字停留 ${(stepDwellMs('char', hwDwell) / 1000).toFixed(1)} 秒`
              : `一次一詞：每詞停留 ${(stepDwellMs('word', hwDwell) / 1000).toFixed(1)} 秒`}
          {deviceConnected ? ' · 已連接點顯機' : ' · 未連接時只同步螢幕'}
        </Text>
        {renderInspect()}
      </View>

      {/* 底部固定操作帶：回 */}
      <View className='dock'>
        {!!lastReply && <Text className='reply-echo'>最近回覆：{lastReply}</Text>}
        <View
          className={`main-key ${recording ? 'is-live' : ''} ${busy ? 'is-busy' : ''} ${reduceMotion ? 'no-motion' : ''}`}
          onClick={mainOnClick}
        >
          <View className='key-ring'>
            {busy ? <View className='key-spinner' /> : <View className='key-core' />}
          </View>
          <Text className='key-label'>{mainDisplayLabel}</Text>
        </View>
        <ScrollView scrollX className='quick-row'>
          {quickReplies.map(r => (
            <View key={r} className='quick-chip' onClick={() => quickReply(r)}>{r}</View>
          ))}
        </ScrollView>
        <View className='drawer-handle' onClick={() => setShowKeyboard(true)}>
          <View className='drawer-bar' />
          <Text className='drawer-text'>六點鍵盤 · 點此展開回話</Text>
        </View>
      </View>

      {/* 修改識別文字：改錯字後重新轉盲文、重送點顯機 */}
      {editingIndex !== null && (
        <View className='edit-mask' onClick={cancelEdit}>
          <View className='edit-panel' onClick={(e) => e.stopPropagation()}>
            <View className='edit-head'>
              <Text className='edit-title'>修改第 {editingIndex + 1} 段文字</Text>
              <Text className='edit-close' onClick={cancelEdit}>取消</Text>
            </View>
            <Textarea
              className='edit-input'
              value={editDraft}
              focus
              autoHeight
              maxlength={500}
              placeholder='在這裡改正識別錯的字'
              onInput={(e) => setEditDraft(e.detail.value)}
            />
            <Text className='edit-hint'>改好後按「儲存」，文字會重新轉成盲文並更新點顯機</Text>
            <View className='edit-actions'>
              <Text className='tool-btn' onClick={cancelEdit}>取消</Text>
              <Text className='tool-btn tool-btn--primary' onClick={saveEdit}>儲存並轉盲文</Text>
            </View>
          </View>
        </View>
      )}

      {/* 放大閱讀模式 */}
      {zoomOpen && (
        <View className='zoom-mask' onClick={() => setZoomOpen(false)}>
          <View className='zoom-panel' onClick={(e) => e.stopPropagation()}>
            <View className='zoom-head'>
              <Text className='zoom-title'>
                {isPreview ? `放大閱讀 · 即時預覽（${draftCells.length} 方）` : `放大閱讀 · 第 ${screenNo}/${totalScreens} 屏`}
              </Text>
              <Text className='zoom-close' onClick={() => setZoomOpen(false)}>關閉</Text>
            </View>
            <View className='zoom-cells'>{renderCells('lg', previewCells)}</View>
            {renderInspect()}
            {renderPager()}
          </View>
        </View>
      )}

      {/* 麥克風權限／裝置引導彈窗 */}
      {micGuide && (
        <View className='mic-mask' onClick={onMicGuideSecondary}>
          <View className='mic-modal' onClick={(e) => e.stopPropagation()}>
            <Text className='mic-kicker'>麥克風</Text>
            <Text className='mic-title'>{micGuide.title}</Text>
            {micGuide.lines.map((l, i) => (
              <Text key={i} className='mic-line'>{l}</Text>
            ))}
            <View className='mic-actions'>
              {micGuide.secondary && (
                <View className='mic-btn mic-btn-ghost' onClick={onMicGuideSecondary}>
                  <Text className='mic-btn-text'>{micGuide.secondary}</Text>
                </View>
              )}
              <View className='mic-btn mic-btn-primary' onClick={onMicGuidePrimary}>
                <Text className='mic-btn-text mic-btn-text-primary'>{micGuide.primary}</Text>
              </View>
            </View>
          </View>
        </View>
      )}
      <BrailleKeyboard
        visible={showKeyboard}
        onClose={() => setShowKeyboard(false)}
        onSpoken={(t) => { setLastReply(t); addLog(`盲文回話：${t}`) }}
      />
      <GuideModal visible={showGuide} onClose={() => setShowGuide(false)} />
      <TabBar current='call' />
    </View>
  )
}
