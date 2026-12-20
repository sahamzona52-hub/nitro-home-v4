// api/pattern.js — FINAL REAL-TIME & LENGKAP
// Engine: pattern_engine.c (UID Brute Smarter)
// Kompatibel dengan public/index.html (POST { uids, count })

const MAX_RANGE_SIZE = 1000;
const MAX_INCK_STEP = 0x100000;
const BCD_MAX_DECIMAL = 99999999;
const MAX_SAMPLES = 5;

const PatternType = {
  Inc1: "PatternInc1",
  IncK: "PatternIncK",
  Le16: "PatternLe16",
  LeInc: "PatternLeInc",
  Bcd: "PatternBcd",
  Bitmask: "PatternBitmask",
  Unknown: "PatternUnknown"
};

const PATTERN_NAMES = {
  PatternInc1: "+1 Linear",
  PatternIncK: "+K Linear",
  PatternLe16: "16-bit LE Counter",
  PatternLeInc: "LE Counter",
  PatternBcd: "BCD Counter",
  PatternBitmask: "Bitmask",
  PatternUnknown: "Unknown (±256)"
};

const gcd = (a, b) => { while (b) { [a, b] = [b, a % b]; } return a >>> 0; };
const bswap32 = (v) => (((v & 0xff) << 24) | ((v & 0xff00) << 8) | ((v >>> 8) & 0xff00) | ((v >>> 24) & 0xff)) >>> 0;
const popcount32 = (v) => { let c = 0; while (v) { v &= v - 1; c++; } return c; };
const isBcd = (v) => { for (let i = 0; i < 8; i++) if (((v >>> (i * 4)) & 0xf) > 9) return false; return true; };
const bcdDecode = (v) => { let r = 0, s = 1; for (let i = 0; i < 8; i++) { r += ((v >>> (i * 4)) & 0xf) * s; s *= 10; } return r >>> 0; };
const bcdEncode = (d) => {
  if (d > BCD_MAX_DECIMAL) d = BCD_MAX_DECIMAL;
  let r = 0;
  for (let i = 0; i < 8; i++) { r |= (d % 10) << (i * 4); d = Math.floor(d / 10); }
  return r >>> 0;
};
const BINOM_SAT = 0x40000000;
const binom = (n, k) => {
  if (k > n) return 0;
  if (k > n - k) k = n - k;
  let r = 1;
  for (let i = 1; i <= k; i++) {
    r = (r * (n - k + i)) / i;
    if (r >= BINOM_SAT) return BINOM_SAT;
  }
  return r >>> 0;
};

function capEnd(start, end, step, domainMax) {
  if (step === 0) step = 1;
  if (end > domainMax) end = domainMax;
  if (end < start) return start;
  let count = Math.floor((end - start) / step) + 1;
  if (count <= MAX_RANGE_SIZE) return end;
  let capped = start + (MAX_RANGE_SIZE - 1) * step;
  if (capped > domainMax) {
    const size = Math.floor((domainMax - start) / step) + 1;
    capped = start + (size - 1) * step;
  }
  return capped >>> 0;
}

