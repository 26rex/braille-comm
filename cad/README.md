# 完整版盲文點顯機 · OpenSCAD 3D 模型

8 格 × 6 點 = **48 個獨立盲點**。全部零件由單一參數式檔案
`braille_display_48.scad` 產生，改幾個常數就能整批重出 STL。

> 這裡的「OpenCAD」按 **OpenSCAD** 處理（腳本式參數建模，最適合要反覆改尺寸重印的機構件）。
> 若要 FreeCAD 的 STEP／可編輯特徵樹，可再轉。

> ⚠️ **2026-11-11 尺寸審查結果：目前 STL 僅供概念驗證，請勿直接列印組裝。**
> 盲文點陣尺寸符合 GB/T 15720-2008，但機構有 9 項不合格（三層凸輪干涉 −1.6 mm、
> 舵機無固定結構、凸輪軸孔 φ4.2 裝不進 SG90 的 φ4.8~5.5 輸出軸等）。
> 完整數據、依據與建議修正值見 [`docs/dimension-audit.md`](../docs/dimension-audit.md)；
> 改常數後可跑 `python3 check_dimensions.py` 自查。**觸摸面板 `panel.stl` 可先試印驗孔徑。**

---

## 檔案一覽

| 檔案 | 說明 |
|---|---|
| `braille_display_48.scad` | 主模型，用 `PART` 切換零件（OpenSCAD Customizer 有下拉選單） |
| `export_stls.sh` | 一次輸出 7 個 STL + 3 張預覽圖 |
| `stl/panel.stl` | 觸摸面板：8 格 × 6 導孔 = 48 孔 |
| `stl/pins.stl` | 48 根頂針連在 0.8 mm 料板上（打印後折斷取件） |
| `stl/cams.stl` | 48 個偏心凸輪連在料板上 |
| `stl/servo_tray.stl` | 舵機托盤，4×4 = 16 位，**需印 3 片** |
| `stl/guide_comb.stl` | 48 孔走線梳，定位 PTFE 套管／鋼線 |
| `stl/case_base.stl` | 機箱底座（含 PCB 銅柱、DC/USB/開關孔、散熱槽） |
| `stl/case_lid.stl` | 上蓋（面板沉台、點陣窗口、固定柱） |
| `preview/assembly.png` | 整機外觀 |
| `preview/cutaway.png` | 半透明外殼透視 |
| `preview/internals.png` | 不含外殼，看三層 48 顆舵機 |
| `preview/exploded.png` | **3D 爆炸圖**（`PART="exploded"`，四條組裝軸線貫穿） |

帶編號、數量與組裝順序的工程爆炸圖（可直接放教材）：
`docs/assembly-exploded.svg` ／ `docs/assembly-exploded.png`。

---

## 座標與尺寸（mm）

| 項目 | 值 |
|---|---|
| 點徑 / 凸起高度 | Ø1.5 / 0.5 |
| 點距 / 格距 | 2.5 / 6.0 |
| 面板 | 68.5 × 28 × 3，48 個 Ø1.75 錐形導孔 |
| 頂針 | Ø1.4 × 9，圓頭，底部 Ø2.6 擋緣壓彈簧 |
| 凸輪 | R6 雙圓偏心，升程 1.6，軸孔 Ø4.2（SG90） |
| 舵機托盤 | 142 × 74 × 3，16 位（4×4），位距 33 × 16 |
| 機箱 | 152 × 84 × 112（外觀），壁厚 4、底板 3 |
| 三層 z | 12 / 40 / 68，每層間距 28 |
| 走線梳 z / 上蓋 z | 96 / 112 |

**點位映射與程式一致**：`i = cell*6 + bit`，`bit0=點1…bit2=點3`（左列上→下）、
`bit3=點4…bit5=點6`（右列上→下），源自 `src/services/braille.ts` 的 `makeCell`。
因此韌體通道 `ch = cell*6 + dot`、`board = ch/16`、`pin = ch%16`。

---

## 打印設定建議

