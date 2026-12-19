// ============================================================================
// SOL-48 v3 —— 盲文點顯機（5V 微型推拉電磁鐵版）8 格 × 6 點 = 48 通道
// ----------------------------------------------------------------------------
// 本檔是 v1（braille_display_solenoid_v1_sg90-era.scad.bak）的機構重做版。
// v1 與 v2 的差異不是換零件，是把四個「機構自相矛盾」的地方改掉：
//
//   ① v1 把壓簧串在「線 ↔ 頂針」之間 → 壓簧必須吃掉電磁鐵 2mm 行程中的
//      1.5mm，於是它的反力直接抵銷頂針推力（推力鏈淨力趨近 0），
//      而且它讓「手指按壓時會讓位」，與盲文點不能讓位互斥。
//      v2：壓簧從傳動鏈徹底移除，改由「肩座沉台」的硬限位吸收多餘行程；
//      傳動鏈只剩 電磁鐵 → 線 → 頂針，行程 1:1 傳遞。
//
//   ② v1 的「點高」定義錯了：頂針從下方穿過 3mm 厚面板，帽是凸在面板
//      **下方**，凸不出觸摸面，實際上沒有點。
//      v2：面板改為薄板，點 = 桿頂 φ1.5 球頭。凸出 0.5mm 是「滿行程」
//      （上升 0.5mm）後的狀態；建模位置是「收下限位」（球頂 z=46，與觸摸面齊平）。
//      上限位 = 肩撞沉台頂（z=44）；下限位 = 肩坐沉台底（z=43）。
//
//   ③ v1 的 Bowden 線用直線示意，斜率 45mm 橫移 / 10mm 垂直 ≈ 77°，
//      有效行程只剩 cos77° ≈ 22%。v2 改成「垂直上升 → 圓弧轉水平 →
//      水平扇形收斂 → 圓弧轉垂直 → 頂針」的**單調上升**路徑，
//      兩端位移 1:1，無效率損失。彎曲半徑 R 決定走線層厚度。
//
//   ④ v1 的限位板是懸空的（沒有任何東西撐它），且「拉簧座凸台」會穿模。
//      v2：限位板與面板**合併成一件 faceplate**（3mm），自帶 4 根
//      φ4 支柱，插在導引板的 4 個孔上 → 整機剛性鏈：
//      底板 → 卡座 → 電磁鐵 → 導引板 → 支柱 → faceplate。
//
// ⑤ v2 箱體加深到 160×80×51，後區放 ESP32 + 6 片 TPIC6B595 + 74AHCT125
//    （打開箱蓋就能看到邏輯）；加散熱孔；加電磁鐵卡爪條。
//
// ⑥ 【v3 核心改動】v2 的 Bowden 走線有 0.40 mm 殘餘干涉。
//    根因不是參數沒調好，是「48 條線共用一個 Z 平面」在幾何上不可能：
//      (1) 同一格的 3 個點行 X 相同 → 3 條線最後那段「Y 對位」在同一平面
//          必然互相壓到（3 個點行的 Y 目標只差 2.5 mm，而 φ1.6 軟管要
//          1.6 mm 淨距，三段錯開已無解）。
//      (2) 16 列來源（X 間距 9 mm）收斂到 16 列點位（X 間距 3 mm），
//          必須有 ≥6 條 Y 通道同時存在，且通道 Y 必須單調排列。
//    v3 解法：
//      · 3 個「點行」各自用一個 Z 走線層（31 / 35 / 39 mm），
//        跨層的垂直上升只在各行的點行 Y 上發生，彼此不干擾。
//      · 每列分配一條 Y 通道：前段（c≤7，來源在點位左側）通道 Y 隨列遞增，
//        後段（c≥8，來源在點位右側）通道 Y 隨列遞減。
//      · 面板前移、卡座後退，讓每個點行都有 yd < lane < ys 的可行窗口
//        （每行窗口 ≥ 11.2 mm，容得下 8 條通道）。
//    上述約束的完整證明與數值校核見 check_dimensions.py。
//
//   ⑦ 【v3.1 修正】v2/v3 的頂針其實是**卡死的**：導向孔 φ1.4 < 球頭 φ1.5，
//      球頭赤道在孔內就干涉 0.05mm（徑向），48 根頂針一根都推不動，
//      點也永遠凸不出觸摸面 → 盲文功能 100% 失效。
//      修正：導向孔 φ1.4 → φ1.7（徑向間隙 0.10），並在 check_dimensions.py
//      [G] 新增「球頭通行程／上下限位／傳動行程比」三組校核。
//
//   ⑩ 【v3.1 修正】卡爪條原本是 1 條 7mm 深橫條，但 48 個讓位缺口依電磁鐵
//      局部 Y（9.5/20.5/31.5）計算，全落在條身之外 → 缺口沒切到，
//      橫條直接壓進電磁鐵 3.7mm。改為 3 條（每條 16.6 深、對準一個點行）。
//
//   ⑨ 【v3.1 修正】faceplate 的 4 根支柱原本用了全局座標 stud_x()/stud_y()，
//      但 faceplate 模組本身是局部座標（使用時再 translate 到 PANEL_X/PANEL_Y），
//      結果支柱飄到面板外（後兩根完全不連通，STL 會印成 5 件），且與甲板
//      guide_fan() 的支柱孔錯開 44.825mm / 11mm，根本插不進去。
//      修正：faceplate 內改用 stud_x()-PANEL_X / stud_y()-PANEL_Y。
//
//   ⑧ 【v3.1 揭露】機構有效行程只有 0.5mm（沉台深 1.0 − 肩高 0.5），
//      但 SOL_STROKE 的假設值是 2.0mm —— 中間缺口 1.5mm 目前**沒有任何
//      吸收機制**（Bowden 線會被頂死、屈曲）。
//      必須擇一：(a) 改選行程 ≈0.5~1.0mm 的微型電磁鐵；
//                  (b) 加行程減速段（槓桿／齒條），代價是體積與損耗；
//                  (c) 在電磁鐵端加彈簧吸收 1.5mm —— 但那正是 v1 被廢棄的
//                      方案（彈簧在傳動鏈裡會抵銷頂力）。
//      此為 #1 待決事項，見 README「待決事項」。
//
// ⚠️ SOL_W / SOL_D / SOL_H / SOL_STROKE 仍是採購前假設值。
//    必須先買 1~2 顆實物量測（見 docs/hardware-procurement-C.md 第 0 批），
//    改這 4 個常數後重新匯出 STL。
//
// 用法：
//   bash export_stls.sh
//   openscad -D 'PART="faceplate"' -o stl/faceplate.stl braille_display_solenoid.scad
// ============================================================================

