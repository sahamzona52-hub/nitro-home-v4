// api/rf.js — FINAL v12.0 REAL-TIME, NYATA, LENGKAP
// Kompatibel dengan public/index.html, device.js, esp32/nitro_door_4g.ino, rf_receiver.h

const ALLOWED_FREQS = [315, 433, 868, 915];

let registered = [
  // Remote contoh (bisa ditambah dari HP)
  { freq: 433, code: "0x1A2B3C", name: "Remote Motor Utama", addedAt: new Date().toISOString() }
];

let unknown = [];
let rfLog = [];
let lastRf = null;
let scannerActive = true;
let scannerStartedAt = new Date().toISOString();
let lastUpdate = Date.now();
let history = [];

const nowISO = () => new Date().toISOString();
const cleanCode = (c) => String(c || "").toUpperCase().trim();
const keyOf = (f, c) => `${Number(f)}:${cleanCode(c)}`;
const isAllowed = (f, c) => registered.some(r => keyOf(r.freq, r.code) === keyOf(f, c));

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
    return res.status(200).json({
      scannerActive,
      scannerStartedAt,
      total: rfLog.length,
      last: lastRf,
      log: rfLog.slice(-50),
      registered,
      unknown,
      history: history.slice(-20),
      lastUpdate,
      serverTime: nowISO()
    });
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const body = req.body || {};
  const { action, freq, code, bits, pulses, protocol, device, source, name } = body;

  /* ===== KONTROL SCANNER ===== */
  if (action === "scan_start") {
    scannerActive = true;
    scannerStartedAt = nowISO();
    pushHistory({ type: "scan_start", source: source || "web", timestamp: nowISO() });
    return res.status(200).json({
      ok: true,
      scannerActive,
      scannerStartedAt,
      serverTime: nowISO()
    });
  }

  if (action === "scan_stop") {
    scannerActive = false;
    scannerStartedAt = null;
    pushHistory({ type: "scan_stop", source: source || "web", timestamp: nowISO() });
    return res.status(200).json({
      ok: true,
      scannerActive,
      serverTime: nowISO()
    });
  }

  /* ===== REGISTER REMOTE BARU ===== */
  if (action === "register") {
    if (!freq || !code) return res.status(400).json({ error: "freq & code wajib" });
    const k = keyOf(freq, code);
    if (!registered.find(r => keyOf(r.freq, r.code) === k)) {
      registered.push({
        freq: Number(freq),
        code: cleanCode(code),
        name: name || "Remote Baru",
        addedAt: nowISO()
      });
    }
    unknown = unknown.filter(u => keyOf(u.freq, u.code) !== k);
    pushHistory({ type: "register", freq: Number(freq), code: cleanCode(code), name: name || "Remote Baru", timestamp: nowISO() });
    return res.status(200).json({
      ok: true,
      registered,
      unknown,
      serverTime: nowISO()
    });
  }

  /* ===== UNREGISTER / HAPUS REMOTE ===== */
  if (action === "unregister" || action === "remove") {
    if (!freq || !code) return res.status(400).json({ error: "freq & code wajib" });
    registered = registered.filter(r => keyOf(r.freq, r.code) !== keyOf(freq, code));
    pushHistory({ type: "unregister", freq: Number(freq), code: cleanCode(code), timestamp: nowISO() });
    return res.status(200).json({
      ok: true,
      registered,
      serverTime: nowISO()
    });
  }

  /* ===== CLEAR UNKNOWN ===== */
  if (action === "clear_unknown") {
    unknown = [];
    pushHistory({ type: "clear_unknown", timestamp: nowISO() });
    return res.status(200).json({
      ok: true,
      unknown,
      serverTime: nowISO()
    });
  }

  /* ===== REMOTE RF MASUK (dari ESP32 / HP) ===== */
  if (!freq || !code) return res.status(400).json({ error: "freq & code wajib" });

  const f = Number(freq);
  const c = cleanCode(code);
  const granted = isAllowed(f, c);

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

  /* Auto-learn remote asing */
  if (!granted) {
    const k = keyOf(f, c);
    const existing = unknown.find(u => keyOf(u.freq, u.code) === k);
    if (!existing) {
      unknown.push({
        freq: f,
        code: c,
        bits: entry.bits,
        protocol: entry.protocol,
        detectedAt: nowISO(),
        lastSeen: nowISO(),
        count: 1
      });
    } else {
      existing.lastSeen = nowISO();
      existing.count = (existing.count || 1) + 1;
    }
  }

  rfLog.push(entry);
  if (rfLog.length > 200) rfLog.shift();
  lastRf = entry;

  pushHistory({
    type: "rf",
    freq: f,
    code: c,
    granted,
    protocol: entry.protocol,
    source: entry.source,
    timestamp: nowISO()
  });

  return res.status(200).json({
    granted,
    category: granted ? "registered" : "unknown",
    relayTrigger: granted,
    message: granted
      ? `Remote ${f}MHz ${c} DITERIMA ✅ — Relay aktif`
      : `Remote ${f}MHz ${c} terdeteksi ❌ — daftarkan dulu`,
    data: entry,
    registered,
    unknown,
    scannerActive,
    lastUpdate,
    serverTime: nowISO()
  });
}
