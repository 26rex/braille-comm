# 盲聾人士遠程語音溝通系統 - 微信小程序端

> **產品需求文件**：[PRD.md v2.0（2026-11-18）](PRD.md) — 現況規格書，含 28 條 FR、Given/When/Then 驗收、合規未閉合項、風險登錄與需求追蹤矩陣
> **介面設計**：[版面與功能分佈重設計（已落地）](docs/ui-layout-redesign.html) · [四款視覺風格提案](docs/ui-style-proposals.html)

## 畫面配置（2026-11-18 重構）

通話頁改為 **雙軌對話**：`01 聽（轉寫）→ 流向 → 02 讀（盲文點陣）→ 底部固定操作帶（回）`，視覺風格為 **C 青瓷·靜謐**（全域設計 token 在 `src/app.scss`）。技術診斷、歷史、雲同步、BLE、反饋全部移到獨立設定頁；底部導覽由 5 個 tab 收斂為 3 個（溝通／工具／科普）＋ 右側設定入口。

| 位置 | 功能 |
|---|---|
| 聽區 | 最近 2 段轉寫、**邊說邊出字的即時辨識區塊**（逐字流式時逐字刷新；降級時預設前 4 輪 0.8 秒、之後 1.5 秒刷新，可在設定 → 語音服務選 快／標準／省額度，帶游標）、重聽最近一段（TTS）、複製全部轉寫；**語音輸入／鍵盤打字二選一**（鍵盤模式：Textarea + 大鍵送出，走同一條清洗 → 盲文 → BLE 鏈路） |
| 讀區 | 8 格大字點陣、**說話中同步顯示草稿盲方預覽**（只畫在螢幕、不定稿不發 BLE）、手動上／下一屏、暫停／繼續輪播、點方查閱點位與聲韻調、放大閱讀模式、**硬件顯示模式：整段／一次一字／一次一詞**（按 8 格分批送 BLE，可重播、播放中螢幕同步） |
| 回區 | 單顆常駐主鍵（移除兩段式）、可自訂常用語、六點鍵盤抽屜（盲聾方不必跳頁即可回話） |
| 設定頁 | 通道診斷／URL／令牌、**逐字流式開關與 APPID**、簽名服務檢測、近實時開關、處理日誌、常用語自訂、對話記錄與雲同步、BLE 與封包、反饋、減少動態效果 |

既有的 `asr`／`tts` 雲函數與 ASR／TTS／BLE／盲文編碼邏輯未改；**逐字流式所需的 `asr-sign` 雲函數、`/asr-sign` 網關路由、密鑰與 APPID 已於 2026-11-18 部署並實測通過**，詳見第十節。

> **讀區排版約束**：8 格點陣由 `.braille-window .cell-tap { flex: 1 1 0; min-width: 0 }` 彈性平分，`.braille-cell--xl` 用 `width: 100%`，視窗加 `overflow: hidden` 兜底。**不要改回固定 rpx 寬**——視窗可用寬僅約 618rpx，固定 76rpx＋左右 4rpx 的 8 格會累加成 672rpx、溢出 54rpx。`node scripts/check-dist.mjs` 已加入這條版面回歸檢查。
>
> **逐字流式（2026-11-18 新增）**：預設走騰訊雲實時語音識別 WebSocket——`asr-sign` 雲函數只算簽名，
> 小程序直連 ASR，PCM 以 200ms／6400 bytes 的 1:1 實時率推流，`slice_type=1` 逐字刷新、
> `slice_type=2` 逐句定稿並發 BLE。連不上會**自動降級**回近實時分片，不會卡住錄音。
> 雲端一側（`asr-sign` 雲函數、`/asr-sign` 路由、密鑰與 APPID）已於 2026-11-18 部署並實測通過；
> 唯一剩下的前置條件是小程序後台 **socket 合法域名加 `wss://asr.cloud.tencent.com`**，
> 見 [`docs/cloud-asr-setup.md` 第十節](docs/cloud-asr-setup.md)。
>
> **降級模式邊界**：近即時分片是週期重送「迄今為止的完整 mp3」給一句話識別，不是逐字；
> 該模式下**只有按「停止並定稿」才發 BLE**（中間結果會被改寫，過早推到點顯機會抖動）。


基於 Taro 4 + React + TypeScript 的微信小程序，實現「語音識別 → 文本清洗 → 漢字轉盲文 → BLE 封包傳輸」全流程，讓盲聾人士透過觸覺盲文點陣接收遠端語音內容。

> **產品定位說明**：本項目不做小程序內自建視頻通話。盲聾人士無法感知視覺畫面，語音通道才是資訊入口；健聽方使用微信原生語音通話即可。小程序專注於「語音 → 觸覺盲文」這一不可替代的增量能力，同時避開 live-pusher 需企業主體與直播類目審核的平台限制。

## 快速開始

```bash
npm install
npm run dev:weapp        # 開發模式（watch）
npm run build:weapp      # 生產編譯
npx esbuild tests/core.test.ts --bundle --platform=node --format=esm --outfile=/tmp/core.test.mjs && node /tmp/core.test.mjs   # 核心鏈路單元測試（76 項）
node tests/asr-sign.test.mjs  # 簽名演算法（18 項）
```

