// api/cards.js
// Menyimpan kartu terdaftar & tidak terdaftar secara terpisah
// Di produksi gunakan Vercel KV / Upstash Redis / Supabase

let registeredCards = [
  { uid: "C97F2F12", name: "Kartu Utama", addedAt: "2025-01-01T00:00:00Z", source: "manual" }
];

let unknownCards = [];

export default function handler(req, res) {
  if (req.method === "GET") {
    return res.status(200).json({
      registered: registeredCards,
      unknown: unknownCards
    });
  }

  if (req.method === "POST") {
    const { uid, action, name } = req.body || {};
    const cleanUid = String(uid || "").replace(/[^0-9A-Fa-f]/g, "").toUpperCase();
    if (!cleanUid) return res.status(400).json({ error: "UID kosong" });

    // Tambah kartu terdaftar
    if (action === "register") {
      if (!registeredCards.find(c => c.uid === cleanUid)) {
        registeredCards.push({
          uid: cleanUid,
          name: name || "Kartu Baru",
          addedAt: new Date().toISOString(),
          source: "admin"
        });
        unknownCards = unknownCards.filter(c => c.uid !== cleanUid);
      }
      return res.status(200).json({ ok: true, registered: registeredCards });
    }

    // Hapus kartu terdaftar
    if (action === "unregister") {
      registeredCards = registeredCards.filter(c => c.uid !== cleanUid);
      return res.status(200).json({ ok: true, registered: registeredCards });
    }

    // Tambah ke unknown (otomatis saat scan kartu asing)
    if (action === "add_unknown") {
      if (!unknownCards.find(c => c.uid === cleanUid)) {
        unknownCards.push({
          uid: cleanUid,
          detectedAt: new Date().toISOString()
        });
      }
      return res.status(200).json({ ok: true, unknown: unknownCards });
    }

    return res.status(400).json({ error: "Action tidak valid" });
  }

  return res.status(405).json({ error: "Method not allowed" });
}