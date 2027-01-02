#include "gfx_ui.h"
#include "font8x8.h"

#include <nds.h>
#include <string.h>

static uint16_t s_top_fb[SCREEN_W * SCREEN_H];
static uint16_t s_sub_fb[SCREEN_W * SCREEN_H];
static uint16_t *s_top_vram = NULL;
static uint16_t *s_sub_vram = NULL;
static bool s_colorblind = false;
static UiScreenMode s_screen_mode = UI_SCREEN_DUAL;

/* Default Murphy Games Deep Indigo + Neon theme (matches Murphy Games Save Sync) */
static const UiPalette PAL_STANDARD = {
    .bg_top     = MG_RGB(12, 24, 62),
    .bg_mid     = MG_RGB(22, 44, 102),
    .bg_bot     = MG_RGB(10, 20, 52),
    .panel_bg   = MG_RGB(14, 30, 72),
    .panel_dark = MG_RGB(9, 20, 50),
    .border     = MG_RGB(72, 168, 255),
    .border_dim = MG_RGB(48, 104, 178),
    .accent     = MG_RGB(96, 232, 255),
    .tab_act_t  = MG_RGB(34, 184, 255),
    .tab_act_b  = MG_RGB(16, 98, 196),
    .tab_idle_t = MG_RGB(24, 48, 108),
    .tab_idle_b = MG_RGB(15, 32, 76),
    .row_sel_t  = MG_RGB(26, 136, 240),
    .row_sel_b  = MG_RGB(16, 82, 180),
    .header_bar = MG_RGB(20, 96, 172),
    .white      = MG_RGB(245, 250, 255),
    .text_soft  = MG_RGB(182, 214, 255),
    .cyan       = MG_RGB(96, 234, 255),
    .yellow     = MG_RGB(255, 212, 74),
    .green      = MG_RGB(78, 240, 142),
    .red        = MG_RGB(255, 96, 112),
    .btn_a_bdr  = MG_RGB(235, 132, 48),
    .btn_x_bdr  = MG_RGB(56, 204, 118),
    .btn_y_bdr  = MG_RGB(168, 106, 245),
    .btn_b_bdr  = MG_RGB(76, 168, 255)
};

/* Okabe-Ito colorblind-safe high-contrast palette over deep slate-indigo */
static const UiPalette PAL_OKABE_ITO = {
    .bg_top     = MG_RGB(12, 20, 44),
    .bg_mid     = MG_RGB(20, 34, 70),
    .bg_bot     = MG_RGB(10, 16, 36),
    .panel_bg   = MG_RGB(16, 26, 56),
    .panel_dark = MG_RGB(10, 18, 40),
    .border     = MG_RGB(86, 180, 233),  /* Okabe-Ito Sky Blue (#56B4E9) */
    .border_dim = MG_RGB(0, 114, 178),   /* Okabe-Ito Blue (#0072B2) */
    .accent     = MG_RGB(240, 228, 66),  /* Okabe-Ito Yellow (#F0E442) */
    .tab_act_t  = MG_RGB(0, 114, 178),   /* Okabe-Ito Blue */
    .tab_act_b  = MG_RGB(0, 74, 128),
    .tab_idle_t = MG_RGB(24, 38, 76),
    .tab_idle_b = MG_RGB(16, 26, 54),
    .row_sel_t  = MG_RGB(0, 114, 178),
    .row_sel_b  = MG_RGB(0, 78, 132),
    .header_bar = MG_RGB(0, 92, 148),
    .white      = MG_RGB(252, 252, 252),
    .text_soft  = MG_RGB(200, 224, 245),
    .cyan       = MG_RGB(86, 180, 233),  /* Sky Blue */
    .yellow     = MG_RGB(240, 228, 66),  /* Yellow */
    .green      = MG_RGB(0, 184, 134),   /* Bright Bluish Green (Okabe-Ito) */
    .red        = MG_RGB(230, 159, 0),   /* Okabe-Ito Orange (#E69F00) for alert contrast */
    .btn_a_bdr  = MG_RGB(213, 94, 0),    /* Okabe-Ito Vermilion (#D55E00) */
    .btn_x_bdr  = MG_RGB(86, 180, 233),  /* Okabe-Ito Sky Blue */
    .btn_y_bdr  = MG_RGB(204, 121, 167), /* Okabe-Ito Reddish Purple (#CC79A7) */
    .btn_b_bdr  = MG_RGB(240, 228, 66)   /* Okabe-Ito Yellow */
};

