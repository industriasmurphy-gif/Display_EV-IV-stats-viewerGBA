#ifndef GFX_UI_H
#define GFX_UI_H

#include <stdint.h>
#include <stdbool.h>

#define SCREEN_W 256
#define SCREEN_H 192

/* NDS 16-bit ARGB1555 helper (bit15 = opaque) */
#define MG_RGB(r, g, b) ((uint16_t)(0x8000U | (((r) >> 3) & 31U) | ((((g) >> 3) & 31U) << 5) | ((((b) >> 3) & 31U) << 10)))

typedef enum {
    UI_SCREEN_DUAL        = 0,
    UI_SCREEN_BOTTOM_ONLY = 1,
    UI_SCREEN_TOP_ONLY    = 2
} UiScreenMode;

typedef struct {
    uint16_t bg_top;
    uint16_t bg_mid;
    uint16_t bg_bot;
    uint16_t panel_bg;
    uint16_t panel_dark;
    uint16_t border;
    uint16_t border_dim;
    uint16_t accent;
    uint16_t tab_act_t;
    uint16_t tab_act_b;
    uint16_t tab_idle_t;
    uint16_t tab_idle_b;
    uint16_t row_sel_t;
    uint16_t row_sel_b;
    uint16_t header_bar;
    uint16_t white;
    uint16_t text_soft;
    uint16_t cyan;
    uint16_t yellow;
    uint16_t green;
    uint16_t red;
    uint16_t btn_a_bdr;
    uint16_t btn_x_bdr;
    uint16_t btn_y_bdr;
    uint16_t btn_b_bdr;
} UiPalette;

/* Semantic palette accessors (auto-switch between Murphy Neon & Okabe-Ito colorblind) */
const UiPalette *ui_pal(void);

#define COL_BG_TOP      (ui_pal()->bg_top)
#define COL_BG_MID      (ui_pal()->bg_mid)
#define COL_BG_BOT      (ui_pal()->bg_bot)
#define COL_PANEL_BG    (ui_pal()->panel_bg)
#define COL_PANEL_DARK  (ui_pal()->panel_dark)
#define COL_BORDER      (ui_pal()->border)
#define COL_BORDER_DIM  (ui_pal()->border_dim)
#define COL_CYAN_GLOW   (ui_pal()->accent)
#define COL_TAB_ACT_T   (ui_pal()->tab_act_t)
#define COL_TAB_ACT_B   (ui_pal()->tab_act_b)
#define COL_TAB_IDLE_T  (ui_pal()->tab_idle_t)
#define COL_TAB_IDLE_B  (ui_pal()->tab_idle_b)
#define COL_ROW_SEL_T   (ui_pal()->row_sel_t)
#define COL_ROW_SEL_B   (ui_pal()->row_sel_b)
#define COL_HEADER_BAR  (ui_pal()->header_bar)
#define COL_WHITE       (ui_pal()->white)
#define COL_TEXT_SOFT   (ui_pal()->text_soft)
#define COL_CYAN        (ui_pal()->cyan)
#define COL_YELLOW      (ui_pal()->yellow)
#define COL_GREEN       (ui_pal()->green)
#define COL_RED         (ui_pal()->red)
#define COL_ORANGE_BDR  (ui_pal()->btn_a_bdr)
#define COL_GREEN_BDR   (ui_pal()->btn_x_bdr)
#define COL_PURPLE_BDR  (ui_pal()->btn_y_bdr)
#define COL_BLUE_BDR    (ui_pal()->btn_b_bdr)

void ui_init_video(void);
void ui_reveal_screens(void);
void ui_fade_to_black(void);
void ui_set_colorblind(bool enabled);
bool ui_get_colorblind(void);
void ui_set_screen_mode(UiScreenMode mode);
UiScreenMode ui_get_screen_mode(void);

uint16_t *ui_top_fb(void);
uint16_t *ui_sub_fb(void);
void ui_clear_fb(uint16_t *fb, uint16_t col);
void ui_present_both(void);
void ui_present_top(void);
void ui_present_sub(void);

void ui_draw_bg_gradient(uint16_t *fb);
void ui_fill_rect(uint16_t *fb, int x, int y, int w, int h, uint16_t col);
void ui_fill_vgrad(uint16_t *fb, int x, int y, int w, int h, uint16_t top_col, uint16_t bot_col);
void ui_draw_rect(uint16_t *fb, int x, int y, int w, int h, uint16_t col);
void ui_draw_panel(uint16_t *fb, int x, int y, int w, int h, uint16_t bg_col, uint16_t bdr_col);
void ui_draw_sprite(uint16_t *fb, int x, int y, int w, int h, const uint16_t *data);
void ui_draw_mini_logo(uint16_t *fb, int x, int y, const uint16_t *src24);
void ui_draw_battery_icon(uint16_t *fb, int x, int y, uint32_t bat_raw);
void ui_draw_char(uint16_t *fb, int x, int y, char c, uint16_t col);
void ui_draw_text(uint16_t *fb, int x, int y, const char *s, uint16_t col);
void ui_draw_text_clip(uint16_t *fb, int x, int y, const char *s, int max_chars, uint16_t col);
void ui_draw_text_compact(uint16_t *fb, int x, int y, const char *s, uint16_t col);
void ui_draw_text_compact_clip(uint16_t *fb, int x, int y, const char *s, int max_chars, uint16_t col);
void ui_draw_badge(uint16_t *fb, int x, int y, int w, int h, const char *label, uint16_t bg, uint16_t bdr, uint16_t txt);
void ui_draw_progress_bar(uint16_t *fb, int x, int y, int w, int h, int percent, uint16_t fill_col);

/* Graphical Nintendo DS hardware button & UI glyphs (zero raw bracketed text) */
void ui_draw_glyph_lr(uint16_t *fb, int x, int y, char letter);
void ui_draw_glyph_dpad_lr(uint16_t *fb, int x, int y);
void ui_draw_glyph_arrow(uint16_t *fb, int x, int y, bool right, uint16_t col);
void ui_draw_glyph_start(uint16_t *fb, int x, int y);
void ui_draw_glyph_power(uint16_t *fb, int x, int y, uint16_t col);
void ui_draw_glyph_face_btn(uint16_t *fb, int x, int y, char letter, const uint16_t *sprite12);

#endif /* GFX_UI_H */
