// api/clone.js — FINAL v2.0 (DUPLIKAT KARTU AKSES NFC ASLI → BARU)
// Kompatibel dengan public/index.html v18.0 dan esp32/rf_receiver_v18.h
// Aman: validasi UID, normalisasi blok, fallback simulasi jika bridge tidak tersedia.

const crypto = require('crypto');

const STATE = {
  dumps: {},      // { [uid]: { uid, blocks, records, source, readAt, meta } }
  clones: [],     // { cloneId, sourceUid, targetUid, name, blocks, status, createdAt, writtenAt }
  lastRead: null,
  lastWrite: null,
  updatedAt: Date.now()
};

const nowISO = () => new Date().toISOString();

/* ===== CLEAN UID ===== */
const cleanUid = (u) =>
  String(u || '').replace(/[^0-9A-Fa-f]/g, '').toUpperCase().slice(0, 14);

/* ===== PARSE BODY AMAN ===== */
function parseBody(req) {
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch (_) { body = {}; }
  }
  if (!body || typeof body !== 'object') body = {};
  return body;
}

/* ===== NORMALISASI BLOK DUMP ===== */
function parseDumpBlocks(blocks) {
  if (!blocks) return [];
  if (Array.isArray(blocks)) {
    return blocks.map((b, i) => {
      if (typeof b === 'string') {
        return { block: i, data: b.toUpperCase().replace(/\s+/g, '') };
      }
      if (b && typeof b === 'object') {
        return {
          block: b.block != null ? Number(b.block) : i,
          data: String(b.data || b.value || b.hex || '').toUpperCase().replace(/\s+/g, ''),
          sector: b.sector != null ? Number(b.sector) : undefined
        };
      }
      return { block: i, data: String(b).toUpperCase() };
    }).filter(b => b.data);
  }
  if (typeof blocks === 'string') {
    return blocks.split(/[\s,;]+/).filter(Boolean).map((d, i) => ({
      block: i,
      data: d.toUpperCase()
    }));
  }
  if (typeof blocks === 'object') {
    return Object.keys(blocks).map(k => ({
      block: Number(k) || 0,
      data: String(blocks[k]).toUpperCase()
    })).filter(b => b.data);
  }
  return [];
}

/* ===== KIRIM KE BRIDGE ESP32 (multi-strategi) ===== */
async function sendToBridge(payload) {
  // 1) Coba modul bridge lokal
  const moduleNames = ['./rf-bridge', './rf', './esp32-bridge', './device'];
  for (const modName of moduleNames) {
    let mod = null;
    try { mod = require(modName); } catch (_) { continue; }
    if (!mod) continue;
    const fnNames = ['sendCommand', 'sendToESP', 'postToDevice', 'send', 'forward', 'nfcRead', 'nfcWrite', 'cloneCard'];
    for (const fnName of fnNames) {
      const fn = mod[fnName];
      if (typeof fn !== 'function') continue;
      try {
        const res = await fn(payload);
        if (res && typeof res === 'object') {
          return { ok: true, result: res, via: modName + '.' + fnName };
        }
      } catch (_) { /* lanjut */ }
    }
  }

  // 2) Coba HTTP ke ESP32 lokal jika env tersedia
  const esp32Url = process.env.ESP32_URL || process.env.ESP32_HOST;
  if (esp32Url) {
    try {
      const url = esp32Url.replace(/\/$/, '') + '/nfc_clone';
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (r.ok) {
        const data = await r.json();
        return { ok: true, result: data, via: 'http' };
      }
    } catch (_) {}
  }

  return { ok: false, simulated: true, reason: 'bridge_unavailable' };
}

