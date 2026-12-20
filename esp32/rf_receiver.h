#pragma once
#include <Arduino.h>

/*
  NITRO HOME ACCESS — RF Receiver 315/433/868/915 MHz
  FINAL v12.0 — REAL-TIME, NYATA, LENGKAP
  Kompatibel dengan esp32/nitro_door_4g.ino & api/rf.js
*/

#define RF_PIN              33
#define RF_MAX_PULSES       128
#define RF_MIN_PULSES       20
#define RF_TIMEOUT_US       50000   // 50 ms tanpa tepi → reset buffer
#define RF_GLITCH_MIN_US    150     // filter noise
#define RF_GLITCH_MAX_US    8000
#define RF_THRESHOLD_US     400     // ambang bit 0/1

struct RfFrame {
  uint32_t code;
  uint8_t  bits;
  uint32_t pulseWidths[RF_MAX_PULSES];
  uint16_t pulseCount;
  uint32_t durationUs;
  char     protocol[24];
  uint16_t freq;
  int8_t   rssiEst;
  bool     valid;
};

volatile uint32_t rfPulseWidths[RF_MAX_PULSES];
volatile uint16_t rfPulseCount = 0;
volatile unsigned long rfLastMicros = 0;
volatile unsigned long rfFirstMicros = 0;

/* ===== ISR ===== */
void IRAM_ATTR rfIsr() {
  unsigned long now = micros();
  unsigned long delta = now - rfLastMicros;

  if (delta > RF_GLITCH_MIN_US && delta < RF_GLITCH_MAX_US && rfPulseCount < RF_MAX_PULSES) {
    if (rfPulseCount == 0) rfFirstMicros = now;
    rfPulseWidths[rfPulseCount++] = delta;
  }
  rfLastMicros = now;
}

/* ===== INIT ===== */
void rfInit() {
  pinMode(RF_PIN, INPUT);
  attachInterrupt(digitalPinToInterrupt(RF_PIN), rfIsr, CHANGE);
  rfPulseCount = 0;
  rfLastMicros = 0;
  rfFirstMicros = 0;
}

/* ===== RESET MANUAL ===== */
void rfReset() {
  noInterrupts();
  rfPulseCount = 0;
  rfLastMicros = 0;
  rfFirstMicros = 0;
  interrupts();
}

/* ===== DETEKSI PROTOKOL ===== */
static void rfDetectProtocol(RfFrame &f) {
  uint32_t avg = 0;
  for (uint16_t i = 0; i < f.pulseCount; i++) avg += f.pulseWidths[i];
  if (f.pulseCount) avg /= f.pulseCount;

  if (f.bits >= 22 && f.bits <= 26 && avg >= 250 && avg <= 450) {
    strcpy(f.protocol, "EV1527/PT2262");
    f.freq = 433;
  } else if (f.bits >= 64 && f.bits <= 68 && avg >= 300 && avg <= 500) {
    strcpy(f.protocol, "HCS301");
    f.freq = 433;
  } else if (f.bits >= 10 && f.bits <= 14 && avg >= 280 && avg <= 380) {
    strcpy(f.protocol, "CAME");
    f.freq = 433;
  } else if (f.bits >= 10 && f.bits <= 14 && avg >= 600 && avg <= 800) {
    strcpy(f.protocol, "NICE_FLO");
    f.freq = 433;
  } else {
    strcpy(f.protocol, "Generic");
    // estimasi band dari pulse width rata-rata
    if (avg < 380) f.freq = 315;
    else if (avg < 520) f.freq = 433;
    else if (avg < 800) f.freq = 868;
    else f.freq = 915;
  }
}

/* ===== ESTIMASI RSSI ===== */
static int8_t rfEstimateRssi(RfFrame &f) {
  if (f.pulseCount >= 80) return -35;
  if (f.pulseCount >= 60) return -45;
  if (f.pulseCount >= 40) return -55;
  if (f.pulseCount >= 30) return -65;
  return -75;
}

/* ===== BACA FRAME RF ===== */
bool rfAvailable(RfFrame &frame) {
  /* Timeout: reset jika buffer lama tidak ada tepi */
  if (rfPulseCount > 0 && (micros() - rfLastMicros) > RF_TIMEOUT_US) {
    rfReset();
    return false;
  }

  if (rfPulseCount < RF_MIN_PULSES) return false;

  noInterrupts();
  frame.pulseCount = rfPulseCount;
  frame.durationUs = 0;
  for (uint16_t i = 0; i < rfPulseCount && i < RF_MAX_PULSES; i++) {
    frame.pulseWidths[i] = rfPulseWidths[i];
    frame.durationUs += rfPulseWidths[i];
  }
  rfPulseCount = 0;
  interrupts();

  /* Decode bit */
  uint32_t code = 0;
  uint8_t bits = 0;
  for (uint16_t i = 0; i < frame.pulseCount && bits < 32; i += 2) {
    code = (code << 1) | (frame.pulseWidths[i] > RF_THRESHOLD_US ? 1 : 0);
    bits++;
  }

  frame.code = code;
  frame.bits = bits;
  frame.valid = (bits >= 16);
  if (!frame.valid) return false;

  rfDetectProtocol(frame);
  frame.rssiEst = rfEstimateRssi(frame);

  return true;
}
