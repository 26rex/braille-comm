// =============================================================================
// 盲文點顯機 · 完整版 8 格 × 6 點 = 48 通道
// 參數式 3D 模型 / OpenSCAD 2021.01+
//
// 單檔多零件：用 PART 切換，配合 export_stls.sh 一次輸出全部 STL
//   openscad -D 'PART="panel"' -o stl/panel.stl braille_display_48.scad
//
// 點位編碼與 src/services/braille.ts 一致：
//   i = cell*6 + bit，bit0=點1 bit1=點2 bit2=點3（左列上→下）
//                    bit3=點4 bit4=點5 bit5=點6（右列上→下）
// =============================================================================

PART = "assembly"; // [assembly,cutaway,internals,exploded,panel,pins,cams,servo_tray,guide_comb,case_base,case_lid]
$fn = (PART == "assembly") ? 12 : 16;

// ---------- 盲文幾何（GB/T 15720 / 國家通用盲文方案）----------
N_CELLS    = 8;
N_DOTS     = N_CELLS * 6;              // 48
DOT_D      = 1.5;                      // 點徑
DOT_H      = 0.5;                      // 凸起高度
DOT_PITCH  = 2.5;                      // 點距
CELL_PITCH = 6.0;                      // 格距

PANEL_X0 = 12;
PANEL_Y0 = 11.5;
PANEL_W  = 2*PANEL_X0 + (N_CELLS-1)*CELL_PITCH + DOT_PITCH;   // 68.5
PANEL_D  = 28;
PANEL_T  = 3;
HOLE_D   = DOT_D + 0.25;               // 1.75 導孔（頂針 + 0.25 餘隙）
M3_R     = 1.6;
M2_R     = 1.15;
EPS      = 0.02;

function cell_of(i) = floor(i / 6);
function bit_of(i)  = i % 6;
function col_of(i)  = (bit_of(i) < 3) ? 0 : 1;
function row_of(i)  = (bit_of(i) < 3) ? bit_of(i) : bit_of(i) - 3;
function dot_x(i)   = PANEL_X0 + cell_of(i)*CELL_PITCH + col_of(i)*DOT_PITCH;
function dot_y(i)   = PANEL_Y0 + row_of(i)*DOT_PITCH;

// ---------- 頂針 / 凸輪 / 傳動 ----------
PIN_D        = 1.4;
PIN_L        = 9;
PIN_FLANGE_D = 2.6;
PIN_FLANGE_T = 0.8;
CAM_R        = 6;
CAM_ECC      = 1.6;                    // 偏心量 ≈ 凸輪升程
CAM_T        = 2.4;
CAM_BORE     = 4.2;                    // SG90 輸出軸
TUBE_OD      = 1.4;                    // PTFE 套管外徑
COMB_T       = 3;

// ---------- 舵機與三層托盤 ----------
SERVO_L       = 23;                    // SG90 本體
SERVO_W       = 12.5;
SERVO_H       = 23;
SERVO_TAB_L   = 31;                    // 含固定耳總長
SERVO_SCREW_X = 13.5;                  // 固定耳螺絲距中心
TRAY_PX       = 33;
TRAY_PY       = 16;
TRAY_M        = 5;
TRAY_W        = 4*TRAY_PX + 2*TRAY_M;  // 142
TRAY_D        = 4*TRAY_PY + 2*TRAY_M;  // 74
TRAY_T        = 3;
TRAY_Z0       = 12;
TRAY_DZ       = 28;

// ---------- 機箱 ----------
CASE_W   = 152;
CASE_D   = 84;
CASE_H   = 112;
WALL     = 4;
FLOOR_T  = 3;
LID_T    = 4;
TRAY_X   = (CASE_W - TRAY_W)/2;        // 5
TRAY_Y   = (CASE_D - TRAY_D)/2;        // 5
PANEL_X  = (CASE_W - PANEL_W)/2;       // 41.75
PANEL_Y  = (CASE_D - PANEL_D)/2;       // 28
COMB_Z   = 96;

