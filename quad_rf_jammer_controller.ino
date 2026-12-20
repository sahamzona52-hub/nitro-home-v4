#include "RF24.h"
#include <SPI.h>
#include <WiFi.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>

// ===================== KONFIGURASI =====================
const char* WIFI_SSID = "Mirza";
const char* WIFI_PASS = "kostmz7890";

const char* MQTT_HOST = "broker.hivemq.com";
const int   MQTT_PORT = 1883;
const char* TOPIC_CMD  = "nitro/jammer/cmd";
const char* TOPIC_STAT = "nitro/jammer/status";
const char* CLIENT_ID  = "nitro-esp32-jammer";

const unsigned long STATUS_INTERVAL     = 1000;
const unsigned long WIFI_RETRY_INTERVAL = 5000;
const unsigned long MQTT_RETRY_INTERVAL = 3000;
const uint32_t      MIN_FREE_HEAP       = 8000;

// ===================== PIN MAPPING =====================
struct RadioPins { uint8_t ce; uint8_t csn; };
RadioPins PINS_HSPI[2] = { {26, 15}, {27, 25} };
RadioPins PINS_VSPI[2] = { {4, 2},   {16, 17} };

// ===================== CHANNEL TABLES =====================
const byte bluetooth_even_channels[] = {
    2,4,6,8,10,12,14,16,18,20,22,24,26,28,30,32,34,36,38,40,
    42,44,46,48,50,52,54,56,58,60,62,64,66,68,70,72,74,76,78,80
};
const byte bluetooth_odd_channels[] = {
    1,3,5,7,9,11,13,15,17,19,21,23,25,27,29,31,33,35,37,39,
    41,43,45,47,49,51,53,55,57,59,61,63,65,67,69,71,73,75,77,79
};
const byte wifi_channels[] = {
    6,7,8,9,10,11,12,13,14,15,16,17,18,22,24,26,28,
    30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,
    46,48,50,52,55,56,57,58,59,60,61,62,63,64,65,66,67,68
};
const byte ble_channels[]   = {1,2,3,25,26,27,79,80,81};
const byte usb_channels[]   = {40,50,60};
const byte video_channels[] = {70,75,80};
const byte rc_channels[]    = {1,3,5,7};
const byte dual_channels[]  = {
    2,4,6,8,10,12,14,16,18,20,22,24,26,28,30,32,34,36,38,40,
    42,44,46,48,50,52,54,56,58,60,62,64,66,68,70,72,74,76,78,80,
    1,3,5,7,9,11,13,15,17,19,21,23,25,27,29,31,33,35,37,39,
    41,43,45,47,49,51,53,55,57,59,61,63,65,67,69,71,73,75,77,79
};
const byte full_channels[]  = {
    1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,
    22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,
    43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,
    64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,
    85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100
};

const int num_bluetooth_even = sizeof(bluetooth_even_channels)/sizeof(bluetooth_even_channels[0]);
const int num_bluetooth_odd  = sizeof(bluetooth_odd_channels)/sizeof(bluetooth_odd_channels[0]);
const int num_wifi           = sizeof(wifi_channels)/sizeof(wifi_channels[0]);
const int num_ble            = sizeof(ble_channels)/sizeof(ble_channels[0]);
const int num_usb            = sizeof(usb_channels)/sizeof(usb_channels[0]);
const int num_video          = sizeof(video_channels)/sizeof(video_channels[0]);
const int num_rc             = sizeof(rc_channels)/sizeof(rc_channels[0]);
const int num_dual           = sizeof(dual_channels)/sizeof(dual_channels[0]);
const int num_full           = sizeof(full_channels)/sizeof(full_channels[0]);

// ===================== OBJEK GLOBAL =====================
SPIClass hspi(HSPI);
SPIClass vspi(VSPI);
bool spiStarted = false;

RF24 radio_hspi1(PINS_HSPI[0].ce, PINS_HSPI[0].csn);
RF24 radio_hspi2(PINS_HSPI[1].ce, PINS_HSPI[1].csn);
RF24 radio_vspi1(PINS_VSPI[0].ce, PINS_VSPI[0].csn);
RF24 radio_vspi2(PINS_VSPI[1].ce, PINS_VSPI[1].csn);

