#include <nds.h>
#include <fat.h>
#include <dirent.h>
#include <sys/stat.h>
#include <sys/statvfs.h>
#include <ctype.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#include "gfx_ui.h"
#include "mg_assets.h"
#include "slot2_nor.h"
#include "sd_paths.h"
#include "config_store.h"
#include "cart_diagnostics.h"
#include "report_writer.h"

#define APP_SUBTITLE_STR "GBA Flasher v2.4"
#define MAX_FILES        256
#define MAX_PATH_LEN     SD_PATH_MAX
#define VISIBLE_ROWS_DUAL   5
#define VISIBLE_ROWS_SINGLE 4
#define CAROUSEL_SLOTS   5
#define SAVE_PRESETS     4
#define DUMP_PRESETS     4
#define DUMP_ITEM_COUNT  4
#define ERASE_MODAL_ITEMS 4
#define DIAG_ITEM_COUNT  8
#define CONF_ITEM_COUNT  8
#define EXIT_ITEM_COUNT  4
#define GUIDE_PAGES      3

typedef enum {
    TAB_FLASH = 0,  /* GRAB  / FLASH (ROM + .sav + Borrado manual) */
    TAB_DUMP  = 1,  /* EXTR  / DUMP  (ROM + .sav unificado) */
    TAB_DIAG  = 2,  /* DIAG  / DIAG  */
    TAB_CONF  = 3,  /* CONF  / CONF  */
    TAB_EXIT  = 4,  /* SALIR / EXIT  */
    TAB_COUNT = 5
} AppTab;

typedef struct {
    char name[128];
    uint32_t size;
    bool is_dir;
} FileEntry;

#define FLASH_BROWSE_FILTER "FLASH_ALL"

typedef enum {
    CONFIRM_NONE = 0,
    CONFIRM_FLASH_ROM,
    CONFIRM_FLASH_SAVE,
    CONFIRM_RESTORE_SAVE_AUTO,
    CONFIRM_ERASE_SAVE,
    CONFIRM_ERASE_ROM,
    CONFIRM_ERASE_FULL,
    CONFIRM_REBOOT_DS,
    CONFIRM_POWER_OFF
} ConfirmAction;

typedef enum {
    SAVE_TGT_NONE = 0,
    SAVE_TGT_GBA_NOR,
    SAVE_TGT_GBA_FLASH,
    SAVE_TGT_GBA_SRAM,
    SAVE_TGT_NDS_SPI
} SaveTargetKind;

typedef enum {
    CART_CLS_NONE = 0,
    CART_CLS_GBA_ORIGINAL,      /* Original Mask ROM + chip dedicado */
    CART_CLS_GBA_REPRO_TYPE1,   /* Pirata Tipo 1: Sin RTC + chip dedicado (SRAM/Flash) */
    CART_CLS_GBA_REPRO_TYPE2,   /* Pirata Tipo 2: Sin RTC, sin chip (guarda en ROM NOR) */
    CART_CLS_NDS_SLOT1          /* Cartucho Nintendo DS Slot-1 (SPI dedicado) */
} CartHardwareClass;

typedef struct {
    CartHardwareClass cls;
    bool present;
    bool is_nds;
    bool rom_writable;
    SaveTargetKind save_kind;
    bool is_nds_flash;
    uint32_t save_off;
    uint32_t backup_off;
    uint32_t save_size;
    uint32_t rom_size;
    char game_code[8];
    char title[16];
    char class_short[28];
    char class_detail[56];
    char save_desc[36];
} CartAnalysis;

typedef struct {
    SaveTargetKind kind;
    bool writable;
    bool is_dsv;
    bool is_nds_flash;
    uint32_t save_off;
    uint32_t backup_off;
    uint32_t target_size;
    uint32_t payload_size;
    char cart_code[8];
    char cart_line[64];
    char target_line[64];
    char warn_line[64];
} SaveInjectPlan;

typedef enum {
    MODAL_NONE = 0,
    MODAL_GUIDE,
    MODAL_ABOUT,
    MODAL_HARDWARE,
    MODAL_DIAG_ALERTS,
    MODAL_MANUAL_ERASE
} ActiveModal;

static Slot2CartInfo g_cart;
static FlasherConfig g_cfg;
static CartDiagReport g_diag;
static CartAnalysis g_cart_info;
static bool g_diag_has_run = false;
static DiagSlotPref g_diag_slot_pref = DIAG_SLOT_PREF_AUTO;
static char g_last_diag_txt[MAX_PATH_LEN] = "";

static bool g_fat_ok = false;
static char g_sd_root[12] = "fat:/";
static char g_sd_free_str[20] = "--";
static bool g_is_dsi = false;
static bool g_cart_bl_detected = false;
static uint32_t g_battery_raw = 0x0FU;
static bool g_quit_to_loader = false;
static bool g_reboot_console = false;

static AppTab g_tab = TAB_FLASH;
static AppTab g_prev_tab = TAB_FLASH;
static int g_tab_offset = 0;

static char g_cwd[MAX_PATH_LEN] = "fat:/murphysync/";
static int g_save_preset_idx = 0;
static int g_dump_preset_idx = 0;

static FileEntry g_files[MAX_FILES];
static int g_file_count = 0;
static int g_sel = 0;
static int g_scroll = 0;

static int g_dump_sel = 0;
static int g_diag_sel = 0;
static int g_diag_scroll = 0;
static int g_erase_modal_sel = 0;
static int g_conf_sel = 0;
static int g_conf_scroll = 0;
static int g_exit_sel = 0;

static ActiveModal g_modal = MODAL_NONE;
static int g_guide_page = 0;

static bool g_busy = false;
static int g_prog_pct = 0;
static char g_status_title[48] = "";
static char g_status_line1[64] = "";
static char g_status_line2[64] = "";
static uint16_t g_status_col = 0;

/* Live operation telemetry (heartbeat, elapsed clock, KB/s speed, safe cancel flag) */
static bool g_flash_skip_backup = false;
static bool g_op_cancellable = false;
static time_t g_op_start_sec = 0;
static time_t g_op_last_adv_sec = 0;
static uint32_t g_op_last_bytes = 0;
static uint32_t g_op_spin = 0;
static uint32_t g_op_speed_kbs = 0;
static bool g_op_stalled = false;

static ConfirmAction g_confirm = CONFIRM_NONE;
static char g_confirm_target[160] = "";
static char g_auto_save_path[MAX_PATH_LEN + 48] = "";
static SaveInjectPlan g_save_plan;

/* Strict /murphysync/ presets ONLY (zero external SD folders permitted) */
static const char *SAVE_PRESET_REL[SAVE_PRESETS] = {
    "saves/",
    "saves/gba/",
    "saves/nds/",
    ""
};

static const char *DUMP_PRESET_REL[DUMP_PRESETS] = {
    "volcados/",
    "volcados/gba/",
    "ROM/backup/",
    ""
};

static const char *tr(const char *es, const char *en) {
    return (g_cfg.lang == APP_LANG_EN) ? en : es;
}

static const char *tab_label(AppTab t) {
    switch (t) {
        case TAB_FLASH: return tr("GRAB", "FLASH");
        case TAB_DUMP:  return tr("EXTR", "DUMP");
        case TAB_DIAG:  return "DIAG";
        case TAB_CONF:  return "CONF";
        case TAB_EXIT:  return tr("SALIR", "EXIT");
        default:        return "";
    }
}

static const char *dump_opt_label(int idx) {
    switch (idx) {
        case 0: return g_is_dsi
                    ? tr("Extraer ROM NDS (.nds)", "Extract NDS ROM (.nds)")
                    : tr("Extraer ROM GBA (.gba)", "Extract GBA ROM (.gba)");
        case 1: return tr("Extraer / Respaldar partida (.sav)", "Extract / Backup save (.sav)");
        case 2: return tr("Restaurar partida guardada (.sav)", "Restore saved game (.sav)");
        default: return tr("Re-analizar cartucho y ranura", "Re-analyze cartridge & slot");
    }
}

static const char *erase_modal_label(int idx) {
    switch (idx) {
        case 0: return tr("Borrar Save (Partida nueva)", "Erase Save (New game)");
        case 1: return tr("Borrar ROM interna (NOR)", "Erase internal ROM (NOR)");
        case 2: return tr("Borrado Total (ROM + Save)", "Full Wipe (ROM + Save)");
        default: return tr("Re-escanear cartucho", "Re-scan cartridge");
    }
}

static const char *diag_pref_label(DiagSlotPref p) {
    if (p == DIAG_SLOT_PREF_SLOT2) return "Slot-2 (GBA)";
    if (p == DIAG_SLOT_PREF_SLOT1) return "Slot-1 (NDS)";
    return g_is_dsi ? "AUTO (DSi S1)" : "AUTO (DSL S2)";
}

static int visible_rows_now(void) {
    return (ui_get_screen_mode() == UI_SCREEN_DUAL) ? VISIBLE_ROWS_DUAL : VISIBLE_ROWS_SINGLE;
}

static AppTab carousel_slot_tab(int slot) {
    return (AppTab)((g_tab_offset + slot) % TAB_COUNT);
}

static bool tab_is_visible_in_carousel(AppTab t) {
    for (int s = 0; s < CAROUSEL_SLOTS; s++) {
        if (carousel_slot_tab(s) == t) return true;
    }
    return false;
}

static void step_tab(int delta) {
    if (delta == 0) return;
    if (g_tab != TAB_EXIT) g_prev_tab = g_tab;
    if (delta > 0) {
        g_tab = (AppTab)((g_tab + 1) % TAB_COUNT);
        if (!tab_is_visible_in_carousel(g_tab)) {
            g_tab_offset = (g_tab_offset + 1) % TAB_COUNT;
        }
    } else {
        g_tab = (AppTab)((g_tab + TAB_COUNT - 1) % TAB_COUNT);
        if (!tab_is_visible_in_carousel(g_tab)) {
            g_tab_offset = (g_tab_offset + TAB_COUNT - 1) % TAB_COUNT;
        }
    }
}

