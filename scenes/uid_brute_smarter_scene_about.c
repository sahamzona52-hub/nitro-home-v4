#include "uid_brute_smarter_scene_about.h"
#include "../version.h"
#include <gui/elements.h>
#include <gui/view_dispatcher.h>
#include <furi.h>
#include <furi_hal.h>

#define ANIMATION_FRAMES    12
#define ANIMATION_SPEED_MS  200
#define MAX_PARTICLES       8

typedef struct {
    float x, y, vx, vy;
    uint8_t life;
} Particle;

static const char* border_frames[ANIMATION_FRAMES][5] = {
    {"*                 *","                   ","                   ","                   ","*                 *"},
    {" *               * ","                   ","                   ","                   "," *               * "},
    {" *---------------* ","                   ","                   ","                   "," *---------------* "},
    {" *---------------* "," |               | "," |               | "," |               | "," *---------------* "},
    {" +===============+ "," |               | "," |               | "," |               | "," +===============+ "},
    {" #===============# "," |               | "," |               | "," |               | "," #===============# "},
    {"  .=============.  ","  |             |  ","  |             |  ","  |             |  ","  .=============.  "},
    {"> .=============. <","  |             |  ","  |             |  ","  |             |  ","> .=============. <"},
    {" >.===========.<  "," ||           ||  "," ||           ||  "," ||           ||  "," >.===========.<  "},
    {"~~~~~~~~~~~~~~~~~~"," |              | "," |              | "," |              | ","~~~~~~~~~~~~~~~~~~"},
    {"  *-----------*   ","  |           |   ","  |           |   ","  |           |   ","  *-----------*   "},
    {" *             *  ","                  ","                  ","                  "," *             *  "},
};

struct UidBruteSmarterSceneAbout {
    View* view;
    FuriTimer* timer;
    uint32_t tickCount;
};

typedef struct {
    uint8_t frame;
    Particle particles[MAX_PARTICLES];
    uint8_t particle_spawn_counter;
    uint8_t active_particles;
    uint32_t tickCount;
    struct UidBruteSmarterSceneAbout* instance;
} UidBruteSmarterSceneAboutModel;

/* ===== TIMER CALLBACK: REAL-TIME ANIMATION ===== */
static void about_timer_cb(void* context) {
    furi_assert(context);
    struct UidBruteSmarterSceneAbout* inst = context;

    with_view_model(inst->view, UidBruteSmarterSceneAboutModel* model, {
        model->frame = (uint8_t)((model->frame + 1) % ANIMATION_FRAMES);
        model->tickCount++;

        uint8_t active = 0;
        for(uint8_t i = 0; i < MAX_PARTICLES; i++) {
            if(model->particles[i].life > 0) {
                model->particles[i].x += model->particles[i].vx;
                model->particles[i].y += model->particles[i].vy;
                model->particles[i].life--;

                if(model->particles[i].x < 0 || model->particles[i].x > 127)
                    model->particles[i].vx = -model->particles[i].vx;
                if(model->particles[i].y < 0 || model->particles[i].y > 63)
                    model->particles[i].vy = -model->particles[i].vy;

                active++;
            }
        }
        model->active_particles = active;

        model->particle_spawn_counter++;
        if(model->particle_spawn_counter >= 3) {
            model->particle_spawn_counter = 0;
            for(uint8_t i = 0; i < MAX_PARTICLES; i++) {
                if(model->particles[i].life == 0) {
                    uint8_t corner = (furi_hal_random_get() % 4);
                    model->particles[i].x = (corner & 1) ? 120.0f : 8.0f;
                    model->particles[i].y = (corner & 2) ? 55.0f : 15.0f;
                    model->particles[i].vx = ((furi_hal_random_get() % 100) - 50) / 50.0f;
                    model->particles[i].vy = ((furi_hal_random_get() % 100) - 50) / 50.0f;
                    model->particles[i].life = 20 + (furi_hal_random_get() % 20);
                    break;
                }
            }
        }
    }, true);
}

