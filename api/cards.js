// api/cards.js — FINAL v12.0 REAL-TIME & LENGKAP
// Kompatibel dengan public/index.html, verify.js, device.js, esp32

let registeredCards = [
  {
    uid: "C97F2F12",
    name: "Kartu Utama",
    addedAt: "2025-01-01T00:00:00Z",
    source: "manual",
    meta: null
  }
];

let unknownCards = [];
let history = [];
let lastUpdate = Date.now();

const nowISO = () => new Date().toISOString();
const cleanUid = (u) => String(u || "").replace(/[^0-9A-Fa-f]/g, "").toUpperCase();
const pushHistory = (entry) => {
  history.push(entry);
  if (history.length > 100) history.shift();
  lastUpdate = Date.now();
};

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

  /* ===== GET: daftar lengkap realtime ===== */
  if (req.method === "GET") {
    return res.status(200).json({
      registered: registeredCards,
      unknown: unknownCards,
      counts: {
        registered: registeredCards.length,
        unknown: unknownCards.length,
        total: registeredCards.length + unknownCards.length
      },
      history: history.slice(-20),
      lastUpdate,
      serverTime: nowISO()
    });
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const body = req.body || {};
  const { uid, action, name, meta } = body;
  const clean = cleanUid(uid);
  if (!clean) return res.status(400).json({ error: "UID kosong" });

  /* ===== REGISTER KARTU BARU ===== */
  if (action === "register") {
    if (!registeredCards.find(c => c.uid === clean)) {
      registeredCards.push({
        uid: clean,
        name: name || "Kartu Baru",
        addedAt: nowISO(),
        source: meta?.source || "admin",
        meta: meta || null
      });
    }
    unknownCards = unknownCards.filter(c => c.uid !== clean);
    pushHistory({ type: "register", uid: clean, name: name || "Kartu Baru", timestamp: nowISO() });
    return res.status(200).json({
      ok: true,
      registered: registeredCards,
      unknown: unknownCards,
      counts: {
        registered: registeredCards.length,
        unknown: unknownCards.length
      },
      serverTime: nowISO()
    });
  }

  /* ===== UNREGISTER / HAPUS KARTU ===== */
  if (action === "unregister" || action === "remove") {
    registeredCards = registeredCards.filter(c => c.uid !== clean);
    pushHistory({ type: "unregister", uid: clean, timestamp: nowISO() });
    return res.status(200).json({
      ok: true,
      registered: registeredCards,
      unknown: unknownCards,
      counts: {
        registered: registeredCards.length,
        unknown: unknownCards.length
      },
      serverTime: nowISO()
    });
  }

  /* ===== TAMBAH UNKNOWN (otomatis dari scan) ===== */
  if (action === "add_unknown") {
    const existing = unknownCards.find(c => c.uid === clean);
    if (!existing) {
      unknownCards.push({
        uid: clean,
        detectedAt: nowISO(),
        lastSeen: nowISO(),
        count: 1,
        source: meta?.source || "web",
        meta: meta || null
      });
    } else {
      existing.lastSeen = nowISO();
      existing.count = (existing.count || 1) + 1;
      if (meta) existing.meta = { ...(existing.meta || {}), ...meta };
    }
    pushHistory({ type: "unknown", uid: clean, timestamp: nowISO() });
    return res.status(200).json({
      ok: true,
      unknown: unknownCards,
      counts: {
        registered: registeredCards.length,
        unknown: unknownCards.length
      },
      serverTime: nowISO()
    });
  }

  /* ===== RENAME KARTU TERDAFTAR ===== */
  if (action === "rename") {
    const card = registeredCards.find(c => c.uid === clean);
    if (!card) return res.status(404).json({ error: "Kartu tidak ditemukan" });
    card.name = name || card.name;
    card.updatedAt = nowISO();
    pushHistory({ type: "rename", uid: clean, name: card.name, timestamp: nowISO() });
    return res.status(200).json({
      ok: true,
      registered: registeredCards,
      serverTime: nowISO()
    });
  }

  /* ===== CLEAR UNKNOWN ===== */
  if (action === "clear_unknown") {
    unknownCards = [];
    pushHistory({ type: "clear_unknown", timestamp: nowISO() });
    return res.status(200).json({
      ok: true,
      unknown: unknownCards,
      serverTime: nowISO()
    });
  }

  return res.status(400).json({ error: "Action tidak valid" });
}