PART = "assembly"; // [assembly,cutaway,internals,exploded,bowden,force,plan,faceplate,pins,solenoid_card,clamp_bar,guide_fan,case_base,case_lid,pcb_holder]

$fn = (PART == "assembly" || PART == "cutaway" || PART == "internals" ||
       PART == "exploded" || PART == "bowden" || PART == "force" || PART == "plan") ? 10 : 16;

EPS = 0.02;

// ---------------------------------------------------------------------------
// A. 盲文幾何 —— GB/T 15720-2008 附錄 A 表 A.1（沿用 v1 已審查通過的值）
// ---------------------------------------------------------------------------
N_CELLS    = 8;
N_DOTS     = N_CELLS * 6;   // 48
DOT_D      = 1.5;           // 點徑 φ1.0~1.6
DOT_H      = 0.5;           // 點高 0.2~0.5（取上限，觸感最明顯）
DOT_PITCH  = 2.5;           // 點距 2.2~2.8
CELL_PITCH = 6.0;           // 方中心距 = 點距 2.5 + 方距 3.5（標準下限）

PX0 = 12;                   // 第 1 格左列點中心（面板局部座標）
PY0 = 4;                    // 第 1 行點中心（v3）
PANEL_W = (N_CELLS - 1) * CELL_PITCH + DOT_PITCH + 2 * PX0;
PANEL_D = 13;               // v3：面板深度收到 13（點行 Y=15/17.5/20）
PANEL_T = 3.0;              // v2：面板 + 限位板合併（沉台 1.0 + 面板 2.0）
FACE_TOP  = 2.0;            // 面板段厚度（沉台段 = PANEL_T - FACE_TOP）
HOLE_D      = 1.7;          // 桿導向孔 φ1.7（桿 φ1.2 徑向間隙 0.25）
                           // ⚠ v3.1 修正：v2/v3 原為 φ1.4，但球頭 φ1.5 的赤道
                           //   必須整段通過導向孔 → 原孔徑下球頭與孔壁直接干涉
                           //   0.05mm（徑向），48 根頂針全卡死、行程 0、點凸不出來。
                           //   改 φ1.7 後徑向間隙 0.10mm。校核見 check_dimensions.py [G]。
SEAT_D      = 2.6;          // 肩座沉台 φ2.6（肩 φ2.4 坐著不掉的最小值）
SEAT_DEPTH  = 1.0;          // 沉台深 = 肩高 0.5 + 有效行程 0.5（機構總行程僅 0.5）
SHOULDER_H  = 0.5;          // 肩高 φ2.4

// ---------------------------------------------------------------------------
// B. 電磁鐵與排列（⚠️ 假設值，待實物量測）
// ---------------------------------------------------------------------------
SOL_W      = 8.3;           // 本體寬 (X)
SOL_D      = 10;            // 本體深 (Y)
SOL_H      = 21;            // 本體高 (Z)
SOL_STROKE = 2;             // 推桿行程
SOL_ROD_D  = 2;             // 推桿直徑

N_COL  = N_CELLS * 2;        // 8 格 × 2 列點位（每格左右兩列）
N_ROW  = 3;                 // 每列 3 行點位
GRID_X = 9.0;               // 列距 = 8.3 + 0.7 間隙
GRID_Y = 11.0;              // 行距 = 10 + 1.0 間隙

