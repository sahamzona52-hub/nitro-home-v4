#pragma once

#include <gui/view.h>
#include <stdint.h>
#include <stdbool.h>

#ifdef __cplusplus
extern "C" {
#endif

/* ===== KONSTANTA ANIMASI (harus sama dengan .c) ===== */
#define ABOUT_ANIMATION_FRAMES     12
#define ABOUT_ANIMATION_SPEED_MS   200
#define ABOUT_MAX_PARTICLES        8

/* ===== STRUKTUR PUBLIK UNTUK INSPEKSI REAL-TIME ===== */
typedef struct {
    uint8_t  frame;
    uint8_t  active_particles;
    uint32_t tick_count;
    bool     running;
} UidBruteSmarterAboutInfo;

/* ===== API UTAMA ===== */
/**
 * @brief Alokasi View untuk scene About (animasi border + partikel real-time).
 * @return View* atau NULL jika gagal.
 */
View* uid_brute_smarter_scene_about_alloc(void);

/**
 * @brief Bebaskan View scene About (aman dipanggil sekali).
 * @param view View yang akan dibebaskan.
 */
void uid_brute_smarter_scene_about_free(View* view);

/* ===== HELPER REAL-TIME (implementasi di .c) ===== */
/**
 * @brief Ambil info animasi real-time dari scene About.
 * @param view View scene About.
 * @param out  Pointer ke struct info (diisi jika valid).
 * @return true jika berhasil, false jika view/out NULL.
 */
bool uid_brute_smarter_scene_about_get_info(View* view, UidBruteSmarterAboutInfo* out);

/**
 * @brief Reset animasi ke frame 0 (real-time restart).
 * @param view View scene About.
 */
void uid_brute_smarter_scene_about_reset(View* view);

/**
 * @brief Cek apakah scene sedang berjalan (timer aktif).
 * @param view View scene About.
 * @return true jika timer aktif.
 */
bool uid_brute_smarter_scene_about_is_running(View* view);

#ifdef __cplusplus
}
#endif
