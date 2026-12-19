# ESP32 固件說明

> **2026-11-20 定案**：硬體走**方案 C（SOL-48 電磁鐵版）**，
> 採購與驗收請以 [`docs/hardware-procurement-C.md`](../docs/hardware-procurement-C.md) 為準。
> 本頁只說明兩份固件的差異、接線與燒錄，不作為採購依據。

---

## 一、兩份固件（並存，互不覆蓋）

| 檔案 | 硬體 | 通道 | 驅動 | 狀態 |
|---|---|---|---|---|
| `braille_display.ino` | SG90 舵機 + 1 片 PCA9685 | 8（每格 1 舵機，**示意版**） | `Adafruit_PWMServoDriver` | ✅ 保留作**回退版**；只有「有字／無字」，不是真點陣 |
| `braille_display_solenoid.ino` | 5V 微型推拉電磁鐵 + 6 片 TPIC6B595 | **48（8 格 × 6 點）** | 48-bit shiftOut（無外部庫） | ✅ **方案 C 主力**；❌ 尚未實機燒錄／編譯驗證 |

SOL-48 與示意版相比：

- ✅ **完全不變**：BLE 服務 UUID `FFE0`、寫入 `FFE1`、幀格式 `[0xAA][len][data][checksum]`、
  `parseFrame()`、ACK/NACK notify（`FFE2`：`0x01` 成功／`0x00` 錯包）
- 🔄 **只改驅動層**：`refreshBrailleArray()` 由 8 路 PWM 改為 6 位元組移位輸出
- ➕ **新增**：分批鎖存（`STAGGER_MS 3`）、30 秒無新封包自動回落（`MAX_HOLD_MS`）、
  BLE 斷連立即回落、`SELF_TEST_MODE` 逐路自檢、可選 PWM 降流保持

---

## 二、依賴

| 固件 | 庫 | 安裝方式 |
|---|---|---|
| `braille_display.ino` | Adafruit PWM Servo Driver Library | Arduino IDE 庫管理員搜尋「Adafruit PWM」 |
| `braille_display_solenoid.ino` | **僅 ESP32 BLE Arduino** | 安裝 ESP32 開發板支援後內建，**不需外部庫** |
| 兩者 | Arduino IDE + ESP32 開發板支援 | 燒錄用；本專案工作機目前沒有 `arduino-cli`，需到校內電腦執行 |

> 開發板選 `ESP32 DevKit V1`；串口 `115200`。

---

## 三、接線

### 3.1 SOL-48（方案 C，主力）

詳圖見 [`docs/solenoid-wiring.svg`](../docs/solenoid-wiring.svg) ／ `.png`。

| ESP32 | 經 74AHCT125 → | 目的 |
|---|---|---|
| GPIO25 | 1A→1Y | SER IN（第 1 片） |
| GPIO26 | 2A→2Y | SRCK（6 片並聯） |
| GPIO27 | 3A→3Y | RCK（6 片並聯） |
| GPIO14 | 4A→4Y | G / OE（低有效） |
| GND | 全部共地 | |
| VIN | 5V 6A 電源 | |

- **⚠️ 74AHCT125 不可省**：TPIC6B595 在 5V 供電時 `VIH ≈ 3.8–4.7V`，
  ESP32 GPIO 只有 3.3V，直驅會丟位。74AHCT125 的 `1G~4G` 接 GND、`VCC` 接 5V。
- `SRCLR` 以 10k 上拉 5V（不復位，靠軟體鎖存全 0）；`G / OE` 亦上拉，
  上電保持禁用直到初始化完成。
- 第 n 片 `SER OUT` → 第 n+1 片 `SER IN`；電磁鐵一端共接 +5V，另一端接 TPIC 開漏輸出。
- **所有 GND 共地；電磁鐵 5V 直接由配電排供電，絕不由 ESP32 3.3V 取電。**

### 3.2 SG90 示意版（回退用）

| ESP32 | PCA9685 |
|---|---|
| GPIO21 | SDA |
| GPIO22 | SCL |
| 3.3V | VCC |
| GND | GND |

舵機電源走 PCA9685 `V+`（外接 5V），不要由 ESP32 3.3V 供電。

---

## 四、與小程序協議對應

| 項目 | 小程序（`protocol.ts` / `ble.ts`） | 兩份固件 |
|---|---|---|
| 服務 UUID | `0000FFE0-0000-1000-8000-00805F9B34FB` | `SERVICE_UUID` |
| 寫入特徵 | `0000FFE1-0000-1000-8000-00805F9B34FB` | `CHAR_WRITE_UUID` |
| 狀態回傳 | 設定頁「最後封包」／BLE 訂閱 | `0000FFE2-...` notify（`0x01` / `0x00`） |
| 幀格式 | `[0xAA][len][data][checksum]` | `parseFrame()` |
| 點位 | `bit0=點1 … bit5=點6`，每 byte 低 6 位 = 1 格 | `ch = cell*6 + dot`（0..47） |

SOL-48 通道映射：`chip = ch / 8`（0..5）、`q = ch % 8`；
邊界會切在格子中間，**不可按「每片管幾格」分板**。

---

## 五、燒錄與驗收

1. **先做第 0 批單片驗證**：只接 1 片 TPIC6B595 + 74AHCT125 + 2 顆電磁鐵，
   設 `SELF_TEST_MODE 1`，確認 8 路逐路點亮、3.3V→5V 整形不丟位。
2. 實測級聯順序：若點序相反，改 `CHAIN_MSB_FIRST`／`MAP_MSB_FIRST` 為 `0`。
3. 全機接好後設回 `SELF_TEST_MODE 0`，依
   [`docs/hardware-procurement-C.md`](../docs/hardware-procurement-C.md) §6 勾選表逐項驗收。
4. ⚠️ `MAX_HOLD_MS` 預設 30000 ms，對盲聾方摸讀可能偏短；
   實摸一屏後再調整，並同步量測線圈溫升。
5. **回退**：燒錄前備份現有 `.ino`；若 SOL-48 驗證失敗，
   改燒 `braille_display.ino` 仍可驗證 BLE 協議鏈路（但只有 8 格示意）。

---

## 六、舊說明更正

舊版本頁寫「完整盲文方案需 3 片 PCA9685 級聯（0x40/0x41/0x42）」——
那是**舵機版 B 方案**的做法，已不適用。方案 C 用 6 片 TPIC6B595 + 3 條 GPIO，
PCA9685 整組拿掉。舵機版 BOM 仍保留在
[`docs/hardware-bom-full.md`](../docs/hardware-bom-full.md) 供對照，但**不是本次採購依據**。
