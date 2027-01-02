#include "slot2_nor.h"

#include <nds.h>
#include <stdio.h>
#include <string.h>

#if defined(__has_include)
#  if __has_include(<calico/nds/gbacart.h>)
#    include <calico/nds/gbacart.h>
#    define USE_CALICO_GBACART 1
#  endif
#endif

#define GBA_ROM_U16   ((volatile uint16_t *)0x08000000U)
#define GBA_ROM_U8    ((volatile uint8_t *)0x08000000U)
#define GBA_SRAM_U8   ((volatile uint8_t *)0x0A000000U)

#define NOR_POLL_TIMEOUT 0x01000000U
#define SRAM_SIZE_BYTES  65536U

/* Chunk buffer for SD <-> Slot-2 streaming (32 KB fits comfortably in NDS 4 MB main RAM) */
static uint8_t s_io_buf[32768];
static bool s_gbacart_opened = false;
static uint16_t s_active_timing = 0x0000U;

static inline void bus_delay(int cycles) {
    for (volatile int i = 0; i < cycles; i++) {
        __asm__ volatile("" ::: "memory");
    }
}

/*
 * Swap bits D0 and D1 on command halfwords for D0/D1-swapped bootleg PCBs
 * (e.g., 0x00AA -> 0x00A9, 0x0055 -> 0x0056, 0x00A0 -> 0x00A0, 0x0080 -> 0x0080).
 */
static inline uint16_t amd_cmd_word(Slot2FlashKind kind, uint16_t cmd) {
    if (kind != S2_FLASH_AMD_555_SWAP) return cmd;
    uint16_t b0 = (cmd & 0x0001U) << 1;
    uint16_t b1 = (cmd & 0x0002U) >> 1;
    return (uint16_t)((cmd & ~0x0003U) | b0 | b1);
}

/*
 * Re-assert ARM9 Slot-2 ownership and waitstates.
 * Must be called after SD card fread()/fwrite() because some R4 DLDI drivers
 * overwrite REG_EXMEMCNT during Slot-1 transfers.
 */
static inline void slot2_apply_timing(uint16_t timing) {
    s_active_timing = (uint16_t)(timing & 0x001FU);
    /*
     * REG_EXMEMCNT (0x04000204):
     *   bits 0..4 = SRAM/ROM waitstates (0x0000 = Burn2Slot 10/6 cycles; 0x000F = slow 18/6 cycles)
     *   bit  7    = 0 (ARM9 owns GBA Slot-2; 1 = ARM7!)
     */
    REG_EXMEMCNT = (uint16_t)((REG_EXMEMCNT & ~0x009FU) | s_active_timing);
    bus_delay(32);
}

static inline void slot2_reassert_bus(const Slot2CartInfo *info) {
    uint16_t t = info ? info->exmem_timing : s_active_timing;
    slot2_apply_timing(t);
}

static inline void slot2_flush_probe_cache(void) {
    DC_FlushAll();
    DC_InvalidateRange((void *)0x08000000U, 0x4000U);
}

void slot2_init_bus(void) {
#ifdef USE_CALICO_GBACART
    if (!s_gbacart_opened) {
        s_gbacart_opened = gbacartOpen();
    }
#else
    sysSetCartOwner(BUS_OWNER_ARM9);
    s_gbacart_opened = true;
#endif
    /* Start with Burn2Slot-exact timing (0x0000 = 10/6 cycles, ARM9 owns Slot-2) */
    slot2_apply_timing(s_active_timing);
    bus_delay(64);
}

static inline void amd_cmd_offsets(Slot2FlashKind kind, uint32_t *c1, uint32_t *c2) {
    if (kind == S2_FLASH_AMD_AAA) {
        *c1 = 0x0AAAU;
        *c2 = 0x0555U;
    } else if (kind == S2_FLASH_AMD_AAA_554) {
        *c1 = 0x0AAAU;
        *c2 = 0x0554U;
    } else if (kind == S2_FLASH_AMD_5555) {
        *c1 = 0x5555U;
        *c2 = 0x2AAAU;
    } else {
        *c1 = 0x0555U;
        *c2 = 0x02AAU;
    }
}

static inline bool is_amd_family(Slot2FlashKind kind) {
    return (kind == S2_FLASH_AMD_555 ||
            kind == S2_FLASH_AMD_AAA ||
            kind == S2_FLASH_AMD_AAA_554 ||
            kind == S2_FLASH_AMD_5555 ||
            kind == S2_FLASH_AMD_555_SWAP);
}

/*
 * Clean AMD/Spansion-only Read Array reset (NO Intel 0x50/0xFF writes that
 * could confuse Spansion S29GL / Micron M29EW state machines before Autoselect).
 */
static void nor_reset_amd(void) {
    volatile uint16_t *base = GBA_ROM_U16;
    base[0] = 0x00F0U;
    bus_delay(32);
    base[0x0555U] = 0x00AAU;
    base[0x02AAU] = 0x0055U;
    base[0x0555U] = 0x00F0U;
    bus_delay(48);
    base[0] = 0x00F0U;
    bus_delay(32);
    slot2_flush_probe_cache();
}

static void nor_reset_intel(void) {
    volatile uint16_t *base = GBA_ROM_U16;
    base[0] = 0x0050U;
    base[0] = 0x00FFU;
    bus_delay(48);
    slot2_flush_probe_cache();
}

static void nor_reset_read(Slot2FlashKind kind) {
    volatile uint16_t *base = GBA_ROM_U16;
    if (kind == S2_FLASH_INTEL) {
        base[0] = 0x0050U;
        base[0] = 0x00FFU;
    } else {
        base[0] = 0x00F0U;
    }
    bus_delay(48);
}

static bool amd_wait_toggle(volatile uint16_t *addr, uint16_t expected) {
    bus_delay(24); /* Allow tBUSY entry before first DQ6 poll */
    for (uint32_t t = 0; t < NOR_POLL_TIMEOUT; t++) {
        uint16_t a = *addr;
        uint16_t b = *addr;
        if (((a ^ b) & 0x0040U) == 0U && b == expected) {
            return true;
        }
        if ((b & 0x0020U) != 0U) {
            a = *addr;
            b = *addr;
            if (((a ^ b) & 0x0040U) == 0U && b == expected) {
                return true;
            }
            return false;
        }
    }
    return false;
}

static bool intel_wait_ready(volatile uint16_t *addr) {
    bus_delay(24);
    for (uint32_t t = 0; t < NOR_POLL_TIMEOUT; t++) {
        uint16_t st = *addr;
        if ((st & 0x0080U) != 0U) {
            if ((st & 0x003AU) != 0U) {
                return false;
            }
            return true;
        }
    }
    return false;
}

static void identify_chip_label(Slot2CartInfo *info) {
    uint16_t m = info->manf_id;
    uint16_t d = info->dev_id;
    uint16_t e1 = info->ext_id1;

    if (is_amd_family(info->kind) && info->kind != S2_FLASH_AMD_5555) {
        const char *tag =
            (info->kind == S2_FLASH_AMD_AAA)      ? " AAA" :
            (info->kind == S2_FLASH_AMD_AAA_554)  ? " A54" :
            (info->kind == S2_FLASH_AMD_555_SWAP) ? " SWP" : "";
        if ((m == 0x0089U || m == 0x0020U) && (d == 0x227EU || d == 0x227DU)) {
            if (e1 == 0x2221U || info->total_size == 16U * 1024U * 1024U) {
                snprintf(info->chip_name, sizeof(info->chip_name), "JS28F128M29EWL%s", tag);
            } else {
                snprintf(info->chip_name, sizeof(info->chip_name), "Micron M29EW%s", tag);
            }
        } else if (d == 0x227EU || d == 0x227DU) {
            snprintf(info->chip_name, sizeof(info->chip_name), "Spansion S29GL 227E%s", tag);
        } else if (m == 0x00C2U) {
            snprintf(info->chip_name, sizeof(info->chip_name), "Macronix MX29GL%s", tag);
        } else if (m == 0x0004U || m == 0x0020U) {
            snprintf(info->chip_name, sizeof(info->chip_name), "Fujitsu/ST M29W%s", tag);
        } else {
            snprintf(info->chip_name, sizeof(info->chip_name),
                     info->kind == S2_FLASH_AMD_555 ? "NOR Flash AMD 0x555" : "NOR AMD Shifted");
        }
    } else if (info->kind == S2_FLASH_INTEL) {
        if (m == 0x0089U) {
            snprintf(info->chip_name, sizeof(info->chip_name), "Intel/Micron 28F Strata");
        } else if (m == 0x00B0U) {
            snprintf(info->chip_name, sizeof(info->chip_name), "Sharp LH28F Series");
        } else {
            snprintf(info->chip_name, sizeof(info->chip_name), "NOR Flash Intel 28F");
        }
    } else if (info->kind == S2_FLASH_AMD_5555) {
        snprintf(info->chip_name, sizeof(info->chip_name), "SST / Legacy AMD 5555");
    } else {
        snprintf(info->chip_name, sizeof(info->chip_name), "ROM solo lectura / N/A");
    }
}

static void parse_gba_header(Slot2CartInfo *info) {
    volatile uint8_t *rom = GBA_ROM_U8;
    uint8_t fixed_96 = rom[0xB2];
    uint8_t chk = 0;
    for (int i = 0xA0; i <= 0xBC; i++) {
        chk = (uint8_t)(chk - rom[i]);
    }
    chk = (uint8_t)(chk - 0x19U);

    info->rom_header_valid = (fixed_96 == 0x96U && chk == rom[0xBD]);

    /* Extract printable title (0xA0..0xAB) */
    int len = 0;
    for (int i = 0; i < 12; i++) {
        uint8_t c = rom[0xA0 + i];
        if (c >= 0x20 && c <= 0x7E) {
            info->rom_title[len++] = (char)c;
        } else if (c == 0) {
            break;
        }
    }
    info->rom_title[len] = '\0';
    if (len == 0) {
        snprintf(info->rom_title, sizeof(info->rom_title), "(Vacio / FF)");
    }

    /* Extract game code (0xAC..0xAF) */
    bool code_ok = true;
    for (int i = 0; i < 4; i++) {
        uint8_t c = rom[0xAC + i];
        if (c >= 0x20 && c <= 0x7E) {
            info->rom_code[i] = (char)c;
        } else {
            info->rom_code[i] = '?';
            code_ok = false;
        }
    }
    info->rom_code[4] = '\0';
    if (!code_ok) {
        snprintf(info->rom_code, sizeof(info->rom_code), "----");
    }
}

