#include <nds.h>
#include <fat.h>
#include <dirent.h>
#include <sys/stat.h>
#include <ctype.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "gfx_ui.h"
#include "mg_assets.h"
#include "slot2_nor.h"

#define MAX_FILES      256
#define MAX_PATH_LEN   256
#define VISIBLE_ROWS   5
#define INFO_PAGES     4
#define SAVE_PRESETS   4
#define DUMP_PRESETS   4

typedef enum {
    TAB_FLASH = 0,  /* GRABAR .gba -> Slot-2 */
    TAB_DUMP  = 1,  /* VOLCAR Slot-2 -> SD   */
    TAB_SAVES = 2,  /* SAVES SRAM <-> SD     */
    TAB_ERASE = 3,  /* BORRAR sectores NOR   */
    TAB_INFO  = 4,  /* INFO config y guia    */
    TAB_COUNT = 5
} AppTab;

typedef struct {
    char name[128];
    uint32_t size;
    bool is_dir;
} FileEntry;

typedef enum {
    CONFIRM_NONE = 0,
    CONFIRM_FLASH_ROM,
    CONFIRM_ERASE_SAVE_NOR,
    CONFIRM_ERASE_FIRST_SECTOR,
    CONFIRM_RESTORE_SRAM
} ConfirmAction;

static Slot2CartInfo g_cart;
static bool g_fat_ok = false;
static char g_sd_root[8] = "sd:/";
static AppTab g_tab = TAB_FLASH;

static char g_cwd[MAX_PATH_LEN] = "sd:/";
static char g_save_dir[MAX_PATH_LEN] = "sd:/GBA_SAVES/";
static char g_dump_dir[MAX_PATH_LEN] = "sd:/GBA_DUMPS/";
static int g_save_preset_idx = 0;
static int g_dump_preset_idx = 0;

static FileEntry g_files[MAX_FILES];
static int g_file_count = 0;
static int g_sel = 0;
static int g_scroll = 0;

static int g_dump_sel = 0;
static int g_saves_sel = 0;
static int g_erase_sel = 0;
static int g_info_page = 0;  /* 0=Config, 1=Guia 1, 2=Guia 2, 3=Hardware */
static int g_cfg_sel = 0;    /* 0=Saves dir, 1=Dumps dir, 2=Usar carpeta GRABAR, 3=Abrir Guia */

static bool g_busy = false;
static int g_prog_pct = 0;
static char g_status_title[48] = "LISTO PARA OPERAR";
static char g_status_line1[64] = "Elige un archivo .gba de tu SD";
static char g_status_line2[64] = "Para cartuchos GBA sin pila / NOR";
static uint16_t g_status_col = COL_GREEN;

static ConfirmAction g_confirm = CONFIRM_NONE;
static char g_confirm_target[160] = "";

static const char *TAB_LABELS[TAB_COUNT] = {
    "GRABAR",
    "VOLCAR",
    "SAVES",
    "BORRAR",
    "INFO"
};

static const char *SAVE_PRESET_SUFFIX[SAVE_PRESETS] = {
    "GBA_SAVES/",
    "SAVES/",
    "POKE_SAVES/",
    ""
};

static const char *DUMP_PRESET_SUFFIX[DUMP_PRESETS] = {
    "GBA_DUMPS/",
    "GBA_BACKUPS/",
    "ROMS/",
    ""
};

static const char *DUMP_OPTIONS[4] = {
    "Copia 16 MB (Pokemon GBA)",
    "Copia 32 MB (ROM Grande)",
    "Copia 8 MB (Juego corto)",
    "Copia 256 KB (Uso avanzado)"
};
static const uint32_t DUMP_SIZES[4] = {
    16U * 1024U * 1024U,
    32U * 1024U * 1024U,
    8U * 1024U * 1024U,
    256U * 1024U
};

static const char *ERASE_OPTIONS[2] = {
    "Borrar Save NOR (Nueva partida)",
    "Borrar Sector 0 (Limpiar ROM)"
};

/* Return short display path without leading "sd:" for compact UI labels */
static const char *short_dir_label(const char *path) {
    if (strncmp(path, "sd:", 3) == 0) return path + 3;
    if (strncmp(path, "fat:", 4) == 0) return path + 4;
    return path;
}

static bool ends_with_ci(const char *str, const char *ext) {
    size_t sl = strlen(str);
    size_t el = strlen(ext);
    if (sl < el) return false;
    for (size_t i = 0; i < el; i++) {
        if (tolower((unsigned char)str[sl - el + i]) != tolower((unsigned char)ext[i])) {
            return false;
        }
    }
    return true;
}

static int cmp_entries(const void *a, const void *b) {
    const FileEntry *fa = (const FileEntry *)a;
    const FileEntry *fb = (const FileEntry *)b;
    if (fa->is_dir != fb->is_dir) {
        return fa->is_dir ? -1 : 1;
    }
    return strcasecmp(fa->name, fb->name);
}

static void format_size_badge(uint32_t sz, char *out, int out_len) {
    if (sz >= 1024U * 1024U) {
        snprintf(out, out_len, "%luMB", (unsigned long)(sz >> 20));
    } else if (sz >= 1024U) {
        snprintf(out, out_len, "%luKB", (unsigned long)(sz >> 10));
    } else {
        snprintf(out, out_len, "%luB", (unsigned long)sz);
    }
}

static void normalize_dir_slash(char *path, size_t max_len) {
    size_t len = strlen(path);
    if (len == 0) {
        snprintf(path, max_len, "%s", g_sd_root);
        return;
    }
    if (path[len - 1] != '/' && len + 1 < max_len) {
        path[len] = '/';
        path[len + 1] = '\0';
    }
}

static void ensure_dir_exists(const char *dir_path) {
    char tmp[MAX_PATH_LEN];
    snprintf(tmp, sizeof(tmp), "%.*s", (int)(sizeof(tmp) - 1), dir_path);
    size_t len = strlen(tmp);
    while (len > 1 && tmp[len - 1] == '/') {
        tmp[--len] = '\0';
    }
    if (len == 0 || strcmp(tmp, "sd:") == 0 || strcmp(tmp, "fat:") == 0) {
        return;
    }
    /* Create intermediate components if needed */
    for (char *p = tmp + 1; *p; p++) {
        if (*p == '/') {
            if (p > tmp && p[-1] == ':') continue;
            *p = '\0';
            mkdir(tmp, 0777);
            *p = '/';
        }
    }
    mkdir(tmp, 0777);
}

static void save_config_to_sd(void) {
    if (!g_fat_ok) return;
    char cfg_path[64];
    snprintf(cfg_path, sizeof(cfg_path), "%smurphy_flasher.cfg", g_sd_root);
    FILE *fp = fopen(cfg_path, "w");
    if (!fp) return;
    fprintf(fp, "save_dir=%s\n", g_save_dir);
    fprintf(fp, "dump_dir=%s\n", g_dump_dir);
    fclose(fp);
}

static void load_config_from_sd(void) {
    snprintf(g_save_dir, sizeof(g_save_dir), "%s%s", g_sd_root, SAVE_PRESET_SUFFIX[0]);
    snprintf(g_dump_dir, sizeof(g_dump_dir), "%s%s", g_sd_root, DUMP_PRESET_SUFFIX[0]);
    if (!g_fat_ok) return;

    char cfg_path[64];
    snprintf(cfg_path, sizeof(cfg_path), "%smurphy_flasher.cfg", g_sd_root);
    FILE *fp = fopen(cfg_path, "r");
    if (!fp) return;

    char line[MAX_PATH_LEN + 32];
    while (fgets(line, sizeof(line), fp) != NULL) {
        size_t l = strlen(line);
        while (l > 0 && (line[l - 1] == '\n' || line[l - 1] == '\r')) {
            line[--l] = '\0';
        }
        if (strncmp(line, "save_dir=", 9) == 0 && line[9] != '\0') {
            snprintf(g_save_dir, sizeof(g_save_dir), "%.*s", (int)(sizeof(g_save_dir) - 2), line + 9);
            normalize_dir_slash(g_save_dir, sizeof(g_save_dir));
        } else if (strncmp(line, "dump_dir=", 9) == 0 && line[9] != '\0') {
            snprintf(g_dump_dir, sizeof(g_dump_dir), "%.*s", (int)(sizeof(g_dump_dir) - 2), line + 9);
            normalize_dir_slash(g_dump_dir, sizeof(g_dump_dir));
        }
    }
    fclose(fp);
}

