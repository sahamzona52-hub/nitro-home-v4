/*
  NITRO HOME ACCESS v4 — ESP32 + RC522 + SIM7600 4G LTE
  - Tidak pakai WiFi, pakai kartu SIM (paket data)
  - Scan kartu apa pun → verifikasi ke Vercel
  - Kartu asing otomatis tercatat terpisah
*/

#include <SPI.h>
#include <MFRC522.h>
#include <ArduinoJson.h>
#define TINY_GSM_MODEM_SIM7600
#include <TinyGsmClient.h>

// ===== KONFIGURASI =====
const char apn[]  = "internet";        // APN operator (Telkomsel: internet, Indosat: indosat, XL: xl)
const char gprsUser[] = "";
const char gprsPass[] = "";

const char* SERVER_HOST = "nitro-home-v4.vercel.app"; // tanpa https://
const int   SERVER_PORT = 443;
const char* DEVICE_NAME = "nitro-esp32-4g";

// ===== PIN =====
#define SS_PIN    5
#define RST_PIN   22
#define RELAY_PIN 26
#define BUZZER_PIN 27
#define LED_PIN   2

// SIM7600 Serial (gunakan Serial2)
#define MODEM_RX 16
#define MODEM_TX 17
#define MODEM_PWRKEY 4

#define DOOR_OPEN_MS 5000
#define POLL_INTERVAL 5000
#define HEARTBEAT_INTERVAL 20000

MFRC522 rfid(SS_PIN, RST_PIN);
HardwareSerial SerialAT(2);
TinyGsm modem(SerialAT);
TinyGsmClient client(modem);

unsigned long lastPoll = 0;
unsigned long lastHeartbeat = 0;
bool doorOpen = false;

void setup() {
  Serial.begin(115200);
  pinMode(RELAY_PIN, OUTPUT);
  digitalWrite(RELAY_PIN, HIGH);
  pinMode(BUZZER_PIN, OUTPUT);
  pinMode(LED_PIN, OUTPUT);

  SPI.begin();
  rfid.PCD_Init();

  Serial.println("\n[NITRO] Start 4G LTE...");
  SerialAT.begin(115200, SERIAL_8N1, MODEM_RX, MODEM_TX);
  delay(3000);

  // Nyalakan modul SIM7600
  pinMode(MODEM_PWRKEY, OUTPUT);
  digitalWrite(MODEM_PWRKEY, HIGH);
  delay(1000);
  digitalWrite(MODEM_PWRKEY, LOW);
  delay(5000);

  Serial.println("[NITRO] Init modem...");
  modem.init();

  Serial.println("[NITRO] Menunggu jaringan...");
  if (!modem.waitForNetwork(60000)) {
    Serial.println("[NITRO] Gagal dapat jaringan!");
  }

  Serial.print("[NITRO] APN: ");
  Serial.println(apn);
  if (!modem.gprsConnect(apn, gprsUser, gprsPass)) {
    Serial.println("[NITRO] Gagal konek GPRS/4G!");
  } else {
    Serial.println("[NITRO] 4G LTE Terhubung!");
  }
}

void loop() {
  if (rfid.PICC_IsNewCardPresent() && rfid.PICC_ReadCardSerial()) {
    String uid = "";
    for (byte i = 0; i < rfid.uid.size; i++) {
      if (rfid.uid.uidByte[i] < 0x10) uid += "0";
      uid += String(rfid.uid.uidByte[i], HEX);
    }
    uid.toUpperCase();
    Serial.println("[NITRO] UID: " + uid);

    bool granted = verifyCard(uid);
    if (granted) openDoor();
    else deniedFeedback();

    rfid.PICC_HaltA();
    rfid.PCD_StopCrypto1();
  }

  if (millis() - lastPoll > POLL_INTERVAL) {
    lastPoll = millis();
    checkRemoteCommand();
  }

  if (millis() - lastHeartbeat > HEARTBEAT_INTERVAL) {
    lastHeartbeat = millis();
    sendHeartbeat();
  }

  if (doorOpen && millis() - lastPoll > DOOR_OPEN_MS) {
    closeDoor();
  }
}

bool verifyCard(String uid) {
  if (!client.connect(SERVER_HOST, SERVER_PORT)) {
    Serial.println("[NITRO] Gagal konek server");
    return false;
  }
  String payload = "{\"uid\":\"" + uid + "\",\"device\":\"" + String(DEVICE_NAME) + "\",\"source\":\"esp32_4g\",\"network\":\"4g_lte\"}";
  client.println("POST /api/device HTTP/1.1");
  client.println("Host: " + String(SERVER_HOST));
  client.println("Content-Type: application/json");
  client.println("Content-Length: " + String(payload.length()));
  client.println("Connection: close");
  client.println();
  client.println(payload);

  String response = "";
  unsigned long timeout = millis();
  while (client.connected() && millis() - timeout < 5000) {
    while (client.available()) {
      response += (char)client.read();
      timeout = millis();
    }
  }
  client.stop();

  int bodyStart = response.indexOf("\r\n\r\n");
  if (bodyStart == -1) return false;
  String body = response.substring(bodyStart + 4);

  StaticJsonDocument<256> doc;
  if (deserializeJson(doc, body)) return false;
  return doc["granted"] | false;
}

void checkRemoteCommand() {
  if (!client.connect(SERVER_HOST, SERVER_PORT)) return;
  client.println("GET /api/device HTTP/1.1");
  client.println("Host: " + String(SERVER_HOST));
  client.println("Connection: close");
  client.println();

  String response = "";
  unsigned long timeout = millis();
  while (client.connected() && millis() - timeout < 5000) {
    while (client.available()) {
      response += (char)client.read();
      timeout = millis();
    }
  }
  client.stop();

  int bodyStart = response.indexOf("\r\n\r\n");
  if (bodyStart == -1) return;
  String body = response.substring(bodyStart + 4);

  StaticJsonDocument<512> doc;
  if (deserializeJson(doc, body)) return;
  if (doc["lastAction"] == "remote_open" && !doorOpen) {
    Serial.println("[NITRO] Remote open diterima!");
    openDoor();
  }
}

void sendHeartbeat() {
  if (!client.connect(SERVER_HOST, SERVER_PORT)) return;
  String payload = "{\"action\":\"status\",\"device\":\"" + String(DEVICE_NAME) + "\",\"network\":\"4g_lte\"}";
  client.println("POST /api/device HTTP/1.1");
  client.println("Host: " + String(SERVER_HOST));
  client.println("Content-Type: application/json");
  client.println("Content-Length: " + String(payload.length()));
  client.println("Connection: close");
  client.println();
  client.println(payload);
  client.stop();
  Serial.println("[NITRO] Heartbeat sent");
}

void openDoor() {
  Serial.println("[NITRO] Pintu DIBUKA ✅");
  digitalWrite(RELAY_PIN, LOW);
  digitalWrite(LED_PIN, HIGH);
  tone(BUZZER_PIN, 1500, 200);
  doorOpen = true;
  lastPoll = millis();
}

void closeDoor() {
  Serial.println("[NITRO] Pintu DITUTUP");
  digitalWrite(RELAY_PIN, HIGH);
  digitalWrite(LED_PIN, LOW);
  doorOpen = false;
}

void deniedFeedback() {
  Serial.println("[NITRO] Akses DITOLAK ❌");
  tone(BUZZER_PIN, 400, 200);
  delay(200);
  tone(BUZZER_PIN, 400, 200);
  delay(200);
}