static bool probe_amd_pair(
    Slot2CartInfo *info,
    Slot2FlashKind kind,
    uint32_t c1,
    uint32_t c2,
    uint16_t orig0,
    uint16_t orig1,
    uint16_t orig2,
    uint16_t *diag_id0,
    uint16_t *diag_id1
) {
    volatile uint16_t *base = GBA_ROM_U16;
    uint16_t w_aa = amd_cmd_word(kind, 0x00AAU);
    uint16_t w_55 = amd_cmd_word(kind, 0x0055U);
    uint16_t w_90 = amd_cmd_word(kind, 0x0090U);
    uint16_t w_f0 = amd_cmd_word(kind, 0x00F0U);

    base[0] = w_f0;
    bus_delay(32);

    base[c1] = w_aa;
    base[c2] = w_55;
    base[c1] = w_90;
    bus_delay(64);
    slot2_flush_probe_cache();

    uint16_t id0 = base[0];
    uint16_t id1 = base[1];
    uint16_t id2 = base[2];
    uint16_t ext1 = base[0x0EU];
    uint16_t ext2 = base[0x0FU];
    uint16_t ext1_s = base[0x1CU];
    uint16_t ext2_s = base[0x1EU];

    base[0] = w_f0;
    bus_delay(48);
    slot2_flush_probe_cache();

    bool shifted_227e = ((id2 == 0x227EU || id2 == 0x227DU) && id1 != 0x227EU && id1 != 0x227DU);
    uint16_t dev = shifted_227e ? id2 : id1;

    if (diag_id0) *diag_id0 = id0;
    if (diag_id1) *diag_id1 = dev;

    /* Instant match for Spansion / Micron / Macronix 0x227E (Burn2Slot signature!) */
    bool is_227e = (dev == 0x227EU || dev == 0x227DU);
    bool changed = (id0 != orig0 || id1 != orig1 || (shifted_227e && id2 != orig2));
    bool non_trivial = !(id0 == 0xFFFFU && dev == 0xFFFFU) && !(id0 == 0x0000U && dev == 0x0000U);

    if (is_227e || (changed && non_trivial && id0 != 0xFFFFU)) {
        info->cart_present = true;
        info->writable = true;
        info->kind = kind;
        info->manf_id = id0;
        info->dev_id = dev;
        info->ext_id1 = shifted_227e ? ext1_s : ext1;
        info->ext_id2 = shifted_227e ? ext2_s : ext2;

        /* Infer default size from extended ID for 0x227E chips in case CFI isn't read */
        if (is_227e) {
            if (info->ext_id1 == 0x2222U || info->ext_id1 == 0x2223U) {
                info->total_size = 32U * 1024U * 1024U;
            } else if (info->ext_id1 == 0x2210U || info->ext_id1 == 0x220CU) {
                info->total_size = 8U * 1024U * 1024U;
            } else {
                info->total_size = 16U * 1024U * 1024U;
            }
        }
        return true;
    }
    return false;
}

static bool probe_cfi_at(Slot2CartInfo *info, uint32_t cmd_off, uint16_t *primary_algo_out) {
    volatile uint16_t *base = GBA_ROM_U16;
    base[0] = 0x00F0U;
    bus_delay(32);
    base[cmd_off] = 0x0098U;
    bus_delay(64);
    slot2_flush_probe_cache();

    uint32_t stride = 0U;
    if ((base[0x10U] & 0xFFU) == 'Q' && (base[0x11U] & 0xFFU) == 'R' && (base[0x12U] & 0xFFU) == 'Y') {
        stride = 1U;
    } else if ((base[0x20U] & 0xFFU) == 'Q' && (base[0x22U] & 0xFFU) == 'R' && (base[0x24U] & 0xFFU) == 'Y') {
        stride = 2U;
    }

    if (stride == 0U) {
        base[0] = 0x00F0U;
        base[0] = 0x00FFU;
        bus_delay(32);
        slot2_flush_probe_cache();
        return false;
    }

    info->cfi_valid = true;
    uint16_t algo = (uint16_t)((base[0x13U * stride] & 0xFFU) | ((base[0x14U * stride] & 0xFFU) << 8));
    if (primary_algo_out) *primary_algo_out = algo;

    uint32_t size_pow = base[0x27U * stride] & 0xFFU;
    if (size_pow >= 18U && size_pow <= 25U) {
        info->total_size = 1U << size_pow;
    }
    uint32_t blk_units = (uint32_t)(base[0x2FU * stride] & 0xFFU) |
                         ((uint32_t)(base[0x30U * stride] & 0xFFU) << 8);
    if (blk_units >= 16U && blk_units <= 2048U) {
        info->sector_size = blk_units * 256U;
    }
    /* Max multi-byte write buffer size = 2^N bytes (e.g. N=6 -> 64 bytes = 32 words on M29EW/S29GL) */
    uint32_t buf_pow = base[0x2AU * stride] & 0xFFU;
    if (buf_pow >= 4U && buf_pow <= 10U) {
        uint32_t buf_bytes = 1U << buf_pow;
        uint32_t buf_words = buf_bytes >> 1;
        if (buf_words > 32U) buf_words = 32U;
        info->write_buf_words = buf_words;
    }

    base[0] = 0x00F0U;
    base[0] = 0x00FFU;
    bus_delay(32);
    slot2_flush_probe_cache();
    return true;
}

static void probe_pass_with_timing(Slot2CartInfo *info, uint16_t timing, bool save_diag) {
    slot2_apply_timing(timing);
    info->exmem_val = REG_EXMEMCNT;
    info->exmem_timing = timing;

    volatile uint16_t *base = GBA_ROM_U16;
    nor_reset_amd();

    uint16_t orig0 = base[0];
    uint16_t orig1 = base[1];
    uint16_t orig2 = base[2];
    uint16_t orig3 = base[3];
    info->raw_word0 = orig0;
    info->raw_word1 = orig1;

    bool all_zero = (orig0 == 0x0000U && orig1 == 0x0000U && orig2 == 0x0000U && orig3 == 0x0000U);
    bool open_bus = (orig0 == 0x0000U && orig1 == 0x0001U && orig2 == 0x0002U && orig3 == 0x0003U);
    info->cart_present = !(all_zero || open_bus);

    /* 1. Standard AMD / Spansion S29GL / Micron M29EW (0x0555 / 0x02AA) - exact Burn2Slot sequence */
    probe_amd_pair(
        info, S2_FLASH_AMD_555, 0x0555U, 0x02AAU, orig0, orig1, orig2,
        save_diag ? &info->probe_555_id0 : NULL,
        save_diag ? &info->probe_555_id1 : NULL
    );

    /* 2. Shifted AMD / M29EW / AGB-E05-01 (0x0AAA / 0x0555 word = 0x1554 / 0x0AAA byte) */
    if (!info->writable) {
        probe_amd_pair(
            info, S2_FLASH_AMD_AAA, 0x0AAAU, 0x0555U, orig0, orig1, orig2,
            save_diag ? &info->probe_aaa_id0 : NULL,
            save_diag ? &info->probe_aaa_id1 : NULL
        );
    }

    /* 3. Shifted-A0 AMD / Spansion (0x0AAA / 0x0554 word = 0x1554 / 0x0AA8 byte) */
    if (!info->writable) {
        probe_amd_pair(info, S2_FLASH_AMD_AAA_554, 0x0AAAU, 0x0554U, orig0, orig1, orig2, NULL, NULL);
    }

    /* 4. D0/D1-swapped AMD / Spansion (0x0555 / 0x02AA with 0xA9 / 0x56 / 0x90) */
    if (!info->writable) {
        probe_amd_pair(info, S2_FLASH_AMD_555_SWAP, 0x0555U, 0x02AAU, orig0, orig1, orig2, NULL, NULL);
    }

    /* 5. SST / Legacy AMD (0x5555 / 0x2AAA) */
    if (!info->writable) {
        probe_amd_pair(info, S2_FLASH_AMD_5555, 0x5555U, 0x2AAAU, orig0, orig1, orig2, NULL, NULL);
    }

    /* 6. Intel / Sharp 28F (0x90 @ 0x0000) - only send Intel 0x50/0xFF here */
    if (!info->writable) {
        nor_reset_intel();
        base[0] = 0x0090U;
        bus_delay(64);
        slot2_flush_probe_cache();
        uint16_t id0 = base[0];
        uint16_t id1 = base[1];
        uint16_t id2 = base[2];
        nor_reset_intel();
        uint16_t dev = (id1 == orig1 && id2 != orig2) ? id2 : id1;
        if ((id0 != orig0 || dev != orig1) && id0 != 0xFFFFU && id0 != 0x0000U &&
            (id0 == 0x0089U || id0 == 0x00B0U || id0 == 0x0020U || id0 == 0x0001U)) {
            info->cart_present = true;
            info->writable = true;
            info->kind = S2_FLASH_INTEL;
            info->manf_id = id0;
            info->dev_id = dev;
        }
    }

    /* 7. Query CFI (0x98 @ 0x0055, 0x00AA, 0x0555) for capacity & universal fallback detection */
    uint16_t cfi_algo = 0;
    bool cfi_ok = false;
    if (info->kind == S2_FLASH_AMD_AAA || info->kind == S2_FLASH_AMD_AAA_554) {
        cfi_ok = probe_cfi_at(info, 0x00AAU, &cfi_algo);
        if (!cfi_ok) cfi_ok = probe_cfi_at(info, 0x0055U, &cfi_algo);
    } else {
        cfi_ok = probe_cfi_at(info, 0x0055U, &cfi_algo);
        if (!cfi_ok) cfi_ok = probe_cfi_at(info, 0x00AAU, &cfi_algo);
        if (!cfi_ok) cfi_ok = probe_cfi_at(info, 0x0555U, &cfi_algo);
    }

    if (!info->writable && cfi_ok) {
        info->cart_present = true;
        info->writable = true;
        if (cfi_algo == 0x0001U || cfi_algo == 0x0003U) {
            info->kind = S2_FLASH_INTEL;
        } else {
            info->kind = S2_FLASH_AMD_555;
        }
    }
}

