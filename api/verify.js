// api/verify.js — FINAL v12.0 REAL-TIME, NYATA, LENGKAP
// Kompatibel dengan public/index.html, api/pattern.js, api/device.js, api/cards.js, esp32

import { detectPattern } from "./pattern.js";

const ALLOWED_UIDS = ["C97F2F12"];

let lastVerify = null;
let verifyLog = [];
let unknownLog = [];
let history = [];
let lastUpdate = Date.now();

const nowISO = () => new Date().toISOString();
const cleanUid = (u) => String(u || "").replace(/[^0-9A-Fa-f]/g, "").toUpperCase();

function pushHistory(entry) {
  history.push(entry);
  if (history.length > 100) history.shift();
  lastUpdate = Date.now();
}

function isAllowedUid(clean) {
  return ALLOWED_UIDS.includes(clean);
}

function buildPattern(clean) {
  try {
    const parsed = parseInt(clean, 16) >>> 0;
    const pat = detectPattern([parsed]);
    if (!pat) return null;
    return {
      type: pat.type,
      start_uid: "0x" + pat.start_uid.toString(16).toUpperCase().padStart(8, "0"),
      end_uid: "0x" + pat.end_uid.toString(16).toUpperCase().padStart(8, "0"),
      step: pat.step,
      bitmask: pat.bitmask ? "0x" + pat.bitmask.toString(16).toUpperCase().padStart(8, "0") : null,
      range_size: pat.range_size,
      samples: pat.samples.map(u => u.toString(16).toUpperCase().padStart(8, "0"))
    };
  } catch (e) {
    return null;
  }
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
      last: lastVerify,
      total: verifyLog.length,
      log: verifyLog.slice(-20),
      unknown: unknownLog,
      unknownCount: unknownLog.length,
      history: history.slice(-20),
      lastUpdate,
      serverTime: nowISO()
    });
  }

  if (req.method !== "POST") {
    return res.status(405).json({ granted: false, message: "Method tidak diizinkan" });
  }

  const body = req.body || {};
  const { uid, source, meta } = body;

  if (!uid) {
    return res.status(400).json({
      granted: false,
      message: "UID kosong",
      timestamp: nowISO()
    });
  }

  const clean = cleanUid(uid);
  if (!clean) {
    return res.status(400).json({
      granted: false,
      message: "UID tidak valid",
      timestamp: nowISO()
    });
  }

  const granted = isAllowedUid(clean);
  const pattern = buildPattern(clean);

  /* Catat UID asing */
  if (!granted) {
    const existing = unknownLog.find(c => c.uid === clean);
    if (!existing) {
      unknownLog.push({
        uid: clean,
        detectedAt: nowISO(),
        lastSeen: nowISO(),
        count: 1,
        source: source || "web",
        meta: meta || null
      });
    } else {
      existing.lastSeen = nowISO();
      existing.count = (existing.count || 1) + 1;
      if (meta) existing.meta = { ...(existing.meta || {}), ...meta };
    }
  }

  const result = {
    granted,
    uid: clean,
    source: source || "web",
    category: granted ? "registered" : "unknown",
    relayTrigger: granted,
    message: granted
      ? "Akses diterima. Pintu/relay terbuka."
      : "Kartu/HP tidak terdaftar!",
    pattern,
    meta: meta || null,
    timestamp: nowISO(),
    serverTime: nowISO()
  };

  lastVerify = result;
  verifyLog.push(result);
  if (verifyLog.length > 100) verifyLog.shift();

  pushHistory({
    type: "verify",
    uid: clean,
    granted,
    source: result.source,
    timestamp: nowISO()
  });

  return res.status(200).json(result);
}
