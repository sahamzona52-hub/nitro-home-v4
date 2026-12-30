// esp32/wifi_scanner_esp32.ino — FINAL v2.0 (REAL, LENGKAP, REAL-TIME)
// ESP32 WiFi Scanner NYATA -> kirim ke backend /api/wifi
// Board: ESP32 Dev Module (WiFi.h, HTTPClient.h, WiFiClientSecure.h built-in)
// Tidak butuh library tambahan (ArduinoJson TIDAK dipakai).
//
// Fitur:
// - Scan WiFi nyata (SSID, BSSID, RSSI, channel, band, security, hidden)
// - Kirim ke /api/wifi via HTTPS (WiFiClientSecure + setInsecure)
// - Auto-reconnect WiFi dengan backoff
// - Retry POST jika gagal (cache jaringan)
// - Serial command: scan | status | help | interval <ms>
// - LED indikator GPIO2 (built-in ESP32 Dev Module)
// - Watchdog-safe (yield di dalam scan & kirim)
// - Payload hemat RAM (String reserve), cap 60 jaringan
// - deviceInfo (IP, MAC, RSSI ESP32, uptime) ikut dikirim

#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>

// ====== KONFIGURASI ======
const char* WIFI_SSID   = "Mirza";
const char* WIFI_PASS   = "kostmz7890";
const char* API_URL     = "https://nitro-home-v4.vercel.app/api/wifi";
const char* DEVICE_ID   = "esp32-wifi-scanner-01";
uint32_t SCAN_INTERVAL_MS = 5000;   // default 5 detik
const int  LED_PIN        = 2;      // built-in LED ESP32 Dev Module
const int  MAX_NETS_SEND  = 60;     // batas jaringan per kirim (hemat payload)
const uint32_t HTTP_TIMEOUT_MS = 10000;
// =========================

unsigned long lastScan = 0;
unsigned long lastConnectAttempt = 0;
unsigned long bootMillis = 0;
bool wifiWasConnected = false;
int  lastSentCount = 0;
int  lastHttpCode  = 0;
int  consecutiveFail = 0;

// Cache payload terakhir jika POST gagal (dikirim ulang saat berikutnya)
String pendingPayload = "";
bool   hasPending = false;

/* ===== LED helper ===== */
void ledBlink(int ms = 80) {
  digitalWrite(LED_PIN, HIGH); delay(ms);
  digitalWrite(LED_PIN, LOW);
}

/* ===== Band dari channel ===== */
String bandFromChannel(int ch) {
  if (ch >= 1 && ch <= 14) return "2.4GHz";
  if (ch >= 36 && ch <= 177) return "5GHz";
  return "?";
}

/* ===== Security dari auth mode ===== */
String securityFromAuth(wifi_auth_mode_t auth) {
  switch (auth) {
    case WIFI_AUTH_OPEN:            return "OPEN";
    case WIFI_AUTH_WEP:             return "WEP";
    case WIFI_AUTH_WPA_PSK:         return "WPA";
    case WIFI_AUTH_WPA2_PSK:        return "WPA2";
    case WIFI_AUTH_WPA_WPA2_PSK:    return "WPA/WPA2";
    case WIFI_AUTH_WPA2_ENTERPRISE: return "WPA2-ENT";
    case WIFI_AUTH_WPA3_PSK:        return "WPA3";
    case WIFI_AUTH_WPA2_WPA3_PSK:   return "WPA2/WPA3";
    default:                        return "UNKNOWN";
  }
}

/* ===== Escape string JSON ===== */
String jsonEscape(String s) {
  s.replace("\\", "\\\\");
  s.replace("\"", "\\\"");
  s.replace("\n", "\\n");
  s.replace("\r", "\\r");
  s.replace("\t", "\\t");
  return s;
}

/* ===== Normalisasi BSSID ===== */
String normBssid(String b) {
  b.trim();
  b.toUpperCase();
  if (b.length() == 0) return "00:00:00:00:00:00";
  // Jika format tanpa ":" dan panjang 12, sisipkan
  if (b.indexOf(':') < 0 && b.length() == 12) {
    String out = "";
    for (int i = 0; i < 12; i += 2) {
      if (i > 0) out += ":";
      out += b.substring(i, i + 2);
    }
    return out;
  }
  return b;
}

