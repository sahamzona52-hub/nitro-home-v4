// esp32/wifi_scanner_esp32.ino
// ESP32 WiFi Scanner NYATA -> kirim ke backend /api/wifi
// Board: ESP32 Dev Module, WiFi.h built-in

#include <WiFi.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>

// ====== KONFIGURASI ======
const char* WIFI_SSID   = "Mirza";
const char* WIFI_PASS   = "kostmz7890";
const char* API_URL     = "https://nitro-home-v4.vercel.app/api/wifi"; // ganti
const char* DEVICE_ID   = "esp32-wifi-scanner-01";
const uint32_t SCAN_INTERVAL_MS = 5000; // scan tiap 5 detik
// =========================

unsigned long lastScan = 0;

void connectWiFi() {
  Serial.print("[WiFi] Connecting to ");
  Serial.println(WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  unsigned long t0 = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < 20000) {
    delay(500);
    Serial.print(".");
  }
  if (WiFi.status() == WL_CONNECTED) {
    Serial.println();
    Serial.print("[WiFi] Connected, IP: ");
    Serial.println(WiFi.localIP());
  } else {
    Serial.println("\n[WiFi] Gagal connect, akan retry...");
  }
}

String bandFromChannel(int ch) {
  if (ch >= 1 && ch <= 14) return "2.4GHz";
  if (ch >= 36 && ch <= 177) return "5GHz";
  return "?";
}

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

void scanAndSend() {
  if (WiFi.status() != WL_CONNECTED) {
    connectWiFi();
    if (WiFi.status() != WL_CONNECTED) return;
  }

  Serial.println("[SCAN] Memindai jaringan WiFi...");
  int n = WiFi.scanNetworks(false, true); // async=false, show_hidden=true
  Serial.printf("[SCAN] Ditemukan %d jaringan\n", n);
  if (n <= 0) { WiFi.scanDelete(); return; }

  // Bangun JSON manual (hemat RAM)
  String payload = "{\"action\":\"update\",\"source\":\"esp32\",\"mode\":\"replace\",\"networks\":[";
  for (int i = 0; i < n; i++) {
    String ssid = WiFi.SSID(i);
    ssid.replace("\\", "\\\\");
    ssid.replace("\"", "\\\"");
    String bssid = WiFi.BSSIDstr(i);
    int rssi = WiFi.RSSI(i);
    int ch = WiFi.channel(i);
    wifi_auth_mode_t auth = WiFi.encryptionType(i);
    String sec = securityFromAuth(auth);
    String band = bandFromChannel(ch);

    if (i > 0) payload += ",";
    payload += "{";
    payload += "\"ssid\":\"" + ssid + "\",";
    payload += "\"bssid\":\"" + bssid + "\",";
    payload += "\"rssi\":" + String(rssi) + ",";
    payload += "\"channel\":" + String(ch) + ",";
    payload += "\"band\":\"" + band + "\",";
    payload += "\"security\":\"" + sec + "\"";
    payload += "}";

    Serial.printf("  %2d) %-32s %s ch=%d rssi=%d %s %s\n",
                  i + 1, ssid.c_str(), bssid.c_str(), ch, rssi, band.c_str(), sec.c_str());
  }
  payload += "]}";
  WiFi.scanDelete();

  // Kirim ke backend
  HTTPClient http;
  http.begin(API_URL);
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Device-Id", DEVICE_ID);
  int code = http.POST(payload);
  Serial.printf("[POST] %s -> HTTP %d\n", API_URL, code);
  if (code > 0) {
    String resp = http.getString();
    Serial.println("[POST] Response: " + resp.substring(0, 200));
  } else {
    Serial.printf("[POST] Gagal: %s\n", http.errorToString(code).c_str());
  }
  http.end();
}

void setup() {
  Serial.begin(115200);
  delay(800);
  Serial.println("\n=== ESP32 WiFi Scanner ===");
  connectWiFi();
}

void loop() {
  if (millis() - lastScan >= SCAN_INTERVAL_MS) {
    lastScan = millis();
    scanAndSend();
  }
  delay(50);
}