const UiPalette *ui_pal(void) {
    return s_colorblind ? &PAL_OKABE_ITO : &PAL_STANDARD;
}

void ui_set_colorblind(bool enabled) {
    s_colorblind = enabled;
}

bool ui_get_colorblind(void) {
    return s_colorblind;
}

void ui_set_screen_mode(UiScreenMode mode) {
    if (mode > UI_SCREEN_TOP_ONLY) mode = UI_SCREEN_DUAL;
    s_screen_mode = mode;

    /* Always keep MAIN on Top and SUB on Bottom for predictable touch coordinates */
    lcdMainOnTop();

#if defined(PM_BACKLIGHT_TOP) && defined(PM_BACKLIGHT_BOTTOM)
    if (mode == UI_SCREEN_DUAL) {
        powerOn(PM_BACKLIGHT_TOP | PM_BACKLIGHT_BOTTOM);
    } else if (mode == UI_SCREEN_BOTTOM_ONLY) {
        powerOff(PM_BACKLIGHT_TOP);
        powerOn(PM_BACKLIGHT_BOTTOM);
    } else {
        powerOn(PM_BACKLIGHT_TOP);
        powerOff(PM_BACKLIGHT_BOTTOM);
    }
#endif
}

UiScreenMode ui_get_screen_mode(void) {
    return s_screen_mode;
}

#define NDS_MASTER_BRIGHT_TOP (*(volatile uint16_t *)0x0400006CU)
#define NDS_MASTER_BRIGHT_SUB (*(volatile uint16_t *)0x0400106CU)
#define NDS_VRAM_MAIN_BG_PTR  ((volatile uint16_t *)0x06000000U)
#define NDS_VRAM_SUB_BG_PTR   ((volatile uint16_t *)0x06200000U)

void ui_init_video(void) {
    /* Force pure black on both screens immediately before touching VRAM or BG modes */
    NDS_MASTER_BRIGHT_TOP = (uint16_t)((2U << 14) | 16U);
    NDS_MASTER_BRIGHT_SUB = (uint16_t)((2U << 14) | 16U);
    swiWaitForVBlank();

    lcdMainOnTop();

    vramSetBankA(VRAM_A_MAIN_BG);
    vramSetBankC(VRAM_C_SUB_BG);

    /* Clear entire 256x256 BG bitmap VRAM to opaque black before enabling MODE_5_2D */
    for (int i = 0; i < 256 * 256; i++) {
        NDS_VRAM_MAIN_BG_PTR[i] = 0x8000U;
        NDS_VRAM_SUB_BG_PTR[i]  = 0x8000U;
    }

    videoSetMode(MODE_5_2D);
    videoSetModeSub(MODE_5_2D);

    int bg_top = bgInit(3, BgType_Bmp16, BgSize_B16_256x256, 0, 0);
    int bg_sub = bgInitSub(3, BgType_Bmp16, BgSize_B16_256x256, 0, 0);

    s_top_vram = bgGetGfxPtr(bg_top);
    s_sub_vram = bgGetGfxPtr(bg_sub);

    ui_clear_fb(s_top_fb, 0x8000U);
    ui_clear_fb(s_sub_fb, 0x8000U);
    ui_set_screen_mode(UI_SCREEN_DUAL);
    ui_present_both();
}

void ui_reveal_screens(void) {
    /* Crisp fade-in from pure black once the first full UI frame is in VRAM */
    static const uint16_t steps[5] = { 16U, 12U, 8U, 4U, 0U };
    for (int i = 0; i < 5; i++) {
        swiWaitForVBlank();
        uint16_t val = (steps[i] == 0U) ? 0U : (uint16_t)((2U << 14) | steps[i]);
        NDS_MASTER_BRIGHT_TOP = val;
        NDS_MASTER_BRIGHT_SUB = val;
    }
}

