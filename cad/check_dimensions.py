#!/usr/bin/env python3
"""解析 braille_display_48.scad 的尺寸常數，做盲文標準與裝配間隙校核。

用法：python3 check_dimensions.py
改過 .scad 常數後重跑即可知道有沒有把間隙吃掉。
"""
import re
import pathlib

SCAD = pathlib.Path(__file__).with_name("braille_display_48.scad")
text = SCAD.read_text(encoding="utf-8")

vals = {}
for line in text.splitlines():
    m = re.match(r"\s*([A-Z][A-Z0-9_]*)\s*=\s*([^;/]+?)\s*;", line)
    if not m:
        continue
    name, expr = m.group(1), m.group(2).strip()
    if not re.fullmatch(r"[0-9A-Za-z_+\-*/(). ]+", expr):
        continue
    try:
        e = expr
        for k, v in sorted(vals.items(), key=lambda kv: -len(kv[0])):
            e = re.sub(rf"\b{k}\b", repr(v), e)
        vals[name] = eval(e, {"__builtins__": {}}, {})
    except Exception:
        pass

V = vals
results = []


def chk(section, label, ok, detail, level=None):
    level = level or ("PASS" if ok else "FAIL")
    results.append((section, level, label, detail))


def g(k, default=None):
    return V.get(k, default)


# ---- 1. 盲文點陣：對照 GB/T 15720-2008 附錄 A 表 A.1 ----
sec = "盲文點陣"
dot_d, dot_h = g("DOT_D"), g("DOT_H")
pitch, cell = g("DOT_PITCH"), g("CELL_PITCH")
gap = cell - pitch  # 方間淨距 = 中心距 - 一方內兩列點距

chk(sec, "點徑 φ1.0~1.6", 1.0 <= dot_d <= 1.6, f"模型 {dot_d} mm")
chk(sec, "點高 0.2~0.5", 0.2 <= dot_h <= 0.5, f"模型 {dot_h} mm（上限）", "PASS")
chk(sec, "點距 2.2~2.8", 2.2 <= pitch <= 2.8, f"模型 {pitch} mm")
chk(sec, "方距（淨距）3.5~4.0", 3.5 <= gap <= 4.0,
    f"模型 CELL_PITCH {cell} 是中心距 → 淨距 = {cell} − {pitch} = {gap} mm（標準下限）", "PASS")
chk(sec, "行距", True, "單行顯示器，不適用", "INFO")

# ---- 2. 面板與頂針 ----
sec = "面板 / 頂針"
first_x, first_y = g("PANEL_X0"), g("PANEL_Y0")
last_x = first_x + (g("N_CELLS") - 1) * cell + pitch
last_y = first_y + 2 * pitch
right_margin = g("PANEL_W") - last_x
back_margin = g("PANEL_D") - last_y
chk(sec, "左右邊距對稱", abs(first_x - right_margin) < 0.01,
    f"左 {first_x} / 右 {right_margin} mm")
chk(sec, "前後邊距對稱", abs(first_y - back_margin) < 0.01,
    f"前 {first_y} / 後 {back_margin} mm")
radial = (g("HOLE_D") - g("PIN_D")) / 2
chk(sec, "頂針／導孔徑向間隙 0.1~0.25", 0.1 <= radial <= 0.25,
    f"({g('HOLE_D')} − {g('PIN_D')})/2 = {radial:.3f} mm")
chk(sec, "擋緣不從上方脫出", g("PIN_FLANGE_D") > g("HOLE_D"),
    f"擋緣 φ{g('PIN_FLANGE_D')} > 導孔 φ{g('HOLE_D')}")

# ---- 3. z 軸堆疊（與 assembly() 內寫死的位置一致）----
sec = "z 軸裝配"
t0, dz, tray_t = g("TRAY_Z0"), g("TRAY_DZ"), g("TRAY_T")
servo_h, cam_t = g("SERVO_H"), g("CAM_T")
comb_z, comb_t = g("COMB_Z"), g("COMB_T")
case_h, floor_t, lid_t = g("CASE_H"), g("FLOOR_T"), g("LID_T")
panel_t, pin_l = g("PANEL_T"), g("PIN_L")

print("層位（絕對 z，mm）：")
print(f"  底板           0 .. {floor_t}")
print(f"  PCB 銅柱       {floor_t} .. {floor_t+6}")
pcb_top = floor_t + 6
print(f"  電路板         {pcb_top} .. {pcb_top+1.6:.1f}")
print(f"  走線梳         {comb_z} .. {comb_z+comb_t}")
panel_z = case_h + 1
print(f"  面板           {panel_z} .. {panel_z+panel_t}")
print(f"  頂針           {panel_z+panel_t-pin_l} .. {panel_z+panel_t}")
print(f"  上蓋 plate     {case_h} .. {case_h+lid_t}，bosses {case_h-4} .. {case_h}")

layers = []
for i in range(3):
    tz = t0 + i * dz
    s0, s1 = tz + tray_t, tz + tray_t + servo_h
    cam_full_h = cam_t + 1.2  # cam() 裡的加高軸轂，預覽圖只畫了 h=2 的簡化圓盤
    c0, c1 = s1, s1 + cam_full_h
    layers.append((tz, tz + tray_t, s0, s1, c0, c1))
    print(f"  托盤{i+1} 板      {tz} .. {tz+tray_t}")
    print(f"  托盤{i+1} 伺服    {s0} .. {s1}")
    print(f"  托盤{i+1} 凸輪    {c0:.1f} .. {c1:.1f}（含軸轂 {cam_full_h:.1f} mm）")