static void load_directory(const char *ext_filter) {
    g_file_count = 0;
    g_sel = 0;
    g_scroll = 0;
    if (!g_fat_ok) return;

    DIR *dir = opendir(g_cwd);
    if (!dir) {
        snprintf(g_cwd, sizeof(g_cwd), "%s", g_sd_root);
        dir = opendir(g_cwd);
        if (!dir) return;
    }

    if (strcmp(g_cwd, "/") != 0 && strcmp(g_cwd, "sd:/") != 0 && strcmp(g_cwd, "fat:/") != 0) {
        snprintf(g_files[g_file_count].name, sizeof(g_files[0].name), "..");
        g_files[g_file_count].size = 0;
        g_files[g_file_count].is_dir = true;
        g_file_count++;
    }

    struct dirent *ent;
    char full_path[MAX_PATH_LEN + 132];
    while ((ent = readdir(dir)) != NULL && g_file_count < MAX_FILES) {
        if (ent->d_name[0] == '.') continue;
        snprintf(full_path, sizeof(full_path), "%s%s", g_cwd, ent->d_name);
        struct stat st;
        if (stat(full_path, &st) != 0) continue;

        bool is_dir = S_ISDIR(st.st_mode);
        if (!is_dir && ext_filter != NULL && !ends_with_ci(ent->d_name, ext_filter)) {
            continue;
        }
        snprintf(g_files[g_file_count].name, sizeof(g_files[0].name), "%.*s",
                 (int)(sizeof(g_files[0].name) - 1), ent->d_name);
        g_files[g_file_count].size = is_dir ? 0U : (uint32_t)st.st_size;
        g_files[g_file_count].is_dir = is_dir;
        g_file_count++;
    }
    closedir(dir);

    int sort_start = (g_file_count > 0 && strcmp(g_files[0].name, "..") == 0) ? 1 : 0;
    if (g_file_count - sort_start > 1) {
        qsort(&g_files[sort_start], (size_t)(g_file_count - sort_start), sizeof(FileEntry), cmp_entries);
    }
}

static void go_parent_dir(const char *ext_filter) {
    size_t len = strlen(g_cwd);
    if (len <= 1) return;
    if (strcmp(g_cwd, "sd:/") == 0 || strcmp(g_cwd, "fat:/") == 0 || strcmp(g_cwd, "/") == 0) {
        return;
    }
    if (g_cwd[len - 1] == '/') {
        g_cwd[--len] = '\0';
    }
    char *slash = strrchr(g_cwd, '/');
    if (slash) {
        slash[1] = '\0';
    } else {
        snprintf(g_cwd, sizeof(g_cwd), "%s", g_sd_root);
    }
    load_directory(ext_filter);
}

static void enter_dir(const char *dirname, const char *ext_filter) {
    if (strcmp(dirname, "..") == 0) {
        go_parent_dir(ext_filter);
        return;
    }
    size_t cur = strlen(g_cwd);
    if (cur + strlen(dirname) + 2 < sizeof(g_cwd)) {
        strcat(g_cwd, dirname);
        strcat(g_cwd, "/");
        load_directory(ext_filter);
    }
}

static void draw_top_screen(void) {
    uint16_t *fb = ui_top_fb();
    ui_draw_bg_gradient(fb);

    /* Official Murphy Games header */
    ui_draw_sprite(fb, 6, 5, MG_APP_ICON_W, MG_APP_ICON_H, mg_app_icon);
    ui_draw_sprite(fb, 34, 2, MG_LOGO_BANNER_W, MG_LOGO_BANNER_H, mg_logo_banner);
    ui_draw_text_compact(fb, 36, 25, "GBA SLOT-2 FLASHER v1.2", COL_CYAN);

    /* Top-right status badge + Battery icon */
    ui_draw_badge(
        fb, 186, 6, 40, 13,
        g_cart.writable ? "NOR OK" : (g_cart.cart_present ? "RO ROM" : "SIN S2"),
        COL_PANEL_DARK,
        g_cart.writable ? COL_GREEN_BDR : COL_ORANGE_BDR,
        g_cart.writable ? COL_GREEN : COL_YELLOW
    );
    ui_draw_sprite(fb, 232, 7, MG_ICON_BAT_W, MG_ICON_BAT_H, mg_icon_bat);

    ui_fill_rect(fb, 4, 34, 248, 2, COL_CYAN_GLOW);

    /* Panel 1: Slot-2 Cartridge Hardware */
    ui_draw_panel(fb, 6, 40, 244, 64, COL_PANEL_BG, COL_BORDER);
    ui_fill_rect(fb, 12, 46, 5, 5, COL_CYAN_GLOW);
    ui_draw_text(fb, 21, 45, "CARTUCHO SLOT-2 (GBA)", COL_WHITE);

    char line[64];
    if (g_cart.writable) {
        ui_draw_text(fb, 12, 57, "Estado: DETECTADO (GRABABLE)", COL_GREEN);
    } else if (g_cart.cart_present) {
        ui_draw_text(fb, 12, 57, "Estado: SOLO LECTURA / ORIG.", COL_YELLOW);
    } else {
        ui_draw_text(fb, 12, 57, "Estado: SIN CARTUCHO EN S2", COL_RED);
    }

    snprintf(line, sizeof(line), "Chip: %s", g_cart.chip_name);
    ui_draw_text_clip(fb, 12, 69, line, 33, COL_CYAN);

    snprintf(
        line, sizeof(line),
        "ID:%04X:%04X | %luMB | Sec:%luK",
        g_cart.manf_id,
        g_cart.dev_id,
        (unsigned long)(g_cart.total_size >> 20),
        (unsigned long)(g_cart.sector_size >> 10)
    );
    ui_draw_text_clip(fb, 12, 81, line, 33, COL_WHITE);

    snprintf(line, sizeof(line), "ROM: %s [%s]", g_cart.rom_title, g_cart.rom_code);
    ui_draw_text_clip(fb, 12, 93, line, 33, COL_TEXT_SOFT);

    /* Panel 2: Operation details & live progress */
    ui_draw_panel(fb, 6, 108, 244, 62, COL_PANEL_BG, COL_BORDER);
    ui_draw_text_clip(fb, 12, 113, g_status_title, 33, COL_CYAN);
    ui_draw_text_clip(fb, 12, 125, g_status_line1, 33, COL_WHITE);
    ui_draw_text_clip(fb, 12, 137, g_status_line2, 33, g_status_col);

    if (g_busy || g_prog_pct > 0) {
        ui_draw_progress_bar(fb, 12, 151, 194, 13, g_prog_pct, g_prog_pct >= 100 ? COL_GREEN : COL_CYAN_GLOW);
        snprintf(line, sizeof(line), "%3d%%", g_prog_pct);
        ui_draw_text(fb, 211, 153, line, COL_WHITE);
    } else {
        snprintf(line, sizeof(line), "SD:%s | Saves:%.*s",
                 g_fat_ok ? "OK" : "ERR",
                 16, short_dir_label(g_save_dir));
        ui_draw_text_clip(fb, 12, 153, line, 33, COL_TEXT_SOFT);
    }

    /* Footer controls legend (no L/R required!) */
    ui_fill_rect(fb, 4, 173, 248, 1, COL_BORDER_DIM);
    ui_draw_text_compact(fb, 6, 179, "<> Mod/Tactil", COL_TEXT_SOFT);

    ui_draw_sprite(fb, 92, 177, MG_BTN_A_W, MG_BTN_A_H, mg_btn_a);
    ui_draw_text_compact(fb, 106, 179, "Ok", COL_WHITE);

    ui_draw_sprite(fb, 124, 177, MG_BTN_B_W, MG_BTN_B_H, mg_btn_b);
    ui_draw_text_compact(fb, 138, 179, "Atras", COL_WHITE);

    ui_draw_sprite(fb, 174, 177, MG_BTN_X_W, MG_BTN_X_H, mg_btn_x);
    ui_draw_text_compact(fb, 188, 179, "Detec", COL_WHITE);

    ui_draw_sprite(fb, 224, 177, MG_BTN_Y_W, MG_BTN_Y_H, mg_btn_y);
    ui_draw_text_compact(fb, 238, 179, "SD", COL_WHITE);
}