> 測試請用 `bun tests/core.test.ts`。`npx ts-node tests/core.test.ts` 會因 ESM 模組解析
> 報 `ERR_MODULE_NOT_FOUND`；若必須用 ts-node，需補
> `--compiler-options '{"module":"CommonJS","target":"ES2020","esModuleInterop":true}'`。

用微信開發者工具導入項目根目錄（`project.config.json` 已配置，`appid` 為 `wx39793fbf205cfd35`）。

### 同聲傳譯插件的開關

`app.json` 預設**不宣告**同聲傳譯插件，避免未授權時模擬器啟動失敗
（報錯：`Plug in is not authorized to use` / `user uin can not visit app`）。

| 情況 | 做法 |
|---|---|
| 還沒有插件授權（含**教育版**） | `bun run dev:weapp`：編譯期就不載入插件，通話頁直接顯示「近實時雲函數識別」，連 `requirePlugin` 都不會呼叫 |
| 已在小程序後台申請通過 | `bun run dev:weapp:si`（等同 `ENABLE_WECHAT_SI=1`）啟用實時識別 |

開關由 `config/index.ts` 的 `defineConstants` 注入 `__ENABLE_WECHAT_SI__`，與 `app.config.ts` 的
`plugins` 宣告條件共用同一個環境變數，不會出現「宣告了插件卻沒宣告開關」的錯位。
插件與識別通道的技術狀態改在「設定與診斷」頁查看；通話頁只顯示白話狀態（見上方「畫面配置」）。

**完整申請流程、版本對齊、報錯對照表見 [`docs/wechat-si-plugin.md`](docs/wechat-si-plugin.md)。**

> ⚠️ 申請前先確認主體類型：據微信開放社區官方回覆，同聲傳譯插件**僅對企業主體開放**，
> 個人主體即使開發版能調用，正式版也會因主體資質校驗失敗。個人主體請直接走通道 B。


## 項目結構

```
braille-comm/
├── config/                 # Taro 編譯配置（defineConstants 注入環境常數）
├── src/
│   ├── pages/              # 6 頁
│   │   ├── call/           # 溝通頁：雙軌對話（聽／讀／回）、逐字流式、草稿盲方
│   │   ├── settings/       # 設定與診斷：語音服務／記錄／常用語／BLE／反饋／輔助顯示
│   │   ├── input/          # 完整六點輸入器（解碼 → 選字 → TTS）
│   │   ├── braille/        # 文字 → 盲文編碼驗證頁
│   │   ├── device/         # BLE 掃描／連接／Mock／封包調試
│   │   └── intro/          # 盲文科普與點位反查
│   ├── components/         # BrailleCell、BrailleKeyboard、TabBar、GuideModal
│   ├── services/
│   │   ├── asr.ts          # 真實錄音＋近實時分片／整段識別、TTS（無 Mock）
│   │   ├── asrStream.ts    # 逐字流式：簽名 → WebSocket → PCM 推流 → slice_type
│   │   ├── h5Mic.ts        # H5 網頁版麥克風：getUserMedia → PCM 16k → WAV
│   │   ├── micBridge.ts    # 開發者工具用的本機麥克風橋接 client（127.0.0.1:8765）
│   │   ├── hwSteps.ts      # 硬件 8 格分批（整段／一次一字／一次一詞，純函數）
│   │   ├── hwDisplay.ts    # 硬件播放器（BLE 逐幀寫入、停留、暫停、重播）
│   │   ├── cloud.ts / ble.ts / protocol.ts
│   │   ├── braille.ts / braille-decode.ts / pinyin.ts / textClean.ts
│   │   └── ...             # 詳見 PRD §14.3
│   ├── dict/braille-dict.ts # 聲母／韻母／聲調／標點點位詞典
│   └── app.scss            # C 青瓷·靜謐全域設計 token
├── scripts/serve-h5.mjs    # H5 網頁版本地伺服器（電腦麥克風用）
├── scripts/mic-bridge.mjs  # 本機麥克風橋接（ffmpeg → 雲端 /asr，開發者工具模擬器用）
├── cloudfunctions/         # asr、tts、asr-sign、history、stats、feedback
└── tests/
    ├── core.test.ts        # 核心鏈路 76 項
    └── asr-sign.test.mjs   # 簽名演算法 18 項
```

## 核心數據流

```
語音/文字 → cleanText 清洗 → textToPinyin 拼音 → encodeText 盲文六點位編碼
        → cellsToBytes 字節化 → packFrame 封包 [0xAA|len|data|checksum]
        → BLE writeData → ESP32 解幀 → PWM 驅動舵機盲文點陣
```

## 硬件顯示模式（一次一字／一次一詞）

盲文轉換完成後，`hwSteps.ts` / `hwDisplay.ts` 會按所選模式把盲方切成「一步」，逐幀送到 8 格點顯機：

