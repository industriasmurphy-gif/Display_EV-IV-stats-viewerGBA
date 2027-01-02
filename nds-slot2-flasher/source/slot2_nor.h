#ifndef SLOT2_NOR_H
#define SLOT2_NOR_H

#include <stdint.h>
#include <stdbool.h>

typedef enum {
    S2_FLASH_NONE = 0,
    S2_FLASH_AMD_555 = 1,     /* AMD / Spansion S29GL / Micron M29EW (0x0555/0x02AA word) */
    S2_FLASH_INTEL = 2,       /* Intel / Sharp / Numonyx 28F StrataFlash */
    S2_FLASH_AMD_5555 = 3,    /* SST / Legacy AMD (0x5555/0x2AAA word) */
    S2_FLASH_AMD_AAA = 4,     /* Shifted AMD / M29EW (0x0AAA/0x0555 word = 0x1554/0x0AAA byte) */
    S2_FLASH_AMD_AAA_554 = 5, /* Shifted-A0 AMD / Spansion (0x0AAA/0x0554 word = 0x1554/0x0AA8 byte) */
    S2_FLASH_AMD_555_SWAP = 6 /* D0/D1-swapped AMD / Spansion (0x0555/0x02AA with 0xA9/0x56 cmds) */
} Slot2FlashKind;

typedef struct {
    bool cart_present;
    bool writable;
    bool bus_open_ok;
    uint16_t exmem_val;
    uint16_t exmem_timing;     /* Winning REG_EXMEMCNT low 5-bit waitstates (0x0000 or 0x000F) */
    uint16_t raw_word0;
    uint16_t raw_word1;
    uint16_t probe_555_id0;    /* Diagnostic raw Autoselect @ 0x0555/0x02AA */
    uint16_t probe_555_id1;
    uint16_t probe_aaa_id0;    /* Diagnostic raw Autoselect @ 0x0AAA/0x0555 */
    uint16_t probe_aaa_id1;
    Slot2FlashKind kind;
    uint16_t manf_id;
    uint16_t dev_id;
    uint16_t ext_id1;
    uint16_t ext_id2;
    bool cfi_valid;
    uint32_t total_size;       /* bytes (e.g. 16 MB = 0x01000000) */
    uint32_t sector_size;      /* bytes (e.g. 128 KB = 0x00020000) */
    uint32_t write_buf_words;  /* halfwords per buffer write (e.g. 32 on M29EW, 1 if single-word) */
    char chip_name[36];
    char rom_title[14];
    char rom_code[6];
    bool rom_header_valid;
} Slot2CartInfo;

typedef void (*Slot2ProgressFn)(int percent, const char *phase, uint32_t done_bytes, uint32_t total_bytes);
typedef bool (*Slot2CancelFn)(void);

void slot2_init_bus(void);
void slot2_probe_cart(Slot2CartInfo *info);

/* Manual fallback override for Spansion 227E / JS28F128M29EWL 16 MB repro carts */
void slot2_force_spansion_227e(Slot2CartInfo *info);

/* Determine optimal backup size (avoids dumping 16 MB of empty 0xFF/mirror on 32 MB repro chips) */
uint32_t slot2_smart_backup_size(const Slot2CartInfo *info, uint32_t incoming_rom_size);

/* Erase a single NOR sector at byte offset `byte_off` (must be sector-aligned) */
bool slot2_erase_sector(const Slot2CartInfo *info, uint32_t byte_off);

/* Erase internal NOR ROM sectors from 0x000000 up to `erase_bytes` (aligned to sector_size) */
bool slot2_erase_rom_sectors(
    const Slot2CartInfo *info,
    uint32_t erase_bytes,
    Slot2ProgressFn progress_cb,
    char *err_out,
    int err_out_len
);

/* Flash an entire .gba file from SD card onto Slot-2 NOR Flash with sector-by-sector verify */
bool slot2_flash_gba_file_ex(
    const Slot2CartInfo *info,
    const char *file_path,
    uint32_t file_size,
    bool skip_erase_step,
    Slot2ProgressFn progress_cb,
    char *err_out,
    int err_out_len
);
bool slot2_flash_gba_file(
    const Slot2CartInfo *info,
    const char *file_path,
    uint32_t file_size,
    Slot2ProgressFn progress_cb,
    char *err_out,
    int err_out_len
);

