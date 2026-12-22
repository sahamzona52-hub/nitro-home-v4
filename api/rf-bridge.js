// api/rf-bridge.js — BRIDGE TELEMETRY ASLI ESP32 → api/rf.js v17 (TANPA UBAH v17)
// Tugas:
// 1. Terima payload dari ESP32 (rssi, lqi, crc, raw, marcState, partNumber, version)
// 2. Simpan di globalThis.__RF_REAL_TELEM__[ackKey]
// 3. Teruskan ke handler v17 (import rfHandler from "./rf.js")
// 4. Patch res.json agar field telemetry di response diganti dengan data ASLI ESP32
//
// Letakkan di: api/rf-bridge.js
// ESP32 kirim ke: POST /api/rf-bridge
// HTML tetap ke:  GET/POST /api/rf  (tidak diubah, tetap pakai v17)
// via vercel.json rewrite: /api/rf-bridge → /api/rf  (opsional)

import rfHandler from "./rf.js";

const REAL_KEY = "__RF_REAL_TELEM__";
const REAL_ACK_KEY = "__RF_REAL_ACK__";

function getRealStore() {
  if (!globalThis[REAL_KEY]) globalThis[REAL_KEY] = {};
  return globalThis[REAL_KEY];
}
function getAckStore() {
  if (!globalThis[REAL_ACK_KEY]) globalThis[REAL_ACK_KEY] = {};
  return globalThis[REAL_ACK_KEY];
}

function extractReal(body) {
  const hw = body.hardware && typeof body.hardware === "object" ? body.hardware : {};
  const rssi = body.rssi != null ? Number(body.rssi) : (body.rssi_dbm != null ? Number(body.rssi_dbm) : null);
  const lqi = body.lqi != null ? Number(body.lqi) : null;
  const crc = body.crc != null ? String(body.crc) : null;
  const raw = body.raw != null ? String(body.raw).toUpperCase() : (body.rawHex != null ? String(body.rawHex).toUpperCase() : null);
  const marc = body.marcState != null ? String(body.marcState).toUpperCase() : (body.state != null ? String(body.state).toUpperCase() : null);
  const part = body.partNumber != null ? String(body.partNumber) : (hw.partNumber != null ? String(hw.partNumber) : null);
  const ver = body.version != null ? String(body.version) : (hw.version != null ? String(hw.version) : null);
  const chipId = body.chipId != null ? String(body.chipId) : (hw.chipId != null ? String(hw.chipId) : null);
  const crcValid = body.crcValid != null ? !!body.crcValid : null;
  const payloadWidth = body.payloadWidth != null ? Number(body.payloadWidth) : null;
  const packet = body.packet && typeof body.packet === "object" ? body.packet : null;

  const anyReal = rssi != null || lqi != null || crc != null || raw != null || marc != null;
  return {
    rssi, lqi, crc, raw, marcState: marc, partNumber: part, version: ver,
    chipId, crcValid, payloadWidth, packet, hardware: hw,
    telemetrySource: anyReal ? "esp32_real" : "server_simulated",
    telemetryReal: anyReal
  };
}

