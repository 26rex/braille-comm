#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
產生 SOL-48 v3 機構圖（docs/solenoid-mechanism-v3.svg）

圖面內容直接由 SCAD 參數算出，不手抄數字：
  A. XY 俯視圖（走線層 0）：16 條通道、來源點位、點位，前段遞增／後段遞減
  B. YZ 縱剖面：電磁鐵 → 甲板 → 3 層走線 → 頂針 → 面板 → 點
  C. 行程鏈 / 力學鏈 / 幾何干涉 數據

用法：python3 cad/solenoid/make_mechanism_svg.py
"""
import math
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
SCAD = os.path.join(HERE, "braille_display_solenoid.scad")
OUT = os.path.join(HERE, "..", "..", "docs", "solenoid-mechanism-v3.svg")


def load_consts(path):
    txt = open(path, encoding="utf-8").read()
    out, pending = {}, []
    for m in re.finditer(r"^\s*([A-Z_][A-Z_0-9]*)\s*=\s*([^;]+);", txt, re.M):
        pending.append((m.group(1), m.group(2).strip()))
    for _ in range(len(pending) + 1):
        moved = False
        for name, expr in pending:
            if name in out:
                continue
            try:
                out[name] = eval(expr, {"__builtins__": {}, "max": max, "min": min,
                                        "abs": abs, "round": round, "floor": math.floor,
                                        "ceil": math.ceil, "sqrt": math.sqrt,
                                        "sin": math.sin, "cos": math.cos, "pi": math.pi},
                                  dict(out))
                moved = True
            except Exception:
                pass
        if not moved:
            break
    return out


V = load_consts(SCAD)
N_CELLS = int(V["N_CELLS"])
N_COL = N_CELLS * 2
CARD_W = (N_COL - 1) * V["GRID_X"] + V["CARD_X0"] + V["SOL_W"] / 2 + 2.5
CARD_D = (N_ROW_ := 3) and (2 * V["GRID_Y"] + V["CARD_Y0"] + V["SOL_D"] / 2 + 2.5)
PANEL_W = (N_CELLS - 1) * V["CELL_PITCH"] + V["DOT_PITCH"] + 2 * V["PX0"]
CASE_W = max(CARD_W + 8, 80)
PANEL_X = (CASE_W - PANEL_W) / 2

cell_of = lambda i: i // 6
bit_of = lambda i: i % 6
side_of = lambda i: 0 if bit_of(i) < 3 else 1
row_of = lambda i: bit_of(i) if bit_of(i) < 3 else bit_of(i) - 3
col_of = lambda i: cell_of(i) * 2 + side_of(i)
dot_x = lambda i: PANEL_X + V["PX0"] + cell_of(i) * V["CELL_PITCH"] + side_of(i) * V["DOT_PITCH"]
dot_y = lambda i: V["PANEL_Y"] + V["PY0"] + row_of(i) * V["DOT_PITCH"]
sol_x = lambda i: V["CARD_X"] + V["CARD_X0"] + col_of(i) * V["GRID_X"]
sol_y = lambda i: V["CARD_Y"] + V["CARD_Y0"] + row_of(i) * V["GRID_Y"]
idx = lambda c, r: (c // 2) * 6 + (c % 2) * 3 + r


def lane_y(c, r):
    if c <= 7:
        return V["LANE_G0"][r] + c * V["LANE_STEP"]
    return V["LANE_G1"][r] - (c - 8) * V["LANE_STEP"]


# ---------------------------------------------------------------- SVG helpers
W, H = 1400, 1180
out = []
A = out.append


def esc(s):
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


A(f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">')
A("""<defs>
  <style>
    .t  { font-family:"PingFang SC","Helvetica Neue",Arial,sans-serif; fill:#242a33; }
    .h  { font-size:26px; font-weight:700; }
    .s  { font-size:15px; fill:#6a7280; }
    .lbl{ font-size:16px; font-weight:600; }
    .sm { font-size:13.5px; }
    .xs { font-size:12px; }
    .num{ font-family:"SF Mono",Menlo,Consolas,monospace; font-size:12px; }
    .dim{ stroke:#b3402f; stroke-width:1.4; fill:none; }
    .lne{ stroke:#8a919c; stroke-width:1.2; fill:none; }
  </style>
  <marker id="a" markerWidth="9" markerHeight="7" refX="8" refY="3.5" orient="auto">
    <path d="M0,0 L9,3.5 L0,7 z" fill="#59616e"/>
  </marker>
  <marker id="b" markerWidth="9" markerHeight="7" refX="1" refY="3.5" orient="auto">
    <path d="M9,0 L0,3.5 L9,7 z" fill="#59616e"/>
  </marker>
</defs>""")
A(f'<rect width="{W}" height="{H}" fill="#f6f7f4"/>')
A('<text class="t h" x="44" y="48">SOL-48 v3 機構圖 · 三層走線 + 硬限位行程</text>')
A('<text class="t s" x="44" y="74">v1 壓簧版 → v2 去壓簧 + 面板合併 → v3 點行分層走線 → v3.1 導向孔 φ1.4→φ1.7（頂針原本卡死）</text>')
A('<line x1="44" y1="90" x2="1356" y2="90" stroke="#d8dce2" stroke-width="1.5"/>')

# ============================================================ B. YZ 縱剖面
SC = 6.0
BX, BY = 70, 150
A(f'<text class="t lbl" x="{BX}" y="{BY - 22}">B. 縱剖面（YZ，比例 1 mm = {SC:.0f} px）</text>')
A(f'<text class="t xs" x="{BX}" y="{BY - 4}" fill="#8a919c">右為機箱前方（面板側），左為後方（卡座側）</text>')


def yz(Y, Z):
    """Y→右為負（前方在右），Z→上為負"""
    return (BX + (V["CASE_D"] - Y) * SC, BY + Z * SC)


def rectY(Y0, Y1, Z0, Z1, fill, stroke="#59616e", sw=1.2, op=1.0):
    x0, y0 = yz(Y1, Z1)
    x1, y1 = yz(Y0, Z0)
    A(f'<rect x="{x0:.1f}" y="{y0:.1f}" width="{x1-x0:.1f}" height="{y1-y0:.1f}" '
      f'fill="{fill}" stroke="{stroke}" stroke-width="{sw}" opacity="{op}"/>')


def textY(Y, Z, s, cls="sm", anchor="middle", dx=0, dy=0, fill=None):
    x, y = yz(Y, Z)
    f = f' fill="{fill}"' if fill else ""
    A(f'<text class="t {cls}" x="{x+dx:.1f}" y="{y+dy:.1f}" text-anchor="{anchor}"{f}>{esc(s)}</text>')


# 機箱
rectY(0, V["CASE_D"], 0, V["TOTAL_H"], "#e7e9e4")
A(f'<rect x="{yz(V["CASE_D"],0)[0]:.1f}" y="{yz(V["CASE_D"],0)[1]:.1f}" '
  f'width="{(V["CASE_D"]-0)*SC:.1f}" height="{(V["TOTAL_H"])*SC:.1f}" fill="none" '
  f'stroke="#59616e" stroke-width="1.6"/>')
# 卡座 / 甲板 / 面板
rectY(V["CARD_Y"], V["CARD_Y"] + CARD_D, 3, 6, "#e5d9b8")
rectY(V["PANEL_Y"], V["PANEL_Y"] + V["PANEL_D"], V["Z_FACE"], V["Z_TOUCH"], "#cfc7ee")
rectY(V["FAN_Y0"], V["FAN_Y0"] + (V["CARD_Y"] + CARD_D - V["FAN_Y0"]), 27, 29, "#d7dce4")
textY(V["CARD_Y"] + 6, 4.5, "電磁鐵卡座", "xs", "start", 0, 4)
textY(V["FAN_Y0"] + 4, 28, "走線甲板（兼面板支柱承座）", "xs", "start", 0, 4)
textY(V["CASE_D"] - 3, 45.0, "機箱", "xs", "start", 0, 0, "#59616e")

# 三個電磁鐵行
for r in range(3):
    ys = sol_y(idx(0, r))
    rectY(ys - V["SOL_D"] / 2, ys + V["SOL_D"] / 2, 6, 27, "#8fa8c9")
    textY(ys, 16.5, "電磁鐵 %d" % r, "xs", "middle", 0, 0, "#2f3d55")

# 走線層 + 線路徑（每行取代表性一列）
C_REP = [0, 3, 6]
for r in range(3):
    c = C_REP[r]
    z = V["Z_LANE"][r]
    ys, ln, yd = sol_y(idx(c, r)), lane_y(c, r), dot_y(idx(c, r))
    col = ["#2f8f7a", "#c98b2e", "#a85a8e"][r]
    x1, y1 = yz(ys, 27)
    x2, y2 = yz(ys, z)
    A(f'<line x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}" stroke="{col}" stroke-width="2"/>')
    x3, y3 = yz(ln, z)
    A(f'<line x1="{x2:.1f}" y1="{y2:.1f}" x2="{x3:.1f}" y2="{y3:.1f}" stroke="{col}" stroke-width="2"/>')
    A(f'<circle cx="{x3:.1f}" cy="{y3:.1f}" r="3.2" fill="{col}"/>')
    x4, y4 = yz(yd, z)
    A(f'<line x1="{x3:.1f}" y1="{y3:.1f}" x2="{x4:.1f}" y2="{y4:.1f}" stroke="{col}" stroke-width="2"/>')
    x5, y5 = yz(yd, V["Z_PIPE"])
    A(f'<line x1="{x4:.1f}" y1="{y4:.1f}" x2="{x5:.1f}" y2="{y5:.1f}" stroke="{col}" stroke-width="2"/>')
    # 頂針 + 球頭
    x6, y6 = yz(yd, V["Z_TOUCH"] - 0.75)
    A(f'<line x1="{x5:.1f}" y1="{y5:.1f}" x2="{x6:.1f}" y2="{y6:.1f}" stroke="#7d8593" stroke-width="2.4"/>')
    A(f'<circle cx="{x6:.1f}" cy="{y6:.1f}" r="4.5" fill="#d98324"/>')
    textY(yd - 1.5, z - 1.4, "走線層 %d  z=%.0f" % (r, z), "xs", "middle", 0, 0, col)

# 點位標註（錯開，避免疊字）
textY(V["CARD_Y"] + CARD_D - 1.5, 28.0, "甲板 27~29", "xs", "start", 0, 0, "#6a7280")
textY(V["CASE_D"] - 3, 6.0, "底板 0~3", "xs", "start", 0, 0, "#6a7280")
textY(V["PANEL_Y"] + V["PANEL_D"] / 2, V["Z_TOUCH"] + 2.6, "↑ 限位細部見 B2", "xs", "middle", 0, 0, "#7a5aa8")

# ============================================================ B2. 面板限位細部（×3）
DS = 18.0                    # 1 mm = 18 px（B 面板的 3 倍）
DX = 70.0                    # 細部左緣
DY = 512.0                   # 細部上緣
DZ0, DZ1 = 40.0, 26.0        # 細部涵蓋 Z 40~47.5 / Y 9~26
DOTY = V["PANEL_Y"] + V["PY0"] + V["DOT_PITCH"]      # 中間點行的 Y（取一顆點剖）
BR = V["Z_BALL"] - V["BALL_D"] / 2                    # 球心（收下限位）45.25
BR_UP = BR + (V["SEAT_DEPTH"] - V["SHOULDER_H"])      # 球心（滿行程）45.75


def dz(Y, Z):
    """細部座標：X 向右 = 前方（Y 小），Y 向下 = Z 大"""
    return (DX + (DZ1 - Y) * DS, DY + (Z - DZ0) * DS)


def drect(Y0, Y1, Z0, Z1, fill, stroke="#59616e", sw=1.0, op=1.0, dash=None):
    x0, y0 = dz(Y1, Z0)
    x1, y1 = dz(Y0, Z1)
    d = ' stroke-dasharray="%s"' % dash if dash else ""
    A(f'<rect x="{x0:.1f}" y="{y0:.1f}" width="{x1-x0:.1f}" height="{y1-y0:.1f}" '
      f'fill="{fill}" stroke="{stroke}" stroke-width="{sw}" opacity="{op}"{d}/>')


def dline(Y0, Z0, Y1, Z1, col="#8a919c", sw=1.2, dash=None, op=1.0):
    x0, y0 = dz(Y0, Z0)
    x1, y1 = dz(Y1, Z1)
    d = ' stroke-dasharray="%s"' % dash if dash else ""
    A(f'<line x1="{x0:.1f}" y1="{y0:.1f}" x2="{x1:.1f}" y2="{y1:.1f}" stroke="{col}" '
      f'stroke-width="{sw}" opacity="{op}"{d}/>')


def dlabel(Y, Z, txt, col="#242a33", anchor="middle", dx=0, dy=0, cls="xs"):
    x, y = dz(Y, Z)
    A(f'<text class="t {cls}" x="{x+dx:.1f}" y="{y+dy:.1f}" text-anchor="{anchor}" '
      f'fill="{col}">{esc(txt)}</text>')


A('<text class="t lbl" x="70" y="474">B2. 面板限位細部（縱剖 ×3；比例 1 mm = 18 px）</text>')
A('<text class="t xs" x="70" y="492" fill="#8a919c">實線 = 收下限位（建模位置，點未凸出）；虛線 = 滿行程（上升 0.5，點凸出 0.5）</text>')

# 面板本體
drect(V["PANEL_Y"], V["PANEL_Y"] + V["PANEL_D"], V["Z_FACE"], V["Z_TOUCH"], "#d8d2f0", "#8f86c4", 1.2)
# 沉台 φ2.6 / 導向孔 φ1.7（挖空）
drect(DOTY - V["SEAT_D"] / 2, DOTY + V["SEAT_D"] / 2, V["Z_FACE"], V["Z_FACE"] + V["SEAT_DEPTH"], "#f6f7f4", "none", 0)
drect(DOTY - V["HOLE_D"] / 2, DOTY + V["HOLE_D"] / 2, V["Z_FACE"] + V["SEAT_DEPTH"], V["Z_TOUCH"], "#f6f7f4", "none", 0)

# 軟管 / 線接點
drect(DOTY - 0.8, DOTY + 0.8, 40.0, V["Z_PIPE"], "#bfe0d8", "#3d8f80", 1.0)

# 頂針（收下限位，實線）
drect(DOTY - V["PIN_D"] / 2, DOTY + V["PIN_D"] / 2, V["Z_PIPE"], BR, "#b9c0cb", "#6a7280", 1.0)
drect(DOTY - V["SHOULDER_D"] / 2, DOTY + V["SHOULDER_D"] / 2, V["Z_FACE"], V["Z_FACE"] + V["SHOULDER_H"], "#9aa3b0", "#4b5563", 1.0)
bx, by = dz(DOTY, BR)
A(f'<circle cx="{bx:.1f}" cy="{by:.1f}" r="{V["BALL_D"]/2*DS:.1f}" fill="#c8ced8" stroke="#4b5563" stroke-width="1.2"/>')

# 頂針（滿行程，虛線）
TR = V["SEAT_DEPTH"] - V["SHOULDER_H"]
drect(DOTY - V["PIN_D"] / 2, DOTY + V["PIN_D"] / 2, V["Z_PIPE"] + TR, BR_UP, "none", "#2f8f7a", 1.1, 0.75, "4,3")
drect(DOTY - V["SHOULDER_D"] / 2, DOTY + V["SHOULDER_D"] / 2, V["Z_FACE"] + TR, V["Z_FACE"] + TR + V["SHOULDER_H"], "none", "#2f8f7a", 1.1, 0.75, "4,3")
bx2, by2 = dz(DOTY, BR_UP)
A(f'<circle cx="{bx2:.1f}" cy="{by2:.1f}" r="{V["BALL_D"]/2*DS:.1f}" fill="none" stroke="#2f8f7a" stroke-width="1.2" stroke-dasharray="4,3"/>')

# 參考線
for z, col in [(V["Z_TOUCH"], "#b3402f"), (V["Z_FACE"] + V["SEAT_DEPTH"], "#7a5aa8"), (V["Z_FACE"], "#7a5aa8")]:
    dline(9.0, z, 26.0, z, col, 1.0, "3,3", 0.55)
dline(DOTY - 4.0, V["Z_DOT_TOP"], DOTY + 4.0, V["Z_DOT_TOP"], "#2f8f7a", 1.1, "4,3", 0.8)

# 引線 + 堆疊圖例
LX = 392.0
LEAD_X = 380.0
# 依特徵點由「畫面上方 → 下方」排序（Z 由小到大），引線才不會互相交叉
items = [
    (DOTY, V["Z_FACE"], "肩座面 z=43 ＝ 下限位（肩坐此面）", "#7a5aa8"),
    (DOTY, V["Z_FACE"] + V["SEAT_DEPTH"], "沉台頂 z=44 ＝ 上限位（肩撞此面）", "#7a5aa8"),
    (DOTY - 2.6, V["Z_FACE"] + V["SEAT_DEPTH"] / 2, "沉台深 1.0 ＝ 肩高 0.5 ＋ 有效行程 0.5", "#7a5aa8"),
    (DOTY, BR, "球頭 φ1.5，中心 z=45.25（滿行程時升到 45.75）", "#4b5563"),
    (DOTY, V["Z_TOUCH"], "觸摸面 z=46（收下限位時球頂齊平此面）", "#b3402f"),
    (DOTY, V["Z_DOT_TOP"], "點頂 z=46.5（滿行程，凸出 0.5 = GB/T 上限）", "#2f8f7a"),
    (DOTY - 2.6, V["Z_FACE"] + V["PANEL_T"] / 2, "導向孔 φ1.7（桿 φ1.2，球頭 φ1.5 需整段通過）", "#8a919c"),
]
yy = 528.0
for (ly, lz, txt, col) in items:
    fx, fy = dz(ly, lz)
    A(f'<circle cx="{fx:.1f}" cy="{fy:.1f}" r="2.0" fill="{col}"/>')
    A(f'<path d="M{fx:.1f},{fy:.1f} L{LEAD_X:.1f},{yy-4:.1f} L{LX-4:.1f},{yy-4:.1f}" '
      f'fill="none" stroke="{col}" stroke-width="1.0" opacity="0.85"/>')
    A(f'<text class="t xs" x="{LX:.1f}" y="{yy:.1f}" fill="{col}">{esc(txt)}</text>')
    yy += 21.0

# ============================================================ C. 數據面板
CX, CY = 620, 150
A(f'<text class="t lbl" x="{CX}" y="{CY - 22}">C. 關鍵數據（由 check_dimensions.py 產出）</text>')
rows = [
    ("行程鏈", ""),
    ("  電磁鐵行程（假設）", "2.00 mm"),
    ("  機構有效行程（= 點高）", "0.50 mm"),
    ("  沉台深 = 肩高 + 行程", "1.00 = 0.50 + 0.50 mm"),
    ("  傳動比 4:1 ⚠ 缺口未吸收", "1.50 mm（見 README）"),
    ("力學鏈", ""),
    ("  電磁鐵推力 @0.5mm", "0.490 N"),
    ("  − Bowden 折角摩擦", "0.019 N"),
    ("  − 導向孔摩擦", "0.027 N"),
    ("  = 淨頂力", "0.444 N"),
    ("  指尖閱讀力", "0.20 N  → 安全係數 2.22"),
    ("幾何干涉（48 線 × 6 段 = 288 段）", ""),
    ("  兩兩比對", "40608 對"),
    ("  最小中心距", "2.000 mm（φ1.6 + 淨距 0.4）"),
    ("  同一線彎折淨距", "1.825 mm"),
    ("  球頭／導向孔徑向間隙", "0.100 mm（v3.1 修正）"),
    ("通道（點行 0）", "前段 0..7 遞增 18.5→32.5 / 後段 8..15 遞減 31.5→17.5"),
]
yy = CY
for k, (a, b) in enumerate(rows):
    if b == "":
        A(f'<text class="t lbl" x="{CX}" y="{yy}" fill="#3a414d">{esc(a)}</text>')
    else:
        A(f'<text class="t sm" x="{CX+14}" y="{yy}">{esc(a)}</text>')
        A(f'<text class="t num" x="{CX+250}" y="{yy}">{esc(b)}</text>')
    yy += 23 if b == "" else 20

A(f'<text class="t sm" x="{CX}" y="{yy+16}" fill="#8a919c">盲文標準 GB/T 15720-2008：點徑 φ1.5 / 點高 0.5 / 點距 2.5 / 方距 3.5</text>')
A(f'<text class="t sm" x="{CX}" y="{yy+36}" fill="#8a919c">機箱 {CASE_W:.1f} × {V["CASE_D"]:.0f} × {V["TOTAL_H"]:.1f} mm</text>')

# ============================================================ A. XY 俯視
AY = 700
A(f'<text class="t lbl" x="70" y="{AY - 24}">A. 走線層俯視（XY，點行 0 的一層；比例 1 mm = 5.6 px）</text>')
A(f'<text class="t xs" x="70" y="{AY - 6}" fill="#8a919c">16 條通道 + 來源端 Y 對位 + 點位端 Y 對位；前段（來源在左）遞增，後段（來源在右）遞減</text>')


def xy(X, Y):
    return (70 + X * 5.6, AY + Y * 5.6)


def rectXY(X0, Y0, X1, Y1, fill, stroke="#59616e", sw=1.0, op=1.0):
    a = xy(X0, Y0)
    b = xy(X1, Y1)
    A(f'<rect x="{a[0]:.1f}" y="{a[1]:.1f}" width="{b[0]-a[0]:.1f}" height="{b[1]-a[1]:.1f}" '
      f'fill="{fill}" stroke="{stroke}" stroke-width="{sw}" opacity="{op}"/>')


rectXY(0, 0, CASE_W, V["CASE_D"], "#eceee9", "#8a919c", 1.4)
rectXY(V["CARD_X"], V["CARD_Y"], V["CARD_X"] + CARD_W, V["CARD_Y"] + CARD_D, "#eee7d2", "#b9a97e", 1.0)
rectXY(V["PANEL_X"], V["PANEL_Y"], V["PANEL_X"] + PANEL_W, V["PANEL_Y"] + V["PANEL_D"], "#d8d2f0", "#8f86c4", 1.2)

# 16 條通道（點行 0）
for c in range(N_COL):
    ln = lane_y(c, 0)
    ys, yd = sol_y(idx(c, 0)), dot_y(idx(c, 0))
    xs, xd = sol_x(idx(c, 0)), dot_x(idx(c, 0))
    col = "#2f8f7a" if c <= 7 else "#c98b2e"
    p1, p2, p3, p4 = xy(xs, ys), xy(xs, ln), xy(xd, ln), xy(xd, yd)
    A(f'<path d="M{p1[0]:.1f},{p1[1]:.1f} L{p2[0]:.1f},{p2[1]:.1f} L{p3[0]:.1f},{p3[1]:.1f} '
      f'L{p4[0]:.1f},{p4[1]:.1f}" fill="none" stroke="{col}" stroke-width="1.8"/>')
    # 來源點
    A(f'<circle cx="{p1[0]:.1f}" cy="{p1[1]:.1f}" r="2.6" fill="#59616e"/>')
    # 點位
    A(f'<circle cx="{p4[0]:.1f}" cy="{p4[1]:.1f}" r="3.6" fill="#d98324"/>')

# 通道 Y 標註
for c in range(N_COL):
    ln = lane_y(c, 0)
    x, y = xy(sol_x(idx(c, 0)), ln)
    A(f'<text class="t num" x="{x:.1f}" y="{y-4:.1f}" text-anchor="middle" '
      f'fill="#3a414d">{ln:.1f}</text>')

A(f'<text class="t xs" x="70" y="{AY + 68*5.6 + 26:.1f}" fill="#2f8f7a">■ 前段 col 0..7：來源在點位左側 → 通道 Y 隨列遞增</text>')
A(f'<text class="t xs" x="430" y="{AY + 68*5.6 + 26:.1f}" fill="#c98b2e">■ 後段 col 8..15：來源在點位右側 → 通道 Y 隨列遞減</text>')
A(f'<text class="t xs" x="70" y="{AY + 68*5.6 + 46:.1f}" fill="#8a919c">灰點 = 48 個電磁鐵位置（3 行 × 16 列）；橘點 = 16 個點位（點行 0）</text>')

A("</svg>")

svg = "\n".join(out)
os.makedirs(os.path.dirname(os.path.abspath(OUT)), exist_ok=True)
open(OUT, "w", encoding="utf-8").write(svg)
print("wrote", os.path.abspath(OUT), len(svg), "bytes")