| 零件 | 材料 | 層高 | 填充 | 備註 |
|---|---|---|---|---|
| 面板 | PETG 或 PLA | **0.12** | 100% | 48 個導孔是精度關鍵；孔口已做一體式導入錐 |
| 頂針 | PETG | **0.12** | 100% | 圓頭朝上打印後用細砂紙打磨，毛刺會刮手 |
| 凸輪 | PETG | 0.16 | 100% | 軸孔可加 0.1 餘隙，緊定孔攻 M2 |
| 托盤 ×3 | PLA | 0.20 | 20% | 平放打印，孔位朝上 |
| 走線梳 | PLA | 0.16 | 30% | |
| 底座 / 上蓋 | PLA | 0.20–0.28 | 15% | 底座 152×84 需 220 mm 床；可分件 |

- 頂針、凸輪印在料板上是為了不讓 48 個小件在平台上被刮飛；折斷後用刀片修平底部。
- 所有孔位預留 0.1–0.25 mm 餘隙，實際收縮依打印機再調 `HOLE_D` / `CAM_BORE`。
- 列印前先用 `PART="panel"` 試印一小塊驗證孔徑與頂針的配合（應能自由滑動、不晃）。

---

## 改參數

開啟 `braille_display_48.scad`，改最上方的常數即可：

| 想改什麼 | 改哪個 |
|---|---|
| 點徑、凸起量 | `DOT_D` / `DOT_H` |
| 點距、格距、格數 | `DOT_PITCH` / `CELL_PITCH` / `N_CELLS` |
| 頂針粗細與長度 | `PIN_D` / `PIN_L` |
| 凸輪升程（影響凸起 0.5 mm） | `CAM_ECC` |
| 舵機型號換 MG90S | `SERVO_L/W/H` / `TRAY_PX/PY` |
| 機箱大小 | `CASE_W/D/H` / `WALL` |
| 托盤層數 | `assembly()` 裡的 `for (t = [0:2])` |

改完重跑：`bash export_stls.sh`

---

## 關於 OpenSCAD 本體

本機 Homebrew 的 `openscad` cask 已因 macOS Gatekeeper 檢查被停用（2026-09-01），
所以本專案用官方 DMG 裡的 CLI 直接渲染，不需安裝到 `/Applications`：

```bash
curl -L -o /tmp/openscad.dmg \
  https://github.com/openscad/openscad/releases/download/openscad-2021.01/OpenSCAD-2021.01.dmg
hdiutil attach /tmp/openscad.dmg -mountpoint /tmp/oscd-mnt -nobrowse -quiet
OPENSCAD=/tmp/oscd-mnt/OpenSCAD-2021.01.app/Contents/MacOS/OpenSCAD bash export_stls.sh
```

若已安裝桌面版到 `/Applications`，`export_stls.sh` 會自動找到它。
只改單一零件也可以：

```bash
openscad -D 'PART="panel"' -o stl/panel.stl braille_display_48.scad
```

---

## 已知限制（下單／列印前必讀）

1. **沒畫 48 條傳動線**：48 顆 SG90 分三層裝在面板後方，實際要靠
   0.4 mm 鋼線 + PTFE 套管（Bowden）或槓桿推桿把位移傳到頂針。
   本模型提供「走線梳」定位孔，但線路本身、彈簧、螺絲、舵機臂實體都未建模。
   這是機構設計的下一步，不是可直接裝配的完整總成。
2. **凸輪升程 1.6 mm 與頂針凸起 0.5 mm 之間需要槓桿比**，列印後要實測再調
   `CAM_ECC` 或加一段減行程槓桿；不要以為凸輪直接頂頂針就剛好 0.5 mm。
3. **SG90 尺寸為近似值**（本體 23×12.5×23、含耳長 31）。買到實物先卡一次托盤孔，
   不同廠牌公差可達 1 mm。
4. `assembly` / `cutaway` / `internals` 只是**預覽視角**（`color()` 與簡化方塊），
   不是可打印零件；可打印的是 `stl/` 下那 7 個 STL。
5. 完整版是桌上型盒體（152×84×112 mm），不是手持機。若要可攜，
   見 `docs/hardware-bom-full.md` 第 10 節的電磁鐵替代方案。

硬體清單：`docs/hardware-bom-full.md`　　硬體示意圖：`docs/hardware-diagram.png`
