/*
 * GBA BIOS Dumper v2.0 (BETA) — Nintendo DS Lite / GBA Native Mode
 *
 * Classic Pokemon-style navigable UI (D-Pad + A / B) that extracts the authentic
 * 16 KB (16,384 bytes) GBA BIOS via hardware SWI 0x1F (MidiKey2Freq), verifies
 * integrity against SWI 0x0D (BiosChecksum), and automatically saves using our
 * universal cartridge logic:
 *   1) Original / Flash-based carts: Dedicated GBA Flash 512K / 1M (0x0E000000)
 *   2) Bootleg / Repro carts without battery: Batteryless NOR Flash (0x08020000)
 *      supporting Spansion 227E SWP (D0/D1-swapped), M29EW, AMD, SST, Intel 28F
 *      (and mirrors to SRAM if present)
 *   3) Flashcarts / FRAM / SRAM carts: Direct 8-bit SRAM (0x0E000000)
 */

#include <stdint.h>
#include "font8x8.h"
#include "nor_flash.h"

/* GBA hardware registers */
#define REG_DISPCNT   (*(volatile uint16_t *)0x04000000U)
#define REG_VCOUNT    (*(volatile uint16_t *)0x04000006U)
#define REG_KEYINPUT  (*(volatile uint16_t *)0x04000130U)

#define VRAM_MODE3    ((volatile uint16_t *)0x06000000U)
#define SRAM_BASE     ((volatile uint8_t  *)0x0E000000U)

#define SCREEN_W      240U
#define SCREEN_H      160U
#define BIOS_SIZE     0x4000U /* 16,384 bytes */

/* Keypad bit masks (REG_KEYINPUT is active-low) */
#define KEY_A         0x0001U
#define KEY_B         0x0002U
#define KEY_UP        0x0040U
#define KEY_DOWN      0x0080U

/* RGB555 color helper */
#define RGB15(r, g, b) ((uint16_t)(((r) & 31U) | (((g) & 31U) << 5) | (((b) & 31U) << 10)))

/* Classic Pokemon Gen 3 GBA palette */
#define COL_BG_TOP    RGB15(4, 14, 16)
#define COL_BG_STRIPE RGB15(5, 16, 18)
#define COL_HEADER    RGB15(3, 9, 13)
#define COL_WIN_BG    RGB15(30, 30, 29)  /* Warm Pokemon cream/white dialogue fill */
#define COL_WIN_OUT   RGB15(6, 7, 9)     /* Dark charcoal outer border */
#define COL_WIN_MID   RGB15(10, 17, 21)  /* Teal-slate Pokemon inner frame */
#define COL_WIN_SHAD  RGB15(24, 24, 23)  /* Subtle inner paper shadow */
#define COL_INK       RGB15(5, 6, 8)     /* Crisp dark dialogue ink */
#define COL_MUTED     RGB15(13, 14, 16)  /* Secondary slate ink */
#define COL_RED       RGB15(27, 5, 5)    /* Pokeball / alert red */
#define COL_GREEN     RGB15(4, 19, 8)    /* Emerald success green */
#define COL_BLUE      RGB15(4, 12, 26)   /* Classic GBA cobalt blue */
#define COL_AMBER     RGB15(24, 14, 2)   /* Warm progress amber */
#define COL_WHITE     RGB15(31, 31, 31)
#define COL_BAR_BG    RGB15(26, 26, 24)
#define COL_SEL_BG    RGB15(26, 29, 27)  /* Soft highlight behind active menu row */

/* Official GBA / DS Lite BIOS 32-bit word-sum constants (SWI 0x0D) */
#define BIOS_SUM_GBA     0xBAAE187FU
#define BIOS_SUM_DSLITE  0xBAAE1880U

/* Save-type identifier tag recognized by flashcarts & emulators (4-byte aligned, kept by linker) */
const char __attribute__((used, aligned(4), section(".rodata.savetype"))) SAVE_TYPE_TAG[] = "SRAM_V113";

/* EWRAM buffers (placed in .bss -> EWRAM by gba.ld) */
static uint8_t g_bios_buf[BIOS_SIZE];
static uint8_t g_bios_cached = 0U;
static uint32_t g_cached_sum = 0U;
static uint32_t g_cached_swi = 0U;
static uint32_t g_cached_crc = 0U;

/* SWI wrappers implemented in crt0.s */
extern uint32_t swi_midi_key_2_freq(uint32_t wa_addr, uint32_t mk, uint32_t fp);
extern uint32_t swi_bios_checksum(void);

typedef enum {
    STORAGE_NONE = 0,
    STORAGE_GBA_FLASH = 1,
    STORAGE_NOR_REPRO = 2,
    STORAGE_SRAM = 3
} DetectedStorageKind;

