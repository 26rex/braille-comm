# 雲函數配置（識別 + 播報）：URL 直調 / wx.cloud 雙通道

本項目**不用 Mock**，也不自建伺服器。識別與合成都跑在騰訊雲 CloudBase 雲函數上，
只是**入口有兩種**：

```
A) HTTP URL 直調（預設，學校未認證也能用）
   錄音（RecorderManager，mp3 / 16k / 單聲道）
     → wx.request POST 二進位（application/octet-stream）
     → CloudBase HTTP 網關 /asr → 騰訊雲一句話識別
     → 文本 → 盲文編碼 → BLE
   快捷回覆 → POST /tts → base64 mp3 → 本地臨時檔 → 播放

B) wx.cloud（學校已認證時，把 HTTP base 清空即自動切回）
   錄音 → 雲存儲 uploadFile → callFunction asr → 騰訊雲一句話識別
```

**為什麼改走 URL**：官方《老師指南》能力表明確寫「未認證學校：不可用云开发」，
擋的是小程序端 `wx.cloud.*`；騰訊雲側的 CloudBase 環境、雲函數、**HTTP 網關**是獨立資源，
不受學校認證影響。所以學校認證過不了時，用 URL 直接喊同一個雲函數即可。
同聲傳譯插件仍是可選增強，只有 `bun run dev:weapp:si` 才會載入；看到「插件不可用」是正常狀態。

識別限制：單段 ≤ 60 秒、≤ 3MB；格式 mp3 或 wav（雲函數依檔頭 RIFF/WAVE 自動判斷；H5 網頁版錄的是 16k/16bit/單聲道 WAV，weapp 錄 mp3）。
**請求體**：CloudBase 對文字類請求體只給 100KB、其他類型 6MB，
所以錄音用二進位 `POST`（不走 JSON base64），`asr` 雲函數兩者都相容。

---

## 〇、目前進度（2026-11-11）

| 項目 | 狀態 |
|---|---|
| CloudBase 環境 `kyminip2627-d3gtxt01mb781d9b8`（體驗版，ap-shanghai） | ✅ 已建立 |
| `cloudbaserc.json`（envId + region + 三個函數定義） | ✅ 已配置 |
| `asr` / `tts` 雲函數支援 HTTP event、`secretsConfigured` 健康檢查 | ✅ 已重新部署（CLI 3.9.2） |
| `asr-sign` 簽名雲函數（逐字流式） | ✅ 2026-11-18 已部署並實測 |
| 小程序端 `wx.request` URL 通道、改 URL／令牌 UI、通道探測 | ✅ 已改好並重新編譯 `dist/` |
| HTTP 網關路由 `/asr`、`/tts`、`/asr-sign` | ✅ 三條皆已連通，GET 回 HTTP 200 |
| `tcb` CLI | ✅ 登入有效；統一走 `bash scripts/tcb.sh`（3.9.2） |
| 雲函數密鑰 `TENCENT_SECRET_ID / KEY` 與 `TENCENT_APP_ID` | ✅ 已配置（三個函數健康檢查皆 `secretsConfigured:true`） |
| 雲端端到端驗證（TTS→ASR 閉環、`POST /asr-sign` 真實簽名） | ✅ 2026-11-18 全綠 |
| 小程序端逐字流式實測 | ⏳ 只剩 `socket 合法域名` 設定與開發者工具／真機實測 |

---

## 〇之一、URL 直調狀態：密鑰已生效（2026-11-11 實測）

CLI 登入有效，`asr`／`tts` 已用 `scripts/tcb.sh`（3.9.2）重新部署；
兩條 HTTP 網關路由已連通，CAM 子用戶的騰訊雲 API 密鑰也已由
`scripts/push-fn-secrets.sh` 成功推送到兩個雲函數。

```bash
curl https://kyminip2627-d3gtxt01mb781d9b8.service.tcloudbase.com/asr
curl https://kyminip2627-d3gtxt01mb781d9b8.service.tcloudbase.com/tts
```

目前 `GET /asr` 回：

```json
{"ok":true,"msg":"asr HTTP 通道可用","maxBytes":3145728,"tokenRequired":false,"secretsConfigured":true}
```

`GET /tts` 回：

```json
{"ok":true,"msg":"tts HTTP 通道可用","maxText":150,"secretsConfigured":true}
```

健康檢查只回布林值，不會回傳或印出任何金鑰內容。

驗收順序：

1. **開發者工具**：詳情 → 本地設置 → 勾「**不校驗合法域名**」，清緩存後重新編譯
   - ⚠️ 這只對模擬器有效。**體驗版／真機一律強制校驗 `request 合法域名`**，
     需要把 `kyminip2627-d3gtxt01mb781d9b8.service.tcloudbase.com` 加進小程式後台；
     教育版若沒有「伺服器域名」配置入口，就只能走模擬器，或改用 H5 版（瀏覽器無此限制）。
2. 通話頁點「**重新檢測**」，看到綠色「雲函數通道連通」即可錄音。
   點「改 URL」可換網關地址；填 `__CLOUD__` 會切回 B 通道（`wx.cloud`）。
3. 端到端實測：錄音 → 段落文字；快捷回覆 → TTS 播報。

日後若要輪換密鑰：

```bash
cp scripts/.env.cloudbase.example .env.cloudbase
# 編輯 .env.cloudbase 填入新的 SecretId / SecretKey
bash scripts/push-fn-secrets.sh
curl https://kyminip2627-d3gtxt01mb781d9b8.service.tcloudbase.com/asr
```

腳本已改用 CLI 全域 `-y` 非交互模式；且會先預檢所有已註冊函數是否存在於雲端，
再要求 CLI 明確回報成功筆數等於註冊數。`Operation cancelled`、
`validation failed / skipped batch update`、成功筆數不足一律判為失敗（exit 1）並自動還原設定檔，
不會再「顯示完成但其實沒推」。
日後 `curl` 若又回 `false`，先重跑推密鑰腳本；必要時才重新部署函數。

> 預設網關：`https://kyminip2627-d3gtxt01mb781d9b8.service.tcloudbase.com`。
> 實測 `<env>.ap-shanghai.app.tcloudbase.com` 對這個環境會回 `INVALID_ENV`，不要用；
> 先前回 `INVALID_PATH` 代表環境有效、只差路由，現在路由已建，不應再看到。
>
> ⚠️ **所有 `tcb` 指令都要經 `bash scripts/tcb.sh …`**：系統 yarn 全域的 **1.7.0**
> 不認 `--install-dependency`／`--deployMode`，會報 `unknown option`；wrapper 會自動挑 3.x，
> 可用 `bash scripts/tcb.sh --version` 確認。
>
> 換環境：`TARO_APP_ASR_HTTP_BASE=https://<env>.service.tcloudbase.com bun run dev:weapp`
> （經 `config/index.ts` 的 `defineConstants` 注入，改過 config 要重啟 watch）。

