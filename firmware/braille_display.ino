/**
 * 盲聾人士遠程語音溝通系統 - ESP32 下位機固件
 * ----------------------------------------------
 * 功能：BLE 從機接收盲文封包 → 解幀校驗 → PCA9685 多路 PWM
 *       驅動 SG90 舵機凸輪機構 → 盲點凸起/復位 → 狀態回傳
 *
 * 硬體接線：
 *   ESP32 I2C: SDA=GPIO21, SCL=GPIO22 → PCA9685
 *   PCA9685 輸出通道 0~7（本固件模擬 8 格陣列 × 每格 1 舵機示意；
 *   完整 6 點位方案需 48 通道，即 3 片 PCA9685 級聯）
 *
 * 依賴庫（Arduino IDE 庫管理器安裝）：
 *   - Adafruit PWM Servo Driver Library（PCA9685）
 *   - ESP32 BLE Arduino（內建）
 *
 * 通訊協議（與小程序 protocol.ts 對應）：
 *   [0xAA 幀頭][長度 N][數據段 xN][校驗和]
 *   數據段每字節低 6 位 = 一個盲文單元的 1~6 點位
 */

#include <Wire.h>
#include <Adafruit_PWMServoDriver.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>

// -------------------- 配置 --------------------

#define DEVICE_NAME      "BrailleDisplay-Demo"
#define SERVICE_UUID     "0000FFE0-0000-1000-8000-00805F9B34FB"
#define CHAR_WRITE_UUID  "0000FFE1-0000-1000-8000-00805F9B34FB"
#define CHAR_NOTIFY_UUID "0000FFE2-0000-1000-8000-00805F9B34FB"

#define FRAME_HEAD       0xAA

// SG90 脈衝範圍（PCA9685 tick 值，50Hz / 4096 分辨率）
// 校準值需按實際舵機微調
#define PULSE_UP         400   // 凸起角度對應 tick
#define PULSE_DOWN       150   // 回落角度對應 tick

#define NUM_CELLS        8     // 陣列格數（本固件示意版）
#define NUM_SERVOS       8     // 每格 1 個舵機示範（完整方案 48 個）

// -------------------- 全局 --------------------

Adafruit_PWMServoDriver pwm = Adafruit_PWMServoDriver(0x40);
BLECharacteristic* notifyChar = nullptr;
bool deviceConnected = false;

// 當前陣列狀態（8 格 × 每格編碼）
uint8_t cellCodes[NUM_CELLS] = {0};

// -------------------- 舵機驅動 --------------------

/** 批量刷新：把 cellCodes 寫入各通道 PWM */
void refreshBrailleArray() {
  for (int i = 0; i < NUM_SERVOS; i++) {
    // 示意版：編碼任意點位凸起 → 該格舵機抬起
    // 完整方案：每格 6 個舵機，按 code 的 6 位分別控制
    bool raise = (cellCodes[i] & 0x3F) != 0;
    pwm.setPWM(i, 0, raise ? PULSE_UP : PULSE_DOWN);
  }
  // 批次輸出，避免瞬時電流尖峰
  delay(20);
}

/** 復位：全部回落 */
void resetAll() {
  for (int i = 0; i < NUM_SERVOS; i++) {
    pwm.setPWM(i, 0, PULSE_DOWN);
  }
}

// -------------------- 封包解析 --------------------

/** 校驗並解幀，成功時把 payload 寫入 cellCodes */
bool parseFrame(const uint8_t* data, size_t len) {
  if (len < 3) return false;
  if (data[0] != FRAME_HEAD) {
    Serial.println("[BLE] 幀頭錯誤，丟棄");
    return false;
  }
  uint8_t payloadLen = data[1];
  if (len < (size_t)(2 + payloadLen + 1)) {
    Serial.println("[BLE] 長度不足，丟棄");
    return false;
  }
  uint8_t checksum = payloadLen;
  for (int i = 0; i < payloadLen; i++) checksum = (checksum + data[2 + i]) & 0xFF;
  if (checksum != data[2 + payloadLen]) {
    Serial.println("[BLE] 校驗失敗，丟棄");
    return false;
  }

  // 數據段寫入陣列（超出格數部分緩存輪播，此處示意版直接截斷）
  for (int i = 0; i < NUM_CELLS && i < payloadLen; i++) {
    cellCodes[i] = data[2 + i] & 0x3F;
  }

  Serial.printf("[BLE] 收到 %d 單元\n", payloadLen);
  return true;
}

// -------------------- BLE 回調 --------------------

class ServerCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer* pServer) override {
    deviceConnected = true;
    Serial.println("[BLE] 已連接");
  }
  void onDisconnect(BLEServer* pServer) override {
    deviceConnected = false;
    Serial.println("[BLE] 已斷開，重啟廣播");
    pServer->getAdvertising()->start();
  }
};

class WriteCallbacks : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic* c) override {
    auto val = c->getValue();
    if (val.length() == 0) return;
    if (parseFrame(val.data(), val.length())) {
      refreshBrailleArray();
      // 狀態回傳
      if (notifyChar && deviceConnected) {
        uint8_t ack = 0x01;  // 0x01 = 成功
        notifyChar->setValue(&ack, 1);
        notifyChar->notify();
      }
    } else if (notifyChar && deviceConnected) {
      uint8_t nack = 0x00;   // 0x00 = 錯包
      notifyChar->setValue(&nack, 1);
      notifyChar->notify();
    }
  }
};

// -------------------- 初始化 --------------------

void setup() {
  Serial.begin(115200);
  Serial.println("盲文點顯機固件啟動");

  // PCA9685
  Wire.begin(21, 22);
  pwm.begin();
  pwm.setPWMFreq(50);          // SG90 標準 50Hz
  resetAll();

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

  Serial.println("BLE 廣播中: " DEVICE_NAME);
}

void loop() {
  // 主循環留空：所有動作由 BLE 中斷驅動
  // 可在此加心跳 LED 或電壓監測
  delay(500);
}