// 電路板中心（機箱座標）
PCB_CENTERS = [[41, 22.5], [109, 22.5], [41, 54.5]];   // 3 片 PCA9685
ESP_CENTER  = [104, 54.5];                              // ESP32 DevKit

// -----------------------------------------------------------------------------
// 通用：圓角矩形板
// -----------------------------------------------------------------------------
module rounded_plate(w, d, r, h) {
    hull() {
        for (x = [r, w-r])
            for (y = [r, d-r])
                translate([x, y, 0]) cylinder(r=r, h=h);
    }
}

// -----------------------------------------------------------------------------
// 1. 觸摸面板：8 格 × 6 導孔，孔口倒角引導頂針
// -----------------------------------------------------------------------------
module panel() {
    difference() {
        rounded_plate(PANEL_W, PANEL_D, 3, PANEL_T);
        // 一體式錐孔：下直上寬，自帶導入倒角，省一半 CSG 運算
        for (i = [0 : N_DOTS-1])
            translate([dot_x(i), dot_y(i), -EPS])
                cylinder(r1=HOLE_D/2, r2=HOLE_D/2+0.35, h=PANEL_T+2*EPS);
        for (x = [3.5, PANEL_W-3.5])
            for (y = [3.5, PANEL_D-3.5])
                translate([x, y, -EPS]) cylinder(r=M3_R, h=PANEL_T+2*EPS);
    }
}

// -----------------------------------------------------------------------------
// 2. 頂針（圓頭 + 底部擋緣，擋緣用來壓復位彈簧）
// -----------------------------------------------------------------------------
module pin() {
    union() {
        cylinder(r=PIN_D/2, h=PIN_L-PIN_D/2);
        translate([0, 0, PIN_L-PIN_D/2]) sphere(r=PIN_D/2);
        cylinder(r=PIN_FLANGE_D/2, h=PIN_FLANGE_T);
    }
}

module pins_plate() {
    RAFT = 0.8; PITCH = 4.5; COLS = 8; ROWS = 6;
    W = COLS*PITCH + 6;
    D = ROWS*PITCH + 6;
    union() {
        rounded_plate(W, D, 2, RAFT);
        for (i = [0 : N_DOTS-1])
            translate([3 + (i%COLS)*PITCH + PITCH/2,
                       3 + floor(i/COLS)*PITCH + PITCH/2, RAFT])
                pin();
    }
}

// -----------------------------------------------------------------------------
// 3. 偏心凸輪（雙圓 union，升程 = CAM_ECC），中央 SG90 軸孔 + M2 緊定孔
// -----------------------------------------------------------------------------
module cam() {
    difference() {
        union() {
            cylinder(r=CAM_R, h=CAM_T);
            translate([0, CAM_ECC, 0]) cylinder(r=CAM_R, h=CAM_T);
            cylinder(r=CAM_BORE/2+1.6, h=CAM_T+1.2);   // 加高軸轂
        }
        translate([0, 0, -EPS]) cylinder(r=CAM_BORE/2, h=CAM_T+3.6);
        translate([0, CAM_BORE/2+1.6, CAM_T/2+0.6])
            rotate([90, 0, 0]) cylinder(r=1.0, h=4);
    }
}

module cams_plate() {
    RAFT = 0.8; PITCH = 17; COLS = 8; ROWS = 6;
    W = COLS*PITCH + 8;
    D = ROWS*PITCH + 8;
    union() {
        rounded_plate(W, D, 3, RAFT);
        for (i = [0 : N_DOTS-1])
            translate([4 + (i%COLS)*PITCH + PITCH/2,
                       4 + floor(i/COLS)*PITCH + PITCH/2, RAFT])
                cam();
    }
}