---

## 〇之二、如果改回 wx.cloud 通道（學校已認證）

`wx.cloud.init` 只寫入環境設定，有時連環境沒導入都不會立刻報錯，所以旧的界面可能顯示「已就緒」，
直到上傳錄音／呼叫雲函數才失敗。通話頁的「重新檢測」會用 `callFunction asr {probe:true}`
（不下載、不調騰訊雲、不計 ASR 次數）真實驗證；沒設好會變紅並攔下錄音，不會讓你白錄 60 秒。
設定順序：工具列「雲開發」開通 → 導入騰訊雲環境（掃碼）→ 推密鑰 → 重新檢測。

---

## 〇之三、首次開通騰訊雲語音服務（**兩個控制台，都要開**）

`User is unopened! [appid: 1255878588] [biz: ASR_OneSentence]` 的根因不是密鑰或通道，
而是**主帳號尚未開通語音識別服務**。健康檢查的 `secretsConfigured:true` 只代表雲函數有密鑰，
不代表服務已開通。

| # | 要開通的產品 | 控制台 | 為何需要 |
|---|---|---|---|
| 1 | **語音識別 ASR** | `https://console.cloud.tencent.com/asr` | `asr` 雲函數調 `SentenceRecognition`（一句話識別）。這一個「立即開通」會同時打開錄音文件識別、**實時語音識別**、一句話識別、錄音文件極速版、語音流異步識別——日後要做真流式也不用再開一次 |
| 2 | **語音合成 TTS** | `https://console.cloud.tencent.com/tts` | `tts` 雲函數調 `TextToVoice`（快捷回覆、盲文輸入播報）。**這是另一個產品、另一個控制台，不會被 ASR 的開通帶到**；漏開的話語音播報會報同樣的 `User is unopened` |

**兩個控制台的操作都一樣**

1. 用**主帳號**登入（`appid: 1255878588` 那個）；CAM 子用戶 `workbuddy` 沒有開通服務的權限
2. 完成實名認證與人臉認證（已做過可跳過）
3. 勾「我已閱讀並同意《用戶協議》」→ 點**「立即開通」**
4. 「資源包管理」確認免費額度：ASR 每月 1 日自動發放；**TTS 的免費額度要在資源包管理頁領取**

**開通後不用做的事**：❌ 不用改 `.env.cloudbase`／重推密鑰、❌ 不用重新部署 `asr`／`tts`、
❌ 不用改程式或重新編譯。直接回小程序重新錄音即可。

**權限備註**：子帳號的 `QcloudASRFullAccess` + `QcloudTTSFullAccess` 是 API 呼叫權限，
與「主帳號開通服務」是兩件事；先開通服務，若仍失敗才回頭查 CAM 授權。

**費用提醒**：TTS 開通後預設開預付費、**後付費預設關閉**；ASR 免費額度耗盡會自動轉後付費。
課堂演示可在兩個控制台確認後付費開關，避免額度用盡後產生帳單。

### 開通後還要「領免費資源包」（TTS 必做）

服務開通 ≠ 有額度。2026-11-18 實測：`/tts` 已開通但仍回

```text
HTTP 500 {"ok":false,"msg":"The resource pack allowance has been exhausted, please check your resource pack."}
```

| 產品 | 免費額度 | 怎麼拿到 |
|---|---|---|
| 語音識別 ASR | 一句話識別每月 5000 次；實時識別每月 5 小時 | **當月首次開通當天立即發放**，之後每月 1 日自動發放，僅當月有效 |
| 語音合成 TTS | 基礎／精品音色 800 萬字符 | **必須到控制台手動領取**：語音合成控制台 → 資源包管理 → 免費領取「基礎/精品音色資源包」，領後 3 個月有效、一個帳號只能領一次 |

官方計費文件寫明：TTS 免費額度用盡且後付費關閉時會**直接停服**（不會偷扣費）；
要繼續用可買預付費包，或到「語音合成設置」開啟後付費（會產生帳單，課堂演示不建議）。

### 一鍵驗證（不要用健康檢查判斷服務開通）

`GET /asr`、`GET /tts` 只查路由與 `secretsConfigured`，查不到「服務未開通」與「額度用盡」。
真的調一次才準：

```bash
node scripts/verify-cloud-services.mjs
# 若 TTS 還沒修好，可先拿本機 mp3 單獨驗 ASR：
node scripts/verify-cloud-services.mjs --audio /path/to/voice.mp3
# 換環境／有令牌時：
ASR_HTTP_BASE=https://<env>.service.tcloudbase.com ASR_HTTP_TOKEN=xxx node scripts/verify-cloud-services.mjs
```

腳本會分辨 `User is unopened`（未開通）、`resource pack allowance`（額度）、`AuthFailure`（密鑰／權限），
並在 TTS 可用時**自動把合成音訊送進 ASR 做閉環驗證**；不印出任何密鑰或 base64 內容。

**最終驗證**：①通話頁「開始即時識別」說一句話 → 灰色文字出現；②點任一快捷回覆 → 聽到合成語音。
兩項都過才算完整可用。

### 識別結果是簡體，不影響盲文（2026-11-18 實測）

騰訊雲 `16k_zh` 回傳**簡體中文**：TTS 合成「你好，這是雲端語音服務驗證」，
ASR 閉環識別回「你好，这是云端语音服务验证。」。本專案介面是繁體，但
**盲文編碼走拼音而非字形**（`pinyin-pro` → 聲母／韻母／聲調 → 六點位），所以簡繁皆可：

| 輸入 | 未收錄字 | 盲文單元 |
|---|---|---|
| 簡體「你好，这是云端语音服务验证。」 | 無 | 45 |
| 繁體「你好，這是雲端語音服務驗證。」 | 無 | 43 |
| 簡體課堂句「大家好，现在开始上课，请同学们翻开书本。」 | 無 | 61 |
| 繁體課堂句「大家好，現在開始上課，請同學們翻開書本。」 | 無 | 63 |

單元數差異來自 `Intl.Segmenter` 分詞連寫的空方數量不同，**不是漏字**。
轉寫段落會顯示簡體；若在意港澳觀感，可在顯示層加一層簡繁轉換（需引依賴，
盲文輸出不會改變）。

---

## 一、教育版前置：學校認證

> **只走 URL 直調時，不需要本節，也不需要開發者工具裡設定雲開發。**
> 本節與第二節只適用於日後切回 B 通道（`wx.cloud`）。

**這一步不做，雲開發按鈕是灰的。**

微信小程序教育平台的官方能力表：

| 學校狀態 | 雲開發能力 |
|---|---|
| 未認證 | ❌ 不可用 |
| 已認證 | ✅ 可用（免費版） |

