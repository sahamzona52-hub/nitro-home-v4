#include "RF24.h"
#include <SPI.h>
#include <WiFi.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <Preferences.h>
#include <esp_task_wdt.h>

// ===================== KONFIGURASI =====================
const char* WIFI_SSID = "Home sweetheart";
const char* WIFI_PASS = "Homestay80";

const char* MQTT_HOST = "broker.hivemq.com";
const int   MQTT_PORT = 1883;
const char* TOPIC_CMD  = "nitro/jammer/cmd";
const char* TOPIC_STAT = "nitro/jammer/status";
const char* CLIENT_ID  = "nitro-esp32-jammer";

const unsigned long STATUS_INTERVAL     = 1000;
const unsigned long WIFI_RETRY_INTERVAL = 5000;
const unsigned long MQTT_RETRY_INTERVAL = 3000;
const uint32_t      MIN_FREE_HEAP       = 8000;
const uint32_t      WDT_TIMEOUT_S       = 10;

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
const byte quad_channels[]  = {1, 6, 11, 14};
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
const int num_quad           = sizeof(quad_channels)/sizeof(quad_channels[0]);

// ===================== OBJEK GLOBAL =====================
SPIClass hspi(HSPI);
SPIClass vspi(VSPI);
bool spiStarted = false;

RF24 radio_hspi1(PINS_HSPI[0].ce, PINS_HSPI[0].csn);
RF24 radio_hspi2(PINS_HSPI[1].ce, PINS_HSPI[1].csn);
RF24 radio_vspi1(PINS_VSPI[0].ce, PINS_VSPI[0].csn);
RF24 radio_vspi2(PINS_VSPI[1].ce, PINS_VSPI[1].csn);

RF24* radios[4]  = { &radio_hspi1, &radio_hspi2, &radio_vspi1, &radio_vspi2 };
bool  radioOK[4] = { false, false, false, false };
bool  radioEn[4] = { true,  true,  true,  true  };

WiFiClient net;
PubSubClient mqtt(net);
Preferences prefs;

// ===================== STATE =====================
byte ch[4] = {1, 26, 51, 76};
char mode = 'r';
bool jammersActive = false;
bool radiosInitialized = false;
uint32_t hopCounter = 0;
uint32_t txErrors = 0;
uint32_t hopsPerSec = 0;
uint32_t lastHopCount = 0;
unsigned long lastHopCountTime = 0;
unsigned long bootMillis = 0;
unsigned long lastWifiAttempt = 0;
unsigned long lastMqttAttempt = 0;
unsigned long lastStatus = 0;
unsigned long lastHop = 0;
unsigned long hopIntervalUs = 200;
uint32_t burstUntil = 0;
bool burstState = false;

rf24_pa_dbm_e paLevel = RF24_PA_MAX;
rf24_datarate_e dataRate = RF24_2MBPS;

// ===================== FORWARD DECLARATIONS (LENGKAP) =====================
void publishStatus();
void printModeHelp();
void printModeName(char m);
void setHopIntervalForMode(char m);
void updateChannels(byte newCh[4]);
bool channelExists(byte c, byte arr[4], int upto);
void dedupeChannels(byte arr[4]);
void handleChannelSet(String s);
void handleRadioEnable(String s);
void handleProfile(String s);
void handleBurst(String s);
void handlePower(String s);
void handleRate(String s);
void handleScan();
void saveProfile();
void loadProfile();
void mqttConnect();
void mqttCallback(char* topic, byte* payload, unsigned int len);
bool isValidMode(char m);
void configureRadio(RF24& radio, byte channel);
void initializeJammers();
void activateCarriers();
void deactivateJammers();
void runCurrentMode();
void printWelcomeMessage();
void printHops();
void processCommand(String input);
void handleWiFi();
void handleMQTT();
void handleSerial();

