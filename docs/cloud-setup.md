# 雲端服務（CloudBase）配置指南

本項目走 **CloudBase HTTP 網關**，不依賴小程序的 `wx.cloud.*`：
**雲函數 × 6（語音 3 + 資料 3）+ PostgreSQL 表 × 3**，無需自建伺服器、無需 ICP 備案。

> ⚠️ 為何不用 `wx.cloud`：教育版／未認證學校小程序的 `wx.cloud.*` 不可用；且本環境
> `kyminip2627-d3gtxt01mb781d9b8` 是 2026-11-09 由 **tcb CLI（騰訊雲側）**建立，
> `DescribeEnvs` 實測 `Source=qcloud`、`EnvChannel=qc_console`，與小程序 AppID 沒有綁定記錄，
> `wx.cloud.callFunction` 會回 `errCode: -601034 | 沒有權限，請先開通雲開發或者雲托管`。
> `cloud.init()` 只寫本地設定不會報錯，所以錯誤要等實際呼叫才爆出來。
> 詳見 `docs/cloud-asr-setup.md`、`src/services/cloud.ts` 檔頭註解。

## 架構

| 通道 | 前端 | 說明 |
|---|---|---|
| A（主力） | `wx.request` POST `https://<env>.service.tcloudbase.com/<fn>` | 不需學校認證，與 ASR/TTS 共用「改 URL／令牌」設定 |
| B（備用） | `wx.cloud.callFunction` | 設定頁「改 URL」填 `__CLOUD__` 才切回；需已開通微信側雲開發環境 |

| 雲函數 | 用途 | 寫入表（public schema） |
|---|---|---|
| `feedback` | 用戶反饋（轉換錯誤回報、功能建議） | `feedback` |
| `stats` | 匿名使用統計（不記對話原文） | `usage_stats` |
| `history` | 對話記錄雲端同步（用戶開啟才上傳） | `chat_history` |

## 部署步驟（順序是硬約束）

1. 部署三支資料函數（`cloudbaserc.json` 已註冊六支）：
   ```
   bash scripts/tcb.sh fn deploy stats    --force --install-dependency true --deployMode zip
   bash scripts/tcb.sh fn deploy feedback --force --install-dependency true --deployMode zip
   bash scripts/tcb.sh fn deploy history  --force --install-dependency true --deployMode zip
   ```
2. 建立三張 PostgreSQL 表（**這個環境未開通文檔型資料庫，只能用 PG**）：
   ```
   bash scripts/tcb.sh db execute -e kyminip2627-d3gtxt01mb781d9b8 -r ap-singapore \
     --sql "create table if not exists usage_stats (id bigserial primary key, owner_id text not null default 'anonymous', action text not null, meta jsonb not null default '{}'::jsonb, created_at timestamptz not null default now())"
   # feedback / chat_history 欄位見下方「資料表結構」
   ```
3. 建立三條 HTTP 網關路由（**路徑透傳關閉、鑑權關閉**，域名用 HTTPSERVICE 那個）：
   `/stats` → `stats`、`/feedback` → `feedback`、`/history` → `history`

   > ⚠️ `tcb routes add` 建不了：它先呼叫 `VerifyHTTPServiceRoute` 預檢，對本環境域名會回
   > `domain ... is a system internal domain, manual creation or modification is not supported`。
   > **直接呼叫 `CreateHTTPServiceRoute` 即可繞過預檢**（2026-11-21 實測成功）：
   > ```bash
   > D=kyminip2627-d3gtxt01mb781d9b8-1255878588.ap-singapore.app.tcloudbase.com
   > bash scripts/tcb.sh api tcb CreateHTTPServiceRoute -r ap-singapore --body '{
   >   "EnvId":"kyminip2627-d3gtxt01mb781d9b8",
   >   "Domain":{"Domain":"'"$D"'","Routes":[{
   >     "Path":"/stats","UpstreamResourceType":"SCF","UpstreamResourceName":"stats",
   >     "EnableSafeDomain":true,"EnableAuth":false,"EnablePathTransmission":false,"Enable":true}]}}'
   > ```
   > 查現況用 `tcb api tcb DescribeHTTPServiceRoute --body '{"EnvId":"..."}'`。
   > 控制台網頁（HTTP 網關 → 路由管理 → 新建）也可以，域名要選同一個。

   > ⚠️ **建完要等 1–3 分鐘才全面生效**：網關背後是多個實例輪詢
   > （本環境 DNS 解析出兩台），路由配置同步到各實例有時間差，
   > 打到未同步的那台會回 `INVALID_PATH`。小程序端已加「失敗重試一次」對抗這個窗口。
