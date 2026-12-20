#include <SPI.h>
#include <MFRC522.h>
#include <ArduinoJson.h>
#define TINY_GSM_MODEM_SIM7600
#include <TinyGsmClient.h>
#include "rf_receiver.h"

const char apn[] = "internet";
const char* SERVER_HOST = "nitro-home-v4.vercel.app"; // ganti domain Anda
const int SERVER_PORT = 443;
const char* DEVICE_NAME = "nitro-esp32-4g";

#define SS_PIN 5
#define RST_PIN 22
#define RELAY_PIN 26
#define BUZZER_PIN 27
#define LED_PIN 2
#define MODEM_RX 16
#define MODEM_TX 17
#define MODEM_PWRKEY 4

#define RELAY_ACTIVE_MS 1500   // relay nyala 1.5 detik saat motor/mobil starter
#define POLL_INTERVAL 1500
#define HEARTBEAT_INTERVAL 12000

MFRC522 rfid(SS_PIN, RST_PIN);
HardwareSerial SerialAT(2);
TinyGsm modem(SerialAT);
TinyGsmClient client(modem);

unsigned long lastPoll = 0, lastHeartbeat = 0;
unsigned long relayOffAt = 0;
bool relayActive = false;

void setup() {
  Serial.begin(115200);
  pinMode(RELAY_PIN, OUTPUT); digitalWrite(RELAY_PIN, HIGH);
  pinMode(BUZZER_PIN, OUTPUT); pinMode(LED_PIN, OUTPUT);
  SPI.begin(); rfid.PCD_Init(); rfInit();

  SerialAT.begin(115200, SERIAL_8N1, MODEM_RX, MODEM_TX);
  delay(3000);
  pinMode(MODEM_PWRKEY, OUTPUT);
  digitalWrite(MODEM_PWRKEY, HIGH); delay(1000); digitalWrite(MODEM_PWRKEY, LOW); delay(5000);
  modem.init();
  modem.waitForNetwork(60000);
  modem.gprsConnect(apn, "", "");
  Serial.println("[NITRO] 4G LTE online — RF & NFC siap");
}

void loop() {
  // NFC
  if (rfid.PICC_IsNewCardPresent() && rfid.PICC_ReadCardSerial()) {
    String uid = "";
    for (byte i = 0; i < rfid.uid.size; i++) {
      if (rfid.uid.uidByte[i] < 0x10) uid += "0";
      uid += String(rfid.uid.uidByte[i], HEX);
    }
    uid.toUpperCase();
    if (verifyCard(uid)) triggerRelay(); else deniedFeedback();
    rfid.PICC_HaltA(); rfid.PCD_StopCrypto1();
  }

  // RF: SEKALI KLIK → LANGSUNG KIRIM & RELAY AKTIF
  RfFrame rf;
  if (rfAvailable(rf)) {
    bool granted = verifyRf(rf.freq, rf.code, rf.bits, rf.protocol, rf.pulseWidths, rf.pulseCount);
    if (granted) triggerRelay(); else deniedFeedback();
  }

  // Remote open dari HP
  if (millis() - lastPoll > POLL_INTERVAL) { lastPoll = millis(); checkRemoteCommand(); }
  if (millis() - lastHeartbeat > HEARTBEAT_INTERVAL) { lastHeartbeat = millis(); sendHeartbeat(); }

  // Auto off relay
  if (relayActive && millis() >= relayOffAt) {
    digitalWrite(RELAY_PIN, HIGH); digitalWrite(LED_PIN, LOW);
    relayActive = false;
  }
}

void triggerRelay() {
  digitalWrite(RELAY_PIN, LOW); // aktifkan relay (kontak starter motor/mobil nyambung)
  digitalWrite(LED_PIN, HIGH);
  tone(BUZZER_PIN, 1500, 200);
  relayActive = true;
  relayOffAt = millis() + RELAY_ACTIVE_MS;
}

