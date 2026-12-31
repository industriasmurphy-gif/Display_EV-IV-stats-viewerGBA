#ifndef NOR_FLASH_H
#define NOR_FLASH_H

#include <stdint.h>

/* Batteryless NOR Flash target offset (128 KB, aligned for both 64 KB & 128 KB erase blocks) */
#define NOR_TARGET_OFFSET  0x00020000U
#define NOR_TARGET_ADDR    (0x08000000U + NOR_TARGET_OFFSET)

/* 32-byte header stored immediately before the 16,384-byte BIOS payload in NOR Flash */
typedef struct __attribute__((packed)) {
    char     magic[12];    /* "GBABIOSDUMP1" */
    uint32_t version;      /* 1 */
    uint32_t bios_size;    /* 0x4000 (16384) */
    uint32_t bios_crc32;   /* Standard IEEE 802.3 CRC32 of the 16 KB BIOS */
    uint32_t bios_sum32;   /* 32-bit word sum (0xBAAE187F GBA / 0xBAAE1880 DS Lite) */
    uint32_t reserved;     /* 0 */
} NorBiosHeader;

typedef enum {
    NOR_OK = 0,
    NOR_ERR_NOT_FOUND = 1,
    NOR_ERR_ERASE = 2,
    NOR_ERR_PROGRAM = 3,
    NOR_ERR_VERIFY = 4
} NorResult;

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
    uint16_t bar_color
);

#endif /* NOR_FLASH_H */