typedef struct {
    DetectedStorageKind kind;
    uint8_t sram_present;
    uint8_t sram_is_64k;
    GbaSaveFlashInfo flash;
    NorChipInfo nor;
} CartSaveProbe;

/* ---------- Minimal bare-metal video helpers ---------- */

static void wait_vblank(void) {
    while (REG_VCOUNT >= 160U) { }
    while (REG_VCOUNT < 160U) { }
}

static void wait_frames(uint32_t frames) {
    uint32_t i;
    for (i = 0U; i < frames; i++) {
        wait_vblank();
    }
}

static void fill_rect(uint16_t x, uint16_t y, uint16_t w, uint16_t h, uint16_t color) {
    uint16_t row, col;
    for (row = 0; row < h; row++) {
        volatile uint16_t *line = VRAM_MODE3 + (uint32_t)(y + row) * SCREEN_W + x;
        for (col = 0; col < w; col++) {
            line[col] = color;
        }
    }
}

/* Classic Pokemon Gen 3 double-framed window */
static void draw_poke_window(uint16_t x, uint16_t y, uint16_t w, uint16_t h) {
    /* Outer dark border */
    fill_rect(x, y, w, h, COL_WIN_OUT);
    /* Inner teal-slate frame */
    fill_rect((uint16_t)(x + 1U), (uint16_t)(y + 1U), (uint16_t)(w - 2U), (uint16_t)(h - 2U), COL_WIN_MID);
    /* Crisp inner outline */
    fill_rect((uint16_t)(x + 3U), (uint16_t)(y + 3U), (uint16_t)(w - 6U), (uint16_t)(h - 6U), COL_WIN_OUT);
    /* Warm white paper background */
    fill_rect((uint16_t)(x + 4U), (uint16_t)(y + 4U), (uint16_t)(w - 8U), (uint16_t)(h - 8U), COL_WIN_BG);
    /* Subtle top inner shadow */
    fill_rect((uint16_t)(x + 4U), (uint16_t)(y + 4U), (uint16_t)(w - 8U), 1U, COL_WIN_SHAD);
}

static void draw_pokeball_mini(uint16_t x, uint16_t y) {
    /* 10x10 pixel Pokeball emblem */
    fill_rect((uint16_t)(x + 2U), y, 6U, 10U, COL_WIN_OUT);
    fill_rect(x, (uint16_t)(y + 2U), 10U, 6U, COL_WIN_OUT);
    fill_rect((uint16_t)(x + 1U), (uint16_t)(y + 1U), 8U, 8U, COL_WIN_OUT);
    /* Red top half */
    fill_rect((uint16_t)(x + 2U), (uint16_t)(y + 1U), 6U, 3U, COL_RED);
    fill_rect((uint16_t)(x + 1U), (uint16_t)(y + 2U), 8U, 2U, COL_RED);
    /* White bottom half */
    fill_rect((uint16_t)(x + 2U), (uint16_t)(y + 6U), 6U, 3U, COL_WHITE);
    fill_rect((uint16_t)(x + 1U), (uint16_t)(y + 6U), 8U, 2U, COL_WHITE);
    /* Center button */
    fill_rect((uint16_t)(x + 4U), (uint16_t)(y + 4U), 2U, 2U, COL_WHITE);
}

static void draw_cursor_arrow(uint16_t x, uint16_t y, uint16_t fg, uint16_t bg) {
    /* Classic Pokemon Gen 3 right-pointing menu triangle (6x8) */
    fill_rect(x, y, 6U, 8U, bg);
    fill_rect(x, (uint16_t)(y + 0U), 1U, 8U, fg);
    fill_rect((uint16_t)(x + 1U), (uint16_t)(y + 1U), 1U, 6U, fg);
    fill_rect((uint16_t)(x + 2U), (uint16_t)(y + 2U), 1U, 4U, fg);
    fill_rect((uint16_t)(x + 3U), (uint16_t)(y + 3U), 2U, 2U, fg);
}

static void draw_char(uint16_t x, uint16_t y, char ch, uint16_t fg, uint16_t bg) {
    uint8_t idx;
    uint16_t row, col;
    if (ch < 32 || ch > 126) {
        ch = '?';
    }
    idx = (uint8_t)(ch - 32);
    for (row = 0; row < 8U; row++) {
        uint8_t bits = FONT8X8[idx][row];
        volatile uint16_t *line = VRAM_MODE3 + (uint32_t)(y + row) * SCREEN_W + x;
        for (col = 0; col < 8U; col++) {
            line[col] = (bits & (0x80U >> col)) ? fg : bg;
        }
    }
}

static void draw_text(uint16_t x, uint16_t y, const char *s, uint16_t fg, uint16_t bg) {
    uint16_t cx = x;
    while (*s) {
        if (cx + 8U > SCREEN_W) break;
        draw_char(cx, y, *s++, fg, bg);
        cx = (uint16_t)(cx + 8U);
    }
}

