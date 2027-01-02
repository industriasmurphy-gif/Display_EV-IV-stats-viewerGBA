#include "nor_flash.h"

#define REG_SOUNDCNT_X (*(volatile uint16_t *)0x04000084U)
#define REG_WAITCNT    (*(volatile uint16_t *)0x04000204U)
#define REG_IME        (*(volatile uint16_t *)0x04000208U)
#define VRAM_MODE3     ((volatile uint16_t *)0x06000000U)
#define ROM_BASE_U16   ((volatile uint16_t *)0x08000000U)
#define SAVE_BASE_U8   ((volatile uint8_t  *)0x0E000000U)

#define NOR_TIMEOUT    0x00400000U
#define SAVE_TIMEOUT   0x00200000U

/* Pure IWRAM VRAM progress bar fill (zero ROM calls, zero division) */
static inline void iwram_fill_bar(
    uint16_t x,
    uint16_t y,
    uint16_t fill_w,
    uint16_t h,
    uint16_t color
) {
    uint16_t row, col;
    for (row = 0; row < h; row++) {
        volatile uint16_t *line = VRAM_MODE3 + (uint32_t)(y + row) * 240U + x;
        for (col = 0; col < fill_w; col++) {
            line[col] = color;
        }
    }
}

static inline void iwram_delay(uint32_t loops) {
    volatile uint32_t i;
    for (i = 0; i < loops; i++) {
        __asm__ volatile("" ::: "memory");
    }
}

static inline uint16_t read_u16_unaligned(const uint8_t *p) {
    return (uint16_t)((uint16_t)p[0] | ((uint16_t)p[1] << 8));
}

static inline void iwram_get_amd_params(
    NorFlashKind kind,
    uint32_t *cmd1,
    uint32_t *cmd2,
    uint16_t *aa,
    uint16_t *c55
) {
    *aa = 0x00AAU;
    *c55 = 0x0055U;
    if (kind == FLASH_AMD_555_SWAP) {
        *cmd1 = 0x0555U;
        *cmd2 = 0x02AAU;
        *aa = 0x00A9U;
        *c55 = 0x0056U;
    } else if (kind == FLASH_AMD_AAA) {
        *cmd1 = 0x0AAAU;
        *cmd2 = 0x0555U;
    } else if (kind == FLASH_AMD_AAA_554) {
        *cmd1 = 0x0AAAU;
        *cmd2 = 0x0554U;
    } else if (kind == FLASH_AMD_5555) {
        *cmd1 = 0x5555U;
        *cmd2 = 0x2AAAU;
    } else {
        *cmd1 = 0x0555U;
        *cmd2 = 0x02AAU;
    }
}

static __attribute__((section(".iwram"), noinline))
int iwram_amd_wait_toggle(volatile uint16_t *addr, uint16_t expected) {
    uint32_t t;
    for (t = 0; t < NOR_TIMEOUT; t++) {
        uint16_t a = *addr;
        uint16_t b = *addr;
        if (((a ^ b) & 0x0040U) == 0U && a == expected) {
            return 1;
        }
        /* DQ5 timeout/error bit */
        if ((b & 0x0020U) != 0U) {
            a = *addr;
            b = *addr;
            if (((a ^ b) & 0x0040U) == 0U && a == expected) {
                return 1;
            }
            return 0;
        }
    }
    return 0;
}

static __attribute__((section(".iwram"), noinline))
int iwram_intel_wait_ready(volatile uint16_t *addr) {
    uint32_t t;
    for (t = 0; t < NOR_TIMEOUT; t++) {
        uint16_t st = *addr;
        if ((st & 0x0080U) != 0U) {
            /* Check SR.5 (erase err) | SR.4 (program err) | SR.3 (Vpp err) | SR.1 (lock err) */
            if ((st & 0x003AU) != 0U) {
                return 0;
            }
            return 1;
        }
    }
    return 0;
}

static __attribute__((section(".iwram"), noinline))
int iwram_probe_amd_variant(
    uint32_t cmd1,
    uint32_t cmd2,
    uint16_t aa,
    uint16_t c55,
    uint16_t orig0,
    uint16_t orig1,
    uint16_t *out_mfr,
    uint16_t *out_dev
) {
    volatile uint16_t *base = ROM_BASE_U16;
    uint16_t id0, id1;

    base[0] = 0x00F0U;
    iwram_delay(16);
    base[cmd1] = aa;
    base[cmd2] = c55;
    base[cmd1] = 0x0090U;
    iwram_delay(24);
    id0 = base[0];
    id1 = base[1];
    base[0] = 0x00F0U;
    iwram_delay(16);

    if ((id0 != orig0 || id1 != orig1) && id0 != 0xFFFFU && id0 != 0x0000U) {
        *out_mfr = id0;
        *out_dev = id1;
        return 1;
    }
    return 0;
}

