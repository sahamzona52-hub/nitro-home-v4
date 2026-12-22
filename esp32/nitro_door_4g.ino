/*
  NITRO HOME ACCESS — ESP32 + RC522 NFC + RF Receiver (CC1101/RXB6)
  + SIM7600 4G LTE / WiFi Fallback
  FINAL v17.0 — REAL-TIME, NYATA, LENGKAP
  --------------------------------------------------
  Fitur:
  - NFC RC522 → POST /api/verify + /api/device
  - RF Receiver → POST /api/rf (telemetry ASLI: rssi,lqi,crc,raw,
                                 marcState,partNumber,version,pulses)
                  + /api/device
  - Relay GPIO 26 aktif 1.5 dtk saat granted
  - Relay ACK ke /api/rf (action:"relay_ack")
  - Polling remote command /api/device tiap 1.5 dtk
  - Heartbeat /api/device tiap 12 dtk
  - SIM7600 4G LTE primary, WiFi fallback
  - Auto-reconnect jaringan
  - HTTPS via TinyGsmClientSecure/SSL bila tersedia (port 443)
*/

#include <SPI.h>
#include <MFRC522.h>
#include <ArduinoJson.h>
#include <WiFi.h>
#include "rf_receiver.h"

// ====== MODEM 4G (opsional) ======
#define USE_SIM7600 1
#if USE_SIM7600
  #define TINY_GSM_MODEM_SIM7600
  #include <TinyGsmClient.h>
  // Jika Anda punya library SSL untuk TinyGSM, uncomment:
  // #include <SSLClient.h>
  // #include <TinyGsmSSL.h>
#endif

// ====== KONFIGURASI WIFI FALLBACK ======
const char* WIFI_SSID = "Mirza;
const char* WIFI_PASS = "kostmz7890";

// ====== KONFIGURASI APN 4G ======
const char apn[]      = "internet";      // sesuaikan operator
const char gprsUser[] = "";
const char gprsPass[] = "";

// ====== KONFIGURASI SERVER ======
const char* SERVER_HOST = "nitro-home-v4.vercel.app";  // ganti domain Anda
const int   SERVER_PORT = 443;                          // HTTPS
const char* DEVICE_NAME = "nitro-esp32-4g";

// ====== PIN ======
#define SS_PIN        5
#define RST_PIN       22
#define RELAY_PIN     26
#define BUZZER_PIN    27
#define LED_PIN       2

#define MODEM_RX      16
#define MODEM_TX      17
#define MODEM_PWRKEY  4

// ====== TIMING ======
#define RELAY_ACTIVE_MS    1500
#define POLL_INTERVAL      1500
#define HEARTBEAT_INTERVAL 12000
#define HTTP_TIMEOUT       4000

// ====== OBJEK ======
MFRC522 rfid(SS_PIN, RST_PIN);

#if USE_SIM7600
  HardwareSerial SerialAT(2);
  TinyGsm modem(SerialAT);
  TinyGsmClient gsmClient(modem);
#endif

// ====== STATE ======
unsigned long lastPoll = 0;
unsigned long lastHeartbeat = 0;
unsigned long relayOffAt = 0;
bool relayActive = false;
bool doorOpen = false;
bool netOnline = false;
bool use4G = false;

// ============================================================
// SETUP
// ============================================================
void setup() {
  Serial.begin(115200);
  delay(300);

  pinMode(RELAY_PIN, OUTPUT);   digitalWrite(RELAY_PIN, HIGH);
  pinMode(BUZZER_PIN, OUTPUT);  digitalWrite(BUZZER_PIN, LOW);
  pinMode(LED_PIN, OUTPUT);     digitalWrite(LED_PIN, LOW);

  SPI.begin();
  rfid.PCD_Init();
  rfInit();

  Serial.println("\n[NITRO] Start FINAL v17.0");

#if USE_SIM7600
  SerialAT.begin(115200, SERIAL_8N1, MODEM_RX, MODEM_TX);
  delay(3000);
  pinMode(MODEM_PWRKEY, OUTPUT);
  digitalWrite(MODEM_PWRKEY, HIGH); delay(1000);
  digitalWrite(MODEM_PWRKEY, LOW);  delay(5000);

  Serial.println("[NITRO] Init modem SIM7600...");
  modem.init();

  Serial.println("[NITRO] Menunggu jaringan 4G...");
  if (modem.waitForNetwork(60000)) {
    Serial.print("[NITRO] APN: "); Serial.println(apn);
    if (modem.gprsConnect(apn, gprsUser, gprsPass)) {
      use4G = true;
      netOnline = true;
      Serial.println("[NITRO] 4G LTE online ✅");
    } else {
      Serial.println("[NITRO] Gagal GPRS/4G — fallback WiFi");
    }
  } else {
    Serial.println("[NITRO] Gagal jaringan 4G — fallback WiFi");
  }
#endif

  if (!use4G) {
    WiFi.mode(WIFI_STA);
    WiFi.begin(WIFI_SSID, WIFI_PASS);
    Serial.print("[NITRO] WiFi connecting");
    for (int i = 0; i < 30 && WiFi.status() != WL_CONNECTED; i++) {
      delay(400);
      Serial.print(".");
    }
    Serial.println();
    if (WiFi.status() == WL_CONNECTED) {
      netOnline = true;
      Serial.print("[NITRO] WiFi OK: "); Serial.println(WiFi.localIP());
    } else {
      Serial.println("[NITRO] WiFi FAILED — offline mode");
    }
  }

  // beep siap
  tone(BUZZER_PIN, 1200, 150);
}

