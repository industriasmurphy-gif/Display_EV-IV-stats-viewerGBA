#include "config_store.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define MAX_CFG_LINES    128
#define MAX_CFG_LINE_LEN 300

/* Exclusive keys inside <root>murphiesync/config.txt */
#define KEY_GF_SAVE_DIR    "GF_SAVE_DIR="
#define KEY_GF_DUMP_DIR    "GF_DUMP_DIR="
#define KEY_GF_ROM_DIR     "GF_ROM_DIR="
#define KEY_GF_DIAG_DIR    "GF_DIAG_DIR="
#define KEY_GF_SCREEN_MODE "GF_SCREEN_MODE="
#define KEY_GF_COLORBLIND  "GF_COLORBLIND="
#define KEY_GF_LANG        "GF_LANG="

static char s_lines[MAX_CFG_LINES][MAX_CFG_LINE_LEN];

void cfg_normalize_dir(char *path, int max_len, const char *sd_root) {
    if (!path || max_len <= 2) return;
    sd_path_enforce_dir(path, (size_t)max_len, sd_root, "saves/");
}

void cfg_ensure_dir(const char *dir_path) {
    sd_ensure_dir(dir_path);
}

void cfg_init_defaults(FlasherConfig *cfg, const char *sd_root) {
    memset(cfg, 0, sizeof(*cfg));
    sd_path_build(cfg->rom_dir,    sizeof(cfg->rom_dir),    sd_root, "ROM/");
    sd_path_build(cfg->backup_dir, sizeof(cfg->backup_dir), sd_root, "ROM/backup/");
    sd_path_build(cfg->dump_dir,   sizeof(cfg->dump_dir),   sd_root, "volcados/");
    sd_path_build(cfg->save_dir,   sizeof(cfg->save_dir),   sd_root, "saves/");
    sd_path_build(cfg->diag_dir,   sizeof(cfg->diag_dir),   sd_root, "diag/");
    cfg->screen_mode = UI_SCREEN_DUAL;
    cfg->colorblind = false;
    cfg->lang = APP_LANG_ES;
}

static void build_config_paths(
    const char *sd_root,
    char *sync_dir, size_t sd_len,
    char *cfg_path, size_t cp_len,
    char *tmp_path, size_t tp_len
) {
    sd_path_build(sync_dir, sd_len, sd_root, "");
    sd_path_build(cfg_path, cp_len, sd_root, "config.txt");
    if (tmp_path && tp_len > 0) {
        sd_path_build(tmp_path, tp_len, sd_root, "gf_config.tmp");
    }
}

bool cfg_load_shared_config(FlasherConfig *cfg, const char *sd_root) {
    char sync_dir[CFG_PATH_MAX];
    char cfg_path[CFG_PATH_MAX + 32];
    build_config_paths(sd_root, sync_dir, sizeof(sync_dir), cfg_path, sizeof(cfg_path), NULL, 0);

    FILE *fp = fopen(cfg_path, "r");
    if (!fp) return false;

    char line[MAX_CFG_LINE_LEN];
    while (fgets(line, sizeof(line), fp) != NULL) {
        size_t l = strlen(line);
        while (l > 0 && (line[l - 1] == '\n' || line[l - 1] == '\r')) {
            line[--l] = '\0';
        }
        if (strncmp(line, KEY_GF_SAVE_DIR, strlen(KEY_GF_SAVE_DIR)) == 0) {
            const char *v = line + strlen(KEY_GF_SAVE_DIR);
            if (*v) {
                snprintf(cfg->save_dir, sizeof(cfg->save_dir), "%.*s", (int)(sizeof(cfg->save_dir) - 2), v);
                sd_path_enforce_dir(cfg->save_dir, sizeof(cfg->save_dir), sd_root, "saves/");
            }
        } else if (strncmp(line, KEY_GF_DUMP_DIR, strlen(KEY_GF_DUMP_DIR)) == 0) {
            const char *v = line + strlen(KEY_GF_DUMP_DIR);
            if (*v) {
                snprintf(cfg->dump_dir, sizeof(cfg->dump_dir), "%.*s", (int)(sizeof(cfg->dump_dir) - 2), v);
                sd_path_enforce_dir(cfg->dump_dir, sizeof(cfg->dump_dir), sd_root, "volcados/");
            }
        } else if (strncmp(line, KEY_GF_ROM_DIR, strlen(KEY_GF_ROM_DIR)) == 0) {
            const char *v = line + strlen(KEY_GF_ROM_DIR);
            if (*v) {
                snprintf(cfg->rom_dir, sizeof(cfg->rom_dir), "%.*s", (int)(sizeof(cfg->rom_dir) - 2), v);
                sd_path_enforce_dir(cfg->rom_dir, sizeof(cfg->rom_dir), sd_root, "ROM/");
            }
        } else if (strncmp(line, KEY_GF_DIAG_DIR, strlen(KEY_GF_DIAG_DIR)) == 0) {
            const char *v = line + strlen(KEY_GF_DIAG_DIR);
            if (*v) {
                snprintf(cfg->diag_dir, sizeof(cfg->diag_dir), "%.*s", (int)(sizeof(cfg->diag_dir) - 2), v);
                sd_path_enforce_dir(cfg->diag_dir, sizeof(cfg->diag_dir), sd_root, "diag/");
            }
        } else if (strncmp(line, KEY_GF_SCREEN_MODE, strlen(KEY_GF_SCREEN_MODE)) == 0) {
            int m = atoi(line + strlen(KEY_GF_SCREEN_MODE));
            if (m >= 0 && m <= 2) {
                cfg->screen_mode = (UiScreenMode)m;
            }
        } else if (strncmp(line, KEY_GF_COLORBLIND, strlen(KEY_GF_COLORBLIND)) == 0) {
            cfg->colorblind = (atoi(line + strlen(KEY_GF_COLORBLIND)) != 0);
        } else if (strncmp(line, KEY_GF_LANG, strlen(KEY_GF_LANG)) == 0) {
            const char *v = line + strlen(KEY_GF_LANG);
            if (strcmp(v, "EN") == 0 || strcmp(v, "en") == 0 || strcmp(v, "1") == 0) {
                cfg->lang = APP_LANG_EN;
            } else {
                cfg->lang = APP_LANG_ES;
            }
        }
    }
    fclose(fp);
    return true;
}