// 卡座尺寸由排列推導（改 N_CELLS 時自動跟著變）
CARD_X0 = 8.5;              // 第 0 列中心（卡座局部座標）
CARD_Y0 = 9.5;              // 第 0 行中心
CARD_W  = (N_COL - 1) * GRID_X + CARD_X0 + SOL_W / 2 + 2.5;
CARD_D  = (N_ROW - 1) * GRID_Y + CARD_Y0 + SOL_D / 2 + 2.5;
CARD_T = 3;
CARD_SLOT_D = 1;            // 定位淺槽深度
CLAMP_H = 7;                // 卡爪條高度

FAN_T   = 2;                // 軟管導引板厚
FAN_HOLE_D = 2.2;           // PTFE 軟管 φ1.6 通過孔

// ---------------------------------------------------------------------------
// C. Bowden 傳動（v2 新增：決定走線層厚度）
// ---------------------------------------------------------------------------
TUBE_D   = 1.6;             // PTFE 軟管外徑
WIRE_D   = 0.6;             // φ0.6 琴鋼線
N_ARC    = 6;               // 折角處圓角細分

// ---- v3 走線：3 個 Z 層（每個「點行」一層）+ 每列一條 Y 通道 ----
// 幾何難點（v2 遺留 0.40 mm 干涉的根因）：
//   * 3 個點行同一格的 3 個點 X 相同（xd 相同），若 3 條線同層，
//     最後那段「Y 方向對位」必然互相壓到 → 必須把 3 個點行分到 3 個 Z 層。
//   * 通道 Y 必須滿足 yd < lane < ys，且同段內對列序號單調：
//     前段（c≤7，來源在目標左側）遞增、後段（c≥8，來源在目標右側）遞減。
//   * 完整證明見 check_dimensions.py 的「通道可行域」段落。
LANE_STEP = 2.0;            // 同層相鄰通道 Y 間距（管徑 1.6 + 淨距 0.4）
LANE_G0   = [18.5, 21.5, 24.5];   // 前段通道起始 Y（依點行 0/1/2）
LANE_G1   = [31.5, 34.5, 37.5];   // 後段通道起始 Y（依點行 0/1/2）

// ---------------------------------------------------------------------------
// D. 機箱（v2 加深到 80，後區放控制板）
// ---------------------------------------------------------------------------
CASE_D = 72;                               // v3：前區放控制板，後區讓給卡座
CASE_W = max(CARD_W + 8, 80);              // 至少 80，容得下 6 片 TPIC
WALL   = 2;
BASE_T = 3;
LID_T  = 3;

CARD_X = 4;                 // 電磁鐵卡座左緣
CARD_Y = 28;                // 電磁鐵卡座前緣（v3：整組往後退，讓出前區給控制板）
PANEL_X = (CASE_W - PANEL_W) / 2;
PANEL_Y = 11;               // 面板前緣（v3）
PCB_X = 12;                 // 控制板托架左緣
PCB_Y = 2;                  // 控制板托架前緣（v3：控制板移到前區，卡座區全給電磁鐵）

// 軟管導引板（v3：兼作「走線甲板」）
// 前緣延伸到面板處，托住 faceplate 的 4 根支柱；後緣到卡座尾端。
FAN_Y0 = PANEL_Y;
FAN_D  = (CARD_Y + CARD_D) - FAN_Y0;
POST_Y0 = CARD_Y + 2.5 - FAN_Y0;
POST_Y1 = CARD_Y + CARD_D - 2.5 - FAN_Y0;

STUD_D   = 4;               // faceplate 支柱外徑（插導引板）
STUD_H   = 14;              // 支柱高 = 走線層厚度
STUD_IN  = 3.5;             // 支柱距 faceplate 邊緣

// ---------------------------------------------------------------------------
// E. Z 尺寸鏈 —— 全部由這一節推導，check_dimensions.py 會逐項重算
// ---------------------------------------------------------------------------
Z_BASE    = 0;
Z_CARD    = Z_BASE + BASE_T;              // 3    電磁鐵卡座
Z_SOL     = Z_CARD + CARD_T;              // 6    電磁鐵本體
Z_ROD_TOP = Z_SOL + SOL_H;                // 27   推桿出口
Z_FAN     = Z_ROD_TOP;                    // 27   軟管導引板底
Z_FAN_TOP = Z_FAN + FAN_T;                // 29   軟管導引板頂
Z_LANE0   = Z_FAN_TOP + 2;                // 31   點行 0 的走線層
Z_LANE1   = Z_LANE0 + 4;                  // 35   點行 1 的走線層
Z_LANE2   = Z_LANE1 + 4;                  // 39   點行 2 的走線層
Z_LANE    = [Z_LANE0, Z_LANE1, Z_LANE2];
Z_PIPE    = Z_LANE2 + 2;                  // 41   線接點（頂針桿下端）
Z_FACE    = Z_PIPE + 2;                   // 43   faceplate 底面 = 肩座面
Z_SEAT_TOP = Z_FACE + SEAT_DEPTH;         // 44   沉台頂 = 肩的上限位面
Z_TOUCH   = Z_FACE + PANEL_T;             // 46   觸摸面 = faceplate 頂面
Z_DOT_TOP = Z_TOUCH + DOT_H;              // 46.5 球頭頂（滿行程）= 點的實際高度
Z_LID     = Z_DOT_TOP;                    // 46.5 上蓋底（齊平於點頂）
TOTAL_H   = Z_LID + LID_T;                // 49.5 整機高

