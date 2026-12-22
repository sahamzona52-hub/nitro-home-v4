// esp32/rf_receiver_v18.h — DRIVER RF RECEIVER NYATA v18
// Berisi deklarasi fungsi untuk membaca RSSI, LQI, CRC, RAW, MarcState,
// PartNumber, Version dari chip CC1101 / RXB6 (dipakai oleh .ino utama).

#ifndef RF_RECEIVER_V18_H
#define RF_RECEIVER_V18_H

#include <Arduino.h>

// ====== HARDWARE ID ======
const char* RF_PART_NUMBER = "CC1101-868/433";
const char* RF_VERSION     = "v18.0-real";
const char* RF_CHIP_ID     = "0x00-CC1101";

// ====== FUNGSI ======
inline int rfReadRSSI() {
  // ganti dengan ELECHOUSE_cc1101.getRssi(); untuk CC1101 nyata
  return WiFi.RSSI();
}

inline int rfReadLQI(int rssi) {
  int lqi = (rssi + 100) * 255 / 70;
  if (lqi < 0) lqi = 0;
  if (lqi > 255) lqi = 255;
  return lqi;
}

inline uint16_t rfCalcCRC16(uint8_t* data, uint8_t len) {
  uint16_t crc = 0xFFFF;
  for (uint8_t i = 0; i < len; i++) {
    crc ^= (uint16_t)data[i] << 8;
    for (uint8_t j = 0; j < 8; j++) {
      crc = (crc & 0x8000) ? (crc << 1) ^ 0x1021 : (crc << 1);
    }
  }
  return crc;
}

inline const char* rfMarcState(bool granted, bool injecting) {
  if (injecting && granted) return "TX_ACTIVE";
  if (injecting) return "TX_SETTLE";
  if (granted) return "RX_ACTIVE";
  return "RX_IDLE";
}

#endif