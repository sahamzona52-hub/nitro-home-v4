// api/device.js — FINAL v12.0 REAL-TIME & NYATA
const ALLOWED_UIDS = ["C97F2F12"];
const ALLOWED_FREQS = [315, 433, 868, 915];
const ALLOWED_RF_CODES = ["433:0x1A2B3C", "315:0x4D5E6F"];

let state = {
  online: false,
  lastSeen: null,
  doorOpen: false,
  lastUid: null,
  lastAction: null,
  source: null,
  network: null,
  rfLast: null,
  pendingOpen: false,
  unknownCount: 0,
  uptimeStart: new Date().toISOString()
};

let unknownDevices = [];
let history = [];
let rfLog = [];
let lastUpdate = Date.now();

const nowISO = () => new Date().toISOString();
const cleanUid = (u) => String(u || "").replace(/[^0-9A-Fa-f]/g, "").toUpperCase();
const cleanCode = (c) => String(c || "").toUpperCase().trim();
const keyOf = (f, c) => `${Number(f)}:${cleanCode(c)}`;
const isUidAllowed = (u) => ALLOWED_UIDS.includes(cleanUid(u));
const isRfAllowed = (f, c) => ALLOWED_RF_CODES.includes(keyOf(f, c));

function pushHistory(entry) {
  history.push(entry);
  if (history.length > 100) history.shift();
  lastUpdate = Date.now();
}

export default function handler(req, res) {
  // ===== CORS HEADERS =====
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  res.setHeader("Pragma", "no-cache");

  // ===== HANDLE PREFLIGHT OPTIONS =====
  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  /* ===== GET: status lengkap realtime ===== */
  if (req.method === "GET") {
    state.unknownCount = unknownDevices.length;
    return res.status(200).json({
      ...state,
      history: history.slice(-10),
      rfLog: rfLog.slice(-10),
      unknownDevices: unknownDevices.slice(-20),
      lastUpdate,
      serverTime: nowISO()
    });
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const body = req.body || {};
  const { uid, device, action, source, network, freq, code, bits, protocol, pulses } = body;

  /* ===== HEARTBEAT STATUS ===== */
  if (action === "status") {
    state.online = true;
    state.lastSeen = nowISO();
    state.network = network || "4g_lte";
    lastUpdate = Date.now();
    return res.status(200).json({
      ok: true,
      status: state,
      serverTime: nowISO()
    });
  }

  /* ===== REMOTE OPEN (dari HP) ===== */
  if (action === "open") {
    state.online = true;
    state.lastSeen = nowISO();
    state.doorOpen = true;
    state.pendingOpen = true;
    state.lastAction = "remote_open";
    state.source = source || "hp_remote";
    state.network = network || "4g";
    pushHistory({ type: "open", source: state.source, timestamp: nowISO() });
    return res.status(200).json({
      ok: true,
      message: "Perintah buka pintu dikirim",
      doorOpen: true,
      pendingOpen: true,
      timestamp: nowISO()
    });
  }

  /* ===== REMOTE CLOSE (dari HP) ===== */
  if (action === "close") {
    state.online = true;
    state.lastSeen = nowISO();
    state.doorOpen = false;
    state.pendingOpen = false;
    state.lastAction = "remote_close";
    state.source = source || "hp_remote";
    state.network = network || "4g";
    pushHistory({ type: "close", source: state.source, timestamp: nowISO() });
    return res.status(200).json({
      ok: true,
      message: "Perintah tutup pintu dikirim",
      doorOpen: false,
      timestamp: nowISO()
    });
  }

  /* ===== UID / NFC ===== */
  if (uid) {
    const clean = cleanUid(uid);
    const granted = isUidAllowed(clean);

    state.online = true;
    state.lastSeen = nowISO();
    state.lastUid = clean;
    state.doorOpen = granted;
    state.pendingOpen = granted;
    state.lastAction = granted ? "granted" : "denied";
    state.source = source || "esp32";
    state.network = network || "4g_lte";

    if (!granted) {
      if (!unknownDevices.find(c => c.uid === clean)) {
        unknownDevices.push({
          uid: clean,
          device: device || "unknown",
          detectedAt: nowISO(),
          source: state.source
        });
      }
    }

    pushHistory({
      type: "uid",
      uid: clean,
      granted,
      source: state.source,
      timestamp: nowISO()
    });

    return res.status(200).json({
      granted,
      uid: clean,
      category: granted ? "registered" : "unknown",
      relayTrigger: granted,
      device: device || "unknown",
      message: granted
        ? "Akses diterima — pintu/relay terbuka"
        : "Akses ditolak — UID tidak terdaftar",
      timestamp: nowISO()
    });
  }

  /* ===== RF REMOTE (freq + code) ===== */
  if (freq && code) {
    const f = Number(freq);
    const c = cleanCode(code);
    const granted = isRfAllowed(f, c);

    const entry = {
      freq: f,
      code: c,
      bits: bits || null,
      protocol: protocol || "unknown",
      pulses: Array.isArray(pulses) ? pulses.slice(0, 64) : null,
      pulseCount: Array.isArray(pulses) ? pulses.length : 0,
      device: device || "unknown",
      source: source || "esp32_rf",
      granted,
      inAllowedFreqs: ALLOWED_FREQS.includes(f),
      timestamp: nowISO()
    };

    rfLog.push(entry);
    if (rfLog.length > 100) rfLog.shift();

    state.online = true;
    state.lastSeen = nowISO();
    state.rfLast = entry;
    state.doorOpen = granted;
    state.pendingOpen = granted;
    state.lastAction = granted ? "rf_granted" : "rf_denied";
    state.source = source || "esp32_rf";
    state.network = network || "4g_lte";

    pushHistory({
      type: "rf",
      freq: f,
      code: c,
      granted,
      protocol: entry.protocol,
      source: state.source,
      timestamp: nowISO()
    });

    return res.status(200).json({
      granted,
      category: granted ? "registered" : "unknown",
      relayTrigger: granted,
      message: granted
        ? `Remote ${f}MHz ${c} DITERIMA ✅ — Relay aktif`
        : `Remote ${f}MHz ${c} terdeteksi ❌ — belum terdaftar`,
      data: entry,
      serverTime: nowISO()
    });
  }

  return res.status(400).json({ error: "Permintaan tidak valid" });
}