| 模式 | 一步是甚麼 | 每步停留 |
|---|---|---|
| 整段 | 整段文字，8 方一屏 | 3 秒（與螢幕輪播同步） |
| 一次一字 | 一個漢字（或一個標點）的盲方 | 設定值，預設 2.5 秒 |
| 一次一詞 | 一個詞的盲方（由 `encodeFullDetail` 分詞；詞長 > 8 方自動詞內分屏） | 設定值 × 1.5，預設 3.8 秒 |

- 每幀 payload **固定 8 方**、不足補空方（固件 `parseFrame()` 只覆寫 payload 內的格，不補零會殘留上一詞的點）。
- 播放中「讀」區的 8 格視窗會同步顯示硬件那一屏，並標出「第 i/n 步：詞」；暫停／繼續輪播會同時暫停硬件播放。
- 一次一字時，數字步／字母步會各自補回數號 (3,4,5,6)／字母號，單獨一方不會被讀成聲母。
- 可切換模式即時重播、按「重播」再送一次；停留時間在「設定 → 輔助與顯示 → 硬體步進停留」調整（1.5／2.5／4 秒）。
- 未連接點顯機時只同步螢幕，並在日誌記一次「點顯機未連接」。
- 沒有 `Intl.Segmenter` 的 JS 引擎會用 `src/dict/common-words.ts` 常用詞表做最大匹配分詞，不會退化成逐字。

## 硬件材料

> **2026-11-20 定案：直接採用方案 C（SOL-48，5V 微型推拉電磁鐵 + 6 片 TPIC6B595）。**
> 下單與驗收一律以 [`docs/hardware-procurement-C.md`](docs/hardware-procurement-C.md) 為準；
> 下列舵機版 BOM 僅供對照，**不是本次採購依據**。
> 48 路固件 [`firmware/braille_display_solenoid.ino`](firmware/braille_display_solenoid.ino)
> 與接線／機構圖已備妥，但尚未實機燒錄驗證。

- **[方案 C 採購與開發執行單](docs/hardware-procurement-C.md)**：分批採購清單、`74AHCT125` 電平轉換、
  三種不要買的電磁鐵、上電驗收勾選表、風險與回退
- **接線圖／機構剖面**：[`docs/solenoid-wiring.svg`](docs/solenoid-wiring.svg) ／
  [`docs/solenoid-mechanism.svg`](docs/solenoid-mechanism.svg)
- **固件說明**（兩版對照、GPIO、燒錄與回退）：[`firmware/README.md`](firmware/README.md)
- 舵機版（8 格 × 6 點 = 48 通道）完整 BOM、配線、電源計算：
  [`docs/hardware-bom-full.md`](docs/hardware-bom-full.md)
- 硬件示意圖（可直接放教材）：[`docs/hardware-diagram.svg`](docs/hardware-diagram.svg) ／
  [`docs/hardware-diagram.png`](docs/hardware-diagram.png)
- 3D 打印模型（OpenSCAD 參數式 + 7 個 STL + 預覽圖）：[`cad/README.md`](cad/README.md) ／
  [`cad/braille_display_48.scad`](cad/braille_display_48.scad)
- 組裝爆炸圖：[`docs/assembly-exploded.svg`](docs/assembly-exploded.svg) ／
  [`docs/assembly-exploded.png`](docs/assembly-exploded.png) ／
  [`cad/preview/exploded.png`](cad/preview/exploded.png)（3D 爆炸渲染）
- **3D 模型尺寸審查**：[`docs/dimension-audit.md`](docs/dimension-audit.md) ／
  [`cad/check_dimensions.py`](cad/check_dimensions.py)。
  結論：盲文點陣尺寸合規；機構裝配 9 項不合格，**現有 STL 僅供概念驗證，勿直接列印組裝**
- **SG90 替代執行器選型**：[`docs/actuator-alternatives.md`](docs/actuator-alternatives.md)。
  推薦 5V 微型推拉電磁鐵 + 6 片 TPIC6B595（電源 5V 20A → 5V 6A），BLE 協議不用改

## BLE 通訊協議

| 幀頭 | 長度 | 數據段 | 校驗位 |
|------|------|--------|--------|
| 0xAA | N（1字節） | 盲文編碼（每字節低6位=1個盲文單元） | (長度+數據累加和) & 0xFF |

- 服務 UUID：`0000FFE0-0000-1000-8000-00805F9B34FB`
- 寫特徵值 UUID：`0000FFE1-0000-1000-8000-00805F9B34FB`
- 每幀最多 20 字節數據段，超出自動分段

## 語音能力：雲函數雙通道（無 Mock）

小程序基礎庫本身沒有識別能力，`RecorderManager` 只能錄音。識別與合成都跑在騰訊雲 CloudBase
雲函數上，**入口有兩種**（學校未認證時預設走 A）：