PIN_D    = 1.2;            // 頂針桿直徑
SHOULDER_D = 2.4;          // 肩直徑
BALL_D   = 1.5;            // 球頭直徑 = 盲點直徑
MECH_TRAVEL = SEAT_DEPTH - SHOULDER_H;    // 0.5  機構有效行程（上下限位之間）
Z_BALL   = Z_TOUCH - BALL_D / 2;          // 45.25 球心（收下限位：球頂齊平觸摸面）
PIN_LEN  = Z_BALL - Z_PIPE;                // 4.25  桿長（線接點 → 球心）

// ---------------------------------------------------------------------------
// F. 座標映射（與 src/services/braille.ts 的 bit0=點1 一致）
//    i = cell*6 + dot；dot 0,1,2 → 左列上中下；dot 3,4,5 → 右列上中下
// ---------------------------------------------------------------------------
function cell_of(i) = floor(i / 6);
function bit_of(i)  = i % 6;
function side_of(i) = (bit_of(i) < 3) ? 0 : 1;
function row_of(i)  = (bit_of(i) < 3) ? bit_of(i) : bit_of(i) - 3;
function col_of(i)  = cell_of(i) * 2 + side_of(i);

function dot_x(i) = PANEL_X + PX0 + cell_of(i) * CELL_PITCH + side_of(i) * DOT_PITCH;
function dot_y(i) = PANEL_Y + PY0 + row_of(i) * DOT_PITCH;
function sol_x(i) = CARD_X + CARD_X0 + col_of(i) * GRID_X;
function sol_y(i) = CARD_Y + CARD_Y0 + row_of(i) * GRID_Y;
function sgn_of(i) = (dot_x(i) >= sol_x(i)) ? 1 : -1;

// faceplate 4 根支柱的全局座標
function stud_x(s) = (s == 0 || s == 1) ? PANEL_X + STUD_IN : PANEL_X + PANEL_W - STUD_IN;
function stud_y(s) = (s < 2) ? PANEL_Y + STUD_IN : PANEL_Y + PANEL_D - STUD_IN;

// ---------------------------------------------------------------------------
// G. Bowden 路徑（v2：Z 字折線，首尾皆垂直段 -> 行程 1:1，效率 100%）
//    走線層內的 XY 路徑： (xs, ys) -> (xs, my) -> (dx, my) -> (dx, dy)
//    my 為該路的 Y 階梯位置；同一行內 my 隨 col 遞減，故折線互不干涉。
// ---------------------------------------------------------------------------
// 通道序號：前段 c≤7 用 k0 = c（8 列 → 8 條通道，必須嚴格遞增；
//            注意 c=7 雖與前面不重疊，但它的「點位對位段」會伸到 c=6 的
//            通道帶裡，所以不能與 c=0 共用通道）；
//            後段 c≥8 用 k1 = c-8（這 8 列互相重疊 → 必須 8 條不同通道，且遞減）。
function lane_k0(c) = c;
function lane_k1(c) = c - 8;

// 通道 Y：前段隨列遞增、後段隨列遞減（見 check_dimensions.py 通道可行域）
function lane_y(i) =
    (col_of(i) <= 7)
      ? LANE_G0[row_of(i)] + lane_k0(col_of(i)) * LANE_STEP
      : LANE_G1[row_of(i)] - lane_k1(col_of(i)) * LANE_STEP;

function z_lane(i) = Z_LANE[row_of(i)];

// 路徑（v3）：垂直上升 → Y 對位到通道 → X 收斂 → Y 對位到點行 → 垂直上升進頂針
function pipe_path(i) = concat(
    [[sol_x(i), sol_y(i), Z_ROD_TOP],
     [sol_x(i), sol_y(i), Z_FAN_TOP],
     [sol_x(i), sol_y(i), z_lane(i)]],
    [[sol_x(i), lane_y(i), z_lane(i)],
     [dot_x(i), lane_y(i), z_lane(i)],
     [dot_x(i), dot_y(i), z_lane(i)],
     [dot_x(i), dot_y(i), Z_PIPE]]);

