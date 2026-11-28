# 華為 ICT — 團隊項目庫

華為 ICT 比賽的團隊共用倉庫。目前收錄作品《澳門風味 · 傳統美食食譜 AI》（賽題：題目二 · 華為雲開放腦洞題）。

| 項目 | 內容 |
|---|---|
| 作品名稱 | 澳門風味 · 傳統美食食譜 AI |
| 形式 | 網頁應用（瀏覽器開啟即用，Flask + 前端靜態頁） |
| 核心 AI | DeepSeek 官方 API（deepseek-chat）· 華為雲 MaaS 接入指南備用 |
| 菜譜庫 | 219 道，六大類，人工核對 |
| 開發工具 | 華為雲 CodeArts IDE（碼道） |
| 開源許可證 | MIT（見 `LICENSE`） |
| 方案書 | `docs/方案書/澳門風味食譜AI-方案書.pdf` |

> 除了直接講菜名，亦支援**食材清單**說法：例如「我有豬扒同埋麵包」「我手上有雞蛋同麵粉」，助手會識別食材、自動配對菜譜庫，再給出精確克數同步驟。

## 目錄結構

```
huawei-ict/
├── README.md                  ← 你在看的這份：庫總覽
├── LICENSE                    ← MIT 開源許可證
├── 進度.md                    ← 團隊進度表（每次開會後更新）
├── docs/方案書/                ← 作品方案書 PDF、HTML 源檔與配圖
└── macau-recipe-ai/           ← 作品本體
    ├── app.py                 後端入口（Flask）
    ├── ai_recipe_search.py    AI 檢索與生成邏輯
    ├── catalog_index.py       菜名識別與目錄索引
    ├── recipe_enrich.py       配方補充資料
    ├── recipes_*.py           219 道菜譜資料（按六大類分檔）
    ├── static/                網頁介面（Azulejo 藍白瓷磚風格）
    ├── tests/                 可複現驗收測試（19/19 PASS）
    ├── LICENSE                MIT 開源許可證
    ├── requirements.txt       Python 依賴
    ├── 【先看我】使用說明.txt   執行步驟（先讀這份）
    ├── 比賽提交說明.md          答辯要點
    └── 華為雲MaaS接入指南.md     API Key 申請與設定
```

作品本身的完整技術說明見 [`macau-recipe-ai/README.md`](macau-recipe-ai/README.md)。

## 在本機跑起來

1. 安裝 Python 3
2. Windows 雙擊 `start.bat`；macOS 雙擊 `start.command`（首次會自動建 venv 並裝依賴）
3. 瀏覽器開 <http://127.0.0.1:5000>

未設定華為雲 API Key 時會進入**演示模式**：219 道內建菜譜照常可用，庫外菜給出標註為估算的本地配方。目前核心 AI 已切換至 **DeepSeek 官方 API**（因華為雲 MaaS 國際站對澳門地區有限制，見 進度.md 決策記錄）。Key 一律只存後端 `maas_key.txt`（已 gitignore，不會上傳）；換 Key 或引擎時於網頁頁首按「🔑 設定 Key」貼上即可，無需重啟。

## 團隊協作方式

**成員**

| 帳號 | 角色 |
|---|---|
| [@26rex](https://github.com/26rex) | 庫主（admin） |
| @cyrussun2010 | 協作者（write） |
| @tii0709ry-beep | 協作者（write） |

**上傳檔案（網頁，最簡單）**

1. 開 <https://github.com/26rex/huawei-ict>
2. 按右上 `Add file → Upload files`，拖入檔案
3. 下方 `Commit changes` 送出

**上傳檔案（本機 git，適合大量或改程式碼）**

```bash
git clone https://github.com/26rex/huawei-ict.git
cd huawei-ict
# 改東西…
git add -A
git commit -m "簡短說明改了什麼"
git push
```

**兩個約定**

- 動程式碼前先 `git pull`，避免衝突。
- 不要把 API Key、`maas_key.txt` 之類的機密檔推上來（`.gitignore` 已擋，但別硬加）。

## 目前狀態

- 2026-11-28：庫建立，`macau-recipe-ai` 全部程式碼與文件已上傳（commit `c52344e`）
- 2026-11-29：補齊 MIT `LICENSE`、按現況重寫 `README.md`、新增 `tests/smoke_test.py`（19/19 PASS）、加入作品方案書 PDF 與配圖（`docs/方案書/`）、雲端啟動統一改用 `gunicorn_conf.py`
- 待辦與分工見 [`進度.md`](進度.md)

> ⚠️ **提交前提醒**：本倉庫目前為 **private**（只邀三位成員）。若方案書要填寫倉庫地址給評委，請先到 Settings → General 改為 Public，或向主辦方提供存取權限。