void slot2_probe_cart(Slot2CartInfo *info) {
    memset(info, 0, sizeof(*info));
    slot2_init_bus();

    info->bus_open_ok = s_gbacart_opened;
    info->total_size = 16U * 1024U * 1024U;
    info->sector_size = 128U * 1024U;
    info->write_buf_words = 1U;

    /*
     * Dual-waitstate probing:
     *   Pass 0: 0x0000U (Burn2Slot default 10/6 cycles)
     *   Pass 1: 0x000FU (slow 18/6 cycles) if Pass 0 did not unlock a writable NOR chip
     */
    probe_pass_with_timing(info, 0x0000U, true);
    if (!info->writable) {
        probe_pass_with_timing(info, 0x000FU, false);
    }

    nor_reset_read(info->kind);
    slot2_flush_probe_cache();
    identify_chip_label(info);
    parse_gba_header(info);
}

void slot2_force_spansion_227e(Slot2CartInfo *info) {
    if (!info) return;
    slot2_init_bus();
    slot2_apply_timing(0x0000U);
    info->cart_present = true;
    info->writable = true;
    info->exmem_timing = 0x0000U;
    info->exmem_val = REG_EXMEMCNT;
    info->kind = S2_FLASH_AMD_555;
    info->manf_id = 0x0001U;
    info->dev_id = 0x227EU;
    info->total_size = 16U * 1024U * 1024U;
    info->sector_size = 128U * 1024U;
    info->write_buf_words = 1U; /* Single-word mode is universally safe for manual override */
    snprintf(info->chip_name, sizeof(info->chip_name), "Spansion 227E (Manual)");
}

bool slot2_erase_sector(const Slot2CartInfo *info, uint32_t byte_off) {
    if (!info->writable || byte_off >= info->total_size) return false;
    slot2_reassert_bus(info);
    volatile uint16_t *base = GBA_ROM_U16;
    volatile uint16_t *sec = base + (byte_off >> 1);
    bool ok = false;

    if (info->kind == S2_FLASH_INTEL) {
        sec[0] = 0x0060U;
        sec[0] = 0x00D0U;
        sec[0] = 0x0070U;
        intel_wait_ready(sec);
        sec[0] = 0x0050U;
        sec[0] = 0x0020U;
        sec[0] = 0x00D0U;
        ok = intel_wait_ready(sec);
        sec[0] = 0x0050U;
        sec[0] = 0x00FFU;
        bus_delay(32);
    } else {
        uint32_t c1, c2;
        amd_cmd_offsets(info->kind, &c1, &c2);
        uint16_t w_aa = amd_cmd_word(info->kind, 0x00AAU);
        uint16_t w_55 = amd_cmd_word(info->kind, 0x0055U);
        uint16_t w_80 = amd_cmd_word(info->kind, 0x0080U);
        uint16_t w_30 = amd_cmd_word(info->kind, 0x0030U);
        uint16_t w_f0 = amd_cmd_word(info->kind, 0x00F0U);

        base[c1] = w_aa;
        base[c2] = w_55;
        base[c1] = w_80;
        base[c1] = w_aa;
        base[c2] = w_55;
        sec[0] = w_30;
        ok = amd_wait_toggle(sec, 0xFFFFU);
        base[0] = w_f0;
        bus_delay(32);
    }

    DC_InvalidateRange((void *)(uintptr_t)sec, 64U);
    if (ok && sec[0] != 0xFFFFU) {
        return false;
    }
    return ok;
}

static bool nor_program_word(const Slot2CartInfo *info, uint32_t byte_off, uint16_t val) {
    if (val == 0xFFFFU) return true;
    volatile uint16_t *base = GBA_ROM_U16;
    volatile uint16_t *dst = base + (byte_off >> 1);

    if (info->kind == S2_FLASH_INTEL) {
        dst[0] = 0x0050U;
        dst[0] = 0x0040U;
        dst[0] = val;
        bool ok = intel_wait_ready(dst);
        if (!ok) {
            dst[0] = 0x0050U;
            dst[0] = 0x00FFU;
        }
        return ok;
    } else {
        uint32_t c1, c2;
        amd_cmd_offsets(info->kind, &c1, &c2);
        uint16_t w_aa = amd_cmd_word(info->kind, 0x00AAU);
        uint16_t w_55 = amd_cmd_word(info->kind, 0x0055U);
        uint16_t w_a0 = amd_cmd_word(info->kind, 0x00A0U);
        uint16_t w_f0 = amd_cmd_word(info->kind, 0x00F0U);

        base[c1] = w_aa;
        base[c2] = w_55;
        base[c1] = w_a0;
        dst[0] = val;
        bool ok = amd_wait_toggle(dst, val);
        if (!ok) {
            base[0] = w_f0;
        }
        return ok;
    }
}

/* Fast AMD/Spansion/M29EW Write-to-Buffer (up to 32 words = 64 bytes per cycle) */
static bool amd_program_buffer(
    const Slot2CartInfo *info,
    uint32_t byte_off,
    const uint16_t *words,
    uint32_t count
) {
    if (count == 0) return true;
    bool all_ff = true;
    for (uint32_t i = 0; i < count; i++) {
        if (words[i] != 0xFFFFU) {
            all_ff = false;
            break;
        }
    }
    if (all_ff) return true;

    volatile uint16_t *base = GBA_ROM_U16;
    volatile uint16_t *dst = base + (byte_off >> 1);
    uint32_t c1, c2;
    amd_cmd_offsets(info->kind, &c1, &c2);

    base[c1] = 0x00AAU;
    base[c2] = 0x0055U;
    dst[0] = 0x0025U;               /* Write to Buffer */
    dst[0] = (uint16_t)(count - 1U); /* Word count - 1 */
    for (uint32_t i = 0; i < count; i++) {
        dst[i] = words[i];
    }
    dst[0] = 0x0029U;               /* Program Buffer to Flash Confirm */

    bool ok = amd_wait_toggle(&dst[count - 1U], words[count - 1U]);
    if (!ok) {
        /* Write-to-buffer abort reset sequence */
        base[c1] = 0x00AAU;
        base[c2] = 0x0055U;
        base[c1] = 0x00F0U;
        base[0] = 0x00F0U;
        bus_delay(32);
    }
    return ok;
}

bool slot2_erase_rom_sectors(
    const Slot2CartInfo *info,
    uint32_t erase_bytes,
    Slot2ProgressFn progress_cb,
    char *err_out,
    int err_out_len
) {
    if (!info || !info->writable) {
        snprintf(err_out, err_out_len, "Cartucho Slot-2 no escribible.");
        return false;
    }
    if (erase_bytes == 0U || erase_bytes > info->total_size) {
        erase_bytes = info->total_size;
    }

    slot2_init_bus();
    slot2_reassert_bus(info);
    uint32_t sec_size = info->sector_size > 0 ? info->sector_size : (128U * 1024U);
    uint32_t num_sectors = (erase_bytes + sec_size - 1U) / sec_size;
    if (num_sectors == 0U) num_sectors = 1U;

    for (uint32_t s = 0; s < num_sectors; s++) {
        uint32_t off = s * sec_size;
        if (progress_cb && ((s & 1U) == 0U || s + 1U == num_sectors)) {
            int pct = (int)(((s + 1U) * 100U) / num_sectors);
            progress_cb(pct, "BORRANDO SECTORES ROM NOR...", off + sec_size, num_sectors * sec_size);
        }
        if (!slot2_erase_sector(info, off)) {
            nor_reset_read(info->kind);
            snprintf(err_out, err_out_len, "Error borrando sector 0x%06lX.", (unsigned long)off);
            return false;
        }
    }

    nor_reset_read(info->kind);
    if (progress_cb) {
        progress_cb(100, "SECTORES ROM BORRADOS OK!", num_sectors * sec_size, num_sectors * sec_size);
    }
    return true;
}

