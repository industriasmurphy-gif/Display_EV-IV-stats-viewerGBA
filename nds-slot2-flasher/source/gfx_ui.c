#include "gfx_ui.h"
#include "font8x8.h"

#include <nds.h>
#include <string.h>

static uint16_t s_top_fb[SCREEN_W * SCREEN_H];
static uint16_t s_sub_fb[SCREEN_W * SCREEN_H];
static uint16_t *s_top_vram = NULL;
static uint16_t *s_sub_vram = NULL;

void ui_init_video(void) {
    /* Put MAIN engine on Top Screen and SUB engine on Bottom (Touch) Screen */
    lcdMainOnTop();

    videoSetMode(MODE_5_2D);
    videoSetModeSub(MODE_5_2D);

    vramSetBankA(VRAM_A_MAIN_BG);
    vramSetBankC(VRAM_C_SUB_BG);

    int bg_top = bgInit(3, BgType_Bmp16, BgSize_B16_256x256, 0, 0);
    int bg_sub = bgInitSub(3, BgType_Bmp16, BgSize_B16_256x256, 0, 0);

    s_top_vram = bgGetGfxPtr(bg_top);
    s_sub_vram = bgGetGfxPtr(bg_sub);

    memset(s_top_fb, 0, sizeof(s_top_fb));
    memset(s_sub_fb, 0, sizeof(s_sub_fb));
    ui_present_both();
}

uint16_t *ui_top_fb(void) {
    return s_top_fb;
}

uint16_t *ui_sub_fb(void) {
    return s_sub_fb;
}

void ui_present_top(void) {
    DC_FlushRange(s_top_fb, sizeof(s_top_fb));
    dmaCopy(s_top_fb, s_top_vram, sizeof(s_top_fb));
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
    for (int y = 0; y < SCREEN_H; y++) {
        uint16_t col;
        if (y < SCREEN_H / 2) {
            col = lerp_rgb15(COL_BG_TOP, COL_BG_MID, y, SCREEN_H / 2);
        } else {
            col = lerp_rgb15(COL_BG_MID, COL_BG_BOT, y - SCREEN_H / 2, SCREEN_H / 2);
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
        cx += 7; /* Slight 7px tracking matches crisp DS UI density */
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