function domainToUid(type, domain) {
  if (type === PatternType.LeInc) return bswap32(domain);
  if (type === PatternType.Bcd) return bcdEncode(domain);
  return domain >>> 0;
}
function uidToDomain(type, uid) {
  if (type === PatternType.LeInc) return bswap32(uid);
  if (type === PatternType.Bcd) return bcdDecode(uid);
  return uid >>> 0;
}
function linearN(result) {
  const step = result.step || 1;
  if (result.end_uid < result.start_uid) return 1;
  let n = Math.floor((result.end_uid - result.start_uid) / step) + 1;
  if (n > MAX_RANGE_SIZE) n = MAX_RANGE_SIZE;
  return n;
}
function linearSamplePositions(result, n) {
  const step = result.step || 1;
  const pos = [];
  for (let i = 0; i < result.sample_count; i++) {
    const d = uidToDomain(result.type, result.samples[i]);
    if (d < result.start_uid) continue;
    const off = d - result.start_uid;
    if (off % step !== 0) continue;
    const p = Math.floor(off / step);
    if (p >= n) continue;
    if (!pos.includes(p)) pos.push(p);
  }
  pos.sort((a, b) => a - b);
  return pos;
}
function linearOrder(index, n, sp) {
  const m = sp.length;
  const lo = sp[0], hi = sp[m - 1];
  const interior = hi > lo + 1 ? hi - lo - 1 : 0;
  const interiorSamples = m >= 2 ? m - 2 : 0;
  const a = interior > interiorSamples ? interior - interiorSamples : 0;
  if (index < a) {
    let pos = lo + 1 + index;
    for (let j = 1; j + 1 < m; j++) if (sp[j] <= pos) pos++;
    return pos;
  }
  const o = index - a;
  const below = lo, above = (n - 1) - hi;
  const mn = Math.min(below, above);
  if (o < 2 * mn) {
    const d = Math.floor(o / 2) + 1;
    return o % 2 === 0 ? lo - d : hi + d;
  }
  const rem = o - 2 * mn;
  const d = mn + 1 + rem;
  return below > above ? lo - d : hi + d;
}
function varyingBits(mask) {
  const bits = [];
  for (let b = 0; b < 32; b++) if ((mask >>> b) & 1) bits.push(b);
  return bits;
}
function sampleCombo(sample, bits) {
  let c = 0;
  for (let s = 0; s < bits.length; s++) if ((sample >>> bits[s]) & 1) c |= 1 << s;
  return c >>> 0;
}
function hammingRank(combo, v) {
  const p = popcount32(combo);
  let rank = 0;
  for (let i = 0; i < p; i++) rank += binom(v, i);
  let taken = 0;
  for (let bit = 0; bit < v; bit++) {
    if ((combo >>> bit) & 1) { taken++; rank += binom(bit, taken); }
  }
  return rank >>> 0;
}
function hammingUnrank(rank, v) {
  let p = 0;
  for (;;) {
    const level = binom(v, p);
    if (rank < level || p > v) break;
    rank -= level; p++;
  }
  if (p > v) p = v;
  let combo = 0, rem = p;
  for (let bit = v - 1; bit >= 0 && rem > 0; bit--) {
    const c = binom(bit, rem);
    if (rank >= c) { rank -= c; combo |= 1 << bit; rem--; }
  }
  return combo >>> 0;
}
function uidAt(result, index) {
  if (result.type === PatternType.Bitmask) {
    const bits = varyingBits(result.bitmask);
    const v = bits.length;
    const ranks = [];
    for (let i = 0; i < result.sample_count; i++) {
      const c = sampleCombo(result.samples[i], bits);
      const r = hammingRank(c, v);
      if (!ranks.includes(r)) ranks.push(r);
    }
    ranks.sort((a, b) => a - b);
    const full = v >= 31 ? 0xffffffff : (1 << v);
    const omit = result.sample_count > 0 && (full - ranks.length) > 0;
    let rank = index;
    if (omit) for (const r of ranks) if (r <= rank) rank++;
    const combo = hammingUnrank(rank, v);
    let uid = result.start_uid;
    for (let s = 0; s < v; s++) if ((combo >>> s) & 1) uid |= 1 << bits[s];
    return uid >>> 0;
  }
  const step = result.step || 1;
  const n = linearN(result);
  const sp = linearSamplePositions(result, n);
  const m = sp.length;
  const omit = m > 0 && (n - m) > 0;
  let pos;
  if (omit) {
    if (index >= n - m) index = n - m - 1;
    pos = linearOrder(index, n, sp);
  } else {
    pos = index < n ? index : n - 1;
  }
  const domain = (result.start_uid + pos * step) >>> 0;
  return domainToUid(result.type, domain);
}
function candidateCount(result) {
  if (result.type === PatternType.Bitmask) {
    const v = popcount32(result.bitmask);
    const full = v >= 31 ? MAX_RANGE_SIZE : (1 << v);
    const bits = varyingBits(result.bitmask);
    const combos = [];
    for (let i = 0; i < result.sample_count; i++) {
      if ((result.samples[i] & ~result.bitmask) !== result.start_uid) continue;
      const c = sampleCombo(result.samples[i], bits);
      if (!combos.includes(c)) combos.push(c);
    }
    let count = full;
    if (result.sample_count > 0 && full > combos.length) count = full - combos.length;
    if (count > MAX_RANGE_SIZE) count = MAX_RANGE_SIZE;
    if (count === 0) count = full > MAX_RANGE_SIZE ? MAX_RANGE_SIZE : full;
    return count >>> 0;
  }
  const n = linearN(result);
  const sp = linearSamplePositions(result, n);
  if (sp.length > 0 && n - sp.length > 0) return n - sp.length;
  return n;
}
function finalize(result, sorted, count) {
  result.sample_count = count;
  result.samples = sorted.slice(0, Math.min(count, MAX_SAMPLES));
  result.range_size = candidateCount(result);
  return result;
}
function detectBitmask(uids) {
  let andMask = 0xffffffff, orMask = 0;
  for (const u of uids) { andMask &= u; orMask |= u; }
  const bitmask = (andMask ^ orMask) >>> 0;
  if (bitmask !== 0) {
    return { type: PatternType.Bitmask, start_uid: andMask >>> 0, end_uid: orMask >>> 0, step: 1, bitmask, samples: [], sample_count: 0, range_size: 0 };
  }
  return null;
}