// ===================== SETUP =====================
void setup() {
  Serial.begin(115200);
  delay(300);
  randomSeed(esp_random() ^ micros());
  bootMillis = millis();

  // Watchdog (kompatibel core 2.x & 3.x)
  esp_task_wdt_init(WDT_TIMEOUT_S, true);
  esp_task_wdt_add(NULL);

  printWelcomeMessage();
  loadProfile();

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  Serial.print("[WiFi] connecting");

  unsigned long t0 = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < 12000) {
    delay(300);
    Serial.print(".");
    esp_task_wdt_reset();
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
  mqtt.setBufferSize(512);   // harus sebelum connect
  mqttConnect();
}

// ===================== LOOP =====================
void loop() {
  esp_task_wdt_reset();

  handleWiFi();
  handleMQTT();
  handleSerial();

  // Heap guard
  if (ESP.getFreeHeap() < MIN_FREE_HEAP) {
    Serial.println("[SYS] heap low, restarting...");
    delay(100);
    ESP.restart();
  }

  // Hitung hop/s
  if (millis() - lastHopCountTime >= 1000) {
    hopsPerSec = hopCounter - lastHopCount;
    lastHopCount = hopCounter;
    lastHopCountTime = millis();
  }

  // Burst expiry
  if (burstUntil && millis() > burstUntil) {
    burstUntil = 0;
    if (jammersActive && burstState) {
      for (int i = 0; i < 4; i++) {
        if (radioOK[i] && radioEn[i]) {
          radios[i]->powerUp();
          delay(1);
          radios[i]->startConstCarrier(paLevel, ch[i]);
        }
      }
      burstState = false;
      Serial.println("[BURST] end, restored");
    }
  }

  // Status berkala
  if (millis() - lastStatus >= STATUS_INTERVAL) {
    lastStatus = millis();
    publishStatus();
  }

  // Jangan hop saat burst aktif (radio sedang off)
  if (jammersActive && !burstState) runCurrentMode();
}

// ===================== WIFI =====================
void handleWiFi() {
  if (WiFi.status() == WL_CONNECTED) return;
  if (millis() - lastWifiAttempt < WIFI_RETRY_INTERVAL) return;
  lastWifiAttempt = millis();
  Serial.println("[WiFi] reconnect...");
  // Jangan disconnect dulu — biarkan autoReconnect bekerja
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
  // Jangan publishStatus() di sini — reentrancy issue
}