RF24* radios[4]   = { &radio_hspi1, &radio_hspi2, &radio_vspi1, &radio_vspi2 };
bool  radioOK[4]  = { false, false, false, false };

WiFiClient net;
PubSubClient mqtt(net);

// ===================== STATE =====================
byte ch[4] = {45, 45, 45, 45};
char mode = 'r';
bool jammersActive = false;
bool radiosInitialized = false;
uint32_t hopCounter = 0;
uint32_t txErrors = 0;
unsigned long bootMillis = 0;
unsigned long lastWifiAttempt = 0;
unsigned long lastMqttAttempt = 0;
unsigned long lastStatus = 0;
unsigned long lastHop = 0;
unsigned long hopIntervalUs = 200;

// ===================== FORWARD DECL =====================
void publishStatus();
void printModeHelp();
void printModeName(char m);

// ===================== SETUP =====================
void setup() {
  Serial.begin(115200);
  delay(300);
  randomSeed(esp_random());
  bootMillis = millis();
  printWelcomeMessage();

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  Serial.print("[WiFi] connecting");

  unsigned long t0 = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < 12000) {
    delay(300);
    Serial.print(".");
  }
  Serial.println();
  if (WiFi.status() == WL_CONNECTED) {
    Serial.print("[WiFi] IP: "); Serial.println(WiFi.localIP());
  } else {
    Serial.println("[WiFi] gagal, retry otomatis");
  }

  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setCallback(mqttCallback);
  mqtt.setKeepAlive(60);
  mqtt.setBufferSize(512);
  mqttConnect();
}

// ===================== LOOP =====================
void loop() {
  handleWiFi();
  handleMQTT();
  handleSerial();          // fallback command via Serial

  // Heap guard
  if (ESP.getFreeHeap() < MIN_FREE_HEAP) {
    Serial.println("[SYS] heap low, restarting...");
    delay(100);
    ESP.restart();
  }

  // Status berkala
  if (millis() - lastStatus >= STATUS_INTERVAL) {
    lastStatus = millis();
    publishStatus();
  }

  if (jammersActive) runCurrentMode();
}

// ===================== WIFI =====================
void handleWiFi() {
  if (WiFi.status() == WL_CONNECTED) return;
  if (millis() - lastWifiAttempt < WIFI_RETRY_INTERVAL) return;
  lastWifiAttempt = millis();
  Serial.println("[WiFi] reconnect...");
  WiFi.disconnect();
  WiFi.begin(WIFI_SSID, WIFI_PASS);
}

// ===================== MQTT =====================
void handleMQTT() {
  if (WiFi.status() != WL_CONNECTED) return;
  if (mqtt.connected()) { mqtt.loop(); return; }
  if (millis() - lastMqttAttempt < MQTT_RETRY_INTERVAL) return;
  lastMqttAttempt = millis();
  mqttConnect();
}

void mqttConnect() {
  Serial.print("[MQTT] connect... ");
  bool ok = mqtt.connect(CLIENT_ID, nullptr, nullptr,
                         TOPIC_STAT, 1, true,
                         "{\"online\":false}");
  if (ok) {
    Serial.println("OK");
    mqtt.subscribe(TOPIC_CMD);
    mqtt.publish(TOPIC_STAT, "{\"online\":true}", true);
    publishStatus();
  } else {
    Serial.print("fail rc="); Serial.println(mqtt.state());
  }
}

void mqttCallback(char* topic, byte* payload, unsigned int len) {
  String msg;
  msg.reserve(len + 1);
  for (unsigned int i = 0; i < len; i++) msg += (char)payload[i];
  msg.trim();
  Serial.print("[MQTT CMD] "); Serial.println(msg);
  processCommand(msg);
}

// ===================== SERIAL FALLBACK =====================
void handleSerial() {
  static String buf;
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n' || c == '\r') {
      buf.trim();
      if (buf.length()) {
        Serial.print("[SER CMD] "); Serial.println(buf);
        processCommand(buf);
      }
      buf = "";
    } else if (buf.length() < 128) {
      buf += c;
    }
  }
}