static __attribute__((section(".iwram"), noinline))
void iwram_detect_flash_info(NorChipInfo *info) {
    volatile uint16_t *base = ROM_BASE_U16;
    uint16_t orig0 = base[0];
    uint16_t orig1 = base[1];
    uint16_t id0 = 0U, id1 = 0U;

    info->kind = FLASH_NONE;
    info->mfr_id = 0U;
    info->dev_id = 0U;

    /* 1. Standard AMD/Spansion/Macronix/M29W (0x0555 / 0x02AA, 0xAA / 0x55) */
    if (iwram_probe_amd_variant(0x0555U, 0x02AAU, 0x00AAU, 0x0055U, orig0, orig1, &id0, &id1)) {
        info->kind = FLASH_AMD_555;
        info->mfr_id = id0;
        info->dev_id = id1;
        return;
    }

    /* 2. Spansion S29GL / 227E D0/D1-swapped bootlegs (0x0555 / 0x02AA, 0xA9 / 0x56) */
    if (iwram_probe_amd_variant(0x0555U, 0x02AAU, 0x00A9U, 0x0056U, orig0, orig1, &id0, &id1)) {
        info->kind = FLASH_AMD_555_SWAP;
        info->mfr_id = id0;
        info->dev_id = id1;
        return;
    }

    /* 3. Shifted AMD 0x0AAA / 0x0555 (JS28F128M29EWL / M29EW repro boards) */
    if (iwram_probe_amd_variant(0x0AAAU, 0x0555U, 0x00AAU, 0x0055U, orig0, orig1, &id0, &id1)) {
        info->kind = FLASH_AMD_AAA;
        info->mfr_id = id0;
        info->dev_id = id1;
        return;
    }

    /* 4. Shifted AMD 0x0AAA / 0x0554 variant */
    if (iwram_probe_amd_variant(0x0AAAU, 0x0554U, 0x00AAU, 0x0055U, orig0, orig1, &id0, &id1)) {
        info->kind = FLASH_AMD_AAA_554;
        info->mfr_id = id0;
        info->dev_id = id1;
        return;
    }

    /* 5. SST / legacy AMD (0x5555 / 0x2AAA) */
    if (iwram_probe_amd_variant(0x5555U, 0x2AAAU, 0x00AAU, 0x0055U, orig0, orig1, &id0, &id1)) {
        info->kind = FLASH_AMD_5555;
        info->mfr_id = id0;
        info->dev_id = id1;
        return;
    }

    /* 6. Intel / Sharp / Micron 28F StrataFlash (Read Identifier 0x0090 @ 0x0000) */
    base[0] = 0x00FFU;
    iwram_delay(16);
    base[0] = 0x0090U;
    iwram_delay(24);
    id0 = base[0];
    id1 = base[1];
    base[0] = 0x00FFU;
    iwram_delay(16);

    if ((id0 != orig0 || id1 != orig1) && id0 != 0xFFFFU && id0 != 0x0000U) {
        if (id0 == 0x0089U || id0 == 0x00B0U || id0 == 0x0020U || id0 == 0x0001U || id0 == 0x001CU) {
            info->kind = FLASH_INTEL;
            info->mfr_id = id0;
            info->dev_id = id1;
            return;
        }
    }
}

