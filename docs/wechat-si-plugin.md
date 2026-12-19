# 同聲傳譯插件（WechatSI）申請與啟用

插件 AppID：`wx069ba97219f66d99`
本項目 AppID：`wx39793fbf205cfd35`
代碼中宣告版本：`0.3.6`（`src/app.config.ts`）

---

## 0. 先確認一件事：主體類型

**這是決定整條技術路線的前提。**

### 情況一：帳號是小程序教育版（edu.weixin.qq.com 分配的）

教育版的後台在 edu.weixin.qq.com，**沒有「設置 → 第三方設置 → 插件管理」這個入口**，
因此同聲傳譯插件根本無處添加。本文流程不適用，請直接走
[`docs/cloud-asr-setup.md`](cloud-asr-setup.md)（雲開發統一通道）。

教育版的其他限制也一併列出，避免重複踩坑：

| 能力 | 教育版 |
|---|---|
| 第三方插件 | ❌ 無插件管理入口 |
| 雲開發 | ⚠️ 未認證學校不可用，需學校認證才有免費版 |
| 正式上線 | ❌ 只能發「教育體驗版」，不能被檢索 |
| 訪問上限 | 未認證 50 人/天，已認證 500 人/天 |
| 伺服器域名 | ✅ 已去除限制（但本項目不走自建服務） |

### 情況二：帳號在 mp.weixin.qq.com 註冊

微信開放社區的官方回覆指出：同聲傳譯插件**僅對企業主體類型的小程序開放**。
個人主體的小程序即使在開發版 / 體驗版能調用成功，正式版也會因主體資質校驗不通過而失敗。

判斷方式：

1. 打開 <https://mp.weixin.qq.com>，用管理員微信掃碼登入
2. 左側「設置」→「基本設置」→ 頁面頂部的「帳號信息」
3. 查看「主體類型」一欄

| 主體類型 | 插件可用性 | 建議路線 |
| --- | --- | --- |
| 企業（含個體工商戶） | 可申請 | 直接走本文流程 |
| 政府 / 媒體 / 其他組織 | 可申請 | 直接走本文流程 |
| 個人 | 大概率不可用 | 走雲端 ASR（`docs/cloud-asr-setup.md`） |

> 若帳號主體是個人，仍可先嘗試申請：插件管理頁若能添加成功，說明該帳號被放行；
> 若提示「該插件暫不支持個人主體使用」或添加後調用報權限錯誤，就不要再花時間，直接轉雲端 ASR。

---

## 1. 申請插件

1. 登入 <https://mp.weixin.qq.com>
2. 左側「設置」→「第三方設置」→「插件管理」
   （新版後台路徑可能是「設置」→「第三方服務」→「插件管理」，二者取其一）
3. 點「添加插件」
4. 搜尋關鍵字「同聲傳譯」，或直接搜 AppID `wx069ba97219f66d99`
5. 選中「同聲傳譯」→「添加」→ 在授權彈窗中勾選同意 →「確定」

通常**即時通過**，不需要人工審核。通過後插件列表會出現「同聲傳譯」，並顯示可用版本號。

---

## 2. 對齊版本號

回到插件列表，記下顯示的版本號（例如 `0.3.6`）。

若與 `src/app.config.ts` 中的 `version` 不一致，改這一行：

```ts
plugins: {
  WechatSI: {
    version: '0.3.6',            // ← 改成後台顯示的版本
    provider: 'wx069ba97219f66d99'
  }
}
```

版本號不匹配時，編譯會直接報 `plugin version not found`。

---

## 3. 啟用編譯

插件聲明是條件注入的，默認不寫進 `app.json`（避免未授權時整個小程序白屏）。
帶上環境變量重新編譯：

```bash
bun run dev:weapp:si     # 等價於 ENABLE_WECHAT_SI=1 taro build --type weapp --watch
```

編譯完成後檢查產物是否真的寫進去了：

```bash
grep -A4 '"plugins"' dist/app.json
```

應能看到：

```json
"plugins": {
  "WechatSI": {
    "version": "0.3.6",
    "provider": "wx069ba97219f66d99"
  }
}
```