export function detectPattern(uids) {
  const count = uids.length;
  if (count === 0 || count > 5) return null;
  if (count === 1) {
    const u = uids[0];
    const res = {
      type: PatternType.Unknown,
      start_uid: u > 100 ? u - 100 : 0,
      end_uid: u < 0xffffff9b ? u + 100 : 0xffffffff,
      step: 1, bitmask: 0, samples: [], sample_count: 0, range_size: 0
    };
    if (res.end_uid - res.start_uid + 1 > MAX_RANGE_SIZE) res.end_uid = res.start_uid + MAX_RANGE_SIZE - 1;
    return finalize(res, [u], 1);
  }

  const sorted = [...uids].sort((a, b) => a - b);
  const deltas = [];
  for (let i = 0; i < count - 1; i++) deltas.push((sorted[i + 1] - sorted[i]) >>> 0);

  if (deltas.every(d => d === 1)) {
    const res = {
      type: PatternType.Inc1,
      start_uid: sorted[0] > 100 ? sorted[0] - 100 : 0,
      end_uid: sorted[count - 1] < 0xffffff9b ? sorted[count - 1] + 100 : 0xffffffff,
      step: 1, bitmask: 0, samples: [], sample_count: 0, range_size: 0
    };
    if (res.end_uid - res.start_uid + 1 > MAX_RANGE_SIZE) res.end_uid = res.start_uid + MAX_RANGE_SIZE - 1;
    return finalize(res, sorted, count);
  }

  if (deltas.every(d => d === 0x10000)) {
    const low = sorted[0] & 0xffff;
    const firstHigh = (sorted[0] >>> 16) & 0xffff;
    const lastHigh = (sorted[count - 1] >>> 16) & 0xffff;
    let startHigh = firstHigh > 500 ? firstHigh - 500 : 0;
    let endHigh = lastHigh < 65035 ? lastHigh + 500 : 0xffff;
    if (endHigh - startHigh + 1 > MAX_RANGE_SIZE) endHigh = startHigh + MAX_RANGE_SIZE - 1;
    const res = {
      type: PatternType.Le16,
      start_uid: ((startHigh << 16) | low) >>> 0,
      end_uid: ((endHigh << 16) | low) >>> 0,
      step: 0x10000, bitmask: 0, samples: [], sample_count: 0, range_size: 0
    };
    return finalize(res, sorted, count);
  }

  if (count >= 3) {
    const k = deltas[0];
    if (k > 1 && deltas.every(d => d === k) && k <= MAX_INCK_STEP) {
      let back = Math.min(Math.floor(sorted[0] / k), 5);
      let fwd = Math.min(Math.floor((0xffffffff - sorted[count - 1]) / k), 5);
      const res = {
        type: PatternType.IncK,
        start_uid: (sorted[0] - back * k) >>> 0,
        end_uid: (sorted[count - 1] + fwd * k) >>> 0,
        step: k, bitmask: 0, samples: [], sample_count: 0, range_size: 0
      };
      res.end_uid = capEnd(res.start_uid, res.end_uid, k, 0xffffffff);
      return finalize(res, sorted, count);
    }
  }

  if (count >= 3) {
    const swapped = sorted.map(bswap32).sort((a, b) => a - b);
    const d = swapped[1] - swapped[0];
    if (d >= 1 && d <= MAX_INCK_STEP && swapped.slice(1).every((v, i) => v - swapped[i] === d)) {
      const radius = d === 1 ? 100 : 5;
      let back = Math.min(Math.floor(swapped[0] / d), radius);
      let fwd = Math.min(Math.floor((0xffffffff - swapped[count - 1]) / d), radius);
      const res = {
        type: PatternType.LeInc,
        start_uid: (swapped[0] - back * d) >>> 0,
        end_uid: (swapped[count - 1] + fwd * d) >>> 0,
        step: d, bitmask: 0, samples: [], sample_count: 0, range_size: 0
      };
      res.end_uid = capEnd(res.start_uid, res.end_uid, d, 0xffffffff);
      return finalize(res, sorted, count);
    }
  }

  if (count >= 3 && sorted.every(isBcd)) {
    const dec = sorted.map(bcdDecode);
    const d = dec[1] - dec[0];
    if (d >= 1 && d <= MAX_INCK_STEP && dec.slice(1).every((v, i) => v - dec[i] === d)) {
      const radius = d === 1 ? 100 : 5;
      let back = Math.min(Math.floor(dec[0] / d), radius);
      let fwd = Math.min(Math.floor((BCD_MAX_DECIMAL - dec[count - 1]) / d), radius);
      const res = {
        type: PatternType.Bcd,
        start_uid: (dec[0] - back * d) >>> 0,
        end_uid: (dec[count - 1] + fwd * d) >>> 0,
        step: d, bitmask: 0, samples: [], sample_count: 0, range_size: 0
      };
      res.end_uid = capEnd(res.start_uid, res.end_uid, d, BCD_MAX_DECIMAL);
      return finalize(res, sorted, count);
    }
  }

  if (count >= 3) {
    let g = 0, allPositive = true;
    for (const d of deltas) {
      if (d === 0) { allPositive = false; break; }
      g = gcd(g, d);
    }
    if (allPositive && g > 1 && (g & (g - 1)) === 0 && g <= MAX_INCK_STEP) {
      let back = Math.min(Math.floor(sorted[0] / g), 5);
      let fwd = Math.min(Math.floor((0xffffffff - sorted[count - 1]) / g), 5);
      const res = {
        type: PatternType.IncK,
        start_uid: (sorted[0] - back * g) >>> 0,
        end_uid: (sorted[count - 1] + fwd * g) >>> 0,
        step: g, bitmask: 0, samples: [], sample_count: 0, range_size: 0
      };
      res.end_uid = capEnd(res.start_uid, res.end_uid, g, 0xffffffff);
      return finalize(res, sorted, count);
    }
  }

  const bm = detectBitmask(sorted);
  if (bm) return finalize(bm, sorted, count);

  const minUid = sorted[0], maxUid = sorted[count - 1];
  const gap = maxUid - minUid;
  const expansion = gap > 1000 ? 50 : gap > 100 ? 75 : 100;
  const res = {
    type: PatternType.Unknown,
    start_uid: minUid > expansion ? minUid - expansion : 0,
    end_uid: maxUid < 0xffffffff - expansion ? maxUid + expansion : 0xffffffff,
    step: 1, bitmask: 0, samples: [], sample_count: 0, range_size: 0
  };
  if (res.end_uid - res.start_uid + 1 > MAX_RANGE_SIZE) res.end_uid = res.start_uid + MAX_RANGE_SIZE - 1;
  return finalize(res, sorted, count);
}