void __attribute__((section(".iwram"), long_call, noinline))
nor_flash_probe_chip(NorChipInfo *out_info) {
    uint16_t saved_ime = REG_IME;
    uint16_t saved_waitcnt = REG_WAITCNT;
    volatile uint16_t *base = ROM_BASE_U16;

    REG_IME = 0U;
    REG_WAITCNT = 0x0003U;

    iwram_detect_flash_info(out_info);

    base[0] = 0x00FFU;
    base[0] = 0x00F0U;
    iwram_delay(24);

    REG_WAITCNT = saved_waitcnt;
    REG_IME = saved_ime;
}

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
) {
    uint16_t saved_ime = REG_IME;
    uint16_t saved_waitcnt = REG_WAITCNT;
    uint16_t saved_sound = REG_SOUNDCNT_X;
    volatile uint16_t *base = ROM_BASE_U16;
    volatile uint16_t *sector = (volatile uint16_t *)NOR_TARGET_ADDR;
    const uint8_t *hdr_bytes = (const uint8_t *)header;
    uint32_t hdr_words = (uint32_t)(sizeof(NorBiosHeader) >> 1);
    uint32_t data_words = bios_len >> 1;
    uint32_t total_words = hdr_words + data_words;
    uint32_t i;
    NorChipInfo chip;
    NorResult result = NOR_OK;

    REG_IME = 0U;
    REG_SOUNDCNT_X = 0U;
    /* Conservative waitstates while programming NOR Flash (prefetch disabled) */
    REG_WAITCNT = 0x0003U;

    iwram_detect_flash_info(&chip);
    if (out_info) {
        out_info->kind = chip.kind;
        out_info->mfr_id = chip.mfr_id;
        out_info->dev_id = chip.dev_id;
    }
    if (chip.kind == FLASH_NONE) {
        result = NOR_ERR_NOT_FOUND;
        goto cleanup;
    }

    /* Step 1: Erase target sector at 0x08020000 */
    if (chip.kind == FLASH_INTEL) {
        sector[0] = 0x0060U;
        sector[0] = 0x00D0U;
        iwram_delay(64);
        sector[0] = 0x0050U;
        sector[0] = 0x0020U;
        sector[0] = 0x00D0U;
        if (!iwram_intel_wait_ready(sector)) {
            sector[0] = 0x0050U;
            sector[0] = 0x00FFU;
            result = NOR_ERR_ERASE;
            goto cleanup;
        }
        sector[0] = 0x00FFU;
    } else {
        uint32_t cmd1, cmd2;
        uint16_t aa, c55;
        iwram_get_amd_params(chip.kind, &cmd1, &cmd2, &aa, &c55);
        base[cmd1] = aa;
        base[cmd2] = c55;
        base[cmd1] = 0x0080U;
        base[cmd1] = aa;
        base[cmd2] = c55;
        sector[0] = 0x0030U;
        if (!iwram_amd_wait_toggle(sector, 0xFFFFU)) {
            base[0] = 0x00F0U;
            result = NOR_ERR_ERASE;
            goto cleanup;
        }
        base[0] = 0x00F0U;
    }

    /* Small progress bump (~8%) after sector erase succeeds */
    iwram_fill_bar(bar_x, bar_y, (uint16_t)(bar_w >> 4), bar_h, bar_color);

    /* Step 2: Program 32-byte header + 16,384-byte BIOS halfword by halfword */
    for (i = 0; i < total_words; i++) {
        uint16_t val;
        if (i < hdr_words) {
            val = read_u16_unaligned(hdr_bytes + (i << 1));
        } else {
            val = read_u16_unaligned(bios_data + ((i - hdr_words) << 1));
        }

        if (chip.kind == FLASH_INTEL) {
            sector[i] = 0x0050U;
            sector[i] = 0x0040U;
            sector[i] = val;
            if (!iwram_intel_wait_ready(&sector[i])) {
                sector[0] = 0x0050U;
                sector[0] = 0x00FFU;
                result = NOR_ERR_PROGRAM;
                goto cleanup;
            }
        } else {
            uint32_t cmd1, cmd2;
            uint16_t aa, c55;
            iwram_get_amd_params(chip.kind, &cmd1, &cmd2, &aa, &c55);
            base[cmd1] = aa;
            base[cmd2] = c55;
            base[cmd1] = 0x00A0U;
            sector[i] = val;
            if (!iwram_amd_wait_toggle(&sector[i], val)) {
                base[0] = 0x00F0U;
                result = NOR_ERR_PROGRAM;
                goto cleanup;
            }
        }

        /* Update VRAM progress bar every 128 halfwords (256 bytes) */
        if ((i & 0x7FU) == 0U) {
            uint32_t fill = (i * (uint32_t)bar_w) >> 13; /* total_words ~= 8208 ~= 2^13 */
            if (fill > bar_w) fill = bar_w;
            iwram_fill_bar(bar_x, bar_y, (uint16_t)fill, bar_h, bar_color);
        }
    }

    /* Return NOR Flash cleanly to Read Array mode */
    if (chip.kind == FLASH_INTEL) {
        sector[0] = 0x00FFU;
    } else {
        base[0] = 0x00F0U;
    }
    iwram_delay(64);

    /* Step 3: Read-back verification of header + all 16,384 BIOS bytes */
    for (i = 0; i < total_words; i++) {
        uint16_t expected;
        if (i < hdr_words) {
            expected = read_u16_unaligned(hdr_bytes + (i << 1));
        } else {
            expected = read_u16_unaligned(bios_data + ((i - hdr_words) << 1));
        }
        if (sector[i] != expected) {
            result = NOR_ERR_VERIFY;
            goto cleanup;
        }
    }

    iwram_fill_bar(bar_x, bar_y, bar_w, bar_h, bar_color);

cleanup:
    base[0] = 0x00FFU;
    base[0] = 0x00F0U;
    iwram_delay(32);
    REG_WAITCNT = saved_waitcnt;
    REG_SOUNDCNT_X = saved_sound;
    REG_IME = saved_ime;
    return result;
}

