/* ============================================================
   QUAD RF JAMMER — MQTT WebSocket (BISA PAKET DATA 4G)
   ============================================================ */
let jammerActive = false;
let mqttClient = null;

const jamStatus   = document.getElementById("jamStatus");
const jamMode     = document.getElementById("jamMode");
const jamStartBtn = document.getElementById("jamStartBtn");
const jamStopBtn  = document.getElementById("jamStopBtn");
const jamResult   = document.getElementById("jamResult");
const modeBtns    = document.querySelectorAll(".mode-btn");

const MQTT_WS   = "wss://broker.hivemq.com:8884/mqtt";
const TOPIC_CMD  = "nitro/jammer/cmd";
const TOPIC_STAT = "nitro/jammer/status";

function mqttConnect() {
  mqttClient = mqtt.connect(MQTT_WS);

  mqttClient.on("connect", () => {
    jamResult.textContent = "Terhubung ke MQTT. Menunggu status ESP32...";
    mqttClient.subscribe(TOPIC_STAT);
    // Auto start saat terhubung
    setTimeout(() => sendJammerCmd("start"), 800);
  });

  mqttClient.on("message", (topic, payload) => {
    if (topic !== TOPIC_STAT) return;
    try {
      const data = JSON.parse(payload.toString());
      jamResult.textContent = JSON.stringify(data, null, 2);

      if (data.active) {
        jamStatus.textContent = "ACTIVE";
        jamStatus.className = "green";
        jamStartBtn.disabled = true;
        jamStopBtn.disabled = false;
        jammerActive = true;
      } else {
        jamStatus.textContent = "STANDBY";
        jamStatus.className = "gray";
        jamStartBtn.disabled = false;
        jamStopBtn.disabled = true;
        jammerActive = false;
      }
      if (data.mode) {
        jamMode.textContent = data.mode;
        jamMode.className = "green";
      }
    } catch (e) {}
  });

  mqttClient.on("error", (err) => {
    jamResult.textContent = "MQTT error: " + err.message;
  });
}

function sendJammerCmd(cmd) {
  if (!mqttClient || !mqttClient.connected) {
    jamResult.textContent = "MQTT belum terhubung, tunggu sebentar...";
    return;
  }
  mqttClient.publish(TOPIC_CMD, cmd);
  jamResult.textContent = `Perintah "${cmd}" dikirim ke ESP32`;
}

function startJammer() {
  sendJammerCmd("start");
  jamStartBtn.disabled = true;
  jamStopBtn.disabled = false;
  jamStatus.textContent = "ACTIVE";
  jamStatus.className = "green";
  if (navigator.vibrate) navigator.vibrate([100, 50, 200]);
}

function stopJammer() {
  sendJammerCmd("stop");
  jamStartBtn.disabled = false;
  jamStopBtn.disabled = true;
  jamStatus.textContent = "STANDBY";
  jamStatus.className = "gray";
}

function setJammerMode(mode) {
  jamMode.textContent = mode;
  jamMode.className = "green";
  modeBtns.forEach(b => b.classList.toggle("active", b.dataset.mode === mode));
  sendJammerCmd(mode === "?" ? "help" : mode);
}

jamStartBtn.addEventListener("click", startJammer);
jamStopBtn.addEventListener("click", stopJammer);
modeBtns.forEach(btn => {
  btn.addEventListener("click", () => setJammerMode(btn.dataset.mode));
});

// Auto connect saat halaman dibuka
window.addEventListener("load", mqttConnect);