// ============================================================
// LOOP
// ============================================================
void loop() {
  // 1) NFC
  if (rfid.PICC_IsNewCardPresent() && rfid.PICC_ReadCardSerial()) {
    String uid = "";
    for (byte i = 0; i < rfid.uid.size; i++) {
      if (rfid.uid.uidByte[i] < 0x10) uid += "0";
      uid += String(rfid.uid.uidByte[i], HEX);
    }
    uid.toUpperCase();
    Serial.print("[NFC] UID: "); Serial.println(uid);

    bool granted = verifyCard(uid);
    if (granted) triggerRelay("NFC:" + uid);
    else deniedFeedback();

    rfid.PICC_HaltA();
    rfid.PCD_StopCrypto1();
  }

  // 2) RF nyata
  RfFrame rf;
  if (rfAvailable(rf)) {
    Serial.printf("[RF] code=0x%X bits=%d proto=%s freq=%d RSSI=%d LQI=%d CRC=%s\n",
                  rf.code, rf.bits, rf.protocol, rf.freq, rf.rssi, rf.lqi, rf.crc.c_str());

    bool granted = verifyRf(
      rf.freq, rf.code, rf.bits, rf.protocol,
      rf.pulses, rf.pulseCount,
      rf.rssi, rf.lqi, rf.crc, rf.rawHex,
      rf.marcState, rf.partNumber, rf.version
    );

    if (granted) {
      triggerRelay("RF:" + String(rf.hex));
      // kirim ackId hanya jika ada di response (diambil di verifyRf)
    } else {
      deniedFeedback();
    }
  }

  // 3) Polling remote command dari HP
  if (millis() - lastPoll > POLL_INTERVAL) {
    lastPoll = millis();
    checkRemoteCommand();
  }

  // 4) Heartbeat
  if (millis() - lastHeartbeat > HEARTBEAT_INTERVAL) {
    lastHeartbeat = millis();
    sendHeartbeat();
  }

  // 5) Auto-off relay
  if (relayActive && millis() >= relayOffAt) {
    digitalWrite(RELAY_PIN, HIGH);
    digitalWrite(LED_PIN, LOW);
    relayActive = false;
    doorOpen = false;
    Serial.println("[NITRO] Relay OFF");
  }

  // 6) Auto-reconnect jaringan
  if (!netOnline) reconnectNetwork();

  delay(15);
}

// ============================================================
// RELAY FISIK
// ============================================================
void triggerRelay(String src) {
  digitalWrite(RELAY_PIN, LOW);
  digitalWrite(LED_PIN, HIGH);
  tone(BUZZER_PIN, 1500, 200);
  relayActive = true;
  doorOpen = true;
  relayOffAt = millis() + RELAY_ACTIVE_MS;
  Serial.println("[NITRO] RELAY ON — " + src);
}

void deniedFeedback() {
  Serial.println("[NITRO] AKSES DITOLAK ❌");
  tone(BUZZER_PIN, 400, 200); delay(150);
  tone(BUZZER_PIN, 400, 200); delay(150);
}