static void draw_bottom_screen(void) {
    uint16_t *fb = ui_sub_fb();
    ui_draw_bg_gradient(fb);

    /* Top Tab Bar: [<] + 5 tabs + [>] (touchable & D-pad friendly, zero L/R needed) */
    ui_draw_badge(fb, 4, 17, 15, 16, "<", COL_PANEL_DARK, COL_BORDER, COL_CYAN);
    ui_draw_badge(fb, 237, 17, 15, 16, ">", COL_PANEL_DARK, COL_BORDER, COL_CYAN);

    for (int i = 0; i < TAB_COUNT; i++) {
        int tx = 22 + i * 43;
        int ty = 6;
        int tw = 40;
        int th = 38;
        bool active = (g_tab == (AppTab)i);

        ui_fill_vgrad(fb, tx + 1, ty + 1, tw - 2, th - 2,
                      active ? COL_TAB_ACT_T : COL_TAB_IDLE_T,
                      active ? COL_TAB_ACT_B : COL_TAB_IDLE_B);
        ui_draw_rect(fb, tx, ty, tw, th, active ? COL_CYAN_GLOW : COL_BORDER_DIM);
        if (active) {
            ui_draw_rect(fb, tx + 1, ty + 1, tw - 2, th - 2, COL_CYAN_GLOW);
        }

        /* Distinct crisp Murphy Games icon per tab */
        if (i == TAB_FLASH) {
            ui_draw_sprite(fb, tx + (tw - MG_ICON_SD_W) / 2, ty + 5, MG_ICON_SD_W, MG_ICON_SD_H, mg_icon_sd);
        } else if (i == TAB_DUMP) {
            ui_draw_sprite(fb, tx + (tw - MG_ICON_DUMP_W) / 2, ty + 4, MG_ICON_DUMP_W, MG_ICON_DUMP_H, mg_icon_dump);
        } else if (i == TAB_SAVES) {
            ui_draw_sprite(fb, tx + (tw - MG_ICON_CART_W) / 2, ty + 5, MG_ICON_CART_W, MG_ICON_CART_H, mg_icon_cart);
        } else if (i == TAB_ERASE) {
            ui_draw_sprite(fb, tx + (tw - MG_ICON_WARN_W) / 2, ty + 5, MG_ICON_WARN_W, MG_ICON_WARN_H, mg_icon_warn);
        } else {
            ui_draw_sprite(fb, tx + (tw - MG_ICON_GEAR_W) / 2, ty + 4, MG_ICON_GEAR_W, MG_ICON_GEAR_H, mg_icon_gear);
        }

        int lbl_w = (int)strlen(TAB_LABELS[i]) * 6;
        ui_draw_text_compact(fb, tx + (tw - lbl_w) / 2, ty + 27, TAB_LABELS[i],
                             active ? COL_WHITE : COL_TEXT_SOFT);
    }

    /* Main Content Panel */
    ui_draw_panel(fb, 6, 48, 244, 110, COL_PANEL_DARK, COL_BORDER);
    ui_fill_rect(fb, 7, 49, 242, 16, COL_HEADER_BAR);

    char hdr[64];
    int total_items = 0;
    int cur_sel = 0;

    if (g_tab == TAB_FLASH) {
        snprintf(hdr, sizeof(hdr), "GRABAR .GBA (%d) | %.*s",
                 g_file_count, 15, short_dir_label(g_cwd));
        ui_draw_text_clip(fb, 11, 53, hdr, 33, COL_WHITE);
        total_items = g_file_count;
        cur_sel = g_sel;

        if (!g_fat_ok) {
            ui_draw_text(fb, 16, 86, "ERROR: No se monto la SD (DLDI)", COL_RED);
        } else if (g_file_count == 0) {
            ui_draw_text(fb, 16, 84, "No hay archivos .gba aqui.", COL_YELLOW);
            ui_draw_text_compact(fb, 16, 100, "Copia tus ROMs .gba a la microSD", COL_TEXT_SOFT);
            ui_draw_text_compact(fb, 16, 112, "y presiona [Y] para actualizar.", COL_TEXT_SOFT);
        } else {
            for (int r = 0; r < VISIBLE_ROWS; r++) {
                int idx = g_scroll + r;
                if (idx >= g_file_count) break;
                int ry = 68 + r * 17;
                bool sel = (idx == g_sel);
                if (sel) {
                    ui_fill_vgrad(fb, 9, ry, 238, 16, COL_ROW_SEL_T, COL_ROW_SEL_B);
                    ui_draw_rect(fb, 9, ry, 238, 16, COL_CYAN_GLOW);
                }
                if (g_files[idx].is_dir) {
                    ui_draw_sprite(fb, 11, ry, MG_ICON_DIR_W, MG_ICON_DIR_H, mg_icon_dir);
                } else {
                    ui_draw_sprite(fb, 11, ry, MG_ICON_PAD_W, MG_ICON_PAD_H, mg_icon_pad);
                }
                ui_draw_text_clip(fb, 30, ry + 4, g_files[idx].name, 24, sel ? COL_WHITE : COL_TEXT_SOFT);

                char badge[12];
                if (g_files[idx].is_dir) {
                    snprintf(badge, sizeof(badge), "DIR");
                } else {
                    format_size_badge(g_files[idx].size, badge, sizeof(badge));
                }
                ui_draw_badge(
                    fb, 203, ry + 2, 41, 12, badge,
                    COL_PANEL_DARK,
                    g_files[idx].is_dir ? COL_ORANGE_BDR : COL_GREEN_BDR,
                    g_files[idx].is_dir ? COL_YELLOW : COL_GREEN
                );
            }
        }
    } else if (g_tab == TAB_DUMP) {
        snprintf(hdr, sizeof(hdr), "VOLCAR ROM -> %.*s", 19, short_dir_label(g_dump_dir));
        ui_draw_text_clip(fb, 11, 53, hdr, 33, COL_WHITE);
        total_items = 4;
        cur_sel = g_dump_sel;
        for (int r = 0; r < 4; r++) {
            int ry = 67 + r * 18;
            bool sel = (r == g_dump_sel);
            if (sel) {
                ui_fill_vgrad(fb, 9, ry, 238, 17, COL_ROW_SEL_T, COL_ROW_SEL_B);
                ui_draw_rect(fb, 9, ry, 238, 17, COL_CYAN_GLOW);
            }
            ui_draw_sprite(fb, 11, ry, MG_ICON_CART_W, MG_ICON_CART_H, mg_icon_cart);
            ui_draw_text_clip(fb, 30, ry + 4, DUMP_OPTIONS[r], 30, sel ? COL_WHITE : COL_TEXT_SOFT);
        }
        ui_draw_text_compact(fb, 11, 143, "Saca copia .gba del cartucho a tu SD.", COL_YELLOW);
    } else if (g_tab == TAB_SAVES) {
        snprintf(hdr, sizeof(hdr), "SAVES SRAM -> %.*s", 19, short_dir_label(g_save_dir));
        ui_draw_text_clip(fb, 11, 53, hdr, 33, COL_WHITE);
        const char *opts[2] = {
            "Respaldar SRAM -> MicroSD (.sav)",
            "Restaurar .sav -> Cartucho Slot-2"
        };
        total_items = 2;
        cur_sel = g_saves_sel;
        for (int r = 0; r < 2; r++) {
            int ry = 70 + r * 24;
            bool sel = (r == g_saves_sel);
            if (sel) {
                ui_fill_vgrad(fb, 9, ry, 238, 20, COL_ROW_SEL_T, COL_ROW_SEL_B);
                ui_draw_rect(fb, 9, ry, 238, 20, COL_CYAN_GLOW);
            }
            if (r == 0) {
                ui_draw_sprite(fb, 11, ry + 2, MG_ICON_CART_W, MG_ICON_CART_H, mg_icon_cart);
            } else {
                ui_draw_sprite(fb, 11, ry + 2, MG_ICON_SD_W, MG_ICON_SD_H, mg_icon_sd);
            }
            ui_draw_text_clip(fb, 30, ry + 6, opts[r], 30, sel ? COL_WHITE : COL_TEXT_SOFT);
        }
        ui_draw_text_compact(fb, 12, 122, "Solo cartuchos CON PILA / SRAM.", COL_YELLOW);
        ui_draw_text_compact(fb, 12, 134, "Sin pila? Usa VOLCAR 16MB (va en ROM).", COL_TEXT_SOFT);
        ui_draw_text_compact(fb, 12, 145, "Cambia carpeta destino en INFO.", COL_CYAN);
    } else if (g_tab == TAB_ERASE) {
        ui_draw_text(fb, 11, 53, "BORRAR MEMORIA DEL CARTUCHO", COL_WHITE);
        total_items = 2;
        cur_sel = g_erase_sel;
        for (int r = 0; r < 2; r++) {
            int ry = 70 + r * 24;
            bool sel = (r == g_erase_sel);
            if (sel) {
                ui_fill_vgrad(fb, 9, ry, 238, 20, COL_ROW_SEL_T, COL_ROW_SEL_B);
                ui_draw_rect(fb, 9, ry, 238, 20, COL_CYAN_GLOW);
            }
            ui_draw_sprite(fb, 11, ry + 2, MG_ICON_WARN_W, MG_ICON_WARN_H, mg_icon_warn);
            ui_draw_text_clip(fb, 30, ry + 6, ERASE_OPTIONS[r], 30, sel ? COL_WHITE : COL_TEXT_SOFT);
        }
        if (g_erase_sel == 0) {
            ui_draw_text_compact(fb, 12, 122, "Reinicia solo tu partida sin pila", COL_YELLOW);
            ui_draw_text_compact(fb, 12, 134, "sin tener que regrabar los 16 MB.", COL_TEXT_SOFT);
            ui_draw_text_compact(fb, 12, 146, "Limpia bloques 0xFA0000-0xFDFFFF.", COL_CYAN);
        } else {
            ui_draw_text_compact(fb, 12, 122, "Borra el arranque del cartucho (0x00)", COL_YELLOW);
            ui_draw_text_compact(fb, 12, 134, "para destrabar o vaciar un cartucho", COL_TEXT_SOFT);
            ui_draw_text_compact(fb, 12, 146, "antes de grabar una ROM nueva.", COL_TEXT_SOFT);
        }
    } else {
        /* INFO TAB: 4 interactive pages (Config + Plain-Spanish Guides + Hardware) */
        const char *page_titles[INFO_PAGES] = {
            "CONFIGURACION (1/4)",
            "GUIA: GRABAR/VOLCAR (2/4)",
            "GUIA: SAVES/BORRAR (3/4)",
            "DIAGNOSTICO CHIP (4/4)"
        };
        ui_draw_text_clip(fb, 11, 53, page_titles[g_info_page], 25, COL_WHITE);
        /* Touchable page-turn arrows inside INFO header bar */
        ui_draw_badge(fb, 198, 50, 22, 14, "<", COL_PANEL_DARK, COL_CYAN_GLOW, COL_CYAN);
        ui_draw_badge(fb, 223, 50, 22, 14, ">", COL_PANEL_DARK, COL_CYAN_GLOW, COL_CYAN);

        total_items = INFO_PAGES;
        cur_sel = g_info_page;

        if (g_info_page == 0) {
            /* Page 1: Configurable Save & Dump Folders */
            char r0[48], r1[48];
            snprintf(r0, sizeof(r0), "Saves: %.*s", 22, short_dir_label(g_save_dir));
            snprintf(r1, sizeof(r1), "Volcados: %.*s", 19, short_dir_label(g_dump_dir));
            const char *cfg_rows[4] = {
                r0,
                r1,
                "Usar carpeta actual de GRABAR",
                "Ver Guia rapida de modulos ->"
            };
            for (int r = 0; r < 4; r++) {
                int ry = 67 + r * 18;
                bool sel = (r == g_cfg_sel);
                if (sel) {
                    ui_fill_vgrad(fb, 9, ry, 238, 17, COL_ROW_SEL_T, COL_ROW_SEL_B);
                    ui_draw_rect(fb, 9, ry, 238, 17, COL_CYAN_GLOW);
                }
                if (r < 3) {
                    ui_draw_sprite(fb, 11, ry, MG_ICON_DIR_W, MG_ICON_DIR_H, mg_icon_dir);
                } else {
                    ui_draw_sprite(fb, 12, ry + 1, MG_ICON_OK_W, MG_ICON_OK_H, mg_icon_ok);
                }
                ui_draw_text_clip(fb, 30, ry + 4, cfg_rows[r], 30, sel ? COL_WHITE : COL_TEXT_SOFT);
            }
            ui_draw_text_compact(fb, 11, 143, "Toca o pulsa [A] para cambiar ruta.", COL_CYAN);
        } else if (g_info_page == 1) {
            /* Page 2: Plain-Spanish Guide for GRABAR & VOLCAR */
            ui_draw_text_compact(fb, 12, 69, "1. GRABAR (Tu herramienta principal):", COL_GREEN);
            ui_draw_text_compact(fb, 12, 81, "Copia un archivo .gba de tu microSD", COL_WHITE);
            ui_draw_text_compact(fb, 12, 92, "hacia tu cartucho GBA pirata.", COL_WHITE);

            ui_draw_text_compact(fb, 12, 108, "2. VOLCAR (Copia de seguridad):", COL_YELLOW);
            ui_draw_text_compact(fb, 12, 120, "Extrae el juego (.gba) del cartucho", COL_WHITE);
            ui_draw_text_compact(fb, 12, 131, "a tu microSD para hacer respaldo.", COL_WHITE);
            ui_draw_text_compact(fb, 12, 145, "Toca [>] o pulsa [A] -> Pagina 3/4", COL_CYAN);
        } else if (g_info_page == 2) {
            /* Page 3: Plain-Spanish Guide for SAVES & BORRAR */
            ui_draw_text_compact(fb, 12, 69, "3. SAVES (Solo cartuchos CON PILA):", COL_CYAN);
            ui_draw_text_compact(fb, 12, 81, "Copia/restaura .sav en SRAM 64KB.", COL_WHITE);
            ui_draw_text_compact(fb, 12, 92, "Sin pila? Usa VOLCAR 16MB en su lugar.", COL_TEXT_SOFT);

            ui_draw_text_compact(fb, 12, 107, "4. BORRAR (Limpieza segura):", COL_YELLOW);
            ui_draw_text_compact(fb, 12, 119, "Save NOR: Borra solo tu partida.", COL_WHITE);
            ui_draw_text_compact(fb, 12, 130, "Sector 0: Destraba un cartucho.", COL_WHITE);
            ui_draw_text_compact(fb, 12, 145, "Toca [>] o pulsa [A] -> Hardware 4/4", COL_CYAN);
        } else {
            /* Page 4: Slot-2 Hardware Diagnostics */
            char l1[48], l2[48], l3[48], l4[48];
            const char *proto =
                g_cart.kind == S2_FLASH_AMD_555     ? "AMD 0x555/2AA" :
                g_cart.kind == S2_FLASH_AMD_AAA     ? "AMD 0xAAA/555" :
                g_cart.kind == S2_FLASH_AMD_AAA_554 ? "AMD 0xAAA/554" :
                g_cart.kind == S2_FLASH_INTEL       ? "Intel 28F" :
                g_cart.kind == S2_FLASH_AMD_5555    ? "SST 0x5555" : "Ninguno";
            snprintf(l1, sizeof(l1), "Proto: %s | CFI:%s", proto, g_cart.cfi_valid ? "SI" : "NO");
            snprintf(l2, sizeof(l2), "JEDEC: %04X:%04X Ext:%04X/%04X",
                     g_cart.manf_id, g_cart.dev_id, g_cart.ext_id1, g_cart.ext_id2);
            snprintf(l3, sizeof(l3), "Tam:%luMB Sec:%luKB Buf:%luW",
                     (unsigned long)(g_cart.total_size >> 20),
                     (unsigned long)(g_cart.sector_size >> 10),
                     (unsigned long)g_cart.write_buf_words);
            snprintf(l4, sizeof(l4), "EXM:%04X Bus:%s W:%04X/%04X",
                     g_cart.exmem_val,
                     g_cart.bus_open_ok ? "OK" : "NO",
                     g_cart.raw_word0,
                     g_cart.raw_word1);
            ui_draw_text_compact(fb, 12, 70, l1, COL_CYAN);
            ui_draw_text_compact(fb, 12, 83, l2, COL_WHITE);
            ui_draw_text_compact(fb, 12, 96, l3, COL_GREEN);
            ui_draw_text_compact(fb, 12, 110, l4, COL_YELLOW);
            ui_draw_text_compact(fb, 12, 126, "Murphy Games - GBA Flasher v1.2", COL_TEXT_SOFT);
            ui_draw_text_compact(fb, 12, 142, "Pulsa [X] para redetectar Slot-2", COL_CYAN);
        }
    }

    /* Bottom Action Buttons */
    const char *a_lbl =
        g_tab == TAB_FLASH ? "GRABAR" :
        g_tab == TAB_DUMP  ? "VOLCAR" :
        g_tab == TAB_SAVES ? "EJEC."  :
        g_tab == TAB_ERASE ? "BORRAR" :
        (g_info_page == 0 ? "CAMBIAR" : "SIG.PAG");

    ui_draw_panel(fb, 6, 164, 72, 22, COL_PANEL_DARK, COL_ORANGE_BDR);
    ui_draw_sprite(fb, 11, 169, MG_BTN_A_W, MG_BTN_A_H, mg_btn_a);
    ui_draw_text_compact(fb, 26, 171, a_lbl, COL_WHITE);

    ui_draw_panel(fb, 82, 164, 68, 22, COL_PANEL_DARK, COL_GREEN_BDR);
    ui_draw_sprite(fb, 87, 169, MG_BTN_X_W, MG_BTN_X_H, mg_btn_x);
    ui_draw_text_compact(fb, 102, 171, "DETEC", COL_WHITE);

    ui_draw_panel(fb, 154, 164, 48, 22, COL_PANEL_DARK, COL_PURPLE_BDR);
    ui_draw_sprite(fb, 158, 169, MG_BTN_Y_W, MG_BTN_Y_H, mg_btn_y);
    ui_draw_text_compact(fb, 172, 171, "SD", COL_WHITE);

    /* Right-side page indicator (no L/R label!) */
    char pg[16];
    if (total_items > 0) {
        snprintf(pg, sizeof(pg), "%d/%d", cur_sel + 1, total_items);
    } else {
        snprintf(pg, sizeof(pg), "0/0");
    }
    ui_draw_badge(fb, 206, 164, 44, 10, "< / >", COL_PANEL_DARK, COL_BORDER_DIM, COL_TEXT_SOFT);
    ui_draw_text_compact(fb, 212, 177, pg, COL_CYAN);

    /* Confirmation Dialog Overlay */
    if (g_confirm != CONFIRM_NONE) {
        ui_draw_panel(fb, 16, 56, 224, 96, COL_PANEL_BG, COL_CYAN_GLOW);
        ui_draw_rect(fb, 17, 57, 222, 94, COL_CYAN_GLOW);
        ui_draw_sprite(fb, 24, 63, MG_ICON_WARN_W, MG_ICON_WARN_H, mg_icon_warn);
        ui_draw_text(fb, 44, 67, "CONFIRMAR OPERACION", COL_YELLOW);
        ui_draw_text_clip(fb, 24, 84, g_confirm_target, 30, COL_WHITE);
        ui_draw_text_compact(fb, 24, 98, "No apagues la DS durante el proceso.", COL_TEXT_SOFT);

        ui_draw_panel(fb, 26, 118, 96, 24, COL_PANEL_DARK, COL_GREEN_BDR);
        ui_draw_sprite(fb, 32, 124, MG_BTN_A_W, MG_BTN_A_H, mg_btn_a);
        ui_draw_text_compact(fb, 48, 126, "CONFIRMAR", COL_GREEN);

        ui_draw_panel(fb, 134, 118, 96, 24, COL_PANEL_DARK, COL_ORANGE_BDR);
        ui_draw_sprite(fb, 140, 124, MG_BTN_B_W, MG_BTN_B_H, mg_btn_b);
        ui_draw_text_compact(fb, 156, 126, "CANCELAR", COL_RED);
    }
}