/* ===== DRAW CALLBACK: REAL-TIME RENDER ===== */
static void about_draw_cb(Canvas* canvas, void* context) {
    furi_assert(context);
    UidBruteSmarterSceneAboutModel* model = context;

    canvas_clear(canvas);

    /* Partikel background */
    for(uint8_t i = 0; i < MAX_PARTICLES; i++) {
        if(model->particles[i].life > 0) {
            uint8_t size = (model->particles[i].life > 10) ? 2 : 1;
            canvas_draw_disc(canvas,
                             (uint8_t)model->particles[i].x,
                             (uint8_t)model->particles[i].y,
                             size);
        }
    }

    /* Judul */
    canvas_set_font(canvas, FontPrimary);
    canvas_draw_str_aligned(canvas, 64, 2, AlignCenter, AlignTop, "UID Brute Smarter");

    /* Border animasi */
    canvas_set_font(canvas, FontSecondary);
    const uint8_t box_x = 5, box_y = 18, line_height = 10;
    uint8_t frame = model->frame % ANIMATION_FRAMES;
    for(uint8_t l = 0; l < 5; l++) {
        canvas_draw_str(canvas, box_x, box_y + line_height * l, border_frames[frame][l]);
    }

    /* Kotak putih tengah */
    canvas_set_color(canvas, ColorWhite);
    canvas_draw_box(canvas, 18, 28, 92, 26);
    canvas_set_color(canvas, ColorBlack);

    /* Teks URL & versi */
    canvas_draw_str_aligned(canvas, 64, 33, AlignCenter, AlignCenter, "github.com/fbettag/");
    canvas_draw_str_aligned(canvas, 64, 41, AlignCenter, AlignCenter, "uid_brute_smarter");
    canvas_draw_str_aligned(canvas, 64, 50, AlignCenter, AlignCenter, APP_VERSION_STR);

    /* Status real-time kecil di bawah */
    char status[24];
    snprintf(status, sizeof(status), "F:%02u P:%u", frame, model->active_particles);
    canvas_set_font(canvas, FontSecondary);
    canvas_draw_str_aligned(canvas, 64, 63, AlignCenter, AlignBottom, status);
}

/* ===== INPUT CALLBACK ===== */
static bool about_input_cb(InputEvent* event, void* context) {
    UNUSED(context);
    UNUSED(event);
    return false;
}

/* ===== ENTER CALLBACK ===== */
static void about_enter_cb(void* context) {
    furi_assert(context);
    struct UidBruteSmarterSceneAbout* inst = context;
    with_view_model(inst->view, UidBruteSmarterSceneAboutModel* model, {
        model->frame = 0;
        model->particle_spawn_counter = 0;
        model->active_particles = 0;
        model->tickCount = 0;
        for(uint8_t i = 0; i < MAX_PARTICLES; i++) model->particles[i].life = 0;
    }, true);
    furi_timer_start(inst->timer, ANIMATION_SPEED_MS);
}

/* ===== EXIT CALLBACK ===== */
static void about_exit_cb(void* context) {
    furi_assert(context);
    struct UidBruteSmarterSceneAbout* inst = context;
    furi_timer_stop(inst->timer);
}

/* ===== ALLOC ===== */
View* uid_brute_smarter_scene_about_alloc(void) {
    struct UidBruteSmarterSceneAbout* inst = malloc(sizeof(struct UidBruteSmarterSceneAbout));
    if(!inst) return NULL;

    inst->view = view_alloc();
    if(!inst->view) { free(inst); return NULL; }

    inst->tickCount = 0;

    view_set_context(inst->view, inst);
    view_allocate_model(inst->view, ViewModelTypeLocking, sizeof(UidBruteSmarterSceneAboutModel));
    view_set_draw_callback(inst->view, about_draw_cb);
    view_set_enter_callback(inst->view, about_enter_cb);
    view_set_exit_callback(inst->view, about_exit_cb);
    view_set_input_callback(inst->view, about_input_cb);

    with_view_model(inst->view, UidBruteSmarterSceneAboutModel* model, {
        model->frame = 0;
        model->particle_spawn_counter = 0;
        model->active_particles = 0;
        model->tickCount = 0;
        model->instance = inst;
        for(uint8_t i = 0; i < MAX_PARTICLES; i++) model->particles[i].life = 0;
    }, true);

    inst->timer = furi_timer_alloc(about_timer_cb, FuriTimerTypePeriodic, inst);
    if(!inst->timer) {
        view_free(inst->view);
        free(inst);
        return NULL;
    }

    return inst->view;
}

/* ===== FREE ===== */
void uid_brute_smarter_scene_about_free(View* view) {
    furi_assert(view);
    struct UidBruteSmarterSceneAbout* inst = NULL;
    with_view_model(view, UidBruteSmarterSceneAboutModel* model, {
        inst = model->instance;
    }, false);
    if(inst) {
        if(inst->timer) furi_timer_free(inst->timer);
        free(inst);
    }
    view_free(view);
}
