/**
 * BLE 數據封包協議
 * 幀格式：[幀頭 0xAA] [長度 N] [數據段 xN] [校驗和]
 * 幀頭標識 = 0xAA，長度為數據段字節數，校驗為長度+數據段累加和低 8 位
 */

export const FRAME_HEAD = 0xAA

/**
 * 將盲文編碼字節流封包
 */
export function packFrame(payload: Uint8Array): Uint8Array {
  const frame = new Uint8Array(3 + payload.length)
  frame[0] = FRAME_HEAD
  frame[1] = payload.length
  frame.set(payload, 2)

  let checksum = frame[1]
  for (let i = 0; i < payload.length; i++) {
    checksum = (checksum + payload[i]) & 0xff
  }
  frame[2 + payload.length] = checksum

  return frame
}

/**
 * 解幀（ESP32 端邏輯，此處供模擬器與測試使用）
 * @returns 解析出的數據段，幀不合法返回 null
 */
export function unpackFrame(frame: Uint8Array): Uint8Array | null {
  if (frame.length < 3) return null
  if (frame[0] !== FRAME_HEAD) return null

  const len = frame[1]
  if (frame.length < 2 + len + 1) return null

  let checksum = frame[1]
  for (let i = 0; i < len; i++) {
    checksum = (checksum + frame[2 + i]) & 0xff
  }
  if (checksum !== frame[2 + len]) return null

  return frame.slice(2, 2 + len)
}