// ---------------------------------------------------------------------------
// H. 配色
// ---------------------------------------------------------------------------
C_CASE  = [0.20, 0.22, 0.28];
C_PANEL = [0.58, 0.52, 0.78];
C_CARD  = [0.90, 0.86, 0.72];
C_STOP  = [0.44, 0.39, 0.60];
C_SOL   = [0.25, 0.35, 0.55];
C_PIN   = [0.85, 0.87, 0.90];
C_TUBE  = [0.35, 0.72, 0.68];
C_PCB   = [0.16, 0.45, 0.30];
C_FAN   = [0.55, 0.60, 0.68];
C_CLAMP = [0.80, 0.55, 0.25];

// ---------------------------------------------------------------------------
// I. 可列印零件
// ---------------------------------------------------------------------------

/**
 * faceplate —— 面板 + 限位板 + 支柱，三合一（v2 核心改動）
 *   · 下段 1.0mm：φ2.6 肩座沉台，肩 φ2.4 坐底 = 下限位，撞沉台頂 = 上限位
 *   · 上段 2.0mm：面板，桿孔 φ1.7 導向（球頭 φ1.5 需整段通過），頂面 = 觸摸面
 *   · 4 根 φ4 支柱向下伸出 14mm，插在導引板的 4 個孔上
 */
module faceplate() {
    difference() {
        union() {
            cube([PANEL_W, PANEL_D, PANEL_T]);
            // 4 根支柱
            for (s = [0 : 3])
                translate([stud_x(s) - PANEL_X, stud_y(s) - PANEL_Y, -STUD_H])
                    cylinder(r = STUD_D / 2, h = STUD_H + EPS, $fn = 24);
        }
        for (i = [0 : N_DOTS - 1]) {
            lx = dot_x(i) - PANEL_X;
            ly = dot_y(i) - PANEL_Y;
            // 桿導向孔（貫通）
            translate([lx, ly, -EPS])
                cylinder(r = HOLE_D / 2, h = PANEL_T + 2 * EPS);
            // 肩座沉台（底面，深 1.0）
            translate([lx, ly, -EPS])
                cylinder(r = SEAT_D / 2, h = SEAT_DEPTH + EPS);
        }
        // 支柱的 M3 螺絲孔
        for (s = [0 : 3])
            translate([stud_x(s) - PANEL_X, stud_y(s) - PANEL_Y, -STUD_H - EPS])
                cylinder(r = 1.6, h = STUD_H + 2 * EPS);
    }
}

/**
 * 頂針（48 根連料板）—— 建模位置 = 收下限位（點未凸出）
 *   桿 φ1.2（z 41 → 球心 45.25）→ 球頭 φ1.5（球心 z = Z_BALL = 45.25，
 *   球頂 z = 46 = 觸摸面，齊平不凸出）
 *   肩 φ2.4 坐在 faceplate 沉台底面（z 43）= 下限位；
 *   上升 0.5mm 後肩頂撞沉台頂（z 44）= 上限位，同時球頂到 z 46.5
 *   → 凸出觸摸面 0.5mm = GB/T 15720 點高上限
 *   桿下端 z = 41 = Bowden 線接點（上升時線被推入軟管，見 README「待決事項」）
 */
module pin(i) {
    x = dot_x(i);
    y = dot_y(i);
    translate([x, y, Z_PIPE])
        cylinder(r = PIN_D / 2, h = PIN_LEN);
    translate([x, y, Z_FACE])
        cylinder(r = SHOULDER_D / 2, h = SHOULDER_H);
    translate([x, y, Z_TOUCH - BALL_D / 2])
        sphere(r = BALL_D / 2);
}

/** 48 根頂針 + 0.4mm 連料板（列印後剪斷取件） */
module pins_plate() {
    translate([-PANEL_X, -PANEL_Y, -(Z_FACE - 0.4)]) {
        for (i = [0 : N_DOTS - 1]) pin(i);
        color(C_PIN)
            translate([PANEL_X + PX0 - 3, PANEL_Y + PY0 - 3, Z_FACE - 0.4])
                cube([(N_CELLS - 1) * CELL_PITCH + DOT_PITCH + 6,
                      2 * DOT_PITCH + 6,
                      0.4]);
    }
}

/**
 * 電磁鐵卡座：48 個定位淺槽 + 出線孔 + 4 個立柱孔
 * 配合卡爪條 clamp_bar 夾住電磁鐵腰部
 */
module solenoid_card() {
    difference() {
        cube([CARD_W, CARD_D, CARD_T]);
        for (i = [0 : N_DOTS - 1]) {
            cx = sol_x(i) - CARD_X;
            cy = sol_y(i) - CARD_Y;
            translate([cx - (SOL_W + 0.2) / 2, cy - (SOL_D + 0.2) / 2,
                       CARD_T - CARD_SLOT_D])
                cube([SOL_W + 0.2, SOL_D + 0.2, CARD_SLOT_D + EPS]);
            translate([cx, cy, -EPS])
                cylinder(r = 1.3, h = CARD_T + 2 * EPS);
        }
        for (x = [2.5, CARD_W - 2.5])
            for (y = [2.5, CARD_D - 2.5])
                translate([x, y, -EPS])
                    cylinder(r = 1.6, h = CARD_T + 2 * EPS);
    }
}

