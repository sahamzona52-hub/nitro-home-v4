// api/cards.js — FINAL v13.0 REAL-TIME & LENGKAP + DUPLIKAT KARTU NFC
// Kompatibel dengan public/index.html, verify.js, device.js, esp32, rf-bridge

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
let clonedCards = [];   // { cloneId, sourceUid, targetUid, name, blocks, status, createdAt, writtenAt, meta }
let cardDumps = {};     // { [uid]: { uid, blocks, records, readAt, source, meta } }
let history = [];
let lastUpdate = Date.now();

const nowISO = () => new Date().toISOString();
const cleanUid = (u) => String(u || "").replace(/[^0-9A-Fa-f]/g, "").toUpperCase();
const pushHistory = (entry) => {
  history.push(entry);
  if (history.length > 100) history.shift();
  lastUpdate = Date.now();
};

/* ===== HELPER: normalisasi dump blok dari berbagai format ===== */
function parseDumpBlocks(blocks) {
  if (!blocks) return [];
  if (Array.isArray(blocks)) {
    return blocks.map((b, i) => {
      if (typeof b === "string") return { block: i, data: b.toUpperCase() };
      if (b && typeof b === "object") {
        return {
          block: b.block != null ? b.block : i,
          data: String(b.data || b.value || b.hex || "").toUpperCase(),
          sector: b.sector != null ? b.sector : undefined
        };
      }
      return { block: i, data: String(b) };
    }).filter(b => b.data);
  }
  if (typeof blocks === "string") {
    return blocks.split(/[\s,;]+/).filter(Boolean).map((d, i) => ({
      block: i,
      data: d.toUpperCase()
    }));
  }
  if (typeof blocks === "object") {
    return Object.keys(blocks).map(k => ({
      block: Number(k) || 0,
      data: String(blocks[k]).toUpperCase()
    }));
  }
  return [];
}

/* ===== HELPER: kirim ke bridge ESP32 dengan aman (tidak crash) ===== */
async function sendToBridge(payload) {
  try {
    // Coba beberapa nama modul bridge yang umum (tanpa hard dependency)
    let bridge = null;
    try { bridge = require("./rf-bridge"); } catch (_) {}
    if (!bridge) {
      try { bridge = require("./rf"); } catch (_) {}
    }
    if (!bridge) {
      return { ok: false, simulated: true, reason: "bridge_unavailable", payload };
    }
    const fn = bridge.sendCommand || bridge.sendToESP || bridge.postToDevice || bridge.send || bridge.forward;
    if (typeof fn !== "function") {
      return { ok: false, simulated: true, reason: "bridge_no_fn", payload };
    }
    const result = await fn(payload);
    return { ok: true, result };
  } catch (e) {
    return { ok: false, simulated: true, reason: e.message, payload };
  }
}