bool slot2_flash_gba_file_ex(
    const Slot2CartInfo *info,
    const char *file_path,
    uint32_t file_size,
    bool skip_erase_step,
    Slot2ProgressFn progress_cb,
    char *err_out,
    int err_out_len
) {
    if (!info->writable) {
        snprintf(err_out, err_out_len, "Cartucho Slot-2 no escribible.");
        return false;
    }
    if (file_size == 0 || file_size > info->total_size) {
        snprintf(err_out, err_out_len, "ROM excede capacidad del chip (%lu MB).",
                 (unsigned long)(info->total_size >> 20));
        return false;
    }

    FILE *fp = fopen(file_path, "rb");
    if (!fp) {
        snprintf(err_out, err_out_len, "No se pudo abrir archivo en SD.");
        return false;
    }

    slot2_init_bus();
    slot2_reassert_bus(info);
    uint32_t sec_size = info->sector_size > 0 ? info->sector_size : (128U * 1024U);
    uint32_t num_sectors = (file_size + sec_size - 1U) / sec_size;
    bool use_amd_buf = (is_amd_family(info->kind) &&
                        info->kind != S2_FLASH_AMD_5555 &&
                        info->kind != S2_FLASH_AMD_555_SWAP &&
                        info->write_buf_words >= 16U);
    uint32_t buf_words = use_amd_buf ? info->write_buf_words : 1U;

    /* Step 1: Erase required NOR sectors (0% -> 15%) unless caller already ran explicit pre-erase */
    if (!skip_erase_step) {
        for (uint32_t s = 0; s < num_sectors; s++) {
            uint32_t off = s * sec_size;
            if (progress_cb && ((s & 1U) == 0U || s + 1U == num_sectors)) {
                int pct = (int)((s * 15U) / num_sectors);
                progress_cb(pct, "BORRANDO SECTORES NOR...", off, file_size);
            }
            if (!slot2_erase_sector(info, off)) {
                fclose(fp);
                nor_reset_read(info->kind);
                snprintf(err_out, err_out_len, "Error borrando sector 0x%06lX.", (unsigned long)off);
                return false;
            }
        }
    }

    /* Step 2: Program ROM in 32 KB chunks (15% -> 85%) */
    uint32_t written = 0;
    while (written < file_size) {
        uint32_t remain = file_size - written;
        uint32_t chunk = remain > sizeof(s_io_buf) ? sizeof(s_io_buf) : remain;
        if (fread(s_io_buf, 1, chunk, fp) != chunk) {
            fclose(fp);
            nor_reset_read(info->kind);
            snprintf(err_out, err_out_len, "Error leyendo SD en 0x%06lX.", (unsigned long)written);
            return false;
        }
        /* Re-assert Slot-2 ownership & waitstates after DLDI SD read */
        slot2_reassert_bus(info);

        if ((chunk & 1U) != 0U) {
            s_io_buf[chunk++] = 0xFFU;
        }

        uint32_t words_in_chunk = chunk >> 1;
        const uint16_t *wptr = (const uint16_t *)s_io_buf;
        uint32_t wi = 0;

        while (wi < words_in_chunk) {
            uint32_t cur_byte_off = written + (wi << 1);
            if (use_amd_buf) {
                uint32_t page_mask = (buf_words << 1) - 1U;
                uint32_t words_to_page_end = ((buf_words << 1) - (cur_byte_off & page_mask)) >> 1;
                uint32_t cnt = words_in_chunk - wi;
                if (cnt > words_to_page_end) cnt = words_to_page_end;
                if (cnt > buf_words) cnt = buf_words;

                if (!amd_program_buffer(info, cur_byte_off, &wptr[wi], cnt)) {
                    use_amd_buf = false;
                    for (uint32_t k = 0; k < cnt; k++) {
                        if (!nor_program_word(info, cur_byte_off + (k << 1), wptr[wi + k])) {
                            fclose(fp);
                            nor_reset_read(info->kind);
                            snprintf(err_out, err_out_len, "Error grabando 0x%06lX.",
                                     (unsigned long)(cur_byte_off + (k << 1)));
                            return false;
                        }
                    }
                }
                wi += cnt;
            } else {
                if (!nor_program_word(info, cur_byte_off, wptr[wi])) {
                    fclose(fp);
                    nor_reset_read(info->kind);
                    snprintf(err_out, err_out_len, "Error grabando 0x%06lX.",
                             (unsigned long)cur_byte_off);
                    return false;
                }
                wi++;
            }
        }

        written += chunk;
        if (progress_cb && ((written & 0x1FFFFU) == 0U || written >= file_size)) {
            int pct = 15 + (int)(((uint64_t)written * 70U) / file_size);
            if (pct > 85) pct = 85;
            progress_cb(pct, "GRABANDO ROM EN SLOT-2...", written, file_size);
        }
    }

    nor_reset_read(info->kind);

    /* Step 3: Full read-back verification (85% -> 100%) */
    fseek(fp, 0, SEEK_SET);
    uint32_t verified = 0;
    volatile uint16_t *rom16 = GBA_ROM_U16;
    while (verified < file_size) {
        uint32_t remain = file_size - verified;
        uint32_t chunk = remain > sizeof(s_io_buf) ? sizeof(s_io_buf) : remain;
        if (fread(s_io_buf, 1, chunk, fp) != chunk) {
            fclose(fp);
            snprintf(err_out, err_out_len, "Error leyendo SD al verificar.");
            return false;
        }
        slot2_reassert_bus(info);
        DC_InvalidateRange((void *)(uintptr_t)(rom16 + (verified >> 1)), chunk);
        uint32_t words = chunk >> 1;
        const uint16_t *exp = (const uint16_t *)s_io_buf;
        for (uint32_t i = 0; i < words; i++) {
            uint16_t got = rom16[(verified >> 1) + i];
            if (got != exp[i]) {
                fclose(fp);
                snprintf(err_out, err_out_len, "Fallo verificacion @ 0x%06lX.",
                         (unsigned long)(verified + (i << 1)));
                return false;
            }
        }
        verified += chunk;
        if (progress_cb && ((verified & 0x3FFFFU) == 0U || verified >= file_size)) {
            int pct = 85 + (int)(((uint64_t)verified * 15U) / file_size);
            if (pct > 100) pct = 100;
            progress_cb(pct, "VERIFICANDO BYTE A BYTE...", verified, file_size);
        }
    }

    fclose(fp);
    if (progress_cb) {
        progress_cb(100, "GRABACION Y VERIFICACION OK!", file_size, file_size);
    }
    return true;
}

bool slot2_flash_gba_file(
    const Slot2CartInfo *info,
    const char *file_path,
    uint32_t file_size,
    Slot2ProgressFn progress_cb,
    char *err_out,
    int err_out_len
) {
    return slot2_flash_gba_file_ex(info, file_path, file_size, false, progress_cb, err_out, err_out_len);
}

uint32_t slot2_smart_backup_size(const Slot2CartInfo *info, uint32_t incoming_rom_size) {
    uint32_t chip_sz = (info && info->total_size > 0U) ? info->total_size : (16U * 1024U * 1024U);
    if (chip_sz <= 16U * 1024U * 1024U) {
        return chip_sz;
    }
    /* If the incoming ROM is > 16 MB, back up the full 32 MB chip */
    if (incoming_rom_size > 16U * 1024U * 1024U) {
        return chip_sz;
    }

    /* Probe upper 16 MB (0x01000000..0x01FFFFFF): if empty (0xFFFF) or mirror of lower 16 MB, 16 MB backup is complete */
    slot2_init_bus();
    slot2_reassert_bus(info);
    volatile uint16_t *rom16 = GBA_ROM_U16;

    bool upper_all_ff = true;
    bool upper_is_mirror = true;
    for (uint32_t p = 0; p < 16U; p++) {
        uint32_t off_words = (0x01000000U + p * 0x00100000U) >> 1;
        uint32_t low_words = (p * 0x00100000U) >> 1;
        for (uint32_t k = 0; k < 16U; k++) {
            uint16_t hi = rom16[off_words + k];
            uint16_t lo = rom16[low_words + k];
            if (hi != 0xFFFFU) upper_all_ff = false;
            if (hi != lo) upper_is_mirror = false;
        }
    }

    if (upper_all_ff || upper_is_mirror) {
        return 16U * 1024U * 1024U;
    }
    return chip_sz;
}

bool slot2_dump_rom_to_file_ex(
    const char *out_path,
    uint32_t dump_size,
    Slot2ProgressFn progress_cb,
    Slot2CancelFn cancel_cb,
    bool *cancelled_out,
    char *err_out,
    int err_out_len
) {
    if (cancelled_out) *cancelled_out = false;
    slot2_init_bus();
    FILE *fp = fopen(out_path, "wb");
    if (!fp) {
        snprintf(err_out, err_out_len, "No se pudo crear archivo en SD.");
        return false;
    }
    /* Direct aligned 32 KB DLDI transfers prevent double-buffering stalls on R4 microSD */
    setvbuf(fp, NULL, _IONBF, 0);

    volatile uint16_t *rom16 = GBA_ROM_U16;
    uint32_t done = 0;
    if (progress_cb) {
        progress_cb(0, "VOLCANDO ROM A MICROSD...", 0, dump_size);
    }

    while (done < dump_size) {
        if (cancel_cb && cancel_cb()) {
            fclose(fp);
            remove(out_path);
            if (cancelled_out) *cancelled_out = true;
            snprintf(err_out, err_out_len, "Cancelado por el usuario (B).");
            return false;
        }

        slot2_reassert_bus(NULL);
        uint32_t remain = dump_size - done;
        uint32_t chunk = remain > sizeof(s_io_buf) ? sizeof(s_io_buf) : remain;
        uint16_t *dst = (uint16_t *)s_io_buf;
        uint32_t words = chunk >> 1;
        for (uint32_t i = 0; i < words; i++) {
            dst[i] = rom16[(done >> 1) + i];
        }
        if (fwrite(s_io_buf, 1, chunk, fp) != chunk) {
            fclose(fp);
            remove(out_path);
            snprintf(err_out, err_out_len, "Error escribiendo SD (sin espacio?).");
            return false;
        }
        done += chunk;

        /* Flush FAT metadata every 1 MB so slow R4 DLDI drivers stay responsive */
        if ((done & 0xFFFFFU) == 0U) {
            fflush(fp);
        }

        /* Update screen every 256 KB (8x fewer DMA redraws during R4 SD write) */
        if (progress_cb && ((done & 0x3FFFFU) == 0U || done >= dump_size)) {
            int pct = (int)(((uint64_t)done * 100U) / dump_size);
            progress_cb(pct, "VOLCANDO ROM A MICROSD...", done, dump_size);
        }
    }

    fflush(fp);
    fclose(fp);
    if (progress_cb) {
        progress_cb(100, "VOLCADO COMPLETADO AL 100%!", dump_size, dump_size);
    }
    return true;
}

bool slot2_dump_rom_to_file(
    const char *out_path,
    uint32_t dump_size,
    Slot2ProgressFn progress_cb,
    char *err_out,
    int err_out_len
) {
    return slot2_dump_rom_to_file_ex(out_path, dump_size, progress_cb, NULL, NULL, err_out, err_out_len);
}

static bool nor_region_has_gen3_magic(uint32_t base_off) {
    volatile uint32_t *rom32 = (volatile uint32_t *)0x08000000U;
    for (uint32_t sec = 0; sec < 32U; sec++) {
        uint32_t idx = (base_off + sec * 0x1000U + 0x0FF8U) >> 2;
        if (rom32[idx] == 0x08012025U) {
            return true;
        }
    }
    return false;
}

static bool nor_driver_has_literal(uint32_t drv_off, uint32_t target_addr) {
    volatile uint32_t *rom32 = (volatile uint32_t *)0x08000000U;
    uint32_t start = drv_off >> 2;
    uint32_t end = (drv_off + 0x1000U) >> 2;
    for (uint32_t i = start; i < end; i++) {
        if (rom32[i] == target_addr) {
            return true;
        }
    }
    return false;
}

bool slot2_detect_batteryless_save_offset(
    const Slot2CartInfo *info,
    uint32_t *save_off_out,
    uint32_t *backup_off_out
) {
    uint32_t save_off = 0x00FC0000U;
    uint32_t backup_off = 0x00FA0000U;
    bool confirmed = false;

    if (info && info->cart_present) {
        slot2_init_bus();
        slot2_reassert_bus(info);
        uint32_t chip_sz = info->total_size > 0 ? info->total_size : (16U * 1024U * 1024U);

        /* 1. Inspect standard 16 MB ROM tail (works on both 16 MB and 32 MB repro chips!) */
        if (chip_sz >= 0x01000000U) {
            if (nor_driver_has_literal(0x00F9F000U, 0x08FC0000U)) {
                save_off = 0x00FC0000U;
                backup_off = 0x00FA0000U;
                confirmed = true;
            } else if (nor_driver_has_literal(0x00F9F000U, 0x08FE0000U)) {
                save_off = 0x00FE0000U;
                backup_off = 0x00FC0000U;
                confirmed = true;
            } else if (nor_region_has_gen3_magic(0x00FC0000U)) {
                save_off = 0x00FC0000U;
                backup_off = 0x00FA0000U;
                confirmed = true;
            } else if (nor_region_has_gen3_magic(0x00FE0000U)) {
                save_off = 0x00FE0000U;
                backup_off = 0x00FC0000U;
                confirmed = true;
            }
        }

        /* 2. Inspect 32 MB ROM tail if chip is 32 MB and 16 MB tail had no batteryless signature */
        if (!confirmed && chip_sz >= 0x02000000U) {
            if (nor_driver_has_literal(0x01F9F000U, 0x09FC0000U) ||
                nor_region_has_gen3_magic(0x01FC0000U)) {
                save_off = 0x01FC0000U;
                backup_off = 0x01FA0000U;
                confirmed = true;
            } else if (nor_driver_has_literal(0x01F9F000U, 0x09FE0000U) ||
                       nor_region_has_gen3_magic(0x01FE0000U)) {
                save_off = 0x01FE0000U;
                backup_off = 0x01FC0000U;
                confirmed = true;
            }
        }
    }

    if (save_off_out) *save_off_out = save_off;
    if (backup_off_out) *backup_off_out = backup_off;
    return confirmed;
}