/**
 * 卡爪條（v2 新增，列印 1 片）：跨過電磁鐵腰部把它壓住
 * 卡在卡座淺槽外側的兩個凸台上，螺絲鎖緊
 */
module clamp_bar() {
    // v3.1 修正：原本只有 1 條 7mm 深的橫條，但 48 個讓位缺口是依電磁鐵
    // 局部 Y（9.5 / 20.5 / 31.5）算的，全部落在 0~7 的條身之外 →
    // 缺口根本沒切到，橫條直接壓進電磁鐵本體 3.7mm，裝不起來。
    // 改成 3 條，每條對準一個點行。
    BW = SOL_D + 6.6;            // 16.6，電磁鐵前後各留 3.3mm 鎖附邊
    for (r = [0 : N_ROW - 1]) {
        translate([0, r * GRID_Y, 0])
        difference() {
            cube([CARD_W, BW, CLAMP_H]);
            for (i = [0 : N_DOTS - 1]) {
                if (row_of(i) == r) {
                    cx = sol_x(i) - CARD_X;
                    // 讓位缺口：比電磁鐵大 0.6，壓住腰部
                    translate([cx - SOL_W / 2 - 0.3, BW / 2 - SOL_D / 2 - 0.3, -EPS])
                        cube([SOL_W + 0.6, SOL_D + 0.6, CLAMP_H + 2 * EPS]);
                }
            }
            for (x = [2.5, CARD_W - 2.5])
                for (y = [1.2, BW - 1.2])
                    translate([x, y, -EPS])
                        cylinder(r = 1.1, h = CLAMP_H + 2 * EPS);
        }
    }
}

/**
 * 軟管導引板：48 個 φ2.2 孔（軟管起始定位）+ 4 個 faceplate 支柱孔
 * 另加每路一個 φ5.5 淺沉台（深 0.8）讓軟管有起始座
 */
module guide_fan() {
    difference() {
        cube([CARD_W, FAN_D, FAN_T]);
        for (i = [0 : N_DOTS - 1]) {
            cx = sol_x(i) - CARD_X;
            cy = sol_y(i) - FAN_Y0;
            translate([cx, cy, -EPS])
                cylinder(r = FAN_HOLE_D / 2, h = FAN_T + 2 * EPS);
            translate([cx, cy, FAN_T - 0.8 - EPS])
                cylinder(r = 2.75, h = 0.8 + 2 * EPS);
        }
        // faceplate 支柱孔（φ4）
        for (s = [0 : 3])
            translate([stud_x(s) - CARD_X, stud_y(s) - FAN_Y0, -EPS])
                cylinder(r = STUD_D / 2, h = FAN_T + 2 * EPS);
        // 機箱立柱孔（後段：卡座兩端）
        for (x = [2.5, CARD_W - 2.5])
            for (y = [POST_Y0, POST_Y1])
                translate([x, y, -EPS])
                    cylinder(r = 1.6, h = FAN_T + 2 * EPS);
        // 機箱立柱孔（前段：甲板前端，托住面板）
        for (x = [2.5, CARD_W - 2.5])
            translate([x, 2.5, -EPS])
                cylinder(r = 1.6, h = FAN_T + 2 * EPS);
    }
}

/** 機箱底座：2mm 壁 + 3mm 底 + 前面開口 + 散熱孔 + 4 根 M3 立柱 */
module case_base() {
    difference() {
        union() {
            difference() {
                cube([CASE_W, CASE_D, TOTAL_H]);
                translate([WALL, WALL, BASE_T])
                    cube([CASE_W - 2 * WALL, CASE_D - 2 * WALL, TOTAL_H - BASE_T + EPS]);
            }
            // 6 根 M3 立柱（底板 ↔ 甲板；前 2 根托面板，後 4 根托卡座）
            for (x = [CARD_X + 2.5, CARD_X + CARD_W - 2.5]) {
                for (y = [CARD_Y + 2.5, CARD_Y + CARD_D - 2.5])
                    translate([x, y, BASE_T])
                        cylinder(r = 3.0, h = Z_FAN_TOP - BASE_T, $fn = 24);
                translate([x, FAN_Y0 + 2.5, BASE_T])
                    cylinder(r = 3.0, h = Z_FAN_TOP - BASE_T, $fn = 24);
            }
        }
        // 前面：DC 電源口 + USB 口 + 總開關
        translate([CASE_W / 2 - 9, -EPS, 14]) cube([18, WALL + 2 * EPS, 9]);
        translate([CASE_W / 2 - 32, -EPS, 14]) cube([14, WALL + 2 * EPS, 9]);
        translate([CASE_W / 2 + 26, -EPS, 14]) cube([14, WALL + 2 * EPS, 9]);
        // 散熱孔（左右側壁 + 後壁；ESP32 在前區，所以左右壁開長槽）
        for (i = [0 : 7]) {
            translate([-EPS, 12 + i * 8, 8]) cube([WALL + 2 * EPS, 4, 26]);
            translate([CASE_W - WALL - EPS, 12 + i * 8, 8]) cube([WALL + 2 * EPS, 4, 26]);
        }
        for (i = [0 : 11])
            translate([8 + i * 13, CASE_D - WALL - EPS, 20]) cube([6, WALL + 2 * EPS, 20]);
    }
}

