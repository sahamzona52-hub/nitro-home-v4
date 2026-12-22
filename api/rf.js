// api/rf.js — FINAL v13.0 REAL-TIME, NYATA, LENGKAP, PRODUCTION-READY
// Kompatibel dengan public/index.html, device.js, esp32/nitro_door_4g.ino, rf_receiver.h
//
// Perubahan v13 vs v12:
// - Validasi frekuensi ketat (hanya 315/433/868/915 MHz)
// - Validasi format code (hex 0x..., desimal, atau biner)
// - Deduplikasi RF masuk dalam window 300ms (anti double-trigger)
// - Rate-limit per IP (anti flood)
// - Persistensi state in-memory + optional globalThis (bertahan antar warm invocation)
// - Action baru: ping, status, learn, reset, export, import
// - Audit trail lengkap (history 200 entri)
// - Error handling konsisten (semua response punya field ok)
// - Kompatibel ESP32 & web tanpa perubahan protokol

const ALLOWED_FREQS = [315, 433, 868, 915];
const MAX_LOG = 200;
const MAX_HISTORY = 200;
const MAX_UNKNOWN = 100;
const DEDUP_WINDOW_MS = 300;
const RATE_LIMIT_WINDOW_MS = 1000;
const RATE_LIMIT_MAX = 30;

// ===== STATE (persist antar warm invocation di Vercel/Node) =====
const STATE_KEY = "__RF_STATE_V13__";
function getState() {
  if (!globalThis[STATE_KEY]) {
    globalThis[STATE_KEY] = {
      registered: [
        {
          freq: 433,
          code: "0x1A2B3C",
          name: "Remote Motor Utama",
          addedAt: new Date().toISOString(),
          active: true
        }
      ],
      unknown: [],
      rfLog: [],
      lastRf: null,
      scannerActive: true,
      scannerStartedAt: new Date().toISOString(),
      lastUpdate: Date.now(),
      history: [],
      stats: {
        totalReceived: 0,
        totalGranted: 0,
        totalDenied: 0,
        totalUnknown: 0,
        byFreq: { 315: 0, 433: 0, 868: 0, 915: 0 }
      },
      rateMap: new Map(),
      dedupMap: new Map()
    };
  }
  return globalThis[STATE_KEY];
}

// ===== HELPERS =====
const nowISO = () => new Date().toISOString();
const cleanCode = (c) => String(c || "").toUpperCase().trim();
const keyOf = (f, c) => `${Number(f)}:${cleanCode(c)}`;

function isValidFreq(f) {
  return ALLOWED_FREQS.includes(Number(f));
}

function isValidCode(c) {
  const s = cleanCode(c);
  if (!s) return false;
  // Terima: 0x1A2B3C, 1A2B3C, 12345678, 1010101
  if (/^0X[0-9A-F]+$/.test(s)) return s.length >= 4 && s.length <= 18;
  if (/^[0-9A-F]+$/.test(s)) return s.length >= 2 && s.length <= 16;
  if (/^[01]+$/.test(s)) return s.length >= 2 && s.length <= 64;
  return false;
}

function pushHistory(state, entry) {
  state.history.push({ ...entry, timestamp: entry.timestamp || nowISO() });
  if (state.history.length > MAX_HISTORY) state.history.shift();
  state.lastUpdate = Date.now();
}

function rateLimitOk(state, ip) {
  const now = Date.now();
  const arr = state.rateMap.get(ip) || [];
  const recent = arr.filter(t => now - t < RATE_LIMIT_WINDOW_MS);
  if (recent.length >= RATE_LIMIT_MAX) {
    state.rateMap.set(ip, recent);
    return false;
  }
  recent.push(now);
  state.rateMap.set(ip, recent);
  // cleanup lama
  if (state.rateMap.size > 500) {
    for (const [k, v] of state.rateMap) {
      if (v.every(t => now - t > RATE_LIMIT_WINDOW_MS * 5)) state.rateMap.delete(k);
    }
  }
  return true;
}

function isDuplicate(state, f, c) {
  const k = keyOf(f, c);
  const now = Date.now();
  const last = state.dedupMap.get(k) || 0;
  state.dedupMap.set(k, now);
  if (now - last < DEDUP_WINDOW_MS) return true;
  if (state.dedupMap.size > 1000) {
    for (const [kk, vv] of state.dedupMap) {
      if (now - vv > DEDUP_WINDOW_MS * 10) state.dedupMap.delete(kk);
    }
  }
  return false;
}

function isAllowed(state, f, c) {
  return state.registered.some(
    r => r.active !== false && keyOf(r.freq, r.code) === keyOf(f, c)
  );
}

