/*
  NITRO HOME ACCESS — ESP32 + RC522 + RF 433MHz + SIM7600 4G LTE
  FINAL v12.0 — REAL-TIME, NYATA, LENGKAP
  - NFC → POST /api/verify + /api/device
  - RF  → POST /api/rf + /api/device
  - Relay GPIO 26 aktif 1.5 detik saat granted
  - Heartbeat tiap 12 dtk
  - Polling remote command tiap 1.5 dtk
*/

#include <SPI.h>
#include <MFRC522.h>
#include <ArduinoJson.h>
#define TINY_GSM_MODEM_SIM7600
#include <TinyGsmClient.h>
#include "rf_receiver.h"

/* ===== KONFIGURASI ===== */
const char apn[]        = "internet";         // sesuaikan operator
const char gprsUser[]   = "";
const char gprsPass[]   = "";
const char* SERVER_HOST = "nitro-home-v4.vercel.app";  // ganti domain Anda
const int   SERVER_PORT = 443;
const char* DEVICE_NAME = "nitro-esp32-4g";

/* ===== PIN ===== */
#define SS_PIN        5
#define RST_PIN       22
#define RELAY_PIN     26
#define BUZZER_PIN    27
#define LED_PIN       2
#define MODEM_RX      16
#define MODEM_TX      17
#define MODEM_PWRKEY  4

/* ===== TIMING ===== */
#define RELAY_ACTIVE_MS   1500
#define POLL_INTERVAL     1500
#define HEARTBEAT_INTERVAL 12000
#define HTTP_TIMEOUT      4000

MFRC522 rfid(SS_PIN, RST_PIN);
HardwareSerial SerialAT(2);
TinyGsm modem(SerialAT);
TinyGsmClient client(modem);

unsigned long lastPoll = 0;
unsigned long lastHeartbeat = 0;
unsigned long relayOffAt = 0;
bool relayActive = false;
bool doorOpen = false;

/* ===== SETUP ===== */
void setup() {
  Serial.begin(115200);
  delay(300);

  pinMode(RELAY_PIN, OUTPUT); digitalWrite(RELAY_PIN, HIGH);
  pinMode(BUZZER_PIN, OUTPUT);
  pinMode(LED_PIN, OUTPUT);

  SPI.begin();
  rfid.PCD_Init();
  rfInit();

  Serial.println("\n[NITRO] Start FINAL v12.0");

  SerialAT.begin(115200, SERIAL_8N1, MODEM_RX, MODEM_TX);
  delay(3000);

  pinMode(MODEM_PWRKEY, OUTPUT);
  digitalWrite(MODEM_PWRKEY, HIGH); delay(1000);
  digitalWrite(MODEM_PWRKEY, LOW);  delay(5000);

  Serial.println("[NITRO] Init modem SIM7600...");
  modem.init();

  Serial.println("[NITRO] Menunggu jaringan...");
  if (!modem.waitForNetwork(60000)) {
    Serial.println("[NITRO] Gagal jaringan!");
  }

  Serial.print("[NITRO] APN: "); Serial.println(apn);
  if (!modem.gprsConnect(apn, gprsUser, gprsPass)) {
    Serial.println("[NITRO] Gagal GPRS/4G!");
  } else {
    Serial.println("[NITRO] 4G LTE online ✅");
  }
}

/* ===== LOOP ===== */
void loop() {
  /* NFC: RC522 baca kartu */
  if (rfid.PICC_IsNewCardPresent() && rfid.PICC_ReadCardSerial()) {
    String uid = "";
    for (byte i = 0; i < rfid.uid.size; i++) {
      if (rfid.uid.uidByte[i] < 0x10) uid += "0";
      uid += String(rfid.uid.uidByte[i], HEX);
    }
    uid.toUpperCase();
    Serial.print("[NFC] UID: "); Serial.println(uid);

    bool granted = verifyCard(uid);
    if (granted) triggerRelay(); else deniedFeedback();

    rfid.PICC_HaltA();
    rfid.PCD_StopCrypto1();
  }

  /* RF: remote motor/mobil/pagar */
  RfFrame rf;
  if (rfAvailable(rf)) {
    Serial.printf("[RF] code=0x%X bits=%d proto=%s freq=%d\n",
                  rf.code, rf.bits, rf.protocol, rf.freq);
    bool granted = verifyRf(rf.freq, rf.code, rf.bits, rf.protocol, rf.pulseWidths, rf.pulseCount);
    if (granted) triggerRelay(); else deniedFeedback();
  }

  /* Polling remote command dari HP */
  if (millis() - lastPoll > POLL_INTERVAL) {
    lastPoll = millis();
    checkRemoteCommand();
  }

  /* Heartbeat */
  if (millis() - lastHeartbeat > HEARTBEAT_INTERVAL) {
    lastHeartbeat = millis();
    sendHeartbeat();
  }

  /* Auto-off relay */
  if (relayActive && millis() >= relayOffAt) {
    digitalWrite(RELAY_PIN, HIGH);
    digitalWrite(LED_PIN, LOW);
    relayActive = false;
    doorOpen = false;
    Serial.println("[NITRO] Relay OFF");
  }
}