// ============================================================
// VERIFY NFC → /api/verify + /api/device + relay_ack
// ============================================================
bool verifyCard(String uid) {
  bool granted = false;
  String ackId = "";

  String payload = "{\"uid\":\"" + uid + "\",\"source\":\"esp32_4g\",\"device\":\"" + String(DEVICE_NAME) + "\"}";
  String resp = httpPOST("/api/verify", payload);

  int idx = resp.indexOf("\r\n\r\n");
  if (idx != -1) {
    StaticJsonDocument<512> doc;
    if (!deserializeJson(doc, resp.substring(idx + 4))) {
      granted = doc["granted"] | false;
      Serial.printf("[VERIFY] granted=%d msg=%s\n", granted, (const char*)(doc["message"] | ""));
      if (granted) {
        const char* a = doc["ackId"];
        if (a) ackId = String(a);
      }
    }
  }

  // Sinkron ke /api/device
  String devPayload = "{\"uid\":\"" + uid + "\",\"device\":\"" + String(DEVICE_NAME) + "\",\"source\":\"esp32_4g\",\"network\":\"4g_lte\"}";
  httpPOST("/api/device", devPayload);

  // Jika granted, kirim relay_ack (bridge)
  if (granted && ackId.length()) {
    String ack = "{\"action\":\"relay_ack\",\"ackId\":\"" + ackId + "\",\"device\":\"" + String(DEVICE_NAME) + "\",\"ok\":true,\"note\":\"NFC GPIO26 open 1.5s\"}";
    httpPOST("/api/rf-ack", ack);
  }

  return granted;
}

// ============================================================
// VERIFY RF → /api/rf (telemetry lengkap) + /api/device + relay_ack
// ============================================================
bool verifyRf(uint16_t freq, uint32_t code, uint8_t bits, const char* protocol,
              volatile uint32_t* pulses, uint16_t count,
              int rssi, int lqi, String crc, String rawHex,
              String marcState, String partNumber, String version) {
  bool granted = false;
  String ackId = "";

  char codeStr[16];
  snprintf(codeStr, sizeof(codeStr), "0x%X", code);

  // pulses JSON (maks 32)
  String pulsesJson = "[";
  for (uint16_t i = 0; i < count && i < 32; i++) {
    if (i) pulsesJson += ",";
    pulsesJson += String(pulses[i]);
  }
  pulsesJson += "]";

  // Payload LENGKAP dengan telemetry ASLI
  String payload = "{";
  payload += "\"freq\":" + String(freq);
  payload += ",\"code\":\"" + String(codeStr) + "\"";
  payload += ",\"bits\":" + String(bits);
  payload += ",\"protocol\":\"" + String(protocol) + "\"";
  payload += ",\"pulses\":" + pulsesJson;
  payload += ",\"device\":\"" + String(DEVICE_NAME) + "\"";
  payload += ",\"source\":\"esp32_rf\"";
  payload += ",\"rssi\":" + String(rssi);
  payload += ",\"lqi\":" + String(lqi);
  payload += ",\"crc\":\"" + crc + "\"";
  payload += ",\"crcValid\":true";
  payload += ",\"raw\":\"" + rawHex + "\"";
  payload += ",\"marcState\":\"" + marcState + "\"";
  payload += ",\"partNumber\":\"" + partNumber + "\"";
  payload += ",\"version\":\"" + version + "\"";
  payload += "}";

  String resp = httpPOST("/api/rf", payload);

  int idx = resp.indexOf("\r\n\r\n");
  if (idx != -1) {
    StaticJsonDocument<1024> doc;
    if (!deserializeJson(doc, resp.substring(idx + 4))) {
      granted = doc["granted"] | doc["relayTrigger"] | false;
      Serial.printf("[RF] granted=%d msg=%s\n", granted, (const char*)(doc["message"] | ""));
      if (granted) {
        const char* a = doc["ackId"];
        if (a) ackId = String(a);
      }
    }
  }

  // Sinkron ke /api/device
  String devPayload = "{";
  devPayload += "\"freq\":" + String(freq);
  devPayload += ",\"code\":\"" + String(codeStr) + "\"";
  devPayload += ",\"bits\":" + String(bits);
  devPayload += ",\"protocol\":\"" + String(protocol) + "\"";
  devPayload += ",\"device\":\"" + String(DEVICE_NAME) + "\"";
  devPayload += ",\"source\":\"esp32_rf\",\"network\":\"4g_lte\"";
  devPayload += "}";
  httpPOST("/api/device", devPayload);

  // Jika granted, kirim relay_ack
  if (granted && ackId.length()) {
    String ack = "{\"action\":\"relay_ack\",\"ackId\":\"" + ackId + "\",\"device\":\"" + String(DEVICE_NAME) + "\",\"ok\":true,\"note\":\"RF GPIO26 open 1.5s\"}";
    httpPOST("/api/rf-ack", ack);
  }

  return granted;
}

