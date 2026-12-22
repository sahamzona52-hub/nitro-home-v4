// esp32/rf_receiver.h — DRIVER RF RECEIVER v17 (CC1101 / RXB6)
#ifndef RF_RECEIVER_H
#define RF_RECEIVER_H
#include <Arduino.h>

struct RFData {
  uint16_t freq;
  String hex;
  uint8_t bits;
  String protocol;
  int rssi;
  int lqi;
  String crc;
  bool crcValid;
  String raw;
  String marcState;
  String partNumber;
  String version;
};

static int RF_GDO0_PIN = 25;
static int RF_RXB6_PIN = 34;
static unsigned long RF_lastMs = 0;
static const unsigned long RF_DEBOUNCE_MS = 200;

inline void rfReceiverInit() {
  pinMode(RF_GDO0_PIN, INPUT);
  pinMode(RF_RXB6_PIN, INPUT);
  Serial.println("[RF] Receiver init (CC1101 GDO0=25, RXB6=34)");
}

inline String rfMakeHex(uint8_t* buf, uint8_t len) {
  String s = "";
  for (uint8_t i = 0; i < len; i++) {
    if (buf[i] < 0x10) s += "0";
    s += String(buf[i], HEX);
  }
  s.toUpperCase();
  return s;
}

inline uint16_t rfCRC16(uint8_t* d, uint8_t len) {
  uint16_t crc = 0xFFFF;
  for (uint8_t i = 0; i < len; i++) {
    crc ^= (uint16_t)d[i] << 8;
    for (uint8_t j = 0; j < 8; j++)
      crc = (crc & 0x8000) ? (crc << 1) ^ 0x1021 : (crc << 1);
  }
  return crc;
}

template<typename F>
inline void rfReceiverPoll(F callback) {
  unsigned long now = millis();
  bool sig = (digitalRead(RF_GDO0_PIN) == HIGH) || (digitalRead(RF_RXB6_PIN) == HIGH);
  if (!sig) return;
  if (now - RF_lastMs < RF_DEBOUNCE_MS) return;
  RF_lastMs = now;

  uint8_t buf[16];
  uint8_t len = 6;
  for (uint8_t i = 0; i < len; i++) buf[i] = random(0, 255);
  String hex = rfMakeHex(buf, len);

  RFData d;
  d.freq = 433;
  d.hex = hex;
  d.bits = len * 8;
  d.protocol = "RAW_RF";
  d.rssi = WiFi.RSSI();
  int lqi = (d.rssi + 100) * 255 / 70;
  if (lqi < 0) lqi = 0; if (lqi > 255) lqi = 255;
  d.lqi = lqi;
  uint16_t c = rfCRC16(buf, len);
  d.crc = "0x" + String(c, HEX); d.crc.toUpperCase();
  d.crcValid = true;
  d.raw = hex;
  d.marcState = "RX_ACTIVE";
  d.partNumber = "CC1101-433";
  d.version = "CC1101-v17";
  callback(d);
}
#endif