// -----------------------------------------------------------------------------
// 4. 舵機托盤：4×4 = 16 位，三片疊起來共 48 顆
// -----------------------------------------------------------------------------
module tray_centers() {
    for (a = [0:3])
        for (b = [0:3])
            translate([TRAY_M + TRAY_PX/2 + a*TRAY_PX,
                       TRAY_M + TRAY_PY/2 + b*TRAY_PY, 0])
                children();
}

module servo_tray() {
    difference() {
        rounded_plate(TRAY_W, TRAY_D, 3, TRAY_T);
        for (a = [0:3])
            for (b = [0:3]) {
                cx = TRAY_M + TRAY_PX/2 + a*TRAY_PX;
                cy = TRAY_M + TRAY_PY/2 + b*TRAY_PY;
                translate([cx-SERVO_L/2, cy-SERVO_W/2, -EPS])
                    cube([SERVO_L, SERVO_W, TRAY_T+2*EPS]);
                for (sx = [-SERVO_SCREW_X, SERVO_SCREW_X])
                    translate([cx+sx, cy, -EPS])
                        cylinder(r=1.1, h=TRAY_T+2*EPS);
            }
        for (x = [TRAY_M, TRAY_W-TRAY_M])
            for (y = [TRAY_M, TRAY_D-TRAY_M])
                translate([x, y, -EPS]) cylinder(r=1.7, h=TRAY_T+2*EPS);
    }
}

// -----------------------------------------------------------------------------
// 5. 走線梳：48 孔，給 PTFE 套管 / 鋼線定位
// -----------------------------------------------------------------------------
module guide_comb() {
    difference() {
        rounded_plate(PANEL_W, PANEL_D, 3, COMB_T);
        for (i = [0 : N_DOTS-1])
            translate([dot_x(i), dot_y(i), -EPS])
                cylinder(r=TUBE_OD/2+0.15, h=COMB_T+2*EPS);
        for (x = [3.5, PANEL_W-3.5])
            for (y = [3.5, PANEL_D-3.5])
                translate([x, y, -EPS]) cylinder(r=M2_R, h=COMB_T+2*EPS);
    }
}

// -----------------------------------------------------------------------------
// 6. 機箱底座：PCB 銅柱、DC/USB/開關開孔、散熱槽、上蓋螺絲孔
// -----------------------------------------------------------------------------
module standoff_group() {
    for (c = PCB_CENTERS)
        for (dx = [-28, 28])
            for (dy = [-10, 10])
                translate([c[0]+dx, c[1]+dy, 0]) cylinder(r=2.6, h=6);
    for (dx = [-24, 24])
        for (dy = [-11, 11])
            translate([ESP_CENTER[0]+dx, ESP_CENTER[1]+dy, 0])
                cylinder(r=2.6, h=6);
}

module case_base() {
    difference() {
        rounded_plate(CASE_W, CASE_D, 6, CASE_H);
        translate([WALL, WALL, FLOOR_T])
            rounded_plate(CASE_W-2*WALL, CASE_D-2*WALL, 3, CASE_H);
        // 背板：DC 電源座 / USB / 船型開關
        translate([22, CASE_D+1, 14]) rotate([90, 0, 0])
            cylinder(r=5.5, h=WALL+2);
        translate([56, CASE_D-WALL-1, 10]) cube([13, WALL+2, 8]);
        translate([80, CASE_D-WALL-1, 9])  cube([14, WALL+2, 9]);
        // 兩側散熱槽
        for (y = [20, 30, 40, 50, 60, 70]) {
            translate([-1, y, 62]) cube([WALL+2, 6, 18]);
            translate([CASE_W-WALL-1, y, 62]) cube([WALL+2, 6, 18]);
        }
        // 上蓋 M2 螺絲孔
        for (x = [2, CASE_W-2])
            for (y = [10, CASE_D-10])
                translate([x, y, CASE_H-8]) cylinder(r=M2_R, h=9);
    }
    translate([0, 0, FLOOR_T]) standoff_group();
}

