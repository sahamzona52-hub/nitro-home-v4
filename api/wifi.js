// api/wifi.js — WiFi Scanner Backend NYATA
// GET /api/wifi → { ok, networks: [{ssid,bssid,channel,band,rssi,security}], source }
// POST /api/wifi { device, networks:[...] } → ESP32 kirim hasil scan nyata

const STATE_KEY = "__WIFI_STATE__";
function getState() {
  if (!globalThis[STATE_KEY]) {
    globalThis[STATE_KEY] = { networks: [], updatedAt: null, devices: {} };
  }
  return globalThis[STATE_KEY];
}

export default function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") return res.status(204).end();
  const state = getState();

  if (req.method === "GET") {
    return res.status(200).json({
      ok: true,
      networks: state.networks,
      updatedAt: state.updatedAt,
      source: "server",
      serverTime: new Date().toISOString()
    });
  }

  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "Method not allowed" });

  const body = req.body || {};
  if (Array.isArray(body.networks)) {
    state.networks = body.networks.map(n => ({
      ssid: n.ssid || "",
      bssid: n.bssid || "",
      channel: n.channel || null,
      band: n.band || (n.channel && n.channel > 14 ? "5GHz" : "2.4GHz"),
      rssi: n.rssi != null ? Number(n.rssi) : null,
      security: n.security || "OPEN"
    }));
    state.updatedAt = new Date().toISOString();
    if (body.device) {
      state.devices[body.device] = {
        lastSeen: state.updatedAt,
        count: state.networks.length
      };
    }
  }

  return res.status(200).json({
    ok: true,
    received: state.networks.length,
    updatedAt: state.updatedAt,
    serverTime: new Date().toISOString()
  });
}