bool slot2_erase_batteryless_save(
    const Slot2CartInfo *info,
    Slot2ProgressFn progress_cb,
    char *err_out,
    int err_out_len
) {
    if (!info->writable || info->total_size < 0x60000U) {
        snprintf(err_out, err_out_len, "Cartucho no escribible.");
        return false;
    }
    slot2_init_bus();
    slot2_reassert_bus(info);
    uint32_t save_off = 0x00FC0000U;
    uint32_t backup_off = 0x00FA0000U;
    (void)slot2_detect_batteryless_save_offset(info, &save_off, &backup_off);

    uint32_t sec_size = info->sector_size > 0 ? info->sector_size : (128U * 1024U);
    uint32_t safe_start = backup_off;
    uint32_t safe_len = 0x40000U;
    if (safe_start + safe_len > info->total_size) {
        safe_start = info->total_size - 0x40000U;
    }
    uint32_t safe_count = safe_len / sec_size;
    if (safe_count == 0) safe_count = 1;

    for (uint32_t i = 0; i < safe_count; i++) {
        uint32_t off = safe_start + i * sec_size;
        if (progress_cb) {
            progress_cb((int)((i * 80U) / safe_count), "BORRANDO SAVE NOR...", i * sec_size, safe_len);
        }
        if (!slot2_erase_sector(info, off)) {
            nor_reset_read(info->kind);
            snprintf(err_out, err_out_len, "Error borrando 0x%06lX.", (unsigned long)off);
            return false;
        }
    }

    uint32_t tail_off = safe_start + safe_len;
    if (tail_off + sec_size <= info->total_size && tail_off <= 0x00FE0000U) {
        if (progress_cb) {
            progress_cb(90, "LIMPIANDO SECTOR FINAL...", safe_len, safe_len);
        }
        (void)slot2_erase_sector(info, tail_off);
    }

    nor_reset_read(info->kind);
    if (progress_cb) {
        progress_cb(100, "PARTIDA NOR BORRADA OK!", safe_len, safe_len);
    }
    return true;
}

bool slot2_backup_batteryless_save(
    const Slot2CartInfo *info,
    uint32_t save_off,
    uint32_t save_len,
    const char *out_path,
    Slot2ProgressFn progress_cb,
    char *err_out,
    int err_out_len
) {
    slot2_init_bus();
    slot2_reassert_bus(info);
    if (save_len == 0 || save_len > 0x20000U) {
        save_len = 0x20000U;
    }
    FILE *fp = fopen(out_path, "wb");
    if (!fp) {
        snprintf(err_out, err_out_len, "No se pudo crear backup .sav.");
        return false;
    }

    volatile uint16_t *rom16 = GBA_ROM_U16;
    uint32_t done = 0;
    while (done < save_len) {
        slot2_reassert_bus(info);
        uint32_t remain = save_len - done;
        uint32_t chunk = remain > sizeof(s_io_buf) ? sizeof(s_io_buf) : remain;
        DC_InvalidateRange((void *)(uintptr_t)(rom16 + ((save_off + done) >> 1)), chunk);
        uint16_t *dst = (uint16_t *)s_io_buf;
        uint32_t words = chunk >> 1;
        for (uint32_t i = 0; i < words; i++) {
            dst[i] = rom16[((save_off + done) >> 1) + i];
        }
        if (fwrite(s_io_buf, 1, chunk, fp) != chunk) {
            fclose(fp);
            snprintf(err_out, err_out_len, "Error escribiendo backup .sav.");
            return false;
        }
        done += chunk;
        if (progress_cb) {
            progress_cb((int)((done * 100U) / save_len), "BACKUP SAVE NOR...", done, save_len);
        }
    }
    fclose(fp);
    return true;
}

bool slot2_flash_batteryless_save(
    const Slot2CartInfo *info,
    uint32_t save_off,
    uint32_t backup_off,
    const char *file_path,
    uint32_t payload_size,
    Slot2ProgressFn progress_cb,
    char *err_out,
    int err_out_len
) {
    if (!info || !info->writable) {
        snprintf(err_out, err_out_len, "Cartucho Slot-2 no escribible.");
        return false;
    }
    if (payload_size == 0U) {
        snprintf(err_out, err_out_len, "Archivo .sav vacio.");
        return false;
    }
    uint32_t write_len = payload_size > 0x20000U ? 0x20000U : payload_size;
    if (save_off + 0x20000U > info->total_size) {
        snprintf(err_out, err_out_len, "Offset NOR 0x%06lX fuera de rango.", (unsigned long)save_off);
        return false;
    }

    FILE *fp = fopen(file_path, "rb");
    if (!fp) {
        snprintf(err_out, err_out_len, "No se pudo abrir .sav en SD.");
        return false;
    }

    slot2_init_bus();
    slot2_reassert_bus(info);
    uint32_t sec_size = info->sector_size > 0 ? info->sector_size : (128U * 1024U);
    bool use_amd_buf = (is_amd_family(info->kind) &&
                        info->kind != S2_FLASH_AMD_5555 &&
                        info->kind != S2_FLASH_AMD_555_SWAP &&
                        info->write_buf_words >= 16U);
    uint32_t buf_words = use_amd_buf ? info->write_buf_words : 1U;

    /* Step 1: Erase backup sector (so stale backup is not restored) + save sector (0% -> 25%) */
    if (backup_off != save_off && backup_off + 0x20000U <= info->total_size) {
        for (uint32_t off = backup_off; off < backup_off + 0x20000U; off += sec_size) {
            if (progress_cb) {
                progress_cb(5, "LIMPIANDO BACKUP NOR...", 0, write_len);
            }
            if (!slot2_erase_sector(info, off)) {
                fclose(fp);
                nor_reset_read(info->kind);
                snprintf(err_out, err_out_len, "Error borrando backup 0x%06lX.", (unsigned long)off);
                return false;
            }
        }
    }

    for (uint32_t off = save_off; off < save_off + 0x20000U; off += sec_size) {
        if (progress_cb) {
            progress_cb(15, "BORRANDO SECTOR SAVE NOR...", 0, write_len);
        }
        if (!slot2_erase_sector(info, off)) {
            fclose(fp);
            nor_reset_read(info->kind);
            snprintf(err_out, err_out_len, "Error borrando save 0x%06lX.", (unsigned long)off);
            return false;
        }
    }

    /* Step 2: Program .sav words into save_off (25% -> 80%) */
    uint32_t written = 0;
    while (written < write_len) {
        uint32_t remain = write_len - written;
        uint32_t chunk = remain > sizeof(s_io_buf) ? sizeof(s_io_buf) : remain;
        if (fread(s_io_buf, 1, chunk, fp) != chunk) {
            fclose(fp);
            nor_reset_read(info->kind);
            snprintf(err_out, err_out_len, "Error leyendo .sav en SD.");
            return false;
        }
        slot2_reassert_bus(info);
        if ((chunk & 1U) != 0U) {
            s_io_buf[chunk++] = 0xFFU;
        }
        uint32_t words_in_chunk = chunk >> 1;
        const uint16_t *wptr = (const uint16_t *)s_io_buf;
        uint32_t wi = 0;

        while (wi < words_in_chunk) {
            uint32_t cur_byte_off = save_off + written + (wi << 1);
            if (use_amd_buf) {
                uint32_t page_mask = (buf_words << 1) - 1U;
                uint32_t words_to_page_end = ((buf_words << 1) - (cur_byte_off & page_mask)) >> 1;
                uint32_t cnt = words_in_chunk - wi;
                if (cnt > words_to_page_end) cnt = words_to_page_end;
                if (cnt > buf_words) cnt = buf_words;
                if (!amd_program_buffer(info, cur_byte_off, &wptr[wi], cnt)) {
                    use_amd_buf = false;
                    for (uint32_t k = 0; k < cnt; k++) {
                        if (!nor_program_word(info, cur_byte_off + (k << 1), wptr[wi + k])) {
                            fclose(fp);
                            nor_reset_read(info->kind);
                            snprintf(err_out, err_out_len, "Error grabando save @ 0x%06lX.",
                                     (unsigned long)(cur_byte_off + (k << 1)));
                            return false;
                        }
                    }
                }
                wi += cnt;
            } else {
                if (!nor_program_word(info, cur_byte_off, wptr[wi])) {
                    fclose(fp);
                    nor_reset_read(info->kind);
                    snprintf(err_out, err_out_len, "Error grabando save @ 0x%06lX.",
                             (unsigned long)cur_byte_off);
                    return false;
                }
                wi++;
            }
        }
        written += chunk;
        if (progress_cb) {
            int pct = 25 + (int)(((uint64_t)written * 55U) / write_len);
            if (pct > 80) pct = 80;
            progress_cb(pct, "GRABANDO SAVE EN NOR...", written, write_len);
        }
    }

    nor_reset_read(info->kind);

    /* Step 3: Verify byte-for-byte (80% -> 100%) */
    fseek(fp, 0, SEEK_SET);
    uint32_t verified = 0;
    volatile uint16_t *rom16 = GBA_ROM_U16;
    while (verified < write_len) {
        uint32_t remain = write_len - verified;
        uint32_t chunk = remain > sizeof(s_io_buf) ? sizeof(s_io_buf) : remain;
        if (fread(s_io_buf, 1, chunk, fp) != chunk) {
            fclose(fp);
            snprintf(err_out, err_out_len, "Error leyendo SD al verificar save.");
            return false;
        }
        slot2_reassert_bus(info);
        DC_InvalidateRange((void *)(uintptr_t)(rom16 + ((save_off + verified) >> 1)), chunk);
        uint32_t words = chunk >> 1;
        const uint16_t *exp = (const uint16_t *)s_io_buf;
        for (uint32_t i = 0; i < words; i++) {
            uint16_t got = rom16[((save_off + verified) >> 1) + i];
            if (got != exp[i]) {
                fclose(fp);
                snprintf(err_out, err_out_len, "Verif save fallo @ 0x%06lX.",
                         (unsigned long)(save_off + verified + (i << 1)));
                return false;
            }
        }
        verified += chunk;
        if (progress_cb) {
            int pct = 80 + (int)(((uint64_t)verified * 20U) / write_len);
            if (pct > 100) pct = 100;
            progress_cb(pct, "VERIFICANDO SAVE NOR...", verified, write_len);
        }
    }

    fclose(fp);
    if (progress_cb) {
        progress_cb(100, "SAVE NOR GRABADO Y VERIFICADO!", write_len, write_len);
    }
    return true;
}

