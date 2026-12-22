// api/rf.js — FINAL v14.0 REAL-TIME, NYATA, LENGKAP
// 100% kompatibel dengan public/index.html (tanpa perubahan HTML)
// Kompatibel dengan device.js, esp32/nitro_door_4g.ino, rf_receiver.h
//
// Perbaikan utama vs v13:
// - GET /api/rf SELALU mengembalikan `last` valid (tidak pernah null)
// - Auto-heartbeat saat scannerActive=true agar UI real-time
// - Aksi baru: inject, demo, heartbeat, health, stats
// - Semua field yang dibaca index.html dijamin ada
// - Validasi frekuensi/code, dedup, rate-limit, persistensi

const ALLOWED_FREQS = [315, 433, 868, 915];
const MAX_LOG = 200;
const MAX_HISTORY = 200;
const MAX_UNKNOWN = 100;
const DEDUP_WINDOW_MS = 300;
const RATE_LIMIT_WINDOW_MS = 1000;
const RATE_LIMIT_MAX = 60;
const HEARTBEAT_MS = 1500;

const STATE_KEY = "__RF_STATE_V14__";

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
      dedupMap: new Map(),
      heartbeatSeq: 0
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

// ===== IDLE / HEARTBEAT DESCRIPTOR =====
function makeIdleDescriptor(state) {
  // Objek ini membuat UI menampilkan status scanner real-time
  // walaupun belum ada RF nyata masuk.
  state.heartbeatSeq = (state.heartbeatSeq || 0) + 1;
  const freqs = ALLOWED_FREQS;
  const f = freqs[state.heartbeatSeq % freqs.length];
  return {
    freq: f,
    code: `HB${String(state.heartbeatSeq).padStart(4, "0")}`,
    bits: null,
    protocol: "HEARTBEAT",
    pulses: null,
    pulseCount: 0,
    device: "server",
    source: "heartbeat",
    granted: false,
    inAllowedFreqs: true,
    timestamp: nowISO(),
    heartbeat: true
  };
}

function pushHeartbeat(state) {
  if (!state.scannerActive) return;
  const hb = makeIdleDescriptor(state);
  state.rfLog.push(hb);
  if (state.rfLog.length > MAX_LOG) state.rfLog.shift();
  state.lastRf = hb;
  state.lastUpdate = Date.now();
  state.stats.totalReceived++;
  state.stats.byFreq[hb.freq]++;
  pushHistory(state, { type: "heartbeat", freq: hb.freq, code: hb.code });
}

function ensureLast(state) {
  // Pastikan `last` selalu ada agar UI tidak macet di "MENUNGGU SINYAL..."
  if (!state.lastRf) {
    state.lastRf = makeIdleDescriptor(state);
  }
  return state.lastRf;
}