/** 上蓋：面板視窗 + 散熱孔 */
module case_lid() {
    difference() {
        cube([CASE_W, CASE_D, LID_T]);
        translate([PANEL_X - 0.5, PANEL_Y - 0.5, -EPS])
            cube([PANEL_W + 1, PANEL_D + 1, LID_T + 2 * EPS]);
        for (i = [0 : 11])
            translate([8 + i * 13, CASE_D - WALL - EPS, -EPS])
                cube([6, WALL + 2 * EPS, LID_T + 2 * EPS]);
    }
}

/**
 * 控制板托架（v2 新增）：托 ESP32 DevKit V1 + 6 片 TPIC6B595 + 74AHCT125
 */
module pcb_holder() {
    difference() {
        cube([CARD_W - 16, 24, 2]);
        // 6 片 TPIC6B595（SOIC-16, 10 × 3.9mm）
        for (k = [0 : 5])
            translate([14 + k * 14, 4, -EPS]) cube([10, 3.9, 2 + 2 * EPS]);
        // 74AHCT125（SOIC-14, 8 × 3.9mm）
        translate([14 + 6 * 14, 4, -EPS]) cube([8, 3.9, 2 + 2 * EPS]);
        // ESP32-WROOM-32E 模組（18 × 25.4mm）
        translate([CARD_W - 16 - 24, -1, -EPS]) cube([18, 25.4, 2 + 2 * EPS]);
    }
}

// ---------------------------------------------------------------------------
// J. 非列印件（預覽用）
// ---------------------------------------------------------------------------

module solenoid(i) {
    translate([sol_x(i) - SOL_W / 2, sol_y(i) - SOL_D / 2, Z_SOL]) {
        color(C_SOL) cube([SOL_W, SOL_D, SOL_H - SOL_STROKE]);
        color([0.75, 0.78, 0.82])
            translate([SOL_W / 2, SOL_D / 2, SOL_H - SOL_STROKE])
                cylinder(r = SOL_ROD_D / 2, h = SOL_STROKE);
    }
}

module solenoid_bank() {
    for (i = [0 : N_DOTS - 1]) solenoid(i);
}

/** 平滑管（hull 串接相鄰球的折線近似） */
module tube(pts, r) {
    for (k = [0 : len(pts) - 2])
        hull() {
            translate(pts[k]) sphere(r = r);
            translate(pts[k + 1]) sphere(r = r);
        }
}

/** 單路 Bowden：線（琴鋼線）+ PTFE 軟管 */
module bowden(i, show_wire = true) {
    p = pipe_path(i);
    color(C_TUBE, 0.55) tube(p, TUBE_D / 2);
    if (show_wire) color([0.85, 0.80, 0.45]) tube(p, WIRE_D / 2);
}

module posts() {
    for (x = [CARD_X + 2.5, CARD_X + CARD_W - 2.5])
        for (y = [CARD_Y + 2.5, CARD_Y + CARD_D - 2.5])
            translate([x, y, BASE_T])
                cylinder(r = 3.0, h = Z_FAN_TOP - BASE_T, $fn = 24);
}

module pcb_view() {
    color(C_PCB) translate([PCB_X + 4, PCB_Y + 2, BASE_T]) cube([CARD_W - 24, 22, 1.6]);
    color([0.10, 0.12, 0.16])
        translate([PCB_X + CARD_W - 52, PCB_Y + 1, BASE_T + 1.6]) cube([25, 20, 2.6]);
    for (k = [0 : 5])
        color([0.08, 0.08, 0.10])
            translate([PCB_X + 14 + k * 14, PCB_Y + 4, BASE_T + 1.6]) cube([10, 3.9, 3]);
}

// ---------------------------------------------------------------------------
// K. 組合視圖
// ---------------------------------------------------------------------------

module assembly(cut = 0.0, with_case = true) {
    if (with_case) {
        if (cut > 0) color([C_CASE[0], C_CASE[1], C_CASE[2], cut]) case_base();
        else color(C_CASE) case_base();
    }

    translate([CARD_X, CARD_Y, Z_CARD]) color(C_CARD) solenoid_card();
    solenoid_bank();
    // 卡爪條（壓在卡座上，夾住電磁鐵腰部）
    color(C_CLAMP)
        translate([CARD_X, CARD_Y + CARD_Y0 - SOL_D / 2 - 3.3, Z_CARD + CARD_T])
            clamp_bar();
    translate([CARD_X, FAN_Y0, Z_FAN]) color(C_FAN) guide_fan();