認證方式：登入 <https://edu.weixin.qq.com> → 左下角個人頭像 →「去認證」→ 按指引提交辦學資質。
認證後順帶解鎖：小程序數 500 → 10000、學生數 500 → 10000、體驗人數上限 50 → 500。

---

## 二、環境導入到小程序端（**你來做，要掃碼**）

關鍵差異：**騰訊雲側建立的環境，小程序端看不見**，要「導入」才能用。
（官方文檔：「在騰訊雲側創建的環境，在騰訊雲控制台內只支持開發 Web 端；
如果將環境轉換為小程序環境，則可在小程序端使用」）

前提：騰訊雲帳號與微信公眾平台帳號已綁定
（騰訊雲帳號中心 → 帳號信息 → 登錄方式 → 微信公眾平台 → 關聯）。

步驟：

1. 微信開發者工具 → 雲開發控制台
2. 設置 → 環境設置 → 展開環境列表 →「管理我的環境」
3. 選「**使用已有騰訊雲環境**」
4. 列表裡應該能看到 `kyminip2627-d3gtxt01mb781d9b8` → 選中 →「確認轉換」→ 掃碼

若列表裡看不到這個環境，說明兩邊帳號沒綁定，先去綁定（見上）。

> 導入完成後，`wx.cloud.init({ env: 'kyminip2627-d3gtxt01mb781d9b8' })` 就能在小程序裡用。
> 代碼側已經寫好（`src/services/cloud.ts`），不用再改。
>
> 若要換環境：`TARO_APP_CLOUD_ENV=你的環境ID bun run dev:weapp`
> （經 `config/index.ts` 的 `defineConstants` 注入，**改過 config 要重啟 watch**）。
> 千萬不要在 `src/` 裡直接寫 `process.env`，小程序運行時沒有 `process`，會讓 app.js 直接崩掉。

---

## 三、配置騰訊雲密鑰（**你來做，一條腳本**）

密鑰決不進倉庫，也不寫進小程序。做法是：本機 `.env.cloudbase` 暫存 → 腳本注入 → 推送到雲函數環境變數 → 還原。

### 3.1 `SecretId` / `SecretKey` 是甚麼、去哪裡拿

騰訊雲官方定義：訪問密鑰（API 密鑰）由 `SecretId`（標識身份，像用戶名）與
`SecretKey`（驗證身份，像密碼）組成；雲函數調 ASR／TTS API 時需要這一對。

**建議用 CAM 子用戶，不要用主帳號密鑰**（官方明確不建議主帳號密鑰做日常調用）：

1. 以**主帳號**登入 <https://console.cloud.tencent.com/cam> → 用戶 → 用戶列表 → 新建用戶 → 子用戶。
2. 用戶名例如 `braille-asr-tts`；**訪問方式只勾「編程訪問」**，不要勾控制台登入。
3. 權限選「從策略列表中授權」，搜尋並只勾兩條預設策略：
   - `QcloudASRFullAccess`（語音識別）
   - `QcloudTTSFullAccess`（語音合成）
   不要多授其他權限。
4. 完成建立後，進入該子用戶 → **API 密鑰** → **新建密鑰**。
   若「快速建立」流程已直接顯示憑證，等同這一步。
5. **立即複製 `SecretId` / `SecretKey`，或下載 CSV**。

| 規則 | 說明 |
|---|---|
| ⚠️ `SecretKey` 只顯示一次 | 騰訊雲自 **2023-11-30** 起關閉查詢 `SecretKey` 的功能，只在新建時提供；之後查不到，遺失只能停用／刪除再建一把 |
| 最多 2 把 | 一個主帳號／子用戶最多可持有兩個 API 密鑰 |
| ❌ 別用主帳號 | 主帳號密鑰等同登入密碼，權限過大；官方不建議日常使用 |
| ✅ 最小權限 | 本專案只需 ASR + TTS，不要授 `AdministratorAccess` 或其他服務 |

官方文件：

- <https://cloud.tencent.com/document/product/598/13674>（新建子用戶、編程訪問）
- <https://www.tencentcloud.com/zh/document/product/598/34228>（API 密鑰管理、SecretKey 保存規則）

### 3.2 填入本機並推送

> ⚠️ **順序不能顛倒：先部署所有雲函數，再推密鑰。**
> `config update fn --all` 會先校驗 `cloudbaserc.json` 註冊的**每一個**函數都存在於雲端；
> 只要少一個（例如新加的 `asr-sign` 還沒 deploy），CLI 會 **skip 掉整批更新**——
> 連 `asr`／`tts` 的新環境變數都沒換，卻仍然 exit 0。2026-11-18 實測踩過一次，詳見修正留底 3。

```bash
cd /Users/laikinmeng/Documents/GitHub/braille-comm

# 0. 若剛新增雲函數，先部署（已部署過可跳過）
bash scripts/tcb.sh fn deploy asr-sign --force --install-dependency true --deployMode zip

# 1. 填密鑰並推送
cp scripts/.env.cloudbase.example .env.cloudbase
# 編輯 .env.cloudbase，填入真實 SecretId / SecretKey
# 選填：ASR_HTTP_TOKEN=braille-demo-2026 / TENCENT_APP_ID=1255878588
bash scripts/push-fn-secrets.sh
```

腳本會把 `SecretId`／`SecretKey`（選填 `ASR_HTTP_TOKEN`、`TENCENT_APP_ID`）推進
`asr`、`tts`、`asr-sign` 三個函數的環境變數，然後本機的 `cloudbaserc.json` 還原成無密鑰狀態。
`.env.cloudbase` 已加入 `.gitignore`。

> 修正留底 1：腳本 `source .env.cloudbase` 時必須搭配 `set -a`（自動 export），
> 否則後面 `node -e` 讀不到 `process.env.TENCENT_SECRET_ID`，會把 `envVariables`
> 寫成空物件，畫面顯示「已完成」但雲端其實沒拿到密鑰。2026-11-10 已修。
>
> 修正留底 2：CloudBase CLI 3.9.2 的 `config update fn --all` 會先問
> `Update all N cloud function configs in config file? No`，預設是 **No**。
> 舊腳本用 `printf '\n\n'` 自動確認，等於選了 No → `Operation cancelled`，
> 但 CLI 仍 exit 0，腳本照樣印「完成」，所以健康檢查一直是 `secretsConfigured:false`。
> 2026-11-11 已改用全域 `-y/--yes`：`bash scripts/tcb.sh -y config update fn --all`
> 會跳過確認並以 `overwrite` 更新環境變數；輸出另經遮罩，且把
> `Operation cancelled`／「已取消操作」視為失敗，不再假成功。
>
> 修正留底 3（2026-11-18，本次踩坑）：`cloudbaserc.json` 註冊了 `asr-sign` 但雲端還沒部署時，
> CLI 回
> `✖ Function [asr-sign] does not exist, please deploy it first with tcb fn deploy`、
> `✖ Function [asr-sign] validation failed, skipped batch update`，**整批更新被略過且 exit 0**，
> 舊腳本因而印出「✔ 完成」的假成功。已改成三道防線：
> ① 注入前先用 `fn list` 預檢所有註冊函數是否存在（表格輸出含 ANSI 色彩碼，需先去色再比對）；
> ② CLI 輸出出現 `does not exist`／`validation failed`／`skipped batch update`／`Operation cancelled`
>    一律判失敗；③ 要求 `Successfully updated N function configs` 的 N 等於註冊函數數，
>    否則也判失敗。失敗時 exit 1、`cloudbaserc.json` 由 trap 自動還原。
> `SKIP_FN_PRECHECK=1` 可跳過預檢（例如離線檢查注入邏輯）。