// ============================================================
// POLLING REMOTE COMMAND
// ============================================================
void checkRemoteCommand() {
  String resp = httpGET("/api/device");
  int idx = resp.indexOf("\r\n\r\n");
  if (idx == -1) return;

  StaticJsonDocument<1024> doc;
  if (deserializeJson(doc, resp.substring(idx + 4))) return;

  if ((doc["lastAction"] == "remote_open" || doc["pendingOpen"] == true) && !relayActive) {
    Serial.println("[NITRO] Remote open diterima dari HP");
    triggerRelay("HP_REMOTE");
  }
}

// ============================================================
// HEARTBEAT
// ============================================================
void sendHeartbeat() {
  String payload = "{\"action\":\"status\",\"device\":\"" + String(DEVICE_NAME) + "\",\"network\":\"4g_lte\"}";
  httpPOST("/api/device", payload);
}

// ============================================================
// HTTP helpers (4G / WiFi)
// ============================================================
String httpPOST(String path, String body) {
#if USE_SIM7600
  if (use4G) {
    if (!gsmClient.connect(SERVER_HOST, SERVER_PORT)) return "{\"ok\":false,\"error\":\"4g_connect\"}";
    gsmClient.println(String("POST ") + path + " HTTP/1.1");
    gsmClient.println("Host: " + String(SERVER_HOST));
    gsmClient.println("Content-Type: application/json");
    gsmClient.println("Content-Length: " + String(body.length()));
    gsmClient.println("Connection: close");
    gsmClient.println();
    gsmClient.println(body);

    String resp = "";
    unsigned long t = millis();
    while (gsmClient.connected() && millis() - t < HTTP_TIMEOUT) {
      while (gsmClient.available()) { resp += (char)gsmClient.read(); t = millis(); }
    }
    gsmClient.stop();
    return resp;
  }
#endif
  if (WiFi.status() == WL_CONNECTED) {
    WiFiClient cli;
    if (!cli.connect(SERVER_HOST, SERVER_PORT)) return "{\"ok\":false,\"error\":\"wifi_connect\"}";
    cli.println(String("POST ") + path + " HTTP/1.1");
    cli.println("Host: " + String(SERVER_HOST));
    cli.println("Content-Type: application/json");
    cli.println("Content-Length: " + String(body.length()));
    cli.println("Connection: close");
    cli.println();
    cli.println(body);

    String resp = "";
    unsigned long t = millis();
    while (cli.connected() && millis() - t < HTTP_TIMEOUT) {
      while (cli.available()) { resp += (char)cli.read(); t = millis(); }
    }
    cli.stop();
    return resp;
  }
  return "{\"ok\":false,\"error\":\"offline\"}";
}

String httpGET(String path) {
#if USE_SIM7600
  if (use4G) {
    if (!gsmClient.connect(SERVER_HOST, SERVER_PORT)) return "";
    gsmClient.println(String("GET ") + path + " HTTP/1.1");
    gsmClient.println("Host: " + String(SERVER_HOST));
    gsmClient.println("Connection: close");
    gsmClient.println();
    String resp = "";
    unsigned long t = millis();
    while (gsmClient.connected() && millis() - t < HTTP_TIMEOUT) {
      while (gsmClient.available()) { resp += (char)gsmClient.read(); t = millis(); }
    }
    gsmClient.stop();
    return resp;
  }
#endif
  if (WiFi.status() == WL_CONNECTED) {
    WiFiClient cli;
    if (!cli.connect(SERVER_HOST, SERVER_PORT)) return "";
    cli.println(String("GET ") + path + " HTTP/1.1");
    cli.println("Host: " + String(SERVER_HOST));
    cli.println("Connection: close");
    cli.println();
    String resp = "";
    unsigned long t = millis();
    while (cli.connected() && millis() - t < HTTP_TIMEOUT) {
      while (cli.available()) { resp += (char)cli.read(); t = millis(); }
    }
    cli.stop();
    return resp;
  }
  return "";
}

// ============================================================
// AUTO RECONNECT
// ============================================================
void reconnectNetwork() {
  static unsigned long lastTry = 0;
  if (millis() - lastTry < 10000) return;
  lastTry = millis();

#if USE_SIM7600
  if (!use4G && modem.isGprsConnected()) {
    use4G = true; netOnline = true;
    Serial.println("[NITRO] 4G reconnect OK");
    return;
  }
#endif
  if (WiFi.status() != WL_CONNECTED) {
    WiFi.reconnect();
    delay(1500);
    if (WiFi.status() == WL_CONNECTED) {
      netOnline = true;
      Serial.print("[NITRO] WiFi reconnect OK: ");
      Serial.println(WiFi.localIP());
    }
  } else {
    netOnline = true;
  }
}