/* ===== Connect WiFi dengan backoff ===== */
void connectWiFi(bool force = false) {
  if (WiFi.status() == WL_CONNECTED) return;

  // backoff: jangan coba tiap loop, min 3 detik antar percobaan
  unsigned long now = millis();
  if (!force && (now - lastConnectAttempt < 3000)) return;
  lastConnectAttempt = now;

  Serial.print("[WiFi] Connecting to ");
  Serial.println(WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASS);

  unsigned long t0 = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < 15000) {
    delay(300);
    Serial.print(".");
    yield();
  }
  Serial.println();
  if (WiFi.status() == WL_CONNECTED) {
    Serial.print("[WiFi] Connected. IP=");
    Serial.print(WiFi.localIP());
    Serial.print(" RSSI=");
    Serial.println(WiFi.RSSI());
    ledBlink(120);
  } else {
    Serial.println("[WiFi] Gagal connect (akan retry otomatis).");
  }
}

/* ===== Bangun payload JSON dari hasil scan ===== */
String buildPayload(int n) {
  String payload;
  payload.reserve(4096);

  payload += "{\"action\":\"update\",\"source\":\"esp32\",\"mode\":\"replace\",";
  payload += "\"deviceId\":\"" + String(DEVICE_ID) + "\",";
  payload += "\"deviceInfo\":{";
  payload += "\"ip\":\"" + WiFi.localIP().toString() + "\",";
  payload += "\"mac\":\"" + WiFi.macAddress() + "\",";
  payload += "\"rssiAp\":" + String(WiFi.RSSI()) + ",";
  payload += "\"uptimeMs\":" + String(millis() - bootMillis);
  payload += "},";
  payload += "\"networks\":[";

  int sent = 0;
  for (int i = 0; i < n && sent < MAX_NETS_SEND; i++) {
    String ssid = WiFi.SSID(i);
    if (ssid.length() == 0) ssid = "(hidden)";
    ssid = jsonEscape(ssid);

    String bssid = normBssid(WiFi.BSSIDstr(i));
    int rssi     = WiFi.RSSI(i);
    int ch       = WiFi.channel(i);
    wifi_auth_mode_t auth = WiFi.encryptionType(i);
    String sec   = securityFromAuth(auth);
    String band  = bandFromChannel(ch);

    if (sent > 0) payload += ",";
    payload += "{";
    payload += "\"ssid\":\"" + ssid + "\",";
    payload += "\"bssid\":\"" + bssid + "\",";
    payload += "\"rssi\":" + String(rssi) + ",";
    payload += "\"channel\":" + String(ch) + ",";
    payload += "\"band\":\"" + band + "\",";
    payload += "\"security\":\"" + sec + "\"";
    payload += "}";
    sent++;
    if ((i & 7) == 0) yield();
  }
  payload += "]}";
  lastSentCount = sent;
  return payload;
}

/* ===== Kirim ke backend (HTTPS) ===== */
bool sendPayload(const String& payload) {
  if (WiFi.status() != WL_CONNECTED) {
    connectWiFi();
    if (WiFi.status() != WL_CONNECTED) return false;
  }

  WiFiClientSecure client;
  client.setInsecure(); // HTTPS tanpa verifikasi sertifikat (cukup untuk scanner pribadi)

  HTTPClient http;
  http.setTimeout(HTTP_TIMEOUT_MS);
  http.setReuse(false);
  http.begin(client, API_URL);
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Device-Id", DEVICE_ID);
  http.addHeader("User-Agent", "ESP32-WiFiScanner/2.0");

  int code = http.POST(payload);
  lastHttpCode = code;
  Serial.printf("[POST] %s -> HTTP %d (payload %d bytes)\n",
                API_URL, code, (int)payload.length());

  bool ok = (code >= 200 && code < 300);
  if (code > 0) {
    String resp = http.getString();
    if (resp.length() > 0) {
      Serial.print("[POST] Response: ");
      Serial.println(resp.substring(0, 220));
    }
  } else {
    Serial.print("[POST] Error: ");
    Serial.println(http.errorToString(code));
  }
  http.end();
  return ok;
}