// ===================== SERIAL =====================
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

    if (doc.containsKey("mode")) {
      char m = doc["mode"].as<String>().charAt(0);
      if (isValidMode(m)) { mode = m; setHopIntervalForMode(mode); printModeName(mode); }
    }
    if (doc.containsKey("channel")) handleChannelSet(doc["channel"].as<String>());
    if (doc.containsKey("cmd")) {
      String c = doc["cmd"].as<String>();
      c.trim();
      if (c.length()) input = c;
      else return;
    } else {
      return;
    }
  }

  if (input.equalsIgnoreCase("start")) {
    if (!jammersActive) {
      if (!radiosInitialized) initializeJammers();
      bool anyOK = false;
      for (int i = 0; i < 4; i++) if (radioOK[i] && radioEn[i]) anyOK = true;
      if (!anyOK) { Serial.println("[JAM] no radio OK"); return; }
      activateCarriers();
      jammersActive = true;
      hopCounter = 0;
      lastHopCount = 0;
      setHopIntervalForMode(mode);
      Serial.println("[JAM] activated");
      publishStatus();
    }
    return;
  }

  if (input.equalsIgnoreCase("stop")) {
    if (jammersActive) {
      deactivateJammers();
      jammersActive = false;
      burstState = false;
      burstUntil = 0;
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

  if (input.startsWith("mode:")) {
    char m = input.charAt(5);
    if (isValidMode(m)) { mode = m; setHopIntervalForMode(mode); printModeName(mode); }
    else Serial.println("[MODE] invalid");
    return;
  }

  if (input.startsWith("ch:"))   { handleChannelSet(input.substring(3)); return; }
  if (input.startsWith("en:"))   { handleRadioEnable(input); return; }
  if (input.startsWith("profile")) { handleProfile(input); return; }
  if (input.startsWith("burst:"))  { handleBurst(input); return; }
  if (input.startsWith("power:"))  { handlePower(input); return; }
  if (input.startsWith("rate:"))   { handleRate(input); return; }

  if (input.equalsIgnoreCase("scan"))   { handleScan(); return; }
  if (input.equalsIgnoreCase("hops"))   { printHops(); return; }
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

// ===================== CHANNEL SET =====================
void handleChannelSet(String s) {
  s.trim();
  if (s.equalsIgnoreCase("swap")) {
    byte t = ch[0]; ch[0] = ch[3]; ch[3] = t;
    t = ch[1]; ch[1] = ch[2]; ch[2] = t;
    updateChannels(ch);
    Serial.println("[CH] swapped");
    return;
  }

  int p = s.indexOf(':');
  if (p < 0) { Serial.println("[CH] format: idx:val / all:val"); return; }
  String idxStr = s.substring(0, p);
  int val = s.substring(p + 1).toInt();
  if (val < 1 || val > 100) { Serial.println("[CH] val 1-100"); return; }

  mode = 'm';
  byte newCh[4] = {ch[0], ch[1], ch[2], ch[3]};

  if (idxStr.equalsIgnoreCase("all")) {
    for (int i = 0; i < 4; i++) newCh[i] = (byte)val;
  } else {
    int idx = idxStr.toInt();
    if (idx < 0 || idx > 3) { Serial.println("[CH] idx 0-3 / all"); return; }
    newCh[idx] = (byte)val;
  }
  updateChannels(newCh);
  Serial.print("[CH] set -> "); Serial.println(val);
}

// ===================== RADIO ENABLE =====================
void handleRadioEnable(String s) {
  int p1 = s.indexOf(':', 3);
  if (p1 < 0) { Serial.println("[EN] format: en:idx:0/1"); return; }
  String idxStr = s.substring(3, p1);
  int val = s.substring(p1 + 1).toInt() ? 1 : 0;

  if (idxStr.equalsIgnoreCase("all")) {
    for (int i = 0; i < 4; i++) radioEn[i] = val;
  } else {
    int idx = idxStr.toInt();
    if (idx < 0 || idx > 3) { Serial.println("[EN] idx 0-3"); return; }
    radioEn[idx] = val;
  }

  for (int i = 0; i < 4; i++) {
    if (!radioOK[i]) continue;
    if (radioEn[i] && jammersActive) {
      radios[i]->powerUp();
      delay(1);
      radios[i]->startConstCarrier(paLevel, ch[i]);
    } else {
      radios[i]->stopConstCarrier();
      radios[i]->powerDown();
    }
  }
  Serial.print("[EN] applied val="); Serial.println(val);
}

// ===================== PROFILE =====================
void handleProfile(String s) {
  s.trim();
  if (s.equalsIgnoreCase("profile save"))  { saveProfile(); return; }
  if (s.equalsIgnoreCase("profile load"))  { loadProfile(); return; }
  if (s.equalsIgnoreCase("profile reset")) {
    prefs.begin("jammer", false);
    prefs.clear();
    prefs.end();
    Serial.println("[PROFILE] cleared");
    return;
  }
  Serial.println("[PROFILE] use: profile save/load/reset");
}

void saveProfile() {
  prefs.begin("jammer", false);
  prefs.putChar("mode", mode);
  prefs.putBytes("ch", ch, 4);
  prefs.putUChar("pa", (uint8_t)paLevel);
  prefs.putUChar("rate", (uint8_t)dataRate);
  prefs.end();
  Serial.println("[PROFILE] saved");
}

void loadProfile() {
  prefs.begin("jammer", true);
  char m = prefs.getChar("mode", 'r');
  if (isValidMode(m)) mode = m;
  size_t n = prefs.getBytes("ch", ch, 4);
  if (n != 4) { ch[0]=1; ch[1]=26; ch[2]=51; ch[3]=76; }
  paLevel = (rf24_pa_dbm_e)prefs.getUChar("pa", (uint8_t)RF24_PA_MAX);
  dataRate = (rf24_datarate_e)prefs.getUChar("rate", (uint8_t)RF24_2MBPS);
  prefs.end();
  Serial.print("[PROFILE] loaded mode="); Serial.println(mode);
}

// ===================== BURST =====================
void handleBurst(String s) {
  int ms = s.substring(6).toInt();
  if (ms <= 0) { Serial.println("[BURST] ms > 0"); return; }
  if (!jammersActive) { Serial.println("[BURST] start dulu"); return; }

  for (int i = 0; i < 4; i++) {
    if (radioOK[i]) {
      radios[i]->stopConstCarrier();
      radios[i]->powerDown();
    }
  }
  burstUntil = millis() + ms;
  burstState = true;
  Serial.print("[BURST] off for "); Serial.print(ms); Serial.println(" ms");
}

// ===================== POWER =====================
void handlePower(String s) {
  String v = s.substring(6);
  if (v.equalsIgnoreCase("MIN"))       paLevel = RF24_PA_MIN;
  else if (v.equalsIgnoreCase("LOW"))  paLevel = RF24_PA_LOW;
  else if (v.equalsIgnoreCase("HIGH")) paLevel = RF24_PA_HIGH;
  else if (v.equalsIgnoreCase("MAX"))  paLevel = RF24_PA_MAX;
  else { Serial.println("[POWER] MIN/LOW/HIGH/MAX"); return; }

  for (int i = 0; i < 4; i++) {
    if (radioOK[i] && radioEn[i] && jammersActive) {
      radios[i]->setPALevel(paLevel, true);
      radios[i]->startConstCarrier(paLevel, ch[i]);
    }
  }
  Serial.print("[POWER] "); Serial.println(v);
}

// ===================== RATE =====================
void handleRate(String s) {
  String v = s.substring(5);
  if (v.equalsIgnoreCase("250K"))      dataRate = RF24_250KBPS;
  else if (v.equalsIgnoreCase("1M"))   dataRate = RF24_1MBPS;
  else if (v.equalsIgnoreCase("2M"))   dataRate = RF24_2MBPS;
  else { Serial.println("[RATE] 250K/1M/2M"); return; }

  for (int i = 0; i < 4; i++) {
    if (radioOK[i]) radios[i]->setDataRate(dataRate);
  }
  Serial.print("[RATE] "); Serial.println(v);
}

// ===================== SCAN =====================
void handleScan() {
  if (!radiosInitialized) { Serial.println("[SCAN] init dulu (start)"); return; }
  Serial.println("[SCAN] scanning 1-100...");
  for (int i = 0; i < 4; i++) {
    if (radioOK[i]) {
      radios[i]->stopConstCarrier();   // keluar dari const carrier dulu
      radioEn[i] = false;
    }
  }
  delay(10);
  for (int c = 1; c <= 100; c++) {
    radios[0]->setChannel(c);
    radios[0]->startListening();
    delayMicroseconds(200);
    if (radios[0]->testCarrier()) {
      Serial.print("[SCAN] ch "); Serial.print(c); Serial.println(" busy");
    }
  }
  radios[0]->stopListening();
  for (int i = 0; i < 4; i++) radioEn[i] = true;
  Serial.println("[SCAN] done");
}

// ===================== HOPS PRINT =====================
void printHops() {
  Serial.print("[STAT] hops/s="); Serial.print(hopsPerSec);
  Serial.print(" total="); Serial.println(hopCounter);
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
    if (!radioOK[i] || !radioEn[i]) continue;
    radios[i]->powerUp();
    delay(2);
    radios[i]->startConstCarrier(paLevel, ch[i]);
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
    case 'z': hopIntervalUs = 10;   break;
    case 'y': hopIntervalUs = 15;   break;
    case 'x': hopIntervalUs = 20;   break;
    case 't': hopIntervalUs = 30;   break;
    case 's': hopIntervalUs = 50;   break;
    case 'p': hopIntervalUs = 60;   break;
    case 'f': hopIntervalUs = 80;   break;
    case 'd': hopIntervalUs = 120;  break;
    case 'w': hopIntervalUs = 150;  break;
    case 'r': hopIntervalUs = 200;  break;
    case 'm': hopIntervalUs = 500;  break;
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

    case 'q':
      for (int i = 0; i < 4; i++) newCh[i] = quad_channels[i % num_quad];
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
      for (int i = 0; i < 4; i++) {
        byte c;
        uint8_t guard = 0;
        do { c = (byte)random(1, 101); } while (channelExists(c, newCh, i) && ++guard < 16);
        newCh[i] = c;
      }
      break;
    }

    case 'x': {
      static byte basePos = 1;
      for (int i = 0; i < 4; i++) {
        int c = basePos + i * 25;
        while (c > 100) c -= 100;
        newCh[i] = (byte)c;
      }
      basePos = (basePos % 100) + 1;
      break;
    }

    case 'y': {
      newCh[0] = (byte)random(1, 26);
      newCh[1] = (byte)random(26, 51);
      newCh[2] = (byte)random(51, 76);
      newCh[3] = (byte)random(76, 101);
      break;
    }

    case 'z': {
      for (int i = 0; i < 4; i++) {
        byte c;
        uint8_t guard = 0;
        do { c = (byte)random(1, 101); } while (channelExists(c, newCh, i) && ++guard < 32);
        newCh[i] = c;
      }
      break;
    }

    case 'p': {
      static bool on = true;
      if (on) {
        for (int i = 0; i < 4; i++) {
          if (radioOK[i] && radioEn[i]) {
            radios[i]->startConstCarrier(paLevel, ch[i]);
          }
        }
      } else {
        for (int i = 0; i < 4; i++) {
          if (radioOK[i]) radios[i]->stopConstCarrier();
        }
      }
      on = !on;
      hopCounter++;   // hitung pulse sebagai hop
      return;
    }

    case 'm':
    default:
      return;
  }

  if (mode == 'f' || mode == 'd' || mode == 't' || mode == 'z') {
    dedupeChannels(newCh);
  }

  updateChannels(newCh);
  hopCounter++;
}