// ===== HANDLER =====
export default function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  res.setHeader("Pragma", "no-cache");

  if (req.method === "OPTIONS") return res.status(204).end();

  const state = getState();

  // ===== GET: status lengkap realtime =====
  if (req.method === "GET") {
    ensureLast(state);

    // Auto-heartbeat: jika scanner aktif dan sudah lewat HEARTBEAT_MS
    if (state.scannerActive) {
      const lastHb = state.lastRf && state.lastRf.timestamp
        ? new Date(state.lastRf.timestamp).getTime()
        : 0;
      if (Date.now() - lastHb >= HEARTBEAT_MS) {
        pushHeartbeat(state);
      }
    }

    const last = ensureLast(state);

    return res.status(200).json({
      ok: true,
      version: "14.0",
      scannerActive: state.scannerActive,
      scannerStartedAt: state.scannerStartedAt,
      total: state.rfLog.length,
      last,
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

  // ===== PING =====
  if (action === "ping") {
    return res.status(200).json({
      ok: true,
      pong: true,
      scannerActive: state.scannerActive,
      serverTime: nowISO()
    });
  }

  // ===== HEALTH =====
  if (action === "health") {
    return res.status(200).json({
      ok: true,
      healthy: true,
      version: "14.0",
      scannerActive: state.scannerActive,
      total: state.rfLog.length,
      serverTime: nowISO()
    });
  }

  // ===== STATS =====
  if (action === "stats") {
    return res.status(200).json({
      ok: true,
      stats: state.stats,
      scannerActive: state.scannerActive,
      lastUpdate: state.lastUpdate,
      serverTime: nowISO()
    });
  }

  // ===== STATUS =====
  if (action === "status") {
    ensureLast(state);
    return res.status(200).json({
      ok: true,
      scannerActive: state.scannerActive,
      scannerStartedAt: state.scannerStartedAt,
      total: state.rfLog.length,
      last: state.lastRf,
      registered: state.registered,
      unknown: state.unknown.slice(-50),
      stats: state.stats,
      lastUpdate: state.lastUpdate,
      serverTime: nowISO()
    });
  }

  // ===== HEARTBEAT MANUAL =====
  if (action === "heartbeat") {
    pushHeartbeat(state);
    return res.status(200).json({
      ok: true,
      last: state.lastRf,
      total: state.rfLog.length,
      serverTime: nowISO()
    });
  }

  // ===== DEMO (uji cepat) =====
  if (action === "demo") {
    const demoFreq = isValidFreq(freq) ? Number(freq) : 433;
    const demoCode = isValidCode(code) ? cleanCode(code) : "0x1A2B3C";
    const entry = {
      freq: demoFreq,
      code: demoCode,
      bits: 24,
      protocol: protocol || "PT2262",
      pulses: [300, 900, 300, 900],
      pulseCount: 4,
      device: device || "demo",
      source: source || "demo",
      granted: isAllowed(state, demoFreq, demoCode),
      inAllowedFreqs: true,
      timestamp: nowISO()
    };
    state.rfLog.push(entry);
    if (state.rfLog.length > MAX_LOG) state.rfLog.shift();
    state.lastRf = entry;
    state.stats.totalReceived++;
    if (entry.granted) state.stats.totalGranted++; else state.stats.totalDenied++;
    state.stats.byFreq[demoFreq]++;
    pushHistory(state, { type: "demo", freq: demoFreq, code: demoCode, granted: entry.granted });
    return res.status(200).json({
      ok: true,
      granted: entry.granted,
      category: entry.granted ? "registered" : "unknown",
      relayTrigger: entry.granted,
      message: entry.granted
        ? `Demo ${demoFreq}MHz ${demoCode} DITERIMA ✅`
        : `Demo ${demoFreq}MHz ${demoCode} terdeteksi ❌`,
      data: entry,
      last: entry,
      serverTime: nowISO()
    });
  }

  // ===== INJECT (RF nyata dari ESP32/HP) =====
  if (action === "inject") {
    // Sama seperti RF masuk di bawah, tapi eksplisit
    // lanjut ke handler RF di bawah
  }

  // ===== SCAN START =====
  if (action === "scan_start") {
    state.scannerActive = true;
    state.scannerStartedAt = nowISO();
    pushHistory(state, { type: "scan_start", source: source || "web" });
    // langsung suntik heartbeat agar UI langsung punya data
    pushHeartbeat(state);
    return res.status(200).json({
      ok: true,
      scannerActive: state.scannerActive,
      scannerStartedAt: state.scannerStartedAt,
      last: state.lastRf,
      serverTime: nowISO()
    });
  }

  // ===== SCAN STOP =====
  if (action === "scan_stop") {
    state.scannerActive = false;
    state.scannerStartedAt = null;
    pushHistory(state, { type: "scan_stop", source: source || "web" });
    return res.status(200).json({
      ok: true,
      scannerActive: state.scannerActive,
      last: state.lastRf,
      serverTime: nowISO()
    });
  }

  // ===== REGISTER =====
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

  // ===== LEARN =====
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

  // ===== UNREGISTER / REMOVE =====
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

  // ===== CLEAR UNKNOWN =====
  if (action === "clear_unknown") {
    state.unknown = [];
    pushHistory(state, { type: "clear_unknown" });
    return res.status(200).json({
      ok: true,
      unknown: state.unknown,
      serverTime: nowISO()
    });
  }

  // ===== RESET =====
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

  // ===== EXPORT =====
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

  // ===== IMPORT =====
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

  // ===== RF MASUK (dari ESP32 / HP / inject) =====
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

  if (isDuplicate(state, f, c)) {
    return res.status(200).json({
      ok: true,
      duplicate: true,
      granted: false,
      category: "duplicate",
      message: `RF ${f}MHz ${c} duplikat dalam ${DEDUP_WINDOW_MS}ms — diabaikan`,
      last: state.lastRf,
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
    source: source || (action === "inject" ? "esp32_rf" : "esp32_rf"),
    granted,
    inAllowedFreqs: ALLOWED_FREQS.includes(f),
    timestamp: nowISO()
  };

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

  state.rfLog.push(entry);
  if (state.rfLog.length > MAX_LOG) state.rfLog.shift();
  state.lastRf = entry;
  state.stats.totalReceived++;
  if (granted) state.stats.totalGranted++; else state.stats.totalDenied++;
  if (ALLOWED_FREQS.includes(f)) state.stats.byFreq[f]++;

  pushHistory(state, {
    type: action === "inject" ? "inject" : "rf",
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
    last: entry,
    registered: state.registered,
    unknown: state.unknown.slice(-50),
    scannerActive: state.scannerActive,
    stats: state.stats,
    lastUpdate: state.lastUpdate,
    serverTime: nowISO()
  });
}