/* ===== Scan + kirim ===== */
void scanAndSend() {
  if (WiFi.status() != WL_CONNECTED) {
    connectWiFi();
    if (WiFi.status() != WL_CONNECTED) {
      Serial.println("[SCAN] Skip: WiFi belum connect.");
      return;
    }
  }

  Serial.println("[SCAN] Memindai jaringan WiFi...");
  ledBlink(40);

  // sync scan + show hidden
  int n = WiFi.scanNetworks(false, true);
  Serial.printf("[SCAN] Ditemukan %d jaringan\n", n);
  if (n <= 0) {
    WiFi.scanDelete();
    return;
  }

  String payload = buildPayload(n);
  WiFi.scanDelete();

  // Tampilkan ringkas di serial
  Serial.printf("[SCAN] Dikirim: %d jaringan, payload %d bytes\n",
                lastSentCount, (int)payload.length());

  bool ok = sendPayload(payload);
  if (ok) {
    consecutiveFail = 0;
    hasPending = false;
    pendingPayload = "";
    ledBlink(150); // sukses
  } else {
    consecutiveFail++;
    hasPending = true;
    pendingPayload = payload;
    Serial.printf("[POST] Gagal, disimpan untuk retry (fail=%d)\n", consecutiveFail);
    if (consecutiveFail >= 5) {
      Serial.println("[WARN] 5x gagal berturut-turut, coba reconnect WiFi...");
      WiFi.disconnect();
      delay(1000);
      connectWiFi(true);
      consecutiveFail = 0;
    }
  }
}

/* ===== Serial command handler ===== */
void handleSerial() {
  if (!Serial.available()) return;
  String cmd = Serial.readStringUntil('\n');
  cmd.trim();
  cmd.toLowerCase();

  if (cmd == "scan") {
    Serial.println("[CMD] Paksa scan...");
    lastScan = 0;
  } else if (cmd == "status") {
    Serial.println("===== STATUS =====");
    Serial.printf("WiFi     : %s\n", WiFi.status() == WL_CONNECTED ? "CONNECTED" : "DISCONNECTED");
    Serial.printf("IP       : %s\n", WiFi.localIP().toString().c_str());
    Serial.printf("RSSI AP  : %d dBm\n", WiFi.RSSI());
    Serial.printf("MAC      : %s\n", WiFi.macAddress().c_str());
    Serial.printf("Interval : %u ms\n", SCAN_INTERVAL_MS);
    Serial.printf("LastHTTP : %d\n", lastHttpCode);
    Serial.printf("LastSent : %d nets\n", lastSentCount);
    Serial.printf("Pending  : %s\n", hasPending ? "YES" : "NO");
    Serial.printf("Uptime   : %lu ms\n", millis() - bootMillis);
    Serial.println("==================");
  } else if (cmd.startsWith("interval ")) {
    uint32_t v = (uint32_t)cmd.substring(9).toInt();
    if (v >= 1000 && v <= 3600000) {
      SCAN_INTERVAL_MS = v;
      Serial.printf("[CMD] Interval = %u ms\n", v);
    } else {
      Serial.println("[CMD] Interval harus 1000..3600000 ms");
    }
  } else if (cmd == "help" || cmd == "?") {
    Serial.println("Commands: scan | status | interval <ms> | help");
  } else if (cmd.length() > 0) {
    Serial.printf("[CMD] Unknown: %s (ketik 'help')\n", cmd.c_str());
  }
}

void setup() {
  Serial.begin(115200);
  delay(600);
  pinMode(LED_PIN, OUTPUT);
  digitalWrite(LED_PIN, LOW);
  bootMillis = millis();

  Serial.println("\n=== ESP32 WiFi Scanner v2.0 ===");
  Serial.print("Device ID: "); Serial.println(DEVICE_ID);
  Serial.print("API URL  : "); Serial.println(API_URL);
  Serial.print("SSID     : "); Serial.println(WIFI_SSID);
  Serial.println("Ketik 'help' untuk daftar perintah.");

  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false); // supaya scan cepat & stabil
  connectWiFi(true);

  // scan pertama segera
  lastScan = 0;
}

void loop() {
  handleSerial();

  // retry pending payload lebih dulu
  if (hasPending && WiFi.status() == WL_CONNECTED) {
    Serial.println("[RETRY] Mengirim ulang payload pending...");
    bool ok = sendPayload(pendingPayload);
    if (ok) {
      hasPending = false;
      pendingPayload = "";
      consecutiveFail = 0;
      ledBlink(150);
    }
  }

  // scan berkala
  if (millis() - lastScan >= SCAN_INTERVAL_MS) {
    lastScan = millis();
    scanAndSend();
  }

  // auto reconnect jika disconnect
  if (WiFi.status() != WL_CONNECTED) {
    connectWiFi(false);
  }

  delay(50);
  yield();
}