```
A) HTTP URL 直調（預設，不需學校認證）
   近實時模式（預設開啟）：onFrameRecorded 分片錄音 → 預設前 4 輪每 0.8 秒、之後每 1.5 秒重送
     「目前為止的完整 mp3」→ wx.request POST 二進位 → /asr
     → 灰色文字持續刷新 → 停止時定稿成正式段落 → 盲文 → BLE
   整段模式（可切回）：錄音 mp3(16k) → POST /asr 一次 → 段落文字 → 盲文 → BLE
   快捷回覆 → POST /tts → base64 mp3 → 播放

B) wx.cloud（學校已認證；在「改 URL」填 __CLOUD__ 即自動切回）
   錄音 → 雲存儲 uploadFile → callFunction asr → 騰訊雲一句話識別
```

| 能力 | 通道 | 前置條件 |
|------|------|----------|
| 真流式實時識別（可選增強） | 同聲傳譯插件 `getRecordRecognitionManager()` | 企業主體 + 插件授權 + `dev:weapp:si` |
| 近實時分片識別（教育版主力） | `onFrameRecorded` + 預設前 4 輪 0.8 秒、之後 1.5 秒重送 `/asr` | HTTP 網關通道 + 密鑰；不需插件、不需學校認證 |
| 整段錄音識別（可切回） | `asr` 雲函數 | HTTP 網關路由／或雲開發開通 + 密鑰 |
| 語音播報（主力） | `tts` 雲函數 | `/tts` 路由／或雲開發開通 + 密鑰 |

**預設路徑是「近實時分片識別」**：點「開始語音溝通」直接進即時模式，不加載插件；
邊說邊刷新灰色文字（約每 1.5 秒；可調），按「停止並定稿」才把文字寫成正式段落並轉盲文、發 BLE。
通道列右側「即時：開／關」可切回整段錄音（錄音中不可切）。看到「插件不可用」是教育版的
正常狀態，不是錯誤。通道列的「說明」顯示實際數據流，「改 URL」／「令牌」可即時改網關地址與
`ASR_HTTP_TOKEN`，「檢測」會打 GET /asr 健康檢查；未連通時會攔下錄音，不會白錄 60 秒。

> 這是**近實時**，不是 100ms 級真流式：教育版沒有插件，現有 `asr` 是**事件型雲函數**
> （一句話識別、請求／響應），所以做法是把「目前為止的完整音頻」週期性重送。
> CloudBase 平台本身已支援 WebSocket／SSE 的 HTTP 雲函數，但那要另建 WS 轉發函數，
> 不是現在這條 `/asr`。原理、成本、實測風險與真流式升級路線見
> [`docs/cloud-asr-setup.md`](docs/cloud-asr-setup.md) 第九節。

**畫面配置**：通話頁預設只顯示使用者需要的內容（語音狀態、轉寫段落、盲文點陣、快捷回覆）。
識別通道、網關 URL／令牌、通道檢測、處理日誌等技術資訊收在狀態列右側「設定」，點開才出現；
服務未連通時也只顯示白話提示，排查步驟留在「設定 → 說明」與本文件，不佔用一般畫面。

**請求體大小**：CloudBase 文字類請求體上限 100KB、其他類型 6MB，
所以錄音用 `application/octet-stream` 傳二進位，不用 JSON base64。

### 教育版（edu.weixin.qq.com）的注意事項

| 能力 | 教育版限制 |
|---|---|
| 第三方插件 | 後台**沒有插件管理入口** → 插件那條用不了 |
| `wx.cloud.*` | **未認證學校不可用**（官方老師指南能力表）→ 所以改走 HTTP URL。另有實測佐證：本環境 `DescribeEnvs` 實測 `Source=qcloud`／`EnvChannel=qc_console`（騰訊雲控制台側建立），與小程序 AppID 無綁定記錄，`callFunction` 直接回 `-601034` |
| HTTP 網關 / 雲函數 | 騰訊雲側資源，**不受學校認證影響** |
| `wx.request` 域名 | 模擬器可勾「不校驗合法域名」；**體驗版／真機強制校驗** `request 合法域名`，教育版可能沒有配置入口 |
| 正式上線 | 只能發「教育體驗版」，**不能正式發布、不能被檢索** |

### 部署狀態與驗收（URL 直調）

環境 `kyminip2627-d3gtxt01mb781d9b8`（**Region `ap-singapore`**）已建立；`asr`／`tts`／`asr-sign` 已用
`bash scripts/tcb.sh`（CLI 3.9.2）部署，`/asr`、`/tts`、`/asr-sign` 三條 HTTP 網關路由
與騰訊雲 API 密鑰、APPID 於 2026-11-18 實測皆已生效：

```json
{"ok":true,"msg":"asr HTTP 通道可用","maxBytes":3145728,"tokenRequired":false,"secretsConfigured":true}
{"ok":true,"msg":"asr-sign HTTP 通道可用","secretsConfigured":true,"appIdConfigured":true,"tokenRequired":false,"signTtl":300}
```

`GET /tts` 亦回 `"secretsConfigured":true`。**但健康檢查只查路由與密鑰**，不代表騰訊雲語音服務已開通、免費資源包已領取：

```bash
node scripts/verify-cloud-services.mjs          # 真實呼叫 ASR／TTS，分辨「未開通／額度用盡／密鑰錯誤」
```

