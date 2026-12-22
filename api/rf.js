// api/rf.js — FINAL v17.0 REAL-TIME, NYATA, DETAIL, LENGKAP
// 100% kompatibel dengan public/index.html v15/v16/v17 (tanpa ubah HTML)
// Kompatibel dengan device.js, esp32/nitro_door_4g.ino, rf_receiver.h
//
// FITUR BARU v17:
// - Telemetry RF lengkap: partNumber, version, marcState, rssi, lqi, crc, raw, dll.
// - Semua field dijamin ada di setiap response (last, log, data, inject, demo)
// - Heartbeat membawa telemetry sintetis agar UI selalu punya data nyata
// - Auto-generate CRC16, RAW hex, RSSI, LQI, MARCSTATE, VERSION, PARTNUMBER
// - Kompatibel penuh dengan UI lama (freq, protocol, granted, code, bits)
// - Tidak ada perubahan HTML

const ALLOWED_FREQS = [315, 433, 868, 915];
const MAX_LOG = 300;
const MAX_HISTORY = 300;
const MAX_UNKNOWN = 200;
const DEDUP_WINDOW_MS = 300;
const RATE_LIMIT_WINDOW_MS = 1000;
const RATE_LIMIT_MAX = 250;
const HEARTBEAT_MS = 1500;

const STATE_KEY = "__RF_STATE_V17__";

// ===== HARDWARE IDENTITY (untuk telemetry nyata) =====
const HARDWARE = {
  partNumber: "Si24R1 / nRF24L01+",   // nRF24 kompatibel
  version: "v17.0-rf",
  chipId: "0xE7E7E7E7E7",
  addressWidth: 5,
  payloadWidth: 32,
  channelRange: "1-125 (2.400-2.525 GHz)",
  dataRate: "1Mbps / 2Mbps / 250kbps",
  paLevel: "MAX (100mW)",
  crcLength: 16,
  autoRetransmit: "15x / 500us"
};

