/**
 * SOL-48 盲文点显机固件 —— 5V 微型推拉电磁铁 + 6 片 TPIC6B595
 * ============================================================================
 * 与 firmware/braille_display.ino (SG90/PCA9685 示意版) 的关系：
 *   ✅ 完全不变：BLE UUID、帧格式 [0xAA][len][data][checksum]、parseFrame()、
 *               ACK/NACK notify、设备名以外的协议行为
 *   🔄 只改驱动层：refreshBrailleArray() 从 8 路 PWM 改为 48 bit 移位输出
 *   ➕ 新增：分批锁存、断连/超时自动回落、通道自检、可选降流保持
 *
 * 通道映射（与 src/services/braille.ts 的 bit0=点1 ... bit5=点6 一致）：
 *   ch   = cell * 6 + dot          (0..47)
 *   chip = ch / 8                 (0..5，第 1 片最靠近 ESP32)
 *   q    = ch % 8                 (TPIC6B595 的 Q0..Q7)
 *
 * 硬件接线（详见 docs/solenoid-wiring.svg）：
 *   ESP32 GPIO25 ----[74AHCT125]---- SER IN   (第 1 片)
 *   ESP32 GPIO26 ----[74AHCT125]---- SRCK     (6 片并联)
 *   ESP32 GPIO27 ----[74AHCT125]---- RCK      (6 片并联)
 *   ESP32 GPIO14 ----[74AHCT125]---- G / OE   (低有效；上电由上拉禁用)
 *   SRCLR ------------------------ 10k 上拉到 5V（不复位，靠软件锁存全 0）
 *   第 n 片 SER OUT -> 第 n+1 片 SER IN（级联）
 *   电磁铁一端接 +5V，另一端接 TPIC6B595 漏极开路输出
 *
 * ⚠️ 为什么必须加 74AHCT125：
 *   TPIC6B595 的 VCC = 4.5~5.5V，VIH = 0.85*VCC ≈ 3.8~4.7V。
 *   ESP32 GPIO 高电平只有 3.3V，直接驱动属于「临界/不可靠」，
 *   批量生产或温漂下会丢位。74AHCT125 在 5V 供电时 VIH 仅 2.0V，
 *   可可靠识别 3.3V，并把信号整形成 5V。4 路刚好够用。
 *
 * ⚠️ 电源：48 路 x 0.1A = 4.8A，加 ESP32/逻辑约 0.5A，选 5V 6A / 30W。
 *   ESP32 与 5V 电源必须共地；绝不可由 ESP32 的 3.3V 给电磁铁供电。
 *
 * 依赖：仅 ESP32 BLE Arduino（内置），无需外部库。
 */

#include <Arduino.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>

// -------------------- 配置 --------------------

#define DEVICE_NAME      "BrailleDisplay-SOL48"
#define SERVICE_UUID     "0000FFE0-0000-1000-8000-00805F9B34FB"
#define CHAR_WRITE_UUID  "0000FFE1-0000-1000-8000-00805F9B34FB"
#define CHAR_NOTIFY_UUID "0000FFE2-0000-1000-8000-00805F9B34FB"

#define FRAME_HEAD       0xAA
#define NUM_CELLS        8
#define NUM_DOTS         (NUM_CELLS * 6)   // 48
#define NUM_CHIPS        6                 // 6 x 8 路 = 48 路

// GPIO（全部经 74AHCT125 电平转换到 5V）
#define SER_PIN          25   // 串行数据 -> 第 1 片 SER IN
#define SRCK_PIN         26   // 移位时钟 -> 6 片并联
#define RCK_PIN          27   // 锁存时钟 -> 6 片并联
#define OE_PIN           14   // G / OE，低有效（LOW = 输出使能）

// 级联时先送的字节会被推到链尾
#define CHAIN_MSB_FIRST  1   // 1 = 每字节 MSB 先送（默认）；实测顺序相反改 0
#define MAP_MSB_FIRST    1   // 1 = Q7 对应字节 bit7；实测点序相反改 0

#define STAGGER_MS       3   // 分批锁存间隔，削平同时吸合的电流尖峰
#define MAX_HOLD_MS      30000  // 30 秒无新封包自动全部回落（防线圈长时间发热）
#define PAGE_UNUSED      0

// 可选：PWM 降流保持。默认关闭（继电器/电磁铁最可靠）。
// 开启后需实测是否出现抖动或保持力不足，且不同 ESP32 Arduino core 的
// LEDC API 不同，请按所用 core 版本在 setDriveLevel() 里启用对应片段。
#define ENABLE_HOLD_PWM  0
#define HOLD_PWM_DUTY    0   // 0 = 全使能；100~150 ≈ 40~60% 平均电流（越大越省电）

// 通道自检：设为 1 后上电逐路点亮 48 路，用于确认 chip / q 顺序
#define SELF_TEST_MODE   0
#define SELF_TEST_MS     400

// -------------------- 全局 --------------------

BLECharacteristic* notifyChar = nullptr;
bool deviceConnected = false;