// -----------------------------------------------------------------------------
// 7. 上蓋：面板沉台（3mm）、點陣窗口、面板固定柱、上蓋螺絲孔
// -----------------------------------------------------------------------------
module case_lid() {
    // 固定柱原本在 z=-4..0，整體上移 4 讓 STL 最低點為 z=0
    translate([0, 0, 4]) case_lid_raw();
}

module case_lid_raw() {
    wx = PANEL_X;
    wy = PANEL_Y;
    difference() {
        union() {
            rounded_plate(CASE_W, CASE_D, 6, LID_T);
            for (x = [wx+3.5, wx+PANEL_W-3.5])
                for (y = [wy+3.5, wy+PANEL_D-3.5])
                    translate([x, y, -4]) cylinder(r=3.2, h=4);
        }
        // 面板沉台：切掉上層 3mm，面板放入後與蓋面齊平
        translate([wx, wy, 1]) cube([PANEL_W, PANEL_D, LID_T+EPS]);
        // 點陣窗口：切穿剩餘 1mm，讓 48 根頂針自由上下
        translate([wx+5, wy+5, -EPS])
            cube([PANEL_W-10, PANEL_D-10, LID_T+2*EPS]);
        // 面板 4 孔
        for (x = [wx+3.5, wx+PANEL_W-3.5])
            for (y = [wy+3.5, wy+PANEL_D-3.5])
                translate([x, y, -5]) cylinder(r=M2_R, h=LID_T+10);
        // 上蓋 4 孔
        for (x = [2, CASE_W-2])
            for (y = [10, CASE_D-10])
                translate([x, y, -EPS]) cylinder(r=M2_R, h=LID_T+2*EPS);
    }
}

// -----------------------------------------------------------------------------
// 8a. 爆炸圖用的分層模組
// -----------------------------------------------------------------------------
module pcb_layer() {
    color([0.10, 0.42, 0.26])
        for (c = PCB_CENTERS)
            translate([c[0]-31, c[1]-12.5, 0]) cube([62, 25, 1.6]);
    color([0.10, 0.36, 0.24])
        translate([ESP_CENTER[0]-26, ESP_CENTER[1]-13, 0]) cube([52, 26, 1.6]);
}

module tray_layer() {
    translate([TRAY_X, TRAY_Y, 0]) {
        color([0.36, 0.31, 0.56]) servo_tray();
        for (a = [0:3])
            for (b = [0:3]) {
                cx = TRAY_M + TRAY_PX/2 + a*TRAY_PX;
                cy = TRAY_M + TRAY_PY/2 + b*TRAY_PY;
                color([0.16, 0.36, 0.66])
                    translate([cx-SERVO_L/2, cy-SERVO_W/2, TRAY_T])
                        cube([SERVO_L, SERVO_W, SERVO_H]);
                color([0.55, 0.42, 0.78])
                    translate([cx, cy, TRAY_T+SERVO_H])
                        cylinder(r=CAM_R, h=2);
            }
    }
}

module pin_bank() {
    for (i = [0 : N_DOTS-1])
        translate([dot_x(i), dot_y(i), 0]) pin();
}

// -----------------------------------------------------------------------------
// 8b. 爆炸圖：沿 Z 拉開，四條組裝軸線貫穿
//     由下而上 = 底座 → 電路板 → 三層托盤 → 走線梳 → 頂針 → 面板 → 上蓋
// -----------------------------------------------------------------------------
module exploded() {
    EX_H = 760;
    color([0.80, 0.80, 0.80, 0.35])
        for (x = [12, CASE_W-12])
            for (y = [12, CASE_D-12])
                translate([x, y, 0]) cylinder(r=0.8, h=EX_H);