export function buildRange(result, size = 1000) {
  const limit = Math.min(size, result.range_size, MAX_RANGE_SIZE);
  const out = [];
  for (let i = 0; i < limit; i++) out.push(uidAt(result, i));
  return out;
}

export default function handler(req, res) {
  // ===== CORS HEADERS =====
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  res.setHeader("Pragma", "no-cache");

  // ===== HANDLE PREFLIGHT OPTIONS =====
  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method === "GET") {
    return res.status(200).json({
      engine: "pattern_engine.c (UID Brute Smarter)",
      types: Object.values(PatternType),
      names: PATTERN_NAMES,
      maxRange: MAX_RANGE_SIZE,
      maxSamples: MAX_SAMPLES,
      usage: "POST { uids: ['C97F2F12','C97F2F13'], count: 16 }",
      serverTime: new Date().toISOString()
    });
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const { uids, count = 16 } = req.body || {};
  if (!Array.isArray(uids) || uids.length === 0) {
    return res.status(400).json({ error: "uids harus array (1-5 UID)" });
  }
  if (uids.length > 5) {
    return res.status(400).json({ error: "Maksimal 5 UID untuk deteksi pola" });
  }

  const parsed = [];
  for (const u of uids) {
    if (typeof u === "number") {
      parsed.push(u >>> 0);
    } else {
      const clean = String(u).replace(/[^0-9A-Fa-f]/g, "");
      if (clean.length === 0) {
        return res.status(400).json({ error: `UID tidak valid: ${u}` });
      }
      parsed.push(parseInt(clean, 16) >>> 0);
    }
  }

  const result = detectPattern(parsed);
  if (!result) return res.status(400).json({ error: "Gagal deteksi pola" });

  const safeCount = Math.min(Math.max(parseInt(count, 10) || 16, 1), MAX_RANGE_SIZE);
  const range = buildRange(result, safeCount);

  return res.status(200).json({
    engine: "pattern_engine.c",
    type: result.type,
    name: PATTERN_NAMES[result.type] || "Unknown",
    start_uid: "0x" + result.start_uid.toString(16).toUpperCase().padStart(8, "0"),
    end_uid: "0x" + result.end_uid.toString(16).toUpperCase().padStart(8, "0"),
    step: result.step,
    bitmask: result.bitmask ? "0x" + result.bitmask.toString(16).toUpperCase().padStart(8, "0") : null,
    samples: result.samples.map(u => u.toString(16).toUpperCase().padStart(8, "0")),
    range_size: result.range_size,
    range: range.map(u => u.toString(16).toUpperCase().padStart(8, "0")),
    count: safeCount,
    uidsInput: parsed.map(u => u.toString(16).toUpperCase().padStart(8, "0")),
    timestamp: new Date().toISOString(),
    serverTime: new Date().toISOString()
  });
}