/* ============================================================================
 * Dedicated GBA Flash 512K / 1M Save Chip Engine (0x0A000000)
 * ============================================================================ */

static void gba_flash_set_bank(uint8_t bank) {
    volatile uint8_t *sram = GBA_SRAM_U8;
    sram[0x5555U] = 0xAAU;
    sram[0x2AAAU] = 0x55U;
    sram[0x5555U] = 0xB0U;
    sram[0x0000U] = (uint8_t)(bank & 1U);
    bus_delay(32);
}

static bool gba_flash_wait_byte(volatile uint8_t *addr, uint8_t expected) {
    for (uint32_t t = 0; t < 0x00400000U; t++) {
        if (*addr == expected) {
            return true;
        }
    }
    return false;
}

static bool gba_flash_erase_4k(uint16_t off) {
    volatile uint8_t *sram = GBA_SRAM_U8;
    sram[0x5555U] = 0xAAU;
    sram[0x2AAAU] = 0x55U;
    sram[0x5555U] = 0x80U;
    sram[0x5555U] = 0xAAU;
    sram[0x2AAAU] = 0x55U;
    sram[off]     = 0x30U;
    return gba_flash_wait_byte(&sram[off], 0xFFU);
}

bool slot2_backup_gba_flash(
    uint32_t flash_size,
    const char *out_path,
    Slot2ProgressFn progress_cb,
    char *err_out,
    int err_out_len
) {
    if (flash_size != 65536U && flash_size != 131072U) {
        flash_size = 131072U;
    }
    slot2_init_bus();
    slot2_apply_timing(0x000FU);
    FILE *fp = fopen(out_path, "wb");
    if (!fp) {
        snprintf(err_out, err_out_len, "No se pudo crear backup Flash.");
        return false;
    }
    volatile uint8_t *sram = GBA_SRAM_U8;
    uint32_t banks = (flash_size > 65536U) ? 2U : 1U;
    uint32_t done = 0;
    for (uint32_t b = 0; b < banks; b++) {
        slot2_apply_timing(0x000FU);
        if (banks > 1U) gba_flash_set_bank((uint8_t)b);
        for (uint32_t off = 0; off < 65536U; off += sizeof(s_io_buf)) {
            slot2_apply_timing(0x000FU);
            if (banks > 1U) gba_flash_set_bank((uint8_t)b);
            for (uint32_t i = 0; i < sizeof(s_io_buf); i++) {
                s_io_buf[i] = sram[off + i];
            }
            if (fwrite(s_io_buf, 1, sizeof(s_io_buf), fp) != sizeof(s_io_buf)) {
                fclose(fp);
                snprintf(err_out, err_out_len, "Error escribiendo backup Flash.");
                return false;
            }
            done += sizeof(s_io_buf);
            if (progress_cb) {
                progress_cb((int)((done * 100U) / flash_size), "BACKUP GBA FLASH...", done, flash_size);
            }
        }
    }
    if (banks > 1U) gba_flash_set_bank(0U);
    fclose(fp);
    return true;
}

bool slot2_erase_gba_flash(
    uint32_t flash_size,
    Slot2ProgressFn progress_cb,
    char *err_out,
    int err_out_len
) {
    if (flash_size != 65536U && flash_size != 131072U) {
        flash_size = 131072U;
    }
    slot2_init_bus();
    slot2_apply_timing(0x000FU);
    uint32_t total_sectors = flash_size >> 12;
    for (uint32_t s = 0; s < total_sectors; s++) {
        uint32_t abs_off = s << 12;
        uint8_t bank = (uint8_t)(abs_off >> 16);
        uint16_t bank_off = (uint16_t)(abs_off & 0xFFFFU);
        slot2_apply_timing(0x000FU);
        if (flash_size > 65536U) gba_flash_set_bank(bank);
        if (!gba_flash_erase_4k(bank_off)) {
            if (flash_size > 65536U) gba_flash_set_bank(0U);
            snprintf(err_out, err_out_len, "Error borrando Flash @ 0x%05lX.", (unsigned long)abs_off);
            return false;
        }
        if (progress_cb && (((s + 1U) & 3U) == 0U || s + 1U == total_sectors)) {
            progress_cb((int)(((s + 1U) * 100U) / total_sectors),
                        "BORRANDO SAVE GBA FLASH...", (s + 1U) << 12, flash_size);
        }
    }
    if (flash_size > 65536U) gba_flash_set_bank(0U);
    return true;
}

bool slot2_flash_gba_flash(
    uint32_t flash_size,
    const char *file_path,
    uint32_t payload_size,
    Slot2ProgressFn progress_cb,
    char *err_out,
    int err_out_len
) {
    if (flash_size != 65536U && flash_size != 131072U) {
        flash_size = 131072U;
    }
    uint32_t write_len = payload_size > flash_size ? flash_size : payload_size;
    if (write_len == 0U) {
        snprintf(err_out, err_out_len, "Archivo .sav vacio.");
        return false;
    }

    FILE *fp = fopen(file_path, "rb");
    if (!fp) {
        snprintf(err_out, err_out_len, "No se pudo abrir .sav en SD.");
        return false;
    }

    slot2_init_bus();
    slot2_apply_timing(0x000FU);
    volatile uint8_t *sram = GBA_SRAM_U8;
    uint32_t total_sectors = (write_len + 4095U) / 4096U;
    uint32_t done = 0;

    for (uint32_t sec = 0; sec < total_sectors; sec++) {
        uint32_t abs_off = sec * 4096U;
        uint8_t bank = (uint8_t)(abs_off >> 16);
        uint16_t bank_off = (uint16_t)(abs_off & 0xFFFFU);
        uint32_t remain = write_len - abs_off;
        uint32_t chunk = remain > 4096U ? 4096U : remain;

        if (fread(s_io_buf, 1, chunk, fp) != chunk) {
            fclose(fp);
            snprintf(err_out, err_out_len, "Error leyendo .sav en SD.");
            return false;
        }
        slot2_apply_timing(0x000FU);
        if (flash_size > 65536U) gba_flash_set_bank(bank);

        if (!gba_flash_erase_4k(bank_off)) {
            fclose(fp);
            snprintf(err_out, err_out_len, "Error borrando sector Flash %lu.", (unsigned long)sec);
            return false;
        }

        for (uint32_t i = 0; i < chunk; i++) {
            uint8_t val = s_io_buf[i];
            if (val == 0xFFU) continue;
            sram[0x5555U] = 0xAAU;
            sram[0x2AAAU] = 0x55U;
            sram[0x5555U] = 0xA0U;
            sram[bank_off + i] = val;
            if (!gba_flash_wait_byte(&sram[bank_off + i], val)) {
                fclose(fp);
                snprintf(err_out, err_out_len, "Error grabando Flash @ 0x%05lX.",
                         (unsigned long)(abs_off + i));
                return false;
            }
        }

        /* Verify sector immediately */
        for (uint32_t i = 0; i < chunk; i++) {
            if (sram[bank_off + i] != s_io_buf[i]) {
                fclose(fp);
                snprintf(err_out, err_out_len, "Verif Flash fallo @ 0x%05lX.",
                         (unsigned long)(abs_off + i));
                return false;
            }
        }

        done += chunk;
        if (progress_cb) {
            progress_cb((int)((done * 100U) / write_len), "GRABANDO GBA FLASH...", done, write_len);
        }
    }

    if (flash_size > 65536U) gba_flash_set_bank(0U);
    fclose(fp);
    if (progress_cb) {
        progress_cb(100, "GBA FLASH GRABADA OK!", write_len, write_len);
    }
    return true;
}

bool slot2_backup_sram(const char *out_path, Slot2ProgressFn progress_cb, char *err_out, int err_out_len) {
    slot2_init_bus();
    FILE *fp = fopen(out_path, "wb");
    if (!fp) {
        snprintf(err_out, err_out_len, "No se pudo crear .sav en SD.");
        return false;
    }
    volatile uint8_t *sram = GBA_SRAM_U8;
    for (uint32_t off = 0; off < SRAM_SIZE_BYTES; off += sizeof(s_io_buf)) {
        slot2_reassert_bus(NULL);
        for (uint32_t i = 0; i < sizeof(s_io_buf); i++) {
            s_io_buf[i] = sram[off + i];
        }
        if (fwrite(s_io_buf, 1, sizeof(s_io_buf), fp) != sizeof(s_io_buf)) {
            fclose(fp);
            snprintf(err_out, err_out_len, "Error escribiendo .sav en SD.");
            return false;
        }
        if (progress_cb) {
            progress_cb((int)(((off + sizeof(s_io_buf)) * 100U) / SRAM_SIZE_BYTES),
                        "COPIANDO SRAM 64KB A SD...", off + sizeof(s_io_buf), SRAM_SIZE_BYTES);
        }
    }
    fclose(fp);
    return true;
}

bool slot2_erase_sram(Slot2ProgressFn progress_cb, char *err_out, int err_out_len) {
    slot2_init_bus();
    slot2_reassert_bus(NULL);
    volatile uint8_t *sram = GBA_SRAM_U8;
    for (uint32_t off = 0; off < SRAM_SIZE_BYTES; off += 4096U) {
        slot2_reassert_bus(NULL);
        for (uint32_t i = 0; i < 4096U; i++) {
            sram[off + i] = 0xFFU;
        }
        for (uint32_t i = 0; i < 4096U; i++) {
            if (sram[off + i] != 0xFFU) {
                snprintf(err_out, err_out_len, "Error borrando SRAM @ 0x%04lX.", (unsigned long)(off + i));
                return false;
            }
        }
        if (progress_cb && (((off + 4096U) & 0x3FFFU) == 0U)) {
            progress_cb((int)(((off + 4096U) * 100U) / SRAM_SIZE_BYTES),
                        "BORRANDO SAVE SRAM 64KB...", off + 4096U, SRAM_SIZE_BYTES);
        }
    }
    return true;
}

