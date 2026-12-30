// api/wifi.js — FINAL v18.0 (PERBAIKAN TOTAL + PAKET DATA HP + ESP32)
// Kompatibel dengan public/index.html v17.0 (WiFi Scanner real-time)
// Aman: tidak menulis script eksternal, tidak memicu deauth/airmon-ng.

const crypto = require('crypto');

const STATE = {
  networks: [],
  lastScan: null,
  source: 'none',
  updatedAt: Date.now(),
  phoneInfo: null,     // metadata paket data HP dari client
  esp32Info: null,     // metadata ESP32 terakhir
  scanCount: 0
};

const nowISO = () => new Date().toISOString();
const toInt = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : null; };

/* ===== BODY PARSER AMAN (Vercel kadang kirim string) ===== */
function parseBody(req) {
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch (_) { body = {}; }
  }
  if (!body || typeof body !== 'object') body = {};
  return body;
}

/* ===== QUERY PARSER AMAN ===== */
function parseQuery(req) {
  const q = req.query || {};
  if (typeof q === 'string') {
    const out = {};
    q.replace(/^\?/, '').split('&').forEach(pair => {
      const [k, v] = pair.split('=');
      if (k) out[decodeURIComponent(k)] = decodeURIComponent(v || '');
    });
    return out;
  }
  return q;
}

/* ===== CLEANERS ===== */
const cleanSsid = (s) => {
  const out = String(s == null ? '' : s)
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .slice(0, 64);
  return out || '(hidden)';
};

const cleanBssid = (b) => {
  const raw = String(b || '').toUpperCase().trim();
  if (!raw) return '';
  if (/^(LOCAL|HP-CELLULAR|CELLULAR|PHONE|BROWSER)$/.test(raw)) return raw.toLowerCase();
  const cleaned = raw.replace(/[^0-9A-F:.-]/g, '').slice(0, 17);
  return cleaned;
};

const cleanChannel = (c) => {
  const n = Number(c);
  if (!Number.isFinite(n) || n < 1 || n > 196) return null;
  return Math.round(n);
};

const cleanRssi = (r) => {
  if (r == null || r === '') return null;
  const n = Number(r);
  if (!Number.isFinite(n)) return null;
  if (n > 0) return -1;
  if (n < -100) return -100;
  return Math.round(n);
};

const cleanBand = (band, channel) => {
  const b = String(band || '').toLowerCase();
  if (b.includes('5')) return '5GHz';
  if (b.includes('2.4') || b.includes('2g')) return '2.4GHz';
  if (b.includes('4g') || b.includes('5g') || b.includes('lte')) return '4G/5G';
  if (b.includes('3g')) return '3G';
  if (b.includes('cell')) return 'CELLULAR';
  if (channel && channel >= 36) return '5GHz';
  if (channel && channel <= 14) return '2.4GHz';
  return '?';
};

const cleanSecurity = (sec) => {
  const s = String(sec || 'OPEN').toUpperCase();
  if (s.includes('WPA3')) return 'WPA3';
  if (s.includes('WPA2')) return 'WPA2';
  if (s.includes('WPA')) return 'WPA';
  if (s.includes('WEP')) return 'WEP';
  if (s.includes('CELL')) return 'CELLULAR';
  if (s.includes('OPEN') || s === 'NONE' || s === '') return 'OPEN';
  return s.slice(0, 12);
};

const cleanSource = (s) => {
  const v = String(s || '').toLowerCase();
  if (['esp32', 'phone', 'browser', 'server', 'client', 'manual'].includes(v)) return v;
  return 'client';
};

/* ===== NORMALIZE NETWORK ===== */
function normalizeNetwork(n) {
  if (!n || typeof n !== 'object') return null;

  const ssid = cleanSsid(n.ssid);
  const bssidRaw = cleanBssid(n.bssid);
  const channel = cleanChannel(n.channel);
  const rssi = cleanRssi(n.rssi);
  const band = cleanBand(n.band, channel);
  const security = cleanSecurity(n.security || n.auth);

  // id unik: pakai bssid kalau ada, else hash dari ssid
  const id = bssidRaw ||
    ('SSID-' + crypto.createHash('md5').update(ssid).digest('hex').slice(0, 8).toUpperCase());

  return {
    id,
    ssid,
    bssid: bssidRaw || 'local',
    channel,
    band,
    rssi,
    security,
    hidden: ssid === '(hidden)',
    source: cleanSource(n.source),
    seenAt: n.seenAt || nowISO()
  };
}