/* ============================================================================
 * Dedicated GBA Flash 512K / 1M Save Chip (0x0E000000, 8-bit bus)
 * Used on original Pokémon Gen 3 cartridges & Flash-based cartridges
 * ============================================================================ */

static __attribute__((section(".iwram"), noinline))
int iwram_save_flash_wait_byte(volatile uint8_t *addr, uint8_t expected) {
    uint32_t t;
    for (t = 0; t < SAVE_TIMEOUT; t++) {
        if (*addr == expected) {
            return 1;
        }
    }
    return 0;
}

void __attribute__((section(".iwram"), long_call, noinline))
gba_save_probe_flash(GbaSaveFlashInfo *out_info) {
    uint16_t saved_ime = REG_IME;
    uint16_t saved_waitcnt = REG_WAITCNT;
    volatile uint8_t *sram = SAVE_BASE_U8;
    uint8_t mfr, dev;

    out_info->detected = 0U;
    out_info->is_1m = 0U;
    out_info->is_atmel = 0U;
    out_info->mfr_id = 0U;
    out_info->dev_id = 0U;

    REG_IME = 0U;
    /* 8-cycle SRAM waitstate (bits 0..1 = 3) */
    REG_WAITCNT = (uint16_t)((saved_waitcnt & ~0x0003U) | 0x0003U);

    /* Enter Flash ID mode */
    sram[0x5555U] = 0xAAU;
    sram[0x2AAAU] = 0x55U;
    sram[0x5555U] = 0x90U;
    iwram_delay(64);

    mfr = sram[0x0000U];
    dev = sram[0x0001U];

    /* Exit Flash ID mode (two-step for Atmel + standard AMD) */
    sram[0x5555U] = 0xAAU;
    sram[0x2AAAU] = 0x55U;
    sram[0x5555U] = 0xF0U;
    iwram_delay(64);

    /* Recognize genuine GBA Flash 512K / 1M chips */
    if ((mfr == 0xC2U && dev == 0x09U) || (mfr == 0x62U && dev == 0x13U)) {
        /* Macronix MX29L010 / Sanyo LE26FV10N1TS (128 KB / 1M) */
        out_info->detected = 1U;
        out_info->is_1m = 1U;
        out_info->mfr_id = mfr;
        out_info->dev_id = dev;
    } else if (mfr == 0x1FU && dev == 0x3DU) {
        /* Atmel AT29LV512 (64 KB / 512K, 128-byte page write) */
        out_info->detected = 1U;
        out_info->is_atmel = 1U;
        out_info->mfr_id = mfr;
        out_info->dev_id = dev;
    } else if ((mfr == 0xC2U && dev == 0x1CU) ||
               (mfr == 0xBFU && dev == 0xD4U) ||
               (mfr == 0x32U && dev == 0x1BU)) {
        /* Macronix 512K / SST 39VF512 / Panasonic 512K */
        out_info->detected = 1U;
        out_info->mfr_id = mfr;
        out_info->dev_id = dev;
    }

    REG_WAITCNT = saved_waitcnt;
    REG_IME = saved_ime;
}