### 3.3 驗證

```bash
curl https://kyminip2627-d3gtxt01mb781d9b8.service.tcloudbase.com/asr
curl https://kyminip2627-d3gtxt01mb781d9b8.service.tcloudbase.com/asr-sign
bash scripts/tcb.sh fn detail asr -e kyminip2627-d3gtxt01mb781d9b8 | grep -A3 "Environment variables"
```

期望：

- `GET /asr`、`GET /tts` 回 `"secretsConfigured":true`；`GET /asr-sign` 另回 `"appIdConfigured":true`
- `fn detail` 看到 `TENCENT_SECRET_ID`／`TENCENT_SECRET_KEY`／`TENCENT_APP_ID` 三項（值會被遮罩）
- 健康檢查只回布林值，不會回傳或印出任何密鑰內容

若日後 `curl` 又回 `false`，依序檢查：

1. 重跑 `bash scripts/push-fn-secrets.sh`，輸出應有 `Successfully updated 3 function configs`
   與 `✔ 已註冊函數皆存在於雲端`，且**不能**出現 `Operation cancelled`／「已取消操作」／
   `validation failed` 任一項。
2. `fn detail` 應看到三個環境變數鍵。
3. 前兩項都正常但仍為 `false`，才重新部署三個函數：

```bash
bash scripts/tcb.sh fn deploy asr --force --install-dependency true --deployMode zip
bash scripts/tcb.sh fn deploy tts --force --install-dependency true --deployMode zip
bash scripts/tcb.sh fn deploy asr-sign --force --install-dependency true --deployMode zip
bash scripts/push-fn-secrets.sh
```

---

## 四、（已完成，留底）函數部署過程

以後改雲函數代碼，重跑一次即可：

```bash
cd /Users/laikinmeng/Documents/GitHub/braille-comm

# 三個函數都部署（--install-dependency true = 雲端裝依賴，本機不用 npm install）
bash scripts/tcb.sh fn deploy asr --force --install-dependency true --deployMode zip
bash scripts/tcb.sh fn deploy tts --force --install-dependency true --deployMode zip
bash scripts/tcb.sh fn deploy asr-sign --force --install-dependency true --deployMode zip

# 若改過 .env.cloudbase 或首次部署，接著推環境變數（順序：先 deploy 再 push）
bash scripts/push-fn-secrets.sh

# 看狀態
bash scripts/tcb.sh fn list -e kyminip2627-d3gtxt01mb781d9b8
```

踩過的坑（記錄給以後）：

| 坑 | 解法 |
|---|---|
| `Broker request timed out` / 卡死 | `env -u NODE_OPTIONS` 繞過沙箱的 fs shim |
| `ResourceNotFound.Cos code not found in cos` | 改用 `--deployMode zip` 直傳，不經 COS 中轉 |
| 長時間命令被 SIGTERM | 背景執行 + 日誌落盤 |
| 環境變數推送被靜默取消（`Operation cancelled`） | CLI 3.9.2 的確認預設是 No；改用全域 `-y`：`bash scripts/tcb.sh -y config update fn --all`，並在腳本裡把取消視為失敗 |
| `Function [xxx] does not exist` + `validation failed, skipped batch update`：註冊了新雲函數但還沒 deploy，CLI 跳過**整批**環境變數更新（連舊函數都沒換）卻 exit 0 | 先 `fn deploy` 該函數再重跑 `push-fn-secrets.sh`；腳本現在會預檢並把此情況判為失敗 |
| `error: unknown option '--install-dependency'`、CLI 顯示 1.7.0 | PATH 先命中 yarn 全域舊版；統一改用 `bash scripts/tcb.sh …`（自動挑 3.x） |

---

## 五、端到端驗證

**識別（近實時，預設）：**

1. `bun run dev:weapp`，開發者工具編譯
2. 導覽列的「設定」→「語音服務」：「識別通道」應顯示「近實時雲函數識別」，通道檢測為綠色連通 ✓。
   **注意：綠色連通只代表路由與密鑰正常，不代表騰訊雲已開通語音識別服務**——
   服務是否開通要實際識別一次才知道，見第六節 `User is unopened` 那一行
3. 回「溝通」頁，按主鍵「按一下開始說話」→ 連續說話 8–10 秒
4. 「聽」區出現「即時 · 邊說邊出字」醒目區塊：預設前 4 輪每約 0.8 秒、之後每約 1.5 秒刷新（設定 → 語音服務可選 快／標準／省額度），
   內容愈來愈長；同時「讀」區盲文點陣跟著長，並標「即時預覽 · 內容可能變動」。
   此階段**不發 BLE**——中間結果會被改寫，過早推到點顯機會讓觸覺畫面抖動、誤導盲聾方。
   日誌反覆出現 `即時識別失敗` 才算異常
5. 按「停止並定稿」→ 預覽轉成正式段落與正式盲方並發 BLE；日誌出現
   `原始識別` / `編碼: N 單元` / `發送幀`
6. 「設定 → 語音服務」把「近實時識別」切為「已關閉」，重複一次整段錄音，確認文字只出一次

**播報：**

1. 點任一快捷回覆（「好」「謝謝」等）
2. 應能聽到合成語音；日誌出現 `已播報: xxx`

---

## 六、報錯對照表

