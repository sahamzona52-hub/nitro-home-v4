#ifndef UID_BRUTE_SMARTER_ALL_H
#define UID_BRUTE_SMARTER_ALL_H

#include <stdint.h>
#include <stdbool.h>
#include <string.h>
#include <stdlib.h>
#include <stdio.h>

#ifdef __cplusplus
extern "C" {
#endif

#define PATTERN_ENGINE_MAX_SAMPLES 5u
#define MAX_RANGE_SIZE 1000u
#define MAX_INCK_STEP 0x100000u
#define BCD_MAX_DECIMAL 99999999u
#define BINOM_SAT 0x40000000u

typedef enum {
    PatternUnknown,
    PatternInc1,
    PatternIncK,
    PatternLe16,
    PatternBitmask,
    PatternLeInc,
    PatternBcd
} PatternType;

typedef struct {
    PatternType type;
    uint32_t start_uid;
    uint32_t end_uid;
    uint32_t step;
    uint32_t range_size;
    uint32_t bitmask;
    uint32_t samples[PATTERN_ENGINE_MAX_SAMPLES];
    uint8_t  sample_count;
    bool     valid;
} PatternResult;

/* ===== PUBLIC API ===== */
bool pattern_engine_detect(const uint32_t* uids, uint8_t count, PatternResult* result);
bool pattern_engine_detect_quick(const uint32_t* uids, uint8_t count, PatternResult* result);
bool pattern_engine_build_range(const PatternResult* result, uint32_t* range, uint16_t range_size, uint16_t* actual_size);
uint32_t pattern_engine_uid_at(const PatternResult* result, uint32_t index);
const char* pattern_engine_get_name(PatternType type);
bool pattern_engine_validate_range(uint32_t start, uint32_t end, uint32_t step);
bool pattern_engine_extract_uid(const uint8_t* raw_uid, uint8_t uid_len, uint32_t* uid_out, uint8_t prefix_out[3]);
bool pattern_engine_detect_bitmask(const uint32_t* uids, uint8_t count, PatternResult* result);

/* Helper tambahan (real-time & lengkap) */
void pattern_engine_format_uid(uint32_t uid, char out[11]);
void pattern_engine_to_json(const PatternResult* result, char* out, size_t out_size);
void pattern_engine_print_summary(const PatternResult* result);
bool pattern_engine_extract_uid_rc522(const uint8_t* uid_bytes, uint8_t len, uint32_t* uid_out);

/* ===== INTERNAL HELPERS ===== */
static uint32_t pattern_engine_gcd(uint32_t a, uint32_t b) {
    while (b != 0) { uint32_t t = a % b; a = b; b = t; }
    return a;
}

static uint32_t pattern_engine_bswap32(uint32_t v) {
    return ((v & 0x000000FFu) << 24) | ((v & 0x0000FF00u) << 8) |
           ((v & 0x00FF0000u) >> 8)  | ((v & 0xFF000000u) >> 24);
}

static uint8_t pattern_engine_popcount32(uint32_t v) {
    uint8_t c = 0; while (v) { v &= v - 1u; c++; } return c;
}

static bool pattern_engine_is_bcd(uint32_t v) {
    for (uint8_t i = 0; i < 8; i++) if (((v >> (i * 4)) & 0xFu) > 9u) return false;
    return true;
}

static uint32_t pattern_engine_bcd_decode(uint32_t v) {
    uint32_t r = 0, s = 1;
    for (uint8_t i = 0; i < 8; i++) { r += ((v >> (i * 4)) & 0xFu) * s; s *= 10u; }
    return r;
}

static uint32_t pattern_engine_bcd_encode(uint32_t dec) {
    if (dec > BCD_MAX_DECIMAL) dec = BCD_MAX_DECIMAL;
    uint32_t r = 0;
    for (uint8_t i = 0; i < 8; i++) { r |= (dec % 10u) << (i * 4); dec /= 10u; }
    return r;
}

static void pattern_engine_sort_uids(uint32_t* arr, uint8_t count) {
    for (uint8_t i = 1; i < count; i++) {
        uint32_t key = arr[i]; uint8_t j = i;
        while (j > 0 && arr[j - 1] > key) { arr[j] = arr[j - 1]; j--; }
        arr[j] = key;
    }
}

static uint32_t pattern_engine_binom(uint32_t n, uint32_t k) {
    if (k > n) return 0;
    if (k > n - k) k = n - k;
    uint64_t r = 1;
    for (uint32_t i = 1; i <= k; i++) {
        r = r * (n - k + i) / i;
        if (r >= BINOM_SAT) return BINOM_SAT;
    }
    return (uint32_t)r;
}

static uint32_t pattern_engine_cap_end(uint32_t start, uint32_t end, uint32_t step, uint32_t domain_max) {
    if (step == 0) step = 1;
    if (end > domain_max) end = domain_max;
    if (end < start) return start;
    uint64_t count = ((uint64_t)end - (uint64_t)start) / step + 1u;
    if (count <= MAX_RANGE_SIZE) return end;
    uint64_t capped = (uint64_t)start + (uint64_t)(MAX_RANGE_SIZE - 1u) * step;
    if (capped > domain_max) {
        uint64_t size = ((uint64_t)domain_max - start) / step + 1u;
        capped = (uint64_t)start + (size - 1u) * step;
    }
    return (uint32_t)capped;
}

static uint32_t pattern_engine_domain_to_uid(PatternType type, uint32_t domain) {
    switch (type) {
        case PatternLeInc: return pattern_engine_bswap32(domain);
        case PatternBcd:   return pattern_engine_bcd_encode(domain);
        default:           return domain;
    }
}

static uint32_t pattern_engine_uid_to_domain(PatternType type, uint32_t uid) {
    switch (type) {
        case PatternLeInc: return pattern_engine_bswap32(uid);
        case PatternBcd:   return pattern_engine_bcd_decode(uid);
        default:           return uid;
    }
}

static uint32_t pattern_engine_linear_n(const PatternResult* result) {
    uint32_t step = result->step ? result->step : 1u;
    if (result->end_uid < result->start_uid) return 1;
    uint64_t n = ((uint64_t)result->end_uid - result->start_uid) / step + 1u;
    if (n > MAX_RANGE_SIZE) n = MAX_RANGE_SIZE;
    return (uint32_t)n;
}

static uint8_t pattern_engine_linear_sample_positions(const PatternResult* r, uint32_t n, uint32_t* pos_out) {
    uint32_t step = r->step ? r->step : 1u;
    uint8_t m = 0;
    for (uint8_t i = 0; i < r->sample_count; i++) {
        uint32_t d = pattern_engine_uid_to_domain(r->type, r->samples[i]);
        if (d < r->start_uid) continue;
        uint32_t off = d - r->start_uid;
        if (off % step != 0) continue;
        uint32_t pos = off / step;
        if (pos >= n) continue;
        bool dup = false;
        for (uint8_t k = 0; k < m; k++) if (pos_out[k] == pos) { dup = true; break; }
        if (dup) continue;
        uint8_t j = m;
        while (j > 0 && pos_out[j - 1] > pos) { pos_out[j] = pos_out[j - 1]; j--; }
        pos_out[j] = pos; m++;
    }
    return m;
}

static uint32_t pattern_engine_linear_order(uint32_t index, uint32_t n, const uint32_t* sp, uint8_t m) {
    uint32_t lo = sp[0], hi = sp[m - 1];
    uint32_t interior = (hi > lo + 1u) ? (hi - lo - 1u) : 0u;
    uint32_t interior_samples = (m >= 2u) ? (m - 2u) : 0u;
    uint32_t a = (interior > interior_samples) ? (interior - interior_samples) : 0u;
    if (index < a) {
        uint32_t pos = lo + 1u + index;
        for (uint8_t j = 1; j + 1u < m; j++) if (sp[j] <= pos) pos++;
        return pos;
    }
    uint32_t o = index - a;
    uint32_t below = lo, above = (n - 1u) - hi;
    uint32_t mn = (below < above) ? below : above;
    if (o < 2u * mn) { uint32_t d = o / 2u + 1u; return (o % 2u == 0u) ? (lo - d) : (hi + d); }
    uint32_t rem = o - 2u * mn;
    uint32_t d = mn + 1u + rem;
    return (below > above) ? (lo - d) : (hi + d);
}

static uint32_t pattern_engine_hamming_rank(uint32_t combo, uint8_t v) {
    uint8_t p = pattern_engine_popcount32(combo);
    uint32_t rank = 0;
    for (uint8_t i = 0; i < p; i++) rank += pattern_engine_binom(v, i);
    uint8_t taken = 0;
    for (uint8_t bit = 0; bit < v; bit++) if ((combo >> bit) & 1u) { taken++; rank += pattern_engine_binom(bit, taken); }
    return rank;
}

static uint32_t pattern_engine_hamming_unrank(uint32_t rank, uint8_t v) {
    uint8_t p = 0;
    for (;;) { uint32_t level = pattern_engine_binom(v, p); if (rank < level || p > v) break; rank -= level; p++; }
    if (p > v) p = v;
    uint32_t combo = 0; uint8_t remaining = p;
    for (int bit = (int)v - 1; bit >= 0 && remaining > 0; bit--) {
        uint32_t c = pattern_engine_binom((uint32_t)bit, remaining);
        if (rank >= c) { rank -= c; combo |= (1u << bit); remaining--; }
    }
    return combo;
}

static uint8_t pattern_engine_varying_bits(uint32_t bitmask, uint8_t* bits_out) {
    uint8_t v = 0;
    for (uint8_t bit = 0; bit < 32; bit++) if ((bitmask >> bit) & 1u) bits_out[v++] = bit;
    return v;
}

static uint32_t pattern_engine_sample_combo(uint32_t sample, const uint8_t* bits, uint8_t v) {
    uint32_t c = 0;
    for (uint8_t s = 0; s < v; s++) if ((sample >> bits[s]) & 1u) c |= (1u << s);
    return c;
}

static uint32_t pattern_engine_candidate_count(const PatternResult* result) {
    if (result->type == PatternBitmask) {
        uint8_t v = pattern_engine_popcount32(result->bitmask);
        uint64_t full = (v >= 31u) ? MAX_RANGE_SIZE : (uint64_t)(1u << v);
        uint8_t bits[32]; pattern_engine_varying_bits(result->bitmask, bits);
        uint32_t combos[PATTERN_ENGINE_MAX_SAMPLES]; uint8_t distinct = 0;
        for (uint8_t i = 0; i < result->sample_count; i++) {
            if ((result->samples[i] & ~result->bitmask) != result->start_uid) continue;
            uint32_t c = pattern_engine_sample_combo(result->samples[i], bits, v);
            bool seen = false;
            for (uint8_t j = 0; j < distinct; j++) if (combos[j] == c) { seen = true; break; }
            if (!seen) combos[distinct++] = c;
        }
        uint64_t count = full;
        if (result->sample_count > 0u && full > distinct) count = full - distinct;
        if (count > MAX_RANGE_SIZE) count = MAX_RANGE_SIZE;
        if (count == 0u) count = (full > MAX_RANGE_SIZE) ? MAX_RANGE_SIZE : full;
        return (uint32_t)count;
    }
    uint32_t n = pattern_engine_linear_n(result);
    uint32_t sp[PATTERN_ENGINE_MAX_SAMPLES]; uint8_t m = pattern_engine_linear_sample_positions(result, n, sp);
    if (m > 0u && (n - m) > 0u) return n - m;
    return n;
}

static bool pattern_engine_finalize(PatternResult* result, const uint32_t* sorted, uint8_t count) {
    result->sample_count = count;
    for (uint8_t i = 0; i < count && i < PATTERN_ENGINE_MAX_SAMPLES; i++) result->samples[i] = sorted[i];
    result->range_size = pattern_engine_candidate_count(result);
    result->valid = true;
    return true;
}

/* ===== PUBLIC: EXTRACT UID ===== */
bool pattern_engine_extract_uid(const uint8_t* raw_uid, uint8_t uid_len, uint32_t* uid_out, uint8_t prefix_out[3]) {
    if (!raw_uid || !uid_out) return false;
    if (uid_len != 4 && uid_len != 7) return false;
    uint8_t start_idx = (uid_len == 7) ? 3 : 0;
    if (uid_len == 7 && prefix_out) memcpy(prefix_out, raw_uid, 3);
    else if (prefix_out) memset(prefix_out, 0, 3);
    uint32_t uid = 0;
    for (uint8_t i = start_idx; i < uid_len; i++) uid = (uid << 8) | raw_uid[i];
    if (uid == 0 || uid == 0xFFFFFFFFu) return false;
    *uid_out = uid;
    return true;
}

/* Helper: extract UID dari MFRC522 (4 byte UID) → uint32_t */
bool pattern_engine_extract_uid_rc522(const uint8_t* uid_bytes, uint8_t len, uint32_t* uid_out) {
    return pattern_engine_extract_uid(uid_bytes, len, uid_out, NULL);
}

/* ===== PUBLIC: BITMASK DETECT ===== */
bool pattern_engine_detect_bitmask(const uint32_t* uids, uint8_t count, PatternResult* result) {
    uint32_t and_m = 0xFFFFFFFFu, or_m = 0;
    for (uint8_t i = 0; i < count; i++) { and_m &= uids[i]; or_m |= uids[i]; }
    uint32_t bm = and_m ^ or_m;
    if (bm != 0) {
        result->type = PatternBitmask;
        result->start_uid = and_m;
        result->end_uid = or_m;
        result->step = 1;
        result->bitmask = bm;
        return true;
    }
    return false;
}

/* ===== PUBLIC: UID AT ===== */
uint32_t pattern_engine_uid_at(const PatternResult* result, uint32_t index) {
    if (!result) return 0;
    if (result->type == PatternBitmask) {
        uint8_t bits[32]; uint8_t v = pattern_engine_varying_bits(result->bitmask, bits);
        uint32_t sample_ranks[PATTERN_ENGINE_MAX_SAMPLES]; uint8_t sr = 0;
        for (uint8_t i = 0; i < result->sample_count; i++) {
            uint32_t combo = pattern_engine_sample_combo(result->samples[i], bits, v);
            uint32_t r = pattern_engine_hamming_rank(combo, v);
            bool dup = false;
            for (uint8_t j = 0; j < sr; j++) if (sample_ranks[j] == r) { dup = true; break; }
            if (dup) continue;
            uint8_t k = sr;
            while (k > 0 && sample_ranks[k - 1] > r) { sample_ranks[k] = sample_ranks[k - 1]; k--; }
            sample_ranks[k] = r; sr++;
        }
        uint64_t full = (v >= 31u) ? 0xFFFFFFFFULL : (uint64_t)(1u << v);
        bool omit = (result->sample_count > 0u) && ((full - sr) > 0u);
        uint32_t rank = index;
        if (omit) for (uint8_t i = 0; i < sr; i++) if (sample_ranks[i] <= rank) rank++;
        uint32_t combo = pattern_engine_hamming_unrank(rank, v);
        uint32_t uid = result->start_uid;
        for (uint8_t s = 0; s < v; s++) if ((combo >> s) & 1u) uid |= (1u << bits[s]);
        return uid;
    }
    uint32_t step = result->step ? result->step : 1u;
    uint32_t n = pattern_engine_linear_n(result);
    uint32_t sp[PATTERN_ENGINE_MAX_SAMPLES]; uint8_t m = pattern_engine_linear_sample_positions(result, n, sp);
    bool omit = (m > 0u) && ((n - m) > 0u);
    uint32_t pos;
    if (omit) {
        if (index >= n - m) index = n - m - 1u;
        pos = pattern_engine_linear_order(index, n, sp, m);
    } else pos = (index < n) ? index : (n - 1u);
    return pattern_engine_domain_to_uid(result->type, result->start_uid + pos * step);
}

/* ===== PUBLIC: DETECT PATTERN ===== */
bool pattern_engine_detect(const uint32_t* uids, uint8_t count, PatternResult* result) {
    if (!uids || !result || count == 0 || count > 5) return false;
    memset(result, 0, sizeof(*result));
    if (count == 1) {
        result->type = PatternUnknown;
        result->start_uid = (uids[0] > 100u) ? uids[0] - 100u : 0u;
        result->end_uid = (uids[0] < 0xFFFFFF9Bu) ? uids[0] + 100u : 0xFFFFFFFFu;
        result->step = 1;
        if ((uint64_t)result->end_uid - result->start_uid + 1u > MAX_RANGE_SIZE)
            result->end_uid = result->start_uid + MAX_RANGE_SIZE - 1u;
        return pattern_engine_finalize(result, uids, count);
    }
    uint32_t sorted[5]; memcpy(sorted, uids, count * sizeof(uint32_t));
    pattern_engine_sort_uids(sorted, count);
    uint32_t deltas[4];
    for (uint8_t i = 0; i < count - 1; i++) deltas[i] = sorted[i + 1] - sorted[i];

    bool is_inc1 = true;
    for (uint8_t i = 0; i < count - 1; i++) if (deltas[i] != 1u) { is_inc1 = false; break; }
    if (is_inc1) {
        result->type = PatternInc1;
        result->start_uid = (sorted[0] > 100u) ? sorted[0] - 100u : 0u;
        result->end_uid = (sorted[count - 1] < 0xFFFFFF9Bu) ? sorted[count - 1] + 100u : 0xFFFFFFFFu;
        result->step = 1;
        if ((uint64_t)result->end_uid - result->start_uid + 1u > MAX_RANGE_SIZE)
            result->end_uid = result->start_uid + MAX_RANGE_SIZE - 1u;
        return pattern_engine_finalize(result, sorted, count);
    }

    bool is_le16 = true;
    for (uint8_t i = 0; i < count - 1; i++) if (deltas[i] != 0x10000u) { is_le16 = false; break; }
    if (is_le16) {
        result->type = PatternLe16;
        uint32_t fixed_low = sorted[0] & 0xFFFFu;
        uint32_t first_high = (sorted[0] >> 16) & 0xFFFFu;
        uint32_t last_high = (sorted[count - 1] >> 16) & 0xFFFFu;
        uint32_t start_high = (first_high > 500u) ? first_high - 500u : 0u;
        uint32_t end_high = (last_high < 65035u) ? last_high + 500u : 0xFFFFu;
        if ((end_high - start_high + 1u) > MAX_RANGE_SIZE) end_high = start_high + MAX_RANGE_SIZE - 1u;
        result->start_uid = (start_high << 16) | fixed_low;
        result->end_uid = (end_high << 16) | fixed_low;
        result->step = 0x10000u;
        return pattern_engine_finalize(result, sorted, count);
    }

    if (count >= 3) {
        uint32_t uniform_k = deltas[0];
        bool is_uniform = (uniform_k > 1u);
        for (uint8_t i = 0; i < count - 1; i++) if (deltas[i] != uniform_k) { is_uniform = false; break; }
        if (is_uniform && uniform_k <= MAX_INCK_STEP) {
            uint32_t k = uniform_k;
            result->type = PatternIncK;
            uint32_t back = sorted[0] / k; if (back > 5u) back = 5u;
            result->start_uid = sorted[0] - back * k;
            uint32_t fwd = (0xFFFFFFFFu - sorted[count - 1]) / k; if (fwd > 5u) fwd = 5u;
            result->end_uid = sorted[count - 1] + fwd * k;
            result->step = k;
            result->end_uid = pattern_engine_cap_end(result->start_uid, result->end_uid, k, 0xFFFFFFFFu);
            return pattern_engine_finalize(result, sorted, count);
        }
    }

    if (count >= 3) {
        uint32_t swapped[5];
        for (uint8_t i = 0; i < count; i++) swapped[i] = pattern_engine_bswap32(sorted[i]);
        pattern_engine_sort_uids(swapped, count);
        uint32_t d = swapped[1] - swapped[0];
        bool uniform = (d >= 1u);
        for (uint8_t i = 0; i < count - 1; i++) if (swapped[i + 1] - swapped[i] != d) { uniform = false; break; }
        if (uniform && d >= 1u && d <= MAX_INCK_STEP) {
            result->type = PatternLeInc;
            uint32_t radius = (d == 1u) ? 100u : 5u;
            uint32_t back = swapped[0] / d; if (back > radius) back = radius;
            result->start_uid = swapped[0] - back * d;
            uint32_t fwd = (0xFFFFFFFFu - swapped[count - 1]) / d; if (fwd > radius) fwd = radius;
            result->end_uid = swapped[count - 1] + fwd * d;
            result->step = d;
            result->end_uid = pattern_engine_cap_end(result->start_uid, result->end_uid, d, 0xFFFFFFFFu);
            return pattern_engine_finalize(result, sorted, count);
        }
    }

    if (count >= 3) {
        bool all_bcd = true;
        for (uint8_t i = 0; i < count; i++) if (!pattern_engine_is_bcd(sorted[i])) { all_bcd = false; break; }
        if (all_bcd) {
            uint32_t dec[5];
            for (uint8_t i = 0; i < count; i++) dec[i] = pattern_engine_bcd_decode(sorted[i]);
            uint32_t d = dec[1] - dec[0];
            bool uniform = (d >= 1u);
            for (uint8_t i = 0; i < count - 1; i++) if (dec[i + 1] - dec[i] != d) { uniform = false; break; }
            if (uniform && d >= 1u && d <= MAX_INCK_STEP) {
                result->type = PatternBcd;
                uint32_t radius = (d == 1u) ? 100u : 5u;
                uint32_t back = dec[0] / d; if (back > radius) back = radius;
                result->start_uid = dec[0] - back * d;
                uint32_t fwd = (BCD_MAX_DECIMAL - dec[count - 1]) / d; if (fwd > radius) fwd = radius;
                result->end_uid = dec[count - 1] + fwd * d;
                result->step = d;
                result->end_uid = pattern_engine_cap_end(result->start_uid, result->end_uid, d, BCD_MAX_DECIMAL);
                return pattern_engine_finalize(result, sorted, count);
            }
        }
    }

    if (count >= 3) {
        uint32_t g = 0; bool all_pos = true;
        for (uint8_t i = 0; i < count - 1; i++) {
            if (deltas[i] == 0) { all_pos = false; break; }
            g = pattern_engine_gcd(g, deltas[i]);
        }
        if (all_pos && g > 1u && (g & (g - 1u)) == 0 && g <= MAX_INCK_STEP) {
            result->type = PatternIncK;
            uint32_t back = sorted[0] / g; if (back > 5u) back = 5u;
            result->start_uid = sorted[0] - back * g;
            uint32_t fwd = (0xFFFFFFFFu - sorted[count - 1]) / g; if (fwd > 5u) fwd = 5u;
            result->end_uid = sorted[count - 1] + fwd * g;
            result->step = g;
            result->end_uid = pattern_engine_cap_end(result->start_uid, result->end_uid, g, 0xFFFFFFFFu);
            return pattern_engine_finalize(result, sorted, count);
        }
    }

    if (pattern_engine_detect_bitmask(sorted, count, result))
        return pattern_engine_finalize(result, sorted, count);

    result->type = PatternUnknown;
    uint32_t min_uid = sorted[0], max_uid = sorted[count - 1];
    uint32_t gap = max_uid - min_uid;
    uint32_t expansion = (gap > 1000u) ? 50u : (gap > 100u) ? 75u : 100u;
    result->start_uid = (min_uid > expansion) ? min_uid - expansion : 0u;
    result->end_uid = (max_uid < (0xFFFFFFFFu - expansion)) ? max_uid + expansion : 0xFFFFFFFFu;
    result->step = 1;
    if ((uint64_t)result->end_uid - result->start_uid + 1u > MAX_RANGE_SIZE)
        result->end_uid = result->start_uid + MAX_RANGE_SIZE - 1u;
    return pattern_engine_finalize(result, sorted, count);
}

/* Wrapper real-time */
bool pattern_engine_detect_quick(const uint32_t* uids, uint8_t count, PatternResult* result) {
    return pattern_engine_detect(uids, count, result);
}

/* ===== PUBLIC: VALIDATE & BUILD RANGE ===== */
bool pattern_engine_validate_range(uint32_t start, uint32_t end, uint32_t step) {
    if (step == 0 || start >= end) return false;
    uint64_t size = ((uint64_t)end - start) / step + 1u;
    return size <= MAX_RANGE_SIZE;
}

bool pattern_engine_build_range(const PatternResult* result, uint32_t* range, uint16_t range_size, uint16_t* actual_size) {
    if (!result || !range || !actual_size) return false;
    if (range_size == 0 || range_size > MAX_RANGE_SIZE) return false;
    if (result->start_uid > result->end_uid || result->step == 0) return false;
    uint32_t limit = result->range_size;
    if (limit > range_size) limit = range_size;
    if (limit > MAX_RANGE_SIZE) limit = MAX_RANGE_SIZE;
    for (uint32_t i = 0; i < limit; i++) range[i] = pattern_engine_uid_at(result, i);
    *actual_size = (uint16_t)limit;
    return true;
}

/* ===== PUBLIC: NAME ===== */
const char* pattern_engine_get_name(PatternType type) {
    switch (type) {
        case PatternInc1: return "+1 Linear";
        case PatternIncK: return "+K Linear";
        case PatternLe16: return "16-bit LE Counter";
        case PatternLeInc: return "LE Counter";
        case PatternBcd: return "BCD Counter";
        case PatternBitmask: return "Bitmask";
        case PatternUnknown:
        default: return "Unknown (±256)";
    }
}

/* ===== HELPER TAMBAHAN: FORMAT UID ===== */
void pattern_engine_format_uid(uint32_t uid, char out[11]) {
    snprintf(out, 11, "0x%08X", (unsigned)uid);
}

/* ===== HELPER TAMBAHAN: TO JSON (ringkas, siap kirim) ===== */
void pattern_engine_to_json(const PatternResult* result, char* out, size_t out_size) {
    if (!result || !out || out_size == 0) return;
    char s[11], e[11], bm[11];
    pattern_engine_format_uid(result->start_uid, s);
    pattern_engine_format_uid(result->end_uid, e);
    if (result->bitmask) pattern_engine_format_uid(result->bitmask, bm);
    else strcpy(bm, "-");

    snprintf(out, out_size,
        "{\"engine\":\"pattern_engine.c\",\"type\":\"%d\",\"name\":\"%s\","
        "\"start_uid\":\"%s\",\"end_uid\":\"%s\",\"step\":%u,"
        "\"bitmask\":\"%s\",\"range_size\":%u}",
        (int)result->type,
        pattern_engine_get_name(result->type),
        s, e,
        (unsigned)result->step,
        bm,
        (unsigned)result->range_size
    );
}

/* ===== HELPER TAMBAHAN: PRINT SUMMARY ===== */
void pattern_engine_print_summary(const PatternResult* result) {
    if (!result) return;
    char s[11], e[11];
    pattern_engine_format_uid(result->start_uid, s);
    pattern_engine_format_uid(result->end_uid, e);
    printf("[PATTERN] type=%s start=%s end=%s step=%u range=%u samples=%u\n",
        pattern_engine_get_name(result->type),
        s, e,
        (unsigned)result->step,
        (unsigned)result->range_size,
        (unsigned)result->sample_count
    );
}

/* ===== TEST ===== */
static bool test_pattern_engine_basic(void) {
    uint32_t uids[3] = {0xC97F2F10, 0xC97F2F11, 0xC97F2F12};
    PatternResult res;
    if (!pattern_engine_detect(uids, 3, &res)) return false;
    if (res.type != PatternInc1) return false;
    uint32_t first = pattern_engine_uid_at(&res, 0);
    uint32_t last = pattern_engine_uid_at(&res, res.range_size - 1);
    return (first != last) && (res.range_size > 0);
}

static bool test_pattern_engine_bcd(void) {
    uint32_t uids[3] = {0x12345670, 0x12345671, 0x12345672};
    PatternResult res;
    if (!pattern_engine_detect(uids, 3, &res)) return false;
    return res.type == PatternBcd || res.type == PatternInc1;
}

static bool test_pattern_engine_extract_rc522(void) {
    uint8_t raw[4] = {0xC9, 0x7F, 0x2F, 0x12};
    uint32_t uid = 0;
    if (!pattern_engine_extract_uid_rc522(raw, 4, &uid)) return false;
    return uid == 0xC97F2F12u;
}

static bool run_uid_brute_smarter_tests(void) {
    bool ok = true;
    ok &= test_pattern_engine_basic();
    ok &= test_pattern_engine_bcd();
    ok &= test_pattern_engine_extract_rc522();
    return ok;
}

#ifdef __cplusplus
}
#endif

#endif