bool slot2_flash_sram_file(
    const char *in_path,
    uint32_t payload_size,
    Slot2ProgressFn progress_cb,
    char *err_out,
    int err_out_len
) {
    slot2_init_bus();
    FILE *fp = fopen(in_path, "rb");
    if (!fp) {
        snprintf(err_out, err_out_len, "No se pudo abrir .sav en SD.");
        return false;
    }
    uint32_t write_len = (payload_size > 0U && payload_size < SRAM_SIZE_BYTES)
                             ? payload_size
                             : SRAM_SIZE_BYTES;
    volatile uint8_t *sram = GBA_SRAM_U8;
    uint32_t done = 0;
    while (done < write_len) {
        uint32_t remain = write_len - done;
        uint32_t chunk = remain > sizeof(s_io_buf) ? sizeof(s_io_buf) : remain;
        size_t rd = fread(s_io_buf, 1, chunk, fp);
        if (rd == 0) break;
        slot2_reassert_bus(NULL);
        for (size_t i = 0; i < rd; i++) {
            sram[done + i] = s_io_buf[i];
        }
        for (size_t i = 0; i < rd; i++) {
            if (sram[done + i] != s_io_buf[i]) {
                fclose(fp);
                snprintf(err_out, err_out_len, "Verif SRAM fallo @ 0x%04lX.",
                         (unsigned long)(done + i));
                return false;
            }
        }
        done += (uint32_t)rd;
        if (progress_cb) {
            progress_cb((int)((done * 100U) / write_len),
                        "GRABANDO SRAM EN SLOT-2...", done, write_len);
        }
    }
    fclose(fp);
    if (done == 0U) {
        snprintf(err_out, err_out_len, "Archivo .sav vacio.");
        return false;
    }
    return true;
}

bool slot2_restore_sram(const char *in_path, Slot2ProgressFn progress_cb, char *err_out, int err_out_len) {
    return slot2_flash_sram_file(in_path, SRAM_SIZE_BYTES, progress_cb, err_out, err_out_len);
}

/* ============================================================================
 * Nintendo DS Slot-1 SPI Save Engine (AUXSPICNT 0x040001A0 / AUXSPIDATA 0x040001A2)
 * ============================================================================ */

#define NDS_AUXSPICNT  (*(volatile uint16_t *)0x040001A0U)
#define NDS_AUXSPIDATA (*(volatile uint8_t  *)0x040001A2U)

static void nds_card_owner_arm9(void) {
#if defined(__GNUC__)
#pragma GCC diagnostic push
#pragma GCC diagnostic ignored "-Wdeprecated-declarations"
#endif
    sysSetCardOwner(BUS_OWNER_ARM9);
#if defined(__GNUC__)
#pragma GCC diagnostic pop
#endif
}

static inline void nds_spi_wait(void) {
    for (uint32_t t = 0; t < 0x100000U; t++) {
        if ((NDS_AUXSPICNT & 0x0080U) == 0U) {
            return;
        }
    }
}

static uint8_t nds_spi_xfer(uint8_t val, bool hold_cs) {
    NDS_AUXSPICNT = (uint16_t)(0xA000U | (hold_cs ? 0x0040U : 0x0000U));
    NDS_AUXSPIDATA = val;
    nds_spi_wait();
    return NDS_AUXSPIDATA;
}

static void nds_spi_deselect(void) {
    NDS_AUXSPICNT = 0x0000U;
    bus_delay(48);
}

static uint8_t nds_spi_rdsr(void) {
    nds_spi_xfer(0x05U, true);
    uint8_t sr = nds_spi_xfer(0x00U, false);
    nds_spi_deselect();
    return sr;
}

static bool nds_spi_wait_ready(void) {
    for (uint32_t t = 0; t < 200000U; t++) {
        uint8_t sr = nds_spi_rdsr();
        if ((sr & 0x01U) == 0U) {
            return true;
        }
        bus_delay(64);
    }
    return false;
}

static void nds_spi_wren(void) {
    nds_spi_xfer(0x06U, false);
    nds_spi_deselect();
}

static void nds_spi_read_bytes(uint32_t addr, uint8_t *dst, uint32_t len, bool addr24) {
    nds_spi_xfer(0x03U, true);
    if (addr24) {
        nds_spi_xfer((uint8_t)((addr >> 16) & 0xFFU), true);
    }
    nds_spi_xfer((uint8_t)((addr >> 8) & 0xFFU), true);
    nds_spi_xfer((uint8_t)(addr & 0xFFU), true);
    for (uint32_t i = 0; i < len; i++) {
        dst[i] = nds_spi_xfer(0x00U, (i + 1U) < len);
    }
    nds_spi_deselect();
}

static bool nds_spi_write_page(uint32_t addr, const uint8_t *src, uint32_t len, bool addr24, uint8_t cmd) {
    nds_spi_wren();
    nds_spi_xfer(cmd, true);
    if (addr24) {
        nds_spi_xfer((uint8_t)((addr >> 16) & 0xFFU), true);
    }
    nds_spi_xfer((uint8_t)((addr >> 8) & 0xFFU), true);
    nds_spi_xfer((uint8_t)(addr & 0xFFU), true);
    for (uint32_t i = 0; i < len; i++) {
        nds_spi_xfer(src[i], (i + 1U) < len);
    }
    nds_spi_deselect();
    return nds_spi_wait_ready();
}

uint32_t slot1_nds_detect_save_size(bool *is_flash_out) {
    if (is_flash_out) *is_flash_out = false;
    nds_card_owner_arm9();
    nds_spi_deselect();

    /* 1. JEDEC RDID (0x9F) for SPI Flash (Pokemon D/P/Pt/HG/SS/B/W/B2/W2 = 512 KB, others 256 KB..1 MB) */
    nds_spi_xfer(0x9FU, true);
    uint8_t id0 = nds_spi_xfer(0x00U, true);
    uint8_t id1 = nds_spi_xfer(0x00U, true);
    uint8_t id2 = nds_spi_xfer(0x00U, false);
    nds_spi_deselect();
    (void)id1;

    if (id0 != 0x00U && id0 != 0xFFU && id2 >= 0x11U && id2 <= 0x15U) {
        if (is_flash_out) *is_flash_out = true;
        return 1U << id2;
    }

    /* 2. Probe RDSR for standard 16-bit NDS SPI EEPROM (64 KB / 8 KB) */
    uint8_t sr = nds_spi_rdsr();
    if (sr != 0xFFU && (sr & 0xF0U) == 0x00U) {
        uint8_t b0[16], b8k[16];
        nds_spi_read_bytes(0x0000U, b0, 16U, false);
        nds_spi_read_bytes(0x2000U, b8k, 16U, false);
        bool mirrored_8k = (memcmp(b0, b8k, 16U) == 0);
        if (is_flash_out) *is_flash_out = false;
        return mirrored_8k ? 8192U : 65536U;
    }

    return 0U;
}

bool slot1_nds_backup_save(
    uint32_t save_size,
    bool is_flash,
    const char *out_path,
    Slot2ProgressFn progress_cb,
    char *err_out,
    int err_out_len
) {
    if (save_size == 0U) {
        snprintf(err_out, err_out_len, "Save NDS Slot-1 no detectado.");
        return false;
    }
    FILE *fp = fopen(out_path, "wb");
    if (!fp) {
        snprintf(err_out, err_out_len, "No se pudo crear backup NDS.");
        return false;
    }

    bool addr24 = is_flash || (save_size > 65536U);
    uint32_t done = 0;
    while (done < save_size) {
        uint32_t remain = save_size - done;
        uint32_t chunk = remain > 4096U ? 4096U : remain;
        nds_card_owner_arm9();
        nds_spi_read_bytes(done, s_io_buf, chunk, addr24);
        if (fwrite(s_io_buf, 1, chunk, fp) != chunk) {
            fclose(fp);
            snprintf(err_out, err_out_len, "Error escribiendo backup NDS.");
            return false;
        }
        done += chunk;
        if (progress_cb) {
            progress_cb((int)((done * 100U) / save_size), "BACKUP SAVE NDS SLOT-1...", done, save_size);
        }
    }
    fclose(fp);
    return true;
}

bool slot1_nds_erase_save(
    uint32_t save_size,
    bool is_flash,
    Slot2ProgressFn progress_cb,
    char *err_out,
    int err_out_len
) {
    if (save_size == 0U) {
        snprintf(err_out, err_out_len, "Save NDS Slot-1 no detectado.");
        return false;
    }
    bool addr24 = is_flash || (save_size > 65536U);
    uint32_t page_sz = is_flash ? 256U : 32U;
    uint8_t write_cmd = is_flash ? 0x0AU : 0x02U;
    memset(s_io_buf, 0xFF, 4096U);

    uint32_t done = 0;
    while (done < save_size) {
        uint32_t remain = save_size - done;
        uint32_t chunk = remain > 4096U ? 4096U : remain;
        nds_card_owner_arm9();
        if (is_flash && (done & 0x0FFFU) == 0U) {
            /* Fast 4 KB SPI Flash sector erase (0x20) first */
            nds_spi_wren();
            nds_spi_xfer(0x20U, true);
            nds_spi_xfer((uint8_t)((done >> 16) & 0xFFU), true);
            nds_spi_xfer((uint8_t)((done >> 8) & 0xFFU), true);
            nds_spi_xfer((uint8_t)(done & 0xFFU), false);
            nds_spi_deselect();
            (void)nds_spi_wait_ready();
        }
        /* Ensure bytes are 0xFF across all SPI EEPROM & non-0x20 Flash chips */
        for (uint32_t off = 0; off < chunk; off += page_sz) {
            uint32_t plen = (chunk - off) > page_sz ? page_sz : (chunk - off);
            uint32_t addr = done + off;
            uint8_t check[32];
            uint32_t clen = plen > 32U ? 32U : plen;
            nds_spi_read_bytes(addr, check, clen, addr24);
            bool already_ff = true;
            for (uint32_t k = 0; k < clen; k++) {
                if (check[k] != 0xFFU) {
                    already_ff = false;
                    break;
                }
            }
            if (!already_ff) {
                if (!nds_spi_write_page(addr, s_io_buf, plen, addr24, write_cmd)) {
                    snprintf(err_out, err_out_len, "Timeout borrando SPI @ 0x%05lX.", (unsigned long)addr);
                    return false;
                }
            }
        }
        done += chunk;
        if (progress_cb && ((done & 0x3FFFU) == 0U || done >= save_size)) {
            progress_cb((int)((done * 100U) / save_size), "BORRANDO SAVE NDS SLOT-1...", done, save_size);
        }
    }
    return true;
}