| 提示 | 原因 | 處理 |
|---|---|---|
| 「插件不可用」「自動走雲函數」 | 教育版無插件入口／未用 `dev:weapp:si` 編譯 | **正常**，不必處理；識別本來就走雲函數 |
| `request:fail url not in domain list` | wx.request 被合法域名白名單擋下 | 開發者工具勾「不校驗合法域名」（僅模擬器）；體驗版／真機需加 `request 合法域名`，教育版若無入口就只能走模擬器或 H5 |
| `HTTP 404 / 路由不存在`（`INVALID_PATH`） | HTTP 網關還沒建該路徑 | CloudBase 控制台 → HTTP 訪問服務 → 路由管理 → 新增路由指向對應雲函數；本環境 `/asr`、`/tts`、`/asr-sign` 三條已於 2026-11-18 連通 |
| `讀取錄音失敗 / 錄音內容為空` | 路由指向舊版 asr（還在等 fileID） | 重新部署新版 `asr`；確認 POST 用 `application/octet-stream` |
| `無效的 ASR_HTTP_TOKEN` (401) | 雲函數設了令牌但請求沒帶 | 通話頁點「令牌」填入同一個值，或清掉雲函數上的該環境變數 |
| `EXCEED_MAX_PAYLOAD_SIZE` | 用 JSON/base64 傳錄音，撞到文字類 100KB 上限 | 改用二進位 POST（專案已如此實作） |
| 未配置雲開發環境 ID | 沒設 `TARO_APP_CLOUD_ENV` / `FALLBACK_ENV` | `cloud.ts` 已寫好，正常不會出現 |
| cloud.init 失敗 / env not found | 環境未導入到小程序端 | **第二步** |
| 教育版版點「雲開發」是灰的 | 學校未完成認證 | **第一步** |
| `雲函數未配置 TENCENT_SECRET_ID / TENCENT_SECRET_KEY` | 密鑰沒推進去 | **第三步**（跑腳本） |
| 健康檢查回 `"secretsConfigured":false` | 路由與函數正常，但雲函數沒有密鑰；最常見是推密鑰時被 `Operation cancelled` 靜默取消，或整批被 skip | 重跑 `bash scripts/push-fn-secrets.sh`（現在會預檢並要求成功筆數），確認輸出 `Successfully updated 3 function configs`；再查 `fn detail`；最後才重新部署 |
| `Function [xxx] does not exist` + `validation failed, skipped batch update` | `cloudbaserc.json` 註冊了尚未部署的雲函數；CLI 3.9.2 會跳過**整批**環境變數更新卻仍 exit 0，舊腳本會誤報「✔ 完成」 | 先 `bash scripts/tcb.sh fn deploy <函式名> --force --install-dependency true --deployMode zip`，再重跑 `push-fn-secrets.sh`；新腳本會直接擋下並列出部署指令 |
| 下載錄音失敗 | fileID 無效 / 雲存儲未開通 | 確認雲存儲已開通 |
| 錄音超過 3MB | 說話太長 | 縮短到 60 秒內 |
| `ASR 調用失敗: AuthFailure…` | 密鑰無效，或子帳號無 ASR 權限 | 檢查密鑰；授 `QcloudASRFullAccess` |
| `ASR 調用失敗: FailedOperation.Silence` | 沒檢測到人聲 | 檢查麥克風權限、靠近說話 |
| `ASR 調用失敗: User is unopened! [appid: …] [biz: ASR_OneSentence]` | **騰訊雲主帳號尚未開通語音識別服務**，與密鑰／通道／程式碼都無關 | 用**主帳號**開 `https://console.cloud.tencent.com/asr`，完成實名認證後點「立即開通」；一次會開通一句話識別與實時語音識別並發放免費額度。子帳號密鑰不用改、雲函數不用重新部署，開通後直接重試 |
| `The resource pack allowance has been exhausted, please check your resource pack` | 服務**已開通**，但免費資源包未領取或用盡（最常見是 TTS 忘了手動領） | 語音合成控制台 → 資源包管理 → 免費領取「基礎/精品音色資源包」；ASR 則查當月免費包是否發放。詳見「〇之三」 |
| 健康檢查顯示綠色連通，但識別／播報仍失敗 | `GET` 只查路由與密鑰，查不到服務開通與額度 | 跑 `node scripts/verify-cloud-services.mjs` 做真實呼叫 |
| 即時模式下灰色文字一直不出現／反覆 `即時識別失敗` | `onFrameRecorded` 回的 mp3 幀拼接後騰訊雲解不了，或網關呼叫太密 | 先點「即時：開／關」切回整段錄音對照；整段正常就代表是分片相容性問題，見第九節 |
| 即時模式按了停止但一直停在「即時辨識中」 | 基礎庫沒回 `isLastFrame` / `onStop` | 服務層已有 1.2 秒逾時兜底會自動定稿；若仍卡住，點「結束」離開通話再重進 |
| `語音合成失敗: AuthFailure…` | 子帳號沒有 TTS 權限 | 授 `QcloudTTSFullAccess` |
| `文本過長（x 字，上限 150）` | 騰訊雲 TTS 單次上限 150 字 | 快捷回覆都很短，正常不會觸發 |
| `音頻寫入失敗` | 臨時目錄不可寫 | 真機上通常正常，開發工具偶發，重試 |

---

## 七、成本

| 服務 | 免費額度 | 說明 |
|---|---|---|
| 一句話識別（16k_zh） | 每月 5000 次 | **整段模式**：每段錄音 1 次；**近實時模式（預設標準）**：前 4 輪每 0.8 秒、之後每 1.5 秒 1 次，60 秒會話約 35 次 ＋ 停止時 1 次定稿（可切「省額度」回到 1.2／2.5 秒約 26 次）；音訊沒新增幀會跳過該次請求，實測通常更少 |
| 語音合成（TTS） | 每月一定免費字符數 | 每條快捷回覆調 1 次 |
| CloudBase 體驗版 | 有配額限制 | 2027-05-09 到期；課堂演示足夠 |

近實時模式仍會把 ASR 調用量放大約一個數量級。目前已用兩個手段抑制：
**開頭才用短間隔**（只多 2–3 次呼叫，換來首字明顯變快）、**音訊沒增長就跳過**（靜音／等幀時不白打）。
長時間課堂演示請留意額度；要最省就切回整段錄音。以騰訊雲與微信雲開發最新價格頁為準。

---

## 八、為什麼不自建伺服器

自建 HTTP 轉發（自己跑一台機器接錄音、拿密鑰調騰訊雲）在教育版上也是可行的，
但要自己處理進程守護、HTTPS、鑑權、限流，且密鑰管理的責任全在自己手上。
統一收進雲開發後：省掉運維、環境變數天然隔離密鑰、調用日誌在控制台可查。

代價是綁定微信雲開發的配額與計費。若日後量級上來（例如每日數千次識別），
再評估遷移到自建服務或騰訊雲函數 + API 網關。

---

## 九、近實時分片識別（2026-11-13）

### 9.1 為甚麼不是「真流式」