static void u32_to_hex(uint32_t val, char out[9]) {
    static const char HEX[] = "0123456789ABCDEF";
    int i;
    for (i = 7; i >= 0; i--) {
        out[i] = HEX[val & 0xFU];
        val >>= 4;
    }
    out[8] = '\0';
}

static void u16_to_hex(uint16_t val, char out[5]) {
    static const char HEX[] = "0123456789ABCDEF";
    int i;
    for (i = 3; i >= 0; i--) {
        out[i] = HEX[val & 0xFU];
        val >>= 4;
    }
    out[4] = '\0';
}

static void u8_to_hex(uint8_t val, char out[3]) {
    static const char HEX[] = "0123456789ABCDEF";
    out[0] = HEX[(val >> 4) & 0xFU];
    out[1] = HEX[val & 0xFU];
    out[2] = '\0';
}

static void append_str(char *dst, uint32_t max_len, const char *src) {
    uint32_t i = 0U;
    while (i < max_len - 1U && dst[i] != '\0') i++;
    while (i < max_len - 1U && *src != '\0') {
        dst[i++] = *src++;
    }
    dst[i] = '\0';
}

/* Standard IEEE 802.3 CRC32 (matches PC sav-to-bios.mjs and Electron Studio) */
static uint32_t compute_crc32(const uint8_t *data, uint32_t len) {
    uint32_t crc = 0xFFFFFFFFU;
    uint32_t i;
    for (i = 0; i < len; i++) {
        uint32_t b = data[i];
        int bit;
        crc ^= b;
        for (bit = 0; bit < 8; bit++) {
            if (crc & 1U) {
                crc = (crc >> 1) ^ 0xEDB88320U;
            } else {
                crc >>= 1;
            }
        }
    }
    return ~crc;
}

/* Exact 32-bit little-endian word sum (same algorithm as SWI 0x0D BiosChecksum) */
static uint32_t compute_word_sum(const uint8_t *data, uint32_t len) {
    uint32_t sum = 0U;
    uint32_t i;
    for (i = 0; i < len; i += 4U) {
        uint32_t w = (uint32_t)data[i]
                   | ((uint32_t)data[i + 1U] << 8)
                   | ((uint32_t)data[i + 2U] << 16)
                   | ((uint32_t)data[i + 3U] << 24);
        sum += w;
    }
    return sum;
}

/* ---------- Screen & Dialogue Layout ---------- */

/* Progress bar inside the bottom Pokemon dialogue box */
#define DLG_X  8U
#define DLG_Y  100U
#define DLG_W  224U
#define DLG_H  54U

#define BAR_X  16U
#define BAR_Y  138U
#define BAR_W  208U
#define BAR_H  8U

static void draw_backdrop(void) {
    uint16_t y;
    for (y = 0U; y < SCREEN_H; y++) {
        uint16_t col = ((y & 3U) == 0U) ? COL_BG_STRIPE : COL_BG_TOP;
        fill_rect(0U, y, SCREEN_W, 1U, col);
    }

    /* Top Pokemon header strip */
    fill_rect(0U, 0U, SCREEN_W, 18U, COL_HEADER);
    fill_rect(0U, 18U, SCREEN_W, 1U, COL_WIN_OUT);
    fill_rect(0U, 19U, SCREEN_W, 1U, COL_WIN_MID);
    draw_pokeball_mini(6U, 4U);
    draw_text(20U, 5U, "GBA BIOS DUMPER v2.0", COL_WHITE, COL_HEADER);
    draw_text(196U, 5U, "BETA", COL_AMBER, COL_HEADER);
}

static void draw_dialogue(
    const char *line1,
    uint16_t c1,
    const char *line2,
    uint16_t c2,
    const char *line3,
    uint16_t c3
) {
    draw_poke_window(DLG_X, DLG_Y, DLG_W, DLG_H);
    if (line1 && *line1) draw_text(16U, 107U, line1, c1, COL_WIN_BG);
    if (line2 && *line2) draw_text(16U, 118U, line2, c2, COL_WIN_BG);
    if (line3 && *line3) draw_text(16U, 129U, line3, c3, COL_WIN_BG);
}

static void draw_progress_bar(uint32_t pct, uint16_t color) {
    uint16_t fill_w;
    if (pct > 100U) pct = 100U;
    fill_w = (uint16_t)((pct * (uint32_t)BAR_W) / 100U);
    fill_rect((uint16_t)(BAR_X - 1U), (uint16_t)(BAR_Y - 1U), (uint16_t)(BAR_W + 2U), (uint16_t)(BAR_H + 2U), COL_WIN_OUT);
    fill_rect(BAR_X, BAR_Y, BAR_W, BAR_H, COL_BAR_BG);
    if (fill_w > 0U) {
        fill_rect(BAR_X, BAR_Y, fill_w, BAR_H, color);
    }
}

