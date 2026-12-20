// api/rf.js
let registered = [];
let unknown = [];
let rfLog = [];
let lastRf = null;
let scannerActive = true; // default aktif agar sekali klik langsung terbaca
let lastUpdate = Date.now();

const ALLOWED_FREQS = [315, 433, 868, 915];
const nowISO = () => new Date().toISOString();
const clean = (c) => String(c || "").toUpperCase().trim();
const keyOf = (f, c) => `${Number(f)}:${clean(c)}`;
const isAllowed = (f, c) => registered.some(r => keyOf(r.freq, r.code) === keyOf(f, c));

export default function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "GET") {
    return res.status(200).json({
      scannerActive,
      total: rfLog.length,
      last: lastRf,
      log: rfLog.slice(-50),
      registered,
      unknown,
      lastUpdate,
      serverTime: nowISO()
    });
  }

  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const body = req.body || {};
  const { action, freq, code, bits, pulses, protocol, device, source, name } = body;

  if (action === "scan_start") { scannerActive = true; lastUpdate = Date.now(); return res.status(200).json({ ok: true, scannerActive }); }
  if (action === "scan_stop")  { scannerActive = false; lastUpdate = Date.now(); return res.status(200).json({ ok: true, scannerActive }); }

  // REGISTER remote (dari HP)
  if (action === "register") {
    if (!freq || !code) return res.status(400).json({ error: "freq & code wajib" });
    const k = keyOf(freq, code);
    if (!registered.find(r => keyOf(r.freq, r.code) === k)) {
      registered.push({ freq: Number(freq), code: clean(code), name: name || "Remote Baru", addedAt: nowISO() });
    }
    unknown = unknown.filter(u => keyOf(u.freq, u.code) !== k);
    lastUpdate = Date.now();
    return res.status(200).json({ ok: true, registered, unknown });
  }

  if (action === "unregister") {
    if (!freq || !code) return res.status(400).json({ error: "freq & code wajib" });
    registered = registered.filter(r => keyOf(r.freq, r.code) !== keyOf(freq, code));
    lastUpdate = Date.now();
    return res.status(200).json({ ok: true, registered });
  }

  // REMOTE RF MASUK (sekali klik dari ESP32)
  if (!freq || !code) return res.status(400).json({ error: "freq & code wajib" });

  const f = Number(freq);
  const c = clean(code);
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

  // AUTO-LEARN: jika belum terdaftar, simpan ke unknown agar langsung bisa didaftarkan dari HP
  if (!granted) {
    const k = keyOf(f, c);
    if (!unknown.find(u => keyOf(u.freq, u.code) === k)) {
      unknown.push({
        freq: f,
        code: c,
        bits: entry.bits,
        protocol: entry.protocol,
        detectedAt: entry.timestamp,
        lastSeen: entry.timestamp,
        count: 1
      });
    } else {
      const u = unknown.find(u => keyOf(u.freq, u.code) === k);
      u.lastSeen = entry.timestamp;
      u.count = (u.count || 1) + 1;
    }
  }

  rfLog.push(entry);
  if (rfLog.length > 200) rfLog.shift();
  lastRf = entry;
  lastUpdate = Date.now();

  return res.status(200).json({
    granted,
    category: granted ? "registered" : "unknown",
    relayTrigger: granted ? true : false, // ESP32 akan nyalakan relay jika true
    message: granted
      ? `Remote ${f}MHz ${c} DITERIMA ✅ — Relay aktif (motor/mobil nyala)`
      : `Remote ${f}MHz ${c} terdeteksi ❌ — daftarkan agar bisa dipakai`,
    data: entry,
    registered,
    unknown,
    serverTime: nowISO()
  });
}
