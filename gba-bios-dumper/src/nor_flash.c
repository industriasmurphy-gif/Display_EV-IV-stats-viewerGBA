#include "nor_flash.h"

#define REG_IME      (*(volatile uint16_t *)0x04000208U)
#define REG_WAITCNT  (*(volatile uint16_t *)0x04000204U)
#define VRAM_MODE3   ((volatile uint16_t *)0x06000000U)
#define ROM_BASE_U16 ((volatile uint16_t *)0x08000000U)

#define NOR_TIMEOUT  0x00400000U

typedef enum {
    FLASH_NONE = 0,
    FLASH_AMD_555 = 1,
    FLASH_AMD_5555 = 2,
    FLASH_INTEL = 3
} FlashKind;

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
FlashKind iwram_detect_flash(void) {
    volatile uint16_t *base = ROM_BASE_U16;
    uint16_t orig0 = base[0];
    uint16_t orig1 = base[1];
    uint16_t id0, id1;

    /* 1. Probe Intel/Sharp Read Identifier (0x90 @ 0x0000) */
    base[0] = 0x00FFU;
    iwram_delay(16);
    base[0] = 0x0090U;
    iwram_delay(16);
    id0 = base[0];
    id1 = base[1];
    base[0] = 0x00FFU;
    iwram_delay(16);

    if ((id0 != orig0 || id1 != orig1) && id0 != 0xFFFFU && id0 != 0x0000U) {
        /* Common Intel/Sharp/MSP/Micron manufacturer IDs: 0x0089, 0x00B0, 0x0020, 0x0001 */
        if (id0 == 0x0089U || id0 == 0x00B0U || id0 == 0x0020U || id0 == 0x0001U) {
            return FLASH_INTEL;
        }
    }

    /* 2. Probe AMD/Spansion/Macronix/M29W (0x555 / 0x2AA word offsets) */
    base[0] = 0x00F0U;
    iwram_delay(16);
    base[0x0555U] = 0x00AAU;
    base[0x02AAU] = 0x0055U;
    base[0x0555U] = 0x0090U;
    iwram_delay(16);
    id0 = base[0];
    id1 = base[1];
    base[0] = 0x00F0U;
    iwram_delay(16);

    if ((id0 != orig0 || id1 != orig1) && id0 != 0xFFFFU && id0 != 0x0000U) {
        return FLASH_AMD_555;
    }

    /* 3. Probe SST / legacy AMD (0x5555 / 0x2AAA word offsets) */
    base[0] = 0x00F0U;
    iwram_delay(16);
    base[0x5555U] = 0x00AAU;
    base[0x2AAAU] = 0x0055U;
    base[0x5555U] = 0x0090U;
    iwram_delay(16);
    id0 = base[0];
    id1 = base[1];
    base[0] = 0x00F0U;
    iwram_delay(16);

    if ((id0 != orig0 || id1 != orig1) && id0 != 0xFFFFU && id0 != 0x0000U) {
        return FLASH_AMD_5555;
    }

    return FLASH_NONE;
}

static inline uint16_t read_u16_unaligned(const uint8_t *p) {
    return (uint16_t)((uint16_t)p[0] | ((uint16_t)p[1] << 8));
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
    uint16_t bar_color
) {
    uint16_t saved_ime = REG_IME;
    uint16_t saved_waitcnt = REG_WAITCNT;
    volatile uint16_t *base = ROM_BASE_U16;
    volatile uint16_t *sector = (volatile uint16_t *)NOR_TARGET_ADDR;
    const uint8_t *hdr_bytes = (const uint8_t *)header;
    uint32_t hdr_words = (uint32_t)(sizeof(NorBiosHeader) >> 1);
    uint32_t data_words = bios_len >> 1;
    uint32_t total_words = hdr_words + data_words;
    uint32_t i;
    FlashKind kind;
    NorResult result = NOR_OK;

    REG_IME = 0;
    /* Conservative waitstates while programming NOR Flash (prefetch disabled) */
    REG_WAITCNT = 0x0003U;

    kind = iwram_detect_flash();
    if (kind == FLASH_NONE) {
        result = NOR_ERR_NOT_FOUND;
        goto cleanup;
    }

    /* Step 1: Erase target sector at 0x08020000 */
    if (kind == FLASH_INTEL) {
        /* Unlock block (some Intel/Sharp chips lock blocks on reset) */
        sector[0] = 0x0060U;
        sector[0] = 0x00D0U;
        iwram_delay(64);
        /* Clear status & block erase */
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
        uint32_t cmd1 = (kind == FLASH_AMD_555) ? 0x0555U : 0x5555U;
        uint32_t cmd2 = (kind == FLASH_AMD_555) ? 0x02AAU : 0x2AAAU;
        base[cmd1] = 0x00AAU;
        base[cmd2] = 0x0055U;
        base[cmd1] = 0x0080U;
        base[cmd1] = 0x00AAU;
        base[cmd2] = 0x0055U;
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

        if (kind == FLASH_INTEL) {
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
            uint32_t cmd1 = (kind == FLASH_AMD_555) ? 0x0555U : 0x5555U;
            uint32_t cmd2 = (kind == FLASH_AMD_555) ? 0x02AAU : 0x2AAAU;
            base[cmd1] = 0x00AAU;
            base[cmd2] = 0x0055U;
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
    if (kind == FLASH_INTEL) {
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
    if (kind == FLASH_INTEL) {
        base[0] = 0x00FFU;
    } else {
        base[0] = 0x00FFU;
        base[0] = 0x00F0U;
    }
    iwram_delay(32);
    REG_WAITCNT = saved_waitcnt;
    REG_IME = saved_ime;
    return result;
}
