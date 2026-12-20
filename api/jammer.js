// api/jammer.js — kontrol lewat MQTT (ESP32 4G subscribe)
import mqtt from "mqtt";

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(200).end();

  const BROKER = process.env.MQTT_BROKER || "wss://broker.hivemq.com:8884/mqtt";
  const TOPIC_CMD  = process.env.MQTT_TOPIC_CMD  || "nitro/jammer/cmd";
  const TOPIC_STAT = process.env.MQTT_TOPIC_STAT || "nitro/jammer/status";

  try {
    const client = mqtt.connect(BROKER);
    await new Promise((ok, err) => {
      client.once("connect", ok);
      client.once("error", err);
      setTimeout(() => err(new Error("MQTT timeout")), 4000);
    });

    if (req.method === "POST") {
      const { action, mode } = req.body || {};
      let cmd = "";
      if (action === "start") cmd = "start";
      else if (action === "stop") cmd = "stop";
      else if (action === "help") cmd = "help";
      else if (action === "mode" && mode) cmd = mode;

      if (!cmd) {
        client.end();
        return res.status(400).json({ ok: false, error: "action invalid" });
      }

      client.publish(TOPIC_CMD, cmd);
      client.end();
      return res.status(200).json({ ok: true, sent: cmd });
    }

    if (req.method === "GET") {
      const status = await new Promise((resolve) => {
        let done = false;
        client.subscribe(TOPIC_STAT, { qos: 0 });
        client.on("message", (t, msg) => {
          if (t === TOPIC_STAT && !done) {
            done = true;
            try { resolve(JSON.parse(msg.toString())); }
            catch { resolve({ active: false, mode: "r", raw: msg.toString() }); }
          }
        });
        setTimeout(() => { if (!done) resolve({ active: false, mode: "r", offline: true }); }, 2000);
      });
      client.end();
      return res.status(200).json({ ok: true, ...status });
    }

    client.end();
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  } catch (e) {
    return res.status(200).json({ ok: false, error: e.message });
  }
}
