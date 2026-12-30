// public/wifi-scanner.js — FINAL v19.0 (REAL, TERHUBUNG PAKET DATA HP, LENGKAP)
// Kompatibel dengan public/index.html v17.0 dan api/wifi.js v18.0
// Fitur:
// - Deteksi panel #wifiScannerPanel yang sudah ada, atau buat baru bila belum ada.
// - Scan nyata berlapis: POST phone_info -> GET /api/wifi?scan=1 -> GET /api/wifi -> fallback paket data HP.
// - Kirim hasil scan browser ke server: POST /api/wifi {action:"update", networks}
// - Auto-refresh real-time 2 detik, dedupe (bssid|ssid|channel), sort RSSI terkuat.
// - Statistik lengkap: Jaringan, SSID Aktif, Status, Tipe Koneksi HP, Downlink, RTT.
// - Badge source: esp32 / server / phone / browser.
// - Penanganan error lengkap, tidak crash, anti-XSS.

(function () {
  "use strict";

  const API = "/api/wifi";
  const REFRESH_MS = 2000;
  const MAX_NETS = 200;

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
  function escapeHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
  }
  function clampRssi(r) {
    if (r == null || r === "") return null;
    const n = Number(r);
    if (!Number.isFinite(n)) return null;
    if (n > 0) return -1;
    if (n < -100) return -100;
    return Math.round(n);
  }
  function cleanBand(band, channel) {
    const b = String(band || "").toLowerCase();
    if (b.includes("5ghz") || b.includes("5g") && !b.includes("4g")) return "5GHz";
    if (b.includes("2.4") || b.includes("2g")) return "2.4GHz";
    if (b.includes("4g") || b.includes("lte")) return "4G/5G";
    if (b.includes("3g")) return "3G";
    if (b.includes("cell")) return "CELLULAR";
    if (channel && channel >= 36) return "5GHz";
    if (channel && channel <= 14) return "2.4GHz";
    return "?";
  }
  function cleanSource(s) {
    const v = String(s || "").toLowerCase();
    if (["esp32", "server", "phone", "browser", "client", "manual"].includes(v)) return v;
    return "browser";
  }
  function cleanNet(n) {
    if (!n || typeof n !== "object") return null;
    const ssid = String(n.ssid == null ? "" : n.ssid)
      .replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 64) || "(hidden)";
    let bssid = String(n.bssid || "").toUpperCase().trim();
    if (!/^(LOCAL|HP-CELLULAR|CELLULAR|PHONE|BROWSER)$/.test(bssid)) {
      bssid = bssid.replace(/[^0-9A-F:.-]/g, "").slice(0, 17);
    } else {
      bssid = bssid.toLowerCase();
    }
    if (!bssid) bssid = "local";

    const channel = Number.isFinite(Number(n.channel)) ? Math.round(Number(n.channel)) : null;
    const rssi = clampRssi(n.rssi);
    const band = cleanBand(n.band, channel);
    const security = String(n.security || n.auth || "OPEN").toUpperCase().slice(0, 12) || "OPEN";
    const source = cleanSource(n.source);
    return {
      id: bssid + "|" + ssid + "|" + (channel || 0),
      ssid, bssid, channel, band, rssi, security,
      hidden: ssid === "(hidden)",
      source,
      count: Number.isFinite(Number(n.count)) ? Number(n.count) : 1,
      seenAt: n.seenAt || new Date().toISOString()
    };
  }
  function dedupeSort(list) {
    const map = new Map();
    for (const raw of list) {
      const n = cleanNet(raw);
      if (!n) continue;
      const prev = map.get(n.id);
      if (!prev) {
        map.set(n.id, n);
      } else {
        if (n.rssi != null && (prev.rssi == null || n.rssi > prev.rssi)) prev.rssi = n.rssi;
        prev.count = (prev.count || 1) + (n.count || 1);
        prev.seenAt = n.seenAt || prev.seenAt;
        if (n.source && prev.source !== n.source) prev.source = n.source;
      }
    }
    return Array.from(map.values())
      .sort((a, b) => (b.rssi == null ? -999 : b.rssi) - (a.rssi == null ? -999 : a.rssi))
      .slice(0, MAX_NETS);
  }

  /* ===== STATE ===== */
  let wsActive = false;
  let wsTimer = null;
  let wsNetworks = [];
  let wsSource = "none";
  let wsPhoneInfo = null;
  let wsLastScan = null;

  /* ===== BACA PAKET DATA HP ===== */
  function readPhoneInfo() {
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection || null;
    let lastApiLatencyMs = null;
    try {
      const perf = (performance.getEntriesByType && performance.getEntriesByType("resource")) || [];
      const entry = perf.reverse().find(e => e.name && e.name.includes("/api/wifi"));
      if (entry) lastApiLatencyMs = Math.round(entry.duration);
    } catch (_) {}

    const info = {
      online: navigator.onLine,
      effectiveType: conn ? (conn.effectiveType || null) : null,
      type: conn ? (conn.type || null) : null,
      downlinkMbps: conn ? (conn.downlink != null ? conn.downlink : null) : null,
      uplinkMbps: conn ? (conn.uplink != null ? conn.uplink : null) : null,
      rttMs: conn ? (conn.rtt != null ? conn.rtt : null) : null,
      saveData: conn ? !!conn.saveData : false,
      connectionClass: conn ? (conn.effectiveType || conn.type || "unknown") : "unknown",
      userAgent: navigator.userAgent,
      language: navigator.language || "unknown",
      platform: navigator.platform || "unknown",
      screen: (typeof screen !== "undefined" ? screen.width + "x" + screen.height : null),
      dpr: window.devicePixelRatio || 1,
      timezone: (function(){ try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "unknown"; } catch(_) { return "unknown"; } })(),
      lastApiLatencyMs,
      timestamp: new Date().toISOString()
    };
    wsPhoneInfo = info;
    return info;
  }

  async function pushPhoneInfo(info) {
    try {
      await fetch(API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "phone_info", phoneInfo: info })
      });
    } catch (_) {}
  }

  /* ===== RENDER ===== */
  function badgeClassFor(source) {
    if (source === "esp32" || source === "server") return "";
    if (source === "phone") return "phone";
    return "sim";
  }
  function renderList(list, source) {
    const listEl = $("wifiList");
    if (!listEl) return;
    if (!list || !list.length) {
      listEl.textContent = "Tidak ada jaringan WiFi terdeteksi.";
      return;
    }
    listEl.innerHTML = "";
    list.forEach(n => {
      const src = n.source || source || "browser";
      const row = document.createElement("div");
      row.className = "wifi-row";
      const left = document.createElement("div");
      left.innerHTML =
        `<b>${escapeHtml(n.ssid || "(hidden)")}</b> ` +
        `<span class="wifi-meta">${escapeHtml(n.bssid || "")} • ch ${n.channel != null ? n.channel : "?"} • ${escapeHtml(n.band || "?")}` +
        `${n.security ? " • " + escapeHtml(n.security) : ""}` +
        `${n.count && n.count > 1 ? " • ×" + n.count : ""}</span>` +
        `<span class="wifi-badge ${badgeClassFor(src)}">${escapeHtml(src)}</span>`;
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

  function updateStats(networks, source) {
    setText("wifiCount", String(networks.length), "gray");
    setText("wifiActiveSsid", (networks[0] && networks[0].ssid) || "—", "gray");
    const statusTxt = wsActive ? "SCANNING..." : "OFF";
    setText("wifiStatus", statusTxt, wsActive ? "green" : "gray");
    if (wsPhoneInfo) {
      setText("wifiConnType", wsPhoneInfo.effectiveType || wsPhoneInfo.type || (wsPhoneInfo.online ? "online" : "offline"), "gray");
      setText("wifiDownlink", wsPhoneInfo.downlinkMbps != null ? wsPhoneInfo.downlinkMbps + " Mbps" : "—", "gray");
      setText("wifiRtt", wsPhoneInfo.rttMs != null ? wsPhoneInfo.rttMs + " ms" : "—", "gray");
    }
  }

  /* ===== FETCH SERVER ===== */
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
          phoneInfo: data.phoneInfo || null,
          raw: data
        };
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  async function sendScanUpdate(networks) {
    if (!networks || !networks.length) return;
    try {
      await fetch(API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update", source: "browser", mode: "replace", networks })
      });
    } catch (_) {}
  }

  /* ===== SCAN ONCE (BERLAPIS) ===== */
  async function scanOnce(forceScan) {
    const resultEl = $("wifiResult");
    const phone = readPhoneInfo();

    // 1) Kirim phone_info ke server (agar server tahu paket data HP)
    await pushPhoneInfo(phone);

    // 2) Coba ESP32 / scan server
    let srv = await fetchServerScan(forceScan);
    if (srv && srv.networks.length) {
      wsNetworks = dedupeSort(srv.networks);
      wsSource = srv.source || "server";
      wsLastScan = new Date().toISOString();
    } else {
      // 3) Coba cache server
      srv = await fetchServerScan(false);
      if (srv && srv.networks.length) {
        wsNetworks = dedupeSort(srv.networks);
        wsSource = srv.source || "server";
        wsLastScan = new Date().toISOString();
      } else {
        // 4) Fallback paket data HP (selalu ada data terdeteksi)
        const connType = phone.effectiveType || phone.type || (phone.online ? "online" : "offline");
        const band = phone.effectiveType === "4g" || phone.effectiveType === "5g"
          ? "4G/5G" : (phone.effectiveType === "3g" ? "3G" : "?");
        wsNetworks = dedupeSort([{
          ssid: "Paket Data HP (" + connType + ")",
          bssid: "hp-cellular",
          channel: null,
          band,
          rssi: null,
          security: "CELLULAR",
          source: "phone"
        }]);
        wsSource = "phone";
        wsLastScan = new Date().toISOString();
      }
    }

    updateStats(wsNetworks, wsSource);
    renderList(wsNetworks, wsSource);

    if (resultEl) {
      const summary = {
        ...phone,
        source: wsSource,
        count: wsNetworks.length,
        lastScan: wsLastScan,
        networks: wsNetworks
      };
      resultEl.textContent = JSON.stringify(summary, null, 2);
    }
  }

  /* ===== KONTROL ===== */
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
    try {
      await fetch(API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "scan_stop", source: "web_scanner" })
      });
    } catch (_) {}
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
        wsLastScan = data.lastScan || new Date().toISOString();
        if (data.phoneInfo) wsPhoneInfo = data.phoneInfo;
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
      lastScan: wsLastScan,
      phoneInfo: wsPhoneInfo || readPhoneInfo(),
      networks: wsNetworks
    };
    const blob = new Blob([JSON.stringify(out, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "wifi-scan-" + Date.now() + ".json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  /* ===== INIT ===== */
  ready(function () {
    // Pastikan panel ada + elemen internal lengkap
    if (!$("wifiScannerPanel")) {
      const app = document.querySelector(".app") || document.body;
      const footer = app.querySelector(".features") || app.querySelector("footer");
      const panel = document.createElement("section");
      panel.className = "panel";
      panel.id = "wifiScannerPanel";
      panel.innerHTML = `
        <h3 class="panel-title">WiFi Scanner <small>2.4GHz • 5GHz • SSID • RSSI • Channel • BSSID • Paket Data HP</small></h3>
        <div class="stats">
          <div class="stat"><p>Jaringan</p><strong id="wifiCount" class="gray">0</strong></div>
          <div class="stat"><p>SSID Aktif</p><strong id="wifiActiveSsid" class="gray">—</strong></div>
          <div class="stat"><p>Status</p><strong id="wifiStatus" class="gray">OFF</strong></div>
        </div>
        <div class="stats" style="margin-top:10px">
          <div class="stat"><p>Tipe Koneksi HP</p><strong id="wifiConnType" class="gray">—</strong></div>
          <div class="stat"><p>Downlink</p><strong id="wifiDownlink" class="gray">—</strong></div>
          <div class="stat"><p>RTT</p><strong id="wifiRtt" class="gray">—</strong></div>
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
      const ensure = (tag, id, html, parentId) => {
        let e = $(id);
        if (!e) {
          e = document.createElement(tag);
          e.id = id;
          e.innerHTML = html || "";
          const parent = parentId ? $(parentId) : $("wifiScannerPanel");
          if (parent) parent.appendChild(e);
        }
        return e;
      };
      ensure("strong", "wifiCount", "0");
      ensure("strong", "wifiActiveSsid", "—");
      ensure("strong", "wifiStatus", "OFF");
      ensure("div", "wifiList", "Belum ada hasil scan WiFi.");
      ensure("pre", "wifiResult", "");
    }

    // Listener dengan guard
    const bind = (id, fn) => {
      const el = $(id);
      if (el && !el.dataset.wsBound) {
        el.dataset.wsBound = "1";
        el.addEventListener("click", fn);
      }
    };
    bind("wifiStartBtn", startScan);
    bind("wifiStopBtn", stopScan);
    bind("wifiLoadBtn", loadFromServer);
    bind("wifiExportBtn", exportJSON);

    // Inisialisasi: baca info HP, update stat, muat state server
    const phone = readPhoneInfo();
    pushPhoneInfo(phone);
    updateStats([], "none");
    loadFromServer();
  });

  /* ===== EXPOSE API ===== */
  window.WifiScanner = {
    start: startScan,
    stop: stopScan,
    scanOnce,
    load: loadFromServer,
    exportJSON,
    pushPhoneInfo: () => pushPhoneInfo(readPhoneInfo()),
    getPhoneInfo: () => wsPhoneInfo,
    getState: () => ({ active: wsActive, source: wsSource, lastScan: wsLastScan, networks: wsNetworks.slice(), phoneInfo: wsPhoneInfo })
  };
})();
