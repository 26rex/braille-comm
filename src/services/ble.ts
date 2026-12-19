/**
 * BLE 藍牙服務
 * 封裝微信小程序 BLE API，實現設備掃描、連接、數據傳輸
 * 支援真實藍牙模式與 Mock 模擬模式
 */

import Taro from "@tarojs/taro"

export interface BleDevice {
  deviceId: string
  name: string
  rssi: number
}

export interface BleState {
  connected: boolean
  deviceId: string | null
  serviceId: string | null
  characteristicId: string | null
}

type LogCallback = (msg: string) => void

const BLE_SERVICE_UUID = '0000FFE0-0000-1000-8000-00805F9B34FB'
const BLE_CHARACTERISTIC_WRITE = '0000FFE1-0000-1000-8000-00805F9B34FB'

let isMockMode = false
let logCb: LogCallback | null = null

const state: BleState = {
  connected: false,
  deviceId: null,
  serviceId: null,
  characteristicId: null
}

export function setLogCallback(cb: LogCallback) {
  logCb = cb
}

function log(msg: string) {
  if (logCb) logCb(msg)
  console.log('[BLE]', msg)
}

export function isConnected(): boolean {
  return state.connected
}

/**
 * 初始化藍牙適配器
 */
export async function initBle(): Promise<boolean> {
  try {
    await Taro.openBluetoothAdapter()
    log('藍牙適配器已初始化')
    return true
  } catch (err: any) {
    log(`初始化失敗: ${err.errMsg || err}`)
    return false
  }
}

/**
 * 掃描附近 BLE 設備
 */
export async function startScan(onDeviceFound: (devices: BleDevice[]) => void): Promise<boolean> {
  try {
    if (isMockMode) {
      // Mock 模式：模擬發現設備
      setTimeout(() => {
        onDeviceFound([
          { deviceId: 'MOCK-ESP32-001', name: 'BrailleDisplay-Demo', rssi: -50 }
        ])
        log('Mock 模式：發現模擬設備')
      }, 800)
      return true
    }

    await Taro.startBluetoothDevicesDiscovery({
      allowDuplicatesKey: false,
      success: () => {
        log('開始掃描藍牙設備...')
      }
    })

    Taro.onBluetoothDeviceFound((res) => {
      const devices: BleDevice[] = res.devices.map((d: any) => ({
        deviceId: d.deviceId,
        name: d.name || d.localName || 'Unknown',
        rssi: d.RSSI
      }))
      onDeviceFound(devices)
    })

    return true
  } catch (err: any) {
    log(`掃描失敗: ${err.errMsg || err}`)
    return false
  }
}

/**
 * 連接指定設備
 */
export async function connectDevice(deviceId: string): Promise<boolean> {
  try {
    if (isMockMode) {
      state.connected = true
      state.deviceId = deviceId
      log(`Mock 模式：已連接設備 ${deviceId}`)
      return true
    }

    await Taro.stopBluetoothDevicesDiscovery()

    await Taro.createBLEConnection({ deviceId })
    log(`已連接設備 ${deviceId}`)

    // 獲取服務
    const services = await Taro.getBLEDeviceServices({ deviceId })
    log(`發現服務: ${JSON.stringify(services.services.map((s: any) => s.uuid))}`)

    // 獲取特徵值
    const chars = await Taro.getBLEDeviceCharacteristics({
      deviceId,
      serviceId: BLE_SERVICE_UUID
    })

    state.connected = true
    state.deviceId = deviceId
    state.serviceId = BLE_SERVICE_UUID
    state.characteristicId = BLE_CHARACTERISTIC_WRITE
    log(`已就緒，可寫入特徵值 ${BLE_CHARACTERISTIC_WRITE}`)

    return true
  } catch (err: any) {
    log(`連接失敗: ${err.errMsg || err}`)
    return false
  }
}

/**
 * 寫入數據到設備
 */
export async function writeData(data: Uint8Array): Promise<boolean> {
  if (!state.connected) {
    log('設備未連接，無法寫入')
    return false
  }

  try {
    if (isMockMode) {
      log(`Mock 寫入 ${data.length} 字節: ${Array.from(data).map(b => '0x' + b.toString(16).padStart(2, '0')).join(' ')}`)
      return true
    }

    await Taro.writeBLECharacteristicValue({
      deviceId: state.deviceId!,
      serviceId: state.serviceId!,
      characteristicId: state.characteristicId!,
      value: data.buffer as ArrayBuffer
    })
    log(`已寫入 ${data.length} 字節`)
    return true
  } catch (err: any) {
    log(`寫入失敗: ${err.errMsg || err}`)
    return false
  }
}

/**
 * 斷開連接
 */
export async function disconnect(): Promise<void> {
  if (!state.connected) return

  if (isMockMode) {
    state.connected = false
    log('Mock 模式：已斷開')
    return
  }

  try {
    await Taro.closeBLEConnection({ deviceId: state.deviceId! })
    log('已斷開連接')
  } catch (err: any) {
    log(`斷開異常: ${err.errMsg || err}`)
  }
  state.connected = false
  state.deviceId = null
  state.serviceId = null
  state.characteristicId = null
}

/**
 * 設置 Mock 模式（用於無硬件測試）
 */
export function setMockMode(enabled: boolean) {
  isMockMode = enabled
  log(`Mock 模式: ${enabled ? '開啟' : '關閉'}`)
}

/**
 * 獲取當前狀態
 */
export function getState(): BleState {
  return { ...state }
}
