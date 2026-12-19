import { useState, useCallback } from 'react'
import { View, Text, Input, Textarea, ScrollView } from '@tarojs/components'
import Taro, { useDidShow } from '@tarojs/taro'
import TabBar from '../../components/TabBar'
import {
  probeAsr,
  getAsrChannel,
  getChannelLabel,
  getAsrHttpBase,
  setAsrHttpBase,
  getAsrHttpToken,
  setAsrHttpToken,
  getPluginStatusText,
  getTransportText,
  getAsrNotReadyReason,
  getFlushSpeed,
  setFlushSpeed,
  getFlushPreset,
  FLUSH_SPEED_LABEL,
  ASR_LANGUAGES,
  getAsrLanguage,
  setAsrLanguage
} from '../../services/asr'
import type { FlushSpeed, AsrLanguage } from '../../services/asr'
import {
  isLiveStreamEnabled,
  setLiveStreamEnabled,
  getAsrAppId,
  setAsrAppId,
  probeAsrSign
} from '../../services/asrStream'
import {
  initBle,
  startScan,
  connectDevice,
  disconnect,
  isConnected,
  setMockMode
} from '../../services/ble'
import { unpackFrame } from '../../services/protocol'
import { getHwDwellMs, HW_DWELL_KEY, DEFAULT_HW_DWELL_MS } from '../../services/hwDisplay'
import { submitFeedback, CLOUD_ENV } from '../../services/cloud'
import './index.scss'

interface HistoryItem { time: string; text: string }

type SectionKey = 'service' | 'record' | 'quick' | 'device' | 'feedback' | 'access'

const DEFAULT_QUICK_REPLIES = ['好', '不好', '謝謝', '請再說一次', '明白了', '需要幫助']

const SECTIONS: Array<{ key: SectionKey; title: string; sub: string }> = [
  { key: 'service', title: '語音服務', sub: '通道、網關、令牌、診斷日誌' },
  { key: 'quick', title: '常用語', sub: '自訂通話頁的快捷回覆' },
  { key: 'record', title: '對話記錄', sub: '雲端同步與本機歷史' },
  { key: 'device', title: '盲文設備', sub: '藍牙連線與封包檢查' },
  { key: 'feedback', title: '意見反饋', sub: '回報轉換錯誤或功能建議' },
  { key: 'access', title: '輔助與顯示', sub: '動態效果、引導、完整輸入器' },
]

/**
 * 設定與診斷頁
 * 把原本壓在通話頁的技術資訊、歷史、雲同步、BLE、反饋全部集中到這裡，
 * 讓通話頁只保留「聽 → 讀 → 回」。
 */