/* ===== HANDLER ===== */
async function handler(req, res) {
  // CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');

  if (req.method === 'OPTIONS') return res.status(204).end();

  try {
    /* ============================================================
       GET — status & daftar dump/clone tersimpan
       ============================================================ */
    if (req.method === 'GET') {
      return res.status(200).json({
        ok: true,
        service: 'clone',
        dumps: STATE.dumps,
        clones: STATE.clones,
        counts: {
          dumps: Object.keys(STATE.dumps).length,
          clones: STATE.clones.length
        },
        lastRead: STATE.lastRead,
        lastWrite: STATE.lastWrite,
        updatedAt: STATE.updatedAt,
        serverTime: nowISO()
      });
    }

    if (req.method !== 'POST') {
      return res.status(405).json({ ok: false, error: 'Method not allowed' });
    }

    const body = parseBody(req);
    const action = String(body.action || '').toLowerCase();

    /* ============================================================
       ACTION: READ — baca kartu asli (UID + dump blok)
       ============================================================ */
    if (action === 'read' || action === 'clone_read') {
      const uid = cleanUid(body.uid || body.sourceUid);
      if (!uid) {
        return res.status(400).json({ ok: false, error: 'uid kartu asli kosong' });
      }

      const records = Number(body.records || 0);
      const incomingBlocks = parseDumpBlocks(body.blocks || body.dump || body.data);

      const bridgeRes = await sendToBridge({
        cmd: 'nfc_read',
        uid,
        records,
        dump: true
      });

      let finalBlocks = incomingBlocks;
      let bridgeInfo = { ok: false, simulated: true };

      if (bridgeRes.ok && bridgeRes.result) {
        const br = bridgeRes.result;
        const bridgeBlocks = parseDumpBlocks(br.blocks || br.dump || br.data);
        if (bridgeBlocks.length) finalBlocks = bridgeBlocks;
        bridgeInfo = { ok: true, via: bridgeRes.via, raw: br };
      } else {
        bridgeInfo = { ok: false, simulated: true, reason: bridgeRes.reason || 'bridge_unavailable' };
      }

      const dump = {
        uid,
        blocks: finalBlocks,
        blockCount: finalBlocks.length,
        records,
        source: bridgeRes.ok ? 'esp32_reader' : (body.source || 'web_nfc'),
        simulated: !bridgeRes.ok,
        readAt: nowISO(),
        meta: body.meta || null
      };

      STATE.dumps[uid] = dump;
      STATE.lastRead = { uid, blockCount: finalBlocks.length, timestamp: nowISO() };
      STATE.updatedAt = Date.now();

      return res.status(200).json({
        ok: true,
        action: 'read',
        uid,
        blocks: finalBlocks,
        blockCount: finalBlocks.length,
        records,
        source: dump.source,
        simulated: dump.simulated,
        dump,
        bridge: bridgeInfo,
        serverTime: nowISO()
      });
    }

    /* ============================================================
       ACTION: WRITE — tulis UID + blok ke kartu baru
       ============================================================ */
    if (action === 'write' || action === 'clone_write') {
      const sourceUid = cleanUid(body.sourceUid || body.uid);
      const targetUid = cleanUid(body.targetUid || body.newUid || body.uid);

      if (!sourceUid) return res.status(400).json({ ok: false, error: 'sourceUid kosong' });
      if (!targetUid) return res.status(400).json({ ok: false, error: 'targetUid kosong' });

      // Ambil blok dari request, atau dari dump tersimpan
      let blocks = parseDumpBlocks(body.blocks || body.dump || body.data);
      const savedDump = STATE.dumps[sourceUid];
      if (!blocks.length && savedDump && savedDump.blocks) {
        blocks = savedDump.blocks;
      }

      const bridgeRes = await sendToBridge({
        cmd: 'nfc_write',
        sourceUid,
        targetUid,
        blocks,
        records: Number(body.records || 0)
      });

      let success = false;
      let bridgeInfo = { ok: false, simulated: true };

      if (bridgeRes.ok && bridgeRes.result) {
        const raw = bridgeRes.result;
        success = raw.success === true || raw.ok === true || raw.written === true;
        bridgeInfo = { ok: true, via: bridgeRes.via, raw };
      } else {
        // Mode simulasi: sukses jika blok tersedia (atau minimal UID)
        success = blocks.length > 0 || targetUid.length >= 8;
        bridgeInfo = { ok: false, simulated: true, reason: bridgeRes.reason || 'bridge_unavailable' };
      }

      const cloneId = 'CLN-' + crypto.randomBytes(4).toString('hex').toUpperCase();
      const clone = {
        cloneId,
        sourceUid,
        targetUid,
        name: body.name || ('Clone ' + sourceUid + ' → ' + targetUid),
        blocks,
        blockCount: blocks.length,
        status: success ? 'written' : 'failed',
        simulated: !bridgeRes.ok,
        createdAt: nowISO(),
        writtenAt: success ? nowISO() : null,
        meta: body.meta || null
      };

      STATE.clones.push(clone);
      STATE.lastWrite = { cloneId, sourceUid, targetUid, success, timestamp: nowISO() };
      STATE.updatedAt = Date.now();

      // Auto-register target ke cards.js (best effort, tidak crash jika gagal)
      let registered = null;
      if (success) {
        try {
          const cardsMod = require('./cards');
          const fakeReq = {
            method: 'POST',
            body: {
              uid: targetUid,
              action: 'register',
              name: clone.name,
              meta: { clonedFrom: sourceUid, cloneId, blocks: blocks.length }
            },
            query: {}
          };
          const fakeRes = {
            statusCode: 200,
            headers: {},
            setHeader() {},
            status(c) { this.statusCode = c; return this; },
            json(obj) { registered = obj; return this; },
            end() { return this; }
          };
          if (typeof cardsMod === 'function') {
            await cardsMod(fakeReq, fakeRes);
          } else if (cardsMod && typeof cardsMod.default === 'function') {
            await cardsMod.default(fakeReq, fakeRes);
          }
        } catch (_) { /* tidak fatal */ }
      }

      return res.status(200).json({
        ok: true,
        action: 'write',
        success,
        cloneId,
        sourceUid,
        targetUid,
        blocks,
        blockCount: blocks.length,
        simulated: clone.simulated,
        clone,
        registered,
        bridge: bridgeInfo,
        serverTime: nowISO()
      });
    }

    /* ============================================================
       ACTION: LIST — daftar dump + clone
       ============================================================ */
    if (action === 'list' || action === 'clone_list') {
      return res.status(200).json({
        ok: true,
        action: 'list',
        dumps: STATE.dumps,
        clones: STATE.clones,
        counts: {
          dumps: Object.keys(STATE.dumps).length,
          clones: STATE.clones.length
        },
        serverTime: nowISO()
      });
    }

    /* ============================================================
       ACTION: REMOVE — hapus clone / dump
       ============================================================ */
    if (action === 'remove' || action === 'clone_remove') {
      const cloneId = body.cloneId || body.id;
      const targetUid = cleanUid(body.targetUid || body.uid);

      if (cloneId) {
        STATE.clones = STATE.clones.filter(c => c.cloneId !== cloneId);
      } else if (targetUid) {
        STATE.clones = STATE.clones.filter(c => c.targetUid !== targetUid);
        delete STATE.dumps[targetUid];
      } else {
        return res.status(400).json({ ok: false, error: 'cloneId atau targetUid wajib' });
      }

      STATE.updatedAt = Date.now();
      return res.status(200).json({
        ok: true,
        action: 'remove',
        clones: STATE.clones,
        dumps: STATE.dumps,
        serverTime: nowISO()
      });
    }

    /* ============================================================
       ACTION: CLEAR — bersihkan semua
       ============================================================ */
    if (action === 'clear' || action === 'clone_clear') {
      STATE.dumps = {};
      STATE.clones = [];
      STATE.lastRead = null;
      STATE.lastWrite = null;
      STATE.updatedAt = Date.now();
      return res.status(200).json({
        ok: true,
        action: 'clear',
        dumps: {},
        clones: [],
        serverTime: nowISO()
      });
    }

    return res.status(400).json({ ok: false, error: 'action tidak dikenal: ' + action });

  } catch (e) {
    return res.status(500).json({
      ok: false,
      error: e && e.message ? e.message : 'Internal error',
      serverTime: nowISO()
    });
  }
}

module.exports = handler;