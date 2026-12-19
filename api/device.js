// api/device.js
const ALLOWED_UIDS = ["C97F2F12"];

let lastStatus = {
  online: false,
  lastSeen: null,
  lastUid: null,
  doorOpen: false,
  lastAction: null,
  source: null,
  network: null
};

let unknownDevices = [];

export default function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "GET") {
    return res.status(200).json({
      ...lastStatus,
      unknownCount: unknownDevices.length
    });
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const { uid, device, action, source, network } = req.body || {};

  if (action === "status") {
    lastStatus.online = true;
    lastStatus.lastSeen = new Date().toISOString();
    lastStatus.network = network || "4g_lte";
    return res.status(200).json({ ok: true, status: lastStatus });
  }

  if (uid) {
    const cleanUid = String(uid).replace(/[^0-9A-Fa-f]/g, "").toUpperCase();
    const granted = ALLOWED_UIDS.includes(cleanUid);

    lastStatus.online = true;
    lastStatus.lastSeen = new Date().toISOString();
    lastStatus.lastUid = cleanUid;
    lastStatus.doorOpen = granted;
    lastStatus.lastAction = granted ? "granted" : "denied";
    lastStatus.source = source || "esp32";
    lastStatus.network = network || "4g_lte";

    if (!granted) {
      if (!unknownDevices.find(c => c.uid === cleanUid)) {
        unknownDevices.push({
          uid: cleanUid,
          device: device || "unknown",
          detectedAt: new Date().toISOString(),
          source: lastStatus.source
        });
      }
    }

    return res.status(200).json({
      granted,
      uid: cleanUid,
      category: granted ? "registered" : "unknown",
      device: device || "unknown",
      message: granted ? "Akses diterima" : "Akses ditolak",
      timestamp: new Date().toISOString()
    });
  }

  if (action === "open") {
    lastStatus.online = true;
    lastStatus.lastSeen = new Date().toISOString();
    lastStatus.doorOpen = true;
    lastStatus.lastAction = "remote_open";
    lastStatus.source = source || "hp";
    lastStatus.network = network || "4g";

    return res.status(200).json({
      ok: true,
      message: "Perintah buka pintu dikirim",
      timestamp: new Date().toISOString()
    });
  }

  return res.status(400).json({ error: "Permintaan tidak valid" });
}