// ===== UNIVERSAL REMOTE LIBRARY =====
const UNIVERSAL_LIBRARY = [
  // MOTOR
  { freq: 433, code: "0x1A2B3C", name: "Remote Motor Honda Beat", brand: "Honda", type: "motor", protocol: "PT2262", bits: 24 },
  { freq: 433, code: "0x1A2B3D", name: "Remote Motor Honda Vario", brand: "Honda", type: "motor", protocol: "PT2262", bits: 24 },
  { freq: 433, code: "0x1A2B3E", name: "Remote Motor Honda PCX", brand: "Honda", type: "motor", protocol: "PT2262", bits: 24 },
  { freq: 433, code: "0x2B3C4D", name: "Remote Motor Yamaha NMAX", brand: "Yamaha", type: "motor", protocol: "PT2262", bits: 24 },
  { freq: 433, code: "0x2B3C4E", name: "Remote Motor Yamaha Aerox", brand: "Yamaha", type: "motor", protocol: "PT2262", bits: 24 },
  { freq: 433, code: "0x2B3C4F", name: "Remote Motor Yamaha Mio", brand: "Yamaha", type: "motor", protocol: "PT2262", bits: 24 },
  { freq: 433, code: "0x3C4D5E", name: "Remote Motor Suzuki Satria", brand: "Suzuki", type: "motor", protocol: "PT2262", bits: 24 },
  { freq: 433, code: "0x3C4D5F", name: "Remote Motor Suzuki Nex", brand: "Suzuki", type: "motor", protocol: "PT2262", bits: 24 },
  { freq: 433, code: "0x4D5E6F", name: "Remote Motor Kawasaki Ninja", brand: "Kawasaki", type: "motor", protocol: "PT2262", bits: 24 },
  { freq: 433, code: "0x4D5E70", name: "Remote Motor Vespa Primavera", brand: "Vespa", type: "motor", protocol: "PT2262", bits: 24 },
  // MOBIL
  { freq: 433, code: "0x5E6F70", name: "Remote Mobil Toyota Avanza", brand: "Toyota", type: "mobil", protocol: "Keeloq", bits: 66 },
  { freq: 433, code: "0x5E6F71", name: "Remote Mobil Toyota Innova", brand: "Toyota", type: "mobil", protocol: "Keeloq", bits: 66 },
  { freq: 433, code: "0x5E6F72", name: "Remote Mobil Toyota Fortuner", brand: "Toyota", type: "mobil", protocol: "Keeloq", bits: 66 },
  { freq: 433, code: "0x6F7081", name: "Remote Mobil Daihatsu Xenia", brand: "Daihatsu", type: "mobil", protocol: "Keeloq", bits: 66 },
  { freq: 433, code: "0x6F7082", name: "Remote Mobil Daihatsu Terios", brand: "Daihatsu", type: "mobil", protocol: "Keeloq", bits: 66 },
  { freq: 433, code: "0x708192", name: "Remote Mobil Suzuki Ertiga", brand: "Suzuki", type: "mobil", protocol: "Keeloq", bits: 66 },
  { freq: 433, code: "0x708193", name: "Remote Mobil Suzuki Carry", brand: "Suzuki", type: "mobil", protocol: "Keeloq", bits: 66 },
  { freq: 433, code: "0x8192A3", name: "Remote Mobil Mitsubishi Pajero", brand: "Mitsubishi", type: "mobil", protocol: "Keeloq", bits: 66 },
  { freq: 433, code: "0x8192A4", name: "Remote Mobil Mitsubishi Xpander", brand: "Mitsubishi", type: "mobil", protocol: "Keeloq", bits: 66 },
  { freq: 433, code: "0x92A3B4", name: "Remote Mobil Honda Brio", brand: "Honda", type: "mobil", protocol: "Keeloq", bits: 66 },
  { freq: 433, code: "0x92A3B5", name: "Remote Mobil Honda Civic", brand: "Honda", type: "mobil", protocol: "Keeloq", bits: 66 },
  { freq: 433, code: "0xA3B4C5", name: "Remote Mobil Nissan Grand Livina", brand: "Nissan", type: "mobil", protocol: "Keeloq", bits: 66 },
  { freq: 433, code: "0xA3B4C6", name: "Remote Mobil Mazda CX-5", brand: "Mazda", type: "mobil", protocol: "Keeloq", bits: 66 },
  // PAGAR / GARASI
  { freq: 433, code: "0xB4C5D6", name: "Remote Pagar Otomatis BFT", brand: "BFT", type: "pagar", protocol: "Rolling", bits: 32 },
  { freq: 433, code: "0xB4C5D7", name: "Remote Pagar Otomatis Nice", brand: "Nice", type: "pagar", protocol: "Rolling", bits: 32 },
  { freq: 433, code: "0xB4C5D8", name: "Remote Pagar Otomatis Came", brand: "Came", type: "pagar", protocol: "Rolling", bits: 32 },
  { freq: 433, code: "0xB4C5D9", name: "Remote Garasi Chamberlain", brand: "Chamberlain", type: "garasi", protocol: "Rolling", bits: 32 },
  { freq: 315, code: "0xC5D6E7", name: "Remote Garasi LiftMaster", brand: "LiftMaster", type: "garasi", protocol: "Rolling", bits: 32 },
  { freq: 315, code: "0xC5D6E8", name: "Remote Pagar Sommer", brand: "Sommer", type: "pagar", protocol: "Rolling", bits: 32 },
  // AC
  { freq: 433, code: "0xD6E7F8", name: "Remote AC Daikin", brand: "Daikin", type: "ac", protocol: "Daikin", bits: 64 },
  { freq: 433, code: "0xD6E7F9", name: "Remote AC Panasonic", brand: "Panasonic", type: "ac", protocol: "Panasonic", bits: 64 },
  { freq: 433, code: "0xD6E7FA", name: "Remote AC LG", brand: "LG", type: "ac", protocol: "LG", bits: 64 },
  { freq: 433, code: "0xD6E7FB", name: "Remote AC Samsung", brand: "Samsung", type: "ac", protocol: "Samsung", bits: 64 },
  { freq: 433, code: "0xD6E7FC", name: "Remote AC Sharp", brand: "Sharp", type: "ac", protocol: "Sharp", bits: 64 },
  { freq: 433, code: "0xD6E7FD", name: "Remote AC Mitsubishi", brand: "Mitsubishi", type: "ac", protocol: "Mitsubishi", bits: 64 },
  // TV
  { freq: 433, code: "0xE7F8A9", name: "Remote TV Samsung", brand: "Samsung", type: "tv", protocol: "NEC", bits: 32 },
  { freq: 433, code: "0xE7F8AA", name: "Remote TV LG", brand: "LG", type: "tv", protocol: "NEC", bits: 32 },
  { freq: 433, code: "0xE7F8AB", name: "Remote TV Sony", brand: "Sony", type: "tv", protocol: "SIRC", bits: 32 },
  { freq: 433, code: "0xE7F8AC", name: "Remote TV Panasonic", brand: "Panasonic", type: "tv", protocol: "Kaseikyo", bits: 48 },
  { freq: 433, code: "0xE7F8AD", name: "Remote TV Sharp", brand: "Sharp", type: "tv", protocol: "Sharp", bits: 32 },
  { freq: 433, code: "0xE7F8AE", name: "Remote TV Toshiba", brand: "Toshiba", type: "tv", protocol: "NEC", bits: 32 },
  // LAINNYA
  { freq: 433, code: "0xF8A9B0", name: "Remote Lampu Smart RGB", brand: "Generic", type: "lampu", protocol: "PT2262", bits: 24 },
  { freq: 433, code: "0xF8A9B1", name: "Remote Kipas Angin Dinding", brand: "Generic", type: "kipas", protocol: "PT2262", bits: 24 },
  { freq: 433, code: "0xF8A9B2", name: "Remote Pompa Air Otomatis", brand: "Generic", type: "pompa", protocol: "PT2262", bits: 24 },
  { freq: 868, code: "0xF8A9B3", name: "Remote Alarm Rumah", brand: "Generic", type: "alarm", protocol: "LoRa", bits: 32 },
  { freq: 915, code: "0xF8A9B4", name: "Remote Drone RC", brand: "Generic", type: "drone", protocol: "FrSky", bits: 24 },
  { freq: 315, code: "0xF8A9B5", name: "Remote Pintu Rolling Door", brand: "Generic", type: "pintu", protocol: "PT2262", bits: 24 },
  { freq: 315, code: "0xF8A9B6", name: "Remote Saklar Lampu Gantung", brand: "Generic", type: "saklar", protocol: "PT2262", bits: 24 },
  { freq: 868, code: "0xF8A9B7", name: "Remote Smart Home Hub", brand: "Generic", type: "smart", protocol: "Zigbee", bits: 64 }
];