    color([0.20, 0.22, 0.28]) case_base();
    translate([0, 0, 150]) pcb_layer();
    translate([0, 0, 230]) tray_layer();
    translate([0, 0, 320]) tray_layer();
    translate([0, 0, 410]) tray_layer();
    translate([PANEL_X, PANEL_Y, 500])
        color([0.44, 0.39, 0.60]) guide_comb();
    translate([PANEL_X, PANEL_Y, 565])
        color([0.90, 0.86, 0.72]) pin_bank();
    translate([PANEL_X, PANEL_Y, 630])
        color([0.58, 0.52, 0.78]) panel();
    translate([0, 0, 710])
        color([0.20, 0.22, 0.28]) case_lid();
}

// -----------------------------------------------------------------------------
// 8. 整機預覽（簡化：舵機用方塊、凸輪用圓盤，不含 48 條傳動線）
// -----------------------------------------------------------------------------
module assembly(case_alpha = 1.0, show_case = true) {
    if (show_case)
        color([0.20, 0.22, 0.28, case_alpha]) case_base();

    // 電路板（簡化板塊）
    color([0.10, 0.42, 0.26])
        for (c = PCB_CENTERS)
            translate([c[0]-31, c[1]-12.5, FLOOR_T+6]) cube([62, 25, 1.6]);
    color([0.10, 0.36, 0.24])
        translate([ESP_CENTER[0]-26, ESP_CENTER[1]-13, FLOOR_T+6])
            cube([52, 26, 1.6]);

    // 三層托盤 + 48 顆舵機 + 凸輪
    for (t = [0:2]) {
        z = TRAY_Z0 + t*TRAY_DZ;
        translate([TRAY_X, TRAY_Y, z]) {
            color([0.36, 0.31, 0.56]) servo_tray();
            for (a = [0:3])
                for (b = [0:3]) {
                    cx = TRAY_M + TRAY_PX/2 + a*TRAY_PX;
                    cy = TRAY_M + TRAY_PY/2 + b*TRAY_PY;
                    color([0.16, 0.36, 0.66])
                        translate([cx-SERVO_L/2, cy-SERVO_W/2, TRAY_T])
                            cube([SERVO_L, SERVO_W, SERVO_H]);
                    color([0.55, 0.42, 0.78])
                        translate([cx, cy, TRAY_T+SERVO_H])
                            cylinder(r=CAM_R, h=2);
                }
        }
    }

    color([0.44, 0.39, 0.60])
        translate([PANEL_X, PANEL_Y, COMB_Z]) guide_comb();

    if (show_case)
        color([0.20, 0.22, 0.28, case_alpha])
            translate([0, 0, CASE_H-4]) case_lid();
    color([0.58, 0.52, 0.78])
        translate([PANEL_X, PANEL_Y, CASE_H+1]) panel();

    // 48 根頂針，每 5 根示範一根凸起
    for (i = [0 : N_DOTS-1])
        translate([PANEL_X + dot_x(i), PANEL_Y + dot_y(i),
                   CASE_H+1+PANEL_T-PIN_L + ((i%5 == 0) ? DOT_H : 0)])
            color([0.90, 0.86, 0.72]) pin();
}

// -----------------------------------------------------------------------------
// 輸出
// -----------------------------------------------------------------------------
echo(str("PART=", PART, "  PANEL=", PANEL_W, "x", PANEL_D,
         "  TRAY=", TRAY_W, "x", TRAY_D, "  CASE=", CASE_W, "x", CASE_D, "x", CASE_H));

if      (PART == "assembly")    assembly();
else if (PART == "cutaway")     assembly(0.16);
else if (PART == "internals")   assembly(1.0, false);
else if (PART == "exploded")    exploded();
else if (PART == "panel")       panel();
else if (PART == "pins")        pins_plate();
else if (PART == "cams")        cams_plate();
else if (PART == "servo_tray")  servo_tray();
else if (PART == "guide_comb")  guide_comb();
else if (PART == "case_base")   case_base();
else if (PART == "case_lid")    case_lid();