| 方案 | 延遲 | 教育版能不能用 |
|---|---|---|
| 同聲傳譯插件（WebSocket 流式） | ~100ms | ❌ 後台無插件管理入口 |
| 騰訊雲即時語音識別 WebSocket | ~100ms | ⚠ 平台可行但要另建：CloudBase 已支援 `protocolType: WS` 的 HTTP 雲函數與 SSE；需新增 WS 轉發函數、處理簽名與 `socket 合法域名`，現有事件型 `asr` 不能直接改 |
| **本節做法：分片重送一句話識別** | ~2.5 秒 | ✅ 純 `wx.request`，不需學校認證 |

`/asr` 調的是騰訊雲 `SentenceRecognition`（一句話識別）：一次 HTTP 請求、一次完整音頻、一次返回。
它不是流式 API。所以「邊說邊出字」只能用**週期性重送「迄今為止的完整音頻」**來逼近，
不是把音訊流推進 WebSocket。這是刻意取捨：不改技術棧、不加伺服器、不動雲函數。

> 補充（2026-11-14 查證）：**CloudBase 平台本身已支援 WebSocket／SSE**——
> HTTP 雲函數可用 `protocolType: WS` 做雙向長連接，SSE 更是預設可用，
> 官方更新日誌亦列明「HTTP 雲函數支援單實例多並發與 WebSocket 實時通信」。
> 所以「做不到」指的是**目前這條 `/asr` 事件型雲函數**，不是整個雲開發平台。
> 要真流式得另建一個 WS HTTP 雲函數，詳見 9.6。

### 9.2 數據流

```
RecorderManager.start({ format:'mp3', frameSize:4, sampleRate:16000, ... })
   │ onFrameRecorded → frameBuffer（ArrayBuffer，約每 0.67 秒一幀）
   ▼
streamFrames[] 累積（不切片、不重編碼，直接拼接）
   │ 遞迴 setTimeout：前 3 輪 1200ms，之後 2500ms
   │   （等上一輪識別回來才排下一次；音訊長度沒變就跳過該次請求）
   ▼
concatArrayBuffers(streamFrames) → 完整 mp3（第 0 秒到現在）
   │ wx.request POST application/octet-stream → /asr
   ▼
┌─ 即時文字（「聽」區醒目區塊，帶游標）
└─ 草稿盲方（「讀」區最新一屏，標「即時預覽」）
     兩者都由同一段文字即時編碼；不進 paragraphs、不發 BLE
   │ 使用者按「停止並定稿」
   ▼
最後一次識別 → processText(text, true) → 正式段落 → 清洗 → 盲文 → BLE
```

**雲函數完全沒改**：`/asr` 仍是一句話識別，只是被更高頻地重複呼叫。
**草稿盲方只畫在螢幕上、不推到點顯機**：一句話識別回的是「迄今為止的整段文字」，
中間結果可能被改寫；若邊說邊發 BLE，硬體點顯機會一直抖動，反而讓盲聾方讀不到東西。

### 9.3 關鍵參數（`src/services/asr.ts`）

| 常數 | 值 | 理由 |
|---|---|---|
| 刷新速度預設（`FLUSH_PRESETS`） | 快 500／1100、標準 800／1500、省額度 1200／2500 ms | 「設定 → 語音服務 → 近實時刷新速度」可即時切換（storage `asrFlushSpeed`，預設 `standard`）；每輪實際週期＝間隔＋雲端識別約 0.6~0.7 秒 |
| `FAST_ROUNDS` | 4（快／標準）、3（省額度） | 只在開頭幾輪加速，讓第一個字快點冒出 |
| 中間輪逾時 `STREAM_FLUSH_TIMEOUT_MS` | 5000 ms | 慢請求／卡住的請求逾時即放棄、不阻塞下一輪；定稿輪用 12000 ms |
| `STREAM_FRAME_KB` | 4 KB | 48kbps mp3 約 0.67 秒回一幀；官方說 `frameSize` 暫僅支援 mp3 / pcm |
| `STREAM_MAX_MS` | 60000 ms | 一句話識別上限，也避免音訊超過 3MB |
| `sampleRate / numberOfChannels / format` | 16000 / 1 / mp3 | 與 `16k_zh` 引擎要求一致 |

排程用**遞迴 `setTimeout`**而非固定 `setInterval`：等上一輪識別回來才排下一次，
慢網絡下不會讓請求疊著發。`flushStream()` 另比對 `audio.byteLength` 與上次送出的長度，
音訊沒增長（靜音、還沒收到下一幀）就直接跳過，不白耗一次一句話識別額度。

### 9.4 通話頁改了甚麼

- 通話頁為雙軌對話（`01 聽 → 流向 → 02 讀 → 底部操作帶`）；主鍵文案隨模式切換：
  「按一下開始說話」／「停止並定稿」對「開始錄音」／「停止並識別」
- 「設定 → 語音服務」有「近實時識別」開關（`streamingEnabled` storage）；插件模式（`dev:weapp:si`）優先級更高
- **即時文字是獨立醒目區塊**（`.listen-live`）：銅金左線、脈動點、「即時 · 邊說邊出字」標籤、
  閃爍游標；不再是容易被忽略的灰色斜體。設定頁的「減少動態效果」會停掉動畫
- **說話中同步顯示草稿盲方**（`draftCells`）：`onPartial` 的文字即時 `cleanText` → `encodeFullText`，
  讀區顯示最新一屏並標「即時預覽 · 內容可能變動」，放大模式與點方查閱也跟著用這份草稿
- **只有 `onFinal` 會進正式段落並發 BLE**；草稿只畫在螢幕上，不推到點顯機
- `cancelAllRecording()`：頁面卸載時先清空 handlers 再停錄音，避免回調打到已卸載元件
- `stopStreamingAsr()` 有防重入與 1.2 秒逾時兜底，應付不回 `isLastFrame` / `onStop` 的基礎庫
- 即時文字不會被「正在辨識…」覆蓋閃爍；識別返回空結果時也保留上一輪文字

### 9.5 已知風險與降級

1. **mp3 幀拼接相容性（最大風險）**：微信 `onFrameRecorded` 對 mp3 回的每一幀，在部分基礎庫
   可能帶重複頭資訊，拼接後騰訊雲未必能解碼。整段模式讀的是 `tempFilePath` 完整檔，沒有這問題。
   → 實測若連續識別失敗，到「設定 → 語音服務」把近實時關掉即可，其餘功能完全不受影響。
2. **費用放大**：見第七節，60 秒會話約 26 次 ASR 呼叫（已用自適應間隔與跳過無新增音訊抑制）。
3. **不是逐字增量**：每次返回的是「目前為止整段」的文字，直接覆蓋即時文字，不是往後追加；
   草稿盲方也隨之整屏重算，所以只顯示最新一屏而不是從頭輪播。
4. **延遲累積**：音訊愈長，請求體愈大、識別愈慢；超過 60 秒會撞一句話識別上限。
5. **真機域名**：見第一節，`wx.request` 仍受 `request 合法域名` 限制，教育體驗版可能沒入口。