uint8_t cellCodes[NUM_CELLS] = {0};   // 与旧固件同名同义，协议层不动
uint8_t curBits[NUM_CHIPS]  = {0};   // 当前已锁存到 TPIC 的 48 bit
uint8_t outBits[NUM_CHIPS]  = {0};   // 本次目标
unsigned long lastUpdateMs  = 0;

// -------------------- TPIC6B595 驱动 --------------------

static inline void pulse(uint8_t pin) {
  digitalWrite(pin, HIGH);
  delayMicroseconds(1);
  digitalWrite(pin, LOW);
}

/** 串行送出 48 bit（6 字节），不锁存 */
void shiftOut48(const uint8_t bits[NUM_CHIPS]) {
  // 先送链尾（第 6 片），最后送最靠近 ESP32 的第 1 片
  for (int c = NUM_CHIPS - 1; c >= 0; c--) {
    uint8_t b = bits[c];
    if (CHAIN_MSB_FIRST) {
      for (int q = 7; q >= 0; q--) {
        digitalWrite(SER_PIN, (b >> q) & 1);
        pulse(SRCK_PIN);
      }
    } else {
      for (int q = 0; q < 8; q++) {
        digitalWrite(SER_PIN, (b >> q) & 1);
        pulse(SRCK_PIN);
      }
    }
  }
}

/** 锁存：把移位寄存器内容一次性送到 6 片的输出 */
void latch() {
  pulse(RCK_PIN);
}

/** 输出使能等级。默认恒使能；ENABLE_HOLD_PWM 时可扩展为 LEDC */
void setDriveLevel(uint8_t duty) {
#if ENABLE_HOLD_PWM
  // ESP32 Arduino core 2.x:
  //   ledcSetup(0, 2000, 8); ledcAttachPin(OE_PIN, 0); ledcWrite(0, duty);
  // ESP32 Arduino core 3.x:
  //   ledcAttach(OE_PIN, 2000, 8); ledcWrite(OE_PIN, duty);
  // 注意 G 低有效：duty 越大 = 禁用时间越长 = 平均电流越小。
  (void)duty;
  digitalWrite(OE_PIN, LOW);   // 未接 LEDC 前保持全使能，避免误禁用
#else
  (void)duty;
  digitalWrite(OE_PIN, LOW);
#endif
}

/** 把 cellCodes 展开成 6 字节位图 */
void buildBitmap(uint8_t bits[NUM_CHIPS]) {
  memset(bits, 0, NUM_CHIPS);
  for (int cell = 0; cell < NUM_CELLS; cell++) {
    for (int dot = 0; dot < 6; dot++) {
      if (!((cellCodes[cell] >> dot) & 1)) continue;
      int ch   = cell * 6 + dot;
      int chip = ch / 8;
      int q    = ch % 8;
      int pos  = MAP_MSB_FIRST ? (7 - q) : q;
      bits[chip] |= (1 << pos);
    }
  }
}

/**
 * 分批刷新：一次只改变一片的 8 路，其余片保持旧值。
 * 级联链锁存是全局的，所以每批都要重送完整 48 bit，
 * 但只让 1 片的输出发生跳变 -> 同时吸合数从 48 降到 8。
 */
void refreshBrailleArray() {
  buildBitmap(outBits);

  uint8_t staging[NUM_CHIPS];
  memcpy(staging, curBits, NUM_CHIPS);

  setDriveLevel(0);   // 吸合瞬间给满电流

  for (int c = 0; c < NUM_CHIPS; c++) {
    if (staging[c] == outBits[c]) continue;
    staging[c] = outBits[c];
    shiftOut48(staging);
    latch();
    memcpy(curBits, staging, NUM_CHIPS);
    delay(STAGGER_MS);
  }

  setDriveLevel(HOLD_PWM_DUTY);
  lastUpdateMs = millis();

  Serial.printf("[SOL] 刷新完成: %02X %02X %02X %02X %02X %02X\n",
                curBits[0], curBits[1], curBits[2],
                curBits[3], curBits[4], curBits[5]);
}

/** 全部回落 */
void resetAll() {
  memset(curBits, 0, NUM_CHIPS);
  memset(outBits, 0, NUM_CHIPS);
  shiftOut48(curBits);
  latch();
  setDriveLevel(0);
  lastUpdateMs = millis();
  Serial.println("[SOL] 全部回落");
}

// -------------------- 封包解析（与 SG90 版逐行一致，不改协议） --------------------