static void on_progress(int percent, const char *phase, uint32_t done_bytes, uint32_t total_bytes) {
    g_prog_pct = percent;
    snprintf(g_status_title, sizeof(g_status_title), "%.*s", (int)(sizeof(g_status_title) - 1), phase);
    snprintf(g_status_line2, sizeof(g_status_line2), "%lu KB / %lu KB",
             (unsigned long)(done_bytes >> 10), (unsigned long)(total_bytes >> 10));
    g_status_col = (percent >= 100) ? COL_GREEN : COL_YELLOW;
    draw_top_screen();
    ui_present_top();
}

static void execute_confirmed_action(void) {
    ConfirmAction act = g_confirm;
    g_confirm = CONFIRM_NONE;
    g_busy = true;
    g_prog_pct = 0;

    char err[64] = "";
    bool ok = false;

    if (act == CONFIRM_FLASH_ROM && g_sel >= 0 && g_sel < g_file_count && !g_files[g_sel].is_dir) {
        char full[MAX_PATH_LEN + 132];
        snprintf(full, sizeof(full), "%s%s", g_cwd, g_files[g_sel].name);
        snprintf(g_status_line1, sizeof(g_status_line1), "%.*s",
                 (int)(sizeof(g_status_line1) - 1), g_files[g_sel].name);
        draw_bottom_screen();
        draw_top_screen();
        ui_present_both();

        ok = slot2_flash_gba_file(&g_cart, full, g_files[g_sel].size, on_progress, err, sizeof(err));
        if (ok) {
            slot2_probe_cart(&g_cart);
            snprintf(g_status_title, sizeof(g_status_title), "EXITO! ROM GRABADA AL 100%%");
            snprintf(g_status_line2, sizeof(g_status_line2), "Verificada OK. Ya puedes jugar!");
            g_status_col = COL_GREEN;
        }
    } else if (act == CONFIRM_ERASE_SAVE_NOR) {
        snprintf(g_status_line1, sizeof(g_status_line1), "Save + Backup (0xFA0000-0xFDFFFF)");
        ok = slot2_erase_batteryless_save(&g_cart, on_progress, err, sizeof(err));
        if (ok) {
            snprintf(g_status_title, sizeof(g_status_title), "SAVE NOR BORRADO CON EXITO");
            snprintf(g_status_line2, sizeof(g_status_line2), "Partida reiniciada a cero.");
            g_status_col = COL_GREEN;
        }
    } else if (act == CONFIRM_ERASE_FIRST_SECTOR) {
        snprintf(g_status_line1, sizeof(g_status_line1), "Sector 0 (Arranque 0x08000000)");
        on_progress(25, "BORRANDO SECTOR 0...", 0, g_cart.sector_size);
        ok = slot2_erase_sector(&g_cart, 0);
        if (ok) {
            on_progress(100, "SECTOR 0 BORRADO OK!", g_cart.sector_size, g_cart.sector_size);
            slot2_probe_cart(&g_cart);
            snprintf(g_status_title, sizeof(g_status_title), "SECTOR 0 BORRADO");
            snprintf(g_status_line2, sizeof(g_status_line2), "Cartucho listo para nueva ROM.");
            g_status_col = COL_GREEN;
        } else {
            snprintf(err, sizeof(err), "Error borrando Sector 0.");
        }
    } else if (act == CONFIRM_RESTORE_SRAM) {
        char path[MAX_PATH_LEN + 32];
        snprintf(path, sizeof(path), "%s%s.sav", g_save_dir, g_cart.rom_code);
        snprintf(g_status_line1, sizeof(g_status_line1), "%.*s",
                 (int)(sizeof(g_status_line1) - 1), short_dir_label(path));
        ok = slot2_restore_sram(path, on_progress, err, sizeof(err));
        if (ok) {
            snprintf(g_status_title, sizeof(g_status_title), "SRAM RESTAURADA AL 100%%");
            snprintf(g_status_line2, sizeof(g_status_line2), "Copiados 64 KB al Slot-2.");
            g_status_col = COL_GREEN;
        }
    }

    if (!ok) {
        snprintf(g_status_title, sizeof(g_status_title), "ERROR EN OPERACION");
        snprintf(g_status_line2, sizeof(g_status_line2), "%.*s",
                 (int)(sizeof(g_status_line2) - 1), err[0] ? err : "Fallo desconocido.");
        g_status_col = COL_RED;
        g_prog_pct = 0;
    }

    g_busy = false;
}