/* Dump Slot-2 GBA ROM (`dump_size` bytes) to a file on SD card (supports safe cancel callback) */
bool slot2_dump_rom_to_file_ex(
    const char *out_path,
    uint32_t dump_size,
    Slot2ProgressFn progress_cb,
    Slot2CancelFn cancel_cb,
    bool *cancelled_out,
    char *err_out,
    int err_out_len
);
bool slot2_dump_rom_to_file(
    const char *out_path,
    uint32_t dump_size,
    Slot2ProgressFn progress_cb,
    char *err_out,
    int err_out_len
);

/* Detect batteryless save/backup offsets inside Slot-2 NOR (handles 16 MB ROMs on 32 MB chips) */
bool slot2_detect_batteryless_save_offset(
    const Slot2CartInfo *info,
    uint32_t *save_off_out,
    uint32_t *backup_off_out
);

/* Erase the safe batteryless save region */
bool slot2_erase_batteryless_save(
    const Slot2CartInfo *info,
    Slot2ProgressFn progress_cb,
    char *err_out,
    int err_out_len
);

/* Backup / Inject batteryless save inside Slot-2 NOR Flash (e.g., 0x08FC0000, 128 KB) */
bool slot2_backup_batteryless_save(
    const Slot2CartInfo *info,
    uint32_t save_off,
    uint32_t save_len,
    const char *out_path,
    Slot2ProgressFn progress_cb,
    char *err_out,
    int err_out_len
);
bool slot2_flash_batteryless_save(
    const Slot2CartInfo *info,
    uint32_t save_off,
    uint32_t backup_off,
    const char *file_path,
    uint32_t payload_size,
    Slot2ProgressFn progress_cb,
    char *err_out,
    int err_out_len
);

/* Backup / Erase / Inject dedicated GBA Flash 512K / 1M save chip (0x0A000000) */
bool slot2_backup_gba_flash(
    uint32_t flash_size,
    const char *out_path,
    Slot2ProgressFn progress_cb,
    char *err_out,
    int err_out_len
);
bool slot2_erase_gba_flash(
    uint32_t flash_size,
    Slot2ProgressFn progress_cb,
    char *err_out,
    int err_out_len
);
bool slot2_flash_gba_flash(
    uint32_t flash_size,
    const char *file_path,
    uint32_t payload_size,
    Slot2ProgressFn progress_cb,
    char *err_out,
    int err_out_len
);

/* Backup / Erase / Restore 64 KB Slot-2 SRAM (0x0A000000 on Nintendo DS) */
bool slot2_backup_sram(const char *out_path, Slot2ProgressFn progress_cb, char *err_out, int err_out_len);
bool slot2_erase_sram(Slot2ProgressFn progress_cb, char *err_out, int err_out_len);
bool slot2_restore_sram(const char *in_path, Slot2ProgressFn progress_cb, char *err_out, int err_out_len);
bool slot2_flash_sram_file(
    const char *in_path,
    uint32_t payload_size,
    Slot2ProgressFn progress_cb,
    char *err_out,
    int err_out_len
);

/* Nintendo DS Slot-1 SPI Flash / EEPROM save detect, backup, erase, and inject + ROM dump */
uint32_t slot1_nds_detect_save_size(bool *is_flash_out);
bool slot1_nds_backup_save(
    uint32_t save_size,
    bool is_flash,
    const char *out_path,
    Slot2ProgressFn progress_cb,
    char *err_out,
    int err_out_len
);
bool slot1_nds_erase_save(
    uint32_t save_size,
    bool is_flash,
    Slot2ProgressFn progress_cb,
    char *err_out,
    int err_out_len
);
bool slot1_nds_flash_save(
    uint32_t save_size,
    bool is_flash,
    const char *file_path,
    uint32_t payload_size,
    Slot2ProgressFn progress_cb,
    char *err_out,
    int err_out_len
);
bool slot1_nds_dump_rom_to_file(
    const char *out_path,
    uint32_t dump_size,
    Slot2ProgressFn progress_cb,
    Slot2CancelFn cancel_cb,
    bool *cancelled_out,
    char *err_out,
    int err_out_len
);

/* Inspect a save file (.sav / .srm / .dsv / .raw / .dat) and trim DeSmuME footer if present */
uint32_t save_file_effective_size(const char *file_path, uint32_t raw_size, bool *is_dsv_out);

#endif /* SLOT2_NOR_H */
