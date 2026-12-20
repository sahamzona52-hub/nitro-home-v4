// api/rf.js
const ALLOWED_RF = ["433:0x1A2B3C", "315:0x4D5E6F"];
let rfLog = [];
let lastRf = null;

export default function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "GET") {
    return res.status(200).json({
      total: rfLog.length,
      last: lastRf,
      log: rfLog.slice(-50),
      serverTime: new Date().toISOString()
    });
  }

  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const { freq, code, protocol, device, source } = req.body || {};
  if (!freq || !code) return res.status(400).json({ error: "freq & code wajib" });

  const key = `${freq}:${String(code).toUpperCase()}`;
  const granted = ALLOWED_RF.includes(key);

  const entry = {
    freq: Number(freq),
    code: String(code).toUpperCase(),
    protocol: protocol || "unknown",
    device: device || "unknown",
    source: source || "esp32_rf",
    granted,
    timestamp: new Date().toISOString()
  };

  rfLog.push(entry);
  if (rfLog.length > 200) rfLog.shift();
  lastRf = entry;

  return res.status(200).json({
    granted,
    category: granted ? "registered" : "unknown",
    message: granted ? `Remote ${freq}MHz dikenali` : `Remote ${freq}MHz tidak terdaftar`,
    data: entry
  });
}