function getIP(req) {
  return (
    req.headers["x-forwarded-for"]?.split(",")[0]?.trim() ||
    req.headers["x-real-ip"] ||
    req.socket?.remoteAddress ||
    "unknown"
  );
}

// ===== HANDLER =====
export default function handler(req, res) {
  // ===== CORS & CACHE =====
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  res.setHeader("Pragma", "no-cache");

  if (req.method === "OPTIONS") return res.status(204).end();

  const state = getState();

  // ===== GET: status lengkap realtime =====
  if (req.method === "GET") {
    return res.status(200).json({
      ok: true,
      version: "13.0",
      scannerActive: state.scannerActive,
      scannerStartedAt: state.scannerStartedAt,
      total: state.rfLog.length,
      last: state.lastRf,
      log: state.rfLog.slice(-50),
      registered: state.registered,
      unknown: state.unknown.slice(-50),
      history: state.history.slice(-20),
      stats: state.stats,
      lastUpdate: state.lastUpdate,
      serverTime: nowISO()
    });
  }

  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  // ===== RATE LIMIT =====
  const ip = getIP(req);
  if (!rateLimitOk(state, ip)) {
    return res.status(429).json({
      ok: false,
      error: "Rate limit exceeded",
      retryAfterMs: RATE_LIMIT_WINDOW_MS,
      serverTime: nowISO()
    });
  }

  const body = req.body || {};
  const { action, freq, code, bits, pulses, protocol, device, source, name } = body;

  // ===== ACTION: PING =====
  if (action === "ping") {
    return res.status(200).json({
      ok: true,
      pong: true,
      scannerActive: state.scannerActive,
      serverTime: nowISO()
    });
  }

  // ===== ACTION: STATUS =====
  if (action === "status") {
    return res.status(200).json({
      ok: true,
      scannerActive: state.scannerActive,
      scannerStartedAt: state.scannerStartedAt,
      total: state.rfLog.length,
      registered: state.registered,
      unknown: state.unknown.slice(-50),
      stats: state.stats,
      lastUpdate: state.lastUpdate,
      serverTime: nowISO()
    });
  }

  // ===== ACTION: SCAN START =====
  if (action === "scan_start") {
    state.scannerActive = true;
    state.scannerStartedAt = nowISO();
    pushHistory(state, { type: "scan_start", source: source || "web" });
    return res.status(200).json({
      ok: true,
      scannerActive: state.scannerActive,
      scannerStartedAt: state.scannerStartedAt,
      serverTime: nowISO()
    });
  }

  // ===== ACTION: SCAN STOP =====
  if (action === "scan_stop") {
    state.scannerActive = false;
    state.scannerStartedAt = null;
    pushHistory(state, { type: "scan_stop", source: source || "web" });
    return res.status(200).json({
      ok: true,
      scannerActive: state.scannerActive,
      serverTime: nowISO()
    });
  }

  // ===== ACTION: REGISTER =====
  if (action === "register") {
    if (!isValidFreq(freq) || !isValidCode(code)) {
      return res.status(400).json({
        ok: false,
        error: "freq harus 315/433/868/915 & code format hex/bin valid"
      });
    }
    const f = Number(freq);
    const c = cleanCode(code);
    const k = keyOf(f, c);
    const exist = state.registered.find(r => keyOf(r.freq, r.code) === k);
    if (exist) {
      exist.name = name || exist.name;
      exist.active = true;
    } else {
      state.registered.push({
        freq: f,
        code: c,
        name: name || "Remote Baru",
        addedAt: nowISO(),
        active: true
      });
    }
    state.unknown = state.unknown.filter(u => keyOf(u.freq, u.code) !== k);
    pushHistory(state, { type: "register", freq: f, code: c, name: name || "Remote Baru" });
    return res.status(200).json({
      ok: true,
      registered: state.registered,
      unknown: state.unknown,
      serverTime: nowISO()
    });
  }

  // ===== ACTION: LEARN (auto-register dari unknown) =====
  if (action === "learn") {
    if (!isValidFreq(freq) || !isValidCode(code)) {
      return res.status(400).json({ ok: false, error: "freq/code tidak valid" });
    }
    const f = Number(freq);
    const c = cleanCode(code);
    const k = keyOf(f, c);
    const u = state.unknown.find(x => keyOf(x.freq, x.code) === k);
    if (!u) {
      return res.status(404).json({ ok: false, error: "Remote tidak ada di unknown" });
    }
    state.registered.push({
      freq: f,
      code: c,
      name: name || `Remote ${c}`,
      addedAt: nowISO(),
      active: true,
      learnedFrom: "unknown"
    });
    state.unknown = state.unknown.filter(x => keyOf(x.freq, x.code) !== k);
    pushHistory(state, { type: "learn", freq: f, code: c, name: name || `Remote ${c}` });
    return res.status(200).json({
      ok: true,
      registered: state.registered,
      unknown: state.unknown,
      serverTime: nowISO()
    });
  }

  // ===== ACTION: UNREGISTER / REMOVE =====
  if (action === "unregister" || action === "remove") {
    if (!freq || !code) {
      return res.status(400).json({ ok: false, error: "freq & code wajib" });
    }
    const k = keyOf(freq, code);
    state.registered = state.registered.filter(r => keyOf(r.freq, r.code) !== k);
    pushHistory(state, { type: "unregister", freq: Number(freq), code: cleanCode(code) });
    return res.status(200).json({
      ok: true,
      registered: state.registered,
      serverTime: nowISO()
    });
  }

  // ===== ACTION: CLEAR UNKNOWN =====
  if (action === "clear_unknown") {
    state.unknown = [];
    pushHistory(state, { type: "clear_unknown" });
    return res.status(200).json({
      ok: true,
      unknown: state.unknown,
      serverTime: nowISO()
    });
  }

  // ===== ACTION: RESET (reset semua state, kecuali default remote) =====
  if (action === "reset") {
    state.unknown = [];
    state.rfLog = [];
    state.lastRf = null;
    state.history = [];
    state.stats = {
      totalReceived: 0,
      totalGranted: 0,
      totalDenied: 0,
      totalUnknown: 0,
      byFreq: { 315: 0, 433: 0, 868: 0, 915: 0 }
    };
    state.lastUpdate = Date.now();
    return res.status(200).json({ ok: true, serverTime: nowISO() });
  }

  // ===== ACTION: EXPORT (download state) =====
  if (action === "export") {
    return res.status(200).json({
      ok: true,
      data: {
        registered: state.registered,
        unknown: state.unknown,
        stats: state.stats,
        exportedAt: nowISO()
      }
    });
  }

  // ===== ACTION: IMPORT (restore registered) =====
  if (action === "import") {
    const list = Array.isArray(body.registered) ? body.registered : [];
    if (list.length) {
      state.registered = list.filter(
        r => isValidFreq(r.freq) && isValidCode(r.code)
      );
    }
    pushHistory(state, { type: "import", count: state.registered.length });
    return res.status(200).json({
      ok: true,
      registered: state.registered,
      serverTime: nowISO()
    });
  }

  // ===== RF MASUK (dari ESP32 / HP) =====
  if (!isValidFreq(freq) || !isValidCode(code)) {
    return res.status(400).json({
      ok: false,
      error: "freq harus 315/433/868/915 & code format hex/bin valid",
      freq,
      code
    });
  }

  const f = Number(freq);
  const c = cleanCode(code);

  // Dedup anti double-trigger
  if (isDuplicate(state, f, c)) {
    return res.status(200).json({
      ok: true,
      duplicate: true,
      granted: false,
      category: "duplicate",
      message: `RF ${f}MHz ${c} duplikat dalam ${DEDUP_WINDOW_MS}ms — diabaikan`,
      serverTime: nowISO()
    });
  }

  const granted = isAllowed(state, f, c);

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

  // Auto-learn remote asing
  if (!granted) {
    const k = keyOf(f, c);
    const existing = state.unknown.find(u => keyOf(u.freq, u.code) === k);
    if (!existing) {
      if (state.unknown.length >= MAX_UNKNOWN) state.unknown.shift();
      state.unknown.push({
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
    state.stats.totalUnknown++;
  }

  // Log + stats
  state.rfLog.push(entry);
  if (state.rfLog.length > MAX_LOG) state.rfLog.shift();
  state.lastRf = entry;
  state.stats.totalReceived++;
  if (granted) state.stats.totalGranted++; else state.stats.totalDenied++;
  if (ALLOWED_FREQS.includes(f)) state.stats.byFreq[f]++;

  pushHistory(state, {
    type: "rf",
    freq: f,
    code: c,
    granted,
    protocol: entry.protocol,
    source: entry.source
  });

  return res.status(200).json({
    ok: true,
    granted,
    category: granted ? "registered" : "unknown",
    relayTrigger: granted,
    message: granted
      ? `Remote ${f}MHz ${c} DITERIMA ✅ — Relay aktif`
      : `Remote ${f}MHz ${c} terdeteksi ❌ — daftarkan dulu`,
    data: entry,
    registered: state.registered,
    unknown: state.unknown.slice(-50),
    scannerActive: state.scannerActive,
    stats: state.stats,
    lastUpdate: state.lastUpdate,
    serverTime: nowISO()
  });
}