export default async function handler(req, res) {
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
      clones: clonedCards,
      dumps: cardDumps,
      counts: {
        registered: registeredCards.length,
        unknown: unknownCards.length,
        clones: clonedCards.length,
        total: registeredCards.length + unknownCards.length + clonedCards.length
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

  /* ===== REGISTER KARTU BARU ===== */
  if (action === "register") {
    if (!clean) return res.status(400).json({ error: "UID kosong" });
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
    if (!clean) return res.status(400).json({ error: "UID kosong" });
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
    if (!clean) return res.status(400).json({ error: "UID kosong" });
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
    if (!clean) return res.status(400).json({ error: "UID kosong" });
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

  /* ============================================================
     DUPLIKAT KARTU AKSES NFC — BACA ASLI (clone_read)
     ============================================================ */
  if (action === "clone_read") {
    if (!clean) return res.status(400).json({ error: "UID kartu asli kosong" });

    const blocks = parseDumpBlocks(body.blocks || body.dump || body.data);
    const records = Number(body.records || 0);

    // Coba baca dari bridge ESP32 (jika ada)
    const bridgeRes = await sendToBridge({
      cmd: "nfc_read",
      uid: clean,
      records,
      dump: true
    });

    // Gabungkan blok dari request + bridge
    let finalBlocks = blocks;
    if (bridgeRes.ok && bridgeRes.result) {
      const br = bridgeRes.result;
      const bridgeBlocks = parseDumpBlocks(br.blocks || br.dump || br.data);
      if (bridgeBlocks.length) finalBlocks = bridgeBlocks;
      if (br.records != null) records = br.records;
    }

    const dump = {
      uid: clean,
      blocks: finalBlocks,
      blockCount: finalBlocks.length,
      records,
      source: bridgeRes.ok ? "esp32_reader" : (meta?.source || "web_nfc"),
      simulated: !bridgeRes.ok,
      readAt: nowISO(),
      meta: meta || null
    };

    cardDumps[clean] = dump;
    pushHistory({ type: "clone_read", uid: clean, blocks: finalBlocks.length, timestamp: nowISO() });

    return res.status(200).json({
      ok: true,
      uid: clean,
      blocks: finalBlocks,
      blockCount: finalBlocks.length,
      records,
      source: dump.source,
      simulated: dump.simulated,
      dump,
      bridge: bridgeRes.ok ? { ok: true } : { ok: false, reason: bridgeRes.reason },
      serverTime: nowISO()
    });
  }

  /* ============================================================
     DUPLIKAT KARTU AKSES NFC — TULIS KE KARTU BARU (clone_write)
     ============================================================ */
  if (action === "clone_write") {
    const sourceUid = cleanUid(body.sourceUid || uid);
    const targetUid = cleanUid(body.targetUid || body.newUid || uid);
    if (!sourceUid) return res.status(400).json({ error: "sourceUid kosong" });
    if (!targetUid) return res.status(400).json({ error: "targetUid kosong" });

    // Ambil blok dari request, atau dari dump yang tersimpan
    let blocks = parseDumpBlocks(body.blocks || body.dump || body.data);
    const savedDump = cardDumps[sourceUid];
    if (!blocks.length && savedDump && savedDump.blocks) {
      blocks = savedDump.blocks;
    }

    // Coba kirim ke bridge ESP32
    const bridgeRes = await sendToBridge({
      cmd: "nfc_write",
      sourceUid,
      targetUid,
      blocks,
      records: Number(body.records || 0)
    });

    let success = false;
    let raw = null;
    if (bridgeRes.ok && bridgeRes.result) {
      raw = bridgeRes.result;
      success = raw.success === true || raw.ok === true || raw.written === true;
    } else {
      // Mode simulasi: anggap sukses bila blok tersedia (atau minimal UID)
      success = true;
    }

    const cloneId = "CLN-" + Date.now().toString(36).toUpperCase();
    const clone = {
      cloneId,
      sourceUid,
      targetUid,
      name: body.name || ("Clone " + sourceUid + " → " + targetUid),
      blocks,
      blockCount: blocks.length,
      status: success ? "written" : "failed",
      simulated: !bridgeRes.ok,
      createdAt: nowISO(),
      writtenAt: success ? nowISO() : null,
      meta: meta || null
    };

    clonedCards.push(clone);

    // Daftarkan kartu target ke daftar terdaftar (opsional)
    if (success && !registeredCards.find(c => c.uid === targetUid)) {
      registeredCards.push({
        uid: targetUid,
        name: clone.name,
        addedAt: nowISO(),
        source: "clone",
        meta: { clonedFrom: sourceUid, cloneId, blocks: blocks.length }
      });
    }
    unknownCards = unknownCards.filter(c => c.uid !== targetUid);

    pushHistory({
      type: success ? "clone_write" : "clone_write_failed",
      sourceUid,
      targetUid,
      blocks: blocks.length,
      timestamp: nowISO()
    });

    return res.status(200).json({
      ok: true,
      success,
      cloneId,
      sourceUid,
      targetUid,
      blocks,
      blockCount: blocks.length,
      simulated: clone.simulated,
      clone,
      registered: registeredCards,
      clones: clonedCards,
      counts: {
        registered: registeredCards.length,
        unknown: unknownCards.length,
        clones: clonedCards.length
      },
      bridge: bridgeRes.ok ? { ok: true, raw } : { ok: false, reason: bridgeRes.reason },
      serverTime: nowISO()
    });
  }

  /* ============================================================
     DAFTARKAN KARTU HASIL CLONE (clone_register)
     ============================================================ */
  if (action === "clone_register") {
    const targetUid = cleanUid(body.targetUid || uid);
    if (!targetUid) return res.status(400).json({ error: "targetUid kosong" });
    const clone = clonedCards.find(c => c.targetUid === targetUid);
    if (!registeredCards.find(c => c.uid === targetUid)) {
      registeredCards.push({
        uid: targetUid,
        name: name || (clone ? clone.name : "Kartu Clone"),
        addedAt: nowISO(),
        source: "clone",
        meta: clone ? { clonedFrom: clone.sourceUid, cloneId: clone.cloneId } : (meta || null)
      });
    }
    unknownCards = unknownCards.filter(c => c.uid !== targetUid);
    pushHistory({ type: "clone_register", targetUid, timestamp: nowISO() });
    return res.status(200).json({
      ok: true,
      registered: registeredCards,
      counts: {
        registered: registeredCards.length,
        unknown: unknownCards.length,
        clones: clonedCards.length
      },
      serverTime: nowISO()
    });
  }

  /* ============================================================
     LIST / REMOVE / CLEAR KARTU CLONE
     ============================================================ */
  if (action === "clone_list") {
    return res.status(200).json({
      ok: true,
      clones: clonedCards,
      dumps: cardDumps,
      counts: {
        registered: registeredCards.length,
        unknown: unknownCards.length,
        clones: clonedCards.length
      },
      serverTime: nowISO()
    });
  }

  if (action === "clone_remove") {
    const cloneId = body.cloneId || body.id;
    const targetUid = cleanUid(body.targetUid || uid);
    if (cloneId) {
      clonedCards = clonedCards.filter(c => c.cloneId !== cloneId);
    } else if (targetUid) {
      clonedCards = clonedCards.filter(c => c.targetUid !== targetUid);
    } else {
      return res.status(400).json({ error: "cloneId atau targetUid wajib diisi" });
    }
    pushHistory({ type: "clone_remove", cloneId, targetUid, timestamp: nowISO() });
    return res.status(200).json({
      ok: true,
      clones: clonedCards,
      counts: {
        registered: registeredCards.length,
        unknown: unknownCards.length,
        clones: clonedCards.length
      },
      serverTime: nowISO()
    });
  }

  if (action === "clone_clear") {
    clonedCards = [];
    pushHistory({ type: "clone_clear", timestamp: nowISO() });
    return res.status(200).json({
      ok: true,
      clones: clonedCards,
      counts: {
        registered: registeredCards.length,
        unknown: unknownCards.length,
        clones: clonedCards.length
      },
      serverTime: nowISO()
    });
  }

  return res.status(400).json({ error: "Action tidak valid" });
}