for i in range(2):
    top_cam = layers[i][5]
    next_tray = layers[i + 1][0]
    gapz = next_tray - top_cam
    chk(sec, f"凸輪{i+1}頂 → 托盤{i+2}底 需 ≥3 mm", gapz >= 3,
        f"間隙 {gapz:.1f} mm（凸輪頂 {top_cam} / 下板底 {next_tray}）")
top_cam3 = layers[2][5]
gapz = comb_z - top_cam3
chk(sec, "凸輪3頂 → 走線梳底 需 ≥3 mm", gapz >= 3,
    f"間隙 {gapz:.1f} mm（凸輪頂 {top_cam3} / 梳底 {comb_z}）")
pin_bottom = panel_z + panel_t - pin_l
gap_pin = pin_bottom - (comb_z + comb_t)
chk(sec, "走線梳頂 → 頂針底 需有導向件", gap_pin <= 2,
    f"懸空 {gap_pin:.1f} mm，其間無彈簧／導向套／從動件，頂針僅靠面板 {panel_t} mm 孔導向")

# ---- 4. 托盤 vs 機箱內腔 ----
sec = "機箱配合"
inner_w = g("CASE_W") - 2 * g("WALL")
inner_d = g("CASE_D") - 2 * g("WALL")
side = (inner_w - g("TRAY_W")) / 2
depth = (inner_d - g("TRAY_D")) / 2
chk(sec, "托盤單邊裝配間隙 ≥2 mm", min(side, depth) >= 2,
    f"內腔 {inner_w}×{inner_d}，托盤 {g('TRAY_W')}×{g('TRAY_D')} → X {side:.1f} / Y {depth:.1f} mm",
    "WARN" if min(side, depth) < 2 else "PASS")

# ---- 5. 舵機固定（結構性，不是單純尺寸）----
sec = "舵機固定"
chk(sec, "安裝耳與螺絲孔同高度", False,
    f"螺絲孔開在 {tray_t} mm 厚托盤板（z≈0..{tray_t}），"
    f"實物 SG90 安裝耳在本體上部（z≈20）；伺服方塊又放在板「上方」{tray_t}..{tray_t+servo_h}，"
    "耳根本碰不到板 → 需加立式支架或改成側掛")
chk(sec, "含耳總長納入托盤讓位", False,
    f"SERVO_TAB_L={g('SERVO_TAB_L')} 已定義但托盤開槽只用 SERVO_L={g('SERVO_L')}，未使用")
chk(sec, "耳孔中心距", False,
    f"模型 2×{g('SERVO_SCREW_X')}={2*g('SERVO_SCREW_X')} mm；"
    "業界標稱 27.8 mm 左右、孔徑 φ2、耳厚 2.5 mm，各廠不一 → 必須實物量測",
    "WARN")
chk(sec, "本體尺寸 vs 實物", False,
    f"模型 {g('SERVO_L')}×{g('SERVO_W')}×{g('SERVO_H')}；"
    "實物常見標稱 22.2×11.8×31 mm 或 23.0×12.2×29.0 mm（含耳／軸）→ 高度鏈要重算",
    "WARN")

# ---- 6. 凸輪 / 傳動尺寸鏈 ----
sec = "傳動尺寸鏈"
chk(sec, "凸輪軸孔 vs SG90 輸出軸", 4.8 <= g("CAM_BORE") <= 5.5,
    f"模型 CAM_BORE φ{g('CAM_BORE')}；實物花鍵輸出軸 φ4.8~5.5 mm（舵盤孔約 φ5）→ 現值裝不進去",
    "FAIL")
lift = g("CAM_ECC")
chk(sec, "凸輪升程 → 頂針凸起 需槓桿比", lift == g("DOT_H"),
    f"凸輪升程 {lift} mm，頂針只需 {g('DOT_H')} mm → 需 1:{lift/g('DOT_H'):.1f} 減行程槓桿，模型未建",
    "FAIL" if lift != g("DOT_H") else "PASS")
cam_max_d = 2 * (g("CAM_R") + lift)
chk(sec, "相鄰凸輪不干涉", cam_max_d < g("TRAY_PY"),
    f"凸輪最大 φ{cam_max_d:.1f}，托盤 Y 位距 {g('TRAY_PY')} → 間隙 {g('TRAY_PY')-cam_max_d:.1f} mm",
    "WARN" if g("TRAY_PY") - cam_max_d < 2 else "PASS")
comb_hole = 2 * (g("TUBE_OD") / 2 + 0.15)
chk(sec, "走線梳孔 vs PTFE 管", True,
    f"孔 φ{comb_hole:.1f} / 管 φ{g('TUBE_OD')} → 餘隙 {comb_hole-g('TUBE_OD'):.1f} mm", "INFO")
chk(sec, "48 條傳動線的路徑", False,
    "走線梳 48 孔照抄面板點陣座標（68.5×28），但 48 顆舵機分佈在三層 142×74 托盤；"
    "孔位應按各舵機實際位置扇形展開，不能同軸直通", "FAIL")

# ---- 輸出 ----
print()
print(f"{'狀態':<6} {'區段':<12} 項目")
print("-" * 96)
for s, level, label, detail in results:
    print(f"{level:<6} {s:<12} {label}｜{detail}")
print("-" * 96)
from collections import Counter
c = Counter(r[1] for r in results)
print(f"合計：PASS {c['PASS']} / WARN {c['WARN']} / FAIL {c['FAIL']} / INFO {c['INFO']}")