static void sync_selection_status(void) {
    g_prog_pct = 0;
    if (g_tab == TAB_FLASH && g_sel >= 0 && g_sel < g_file_count) {
        snprintf(g_status_title, sizeof(g_status_title),
                 g_files[g_sel].is_dir ? "CARPETA SELECCIONADA" : "GRABAR ROM EN CARTUCHO");
        snprintf(g_status_line1, sizeof(g_status_line1), "%.*s",
                 (int)(sizeof(g_status_line1) - 1), g_files[g_sel].name);
        if (g_files[g_sel].is_dir) {
            snprintf(g_status_line2, sizeof(g_status_line2), "Pulsa [A] o toca para abrir");
        } else {
            snprintf(g_status_line2, sizeof(g_status_line2), "Tamano: %lu KB | [A] Grabar",
                     (unsigned long)(g_files[g_sel].size >> 10));
        }
        g_status_col = COL_TEXT_SOFT;
    } else if (g_tab == TAB_FLASH) {
        snprintf(g_status_title, sizeof(g_status_title), "MODO GRABADOR DE CARTUCHOS");
        snprintf(g_status_line1, sizeof(g_status_line1), "Copia tus .gba al cartucho pirata");
        snprintf(g_status_line2, sizeof(g_status_line2), "Pulsa [Y] para refrescar microSD");
        g_status_col = COL_TEXT_SOFT;
    } else if (g_tab == TAB_DUMP) {
        snprintf(g_status_title, sizeof(g_status_title), "VOLCAR (COPIA DE SEGURIDAD)");
        snprintf(g_status_line1, sizeof(g_status_line1), "%s", DUMP_OPTIONS[g_dump_sel]);
        snprintf(g_status_line2, sizeof(g_status_line2), "Destino: %.*s",
                 22, short_dir_label(g_dump_dir));
        g_status_col = COL_TEXT_SOFT;
    } else if (g_tab == TAB_SAVES) {
        snprintf(g_status_title, sizeof(g_status_title), "SAVES SRAM (CARTUCHOS CON PILA)");
        snprintf(g_status_line1, sizeof(g_status_line1), "Ruta: %.*s%s.sav",
                 18, short_dir_label(g_save_dir), g_cart.rom_code);
        snprintf(g_status_line2, sizeof(g_status_line2), "Configurable desde pestana INFO");
        g_status_col = COL_TEXT_SOFT;
    } else if (g_tab == TAB_ERASE) {
        snprintf(g_status_title, sizeof(g_status_title), "BORRADO SEGURO NOR FLASH");
        snprintf(g_status_line1, sizeof(g_status_line1), "%s", ERASE_OPTIONS[g_erase_sel]);
        snprintf(g_status_line2, sizeof(g_status_line2), "Siempre pide confirmacion antes");
        g_status_col = COL_YELLOW;
    } else {
        if (g_info_page == 0) {
            snprintf(g_status_title, sizeof(g_status_title), "CONFIGURAR CARPETAS EN MICROSD");
            snprintf(g_status_line1, sizeof(g_status_line1), "Saves: %.*s", 24, short_dir_label(g_save_dir));
            snprintf(g_status_line2, sizeof(g_status_line2), "Se guarda en murphy_flasher.cfg");
            g_status_col = COL_GREEN;
        } else if (g_info_page == 1 || g_info_page == 2) {
            snprintf(g_status_title, sizeof(g_status_title), "GUIA RAPIDA DE MODULOS");
            snprintf(g_status_line1, sizeof(g_status_line1), "Explicacion breve de cada pestana");
            snprintf(g_status_line2, sizeof(g_status_line2), "Toca [<] / [>] o [A] para pasar");
            g_status_col = COL_CYAN;
        } else {
            snprintf(g_status_title, sizeof(g_status_title), "MURPHY GAMES GBA FLASHER v1.2");
            snprintf(g_status_line1, sizeof(g_status_line1), "DS Lite + R4 + Cartucho Slot-2");
            snprintf(g_status_line2, sizeof(g_status_line2), "Spansion 227E / M29EW / 28F");
            g_status_col = COL_CYAN;
        }
    }
}

