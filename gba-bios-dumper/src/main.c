/*
 * GBA BIOS Dumper v1.0
 *
 * Extracts the authentic 16 KB (16,384 bytes) GBA BIOS from a real Game Boy Advance
 * or Nintendo DS / DS Lite (in GBA mode) using hardware SWI 0x1F (MidiKey2Freq),
 * validates integrity against SWI 0x0D (BiosChecksum), and saves to either:
 *   1) Cartridge SRAM / FRAM (0x0E000000) -> extractable as .sav via GBA Backup Tool
 *   2) Batteryless NOR Flash (0x08020000) -> persists without battery on repro carts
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
#define KEY_RIGHT     0x0010U
#define KEY_LEFT      0x0020U
#define KEY_R         0x0100U
#define KEY_L         0x0200U

/* RGB555 color helper */
#define RGB15(r, g, b) ((uint16_t)(((r) & 31U) | (((g) & 31U) << 5) | (((b) & 31U) << 10)))

#define COL_BG        RGB15(2, 3, 5)
#define COL_PANEL     RGB15(4, 6, 9)
#define COL_BORDER    RGB15(8, 11, 16)
#define COL_HEADER    RGB15(5, 9, 15)
#define COL_WHITE     RGB15(31, 31, 31)
#define COL_MUTED     RGB15(18, 20, 24)
#define COL_CYAN      RGB15(10, 26, 31)
#define COL_AMBER     RGB15(31, 24, 6)
#define COL_GREEN     RGB15(8, 28, 14)
#define COL_RED       RGB15(30, 8, 8)
#define COL_BAR_BG    RGB15(2, 3, 6)

/* Official GBA / DS Lite BIOS 32-bit word-sum constants (SWI 0x0D) */
#define BIOS_SUM_GBA     0xBAAE187FU
#define BIOS_SUM_DSLITE  0xBAAE1880U

/* Save-type identifier tag recognized by flashcarts & emulators */
static const char __attribute__((used)) SAVE_TYPE_TAG[] = "SRAM_V113";

/* EWRAM buffers (placed in .bss -> EWRAM by gba.ld) */
static uint8_t g_bios_buf[BIOS_SIZE];

/* SWI wrappers implemented in crt0.s */
extern uint32_t swi_midi_key_2_freq(uint32_t wa_addr, uint32_t mk, uint32_t fp);
extern uint32_t swi_bios_checksum(void);

typedef enum {
    SAVE_MODE_SRAM = 0,
    SAVE_MODE_NOR  = 1
} SaveMode;

/* ---------- Minimal bare-metal video helpers ---------- */