    for (i = [0 : N_DOTS - 1]) bowden(i);

    translate([PANEL_X, PANEL_Y, Z_FACE]) color(C_PANEL) faceplate();
    for (i = [0 : N_DOTS - 1]) color(C_PIN) pin(i);

    if (!with_case) {
        pcb_view();
        posts();
    }

    if (with_case) {
        if (cut > 0) translate([0, 0, Z_LID]) color([C_CASE[0], C_CASE[1], C_CASE[2], cut]) case_lid();
        else translate([0, 0, Z_LID]) color(C_CASE) case_lid();
    }
}

/** 軟管走線視圖 */
module bowden_view() {
    translate([CARD_X, CARD_Y, Z_CARD]) color(C_CARD) solenoid_card();
    solenoid_bank();
    translate([CARD_X, FAN_Y0, Z_FAN]) color(C_FAN) guide_fan();
    for (i = [0 : N_DOTS - 1]) bowden(i);
    translate([PANEL_X, PANEL_Y, Z_FACE]) color(C_PANEL, 0.45) faceplate();
    for (i = [0 : N_DOTS - 1]) color(C_PIN) pin(i);
}

/** 力學視圖（v2 新增）：只畫一路，看清「行程如何被硬限位吸收」 */
module force_view() {
    i = 12;
    color(C_SOL)
        translate([sol_x(i) - SOL_W / 2, sol_y(i) - SOL_D / 2, Z_SOL])
            cube([SOL_W, SOL_D, SOL_H - SOL_STROKE]);
    bowden(i, false);
    color(C_PIN) pin(i);
    color(C_PANEL, 0.65)
        translate([PANEL_X, PANEL_Y, Z_FACE]) faceplate();
}

/** 俯視走線圖（v3 新增）：三層疊在一起看通道排布 */
module plan_view() {
    // 甲板輪廓
    color([0.80, 0.82, 0.86, 0.35])
        translate([CARD_X, FAN_Y0, Z_FAN_TOP - 0.4]) cube([CARD_W, FAN_D, 0.4]);
    // 面板輪廓
    color([0.58, 0.52, 0.78, 0.30])
        translate([PANEL_X, PANEL_Y, Z_LANE2 + 0.6]) cube([PANEL_W, PANEL_D, 0.4]);
    // 三層走線
    for (r = [0, 1, 2]) {
        col = [[0.95, 0.35, 0.30], [0.20, 0.62, 0.45], [0.30, 0.42, 0.80]][r];
        for (i = [0 : N_DOTS - 1]) {
            if (row_of(i) == r) {
                p = pipe_path(i);
                color(col, 0.9) tube(p, TUBE_D / 2);
                color([0.1, 0.1, 0.1])
                    translate([dot_x(i), dot_y(i), Z_LANE[r] - 0.2])
                        cylinder(r = DOT_D / 2, h = 0.4, $fn = 12);
            }
        }
    }
}

/** 爆炸圖 */
module exploded() {
    EX = 470;
    color([0.80, 0.80, 0.80, 0.30])
        for (x = [CARD_X + 2.5, CARD_X + CARD_W - 2.5])
            for (y = [CARD_Y + 2.5, CARD_Y + CARD_D - 2.5])
                translate([x, y, 0]) cylinder(r = 0.8, h = EX);

    color(C_CASE) case_base();
    translate([PCB_X, PCB_Y, 60]) pcb_view();
    translate([CARD_X, CARD_Y, 105]) color(C_CARD) solenoid_card();
    translate([0, 0, 150]) solenoid_bank();
    translate([CARD_X, FAN_Y0, 215]) color(C_FAN) guide_fan();
    translate([0, 0, 260]) for (i = [0 : N_DOTS - 1]) bowden(i);
    translate([PANEL_X, PANEL_Y, 330]) color(C_PANEL) faceplate();
    translate([0, 0, 370]) for (i = [0 : N_DOTS - 1]) color(C_PIN) pin(i);
    translate([0, 0, 410]) color(C_CASE) case_lid();
}

// ---------------------------------------------------------------------------
// L. 輸出分支
// ---------------------------------------------------------------------------
if      (PART == "assembly")      assembly();
else if (PART == "cutaway")       assembly(0.20);
else if (PART == "internals")     assembly(0, false);
else if (PART == "bowden")        bowden_view();
else if (PART == "exploded")      exploded();
else if (PART == "force")         force_view();
else if (PART == "plan")          plan_view();
else if (PART == "faceplate")     faceplate();
else if (PART == "pins")          pins_plate();
else if (PART == "solenoid_card") solenoid_card();
else if (PART == "clamp_bar")     clamp_bar();
else if (PART == "guide_fan")     guide_fan();
else if (PART == "case_base")     case_base();
else if (PART == "case_lid")      case_lid();
else if (PART == "pcb_holder")    pcb_holder();