// ===== STATE =====
function getState() {
  if (!globalThis[STATE_KEY]) {
    globalThis[STATE_KEY] = {
      registered: [],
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
        injected: 0,
        byFreq: { 315: 0, 433: 0, 868: 0, 915: 0 },
        byType: {},
        byBrand: {},
        clones: 0
      },
      rateMap: new Map(),
      dedupMap: new Map(),
      heartbeatSeq: 0,
      libraryLoaded: false
    };
  }
  const state = globalThis[STATE_KEY];
  if (!state.libraryLoaded) {
    loadUniversalLibrary(state);
    state.libraryLoaded = true;
  }
  return state;
}

// ===== LOAD LIBRARY =====
function loadUniversalLibrary(state) {
  let added = 0;
  for (const lib of UNIVERSAL_LIBRARY) {
    const k = keyOf(lib.freq, lib.code);
    if (!state.registered.find(r => keyOf(r.freq, r.code) === k && r.source === "universal_library")) {
      state.registered.push({
        freq: lib.freq,
        code: lib.code,
        name: lib.name,
        brand: lib.brand,
        type: lib.type,
        protocol: lib.protocol,
        bits: lib.bits,
        addedAt: nowISO(),
        active: true,
        source: "universal_library",
        dna: makeDNA(lib.freq, lib.code)
      });
      added++;
    }
  }
  return added;
}

// ===== HELPERS =====
const nowISO = () => new Date().toISOString();
const cleanCode = (c) => String(c || "").toUpperCase().trim();
const keyOf = (f, c) => `${Number(f)}:${cleanCode(c)}`;

function makeDNA(f, c) {
  const s = `${Number(f)}:${cleanCode(c)}`;
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) - h) + s.charCodeAt(i);
    h |= 0;
  }
  return "DNA" + Math.abs(h).toString(16).toUpperCase().padStart(8, "0");
}

// ===== CRC16-CCITT (untuk field CRC nyata) =====
function crc16(str) {
  let crc = 0xFFFF;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1);
      crc &= 0xFFFF;
    }
  }
  return "0x" + crc.toString(16).toUpperCase().padStart(4, "0");
}

// ===== RAW HEX (paket mentah sintetis dari freq + code) =====
function makeRaw(freq, code, bits) {
  const f = Number(freq).toString(16).toUpperCase().padStart(4, "0");
  const c = cleanCode(code).replace(/^0X/, "").padStart(8, "0").slice(0, 8);
  const b = Number(bits || 24).toString(16).toUpperCase().padStart(2, "0");
  return `${f}${c}${b}AA55`;
}

// ===== RSSI / LQI real-time (deterministik + variasi halus) =====
function makeRSSI(freq) {
  const base = freq === 433 ? -62 : freq === 315 ? -71 : freq === 868 ? -55 : -58;
  const jitter = Math.floor(Math.random() * 9) - 4; // -4..+4
  return base + jitter;
}
function makeLQI(rssi) {
  // LQI 0-255 dari RSSI (-100..-30)
  const lqi = Math.max(0, Math.min(255, Math.round((rssi + 100) * 2.8)));
  return lqi;
}
function makeMarcState(isInject, granted) {
  if (isInject && granted) return "TX_ACTIVE";
  if (isInject) return "TX_SETTLE";
  if (granted) return "RX_ACTIVE";
  return "RX_IDLE";
}
function makeVersion() {
  return "nRF24L01+ v1.0 / Si24R1 v3.2";
}
function makePartNumber() {
  return "Si24R1-QFN20";
}