首次開通服務與免費資源包的完整清單見 [`docs/cloud-asr-setup.md`](docs/cloud-asr-setup.md) 〇之三。
2026-11-18 實測全綠：TTS 真實合成 11808 bytes mp3、ASR 用該音訊回「你好，这是云端语音服务验证。」，
`POST /asr-sign` 亦成功回 5 分鐘有效的簽名 URL（詳見第十節）。

#### 資料庫與三支資料函數（2026-11-20）

`stats`／`feedback`／`history` 三支走同一條 HTTP 網關通道，資料存 **PostgreSQL**
（這個環境**未開通文檔型資料庫**，`cloud.database()` 一律回 `-501001 resource not found`，
所以改用內建 PG `postgres-bh637qp7`（SHARED 型，只能走 `@cloudbase/node-sdk` 的 `app.rdb()`，
PostgREST 風格 API），表為 `public.usage_stats`／`feedback`／`chat_history`）。
三支已於 2026-11-20 部署並實測通過（`stats` 回 `{"ok":true,"id":1}`、`feedback` 同、
`history` 的 save／list 皆回 ok），**但三條 HTTP 網關路由仍待於控制台建立**
（CLI 建不了，會回 `system internal domain`）。完整步驟與私隱限制見
[`docs/cloud-setup.md`](docs/cloud-setup.md)。

小程序端驗收：

1. 開發者工具 → 詳情 → 本地設置 → 勾「不校驗合法域名」（僅模擬器有效），清緩存後重新編譯
2. 「設定 → 語音服務」點「重新檢測」，通道與簽名服務都要顯示可達
3. 端到端實測（逐字流式）：「溝通」頁主鍵「按一下開始說話」→ 邊說邊出字、
   「讀」區同步顯示草稿盲方 → 停頓時該句定稿成正式段落並發 BLE；快捷回覆 → TTS 播報
   ⚠ 逐字流式在真機／體驗版需先配 `socket 合法域名`；沒配會自動降級近實時分片
4. 對照組：「設定 → 語音服務」關掉「逐字流式識別」，確認自動降級仍可用

日後若要輪換密鑰，詳見 `docs/cloud-asr-setup.md` 第三節：

```bash
cp scripts/.env.cloudbase.example .env.cloudbase
# 編輯 .env.cloudbase 填入新的 SecretId / SecretKey
bash scripts/push-fn-secrets.sh
curl https://kyminip2627-d3gtxt01mb781d9b8.service.tcloudbase.com/asr
```

`scripts/push-fn-secrets.sh` 會先預檢 `cloudbaserc.json` 註冊的每個函數是否都已部署，
再用 CLI 全域 `-y` 推送；`Operation cancelled`、`validation failed / skipped batch update`、
成功筆數不足一律判為失敗並自動還原設定檔，不會再「顯示完成但其實沒推」。
⚠ 新增雲函數時**一定要先 deploy 再推密鑰**：`config update fn --all` 只要發現一個函數不存在，
整批更新會被跳過（連舊函數也拿不到新值）。
若日後 `curl` 又回 `false`，先重跑推密鑰腳本，必要時才重新部署函數。

> ⚠️ 所有 `tcb` 指令仍要經 `bash scripts/tcb.sh …`：系統 yarn 全域的 **1.7.0**
> 缺 `--install-dependency`／`--deployMode`，會報 `unknown option`。

> 默認網關：`https://kyminip2627-d3gtxt01mb781d9b8.service.tcloudbase.com`
> （實測 `<env>.<region>.app.tcloudbase.com` 對此環境會回 `INVALID_ENV`，不要用）
> 換環境：`TARO_APP_ASR_HTTP_BASE=https://<env>.service.tcloudbase.com bun run dev:weapp`
> 填 `__CLOUD__` 到「改 URL」可切回 B 通道。完整流程、踩坑記錄與報錯對照表見 `docs/cloud-asr-setup.md`。

### 插件（可選）

若要加上實時識別，見 `docs/wechat-si-plugin.md`（含主體類型判斷與報錯對照表）。
教育版無法使用；正式版的非個人主體可申請。

## 常見問題：`Page "pages/call/index" has not been registered yet.`

先跑這個，確認磁碟上的產物是不是好的：

```bash
node scripts/check-dist.mjs
```

它會檢查 `app.json` 的每個頁面是否四件檔案齊全、是否有 `Page()` 呼叫、
各個 JS chunk 是否存在且語法正確。若顯示「✅ 產物完整」，那問題**不在代碼，在開發者工具**：
最常見是 Taro watch 重寫 `dist/` 的瞬間，工具自動編譯讀到半成品，
或工具快取了上一版 `app.json`。依序處理：

1. 開發者工具 →「清緩存」→「全部清除」
2. 確認**匯入的是項目根目錄**（`.../braille-comm`），不是 `dist/`
3. 檢查「自定義編譯模式」的啟動頁面是否在 `app.json` 的 `pages` 裡
4. 點一次「編譯」重新載入

