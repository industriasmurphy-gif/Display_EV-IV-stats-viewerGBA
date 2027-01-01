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

#define MAX_FILES     256
#define MAX_PATH_LEN  512
#define VISIBLE_ROWS  5

typedef enum {
    TAB_FLASH = 0,  /* GRABAR .gba -> Slot-2 */
    TAB_DUMP  = 1,  /* VOLCAR Slot-2 -> SD   */
    TAB_SAVES = 2,  /* SAVES SRAM <-> SD     */
    TAB_ERASE = 3,  /* BORRAR sectores NOR   */
    TAB_INFO  = 4,  /* INFO chip y ayuda     */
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
static AppTab g_tab = TAB_FLASH;

static char g_cwd[MAX_PATH_LEN] = "sd:/";
static FileEntry g_files[MAX_FILES];
static int g_file_count = 0;
static int g_sel = 0;
static int g_scroll = 0;

static int g_dump_sel = 0;
static int g_saves_sel = 0;
static int g_erase_sel = 0;

static bool g_busy = false;
static int g_prog_pct = 0;
static char g_status_title[40] = "LISTO PARA OPERAR";
static char g_status_line1[48] = "Selecciona un archivo .gba en SD";
static char g_status_line2[48] = "Compatible JS28F128M29EWL / M29EW";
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

static const char *DUMP_OPTIONS[4] = {
    "Volcar ROM 16 MB (Juegos GBA)",
    "Volcar ROM 256 KB (BIOS Dumper)",
    "Volcar ROM 32 MB (ROM Grande)",
    "Volcar ROM 8 MB"
};
static const uint32_t DUMP_SIZES[4] = {
    16U * 1024U * 1024U,
    256U * 1024U,
    32U * 1024U * 1024U,
    8U * 1024U * 1024U
};

static const char *ERASE_OPTIONS[2] = {
    "Borrar Save NOR (ultimos 256 KB)",
    "Borrar Sector 0 (Cabecera ROM)"
};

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

static void load_directory(const char *ext_filter) {
    g_file_count = 0;
    g_sel = 0;
    g_scroll = 0;
    if (!g_fat_ok) return;

    DIR *dir = opendir(g_cwd);
    if (!dir) {
        snprintf(g_cwd, sizeof(g_cwd), "/");
        dir = opendir(g_cwd);
        if (!dir) return;
    }

    /* Add parent folder entry if not at root */
    if (strcmp(g_cwd, "/") != 0 && strcmp(g_cwd, "sd:/") != 0 && strcmp(g_cwd, "fat:/") != 0) {
        snprintf(g_files[g_file_count].name, sizeof(g_files[0].name), "..");
        g_files[g_file_count].size = 0;
        g_files[g_file_count].is_dir = true;
        g_file_count++;
    }

    struct dirent *ent;
    char full_path[MAX_PATH_LEN];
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
        snprintf(g_cwd, sizeof(g_cwd), "/");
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

static void ensure_dir_exists(const char *path) {
    mkdir(path, 0777);
}

static void draw_top_screen(void) {
    uint16_t *fb = ui_top_fb();
    ui_draw_bg_gradient(fb);

    /* Header bar matching Murphy Games Save Sync aesthetic */
    ui_draw_sprite(fb, 6, 5, MG_APP_ICON_W, MG_APP_ICON_H, mg_app_icon);
    ui_draw_sprite(fb, 34, 2, MG_LOGO_BANNER_W, MG_LOGO_BANNER_H, mg_logo_banner);
    ui_draw_text_compact(fb, 36, 25, "GBA SLOT-2 FLASHER v1.0", COL_CYAN);

    /* Top-right status indicators: Slot-2 status + Battery icon */
    ui_draw_badge(
        fb, 186, 6, 40, 13,
        g_cart.writable ? "NOR OK" : (g_cart.cart_present ? "RO ROM" : "SIN S2"),
        COL_PANEL_DARK,
        g_cart.writable ? COL_GREEN_BDR : COL_ORANGE_BDR,
        g_cart.writable ? COL_GREEN : COL_YELLOW
    );
    ui_draw_sprite(fb, 232, 7, MG_ICON_BAT_W, MG_ICON_BAT_H, mg_icon_bat);

    /* Bright cyan separator bar */
    ui_fill_rect(fb, 4, 34, 248, 2, COL_CYAN_GLOW);

    /* Panel 1: Cartridge Slot-2 info */
    ui_draw_panel(fb, 6, 40, 244, 64, COL_PANEL_BG, COL_BORDER);
    ui_fill_rect(fb, 12, 46, 5, 5, COL_CYAN_GLOW);
    ui_draw_text(fb, 21, 45, "CARTUCHO SLOT-2 (GBA)", COL_WHITE);

    char line[48];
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
        snprintf(line, sizeof(line), "SD:%s | Buf:%luW | CFI:%s",
                 g_fat_ok ? "OK" : "ERR",
                 (unsigned long)g_cart.write_buf_words,
                 g_cart.cfi_valid ? "SI" : "NO");
        ui_draw_text_clip(fb, 12, 153, line, 33, COL_TEXT_SOFT);
    }

    /* Footer controls legend matching DS Lite layout */
    ui_fill_rect(fb, 4, 173, 248, 1, COL_BORDER_DIM);
    ui_draw_text_compact(fb, 6, 179, "<>[L][R] Mod", COL_TEXT_SOFT);

    ui_draw_sprite(fb, 90, 177, MG_BTN_A_W, MG_BTN_A_H, mg_btn_a);
    ui_draw_text_compact(fb, 104, 179, "Ok", COL_WHITE);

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

    /* Top Tab Bar: [L] + 5 tabs + [R] */
    ui_draw_badge(fb, 4, 17, 15, 16, "L", COL_PANEL_DARK, COL_BORDER, COL_WHITE);
    ui_draw_badge(fb, 237, 17, 15, 16, "R", COL_PANEL_DARK, COL_BORDER, COL_WHITE);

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

        /* Draw Murphy Games module icon inside tab */
        if (i == TAB_FLASH) {
            ui_draw_sprite(fb, tx + 12, ty + 5, MG_ICON_SD_W, MG_ICON_SD_H, mg_icon_sd);
        } else if (i == TAB_DUMP || i == TAB_SAVES) {
            ui_draw_sprite(fb, tx + 12, ty + 5, MG_ICON_CART_W, MG_ICON_CART_H, mg_icon_cart);
        } else if (i == TAB_ERASE) {
            ui_draw_sprite(fb, tx + 13, ty + 6, MG_ICON_WARN_W, MG_ICON_WARN_H, mg_icon_warn);
        } else {
            ui_draw_sprite(fb, tx + 11, ty + 4, MG_ICON_GEAR_W, MG_ICON_GEAR_H, mg_icon_gear);
        }

        int lbl_w = (int)strlen(TAB_LABELS[i]) * 6;
        ui_draw_text_compact(fb, tx + (tw - lbl_w) / 2, ty + 27, TAB_LABELS[i],
                             active ? COL_WHITE : COL_TEXT_SOFT);
    }

    /* Main Content Panel */
    ui_draw_panel(fb, 6, 48, 244, 110, COL_PANEL_DARK, COL_BORDER);
    ui_fill_rect(fb, 7, 49, 242, 16, COL_HEADER_BAR);

    char hdr[48];
    int total_items = 0;
    int cur_sel = 0;

    if (g_tab == TAB_FLASH) {
        snprintf(hdr, sizeof(hdr), "GRABAR .GBA (%d) | %s", g_file_count, g_cwd);
        ui_draw_text_clip(fb, 11, 53, hdr, 33, COL_WHITE);
        total_items = g_file_count;
        cur_sel = g_sel;

        if (!g_fat_ok) {
            ui_draw_text(fb, 16, 86, "ERROR: No se monto la SD (DLDI)", COL_RED);
        } else if (g_file_count == 0) {
            ui_draw_text(fb, 16, 86, "No hay archivos .gba aqui.", COL_YELLOW);
            ui_draw_text(fb, 16, 100, "Copia tus ROMs a la microSD.", COL_TEXT_SOFT);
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
                    ui_draw_sprite(fb, 11, ry, MG_ICON_CART_W, MG_ICON_CART_H, mg_icon_cart);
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
        ui_draw_text(fb, 11, 53, "VOLCAR SLOT-2 -> sd:/GBA_DUMPS/", COL_WHITE);
        total_items = 4;
        cur_sel = g_dump_sel;
        for (int r = 0; r < 4; r++) {
            int ry = 68 + r * 20;
            bool sel = (r == g_dump_sel);
            if (sel) {
                ui_fill_vgrad(fb, 9, ry, 238, 18, COL_ROW_SEL_T, COL_ROW_SEL_B);
                ui_draw_rect(fb, 9, ry, 238, 18, COL_CYAN_GLOW);
            }
            ui_draw_sprite(fb, 11, ry + 1, MG_ICON_CART_W, MG_ICON_CART_H, mg_icon_cart);
            ui_draw_text_clip(fb, 30, ry + 5, DUMP_OPTIONS[r], 30, sel ? COL_WHITE : COL_TEXT_SOFT);
        }
    } else if (g_tab == TAB_SAVES) {
        ui_draw_text(fb, 11, 53, "GESTOR SRAM 64KB (0x0A000000)", COL_WHITE);
        const char *opts[2] = {
            "Respaldar SRAM -> sd:/GBA_SAVES/",
            "Restaurar .sav desde sd:/GBA_SAVES/"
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
            ui_draw_sprite(fb, 11, ry + 2, MG_ICON_SD_W, MG_ICON_SD_H, mg_icon_sd);
            ui_draw_text_clip(fb, 30, ry + 6, opts[r], 30, sel ? COL_WHITE : COL_TEXT_SOFT);
        }
        ui_draw_text_compact(fb, 12, 124, "Nota: Para juegos sin pila NOR usa", COL_YELLOW);
        ui_draw_text_compact(fb, 12, 136, "VOLCAR 16MB (el save va en la ROM).", COL_TEXT_SOFT);
    } else if (g_tab == TAB_ERASE) {
        ui_draw_text(fb, 11, 53, "BORRAR SECTORES NOR FLASH", COL_WHITE);
        total_items = 2;
        cur_sel = g_erase_sel;
        for (int r = 0; r < 2; r++) {
            int ry = 70 + r * 24;
            bool sel = (r == g_erase_sel);
            if (sel) {
                ui_fill_vgrad(fb, 9, ry, 238, 20, COL_ROW_SEL_T, COL_ROW_SEL_B);
                ui_draw_rect(fb, 9, ry, 238, 20, COL_CYAN_GLOW);
            }
            ui_draw_sprite(fb, 12, ry + 3, MG_ICON_WARN_W, MG_ICON_WARN_H, mg_icon_warn);
            ui_draw_text_clip(fb, 30, ry + 6, ERASE_OPTIONS[r], 30, sel ? COL_WHITE : COL_TEXT_SOFT);
        }
        ui_draw_text_compact(fb, 12, 126, "Limpia partidas NOR (0x08FC0000+)", COL_TEXT_SOFT);
        ui_draw_text_compact(fb, 12, 138, "sin regrabar toda la ROM de 16 MB.", COL_TEXT_SOFT);
    } else {
        ui_draw_text(fb, 11, 53, "DIAGNOSTICO HARDWARE SLOT-2", COL_WHITE);
        char l1[48], l2[48], l3[48], l4[48];
        snprintf(l1, sizeof(l1), "Proto: %s  CFI: %s",
                 g_cart.kind == S2_FLASH_AMD_555 ? "AMD 0x555/M29EW" :
                 g_cart.kind == S2_FLASH_INTEL ? "Intel 28F" :
                 g_cart.kind == S2_FLASH_AMD_5555 ? "SST 0x5555" : "Ninguno",
                 g_cart.cfi_valid ? "VAL" : "NO");
        snprintf(l2, sizeof(l2), "JEDEC: %04X:%04X Ext:%04X/%04X",
                 g_cart.manf_id, g_cart.dev_id, g_cart.ext_id1, g_cart.ext_id2);
        snprintf(l3, sizeof(l3), "Tam:%luMB Sec:%luKB Buf:%luW",
                 (unsigned long)(g_cart.total_size >> 20),
                 (unsigned long)(g_cart.sector_size >> 10),
                 (unsigned long)g_cart.write_buf_words);
        snprintf(l4, sizeof(l4), "BIOS: Volca 256KB -> sav-to-bios");
        ui_draw_text_compact(fb, 12, 70, l1, COL_CYAN);
        ui_draw_text_compact(fb, 12, 84, l2, COL_WHITE);
        ui_draw_text_compact(fb, 12, 98, l3, COL_GREEN);
        ui_draw_text_compact(fb, 12, 116, l4, COL_YELLOW);
        ui_draw_text_compact(fb, 12, 130, "Murphy Games · GBA Flasher v1.0", COL_TEXT_SOFT);
        ui_draw_text_compact(fb, 12, 142, "Toca [X] para redetectar Slot-2", COL_TEXT_SOFT);
    }

    /* Bottom Action Buttons (styled exactly after Murphy Games DS Lite screen) */
    const char *a_lbl =
        g_tab == TAB_FLASH ? "GRABAR" :
        g_tab == TAB_DUMP  ? "VOLCAR" :
        g_tab == TAB_SAVES ? "EJEC."  :
        g_tab == TAB_ERASE ? "BORRAR" : "REESC";

    ui_draw_panel(fb, 6, 164, 72, 22, COL_PANEL_DARK, COL_ORANGE_BDR);
    ui_draw_sprite(fb, 11, 169, MG_BTN_A_W, MG_BTN_A_H, mg_btn_a);
    ui_draw_text_compact(fb, 26, 171, a_lbl, COL_WHITE);

    ui_draw_panel(fb, 82, 164, 68, 22, COL_PANEL_DARK, COL_GREEN_BDR);
    ui_draw_sprite(fb, 87, 169, MG_BTN_X_W, MG_BTN_X_H, mg_btn_x);
    ui_draw_text_compact(fb, 102, 171, "DETEC", COL_WHITE);

    ui_draw_panel(fb, 154, 164, 48, 22, COL_PANEL_DARK, COL_PURPLE_BDR);
    ui_draw_sprite(fb, 158, 169, MG_BTN_Y_W, MG_BTN_Y_H, mg_btn_y);
    ui_draw_text_compact(fb, 172, 171, "SD", COL_WHITE);

    /* Right-side page indicator */
    char pg[16];
    if (total_items > 0) {
        snprintf(pg, sizeof(pg), "%d/%d", cur_sel + 1, total_items);
    } else {
        snprintf(pg, sizeof(pg), "0/0");
    }
    ui_draw_badge(fb, 206, 164, 44, 10, "L / R", COL_PANEL_DARK, COL_BORDER_DIM, COL_TEXT_SOFT);
    ui_draw_text_compact(fb, 212, 177, pg, COL_CYAN);

    /* Confirmation Dialog Overlay */
    if (g_confirm != CONFIRM_NONE) {
        ui_draw_panel(fb, 16, 56, 224, 96, COL_PANEL_BG, COL_CYAN_GLOW);
        ui_draw_rect(fb, 17, 57, 222, 94, COL_CYAN_GLOW);
        ui_draw_sprite(fb, 24, 64, MG_ICON_WARN_W, MG_ICON_WARN_H, mg_icon_warn);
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
    snprintf(g_status_title, sizeof(g_status_title), "%s", phase);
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
        char full[MAX_PATH_LEN];
        snprintf(full, sizeof(full), "%s%s", g_cwd, g_files[g_sel].name);
        snprintf(g_status_line1, sizeof(g_status_line1), "%s", g_files[g_sel].name);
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
        snprintf(g_status_line1, sizeof(g_status_line1), "Ultimos 256 KB (Save + Backup)");
        ok = slot2_erase_batteryless_save(&g_cart, on_progress, err, sizeof(err));
        if (ok) {
            snprintf(g_status_title, sizeof(g_status_title), "SAVE NOR BORRADO CON EXITO");
            snprintf(g_status_line2, sizeof(g_status_line2), "Partida reiniciada a 0xFF.");
            g_status_col = COL_GREEN;
        }
    } else if (act == CONFIRM_ERASE_FIRST_SECTOR) {
        snprintf(g_status_line1, sizeof(g_status_line1), "Sector 0 (0x08000000)");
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
        char path[128];
        snprintf(path, sizeof(path), "sd:/GBA_SAVES/%s.sav", g_cart.rom_code);
        snprintf(g_status_line1, sizeof(g_status_line1), "%.*s",
                 (int)(sizeof(g_status_line1) - 1), path);
        ok = slot2_restore_sram(path, on_progress, err, sizeof(err));
        if (ok) {
            snprintf(g_status_title, sizeof(g_status_title), "SRAM RESTAURADA AL 100%%");
            snprintf(g_status_line2, sizeof(g_status_line2), "Copiados 64 KB al Slot-2.");
            g_status_col = COL_GREEN;
        }
    }

    if (!ok) {
        snprintf(g_status_title, sizeof(g_status_title), "ERROR EN OPERACION");
        snprintf(g_status_line2, sizeof(g_status_line2), "%s", err[0] ? err : "Fallo desconocido.");
        g_status_col = COL_RED;
        g_prog_pct = 0;
    }

    g_busy = false;
}

static void trigger_primary_action(void) {
    if (g_tab == TAB_FLASH) {
        if (g_file_count <= 0 || g_sel < 0 || g_sel >= g_file_count) return;
        if (g_files[g_sel].is_dir) {
            enter_dir(g_files[g_sel].name, ".gba");
            return;
        }
        if (!g_cart.writable) {
            snprintf(g_status_title, sizeof(g_status_title), "CARTUCHO NO GRABABLE");
            snprintf(g_status_line1, sizeof(g_status_line1), "Inserta cartucho NOR en Slot-2");
            snprintf(g_status_line2, sizeof(g_status_line2), "Pulsa [X] para redetectar.");
            g_status_col = COL_RED;
            return;
        }
        snprintf(g_confirm_target, sizeof(g_confirm_target), "Grabar: %s", g_files[g_sel].name);
        g_confirm = CONFIRM_FLASH_ROM;
    } else if (g_tab == TAB_DUMP) {
        if (!g_fat_ok || !g_cart.cart_present) {
            snprintf(g_status_title, sizeof(g_status_title), "NO SE PUEDE VOLCAR");
            snprintf(g_status_line2, sizeof(g_status_line2), "Verifica SD y cartucho Slot-2.");
            g_status_col = COL_RED;
            return;
        }
        ensure_dir_exists("sd:/GBA_DUMPS");
        char out_path[128];
        uint32_t sz = DUMP_SIZES[g_dump_sel];
        if (g_dump_sel == 1) {
            snprintf(out_path, sizeof(out_path), "sd:/GBA_DUMPS/BIOS_DUMP_256K.gba");
        } else {
            snprintf(out_path, sizeof(out_path), "sd:/GBA_DUMPS/%s_%luMB.gba",
                     g_cart.rom_code, (unsigned long)(sz >> 20));
        }
        g_busy = true;
        g_prog_pct = 0;
        snprintf(g_status_line1, sizeof(g_status_line1), "%.*s",
                 (int)(sizeof(g_status_line1) - 1), out_path);
        char err[64] = "";
        bool ok = slot2_dump_rom_to_file(out_path, sz, on_progress, err, sizeof(err));
        g_busy = false;
        if (ok) {
            snprintf(g_status_title, sizeof(g_status_title), "VOLCADO GUARDADO EN SD!");
            snprintf(g_status_line2, sizeof(g_status_line2), "Archivo listo en /GBA_DUMPS/");
            g_status_col = COL_GREEN;
        } else {
            snprintf(g_status_title, sizeof(g_status_title), "ERROR AL VOLCAR");
            snprintf(g_status_line2, sizeof(g_status_line2), "%s", err);
            g_status_col = COL_RED;
        }
    } else if (g_tab == TAB_SAVES) {
        if (!g_fat_ok || !g_cart.cart_present) return;
        ensure_dir_exists("sd:/GBA_SAVES");
        if (g_saves_sel == 0) {
            char out_path[128];
            snprintf(out_path, sizeof(out_path), "sd:/GBA_SAVES/%s.sav", g_cart.rom_code);
            g_busy = true;
            g_prog_pct = 0;
            snprintf(g_status_line1, sizeof(g_status_line1), "%.*s",
                     (int)(sizeof(g_status_line1) - 1), out_path);
            char err[64] = "";
            bool ok = slot2_backup_sram(out_path, on_progress, err, sizeof(err));
            g_busy = false;
            if (ok) {
                snprintf(g_status_title, sizeof(g_status_title), "SRAM RESPALDADA (64 KB)");
                snprintf(g_status_line2, sizeof(g_status_line2), "Guardada en /GBA_SAVES/");
                g_status_col = COL_GREEN;
            } else {
                snprintf(g_status_title, sizeof(g_status_title), "ERROR RESPALDO SRAM");
                snprintf(g_status_line2, sizeof(g_status_line2), "%s", err);
                g_status_col = COL_RED;
            }
        } else {
            snprintf(g_confirm_target, sizeof(g_confirm_target), "Restaurar /GBA_SAVES/%s.sav", g_cart.rom_code);
            g_confirm = CONFIRM_RESTORE_SRAM;
        }
    } else if (g_tab == TAB_ERASE) {
        if (!g_cart.writable) return;
        if (g_erase_sel == 0) {
            snprintf(g_confirm_target, sizeof(g_confirm_target), "Borrar Save NOR (256 KB)?");
            g_confirm = CONFIRM_ERASE_SAVE_NOR;
        } else {
            snprintf(g_confirm_target, sizeof(g_confirm_target), "Borrar Sector 0 (Cabecera)?");
            g_confirm = CONFIRM_ERASE_FIRST_SECTOR;
        }
    } else {
        slot2_probe_cart(&g_cart);
        snprintf(g_status_title, sizeof(g_status_title), "CARTUCHO REESCANEADO");
        snprintf(g_status_line1, sizeof(g_status_line1), "%s", g_cart.chip_name);
        g_status_col = g_cart.writable ? COL_GREEN : COL_YELLOW;
    }
}

static void sync_selection_status(void) {
    g_prog_pct = 0;
    if (g_tab == TAB_FLASH && g_sel >= 0 && g_sel < g_file_count) {
        snprintf(g_status_title, sizeof(g_status_title),
                 g_files[g_sel].is_dir ? "CARPETA SELECCIONADA" : "ARCHIVO .GBA SELECCIONADO");
        snprintf(g_status_line1, sizeof(g_status_line1), "%s", g_files[g_sel].name);
        if (g_files[g_sel].is_dir) {
            snprintf(g_status_line2, sizeof(g_status_line2), "Pulsa [A] para abrir carpeta");
        } else {
            snprintf(g_status_line2, sizeof(g_status_line2), "Tamano: %lu KB | [A] Grabar",
                     (unsigned long)(g_files[g_sel].size >> 10));
        }
        g_status_col = COL_TEXT_SOFT;
    } else if (g_tab == TAB_DUMP) {
        snprintf(g_status_title, sizeof(g_status_title), "MODO VOLCADO (BACKUP ROM)");
        snprintf(g_status_line1, sizeof(g_status_line1), "%s", DUMP_OPTIONS[g_dump_sel]);
        snprintf(g_status_line2, sizeof(g_status_line2), "Destino: sd:/GBA_DUMPS/");
        g_status_col = COL_TEXT_SOFT;
    } else if (g_tab == TAB_SAVES) {
        snprintf(g_status_title, sizeof(g_status_title), "RESPALDO / RESTAURAR SRAM");
        snprintf(g_status_line1, sizeof(g_status_line1), "Archivo: /GBA_SAVES/%s.sav", g_cart.rom_code);
        snprintf(g_status_line2, sizeof(g_status_line2), "Pulsa [A] para ejecutar");
        g_status_col = COL_TEXT_SOFT;
    } else if (g_tab == TAB_ERASE) {
        snprintf(g_status_title, sizeof(g_status_title), "BORRADO SEGURO NOR FLASH");
        snprintf(g_status_line1, sizeof(g_status_line1), "%s", ERASE_OPTIONS[g_erase_sel]);
        snprintf(g_status_line2, sizeof(g_status_line2), "Pide confirmacion antes de borrar");
        g_status_col = COL_YELLOW;
    } else {
        snprintf(g_status_title, sizeof(g_status_title), "MURPHY GAMES GBA FLASHER v1.0");
        snprintf(g_status_line1, sizeof(g_status_line1), "Creado para DS Lite + R4 + Slot-2");
        snprintf(g_status_line2, sizeof(g_status_line2), "JS28F128M29EWL / M29EW / 28F / SST");
        g_status_col = COL_CYAN;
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
            snprintf(g_cwd, sizeof(g_cwd), "sd:/");
        } else {
            snprintf(g_cwd, sizeof(g_cwd), "/");
        }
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
            /* Module tab switching (L/R or Left/Right) */
            if (kd & (KEY_L | KEY_LEFT)) {
                g_tab = (AppTab)((g_tab + TAB_COUNT - 1) % TAB_COUNT);
                sync_selection_status();
                dirty = true;
            } else if (kd & (KEY_R | KEY_RIGHT)) {
                g_tab = (AppTab)((g_tab + 1) % TAB_COUNT);
                sync_selection_status();
                dirty = true;
            }

            /* List navigation */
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
                        int row = (touch.py - 68) / 20;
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
