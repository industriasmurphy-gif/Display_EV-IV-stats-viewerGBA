#ifndef NOR_FLASH_H
#define NOR_FLASH_H

#include <stdint.h>

/* Batteryless NOR Flash target offset (128 KB, aligned for both 64 KB & 128 KB erase blocks) */
#define NOR_TARGET_OFFSET  0x00020000U
#define NOR_TARGET_ADDR    (0x08000000U + NOR_TARGET_OFFSET)

/* 32-byte header stored immediately before the 16,384-byte BIOS payload */
typedef struct __attribute__((packed)) {
    char     magic[12];    /* "GBABIOSDUMP1" */
    uint32_t version;      /* 2 */
    uint32_t bios_size;    /* 0x4000 (16384) */
    uint32_t bios_crc32;   /* Standard IEEE 802.3 CRC32 of the 16 KB BIOS */
    uint32_t bios_sum32;   /* 32-bit word sum (0xBAAE187F GBA / 0xBAAE1880 DS Lite) */
    uint32_t reserved;     /* 0 */
} NorBiosHeader;

typedef enum {
    FLASH_NONE = 0,
    FLASH_AMD_555 = 1,
    FLASH_AMD_555_SWAP = 2, /* Spansion S29GL / 227E D0/D1-swapped (0xA9/0x56) */
    FLASH_AMD_AAA = 3,      /* Shifted AMD 0x0AAA/0x0555 (M29EW / JS28F128M29EWL) */
    FLASH_AMD_AAA_554 = 4,  /* Shifted AMD 0x0AAA/0x0554 */
    FLASH_AMD_5555 = 5,     /* SST / legacy AMD 0x5555/0x2AAA */
    FLASH_INTEL = 6         /* Intel / Sharp / Micron 28F StrataFlash */
} NorFlashKind;

typedef struct {
    NorFlashKind kind;
    uint16_t     mfr_id;
    uint16_t     dev_id;
} NorChipInfo;

typedef struct {
    uint8_t detected;
    uint8_t is_1m;
    uint8_t is_atmel;
    uint8_t mfr_id;
    uint8_t dev_id;
} GbaSaveFlashInfo;

typedef enum {
    NOR_OK = 0,
    NOR_ERR_NOT_FOUND = 1,
    NOR_ERR_ERASE = 2,
    NOR_ERR_PROGRAM = 3,
    NOR_ERR_VERIFY = 4
} NorResult;

/*
 * Non-destructive IWRAM probe of the Game Pak ROM NOR Flash chip.
 * Supports all 6 bootleg/repro protocols (including 227E D0/D1-swapped & M29EW).
 */
void __attribute__((section(".iwram"), long_call, noinline))
nor_flash_probe_chip(NorChipInfo *out_info);

/*
 * Executes strictly from IWRAM (0x03000000) while erasing & programming the
 * Game Pak NOR Flash sector at NOR_TARGET_ADDR (0x08020000).
 * Updates the VRAM progress bar directly (VRAM remains readable/writable during Flash ops).
 */
NorResult __attribute__((section(".iwram"), long_call, noinline))
nor_flash_save_bios(
    const NorBiosHeader *header,
    const uint8_t *bios_data,
    uint32_t bios_len,
    uint16_t bar_x,
    uint16_t bar_y,
    uint16_t bar_w,
    uint16_t bar_h,
    uint16_t bar_color,
    NorChipInfo *out_info
);

/*
 * Non-destructive probe for dedicated GBA Flash save chip (512K / 1M @ 0x0E000000)
 * used on original Pokémon Gen 3 cartridges and Flash-based repros.
 */
void __attribute__((section(".iwram"), long_call, noinline))
gba_save_probe_flash(GbaSaveFlashInfo *out_info);

/*
 * Writes raw 16 KB BIOS at 0x0000 and signed header + 16 KB copy at 0x4000
 * into a dedicated GBA Flash 512K / 1M save chip (0x0E000000), verifying every byte.
 */
NorResult __attribute__((section(".iwram"), long_call, noinline))
gba_save_write_flash(
    const GbaSaveFlashInfo *flash_info,
    const NorBiosHeader *header,
    const uint8_t *bios_data,
    uint32_t bios_len,
    uint16_t bar_x,
    uint16_t bar_y,
    uint16_t bar_w,
    uint16_t bar_h,
    uint16_t bar_color
);

#endif /* NOR_FLASH_H */
