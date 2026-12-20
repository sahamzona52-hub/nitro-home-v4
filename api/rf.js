// api/rf.js
// Menyimpan remote terdaftar & log realtime.
// Endpoint:
//  GET  /api/rf                 → status scanner + log + registered
//  POST /api/rf { action:"scan_start"|"scan_stop" }
//  POST /api/rf { freq, code, bits, pulses, protocol, device, source }
//  POST /api/rf { action:"register", freq, code, name }
//  POST /api/rf { action:"unregister", freq, code }

let registered = [
  // Remote contoh — bisa diubah via UI / register
  { freq: 433, code: "0x1A2B3C", name: "Remote Motor Utama", addedAt: new Date().toISOString() }
];

let rfLog = [];
let lastRf = null;
let scannerActive = false;
let scannerStartedAt = null;

const ALLOWED_FREQS = [315, 433, 868, 915];

function now() { return new Date().toISOString(); }
function cleanCode(c) { return String(c || "").toUpperCase().trim(); }

function isAllowed(freq, code) {
  return registered.some(r => r.freq === Number(freq) && cleanCode(r.code) === cleanCode(code));
}

export default function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "GET") {
    return res.status(200).json({
      scannerActive,
      scannerStartedAt,
      total: rfLog.length,
      last: lastRf,
      log: rfLog.slice(-50),
      registered,
      serverTime: now()
    });
  }

  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const body = req.body || {};
  const { action, freq, code, bits, pulses, protocol, device, source, name } = body;

  /* ===== SCANNER CONTROL ===== */
  if (action === "scan_start") {
    scannerActive = true;
    scannerStartedAt = now();
    return res.status(200).json({ ok: true, scannerActive, startedAt: scannerStartedAt });
  }
  if (action === "scan_stop") {
    scannerActive = false;
    scannerStartedAt = null;
    return res.status(200).json({ ok: true, scannerActive });
  }

  /* ===== REGISTER REMOTE BARU ===== */
  if (action === "register") {
    if (!freq || !code) return res.status(400).json({ error: "freq & code wajib" });
    const key = `${Number(freq)}:${cleanCode(code)}`;
    if (!registered.find(r => `${r.freq}:${cleanCode(r.code)}` === key)) {
      registered.push({
        freq: Number(freq),
        code: cleanCode(code),
        name: name || "Remote Baru",
        addedAt: now()
      });
    }
    return res.status(200).json({ ok: true, registered });
  }

  if (action === "unregister") {
    if (!freq || !code) return res.status(400).json({ error: "freq & code wajib" });
    registered = registered.filter(r => !(r.freq === Number(freq) && cleanCode(r.code) === cleanCode(code)));
    return res.status(200).json({ ok: true, registered });
  }

  /* ===== REMOTE RF MASUK DARI ESP32 ===== */
  if (!freq || !code) return res.status(400).json({ error: "freq & code wajib untuk log RF" });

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
    timestamp: now()
  };

  rfLog.push(entry);
  if (rfLog.length > 200) rfLog.shift();
  lastRf = entry;

  return res.status(200).json({
    granted,
    category: granted ? "registered" : "unknown",
    message: granted
      ? `Remote ${f}MHz dikenali — pintu terbuka`
      : `Remote ${f}MHz tidak terdaftar (silakan register)`,
    data: entry,
    registered,
    serverTime: now()
  });
}
