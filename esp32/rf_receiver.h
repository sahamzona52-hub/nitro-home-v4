#pragma once
#include <Arduino.h>

#define RF_PIN 33
#define RF_MAX_PULSES 128
#define RF_MIN_PULSES 24

struct RfFrame {
  uint32_t code;
  uint8_t  bits;
  uint16_t pulseCount;
  uint32_t durationUs;
  char     protocol[24];
  uint16_t freq;
  bool     valid;
};

volatile uint32_t rfPulseWidths[RF_MAX_PULSES];
volatile uint16_t rfPulseCount = 0;
volatile unsigned long rfLastMicros = 0;

void IRAM_ATTR rfIsr() {
  unsigned long now = micros();
  unsigned long delta = now - rfLastMicros;
  if (delta > 150 && delta < 8000 && rfPulseCount < RF_MAX_PULSES) {
    rfPulseWidths[rfPulseCount++] = delta;
  }
  rfLastMicros = now;
}

void rfInit() {
  pinMode(RF_PIN, INPUT);
  attachInterrupt(digitalPinToInterrupt(RF_PIN), rfIsr, CHANGE);
}

static void detectProtocol(RfFrame &f) {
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
    f.freq = 433;
  }
}

bool rfAvailable(RfFrame &f) {
  if (rfPulseCount < RF_MIN_PULSES) return false;

  noInterrupts();
  f.pulseCount = rfPulseCount;
  f.durationUs = 0;
  for (uint16_t i = 0; i < f.pulseCount && i < RF_MAX_PULSES; i++) {
    f.pulseWidths[i] = rfPulseWidths[i];
    f.durationUs += rfPulseWidths[i];
  }
  rfPulseCount = 0;
  interrupts();

  uint32_t code = 0;
  uint8_t bits = 0;
  for (uint16_t i = 0; i < f.pulseCount && bits < 32; i += 2) {
    code = (code << 1) | (f.pulseWidths[i] > 400 ? 1 : 0);
    bits++;
  }
  f.code = code;
  f.bits = bits;
  f.valid = (bits >= 16);
  detectProtocol(f);
  return f.valid;
}