void ui_fade_to_black(void) {
    static const uint16_t steps[5] = { 0U, 4U, 8U, 12U, 16U };
    for (int i = 0; i < 5; i++) {
        swiWaitForVBlank();
        uint16_t val = (steps[i] == 0U) ? 0U : (uint16_t)((2U << 14) | steps[i]);
        NDS_MASTER_BRIGHT_TOP = val;
        NDS_MASTER_BRIGHT_SUB = val;
    }
}

uint16_t *ui_top_fb(void) {
    return s_top_fb;
}

uint16_t *ui_sub_fb(void) {
    return s_sub_fb;
}

void ui_clear_fb(uint16_t *fb, uint16_t col) {
    for (int i = 0; i < SCREEN_W * SCREEN_H; i++) {
        fb[i] = col;
    }
}

void ui_present_top(void) {
    DC_FlushRange(s_top_fb, sizeof(s_top_fb));
    dmaCopy(s_top_fb, s_top_vram, sizeof(s_top_fb));
}

void ui_present_sub(void) {
    DC_FlushRange(s_sub_fb, sizeof(s_sub_fb));
    dmaCopy(s_sub_fb, s_sub_vram, sizeof(s_sub_fb));
}

void ui_present_both(void) {
    DC_FlushRange(s_top_fb, sizeof(s_top_fb));
    DC_FlushRange(s_sub_fb, sizeof(s_sub_fb));
    swiWaitForVBlank();
    dmaCopy(s_top_fb, s_top_vram, sizeof(s_top_fb));
    dmaCopy(s_sub_fb, s_sub_vram, sizeof(s_sub_fb));
}

static inline uint16_t lerp_rgb15(uint16_t c0, uint16_t c1, int num, int den) {
    int r0 = c0 & 31, g0 = (c0 >> 5) & 31, b0 = (c0 >> 10) & 31;
    int r1 = c1 & 31, g1 = (c1 >> 5) & 31, b1 = (c1 >> 10) & 31;
    int r = r0 + ((r1 - r0) * num) / den;
    int g = g0 + ((g1 - g0) * num) / den;
    int b = b0 + ((b1 - b0) * num) / den;
    return (uint16_t)(0x8000U | (r & 31) | ((g & 31) << 5) | ((b & 31) << 10));
}

void ui_draw_bg_gradient(uint16_t *fb) {
    const UiPalette *p = ui_pal();
    for (int y = 0; y < SCREEN_H; y++) {
        uint16_t col;
        if (y < SCREEN_H / 2) {
            col = lerp_rgb15(p->bg_top, p->bg_mid, y, SCREEN_H / 2);
        } else {
            col = lerp_rgb15(p->bg_mid, p->bg_bot, y - SCREEN_H / 2, SCREEN_H / 2);
        }
        uint16_t *row = fb + y * SCREEN_W;
        for (int x = 0; x < SCREEN_W; x++) {
            row[x] = col;
        }
    }
}

void ui_fill_rect(uint16_t *fb, int x, int y, int w, int h, uint16_t col) {
    if (w <= 0 || h <= 0) return;
    int x0 = x < 0 ? 0 : x;
    int y0 = y < 0 ? 0 : y;
    int x1 = x + w > SCREEN_W ? SCREEN_W : x + w;
    int y1 = y + h > SCREEN_H ? SCREEN_H : y + h;
    for (int yy = y0; yy < y1; yy++) {
        uint16_t *row = fb + yy * SCREEN_W;
        for (int xx = x0; xx < x1; xx++) {
            row[xx] = col;
        }
    }
}

void ui_fill_vgrad(uint16_t *fb, int x, int y, int w, int h, uint16_t top_col, uint16_t bot_col) {
    if (w <= 0 || h <= 0) return;
    int den = h > 1 ? h - 1 : 1;
    for (int dy = 0; dy < h; dy++) {
        int yy = y + dy;
        if (yy < 0 || yy >= SCREEN_H) continue;
        uint16_t col = lerp_rgb15(top_col, bot_col, dy, den);
        uint16_t *row = fb + yy * SCREEN_W;
        int x0 = x < 0 ? 0 : x;
        int x1 = x + w > SCREEN_W ? SCREEN_W : x + w;
        for (int xx = x0; xx < x1; xx++) {
            row[xx] = col;
        }
    }
}