/** 校验并解帧，成功时把 payload 写入 cellCodes */
bool parseFrame(const uint8_t* data, size_t len) {
  if (len < 3) return false;
  if (data[0] != FRAME_HEAD) {
    Serial.println("[BLE] 帧头错误，丢弃");
    return false;
  }
  uint8_t payloadLen = data[1];
  if (len < (size_t)(2 + payloadLen + 1)) {
    Serial.println("[BLE] 长度不足，丢弃");
    return false;
  }
  uint8_t checksum = payloadLen;
  for (int i = 0; i < payloadLen; i++) checksum = (checksum + data[2 + i]) & 0xFF;
  if (checksum != data[2 + payloadLen]) {
    Serial.println("[BLE] 校验失败，丢弃");
    return false;
  }

  // 数据段写入阵列（超出 8 格部分截断，与旧固件行为一致）
  for (int i = 0; i < NUM_CELLS && i < payloadLen; i++) {
    cellCodes[i] = data[2 + i] & 0x3F;
  }

  Serial.printf("[BLE] 收到 %d 单元\n", payloadLen);
  return true;
}

// -------------------- BLE 回调 --------------------

class ServerCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer* pServer) override {
    deviceConnected = true;
    Serial.println("[BLE] 已连接");
  }
  void onDisconnect(BLEServer* pServer) override {
    deviceConnected = false;
    resetAll();                       // 断连立即断电，避免线圈持续发热
    Serial.println("[BLE] 已断开，点阵回落，重启广播");
    pServer->getAdvertising()->start();
  }
};

class WriteCallbacks : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic* c) override {
    auto val = c->getValue();
    if (val.length() == 0) return;
    if (parseFrame(val.data(), val.length())) {
      refreshBrailleArray();
      if (notifyChar && deviceConnected) {
        uint8_t ack = 0x01;  // 0x01 = 成功
        notifyChar->setValue(&ack, 1);
        notifyChar->notify();
      }
    } else if (notifyChar && deviceConnected) {
      uint8_t nack = 0x00;   // 0x00 = 错包
      notifyChar->setValue(&nack, 1);
      notifyChar->notify();
    }
  }
};

// -------------------- 自检 --------------------

#if SELF_TEST_MODE
void selfTestLoop() {
  for (int ch = 0; ch < NUM_DOTS; ch++) {
    uint8_t bits[NUM_CHIPS] = {0};
    int chip = ch / 8;
    int q    = ch % 8;
    int pos  = MAP_MSB_FIRST ? (7 - q) : q;
    bits[chip] = (1 << pos);
    shiftOut48(bits);
    latch();
    setDriveLevel(0);
    Serial.printf("[TEST] ch=%2d chip=%d Q%d cell=%d dot=%d\n",
                  ch, chip, q, ch / 6 + 1, ch % 6 + 1);
    delay(SELF_TEST_MS);
  }
  resetAll();
}
#endif

// -------------------- 初始化 --------------------

void setup() {
  Serial.begin(115200);
  Serial.println("SOL-48 盲文点显机固件启动（5V 电磁铁 / 6x TPIC6B595）");

  pinMode(SER_PIN,  OUTPUT);
  pinMode(SRCK_PIN, OUTPUT);
  pinMode(RCK_PIN,  OUTPUT);
  pinMode(OE_PIN,   OUTPUT);

  // 上电顺序很重要：先禁用输出，清空移位寄存器并锁存全 0，最后才使能
  digitalWrite(OE_PIN,  HIGH);   // G 高 = 输出禁用
  digitalWrite(SER_PIN,  LOW);
  digitalWrite(SRCK_PIN, LOW);
  digitalWrite(RCK_PIN,  LOW);
  resetAll();                    // 内部会把 OE 拉低使能，此时输出已是全 0

  // BLE
  BLEDevice::init(DEVICE_NAME);
  BLEServer* server = BLEDevice::createServer();
  server->setCallbacks(new ServerCallbacks());

  BLEService* service = server->createService(SERVICE_UUID);

  BLECharacteristic* writeChar = service->createCharacteristic(
    CHAR_WRITE_UUID,
    BLECharacteristic::PROPERTY_WRITE
  );
  writeChar->setCallbacks(new WriteCallbacks());

  notifyChar = service->createCharacteristic(
    CHAR_NOTIFY_UUID,
    BLECharacteristic::PROPERTY_NOTIFY
  );
  notifyChar->addDescriptor(new BLE2902());

  service->start();

  BLEAdvertising* adv = BLEDevice::getAdvertising();
  adv->addServiceUUID(SERVICE_UUID);
  adv->setScanResponse(true);
  adv->start();

  Serial.println("BLE 广播中: " DEVICE_NAME);
  Serial.printf("[SOL] %d 路 / %d 片 TPIC6B595 / 5V 6A\n", NUM_DOTS, NUM_CHIPS);
}

void loop() {
#if SELF_TEST_MODE
  selfTestLoop();
  return;
#endif

  // 看门狗：长时间无新封包则全部回落，防止线圈持续通电发热
  if (millis() - lastUpdateMs > MAX_HOLD_MS) {
    bool anyOn = false;
    for (int c = 0; c < NUM_CHIPS; c++) if (curBits[c]) anyOn = true;
    if (anyOn) {
      Serial.println("[SOL] 保持超时，自动回落");
      resetAll();
    } else {
      lastUpdateMs = millis();   // 本来就是全灭，不刷串口
    }
  }
  delay(100);
}