/* ===== TRIGGER RELAY ===== */
void triggerRelay() {
  digitalWrite(RELAY_PIN, LOW);
  digitalWrite(LED_PIN, HIGH);
  tone(BUZZER_PIN, 1500, 200);
  relayActive = true;
  doorOpen = true;
  relayOffAt = millis() + RELAY_ACTIVE_MS;
  Serial.println("[NITRO] RELAY ON — Motor/Pintu MENYALA 🔥");
}

/* ===== VERIFY NFC UID → /api/verify + /api/device ===== */
bool verifyCard(String uid) {
  bool granted = false;

  /* 1. Kirim ke /api/verify */
  if (client.connect(SERVER_HOST, SERVER_PORT)) {
    String payload = "{\"uid\":\"" + uid + "\",\"source\":\"esp32_4g\",\"device\":\"" + String(DEVICE_NAME) + "\"}";
    client.println("POST /api/verify HTTP/1.1");
    client.println("Host: " + String(SERVER_HOST));
    client.println("Content-Type: application/json");
    client.println("Content-Length: " + String(payload.length()));
    client.println("Connection: close"); client.println();
    client.println(payload);

    String resp = "";
    unsigned long t = millis();
    while (client.connected() && millis() - t < HTTP_TIMEOUT) {
      while (client.available()) { resp += (char)client.read(); t = millis(); }
    }
    client.stop();

    int idx = resp.indexOf("\r\n\r\n");
    if (idx != -1) {
      StaticJsonDocument<512> doc;
      if (!deserializeJson(doc, resp.substring(idx + 4))) {
        granted = doc["granted"] | false;
        Serial.printf("[VERIFY] granted=%d msg=%s\n", granted, (const char*)(doc["message"] | ""));
      }
    }
  }

  /* 2. Sinkron ke /api/device */
  if (client.connect(SERVER_HOST, SERVER_PORT)) {
    String payload = "{\"uid\":\"" + uid + "\",\"device\":\"" + String(DEVICE_NAME) + "\",\"source\":\"esp32_4g\",\"network\":\"4g_lte\"}";
    client.println("POST /api/device HTTP/1.1");
    client.println("Host: " + String(SERVER_HOST));
    client.println("Content-Type: application/json");
    client.println("Content-Length: " + String(payload.length()));
    client.println("Connection: close"); client.println();
    client.println(payload);
    unsigned long t = millis();
    while (client.connected() && millis() - t < HTTP_TIMEOUT) {
      while (client.available()) client.read();
    }
    client.stop();
  }

  return granted;
}