void ui_draw_rect(uint16_t *fb, int x, int y, int w, int h, uint16_t col) {
    if (w <= 0 || h <= 0) return;
    ui_fill_rect(fb, x, y, w, 1, col);
    ui_fill_rect(fb, x, y + h - 1, w, 1, col);
    ui_fill_rect(fb, x, y, 1, h, col);
    ui_fill_rect(fb, x + w - 1, y, 1, h, col);
}

void ui_draw_panel(uint16_t *fb, int x, int y, int w, int h, uint16_t bg_col, uint16_t bdr_col) {
    ui_fill_rect(fb, x + 1, y + 1, w - 2, h - 2, bg_col);
    ui_draw_rect(fb, x, y, w, h, bdr_col);
}

void ui_draw_sprite(uint16_t *fb, int x, int y, int w, int h, const uint16_t *data) {
    for (int dy = 0; dy < h; dy++) {
        int yy = y + dy;
        if (yy < 0 || yy >= SCREEN_H) continue;
        const uint16_t *src = data + dy * w;
        uint16_t *dst = fb + yy * SCREEN_W;
        for (int dx = 0; dx < w; dx++) {
            int xx = x + dx;
            if (xx < 0 || xx >= SCREEN_W) continue;
            uint16_t px = src[dx];
            if (px != 0x0000U) {
                dst[xx] = px;
            }
        }
    }
}

/* Crisp 16x16 mini-logo downsampled directly from the official 24x24 Murphy Games GF icon */
void ui_draw_mini_logo(uint16_t *fb, int x, int y, const uint16_t *src24) {
    if (!src24) return;
    for (int dy = 0; dy < 16; dy++) {
        int yy = y + dy;
        if (yy < 0 || yy >= SCREEN_H) continue;
        int sy = (dy * 24) / 16;
        uint16_t *dst = fb + yy * SCREEN_W;
        for (int dx = 0; dx < 16; dx++) {
            int xx = x + dx;
            if (xx < 0 || xx >= SCREEN_W) continue;
            int sx = (dx * 24) / 16;
            uint16_t px = src24[sy * 24 + sx];
            if (px != 0x0000U) {
                dst[xx] = px;
            }
        }
    }
}

/* Live hardware battery icon (18x10) reflecting real DS/DS Lite/DSi getBatteryLevel() */
void ui_draw_battery_icon(uint16_t *fb, int x, int y, uint32_t bat_raw) {
    bool charging = (bat_raw & 0x80U) != 0U;
    uint32_t lvl = bat_raw & 0x0FU;

    int bars = 1;
    uint16_t fill = COL_RED;
    if (lvl >= 12U) {
        bars = 4;
        fill = COL_GREEN;
    } else if (lvl >= 8U) {
        bars = 3;
        fill = COL_GREEN;
    } else if (lvl >= 4U) {
        bars = 2;
        fill = COL_YELLOW;
    } else {
        bars = 1;
        fill = COL_RED;
    }

    uint16_t outline = charging ? COL_CYAN_GLOW : (bars == 1 ? COL_RED : COL_WHITE);
    /* Battery body (16x10) + positive terminal nub (2x4) */
    ui_fill_rect(fb, x + 1, y + 1, 14, 8, COL_PANEL_DARK);
    ui_draw_rect(fb, x, y, 16, 10, outline);
    ui_fill_rect(fb, x + 16, y + 3, 2, 4, outline);

    /* 4 crisp 2px-wide charge segments inside */
    for (int i = 0; i < 4; i++) {
        int bx = x + 2 + i * 3;
        uint16_t seg_col = (i < bars) ? (charging ? COL_CYAN : fill) : MG_RGB(24, 38, 68);
        ui_fill_rect(fb, bx, y + 2, 2, 6, seg_col);
    }

    /* Small bright yellow charging bolt indicator when AC adapter is connected (DSi) */
    if (charging) {
        ui_fill_rect(fb, x + 7, y + 2, 2, 2, COL_YELLOW);
        ui_fill_rect(fb, x + 6, y + 4, 4, 2, COL_YELLOW);
        ui_fill_rect(fb, x + 7, y + 6, 2, 2, COL_YELLOW);
    }
}