static void draw_main_menu(uint8_t selected) {
    /* Left status summary box (inner x=12..93, 82px = 10 chars) */
    draw_poke_window(8U, 26U, 90U, 66U);
    draw_text(15U, 34U, "MODO GBA", COL_BLUE, COL_WIN_BG);
    draw_text(15U, 46U, "BIOS:16KB", COL_INK, COL_WIN_BG);
    draw_text(15U, 58U, "SLOT-2 OK", COL_GREEN, COL_WIN_BG);
    draw_text(15U, 72U, "[A] ELEGIR", COL_MUTED, COL_WIN_BG);

    /* Right classic Pokemon command menu box (inner x=106..227, 122px = 15 chars) */
    draw_poke_window(102U, 26U, 130U, 66U);
    draw_text(110U, 33U, "MENU PRINCIPAL", COL_MUTED, COL_WIN_BG);

    /* Option 0: GUARDAR BIOS */
    fill_rect(108U, 47U, 118U, 14U, (selected == 0U) ? COL_SEL_BG : COL_WIN_BG);
    if (selected == 0U) {
        draw_cursor_arrow(110U, 50U, COL_RED, COL_SEL_BG);
    }
    draw_text(119U, 50U, "GUARDAR BIOS", (selected == 0U) ? COL_INK : COL_MUTED, (selected == 0U) ? COL_SEL_BG : COL_WIN_BG);

    /* Option 1: INFO / CHECKSUM */
    fill_rect(108U, 65U, 118U, 14U, (selected == 1U) ? COL_SEL_BG : COL_WIN_BG);
    if (selected == 1U) {
        draw_cursor_arrow(110U, 68U, COL_RED, COL_SEL_BG);
    }
    draw_text(119U, 68U, "INFO/CHECKSUM", (selected == 1U) ? COL_INK : COL_MUTED, (selected == 1U) ? COL_SEL_BG : COL_WIN_BG);
}

/* ---------- Core BIOS Extraction (SWI 0x1F MidiKey2Freq) ---------- */

static int read_bios_to_ewram(uint32_t *out_sum, uint32_t *out_swi_sum, uint32_t *out_crc32) {
    uint32_t base;
    uint32_t swi_sum;
    uint32_t calc_sum;
    uint32_t all_zero = 1U;
    uint32_t all_ff = 1U;

    draw_dialogue(
        "Leyendo BIOS (16 KB)...",
        COL_BLUE,
        "Extrayendo via SWI 0x1F",
        COL_MUTED,
        "No apagues la consola.",
        COL_INK
    );
    draw_progress_bar(0U, COL_BLUE);

    for (base = 0U; base < BIOS_SIZE; base += 4U) {
        uint8_t b0 = (uint8_t)((swi_midi_key_2_freq(base - 3U, 168U, 0U) * 2U) >> 24);
        uint8_t b1 = (uint8_t)((swi_midi_key_2_freq(base - 2U, 168U, 0U) * 2U) >> 24);
        uint8_t b2 = (uint8_t)((swi_midi_key_2_freq(base - 1U, 168U, 0U) * 2U) >> 24);
        uint8_t b3 = (uint8_t)((swi_midi_key_2_freq(base - 4U, 168U, 0U) * 2U) >> 24);

        g_bios_buf[base + 0U] = b0;
        g_bios_buf[base + 1U] = b1;
        g_bios_buf[base + 2U] = b2;
        g_bios_buf[base + 3U] = b3;

        if (b0 != 0x00U || b1 != 0x00U || b2 != 0x00U || b3 != 0x00U) all_zero = 0U;
        if (b0 != 0xFFU || b1 != 0xFFU || b2 != 0xFFU || b3 != 0xFFU) all_ff = 0U;

        if ((base & 0x3FFU) == 0U) {
            uint32_t pct = ((base + 4U) * 100U) / BIOS_SIZE;
            draw_progress_bar(pct, COL_BLUE);
        }
    }

    draw_progress_bar(100U, COL_BLUE);

    swi_sum = swi_bios_checksum();
    calc_sum = compute_word_sum(g_bios_buf, BIOS_SIZE);

    *out_sum = calc_sum;
    *out_swi_sum = swi_sum;
    *out_crc32 = compute_crc32(g_bios_buf, BIOS_SIZE);

    if (all_zero || all_ff || calc_sum != swi_sum) {
        g_bios_cached = 0U;
        return 0;
    }

    g_bios_cached = 1U;
    g_cached_sum = calc_sum;
    g_cached_swi = swi_sum;
    g_cached_crc = *out_crc32;
    return 1;
}

/* ---------- Universal Cartridge Save Auto-Detection ---------- */