function patchTelemetry(obj, real) {
  if (!obj || typeof obj !== "object" || !real) return obj;
  const out = { ...obj };
  if (real.rssi != null) { out.rssi = real.rssi; out.rssi_dbm = real.rssi; }
  if (real.lqi != null) {
    out.lqi = real.lqi;
    out.lqi_pct = Math.round((real.lqi / 255) * 100);
  }
  if (real.crc != null) out.crc = real.crc;
  if (real.raw != null) { out.raw = real.raw; out.rawHex = real.raw; }
  if (real.marcState != null) { out.marcState = real.marcState; out.state = real.marcState; }
  if (real.partNumber != null) out.partNumber = real.partNumber;
  if (real.version != null) out.version = real.version;
  if (real.chipId != null) out.chipId = real.chipId;
  if (real.crcValid != null) out.crcValid = real.crcValid;

  if (real.hardware && Object.keys(real.hardware).length) {
    out.hardware = { ...(out.hardware || {}), ...real.hardware };
  }
  if (real.packet) {
    out.packet = {
      ...(out.packet || {}),
      ...real.packet,
      raw: real.packet.raw || out.raw || real.raw,
      crc: real.packet.crc || out.crc || real.crc,
      crcValid: real.packet.crcValid !== undefined ? real.packet.crcValid : (real.crcValid !== null ? real.crcValid : true),
      payloadWidth: real.packet.payloadWidth != null ? real.packet.payloadWidth : (real.payloadWidth != null ? real.payloadWidth : (out.packet && out.packet.payloadWidth))
    };
  } else if (out.packet) {
    out.packet = { ...out.packet };
    if (real.raw) out.packet.raw = real.raw;
    if (real.crc) out.packet.crc = real.crc;
    if (real.crcValid != null) out.packet.crcValid = real.crcValid;
    if (real.payloadWidth != null) out.packet.payloadWidth = real.payloadWidth;
  }
  out.telemetrySource = real.telemetrySource;
  out.telemetryReal = real.telemetryReal;
  return out;
}

function deepPatchResponse(json, real) {
  if (!json || typeof json !== "object") return json;
  const patched = { ...json };
  if (patched.last) patched.last = patchTelemetry(patched.last, real);
  if (patched.data) patched.data = patchTelemetry(patched.data, real);
  if (patched.telemetry) patched.telemetry = patchTelemetry(patched.telemetry, real);
  if (Array.isArray(patched.log) && patched.log.length) {
    const idx = patched.log.length - 1;
    patched.log[idx] = patchTelemetry(patched.log[idx], real);
  }
  if (patched.telemetryReal === undefined) patched.telemetryReal = real.telemetryReal;
  if (patched.telemetrySource === undefined) patched.telemetrySource = real.telemetrySource;
  return patched;
}

// ===== HANDLER BRIDGE =====
export default async function bridgeHandler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");

  if (req.method === "OPTIONS") return res.status(204).end();

  const body = req.body || {};

  // Action khusus relay_ack & relay_pending yang belum ada di v17
  if (req.method === "POST" && body.action === "relay_ack") {
    const acks = getAckStore();
    const ackId = String(body.ackId || "").toUpperCase();
    const dev = String(body.device || "esp32").toUpperCase();
    const entry = {
      ackId: ackId || ("ACK-" + Math.random().toString(36).slice(2, 10).toUpperCase()),
      device: dev,
      ok: body.ok !== false,
      note: body.note || "",
      ackAt: new Date().toISOString()
    };
    acks[entry.ackId] = entry;
    return res.status(200).json({
      ok: true, acknowledged: true, ack: entry,
      pendingRemaining: Object.keys(acks).length,
      serverTime: new Date().toISOString()
    });
  }
  if (req.method === "POST" && body.action === "relay_pending") {
    const acks = getAckStore();
    return res.status(200).json({
      ok: true, totalPending: Object.keys(acks).length,
      pending: Object.values(acks).slice(-50),
      serverTime: new Date().toISOString()
    });
  }

  // Simpan telemetry asli dari ESP32 (jika ada)
  let real = null;
  if (req.method === "POST") {
    real = extractReal(body);
    if (real.telemetryReal) {
      const store = getRealStore();
      const key = `${Number(body.freq || 0)}:${String(body.code || "").toUpperCase()}`;
      store[key] = real;
      if (Object.keys(store).length > 200) {
        const keys = Object.keys(store);
        for (let i = 0; i < 100; i++) delete store[keys[i]];
      }
    }
  }

  // Patch res.json agar response v17 otomatis pakai telemetry asli
  const origJson = res.json.bind(res);
  res.json = (payload) => {
    if (real && real.telemetryReal) {
      return origJson(deepPatchResponse(payload, real));
    }
    if (payload && typeof payload === "object") {
      payload.telemetrySource = payload.telemetrySource || "server_simulated";
      payload.telemetryReal = payload.telemetryReal === true;
    }
    return origJson(payload);
  };

  // Teruskan ke api/rf.js v17 (TIDAK DIUBAH)
  return rfHandler(req, res);
}