// ===================== COMMAND =====================
void processCommand(String input) {
  input.trim();
  if (!input.length()) return;

  // JSON support
  if (input.startsWith("{")) {
    StaticJsonDocument<384> doc;
    DeserializationError err = deserializeJson(doc, input);
    if (err) { Serial.println("[CMD] JSON invalid"); return; }
    if (doc.containsKey("cmd"))  input = doc["cmd"].as<String>();
    if (doc.containsKey("mode")) {
      char m = doc["mode"].as<String>().charAt(0);
      if (isValidMode(m)) { mode = m; printModeName(mode); }
    }
    if (doc.containsKey("channel")) handleChannelSet(doc["channel"].as<String>());
    input.trim();
  }

  if (input.equalsIgnoreCase("start")) {
    if (!jammersActive) {
      if (!radiosInitialized) initializeJammers();

      // cek minimal 1 radio OK
      bool anyOK = false;
      for (int i = 0; i < 4; i++) if (radioOK[i]) anyOK = true;
      if (!anyOK) {
        Serial.println("[JAM] TIDAK ADA RADIO OK — start dibatalkan");
        return;
      }

      activateCarriers();
      jammersActive = true;
      Serial.println("[JAM] activated");
      publishStatus();
    }
    return;
  }

  if (input.equalsIgnoreCase("stop")) {
    if (jammersActive) {
      deactivateJammers();
      jammersActive = false;
      Serial.println("[JAM] deactivated");
      publishStatus();
    }
    return;
  }

  if (input.length() == 1 && isValidMode(input.charAt(0))) {
    mode = input.charAt(0);
    setHopIntervalForMode(mode);
    Serial.print("[MODE] "); printModeName(mode);
    return;
  }

  if (input.startsWith("ch:")) { handleChannelSet(input.substring(3)); return; }

  if (input.equalsIgnoreCase("help") || input == "?") { printModeHelp(); return; }
  if (input.equalsIgnoreCase("status")) { publishStatus(); return; }

  if (input.equalsIgnoreCase("ping")) {
    mqtt.publish(TOPIC_STAT, "{\"pong\":true}");
    Serial.println("[PONG]");
    return;
  }

  if (input.equalsIgnoreCase("reset")) {
    Serial.println("[SYS] restart...");
    delay(200);
    ESP.restart();
  }

  Serial.println("[CMD] unknown. 'help'.");
}

void handleChannelSet(String s) {
  s.trim();
  // format: <idx>:<val>  atau all:<val>
  int p = s.indexOf(':');
  if (p < 0) { Serial.println("[CH] format: idx:val atau all:val"); return; }
  String idxStr = s.substring(0, p);
  int val = s.substring(p + 1).toInt();
  if (val < 1 || val > 100) { Serial.println("[CH] val 1-100"); return; }

  mode = 'm';
  byte newCh[4] = {ch[0], ch[1], ch[2], ch[3]};

  if (idxStr.equalsIgnoreCase("all")) {
    for (int i = 0; i < 4; i++) newCh[i] = (byte)val;
    Serial.print("[CH] all -> "); Serial.println(val);
  } else {
    int idx = idxStr.toInt();
    if (idx < 0 || idx > 3) { Serial.println("[CH] idx 0-3 / all"); return; }
    newCh[idx] = (byte)val;
    Serial.print("[CH] r"); Serial.print(idx);
    Serial.print(" -> "); Serial.println(val);
  }
  updateChannels(newCh);
}

// ===================== INIT RADIO =====================
void initializeJammers() {
  if (radiosInitialized) return;

  if (!spiStarted) {
    hspi.begin(14, 12, 13, -1);
    vspi.begin(18, 19, 23, -1);
    spiStarted = true;
  }

  radioOK[0] = radio_hspi1.begin(&hspi);
  if (radioOK[0]) { Serial.println("[RF] HSPI1 OK"); configureRadio(radio_hspi1, ch[0]); }
  else            Serial.println("[RF] HSPI1 FAIL");

  radioOK[1] = radio_hspi2.begin(&hspi);
  if (radioOK[1]) { Serial.println("[RF] HSPI2 OK"); configureRadio(radio_hspi2, ch[1]); }
  else            Serial.println("[RF] HSPI2 FAIL");

  radioOK[2] = radio_vspi1.begin(&vspi);
  if (radioOK[2]) { Serial.println("[RF] VSPI1 OK"); configureRadio(radio_vspi1, ch[2]); }
  else            Serial.println("[RF] VSPI1 FAIL");

  radioOK[3] = radio_vspi2.begin(&vspi);
  if (radioOK[3]) { Serial.println("[RF] VSPI2 OK"); configureRadio(radio_vspi2, ch[3]); }
  else            Serial.println("[RF] VSPI2 FAIL");

  radiosInitialized = true;
}