static uint8_t probe_sram_non_destructive(uint8_t *out_is_64k) {
    volatile uint8_t *sram = SRAM_BASE;
    uint8_t orig0 = sram[0x0000U];
    uint8_t orig1 = sram[0x0001U];
    uint8_t ok = 0U;

    *out_is_64k = 0U;

    sram[0x0000U] = 0x5AU;
    sram[0x0001U] = 0xA5U;
    if (sram[0x0000U] == 0x5AU && sram[0x0001U] == 0xA5U) {
        sram[0x0000U] = 0xA5U;
        sram[0x0001U] = 0x5AU;
        if (sram[0x0000U] == 0xA5U && sram[0x0001U] == 0x5AU) {
            ok = 1U;
        }
    }

    if (ok) {
        /* Test if offset 0x8000 is distinct from 0x0000 (64 KB vs 32 KB alias) */
        uint8_t orig_hi = sram[0x8000U];
        sram[0x0000U] = 0x33U;
        sram[0x8000U] = 0xCCU;
        if (sram[0x0000U] == 0x33U && sram[0x8000U] == 0xCCU) {
            *out_is_64k = 1U;
        }
        sram[0x8000U] = orig_hi;
    }

    sram[0x0000U] = orig0;
    sram[0x0001U] = orig1;
    return ok;
}

static void detect_cart_save_hardware(CartSaveProbe *probe) {
    probe->kind = STORAGE_NONE;
    probe->sram_present = 0U;
    probe->sram_is_64k = 0U;
    probe->flash.detected = 0U;
    probe->nor.kind = FLASH_NONE;

    /* 1. Probe dedicated GBA Flash 512K / 1M save chip (original carts) */
    gba_save_probe_flash(&probe->flash);
    if (probe->flash.detected) {
        probe->kind = STORAGE_GBA_FLASH;
        return;
    }

    /* 2. Probe SRAM / FRAM (0x0E000000) non-destructively */
    probe->sram_present = probe_sram_non_destructive(&probe->sram_is_64k);

    /* 3. Probe writable Bootleg NOR Flash (0x08000000) from IWRAM */
    nor_flash_probe_chip(&probe->nor);

    /*
     * Priority for real hardware safety:
     * - If writable NOR Flash is detected (bootleg repro PCB), save to NOR so the
     *   BIOS survives power-off WITHOUT battery (and mirror to SRAM if also present).
     * - Otherwise (flashcart / FRAM / emulator), save directly to SRAM/FRAM.
     */
    if (probe->nor.kind != FLASH_NONE) {
        probe->kind = STORAGE_NOR_REPRO;
    } else if (probe->sram_present) {
        probe->kind = STORAGE_SRAM;
    } else {
        probe->kind = STORAGE_NONE;
    }
}

static const char *nor_kind_short(NorFlashKind kind) {
    switch (kind) {
        case FLASH_AMD_555_SWAP: return "227E-SWP";
        case FLASH_AMD_AAA:      return "M29EW-AAA";
        case FLASH_AMD_AAA_554:  return "AMD-AA54";
        case FLASH_AMD_555:      return "AMD-555";
        case FLASH_AMD_5555:     return "SST-5555";
        case FLASH_INTEL:        return "INTEL-28F";
        default:                 return "NINGUNO";
    }
}

static void build_header(NorBiosHeader *hdr, uint32_t crc32, uint32_t sum32) {
    static const char MAGIC[12] = "GBABIOSDUMP1";
    uint32_t k;
    for (k = 0U; k < 12U; k++) hdr->magic[k] = MAGIC[k];
    hdr->version = 2U;
    hdr->bios_size = BIOS_SIZE;
    hdr->bios_crc32 = crc32;
    hdr->bios_sum32 = sum32;
    hdr->reserved = 0U;
}

static int write_bios_to_sram(const NorBiosHeader *hdr, uint8_t write_signed_copy, uint8_t show_bar) {
    uint32_t i;
    volatile uint8_t *sram = SRAM_BASE;
    const uint8_t *hdr_bytes = (const uint8_t *)hdr;

    /* Raw 16 KB BIOS at 0x0000..0x3FFF (universal .sav format) */
    for (i = 0U; i < BIOS_SIZE; i++) {
        sram[i] = g_bios_buf[i];
        if (show_bar && (i & 0x3FFU) == 0U) {
            draw_progress_bar((i * 80U) / BIOS_SIZE, COL_AMBER);
        }
    }

    /* Verify raw 16 KB */
    for (i = 0U; i < BIOS_SIZE; i++) {
        if (sram[i] != g_bios_buf[i]) {
            return 0;
        }
    }

    /* On 64 KB SRAM/FRAM, also store signed "GBABIOSDUMP1" + 16 KB copy at 0x4000 */
    if (write_signed_copy) {
        uint32_t hlen = (uint32_t)sizeof(NorBiosHeader);
        for (i = 0U; i < hlen; i++) {
            sram[BIOS_SIZE + i] = hdr_bytes[i];
        }
        for (i = 0U; i < BIOS_SIZE; i++) {
            sram[BIOS_SIZE + hlen + i] = g_bios_buf[i];
        }
        for (i = 0U; i < hlen; i++) {
            if (sram[BIOS_SIZE + i] != hdr_bytes[i]) return 0;
        }
        for (i = 0U; i < BIOS_SIZE; i++) {
            if (sram[BIOS_SIZE + hlen + i] != g_bios_buf[i]) return 0;
        }
    }

    if (show_bar) {
        draw_progress_bar(100U, COL_GREEN);
    }
    return 1;
}

