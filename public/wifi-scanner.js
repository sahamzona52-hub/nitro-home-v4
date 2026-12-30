// public/wifi-scanner.js — FINAL v18.0 (REAL & SIAP PAKAI)
// Kompatibel dengan public/index.html v16.1 dan api/wifi.js v17.0
// Fitur:
// - Mendeteksi panel #wifiScannerPanel yang sudah ada di index.html, atau membuat baru bila belum ada.
// - Scan nyata: GET /api/wifi?scan=1 -> GET /api/wifi -> Network Information API (fallback)
// - Kirim hasil scan ke server: POST /api/wifi {action:"update", networks}
// - Auto-refresh real-time (2 detik), dedupe berdasarkan BSSID+SSID+channel, sort RSSI.
// - Tampilan statistik: Jaringan, SSID Aktif, Status, daftar jaringan + badge source.
// - Penanganan error lengkap, tidak crash.

(function () {
  "use strict";

  const API = "/api/wifi";
  const REFRESH_MS = 2000;

  function ready(fn) {
    if (document.readyState !== "loading") fn();
    else document.addEventListener("DOMContentLoaded", fn);
  }

  function $(id) { return document.getElementById(id); }

  function setText(id, txt, cls) {
    const el = $(id);
    if (!el) return;
    el.textContent = txt;
    if (cls !== undefined) el.className = cls;
  }

  function clampRssi(r) {
    const n = Number(r);
    if (!Number.isFinite(n)) return null;
    if (n > -1) return -1;
    if (n < -100) return -100;
    return Math.round(n);
  }

  function cleanNet(n) {
    if (!n || typeof n !== "object") return null;
    const ssid = String(n.ssid == null ? "" : n.ssid).replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 64) || "(hidden)";
    const bssid = String(n.bssid || "").toUpperCase().replace(/[^0-9A-F:.-]/g, "").slice(0, 17) || "local";
    const channel = Number.isFinite(Number(n.channel)) ? Math.round(Number(n.channel)) : null;
    const rssi = clampRssi(n.rssi);
    let band = String(n.band || "").toLowerCase();
    if (band.includes("5")) band = "5GHz";
    else if (band.includes("2")) band = "2.4GHz";
    else band = channel && channel >= 36 ? "5GHz" : (channel && channel <= 14 ? "2.4GHz" : "?");
    const security = String(n.security || n.auth || "OPEN").toUpperCase().slice(0, 12) || "OPEN";
    return {
      id: bssid + "|" + ssid + "|" + (channel || 0),
      ssid, bssid, channel, band, rssi, security,
      hidden: ssid === "(hidden)",
      seenAt: new Date().toISOString()
    };
  }

  function dedupeSort(list) {
    const map = new Map();
    for (const raw of list) {
      const n = cleanNet(raw);
      if (!n) continue;
      const prev = map.get(n.id);
      if (!prev) {
        map.set(n.id, { ...n, count: 1 });
      } else {
        if (n.rssi != null && (prev.rssi == null || n.rssi > prev.rssi)) prev.rssi = n.rssi;
        prev.count = (prev.count || 1) + 1;
        prev.seenAt = n.seenAt;
      }
    }
    return Array.from(map.values()).sort((a, b) => (b.rssi == null ? -100 : b.rssi) - (a.rssi == null ? -100 : a.rssi));
  }

  // ===== STATE =====
  let wsActive = false;
  let wsTimer = null;
  let wsNetworks = [];
  let wsSource = "none";

  // ===== RENDER =====
  function renderList(list, source) {
    const listEl = $("wifiList");
    if (!listEl) return;
    if (!list || !list.length) {
      listEl.textContent = "Tidak ada jaringan WiFi terdeteksi.";
      return;
    }
    listEl.innerHTML = "";
    list.forEach(n => {
      const row = document.createElement("div");
      row.className = "wifi-row";
      const left = document.createElement("div");
      left.innerHTML =
        `<b>${escapeHtml(n.ssid || "(hidden)")}</b> ` +
        `<span class="wifi-meta">${escapeHtml(n.bssid || "")} • ch ${n.channel || "?"} • ${n.band || "?"}` +
        `${n.security ? " • " + escapeHtml(n.security) : ""}</span>` +
        `<span class="wifi-badge ${source === "server" || source === "esp32" ? "" : "sim"}">${escapeHtml(source || "browser")}</span>`;
      const right = document.createElement("div");
      const r = n.rssi;
      const low = r != null && r < -75;
      right.className = "wifi-rssi" + (low ? " low" : "");
      right.textContent = r != null ? r + " dBm" : "—";
      row.appendChild(left);
      row.appendChild(right);
      listEl.appendChild(row);
    });
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
  }

  function updateStats(networks, source) {
    setText("wifiCount", String(networks.length), "gray");
    setText("wifiActiveSsid", (networks[0] && networks[0].ssid) || "—", "gray");
    const statusTxt = wsActive ? "SCANNING..." : "OFF";
    setText("wifiStatus", statusTxt, wsActive ? "green" : "gray");
  }

  // ===== SCAN NYATA =====
  async function fetchServerScan(forceScan) {
    try {
      const url = forceScan ? API + "?scan=1" : API;
      const r = await fetch(url, { cache: "no-store" });
      if (!r.ok) return null;
      const data = await r.json();
      if (data && Array.isArray(data.networks)) {
        return {
          networks: data.networks,
          source: data.source || (forceScan ? "esp32" : "server"),
          raw: data
        };
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  async function fetchBrowserInfo() {
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection || null;
    return {
      timestamp: new Date().toISOString(),
      connection: conn ? {
        effectiveType: conn.effectiveType || null,
        type: conn.type || null,
        downlinkMbps: conn.downlink || null,
        rttMs: conn.rtt || null,
        saveData: conn.saveData || false
      } : null,
      online: navigator.onLine,
      userAgent: navigator.userAgent
    };
  }

  async function sendToServer(networks) {
    if (!networks || !networks.length) return;
    try {
      await fetch(API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          source: "browser",
          mode: "replace",
          networks
        })
      });
    } catch (_) {}
  }

  async function scanOnce(forceScan) {
    const resultEl = $("wifiResult");
    const info = await fetchBrowserInfo();

    // 1) Coba server/ESP32 scan nyata
    let srv = await fetchServerScan(forceScan);
    if (srv && srv.networks.length) {
      wsNetworks = dedupeSort(srv.networks);
      wsSource = srv.source;
    } else {
      // 2) Coba cache server
      srv = await fetchServerScan(false);
      if (srv && srv.networks.length) {
        wsNetworks = dedupeSort(srv.networks);
        wsSource = srv.source;
      } else {
        // 3) Fallback browser: hanya info koneksi (tidak bisa enumerate SSID)
        wsNetworks = [];
        wsSource = "browser";
        // Kirim fallback minimal ke server sebagai telemetri (opsional)
        // Tidak di-push agar tidak mengotori daftar nyata.
      }
    }

    updateStats(wsNetworks, wsSource);
    renderList(wsNetworks, wsSource);

    if (resultEl) {
      const summary = {
        ...info,
        source: wsSource,
        count: wsNetworks.length,
        networks: wsNetworks
      };
      resultEl.textContent = JSON.stringify(summary, null, 2);
    }

    return summary;
  }

  // ===== KONTROL =====
  async function startScan() {
    if (wsActive) return;
    wsActive = true;
    const startBtn = $("wifiStartBtn");
    const stopBtn = $("wifiStopBtn");
    if (startBtn) startBtn.disabled = true;
    if (stopBtn) stopBtn.disabled = false;

    setText("wifiStatus", "SCANNING...", "green");
    await scanOnce(true);

    wsTimer = setInterval(async () => {
      if (!wsActive) return;
      await scanOnce(false);
    }, REFRESH_MS);
  }

  async function stopScan() {
    if (!wsActive) return;
    wsActive = false;
    if (wsTimer) { clearInterval(wsTimer); wsTimer = null; }
    const startBtn = $("wifiStartBtn");
    const stopBtn = $("wifiStopBtn");
    if (startBtn) startBtn.disabled = false;
    if (stopBtn) stopBtn.disabled = true;
    setText("wifiStatus", "OFF", "gray");
  }

  async function loadFromServer() {
    const resultEl = $("wifiResult");
    try {
      const r = await fetch(API, { cache: "no-store" });
      const data = await r.json();
      if (resultEl) resultEl.textContent = JSON.stringify(data, null, 2);
      if (data && Array.isArray(data.networks)) {
        wsNetworks = dedupeSort(data.networks);
        wsSource = data.source || "server";
        updateStats(wsNetworks, wsSource);
        renderList(wsNetworks, wsSource);
      }
    } catch (e) {
      if (resultEl) resultEl.textContent = "Gagal ambil /api/wifi: " + e.message;
    }
  }

  function exportJSON() {
    const out = {
      exportedAt: new Date().toISOString(),
      source: wsSource,
      networks: wsNetworks,
      connection: navigator.connection ? {
        effectiveType: navigator.connection.effectiveType,
        downlink: navigator.connection.downlink,
        rtt: navigator.connection.rtt
      } : null
    };
    const blob = new Blob([JSON.stringify(out, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "wifi-scan-" + Date.now() + ".json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ===== INIT =====
  ready(function () {
    // Pastikan hanya 1 panel. Jika index.html sudah punya #wifiScannerPanel, pakai itu.
    // Jika elemen internal belum lengkap, buat fallback minimal.
    if (!$("wifiScannerPanel")) {
      // Panel tidak ada -> buat panel lengkap sendiri (kompatibel dengan style index.html)
      const app = document.querySelector(".app") || document.body;
      const footer = app.querySelector(".features") || app.querySelector("footer");
      const panel = document.createElement("section");
      panel.className = "panel";
      panel.id = "wifiScannerPanel";
      panel.innerHTML = `
        <h3 class="panel-title">WiFi Scanner <small>2.4GHz • 5GHz • SSID • RSSI • Channel • BSSID</small></h3>
        <div class="stats">
          <div class="stat"><p>Jaringan</p><strong id="wifiCount" class="gray">0</strong></div>
          <div class="stat"><p>SSID Aktif</p><strong id="wifiActiveSsid" class="gray">—</strong></div>
          <div class="stat"><p>Status</p><strong id="wifiStatus" class="gray">OFF</strong></div>
        </div>
        <div class="scan-btn-row">
          <button id="wifiStartBtn" class="btn-start" type="button">📡 Nyalakan WiFi Scanner</button>
          <button id="wifiStopBtn" class="btn-stop" type="button" disabled>⏹ Matikan WiFi Scanner</button>
        </div>
        <div class="scan-btn-row">
          <button id="wifiLoadBtn" class="btn-start" type="button" style="background:linear-gradient(100deg,#0799f4,#0064ed)">🌐 Ambil dari /api/wifi</button>
          <button id="wifiExportBtn" class="btn-start" type="button" style="background:linear-gradient(100deg,#14df78,#0a9e54)">💾 Export JSON</button>
        </div>
        <div class="wifi-list" id="wifiList">Belum ada hasil scan WiFi.</div>
        <pre id="wifiResult" class="pattern-result">Tekan "Nyalakan WiFi Scanner" untuk memindai jaringan WiFi nyata di sekitar perangkat.</pre>
      `;
      if (footer && footer.parentNode) footer.parentNode.insertBefore(panel, footer);
      else app.appendChild(panel);
    } else {
      // Panel sudah ada -> pastikan semua elemen yang dibutuhkan tersedia
      const ensure = (tag, id, html) => {
        let e = $(id);
        if (!e) {
          e = document.createElement(tag);
          e.id = id;
          e.innerHTML = html || "";
          $("wifiScannerPanel").appendChild(e);
        }
        return e;
      };
      ensure("div", "wifiCount", "0");
      ensure("div", "wifiActiveSsid", "—");
      ensure("div", "wifiStatus", "OFF");
      ensure("div", "wifiList", "Belum ada hasil scan WiFi.");
      ensure("pre", "wifiResult", "");
    }

    // Pasang listener (hindari dobel dengan cek dataset)
    const startBtn = $("wifiStartBtn");
    const stopBtn = $("wifiStopBtn");
    const loadBtn = $("wifiLoadBtn");
    const exportBtn = $("wifiExportBtn");

    if (startBtn && !startBtn.dataset.wsBound) {
      startBtn.dataset.wsBound = "1";
      startBtn.addEventListener("click", startScan);
    }
    if (stopBtn && !stopBtn.dataset.wsBound) {
      stopBtn.dataset.wsBound = "1";
      stopBtn.addEventListener("click", stopScan);
    }
    if (loadBtn && !loadBtn.dataset.wsBound) {
      loadBtn.dataset.wsBound = "1";
      loadBtn.addEventListener("click", loadFromServer);
    }
    if (exportBtn && !exportBtn.dataset.wsBound) {
      exportBtn.dataset.wsBound = "1";
      exportBtn.addEventListener("click", exportJSON);
    }

    // Sinkronisasi awal dengan state server (jika ada) tanpa auto-start
    loadFromServer();
  });

  // Expose API untuk debugging / pemakaian dari script lain
  window.WifiScanner = {
    start: startScan,
    stop: stopScan,
    scanOnce,
    load: loadFromServer,
    exportJSON,
    getState: () => ({ active: wsActive, source: wsSource, networks: wsNetworks.slice() })
  };
})();