// ===================== HELPERS =====================
bool channelExists(byte c, byte arr[4], int upto) {
  for (int i = 0; i < upto; i++) if (arr[i] == c) return true;
  return false;
}

void dedupeChannels(byte arr[4]) {
  for (int i = 0; i < 4; i++) {
    for (int j = i + 1; j < 4; j++) {
      if (arr[i] == arr[j]) {
        byte c;
        uint8_t guard = 0;
        do { c = (byte)random(1, 101); } while (channelExists(c, arr, j) && ++guard < 32);
        arr[j] = c;
      }
    }
  }
}

void updateChannels(byte newCh[4]) {
  bool changed = false;
  for (int i = 0; i < 4; i++) {
    if (!radioOK[i] || !radioEn[i]) continue;
    if (newCh[i] < 1 || newCh[i] > 100) continue;
    if (newCh[i] == ch[i]) continue;
    radios[i]->setChannel(newCh[i]);
    delayMicroseconds(200);   // settle
    if (radios[i]->getChannel() != newCh[i]) {
      radios[i]->setChannel(newCh[i]);
      delayMicroseconds(200);
      if (radios[i]->getChannel() != newCh[i]) txErrors++;
    }
    ch[i] = newCh[i];
    changed = true;
  }
  (void)changed;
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
  doc["hops_s"]   = hopsPerSec;
  doc["tx_err"]   = txErrors;
  doc["hop_us"]   = hopIntervalUs;

  JsonArray chArr = doc.createNestedArray("channels");
  for (int i = 0; i < 4; i++) chArr.add(ch[i]);

  JsonArray radArr = doc.createNestedArray("radios");
  for (int i = 0; i < 4; i++) radArr.add(radioOK[i]);

  JsonArray enArr = doc.createNestedArray("enabled");
  for (int i = 0; i < 4; i++) enArr.add(radioEn[i]);

  char buf[512];
  serializeJson(doc, buf);
  mqtt.publish(TOPIC_STAT, buf);
}