/* ===== VERIFY RF → /api/rf + /api/device ===== */
bool verifyRf(uint16_t freq, uint32_t code, uint8_t bits, const char* protocol,
              volatile uint32_t* pulses, uint16_t count) {
  bool granted = false;
  char codeStr[16];
  snprintf(codeStr, sizeof(codeStr), "0x%X", code);

  /* Susun pulses JSON (maks 32 pulsa) */
  String pulsesJson = "[";
  for (uint16_t i = 0; i < count && i < 32; i++) {
    if (i) pulsesJson += ",";
    pulsesJson += String(pulses[i]);
  }
  pulsesJson += "]";

  /* 1. Kirim ke /api/rf */
  if (client.connect(SERVER_HOST, SERVER_PORT)) {
    String payload = String("{\"freq\":") + freq +
                     ",\"code\":\"" + codeStr + "\"" +
                     ",\"bits\":" + bits +
                     ",\"protocol\":\"" + String(protocol) + "\"" +
                     ",\"pulses\":" + pulsesJson +
                     ",\"device\":\"" + String(DEVICE_NAME) + "\"" +
                     ",\"source\":\"esp32_rf\"}";
    client.println("POST /api/rf HTTP/1.1");
    client.println("Host: " + String(SERVER_HOST));
    client.println("Content-Type: application/json");
    client.println("Content-Length: " + String(payload.length()));
    client.println("Connection: close"); client.println();
    client.println(payload);

    String resp = "";
    unsigned long t = millis();
    while (client.connected() && millis() - t < HTTP_TIMEOUT) {
      while (client.available()) { resp += (char)client.read(); t = millis(); }
    }
    client.stop();

    int idx = resp.indexOf("\r\n\r\n");
    if (idx != -1) {
      StaticJsonDocument<512> doc;
      if (!deserializeJson(doc, resp.substring(idx + 4))) {
        granted = doc["granted"] | doc["relayTrigger"] | false;
        Serial.printf("[RF] granted=%d msg=%s\n", granted, (const char*)(doc["message"] | ""));
      }
    }
  }

  /* 2. Sinkron ke /api/device */
  if (client.connect(SERVER_HOST, SERVER_PORT)) {
    String payload = String("{\"freq\":") + freq +
                     ",\"code\":\"" + codeStr + "\"" +
                     ",\"bits\":" + bits +
                     ",\"protocol\":\"" + String(protocol) + "\"" +
                     ",\"device\":\"" + String(DEVICE_NAME) + "\"" +
                     ",\"source\":\"esp32_rf\",\"network\":\"4g_lte\"}";
    client.println("POST /api/device HTTP/1.1");
    client.println("Host: " + String(SERVER_HOST));
    client.println("Content-Type: application/json");
    client.println("Content-Length: " + String(payload.length()));
    client.println("Connection: close"); client.println();
    client.println(payload);
    unsigned long t = millis();
    while (client.connected() && millis() - t < HTTP_TIMEOUT) {
      while (client.available()) client.read();
    }
    client.stop();
  }

  return granted;
}

/* ===== POLL REMOTE COMMAND ===== */
void checkRemoteCommand() {
  if (!client.connect(SERVER_HOST, SERVER_PORT)) return;
  client.println("GET /api/device HTTP/1.1");
  client.println("Host: " + String(SERVER_HOST));
  client.println("Connection: close"); client.println();

  String resp = "";
  unsigned long t = millis();
  while (client.connected() && millis() - t < HTTP_TIMEOUT) {
    while (client.available()) { resp += (char)client.read(); t = millis(); }
  }
  client.stop();

  int idx = resp.indexOf("\r\n\r\n");
  if (idx == -1) return;

  StaticJsonDocument<1024> doc;
  if (deserializeJson(doc, resp.substring(idx + 4))) return;

  if ((doc["lastAction"] == "remote_open" || doc["pendingOpen"] == true) && !relayActive) {
    Serial.println("[NITRO] Remote open diterima dari HP");
    triggerRelay();
  }
}

/* ===== HEARTBEAT ===== */
void sendHeartbeat() {
  if (!client.connect(SERVER_HOST, SERVER_PORT)) return;
  String payload = "{\"action\":\"status\",\"device\":\"" + String(DEVICE_NAME) + "\",\"network\":\"4g_lte\"}";
  client.println("POST /api/device HTTP/1.1");
  client.println("Host: " + String(SERVER_HOST));
  client.println("Content-Type: application/json");
  client.println("Content-Length: " + String(payload.length()));
  client.println("Connection: close"); client.println();
  client.println(payload);
  unsigned long t = millis();
  while (client.connected() && millis() - t < HTTP_TIMEOUT) {
    while (client.available()) client.read();
  }
  client.stop();
}

/* ===== FEEDBACK ===== */
void deniedFeedback() {
  Serial.println("[NITRO] AKSES DITOLAK ❌");
  tone(BUZZER_PIN, 400, 200); delay(200);
  tone(BUZZER_PIN, 400, 200); delay(200);
}