`project.config.json` 已加 `ignoreDevUnusedFiles` / `ignoreUploadUnusedFiles: false`，
避免工具做依賴分析時把 Taro 動態 require 的檔案剔除，間接造成頁面註冊失敗。

### 如果首個紅字是 `ReferenceError: process is not defined`

這不是頁面註冊問題，是 **app.js 在模組載入階段就拋錯**，`App()` 沒執行，
所以後面所有頁面都註冊不了。成因：在 `src/` 裡寫了 `process.env.TARO_APP_XXX`
這類自訂環境變量——webpack 只會替換 Taro 內建的 `process.env.TARO_ENV`，
自訂變數會原樣留在產物裡，而小程序運行時根本沒有 `process` 物件。

已修正：環境 ID 改由 `config/index.ts` 的 `defineConstants` 注入 `__CLOUD_ENV_ID__`，
並用 `typeof` 防禦讀取；`src/` 其餘地方改用 `Taro.getEnv() === 'WEAPP'`，
不再有裸 `process` 引用。`TARO_APP_CLOUD_ENV=xxx bun run dev:weapp` 這個覆寫方式仍然可用。

> ⚠️ 改過 `config/index.ts` 後，**正在跑的 watch 必須重啟**才會讀到新設定
> （設定在 CLI 啟動時載入並快取）。不重啟也安全，會退回內建的環境 ID，
> 但環境變量覆寫不會生效。

`node scripts/check-dist.mjs` 現在也會掃描 `src/` 是否有裸 `process.env`，防止再犯。

## 常見問題：開發者工具（模擬器）按了主鍵卻錄不到音

**結論：模擬器本身不會採集麥克風（官方限制）；要用麥克風有三條路——手機用「真機調試／預覽」，電腦可用「本機麥克風橋接（`npm run mic-bridge`，直接留在開發者工具）」，或「H5 網頁版（瀏覽器）」。**
在模擬器按語音鍵時：逐字流式會先因騰訊雲即時識別額度（4004）或連線失敗降級到近實時，5 秒內沒有任何文字就自動收尾並提示「模擬器不採集麥克風」，不會一直停在「正在辨識…」。
微信開放社群的官方回覆是：模擬器右上角出現小喇叭只代表「開始採集」的模擬狀態，
不會真的收到音；`onFrameRecorded` 的幀回調與 `PCM + frameSize` 分片在模擬器也不可靠。
本專案三種模式都靠音訊幀推流，所以在模擬器上「按了有反應、但永遠識別不出字」是正常現象。

依序檢查：

1. **通道閘門**：`cloudStatus === 'fail'` 或通道為 `none` 時，主鍵會直接彈
   「語音辨識暫時不可用」，**連 `recorder.start()` 都不會呼叫**。
   先到「設定 → 語音服務 → 重新檢測」，`/asr` 與 `/asr-sign` 都要顯示可達。
2. **模擬器網路**：開發者工具 → 詳情 → 本地設定 → 勾「不校驗合法域名」（僅模擬器有效），
   清緩存後重新編譯。逐字流式另需 `wss://asr.cloud.tencent.com` 的 socket 合法域名，
   沒配會自動降級近實時分片。
3. **macOS 麥克風**：系統設定 → 隱私權與安全性 → 麥克風 → 允許「微信開發者工具」；
   但即使允許，模擬器回傳的仍非真實音訊，只能驗證流程不能驗證識別率。
4. **真正收音**：工具上點「真機調試」或「預覽」用手機掃碼；真機／體驗版強制校驗
   request 與 socket 合法域名，教育版需在小程序後台補齊。

主鍵在「啟動中／收尾中／識別中」會顯示轉圈與對應文案（見 `pages/call`），
20 秒沒等到 `onStart` 會自動解除並提示重試，避免看起來像卡死。

## 電腦／手機麥克風：三種環境怎麼用

| 環境 | 能不能用麥克風 | 怎麼用 |
| --- | --- | --- |
| 手機（微信內） | ✅ `wx.getRecorderManager` | 開發者工具點「真機調試」或「預覽」掃碼；第一次會彈微信私隱授權＋麥克風授權（被拒會彈「去設定」引導開啟） |
| 電腦瀏覽器（Chrome／Safari） | ✅ `getUserMedia`（H5 網頁版） | `npm run build:h5` → `npm run serve:h5` → 開 `http://localhost:10086` → 按「開始說話」時允許麥克風 |
| 開發者工具模擬器 | ✅ 經「本機麥克風橋接」用電腦麥克風 | 另開終端機 `npm run mic-bridge`，再在模擬器按「開始說話」 |
| 開發者工具模擬器（未開橋接） | ❌ 模擬器本身不採集麥克風（官方限制） | 會提示去啟動橋接；或先用「鍵盤打字」 |

### 麥克風權限／裝置引導彈窗（未開權限時自動提示）

按下語音鍵前後，遇到麥克風不可用會彈自訂引導視窗（`src/pages/call` 的 `micGuide`，由 `ensureRecordReady()`／`micIssueFromMessage()` 分類）：

