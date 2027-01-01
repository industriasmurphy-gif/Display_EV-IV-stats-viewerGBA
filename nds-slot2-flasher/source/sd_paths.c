#include "sd_paths.h"

#include <stdio.h>
#include <string.h>
#include <sys/stat.h>

static const char *safe_root(const char *sd_root) {
    if (!sd_root || sd_root[0] == '\0') return "fat:/";
    return sd_root;
}

void sd_ensure_dir(const char *dir_path) {
    if (!dir_path || dir_path[0] == '\0') return;
    char tmp[SD_PATH_MAX];
    snprintf(tmp, sizeof(tmp), "%.*s", (int)(sizeof(tmp) - 1), dir_path);
    size_t len = strlen(tmp);
    while (len > 1 && tmp[len - 1] == '/') {
        tmp[--len] = '\0';
    }
    if (len == 0 || strcmp(tmp, "fat:") == 0 || strcmp(tmp, "sd:") == 0) {
        return;
    }
    for (char *p = tmp + 1; *p; p++) {
        if (*p == '/') {
            if (p > tmp && p[-1] == ':') continue;
            *p = '\0';
            mkdir(tmp, 0777);
            *p = '/';
        }
    }
    mkdir(tmp, 0777);
}

void sd_path_build(char *out, size_t max_len, const char *sd_root, const char *rel_path) {
    if (!out || max_len < 4) return;
    const char *root = safe_root(sd_root);
    const char *rel = rel_path ? rel_path : "";
    while (*rel == '/') rel++;
    if (rel[0] == '\0') {
        snprintf(out, max_len, "%s%s/", root, SD_APP_DIR_NAME);
    } else {
        snprintf(out, max_len, "%s%s/%s", root, SD_APP_DIR_NAME, rel);
    }
}

void sd_ensure_app_tree(const char *sd_root) {
    char p[SD_PATH_MAX];
    sd_path_build(p, sizeof(p), sd_root, "");
    sd_ensure_dir(p);
    sd_path_build(p, sizeof(p), sd_root, "ROM/");
    sd_ensure_dir(p);
    sd_path_build(p, sizeof(p), sd_root, "ROM/backup/");
    sd_ensure_dir(p);
    sd_path_build(p, sizeof(p), sd_root, "volcados/");
    sd_ensure_dir(p);
    sd_path_build(p, sizeof(p), sd_root, "saves/");
    sd_ensure_dir(p);
    sd_path_build(p, sizeof(p), sd_root, "diag/");
    sd_ensure_dir(p);
}

bool sd_path_is_inside_app_root(const char *path) {
    if (!path || path[0] == '\0') return false;
    /* Block any parent directory traversal attempt */
    if (strstr(path, "..") != NULL) return false;

    const char *p = path;
    if (strncmp(p, "fat:", 4) == 0) {
        p += 4;
    } else if (strncmp(p, "sd:", 3) == 0) {
        p += 3;
    }
    if (*p != '/') return false;
    p++;

    size_t nlen = strlen(SD_APP_DIR_NAME);
    if (strncmp(p, SD_APP_DIR_NAME, nlen) != 0) return false;
    char next = p[nlen];
    return (next == '/' || next == '\0');
}

bool sd_path_is_inside_root(const char *sd_root, const char *path) {
    if (!path || path[0] == '\0') return false;
    if (strstr(path, "..") != NULL) return false;

    const char *root = safe_root(sd_root);
    char prefix[SD_PATH_MAX];
    snprintf(prefix, sizeof(prefix), "%s%s", root, SD_APP_DIR_NAME);
    size_t plen = strlen(prefix);
    if (strncmp(path, prefix, plen) == 0 && (path[plen] == '/' || path[plen] == '\0')) {
        return true;
    }

    if (strcmp(root, "fat:/") == 0 || strcmp(root, "sd:/") == 0 || strcmp(root, "/") == 0) {
        return sd_path_is_inside_app_root(path);
    }
    return false;
}

void sd_path_enforce_dir(char *dir, size_t max_len, const char *sd_root, const char *fallback_rel) {
    if (!dir || max_len < 16) return;
    if (!sd_path_is_inside_root(sd_root, dir)) {
        sd_path_build(dir, max_len, sd_root, fallback_rel ? fallback_rel : "");
    }
    size_t len = strlen(dir);
    if (len > 0 && dir[len - 1] != '/' && len + 1 < max_len) {
        dir[len] = '/';
        dir[len + 1] = '\0';
    }
}

const char *sd_path_short(const char *path) {
    if (!path) return "";
    if (strncmp(path, "fat:", 4) == 0) return path + 4;
    if (strncmp(path, "sd:", 3) == 0) return path + 3;
    return path;
}