### 9.6 逐字流式：已實作，詳見第十節

> **勘誤（2026-11-18 重新查證官方文件）**：本節早期草稿有三處錯誤，已更正：
>
> 1. **推流節奏**：騰訊雲**國內站**文件（2026-11-03）是「每 **200ms** 送 200ms 音訊、
>    16k PCM **6400 bytes**」；40ms／1280 bytes 是**國際站**文件的建議。
>    兩者都滿足 1:1 實時率，本專案用國內站的 200ms（小程式定時器更穩）。
> 2. **密鑰**：簽名用的 SecretID／SecretKey 就是 CAM「API 金鑰管理」那組，
>    **與 `/asr` 一句話識別用的是同一套**，不必另建；只多需要主帳號 `APPID`。
> 3. **路線**：CloudBase `protocolType: WS` 雲函數可行但較重（要改成 Web 函數、
>    監聽 9000 埠、裝 `ws`、處理長連線逾時）。最後**沒走這條**，
>    改採「雲函數只算簽名、小程序直連騰訊雲 ASR」，見第十節。

第十節有完整架構、部署步驟、自動降級設計與前置門檻。

---

## 十、逐字流式識別（WebSocket，2026-11-18 實作）

### 10.1 為什麼是「雲函數只簽名、小程序直連」

| | 做法 | 取捨 |
|---|---|---|
| ❌ 未採用 | CloudBase `protocolType: WS` 雲函數轉發：小程序 → 雲函數 → 騰訊雲 ASR | 要新建 **Web 函數**（不是現有事件型）、監聽 9000 埠、裝 `ws`、給 `scf_bootstrap`、設定執行逾時 ≥ 空閒逾時、單連線 128KB/s 與 QPS 10 限制。多一跳延遲，部署鏈路全變 |
| ✅ 採用 | `asr-sign` **事件型**雲函數算一次簽名 URL；小程序拿 URL 直接 `wx.connectSocket` 連騰訊雲 ASR | 沿用既有雲函數型態與 HTTP 網關；雲函數只跑幾十毫秒、不持長連線；音訊與結果都直連，**少一跳**；`SecretKey` 永不下發到小程序 |

```
小程序                     CloudBase /asr-sign           騰訊雲 ASR
  │  POST {appId}                  │                        │
  ├───────────────────────────────>│                        │
  │  {ok, url} 簽名 5 分鐘有效      │                        │
  │<───────────────────────────────┤                        │
  │  wx.connectSocket(url) ────────────────────────────────>│
  │<───────────── {code:0} 握手成功 ────────────────────────│
  │  PCM 6400 bytes / 每 200ms ─────────────────────────────>│
  │<───────────── slice_type=1 非穩態（逐字冒出）────────────│
  │<───────────── slice_type=2 穩態整句（定稿→盲文→BLE）────│
  │  {"type":"end"} ────────────────────────────────────────>│
  │<───────────── {final:1} ─────────────────────────────────│
```

### 10.2 騰訊雲端規格（國內站官方文件，2026-11-03）

| 項目 | 值 |
|---|---|
| URL | `wss://asr.cloud.tencent.com/asr/v2/<APPID>?{參數}&signature=...` |
| 簽名原文 | `asr.cloud.tencent.com/asr/v2/<APPID>?` + 除 `signature` 外所有參數**按字典序**排成 `k=v&...`（不含 `wss://`） |
| 簽名 | `urlencode( Base64( HMAC-SHA1(簽名原文, SecretKey) ) )`；`+` `/` `=` 必須編碼 |
| 密鑰 | CAM「API 金鑰管理」的 SecretID／SecretKey ——**與 `/asr` 同一組**，只多需要主帳號 APPID |
| 音訊 | `voice_format=1` = PCM，16kHz／16bit／單聲道 = 32000 bytes/s |
| 推流 | 每 **200ms 送 6400 bytes**（1:1 實時率）；兩包間隔 >6 秒會被引擎斷連；1 秒內不得送超過 3 秒音訊 |
| 引擎 | `16k_zh`，`needvad=1` 才會逐句回 `slice_type=2`；保留標點 `filter_punc=0` |
| 回傳 | `slice_type` 0 句首／1 非穩態／2 句尾穩態；`word_list[].stable_flag` 可判斷已穩定的字 |
| 結束 | 送 text message `{"type":"end"}`，後台回 `{final:1}` 並斷連 |
| 常見錯 | 4002 鑑權、4003 APPID 未開通、4004 資源包用盡、4007 音訊解碼失敗、4008 逾 15 秒無音訊、4009 連線中斷 |

### 10.3 前端資料流（`src/services/asrStream.ts`）

```
RecorderManager.start({ format:'PCM', sampleRate:16000,
                        numberOfChannels:1, frameSize:4 })
   │ onFrameRecorded → frameBuffer（4096 bytes ≈ 128ms）
   ▼
Uint8Array 片段佇列（不反覆搬整段大陣列）
   │ setInterval 200ms → take(6400)，不足就等下一幀
   ▼  SocketTask.send(ArrayBuffer)
騰訊雲 ASR
   │ slice_type=1 → onPartial → processText(text, false)
   │                 → 即時文字 + 草稿盲方（只畫螢幕，不發 BLE）
   │ slice_type=2 → onFinal  → processText(text, true)
   │                 → 正式段落 + 盲文編碼 + BLE 封包
   ▼ 停止
送完佇列 → {"type":"end"} → 等 final:1（逾時 2.5 秒自行收攤）
```

**共用單例陷阱**：`Taro.getRecorderManager()` 回的是全域單例，`onFrameRecorded` 是「設定回調」不是疊加監聽。
`asr.ts` 與 `asrStream.ts` 都綁同一個物件，所以兩邊各自在啟動時重綁，
且 `asrStream` 結束／降級時會呼叫 `invalidateRecorderBinding()` 把回調還給 `asr.ts`，
否則降級後分片模式會收不到任何音訊幀。

### 10.4 自動降級（課堂演示不會卡死）

`startLiveAsr()` 的 `onFallback` 會在這些情況觸發：簽名雲函數未部署／缺 APPID／缺密鑰、
`connectSocket` 被域名白名單擋下、騰訊雲回 `code≠0`、WebSocket 提前關閉。
通話頁收到後：

1. 記 `liveFailedRef = true`，本次掛載不再重試（避免每按一次都先失敗一輪）
2. `setMode('stream')`，寫入 `liveSignDetail` 供設定頁顯示原因
3. Toast「已切換即時識別」，**立刻啟動 `startStreamingAsr()`**，使用者不用再按一次
4. 白話錯誤由 `explainLiveError()` 翻譯（例如 socket 域名沒配會明確指出要去後台加 `wss://asr.cloud.tencent.com`）