void ui_draw_char(uint16_t *fb, int x, int y, char c, uint16_t col) {
    unsigned char uc = (unsigned char)c;
    if (uc < 0x20 || uc > 0x7E) uc = '?';
    const uint8_t *glyph = FONT8X8[uc - 0x20];
    for (int row = 0; row < 8; row++) {
        int yy = y + row;
        if (yy < 0 || yy >= SCREEN_H) continue;
        uint8_t bits = glyph[row];
        uint16_t *dst = fb + yy * SCREEN_W;
        for (int col_i = 0; col_i < 8; col_i++) {
            if ((bits & (0x80U >> col_i)) != 0U) {
                int xx = x + col_i;
                if (xx >= 0 && xx < SCREEN_W) {
                    dst[xx] = col;
                }
            }
        }
    }
}

void ui_draw_text(uint16_t *fb, int x, int y, const char *s, uint16_t col) {
    int cx = x;
    while (*s) {
        ui_draw_char(fb, cx, y, *s++, col);
        cx += 7;
    }
}

void ui_draw_text_clip(uint16_t *fb, int x, int y, const char *s, int max_chars, uint16_t col) {
    int cx = x;
    int len = (int)strlen(s);
    for (int i = 0; i < len && i < max_chars; i++) {
        if (len > max_chars && i == max_chars - 1) {
            ui_draw_char(fb, cx, y, '~', col);
            break;
        }
        ui_draw_char(fb, cx, y, s[i], col);
        cx += 7;
    }
}

void ui_draw_text_compact(uint16_t *fb, int x, int y, const char *s, uint16_t col) {
    int cx = x;
    while (*s) {
        ui_draw_char(fb, cx, y, *s++, col);
        cx += 6;
    }
}

void ui_draw_text_compact_clip(uint16_t *fb, int x, int y, const char *s, int max_chars, uint16_t col) {
    int cx = x;
    int len = (int)strlen(s);
    for (int i = 0; i < len && i < max_chars; i++) {
        if (len > max_chars && i == max_chars - 1) {
            ui_draw_char(fb, cx, y, '~', col);
            break;
        }
        ui_draw_char(fb, cx, y, s[i], col);
        cx += 6;
    }
}

void ui_draw_badge(uint16_t *fb, int x, int y, int w, int h, const char *label, uint16_t bg, uint16_t bdr, uint16_t txt) {
    ui_draw_panel(fb, x, y, w, h, bg, bdr);
    int len = (int)strlen(label);
    int tw = len * 6;
    int tx = x + (w - tw) / 2;
    int ty = y + (h - 7) / 2;
    ui_draw_text_compact(fb, tx, ty, label, txt);
}

void ui_draw_progress_bar(uint16_t *fb, int x, int y, int w, int h, int percent, uint16_t fill_col) {
    if (percent < 0) percent = 0;
    if (percent > 100) percent = 100;
    ui_draw_panel(fb, x, y, w, h, COL_PANEL_DARK, COL_BORDER);
    int inner_w = ((w - 4) * percent) / 100;
    if (inner_w > 0) {
        ui_fill_rect(fb, x + 2, y + 2, inner_w, h - 4, fill_col);
    }
}

/* Graphical shoulder button glyph (13x11) matching Murphy Games Save Sync */
void ui_draw_glyph_lr(uint16_t *fb, int x, int y, char letter) {
    uint16_t fill = MG_RGB(162, 184, 214);
    uint16_t hi   = MG_RGB(224, 238, 252);
    uint16_t dark = MG_RGB(26, 42, 74);
    /* Chamfered shoulder key cap */
    ui_fill_rect(fb, x + 1, y, 11, 1, hi);
    ui_fill_rect(fb, x, y + 1, 13, 9, fill);
    ui_fill_rect(fb, x + 1, y + 10, 11, 1, dark);
    ui_fill_rect(fb, x + 1, y + 1, 11, 1, hi);
    ui_draw_char(fb, x + 3, y + 2, letter, dark);
}