/* ===== DEDUPE + SORT ===== */
function dedupeNetworks(list) {
  const map = new Map();
  for (const n of list) {
    if (!n) continue;
    const key = n.bssid + '|' + n.ssid + '|' + (n.channel || 0);
    const prev = map.get(key);
    if (!prev) {
      map.set(key, { ...n, count: 1 });
    } else {
      if (n.rssi != null && (prev.rssi == null || n.rssi > prev.rssi)) prev.rssi = n.rssi;
      prev.count = (prev.count || 1) + 1;
      prev.seenAt = n.seenAt || nowISO();
      if (n.source && prev.source !== n.source) {
        prev.source = n.source; // sumber terbaru menang
      }
    }
  }
  return Array.from(map.values()).sort((a, b) => {
    const ra = a.rssi == null ? -999 : a.rssi;
    const rb = b.rssi == null ? -999 : b.rssi;
    return rb - ra;
  });
}

/* ===== COBA ESP32 SCAN (multi-strategi) ===== */
async function tryEsp32Scan() {
  // 1) Coba modul bridge lokal (rf-bridge / rf / esp32 / device)
  const moduleNames = ['./rf-bridge', './rf', './esp32-bridge', './device'];
  for (const modName of moduleNames) {
    let mod = null;
    try { mod = require(modName); } catch (_) { continue; }
    if (!mod) continue;
    const fnNames = ['sendCommand', 'sendToESP', 'postToDevice', 'send', 'forward', 'wifiScan', 'scanWifi', 'esp32Scan'];
    for (const fnName of fnNames) {
      const fn = mod[fnName];
      if (typeof fn !== 'function') continue;
      try {
        const res = await fn({ cmd: 'wifi_scan', action: 'scan_wifi' });
        if (res && Array.isArray(res.networks)) {
          return {
            networks: res.networks,
            source: 'esp32',
            info: res.info || null
          };
        }
      } catch (_) { /* lanjut ke fungsi berikutnya */ }
    }
  }

  // 2) Coba HTTP ke ESP32 lokal (jika env tersedia)
  const esp32Url = process.env.ESP32_URL || process.env.ESP32_HOST;
  if (esp32Url) {
    try {
      const url = esp32Url.replace(/\/$/, '') + '/scan_wifi';
      const r = await fetch(url, { method: 'GET' });
      if (r.ok) {
        const data = await r.json();
        if (data && Array.isArray(data.networks)) {
          return { networks: data.networks, source: 'esp32', info: data.info || null };
        }
      }
    } catch (_) {}
  }

  return null;
}