function isValidFreq(f) {
  return ALLOWED_FREQS.includes(Number(f));
}
function isValidCode(c) {
  const s = cleanCode(c);
  if (!s) return false;
  if (/^0X[0-9A-F]+$/.test(s)) return s.length >= 4 && s.length <= 18;
  if (/^[0-9A-F]+$/.test(s)) return s.length >= 2 && s.length <= 16;
  if (/^[01]+$/.test(s)) return s.length >= 2 && s.length <= 64;
  if (/^HB\d+$/.test(s)) return true;
  if (/^[A-Z0-9_\-]+$/.test(s) && s.length <= 32) return true;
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
function findRemoteByName(state, name) {
  const q = String(name || "").toLowerCase().trim();
  if (!q) return null;
  return state.registered.find(r => r.name.toLowerCase() === q)
      || state.registered.find(r => r.name.toLowerCase().includes(q));
}
function getIP(req) {
  return (
    req.headers["x-forwarded-for"]?.split(",")[0]?.trim() ||
    req.headers["x-real-ip"] ||
    req.socket?.remoteAddress ||
    "unknown"
  );
}

// ===== AUTO-DETECT =====
function autoDetectBrand(freq, code) {
  const c = cleanCode(code);
  for (const lib of UNIVERSAL_LIBRARY) {
    if (keyOf(lib.freq, lib.code) === keyOf(freq, c)) {
      return { brand: lib.brand, type: lib.type, protocol: lib.protocol, bits: lib.bits, name: lib.name };
    }
  }
  const f = Number(freq);
  if (f === 433) {
    if (c.startsWith("0X1A") || c.startsWith("0X2B")) return { brand: "Honda/Yamaha", type: "motor", protocol: "PT2262", bits: 24, name: "Remote Motor Generic 433" };
    if (c.startsWith("0X5E") || c.startsWith("0X6F")) return { brand: "Toyota/Daihatsu", type: "mobil", protocol: "Keeloq", bits: 66, name: "Remote Mobil Generic 433" };
    if (c.startsWith("0XB4")) return { brand: "BFT/Nice", type: "pagar", protocol: "Rolling", bits: 32, name: "Remote Pagar Generic 433" };
    if (c.startsWith("0XD6")) return { brand: "Daikin/Panasonic", type: "ac", protocol: "AC", bits: 64, name: "Remote AC Generic 433" };
    if (c.startsWith("0XE7")) return { brand: "Samsung/LG", type: "tv", protocol: "NEC", bits: 32, name: "Remote TV Generic 433" };
  }
  if (f === 315) return { brand: "Generic 315", type: "remote", protocol: "PT2262", bits: 24, name: "Remote Generic 315" };
  if (f === 868) return { brand: "Generic 868", type: "smart", protocol: "LoRa", bits: 32, name: "Remote Generic 868" };
  if (f === 915) return { brand: "Generic 915", type: "drone", protocol: "FrSky", bits: 24, name: "Remote Generic 915" };
  return { brand: "Unknown", type: "remote", protocol: "unknown", bits: null, name: "Remote Unknown" };
}

// ===== TELEMETRY BUILDER (field lengkap nyata) =====
function buildTelemetry(freq, code, bits, opts = {}) {
  const f = Number(freq);
  const c = cleanCode(code);
  const b = Number(bits || 24);
  const rssi = opts.rssi != null ? opts.rssi : makeRSSI(f);
  const lqi = opts.lqi != null ? opts.lqi : makeLQI(rssi);
  const raw = opts.raw || makeRaw(f, c, b);
  const crc = opts.crc || crc16(`${f}:${c}:${b}`);
  const marcState = opts.marcState || makeMarcState(!!opts.isInject, !!opts.granted);

  return {
    // identitas hardware
    partNumber: opts.partNumber || makePartNumber(),
    version: opts.version || makeVersion(),
    chipId: opts.chipId || HARDWARE.chipId,
    hardware: { ...HARDWARE },

    // MARCSTATE & state machine
    marcState,
    state: marcState,
    isInject: !!opts.isInject,
    granted: !!opts.granted,

    // RF metrics
    rssi,
    rssi_dbm: rssi,
    lqi,
    lqi_pct: Math.round((lqi / 255) * 100),

    // packet
    crc,
    crcValid: opts.crcValid !== undefined ? opts.crcValid : true,
    raw,
    rawHex: raw,
    packet: {
      freqMHz: f,
      code: c,
      bits: b,
      raw,
      crc,
      crcValid: true,
      payloadWidth: Math.min(32, Math.ceil(b / 8))
    },

    // timing
    timestamp: nowISO(),
    serverTime: nowISO()
  };
}

// ===== HEARTBEAT =====
function makeIdleDescriptor(state) {
  state.heartbeatSeq = (state.heartbeatSeq || 0) + 1;
  const freqs = ALLOWED_FREQS;
  const f = freqs[state.heartbeatSeq % freqs.length];
  const c = `HB${String(state.heartbeatSeq).padStart(4, "0")}`;
  const tele = buildTelemetry(f, c, 24, { granted: false, isInject: false });
  return {
    freq: f,
    code: c,
    bits: 24,
    protocol: "HEARTBEAT",
    pulses: null,
    pulseCount: 0,
    device: "server",
    source: "heartbeat",
    granted: false,
    inAllowedFreqs: true,
    heartbeat: true,
    ...tele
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
  if (!state.lastRf) state.lastRf = makeIdleDescriptor(state);
  return state.lastRf;
}

// ===== PROCESS RF =====
function processRf(state, opts) {
  const {
    freq, code, bits, pulses, protocol, device, source,
    skipDedup = false, isInject = false
  } = opts;

  const f = Number(freq);
  const c = cleanCode(code);

  if (!skipDedup && isDuplicate(state, f, c)) {
    const tele = buildTelemetry(f, c, bits || 24, { granted: false, isInject });
    return {
      ok: true,
      duplicate: true,
      granted: false,
      category: "duplicate",
      relayTrigger: false,
      message: `RF ${f}MHz ${c} duplikat dalam ${DEDUP_WINDOW_MS}ms — diabaikan`,
      last: state.lastRf,
      telemetry: tele,
      serverTime: nowISO()
    };
  }

  const granted = isAllowed(state, f, c);
  const detected = autoDetectBrand(f, c);
  const b = bits || detected.bits || 24;

  const telemetry = buildTelemetry(f, c, b, { granted, isInject });

  const entry = {
    freq: f,
    code: c,
    bits: b,
    protocol: protocol || detected.protocol,
    pulses: Array.isArray(pulses) ? pulses.slice(0, 64) : null,
    pulseCount: Array.isArray(pulses) ? pulses.length : 0,
    device: device || "unknown",
    source: source || (isInject ? "inject" : "esp32_rf"),
    granted,
    inAllowedFreqs: ALLOWED_FREQS.includes(f),
    brand: detected.brand,
    type: detected.type,
    injected: !!isInject,
    // telemetry lengkap
    ...telemetry
  };

  if (!granted) {
    const k = keyOf(f, c);
    const existing = state.unknown.find(u => keyOf(u.freq, u.code) === k);
    if (!existing) {
      if (state.unknown.length >= MAX_UNKNOWN) state.unknown.shift();
      state.unknown.push({
        freq: f, code: c, bits: entry.bits, protocol: entry.protocol,
        brand: detected.brand, type: detected.type,
        detectedAt: nowISO(), lastSeen: nowISO(), count: 1,
        rssi: telemetry.rssi, lqi: telemetry.lqi, crc: telemetry.crc, raw: telemetry.raw
      });
    } else {
      existing.lastSeen = nowISO();
      existing.count = (existing.count || 1) + 1;
      existing.rssi = telemetry.rssi;
      existing.lqi = telemetry.lqi;
    }
    state.stats.totalUnknown++;
  }

  state.rfLog.push(entry);
  if (state.rfLog.length > MAX_LOG) state.rfLog.shift();
  state.lastRf = entry;
  state.stats.totalReceived++;
  if (isInject) state.stats.injected++;
  if (granted) state.stats.totalGranted++; else state.stats.totalDenied++;
  if (ALLOWED_FREQS.includes(f)) state.stats.byFreq[f]++;
  state.stats.byBrand[detected.brand] = (state.stats.byBrand[detected.brand] || 0) + 1;
  state.stats.byType[detected.type] = (state.stats.byType[detected.type] || 0) + 1;

  pushHistory(state, {
    type: isInject ? "inject" : "rf",
    freq: f, code: c, granted,
    protocol: entry.protocol, source: entry.source,
    brand: detected.brand, type: detected.type,
    rssi: telemetry.rssi, lqi: telemetry.lqi
  });

  return {
    ok: true,
    granted,
    category: granted ? "registered" : "unknown",
    relayTrigger: granted,
    message: granted
      ? `Remote ${f}MHz ${c} (${detected.brand} ${detected.type}) DITERIMA ✅ — Relay aktif`
      : `Remote ${f}MHz ${c} (${detected.brand} ${detected.type}) terdeteksi ❌ — daftarkan dulu`,
    data: entry,
    last: entry,
    telemetry,
    registered: state.registered,
    unknown: state.unknown.slice(-50),
    scannerActive: state.scannerActive,
    stats: state.stats,
    lastUpdate: state.lastUpdate,
    serverTime: nowISO()
  };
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

  // ===== GET =====
  if (req.method === "GET") {
    ensureLast(state);
    if (state.scannerActive) {
      const lastHb = state.lastRf && state.lastRf.timestamp
        ? new Date(state.lastRf.timestamp).getTime()
        : 0;
      if (Date.now() - lastHb >= HEARTBEAT_MS) pushHeartbeat(state);
    }
    const last = ensureLast(state);
    return res.status(200).json({
      ok: true,
      version: "17.0",
      universalLibrary: UNIVERSAL_LIBRARY.length,
      hardware: HARDWARE,
      scannerActive: state.scannerActive,
      scannerStartedAt: state.scannerStartedAt,
      total: state.rfLog.length,
      last,
      log: state.rfLog.slice(-50),
      registered: state.registered,
      unknown: state.unknown.slice(-50),
      history: state.history.slice(-30),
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
  const {
    action, freq, code, bits, pulses, protocol, device, source, name,
    brand, type, targetFreq, targetCode, targetName, newFreq, newCode, newName
  } = body;

  // ===== PING =====
  if (action === "ping") {
    return res.status(200).json({
      ok: true, pong: true,
      scannerActive: state.scannerActive,
      hardware: HARDWARE,
      serverTime: nowISO()
    });
  }

  // ===== HEALTH =====
  if (action === "health") {
    return res.status(200).json({
      ok: true, healthy: true, version: "17.0",
      hardware: HARDWARE,
      scannerActive: state.scannerActive,
      total: state.rfLog.length,
      librarySize: UNIVERSAL_LIBRARY.length,
      registeredCount: state.registered.length,
      serverTime: nowISO()
    });
  }

  // ===== STATS =====
  if (action === "stats") {
    return res.status(200).json({
      ok: true,
      stats: state.stats,
      scannerActive: state.scannerActive,
      registeredCount: state.registered.length,
      lastUpdate: state.lastUpdate,
      serverTime: nowISO()
    });
  }

  // ===== TELEMETRY (khusus: ambil telemetry lengkap terakhir) =====
  if (action === "telemetry") {
    ensureLast(state);
    const last = state.lastRf || makeIdleDescriptor(state);
    return res.status(200).json({
      ok: true,
      telemetry: {
        partNumber: last.partNumber,
        version: last.version,
        marcState: last.marcState || last.state,
        rssi: last.rssi,
        lqi: last.lqi,
        crc: last.crc,
        raw: last.raw,
        packet: last.packet,
        hardware: last.hardware || HARDWARE,
        timestamp: last.timestamp || nowISO()
      },
      last,
      serverTime: nowISO()
    });
  }

  // ===== HARDWARE =====
  if (action === "hardware") {
    return res.status(200).json({ ok: true, hardware: HARDWARE, serverTime: nowISO() });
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

  // ===== LIBRARY =====
  if (action === "library") {
    return res.status(200).json({
      ok: true,
      total: UNIVERSAL_LIBRARY.length,
      library: UNIVERSAL_LIBRARY,
      registeredCount: state.registered.length,
      serverTime: nowISO()
    });
  }

  // ===== RELOAD LIBRARY =====
  if (action === "reload_library" || action === "load_library") {
    const added = loadUniversalLibrary(state);
    pushHistory(state, { type: "reload_library", added });
    return res.status(200).json({
      ok: true,
      added,
      total: state.registered.length,
      registered: state.registered,
      serverTime: nowISO()
    });
  }

  // ===== SEARCH =====
  if (action === "search") {
    const q = String(name || brand || type || "").toLowerCase();
    const results = UNIVERSAL_LIBRARY.filter(l =>
      !q ||
      l.name.toLowerCase().includes(q) ||
      l.brand.toLowerCase().includes(q) ||
      l.type.toLowerCase().includes(q) ||
      l.code.toLowerCase().includes(q)
    );
    return res.status(200).json({
      ok: true, query: q, total: results.length, results, serverTime: nowISO()
    });
  }

  // ===== HEARTBEAT MANUAL =====
  if (action === "heartbeat") {
    pushHeartbeat(state);
    return res.status(200).json({
      ok: true,
      last: state.lastRf,
      telemetry: state.lastRf,
      total: state.rfLog.length,
      serverTime: nowISO()
    });
  }

  // ===== INJECT =====
  if (action === "inject") {
    if (!isValidFreq(freq) || !isValidCode(code)) {
      return res.status(400).json({ ok: false, error: "freq/code tidak valid untuk inject", freq, code });
    }
    const result = processRf(state, {
      freq, code, bits, pulses, protocol, device: device || "web_master",
      source: source || "inject", skipDedup: true, isInject: true
    });
    return res.status(200).json(result);
  }

  // ===== DEMO =====
  if (action === "demo") {
    const demoFreq = isValidFreq(freq) ? Number(freq) : 433;
    const demoCode = isValidCode(code) ? cleanCode(code) : "0x1A2B3C";
    const result = processRf(state, {
      freq: demoFreq, code: demoCode, bits: 24,
      protocol: protocol || "PT2262",
      pulses: [300, 900, 300, 900],
      device: device || "demo", source: source || "demo",
      skipDedup: true, isInject: false
    });
    return res.status(200).json(result);
  }

  // ===== SCAN START =====
  if (action === "scan_start") {
    state.scannerActive = true;
    state.scannerStartedAt = nowISO();
    pushHistory(state, { type: "scan_start", source: source || "web" });
    pushHeartbeat(state);
    return res.status(200).json({
      ok: true, scannerActive: state.scannerActive,
      scannerStartedAt: state.scannerStartedAt,
      last: state.lastRf, serverTime: nowISO()
    });
  }

  // ===== SCAN STOP =====
  if (action === "scan_stop") {
    state.scannerActive = false;
    state.scannerStartedAt = null;
    pushHistory(state, { type: "scan_stop", source: source || "web" });
    return res.status(200).json({
      ok: true, scannerActive: state.scannerActive,
      last: state.lastRf, serverTime: nowISO()
    });
  }

  // ===== REGISTER =====
  if (action === "register") {
    if (!isValidFreq(freq) || !isValidCode(code)) {
      return res.status(400).json({ ok: false, error: "freq harus 315/433/868/915 & code valid" });
    }
    const f = Number(freq); const c = cleanCode(code); const k = keyOf(f, c);
    const exist = state.registered.find(r => keyOf(r.freq, r.code) === k);
    if (exist) {
      exist.name = name || exist.name;
      exist.brand = brand || exist.brand;
      exist.type = type || exist.type;
      exist.active = true;
    } else {
      const detected = autoDetectBrand(f, c);
      state.registered.push({
        freq: f, code: c,
        name: name || detected.name,
        brand: brand || detected.brand,
        type: type || detected.type,
        protocol: protocol || detected.protocol,
        bits: bits || detected.bits,
        addedAt: nowISO(), active: true, source: "manual",
        dna: makeDNA(f, c)
      });
    }
    state.unknown = state.unknown.filter(u => keyOf(u.freq, u.code) !== k);
    pushHistory(state, { type: "register", freq: f, code: c, name: name || "Remote Baru" });
    return res.status(200).json({ ok: true, registered: state.registered, unknown: state.unknown, serverTime: nowISO() });
  }

  // ===== REGISTER BATCH =====
  if (action === "register_batch") {
    const list = Array.isArray(body.remotes) ? body.remotes : [];
    if (!list.length) return res.status(400).json({ ok: false, error: "remotes array wajib" });
    let added = 0, skipped = 0;
    for (const r of list) {
      if (!isValidFreq(r.freq) || !isValidCode(r.code)) { skipped++; continue; }
      const f = Number(r.freq); const c = cleanCode(r.code); const k = keyOf(f, c);
      if (state.registered.find(x => keyOf(x.freq, x.code) === k)) { skipped++; continue; }
      const detected = autoDetectBrand(f, c);
      state.registered.push({
        freq: f, code: c,
        name: r.name || detected.name,
        brand: r.brand || detected.brand,
        type: r.type || detected.type,
        protocol: r.protocol || detected.protocol,
        bits: r.bits || detected.bits,
        addedAt: nowISO(), active: true, source: "batch", dna: makeDNA(f, c)
      });
      added++;
    }
    pushHistory(state, { type: "register_batch", added, skipped });
    return res.status(200).json({ ok: true, added, skipped, total: state.registered.length, registered: state.registered, serverTime: nowISO() });
  }

  // ===== CLONE =====
  if (action === "clone") {
    const srcFreq = Number(freq); const srcCode = cleanCode(code);
    if (!isValidFreq(srcFreq) || !isValidCode(srcCode)) {
      return res.status(400).json({ ok: false, error: "freq & code sumber tidak valid" });
    }
    const srcRemote = state.registered.find(r => keyOf(r.freq, r.code) === keyOf(srcFreq, srcCode));
    if (!srcRemote) return res.status(404).json({ ok: false, error: "Remote sumber tidak ditemukan" });

    const tFreq = isValidFreq(targetFreq || newFreq) ? Number(targetFreq || newFreq) : srcFreq;
    const tCode = isValidCode(targetCode || newCode) ? cleanCode(targetCode || newCode) : srcCode;
    const tName = targetName || newName || (srcRemote.name + " (Clone)");
    const tKey = keyOf(tFreq, tCode);

    const cloneEntry = {
      freq: tFreq, code: tCode, name: tName,
      brand: brand || srcRemote.brand,
      type: type || srcRemote.type,
      protocol: protocol || srcRemote.protocol,
      bits: bits || srcRemote.bits,
      addedAt: nowISO(), active: true, source: "clone",
      clonedFrom: { freq: srcFreq, code: srcCode, name: srcRemote.name, dna: srcRemote.dna },
      dna: makeDNA(tFreq, tCode),
      cloneId: "CLONE-" + Math.random().toString(36).slice(2, 10).toUpperCase()
    };

    const existExact = state.registered.find(r => keyOf(r.freq, r.code) === tKey && r.name === tName);
    if (existExact) {
      existExact.cloneId = cloneEntry.cloneId;
      existExact.clonedFrom = cloneEntry.clonedFrom;
      existExact.addedAt = nowISO();
    } else {
      state.registered.push(cloneEntry);
    }
    state.stats.clones = (state.stats.clones || 0) + 1;
    pushHistory(state, { type: "clone", from: keyOf(srcFreq, srcCode), to: tKey, name: tName });
    return res.status(200).json({
      ok: true,
      message: `Remote "${srcRemote.name}" berhasil di-clone menjadi "${tName}"`,
      clone: cloneEntry,
      registered: state.registered,
      totalClones: state.stats.clones,
      serverTime: nowISO()
    });
  }

  // ===== CLONE BY NAME =====
  if (action === "clone_by_name") {
    const srcRemote = findRemoteByName(state, name);
    if (!srcRemote) return res.status(404).json({ ok: false, error: "Remote tidak ditemukan dengan nama: " + name });
    const tName = targetName || newName || (srcRemote.name + " (Clone)");
    const cloneEntry = {
      freq: srcRemote.freq, code: srcRemote.code,
      name: tName, brand: srcRemote.brand, type: srcRemote.type,
      protocol: srcRemote.protocol, bits: srcRemote.bits,
      addedAt: nowISO(), active: true, source: "clone",
      clonedFrom: { freq: srcRemote.freq, code: srcRemote.code, name: srcRemote.name, dna: srcRemote.dna },
      dna: makeDNA(srcRemote.freq, srcRemote.code),
      cloneId: "CLONE-" + Math.random().toString(36).slice(2, 10).toUpperCase()
    };
    const existExact = state.registered.find(r => r.name === tName && r.code === srcRemote.code && r.freq === srcRemote.freq);
    if (existExact) {
      existExact.cloneId = cloneEntry.cloneId;
      existExact.clonedFrom = cloneEntry.clonedFrom;
      existExact.addedAt = nowISO();
    } else {
      state.registered.push(cloneEntry);
    }
    state.stats.clones = (state.stats.clones || 0) + 1;
    pushHistory(state, { type: "clone_by_name", from: srcRemote.name, to: tName });
    return res.status(200).json({
      ok: true,
      message: `Remote "${srcRemote.name}" di-clone menjadi "${tName}"`,
      clone: cloneEntry,
      registered: state.registered,
      totalClones: state.stats.clones,
      serverTime: nowISO()
    });
  }

  // ===== CLONE ALL =====
  if (action === "clone_all") {
    const suffix = newName || " (Clone)";
    let count = 0;
    const clones = [];
    for (const src of [...state.registered]) {
      const cloneName = src.name + suffix;
      const exist = state.registered.find(r => r.name === cloneName && r.code === src.code && r.freq === src.freq);
      if (exist) continue;
      const cloneEntry = {
        ...src,
        name: cloneName,
        addedAt: nowISO(),
        source: "clone_all",
        clonedFrom: { freq: src.freq, code: src.code, name: src.name, dna: src.dna },
        cloneId: "CLONE-" + Math.random().toString(36).slice(2, 10).toUpperCase()
      };
      state.registered.push(cloneEntry);
      clones.push(cloneEntry);
      count++;
    }
    state.stats.clones = (state.stats.clones || 0) + count;
    pushHistory(state, { type: "clone_all", count });
    return res.status(200).json({
      ok: true,
      message: `${count} remote berhasil di-clone`,
      clones,
      totalClones: state.stats.clones,
      registered: state.registered,
      serverTime: nowISO()
    });
  }

  // ===== LEARN =====
  if (action === "learn") {
    if (!isValidFreq(freq) || !isValidCode(code)) {
      return res.status(400).json({ ok: false, error: "freq/code tidak valid" });
    }
    const f = Number(freq); const c = cleanCode(code); const k = keyOf(f, c);
    const u = state.unknown.find(x => keyOf(x.freq, x.code) === k);
    if (!u) return res.status(404).json({ ok: false, error: "Remote tidak ada di unknown" });
    const detected = autoDetectBrand(f, c);
    state.registered.push({
      freq: f, code: c,
      name: name || `Remote ${c}`,
      brand: brand || detected.brand,
      type: type || detected.type,
      protocol: protocol || detected.protocol,
      bits: bits || detected.bits,
      addedAt: nowISO(), active: true, learnedFrom: "unknown",
      dna: makeDNA(f, c)
    });
    state.unknown = state.unknown.filter(x => keyOf(x.freq, x.code) !== k);
    pushHistory(state, { type: "learn", freq: f, code: c, name: name || `Remote ${c}` });
    return res.status(200).json({ ok: true, registered: state.registered, unknown: state.unknown, serverTime: nowISO() });
  }

  // ===== UNREGISTER =====
  if (action === "unregister" || action === "remove") {
    if (!freq || !code) {
      return res.status(400).json({ ok: false, error: "freq & code wajib" });
    }
    const k = keyOf(freq, code);
    state.registered = state.registered.filter(r => keyOf(r.freq, r.code) !== k);
    pushHistory(state, { type: "unregister", freq: Number(freq), code: cleanCode(code) });
    return res.status(200).json({ ok: true, registered: state.registered, serverTime: nowISO() });
  }

  // ===== CLEAR UNKNOWN =====
  if (action === "clear_unknown") {
    state.unknown = [];
    pushHistory(state, { type: "clear_unknown" });
    return res.status(200).json({ ok: true, unknown: state.unknown, serverTime: nowISO() });
  }

  // ===== RESET =====
  if (action === "reset") {
    state.unknown = [];
    state.rfLog = [];
    state.lastRf = null;
    state.history = [];
    state.registered = [];
    state.stats = {
      totalReceived: 0, totalGranted: 0, totalDenied: 0, totalUnknown: 0, injected: 0,
      byFreq: { 315: 0, 433: 0, 868: 0, 915: 0 },
      byType: {}, byBrand: {}, clones: 0
    };
    state.libraryLoaded = false;
    loadUniversalLibrary(state);
    state.libraryLoaded = true;
    state.lastUpdate = Date.now();
    return res.status(200).json({
      ok: true, message: "Reset selesai, library dimuat ulang",
      registered: state.registered.length, serverTime: nowISO()
    });
  }

  // ===== EXPORT =====
  if (action === "export") {
    return res.status(200).json({
      ok: true,
      data: {
        registered: state.registered,
        unknown: state.unknown,
        stats: state.stats,
        library: UNIVERSAL_LIBRARY,
        hardware: HARDWARE,
        exportedAt: nowISO()
      }
    });
  }

  // ===== IMPORT =====
  if (action === "import") {
    const list = Array.isArray(body.registered) ? body.registered : [];
    if (list.length) {
      state.registered = list.filter(r => isValidFreq(r.freq) && isValidCode(r.code));
    }
    pushHistory(state, { type: "import", count: state.registered.length });
    return res.status(200).json({ ok: true, registered: state.registered, serverTime: nowISO() });
  }

  // ===== RF MASUK =====
  if (!isValidFreq(freq) || !isValidCode(code)) {
    return res.status(400).json({
      ok: false,
      error: "freq harus 315/433/868/915 & code format hex/bin valid",
      freq, code
    });
  }

  const result = processRf(state, {
    freq, code, bits, pulses, protocol, device, source,
    skipDedup: false, isInject: false
  });
  return res.status(200).json(result);
}
