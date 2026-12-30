// api/wifi.js — FINAL v17.0 (PERBAIKAN TOTAL)
// Kompatibel dengan public/index.html v16.1 (WiFi Scanner 2.4GHz/5GHz)
// Aman: tidak menulis script eksternal, tidak memicu deauth/airmon-ng.

const crypto = require('crypto');

const STATE = {
  networks: [],
  lastScan: null,
  source: 'none',
  updatedAt: Date.now()
};

const nowISO = () => new Date().toISOString();

const cleanSsid = (s) =>
  String(s == null ? '' : s)
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .slice(0, 64) || '(hidden)';

const cleanBssid = (b) =>
  String(b || '')
    .toUpperCase()
    .replace(/[^0-9A-F:.-]/g, '')
    .slice(0, 17);

const cleanChannel = (c) => {
  const n = Number(c);
  if (!Number.isFinite(n) || n < 1 || n > 196) return null;
  return Math.round(n);
};

const cleanRssi = (r) => {
  const n = Number(r);
  if (!Number.isFinite(n)) return null;
  if (n > -1) return -1;      // RSSI selalu negatif
  if (n < -100) return -100;  // clamp
  return Math.round(n);
};

const cleanBand = (band, channel) => {
  const b = String(band || '').toLowerCase();
  if (b.includes('5')) return '5GHz';
  if (b.includes('2')) return '2.4GHz';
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
  if (s.includes('OPEN') || s === 'NONE' || s === '') return 'OPEN';
  return s.slice(0, 12);
};

function normalizeNetwork(n) {
  if (!n || typeof n !== 'object') return null;
  const ssid = cleanSsid(n.ssid);
  const bssid = cleanBssid(n.bssid);
  const channel = cleanChannel(n.channel);
  const rssi = cleanRssi(n.rssi);
  const band = cleanBand(n.band, channel);
  const security = cleanSecurity(n.security || n.auth);

  // BSSID wajib minimal 4 char; kalau tidak ada, pakai identifier dari ssid
  const id = bssid || ('SSID-' + crypto.createHash('md5').update(ssid).digest('hex').slice(0, 8).toUpperCase());

  return {
    id,
    ssid,
    bssid: bssid || 'local',
    channel,
    band,
    rssi,
    security,
    hidden: ssid === '(hidden)',
    seenAt: nowISO()
  };
}

function dedupeNetworks(list) {
  const map = new Map();
  for (const n of list) {
    if (!n) continue;
    const key = n.bssid + '|' + n.ssid + '|' + (n.channel || 0);
    const prev = map.get(key);
    if (!prev) {
      map.set(key, n);
    } else {
      // gabung: RSSI terkuat + hitung kemunculan
      if (n.rssi != null && (prev.rssi == null || n.rssi > prev.rssi)) prev.rssi = n.rssi;
      prev.count = (prev.count || 1) + 1;
      prev.seenAt = n.seenAt;
    }
  }
  return Array.from(map.values()).sort((a, b) => (b.rssi || -100) - (a.rssi || -100));
}

async function tryEsp32Scan() {
  // Coba ambil dari bridge ESP32 jika tersedia (tanpa hard dependency)
  try {
    let bridge = null;
    try { bridge = require('./rf-bridge'); } catch (_) {}
    if (!bridge) { try { bridge = require('./rf'); } catch (_) {} }
    if (!bridge) return null;
    const fn = bridge.sendCommand || bridge.sendToESP || bridge.postToDevice || bridge.send || bridge.forward;
    if (typeof fn !== 'function') return null;
    const res = await fn({ cmd: 'wifi_scan' });
    if (res && Array.isArray(res.networks)) {
      return { networks: res.networks, source: 'esp32' };
    }
    return null;
  } catch (_) {
    return null;
  }
}

async function handler(req, res) {
  // ===== CORS =====
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');

  if (req.method === 'OPTIONS') return res.status(204).end();

  /* ===== GET: ambil daftar jaringan tersimpan / scan langsung ===== */
  if (req.method === 'GET') {
    const wantScan = String(req.query && req.query.scan || '') === '1';

    if (wantScan) {
      const live = await tryEsp32Scan();
      if (live && live.networks.length) {
        STATE.networks = dedupeNetworks(live.networks.map(normalizeNetwork).filter(Boolean));
        STATE.source = live.source;
        STATE.lastScan = nowISO();
        STATE.updatedAt = Date.now();
      }
    }

    return res.status(200).json({
      ok: true,
      networks: STATE.networks,
      count: STATE.networks.length,
      source: STATE.source,
      lastScan: STATE.lastScan,
      updatedAt: STATE.updatedAt,
      serverTime: nowISO()
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const body = req.body || {};
  const action = String(body.action || 'update').toLowerCase();

  /* ===== ACTION: SCAN (minta ESP32 scan / refresh) ===== */
  if (action === 'scan' || action === 'scan_start') {
    const live = await tryEsp32Scan();
    if (live && live.networks.length) {
      STATE.networks = dedupeNetworks(live.networks.map(normalizeNetwork).filter(Boolean));
      STATE.source = live.source;
    } else {
      STATE.source = STATE.networks.length ? STATE.source : 'browser';
    }
    STATE.lastScan = nowISO();
    STATE.updatedAt = Date.now();
    return res.status(200).json({
      ok: true,
      action: 'scan',
      networks: STATE.networks,
      count: STATE.networks.length,
      source: STATE.source,
      lastScan: STATE.lastScan,
      serverTime: nowISO()
    });
  }

  /* ===== ACTION: CLEAR ===== */
  if (action === 'clear') {
    STATE.networks = [];
    STATE.source = 'none';
    STATE.lastScan = null;
    STATE.updatedAt = Date.now();
    return res.status(200).json({
      ok: true,
      action: 'clear',
      networks: [],
      count: 0,
      serverTime: nowISO()
    });
  }

  /* ===== ACTION: UPDATE / REGISTER (default) ===== */
  const incoming = Array.isArray(body.networks) ? body.networks : (body.network ? [body.network] : []);
  if (!incoming.length) {
    return res.status(400).json({ ok: false, error: 'networks kosong' });
  }

  const normalized = incoming.map(normalizeNetwork).filter(Boolean);
  if (!normalized.length) {
    return res.status(400).json({ ok: false, error: 'data jaringan tidak valid' });
  }

  // mode merge (default) atau replace
  const mode = String(body.mode || 'merge').toLowerCase();
  if (mode === 'replace') {
    STATE.networks = dedupeNetworks(normalized);
  } else {
    STATE.networks = dedupeNetworks([...STATE.networks, ...normalized]);
  }

  STATE.source = body.source || 'client';
  STATE.lastScan = nowISO();
  STATE.updatedAt = Date.now();

  return res.status(200).json({
    ok: true,
    action: 'update',
    received: incoming.length,
    accepted: normalized.length,
    total: STATE.networks.length,
    networks: STATE.networks,
    count: STATE.networks.length,
    source: STATE.source,
    serverTime: nowISO()
  });
}

module.exports = handler;