沒有這段 = 環境變量沒生效，檢查是否用了 `npm run dev:weapp`（不帶 `:si`）。

---

## 4. 驗證

在小程序裡進入「通話」頁 → 點「開始通話」。
通道狀態等技術資訊已收進狀態列右側「設定」，要查看請先點開：

- 狀態列顯示 **實時識別** = 插件通道已生效
- 一邊說話，轉寫框逐句出現段落 = `onRecognize` 正常
- 狀態列顯示 **即時識別**、通道列顯示 **近實時雲函數識別** = 沒用 `:si` 編譯，
  預設就不載入插件，改走 `onFrameRecorded` 分片重送（這是教育版的正常狀態，不是錯誤）
- 通道列點「即時：開／關」切成關 → 狀態列顯示 **錄音識別**、通道列顯示 **錄音＋雲函數識別**
  = 整段錄音模式

同時看調試器 Console，正常不應有 `requirePlugin` 相關報錯。

---

## 5. 報錯對照表

| 報錯 | 原因 | 處理 |
| --- | --- | --- |
| `Plug in is not authorized to use` | 後台未添加插件，或添加了但當前帳號無權限 | 回到第 1 步確認插件列表狀態 |
| `user uin can not visit app` | 插件授權主體與 AppID 不匹配（常見於個人主體） | 轉雲端 ASR |
| `plugin version not found` | `version` 與後台可用版本不一致 | 第 2 步對齊版本 |
| `requirePlugin: plugin "WechatSI" is not defined` | `app.json` 裡沒有 `plugins` 段 | 用 `dev:weapp:si` 重新編譯 |
| 開發版正常、正式版失敗 | 主體資質校驗（個人主體典型症狀） | 轉雲端 ASR，或改用企業主體 AppID |
| `getRecordRecognitionManager is not a function` | 插件版本過舊 | 升級到後台最新可用版本 |

---

## 6. 兩條通道的分工

改用**編譯期開關**，不再在運行時盲目試插件（避免教育版每次都拋一次未授權錯）：

```
bun run dev:weapp      → __ENABLE_WECHAT_SI__ = ''
                          → 完全不呼叫 requirePlugin
                          → 直接 mode = 'stream'（HTTP 網關通道連通時）
                             RecorderManager.onFrameRecorded 分片
                             → 每 2.5 秒重送完整 mp3 → /asr → 灰色文字刷新
                             → 停止時定稿 → 段落 / 盲文 / BLE
                          → 點「即時：開／關」切成關 → mode = 'record'（整段錄音）
                          → wx.cloud 通道則固定走整段錄音

bun run dev:weapp:si   → __ENABLE_WECHAT_SI__ = '1'，app.json 才宣告插件
                          → initRealtimeAsr() 成功 → mode = 'realtime'（真流式，優先級最高）
                          → 初始化失敗             → 退回近實時／整段雲函數識別
```

開關由 `config/index.ts` 的 `defineConstants` 注入，與 `app.config.ts` 的 `plugins`
條件共用同一個 `ENABLE_WECHAT_SI` 環境變數；未注入時 `typeof` 防禦會安全判定為不啟用。

插件通道的優勢是**低延遲真流式**（~100ms，說話同時出字），適合實時對話場景；
雲函數通道的優勢是**不依賴插件授權**，適合教育版與正式版兜底。近實時分片約 2.5 秒刷新一次，
整段錄音則要等錄完才出結果——兩者都不是 WebSocket 流式，詳見
[`docs/cloud-asr-setup.md`](cloud-asr-setup.md) 第九節。

---

## 7. 附：為什麼不把 plugins 寫死在 app.json

`app.json` 裡聲明了未授權的插件，微信客戶端會在**啟動階段**就校验失敗，
表現為整個小程序白屏（只剩導航欄標題），且 Console 只給一行 `Plug in is not authorized to use`，
極難聯想到是插件問題。

改成條件注入後：

- 未申請插件 → 產物裡沒有 `plugins` 段 → 正常啟動，走錄音通道
- 申請通過後 → 帶 `ENABLE_WECHAT_SI=1` 重編譯 → 走插件通道

代價是換通道要重編譯一次，換來的是「任何時候都能啟動」。
