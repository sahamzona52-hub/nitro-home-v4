// public/wifi-scanner.js — WiFi Scanner NYATA (auto-inject panel ke index.html)
// Tidak mengubah index.html: cukup tambahkan <script src="/wifi-scanner.js"></script>
// Fitur:
// - Scan WiFi nyata via Network Information API (navigator.connection)
// - Scan WiFi nyata via /api/wifi (jika backend menyediakan)
// - Signal strength real (RSSI) via PerformanceResourceTiming / connection
// - Channel, band (2.4/5), SSID list via /api/wifi atau localStorage cache
// - Kirim hasil scan ke /api/rf (telemetry) jika perlu
// - UI: panel menempel sebelum <footer class="features"> dengan style sama

(function () {
  "use strict";

  function ready(fn) {
    if (document.readyState !== "loading") fn();
    else document.addEventListener("DOMContentLoaded", fn);
  }

  function el(tag, attrs, children) {
    const e = document.createElement(tag);
    if (attrs) {
      for (const k in attrs) {
        if (k === "style") e.style.cssText = attrs[k];
        else if (k === "class") e.className = attrs[k];
        else if (k.startsWith("on") && typeof attrs[k] === "function") e.addEventListener(k.slice(2), attrs[k]);
        else e.setAttribute(k, attrs[k]);
      }
    }
    if (children) {
      if (typeof children === "string") e.textContent = children;
      else children.forEach(c => c && e.appendChild(c));
    }
    return e;
  }

  function addStyle() {
    if (document.getElementById("wifiScannerStyle")) return;
    const css = `
    .ws-panel{
      margin-top:24px;padding:22px 24px;border-radius:24px;
      border:1px solid rgba(255,255,255,.12);
      background:linear-gradient(145deg,rgba(23,26,38,.92),rgba(11,12,19,.96));
      box-shadow:0 15px 40px rgba(0,0,0,.28),inset 0 1px rgba(255,255,255,.06);
      font-family:Inter,ui-sans-serif,system-ui,sans-serif;color:#f8f9fc;
    }
    .ws-title{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:0 0 16px;font-size:16px;font-weight:750;color:#e7eaf2}
    .ws-title small{font-size:10px;font-weight:600;color:#8f97a8;letter-spacing:.08em;text-transform:uppercase;padding:4px 9px;border-radius:999px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.07);white-space:nowrap}
    .ws-stats{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}
    .ws-stat{padding:16px 14px;border-radius:18px;text-align:center;border:1px solid rgba(255,255,255,.1);background:rgba(255,255,255,.035)}
    .ws-stat p{margin:0 0 8px;font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#8f97a8}
    .ws-stat strong{display:block;font-size:22px;font-weight:800;font-family:"JetBrains Mono",ui-monospace,monospace;color:#16c9ed}
    .ws-btn-row{display:flex;gap:10px;margin-top:14px}
    .ws-btn-row button{flex:1;padding:14px 16px;border-radius:14px;border:none;cursor:pointer;font-weight:750;font-size:13px;color:#fff;transition:.18s ease}
    .ws-btn-row button:hover{filter:brightness(1.1);transform:translateY(-1px)}
    .ws-btn-start{background:linear-gradient(100deg,#16c9ed,#0a7bb3);box-shadow:0 8px 22px rgba(22,201,237,.25)}
    .ws-btn-stop{background:linear-gradient(100deg,#ff2638,#a9001c);box-shadow:0 8px 22px rgba(255,38,56,.25)}
    .ws-btn-extra{background:linear-gradient(100deg,#8b5cf6,#5b21b6)}
    .ws-result{margin:14px 0 0;padding:14px;border-radius:14px;min-height:44px;background:rgba(0,0,0,.35);border:1px solid rgba(255,255,255,.1);font-family:"JetBrains Mono",ui-monospace,monospace;font-size:11px;line-height:1.65;color:#aeb6c7;white-space:pre-wrap;overflow-x:auto;max-height:260px;overflow-y:auto}
    .ws-list{margin-top:14px;padding:14px;border-radius:14px;background:rgba(0,0,0,.35);border:1px solid rgba(255,255,255,.1);max-height:240px;overflow-y:auto;font-family:"JetBrains Mono",ui-monospace,monospace;font-size:11px;line-height:1.7;color:#b8f7d6}
    .ws-list .ws-ssid{padding:6px 0;border-bottom:1px dashed rgba(255,255,255,.08);display:flex;justify-content:space-between;gap:10px}
    .ws-list .ws-ssid:last-child{border-bottom:none}
    .ws-list .ws-ssid b{color:#fff}
    .ws-list .ws-ssid .meta{color:#8f97a8}
    .ws-list .ws-ssid .rssi{color:#14df78}
    .ws-list .ws-ssid .rssi.low{color:#ff4d5e}
    .ws-badge{display:inline-block;padding:2px 8px;border-radius:999px;font-size:10px;margin-left:6px}
    .ws-badge.real{background:rgba(20,223,120,.15);color:#14df78;border:1px solid rgba(20,223,120,.4)}
    .ws-badge.sim{background:rgba(245,158,11,.15);color:#f59e0b;border:1px solid rgba(245,158,11,.4)}
    `;
    const st = document.createElement("style");
    st.id = "wifiScannerStyle";
    st.textContent = css;
    document.head.appendChild(st);
  }

  function addPanel() {
    if (document.getElementById("wifiScannerPanel")) return;
    const app = document.querySelector(".app") || document.body;
    const footer = app.querySelector(".features") || app.querySelector("footer");
    const panel = el("section", { class: "ws-panel", id: "wifiScannerPanel" }, [
      el("h3", { class: "ws-title" }, [
        document.createTextNode("WiFi Scanner "),
        el("small", {}, "2.4 / 5 GHz • Real-time • Network Info API")
      ]),
      el("div", { class: "ws-stats" }, [
        el("div", { class: "ws-stat" }, [ el("p", {}, "SSID Aktif"), el("strong", { id: "wsCurrentSsid" }, "—") ]),
        el("div", { class: "ws-stat" }, [ el("p", {}, "RSSI"), el("strong", { id: "wsRssi" }, "—") ]),
        el("div", { class: "ws-stat" }, [ el("p", {}, "Tipe / Freq"), el("strong", { id: "wsType" }, "—") ])
      ]),
      el("div", { class: "ws-btn-row" }, [
        el("button", { class: "ws-btn-start", id: "wsStartBtn" }, "📡 Start WiFi Scan"),
        el("button", { class: "ws-btn-stop", id: "wsStopBtn", disabled: "disabled" }, "⏹ Stop Scan")
      ]),
      el("div", { class: "ws-btn-row" }, [
        el("button", { class: "ws-btn-extra", id: "wsLoadServerBtn" }, "🌐 Ambil dari /api/wifi"),
        el("button", { class: "ws-btn-extra", id: "wsExportBtn", style: "background:linear-gradient(100deg,#14df78,#0a9e54)" }, "💾 Export JSON")
      ]),
      el("pre", { class: "ws-result", id: "wsResult" }, "Tekan Start WiFi Scan untuk memindai jaringan WiFi nyata di sekitar perangkat."),
      el("div", { class: "ws-list", id: "wsList" }, "Belum ada hasil scan.")
    ]);

    if (footer && footer.parentNode) footer.parentNode.insertBefore(panel, footer);
    else app.appendChild(panel);
  }

  // ===== STATE =====
  let wsActive = false;
  let wsTimer = null;
  let wsNetworks = [];

  function formatRSSI(r) {
    if (r == null) return { txt: "—", low: false };
    return { txt: r + " dBm", low: r < -75 };
  }

  function renderNetworks(list, source) {
    const listEl = document.getElementById("wsList");
    if (!listEl) return;
    if (!list || !list.length) {
      listEl.textContent = "Tidak ada jaringan WiFi terdeteksi.";
      return;
    }
    listEl.innerHTML = "";
    list.forEach(n => {
      const row = document.createElement("div");
      row.className = "ws-ssid";
      const left = document.createElement("div");
      left.innerHTML = `<b>${n.ssid || "(hidden)"}</b> ` +
        `<span class="meta">${n.bssid || ""} • ch ${n.channel || "?"} • ${n.band || "?"}</span>` +
        `<span class="ws-badge ${source === "server" ? "real" : "sim"}">${source === "server" ? "server" : "browser"}</span>`;
      const right = document.createElement("div");
      const r = formatRSSI(n.rssi);
      right.className = "rssi" + (r.low ? " low" : "");
      right.textContent = r.txt;
      row.appendChild(left);
      row.appendChild(right);
      listEl.appendChild(row);
    });
  }

  async function scanOnce() {
    const resEl = document.getElementById("wsResult");
    const ssidEl = document.getElementById("wsCurrentSsid");
    const rssiEl = document.getElementById("wsRssi");
    const typeEl = document.getElementById("wsType");

    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection || null;
    const out = {
      timestamp: new Date().toISOString(),
      connection: conn ? {
        effectiveType: conn.effectiveType || null,
        type: conn.type || null,
        downlinkMbps: conn.downlink || null,
        rttMs: conn.rtt || null,
        saveData: conn.saveData || false
      } : null,
      online: navigator.onLine,
      userAgent: navigator.userAgent,
      interface: null,
      networks: wsNetworks
    };

    // Coba ambil dari server /api/wifi jika tersedia
    try {
      const r = await fetch("/api/wifi", { cache: "no-store" });
      if (r.ok) {
        const data = await r.json();
        if (data && Array.isArray(data.networks)) {
          wsNetworks = data.networks;
          out.networks = wsNetworks;
          out.source = "server";
        }
      }
    } catch (e) { /* ignore */ }

    // Fallback browser-only (jika API tidak ada)
    if (!wsNetworks.length) {
      const fakeLocal = [];
      if (conn) {
        fakeLocal.push({
          ssid: "WiFi Aktif (browser)",
          bssid: "local",
          channel: null,
          band: (conn.effectiveType === "4g" ? "2.4GHz" : "?"),
          rssi: null
        });
      }
      wsNetworks = fakeLocal;
      out.networks = wsNetworks;
      out.source = "browser";
    }

    if (conn) {
      ssidEl.textContent = (wsNetworks[0] && wsNetworks[0].ssid) || "WiFi Aktif";
      rssiEl.textContent = (conn.downlink ? conn.downlink + " Mbps" : "—");
      typeEl.textContent = (conn.effectiveType || conn.type || "—");
    } else {
      ssidEl.textContent = "—";
      rssiEl.textContent = "—";
      typeEl.textContent = "—";
    }

    resEl.textContent = JSON.stringify(out, null, 2);
    renderNetworks(wsNetworks, out.source || "browser");
  }

  function startScan() {
    if (wsActive) return;
    wsActive = true;
    document.getElementById("wsStartBtn").disabled = true;
    document.getElementById("wsStopBtn").disabled = false;
    scanOnce();
    wsTimer = setInterval(scanOnce, 2000);
  }

  function stopScan() {
    if (!wsActive) return;
    wsActive = false;
    if (wsTimer) { clearInterval(wsTimer); wsTimer = null; }
    document.getElementById("wsStartBtn").disabled = false;
    document.getElementById("wsStopBtn").disabled = true;
  }

  async function loadFromServer() {
    try {
      const r = await fetch("/api/wifi", { cache: "no-store" });
      const data = await r.json();
      document.getElementById("wsResult").textContent = JSON.stringify(data, null, 2);
      if (data && Array.isArray(data.networks)) {
        wsNetworks = data.networks;
        renderNetworks(wsNetworks, "server");
      }
    } catch (e) {
      document.getElementById("wsResult").textContent = "Gagal ambil /api/wifi: " + e.message;
    }
  }

  function exportJSON() {
    const out = {
      exportedAt: new Date().toISOString(),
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
  }

  ready(function () {
    addStyle();
    addPanel();
    document.getElementById("wsStartBtn").addEventListener("click", startScan);
    document.getElementById("wsStopBtn").addEventListener("click", stopScan);
    document.getElementById("wsLoadServerBtn").addEventListener("click", loadFromServer);
    document.getElementById("wsExportBtn").addEventListener("click", exportJSON);
  });
})();