static void trigger_primary_action(void) {
    if (g_tab == TAB_FLASH) {
        if (g_file_count <= 0 || g_sel < 0 || g_sel >= g_file_count) return;
        if (g_files[g_sel].is_dir) {
            enter_dir(g_files[g_sel].name, ".gba");
            sync_selection_status();
            return;
        }
        if (!g_cart.writable) {
            snprintf(g_status_title, sizeof(g_status_title), "CARTUCHO NO GRABABLE");
            snprintf(g_status_line1, sizeof(g_status_line1), "Inserta cartucho NOR en Slot-2");
            snprintf(g_status_line2, sizeof(g_status_line2), "Pulsa [X] para redetectar.");
            g_status_col = COL_RED;
            return;
        }
        snprintf(g_confirm_target, sizeof(g_confirm_target), "Grabar: %.*s", 120, g_files[g_sel].name);
        g_confirm = CONFIRM_FLASH_ROM;
    } else if (g_tab == TAB_DUMP) {
        if (!g_fat_ok || !g_cart.cart_present) {
            snprintf(g_status_title, sizeof(g_status_title), "NO SE PUEDE VOLCAR");
            snprintf(g_status_line2, sizeof(g_status_line2), "Verifica SD y cartucho Slot-2.");
            g_status_col = COL_RED;
            return;
        }
        ensure_dir_exists(g_dump_dir);
        char out_path[MAX_PATH_LEN + 40];
        uint32_t sz = DUMP_SIZES[g_dump_sel];
        if (g_dump_sel == 3) {
            snprintf(out_path, sizeof(out_path), "%sDUMP_256K.gba", g_dump_dir);
        } else {
            snprintf(out_path, sizeof(out_path), "%s%s_%luMB.gba",
                     g_dump_dir, g_cart.rom_code, (unsigned long)(sz >> 20));
        }
        g_busy = true;
        g_prog_pct = 0;
        snprintf(g_status_line1, sizeof(g_status_line1), "%.*s",
                 (int)(sizeof(g_status_line1) - 1), short_dir_label(out_path));
        char err[64] = "";
        bool ok = slot2_dump_rom_to_file(out_path, sz, on_progress, err, sizeof(err));
        g_busy = false;
        if (ok) {
            snprintf(g_status_title, sizeof(g_status_title), "COPIA GUARDADA EN MICROSD!");
            snprintf(g_status_line2, sizeof(g_status_line2), "Ruta: %.*s", 24, short_dir_label(g_dump_dir));
            g_status_col = COL_GREEN;
        } else {
            snprintf(g_status_title, sizeof(g_status_title), "ERROR AL VOLCAR");
            snprintf(g_status_line2, sizeof(g_status_line2), "%.*s", (int)(sizeof(g_status_line2) - 1), err);
            g_status_col = COL_RED;
        }
    } else if (g_tab == TAB_SAVES) {
        if (!g_fat_ok || !g_cart.cart_present) return;
        ensure_dir_exists(g_save_dir);
        if (g_saves_sel == 0) {
            char out_path[MAX_PATH_LEN + 32];
            snprintf(out_path, sizeof(out_path), "%s%s.sav", g_save_dir, g_cart.rom_code);
            g_busy = true;
            g_prog_pct = 0;
            snprintf(g_status_line1, sizeof(g_status_line1), "%.*s",
                     (int)(sizeof(g_status_line1) - 1), short_dir_label(out_path));
            char err[64] = "";
            bool ok = slot2_backup_sram(out_path, on_progress, err, sizeof(err));
            g_busy = false;
            if (ok) {
                snprintf(g_status_title, sizeof(g_status_title), "SRAM RESPALDADA (64 KB)");
                snprintf(g_status_line2, sizeof(g_status_line2), "En: %.*s", 26, short_dir_label(g_save_dir));
                g_status_col = COL_GREEN;
            } else {
                snprintf(g_status_title, sizeof(g_status_title), "ERROR RESPALDO SRAM");
                snprintf(g_status_line2, sizeof(g_status_line2), "%.*s", (int)(sizeof(g_status_line2) - 1), err);
                g_status_col = COL_RED;
            }
        } else {
            snprintf(g_confirm_target, sizeof(g_confirm_target), "Cargar %.*s%s.sav",
                     100, short_dir_label(g_save_dir), g_cart.rom_code);
            g_confirm = CONFIRM_RESTORE_SRAM;
        }
    } else if (g_tab == TAB_ERASE) {
        if (!g_cart.writable) {
            snprintf(g_status_title, sizeof(g_status_title), "CARTUCHO NO GRABABLE");
            snprintf(g_status_line2, sizeof(g_status_line2), "Inserta cartucho pirata y pulsa X");
            g_status_col = COL_RED;
            return;
        }
        if (g_erase_sel == 0) {
            snprintf(g_confirm_target, sizeof(g_confirm_target), "Reiniciar Save NOR (Nueva partida)?");
            g_confirm = CONFIRM_ERASE_SAVE_NOR;
        } else {
            snprintf(g_confirm_target, sizeof(g_confirm_target), "Borrar Sector 0 (Limpiar ROM)?");
            g_confirm = CONFIRM_ERASE_FIRST_SECTOR;
        }
    } else {
        /* TAB_INFO actions */
        if (g_info_page == 0) {
            if (g_cfg_sel == 0) {
                g_save_preset_idx = (g_save_preset_idx + 1) % SAVE_PRESETS;
                snprintf(g_save_dir, sizeof(g_save_dir), "%s%s",
                         g_sd_root, SAVE_PRESET_SUFFIX[g_save_preset_idx]);
                save_config_to_sd();
                snprintf(g_status_title, sizeof(g_status_title), "CARPETA DE SAVES ACTUALIZADA");
                snprintf(g_status_line1, sizeof(g_status_line1), "Nuevo destino: %.*s",
                         20, short_dir_label(g_save_dir));
                snprintf(g_status_line2, sizeof(g_status_line2), "Guardado en murphy_flasher.cfg");
                g_status_col = COL_GREEN;
            } else if (g_cfg_sel == 1) {
                g_dump_preset_idx = (g_dump_preset_idx + 1) % DUMP_PRESETS;
                snprintf(g_dump_dir, sizeof(g_dump_dir), "%s%s",
                         g_sd_root, DUMP_PRESET_SUFFIX[g_dump_preset_idx]);
                save_config_to_sd();
                snprintf(g_status_title, sizeof(g_status_title), "CARPETA DE VOLCADOS GUARDADA");
                snprintf(g_status_line1, sizeof(g_status_line1), "Nuevo destino: %.*s",
                         20, short_dir_label(g_dump_dir));
                snprintf(g_status_line2, sizeof(g_status_line2), "Guardado en murphy_flasher.cfg");
                g_status_col = COL_GREEN;
            } else if (g_cfg_sel == 2) {
                snprintf(g_save_dir, sizeof(g_save_dir), "%.*s", (int)(sizeof(g_save_dir) - 2), g_cwd);
                normalize_dir_slash(g_save_dir, sizeof(g_save_dir));
                save_config_to_sd();
                snprintf(g_status_title, sizeof(g_status_title), "SAVES = CARPETA DE GRABAR");
                snprintf(g_status_line1, sizeof(g_status_line1), "%.*s",
                         (int)(sizeof(g_status_line1) - 1), short_dir_label(g_save_dir));
                snprintf(g_status_line2, sizeof(g_status_line2), "Configuracion guardada en SD!");
                g_status_col = COL_GREEN;
            } else {
                g_info_page = 1;
                sync_selection_status();
            }
        } else {
            g_info_page = (g_info_page + 1) % INFO_PAGES;
            sync_selection_status();
        }
    }
}

