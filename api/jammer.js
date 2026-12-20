// api/jammer.js — Versi tahan error & mendukung ESP32 via IP LAN / Tunnel
export default async function handler(req, res) {
  // Izinkan CORS kalau diakses dari domain frontend berbeda
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(200).end();

  // Ambil konfigurasi dari ENV Vercel; beri default jelas
  const ESP32_URL = (process.env.ESP32_URL || "").replace(/\/$/, "");
  const ESP32_IP  = process.env.ESP32_IP  || "";
  const ESP32_PORT = process.env.ESP32_PORT || "80";

  if (!ESP32_URL && !ESP32_IP) {
    return res.status(200).json({
      ok: false,
      active: false,
      mode: "r",
      error: "ESP32_IP / ESP32_URL belum diset di Environment Variables Vercel"
    });
  }

  const base = ESP32_URL || `http://${ESP32_IP}:${ESP32_PORT}`;

  // Helper fetch dengan timeout supaya tidak hang
  async function espFetch(path, opts = {}) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 5000);
    try {
      const r = await fetch(`${base}${path}`, { ...opts, signal: ctrl.signal });
      const text = await r.text();
      let json = null;
      try { json = JSON.parse(text); } catch {}
      return { ok: r.ok, status: r.status, json, raw: text.slice(0, 200) };
    } catch (e) {
      return { ok: false, status: 0, error: e.message };
    } finally {
      clearTimeout(t);
    }
  }

  if (req.method === "GET") {
    const r = await espFetch("/jammer");
    if (!r.ok) {
      return res.status(200).json({
        ok: false,
        active: false,
        mode: "r",
        error: `ESP32 tidak terjangkau (${r.error || r.status})`,
        hint: "Pastikan ESP32 online & IP benar / gunakan tunnel (Cloudflare/ngrok)"
      });
    }
    return res.status(200).json({ ok: true, ...(r.json || {}) });
  }

  if (req.method === "POST") {
    const { action, mode } = req.body || {};
    let cmd = "";
    if (action === "start") cmd = "start\n";
    else if (action === "stop") cmd = "stop\n";
    else if (action === "help") cmd = "help\n";
    else if (action === "mode" && mode) cmd = `${mode}\n`;
    else return res.status(400).json({ ok: false, error: "action tidak valid" });

    const r = await espFetch("/jammer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cmd })
    });

    if (!r.ok) {
      return res.status(200).json({
        ok: false,
        sent: cmd.trim(),
        error: `ESP32 gagal dihubungi (${r.error || r.status})`,
        hint: "Cek ESP32_IP / tunnel, pastikan ESP32 menyala dan satu jaringan"
      });
    }
    return res.status(200).json({ ok: true, sent: cmd.trim(), ...(r.json || {}) });
  }

  return res.status(405).json({ ok: false, error: "Method not allowed" });
}
