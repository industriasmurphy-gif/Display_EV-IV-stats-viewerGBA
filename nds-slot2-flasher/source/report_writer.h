#ifndef REPORT_WRITER_H
#define REPORT_WRITER_H

#include <stdbool.h>
#include <stddef.h>
#include "cart_diagnostics.h"

/*
 * Writes a complete, human-readable diagnostic report (.TXT) strictly inside
 * <sd_root>murphiesync/diag/diag_<GAMEID>_<YYYYMMDD_HHMMSS>.txt.
 *
 * Returns true on success and fills `out_path` with the exact saved path.
 * On failure, returns false and fills `err_out`.
 */
bool report_writer_save_txt(
    const CartDiagReport *rep,
    const char *sd_root,
    const char *diag_dir_pref,
    char *out_path,
    size_t out_path_len,
    char *err_out,
    size_t err_out_len
);

#endif /* REPORT_WRITER_H */