/* ---------- Action 1: GUARDAR BIOS ---------- */

static void run_save_bios_action(void) {
    uint32_t calc_sum = 0U;
    uint32_t swi_sum = 0U;
    uint32_t crc32 = 0U;
    CartSaveProbe probe;
    NorBiosHeader hdr;
    char hex_crc[9];
    char hex_sum[9];
    char line2[32];
    char line3[32];

    /* Step 1: Read 16 KB BIOS */
    if (!read_bios_to_ewram(&calc_sum, &swi_sum, &crc32)) {
        u32_to_hex(calc_sum, hex_sum);
        u32_to_hex(swi_sum, hex_crc);
        line2[0] = '\0';
        append_str(line2, sizeof(line2), "SUM:");
        append_str(line2, sizeof(line2), hex_sum);
        append_str(line2, sizeof(line2), " HW:");
        append_str(line2, sizeof(line2), hex_crc);
        draw_dialogue(
            "ERROR: BIOS no verificada",
            COL_RED,
            line2,
            COL_INK,
            "Pulsa [A] o [B] para volver",
            COL_MUTED
        );
        return;
    }

    /* Step 2: Detect cartridge save type */
    draw_dialogue(
        "Detectando tipo guardado..",
        COL_BLUE,
        "Analizando Flash/SRAM/NOR",
        COL_MUTED,
        "",
        COL_INK
    );
    draw_progress_bar(15U, COL_AMBER);
    wait_frames(10U);

    detect_cart_save_hardware(&probe);
    build_header(&hdr, crc32, calc_sum);

    if (probe.kind == STORAGE_NONE) {
        draw_dialogue(
            "ERROR: Sin memoria grabable",
            COL_RED,
            "No hay Flash/SRAM/NOR aqui",
            COL_INK,
            "Usa flashcart o cart repro",
            COL_MUTED
        );
        return;
    }

    /* Step 3: Save BIOS to cartridge */
    if (probe.kind == STORAGE_GBA_FLASH) {
        NorResult fr;
        draw_dialogue(
            "Guardando BIOS en cartucho",
            COL_AMBER,
            probe.flash.is_1m ? "Tipo: GBA FLASH 1M (Orig)" : "Tipo: GBA FLASH 512K",
            COL_MUTED,
            "NO APAGUES LA CONSOLA!",
            COL_RED
        );
        draw_progress_bar(5U, COL_AMBER);

        fr = gba_save_write_flash(
            &probe.flash,
            &hdr,
            g_bios_buf,
            BIOS_SIZE,
            BAR_X,
            BAR_Y,
            BAR_W,
            BAR_H,
            COL_AMBER
        );
        if (fr != NOR_OK) {
            draw_dialogue(
                "ERROR al guardar en FLASH!",
                COL_RED,
                (fr == NOR_ERR_ERASE) ? "Fallo borrando sector 4KB" : "Fallo grabando/verificando",
                COL_INK,
                "Reintenta con [A]",
                COL_MUTED
            );
            return;
        }
    } else if (probe.kind == STORAGE_NOR_REPRO) {
        NorResult nr;
        line2[0] = '\0';
        append_str(line2, sizeof(line2), "Tipo: NOR ");
        append_str(line2, sizeof(line2), nor_kind_short(probe.nor.kind));

        draw_dialogue(
            "Guardando BIOS en cartucho",
            COL_AMBER,
            line2,
            COL_MUTED,
            "NO APAGUES LA CONSOLA!",
            COL_RED
        );
        draw_progress_bar(5U, COL_AMBER);

        nr = nor_flash_save_bios(
            &hdr,
            g_bios_buf,
            BIOS_SIZE,
            BAR_X,
            BAR_Y,
            BAR_W,
            BAR_H,
            COL_AMBER,
            &probe.nor
        );
        if (nr != NOR_OK) {
            /* Fallback: if NOR failed but SRAM responded, try SRAM */
            if (probe.sram_present && write_bios_to_sram(&hdr, probe.sram_is_64k, 1U)) {
                probe.kind = STORAGE_SRAM;
            } else {
                const char *err = "Fallo grabando Flash NOR";
                if (nr == NOR_ERR_ERASE) err = "Fallo borrando sector NOR";
                else if (nr == NOR_ERR_VERIFY) err = "Fallo verificando NOR";
                draw_dialogue(
                    "ERROR al guardar en NOR!",
                    COL_RED,
                    err,
                    COL_INK,
                    "Reintenta o usa otro cart.",
                    COL_MUTED
                );
                return;
            }
        } else if (probe.sram_present) {
            /* Mirror silently to SRAM too for dual compatibility */
            (void)write_bios_to_sram(&hdr, probe.sram_is_64k, 0U);
        }
    } else {
        draw_dialogue(
            "Guardando BIOS en cartucho",
            COL_AMBER,
            probe.sram_is_64k ? "Tipo: SRAM / FRAM (64 KB)" : "Tipo: SRAM / FRAM (32 KB)",
            COL_MUTED,
            "NO APAGUES LA CONSOLA!",
            COL_RED
        );
        draw_progress_bar(5U, COL_AMBER);

        if (!write_bios_to_sram(&hdr, probe.sram_is_64k, 1U)) {
            draw_dialogue(
                "ERROR al verificar SRAM!",
                COL_RED,
                "La memoria SRAM no retuvo",
                COL_INK,
                "Revisa el cartucho.",
                COL_MUTED
            );
            return;
        }
    }

    /* Step 4: Success screen with CRC32 & hardware info */
    u32_to_hex(crc32, hex_crc);
    u32_to_hex(calc_sum, hex_sum);

    line2[0] = '\0';
    append_str(line2, sizeof(line2), "CRC32: ");
    append_str(line2, sizeof(line2), hex_crc);
    if (calc_sum == BIOS_SUM_DSLITE) {
        append_str(line2, sizeof(line2), " (DS Lite)");
    } else if (calc_sum == BIOS_SUM_GBA) {
        append_str(line2, sizeof(line2), " (GBA)");
    }

    line3[0] = '\0';
    if (probe.kind == STORAGE_NOR_REPRO) {
        append_str(line3, sizeof(line3), "NOR OK -> Extrae .gba (R4)");
    } else if (probe.kind == STORAGE_GBA_FLASH) {
        append_str(line3, sizeof(line3), "FLASH OK -> Extrae .sav");
    } else {
        append_str(line3, sizeof(line3), "SRAM OK -> Extrae .sav");
    }

    draw_dialogue(
        "!BIOS guardada con exito!",
        COL_GREEN,
        line2,
        COL_INK,
        line3,
        COL_BLUE
    );
    draw_progress_bar(100U, COL_GREEN);
}

