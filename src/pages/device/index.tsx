import { useState, useCallback } from 'react'
import { View, Text, Button, ScrollView, Textarea } from '@tarojs/components'
import { submitFeedback, recordUsage } from '../../services/cloud'
import {
  initBle,
  startScan,
  connectDevice,
  disconnect,
  writeData,
  setMockMode,
  getState,
  isConnected
} from '../../services/ble'
import { unpackFrame } from '../../services/protocol'
import Taro from '@tarojs/taro'
import TabBar from '../../components/TabBar'
import './index.scss'

export default function DevicePage() {
  const [devices, setDevices] = useState<Array<{ deviceId: string; name: string; rssi: number }>>([])
  const [connected, setConnected] = useState(false)
  const [logText, setLogText] = useState('')
  const [lastFrame, setLastFrame] = useState<string>('')
  const [feedback, setFeedback] = useState('')

  const addLog = useCallback((msg: string) => {
    const time = new Date().toLocaleTimeString()
    setLogText(prev => `[${time}] ${msg}\n${prev}`.slice(0, 2000))
  }, [])

  const handleInit = async () => {
    const ok = await initBle()
    addLog(ok ? '藍牙初始化成功' : '藍牙初始化失敗')
  }

  const handleScan = async () => {
    setDevices([])
    await startScan((found) => {
      setDevices(found)
      found.forEach(d => addLog(`發現設備: ${d.name} (${d.deviceId})`))
    })
  }

  const handleConnect = async (deviceId: string) => {
    const ok = await connectDevice(deviceId)
    setConnected(ok)
    addLog(ok ? `已連接 ${deviceId}` : `連接失敗`)
    if (ok) recordUsage('ble_connected')
  }

  /** 提交用戶反饋（雲開發） */
  const handleFeedback = async () => {
    if (!feedback.trim()) {
      addLog('請先輸入反饋內容')
      return
    }
    const res = await submitFeedback(feedback, 'device')
    if (res?.ok) {
      addLog('反饋已提交，感謝！')
      setFeedback('')
    } else if (res === null) {
      addLog('雲功能未就緒（H5 預覽或未配置雲環境）')
    } else {
      addLog(`提交失敗: ${res?.msg || '未知錯誤'}`)
    }
  }

  const handleDisconnect = async () => {
    await disconnect()
    setConnected(false)
    addLog('已斷開連接')
  }

  const handleReadLastFrame = () => {
    const frame = Taro.getStorageSync('lastFrame') as number[]
    if (!frame || frame.length === 0) {
      addLog('暫無封包記錄')
      return
    }
    const bytes = new Uint8Array(frame)
    const hex = Array.from(bytes).map(b => '0x' + b.toString(16).padStart(2, '0')).join(' ')
    setLastFrame(hex)

    const payload = unpackFrame(bytes)
    addLog(payload ? `解幀成功，數據 ${payload.length} 字節` : '解幀失敗：校驗錯誤')
  }

  return (
    <View className='device-page'>
      <View className='section'>
        <Text className='section-title'>BLE 藍牙連接</Text>
        <View className='btn-row'>
          <Button size='mini' onClick={handleInit}>初始化</Button>
          <Button size='mini' onClick={handleScan}>掃描設備</Button>
          {connected ? (
            <Button size='mini' type='warn' onClick={handleDisconnect}>斷開</Button>
          ) : null}
        </View>

        <View className='device-list'>
          {devices.length === 0 && (
            <Text className='empty-hint'>點擊「掃描設備」搜尋盲文點顯設備</Text>
          )}
          {devices.map((d) => (
            <View key={d.deviceId} className='device-item' onClick={() => handleConnect(d.deviceId)}>
              <Text className='device-name'>{d.name}</Text>
              <Text className='device-id'>{d.deviceId}</Text>
              <Text className='device-rssi'>{d.rssi} dBm</Text>
            </View>
          ))}
        </View>
      </View>

      <View className='section'>
        <Text className='section-title'>調試工具</Text>
        <View className='btn-row'>
          <Button size='mini' onClick={handleReadLastFrame}>讀取最後封包</Button>
          <Button
            size='mini'
            onClick={() => {
              setMockMode(true)
              addLog('Mock 模式已開啟')
            }}
          >
            開啟 Mock
          </Button>
        </View>

        {lastFrame && (
          <View className='frame-box'>
            <Text className='frame-text'>{lastFrame}</Text>
          </View>
        )}
      </View>

      <View className='section'>
        <Text className='section-title'>意見反饋（雲開發）</Text>
        <Textarea
          className='feedback-area'
          placeholder='盲文轉換錯誤、功能建議……'
          value={feedback}
          onInput={(e) => setFeedback(e.detail.value)}
        />
        <View className='btn-row'>
          <Button size='mini' type='primary' onClick={handleFeedback}>提交反饋</Button>
        </View>
      </View>

      <View className='section'>
        <Text className='section-title'>日誌</Text>
        <ScrollView scrollY className='log-box'>
          <Text className='log-text'>{logText || '（暫無日誌）'}</Text>
        </ScrollView>
      </View>
      <TabBar current='device' />
    </View>
  )
}
