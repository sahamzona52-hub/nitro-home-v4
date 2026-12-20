/* ===== HELPER REAL-TIME (tambahkan di bagian bawah .c) ===== */
bool uid_brute_smarter_scene_about_get_info(View* view, UidBruteSmarterAboutInfo* out) {
    if(!view || !out) return false;
    bool ok = false;
    with_view_model(view, UidBruteSmarterSceneAboutModel* model, {
        struct UidBruteSmarterSceneAbout* inst = model->instance;
        out->frame = model->frame;
        out->active_particles = model->active_particles;
        out->tick_count = model->tickCount;
        out->running = (inst && inst->timer != NULL);
        ok = true;
    }, false);
    return ok;
}

void uid_brute_smarter_scene_about_reset(View* view) {
    if(!view) return;
    with_view_model(view, UidBruteSmarterSceneAboutModel* model, {
        model->frame = 0;
        model->particle_spawn_counter = 0;
        model->active_particles = 0;
        model->tickCount = 0;
        for(uint8_t i = 0; i < MAX_PARTICLES; i++) model->particles[i].life = 0;
    }, true);
}

bool uid_brute_smarter_scene_about_is_running(View* view) {
    if(!view) return false;
    bool running = false;
    with_view_model(view, UidBruteSmarterSceneAboutModel* model, {
        running = (model->instance && model->instance->timer != NULL);
    }, false);
    return running;
}