static __attribute__((section(".iwram"), noinline))
uint8_t iwram_get_save_image_byte(
    uint32_t offset,
    const uint8_t *hdr_bytes,
    uint32_t hdr_len,
    const uint8_t *bios_data,
    uint32_t bios_len
) {
    /* Layout in 64 KB+ GBA Flash Bank 0:
     *   0x0000..0x3FFF : Raw 16 KB BIOS (direct .sav compatibility)
     *   0x4000..0x401F : 32-byte "GBABIOSDUMP1" signed header
     *   0x4020..0x801F : Verified 16 KB BIOS payload copy
     */
    if (offset < bios_len) {
        return bios_data[offset];
    }
    if (offset < bios_len + hdr_len) {
        return hdr_bytes[offset - bios_len];
    }
    if (offset < bios_len + hdr_len + bios_len) {
        return bios_data[offset - bios_len - hdr_len];
    }
    return 0xFFU;
}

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
) {
    uint16_t saved_ime = REG_IME;
    uint16_t saved_waitcnt = REG_WAITCNT;
    volatile uint8_t *sram = SAVE_BASE_U8;
    const uint8_t *hdr_bytes = (const uint8_t *)header;
    uint32_t hdr_len = (uint32_t)sizeof(NorBiosHeader);
    uint32_t total_len = bios_len + hdr_len + bios_len; /* 0x8020 bytes (< 36 KB, fits Bank 0 of 64/128 KB) */
    uint32_t i;
    NorResult result = NOR_OK;

    if (!flash_info || !flash_info->detected) {
        return NOR_ERR_NOT_FOUND;
    }

    REG_IME = 0U;
    REG_WAITCNT = (uint16_t)((saved_waitcnt & ~0x0003U) | 0x0003U);

    /* Select Bank 0 on 1M (128 KB) chips */
    if (flash_info->is_1m) {
        sram[0x5555U] = 0xAAU;
        sram[0x2AAAU] = 0x55U;
        sram[0x5555U] = 0xB0U;
        sram[0x0000U] = 0x00U;
        iwram_delay(32);
    }

    if (flash_info->is_atmel) {
        /* Atmel AT29LV512: 128-byte self-erasing page writes (total_len rounded up to 128B) */
        uint32_t page;
        uint32_t padded_len = (total_len + 127U) & ~127U;
        for (page = 0U; page < padded_len; page += 128U) {
            uint32_t j;
            uint8_t last_b = 0xFFU;
            sram[0x5555U] = 0xAAU;
            sram[0x2AAAU] = 0x55U;
            sram[0x5555U] = 0xA0U;
            for (j = 0U; j < 128U; j++) {
                uint8_t v = iwram_get_save_image_byte(page + j, hdr_bytes, hdr_len, bios_data, bios_len);
                sram[page + j] = v;
                last_b = v;
            }
            iwram_delay(128);
            if (!iwram_save_flash_wait_byte(&sram[page + 127U], last_b)) {
                result = NOR_ERR_PROGRAM;
                goto cleanup;
            }
            if ((page & 0x3FFU) == 0U) {
                uint32_t fill = (page * (uint32_t)bar_w) >> 15;
                if (fill > bar_w) fill = bar_w;
                iwram_fill_bar(bar_x, bar_y, (uint16_t)fill, bar_h, bar_color);
            }
        }
    } else {
        /* Standard 4 KB sector Flash (Macronix / Sanyo / SST / Panasonic) */
        uint32_t sec;
        for (sec = 0U; sec < 0x9000U; sec += 0x1000U) {
            sram[0x5555U] = 0xAAU;
            sram[0x2AAAU] = 0x55U;
            sram[0x5555U] = 0x80U;
            sram[0x5555U] = 0xAAU;
            sram[0x2AAAU] = 0x55U;
            sram[sec] = 0x30U;
            if (!iwram_save_flash_wait_byte(&sram[sec], 0xFFU)) {
                result = NOR_ERR_ERASE;
                goto cleanup;
            }
        }

        iwram_fill_bar(bar_x, bar_y, (uint16_t)(bar_w >> 3), bar_h, bar_color);

        for (i = 0U; i < total_len; i++) {
            uint8_t v = iwram_get_save_image_byte(i, hdr_bytes, hdr_len, bios_data, bios_len);
            if (v != 0xFFU) {
                sram[0x5555U] = 0xAAU;
                sram[0x2AAAU] = 0x55U;
                sram[0x5555U] = 0xA0U;
                sram[i] = v;
                if (!iwram_save_flash_wait_byte(&sram[i], v)) {
                    result = NOR_ERR_PROGRAM;
                    goto cleanup;
                }
            }
            if ((i & 0x3FFU) == 0U) {
                uint32_t fill = (i * (uint32_t)bar_w) >> 15;
                if (fill > bar_w) fill = bar_w;
                iwram_fill_bar(bar_x, bar_y, (uint16_t)fill, bar_h, bar_color);
            }
        }
    }

    /* Full byte-by-byte readback verify */
    for (i = 0U; i < total_len; i++) {
        uint8_t expected = iwram_get_save_image_byte(i, hdr_bytes, hdr_len, bios_data, bios_len);
        if (sram[i] != expected) {
            result = NOR_ERR_VERIFY;
            goto cleanup;
        }
    }

    iwram_fill_bar(bar_x, bar_y, bar_w, bar_h, bar_color);

cleanup:
    REG_WAITCNT = saved_waitcnt;
    REG_IME = saved_ime;
    return result;
}