export default function SettingsPage() {
  const [open, setOpen] = useState<SectionKey | ''>('service')

  const [channelLabel, setChannelLabel] = useState('未就緒')
  const [cloudStatus, setCloudStatus] = useState<'idle' | 'checking' | 'ok' | 'fail'>('idle')
  const [probeDetail, setProbeDetail] = useState('')
  const [streamingEnabled, setStreamingEnabled] = useState(true)
  const [flushSpeed, setFlushSpeedState] = useState<FlushSpeed>('standard')
  const [language, setLanguageState] = useState<AsrLanguage>(() => getAsrLanguage())
  const [liveEnabled, setLiveEnabled] = useState(true)
  const [appId, setAppId] = useState('')
  const [liveSignStatus, setLiveSignStatus] = useState('尚未檢測')
  const [liveSignDetail, setLiveSignDetail] = useState('')
  const [callLog, setCallLog] = useState('')

  const [quickReplies, setQuickReplies] = useState<string[]>(DEFAULT_QUICK_REPLIES)
  const [newReply, setNewReply] = useState('')

  const [cloudSync, setCloudSync] = useState(false)
  const [history, setHistory] = useState<HistoryItem[]>([])

  const [devices, setDevices] = useState<Array<{ deviceId: string; name: string; rssi: number }>>([])
  const [connected, setConnected] = useState(false)
  const [deviceLog, setDeviceLog] = useState('')
  const [lastFrame, setLastFrame] = useState('')

  const [feedback, setFeedback] = useState('')
  const [reduceMotion, setReduceMotion] = useState(false)
  /** 硬件步進停留（一次一字／一次一詞） */
  const [hwDwell, setHwDwell] = useState(DEFAULT_HW_DWELL_MS)

  const addDeviceLog = useCallback((msg: string) => {
    setDeviceLog((prev) => `[${new Date().toLocaleTimeString()}] ${msg}\n${prev}`.slice(0, 2000))
  }, [])

  const refresh = useCallback(() => {
    setChannelLabel(getChannelLabel())
    setStreamingEnabled(Taro.getStorageSync('streamingEnabled') !== false)
    setFlushSpeedState(getFlushSpeed())
    setLanguageState(getAsrLanguage())
    setLiveEnabled(isLiveStreamEnabled())
    setAppId(getAsrAppId())
    setLiveSignDetail((Taro.getStorageSync('liveSignDetail') || '') as string)
    setReduceMotion(!!Taro.getStorageSync('reduceMotion'))
    setHwDwell(getHwDwellMs())
    setCloudSync(!!Taro.getStorageSync('cloudSyncEnabled'))
    setHistory((Taro.getStorageSync('chatHistory') || []) as HistoryItem[])
    setCallLog((Taro.getStorageSync('callLog') || '') as string)
    setConnected(isConnected())
    const saved = Taro.getStorageSync('quickReplies')
    setQuickReplies(Array.isArray(saved) && saved.length ? saved : DEFAULT_QUICK_REPLIES)
  }, [])

  useDidShow(refresh)

  /** 常用語增刪：寫入 storage，通話頁 useDidShow 會即時讀到 */
  const persistReplies = useCallback((list: string[]) => {
    setQuickReplies(list)
    Taro.setStorageSync('quickReplies', list)
  }, [])

  const addReply = useCallback(() => {
    const v = newReply.trim().slice(0, 12)
    if (!v) {
      Taro.showToast({ title: '請先輸入常用語', icon: 'none' })
      return
    }
    if (quickReplies.includes(v)) {
      Taro.showToast({ title: '這句已經有了', icon: 'none' })
      return
    }
    if (quickReplies.length >= 12) {
      Taro.showToast({ title: '最多 12 句', icon: 'none' })
      return
    }
    persistReplies([...quickReplies, v])
    setNewReply('')
  }, [newReply, quickReplies, persistReplies])

  const removeReply = useCallback((text: string) => {
    persistReplies(quickReplies.filter((r) => r !== text))
  }, [quickReplies, persistReplies])

  const resetReplies = useCallback(() => {
    persistReplies([...DEFAULT_QUICK_REPLIES])
    Taro.showToast({ title: '已還原預設', icon: 'none' })
  }, [persistReplies])

  const recheck = useCallback(async () => {
    setCloudStatus('checking')
    const res = await probeAsr()
    setCloudStatus(res.ok ? 'ok' : 'fail')
    setProbeDetail(res.detail)
    setChannelLabel(getChannelLabel())
    setCallLog((Taro.getStorageSync('callLog') || '') as string)
    if (!res.ok) {
      Taro.showModal({
        title: '語音服務未連通',
        content: res.detail || getAsrNotReadyReason(),
        showCancel: false,
        confirmText: '知道了'
      })
    }
  }, [])

  const editHttpSetting = useCallback((kind: 'base' | 'token') => {
    const isBase = kind === 'base'
    const current = isBase ? getAsrHttpBase() : getAsrHttpToken()
    const option: any = {
      title: isBase ? '雲函數 HTTP 網關 URL' : 'HTTP 呼叫令牌（可留空）',
      editable: true,
      placeholderText: isBase ? `https://${CLOUD_ENV}.service.tcloudbase.com` : '對應 ASR_HTTP_TOKEN',
      content: current,
      confirmText: '儲存',
      cancelText: '取消',
      success: (r: any) => {
        if (!r.confirm) return
        const v = String(r.content || '').trim()
        if (isBase) setAsrHttpBase(v)
        else setAsrHttpToken(v)
        void recheck()
      }
    }
    Taro.showModal(option)
  }, [recheck])

  const showChannelInfo = useCallback(() => {
    const isHttp = getAsrChannel() === 'http'
    const preset = getFlushPreset()
    Taro.showModal({
      title: '當前識別通道',
      content:
        (isHttp
          ? `· 真實錄音 / 分片 → wx.request POST → HTTP 網關 /asr\n· 雲函數 asr → 騰訊雲一句話識別\n· 前 ${preset.fastRounds} 輪每 ${preset.fastMs / 1000} 秒、之後每 ${preset.steadyMs / 1000} 秒刷新即時文字與盲文預覽（${FLUSH_SPEED_LABEL[getFlushSpeed()]}）\n· 按「停止並定稿」才進正式段落並發 BLE\n`
          : '· 真實錄音 → 微信雲開發雲存儲\n· wx.cloud.callFunction asr → 騰訊雲一句話識別\n') +
        '· 文字 → 盲文編碼 → BLE\n· 快捷回覆 → /tts → 播報\n\n' +
        `${getTransportText()}\n${getPluginStatusText()}\n` +
        `逐字流式：POST /asr-sign 取簽名 → wx.connectSocket 直連騰訊雲 ASR（逐字刷新、逐句定稿）\n` +
        `雲環境：${CLOUD_ENV}`,
      showCancel: false,
      confirmText: '知道了'
    })
  }, [])

  const toggleStreaming = useCallback(() => {
    const next = !streamingEnabled
    setStreamingEnabled(next)
    Taro.setStorageSync('streamingEnabled', next)
    Taro.showToast({ title: next ? '已開啟即時識別' : '已改用整段錄音', icon: 'none' })
  }, [streamingEnabled])

  const changeFlushSpeed = useCallback((speed: FlushSpeed) => {
    setFlushSpeed(speed)
    setFlushSpeedState(speed)
    Taro.showToast({ title: `近實時刷新：${FLUSH_SPEED_LABEL[speed]}`, icon: 'none' })
  }, [])

  const changeLanguage = useCallback((lang: AsrLanguage) => {
    setAsrLanguage(lang)
    setLanguageState(lang)
    Taro.showToast({ title: `識別語言：${ASR_LANGUAGES[lang].label}`, icon: 'none' })
  }, [])

  const toggleLive = useCallback(() => {
    const next = !isLiveStreamEnabled()
    setLiveStreamEnabled(next)
    setLiveEnabled(next)
    Taro.showToast({ title: next ? '已開啟逐字流式' : '已改用近實時分片', icon: 'none' })
  }, [])

  const saveAppId = useCallback(() => {
    setAsrAppId(appId)
    Taro.showToast({ title: 'APPID 已儲存', icon: 'none' })
  }, [appId])

  const recheckLive = useCallback(async () => {
    setLiveSignStatus('檢測中…')
    const r = await probeAsrSign()
    setLiveSignStatus(r.ok ? '可達' : '未就緒')
    setLiveSignDetail(r.detail)
    try { Taro.setStorageSync('liveSignDetail', r.detail) } catch (e) { /* ignore */ }
  }, [])

  const toggleSync = useCallback(() => {
    const next = !cloudSync
    setCloudSync(next)
    Taro.setStorageSync('cloudSyncEnabled', next)
    Taro.showToast({ title: next ? '已開啟雲端同步' : '已關閉雲端同步', icon: 'none' })
  }, [cloudSync])

  const toggleMotion = useCallback(() => {
    const next = !reduceMotion
    setReduceMotion(next)
    Taro.setStorageSync('reduceMotion', next)
    Taro.showToast({ title: next ? '已減少動態效果' : '已恢復動畫', icon: 'none' })
  }, [reduceMotion])

  const handleInit = async () => {
    const ok = await initBle()
    setConnected(isConnected())
    addDeviceLog(ok ? '藍牙初始化成功' : '藍牙初始化失敗')
  }

  const handleScan = async () => {
    setDevices([])
    await startScan((found) => {
      setDevices(found)
      found.forEach((d) => addDeviceLog(`發現設備: ${d.name}`))
    })
    addDeviceLog('掃描結束')
  }

  const handleConnect = async (deviceId: string) => {
    const ok = await connectDevice(deviceId)
    setConnected(ok)
    addDeviceLog(ok ? `已連接 ${deviceId}` : '連接失敗')
  }

  const handleDisconnect = async () => {
    await disconnect()
    setConnected(false)
    addDeviceLog('已斷開連接')
  }

  const readLastFrame = () => {
    const frame = Taro.getStorageSync('lastFrame') as number[]
    if (!frame || frame.length === 0) {
      addDeviceLog('暫無封包記錄')
      return
    }
    const bytes = new Uint8Array(frame)
    setLastFrame(Array.from(bytes).map((b) => '0x' + b.toString(16).padStart(2, '0')).join(' '))
    const payload = unpackFrame(bytes)
    addDeviceLog(payload ? `解幀成功，數據 ${payload.length} 字節` : '解幀失敗：校驗錯誤')
  }

  const handleFeedback = async () => {
    if (!feedback.trim()) {
      Taro.showToast({ title: '請先輸入內容', icon: 'none' })
      return
    }
    const res = await submitFeedback(feedback, 'settings')
    if (res?.ok) {
      setFeedback('')
      Taro.showToast({ title: '已提交，感謝', icon: 'none' })
    } else {
      Taro.showToast({ title: res === null ? '雲功能未就緒' : (res?.msg || '提交失敗'), icon: 'none' })
    }
  }

  return (
    <View className='settings-page'>
      <View className='settings-hero'>
        <Text className='settings-hero-title'>設定與診斷</Text>
        <Text className='settings-hero-sub'>技術資訊集中在這裡，溝通畫面保持單純</Text>
      </View>

      {SECTIONS.map((s) => (
        <View key={s.key} className={`set-section ${open === s.key ? 'is-open' : ''}`}>
          <View className='set-head' onClick={() => setOpen(open === s.key ? '' : s.key)}>
            <View className='set-head-text'>
              <Text className='set-title'>{s.title}</Text>
              <Text className='set-sub'>{s.sub}</Text>
            </View>
            <View className={`set-chevron ${open === s.key ? 'is-open' : ''}`} />
          </View>

          {open === s.key && (
            <View className='set-body'>

              {s.key === 'service' && (
                <>
                  <View className='set-row'>
                    <Text className='set-row-label'>識別通道</Text>
                    <Text className='set-row-value'>{channelLabel}</Text>
                  </View>
                  <View className={`set-row ${cloudStatus === 'fail' ? 'is-fail' : ''}`}>
                    <Text className='set-row-label'>連通狀態</Text>
                    <Text className='set-row-value'>
                      {cloudStatus === 'checking' ? '檢測中…' : cloudStatus === 'ok' ? '連通' : cloudStatus === 'fail' ? '未連通' : '尚未檢測'}
                    </Text>
                  </View>
                  {!!probeDetail && <Text className='set-detail'>{probeDetail}</Text>}
                  <View className='set-actions'>
                    <View className='set-btn set-btn--primary' onClick={() => void recheck()}>重新檢測</View>
                    <View className='set-btn' onClick={() => editHttpSetting('base')}>改 URL</View>
                    <View className='set-btn' onClick={() => editHttpSetting('token')}>令牌</View>
                    <View className='set-btn' onClick={showChannelInfo}>說明</View>
                  </View>
                  <Text className='set-label'>識別語言（普通話／粵語／多方言）</Text>
                  <View className='set-actions'>
                    {(['zh', 'yue', 'dialect'] as AsrLanguage[]).map((k) => (
                      <View
                        key={k}
                        className={`set-btn ${language === k ? 'set-btn--primary' : ''}`}
                        onClick={() => changeLanguage(k)}
                      >
                        {ASR_LANGUAGES[k].label}
                      </View>
                    ))}
                  </View>
                  <Text className='set-note'>
                    講廣東話請選「粵語」；普通話＋方言混講選「多方言」。
                    目前引擎 {ASR_LANGUAGES[language].engine} · {ASR_LANGUAGES[language].note}。
                    切換後回到「溝通」頁即生效，雲函數需已部署新版才支援。
                  </Text>
                  <View className='set-row' onClick={toggleLive}>
                    <Text className='set-row-label'>逐字流式識別</Text>
                    <Text className={`set-switch ${liveEnabled ? 'is-on' : ''}`}>
                      {liveEnabled ? '已開啟' : '已關閉'}
                    </Text>
                  </View>
                  <Text className='set-note'>
                    邊說邊逐字出字、說完一句就定稿成盲文（WebSocket 直連騰訊雲）。
                    連不上會自動切回近實時分片，不會卡住錄音。
                  </Text>
                  <View className='set-row'>
                    <Text className='set-row-label'>簽名服務 /asr-sign</Text>
                    <Text className='set-row-value'>{liveSignStatus}</Text>
                  </View>
                  {!!liveSignDetail && <Text className='set-detail'>{liveSignDetail}</Text>}
                  <View className='set-actions'>
                    <View className='set-btn' onClick={() => void recheckLive()}>檢測逐字流式</View>
                  </View>
                  <View className='set-add-row'>
                    <Input
                      className='set-add-input'
                      value={appId}
                      onInput={(e) => setAppId(String(e.detail.value || ''))}
                      placeholder='騰訊雲 APPID（純數字，選填）'
                      maxlength={20}
                    />
                    <View className='set-btn set-btn--primary' onClick={saveAppId}>儲存</View>
                  </View>
                  <Text className='set-note'>
                    啟用前置：① 部署 asr-sign 雲函數，HTTP 網關加 /asr-sign 路由；
                    ② 小程序後台「開發管理 → 開發設定 → 伺服器域名 → socket 合法域名」
                    加入 wss://asr.cloud.tencent.com；
                    ③ 填主帳號 APPID（帳號中心可查），或寫入雲函數環境變數 TENCENT_APP_ID。
                    開發者工具可先勾「不校驗合法域名」在模擬器測試。
                  </Text>
                  <View className='set-row' onClick={toggleStreaming}>
                    <Text className='set-row-label'>近實時識別（降級用）</Text>
                    <Text className={`set-switch ${streamingEnabled ? 'is-on' : ''}`}>
                      {streamingEnabled ? '已開啟' : '已關閉'}
                    </Text>
                  </View>
                  <Text className='set-note'>切換後回到「溝通」頁即生效；錄音中不會切換。</Text>
                  <Text className='set-label'>近實時刷新速度（語音識別出字快慢）</Text>
                  <View className='set-actions'>
                    {(['fast', 'standard', 'eco'] as FlushSpeed[]).map((k) => (
                      <View
                        key={k}
                        className={`set-btn ${flushSpeed === k ? 'set-btn--primary' : ''}`}
                        onClick={() => changeFlushSpeed(k)}
                      >
                        {FLUSH_SPEED_LABEL[k]}
                      </View>
                    ))}
                  </View>
                  <Text className='set-note'>
                    每輪間隔：快 0.5／1.1 秒、標準 0.8／1.5 秒、省額度 1.2／2.5 秒（前 4 輪較快，之後為穩定值），另加雲端識別約 0.6~0.7 秒。
                    單次請求 5 秒逾時即放棄、不阻塞下一輪；下一段錄音生效。
                  </Text>
                  <Text className='set-label'>處理日誌</Text>
                  <ScrollView scrollY className='set-log'>
                    <Text className='set-log-text'>{callLog || '（暫無日誌）'}</Text>
                  </ScrollView>
                </>
              )}

              {s.key === 'quick' && (
                <>
                  <Text className='set-note'>通話頁下方的快捷回覆會即時更新；每句最多 12 字，最多 12 句。</Text>
                  <View className='set-chips'>
                    {quickReplies.map((r) => (
                      <View key={r} className='set-chip' onClick={() => removeReply(r)}>
                        <Text className='set-chip-text'>{r}</Text>
                        <Text className='set-chip-x'>×</Text>
                      </View>
                    ))}
                  </View>
                  <View className='set-add-row'>
                    <Input
                      className='set-add-input'
                      value={newReply}
                      onInput={(e) => setNewReply(String(e.detail.value || ''))}
                      placeholder='輸入新的常用語'
                      maxlength={12}
                    />
                    <View className='set-btn set-btn--primary' onClick={addReply}>新增</View>
                  </View>
                  <View className='set-actions'>
                    <View className='set-btn' onClick={resetReplies}>還原預設六句</View>
                  </View>
                </>
              )}

              {s.key === 'record' && (
                <>
                  <View className='set-row' onClick={toggleSync}>
                    <Text className='set-row-label'>雲端同步對話記錄</Text>
                    <Text className={`set-switch ${cloudSync ? 'is-on' : ''}`}>
                      {cloudSync ? '已開啟' : '已關閉'}
                    </Text>
                  </View>
                  <Text className='set-note'>只在使用者主動開啟時上傳；記錄僅本人可讀。</Text>
                  <Text className='set-label'>本機歷史（{history.length}）</Text>
                  {history.length === 0 ? (
                    <Text className='set-empty'>還沒有對話記錄</Text>
                  ) : (
                    history.slice(0, 20).map((h, i) => (
                      <View key={i} className='set-history-item'>
                        <Text className='set-history-time'>{h.time}</Text>
                        <Text className='set-history-text'>{h.text.slice(0, 200)}</Text>
                      </View>
                    ))
                  )}
                </>
              )}

              {s.key === 'device' && (
                <>
                  <View className='set-row'>
                    <Text className='set-row-label'>連線狀態</Text>
                    <Text className='set-row-value'>{connected ? '已連接' : '未連接'}</Text>
                  </View>
                  <View className='set-actions'>
                    <View className='set-btn' onClick={() => void handleInit()}>初始化</View>
                    <View className='set-btn' onClick={() => void handleScan()}>掃描設備</View>
                    {connected && <View className='set-btn' onClick={() => void handleDisconnect()}>斷開</View>}
                    <View className='set-btn' onClick={readLastFrame}>最後封包</View>
                    <View className='set-btn' onClick={() => { setMockMode(true); addDeviceLog('Mock 模式已開啟') }}>Mock</View>
                  </View>
                  {!!lastFrame && <Text className='set-detail'>{lastFrame}</Text>}
                  {devices.length === 0 ? (
                    <Text className='set-empty'>按「掃描設備」搜尋盲文點顯設備</Text>
                  ) : (
                    devices.map((d) => (
                      <View key={d.deviceId} className='set-device' onClick={() => void handleConnect(d.deviceId)}>
                        <Text className='set-device-name'>{d.name}</Text>
                        <Text className='set-device-id'>{d.deviceId} · {d.rssi} dBm</Text>
                      </View>
                    ))
                  )}
                  <ScrollView scrollY className='set-log'>
                    <Text className='set-log-text'>{deviceLog || '（暫無日誌）'}</Text>
                  </ScrollView>
                </>
              )}

              {s.key === 'feedback' && (
                <>
                  <Textarea
                    className='set-textarea'
                    placeholder='盲文轉換錯誤、功能建議……'
                    value={feedback}
                    onInput={(e) => setFeedback(e.detail.value)}
                    maxlength={500}
                  />
                  <View className='set-btn set-btn--primary' onClick={() => void handleFeedback()}>提交反饋</View>
                </>
              )}

              {s.key === 'access' && (
                <>
                  <View className='set-row' onClick={toggleMotion}>
                    <Text className='set-row-label'>減少動態效果</Text>
                    <Text className={`set-switch ${reduceMotion ? 'is-on' : ''}`}>
                      {reduceMotion ? '已開啟' : '已關閉'}
                    </Text>
                  </View>
                  <Text className='set-note'>開啟後波形與按鍵脈動停止，適合對動態敏感的使用者。</Text>
                  <Text className='set-label'>硬體步進停留（一次一字／一次一詞）</Text>
                  <View className='set-actions'>
                    {[1500, 2500, 4000].map((ms) => (
                      <View
                        key={ms}
                        className={`set-btn ${hwDwell === ms ? 'set-btn--primary' : ''}`}
                        onClick={() => {
                          setHwDwell(ms)
                          Taro.setStorageSync(HW_DWELL_KEY, ms)
                          Taro.showToast({ title: `每步停留 ${ms / 1000} 秒`, icon: 'none' })
                        }}
                      >
                        {ms / 1000} 秒
                      </View>
                    ))}
                  </View>
                  <Text className='set-note'>一次一字用這個秒數；一次一詞為 1.5 倍（整段固定每屏 3 秒）。</Text>
                  <View className='set-actions'>
                    <View className='set-btn' onClick={() => Taro.navigateTo({ url: '/pages/input/index' })}>完整六點輸入器</View>
                    <View className='set-btn' onClick={() => Taro.navigateTo({ url: '/pages/braille/index' })}>盲文編碼驗證</View>
                    <View className='set-btn' onClick={() => {
                      Taro.setStorageSync('guideShown', false)
                      Taro.showToast({ title: '下次進入會重新顯示引導', icon: 'none' })
                    }}>重看引導</View>
                  </View>
                </>
              )}

            </View>
          )}
        </View>
      ))}

      <TabBar current='settings' />
    </View>
  )
}