// ===================== RADIO CONFIG =====================
void configureRadio(RF24& radio, byte channel) {
  radio.setAutoAck(false);
  radio.stopListening();
  radio.setRetries(0, 0);
  radio.setPALevel(paLevel, true);
  radio.setDataRate(dataRate);
  radio.setCRCLength(RF24_CRC_DISABLED);
  radio.setAddressWidth(3);
  radio.setChannel(channel);
  radio.startConstCarrier(paLevel, channel);
}

// ===================== VALIDASI =====================
bool isValidMode(char m) {
  return m=='r'||m=='w'||m=='b'||m=='u'||m=='v'||m=='c'||
         m=='f'||m=='d'||m=='s'||m=='t'||m=='x'||m=='y'||
         m=='z'||m=='q'||m=='p'||m=='m';
}

// ===================== PRINT =====================
void printWelcomeMessage() {
  Serial.println();
  Serial.println("==============================================");
  Serial.println(" RF Jammer Controller — 4x nRF24L01 (ESP32)");
  Serial.println(" BRUTAL MAX v3 — RISET ONLY");
  Serial.println("==============================================");
  Serial.println("Standby. 'start' untuk mulai.");
  printModeHelp();
}

void printModeHelp() {
  Serial.println("\n-- Commands --");
  Serial.println("start / stop          : aktifkan / matikan");
  Serial.println("help / ?              : bantuan");
  Serial.println("status                : publish status");
  Serial.println("ping                  : cek MQTT");
  Serial.println("reset                 : restart ESP32");
  Serial.println("hops                  : statistik hop/s");
  Serial.println("scan                  : scan channel (RSSI)");
  Serial.println("ch:<idx>:<val>        : set channel (0-3), 1-100");
  Serial.println("ch:all:<val>          : set semua radio");
  Serial.println("ch:swap               : tukar channel");
  Serial.println("en:<idx|all>:<0|1>    : enable/disable radio");
  Serial.println("profile save/load/reset : simpan/muat konfigurasi");
  Serial.println("burst:<ms>            : off sementara X ms");
  Serial.println("power:MIN/LOW/HIGH/MAX : set PA level");
  Serial.println("rate:250K/1M/2M       : set data rate");
  Serial.println("mode:<char>           : ganti mode via command");
  Serial.println("\n-- Modes --");
  Serial.println("r : random Bluetooth hopping");
  Serial.println("w : WiFi channels");
  Serial.println("b : BLE advertising");
  Serial.println("u : USB wireless");
  Serial.println("v : Video streaming");
  Serial.println("c : RC toys/drones");
  Serial.println("f : Full spectrum random");
  Serial.println("d : Dual (BT+WiFi)");
  Serial.println("s : Sweep linear 1-100");
  Serial.println("t : TURBO random (anti-dup)");
  Serial.println("x : EXTREME sweep paralel offset 25");
  Serial.println("y : BURST 4 quarter");
  Serial.println("z : CHAOS random penuh anti-dup ketat");
  Serial.println("q : QUAD WiFi utama (1,6,11,14)");
  Serial.println("p : PULSE on/off 50% duty");
  Serial.println("m : Manual (tidak hop)");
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
    case 'x': Serial.println("EXTREME sweep paralel"); break;
    case 'y': Serial.println("BURST 4 quarter"); break;
    case 'z': Serial.println("CHAOS random"); break;
    case 'q': Serial.println("QUAD WiFi utama"); break;
    case 'p': Serial.println("PULSE on/off"); break;
    case 'm': Serial.println("Manual channel"); break;
    default:  Serial.println("Unknown"); break;
  }
}