// ===================== CARRIER =====================
void activateCarriers() {
  for (int i = 0; i < 4; i++) {
    if (!radioOK[i]) continue;
    radios[i]->powerUp();
    delay(2);
    radios[i]->startConstCarrier(RF24_PA_MAX, ch[i]);
  }
}

void deactivateJammers() {
  for (int i = 0; i < 4; i++) {
    if (!radioOK[i]) continue;
    radios[i]->stopConstCarrier();
    radios[i]->powerDown();
  }
  radiosInitialized = false;
  Serial.println("[JAM] radios powered down");
}

// ===================== HOP RATE =====================
void setHopIntervalForMode(char m) {
  switch (m) {
    case 's': hopIntervalUs = 50;   break; // sweep cepat
    case 't': hopIntervalUs = 30;   break; // turbo brutal
    case 'f': hopIntervalUs = 80;   break;
    case 'r': hopIntervalUs = 200;  break;
    case 'w': hopIntervalUs = 150;  break;
    case 'd': hopIntervalUs = 120;  break;
    case 'm': hopIntervalUs = 500;  break; // manual tidak perlu cepat
    default:  hopIntervalUs = 200;  break;
  }
}

// ===================== MODE HOPPING =====================
void runCurrentMode() {
  if (micros() - lastHop < hopIntervalUs) return;
  lastHop = micros();

  byte newCh[4] = {ch[0], ch[1], ch[2], ch[3]};

  switch (mode) {
    case 'r':
      newCh[0] = bluetooth_odd_channels [random(num_bluetooth_odd)];
      newCh[1] = bluetooth_even_channels[random(num_bluetooth_even)];
      newCh[2] = bluetooth_odd_channels [random(num_bluetooth_odd)];
      newCh[3] = bluetooth_even_channels[random(num_bluetooth_even)];
      break;
    case 'w':
      for (int i = 0; i < 4; i++) newCh[i] = wifi_channels[random(num_wifi)];
      break;
    case 'b':
      for (int i = 0; i < 4; i++) newCh[i] = ble_channels[random(num_ble)];
      break;
    case 'u':
      for (int i = 0; i < 4; i++) newCh[i] = usb_channels[random(num_usb)];
      break;
    case 'v':
      for (int i = 0; i < 4; i++) newCh[i] = video_channels[random(num_video)];
      break;
    case 'c':
      for (int i = 0; i < 4; i++) newCh[i] = rc_channels[random(num_rc)];
      break;
    case 'f':
      for (int i = 0; i < 4; i++) newCh[i] = full_channels[random(num_full)];
      break;
    case 'd':
      for (int i = 0; i < 4; i++) newCh[i] = dual_channels[random(num_dual)];
      break;
    case 's': {
      static byte sweepPos = 1;
      for (int i = 0; i < 4; i++) {
        newCh[i] = sweepPos;
        sweepPos = (sweepPos % 100) + 1;
      }
      break;
    }
    case 't': {
      // turbo: full random cepat, anti-duplikat
      for (int i = 0; i < 4; i++) {
        byte c;
        uint8_t guard = 0;
        do { c = (byte)(random(1, 101)); } while (c == newCh[i] && ++guard < 8);
        newCh[i] = c;
      }
      break;
    }
    case 'm':
    default:
      // manual: tidak berubah
      return;
  }

  // Anti-duplikat untuk mode f/d/s/t (efisiensi)
  if (mode == 'f' || mode == 'd' || mode == 's' || mode == 't') {
    for (int i = 0; i < 4; i++) {
      for (int j = i + 1; j < 4; j++) {
        if (newCh[i] == newCh[j] && newCh[j] < 100) newCh[j]++;
      }
    }
  }

  updateChannels(newCh);
  hopCounter++;
}

void updateChannels(byte newCh[4]) {
  for (int i = 0; i < 4; i++) {
    if (!radioOK[i]) continue;
    if (newCh[i] < 1 || newCh[i] > 100) continue;
    if (newCh[i] == ch[i]) continue;
    radios[i]->setChannel(newCh[i]);
    // verifikasi
    if (radios[i]->getChannel() != newCh[i]) {
      radios[i]->setChannel(newCh[i]); // retry 1x
      if (radios[i]->getChannel() != newCh[i]) txErrors++;
    }
    ch[i] = newCh[i];
  }
}