設定頁可手動關掉「逐字流式識別」，直接走近實時分片。

### 10.5 部署步驟（2026-11-18 已完成，以下留作日後重現）

**順序是硬約束：`1 deploy 函數 → 2 建網關路由 → 3 推密鑰`。**
上一版把「推密鑰」寫在 deploy 之前，實測會讓 `config update fn --all` 整批被 skip
（見第三節修正留底 3）。

```bash
# 0. CLI 登入（僅當 fn list 回 device code / No valid identity information 才需要；須帳號本人授權）
bash scripts/tcb.sh login

# 1. 部署簽名雲函數（零外部依賴，只用 Node 內建 crypto）
bash scripts/tcb.sh fn deploy asr-sign --force --install-dependency true --deployMode zip

# 2. 推密鑰與 APPID 到三個雲函數（順序不能在 deploy 之前）
#    .env.cloudbase 已有 TENCENT_SECRET_ID / TENCENT_SECRET_KEY / TENCENT_APP_ID
bash scripts/push-fn-secrets.sh

# 3. 本機驗證簽名演算法（18 項，不需連雲）
node tests/asr-sign.test.mjs
```

**網關路由**：`/asr-sign` → `asr-sign`（SCF，路徑透傳關閉、鑑權關閉）。
⚠ `bash scripts/tcb.sh routes add ...` 對本環境的預設域名會回
`domain ... is a system internal domain, manual creation or modification is not supported`；
CLI 這條路走不通，但 CloudBase 控制台／官方網關工具可以建立相同設定。
本環境已用官方網關工具在
`kyminip2627-d3gtxt01mb781d9b8-1255878588.ap-singapore.app.tcloudbase.com` 上建立，
`service.tcloudbase.com` 入口同步生效。

> **2026-11-18 實測現況（全綠）**
> - `fn list`：`asr` / `tts` / `asr-sign` 皆 `Deployment completed`
> - `push-fn-secrets.sh`：`✔ 已註冊函數皆存在於雲端`、`✔ 已確認 3/3 個函數配置更新成功`
> - `GET /asr-sign`：`{"ok":true,"secretsConfigured":true,"appIdConfigured":true,"tokenRequired":false,"signTtl":300}`
> - `POST /asr-sign`：回 `wss://asr.cloud.tencent.com/asr/v2/1255878588?...`，
>   參數齊全、`16k_zh`／`voice_format=1`／`needvad=1`、`voice_id` 與回傳一致、TTL 300 秒
> - `GET /asr`、`GET /tts` 仍 `secretsConfigured:true`；
>   `node scripts/verify-cloud-services.mjs` 的 TTS→ASR 閉環重跑全綠
> - `tests/asr-sign.test.mjs` 18/18、`tests/core.test.ts` 38/38、`check-dist.mjs` 通過

控制台／小程序後台**只剩一件事**：

- **小程序後台 → 開發管理 → 開發設定 → 伺服器域名 → socket 合法域名 → 加 `wss://asr.cloud.tencent.com`**
  只填域名主體，不要帶路徑或查詢參數。見 10.6。

APPID 也可以不寫進環境變數，改在小程序「設定 → 語音服務 → 騰訊雲 APPID」輸入
（APPID 是公開的主帳號識別碼，不是機密）。兩者都沒有時會回 `APPID_MISSING` 並給指引。

### 10.6 唯一硬門檻：`socket 合法域名`

| 環境 | 能否用逐字流式 |
|---|---|
| 微信開發者工具模擬器（勾「不校驗合法域名」） | ✅ 可直接測 |
| 教育版**體驗版／真機** | ⚠ 必須能在小程序後台設 `socket 合法域名`；若教育版後台沒有這個入口，就只能走模擬器，或讓系統自動降級回近實時分片 |

這是**平台設定層**的限制，兩條技術路線（直連 or WS 雲函數）都繞不開，程式碼無法規避。
`request 合法域名` 與 `socket 合法域名` 是兩個獨立清單，前者配過不代表後者配過。

### 10.7 已知限制

1. **WebSocket 連線尚未真機驗證**：雲端一側已實測（簽名雲函數 18/18 單元測試、
   `GET`／`POST /asr-sign` 真實呼叫、`/asr`／`/tts` 的 TTS→ASR 閉環全綠）；但小程序端
   `wx.connectSocket` 實際連線、PCM 推流與 `slice_type` 回傳仍需開發者工具／真機實測，
   真機前還要先配 `socket 合法域名`（10.6）。
2. **60 秒上限**：`MAX_SESSION_MS = 60000`，到點自動停止並發 `{"type":"end"}`。
3. **弱網排隊**：200ms 定時器在小程序可能被節流，佇列會短暫積壓；目前策略是「不足 6400 bytes 就等」，
   不會超前推流（避免 4000 錯誤），但極端卡頓下延遲會變大。
4. **逐句定稿取代輪播**：每次 `slice_type=2` 都會 `displayAndSend()`，讀區顯示該句盲文並發 BLE；
   前一句不會累積進同一輪輪播，符合「一句一句讀」的節奏，但不是整段連續點陣。
5. **計費不同**：實時語音識別按音訊時長計，免費額度與一句話識別（每月 5000 次）分開，
   長時間課堂演示前請到語音識別控制台確認資源包或後付費設定。

### 10.8 新增／異動檔案

| 檔案 | 說明 |
|---|---|
| `cloudfunctions/asr-sign/index.js` | 簽名雲函數（HTTP + wx.cloud 雙入口、健康檢查、APPID 防呆、可選 token） |
| `cloudfunctions/asr-sign/package.json` | 零依賴 |
| `src/services/asrStream.ts` | WebSocket 逐字流式、PCM 節流、slice_type 解析、錯誤翻譯、清理 |
| `src/pages/call/index.tsx` | 新增 `live` 模式與優先序、自動降級、狀態文案；**順手修掉 `onPartial` 未走 `processText` 導致草稿盲方沒觸發的斷鏈** |
| `src/pages/settings/index.tsx` | 逐字流式開關、APPID 輸入、簽名服務檢測與前置條件說明 |
| `src/services/asr.ts` | 新增 `invalidateRecorderBinding()`（共用 RecorderManager 單例） |
| `cloudbaserc.json`／`scripts/push-fn-secrets.sh`／`.env.cloudbase.example` | 註冊 `asr-sign`、推送 `TENCENT_APP_ID` |
| `scripts/push-fn-secrets.sh`（2026-11-18 二修） | 部署存在性預檢、`fn list` 去 ANSI 後解析、失敗字串與成功筆數雙重驗收，杜絕「✔ 完成」假成功 |
| `tests/asr-sign.test.mjs` | 簽名演算法與防呆的 18 項本機驗證 |
| `docs/cloud-asr-setup.md` 第九／十節、`README.md` | 文件 |
