export default async function handler(req, res) {
  const ESP32_IP = process.env.ESP32_IP || "192.168.1.50";
  const ESP32_PORT = process.env.ESP32_PORT || 80;

  if (req.method === "GET") {
    try {
      const r = await fetch(`http://${ESP32_IP}:${ESP32_PORT}/jammer`);
      const data = await r.json();
      return res.status(200).json(data);
    } catch (e) {
      return res.status(200).json({ active: false, mode: "r", error: e.message });
    }
  }

  if (req.method === "POST") {
    const { action, mode } = req.body || {};
    let serialCmd = "";

    if (action === "start") serialCmd = "start\n";
    else if (action === "stop") serialCmd = "stop\n";
    else if (action === "help") serialCmd = "help\n";
    else if (action === "mode" && mode) serialCmd = `${mode}\n`;

    try {
      await fetch(`http://${ESP32_IP}:${ESP32_PORT}/jammer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cmd: serialCmd })
      });
      return res.status(200).json({ ok: true, sent: serialCmd.trim(), mode: mode || null });
    } catch (e) {
      return res.status(500).json({ ok: false, error: e.message });
    }
  }

  return res.status(405).json({ error: "Method not allowed" });
}