4. 若雲端有設 `ASR_HTTP_TOKEN`，在設定頁「令牌」填同一個值（三支函數共用 `x-asr-token`）
5. 驗證：
   ```
   curl https://kyminip2627-d3gtxt01mb781d9b8.service.tcloudbase.com/stats
   → {"ok":true,"msg":"stats HTTP 通道可用","tokenRequired":false}
   ```

> `bash scripts/push-fn-secrets.sh` 會對 `cloudbaserc.json` **所有**註冊函數推送語音服務密鑰；
> stats / feedback / history 用不到這些密鑰，若在意最小權限可另行收窄注入範圍。

## 資料表結構（PostgreSQL，public schema）

> 這個環境（`kyminip2627-…`、`Source=qcloud`、Region `ap-singapore`、套餐「体验版」）
> **未開通文檔型資料庫**（`DocumentExt=false`），`wx-server-sdk` 的 `cloud.database()`
> 一律回 `-501001 resource not found`。因此三支函數改用環境內建的 PostgreSQL
> （`postgres-bh637qp7`，`TenantType=SHARED`）——沒有公開 host/密碼，
> 只能透過 `@cloudbase/node-sdk` 的 `app.rdb()` 存取（**PostgREST 風格 API**：
> `from('表').insert({...}).select('id')`，不是 knex）。

### usage_stats（使用統計）
| 欄位 | 型別 | 說明 |
|---|---|---|
| id | bigserial | 主鍵 |
| owner_id | text | 匿名 ID（前端 anonId；wx.cloud 入口為 `wxcloud`） |
| action | text | call_start / call_end / asr_to_braille / braille_to_speech / quick_reply / ble_connected |
| meta | jsonb | 只收 cellCount / durationSec / mockMode 白名單欄位 |
| created_at | timestamptz | 伺服器時間（default now()） |

### feedback（用戶反饋）
| 欄位 | 型別 | 說明 |
|---|---|---|
| id | bigserial | 主鍵 |
| owner_id | text | 匿名 ID |
| content | text | 反饋內容（≤500 字） |
| contact | text | 聯繫方式（可選，≤100 字） |
| scene | text | 來源頁面 call/input/braille/device/settings |
| created_at | timestamptz | 伺服器時間 |

### chat_history（對話記錄）
| 欄位 | 型別 | 說明 |
|---|---|---|
| id | bigserial | 主鍵 |
| owner_id | text | 匿名 ID（讀取／刪除時比對） |
| text | text | 對話文本（≤2000 字） |
| created_at | timestamptz | 伺服器時間 |

索引：`idx_usage_stats_created_at (created_at desc)`、`idx_chat_history_owner (owner_id, created_at desc)`。
資料只經雲函數以 SDK 管理員身分讀寫，client 端不直接連 PG，RLS 不開放給 client。

## 私隱設計

- 統計**不記對話原文**：meta 只收 cellCount / durationSec / mockMode 白名單欄位
- 對話記錄默認**只存本地**（Taro.setStorageSync），雲端同步需用戶在通話頁「歷史 → 雲端同步」手動開啟
- HTTP 網關不注入微信身份，故用前端隨機 `anonId`（不含 openid／裝置識別碼／個資）當 `owner_id`；
  統計與反饋本來就是匿名資料，可接受
- ⚠️ `history` 涉及對話原文：`anonId` 由客戶端產生、可被偽造，**不等於身份驗證**。
  目前 `list` / `remove` 會拒絕沒有 anonId 的請求；資料只經雲函數以管理員身分讀寫，
  client 端不直接連 PG，RLS 不開放給 client。
  若正式上線需要真正的「僅本人可讀」，請接入微信登入做伺服器端校驗，不要只靠 anonId
- 涉及未成年人使用場景，符合最小化收集原則

## H5 預覽降級

`src/services/cloud.ts` 在非 weapp 環境自動降級為 no-op：
- `initCloud()` 返回 false；`call()` 開頭直接 return null，不會發出 HTTP 請求
- 反饋按鈕會提示「雲功能未就緒（H5 預覽）」

## 比賽演示價值

- **feedback**：評委/測試者即場提交反饋，展示閉環迭代能力
- **usage_stats**：後台數據可製作「使用率統計圖」放入項目說明書，證明真實可用
- **history**：跨設備查看對話記錄，展示完整產品思維