| 情況 | 視窗內容 | 主鍵 |
| --- | --- | --- |
| 微信 `scope.record` 未開 | 「麥克風權限未開啟」說明 | **去設定** → `wx.openSetting()`；開了返回會自動繼續錄音，未開就留在視窗再提示 |
| 未同意微信私隱保護指引 | 「需要同意私隱保護指引」 | **再試一次** → 重走 `requirePrivacyAuthorize()` |
| 系統層未允許（iPhone／Android） | 系統設定路徑步驟（iPhone：設定 → 微信 → 麥克風；Android：應用程式 → 微信 → 權限） | **重試** |
| 瀏覽器封鎖麥克風（H5） | 依瀏覽器顯示步驟（Chrome／Safari／Firefox／Edge） | **重試**；另外監聽 `navigator.permissions` 的 `microphone`，用戶改回允許即自動關掉並重新開始 |
| 非 https／localhost（H5） | 「需要用 https 或 localhost 開啟」 | **知道了**（次鍵：用鍵盤打字） |
| 找不到麥克風／被佔用 | 裝置提示 | **重試**（次鍵：關閉） |
| 開發者工具橋接未開 | 顯示 `npm run mic-bridge` 指令 | **重試**（次鍵：用鍵盤打字） |

「收不到音訊／沒有識別到語音」屬收音問題，不會彈權限視窗（只出 toast／自動收尾），避免誤導。

### 開發者工具模擬器的電腦麥克風（本機麥克風橋接）

```
npm run mic-bridge              # 127.0.0.1:8765；預設麥克風裝置 :0
MIC_DEVICE=":1" npm run mic-bridge   # 換麥克風（ffmpeg -list_devices 的 audio 編號）
```

- `scripts/mic-bridge.mjs` 用 ffmpeg（avfoundation）錄 Mac 麥克風 → 16k／16bit／單聲道 → 每 0.8s（前 4 輪）／1.5s 轉 WAV POST 雲端 `/asr`，並提供 `/ping`、`/start`、`/text`、`/stop`。
- 模擬器（`platform === 'devtools'`）按「開始說話」時，`asr.ts` 先 `pingMicBridge()`；在跑就改走橋接（`src/services/micBridge.ts`，`wx.request` 到 `http://127.0.0.1:8765`，`dist/project.config.json` 的 `urlCheck` 已 false），不在跑就提示去啟動。
- 已實測：開發者工具模擬器按鍵 → 橋接收音（Mac 麥克風）→ 邊說邊出字 → 停止定稿 → 盲文／硬件步進；與真機、H5 走同一條「段落 → 盲文 → BLE」鏈路。
- 橋接只在本機（127.0.0.1）聽；真機手機用唔到（手機要用返微信錄音）。

### H5 網頁版（電腦麥克風）

```
npm run build:h5     # 產出 dist-h5/（不動 weapp 的 dist/）
npm run serve:h5     # http://localhost:10086（可用 H5_PORT=9000 換埠）
```

- 瀏覽器要求安全來源：`http://localhost` 或 `https://`（手機瀏覽器要部署到 https）。
- 收音：Web Audio（getUserMedia → AudioContext → ScriptProcessor）→ 降到 16k／16bit／單聲道 → 轉 WAV（`src/services/h5Mic.ts`）。
- 識別：與 weapp 共用 `/asr` HTTP 網關；雲函數依檔頭（RIFF/WAVE）自動切 `VoiceFormat: 'wav'`，其餘沿用 mp3。
- 近實時：H5 用「週期重送目前為止的 WAV」實作，節奏同 weapp（快／標準／省額度）；15 秒完全沒文字會自動收尾，最長 60 秒。
- 已用 Chrome（含 macOS 麥克風）自動化實測：邊說邊出字 → 停止定稿 → 編碼 58 單元／8 屏 → 一次一詞 12 步。
- Safari／手機瀏覽器未實測。

## 功能清單

完整需求與驗收標準見 [PRD.md v2.0](PRD.md) §6（FR-01～FR-28）。

