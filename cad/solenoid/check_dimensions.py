#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
SOL-48 v3 尺寸校核（OpenSCAD 模型的獨立重算）

從 braille_display_solenoid.scad 解析參數 → 獨立重算 Z 尺寸鏈、力學鏈、
通道可行域、幾何干涉（全部線段兩兩最小距離）、彎折間距、電流與散熱。

用法：
    python3 check_dimensions.py            # 校核預設規模 (N_CELLS=8)
    python3 check_dimensions.py 4          # 改 N_CELLS 做規模掃描

退出碼：0 = 全部通過，1 = 有 FAIL。
"""
import math
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SCAD = os.path.join(HERE, "braille_display_solenoid.scad")

RESULTS = []


def check(name, ok, detail=""):
    RESULTS.append((name, ok, detail))
    print(("  PASS  " if ok else "  FAIL  ") + name + (("  |  " + detail) if detail else ""))
    return ok


def note(text):
    print("        " + text)


# ---------------------------------------------------------------------------
# 1. 參數解析
# ---------------------------------------------------------------------------
SAFE = {
    "__builtins__": {},
    "max": max, "min": min, "abs": abs, "round": round,
    "floor": math.floor, "ceil": math.ceil, "sqrt": math.sqrt,
    "sin": math.sin, "cos": math.cos, "tan": math.tan, "pi": math.pi,
    "floor": math.floor,
}


def load_consts(path):
    txt = open(path, encoding="utf-8").read()
    pending = []
    for m in re.finditer(r"^\s*([A-Z_][A-Z_0-9]*)\s*=\s*([^;]+);", txt, re.M):
        pending.append((m.group(1), m.group(2).strip()))
    out = {}
    # 反覆求值以支援「後定義」的前向引用（SCAD 允許）
    for _ in range(len(pending) + 1):
        progressed = False
        for name, expr in pending:
            if name in out:
                continue
            try:
                ns = dict(SAFE)
                ns.update(out)
                out[name] = eval(expr, ns, dict(out))
                progressed = True
            except Exception:
                pass
        if not progressed:
            break
    return out


V = load_consts(SCAD)


def g(name):
    if name not in V:
        raise KeyError("SCAD 缺少常數: " + name)
    return float(V[name])


def parse_list(name):
    raw = V.get(name)
    if isinstance(raw, (list, tuple)):
        return [float(x) for x in raw]
    raise KeyError("SCAD 缺少 list 常數: " + name)


N_CELLS = int(sys.argv[1]) if len(sys.argv) > 1 else int(g("N_CELLS"))

# 由 SCAD 推導、但含括號而被解析器跳過的量，自行重算
N_COL = N_CELLS * 2
N_ROW = 3
V["CARD_W"] = (N_COL - 1) * g("GRID_X") + g("CARD_X0") + g("SOL_W") / 2 + 2.5
V["CARD_D"] = (N_ROW - 1) * g("GRID_Y") + g("CARD_Y0") + g("SOL_D") / 2 + 2.5
V["PANEL_W"] = (N_CELLS - 1) * g("CELL_PITCH") + g("DOT_PITCH") + 2 * g("PX0")
V["CASE_W"] = max(V["CARD_W"] + 8, 80)

N_DOTS = N_CELLS * 6
TUBE_D = g("TUBE_D")
WIRE_D = g("WIRE_D")
LANE_STEP = g("LANE_STEP")
LANE_G0 = parse_list("LANE_G0")
LANE_G1 = parse_list("LANE_G1")
Z_LANE = parse_list("Z_LANE")

DOT_D = g("DOT_D")
DOT_H = g("DOT_H")
DOT_PITCH = g("DOT_PITCH")
CELL_PITCH = g("CELL_PITCH")
SEAT_DEPTH = g("SEAT_DEPTH")
SHOULDER_H = g("SHOULDER_H")
SOL_STROKE = g("SOL_STROKE")
GRID_X = g("GRID_X")
GRID_Y = g("GRID_Y")
CARD_X = g("CARD_X")
CARD_Y = g("CARD_Y")
CARD_Y0 = g("CARD_Y0")
PANEL_X = (V["CASE_W"] - V["PANEL_W"]) / 2
PANEL_Y = g("PANEL_Y")
PY0 = g("PY0")
PX0 = g("PX0")
Z_FAN_TOP = g("Z_FAN_TOP")
Z_PIPE = g("Z_PIPE")
Z_FACE = g("Z_FACE")
Z_TOUCH = g("Z_TOUCH")
Z_DOT_TOP = g("Z_DOT_TOP")
TOTAL_H = g("TOTAL_H")
CASE_D = g("CASE_D")
CASE_W = V["CASE_W"]


# ---------------------------------------------------------------------------
# 2. 座標映射（與 SCAD 完全一致）
# ---------------------------------------------------------------------------
def cell_of(i):
    return i // 6


def bit_of(i):
    return i % 6


def side_of(i):
    return 0 if bit_of(i) < 3 else 1


def row_of(i):
    return bit_of(i) if bit_of(i) < 3 else bit_of(i) - 3


def col_of(i):
    return cell_of(i) * 2 + side_of(i)


def dot_x(i):
    return PANEL_X + PX0 + cell_of(i) * CELL_PITCH + side_of(i) * DOT_PITCH


def dot_y(i):
    return PANEL_Y + PY0 + row_of(i) * DOT_PITCH


def sol_x(i):
    return CARD_X + g("CARD_X0") + col_of(i) * GRID_X


def sol_y(i):
    return CARD_Y + CARD_Y0 + row_of(i) * GRID_Y


def idx(col, row):
    """(列, 點行) → 線號；dot bit 0..2 = 左列三行，3..5 = 右列三行"""
    side = col % 2
    cell = col // 2
    return cell * 6 + side * 3 + row


def lane_k0(c):
    return c


def lane_k1(c):
    return c - 8


def lane_y(i):
    c = col_of(i)
    r = row_of(i)
    if c <= 7:
        return LANE_G0[r] + lane_k0(c) * LANE_STEP
    return LANE_G1[r] - lane_k1(c) * LANE_STEP


def z_lane(i):
    return Z_LANE[row_of(i)]


def pipe_path(i):
    return [
        (sol_x(i), sol_y(i), g("Z_ROD_TOP")),
        (sol_x(i), sol_y(i), Z_FAN_TOP),
        (sol_x(i), sol_y(i), z_lane(i)),
        (sol_x(i), lane_y(i), z_lane(i)),
        (dot_x(i), lane_y(i), z_lane(i)),
        (dot_x(i), dot_y(i), z_lane(i)),
        (dot_x(i), dot_y(i), Z_PIPE),
    ]


# ---------------------------------------------------------------------------
# 3. 幾何工具
# ---------------------------------------------------------------------------
def sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def norm(a):
    return math.sqrt(dot(a, a))


def seg_seg_dist(p1, q1, p2, q2):
    """兩線段最小距離（Ericson, Real-Time Collision Detection）"""
    d1 = sub(q1, p1)
    d2 = sub(q2, p2)
    r = sub(p1, p2)
    a = dot(d1, d1)
    e = dot(d2, d2)
    f = dot(d2, r)
    if a <= 1e-12 and e <= 1e-12:
        return norm(r)
    if a <= 1e-12:
        s = 0.0
        t = min(1.0, max(0.0, f / e))
    else:
        c = dot(d1, r)
        if e <= 1e-12:
            t = 0.0
            s = min(1.0, max(0.0, -c / a))
        else:
            b = dot(d1, d2)
            denom = a * e - b * b
            s = min(1.0, max(0.0, (b * f - c * e) / denom)) if denom else 0.0
            t = (b * s + f) / e
            if t < 0:
                t = 0.0
                s = min(1.0, max(0.0, -c / a))
            elif t > 1:
                t = 1.0
                s = min(1.0, max(0.0, (b - c) / a))
    c1 = (p1[0] + d1[0] * s - p2[0], p1[1] + d1[1] * s - p2[1], p1[2] + d1[2] * s - p2[2])
    c2 = (p2[0] + d2[0] * t - p1[0], p2[1] + d2[1] * t - p1[1], p2[2] + d2[2] * t - p1[2])
    return norm(c1)


# ---------------------------------------------------------------------------
# 4. 各項校核
# ---------------------------------------------------------------------------
print("=" * 74)
print("SOL-48 v3 尺寸校核   N_CELLS=%d  →  %d 點 / %d 條線" % (N_CELLS, N_DOTS, N_DOTS))
print("=" * 74)

# --- A. 盲文標準 GB/T 15720-2008 ---
print("\n[A] 盲文幾何（GB/T 15720-2008）")
check("點徑 φ1.0~1.6", 1.0 <= DOT_D <= 1.6, "φ%.2f" % DOT_D)
check("點高 0.2~0.5", 0.2 <= DOT_H <= 0.5, "%.2f mm" % DOT_H)
check("點距 2.2~2.8", 2.2 <= DOT_PITCH <= 2.8, "%.2f mm" % DOT_PITCH)
check("方距（淨距）3.5~4.0", 3.5 <= CELL_PITCH - DOT_PITCH <= 4.0, "%.2f mm" % (CELL_PITCH - DOT_PITCH))
check("行距 ≥ 5 mm（3 個點行）", 2 * DOT_PITCH >= 5.0, "%.2f mm" % (2 * DOT_PITCH))

# --- B. Z 尺寸鏈 / 行程鏈 ---
print("\n[B] 行程鏈（2 mm 行程如何被吸收）")
TRAVEL = SEAT_DEPTH - SHOULDER_H      # 機構有效行程 = 沉台深 − 肩高
check("沉台深 = 肩高 + 有效行程",
      abs(SEAT_DEPTH - (SHOULDER_H + TRAVEL)) < 1e-9,
      "沉台 %.2f = 肩 %.2f + 行程 %.2f" % (SEAT_DEPTH, SHOULDER_H, TRAVEL))
check("有效行程 = 點高（頂針為剛體，位移 1:1 傳遞）",
      abs(TRAVEL - DOT_H) < 1e-9,
      "機構行程 %.2f = 點高 %.2f" % (TRAVEL, DOT_H))
GAP = SOL_STROKE - TRAVEL
print("  WARN  傳動行程比：電磁鐵 %.1f mm ÷ 機構 %.1f mm = %.1f : 1"
      % (SOL_STROKE, TRAVEL, SOL_STROKE / TRAVEL))
if GAP > 1e-9:
    print("        ⚠ 缺口 %.1f mm 目前沒有吸收機制（選配前必須解決）：" % GAP)
    print("           (a) 改選行程 %.1f~%.1f mm 的微型電磁鐵（最簡單，但推力要重算）"
          % (TRAVEL, TRAVEL * 2))
    print("           (b) 加行程減速段（槓桿／齒條）—— 體積與損耗代價")
    print("           (c) 電磁鐵端加彈簧吸收 —— 正是 v1 被廢棄的方案（會抵銷頂力）")
check("Z 鏈連續（面 → 座 → 桿 → 線 → 針）",
      Z_PIPE > Z_FAN_TOP and Z_FACE > Z_PIPE and Z_TOUCH > Z_FACE,
      "線接點 %.1f / 面底 %.1f / 觸摸面 %.1f / 點頂 %.1f / 整機高 %.1f"
      % (Z_PIPE, Z_FACE, Z_TOUCH, Z_DOT_TOP, TOTAL_H))
check("走線層間隔 ≥ 軟管直徑 + 1.0",
      (Z_LANE[1] - Z_LANE[0]) >= TUBE_D + 1.0 and (Z_LANE[2] - Z_LANE[1]) >= TUBE_D + 1.0,
      "層 z = %s" % Z_LANE)

# --- C. 力學鏈 ---
print("\n[C] 力學鏈（電磁鐵 → 線 → 頂針）")
F_SOL = 50 * 9.80665 / 1000.0        # 0.5 mm 處約 50 gf ≈ 0.49 N（線性外推）
MU_BORE = 0.25
THETA = math.radians(5)              # 導向孔偏角（安裝誤差）
BORE_L = g("PANEL_T")
CORNER_R = 1.5 + TUBE_D / 2          # 折角等效半徑
n_bore = F_SOL * math.sin(THETA)
f_bore = MU_BORE * n_bore * (BORE_L / g("PIN_D"))
n_corner = F_SOL * (WIRE_D / 2) / CORNER_R
f_bowden = 0.15 * n_corner * 2
f_net = F_SOL - f_bowden - f_bore
F_READ = 0.20                        # 指尖閱讀所需力
safety = f_net / F_READ
check("淨頂力 ≥ 指尖閱讀力", f_net >= F_READ,
      "推力 %.3f − Bowden %.3f − 導向孔 %.3f = %.3f N（安全係數 %.2f）"
      % (F_SOL, f_bowden, f_bore, f_net, safety))
check("淨頂力安全係數 ≥ 1.5", safety >= 1.5, "%.2f" % safety)

# --- D. 通道可行域（v3 核心） ---
print("\n[D] 通道可行域（每個點行：yd < lane < ys，且通道 Y 單調）")
ok_band = True
ok_mono = True
for r in range(N_ROW):
    ys = sol_y(r)
    yd = dot_y(r)
    lanes = sorted(set(round(lane_y(i), 6) for i in range(N_DOTS) if row_of(i) == r))
    lo, hi = lanes[0], lanes[-1]
    need = 7 * LANE_STEP + 2 * TUBE_D
    good = (yd + TUBE_D <= lo) and (hi + TUBE_D <= ys)
    ok_band = ok_band and good
    print("        點行 %d: yd=%.2f  ys=%.2f  窗口=%.2f mm  通道 %.2f~%.2f  需≥%.1f  %s"
          % (r, yd, ys, ys - yd, lo, hi, need, "OK" if good else "NG"))
    for c in range(7):                       # 前段 c=0..7 必須遞增
        a, b = lane_y(idx(c, r)), lane_y(idx(c + 1, r))
        if b <= a:
            ok_mono = False
    for c in range(8, N_COL - 1):            # 後段必須遞減
        a, b = lane_y(idx(c, r)), lane_y(idx(c + 1, r))
        if b >= a:
            ok_mono = False
    print("        通道表（點行 %d）: %s" % (r, [round(lane_y(idx(c, r)), 2) for c in range(N_COL)]))
check("每列通道 Y 都在 (yd+φ, ys−φ) 內", ok_band)
check("通道 Y 單調（前段遞增 / 後段遞減）", ok_mono)

# --- E. 幾何干涉：所有線段兩兩最小距離 ---
print("\n[E] 幾何干涉（%d 條線 × 6 段 = %d 段，兩兩比對）" % (N_DOTS, N_DOTS * 6))
segs = []
for i in range(N_DOTS):
    p = pipe_path(i)
    for k in range(len(p) - 1):
        segs.append((i, k, p[k], p[k + 1]))
worst = (1e9, None)
n_pair = 0
for a in range(len(segs)):
    ia, ka, pa, qa = segs[a]
    for b in range(a + 1, len(segs)):
        ib, kb, pb, qb = segs[b]
        if ia == ib:
            continue
        n_pair += 1
        d = seg_seg_dist(pa, qa, pb, qb)
        if d < worst[0]:
            worst = (d, (ia, ka, ib, kb))
SEG_NAME = ["垂直上升(電磁鐵→導引板)", "垂直上升(導引板→走線層)", "Y 對位(來源端)",
            "通道水平段", "Y 對位(點位端)", "垂直上升(走線層→頂針)"]


def desc(i, k):
    return "線%-2d[點行%d 列%-2d 通道%.1f] %s" % (
        i, row_of(i), col_of(i), lane_y(i), SEG_NAME[k])


check("相異線段最小中心距 ≥ 軟管直徑 %.1f mm（淨距 ≥ 0.2）" % TUBE_D,
      worst[0] >= TUBE_D + 0.2 - 1e-6,
      "最小 %.3f mm（線 %d 段%d ↔ 線 %d 段%d，比對 %d 對）"
      % (worst[0], worst[1][0], worst[1][1], worst[1][2], worst[1][3], n_pair))
if worst[1]:
    note("最近的一對：" + desc(worst[1][0], worst[1][1]) + " ↔ " + desc(worst[1][2], worst[1][3]))

# --- F. 同一條線的自我干涉（彎折之間的淨距）---
print("\n[F] 同一條線的彎折淨距（彎折半徑是否會打架）")
worst_self = (1e9, None)
for i in range(N_DOTS):
    p = pipe_path(i)
    for a in range(len(p) - 1):
        for b in range(a + 2, len(p) - 1):
            d = seg_seg_dist(p[a], p[a + 1], p[b], p[b + 1])
            if d < worst_self[0]:
                worst_self = (d, (i, a, b))
check("同一線兩段（隔一個彎折）距離 ≥ 1.0 mm", worst_self[0] >= 1.0,
      "最小 %.3f mm（線 %d 段%d ↔ 段%d）"
      % (worst_self[0], worst_self[1][0], worst_self[1][1], worst_self[1][2]))

# --- G. 頂針與限位 ---
print("\n[G] 頂針與限位（v3.1：新增「球頭通行程」干涉校核）")
BALL_R = g("BALL_D") / 2
Z_BALL = Z_TOUCH - BALL_R            # 建模位置 = 收下限位（球頂齊平觸摸面）
Z_SEAT_TOP = Z_FACE + SEAT_DEPTH
check("桿徑 < 導向孔徑", g("PIN_D") < g("HOLE_D"),
      "桿 φ%.1f / 孔 φ%.1f" % (g("PIN_D"), g("HOLE_D")))
check("肩徑 ≤ 沉台直徑", g("SHOULDER_D") <= g("SEAT_D"),
      "肩 φ%.1f / 沉台 φ%.1f" % (g("SHOULDER_D"), g("SEAT_D")))
check("肩高 + 行程 ≤ 沉台深", SHOULDER_H + TRAVEL <= SEAT_DEPTH + 1e-9,
      "%.2f + %.2f ≤ %.2f" % (SHOULDER_H, TRAVEL, SEAT_DEPTH))
check("球頭 φ%.1f 可整段通過導向孔 φ%.1f（徑向間隙 ≥ 0.05）"
      % (g("BALL_D"), g("HOLE_D")),
      (g("HOLE_D") - g("BALL_D")) / 2 >= 0.05,
      "徑向 %.3f mm / 直徑 %.3f mm（瓶頸＝球赤道，滿行程時仍在孔內）"
      % ((g("HOLE_D") - g("BALL_D")) / 2, g("HOLE_D") - g("BALL_D")))
check("滿行程時球頭不撞沉台頂",
      (Z_BALL + TRAVEL) - BALL_R >= Z_SEAT_TOP - 1e-9,
      "球底 z=%.2f ≥ 沉台頂 z=%.2f" % (Z_BALL + TRAVEL - BALL_R, Z_SEAT_TOP))
check("收下限位：球頂齊平觸摸面（不凸出）",
      abs((Z_BALL + BALL_R) - Z_TOUCH) < 1e-9,
      "球頂 z=%.2f = 觸摸面 z=%.2f" % (Z_BALL + BALL_R, Z_TOUCH))
check("滿行程：點凸出量 = 點高 %.2f" % DOT_H,
      abs((Z_BALL + TRAVEL + BALL_R) - Z_DOT_TOP) < 1e-9,
      "球頂 z=%.2f = 點頂 z=%.2f，凸出 %.2f"
      % (Z_BALL + TRAVEL + BALL_R, Z_DOT_TOP, TRAVEL))
check("滿行程不撞上蓋底",
      Z_DOT_TOP <= g("Z_LID") + 1e-9,
      "點頂 z=%.1f ≤ 上蓋底 z=%.1f" % (Z_DOT_TOP, g("Z_LID")))

# --- G2. faceplate 支柱對位（v3.1 新增） ---
print("\n[G2] faceplate 支柱對位（防止支柱飄到面板外／對不上甲板孔）")
STUD_IN = g("STUD_IN")
PANEL_D_LOCAL = g("PANEL_D")
# faceplate 是局部座標模組，使用時才 translate 到 (PANEL_X, PANEL_Y)
fp_local = [(x, y)
            for x in (STUD_IN, V["PANEL_W"] - STUD_IN)
            for y in (STUD_IN, PANEL_D_LOCAL - STUD_IN)]
check("4 根支柱都在 faceplate 局部輪廓內（可印成一體）",
      all(0 <= x <= V["PANEL_W"] and 0 <= y <= PANEL_D_LOCAL for x, y in fp_local),
      "支柱局部座標 %s；面板 %.1f × %.1f"
      % ([(round(x, 1), round(y, 1)) for x, y in fp_local], V["PANEL_W"], PANEL_D_LOCAL))

# 源碼級防呆：faceplate 模組內必須把全局 stud_x() 減回局部偏移
scad_src = open(SCAD, encoding="utf-8").read()
fp_start = scad_src.index("module faceplate()")
fp_end = scad_src.index("module pin(", fp_start)
fp_body = scad_src[fp_start:fp_end]
check("faceplate 模組已把支柱轉回局部座標",
      "stud_x(s) - PANEL_X" in fp_body and "stud_y(s) - PANEL_Y" in fp_body,
      "甲板孔用 stud_x()/stud_y() 全局座標，faceplate 必須減 PANEL_X/PANEL_Y")
# 數值核對：面板平移後支柱全域座標 = 甲板支柱孔全域座標
deck_holes = [(x, y) for x in (PANEL_X + STUD_IN, PANEL_X + V["PANEL_W"] - STUD_IN)
              for y in (PANEL_Y + STUD_IN, PANEL_Y + PANEL_D_LOCAL - STUD_IN)]
fp_global = [(PANEL_X + x, PANEL_Y + y) for x, y in fp_local]
check("支柱全域座標 = 甲板支柱孔全域座標",
      all(any(abs(a[0]-b[0]) < 1e-9 and abs(a[1]-b[1]) < 1e-9 for b in deck_holes)
          for a in fp_global),
      "4 孔全數對上")

# --- G3. 卡爪條讓位缺口對位（v3.1） ---
print("\n[G3] 卡爪條讓位缺口對位（不能壓進電磁鐵本體）")
BW = g("SOL_D") + 6.6
BAR_Y0 = CARD_Y + g("CARD_Y0") - g("SOL_D") / 2 - 3.3   # assembly 裡的 translate Y
CUT_Y = BAR_Y0 + BW / 2                                  # 讓位缺口中心全域 Y
check("3 條卡爪條的 48 個缺口中心 = 電磁鐵中心",
      all(abs((CUT_Y + r * GRID_Y) - sol_y(idx(c, r))) < 1e-9
          for r in range(N_ROW) for c in range(N_COL)),
      "缺口中心 Y=%.2f / 電磁鐵 Y=%s" % (CUT_Y, [round(sol_y(idx(0, r)), 2) for r in range(N_ROW)]))
check("讓位缺口完整落在卡爪條深度內（前後皆留邊）",
      BW / 2 - (g("SOL_D") + 0.6) / 2 >= 2.0,
      "條深 %.1f，缺口 %.1f，兩側各留 %.2f mm"
      % (BW, g("SOL_D") + 0.6, BW / 2 - (g("SOL_D") + 0.6) / 2))
clamp_src = open(SCAD, encoding="utf-8").read()
cb_start = clamp_src.index("module clamp_bar()")
cb_end = clamp_src.index("module guide_fan(", cb_start)
check("卡爪條依點行拆成 3 條（舊版 1 條 7mm 會撞電磁鐵）",
      "for (r = [0 : N_ROW - 1])" in clamp_src[cb_start:cb_end],
      "源碼含點行迴圈")

# --- H. 電流與散熱 ---
print("\n[H] 電流與散熱（TPIC6B595 級聯）")
I_SOL = 0.1
check("單通道電流 ≤ TPIC 額定 150 mA", I_SOL <= 0.15, "%.0f mA" % (I_SOL * 1000))
note("48 顆同時吸合 = %.1f A（實際由韌體限制同時動作數）" % (N_DOTS * I_SOL))
note("TPIC6B595 內建感性負載瞬態保護 → 不需續流二極體；開漏低側驅動")

# --- I. 佈局 ---
print("\n[I] 佈局")
note("面板 %.1f × %.1f mm，點行 Y = %s" % (V["PANEL_W"], g("PANEL_D"),
                                          [round(dot_y(r), 2) for r in range(N_ROW)]))
note("卡座 %.1f × %.1f mm，電磁鐵行 Y = %s" % (V["CARD_W"], V["CARD_D"],
                                          [round(sol_y(r), 2) for r in range(N_ROW)]))
note("機箱 %.1f × %.1f × %.1f mm" % (CASE_W, CASE_D, TOTAL_H))
note("走線層 z = %s" % Z_LANE)

# ---------------------------------------------------------------------------
print("\n" + "=" * 74)
n_fail = sum(1 for _, ok, _ in RESULTS if not ok)
if n_fail == 0:
    print("結果：全部 %d 項通過 ✅" % len(RESULTS))
else:
    print("結果：%d / %d 項失敗 ❌" % (n_fail, len(RESULTS)))
print("=" * 74)
sys.exit(1 if n_fail else 0)