bool verifyCard(String uid) {
  if (!client.connect(SERVER_HOST, SERVER_PORT)) return false;
  String payload = "{\"uid\":\"" + uid + "\",\"device\":\"" + String(DEVICE_NAME) + "\",\"source\":\"esp32_4g\"}";
  client.println("POST /api/device HTTP/1.1");
  client.println("Host: " + String(SERVER_HOST));
  client.println("Content-Type: application/json");
  client.println("Content-Length: " + String(payload.length()));
  client.println("Connection: close"); client.println(); client.println(payload);
  String resp = ""; unsigned long t = millis();
  while (client.connected() && millis() - t < 4000) while (client.available()) { resp += (char)client.read(); t = millis(); }
  client.stop();
  int idx = resp.indexOf("\r\n\r\n"); if (idx == -1) return false;
  StaticJsonDocument<256> doc;
  if (deserializeJson(doc, resp.substring(idx + 4))) return false;
  return doc["granted"] | false;
}

bool verifyRf(uint16_t freq, uint32_t code, uint8_t bits, const char* protocol, volatile uint32_t* pulses, uint16_t count) {
  if (!client.connect(SERVER_HOST, SERVER_PORT)) return false;
  char codeStr[16]; snprintf(codeStr, sizeof(codeStr), "0x%X", code);
  String pulsesJson = "[";
  for (uint16_t i = 0; i < count && i < 32; i++) { if (i) pulsesJson += ","; pulsesJson += String(pulses[i]); }
  pulsesJson += "]";
  String payload = String("{\"freq\":") + freq +
                   ",\"code\":\"" + codeStr + "\"" +
                   ",\"bits\":" + bits +
                   ",\"protocol\":\"" + String(protocol) + "\"" +
                   ",\"pulses\":" + pulsesJson +
                   ",\"device\":\"" + DEVICE_NAME + "\"" +
                   ",\"source\":\"esp32_rf\"}";
  client.println("POST /api/rf HTTP/1.1");
  client.println("Host: " + String(SERVER_HOST));
  client.println("Content-Type: application/json");
  client.println("Content-Length: " + String(payload.length()));
  client.println("Connection: close"); client.println(); client.println(payload);
  String resp = ""; unsigned long t = millis();
  while (client.connected() && millis() - t < 4000) while (client.available()) { resp += (char)client.read(); t = millis(); }
  client.stop();
  int idx = resp.indexOf("\r\n\r\n"); if (idx == -1) return false;
  StaticJsonDocument<512> doc;
  if (deserializeJson(doc, resp.substring(idx + 4))) return false;
  return doc["relayTrigger"] | doc["granted"] | false;
}

void checkRemoteCommand() {
  if (!client.connect(SERVER_HOST, SERVER_PORT)) return;
  client.println("GET /api/device HTTP/1.1");
  client.println("Host: " + String(SERVER_HOST));
  client.println("Connection: close"); client.println();
  String resp = ""; unsigned long t = millis();
  while (client.connected() && millis() - t < 4000) while (client.available()) { resp += (char)client.read(); t = millis(); }
  client.stop();
  int idx = resp.indexOf("\r\n\r\n"); if (idx == -1) return;
  StaticJsonDocument<1024> doc;
  if (deserializeJson(doc, resp.substring(idx + 4))) return;
  if (doc["lastAction"] == "remote_open" && !relayActive) triggerRelay();
}

void sendHeartbeat() {
  if (!client.connect(SERVER_HOST, SERVER_PORT)) return;
  String payload = "{\"action\":\"status\",\"device\":\"" + String(DEVICE_NAME) + "\",\"network\":\"4g_lte\"}";
  client.println("POST /api/device HTTP/1.1");
  client.println("Host: " + String(SERVER_HOST));
  client.println("Content-Type: application/json");
  client.println("Content-Length: " + String(payload.length()));
  client.println("Connection: close"); client.println(); client.println(payload);
  client.stop();
}

void deniedFeedback() {
  tone(BUZZER_PIN, 400, 200); delay(200); tone(BUZZER_PIN, 400, 200); delay(200);
}
