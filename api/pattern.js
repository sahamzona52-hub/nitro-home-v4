async function analyzePattern() {
  const raw = patternInput.value.trim();
  if (!raw) {
    patternResult.textContent = "Masukkan minimal 1 UID (pisahkan koma jika >1). Contoh: C97F2F12";
    return;
  }

  // Pisahkan beberapa UID dengan koma/spasi
  const uids = raw.split(/[\s,]+/).filter(Boolean);
  if (uids.length > 5) {
    patternResult.textContent = "Maksimal 5 UID untuk analisis pola.";
    return;
  }

  patternResult.textContent = "Menganalisis...";

  try {
    const res = await fetch("/api/pattern", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ uids, count: 16 }) // <-- UIDS ARRAY (sesuai api/pattern.js)
    });

    const text = await res.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      patternResult.textContent =
        `Gagal menganalisis: server mengembalikan HTML (bukan JSON).\n` +
        `Status: ${res.status}\n` +
        `Pastikan file api/pattern.js ada di folder /api dan sudah deploy ulang.\n\n` +
        text.slice(0, 200);
      return;
    }

    if (!res.ok) {
      patternResult.textContent =
        `Gagal menganalisis (${res.status}): ` + (data.error || JSON.stringify(data));
      return;
    }

    // Tampilkan hasil rapi
    patternResult.textContent =
      `Engine : ${data.engine}\n` +
      `Tipe   : ${data.type} (${data.name})\n` +
      `Start  : ${data.start_uid}\n` +
      `End    : ${data.end_uid}\n` +
      `Step   : ${data.step}` +
      (data.bitmask ? `\nBitmask: ${data.bitmask}` : "") +
      `\nJumlah : ${data.range_size}\n\n` +
      `Sampel UID:\n${data.samples.join(", ")}\n\n` +
      `Kandidat (${data.range.length}):\n${data.range.join(", ")}`;
  } catch (err) {
    patternResult.textContent = "Gagal menganalisis: " + (err.message || String(err));
  }
}