/* ---------- Action 2: INFO / CHECKSUM ---------- */

static void show_info_screen(void) {
    uint32_t calc_sum = g_cached_sum;
    uint32_t swi_sum = g_cached_swi;
    uint32_t crc32 = g_cached_crc;
    CartSaveProbe probe;
    char hex_crc[9];
    char hex_sum[9];
    char id_a[5];
    char id_b[5];
    char buf[32];
    uint16_t prev_keys;

    if (!g_bios_cached) {
        if (!read_bios_to_ewram(&calc_sum, &swi_sum, &crc32)) {
            draw_dialogue(
                "ERROR leyendo la BIOS!",
                COL_RED,
                "Verifica la consola GBA/DS",
                COL_INK,
                "Pulsa [B] para volver",
                COL_MUTED
            );
            return;
        }
    }

    draw_dialogue(
        "Detectando tipo guardado..",
        COL_BLUE,
        "Inspeccion sin escritura",
        COL_MUTED,
        "",
        COL_INK
    );
    detect_cart_save_hardware(&probe);

    /* Full Pokemon-style Info card */
    draw_backdrop();
    draw_poke_window(8U, 24U, 224U, 100U);
    draw_text(16U, 31U, "INFO DE BIOS Y CARTUCHO", COL_BLUE, COL_WIN_BG);
    fill_rect(14U, 41U, 212U, 1U, COL_WIN_MID);

    /* Console detected */
    buf[0] = '\0';
    append_str(buf, sizeof(buf), "CONSOLA: ");
    if (calc_sum == BIOS_SUM_DSLITE) {
        append_str(buf, sizeof(buf), "DS / DS Lite");
    } else if (calc_sum == BIOS_SUM_GBA) {
        append_str(buf, sizeof(buf), "GBA / SP / Micro");
    } else {
        append_str(buf, sizeof(buf), "Personalizada");
    }
    draw_text(16U, 46U, buf, COL_INK, COL_WIN_BG);

    /* CRC32 */
    u32_to_hex(crc32, hex_crc);
    buf[0] = '\0';
    append_str(buf, sizeof(buf), "CRC32  : 0x");
    append_str(buf, sizeof(buf), hex_crc);
    draw_text(16U, 58U, buf, COL_GREEN, COL_WIN_BG);

    /* SWI 0x0D Checksum */
    u32_to_hex(calc_sum, hex_sum);
    buf[0] = '\0';
    append_str(buf, sizeof(buf), "SWI 0D : 0x");
    append_str(buf, sizeof(buf), hex_sum);
    draw_text(16U, 70U, buf, COL_INK, COL_WIN_BG);

    /* Save chip detected */
    buf[0] = '\0';
    append_str(buf, sizeof(buf), "GUARD. : ");
    if (probe.kind == STORAGE_GBA_FLASH) {
        char mhex[3], dhex[3];
        u8_to_hex(probe.flash.mfr_id, mhex);
        u8_to_hex(probe.flash.dev_id, dhex);
        append_str(buf, sizeof(buf), probe.flash.is_1m ? "FLASH 1M " : "FLASH 512 ");
        append_str(buf, sizeof(buf), mhex);
        append_str(buf, sizeof(buf), ":");
        append_str(buf, sizeof(buf), dhex);
    } else if (probe.kind == STORAGE_NOR_REPRO) {
        append_str(buf, sizeof(buf), "NOR ");
        append_str(buf, sizeof(buf), nor_kind_short(probe.nor.kind));
    } else if (probe.kind == STORAGE_SRAM) {
        append_str(buf, sizeof(buf), probe.sram_is_64k ? "SRAM/FRAM 64KB" : "SRAM/FRAM 32KB");
    } else {
        append_str(buf, sizeof(buf), "NO DETECTADO");
    }
    draw_text(16U, 82U, buf, COL_BLUE, COL_WIN_BG);

    /* Extra JEDEC ID / signature line */
    buf[0] = '\0';
    if (probe.kind == STORAGE_NOR_REPRO) {
        u16_to_hex(probe.nor.mfr_id, id_a);
        u16_to_hex(probe.nor.dev_id, id_b);
        append_str(buf, sizeof(buf), "NOR ID : ");
        append_str(buf, sizeof(buf), id_a);
        append_str(buf, sizeof(buf), ":");
        append_str(buf, sizeof(buf), id_b);
        append_str(buf, sizeof(buf), " @0x20000");
    } else {
        append_str(buf, sizeof(buf), "FIRMA  : GBABIOSDUMP1 v2");
    }
    draw_text(16U, 94U, buf, COL_MUTED, COL_WIN_BG);

    draw_text(16U, 108U, "BIOS verificada (16,384 B)", COL_GREEN, COL_WIN_BG);

    /* Bottom return hint */
    draw_poke_window(8U, 128U, 224U, 26U);
    draw_text(16U, 137U, "Pulsa [B] o [A] para volver", COL_INK, COL_WIN_BG);

    /* Wait until user presses B or A */
    prev_keys = (uint16_t)(~REG_KEYINPUT & 0x03FFU);
    for (;;) {
        uint16_t cur_keys;
        uint16_t pressed;
        wait_vblank();
        cur_keys = (uint16_t)(~REG_KEYINPUT & 0x03FFU);
        pressed = (uint16_t)(cur_keys & (uint16_t)(~prev_keys));
        prev_keys = cur_keys;
        if (pressed & (KEY_B | KEY_A)) {
            break;
        }
    }
}

