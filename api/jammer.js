/* ============================================================
   QUAD RF JAMMER — LANGSUNG KE ESP32 (AUTO START NYATA)
   ============================================================ */
let jammerActive = false;
let esp32Base = localStorage.getItem("esp32Base") || "http://192.168.1.50";

const esp32BaseInput = document.getElementById("esp32Base");
const esp32SaveBtn   = document.getElementById("esp32SaveBtn");
const jamStatus      = document.getElementById("jamStatus");
const jamMode        = document.getElementById("jamMode");
const jamStartBtn    = document.getElementById("jamStartBtn");
const jamStopBtn     = document.getElementById("jamStopBtn");
const jamResult      = document.getElementById("jamResult");
const modeBtns       = document.querySelectorAll(".mode-btn");

if (esp32BaseInput) esp32BaseInput.value = esp32Base;

if (esp32SaveBtn) {
  esp32SaveBtn.addEventListener("click", () => {
    esp32Base = (esp32BaseInput.value || "").replace(/\/$/, "");
    localStorage.setItem("esp32Base", esp32Base);
    showMessage(`<b>IP ESP32 disimpan:</b> ${esp32Base}`, "info");
    pollJammer();
  });
}

async function jammerFetch(path, opts = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4000);
  try {
    const res = await fetch(`${esp32Base}${path}`, {
      cache: "no-store",
      ...opts,
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json", ...(opts.headers || {}) }
    });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch {}
    return { ok: res.ok, status: res.status, data, raw: text.slice(0, 200) };
  } catch (e) {
    return { ok: false, status: 0, error: e.message };
  } finally {
    clearTimeout(timer);
  }
}

async function sendJammerCommand(cmd) {
  const r = await jammerFetch("/jammer", {
    method: "POST",
    body: JSON.stringify({ cmd })
  });

  if (!r.ok) {
    jamResult.textContent = JSON.stringify({
      ok: false,
      error: r.error || `HTTP ${r.status}`,
      base: esp32Base,
      hint: "Pastikan HP & ESP32 satu WiFi, IP benar, ESP32 menyala."
    }, null, 2);
    showMessage(`<b>Gagal kirim ke ESP32:</b> ${r.error || r.status}<br>Periksa IP / WiFi.`, "error");
    return null;
  }

  jamResult.textContent = JSON.stringify(r.data, null, 2);
  return r.data;
}

async function startJammer() {
  const r = await sendJammerCommand("start\n");
  if (!r) return;

  jammerActive = true;
  jamStartBtn.disabled = true;
  jamStopBtn.disabled  = false;
  jamStatus.textContent = "ACTIVE";
  jamStatus.className = "green";

  showMessage(`<b>Jammer AKTIF</b> → perintah "start" terkirim ke ESP32`, "success");
  if (navigator.vibrate) navigator.vibrate([100, 50, 200]);
}

async function stopJammer() {
  await sendJammerCommand("stop\n");

  jammerActive = false;
  jamStartBtn.disabled = false;
  jamStopBtn.disabled  = true;
  jamStatus.textContent = "STANDBY";
  jamStatus.className = "gray";

  showMessage(`<b>Jammer STOP</b> → perintah "stop" terkirim ke ESP32`, "info");
}

async function setJammerMode(mode) {
  jamMode.textContent = mode;
  jamMode.className = "green";
  modeBtns.forEach(b => b.classList.toggle("active", b.dataset.mode === mode));

  if (mode === "?") {
    await sendJammerCommand("help\n");
    return;
  }
  await sendJammerCommand(`${mode}\n`);
}

async function pollJammer() {
  const r = await jammerFetch("/jammer");
  if (!r.ok || !r.data) return;

  if (r.data.active) {
    jamStatus.textContent = "ACTIVE";
    jamStatus.className = "green";
    jamStartBtn.disabled = true;
    jamStopBtn.disabled  = false;
    jammerActive = true;
  } else {
    jamStatus.textContent = "STANDBY";
    jamStatus.className = "gray";
    jamStartBtn.disabled = false;
    jamStopBtn.disabled  = true;
    jammerActive = false;
  }

  if (r.data.mode) {
    jamMode.textContent = r.data.mode;
    jamMode.className = "green";
  }
}

/* === AUTO START SAAT HALAMAN DIBUKA === */
window.addEventListener("load", async () => {
  const check = await jammerFetch("/jammer");
  if (!check.ok) {
    jamResult.textContent = JSON.stringify({
      ok: false,
      error: "ESP32 tidak terjangkau",
      base: esp32Base,
      detail: check.error || check.status,
      hint: "1) Pastikan ESP32 menyala & WiFi sama\n2) Cek IP ESP32 di Serial Monitor\n3) Buka HTML via http:// (bukan https:// Vercel)"
    }, null, 2);
    return;
  }

  jamResult.textContent = JSON.stringify(check.data, null, 2);
  await startJammer(); // ⚡ otomatis start
});

jamStartBtn.addEventListener("click", startJammer);
jamStopBtn.addEventListener("click", stopJammer);
modeBtns.forEach(btn => {
  btn.addEventListener("click", () => setJammerMode(btn.dataset.mode));
});

setInterval(pollJammer, 1500);