| 功能 | 狀態 | PRD |
|---|---|---|
| 逐字流式識別（WebSocket，邊說邊出字） | ✅ 雲端已實測；⚠ 真機待驗 | FR-01 |
| 連不上自動降級近實時分片 | ✅ 已實作 | FR-02 |
| 近實時分片（預設前 4 輪 0.8s、之後 1.5s；可選快／標準／省額度；中間請求 5s 逾時）／整段錄音 | ✅ 可切換 | FR-03／04 |
| 語音合成播報、重聽最近一段 | ✅ | FR-05／12 |
| 文字清洗、段落化、即時文字醒目區塊 | ✅ | FR-06 |
| 漢字 → 盲文六點位（含分詞連寫、標點） | ✅ 407 音節全覆蓋 | FR-07 |
| 阿拉伯數字／拉丁字母 → 盲文（數號 `3,4,5,6` + a~j；大小寫字母號；全形數字轉半形） | ✅ 76 項測試＋工具實測 | FR-31 |
| 跨環境麥克風：手機微信（私隱＋scope.record 授權）、電腦瀏覽器（H5 getUserMedia → WAV → /asr） | ✅ Chrome 真麥克風實測 | FR-33 |
| 8 格點陣、翻屏、暫停輪播、點方查閱、放大閱讀 | ✅ | FR-08／10／11 |
| 說話中草稿盲方（只畫螢幕、不發 BLE） | ✅ | FR-09 |
| 常用語快捷回覆（可自訂，上限 12 句） | ✅ | FR-13／21 |
| 六點鍵盤抽屜／完整輸入器 → TTS 回話 | ✅ | FR-14／15 |
| BLE 封包、掃描連接、Mock、最後封包 | ✅ 協議完成，硬件待到位 | FR-16／17 |
| 設定頁六區、通道診斷、逐字流式開關與 APPID | ✅ | FR-18／19 |
| 對話記錄本機 50 條、雲端同步可選（預設關） | ✅ | FR-20 |
| 減少動態效果、重看引導、對話記錄、反饋、統計 | ✅ | FR-22／25／26 |
| 盲文科普、編碼驗證頁、開場引導 | ✅ | FR-23／24 |
| 48 點硬件 BOM／示意／固件 | ◐ STL 待重繪，勿直接列印組裝 | FR-27 |
| 全標調／按需標調切換 | ⭕ 待辦 | FR-28 |
| 鍵盤打字輸入（與語音共用轉盲文鏈路） | ✅ 開發者工具自動化實測 | FR-29 |
| 硬件顯示 整段／一次一字／一次一詞（8 格分批 BLE、可暫停／重播） | ✅ 開發者工具 Mock BLE 實測 | FR-30 |

> **勘誤**：舊版曾寫「尚未實現分詞連寫與標點盲文」，與 `docs/braille-standard-checklist.md`
> 及實作不符，實際**已實作**；待辦是「按需標調」與 `y/w` 簡化對照。

## 盲文標準依據

點位表依據 **《國家通用盲文方案》（教育部 2018 發布）**，與 GB/T 15720-2008 現行盲文方案一致，
另依 GB/T 15720-2008 §4.4（數號及阿拉伯數字）、§4.1（字母）補上數字與拉丁字母：

- 阿拉伯數字：數字串前加**數號**（點位 3,4,5,6），1~9、0 依次用 a~j 的點位；全形數字 `０-９` 自動轉半形；數字與相鄰漢字／字母之間補空方，避免數字方被讀成聲母；日期／時間的 `-`、`:` 用連接號 (3,6)。
- 拉丁字母：小寫前加**小寫號** (5,6)、大寫前加**大寫號** (6)；同類字母連寫只加一次字母號。
- 「一次一字」硬件模式下，每位數字／字母都補回數號／字母號，單獨一方不會被摸成聲母。
- 小數點 `.`、`/`、`%` 暫時未有對應的標準點位（遇到會略過，並令下一段數字重新加數號）。

完整校驗清單見 `docs/braille-standard-checklist.md`。

## 已知限制

1. 盲文採**全標調**；「按需標調」與 `y/w` 省寫規則尚未完整實作，見 `docs/braille-standard-checklist.md`
   （分詞連寫與標點盲文**已實作**，舊版寫「尚未實現」為誤，已更正）
2. ESP32 固件為 8 格示意版，完整 6 點位方案需 3 片 PCA9685 級聯（48 通道）；STL 裝配尺寸 9 項不合格，勿直接列印組裝
3. 本項目不內建視頻通話（盲聾用戶無法感知畫面），健聽方使用微信原生語音通話
4. 「近實時分片」預設刷新約 1.5 秒（另加雲端識別約 0.6~0.7 秒），60 秒會話約 35 次一句話識別調用（切「省額度」約 26 次）；
   **逐字流式（騰訊雲 WebSocket 實時識別）已實作並完成雲端實測**，詳見 `docs/cloud-asr-setup.md` 第十節：
   不需企業主體插件、不需 WS 雲函數轉發，但真機／體驗版受 `socket 合法域名` 限制；
   教育版後台若無該入口，系統會自動降級回近實時分片
5. 微信 `onFrameRecorded` 的 mp3 幀在不同基礎庫版本拼接後未必都能被騰訊雲解碼；
   若近實時模式連續報識別失敗，在「設定 → 語音服務」關掉近實時／逐字流式切回整段錄音即可
6. 逐字流式的 WebSocket 連線、PCM 推流與 `slice_type` 回傳尚未在開發者工具／真機實測；
   雲端一側（`GET`／`POST /asr-sign`、TTS→ASR 閉環）已全綠，端到端驗收腳本見 `PRD.md` §12.3
7. 騰訊雲 `16k_zh` 回傳**簡體**中文，轉寫段落會顯示簡體；盲文按拼音編碼，
   實測簡繁皆無未收錄字、不影響輸出（詳見 `docs/cloud-asr-setup.md` 〇之三）
8. 首次告知同意、雲同步前告知、反饋欄位去識別提示等**私隱文案尚未補齊**，
   詳見 `PRD.md` §10.3；完成前建議僅在教師監督下作課堂演示
