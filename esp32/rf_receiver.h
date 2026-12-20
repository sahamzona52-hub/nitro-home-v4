#pragma once
#include <Arduino.h>

#define RF_PIN 33
#define RF_MAX_PULSES 128

struct RfFrame {
  uint32_t code;
  uint8_t bits;
  uint32_t pulseWidths[RF_MAX_PULSES];
  uint16_t pulseCount;
  uint32_t durationUs;
};

volatile uint32_t rfPulseWidths[RF_MAX_PULSES];
volatile uint16_t rfPulseCount = 0;
volatile unsigned long rfLastMicros = 0;

void IRAM_ATTR rfIsr() {
  unsigned long now = micros();
  unsigned long delta = now - rfLastMicros;
  if (delta > 200 && delta < 5000 && rfPulseCount < RF_MAX_PULSES) {
    rfPulseWidths[rfPulseCount++] = delta;
  }
  rfLastMicros = now;
}

void rfInit() {
  pinMode(RF_PIN, INPUT);
  attachInterrupt(digitalPinToInterrupt(RF_PIN), rfIsr, CHANGE);
}

bool rfAvailable(RfFrame &frame) {
  if (rfPulseCount < 16) return false;
  noInterrupts();
  frame.pulseCount = rfPulseCount;
  frame.durationUs = 0;
  for (uint16_t i = 0; i < rfPulseCount && i < RF_MAX_PULSES; i++) {
    frame.pulseWidths[i] = rfPulseWidths[i];
    frame.durationUs += rfPulseWidths[i];
  }
  rfPulseCount = 0;
  interrupts();

  uint32_t code = 0;
  uint8_t bits = 0;
  for (uint16_t i = 0; i < frame.pulseCount && bits < 32; i += 2) {
    code = (code << 1) | (frame.pulseWidths[i] > 400 ? 1 : 0);
    bits++;
  }
  frame.code = code;
  frame.bits = bits;
  return bits >= 16;
}