static void draw_home_screen(uint8_t selected) {
    draw_backdrop();
    draw_main_menu(selected);
    draw_dialogue(
        "Listo en modo GBA nativo.",
        COL_INK,
        "Usa Cruceta y [A] para",
        COL_MUTED,
        "volcar o revisar tu BIOS.",
        COL_MUTED
    );
}

int main(void) {
    uint8_t selected = 0U;
    uint16_t prev_keys = 0U;

    /* Enable Mode 3 (240x160 15-bit bitmap) + BG2 */
    REG_DISPCNT = 0x0403U;

    draw_home_screen(selected);

    for (;;) {
        uint16_t cur_keys;
        uint16_t pressed;

        wait_vblank();
        cur_keys = (uint16_t)(~REG_KEYINPUT & 0x03FFU);
        pressed = (uint16_t)(cur_keys & (uint16_t)(~prev_keys));
        prev_keys = cur_keys;

        if (pressed & (KEY_UP | KEY_DOWN)) {
            selected = (selected == 0U) ? 1U : 0U;
            draw_main_menu(selected);
        }

        if (pressed & KEY_A) {
            if (selected == 0U) {
                run_save_bios_action();
            } else {
                show_info_screen();
                draw_home_screen(selected);
            }
            /* Refresh key state after long operation so held A does not double-trigger */
            prev_keys = (uint16_t)(~REG_KEYINPUT & 0x03FFU);
        }
    }
}
