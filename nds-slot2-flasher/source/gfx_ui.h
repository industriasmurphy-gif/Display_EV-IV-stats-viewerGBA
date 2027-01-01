#ifndef GFX_UI_H
#define GFX_UI_H

#include <stdint.h>

#define SCREEN_W 256
#define SCREEN_H 192

/* NDS 16-bit ARGB1555 helper (bit15 = opaque) */
#define MG_RGB(r, g, b) ((uint16_t)(0x8000U | (((r) >> 3) & 31U) | ((((g) >> 3) & 31U) << 5) | ((((b) >> 3) & 31U) << 10)))

/* Murphy Games Save Sync inspired DS palette */
#define COL_BG_TOP      MG_RGB(14, 26, 62)
#define COL_BG_MID      MG_RGB(24, 46, 102)
#define COL_BG_BOT      MG_RGB(12, 22, 54)
#define COL_PANEL_BG    MG_RGB(16, 32, 74)
#define COL_PANEL_DARK  MG_RGB(11, 22, 52)
#define COL_BORDER      MG_RGB(72, 168, 255)
#define COL_BORDER_DIM  MG_RGB(48, 104, 178)
#define COL_CYAN_GLOW   MG_RGB(96, 232, 255)
#define COL_TAB_ACT_T   MG_RGB(34, 184, 255)
#define COL_TAB_ACT_B   MG_RGB(16, 98, 196)
#define COL_TAB_IDLE_T  MG_RGB(26, 52, 112)
#define COL_TAB_IDLE_B  MG_RGB(17, 35, 80)
#define COL_ROW_SEL_T   MG_RGB(28, 142, 245)
#define COL_ROW_SEL_B   MG_RGB(18, 86, 184)
#define COL_HEADER_BAR  MG_RGB(24, 96, 196)

#define COL_WHITE       MG_RGB(245, 250, 255)
#define COL_TEXT_SOFT   MG_RGB(182, 214, 255)
#define COL_CYAN        MG_RGB(96, 234, 255)
#define COL_YELLOW      MG_RGB(255, 212, 74)
#define COL_GREEN       MG_RGB(78, 240, 142)
#define COL_RED         MG_RGB(255, 96, 112)
#define COL_ORANGE_BDR  MG_RGB(235, 132, 48)
#define COL_GREEN_BDR   MG_RGB(56, 204, 118)
#define COL_PURPLE_BDR  MG_RGB(168, 106, 245)
#define COL_BLUE_BDR    MG_RGB(76, 168, 255)

void ui_init_video(void);
uint16_t *ui_top_fb(void);
uint16_t *ui_sub_fb(void);
void ui_present_both(void);
void ui_present_top(void);

void ui_draw_bg_gradient(uint16_t *fb);
void ui_fill_rect(uint16_t *fb, int x, int y, int w, int h, uint16_t col);
void ui_fill_vgrad(uint16_t *fb, int x, int y, int w, int h, uint16_t top_col, uint16_t bot_col);
void ui_draw_rect(uint16_t *fb, int x, int y, int w, int h, uint16_t col);
void ui_draw_panel(uint16_t *fb, int x, int y, int w, int h, uint16_t bg_col, uint16_t bdr_col);
void ui_draw_sprite(uint16_t *fb, int x, int y, int w, int h, const uint16_t *data);
void ui_draw_char(uint16_t *fb, int x, int y, char c, uint16_t col);
void ui_draw_text(uint16_t *fb, int x, int y, const char *s, uint16_t col);
void ui_draw_text_clip(uint16_t *fb, int x, int y, const char *s, int max_chars, uint16_t col);
void ui_draw_text_compact(uint16_t *fb, int x, int y, const char *s, uint16_t col);
void ui_draw_badge(uint16_t *fb, int x, int y, int w, int h, const char *label, uint16_t bg, uint16_t bdr, uint16_t txt);
void ui_draw_progress_bar(uint16_t *fb, int x, int y, int w, int h, int percent, uint16_t fill_col);

#endif /* GFX_UI_H */