static void wait_vblank(void) {
    while (REG_VCOUNT >= 160U) { }
    while (REG_VCOUNT < 160U) { }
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

static void draw_box(uint16_t x, uint16_t y, uint16_t w, uint16_t h, uint16_t fill, uint16_t border) {
    fill_rect(x, y, w, h, fill);
    fill_rect(x, y, w, 1, border);
    fill_rect(x, (uint16_t)(y + h - 1U), w, 1, border);
    fill_rect(x, y, 1, h, border);
    fill_rect((uint16_t)(x + w - 1U), y, 1, h, border);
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

static void pct_to_str(uint32_t pct, char out[5]) {
    if (pct >= 100U) {
        out[0] = '1';
        out[1] = '0';
        out[2] = '0';
        out[3] = '%';
        out[4] = '\0';
    } else if (pct >= 10U) {
        out[0] = ' ';
        out[1] = (char)('0' + (pct / 10U));
        out[2] = (char)('0' + (pct % 10U));
        out[3] = '%';
        out[4] = '\0';
    } else {
        out[0] = ' ';
        out[1] = ' ';
        out[2] = (char)('0' + pct);
        out[3] = '%';
        out[4] = '\0';
    }
}

/* Standard IEEE 802.3 CRC32 (matches PC sav-to-bios.mjs) */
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

/* Computes exact 32-bit little-endian word sum (same algorithm as SWI 0x0D BiosChecksum) */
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

/* ---------- UI Layout ---------- */

#define BAR_X  16U
#define BAR_Y  94U
#define BAR_W  170U
#define BAR_H  12U

static void draw_progress(uint32_t pct, uint16_t color) {
    char pbuf[5];
    uint16_t fill_w;
    if (pct > 100U) pct = 100U;
    fill_w = (uint16_t)((pct * (uint32_t)BAR_W) / 100U);

    draw_box((uint16_t)(BAR_X - 2U), (uint16_t)(BAR_Y - 2U),
             (uint16_t)(BAR_W + 4U), (uint16_t)(BAR_H + 4U),
             COL_BAR_BG, COL_BORDER);
    if (fill_w > 0U) {
        fill_rect(BAR_X, BAR_Y, fill_w, BAR_H, color);
    }
    pct_to_str(pct, pbuf);
    draw_text((uint16_t)(BAR_X + BAR_W + 8U), (uint16_t)(BAR_Y + 2U), pbuf, COL_WHITE, COL_BG);
}

static void draw_status_panel(const char *line1, uint16_t c1, const char *line2, uint16_t c2, const char *line3, uint16_t c3) {
    draw_box(10, 114, 220, 38, COL_PANEL, COL_BORDER);
    if (line1 && *line1) draw_text(16, 119, line1, c1, COL_PANEL);
    if (line2 && *line2) draw_text(16, 130, line2, c2, COL_PANEL);
    if (line3 && *line3) draw_text(16, 141, line3, c3, COL_PANEL);
}

static void draw_mode_selector(SaveMode mode) {
    draw_box(10, 28, 220, 40, COL_PANEL, COL_BORDER);
    draw_text(16, 33, "MODO (L/R o IZQ/DER):     ", COL_MUTED, COL_PANEL);
    if (mode == SAVE_MODE_SRAM) {
        draw_text(16, 45, "< SRAM 0x0E000000 (.sav) >", COL_CYAN, COL_PANEL);
        draw_text(16, 56, "Flashcart / FRAM / Pila   ", COL_WHITE, COL_PANEL);
    } else {
        draw_text(16, 45, "< FLASH NOR (SIN PILA)   >", COL_AMBER, COL_PANEL);
        draw_text(16, 56, "Cartucho pirata sin pila  ", COL_WHITE, COL_PANEL);
    }
}

static void draw_base_screen(SaveMode mode) {
    fill_rect(0, 0, SCREEN_W, SCREEN_H, COL_BG);
    fill_rect(0, 0, SCREEN_W, 20, COL_HEADER);
    fill_rect(0, 20, SCREEN_W, 1, COL_CYAN);
    draw_text(8, 6, "GBA BIOS DUMPER v1.0 (16 KB)", COL_WHITE, COL_HEADER);

    draw_mode_selector(mode);

    draw_text(14, 78, "PROGRESO:                   ", COL_MUTED, COL_BG);
    draw_progress(0U, COL_CYAN);

    draw_status_panel(
        "Pulsa [A] para iniciar",
        COL_GREEN,
        "L/R o IZQ/DER cambia modo",
        COL_MUTED,
        "Extrae bios.bin (16384 B)",
        COL_MUTED
    );
}

/* ---------- Core BIOS Extraction (SWI 0x1F MidiKey2Freq) ---------- */

static int extract_bios_to_ewram(uint32_t *out_sum, uint32_t *out_swi_sum, uint32_t *out_crc32) {
    uint32_t base;
    uint32_t swi_sum;
    uint32_t calc_sum;
    uint32_t all_zero = 1U;
    uint32_t all_ff = 1U;

    draw_text(14, 78, "LEYENDO BIOS (SWI 0x1F)...  ", COL_CYAN, COL_BG);
    draw_progress(0U, COL_CYAN);

    /*
     * ARM7TDMI MidiKey2Freq (SWI 0x1F) unaligned LDR rotation trick:
     *   ldr r0, [r0, #4] rotates right by ((addr & 3) * 8) bits.
     *   Passing mk = 168 (180 - 12), fp = 0 scales by 0.5x without overflow;
     *   multiplying by 2 and taking >> 24 yields the exact byte at each offset!
     */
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

        if ((base & 0xFFU) == 0U) {
            /* Phase 1 covers 0% -> 50% of total progress */
            uint32_t pct = ((base + 4U) * 50U) / BIOS_SIZE;
            draw_progress(pct, COL_CYAN);
        }
    }

    draw_progress(50U, COL_CYAN);

    swi_sum = swi_bios_checksum();
    calc_sum = compute_word_sum(g_bios_buf, BIOS_SIZE);

    *out_sum = calc_sum;
    *out_swi_sum = swi_sum;
    *out_crc32 = compute_crc32(g_bios_buf, BIOS_SIZE);

    if (all_zero || all_ff) {
        return 0;
    }

    /* Require exact bit-for-bit match against hardware SWI 0x0D BiosChecksum */
    if (calc_sum != swi_sum) {
        return 0;
    }

    return 1;
}

/* ---------- Save Mode 1: Direct 8-bit SRAM Write & Readback Verify ---------- */

static int save_bios_to_sram(void) {
    uint32_t i;
    volatile uint8_t *sram = SRAM_BASE;

    draw_text(14, 78, "GUARDANDO EN SRAM (.sav)..  ", COL_AMBER, COL_BG);

    /* GBA SRAM bus is strictly 8-bit wide */
    for (i = 0U; i < BIOS_SIZE; i++) {
        sram[i] = g_bios_buf[i];
        if ((i & 0x1FFU) == 0U) {
            uint32_t pct = 50U + ((i * 35U) / BIOS_SIZE);
            draw_progress(pct, COL_AMBER);
        }
    }

    draw_text(14, 78, "VERIFICANDO SRAM...         ", COL_AMBER, COL_BG);
    for (i = 0U; i < BIOS_SIZE; i++) {
        if (sram[i] != g_bios_buf[i]) {
            return 0;
        }
        if ((i & 0x3FFU) == 0U) {
            uint32_t pct = 85U + ((i * 15U) / BIOS_SIZE);
            draw_progress(pct, COL_GREEN);
        }
    }

    draw_progress(100U, COL_GREEN);
    return 1;
}

/* ---------- Format Result Banner ---------- */

static void append_str(char *dst, uint32_t max_len, const char *src) {
    uint32_t i = 0U;
    while (i < max_len - 1U && dst[i] != '\0') i++;
    while (i < max_len - 1U && *src != '\0') {
        dst[i++] = *src++;
    }
    dst[i] = '\0';
}

static void run_dump_flow(SaveMode mode) {
    uint32_t calc_sum = 0U;
    uint32_t swi_sum = 0U;
    uint32_t crc32 = 0U;
    char hex_sum[9];
    char hex_crc[9];
    char info_line[32];

    draw_status_panel(
        "Extrayendo BIOS real...",
        COL_CYAN,
        "No apagues la consola!",
        COL_AMBER,
        "",
        COL_MUTED
    );

    if (!extract_bios_to_ewram(&calc_sum, &swi_sum, &crc32)) {
        u32_to_hex(calc_sum, hex_sum);
        u32_to_hex(swi_sum, hex_crc);
        info_line[0] = '\0';
        append_str(info_line, sizeof(info_line), "CALC:");
        append_str(info_line, sizeof(info_line), hex_sum);
        append_str(info_line, sizeof(info_line), " HW:");
        append_str(info_line, sizeof(info_line), hex_crc);

        draw_text(14, 78, "ERROR EN LECTURA DE BIOS!   ", COL_RED, COL_BG);
        draw_progress(0U, COL_RED);
        draw_status_panel(
            "ERROR: BIOS no verificada",
            COL_RED,
            info_line,
            COL_WHITE,
            "Pulsa [A] para reintentar",
            COL_MUTED
        );
        return;
    }

    u32_to_hex(calc_sum, hex_sum);
    u32_to_hex(crc32, hex_crc);

    if (mode == SAVE_MODE_SRAM) {
        if (!save_bios_to_sram()) {
            draw_text(14, 78, "ERROR AL GUARDAR EN SRAM!   ", COL_RED, COL_BG);
            draw_progress(50U, COL_RED);
            draw_status_panel(
                "ERROR: SRAM no responde!",
                COL_RED,
                "Prueba FLASH NOR (L/R <->)",
                COL_AMBER,
                "Pulsa [A] para reintentar",
                COL_MUTED
            );
            return;
        }
    } else {
        NorBiosHeader hdr;
        static const char MAGIC[12] = "GBABIOSDUMP1";
        NorResult nr;
        uint32_t k;

        for (k = 0U; k < 12U; k++) hdr.magic[k] = MAGIC[k];
        hdr.version = 1U;
        hdr.bios_size = BIOS_SIZE;
        hdr.bios_crc32 = crc32;
        hdr.bios_sum32 = calc_sum;
        hdr.reserved = 0U;

        draw_text(14, 78, "GRABANDO FLASH NOR (IWRAM)  ", COL_AMBER, COL_BG);
        draw_status_panel(
            "Escribiendo sector 0x20000",
            COL_AMBER,
            "NO APAGUES LA CONSOLA!",
            COL_RED,
            "Ejecutando desde IWRAM...",
            COL_MUTED
        );

        nr = nor_flash_save_bios(
            &hdr,
            g_bios_buf,
            BIOS_SIZE,
            BAR_X,
            BAR_Y,
            BAR_W,
            BAR_H,
            COL_AMBER
        );

        if (nr != NOR_OK) {
            const char *reason = "Error desconocido en Flash";
            if (nr == NOR_ERR_NOT_FOUND) reason = "Chip Flash NOR no hallado";
            else if (nr == NOR_ERR_ERASE) reason = "Fallo borrando sector NOR";
            else if (nr == NOR_ERR_PROGRAM) reason = "Fallo al grabar en Flash";
            else if (nr == NOR_ERR_VERIFY) reason = "Fallo verificando Flash";

            draw_text(14, 78, "ERROR EN FLASH NOR!         ", COL_RED, COL_BG);
            draw_progress(50U, COL_RED);
            draw_status_panel(
                reason,
                COL_RED,
                "Prueba modo SRAM (L/R <->)",
                COL_AMBER,
                "Pulsa [A] para reintentar",
                COL_MUTED
            );
            return;
        }
        draw_progress(100U, COL_GREEN);
    }

    /* Build concise verified metadata line */
    info_line[0] = '\0';
    append_str(info_line, sizeof(info_line), "SUM:");
    append_str(info_line, sizeof(info_line), hex_sum);
    if (calc_sum == BIOS_SUM_DSLITE) {
        append_str(info_line, sizeof(info_line), " (DS/LITE)");
    } else if (calc_sum == BIOS_SUM_GBA) {
        append_str(info_line, sizeof(info_line), " (GBA)");
    } else {
        append_str(info_line, sizeof(info_line), " (OK)");
    }

    draw_text(14, 78, "EXITO! GUARDADO AL 100%     ", COL_GREEN, COL_BG);
    {
        char crc_line[32];
        crc_line[0] = '\0';
        append_str(crc_line, sizeof(crc_line), "CRC:");
        append_str(crc_line, sizeof(crc_line), hex_crc);
        append_str(crc_line, sizeof(crc_line), mode == SAVE_MODE_SRAM ? " [SRAM OK]" : " [NOR OK]");

        draw_status_panel(
            info_line,
            COL_GREEN,
            crc_line,
            COL_WHITE,
            mode == SAVE_MODE_SRAM
                ? "Extrae .sav (Backup Tool)"
                : "Vuelca ROM (Backup Tool)",
            COL_CYAN
        );
    }
}

int main(void) {
    SaveMode mode = SAVE_MODE_SRAM;
    uint16_t prev_keys = 0U;

    /* Enable Mode 3 (240x160 15-bit bitmap) + BG2 */
    REG_DISPCNT = 0x0403U;

    /* Reference SAVE_TYPE_TAG so linker preserves it */
    if (SAVE_TYPE_TAG[0] == '\0') {
        return 0;
    }

    draw_base_screen(mode);

    for (;;) {
        uint16_t cur_keys;
        uint16_t pressed;

        wait_vblank();
        cur_keys = (uint16_t)(~REG_KEYINPUT & 0x03FFU);
        pressed = (uint16_t)(cur_keys & (uint16_t)(~prev_keys));
        prev_keys = cur_keys;

        if (pressed & (KEY_L | KEY_R | KEY_LEFT | KEY_RIGHT)) {
            mode = (mode == SAVE_MODE_SRAM) ? SAVE_MODE_NOR : SAVE_MODE_SRAM;
            draw_mode_selector(mode);
        }

        if (pressed & KEY_A) {
            run_dump_flow(mode);
            /* Refresh key state after long operation so held A does not double-trigger */
            prev_keys = (uint16_t)(~REG_KEYINPUT & 0x03FFU);
        }
    }
}
