// api/verify.js
const ALLOWED_UIDS = ["C97F2F12"];
let unknownLog = [];

export default function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    return res.status(405).json({ granted: false, message: "Method tidak diizinkan" });
  }

  const { uid, source } = req.body || {};
  if (!uid) return res.status(400).json({ granted: false, message: "UID kosong" });

  const cleanUid = String(uid).replace(/[^0-9A-Fa-f]/g, "").toUpperCase();
  const isAllowed = ALLOWED_UIDS.includes(cleanUid);

  if (!isAllowed && !unknownLog.find(c => c.uid === cleanUid)) {
    unknownLog.push({
      uid: cleanUid,
      detectedAt: new Date().toISOString(),
      source: source || "web"
    });
  }

  return res.status(200).json({
    granted: isAllowed,
    uid: cleanUid,
    source: source || "web",
    category: isAllowed ? "registered" : "unknown",
    message: isAllowed ? "Akses diterima. Pintu terbuka." : "Kartu/HP tidak terdaftar!",
    timestamp: new Date().toISOString()
  });
}