/* ===== HANDLER UTAMA ===== */
async function handler(req, res) {
  // ===== CORS =====
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');

  if (req.method === 'OPTIONS') return res.status(204).end();

  try {
    /* ============================================================
       GET — ambil daftar jaringan tersimpan / paksa scan
       Query: ?scan=1&source=esp32|phone|browser
       ============================================================ */
    if (req.method === 'GET') {
      const q = parseQuery(req);
      const wantScan = String(q.scan || '') === '1';
      const wantSource = cleanSource(q.source || '');

      if (wantScan) {
        const live = await tryEsp32Scan();
        if (live && live.networks.length) {
          STATE.networks = dedupeNetworks(live.networks.map(normalizeNetwork).filter(Boolean));
          STATE.source = 'esp32';
          STATE.esp32Info = live.info || { scannedAt: nowISO() };
          STATE.lastScan = nowISO();
          STATE.updatedAt = Date.now();
          STATE.scanCount++;
        } else if (!STATE.networks.length) {
          STATE.source = wantSource || 'browser';
          STATE.lastScan = nowISO();
          STATE.updatedAt = Date.now();
        }
      }

      return res.status(200).json({
        ok: true,
        networks: STATE.networks,
        count: STATE.networks.length,
        source: STATE.source,
        phoneInfo: STATE.phoneInfo,
        esp32Info: STATE.esp32Info,
        lastScan: STATE.lastScan,
        updatedAt: STATE.updatedAt,
        scanCount: STATE.scanCount,
        serverTime: nowISO()
      });
    }

    if (req.method !== 'POST') {
      return res.status(405).json({ ok: false, error: 'Method not allowed' });
    }

    /* ============================================================
       POST — action dispatcher
       ============================================================ */
    const body = parseBody(req);
    const action = String(body.action || 'update').toLowerCase();

    /* ===== ACTION: SCAN ===== */
    if (action === 'scan' || action === 'scan_start') {
      const wantSource = cleanSource(body.source || '');
      const live = await tryEsp32Scan();

      if (live && live.networks.length) {
        STATE.networks = dedupeNetworks(live.networks.map(normalizeNetwork).filter(Boolean));
        STATE.source = 'esp32';
        STATE.esp32Info = live.info || { scannedAt: nowISO() };
      } else if (STATE.networks.length) {
        STATE.source = STATE.source || wantSource || 'browser';
      } else {
        STATE.source = wantSource || 'browser';
      }

      STATE.lastScan = nowISO();
      STATE.updatedAt = Date.now();
      STATE.scanCount++;

      return res.status(200).json({
        ok: true,
        action: 'scan',
        networks: STATE.networks,
        count: STATE.networks.length,
        source: STATE.source,
        phoneInfo: STATE.phoneInfo,
        esp32Info: STATE.esp32Info,
        lastScan: STATE.lastScan,
        scanCount: STATE.scanCount,
        serverTime: nowISO()
      });
    }

    /* ===== ACTION: PHONE_INFO (simpan metadata paket data HP) ===== */
    if (action === 'phone_info') {
      const p = body.phoneInfo || body.phone || {};
      const info = {
        online: !!p.online,
        effectiveType: p.effectiveType || null,
        type: p.type || null,
        downlinkMbps: p.downlinkMbps != null ? Number(p.downlinkMbps) : null,
        uplinkMbps: p.uplinkMbps != null ? Number(p.uplinkMbps) : null,
        rttMs: p.rttMs != null ? Number(p.rttMs) : null,
        saveData: !!p.saveData,
        connectionClass: p.connectionClass || null,
        userAgent: p.userAgent ? String(p.userAgent).slice(0, 500) : null,
        language: p.language || null,
        platform: p.platform || null,
        screen: p.screen || null,
        dpr: p.dpr != null ? Number(p.dpr) : null,
        timezone: p.timezone || null,
        lastApiLatencyMs: p.lastApiLatencyMs != null ? Number(p.lastApiLatencyMs) : null,
        timestamp: p.timestamp || nowISO()
      };
      STATE.phoneInfo = info;
      STATE.updatedAt = Date.now();

      // Jika belum ada jaringan, buat entri "paket data HP" agar UI tetap terdeteksi
      if (!STATE.networks.length && info.online) {
        const connType = (info.effectiveType || info.type || 'online').toUpperCase();
        const phoneNet = normalizeNetwork({
          ssid: 'Paket Data HP (' + connType + ')',
          bssid: 'hp-cellular',
          channel: null,
          band: info.effectiveType === '4g' || info.effectiveType === '5g'
            ? '4G/5G'
            : (info.effectiveType === '3g' ? '3G' : '?'),
          rssi: null,
          security: 'CELLULAR',
          source: 'phone'
        });
        if (phoneNet) {
          STATE.networks = [phoneNet];
          STATE.source = 'phone';
          STATE.lastScan = nowISO();
        }
      }

      return res.status(200).json({
        ok: true,
        action: 'phone_info',
        phoneInfo: STATE.phoneInfo,
        networks: STATE.networks,
        count: STATE.networks.length,
        source: STATE.source,
        serverTime: nowISO()
      });
    }

    /* ===== ACTION: CLEAR ===== */
    if (action === 'clear') {
      STATE.networks = [];
      STATE.source = 'none';
      STATE.lastScan = null;
      STATE.updatedAt = Date.now();
      STATE.scanCount = 0;
      return res.status(200).json({
        ok: true,
        action: 'clear',
        networks: [],
        count: 0,
        source: 'none',
        phoneInfo: STATE.phoneInfo,
        serverTime: nowISO()
      });
    }

    /* ===== ACTION: UPDATE / REGISTER (default) ===== */
    const incoming = Array.isArray(body.networks)
      ? body.networks
      : (body.network ? [body.network] : []);

    if (!incoming.length) {
      return res.status(400).json({ ok: false, error: 'networks kosong' });
    }

    const normalized = incoming.map(normalizeNetwork).filter(Boolean);
    if (!normalized.length) {
      return res.status(400).json({ ok: false, error: 'data jaringan tidak valid' });
    }

    const mode = String(body.mode || 'merge').toLowerCase();
    if (mode === 'replace') {
      STATE.networks = dedupeNetworks(normalized);
    } else {
      STATE.networks = dedupeNetworks([...STATE.networks, ...normalized]);
    }

    STATE.source = cleanSource(body.source || 'client');
    STATE.lastScan = nowISO();
    STATE.updatedAt = Date.now();
    STATE.scanCount++;

    return res.status(200).json({
      ok: true,
      action: 'update',
      received: incoming.length,
      accepted: normalized.length,
      total: STATE.networks.length,
      networks: STATE.networks,
      count: STATE.networks.length,
      source: STATE.source,
      phoneInfo: STATE.phoneInfo,
      lastScan: STATE.lastScan,
      scanCount: STATE.scanCount,
      serverTime: nowISO()
    });

  } catch (e) {
    return res.status(500).json({
      ok: false,
      error: e && e.message ? e.message : 'Internal error',
      serverTime: nowISO()
    });
  }
}

module.exports = handler;