static void select_tab_direct(AppTab target) {
    if (g_tab != TAB_EXIT && target == TAB_EXIT) {
        g_prev_tab = g_tab;
    }
    g_tab = target;
    if (!tab_is_visible_in_carousel(g_tab)) {
        g_tab_offset = (int)target;
    }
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

static bool is_rom_file(const char *name) {
    return ends_with_ci(name, ".gba");
}

static bool is_save_file(const char *name) {
    return ends_with_ci(name, ".sav") ||
           ends_with_ci(name, ".srm") ||
           ends_with_ci(name, ".dsv") ||
           ends_with_ci(name, ".raw") ||
           ends_with_ci(name, ".dat");
}

static int cmp_entries(const void *a, const void *b) {
    const FileEntry *fa = (const FileEntry *)a;
    const FileEntry *fb = (const FileEntry *)b;
    if (fa->is_dir != fb->is_dir) {
        return fa->is_dir ? -1 : 1;
    }
    /* Pin ROM/ first and saves/ second when browsing /murphysync/ */
    if (fa->is_dir && fb->is_dir) {
        bool a_rom = (strcasecmp(fa->name, "ROM") == 0);
        bool b_rom = (strcasecmp(fb->name, "ROM") == 0);
        if (a_rom != b_rom) return a_rom ? -1 : 1;
        bool a_sav = (strcasecmp(fa->name, "saves") == 0);
        bool b_sav = (strcasecmp(fb->name, "saves") == 0);
        if (a_sav != b_sav) return a_sav ? -1 : 1;
    }
    return strcasecmp(fa->name, fb->name);
}

static void format_size_badge(uint32_t sz, char *out, int out_len) {
    if (sz >= 1024U * 1024U) {
        snprintf(out, (size_t)out_len, "%luMB", (unsigned long)(sz >> 20));
    } else if (sz >= 1024U) {
        snprintf(out, (size_t)out_len, "%luKB", (unsigned long)(sz >> 10));
    } else {
        snprintf(out, (size_t)out_len, "%luB", (unsigned long)sz);
    }
}

static void refresh_sd_free_space(void) {
    if (!g_fat_ok) {
        snprintf(g_sd_free_str, sizeof(g_sd_free_str), "ERR");
        return;
    }
    struct statvfs sv;
    memset(&sv, 0, sizeof(sv));
    if (statvfs(g_sd_root, &sv) == 0 && sv.f_frsize > 0) {
        uint64_t free_bytes = (uint64_t)sv.f_bavail * (uint64_t)sv.f_frsize;
        uint64_t free_mb = free_bytes / (1024ULL * 1024ULL);
        if (free_mb >= 1024ULL) {
            uint64_t gb_x10 = (free_mb * 10ULL) / 1024ULL;
            snprintf(g_sd_free_str, sizeof(g_sd_free_str), "%lu.%lu GB",
                     (unsigned long)(gb_x10 / 10ULL), (unsigned long)(gb_x10 % 10ULL));
        } else {
            snprintf(g_sd_free_str, sizeof(g_sd_free_str), "%lu MB", (unsigned long)free_mb);
        }
    } else {
        snprintf(g_sd_free_str, sizeof(g_sd_free_str), "OK");
    }
}

static void build_unique_backup_path(char *out_path, size_t out_len) {
    const char *prefix = (g_cart.rom_code[0] != '\0' && strcmp(g_cart.rom_code, "----") != 0)
                             ? g_cart.rom_code
                             : "CART";
    sd_path_enforce_dir(g_cfg.backup_dir, sizeof(g_cfg.backup_dir), g_sd_root, "ROM/backup/");
    struct stat st;
    snprintf(out_path, out_len, "%s%s_BAK.gba", g_cfg.backup_dir, prefix);
    if (stat(out_path, &st) != 0) {
        return;
    }
    for (int i = 1; i <= 99; i++) {
        snprintf(out_path, out_len, "%s%s_BAK%d.gba", g_cfg.backup_dir, prefix, i);
        if (stat(out_path, &st) != 0) {
            return;
        }
    }
}

static void build_unique_save_backup_path(char *out_path, size_t out_len, const char *code) {
    char bak_dir[MAX_PATH_LEN];
    sd_path_build(bak_dir, sizeof(bak_dir), g_sd_root, "saves/backup/");
    sd_ensure_dir(bak_dir);
    const char *prefix = (code && code[0] != '\0' && strcmp(code, "----") != 0) ? code : "SAVE";
    struct stat st;
    snprintf(out_path, out_len, "%s%s_BAK.sav", bak_dir, prefix);
    if (stat(out_path, &st) != 0) {
        return;
    }
    for (int i = 1; i <= 99; i++) {
        snprintf(out_path, out_len, "%s%s_BAK%d.sav", bak_dir, prefix, i);
        if (stat(out_path, &st) != 0) {
            return;
        }
    }
}

static void classify_active_cart(CartAnalysis *out) {
    memset(out, 0, sizeof(*out));
    snprintf(out->game_code, sizeof(out->game_code), "CART");
    snprintf(out->title, sizeof(out->title), "(Ninguno)");
    snprintf(out->class_short, sizeof(out->class_short), "%s", tr("Sin cartucho", "No cartridge"));
    snprintf(out->class_detail, sizeof(out->class_detail), "%s",
             g_is_dsi ? tr("DSi/XL: Inserta cartucho NDS en Slot-1", "DSi/XL: Insert NDS cart in Slot-1")
                      : tr("DS/DSL: Inserta cartucho GBA en Slot-2", "DS/DSL: Insert GBA cart in Slot-2"));
    snprintf(out->save_desc, sizeof(out->save_desc), "%s", tr("Sin save", "No save"));

    if (g_is_dsi) {
        /* DSi / DSi XL: Slot-1 NDS only (no GBA Slot-2 hardware) */
        if (g_diag.detected_slot != DIAG_SLOT_1_NDS) {
            return;
        }
        if (g_diag.is_flashcard_s1) {
            snprintf(out->class_short, sizeof(out->class_short), "%s", tr("Flashcart S1", "S1 Flashcart"));
            snprintf(out->class_detail, sizeof(out->class_detail), "%s",
                     tr("R4/Flashcart bloqueada en Slot-1", "R4/Flashcart blocked in Slot-1"));
            return;
        }
        out->cls = CART_CLS_NDS_SLOT1;
        out->present = true;
        out->is_nds = true;
        out->rom_writable = false;
        if (g_diag.game_id[0] != '\0' && strcmp(g_diag.game_id, "----") != 0) {
            snprintf(out->game_code, sizeof(out->game_code), "%.6s", g_diag.game_id);
        }
        snprintf(out->title, sizeof(out->title), "%.14s", g_diag.title);
        out->rom_size = (g_diag.rom_est_size >= 1024U * 1024U) ? g_diag.rom_est_size : (32U * 1024U * 1024U);

        bool is_fl = false;
        uint32_t nds_sz = slot1_nds_detect_save_size(&is_fl);
        if (nds_sz > 0U) {
            out->save_kind = SAVE_TGT_NDS_SPI;
            out->is_nds_flash = is_fl;
            out->save_size = nds_sz;
            snprintf(out->save_desc, sizeof(out->save_desc), "NDS SPI %s %luKB",
                     is_fl ? "Flash" : "EEPROM", (unsigned long)(nds_sz >> 10));
        } else {
            out->save_kind = SAVE_TGT_NONE;
            snprintf(out->save_desc, sizeof(out->save_desc), "%s", tr("SPI no detectado", "SPI not detected"));
        }
        snprintf(out->class_short, sizeof(out->class_short), "NDS Slot-1");
        snprintf(out->class_detail, sizeof(out->class_detail), "NDS S1 (%luMB) | %s",
                 (unsigned long)(out->rom_size >> 20), out->save_desc);
        return;
    }

    /* DS / DS Lite: NEVER target Slot-1 R4; ALWAYS analyze Slot-2 GBA */
    if (!g_cart.cart_present) {
        return;
    }

    out->present = true;
    out->is_nds = false;
    out->rom_writable = g_cart.writable;
    if (g_cart.rom_code[0] != '\0' && strcmp(g_cart.rom_code, "----") != 0) {
        snprintf(out->game_code, sizeof(out->game_code), "%.5s", g_cart.rom_code);
    }
    snprintf(out->title, sizeof(out->title), "%.14s", g_cart.rom_title);

    /* Standard automatic ROM capacity detection for any GBA cartridge size */
    if (g_diag.detected_slot == DIAG_SLOT_2_GBA && g_diag.rom_est_size >= 1024U * 1024U &&
        g_diag.rom_est_size <= 32U * 1024U * 1024U) {
        out->rom_size = g_diag.rom_est_size;
    } else {
        out->rom_size = slot2_smart_backup_size(&g_cart, 0U);
        if (out->rom_size < 1024U * 1024U) out->rom_size = 16U * 1024U * 1024U;
    }

    uint32_t bl_save_off = 0x00FC0000U;
    uint32_t bl_bak_off = 0x00FA0000U;
    bool bl_confirmed = g_cart.writable &&
                        slot2_detect_batteryless_save_offset(&g_cart, &bl_save_off, &bl_bak_off);
    g_cart_bl_detected = bl_confirmed;

    bool has_flash = (g_diag.save_hw == DIAG_SAVE_HW_FLASH1M || g_diag.save_hw == DIAG_SAVE_HW_FLASH512);
    bool has_sram = (g_diag.sram_retains_data ||
                     g_diag.save_hw == DIAG_SAVE_HW_SRAM_32K ||
                     g_diag.save_hw == DIAG_SAVE_HW_SRAM_64K);
    uint32_t sram_sz = (g_diag.save_hw == DIAG_SAVE_HW_SRAM_32K) ? 32768U : 65536U;

    if (!g_cart.writable) {
        /* Original Nintendo Mask ROM cartridge */
        out->cls = CART_CLS_GBA_ORIGINAL;
        if (has_flash) {
            out->save_kind = SAVE_TGT_GBA_FLASH;
            out->save_size = (g_diag.save_hw == DIAG_SAVE_HW_FLASH1M) ? 131072U : 65536U;
            snprintf(out->save_desc, sizeof(out->save_desc), "Flash %s",
                     out->save_size == 131072U ? "1M (128KB)" : "512K (64KB)");
        } else if (has_sram) {
            out->save_kind = SAVE_TGT_GBA_SRAM;
            out->save_size = sram_sz;
            snprintf(out->save_desc, sizeof(out->save_desc), "SRAM %luKB", (unsigned long)(sram_sz >> 10));
        } else {
            out->save_kind = SAVE_TGT_NONE;
            snprintf(out->save_desc, sizeof(out->save_desc), "%.24s", g_diag.save_hw_label);
        }
        snprintf(out->class_short, sizeof(out->class_short), "%s", tr("Original GBA", "Original GBA"));
        snprintf(out->class_detail, sizeof(out->class_detail), "%s (%luMB) | %s",
                 tr("Original", "Original"), (unsigned long)(out->rom_size >> 20), out->save_desc);
    } else if (!bl_confirmed && (has_flash || has_sram) && g_diag.storage_mode != DIAG_STORAGE_IN_ROM_REPRO) {
        /* Pirata Tipo 1: Repro NOR without RTC + dedicated save chip (SRAM or Flash) */
        out->cls = CART_CLS_GBA_REPRO_TYPE1;
        if (has_flash) {
            out->save_kind = SAVE_TGT_GBA_FLASH;
            out->save_size = (g_diag.save_hw == DIAG_SAVE_HW_FLASH1M) ? 131072U : 65536U;
            snprintf(out->save_desc, sizeof(out->save_desc), "Chip Flash %luKB", (unsigned long)(out->save_size >> 10));
        } else {
            out->save_kind = SAVE_TGT_GBA_SRAM;
            out->save_size = sram_sz;
            snprintf(out->save_desc, sizeof(out->save_desc), "Chip SRAM %luKB", (unsigned long)(sram_sz >> 10));
        }
        snprintf(out->class_short, sizeof(out->class_short), "%s", tr("Pirata T1 (Chip)", "Repro T1 (Chip)"));
        snprintf(out->class_detail, sizeof(out->class_detail), "%s | %s",
                 tr("Pirata T1: Sin RTC + Chip", "Repro T1: No RTC + Chip"), out->save_desc);
    } else {
        /* Pirata Tipo 2: Repro NOR without RTC and without dedicated save chip (saves inside ROM) */
        out->cls = CART_CLS_GBA_REPRO_TYPE2;
        out->save_kind = SAVE_TGT_GBA_NOR;
        out->save_off = bl_save_off;
        out->backup_off = bl_bak_off;
        out->save_size = 131072U;
        snprintf(out->save_desc, sizeof(out->save_desc), "NOR En-ROM 128KB");
        snprintf(out->class_short, sizeof(out->class_short), "%s", tr("Pirata T2 (En ROM)", "Repro T2 (In-ROM)"));
        snprintf(out->class_detail, sizeof(out->class_detail), "%s",
                 tr("Pirata T2: Sin RTC, guarda en ROM", "Repro T2: No RTC, saves in ROM"));
    }
}

static void refresh_cart_probe(void) {
    if (g_is_dsi) {
        memset(&g_cart, 0, sizeof(g_cart));
        snprintf(g_cart.chip_name, sizeof(g_cart.chip_name), "N/A (DSi/XL)");
        snprintf(g_cart.rom_title, sizeof(g_cart.rom_title), "SIN SLOT-2");
        snprintf(g_cart.rom_code, sizeof(g_cart.rom_code), "----");
        g_cart_bl_detected = false;
        cart_diag_run(&g_diag, DIAG_SLOT_PREF_SLOT1, NULL);
    } else {
        /* DS / DS Lite: NEVER touch Slot-1 R4; inspect Slot-2 GBA directly */
        slot2_probe_cart(&g_cart);
        g_cart_bl_detected = g_cart.writable &&
                             slot2_detect_batteryless_save_offset(&g_cart, NULL, NULL);
        cart_diag_run(&g_diag, DIAG_SLOT_PREF_SLOT2, &g_cart);
    }
    classify_active_cart(&g_cart_info);
}

static void analyze_save_inject_target(const char *full_path, uint32_t raw_size, SaveInjectPlan *plan) {
    memset(plan, 0, sizeof(*plan));
    plan->payload_size = save_file_effective_size(full_path, raw_size, &plan->is_dsv);

    /* Console-aware live scan: DSi/XL targets Slot-1 NDS; DS/DSL targets Slot-2 GBA only */
    refresh_cart_probe();

    snprintf(plan->cart_code, sizeof(plan->cart_code), "%.7s", g_cart_info.game_code);

    if (!g_cart_info.present) {
        plan->kind = SAVE_TGT_NONE;
        plan->writable = false;
        snprintf(plan->cart_line, sizeof(plan->cart_line), "%s",
                 g_is_dsi
                     ? (g_diag.is_flashcard_s1
                            ? tr("BLOQUEADO: Slot-1 ocupado por R4", "BLOCKED: Slot-1 holds R4 flashcart")
                            : tr("DSi/XL: SIN CARTUCHO NDS EN SLOT-1", "DSi/XL: NO NDS CART IN SLOT-1"))
                     : tr("DS/DSL: SIN CARTUCHO GBA EN SLOT-2", "DS/DSL: NO GBA CART IN SLOT-2"));
        snprintf(plan->target_line, sizeof(plan->target_line), "%s",
                 tr("BLOQUEADO: Inserta un cartucho valido", "BLOCKED: Insert a valid cartridge"));
        snprintf(plan->warn_line, sizeof(plan->warn_line), "%s",
                 g_is_dsi
                     ? tr("DSi no tiene Slot-2; usa Slot-1 NDS", "DSi has no Slot-2; use Slot-1 NDS")
                     : tr("DS/DSL ignora R4; inserta GBA en Slot-2", "DS/DSL skips R4; insert GBA in Slot-2"));
        return;
    }

    snprintf(plan->cart_line, sizeof(plan->cart_line), "%s: %.11s (%s) | %s",
             g_cart_info.is_nds ? "NDS S1" : "GBA S2",
             g_cart_info.title, plan->cart_code, g_cart_info.class_short);

    plan->kind = g_cart_info.save_kind;
    plan->is_nds_flash = g_cart_info.is_nds_flash;
    plan->save_off = g_cart_info.save_off;
    plan->backup_off = g_cart_info.backup_off;
    plan->target_size = g_cart_info.save_size;

    if (plan->kind == SAVE_TGT_GBA_NOR) {
        plan->writable = true;
        snprintf(plan->target_line, sizeof(plan->target_line),
                 "Dest: NOR ROM 0x%08lX (128KB)", (unsigned long)(0x08000000U + plan->save_off));
        snprintf(plan->warn_line, sizeof(plan->warn_line), "%s",
                 tr("Pirata T2 (En ROM): Bak -> Borr -> Grab", "Repro T2 (In-ROM): Bak -> Wipe -> Write"));
    } else if (plan->kind == SAVE_TGT_GBA_FLASH) {
        plan->writable = true;
        snprintf(plan->target_line, sizeof(plan->target_line),
                 "Dest: GBA Flash %s", plan->target_size == 131072U ? "1M (128KB)" : "512K (64KB)");
        snprintf(plan->warn_line, sizeof(plan->warn_line), "%s",
                 tr("Chip Flash dedicado: Bak -> Borr -> Grab", "Dedicated Flash: Bak -> Wipe -> Write"));
    } else if (plan->kind == SAVE_TGT_GBA_SRAM) {
        plan->writable = true;
        snprintf(plan->target_line, sizeof(plan->target_line), "Dest: GBA SRAM 64KB (0x0A000000)");
        snprintf(plan->warn_line, sizeof(plan->warn_line), "%s",
                 tr("Chip SRAM dedicado: Bak -> Borr -> Grab", "Dedicated SRAM: Bak -> Wipe -> Write"));
    } else if (plan->kind == SAVE_TGT_NDS_SPI) {
        plan->writable = true;
        snprintf(plan->target_line, sizeof(plan->target_line),
                 "Dest: NDS SPI %s (%luKB)",
                 plan->is_nds_flash ? "Flash" : "EEPROM", (unsigned long)(plan->target_size >> 10));
        snprintf(plan->warn_line, sizeof(plan->warn_line), "%s",
                 tr("NDS Slot-1 SPI: Bak -> Borr -> Grab", "NDS Slot-1 SPI: Bak -> Wipe -> Write"));
    } else {
        plan->writable = false;
        snprintf(plan->target_line, sizeof(plan->target_line), "%s",
                 tr("BLOQUEADO: Sin memoria save escribible", "BLOCKED: No writable save memory"));
        snprintf(plan->warn_line, sizeof(plan->warn_line), "%s",
                 tr("Chip EEPROM/solo lectura o sin contacto", "Unsupported EEPROM/RO or bad contact"));
    }

    /* Size sanity check notice */
    if (plan->writable && plan->payload_size == 0U) {
        plan->writable = false;
        snprintf(plan->target_line, sizeof(plan->target_line), "%s",
                 tr("BLOQUEADO: Archivo de partida vacio", "BLOCKED: Save file is empty"));
    } else if (plan->writable && plan->payload_size > plan->target_size) {
        snprintf(plan->warn_line, sizeof(plan->warn_line),
                 tr("Aviso: %luKB > %luKB (recortado seguro)", "Note: %luKB > %luKB (safe cap)"),
                 (unsigned long)(plan->payload_size >> 10), (unsigned long)(plan->target_size >> 10));
    } else if (plan->writable && plan->payload_size < plan->target_size &&
               plan->kind == SAVE_TGT_GBA_NOR && plan->payload_size == 65536U) {
        snprintf(plan->warn_line, sizeof(plan->warn_line), "%s",
                 tr("Aviso: Save 64KB -> NOR 128KB (PKMN=128K)", "Note: 64KB save -> 128KB NOR"));
    }
}

static void clamp_scroll(int *sel, int *scroll, int count) {
    int vr = visible_rows_now();
    if (count <= 0) {
        *sel = 0;
        *scroll = 0;
        return;
    }
    if (*sel < 0) *sel = 0;
    if (*sel >= count) *sel = count - 1;
    if (*sel < *scroll) *scroll = *sel;
    if (*sel >= *scroll + vr) *scroll = *sel - vr + 1;
    if (*scroll < 0) *scroll = 0;
}

static void load_directory(const char *ext_filter) {
    g_file_count = 0;
    g_sel = 0;
    g_scroll = 0;
    if (!g_fat_ok) return;

    sd_path_enforce_dir(g_cwd, sizeof(g_cwd), g_sd_root, "ROM/");
    DIR *dir = opendir(g_cwd);
    if (!dir) {
        sd_path_build(g_cwd, sizeof(g_cwd), g_sd_root, "ROM/");
        sd_ensure_dir(g_cwd);
        dir = opendir(g_cwd);
        if (!dir) return;
    }

    char app_root[MAX_PATH_LEN];
    sd_path_build(app_root, sizeof(app_root), g_sd_root, "");
    if (strcmp(g_cwd, app_root) != 0) {
        snprintf(g_files[g_file_count].name, sizeof(g_files[0].name), "..");
        g_files[g_file_count].size = 0;
        g_files[g_file_count].is_dir = true;
        g_file_count++;
    }

    struct dirent *ent;
    char full_path[MAX_PATH_LEN + 260];
    while ((ent = readdir(dir)) != NULL && g_file_count < MAX_FILES) {
        if (ent->d_name[0] == '.') continue;
        snprintf(full_path, sizeof(full_path), "%s%.255s", g_cwd, ent->d_name);
        struct stat st;
        if (stat(full_path, &st) != 0) continue;

        bool is_dir = S_ISDIR(st.st_mode);
        if (!is_dir && ext_filter != NULL) {
            if (strcmp(ext_filter, FLASH_BROWSE_FILTER) == 0) {
                if (!is_rom_file(ent->d_name) && !is_save_file(ent->d_name)) {
                    continue;
                }
            } else if (!ends_with_ci(ent->d_name, ext_filter)) {
                continue;
            }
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
    refresh_sd_free_space();
}

static void go_parent_dir(const char *ext_filter) {
    char app_root[MAX_PATH_LEN];
    sd_path_build(app_root, sizeof(app_root), g_sd_root, "");
    if (strcmp(g_cwd, app_root) == 0) {
        return; /* Keep browser strictly inside /murphysync/ */
    }
    size_t len = strlen(g_cwd);
    if (len > 1 && g_cwd[len - 1] == '/') {
        g_cwd[--len] = '\0';
    }
    char *slash = strrchr(g_cwd, '/');
    if (slash) {
        slash[1] = '\0';
    }
    sd_path_enforce_dir(g_cwd, sizeof(g_cwd), g_sd_root, "");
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

static void export_diag_txt_now(bool from_auto) {
    if (!g_fat_ok) {
        snprintf(g_status_title, sizeof(g_status_title), "%s",
                 tr("ERROR EXPORTANDO .TXT", "TXT EXPORT ERROR"));
        snprintf(g_status_line1, sizeof(g_status_line1), "%s",
                 tr("MicroSD no disponible (DLDI).", "MicroSD not mounted (DLDI)."));
        snprintf(g_status_line2, sizeof(g_status_line2), "/murphysync/diag/");
        g_status_col = COL_RED;
        return;
    }
    char saved_path[MAX_PATH_LEN];
    char err[64] = "";
    bool ok = report_writer_save_txt(
        &g_diag, g_sd_root, g_cfg.diag_dir,
        saved_path, sizeof(saved_path), err, sizeof(err)
    );
    if (ok) {
        snprintf(g_last_diag_txt, sizeof(g_last_diag_txt), "%s", saved_path);
        refresh_sd_free_space();
        snprintf(g_status_title, sizeof(g_status_title), "%s",
                 from_auto ? tr("DIAG OK + REPORTE .TXT GUARDADO", "DIAG OK + .TXT REPORT SAVED")
                           : tr("REPORTE .TXT EXPORTADO OK", "DIAG .TXT REPORT EXPORTED"));
        snprintf(g_status_line1, sizeof(g_status_line1), "%.*s",
                 (int)(sizeof(g_status_line1) - 1), g_diag.summary);
        snprintf(g_status_line2, sizeof(g_status_line2), "%.*s",
                 (int)(sizeof(g_status_line2) - 1), sd_path_short(saved_path));
        g_status_col = COL_GREEN;
    } else {
        snprintf(g_status_title, sizeof(g_status_title), "%s",
                 tr("DIAG OK (ERROR AL GUARDAR .TXT)", "DIAG OK (TXT SAVE FAILED)"));
        snprintf(g_status_line1, sizeof(g_status_line1), "%.*s",
                 (int)(sizeof(g_status_line1) - 1), g_diag.summary);
        snprintf(g_status_line2, sizeof(g_status_line2), "%.*s",
                 (int)(sizeof(g_status_line2) - 1), err[0] ? err : "Error SD");
        g_status_col = COL_RED;
    }
}

static void run_full_cart_diagnostic(bool auto_export_txt) {
    DiagSlotPref pref = g_is_dsi ? DIAG_SLOT_PREF_SLOT1 : g_diag_slot_pref;
    cart_diag_run(&g_diag, pref, NULL);
    g_diag_has_run = true;
    if (!g_is_dsi && g_diag.detected_slot == DIAG_SLOT_2_GBA) {
        g_cart = g_diag.s2_info;
        g_cart_bl_detected = g_cart.writable &&
                             slot2_detect_batteryless_save_offset(&g_cart, NULL, NULL);
    }
    classify_active_cart(&g_cart_info);
    if (auto_export_txt) {
        export_diag_txt_now(true);
    }
}

static void draw_tab_icon(uint16_t *fb, AppTab t, int cx, int cy, bool active) {
    if (t == TAB_FLASH) {
        ui_draw_sprite(fb, cx - MG_TAB_GRAB_W / 2, cy - 1, MG_TAB_GRAB_W, MG_TAB_GRAB_H, mg_tab_grab);
    } else if (t == TAB_DUMP) {
        ui_draw_sprite(fb, cx - MG_TAB_EXTR_W / 2, cy - 1, MG_TAB_EXTR_W, MG_TAB_EXTR_H, mg_tab_extr);
    } else if (t == TAB_DIAG) {
        ui_draw_sprite(fb, cx - MG_TAB_DIAG_W / 2, cy - 1, MG_TAB_DIAG_W, MG_TAB_DIAG_H, mg_tab_diag);
    } else if (t == TAB_CONF) {
        ui_draw_sprite(fb, cx - MG_ICON_GEAR_W / 2, cy - 1, MG_ICON_GEAR_W, MG_ICON_GEAR_H, mg_icon_gear);
    } else {
        ui_draw_glyph_power(fb, cx - 8, cy, active ? MG_RGB(255, 138, 150) : COL_RED);
    }
}

/* Draw the Murphy Games cyclic 5-slot carousel onto `fb` */
static void draw_carousel(uint16_t *fb, int top_y, int tile_h, bool compact) {
    int lr_y = top_y + (tile_h - 11) / 2;
    ui_draw_glyph_lr(fb, 4, lr_y, 'L');
    if (!compact) {
        ui_draw_glyph_arrow(fb, 17, lr_y + 2, false, COL_CYAN);
    }
    ui_draw_glyph_lr(fb, 239, lr_y, 'R');

    for (int s = 0; s < CAROUSEL_SLOTS; s++) {
        AppTab t = carousel_slot_tab(s);
        int tx = 22 + s * 43;
        int tw = 40;
        bool active = (g_tab == t);
        bool is_exit_act = (active && t == TAB_EXIT);

        ui_fill_vgrad(fb, tx + 1, top_y + 1, tw - 2, tile_h - 2,
                      is_exit_act ? MG_RGB(116, 28, 46) : (active ? COL_TAB_ACT_T : COL_TAB_IDLE_T),
                      is_exit_act ? MG_RGB(72, 18, 32)  : (active ? COL_TAB_ACT_B : COL_TAB_IDLE_B));
        uint16_t tile_bdr = is_exit_act ? COL_RED : (active ? COL_CYAN_GLOW : COL_BORDER_DIM);
        ui_draw_rect(fb, tx, top_y, tw, tile_h, tile_bdr);
        if (active) {
            ui_draw_rect(fb, tx + 1, top_y + 1, tw - 2, tile_h - 2, tile_bdr);
        }

        const char *lbl = tab_label(t);
        int lbl_w = (int)strlen(lbl) * 6;
        if (!compact) {
            draw_tab_icon(fb, t, tx + tw / 2, top_y + 5, active);
            ui_draw_text_compact(fb, tx + (tw - lbl_w) / 2, top_y + 27, lbl,
                                 active ? COL_WHITE : COL_TEXT_SOFT);
        } else {
            ui_draw_text_compact(fb, tx + (tw - lbl_w) / 2, top_y + (tile_h - 7) / 2, lbl,
                                 active ? COL_WHITE : COL_TEXT_SOFT);
        }
    }
}

/* Draw the graphical bottom action bar (SALIR matches reference DS photo exactly) */
static void draw_bottom_action_bar(uint16_t *fb) {
    if (g_tab == TAB_EXIT) {
        ui_draw_panel(fb, 6, 164, 76, 22, COL_PANEL_DARK, COL_ORANGE_BDR);
        ui_draw_glyph_face_btn(fb, 11, 169, 'A', mg_btn_a);
        ui_draw_text_compact(fb, 26, 171, tr("EJECUTAR", "EXECUTE"), COL_WHITE);

        ui_draw_panel(fb, 86, 164, 68, 22, COL_PANEL_DARK, COL_BLUE_BDR);
        ui_draw_glyph_face_btn(fb, 91, 169, 'B', mg_btn_b);
        ui_draw_text_compact(fb, 106, 171, tr("VOLVER", "BACK"), COL_WHITE);

        ui_draw_glyph_arrow(fb, 194, 172, false, COL_CYAN);
        ui_draw_glyph_lr(fb, 200, 169, 'L');
        char pg[28];
        snprintf(pg, sizeof(pg), "%d/%d", (int)g_tab + 1, TAB_COUNT);
        int pg_w = (int)strlen(pg) * 6;
        ui_draw_text_compact(fb, 224 - pg_w / 2, 171, pg, COL_CYAN);
        ui_draw_glyph_lr(fb, 234, 169, 'R');
        ui_draw_glyph_arrow(fb, 248, 172, true, COL_CYAN);
        return;
    }

    const char *a_lbl =
        g_tab == TAB_FLASH ? tr("GRABAR", "FLASH") :
        g_tab == TAB_DUMP  ? tr("EJEC.", "ACTION") :
        g_tab == TAB_DIAG  ? tr("EJEC.", "ACTION") :
                             tr("CAMBIAR", "CHANGE");

    const char *x_lbl =
        g_tab == TAB_FLASH ? tr("BORRAR", "ERASE") :
        g_tab == TAB_DIAG  ? tr("ESCAN", "SCAN") :
        g_tab == TAB_CONF  ? tr("GUIA", "GUIDE") :
                             tr("ANALIZ", "SCAN");

    const char *y_lbl =
        g_tab == TAB_DIAG ? "TXT" :
        g_tab == TAB_CONF ? "DIR" : "SD";

    ui_draw_panel(fb, 6, 164, 72, 22, COL_PANEL_DARK, COL_ORANGE_BDR);
    ui_draw_glyph_face_btn(fb, 11, 169, 'A', mg_btn_a);
    ui_draw_text_compact(fb, 26, 171, a_lbl, COL_WHITE);

    ui_draw_panel(fb, 82, 164, 66, 22, COL_PANEL_DARK,
                  g_tab == TAB_FLASH ? COL_RED : COL_GREEN_BDR);
    ui_draw_glyph_face_btn(fb, 87, 169, 'X', mg_btn_x);
    ui_draw_text_compact(fb, 102, 171, x_lbl, g_tab == TAB_FLASH ? COL_YELLOW : COL_WHITE);

    ui_draw_panel(fb, 152, 164, 48, 22, COL_PANEL_DARK, COL_PURPLE_BDR);
    ui_draw_glyph_face_btn(fb, 156, 169, 'Y', mg_btn_y);
    ui_draw_text_compact(fb, 171, 171, y_lbl, COL_WHITE);

    ui_draw_glyph_lr(fb, 206, 164, 'L');
    ui_draw_glyph_lr(fb, 235, 164, 'R');
    ui_draw_glyph_arrow(fb, 205, 178, false, COL_CYAN);
    ui_draw_glyph_arrow(fb, 244, 178, true, COL_CYAN);

    char pg[28];
    snprintf(pg, sizeof(pg), "%d/%d", (int)g_tab + 1, TAB_COUNT);
    int pg_w = (int)strlen(pg) * 6;
    ui_draw_text_compact(fb, 227 - pg_w / 2, 178, pg, COL_CYAN);
}

static void draw_module_panel(uint16_t *fb, int py, int ph, bool single_screen) {
    int hdr_h = single_screen ? 13 : 16;
    int list_y = py + hdr_h + (single_screen ? 2 : 3);
    int vr = single_screen ? VISIBLE_ROWS_SINGLE : VISIBLE_ROWS_DUAL;
    int row_step = 17;

    bool is_exit = (g_tab == TAB_EXIT);
    ui_draw_panel(fb, 6, py, 244, ph, COL_PANEL_DARK, is_exit ? COL_RED : COL_BORDER);
    ui_fill_rect(fb, 7, py + 1, 242, hdr_h, is_exit ? MG_RGB(88, 24, 38) : COL_HEADER_BAR);

    int hdr_ty = py + (single_screen ? 3 : 5);
    char hdr[64];

    if (g_tab == TAB_FLASH) {
        snprintf(hdr, sizeof(hdr), "%s (%d) | %.*s",
                 tr("GRABAR", "FLASH"), g_file_count, 20, sd_path_short(g_cwd));
        ui_draw_text_compact_clip(fb, 11, hdr_ty, hdr, 39, COL_WHITE);

        if (!g_fat_ok) {
            ui_draw_text_compact(fb, 14, list_y + 18,
                                 tr("ERROR: No se monto la microSD (DLDI)", "ERROR: Failed to mount SD (DLDI)"), COL_RED);
        } else if (g_file_count == 0) {
            ui_draw_text_compact(fb, 14, list_y + 14,
                                 tr("No hay archivos .gba ni .sav aqui.", "No .gba or .sav files here."), COL_YELLOW);
            ui_draw_text_compact(fb, 14, list_y + 28,
                                 tr("Usa /murphysync/ROM/ o /saves/", "Use /murphysync/ROM/ or /saves/"), COL_TEXT_SOFT);
            ui_draw_glyph_face_btn(fb, 14, list_y + 42, 'Y', mg_btn_y);
            ui_draw_text_compact(fb, 30, list_y + 44,
                                 tr("Actualizar lista de la SD", "Refresh microSD folder"), COL_CYAN);
        } else {
            clamp_scroll(&g_sel, &g_scroll, g_file_count);
            for (int r = 0; r < vr; r++) {
                int idx = g_scroll + r;
                if (idx >= g_file_count) break;
                int ry = list_y + r * row_step;
                bool sel = (idx == g_sel);
                bool is_sav = (!g_files[idx].is_dir && is_save_file(g_files[idx].name));
                if (sel) {
                    ui_fill_vgrad(fb, 9, ry, 238, 16, COL_ROW_SEL_T, COL_ROW_SEL_B);
                    ui_draw_rect(fb, 9, ry, 238, 16, COL_CYAN_GLOW);
                }
                if (g_files[idx].is_dir) {
                    ui_draw_sprite(fb, 11, ry, MG_ICON_DIR_W, MG_ICON_DIR_H, mg_icon_dir);
                } else if (is_sav) {
                    ui_draw_sprite(fb, 11, ry, MG_ICON_SD_W, MG_ICON_SD_H, mg_icon_sd);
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
                    g_files[idx].is_dir ? COL_ORANGE_BDR : (is_sav ? COL_PURPLE_BDR : COL_GREEN_BDR),
                    g_files[idx].is_dir ? COL_YELLOW : (is_sav ? COL_CYAN : COL_GREEN)
                );
            }
        }
    } else if (g_tab == TAB_DUMP) {
        snprintf(hdr, sizeof(hdr), "%s | %s | %s",
                 g_is_dsi ? "S1:NDS" : "S2:GBA",
                 g_cart_info.class_short,
                 g_cart_info.present ? g_cart_info.game_code : "--");
        ui_draw_text_compact_clip(fb, 11, hdr_ty, hdr, 39, COL_WHITE);
        int step = single_screen ? 17 : 18;
        for (int r = 0; r < DUMP_ITEM_COUNT; r++) {
            int ry = list_y + r * step;
            bool sel = (r == g_dump_sel);
            if (sel) {
                ui_fill_vgrad(fb, 9, ry, 238, 16, COL_ROW_SEL_T, COL_ROW_SEL_B);
                ui_draw_rect(fb, 9, ry, 238, 16, COL_CYAN_GLOW);
            }
            if (r == 0) {
                ui_draw_sprite(fb, 11, ry, MG_ICON_CART_W, MG_ICON_CART_H, mg_icon_cart);
            } else if (r == 1 || r == 2) {
                ui_draw_sprite(fb, 11, ry, MG_ICON_SD_W, MG_ICON_SD_H, mg_icon_sd);
            } else {
                ui_draw_sprite(fb, 11, ry, MG_ICON_GEAR_W, MG_ICON_GEAR_H, mg_icon_gear);
            }
            ui_draw_text_compact_clip(fb, 30, ry + 4, dump_opt_label(r), 28, sel ? COL_WHITE : COL_TEXT_SOFT);

            char badge[12];
            badge[0] = '\0';
            uint16_t b_bdr = COL_BORDER_DIM;
            uint16_t b_col = COL_TEXT_SOFT;
            if (r == 0) {
                if (g_cart_info.present) {
                    format_size_badge(g_cart_info.rom_size, badge, sizeof(badge));
                    b_bdr = COL_GREEN_BDR;
                    b_col = COL_GREEN;
                } else {
                    snprintf(badge, sizeof(badge), "--");
                }
            } else if (r == 1 || r == 2) {
                if (g_cart_info.save_kind != SAVE_TGT_NONE) {
                    format_size_badge(g_cart_info.save_size, badge, sizeof(badge));
                    b_bdr = COL_PURPLE_BDR;
                    b_col = COL_CYAN;
                } else {
                    snprintf(badge, sizeof(badge), "N/A");
                }
            } else {
                snprintf(badge, sizeof(badge), "SCAN");
                b_bdr = COL_BLUE_BDR;
                b_col = COL_CYAN;
            }
            ui_draw_badge(fb, 203, ry + 2, 41, 12, badge, COL_PANEL_DARK, b_bdr, b_col);
        }
        if (!single_screen) {
            ui_draw_text_compact_clip(fb, 11, py + ph - 14, g_cart_info.class_detail, 39,
                                      g_cart_info.present ? COL_YELLOW : COL_RED);
        }
    } else if (g_tab == TAB_DIAG) {
        const char *det_tag =
            g_diag.detected_slot == DIAG_SLOT_2_GBA ? "S2:GBA" :
            g_diag.detected_slot == DIAG_SLOT_1_NDS ? "S1:NDS" : "SIN CART";
        snprintf(hdr, sizeof(hdr), "DIAG (%d/%d) | %s | %s",
                 g_diag_sel + 1, DIAG_ITEM_COUNT, det_tag, g_diag.game_id);
        ui_draw_text_compact_clip(fb, 11, hdr_ty, hdr, 39, COL_WHITE);
        clamp_scroll(&g_diag_sel, &g_diag_scroll, DIAG_ITEM_COUNT);

        for (int r = 0; r < vr; r++) {
            int idx = g_diag_scroll + r;
            if (idx >= DIAG_ITEM_COUNT) break;
            int ry = list_y + r * row_step;
            bool sel = (idx == g_diag_sel);
            if (sel) {
                ui_fill_vgrad(fb, 9, ry, 238, 16, COL_ROW_SEL_T, COL_ROW_SEL_B);
                ui_draw_rect(fb, 9, ry, 238, 16, COL_CYAN_GLOW);
            }

            const char *lbl = "";
            char val[36];
            val[0] = '\0';
            uint16_t vcol = COL_CYAN;

            switch (idx) {
                case 0:
                    lbl = tr("Ranura / Slot", "Slot Target");
                    snprintf(val, sizeof(val), "%s", diag_pref_label(g_diag_slot_pref));
                    vcol = COL_CYAN;
                    break;
                case 1:
                    lbl = tr("Re-escanear + .TXT", "Re-scan + .TXT");
                    snprintf(val, sizeof(val), "%s", tr("Iniciar", "Start"));
                    vcol = COL_GREEN;
                    break;
                case 2:
                    lbl = tr("Exportar informe", "Export Report");
                    snprintf(val, sizeof(val), "diag/*.txt");
                    vcol = COL_YELLOW;
                    break;
                case 3:
                    lbl = tr("Cabecera / CRC", "Header / CRC");
                    if (!g_diag.cart_present) {
                        snprintf(val, sizeof(val), "%s", tr("Sin cartucho", "No cart"));
                        vcol = COL_RED;
                    } else {
                        snprintf(val, sizeof(val), "L:%s C:%s %s",
                                 g_diag.nintendo_logo_ok ? "OK" : "ERR",
                                 g_diag.checksum_ok ? "OK" : "ERR",
                                 g_diag.maker_code);
                        vcol = g_diag.rom_header_valid ? COL_GREEN : COL_RED;
                    }
                    break;
                case 4:
                    lbl = tr("ROM / Tamano", "ROM / Size");
                    if (!g_diag.cart_present) {
                        snprintf(val, sizeof(val), "--");
                        vcol = COL_TEXT_SOFT;
                    } else {
                        snprintf(val, sizeof(val), "%luMB %s",
                                 (unsigned long)(g_diag.rom_est_size >> 20),
                                 g_diag.s2_info.writable ? "NOR-RW" : "RO");
                        vcol = g_diag.s2_info.writable ? COL_YELLOW : COL_GREEN;
                    }
                    break;
                case 5:
                    lbl = tr("Guardado", "Save Mode");
                    if (g_diag.storage_mode == DIAG_STORAGE_IN_ROM_REPRO) {
                        snprintf(val, sizeof(val), "%s", tr("EN ROM (.gba)", "IN ROM (.gba)"));
                        vcol = COL_YELLOW;
                    } else if (g_diag.storage_mode == DIAG_STORAGE_SRAM_PATCHED) {
                        snprintf(val, sizeof(val), "SRAM Repro");
                        vcol = COL_YELLOW;
                    } else if (g_diag.storage_mode == DIAG_STORAGE_DEDICATED) {
                        snprintf(val, sizeof(val), "%.*s", 16, g_diag.save_hw_label);
                        vcol = COL_GREEN;
                    } else {
                        snprintf(val, sizeof(val), "%s", tr("Sin chip", "No chip"));
                        vcol = COL_RED;
                    }
                    break;
                case 6:
                    lbl = tr("Reloj RTC", "RTC Clock");
                    if (g_diag.rtc_status == DIAG_RTC_PRESENT_OK) {
                        snprintf(val, sizeof(val), "%s", tr("OK (S-3511A)", "OK (S-3511A)"));
                        vcol = COL_GREEN;
                    } else if (g_diag.rtc_status == DIAG_RTC_BATTERY_DEAD) {
                        snprintf(val, sizeof(val), "%s", tr("Pila agotada", "Dead battery"));
                        vcol = COL_RED;
                    } else if (g_diag.rtc_status == DIAG_RTC_ABSENT) {
                        snprintf(val, sizeof(val), "%s", tr("Ausente (PCB)", "Absent (PCB)"));
                        vcol = g_diag.game_uses_rtc ? COL_YELLOW : COL_TEXT_SOFT;
                    } else if (g_diag.rtc_status == DIAG_RTC_INACCESSIBLE) {
                        snprintf(val, sizeof(val), "%s", tr("Inaccesible", "Unreachable"));
                        vcol = COL_RED;
                    } else {
                        snprintf(val, sizeof(val), "%s", tr("Reloj DS", "DS Clock"));
                        vcol = COL_CYAN;
                    }
                    break;
                default:
                    lbl = tr("Alertas y Guia", "Alerts & Guide");
                    snprintf(val, sizeof(val), "%d %s", g_diag.alert_count, tr("ver", "view"));
                    vcol = (g_diag.alert_count > 0) ? COL_YELLOW : COL_GREEN;
                    break;
            }

            ui_draw_text_compact_clip(fb, 13, ry + 4, lbl, 18, sel ? COL_WHITE : COL_TEXT_SOFT);
            int vw = (int)strlen(val) * 6;
            int vx = 236 - vw;
            if (vx < 126) vx = 126;
            ui_draw_text_compact_clip(fb, vx, ry + 4, val, 18, vcol);
            ui_draw_glyph_arrow(fb, 240, ry + 4, true, sel ? COL_WHITE : COL_BORDER);
        }
    } else if (g_tab == TAB_CONF) {
        snprintf(hdr, sizeof(hdr), "%s (%d/%d) | /murphysync/",
                 tr("CONFIGURACION", "SETTINGS"), g_conf_sel + 1, CONF_ITEM_COUNT);
        ui_draw_text_compact_clip(fb, 11, hdr_ty, hdr, 39, COL_WHITE);
        clamp_scroll(&g_conf_sel, &g_conf_scroll, CONF_ITEM_COUNT);

        const char *screen_val =
            g_cfg.screen_mode == UI_SCREEN_DUAL        ? tr("Dual", "Dual") :
            g_cfg.screen_mode == UI_SCREEN_BOTTOM_ONLY ? tr("Inferior", "Bottom") :
                                                         tr("Superior", "Top");

        bool need_force = (!g_cart.writable && g_cart.cart_present);

        for (int r = 0; r < vr; r++) {
            int idx = g_conf_scroll + r;
            if (idx >= CONF_ITEM_COUNT) break;
            int ry = list_y + r * row_step;
            bool sel = (idx == g_conf_sel);
            if (sel) {
                ui_fill_vgrad(fb, 9, ry, 238, 16, COL_ROW_SEL_T, COL_ROW_SEL_B);
                ui_draw_rect(fb, 9, ry, 238, 16, COL_CYAN_GLOW);
            }

            const char *lbl = "";
            char val[32];
            val[0] = '\0';
            uint16_t vcol = COL_CYAN;

            switch (idx) {
                case 0:
                    lbl = tr("Carpeta saves", "Save folder");
                    snprintf(val, sizeof(val), "%.*s", 17, sd_path_short(g_cfg.save_dir));
                    vcol = COL_GREEN;
                    break;
                case 1:
                    lbl = tr("Carpeta volcados", "Dump folder");
                    snprintf(val, sizeof(val), "%.*s", 17, sd_path_short(g_cfg.dump_dir));
                    vcol = COL_GREEN;
                    break;
                case 2:
                    lbl = tr("Modo pantalla", "Screen mode");
                    snprintf(val, sizeof(val), "%s", screen_val);
                    vcol = COL_CYAN;
                    break;
                case 3:
                    lbl = tr("Modo daltonico", "Colorblind");
                    snprintf(val, sizeof(val), "%s", g_cfg.colorblind ? "Okabe-Ito" : "OFF");
                    vcol = g_cfg.colorblind ? COL_YELLOW : COL_TEXT_SOFT;
                    break;
                case 4:
                    lbl = tr("Idioma", "Language");
                    snprintf(val, sizeof(val), "%s", g_cfg.lang == APP_LANG_EN ? "English" : "Espanol");
                    vcol = COL_CYAN;
                    break;
                case 5:
                    lbl = need_force ? tr("Forzar Spansion", "Force Spansion") : tr("Diagnostico NOR", "Slot-2 NOR");
                    snprintf(val, sizeof(val), "%s", need_force ? "227E 16MB" : tr("Abrir", "Open"));
                    vcol = need_force ? COL_YELLOW : COL_CYAN;
                    break;
                case 6:
                    lbl = tr("Guia de modulos", "User Guide");
                    snprintf(val, sizeof(val), "%s", tr("Ver", "View"));
                    vcol = COL_GREEN;
                    break;
                default:
                    lbl = tr("Version / Acerca", "About / Version");
                    snprintf(val, sizeof(val), "v2.4");
                    vcol = COL_YELLOW;
                    break;
            }

            ui_draw_text_compact_clip(fb, 13, ry + 4, lbl, 18, sel ? COL_WHITE : COL_TEXT_SOFT);
            int vw = (int)strlen(val) * 6;
            int vx = 236 - vw;
            if (vx < 122) vx = 122;
            ui_draw_text_compact_clip(fb, vx, ry + 4, val, 18, vcol);
            ui_draw_glyph_arrow(fb, 240, ry + 4, true, sel ? COL_WHITE : COL_BORDER);
        }
    } else {
        /* SALIR tab - 4 options: Menu R4, Reiniciar app, Reiniciar consola, Apagar consola */
        ui_draw_text_compact(fb, 11, hdr_ty,
                             tr("ENERGIA | SALIR / REINICIAR / APAGAR", "POWER | EXIT / REBOOT / SHUTDOWN"), COL_WHITE);
        const char *exit_lbls[EXIT_ITEM_COUNT] = {
            tr("Menu R4 / Loader", "R4 Menu / Loader"),
            tr("Reiniciar app", "Restart app"),
            tr("Reiniciar consola", "Reboot console"),
            tr("Apagar consola", "Power off console")
        };
        const char *exit_subs[EXIT_ITEM_COUNT] = {
            tr("Salir seguro", "Safe exit"),
            tr("Reinicio app", "Clean restart"),
            tr("Reinicio DS/DSi", "DS/DSi Reboot"),
            tr("Apagado DS", "DS Shutdown")
        };
        uint16_t stripe_cols[EXIT_ITEM_COUNT] = { COL_CYAN, COL_GREEN, COL_YELLOW, COL_RED };

        int row_h = single_screen ? 16 : 20;
        int step  = single_screen ? 17 : 22;
        int start_y = list_y + (single_screen ? 0 : 2);
        for (int r = 0; r < EXIT_ITEM_COUNT; r++) {
            int ry = start_y + r * step;
            bool sel = (r == g_exit_sel);
            if (sel) {
                ui_fill_vgrad(fb, 11, ry, 234, row_h, COL_ROW_SEL_T, COL_ROW_SEL_B);
                ui_draw_rect(fb, 11, ry, 234, row_h, COL_CYAN_GLOW);
            } else {
                ui_fill_rect(fb, 11, ry, 234, row_h, COL_PANEL_BG);
                ui_draw_rect(fb, 11, ry, 234, row_h, COL_BORDER_DIM);
            }
            /* Vertical colored accent bar on the left side of each card */
            ui_fill_rect(fb, 13, ry + 3, 3, row_h - 6, stripe_cols[r]);

            int ty = ry + (row_h - 7) / 2;
            ui_draw_text_compact_clip(fb, 20, ty, exit_lbls[r], 20, COL_WHITE);
            int sw = (int)strlen(exit_subs[r]) * 6;
            ui_draw_text_compact_clip(fb, 240 - sw, ty, exit_subs[r], 16,
                                       sel ? COL_CYAN : COL_TEXT_SOFT);
        }
    }
}

static void draw_overlays(uint16_t *fb) {
    if (g_confirm != CONFIRM_NONE) {
        if (g_confirm == CONFIRM_FLASH_ROM) {
            bool can_flash_rom = (!g_is_dsi && g_cart.writable);
            /* Rich Pre-Flash Cartridge Diagnostic & Parameters Overlay */
            ui_draw_panel(fb, 6, 16, 244, 160, COL_PANEL_BG, can_flash_rom ? COL_CYAN_GLOW : COL_RED);
            ui_draw_rect(fb, 7, 17, 242, 158, can_flash_rom ? COL_CYAN_GLOW : COL_RED);
            ui_fill_rect(fb, 8, 18, 240, 15, can_flash_rom ? COL_HEADER_BAR : MG_RGB(88, 24, 38));
            ui_draw_text_compact(fb, 12, 22,
                                 tr("PRE-GRABADO: DIAGNOSTICO Y PARAMETROS", "PRE-FLASH: CART DIAG & PARAMETERS"),
                                 COL_WHITE);

            char ln[64];
            ui_draw_text_compact_clip(fb, 12, 37, g_confirm_target, 39, COL_WHITE);

            if (g_is_dsi) {
                ui_draw_text_compact_clip(fb, 12, 50,
                                          tr("Consola: Nintendo DSi / 3DS (Sin Slot-2)", "Console: Nintendo DSi / 3DS (No Slot-2)"),
                                          39, COL_RED);
                ui_draw_text_compact_clip(fb, 12, 64,
                                          tr("BLOQUEADO: Grabar .gba requiere DS/DS Lite", "BLOCKED: .gba flashing needs DS/DS Lite"),
                                          39, COL_RED);
                ui_draw_text_compact_clip(fb, 12, 78,
                                          tr("En DSi/3DS puedes grabar .sav en Slot-1 NDS", "On DSi/3DS you can write .sav to Slot-1 NDS"),
                                          39, COL_CYAN);
            } else {
                snprintf(ln, sizeof(ln), "%s | %s (%luMB)",
                         g_cart_info.class_short, g_cart.chip_name, (unsigned long)(g_cart.total_size >> 20));
                ui_draw_text_compact_clip(fb, 12, 50, ln, 39, g_cart.writable ? COL_GREEN : COL_RED);

                snprintf(ln, sizeof(ln), "Save: %s", g_cart_info.save_desc);
                ui_draw_text_compact_clip(fb, 12, 63, ln, 39,
                                           g_cart_info.cls == CART_CLS_GBA_ORIGINAL ? COL_GREEN : COL_YELLOW);

                const char *rtc_txt =
                    g_diag.rtc_status == DIAG_RTC_PRESENT_OK   ? tr("RTC: OK (Pila activa)", "RTC: OK (Battery active)") :
                    g_diag.rtc_status == DIAG_RTC_BATTERY_DEAD ? tr("RTC: PILA AGOTADA (usar No-RTC)", "RTC: DEAD BATTERY (use No-RTC)") :
                    g_diag.rtc_status == DIAG_RTC_ABSENT       ? tr("RTC: AUSENTE / Sin pila (usar No-RTC)", "RTC: ABSENT / No battery (No-RTC)") :
                                                                 tr("RTC: Inaccesible / N/A", "RTC: Inaccessible / N/A");
                ui_draw_text_compact_clip(fb, 12, 76, rtc_txt, 39,
                                           g_diag.rtc_status == DIAG_RTC_PRESENT_OK ? COL_GREEN : COL_CYAN);

                const char *param_txt =
                    !g_cart.writable ? tr("BLOQUEADO: Cartucho solo lectura (NO grabable)", "BLOCKED: Read-only cartridge (Not writable)") :
                    g_cart_info.cls == CART_CLS_GBA_REPRO_TYPE2
                        ? tr("Tipo 2: Batteryless (En ROM) + No-RTC", "Type 2: Batteryless (In-ROM) + No-RTC")
                    : g_cart_info.cls == CART_CLS_GBA_REPRO_TYPE1
                        ? tr("Tipo 1: Chip dedicado + No-RTC", "Type 1: Dedicated chip + No-RTC")
                        : tr("Parche req: Verificar Save y RTC", "Req patch: Check Save & RTC");
                ui_draw_text_compact_clip(fb, 12, 91, param_txt, 39, g_cart.writable ? COL_YELLOW : COL_RED);
            }

            ui_draw_text_compact(fb, 12, 105,
                                 tr("A: 1)Bak 2)Borrar 3)Grabar | X: Sin Bak", "A: 1)Bak 2)Erase 3)Flash | X: Skip Bak"),
                                 COL_GREEN);
            ui_draw_text_compact(fb, 12, 118,
                                 tr("Borrado previo obligatorio antes de escribir.", "Mandatory clean erase runs before flashing."),
                                 COL_TEXT_SOFT);

            if (can_flash_rom) {
                ui_draw_panel(fb, 10, 138, 82, 26, COL_PANEL_DARK, COL_GREEN_BDR);
                ui_draw_glyph_face_btn(fb, 14, 145, 'A', mg_btn_a);
                ui_draw_text_compact(fb, 28, 147, tr("3 PASOS", "3-STEP"), COL_GREEN);

                ui_draw_panel(fb, 96, 138, 78, 26, COL_PANEL_DARK, COL_BLUE_BDR);
                ui_draw_glyph_face_btn(fb, 100, 145, 'X', mg_btn_x);
                ui_draw_text_compact(fb, 114, 147, tr("DIRECTO", "DIRECT"), COL_CYAN);
            }
            ui_draw_panel(fb, 178, 138, 68, 26, COL_PANEL_DARK, COL_ORANGE_BDR);
            ui_draw_glyph_face_btn(fb, 182, 145, 'B', mg_btn_b);
            ui_draw_text_compact(fb, 196, 147, tr("SALIR", "EXIT"), COL_RED);
            return;
        }

        if (g_confirm == CONFIRM_FLASH_SAVE || g_confirm == CONFIRM_RESTORE_SAVE_AUTO) {
            bool can_w = g_save_plan.writable;
            ui_draw_panel(fb, 6, 16, 244, 160, COL_PANEL_BG, can_w ? COL_CYAN_GLOW : COL_RED);
            ui_draw_rect(fb, 7, 17, 242, 158, can_w ? COL_CYAN_GLOW : COL_RED);
            ui_fill_rect(fb, 8, 18, 240, 15, can_w ? COL_HEADER_BAR : MG_RGB(88, 24, 38));
            ui_draw_text_compact(fb, 12, 22,
                                 tr("PRE-GRABADO SAVE: DIAGNOSTICO", "PRE-FLASH SAVE: CART ANALYSIS"),
                                 COL_WHITE);

            ui_draw_text_compact_clip(fb, 12, 37, g_confirm_target, 39, COL_WHITE);
            ui_draw_text_compact_clip(fb, 12, 50, g_save_plan.cart_line, 39, can_w ? COL_CYAN : COL_RED);
            ui_draw_text_compact_clip(fb, 12, 64, g_save_plan.target_line, 39, can_w ? COL_GREEN : COL_RED);
            ui_draw_text_compact_clip(fb, 12, 78, g_save_plan.warn_line, 39, COL_YELLOW);

            char sz_ln[64];
            snprintf(sz_ln, sizeof(sz_ln), "%s %luKB%s -> %luKB",
                     tr("Archivo:", "File:"),
                     (unsigned long)(g_save_plan.payload_size >> 10),
                     g_save_plan.is_dsv ? " (DSV->RAW)" : "",
                     (unsigned long)(g_save_plan.target_size >> 10));
            ui_draw_text_compact_clip(fb, 12, 92, sz_ln, 39, COL_TEXT_SOFT);

            ui_draw_text_compact(fb, 12, 106,
                                 tr("1)Bak auto -> 2)Borrado chip -> 3)Grabar", "1)Auto bak -> 2)Clean erase -> 3)Write"),
                                 COL_GREEN);
            ui_draw_text_compact(fb, 12, 119,
                                 tr("No apagues la consola durante el grabado.", "Do not power off console while writing."),
                                 COL_TEXT_SOFT);

            if (can_w) {
                ui_draw_panel(fb, 16, 138, 106, 26, COL_PANEL_DARK, COL_GREEN_BDR);
                ui_draw_glyph_face_btn(fb, 22, 145, 'A', mg_btn_a);
                ui_draw_text_compact(fb, 38, 147, tr("GRABAR SAVE", "WRITE SAVE"), COL_GREEN);
            }
            ui_draw_panel(fb, 134, 138, 106, 26, COL_PANEL_DARK, COL_ORANGE_BDR);
            ui_draw_glyph_face_btn(fb, 140, 145, 'B', mg_btn_b);
            ui_draw_text_compact(fb, 156, 147, tr("CANCELAR", "CANCEL"), COL_RED);
            return;
        }

        ui_draw_panel(fb, 10, 44, 236, 112, COL_PANEL_BG, COL_CYAN_GLOW);
        ui_draw_rect(fb, 11, 45, 234, 110, COL_CYAN_GLOW);
        ui_draw_sprite(fb, 18, 52, MG_ICON_WARN_W, MG_ICON_WARN_H, mg_icon_warn);
        ui_draw_text(fb, 38, 56, tr("CONFIRMAR OPERACION", "CONFIRM ACTION"), COL_YELLOW);

        ui_draw_text_compact_clip(fb, 18, 78, g_confirm_target, 36, COL_WHITE);
        ui_draw_text_compact(fb, 18, 95,
                             tr("Confirma para continuar con la accion.", "Confirm to proceed with this action."), COL_TEXT_SOFT);

        ui_draw_panel(fb, 20, 120, 102, 26, COL_PANEL_DARK, COL_GREEN_BDR);
        ui_draw_glyph_face_btn(fb, 26, 127, 'A', mg_btn_a);
        ui_draw_text_compact(fb, 42, 129, tr("CONFIRMAR", "CONFIRM"), COL_GREEN);

        ui_draw_panel(fb, 134, 120, 102, 26, COL_PANEL_DARK, COL_ORANGE_BDR);
        ui_draw_glyph_face_btn(fb, 140, 127, 'B', mg_btn_b);
        ui_draw_text_compact(fb, 156, 129, tr("CANCELAR", "CANCEL"), COL_RED);
        return;
    }

    if (g_modal == MODAL_NONE) return;

    ui_draw_panel(fb, 8, 18, 240, 154, COL_PANEL_BG, COL_CYAN_GLOW);
    ui_draw_rect(fb, 9, 19, 238, 152, COL_CYAN_GLOW);
    ui_fill_rect(fb, 10, 20, 236, 16, COL_HEADER_BAR);

    if (g_modal == MODAL_DIAG_ALERTS) {
        char hdr[48];
        snprintf(hdr, sizeof(hdr), "%s (%d)", tr("DIAG: ALERTAS Y GUIA REPRO", "DIAG: ALERTS & REPRO GUIDE"), g_diag.alert_count);
        ui_draw_text_compact_clip(fb, 14, 24, hdr, 38, COL_WHITE);

        int y = 41;
        ui_draw_text_compact_clip(fb, 13, y, g_diag.storage_label, 38, COL_YELLOW);
        y += 12;
        ui_draw_text_compact_clip(fb, 13, y, g_diag.rtc_label, 38, COL_CYAN);
        y += 13;

        if (g_diag.alert_count == 0) {
            ui_draw_text_compact(fb, 13, y, tr("Sin anomalias criticas detectadas.", "No critical anomalies detected."), COL_GREEN);
            y += 12;
        } else {
            int max_show = g_diag.alert_count > 3 ? 3 : g_diag.alert_count;
            for (int i = 0; i < max_show; i++) {
                ui_draw_text_compact_clip(fb, 13, y, g_diag.alerts[i], 38, COL_RED);
                y += 11;
            }
        }
        ui_draw_text_compact_clip(fb, 13, 108, g_diag.advice_line1, 38, COL_WHITE);
        ui_draw_text_compact_clip(fb, 13, 120, g_diag.advice_line2, 38, COL_TEXT_SOFT);
        if (g_last_diag_txt[0] != '\0') {
            ui_draw_text_compact_clip(fb, 13, 132, sd_path_short(g_last_diag_txt), 38, COL_GREEN);
        }

        ui_fill_rect(fb, 12, 145, 232, 1, COL_BORDER_DIM);
        ui_draw_glyph_face_btn(fb, 16, 152, 'Y', mg_btn_y);
        ui_draw_text_compact(fb, 32, 154, tr("Guardar .TXT", "Save .TXT"), COL_GREEN);
        ui_draw_glyph_face_btn(fb, 174, 152, 'B', mg_btn_b);
        ui_draw_text_compact(fb, 190, 154, tr("Cerrar", "Close"), COL_WHITE);
    } else if (g_modal == MODAL_GUIDE) {
        char hdr[48];
        snprintf(hdr, sizeof(hdr), "%s (%d/%d)",
                 tr("GUIA RAPIDA DE MODULOS", "QUICK MODULE GUIDE"), g_guide_page + 1, GUIDE_PAGES);
        ui_draw_text_compact(fb, 14, 24, hdr, COL_WHITE);

        if (g_guide_page == 0) {
            ui_draw_text_compact(fb, 14, 43, tr("1. GRAB (ROM + .SAV + BORRADO):", "1. FLASH (ROM + .SAV + ERASE):"), COL_GREEN);
            ui_draw_text_compact(fb, 14, 55, tr("Flujo 3 pasos: 1)Bak 2)Borrado 3)Grabar.", "3-step flow: 1)Bak 2)Erase 3)Write."), COL_WHITE);
            ui_draw_text_compact(fb, 14, 66, tr("Pulsa X en GRAB para Borrado Manual.", "Press X in FLASH for Manual Recovery Wipe."), COL_CYAN);

            ui_draw_text_compact(fb, 14, 84, tr("2. EXTR (UNIFICADO CON SAVES):", "2. DUMP (UNIFIED WITH SAVES):"), COL_YELLOW);
            ui_draw_text_compact(fb, 14, 96, tr("DS/DSL->Slot-2 GBA | DSi->Slot-1 NDS.", "DS/DSL->Slot-2 GBA | DSi->Slot-1 NDS."), COL_WHITE);
            ui_draw_text_compact(fb, 14, 107, tr("Clasifica Orig/Pirata T1/T2 + ROM/.sav.", "Classifies Orig/Repro T1/T2 + ROM/.sav."), COL_WHITE);
        } else if (g_guide_page == 1) {
            ui_draw_text_compact(fb, 14, 43, tr("3. DIAG (/murphysync/diag/):", "3. DIAG (/murphysync/diag/):"), COL_CYAN);
            ui_draw_text_compact(fb, 14, 55, tr("Inspecciona cabecera, chip save y RTC.", "Inspects header, save chip & RTC."), COL_WHITE);
            ui_draw_text_compact(fb, 14, 66, tr("Genera diag_<ID>_<FECHA>.txt auto.", "Auto-writes diag_<ID>_<DATE>.txt."), COL_GREEN);

            ui_draw_text_compact(fb, 14, 86, tr("Clasificacion inteligente:", "Smart Cartridge Classification:"), COL_YELLOW);
            ui_draw_text_compact(fb, 14, 98, tr("Original | Pirata T1(Chip) | T2(En ROM).", "Original | Repro T1(Chip) | T2(In-ROM)."), COL_WHITE);
        } else {
            ui_draw_text_compact(fb, 14, 43, tr("Almacenamiento estricto:", "Strict SD Storage Policy:"), COL_GREEN);
            ui_draw_text_compact(fb, 14, 55, tr("TODOS los archivos (.txt, .sav, .gba,", "ALL files (.txt, .sav, .gba, backups,"), COL_WHITE);
            ui_draw_text_compact(fb, 14, 66, tr("config.txt) viven solo en /murphysync/.", "config.txt) live ONLY in /murphysync/."), COL_YELLOW);

            ui_draw_text_compact(fb, 14, 86, tr("4. CONF & 5. SALIR:", "4. CONF & 5. EXIT:"), COL_CYAN);
            ui_draw_text_compact(fb, 14, 98, tr("Pantalla Dual/Inf/Sup, Okabe-Ito y ES/EN.", "Dual/Bottom/Top screen, Okabe-Ito & ES/EN."), COL_WHITE);
            ui_draw_text_compact(fb, 14, 110, tr("Menu R4, reinicio app/consola y apagado.", "R4 loader, app/console reboot & poweroff."), COL_TEXT_SOFT);
        }

        ui_fill_rect(fb, 12, 142, 232, 1, COL_BORDER_DIM);
        ui_draw_glyph_face_btn(fb, 16, 150, 'A', mg_btn_a);
        ui_draw_text_compact(fb, 32, 152, tr("Sig. pag", "Next page"), COL_WHITE);
        ui_draw_glyph_dpad_lr(fb, 98, 152);
        ui_draw_text_compact(fb, 114, 152, tr("Pag", "Page"), COL_TEXT_SOFT);
        ui_draw_glyph_face_btn(fb, 174, 150, 'B', mg_btn_b);
        ui_draw_text_compact(fb, 190, 152, tr("Cerrar", "Close"), COL_YELLOW);
    } else if (g_modal == MODAL_MANUAL_ERASE) {
        ui_draw_text_compact(fb, 14, 24,
                             tr("BORRADO MANUAL / RECUPERACION", "MANUAL ERASE / RECOVERY"), COL_WHITE);
        char info_ln[64];
        snprintf(info_ln, sizeof(info_ln), "%s | %s | %s",
                 g_is_dsi ? "S1:NDS" : "S2:GBA",
                 g_cart_info.class_short,
                 g_cart_info.present ? g_cart_info.game_code : "--");
        ui_draw_text_compact_clip(fb, 13, 40, info_ln, 38, g_cart_info.present ? COL_CYAN : COL_RED);

        for (int r = 0; r < ERASE_MODAL_ITEMS; r++) {
            int ry = 54 + r * 20;
            bool sel = (r == g_erase_modal_sel);
            bool enabled = true;
            if (r == 0) enabled = (g_cart_info.save_kind != SAVE_TGT_NONE);
            else if (r == 1 || r == 2) enabled = (!g_is_dsi && g_cart.writable);

            if (sel) {
                ui_fill_vgrad(fb, 12, ry, 232, 18, COL_ROW_SEL_T, COL_ROW_SEL_B);
                ui_draw_rect(fb, 12, ry, 232, 18, COL_CYAN_GLOW);
            } else {
                ui_fill_rect(fb, 12, ry, 232, 18, COL_PANEL_DARK);
                ui_draw_rect(fb, 12, ry, 232, 18, COL_BORDER_DIM);
            }
            if (r < 3) {
                ui_draw_sprite(fb, 14, ry + 1, MG_ICON_WARN_W, MG_ICON_WARN_H, mg_icon_warn);
            } else {
                ui_draw_sprite(fb, 14, ry + 1, MG_ICON_GEAR_W, MG_ICON_GEAR_H, mg_icon_gear);
            }
            ui_draw_text_compact_clip(fb, 33, ry + 5, erase_modal_label(r), 31,
                                      !enabled ? COL_TEXT_SOFT : (sel ? COL_WHITE : COL_YELLOW));
        }

        ui_fill_rect(fb, 12, 142, 232, 1, COL_BORDER_DIM);
        ui_draw_glyph_face_btn(fb, 16, 150, 'A', mg_btn_a);
        ui_draw_text_compact(fb, 32, 152, tr("Ejecutar", "Execute"), COL_YELLOW);
        ui_draw_glyph_face_btn(fb, 174, 150, 'B', mg_btn_b);
        ui_draw_text_compact(fb, 190, 152, tr("Cerrar", "Close"), COL_WHITE);
    } else if (g_modal == MODAL_HARDWARE) {
        ui_draw_text_compact(fb, 14, 24, tr("DIAGNOSTICO SLOT-2 NOR", "SLOT-2 NOR DIAGNOSTICS"), COL_WHITE);
        char l1[48], l2[48], l3[48], l4[48];
        const char *proto =
            g_cart.kind == S2_FLASH_AMD_555      ? "AMD 0x555/2AA" :
            g_cart.kind == S2_FLASH_AMD_AAA      ? "AMD 0xAAA/555" :
            g_cart.kind == S2_FLASH_AMD_AAA_554  ? "AMD 0xAAA/554" :
            g_cart.kind == S2_FLASH_AMD_555_SWAP ? "AMD 0x555 SWP" :
            g_cart.kind == S2_FLASH_INTEL        ? "Intel 28F" :
            g_cart.kind == S2_FLASH_AMD_5555     ? "SST 0x5555" : tr("Ninguno", "None");

        snprintf(l1, sizeof(l1), "Proto:%s CFI:%s T:%02X",
                 proto, g_cart.cfi_valid ? "OK" : "NO", (unsigned)(g_cart.exmem_timing & 0xFFU));
        snprintf(l2, sizeof(l2), "ID:%04X:%04X Ext:%04X/%04X",
                 g_cart.manf_id, g_cart.dev_id, g_cart.ext_id1, g_cart.ext_id2);
        snprintf(l3, sizeof(l3), "EXM:%04X Bus:%s W:%04X/%04X",
                 g_cart.exmem_val, g_cart.bus_open_ok ? "OK" : "NO",
                 g_cart.raw_word0, g_cart.raw_word1);
        snprintf(l4, sizeof(l4), "P555:%04X:%04X PAAA:%04X:%04X",
                 g_cart.probe_555_id0, g_cart.probe_555_id1,
                 g_cart.probe_aaa_id0, g_cart.probe_aaa_id1);

        ui_draw_text_compact(fb, 14, 44, l1, COL_CYAN);
        ui_draw_text_compact(fb, 14, 58, l2, COL_WHITE);
        ui_draw_text_compact(fb, 14, 72, l3, COL_GREEN);
        ui_draw_text_compact(fb, 14, 86, l4, COL_YELLOW);

        if (!g_cart.writable && g_cart.cart_present) {
            ui_draw_text_compact(fb, 14, 106,
                                 tr("Cartucho en solo-lectura? Pulsa A para", "Read-only cart? Press A to enable"), COL_YELLOW);
            ui_draw_text_compact(fb, 14, 118,
                                 tr("forzar Spansion 227E (16MB AMD 555).", "manual Spansion 227E (16MB AMD 555)."), COL_YELLOW);
        } else {
            ui_draw_text_compact(fb, 14, 108,
                                 g_cart.writable ? tr("Estado: NOR grabable listo.", "Status: Writable NOR ready.")
                                                 : tr("Inserta un cartucho GBA en Slot-2.", "Insert a GBA cartridge in Slot-2."),
                                 g_cart.writable ? COL_GREEN : COL_RED);
        }

        ui_fill_rect(fb, 12, 142, 232, 1, COL_BORDER_DIM);
        if (!g_cart.writable && g_cart.cart_present) {
            ui_draw_glyph_face_btn(fb, 14, 150, 'A', mg_btn_a);
            ui_draw_text_compact(fb, 29, 152, "227E", COL_YELLOW);
        }
        ui_draw_glyph_face_btn(fb, 84, 150, 'X', mg_btn_x);
        ui_draw_text_compact(fb, 99, 152, tr("Detec", "Scan"), COL_GREEN);
        ui_draw_glyph_face_btn(fb, 174, 150, 'B', mg_btn_b);
        ui_draw_text_compact(fb, 190, 152, tr("Cerrar", "Close"), COL_WHITE);
    } else if (g_modal == MODAL_ABOUT) {
        ui_draw_text_compact(fb, 14, 24, tr("ACERCA DE LA APLICACION", "ABOUT THIS APPLICATION"), COL_WHITE);
        ui_draw_sprite(fb, 16, 44, MG_APP_ICON_W, MG_APP_ICON_H, mg_app_icon);
        ui_draw_sprite(fb, 46, 42, MG_LOGO_BANNER_W, MG_LOGO_BANNER_H, mg_logo_banner);
        ui_draw_text_compact(fb, 48, 65, APP_SUBTITLE_STR, COL_CYAN);

        ui_draw_text_compact(fb, 16, 82, tr("Diagnostico GBA/NDS + Grabador Slot-2", "GBA/NDS Diagnostics + Slot-2 Flasher"), COL_WHITE);
        ui_draw_text_compact(fb, 16, 95, "Spansion 227E / M29EW / S-3511A RTC", COL_GREEN);
        ui_draw_text_compact(fb, 16, 108, "Carpeta unica: /murphysync/", COL_YELLOW);
        ui_draw_text_compact(fb, 16, 121, tr("Config segura: /murphysync/config.txt", "Safe config: /murphysync/config.txt"), COL_TEXT_SOFT);

        ui_fill_rect(fb, 12, 142, 232, 1, COL_BORDER_DIM);
        ui_draw_glyph_face_btn(fb, 174, 150, 'B', mg_btn_b);
        ui_draw_text_compact(fb, 190, 152, tr("Cerrar", "Close"), COL_WHITE);
    }
}

/* Dual-Screen Top Display (Murphy Games GBA Flasher v2.4) */
static void draw_top_screen_dual(void) {
    uint16_t *fb = ui_top_fb();
    ui_draw_bg_gradient(fb);

    /* Official Murphy Games Header with classic glowing-green GF gamepad icon */
    ui_draw_sprite(fb, 6, 5, MG_APP_ICON_W, MG_APP_ICON_H, mg_app_icon);
    ui_draw_sprite(fb, 34, 2, MG_LOGO_BANNER_W, MG_LOGO_BANNER_H, mg_logo_banner);
    ui_draw_text_compact(fb, 36, 25, APP_SUBTITLE_STR, COL_CYAN);

    /* Top-right console/cart status badge + Real Hardware Battery Icon */
    const char *hdr_badge_txt;
    uint16_t hdr_badge_bdr, hdr_badge_col;
    if (g_is_dsi) {
        bool s1_ok = (g_cart_info.cls == CART_CLS_NDS_SLOT1);
        hdr_badge_txt = s1_ok ? "DSi S1" : "DSi SD";
        hdr_badge_bdr = s1_ok ? COL_GREEN_BDR : COL_BLUE_BDR;
        hdr_badge_col = s1_ok ? COL_GREEN : COL_CYAN;
    } else {
        hdr_badge_txt = g_cart.writable ? "NOR OK" : (g_cart.cart_present ? "ORIG" : tr("SIN S2", "NO S2"));
        hdr_badge_bdr = g_cart.writable ? COL_GREEN_BDR : COL_ORANGE_BDR;
        hdr_badge_col = g_cart.writable ? COL_GREEN : COL_YELLOW;
    }
    ui_draw_badge(fb, 184, 7, 42, 13, hdr_badge_txt, COL_PANEL_DARK, hdr_badge_bdr, hdr_badge_col);
    ui_draw_battery_icon(fb, 232, 8, g_battery_raw);
    ui_fill_rect(fb, 4, 34, 248, 2, COL_CYAN_GLOW);

    /* Card 1: Active Module + Hardware Overview + Cartridge Classification */
    ui_draw_panel(fb, 6, 40, 244, 62, COL_PANEL_BG, COL_BORDER);
    ui_fill_rect(fb, 12, 46, 5, 5, g_tab == TAB_EXIT ? COL_RED : COL_CYAN_GLOW);
    const char *mod_hdr =
        g_tab == TAB_FLASH ? tr("GRAB: ROM + .SAV + BORRADO", "FLASH: ROM + .SAV + ERASE") :
        g_tab == TAB_DUMP  ? tr("EXTR: ROM & SAVES INTELIGENTE", "DUMP: SMART ROM & SAVES") :
        g_tab == TAB_DIAG  ? tr("DIAG: CARTUCHO GBA / NDS + RTC", "DIAG: GBA / NDS CART + RTC") :
        g_tab == TAB_CONF  ? tr("CONF: AJUSTES Y PANTALLA", "CONF: SETTINGS & DISPLAY") :
                             tr("SALIR: MENU R4 / ENERGIA DS", "EXIT: LOADER / POWER");
    ui_draw_text_compact(fb, 21, 45, mod_hdr, COL_WHITE);

    char line[64];
    if (g_tab == TAB_DIAG && g_diag_has_run) {
        if (g_diag.cart_present) {
            snprintf(line, sizeof(line), "%s: %s (%s)",
                     g_diag.detected_slot == DIAG_SLOT_1_NDS ? "NDS" : "GBA",
                     g_diag.title, g_diag.game_id);
            ui_draw_text_compact_clip(fb, 12, 58, line, 39, COL_WHITE);
            snprintf(line, sizeof(line), "%s | %s", g_cart_info.class_short, g_cart_info.save_desc);
            ui_draw_text_compact_clip(fb, 12, 71, line, 39,
                                       g_cart_info.cls == CART_CLS_GBA_ORIGINAL ? COL_GREEN : COL_YELLOW);
            snprintf(line, sizeof(line), "RTC: %s | SD:%s",
                     g_diag.rtc_status == DIAG_RTC_PRESENT_OK ? "OK" :
                     g_diag.rtc_status == DIAG_RTC_BATTERY_DEAD ? "PILA" :
                     g_diag.rtc_status == DIAG_RTC_ABSENT ? "NO" : "DS",
                     g_sd_free_str);
            ui_draw_text_compact_clip(fb, 12, 84, line, 39, COL_CYAN);
        } else {
            ui_draw_text_compact(fb, 12, 58, tr("SIN CARTUCHO DETECTADO", "NO CARTRIDGE DETECTED"), COL_RED);
            ui_draw_text_compact(fb, 12, 71,
                                 g_is_dsi ? tr("DSi/XL: Inserta NDS en Slot-1", "DSi/XL: Insert NDS in Slot-1")
                                          : tr("DS/DSL: Inserta GBA en Slot-2", "DS/DSL: Insert GBA in Slot-2"),
                                 COL_YELLOW);
            snprintf(line, sizeof(line), "Dest: /murphysync/diag/ | SD:%s", g_sd_free_str);
            ui_draw_text_compact_clip(fb, 12, 84, line, 39, COL_CYAN);
        }
    } else if (g_cart_info.present) {
        snprintf(line, sizeof(line), "%s: %.13s (%s) %luMB",
                 g_cart_info.is_nds ? "NDS S1" : "GBA S2",
                 g_cart_info.title, g_cart_info.game_code,
                 (unsigned long)(g_cart_info.rom_size >> 20));
        ui_draw_text_compact_clip(fb, 12, 58, line, 39, COL_WHITE);
        ui_draw_text_compact_clip(fb, 12, 71, g_cart_info.class_detail, 39,
                                  g_cart_info.rom_writable ? COL_YELLOW : COL_GREEN);
        snprintf(line, sizeof(line), "Save:%s | SD:%s", g_cart_info.save_desc, g_sd_free_str);
        ui_draw_text_compact_clip(fb, 12, 84, line, 39, COL_CYAN);
    } else {
        ui_draw_text_compact(fb, 12, 58,
                             g_is_dsi ? tr("DSi/XL: SIN CARTUCHO NDS SLOT-1", "DSi/XL: NO NDS CART IN SLOT-1")
                                      : tr("DS/DSL: SIN CARTUCHO GBA SLOT-2", "DS/DSL: NO GBA CART IN SLOT-2"),
                             COL_RED);
        ui_draw_text_compact_clip(fb, 12, 71, g_cart_info.class_detail, 39, COL_YELLOW);
        snprintf(line, sizeof(line), "Dir: /murphysync/ | SD:%s", g_sd_free_str);
        ui_draw_text_compact_clip(fb, 12, 84, line, 39, COL_CYAN);
    }

    /* Card 2: Operation Status + Progress Bar + Exact /murphysync/ path confirmation */
    ui_draw_panel(fb, 6, 106, 244, 62, COL_PANEL_BG, COL_BORDER);
    ui_draw_text_compact_clip(fb, 12, 112, g_status_title, 39, COL_YELLOW);
    ui_draw_text_compact_clip(fb, 12, 125, g_status_line1, 39, COL_WHITE);
    ui_draw_text_compact_clip(fb, 12, 138, g_status_line2, 39, g_status_col);

    if (g_busy || g_prog_pct > 0) {
        /* Live pulsing activity LED: green/cyan alternating while moving, red/yellow if stalled */
        uint16_t led_col = g_prog_pct >= 100 ? COL_GREEN
                         : g_op_stalled      ? ((g_op_spin & 1U) ? COL_RED : COL_YELLOW)
                         : ((g_op_spin & 1U) ? COL_GREEN : COL_CYAN_GLOW);
        ui_fill_rect(fb, 12, 153, 6, 8, led_col);
        ui_draw_rect(fb, 11, 152, 8, 10, COL_BORDER_DIM);

        ui_draw_progress_bar(fb, 22, 151, 146, 12, g_prog_pct,
                             g_op_stalled ? COL_YELLOW : (g_prog_pct >= 100 ? COL_GREEN : COL_CYAN_GLOW));
        time_t now = time(NULL);
        uint32_t elap = (g_op_start_sec > 0 && now >= g_op_start_sec) ? (uint32_t)(now - g_op_start_sec) : 0U;
        snprintf(line, sizeof(line), "%3d%% %02lu:%02lu",
                 g_prog_pct, (unsigned long)(elap / 60U), (unsigned long)(elap % 60U));
        ui_draw_text_compact(fb, 172, 153, line, g_op_stalled ? COL_YELLOW : COL_WHITE);
    } else {
        ui_draw_text_compact(fb, 12, 153,
                             tr("Ruta unica SD: /murphysync/", "Strict SD root: /murphysync/"),
                             COL_TEXT_SOFT);
    }

    /* Graphical DS Button Legend Footer (ONLY active buttons, zero dead START Ex!) */
    ui_fill_rect(fb, 4, 172, 248, 1, COL_BORDER_DIM);
    ui_draw_glyph_dpad_lr(fb, 6, 180);
    ui_draw_glyph_lr(fb, 22, 177, 'L');
    ui_draw_glyph_lr(fb, 37, 177, 'R');
    ui_draw_text_compact(fb, 52, 179, "Tab", COL_TEXT_SOFT);

    ui_draw_glyph_face_btn(fb, 80, 177, 'A', mg_btn_a);
    ui_draw_text_compact(fb, 94, 179, tr("Ok", "Sel"), COL_WHITE);

    ui_draw_glyph_face_btn(fb, 122, 177, 'B', mg_btn_b);
    ui_draw_text_compact(fb, 136, 179, tr("Atr", "Bck"), COL_WHITE);

    ui_draw_glyph_face_btn(fb, 168, 177, 'X', mg_btn_x);
    ui_draw_text_compact(fb, 182, 179, tr("Scn", "Scn"), COL_WHITE);

    ui_draw_glyph_face_btn(fb, 212, 177, 'Y', mg_btn_y);
    ui_draw_text_compact(fb, 226, 179, "SD", COL_WHITE);
}

static void draw_bottom_screen_dual(void) {
    uint16_t *fb = ui_sub_fb();
    ui_draw_bg_gradient(fb);
    draw_carousel(fb, 6, 38, false);
    draw_module_panel(fb, 48, 110, false);
    draw_bottom_action_bar(fb);
    draw_overlays(fb);
}

/* Redesigned Single-Screen UI (mini logo + live cart strip + full 4-row module + real battery) */
static void draw_single_screen_ui(uint16_t *fb) {
    ui_draw_bg_gradient(fb);

    /* Compact Murphy Games Mini-Logo Header Bar (y=0..20) */
    ui_fill_rect(fb, 0, 0, SCREEN_W, 20, COL_PANEL_DARK);
    ui_fill_rect(fb, 0, 20, SCREEN_W, 1, COL_CYAN_GLOW);
    ui_draw_mini_logo(fb, 4, 2, mg_app_icon);
    ui_draw_text_compact(fb, 23, 6, "MURPHY", COL_GREEN);
    ui_draw_text_compact(fb, 62, 6, "GF", COL_CYAN);

    char sd_lbl[32];
    snprintf(sd_lbl, sizeof(sd_lbl), "SD:%.24s", g_sd_free_str);
    ui_draw_text_compact_clip(fb, 82, 6, sd_lbl, 13, COL_TEXT_SOFT);

    const char *s_badge_txt;
    uint16_t s_badge_bdr, s_badge_col;
    if (g_is_dsi) {
        bool s1_ok = (g_diag.detected_slot == DIAG_SLOT_1_NDS && !g_diag.is_flashcard_s1);
        s_badge_txt = s1_ok ? "DSi S1" : "DSi SD";
        s_badge_bdr = s1_ok ? COL_GREEN_BDR : COL_BLUE_BDR;
        s_badge_col = s1_ok ? COL_GREEN : COL_CYAN;
    } else {
        s_badge_txt = g_cart.writable ? "NOR OK" : (g_cart.cart_present ? "RO ROM" : tr("SIN S2", "NO S2"));
        s_badge_bdr = g_cart.writable ? COL_GREEN_BDR : COL_ORANGE_BDR;
        s_badge_col = g_cart.writable ? COL_GREEN : COL_YELLOW;
    }
    ui_draw_badge(fb, 174, 4, 54, 12, s_badge_txt, COL_PANEL_BG, s_badge_bdr, s_badge_col);
    ui_draw_battery_icon(fb, 234, 5, g_battery_raw);

    /* Compact Cyclic 5-Slot Module Carousel (y=22..42) */
    draw_carousel(fb, 22, 20, true);

    /* Live Hardware & Cartridge Strip (y=44..56) so single-screen never loses cart visibility */
    ui_draw_panel(fb, 6, 44, 244, 12, COL_PANEL_BG, COL_BORDER_DIM);
    char hw_line[64];
    uint16_t hw_col = COL_CYAN;
    if (g_cart_info.present) {
        snprintf(hw_line, sizeof(hw_line), "%s: %.10s (%s) | %s",
                 g_cart_info.is_nds ? "S1" : "S2",
                 g_cart_info.title, g_cart_info.game_code, g_cart_info.class_short);
        hw_col = g_cart_info.rom_writable ? COL_YELLOW : COL_GREEN;
    } else {
        snprintf(hw_line, sizeof(hw_line), "%s", g_cart_info.class_detail);
        hw_col = COL_RED;
    }
    ui_draw_text_compact_clip(fb, 10, 47, hw_line, 39, hw_col);

    /* Main Interactive Module Panel (y=58..143, 4 visible rows) */
    draw_module_panel(fb, 58, 85, true);

    /* Compact Progress / Status Strip (y=145..161) */
    ui_draw_panel(fb, 6, 145, 244, 16, COL_PANEL_BG, COL_BORDER_DIM);
    if (g_busy || g_prog_pct > 0) {
        uint16_t led_col = g_prog_pct >= 100 ? COL_GREEN
                         : g_op_stalled      ? COL_RED
                         : ((g_op_spin & 1U) ? COL_GREEN : COL_CYAN_GLOW);
        ui_fill_rect(fb, 10, 149, 5, 8, led_col);
        ui_draw_progress_bar(fb, 18, 148, 152, 10, g_prog_pct,
                             g_op_stalled ? COL_YELLOW : (g_prog_pct >= 100 ? COL_GREEN : COL_CYAN_GLOW));
        time_t now = time(NULL);
        uint32_t elap = (g_op_start_sec > 0 && now >= g_op_start_sec) ? (uint32_t)(now - g_op_start_sec) : 0U;
        char pct[24];
        snprintf(pct, sizeof(pct), "%3d%% %02lu:%02lu",
                 g_prog_pct, (unsigned long)(elap / 60U), (unsigned long)(elap % 60U));
        ui_draw_text_compact(fb, 174, 149, pct, g_op_stalled ? COL_YELLOW : COL_WHITE);
    } else {
        char st[120];
        snprintf(st, sizeof(st), "%.48s: %.64s", g_status_title, g_status_line2);
        ui_draw_text_compact_clip(fb, 10, 149, st, 39, g_status_col);
    }

    draw_bottom_action_bar(fb);
    draw_overlays(fb);
}

static void render_ui(void) {
    UiScreenMode m = ui_get_screen_mode();
    if (m == UI_SCREEN_DUAL) {
        draw_top_screen_dual();
        draw_bottom_screen_dual();
        ui_present_both();
    } else if (m == UI_SCREEN_BOTTOM_ONLY) {
        ui_clear_fb(ui_top_fb(), 0x8000U);
        draw_single_screen_ui(ui_sub_fb());
        ui_present_both();
    } else {
        draw_single_screen_ui(ui_top_fb());
        ui_clear_fb(ui_sub_fb(), 0x8000U);
        ui_present_both();
    }
}

static void reset_op_telemetry(bool cancellable) {
    time_t now = time(NULL);
    g_op_cancellable = cancellable;
    g_op_start_sec = now;
    g_op_last_adv_sec = now;
    g_op_last_bytes = 0;
    g_op_spin = 0;
    g_op_speed_kbs = 0;
    g_op_stalled = false;
}

static bool check_user_cancel_b(void) {
    scanKeys();
    return (keysHeld() & KEY_B) != 0U;
}

static void on_progress(int percent, const char *phase, uint32_t done_bytes, uint32_t total_bytes) {
    static const char SPIN_CHARS[4] = { '|', '/', '-', '\\' };
    time_t now = time(NULL);
    if (g_op_start_sec == 0) {
        g_op_start_sec = now;
        g_op_last_adv_sec = now;
    }

    g_op_spin++;
    if (done_bytes != g_op_last_bytes || done_bytes == 0U) {
        g_op_last_bytes = done_bytes;
        g_op_last_adv_sec = now;
        g_op_stalled = false;
    } else if (now >= g_op_last_adv_sec && (now - g_op_last_adv_sec) >= 5) {
        g_op_stalled = true;
    }

    uint32_t elap = (now > g_op_start_sec) ? (uint32_t)(now - g_op_start_sec) : 1U;
    g_op_speed_kbs = (done_bytes >> 10) / elap;

    g_prog_pct = percent;
    snprintf(g_status_title, sizeof(g_status_title), "%.*s", (int)(sizeof(g_status_title) - 1), phase);

    char sp = SPIN_CHARS[g_op_spin & 3U];
    if (g_op_stalled) {
        unsigned long wait_s = (unsigned long)(now - g_op_last_adv_sec);
        snprintf(g_status_line2, sizeof(g_status_line2), "%lu/%luKB | LENTO/SD %lus!",
                 (unsigned long)(done_bytes >> 10), (unsigned long)(total_bytes >> 10), wait_s);
        g_status_col = COL_RED;
    } else if (g_op_cancellable && percent < 100) {
        snprintf(g_status_line2, sizeof(g_status_line2), "%lu/%luKB %luKB/s %c [B]Canc",
                 (unsigned long)(done_bytes >> 10), (unsigned long)(total_bytes >> 10),
                 (unsigned long)g_op_speed_kbs, sp);
        g_status_col = COL_YELLOW;
    } else {
        snprintf(g_status_line2, sizeof(g_status_line2), "%lu/%luKB | %lu KB/s [%c]",
                 (unsigned long)(done_bytes >> 10), (unsigned long)(total_bytes >> 10),
                 (unsigned long)g_op_speed_kbs, sp);
        g_status_col = (percent >= 100) ? COL_GREEN : COL_YELLOW;
    }

    UiScreenMode m = ui_get_screen_mode();
    if (m == UI_SCREEN_DUAL) {
        draw_top_screen_dual();
        ui_present_top();
    } else if (m == UI_SCREEN_BOTTOM_ONLY) {
        draw_single_screen_ui(ui_sub_fb());
        ui_present_sub();
    } else {
        draw_single_screen_ui(ui_top_fb());
        ui_present_top();
    }
}

static void on_backup_progress(int percent, const char *phase, uint32_t done_bytes, uint32_t total_bytes) {
    (void)phase;
    on_progress(percent, tr("1/3 BACKUP AUTOMATICO...", "1/3 AUTO BACKUP..."),
                done_bytes, total_bytes);
}

static void on_erase_progress(int percent, const char *phase, uint32_t done_bytes, uint32_t total_bytes) {
    (void)phase;
    on_progress(percent, tr("2/3 BORRADO PREVIO OBLIGATORIO...", "2/3 MANDATORY CLEAN ERASE..."),
                done_bytes, total_bytes);
}

static void on_write_step3_progress(int percent, const char *phase, uint32_t done_bytes, uint32_t total_bytes) {
    (void)phase;
    on_progress(percent, tr("3/3 GRABANDO Y VERIFICANDO...", "3/3 WRITING & VERIFYING..."),
                done_bytes, total_bytes);
}

static void sync_selection_status(void) {
    g_prog_pct = 0;
    if (g_tab == TAB_DIAG && !g_diag_has_run) {
        /* Automatically run full diagnostic + generate .TXT report on entering DIAG */
        run_full_cart_diagnostic(true);
        return;
    }

    if (g_tab == TAB_FLASH && g_sel >= 0 && g_sel < g_file_count) {
        bool is_sav = (!g_files[g_sel].is_dir && is_save_file(g_files[g_sel].name));
        snprintf(g_status_title, sizeof(g_status_title), "%s",
                 g_files[g_sel].is_dir ? tr("CARPETA SELECCIONADA", "FOLDER SELECTED")
                 : is_sav              ? tr("GRABAR PARTIDA EN CARTUCHO", "INJECT SAVE TO CARTRIDGE")
                                       : tr("GRABAR ROM EN CARTUCHO", "FLASH ROM TO CARTRIDGE"));
        snprintf(g_status_line1, sizeof(g_status_line1), "%.*s",
                 (int)(sizeof(g_status_line1) - 1), g_files[g_sel].name);
        if (g_files[g_sel].is_dir) {
            snprintf(g_status_line2, sizeof(g_status_line2), "%s",
                     tr("Pulsa A o toca para abrir", "Press A or tap to open"));
        } else if (is_sav) {
            snprintf(g_status_line2, sizeof(g_status_line2), "%lu KB | %s",
                     (unsigned long)(g_files[g_sel].size >> 10),
                     tr("1)Bak 2)Borrar 3)Grabar Save", "1)Bak 2)Erase 3)Write Save"));
        } else {
            snprintf(g_status_line2, sizeof(g_status_line2), "%lu KB | %s",
                     (unsigned long)(g_files[g_sel].size >> 10),
                     tr("1)Bak 2)Borrar 3)Grabar ROM", "1)Bak 2)Erase 3)Flash ROM"));
        }
        g_status_col = COL_TEXT_SOFT;
    } else if (g_tab == TAB_FLASH) {
        snprintf(g_status_title, sizeof(g_status_title), "%s",
                 tr("GRABADOR ROM / SAVE + BORRADO", "ROM / SAVE FLASHER + ERASE"));
        snprintf(g_status_line1, sizeof(g_status_line1), "%s",
                 tr("Usa /murphysync/ROM/ o /saves/", "Use /murphysync/ROM/ or /saves/"));
        snprintf(g_status_line2, sizeof(g_status_line2), "%s",
                 tr("Pulsa X para Borrado Manual / Y SD", "Press X for Manual Erase / Y SD"));
        g_status_col = COL_TEXT_SOFT;
    } else if (g_tab == TAB_DUMP) {
        snprintf(g_status_title, sizeof(g_status_title), "%s (%s)",
                 tr("EXTRAER ROM & SAVES", "EXTRACT ROM & SAVES"),
                 g_is_dsi ? "DSi S1" : "DSL S2");
        snprintf(g_status_line1, sizeof(g_status_line1), "%s", dump_opt_label(g_dump_sel));
        snprintf(g_status_line2, sizeof(g_status_line2), "%.*s",
                 (int)(sizeof(g_status_line2) - 1), g_cart_info.class_detail);
        g_status_col = g_cart_info.present ? COL_CYAN : COL_YELLOW;
    } else if (g_tab == TAB_DIAG) {
        snprintf(g_status_title, sizeof(g_status_title), "%s",
                 g_diag.is_repro_likely ? tr("DIAGNOSTICO: REPRO DETECTADO", "DIAG: REPRO CART DETECTED")
                                        : tr("DIAGNOSTICO CARTUCHO GBA/NDS", "GBA/NDS CART DIAGNOSTICS"));
        snprintf(g_status_line1, sizeof(g_status_line1), "%.*s",
                 (int)(sizeof(g_status_line1) - 1), g_diag.summary);
        if (g_last_diag_txt[0] != '\0') {
            snprintf(g_status_line2, sizeof(g_status_line2), "%.*s",
                     (int)(sizeof(g_status_line2) - 1), sd_path_short(g_last_diag_txt));
            g_status_col = COL_GREEN;
        } else {
            snprintf(g_status_line2, sizeof(g_status_line2), "%s",
                     tr("Pulsa Y para exportar .TXT", "Press Y to export .TXT report"));
            g_status_col = COL_CYAN;
        }
    } else if (g_tab == TAB_CONF) {
        snprintf(g_status_title, sizeof(g_status_title), "%s",
                 tr("AJUSTES (SOLO /murphysync/)", "SETTINGS (/murphysync/ ONLY)"));
        snprintf(g_status_line1, sizeof(g_status_line1), "/murphysync/config.txt");
        snprintf(g_status_line2, sizeof(g_status_line2), "%s",
                 tr("Preserva claves de Save Sync", "Preserves all Save Sync keys"));
        g_status_col = COL_GREEN;
    } else {
        snprintf(g_status_title, sizeof(g_status_title), "%s",
                 tr("ENERGIA | SALIR / REINICIAR / APAGAR", "POWER | EXIT / RESTART / SHUTDOWN"));
        snprintf(g_status_line1, sizeof(g_status_line1), "%s",
                 tr("Elige menu R4, reinicio o apagado", "Choose R4 loader, restart or power off"));
        snprintf(g_status_line2, sizeof(g_status_line2), "MURPHY GAMES " APP_SUBTITLE_STR);
        g_status_col = COL_CYAN;
    }
}

static void init_or_restart_app_state(bool is_restart) {
    g_modal = MODAL_NONE;
    g_confirm = CONFIRM_NONE;
    g_busy = false;
    g_prog_pct = 0;
    g_diag_has_run = false;
    g_last_diag_txt[0] = '\0';

    if (g_fat_ok) {
        sd_ensure_app_tree(g_sd_root);
        cfg_init_defaults(&g_cfg, g_sd_root);
        cfg_load_shared_config(&g_cfg, g_sd_root);
        cfg_save_shared_config(&g_cfg, g_sd_root);
    } else {
        cfg_init_defaults(&g_cfg, g_sd_root);
    }

    ui_set_colorblind(g_cfg.colorblind);
    ui_set_screen_mode(g_cfg.screen_mode);

    /* Start GRAB browser at /murphysync/ so the user immediately sees the ROM/ folder pinned first */
    sd_path_build(g_cwd, sizeof(g_cwd), g_sd_root, "");
    g_tab = TAB_FLASH;
    g_prev_tab = TAB_FLASH;
    g_tab_offset = 0;
    g_dump_sel = 0;
    g_diag_sel = 0;
    g_diag_scroll = 0;
    g_erase_modal_sel = 0;
    g_conf_sel = 0;
    g_conf_scroll = 0;
    g_exit_sel = 0;

    if (!g_is_dsi) {
        slot2_init_bus();
    }
    refresh_cart_probe();
    load_directory(FLASH_BROWSE_FILTER);
    sync_selection_status();

    if (is_restart) {
        snprintf(g_status_title, sizeof(g_status_title), "%s",
                 tr("APLICACION REINICIADA OK", "APPLICATION RESTARTED OK"));
        snprintf(g_status_line2, sizeof(g_status_line2), "/murphysync/config.txt");
        g_status_col = COL_GREEN;
    }
}

static void execute_confirmed_action(void) {
    ConfirmAction act = g_confirm;
    g_confirm = CONFIRM_NONE;

    if (act == CONFIRM_REBOOT_DS) {
        ui_fade_to_black();
        ui_set_screen_mode(UI_SCREEN_DUAL);
        g_reboot_console = true;
        g_quit_to_loader = true;
        return;
    }
    if (act == CONFIRM_POWER_OFF) {
        ui_fade_to_black();
        systemShutDown();
        return;
    }

    g_busy = true;
    g_prog_pct = 0;
    reset_op_telemetry(false);

    char err[64] = "";
    bool ok = false;

    if (act == CONFIRM_FLASH_ROM && g_sel >= 0 && g_sel < g_file_count && !g_files[g_sel].is_dir) {
        if (g_is_dsi || !g_cart.writable) {
            g_busy = false;
            return;
        }
        char full[MAX_PATH_LEN + 132];
        snprintf(full, sizeof(full), "%s%s", g_cwd, g_files[g_sel].name);
        render_ui();

        /* Step 1/3: Automatic backup of current save + current ROM (unless Direct Mode X) */
        bool backup_ok = true;
        bool backup_cancelled = false;
        char bak_path[MAX_PATH_LEN + 48];
        bak_path[0] = '\0';
        if (!g_flash_skip_backup && g_fat_ok && g_cart.cart_present &&
            (g_cart.rom_header_valid || g_cart.raw_word0 != 0xFFFFU)) {
            /* Best-effort automatic save backup before overwriting ROM */
            if (g_cart_info.save_kind != SAVE_TGT_NONE) {
                char sav_bak[MAX_PATH_LEN + 48];
                char sav_err[64] = "";
                build_unique_save_backup_path(sav_bak, sizeof(sav_bak), g_cart_info.game_code);
                snprintf(g_status_line1, sizeof(g_status_line1), "1/3 Save: %.*s", 22, sd_path_short(sav_bak));
                if (g_cart_info.save_kind == SAVE_TGT_GBA_NOR) {
                    slot2_backup_batteryless_save(&g_cart, g_cart_info.save_off, g_cart_info.save_size,
                                                  sav_bak, on_backup_progress, sav_err, sizeof(sav_err));
                } else if (g_cart_info.save_kind == SAVE_TGT_GBA_FLASH) {
                    slot2_backup_gba_flash(g_cart_info.save_size, sav_bak, on_backup_progress, sav_err, sizeof(sav_err));
                } else if (g_cart_info.save_kind == SAVE_TGT_GBA_SRAM) {
                    slot2_backup_sram(sav_bak, on_backup_progress, sav_err, sizeof(sav_err));
                }
            }

            sd_ensure_dir(g_cfg.backup_dir);
            build_unique_backup_path(bak_path, sizeof(bak_path));
            uint32_t bak_size = slot2_smart_backup_size(&g_cart, g_files[g_sel].size);
            snprintf(g_status_line1, sizeof(g_status_line1), "1/3 Bak %luMB: %.*s",
                     (unsigned long)(bak_size >> 20), 18, sd_path_short(bak_path));
            reset_op_telemetry(true);
            backup_ok = slot2_dump_rom_to_file_ex(
                bak_path, bak_size, on_backup_progress, check_user_cancel_b,
                &backup_cancelled, err, sizeof(err)
            );
            if (!backup_ok) {
                if (backup_cancelled) {
                    snprintf(err, sizeof(err), "%s",
                             tr("Backup cancelado (B). Cartucho intacto.", "Backup cancelled (B). Cart untouched."));
                } else {
                    snprintf(err, sizeof(err), "%s",
                             tr("Backup fallo; usa X (Directo) si deseas.", "Backup failed; use X (Direct) to skip."));
                }
            }
        }

        /* Step 2/3: Mandatory automatic clean erase (NOR save + internal ROM sectors) */
        bool erase_ok = false;
        if (backup_ok) {
            g_prog_pct = 0;
            reset_op_telemetry(false);
            snprintf(g_status_line1, sizeof(g_status_line1), "%s",
                     tr("2/3 Limpiando Save NOR y sectores ROM", "2/3 Wiping NOR save & ROM sectors"));
            if (g_cart.total_size >= 0x01000000U) {
                char bl_err[64] = "";
                slot2_erase_batteryless_save(&g_cart, on_erase_progress, bl_err, sizeof(bl_err));
            }
            erase_ok = slot2_erase_rom_sectors(
                &g_cart, g_files[g_sel].size, on_erase_progress, err, sizeof(err)
            );
        }

        /* Step 3/3: Flash & verify ROM onto freshly erased sectors */
        if (backup_ok && erase_ok) {
            g_prog_pct = 0;
            reset_op_telemetry(false);
            snprintf(g_status_line1, sizeof(g_status_line1), "3/3 %.*s",
                     (int)(sizeof(g_status_line1) - 6), g_files[g_sel].name);
            ok = slot2_flash_gba_file_ex(
                &g_cart, full, g_files[g_sel].size, true, on_write_step3_progress, err, sizeof(err)
            );
            if (ok) {
                refresh_cart_probe();
                g_diag_has_run = false;
                refresh_sd_free_space();
                snprintf(g_status_title, sizeof(g_status_title), "%s",
                         g_flash_skip_backup
                             ? tr("EXITO! BORRADO + GRABACION OK", "SUCCESS! ERASE + FLASH OK")
                             : tr("EXITO! 3 PASOS COMPLETADOS OK", "SUCCESS! 3-STEP FLASH OK"));
                snprintf(g_status_line2, sizeof(g_status_line2), "%.*s",
                         (int)(sizeof(g_status_line2) - 1),
                         bak_path[0] ? sd_path_short(bak_path) : g_files[g_sel].name);
                g_status_col = COL_GREEN;
            }
        }
        g_flash_skip_backup = false;
    } else if ((act == CONFIRM_FLASH_SAVE && g_sel >= 0 && g_sel < g_file_count && !g_files[g_sel].is_dir) ||
               (act == CONFIRM_RESTORE_SAVE_AUTO && g_auto_save_path[0] != '\0')) {
        if (!g_save_plan.writable) {
            g_busy = false;
            return;
        }
        char full[MAX_PATH_LEN + 132];
        const char *disp_name = "";
        if (act == CONFIRM_RESTORE_SAVE_AUTO) {
            snprintf(full, sizeof(full), "%s", g_auto_save_path);
            disp_name = sd_path_short(g_auto_save_path);
        } else {
            snprintf(full, sizeof(full), "%s%s", g_cwd, g_files[g_sel].name);
            disp_name = g_files[g_sel].name;
        }
        render_ui();

        /* Step 1/3: Automatic backup of current cartridge save into /murphysync/saves/backup/ */
        char bak_path[MAX_PATH_LEN + 48];
        bak_path[0] = '\0';
        bool backup_ok = true;
        if (g_fat_ok) {
            build_unique_save_backup_path(bak_path, sizeof(bak_path), g_save_plan.cart_code);
            snprintf(g_status_line1, sizeof(g_status_line1), "1/3 Bak: %.*s",
                     24, sd_path_short(bak_path));
            if (g_save_plan.kind == SAVE_TGT_GBA_NOR) {
                backup_ok = slot2_backup_batteryless_save(
                    &g_cart, g_save_plan.save_off, g_save_plan.target_size,
                    bak_path, on_backup_progress, err, sizeof(err));
            } else if (g_save_plan.kind == SAVE_TGT_GBA_FLASH) {
                backup_ok = slot2_backup_gba_flash(
                    g_save_plan.target_size, bak_path, on_backup_progress, err, sizeof(err));
            } else if (g_save_plan.kind == SAVE_TGT_GBA_SRAM) {
                backup_ok = slot2_backup_sram(bak_path, on_backup_progress, err, sizeof(err));
            } else if (g_save_plan.kind == SAVE_TGT_NDS_SPI) {
                backup_ok = slot1_nds_backup_save(
                    g_save_plan.target_size, g_save_plan.is_nds_flash,
                    bak_path, on_backup_progress, err, sizeof(err));
            }
            if (!backup_ok) {
                snprintf(err, sizeof(err), "%s",
                         tr("Backup save fallo; grabado cancelado.", "Save backup failed; write aborted."));
            }
        }

        /* Step 2/3: Mandatory automatic clean erase of target save memory */
        bool erase_ok = false;
        if (backup_ok) {
            g_prog_pct = 0;
            reset_op_telemetry(false);
            snprintf(g_status_line1, sizeof(g_status_line1), "%s",
                     tr("2/3 Borrando memoria save previa...", "2/3 Erasing previous save memory..."));
            if (g_save_plan.kind == SAVE_TGT_GBA_NOR) {
                erase_ok = slot2_erase_batteryless_save(&g_cart, on_erase_progress, err, sizeof(err));
            } else if (g_save_plan.kind == SAVE_TGT_GBA_FLASH) {
                erase_ok = slot2_erase_gba_flash(g_save_plan.target_size, on_erase_progress, err, sizeof(err));
            } else if (g_save_plan.kind == SAVE_TGT_GBA_SRAM) {
                erase_ok = slot2_erase_sram(on_erase_progress, err, sizeof(err));
            } else if (g_save_plan.kind == SAVE_TGT_NDS_SPI) {
                erase_ok = slot1_nds_erase_save(
                    g_save_plan.target_size, g_save_plan.is_nds_flash, on_erase_progress, err, sizeof(err));
            }
        }

        /* Step 3/3: Inject & verify new save file */
        if (backup_ok && erase_ok) {
            g_prog_pct = 0;
            reset_op_telemetry(false);
            snprintf(g_status_line1, sizeof(g_status_line1), "3/3 %.*s",
                     (int)(sizeof(g_status_line1) - 6), disp_name);
            if (g_save_plan.kind == SAVE_TGT_GBA_NOR) {
                ok = slot2_flash_batteryless_save(
                    &g_cart, g_save_plan.save_off, g_save_plan.backup_off,
                    full, g_save_plan.payload_size, on_write_step3_progress, err, sizeof(err));
            } else if (g_save_plan.kind == SAVE_TGT_GBA_FLASH) {
                ok = slot2_flash_gba_flash(
                    g_save_plan.target_size, full, g_save_plan.payload_size,
                    on_write_step3_progress, err, sizeof(err));
            } else if (g_save_plan.kind == SAVE_TGT_GBA_SRAM) {
                ok = slot2_flash_sram_file(
                    full, g_save_plan.payload_size, on_write_step3_progress, err, sizeof(err));
            } else if (g_save_plan.kind == SAVE_TGT_NDS_SPI) {
                ok = slot1_nds_flash_save(
                    g_save_plan.target_size, g_save_plan.is_nds_flash,
                    full, g_save_plan.payload_size, on_write_step3_progress, err, sizeof(err));
            }
            if (ok) {
                g_diag_has_run = false;
                refresh_sd_free_space();
                snprintf(g_status_title, sizeof(g_status_title), "%s",
                         tr("EXITO! PARTIDA GRABADA (3 PASOS)", "SUCCESS! SAVE WRITTEN (3-STEP)"));
                snprintf(g_status_line2, sizeof(g_status_line2), "%.*s",
                         (int)(sizeof(g_status_line2) - 1),
                         bak_path[0] ? sd_path_short(bak_path) : "/murphysync/saves/backup/");
                g_status_col = COL_GREEN;
            }
        }
    } else if (act == CONFIRM_ERASE_SAVE) {
        snprintf(g_status_line1, sizeof(g_status_line1), "%s (%s)",
                 tr("Borrando Save:", "Erasing Save:"), g_cart_info.save_desc);
        if (g_cart_info.save_kind == SAVE_TGT_GBA_NOR) {
            ok = slot2_erase_batteryless_save(&g_cart, on_progress, err, sizeof(err));
        } else if (g_cart_info.save_kind == SAVE_TGT_GBA_FLASH) {
            ok = slot2_erase_gba_flash(g_cart_info.save_size, on_progress, err, sizeof(err));
        } else if (g_cart_info.save_kind == SAVE_TGT_GBA_SRAM) {
            ok = slot2_erase_sram(on_progress, err, sizeof(err));
        } else if (g_cart_info.save_kind == SAVE_TGT_NDS_SPI) {
            ok = slot1_nds_erase_save(g_cart_info.save_size, g_cart_info.is_nds_flash, on_progress, err, sizeof(err));
        } else {
            snprintf(err, sizeof(err), "%s", tr("Sin memoria save borrable.", "No erasable save memory."));
        }
        if (ok) {
            refresh_cart_probe();
            g_diag_has_run = false;
            snprintf(g_status_title, sizeof(g_status_title), "%s",
                     tr("SAVE BORRADO CON EXITO", "SAVE ERASED OK"));
            snprintf(g_status_line2, sizeof(g_status_line2), "%s",
                     tr("Partida reiniciada a cero.", "Save wiped cleanly for new game."));
            g_status_col = COL_GREEN;
        }
    } else if (act == CONFIRM_ERASE_ROM) {
        uint32_t wipe_sz = (g_cart_info.rom_size >= 1024U * 1024U && g_cart_info.rom_size <= g_cart.total_size)
                               ? g_cart_info.rom_size
                               : g_cart.total_size;
        snprintf(g_status_line1, sizeof(g_status_line1), "%s (%luMB)",
                 tr("Borrando ROM NOR", "Erasing NOR ROM"), (unsigned long)(wipe_sz >> 20));
        ok = slot2_erase_rom_sectors(&g_cart, wipe_sz, on_progress, err, sizeof(err));
        if (ok) {
            refresh_cart_probe();
            g_diag_has_run = false;
            snprintf(g_status_title, sizeof(g_status_title), "%s",
                     tr("ROM INTERNA BORRADA OK", "INTERNAL ROM ERASED OK"));
            snprintf(g_status_line2, sizeof(g_status_line2), "%s",
                     tr("Cartucho limpio y listo para grabar.", "Cartridge clean & ready to flash."));
            g_status_col = COL_GREEN;
        }
    } else if (act == CONFIRM_ERASE_FULL) {
        snprintf(g_status_line1, sizeof(g_status_line1), "%s (%luMB)",
                 tr("Borrado total NOR", "Full NOR Wipe"), (unsigned long)(g_cart.total_size >> 20));
        bool bl_ok = true;
        if (g_cart.total_size >= 0x01000000U) {
            bl_ok = slot2_erase_batteryless_save(&g_cart, on_progress, err, sizeof(err));
        }
        if (bl_ok) {
            ok = slot2_erase_rom_sectors(&g_cart, g_cart.total_size, on_progress, err, sizeof(err));
        }
        if (ok) {
            refresh_cart_probe();
            g_diag_has_run = false;
            snprintf(g_status_title, sizeof(g_status_title), "%s",
                     tr("BORRADO TOTAL COMPLETADO", "FULL WIPE COMPLETED OK"));
            snprintf(g_status_line2, sizeof(g_status_line2), "%s",
                     tr("ROM y Save NOR limpios al 100%%.", "NOR ROM & Save 100%% wiped."));
            g_status_col = COL_GREEN;
        }
    }

    if (!ok) {
        snprintf(g_status_title, sizeof(g_status_title), "%s",
                 tr("ERROR EN OPERACION", "OPERATION FAILED"));
        snprintf(g_status_line2, sizeof(g_status_line2), "%.*s",
                 (int)(sizeof(g_status_line2) - 1),
                 err[0] ? err : tr("Fallo desconocido.", "Unknown error."));
        g_status_col = COL_RED;
        g_prog_pct = 0;
    }

    g_busy = false;
}

static void trigger_manual_erase_option(void) {
    if (g_erase_modal_sel == 3) {
        refresh_cart_probe();
        g_diag_has_run = false;
        return;
    }
    if (g_erase_modal_sel == 0) {
        if (g_cart_info.save_kind == SAVE_TGT_NONE) {
            snprintf(g_status_title, sizeof(g_status_title), "%s", tr("SIN SAVE BORRABLE", "NO ERASABLE SAVE"));
            snprintf(g_status_line2, sizeof(g_status_line2), "%s", g_cart_info.class_detail);
            g_status_col = COL_RED;
            g_modal = MODAL_NONE;
            return;
        }
        snprintf(g_confirm_target, sizeof(g_confirm_target), "%s (%s)",
                 tr("Borrar Save a cero", "Wipe Save to zero"), g_cart_info.save_desc);
        g_modal = MODAL_NONE;
        g_confirm = CONFIRM_ERASE_SAVE;
    } else if (g_erase_modal_sel == 1) {
        if (g_is_dsi || !g_cart.writable) {
            snprintf(g_status_title, sizeof(g_status_title), "%s", tr("NO GRABABLE", "NOT WRITABLE"));
            snprintf(g_status_line2, sizeof(g_status_line2), "%s",
                     g_is_dsi ? tr("Solo GBA repro en DS/DS Lite.", "GBA repro on DS/DS Lite only.")
                              : tr("Cartucho original / solo lectura.", "Original / read-only cartridge."));
            g_status_col = COL_RED;
            g_modal = MODAL_NONE;
            return;
        }
        snprintf(g_confirm_target, sizeof(g_confirm_target), "%s (%luMB)?",
                 tr("Borrar ROM interna NOR", "Erase internal NOR ROM"),
                 (unsigned long)(g_cart_info.rom_size >> 20));
        g_modal = MODAL_NONE;
        g_confirm = CONFIRM_ERASE_ROM;
    } else {
        if (g_is_dsi || !g_cart.writable) {
            snprintf(g_status_title, sizeof(g_status_title), "%s", tr("NO GRABABLE", "NOT WRITABLE"));
            snprintf(g_status_line2, sizeof(g_status_line2), "%s",
                     g_is_dsi ? tr("Solo GBA repro en DS/DS Lite.", "GBA repro on DS/DS Lite only.")
                              : tr("Cartucho original / solo lectura.", "Original / read-only cartridge."));
            g_status_col = COL_RED;
            g_modal = MODAL_NONE;
            return;
        }
        snprintf(g_confirm_target, sizeof(g_confirm_target), "%s (%luMB)?",
                 tr("BORRADO TOTAL ROM + SAVE", "FULL WIPE ROM + SAVE"),
                 (unsigned long)(g_cart.total_size >> 20));
        g_modal = MODAL_NONE;
        g_confirm = CONFIRM_ERASE_FULL;
    }
}

static void trigger_primary_action(void) {
    if (g_tab == TAB_FLASH) {
        if (g_file_count <= 0 || g_sel < 0 || g_sel >= g_file_count) return;
        if (g_files[g_sel].is_dir) {
            enter_dir(g_files[g_sel].name, FLASH_BROWSE_FILTER);
            sync_selection_status();
            return;
        }
        if (is_save_file(g_files[g_sel].name)) {
            char full[MAX_PATH_LEN + 132];
            snprintf(full, sizeof(full), "%s%s", g_cwd, g_files[g_sel].name);
            analyze_save_inject_target(full, g_files[g_sel].size, &g_save_plan);
            snprintf(g_confirm_target, sizeof(g_confirm_target), "SAVE: %.*s",
                     108, g_files[g_sel].name);
            g_confirm = CONFIRM_FLASH_SAVE;
            return;
        }
        /* Live pre-flash cartridge detection & classification before flashing */
        refresh_cart_probe();
        snprintf(g_confirm_target, sizeof(g_confirm_target), "ROM: %.*s",
                 108, g_files[g_sel].name);
        g_confirm = CONFIRM_FLASH_ROM;
    } else if (g_tab == TAB_DUMP) {
        if (g_dump_sel == 3) {
            refresh_cart_probe();
            g_diag_has_run = false;
            snprintf(g_status_title, sizeof(g_status_title), "%s",
                     tr("ANALISIS ACTUALIZADO", "CARTRIDGE ANALYSIS UPDATED"));
            snprintf(g_status_line1, sizeof(g_status_line1), "%s (%s)",
                     g_cart_info.title, g_cart_info.game_code);
            snprintf(g_status_line2, sizeof(g_status_line2), "%.*s",
                     (int)(sizeof(g_status_line2) - 1), g_cart_info.class_detail);
            g_status_col = g_cart_info.present ? COL_GREEN : COL_YELLOW;
            return;
        }

        if (!g_fat_ok) {
            snprintf(g_status_title, sizeof(g_status_title), "%s", tr("ERROR MICROSD", "MICROSD ERROR"));
            snprintf(g_status_line2, sizeof(g_status_line2), "%s", tr("MicroSD no montada.", "MicroSD not mounted."));
            g_status_col = COL_RED;
            return;
        }

        /* Always run live cartridge analysis before executing extraction/save actions */
        refresh_cart_probe();
        if (!g_cart_info.present) {
            snprintf(g_status_title, sizeof(g_status_title), "%s", tr("SIN CARTUCHO VALIDO", "NO VALID CARTRIDGE"));
            snprintf(g_status_line2, sizeof(g_status_line2), "%.*s",
                     (int)(sizeof(g_status_line2) - 1), g_cart_info.class_detail);
            g_status_col = COL_RED;
            return;
        }

        if (g_dump_sel == 0) {
            /* Action 0: Extract ROM (.gba on DS/DSL Slot-2 or .nds on DSi Slot-1) using automatic standard capacity */
            sd_path_enforce_dir(g_cfg.dump_dir, sizeof(g_cfg.dump_dir), g_sd_root, "volcados/");
            sd_ensure_dir(g_cfg.dump_dir);
            char out_path[MAX_PATH_LEN + 40];
            uint32_t sz = g_cart_info.rom_size;
            snprintf(out_path, sizeof(out_path), "%s%s.%s",
                     g_cfg.dump_dir, g_cart_info.game_code, g_cart_info.is_nds ? "nds" : "gba");
            g_busy = true;
            g_prog_pct = 0;
            reset_op_telemetry(true);
            snprintf(g_status_line1, sizeof(g_status_line1), "%luMB -> %.*s",
                     (unsigned long)(sz >> 20), 22, sd_path_short(out_path));
            char err[64] = "";
            bool dump_cancelled = false;
            bool ok = g_cart_info.is_nds
                          ? slot1_nds_dump_rom_to_file(out_path, sz, on_progress, check_user_cancel_b,
                                                       &dump_cancelled, err, sizeof(err))
                          : slot2_dump_rom_to_file_ex(out_path, sz, on_progress, check_user_cancel_b,
                                                      &dump_cancelled, err, sizeof(err));
            g_busy = false;
            g_op_cancellable = false;
            refresh_sd_free_space();
            if (ok) {
                snprintf(g_status_title, sizeof(g_status_title), "%s",
                         tr("ROM EXTRAIDA EN /murphysync/", "ROM EXTRACTED TO /murphysync/"));
                snprintf(g_status_line2, sizeof(g_status_line2), "%.*s",
                         (int)(sizeof(g_status_line2) - 1), sd_path_short(out_path));
                g_status_col = COL_GREEN;
            } else {
                snprintf(g_status_title, sizeof(g_status_title), "%s",
                         dump_cancelled ? tr("EXTRACCION CANCELADA (B)", "EXTRACTION CANCELLED (B)")
                                        : tr("ERROR AL EXTRAER ROM", "ROM EXTRACTION ERROR"));
                snprintf(g_status_line2, sizeof(g_status_line2), "%.*s", (int)(sizeof(g_status_line2) - 1), err);
                g_status_col = dump_cancelled ? COL_YELLOW : COL_RED;
                g_prog_pct = 0;
            }
        } else if (g_dump_sel == 1) {
            /* Action 1: Extract / Backup Save (.sav) automatically routed by hardware classification */
            if (g_cart_info.save_kind == SAVE_TGT_NONE) {
                snprintf(g_status_title, sizeof(g_status_title), "%s", tr("SIN MEMORIA SAVE", "NO SAVE MEMORY"));
                snprintf(g_status_line2, sizeof(g_status_line2), "%.*s",
                         (int)(sizeof(g_status_line2) - 1), g_cart_info.save_desc);
                g_status_col = COL_RED;
                return;
            }
            sd_path_enforce_dir(g_cfg.save_dir, sizeof(g_cfg.save_dir), g_sd_root, "saves/");
            sd_ensure_dir(g_cfg.save_dir);
            char out_path[MAX_PATH_LEN + 32];
            snprintf(out_path, sizeof(out_path), "%s%s.sav", g_cfg.save_dir, g_cart_info.game_code);
            g_busy = true;
            g_prog_pct = 0;
            reset_op_telemetry(false);
            snprintf(g_status_line1, sizeof(g_status_line1), "%s -> %.*s",
                     g_cart_info.class_short, 18, sd_path_short(out_path));
            char err[64] = "";
            bool ok = false;
            if (g_cart_info.save_kind == SAVE_TGT_GBA_NOR) {
                ok = slot2_backup_batteryless_save(&g_cart, g_cart_info.save_off, g_cart_info.save_size,
                                                   out_path, on_progress, err, sizeof(err));
            } else if (g_cart_info.save_kind == SAVE_TGT_GBA_FLASH) {
                ok = slot2_backup_gba_flash(g_cart_info.save_size, out_path, on_progress, err, sizeof(err));
            } else if (g_cart_info.save_kind == SAVE_TGT_GBA_SRAM) {
                ok = slot2_backup_sram(out_path, on_progress, err, sizeof(err));
            } else if (g_cart_info.save_kind == SAVE_TGT_NDS_SPI) {
                ok = slot1_nds_backup_save(g_cart_info.save_size, g_cart_info.is_nds_flash,
                                           out_path, on_progress, err, sizeof(err));
            }
            g_busy = false;
            refresh_sd_free_space();
            if (ok) {
                snprintf(g_status_title, sizeof(g_status_title), "%s",
                         tr("PARTIDA EXTRAIDA OK (.SAV)", "SAVE EXTRACTED OK (.SAV)"));
                snprintf(g_status_line2, sizeof(g_status_line2), "%.*s",
                         (int)(sizeof(g_status_line2) - 1), sd_path_short(out_path));
                g_status_col = COL_GREEN;
            } else {
                snprintf(g_status_title, sizeof(g_status_title), "%s",
                         tr("ERROR EXTRAYENDO PARTIDA", "SAVE EXTRACTION ERROR"));
                snprintf(g_status_line2, sizeof(g_status_line2), "%.*s", (int)(sizeof(g_status_line2) - 1), err);
                g_status_col = COL_RED;
                g_prog_pct = 0;
            }
        } else {
            /* Action 2: Restore saved game (<CODE>.sav) via 3-step pipeline, or browse /murphysync/saves/ */
            sd_path_enforce_dir(g_cfg.save_dir, sizeof(g_cfg.save_dir), g_sd_root, "saves/");
            sd_ensure_dir(g_cfg.save_dir);
            snprintf(g_auto_save_path, sizeof(g_auto_save_path), "%s%s.sav",
                     g_cfg.save_dir, g_cart_info.game_code);
            struct stat st;
            if (stat(g_auto_save_path, &st) == 0 && st.st_size > 0) {
                analyze_save_inject_target(g_auto_save_path, (uint32_t)st.st_size, &g_save_plan);
                snprintf(g_confirm_target, sizeof(g_confirm_target), "RESTORE: %s.sav",
                         g_cart_info.game_code);
                g_confirm = CONFIRM_RESTORE_SAVE_AUTO;
            } else {
                /* Open /murphysync/saves/ directly inside GRAB so user can select any .sav/.dsv file */
                snprintf(g_cwd, sizeof(g_cwd), "%s", g_cfg.save_dir);
                select_tab_direct(TAB_FLASH);
                load_directory(FLASH_BROWSE_FILTER);
                snprintf(g_status_title, sizeof(g_status_title), "%s",
                         tr("ELIGE ARCHIVO .SAV EN GRAB", "PICK .SAV FILE IN FLASH"));
                snprintf(g_status_line1, sizeof(g_status_line1), "%s%s.sav %s",
                         sd_path_short(g_cfg.save_dir), g_cart_info.game_code,
                         tr("no existe", "not found"));
                snprintf(g_status_line2, sizeof(g_status_line2), "%s",
                         tr("Selecciona cualquier .sav y pulsa A", "Select any .sav file and press A"));
                g_status_col = COL_YELLOW;
            }
        }
    } else if (g_tab == TAB_DIAG) {
        if (g_diag_sel == 0) {
            g_diag_slot_pref = (DiagSlotPref)(((int)g_diag_slot_pref + 1) % 3);
            run_full_cart_diagnostic(true);
        } else if (g_diag_sel == 1) {
            run_full_cart_diagnostic(true);
        } else if (g_diag_sel == 2) {
            if (!g_diag_has_run) {
                run_full_cart_diagnostic(true);
            } else {
                export_diag_txt_now(false);
            }
        } else {
            g_modal = MODAL_DIAG_ALERTS;
        }
    } else if (g_tab == TAB_CONF) {
        if (g_conf_sel == 0) {
            g_save_preset_idx = (g_save_preset_idx + 1) % SAVE_PRESETS;
            sd_path_build(g_cfg.save_dir, sizeof(g_cfg.save_dir), g_sd_root, SAVE_PRESET_REL[g_save_preset_idx]);
            sd_ensure_dir(g_cfg.save_dir);
            if (g_fat_ok) cfg_save_shared_config(&g_cfg, g_sd_root);
            snprintf(g_status_title, sizeof(g_status_title), "%s",
                     tr("CARPETA SAVES GUARDADA", "SAVE FOLDER UPDATED"));
            snprintf(g_status_line2, sizeof(g_status_line2), "%.*s", 36, sd_path_short(g_cfg.save_dir));
            g_status_col = COL_GREEN;
        } else if (g_conf_sel == 1) {
            g_dump_preset_idx = (g_dump_preset_idx + 1) % DUMP_PRESETS;
            sd_path_build(g_cfg.dump_dir, sizeof(g_cfg.dump_dir), g_sd_root, DUMP_PRESET_REL[g_dump_preset_idx]);
            sd_ensure_dir(g_cfg.dump_dir);
            if (g_fat_ok) cfg_save_shared_config(&g_cfg, g_sd_root);
            snprintf(g_status_title, sizeof(g_status_title), "%s",
                     tr("CARPETA VOLCADOS GUARDADA", "DUMP FOLDER UPDATED"));
            snprintf(g_status_line2, sizeof(g_status_line2), "%.*s", 36, sd_path_short(g_cfg.dump_dir));
            g_status_col = COL_GREEN;
        } else if (g_conf_sel == 2) {
            g_cfg.screen_mode = (UiScreenMode)(((int)g_cfg.screen_mode + 1) % 3);
            ui_set_screen_mode(g_cfg.screen_mode);
            clamp_scroll(&g_sel, &g_scroll, g_file_count);
            clamp_scroll(&g_diag_sel, &g_diag_scroll, DIAG_ITEM_COUNT);
            clamp_scroll(&g_conf_sel, &g_conf_scroll, CONF_ITEM_COUNT);
            if (g_fat_ok) cfg_save_shared_config(&g_cfg, g_sd_root);
            snprintf(g_status_title, sizeof(g_status_title), "%s",
                     tr("MODO DE PANTALLA GUARDADO", "SCREEN MODE SAVED"));
            snprintf(g_status_line2, sizeof(g_status_line2), "/murphysync/config.txt");
            g_status_col = COL_CYAN;
        } else if (g_conf_sel == 3) {
            g_cfg.colorblind = !g_cfg.colorblind;
            ui_set_colorblind(g_cfg.colorblind);
            if (g_fat_ok) cfg_save_shared_config(&g_cfg, g_sd_root);
            snprintf(g_status_title, sizeof(g_status_title), "%s",
                     tr("PALETA GUARDADA", "PALETTE SAVED"));
            snprintf(g_status_line2, sizeof(g_status_line2), "%s",
                     g_cfg.colorblind ? "Okabe-Ito ON (/murphysync/config.txt)" : "Murphy Neon (/murphysync/config.txt)");
            g_status_col = COL_GREEN;
        } else if (g_conf_sel == 4) {
            g_cfg.lang = (g_cfg.lang == APP_LANG_ES) ? APP_LANG_EN : APP_LANG_ES;
            if (g_fat_ok) cfg_save_shared_config(&g_cfg, g_sd_root);
            sync_selection_status();
            snprintf(g_status_title, sizeof(g_status_title), "%s",
                     tr("IDIOMA: ESPANOL", "LANGUAGE: ENGLISH"));
            g_status_col = COL_GREEN;
        } else if (g_conf_sel == 5) {
            g_modal = MODAL_HARDWARE;
        } else if (g_conf_sel == 6) {
            g_guide_page = 0;
            g_modal = MODAL_GUIDE;
        } else {
            g_modal = MODAL_ABOUT;
        }
    } else if (g_tab == TAB_EXIT) {
        if (g_exit_sel == 0) {
            ui_fade_to_black();
            ui_set_screen_mode(UI_SCREEN_DUAL);
            g_quit_to_loader = true;
        } else if (g_exit_sel == 1) {
            init_or_restart_app_state(true);
        } else if (g_exit_sel == 2) {
            snprintf(g_confirm_target, sizeof(g_confirm_target), "%s",
                     tr("Reiniciar la consola Nintendo DS/DSi?", "Reboot Nintendo DS/DSi console?"));
            g_confirm = CONFIRM_REBOOT_DS;
        } else {
            snprintf(g_confirm_target, sizeof(g_confirm_target), "%s",
                     tr("Apagar la consola Nintendo DS?", "Power off Nintendo DS console?"));
            g_confirm = CONFIRM_POWER_OFF;
        }
    }
}

static void trigger_secondary_x(void) {
    if (g_tab == TAB_FLASH) {
        /* Integrated Manual Erase / Recovery right inside GRAB */
        refresh_cart_probe();
        g_erase_modal_sel = 0;
        g_modal = MODAL_MANUAL_ERASE;
        return;
    }
    if (g_tab == TAB_DIAG) {
        run_full_cart_diagnostic(true);
        return;
    }
    if (g_tab == TAB_CONF) {
        g_guide_page = 0;
        g_modal = MODAL_GUIDE;
        return;
    }
    refresh_cart_probe();
    g_diag_has_run = false;
    snprintf(g_status_title, sizeof(g_status_title), "%s",
             g_is_dsi ? tr("DSi SLOT-1 RE-ANALIZADO", "DSi SLOT-1 RE-ANALYZED")
                      : tr("DSL SLOT-2 RE-ANALIZADO", "DSL SLOT-2 RE-ANALYZED"));
    snprintf(g_status_line1, sizeof(g_status_line1), "%s (%s)",
             g_cart_info.title, g_cart_info.game_code);
    snprintf(g_status_line2, sizeof(g_status_line2), "%.*s",
             (int)(sizeof(g_status_line2) - 1), g_cart_info.class_detail);
    g_status_col = g_cart_info.present ? COL_GREEN : COL_YELLOW;
}

static void trigger_tertiary_y(void) {
    if (g_tab == TAB_DIAG) {
        if (!g_diag_has_run) {
            run_full_cart_diagnostic(true);
        } else {
            export_diag_txt_now(false);
        }
        return;
    }
    if (g_tab == TAB_CONF) {
        snprintf(g_cfg.save_dir, sizeof(g_cfg.save_dir), "%.*s", (int)(sizeof(g_cfg.save_dir) - 2), g_cwd);
        sd_path_enforce_dir(g_cfg.save_dir, sizeof(g_cfg.save_dir), g_sd_root, "saves/");
        if (g_fat_ok) cfg_save_shared_config(&g_cfg, g_sd_root);
        snprintf(g_status_title, sizeof(g_status_title), "%s",
                 tr("SAVES = CARPETA DE GRAB", "SAVES = CURRENT FLASH DIR"));
        snprintf(g_status_line2, sizeof(g_status_line2), "%.*s", 36, sd_path_short(g_cfg.save_dir));
        g_status_col = COL_GREEN;
        return;
    }
    load_directory(FLASH_BROWSE_FILTER);
    sync_selection_status();
}

static void handle_touch_input(int px, int py, bool *dirty) {
    UiScreenMode m = ui_get_screen_mode();
    if (m == UI_SCREEN_TOP_ONLY) {
        return;
    }

    if (g_confirm != CONFIRM_NONE) {
        if (g_confirm == CONFIRM_FLASH_ROM) {
            bool can_go = (!g_is_dsi && g_cart.writable);
            if (py >= 136 && py <= 166) {
                if (px >= 10 && px <= 92 && can_go) {
                    g_flash_skip_backup = false;
                    execute_confirmed_action();
                    *dirty = true;
                } else if (px >= 96 && px <= 174 && can_go) {
                    g_flash_skip_backup = true;
                    execute_confirmed_action();
                    *dirty = true;
                } else if (px >= 178 && px <= 246) {
                    g_confirm = CONFIRM_NONE;
                    *dirty = true;
                }
            }
        } else if (g_confirm == CONFIRM_FLASH_SAVE || g_confirm == CONFIRM_RESTORE_SAVE_AUTO) {
            bool can_go = g_save_plan.writable;
            if (py >= 136 && py <= 166) {
                if (px >= 16 && px <= 122 && can_go) {
                    execute_confirmed_action();
                    *dirty = true;
                } else if (px >= 134 && px <= 240) {
                    g_confirm = CONFIRM_NONE;
                    *dirty = true;
                }
            }
        } else if (py >= 118 && py <= 148) {
            if (px >= 20 && px <= 122) {
                execute_confirmed_action();
                *dirty = true;
            } else if (px >= 134 && px <= 236) {
                g_confirm = CONFIRM_NONE;
                *dirty = true;
            }
        }
        return;
    }

    if (g_modal != MODAL_NONE) {
        if (g_modal == MODAL_MANUAL_ERASE && py >= 54 && py < 54 + ERASE_MODAL_ITEMS * 20) {
            int row = (py - 54) / 20;
            if (row >= 0 && row < ERASE_MODAL_ITEMS) {
                if (row == g_erase_modal_sel) {
                    trigger_manual_erase_option();
                } else {
                    g_erase_modal_sel = row;
                }
                *dirty = true;
            }
            return;
        }
        if (py >= 142 && py <= 172) {
            if (g_modal == MODAL_DIAG_ALERTS && px < 140) {
                export_diag_txt_now(false);
                *dirty = true;
            } else if (g_modal == MODAL_GUIDE && px < 140) {
                g_guide_page = (g_guide_page + 1) % GUIDE_PAGES;
                *dirty = true;
            } else if (g_modal == MODAL_MANUAL_ERASE && px < 140) {
                trigger_manual_erase_option();
                *dirty = true;
            } else if (g_modal == MODAL_HARDWARE && px < 74 && !g_cart.writable && g_cart.cart_present) {
                slot2_force_spansion_227e(&g_cart);
                classify_active_cart(&g_cart_info);
                snprintf(g_status_title, sizeof(g_status_title), "%s",
                         tr("MODO SPANSION 227E ACTIVO", "SPANSION 227E FORCED OK"));
                snprintf(g_status_line2, sizeof(g_status_line2), "16MB AMD 0x555 (1-word)");
                g_status_col = COL_GREEN;
                g_modal = MODAL_NONE;
                *dirty = true;
            } else if (g_modal == MODAL_HARDWARE && px >= 74 && px <= 156) {
                refresh_cart_probe();
                *dirty = true;
            } else {
                g_modal = MODAL_NONE;
                *dirty = true;
            }
        } else if (g_modal == MODAL_GUIDE && py >= 36 && py <= 140) {
            g_guide_page = (g_guide_page + 1) % GUIDE_PAGES;
            *dirty = true;
        }
        return;
    }

    bool single = (m == UI_SCREEN_BOTTOM_ONLY);
    int car_y0 = single ? 22 : 6;
    int car_y1 = single ? 42 : 44;
    int list_y0 = single ? 73 : 67;
    int list_y1 = single ? 142 : 156;
    int row_step = 17;
    int vr = visible_rows_now();

    if (py >= car_y0 && py <= car_y1) {
        if (px < 21) {
            step_tab(-1);
            sync_selection_status();
            *dirty = true;
        } else if (px > 236) {
            step_tab(+1);
            sync_selection_status();
            *dirty = true;
        } else {
            int slot = (px - 22) / 43;
            if (slot >= 0 && slot < CAROUSEL_SLOTS) {
                select_tab_direct(carousel_slot_tab(slot));
                sync_selection_status();
                *dirty = true;
            }
        }
        return;
    }

    if (py >= list_y0 && py <= list_y1) {
        if (g_tab == TAB_FLASH && g_file_count > 0) {
            int row = (py - list_y0) / row_step;
            int idx = g_scroll + row;
            if (row >= 0 && row < vr && idx < g_file_count) {
                if (idx == g_sel) trigger_primary_action();
                else { g_sel = idx; sync_selection_status(); }
                *dirty = true;
            }
        } else if (g_tab == TAB_DUMP) {
            int step = single ? 17 : 18;
            int row = (py - list_y0) / step;
            if (row >= 0 && row < DUMP_ITEM_COUNT) {
                if (row == g_dump_sel) trigger_primary_action();
                else { g_dump_sel = row; sync_selection_status(); }
                *dirty = true;
            }
        } else if (g_tab == TAB_DIAG) {
            int row = (py - list_y0) / row_step;
            int idx = g_diag_scroll + row;
            if (row >= 0 && row < vr && idx < DIAG_ITEM_COUNT) {
                g_diag_sel = idx;
                trigger_primary_action();
                *dirty = true;
            }
        } else if (g_tab == TAB_CONF) {
            int row = (py - list_y0) / row_step;
            int idx = g_conf_scroll + row;
            if (row >= 0 && row < vr && idx < CONF_ITEM_COUNT) {
                g_conf_sel = idx;
                trigger_primary_action();
                *dirty = true;
            }
        } else if (g_tab == TAB_EXIT) {
            int step = single ? 17 : 22;
            int start_y = list_y0 + (single ? 0 : 2);
            int row = (py - start_y) / step;
            if (py >= start_y && row >= 0 && row < EXIT_ITEM_COUNT) {
                if (row == g_exit_sel) trigger_primary_action();
                else { g_exit_sel = row; sync_selection_status(); }
                *dirty = true;
            }
        }
        return;
    }

    if (py >= 164 && py <= 188) {
        if (g_tab == TAB_EXIT) {
            if (px >= 6 && px <= 84) {
                trigger_primary_action();
                *dirty = true;
            } else if (px >= 86 && px <= 156) {
                select_tab_direct(g_prev_tab);
                sync_selection_status();
                *dirty = true;
            } else if (px >= 186 && px <= 220) {
                step_tab(-1);
                sync_selection_status();
                *dirty = true;
            } else if (px >= 221 && px <= 252) {
                step_tab(+1);
                sync_selection_status();
                *dirty = true;
            }
            return;
        }
        if (px >= 6 && px <= 78) {
            trigger_primary_action();
            *dirty = true;
        } else if (px >= 82 && px <= 148) {
            trigger_secondary_x();
            *dirty = true;
        } else if (px >= 152 && px <= 200) {
            trigger_tertiary_y();
            *dirty = true;
        } else if (px >= 202 && px <= 226) {
            step_tab(-1);
            sync_selection_status();
            *dirty = true;
        } else if (px >= 227 && px <= 252) {
            step_tab(+1);
            sync_selection_status();
            *dirty = true;
        }
    }
}

int main(void) {
    defaultExceptionHandler();
    ui_init_video();
    keysSetRepeat(22, 5);
    g_is_dsi = isDSiMode();
    g_battery_raw = getBatteryLevel();

    /* Initialize Slot-2 bus ownership & calico gbacartOpen() BEFORE libfat/DLDI (DS/DS Lite only) */
    if (!g_is_dsi) {
        slot2_init_bus();
    }

    g_fat_ok = fatInitDefault();
    if (!g_fat_ok) {
        cfg_init_defaults(&g_cfg, g_sd_root);
        snprintf(g_status_title, sizeof(g_status_title), "ERROR MICROSD (DLDI)");
        snprintf(g_status_line1, sizeof(g_status_line1), "No se pudo iniciar libfat.");
        g_status_col = COL_RED;
    } else {
        DIR *test_root = opendir("fat:/");
        if (test_root) {
            closedir(test_root);
            snprintf(g_sd_root, sizeof(g_sd_root), "fat:/");
        } else {
            test_root = opendir("sd:/");
            if (test_root) {
                closedir(test_root);
                snprintf(g_sd_root, sizeof(g_sd_root), "sd:/");
            } else {
                snprintf(g_sd_root, sizeof(g_sd_root), "/");
            }
        }
    }

    init_or_restart_app_state(false);
    /* Render complete first frame while screens are still pure black, then fade in cleanly */
    render_ui();
    ui_reveal_screens();
    bool dirty = false;

    uint32_t bat_tick = 0;

    while (pmMainLoop() && !g_quit_to_loader) {
        if (++bat_tick >= 120U) {
            bat_tick = 0;
            uint32_t b = getBatteryLevel();
            if (b != g_battery_raw) {
                g_battery_raw = b;
                dirty = true;
            }
        }

        scanKeys();
        uint32_t kd = keysDown();
        uint32_t kr = keysDownRepeat();
        touchPosition touch;
        touchRead(&touch);

        if (g_confirm != CONFIRM_NONE) {
            if (kd & KEY_A) {
                bool allowed = true;
                if (g_confirm == CONFIRM_FLASH_ROM) {
                    allowed = (!g_is_dsi && g_cart.writable);
                    g_flash_skip_backup = false;
                } else if (g_confirm == CONFIRM_FLASH_SAVE || g_confirm == CONFIRM_RESTORE_SAVE_AUTO) {
                    allowed = g_save_plan.writable;
                }
                if (allowed) {
                    execute_confirmed_action();
                    dirty = true;
                }
            } else if ((kd & KEY_X) && g_confirm == CONFIRM_FLASH_ROM && !g_is_dsi && g_cart.writable) {
                g_flash_skip_backup = true;
                execute_confirmed_action();
                dirty = true;
            } else if (kd & KEY_B) {
                g_confirm = CONFIRM_NONE;
                g_flash_skip_backup = false;
                dirty = true;
            } else if (kd & KEY_TOUCH) {
                handle_touch_input(touch.px, touch.py, &dirty);
            }
        } else if (g_modal != MODAL_NONE) {
            if (kd & KEY_B) {
                g_modal = MODAL_NONE;
                dirty = true;
            } else if (g_modal == MODAL_DIAG_ALERTS) {
                if (kd & (KEY_Y | KEY_A)) {
                    export_diag_txt_now(false);
                    dirty = true;
                }
            } else if (g_modal == MODAL_GUIDE) {
                if (kd & (KEY_A | KEY_RIGHT | KEY_R)) {
                    g_guide_page = (g_guide_page + 1) % GUIDE_PAGES;
                    dirty = true;
                } else if (kd & (KEY_LEFT | KEY_L)) {
                    g_guide_page = (g_guide_page + GUIDE_PAGES - 1) % GUIDE_PAGES;
                    dirty = true;
                }
            } else if (g_modal == MODAL_MANUAL_ERASE) {
                if (kr & KEY_UP) {
                    g_erase_modal_sel = (g_erase_modal_sel + ERASE_MODAL_ITEMS - 1) % ERASE_MODAL_ITEMS;
                    dirty = true;
                } else if (kr & KEY_DOWN) {
                    g_erase_modal_sel = (g_erase_modal_sel + 1) % ERASE_MODAL_ITEMS;
                    dirty = true;
                } else if (kd & KEY_A) {
                    trigger_manual_erase_option();
                    dirty = true;
                }
            } else if (g_modal == MODAL_HARDWARE) {
                if ((kd & KEY_A) && !g_cart.writable && g_cart.cart_present) {
                    slot2_force_spansion_227e(&g_cart);
                    classify_active_cart(&g_cart_info);
                    snprintf(g_status_title, sizeof(g_status_title), "%s",
                             tr("MODO SPANSION 227E ACTIVO", "SPANSION 227E FORCED OK"));
                    snprintf(g_status_line2, sizeof(g_status_line2), "16MB AMD 0x555 (1-word)");
                    g_status_col = COL_GREEN;
                    g_modal = MODAL_NONE;
                    dirty = true;
                } else if (kd & KEY_X) {
                    refresh_cart_probe();
                    dirty = true;
                }
            } else if (g_modal == MODAL_ABOUT && (kd & KEY_A)) {
                g_modal = MODAL_NONE;
                dirty = true;
            }
            if (kd & KEY_TOUCH) {
                handle_touch_input(touch.px, touch.py, &dirty);
            }
        } else {
            if (kd & (KEY_L | KEY_LEFT)) {
                step_tab(-1);
                sync_selection_status();
                dirty = true;
            } else if (kd & (KEY_R | KEY_RIGHT)) {
                step_tab(+1);
                sync_selection_status();
                dirty = true;
            }

            if (kr & KEY_UP) {
                if (g_tab == TAB_FLASH && g_file_count > 0) {
                    g_sel = (g_sel > 0) ? g_sel - 1 : g_file_count - 1;
                    clamp_scroll(&g_sel, &g_scroll, g_file_count);
                } else if (g_tab == TAB_DUMP) {
                    g_dump_sel = (g_dump_sel + DUMP_ITEM_COUNT - 1) % DUMP_ITEM_COUNT;
                } else if (g_tab == TAB_DIAG) {
                    g_diag_sel = (g_diag_sel + DIAG_ITEM_COUNT - 1) % DIAG_ITEM_COUNT;
                    clamp_scroll(&g_diag_sel, &g_diag_scroll, DIAG_ITEM_COUNT);
                } else if (g_tab == TAB_CONF) {
                    g_conf_sel = (g_conf_sel + CONF_ITEM_COUNT - 1) % CONF_ITEM_COUNT;
                    clamp_scroll(&g_conf_sel, &g_conf_scroll, CONF_ITEM_COUNT);
                } else if (g_tab == TAB_EXIT) {
                    g_exit_sel = (g_exit_sel + EXIT_ITEM_COUNT - 1) % EXIT_ITEM_COUNT;
                }
                sync_selection_status();
                dirty = true;
            } else if (kr & KEY_DOWN) {
                if (g_tab == TAB_FLASH && g_file_count > 0) {
                    g_sel = (g_sel + 1) % g_file_count;
                    clamp_scroll(&g_sel, &g_scroll, g_file_count);
                } else if (g_tab == TAB_DUMP) {
                    g_dump_sel = (g_dump_sel + 1) % DUMP_ITEM_COUNT;
                } else if (g_tab == TAB_DIAG) {
                    g_diag_sel = (g_diag_sel + 1) % DIAG_ITEM_COUNT;
                    clamp_scroll(&g_diag_sel, &g_diag_scroll, DIAG_ITEM_COUNT);
                } else if (g_tab == TAB_CONF) {
                    g_conf_sel = (g_conf_sel + 1) % CONF_ITEM_COUNT;
                    clamp_scroll(&g_conf_sel, &g_conf_scroll, CONF_ITEM_COUNT);
                } else if (g_tab == TAB_EXIT) {
                    g_exit_sel = (g_exit_sel + 1) % EXIT_ITEM_COUNT;
                }
                sync_selection_status();
                dirty = true;
            }

            if (kd & KEY_A) {
                trigger_primary_action();
                dirty = true;
            } else if (kd & KEY_B) {
                if (g_tab == TAB_FLASH) {
                    go_parent_dir(FLASH_BROWSE_FILTER);
                    sync_selection_status();
                    dirty = true;
                } else if (g_tab == TAB_EXIT) {
                    select_tab_direct(g_prev_tab);
                    sync_selection_status();
                    dirty = true;
                }
            } else if (kd & KEY_X) {
                trigger_secondary_x();
                dirty = true;
            } else if (kd & KEY_Y) {
                trigger_tertiary_y();
                dirty = true;
            } else if (kd & KEY_START) {
                select_tab_direct(TAB_EXIT);
                sync_selection_status();
                dirty = true;
            }

            if (kd & KEY_TOUCH) {
                handle_touch_input(touch.px, touch.py, &dirty);
            }
        }

        if (dirty && !g_quit_to_loader) {
            render_ui();
            dirty = false;
        } else if (!g_quit_to_loader) {
            swiWaitForVBlank();
        }
    }

    ui_set_screen_mode(UI_SCREEN_DUAL);
    if (g_reboot_console && g_is_dsi) {
        /* Clear DSi/3DS bootstub magic so libnds/calico triggers a clean console hardware reboot */
        volatile uint32_t *bs = (volatile uint32_t *)0x02FF4000U;
        if (bs[0] == 0x746F6F62U && bs[1] == 0x62757473U) {
            bs[0] = 0;
            bs[1] = 0;
            DC_FlushRange((void *)0x02FF4000U, 16);
        }
    }
    return 0;
}
