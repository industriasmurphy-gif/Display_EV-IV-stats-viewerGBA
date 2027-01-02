#ifndef SD_PATHS_H
#define SD_PATHS_H

#include <stdbool.h>
#include <stddef.h>

#define SD_PATH_MAX       256
#define SD_APP_DIR_NAME   "murphysync"

/*
 * Strict storage policy for Murphy Games GBA Flasher v2.2:
 *   ALL files generated, read by default, or written by the app (reports,
 *   saves, dumps, backups, logs, temp files, config.txt) MUST reside
 *   exclusively inside /murphysync/ at the root of the SD card.
 */

/* Ensure directory and intermediate parent folders exist */
void sd_ensure_dir(const char *dir_path);

/* Create /murphysync/ and all required internal subfolders */
void sd_ensure_app_tree(const char *sd_root);

/* Return true strictly if `path` is inside /murphysync/ with no ".." escape */
bool sd_path_is_inside_app_root(const char *path);

/* Return true strictly if `path` is inside <sd_root>murphysync/ with no ".." escape */
bool sd_path_is_inside_root(const char *sd_root, const char *path);

/* Normalize trailing slash and enforce that `dir` stays strictly inside /murphysync/ */
void sd_path_enforce_dir(char *dir, size_t max_len, const char *sd_root, const char *fallback_rel);

/* Build an absolute path strictly inside <sd_root>murphysync/<rel_path> */
void sd_path_build(char *out, size_t max_len, const char *sd_root, const char *rel_path);

/* Return compact display path starting at "/murphysync/..." (strips fat:/sd:) */
const char *sd_path_short(const char *path);

#endif /* SD_PATHS_H */