// ===================== STATUS =====================
void publishStatus() {
  if (!mqtt.connected()) return;

  StaticJsonDocument<512> doc;
  doc["online"]   = true;
  doc["active"]   = jammersActive;
  doc["mode"]     = String(mode);
  doc["uptime_s"] = (millis() - bootMillis) / 1000;
  doc["heap"]     = ESP.getFreeHeap();
  doc["rssi"]     = WiFi.RSSI();
  doc["ip"]       = WiFi.localIP().toString();
  doc["hops"]     = hopCounter;
  doc["tx_err"]   = txErrors;
  doc["hop_us"]   = hopIntervalUs;

  JsonArray chArr = doc.createNestedArray("channels");
  for (int i = 0; i < 4; i++) chArr.add(ch[i]);

  JsonArray radArr = doc.createNestedArray("radios");
  for (int i = 0; i < 4; i++) radArr.add(radioOK[i]);

  char buf[512];
  serializeJson(doc, buf);
  mqtt.publish(TOPIC_STAT, buf);
}

// ===================== RADIO CONFIG =====================
void configureRadio(RF24& radio, byte channel) {
  radio.setAutoAck(false);
  radio.stopListening();
  radio.setRetries(0, 0);
  radio.setPALevel(RF24_PA_MAX, true);
  radio.setDataRate(RF24_2MBPS);
  radio.setCRCLength(RF24_CRC_DISABLED);
  radio.setAddressWidth(3);
  radio.startConstCarrier(RF24_PA_MAX, channel);
}

// ===================== VALIDASI =====================
bool isValidMode(char m) {
  return m=='r'||m=='w'||m=='b'||m=='u'||m=='v'||m=='c'||
         m=='f'||m=='d'||m=='s'||m=='t'||m=='m';
}

// ===================== PRINT =====================
void printWelcomeMessage() {
  Serial.println();
  Serial.println("==============================================");
  Serial.println(" RF Jammer Controller — 4x nRF24L01 (ESP32)");
  Serial.println(" BRUTAL EDITION");
  Serial.println("==============================================");
  Serial.println("Standby. Kirim 'start' untuk mulai.");
  printModeHelp();
}

void printModeHelp() {
  Serial.println("\n-- Commands --");
  Serial.println("start / stop        : aktifkan / matikan");
  Serial.println("help / ?            : bantuan");
  Serial.println("status              : publish status");
  Serial.println("ping                : cek MQTT");
  Serial.println("reset               : restart ESP32");
  Serial.println("ch:<idx>:<val>      : set channel radio (0-3), val 1-100");
  Serial.println("ch:all:<val>        : set semua radio");
  Serial.println("  contoh: ch:0:45 / ch:all:50");
  Serial.println("\n-- Modes --");
  Serial.println("r : random Bluetooth hopping (odd/even)");
  Serial.println("w : WiFi channels");
  Serial.println("b : BLE advertising");
  Serial.println("u : USB wireless");
  Serial.println("v : Video streaming");
  Serial.println("c : RC toys/drones");
  Serial.println("f : Full spectrum (1-100 random)");
  Serial.println("d : Dual (BT+WiFi)");
  Serial.println("s : Sweep linear 1-100 (cepat)");
  Serial.println("t : TURBO random full (paling brutal)");
  Serial.println("m : Manual (tidak hop, kontrol ch:x:y)");
}

void printModeName(char m) {
  switch (m) {
    case 'r': Serial.println("random Bluetooth hopping"); break;
    case 'w': Serial.println("WiFi channels"); break;
    case 'b': Serial.println("BLE advertising"); break;
    case 'u': Serial.println("USB wireless"); break;
    case 'v': Serial.println("Video streaming"); break;
    case 'c': Serial.println("RC toys/drones"); break;
    case 'f': Serial.println("Full spectrum"); break;
    case 'd': Serial.println("Dual (BT+WiFi)"); break;
    case 's': Serial.println("Sweep linear"); break;
    case 't': Serial.println("TURBO random"); break;
    case 'm': Serial.println("Manual channel"); break;
    default:  Serial.println("Unknown"); break;
  }
}