int main(void) {
    defaultExceptionHandler();
    ui_init_video();

    g_fat_ok = fatInitDefault();
    if (!g_fat_ok) {
        snprintf(g_status_title, sizeof(g_status_title), "ERROR DE MICROSD (DLDI)");
        snprintf(g_status_line1, sizeof(g_status_line1), "No se pudo iniciar libfat.");
        g_status_col = COL_RED;
    } else {
        DIR *test_sd = opendir("sd:/");
        if (test_sd) {
            closedir(test_sd);
            snprintf(g_sd_root, sizeof(g_sd_root), "sd:/");
        } else {
            snprintf(g_sd_root, sizeof(g_sd_root), "/");
        }
        snprintf(g_cwd, sizeof(g_cwd), "%s", g_sd_root);
        load_config_from_sd();
    }

    slot2_probe_cart(&g_cart);
    load_directory(".gba");
    sync_selection_status();

    bool dirty = true;

    while (pmMainLoop()) {
        scanKeys();
        uint32_t kd = keysDown();
        uint32_t kr = keysDownRepeat();
        touchPosition touch;
        touchRead(&touch);

        if (g_confirm != CONFIRM_NONE) {
            if (kd & KEY_A) {
                execute_confirmed_action();
                dirty = true;
            } else if (kd & KEY_B) {
                g_confirm = CONFIRM_NONE;
                dirty = true;
            } else if (kd & KEY_TOUCH) {
                if (touch.py >= 118 && touch.py <= 142) {
                    if (touch.px >= 26 && touch.px <= 122) {
                        execute_confirmed_action();
                        dirty = true;
                    } else if (touch.px >= 134 && touch.px <= 230) {
                        g_confirm = CONFIRM_NONE;
                        dirty = true;
                    }
                }
            }
        } else {
            /* Module tab switching (Left/Right D-pad or L/R) */
            if (kd & (KEY_L | KEY_LEFT)) {
                g_tab = (AppTab)((g_tab + TAB_COUNT - 1) % TAB_COUNT);
                sync_selection_status();
                dirty = true;
            } else if (kd & (KEY_R | KEY_RIGHT)) {
                g_tab = (AppTab)((g_tab + 1) % TAB_COUNT);
                sync_selection_status();
                dirty = true;
            }

            /* List / Info navigation */
            if (kr & KEY_UP) {
                if (g_tab == TAB_FLASH && g_file_count > 0) {
                    g_sel = (g_sel > 0) ? g_sel - 1 : g_file_count - 1;
                    if (g_sel < g_scroll) g_scroll = g_sel;
                    if (g_sel >= g_scroll + VISIBLE_ROWS) g_scroll = g_sel - VISIBLE_ROWS + 1;
                } else if (g_tab == TAB_DUMP) {
                    g_dump_sel = (g_dump_sel + 3) % 4;
                } else if (g_tab == TAB_SAVES) {
                    g_saves_sel = (g_saves_sel + 1) % 2;
                } else if (g_tab == TAB_ERASE) {
                    g_erase_sel = (g_erase_sel + 1) % 2;
                } else if (g_tab == TAB_INFO) {
                    if (g_info_page == 0) {
                        g_cfg_sel = (g_cfg_sel + 3) % 4;
                    } else {
                        g_info_page = (g_info_page + INFO_PAGES - 1) % INFO_PAGES;
                    }
                }
                sync_selection_status();
                dirty = true;
            } else if (kr & KEY_DOWN) {
                if (g_tab == TAB_FLASH && g_file_count > 0) {
                    g_sel = (g_sel + 1) % g_file_count;
                    if (g_sel < g_scroll) g_scroll = g_sel;
                    if (g_sel >= g_scroll + VISIBLE_ROWS) g_scroll = g_sel - VISIBLE_ROWS + 1;
                } else if (g_tab == TAB_DUMP) {
                    g_dump_sel = (g_dump_sel + 1) % 4;
                } else if (g_tab == TAB_SAVES) {
                    g_saves_sel = (g_saves_sel + 1) % 2;
                } else if (g_tab == TAB_ERASE) {
                    g_erase_sel = (g_erase_sel + 1) % 2;
                } else if (g_tab == TAB_INFO) {
                    if (g_info_page == 0) {
                        g_cfg_sel = (g_cfg_sel + 1) % 4;
                    } else {
                        g_info_page = (g_info_page + 1) % INFO_PAGES;
                    }
                }
                sync_selection_status();
                dirty = true;
            }

            if (kd & KEY_A) {
                trigger_primary_action();
                dirty = true;
            } else if (kd & KEY_B) {
                if (g_tab == TAB_FLASH) {
                    go_parent_dir(".gba");
                    sync_selection_status();
                    dirty = true;
                } else if (g_tab == TAB_INFO && g_info_page > 0) {
                    g_info_page = (g_info_page + INFO_PAGES - 1) % INFO_PAGES;
                    sync_selection_status();
                    dirty = true;
                }
            } else if (kd & KEY_X) {
                slot2_probe_cart(&g_cart);
                snprintf(g_status_title, sizeof(g_status_title), "SLOT-2 REDETECTADO");
                snprintf(g_status_line1, sizeof(g_status_line1), "%s", g_cart.chip_name);
                snprintf(g_status_line2, sizeof(g_status_line2), "ROM: %s [%s]", g_cart.rom_title, g_cart.rom_code);
                g_status_col = g_cart.writable ? COL_GREEN : COL_YELLOW;
                dirty = true;
            } else if (kd & KEY_Y) {
                load_directory(".gba");
                sync_selection_status();
                dirty = true;
            }

            /* Touch screen handling */
            if (kd & KEY_TOUCH) {
                /* Top tabs */
                if (touch.py >= 6 && touch.py <= 44) {
                    if (touch.px < 20) {
                        g_tab = (AppTab)((g_tab + TAB_COUNT - 1) % TAB_COUNT);
                        sync_selection_status();
                        dirty = true;
                    } else if (touch.px > 235) {
                        g_tab = (AppTab)((g_tab + 1) % TAB_COUNT);
                        sync_selection_status();
                        dirty = true;
                    } else {
                        int ti = (touch.px - 22) / 43;
                        if (ti >= 0 && ti < TAB_COUNT) {
                            g_tab = (AppTab)ti;
                            sync_selection_status();
                            dirty = true;
                        }
                    }
                }
                /* INFO header page arrows [<] [>] */
                else if (g_tab == TAB_INFO && touch.py >= 48 && touch.py <= 65) {
                    if (touch.px >= 194 && touch.px <= 221) {
                        g_info_page = (g_info_page + INFO_PAGES - 1) % INFO_PAGES;
                        sync_selection_status();
                        dirty = true;
                    } else if (touch.px >= 222 && touch.px <= 249) {
                        g_info_page = (g_info_page + 1) % INFO_PAGES;
                        sync_selection_status();
                        dirty = true;
                    }
                }
                /* List rows */
                else if (touch.py >= 66 && touch.py <= 156) {
                    if (g_tab == TAB_FLASH && g_file_count > 0) {
                        int row = (touch.py - 68) / 17;
                        int idx = g_scroll + row;
                        if (row >= 0 && row < VISIBLE_ROWS && idx < g_file_count) {
                            if (idx == g_sel) {
                                trigger_primary_action();
                            } else {
                                g_sel = idx;
                                sync_selection_status();
                            }
                            dirty = true;
                        }
                    } else if (g_tab == TAB_DUMP) {
                        int row = (touch.py - 67) / 18;
                        if (row >= 0 && row < 4) {
                            if (row == g_dump_sel) trigger_primary_action();
                            else { g_dump_sel = row; sync_selection_status(); }
                            dirty = true;
                        }
                    } else if (g_tab == TAB_SAVES) {
                        int row = (touch.py - 70) / 24;
                        if (row >= 0 && row < 2) {
                            if (row == g_saves_sel) trigger_primary_action();
                            else { g_saves_sel = row; sync_selection_status(); }
                            dirty = true;
                        }
                    } else if (g_tab == TAB_ERASE) {
                        int row = (touch.py - 70) / 24;
                        if (row >= 0 && row < 2) {
                            if (row == g_erase_sel) trigger_primary_action();
                            else { g_erase_sel = row; sync_selection_status(); }
                            dirty = true;
                        }
                    } else if (g_tab == TAB_INFO) {
                        if (g_info_page == 0) {
                            int row = (touch.py - 67) / 18;
                            if (row >= 0 && row < 4) {
                                g_cfg_sel = row;
                                trigger_primary_action();
                                dirty = true;
                            }
                        } else {
                            g_info_page = (g_info_page + 1) % INFO_PAGES;
                            sync_selection_status();
                            dirty = true;
                        }
                    }
                }
                /* Bottom action buttons */
                else if (touch.py >= 164 && touch.py <= 186) {
                    if (touch.px >= 6 && touch.px <= 78) {
                        trigger_primary_action();
                        dirty = true;
                    } else if (touch.px >= 82 && touch.px <= 150) {
                        slot2_probe_cart(&g_cart);
                        sync_selection_status();
                        dirty = true;
                    } else if (touch.px >= 154 && touch.px <= 202) {
                        load_directory(".gba");
                        sync_selection_status();
                        dirty = true;
                    } else if (touch.px >= 206 && touch.px <= 250) {
                        if (g_tab == TAB_INFO) {
                            g_info_page = (g_info_page + 1) % INFO_PAGES;
                        } else {
                            g_tab = (AppTab)((g_tab + 1) % TAB_COUNT);
                        }
                        sync_selection_status();
                        dirty = true;
                    }
                }
            }
        }

        if (dirty) {
            draw_top_screen();
            draw_bottom_screen();
            ui_present_both();
            dirty = false;
        } else {
            swiWaitForVBlank();
        }
    }

    return 0;
}