bool slot1_nds_flash_save(
    uint32_t save_size,
    bool is_flash,
    const char *file_path,
    uint32_t payload_size,
    Slot2ProgressFn progress_cb,
    char *err_out,
    int err_out_len
) {
    if (save_size == 0U || payload_size == 0U) {
        snprintf(err_out, err_out_len, "Save NDS invalido.");
        return false;
    }
    uint32_t write_len = payload_size > save_size ? save_size : payload_size;
    FILE *fp = fopen(file_path, "rb");
    if (!fp) {
        snprintf(err_out, err_out_len, "No se pudo abrir save en SD.");
        return false;
    }

    bool addr24 = is_flash || (save_size > 65536U);
    uint32_t page_sz = is_flash ? 256U : 32U;
    uint8_t write_cmd = is_flash ? 0x0AU : 0x02U; /* 0x0A = NDS Flash Page Write (auto-erase) */
    uint8_t vbuf[256];
    uint32_t done = 0;

    while (done < write_len) {
        uint32_t remain = write_len - done;
        uint32_t chunk = remain > 4096U ? 4096U : remain;
        if (fread(s_io_buf, 1, chunk, fp) != chunk) {
            fclose(fp);
            snprintf(err_out, err_out_len, "Error leyendo save en SD.");
            return false;
        }

        nds_card_owner_arm9();
        for (uint32_t off = 0; off < chunk; off += page_sz) {
            uint32_t plen = (chunk - off) > page_sz ? page_sz : (chunk - off);
            uint32_t addr = done + off;
            if (!nds_spi_write_page(addr, &s_io_buf[off], plen, addr24, write_cmd)) {
                fclose(fp);
                snprintf(err_out, err_out_len, "Timeout SPI NDS @ 0x%05lX.", (unsigned long)addr);
                return false;
            }
            nds_spi_read_bytes(addr, vbuf, plen, addr24);
            if (memcmp(vbuf, &s_io_buf[off], plen) != 0) {
                /* Fallback for SPI Flash chips that require explicit 4KB erase (0x20) + Page Program (0x02) */
                if (is_flash && write_cmd == 0x0AU && (addr & 0x0FFFU) == 0U) {
                    nds_spi_wren();
                    nds_spi_xfer(0x20U, true);
                    nds_spi_xfer((uint8_t)((addr >> 16) & 0xFFU), true);
                    nds_spi_xfer((uint8_t)((addr >> 8) & 0xFFU), true);
                    nds_spi_xfer((uint8_t)(addr & 0xFFU), false);
                    nds_spi_deselect();
                    if (nds_spi_wait_ready() &&
                        nds_spi_write_page(addr, &s_io_buf[off], plen, addr24, 0x02U)) {
                        nds_spi_read_bytes(addr, vbuf, plen, addr24);
                        if (memcmp(vbuf, &s_io_buf[off], plen) == 0) {
                            write_cmd = 0x02U;
                            continue;
                        }
                    }
                }
                fclose(fp);
                snprintf(err_out, err_out_len, "Verif NDS SPI fallo @ 0x%05lX.", (unsigned long)addr);
                return false;
            }
        }

        done += chunk;
        if (progress_cb) {
            progress_cb((int)((done * 100U) / write_len), "GRABANDO SAVE NDS SLOT-1...", done, write_len);
        }
    }

    fclose(fp);
    if (progress_cb) {
        progress_cb(100, "SAVE NDS GRABADO Y VERIFICADO!", write_len, write_len);
    }
    return true;
}

#define NDS_ROMCTRL      (*(volatile uint32_t *)0x040001A4U)
#define NDS_CARD_CMD     ((volatile uint8_t *)0x040001A8U)
#define NDS_CARD_DATA_RD (*(volatile uint32_t *)0x04100010U)

static void nds_rom_read_512(uint32_t addr, uint32_t flags, uint8_t cmd_byte, uint32_t *dst_words) {
    nds_card_owner_arm9();
    NDS_AUXSPICNT = 0x8000U;
    NDS_CARD_CMD[0] = cmd_byte;
    NDS_CARD_CMD[1] = (uint8_t)((addr >> 24) & 0xFFU);
    NDS_CARD_CMD[2] = (uint8_t)((addr >> 16) & 0xFFU);
    NDS_CARD_CMD[3] = (uint8_t)((addr >> 8) & 0xFFU);
    NDS_CARD_CMD[4] = (uint8_t)(addr & 0xFFU);
    NDS_CARD_CMD[5] = 0x00U;
    NDS_CARD_CMD[6] = 0x00U;
    NDS_CARD_CMD[7] = 0x00U;

    /* 512-byte block transfer (page size = 1 << 24 = 0x01000000) */
    uint32_t ctrl = (flags & 0x00FFFFFFU) | 0xA1000000U;
    NDS_ROMCTRL = ctrl;
    uint32_t wi = 0;
    uint32_t timeout = 0x00200000U;
    while ((NDS_ROMCTRL & 0x80000000U) && timeout > 0U) {
        if (NDS_ROMCTRL & 0x00800000U) {
            uint32_t w = NDS_CARD_DATA_RD;
            if (wi < 128U) {
                dst_words[wi++] = w;
            }
        }
        timeout--;
    }
    while (wi < 128U) {
        dst_words[wi++] = 0xFFFFFFFFU;
    }
}

bool slot1_nds_dump_rom_to_file(
    const char *out_path,
    uint32_t dump_size,
    Slot2ProgressFn progress_cb,
    Slot2CancelFn cancel_cb,
    bool *cancelled_out,
    char *err_out,
    int err_out_len
) {
    if (cancelled_out) *cancelled_out = false;
    uint8_t hdr[512];
    memset(hdr, 0, sizeof(hdr));
    nds_card_owner_arm9();
    cardReadHeader(hdr);

    /* Extract normal read flags from NDS header offset 0x060 */
    uint32_t rom_flags = (uint32_t)hdr[0x60] |
                         ((uint32_t)hdr[0x61] << 8) |
                         ((uint32_t)hdr[0x62] << 16) |
                         ((uint32_t)hdr[0x63] << 24);
    if (rom_flags == 0U || rom_flags == 0xFFFFFFFFU) {
        rom_flags = 0x00586000U;
    }

    /* Use exact header used-ROM size (0x080) if valid, fallback to chip capacity */
    uint32_t hdr_used = (uint32_t)hdr[0x80] |
                        ((uint32_t)hdr[0x81] << 8) |
                        ((uint32_t)hdr[0x82] << 16) |
                        ((uint32_t)hdr[0x83] << 24);
    if (dump_size == 0U) {
        dump_size = (hdr_used >= 0x4000U && hdr_used <= 0x20000000U) ? hdr_used : (16U * 1024U * 1024U);
    }

    /* Probe page 0x8000 with 0xB7 to verify card is in unlocked main-data mode */
    uint32_t probe_page[128];
    nds_rom_read_512(0x8000U, rom_flags, 0xB7U, probe_page);
    bool all_same = true;
    for (int i = 1; i < 128; i++) {
        if (probe_page[i] != probe_page[0]) {
            all_same = false;
            break;
        }
    }
    if (all_same && (probe_page[0] == 0x00000000U || probe_page[0] == 0xFFFFFFFFU)) {
        snprintf(err_out, err_out_len, "NDS cifrado KEY1: usa .SAV aqui o GM9i.");
        return false;
    }

    FILE *fp = fopen(out_path, "wb");
    if (!fp) {
        snprintf(err_out, err_out_len, "No se pudo crear .nds en SD.");
        return false;
    }
    setvbuf(fp, NULL, _IONBF, 0);

    uint32_t done = 0;
    if (progress_cb) {
        progress_cb(0, "VOLCANDO ROM NDS SLOT-1...", 0, dump_size);
    }

    while (done < dump_size) {
        if (cancel_cb && cancel_cb()) {
            fclose(fp);
            remove(out_path);
            if (cancelled_out) *cancelled_out = true;
            snprintf(err_out, err_out_len, "Cancelado por el usuario (B).");
            return false;
        }

        uint32_t remain = dump_size - done;
        uint32_t chunk = remain > sizeof(s_io_buf) ? sizeof(s_io_buf) : remain;
        uint32_t aligned = (chunk + 511U) & ~511U;
        if (aligned > sizeof(s_io_buf)) aligned = sizeof(s_io_buf);

        for (uint32_t off = 0; off < aligned; off += 512U) {
            uint32_t cur = done + off;
            uint8_t cmd = (cur < 0x4000U) ? 0x00U : 0xB7U;
            nds_rom_read_512(cur, rom_flags, cmd, (uint32_t *)(void *)(s_io_buf + off));
        }
        if (fwrite(s_io_buf, 1, chunk, fp) != chunk) {
            fclose(fp);
            remove(out_path);
            snprintf(err_out, err_out_len, "Error escribiendo .nds en SD.");
            return false;
        }
        done += chunk;
        if ((done & 0xFFFFFU) == 0U) {
            fflush(fp);
        }
        if (progress_cb && ((done & 0x3FFFFU) == 0U || done >= dump_size)) {
            int pct = (int)(((uint64_t)done * 100U) / dump_size);
            progress_cb(pct, "VOLCANDO ROM NDS SLOT-1...", done, dump_size);
        }
    }

    fflush(fp);
    fclose(fp);
    if (progress_cb) {
        progress_cb(100, "ROM NDS VOLCADA AL 100%!", dump_size, dump_size);
    }
    return true;
}

uint32_t save_file_effective_size(const char *file_path, uint32_t raw_size, bool *is_dsv_out) {
    if (is_dsv_out) *is_dsv_out = false;
    if (!file_path || raw_size <= 122U) {
        return raw_size;
    }
    FILE *fp = fopen(file_path, "rb");
    if (!fp) {
        return raw_size;
    }
    char sig[16];
    bool matched = false;
    if (fseek(fp, (long)(raw_size - 16U), SEEK_SET) == 0 && fread(sig, 1, 16, fp) == 16) {
        if (memcmp(sig, "|-DESMUME SAVE-|", 16) == 0) {
            matched = true;
        }
    }
    fclose(fp);
    if (matched) {
        if (is_dsv_out) *is_dsv_out = true;
        return raw_size - 122U;
    }
    return raw_size;
}