/* Crisp triangular arrow (5x7) for carousel / pagination */
void ui_draw_glyph_arrow(uint16_t *fb, int x, int y, bool right, uint16_t col) {
    for (int r = 0; r < 7; r++) {
        int span = (r <= 3) ? (r + 1) : (7 - r);
        if (right) {
            ui_fill_rect(fb, x, y + r, span, 1, col);
        } else {
            ui_fill_rect(fb, x + (4 - span), y + r, span, 1, col);
        }
    }
}

/* Paired left/right D-Pad directional triangles (13x7) */
void ui_draw_glyph_dpad_lr(uint16_t *fb, int x, int y) {
    ui_draw_glyph_arrow(fb, x, y, false, COL_CYAN);
    ui_draw_glyph_arrow(fb, x + 8, y, true, COL_CYAN);
}

/* Compact graphical START pill (31x11) */
void ui_draw_glyph_start(uint16_t *fb, int x, int y) {
    uint16_t bg  = MG_RGB(48, 72, 118);
    uint16_t bdr = COL_BORDER;
    ui_fill_rect(fb, x + 2, y, 27, 11, bg);
    ui_fill_rect(fb, x + 1, y + 1, 29, 9, bg);
    ui_fill_rect(fb, x + 2, y, 27, 1, bdr);
    ui_fill_rect(fb, x + 2, y + 10, 27, 1, bdr);
    ui_fill_rect(fb, x, y + 2, 1, 7, bdr);
    ui_fill_rect(fb, x + 30, y + 2, 1, 7, bdr);
    ui_draw_text_compact(fb, x + 2, y + 2, "START", COL_WHITE);
}

/* Crisp 16x16 Power / Exit icon (matches EXIT tab icon in Murphy Games Save Sync) */
void ui_draw_glyph_power(uint16_t *fb, int x, int y, uint16_t col) {
    static const uint16_t rows[16] = {
        0x0180U, /* .......##....... */
        0x0180U, /* .......##....... */
        0x0180U, /* .......##....... */
        0x0DB0U, /* ....##.##.##.... */
        0x1998U, /* ...##..##..##... */
        0x318CU, /* ..##...##...##.. */
        0x6186U, /* .##....##....##. */
        0x6186U, /* .##....##....##. */
        0x6006U, /* .##..........##. */
        0x6006U, /* .##..........##. */
        0x6006U, /* .##..........##. */
        0x300CU, /* ..##........##.. */
        0x1818U, /* ...##......##... */
        0x0FF0U, /* ....########.... */
        0x03C0U, /* ......####...... */
        0x0000U
    };
    for (int r = 0; r < 16; r++) {
        uint16_t mask = rows[r];
        int yy = y + r;
        if (yy < 0 || yy >= SCREEN_H) continue;
        uint16_t *dst = fb + yy * SCREEN_W;
        for (int c = 0; c < 16; c++) {
            if ((mask & (0x8000U >> c)) != 0U) {
                int xx = x + c;
                if (xx >= 0 && xx < SCREEN_W) {
                    dst[xx] = col;
                }
            }
        }
    }
}

/* Face button glyph: uses official Murphy Games sprite in standard mode,
 * or high-contrast Okabe-Ito circular cap in colorblind mode */
void ui_draw_glyph_face_btn(uint16_t *fb, int x, int y, char letter, const uint16_t *sprite12) {
    if (!s_colorblind && sprite12 != NULL) {
        ui_draw_sprite(fb, x, y, 12, 12, sprite12);
        return;
    }
    const UiPalette *p = ui_pal();
    uint16_t fill = p->btn_a_bdr;
    uint16_t txt  = p->white;
    if (letter == 'B') {
        fill = p->btn_b_bdr;
        txt  = MG_RGB(12, 18, 36);
    } else if (letter == 'X') {
        fill = p->btn_x_bdr;
        txt  = MG_RGB(12, 18, 36);
    } else if (letter == 'Y') {
        fill = p->btn_y_bdr;
        txt  = p->white;
    }
    /* Rounded 12x12 circle cap */
    ui_fill_rect(fb, x + 3, y, 6, 12, fill);
    ui_fill_rect(fb, x + 1, y + 1, 10, 10, fill);
    ui_fill_rect(fb, x, y + 3, 12, 6, fill);
    ui_draw_char(fb, x + 3, y + 2, letter, txt);
}
