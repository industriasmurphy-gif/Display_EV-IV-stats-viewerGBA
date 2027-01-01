#ifndef CONFIG_STORE_H
#define CONFIG_STORE_H

#include <stdbool.h>
#include "gfx_ui.h"
#include "sd_paths.h"

#define CFG_PATH_MAX SD_PATH_MAX

typedef enum {
    APP_LANG_ES = 0,
    APP_LANG_EN = 1
} AppLang;

/*
 * Configuration stored strictly inside <root>murphiesync/config.txt using
 * dedicated GF_* keys so Save Sync keys (SERVER_IP, SERVER_PORT, PIN,
 * WIFI_SSID, WIFI_WEP, DEST_DIR, SINGLE_SCREEN_MODE, COLORBLIND, LANG)
 * are preserved verbatim and NEVER overwritten.
 */
typedef struct {
    char rom_dir[CFG_PATH_MAX];
    char backup_dir[CFG_PATH_MAX];
    char dump_dir[CFG_PATH_MAX];
    char save_dir[CFG_PATH_MAX];
    char diag_dir[CFG_PATH_MAX];
    UiScreenMode screen_mode;
    bool colorblind;
    AppLang lang;
} FlasherConfig;

void cfg_ensure_dir(const char *dir_path);
void cfg_normalize_dir(char *path, int max_len, const char *sd_root);
void cfg_init_defaults(FlasherConfig *cfg, const char *sd_root);
bool cfg_load_shared_config(FlasherConfig *cfg, const char *sd_root);
bool cfg_save_shared_config(const FlasherConfig *cfg, const char *sd_root);

#endif /* CONFIG_STORE_H */