static void upsert_cfg_line(int *count, const char *key_eq, const char *val) {
    size_t klen = strlen(key_eq);
    for (int i = 0; i < *count; i++) {
        if (strncmp(s_lines[i], key_eq, klen) == 0) {
            snprintf(s_lines[i], MAX_CFG_LINE_LEN, "%s%s", key_eq, val);
            return;
        }
    }
    if (*count < MAX_CFG_LINES) {
        snprintf(s_lines[*count], MAX_CFG_LINE_LEN, "%s%s", key_eq, val);
        (*count)++;
    }
}

bool cfg_save_shared_config(const FlasherConfig *cfg, const char *sd_root) {
    char sync_dir[CFG_PATH_MAX];
    char cfg_path[CFG_PATH_MAX + 32];
    char tmp_path[CFG_PATH_MAX + 32];
    build_config_paths(sd_root, sync_dir, sizeof(sync_dir), cfg_path, sizeof(cfg_path), tmp_path, sizeof(tmp_path));

    sd_ensure_dir(sync_dir);

    int line_count = 0;
    FILE *in = fopen(cfg_path, "r");
    if (in) {
        char buf[MAX_CFG_LINE_LEN];
        while (line_count < MAX_CFG_LINES && fgets(buf, sizeof(buf), in) != NULL) {
            size_t l = strlen(buf);
            while (l > 0 && (buf[l - 1] == '\n' || buf[l - 1] == '\r')) {
                buf[--l] = '\0';
            }
            snprintf(s_lines[line_count], MAX_CFG_LINE_LEN, "%s", buf);
            line_count++;
        }
        fclose(in);
    }

    /* Enforce /murphiesync/ on all paths before writing */
    char save_dir[CFG_PATH_MAX], dump_dir[CFG_PATH_MAX], rom_dir[CFG_PATH_MAX], diag_dir[CFG_PATH_MAX];
    snprintf(save_dir, sizeof(save_dir), "%s", cfg->save_dir);
    snprintf(dump_dir, sizeof(dump_dir), "%s", cfg->dump_dir);
    snprintf(rom_dir,  sizeof(rom_dir),  "%s", cfg->rom_dir);
    snprintf(diag_dir, sizeof(diag_dir), "%s", cfg->diag_dir);
    sd_path_enforce_dir(save_dir, sizeof(save_dir), sd_root, "saves/");
    sd_path_enforce_dir(dump_dir, sizeof(dump_dir), sd_root, "volcados/");
    sd_path_enforce_dir(rom_dir,  sizeof(rom_dir),  sd_root, "ROM/");
    sd_path_enforce_dir(diag_dir, sizeof(diag_dir), sd_root, "diag/");

    char num_buf[16];
    upsert_cfg_line(&line_count, KEY_GF_SAVE_DIR, save_dir);
    upsert_cfg_line(&line_count, KEY_GF_DUMP_DIR, dump_dir);
    upsert_cfg_line(&line_count, KEY_GF_ROM_DIR,  rom_dir);
    upsert_cfg_line(&line_count, KEY_GF_DIAG_DIR, diag_dir);
    snprintf(num_buf, sizeof(num_buf), "%d", (int)cfg->screen_mode);
    upsert_cfg_line(&line_count, KEY_GF_SCREEN_MODE, num_buf);
    snprintf(num_buf, sizeof(num_buf), "%d", cfg->colorblind ? 1 : 0);
    upsert_cfg_line(&line_count, KEY_GF_COLORBLIND, num_buf);
    upsert_cfg_line(&line_count, KEY_GF_LANG, cfg->lang == APP_LANG_EN ? "EN" : "ES");

    FILE *out = fopen(tmp_path, "w");
    if (!out) {
        out = fopen(cfg_path, "w");
        if (!out) return false;
        for (int i = 0; i < line_count; i++) {
            fprintf(out, "%s\n", s_lines[i]);
        }
        fclose(out);
        return true;
    }

    bool write_ok = true;
    for (int i = 0; i < line_count; i++) {
        if (fprintf(out, "%s\n", s_lines[i]) < 0) {
            write_ok = false;
            break;
        }
    }
    if (fclose(out) != 0) write_ok = false;
    if (!write_ok) {
        remove(tmp_path);
        return false;
    }

    remove(cfg_path);
    if (rename(tmp_path, cfg_path) != 0) {
        FILE *src = fopen(tmp_path, "r");
        FILE *dst = fopen(cfg_path, "w");
        if (src && dst) {
            char buf[MAX_CFG_LINE_LEN];
            while (fgets(buf, sizeof(buf), src) != NULL) {
                fputs(buf, dst);
            }
        }
        if (src) fclose(src);
        if (dst) fclose(dst);
        remove(tmp_path);
    }
    return true;
}
