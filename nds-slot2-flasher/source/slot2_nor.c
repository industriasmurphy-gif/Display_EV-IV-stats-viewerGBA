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

static inline void bus_delay(int cycles) {
    for (volatile int i = 0; i < cycles; i++) {
        __asm__ volatile("" ::: "memory");
    }
}

/*
 * Re-assert ARM9 Slot-2 ownership and ultra-safe 18/6 cycle waitstates.
 * Must be called after SD card fread()/fwrite() because some R4 DLDI drivers
 * overwrite REG_EXMEMCNT during Slot-1 transfers.
 */
static inline void slot2_reassert_bus(void) {
    /*
     * REG_EXMEMCNT (0x04000204):
     *   bits 0..1 = 3 (SRAM 18 cycles)
     *   bits 2..3 = 3 (ROM 1st access 18 cycles - safest for slow 70-110ns bootleg NOR!)
     *   bit  4    = 0 (ROM 2nd access 6 cycles)
     *   bit  7    = 0 (ARM9 owns GBA Slot-2; 1 = ARM7!)
     */
    REG_EXMEMCNT = (REG_EXMEMCNT & ~0x009FU) | 0x000FU;
    bus_delay(32);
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
    slot2_reassert_bus();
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
            kind == S2_FLASH_AMD_5555);
}

static void nor_reset_all(void) {
    volatile uint16_t *base = GBA_ROM_U16;
    base[0] = 0x0050U;
    base[0] = 0x00FFU;
    base[0] = 0x00F0U;
    base[0x0555U] = 0x00F0U;
    base[0x0AAAU] = 0x00F0U;
    bus_delay(96);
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
            (info->kind == S2_FLASH_AMD_AAA)     ? " AAA" :
            (info->kind == S2_FLASH_AMD_AAA_554) ? " A54" : "";
        if ((m == 0x0089U || m == 0x0020U) && d == 0x227EU) {
            if (e1 == 0x2221U || info->total_size == 16U * 1024U * 1024U) {
                snprintf(info->chip_name, sizeof(info->chip_name), "JS28F128M29EWL%s", tag);
            } else {
                snprintf(info->chip_name, sizeof(info->chip_name), "Micron M29EW%s", tag);
            }
        } else if (d == 0x227EU) {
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
    uint16_t orig2
) {
    volatile uint16_t *base = GBA_ROM_U16;
    base[0] = 0x00F0U;
    bus_delay(32);

    base[c1] = 0x00AAU;
    base[c2] = 0x0055U;
    base[c1] = 0x0090U;
    bus_delay(64);

    uint16_t id0 = base[0];
    uint16_t id1 = base[1];
    uint16_t id2 = base[2];
    uint16_t ext1 = base[0x0EU];
    uint16_t ext2 = base[0x0FU];
    uint16_t ext1_s = base[0x1CU];
    uint16_t ext2_s = base[0x1EU];

    base[0] = 0x00F0U;
    bus_delay(48);

    bool shifted_227e = (id2 == 0x227EU && id1 != 0x227EU);
    uint16_t dev = shifted_227e ? id2 : id1;

    /* Instant match for Spansion / Micron / Macronix 0x227E (Burn2Slot signature!) */
    bool is_227e = (dev == 0x227EU);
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
        if (dev == 0x227EU) {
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
    nor_reset_all();
    base[cmd_off] = 0x0098U;
    bus_delay(64);

    uint32_t stride = 0U;
    if ((base[0x10U] & 0xFFU) == 'Q' && (base[0x11U] & 0xFFU) == 'R' && (base[0x12U] & 0xFFU) == 'Y') {
        stride = 1U;
    } else if ((base[0x20U] & 0xFFU) == 'Q' && (base[0x22U] & 0xFFU) == 'R' && (base[0x24U] & 0xFFU) == 'Y') {
        stride = 2U;
    }

    if (stride == 0U) {
        nor_reset_all();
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

    nor_reset_all();
    return true;
}

void slot2_probe_cart(Slot2CartInfo *info) {
    memset(info, 0, sizeof(*info));
    slot2_init_bus();

    info->bus_open_ok = s_gbacart_opened;
    info->exmem_val = REG_EXMEMCNT;

    volatile uint16_t *base = GBA_ROM_U16;
    nor_reset_all();

    uint16_t orig0 = base[0];
    uint16_t orig1 = base[1];
    uint16_t orig2 = base[2];
    uint16_t orig3 = base[3];
    info->raw_word0 = orig0;
    info->raw_word1 = orig1;

    /* Check if Slot-2 bus appears completely floating / empty */
    bool all_zero = (orig0 == 0x0000U && orig1 == 0x0000U && orig2 == 0x0000U && orig3 == 0x0000U);
    bool open_bus = (orig0 == 0x0000U && orig1 == 0x0001U && orig2 == 0x0002U && orig3 == 0x0003U);

    info->cart_present = !(all_zero || open_bus);
    info->total_size = 16U * 1024U * 1024U;
    info->sector_size = 128U * 1024U;
    info->write_buf_words = 1U;

    /* 1. Probe standard AMD / Spansion S29GL / Micron M29EW (0x0555 / 0x02AA) */
    probe_amd_pair(info, S2_FLASH_AMD_555, 0x0555U, 0x02AAU, orig0, orig1, orig2);

    /* 2. Probe shifted AMD / M29EW / AGB-E05-01 (0x0AAA / 0x0555 word = 0x1554 / 0x0AAA byte) */
    if (!info->writable) {
        probe_amd_pair(info, S2_FLASH_AMD_AAA, 0x0AAAU, 0x0555U, orig0, orig1, orig2);
    }

    /* 3. Probe shifted-A0 AMD / Spansion (0x0AAA / 0x0554 word = 0x1554 / 0x0AA8 byte) */
    if (!info->writable) {
        probe_amd_pair(info, S2_FLASH_AMD_AAA_554, 0x0AAAU, 0x0554U, orig0, orig1, orig2);
    }

    /* 4. Probe Intel / Sharp 28F (0x90 @ 0x0000) */
    if (!info->writable) {
        base[0] = 0x00FFU;
        bus_delay(32);
        base[0] = 0x0090U;
        bus_delay(64);
        uint16_t id0 = base[0];
        uint16_t id1 = base[1];
        uint16_t id2 = base[2];
        base[0] = 0x00FFU;
        bus_delay(48);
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

    /* 5. Probe SST / Legacy AMD (0x5555 / 0x2AAA) */
    if (!info->writable) {
        probe_amd_pair(info, S2_FLASH_AMD_5555, 0x5555U, 0x2AAAU, orig0, orig1, orig2);
    }

    /* 6. Query CFI (0x98 @ 0x0055 and 0x00AA) for exact capacity & as universal fallback detector! */
    uint16_t cfi_algo = 0;
    bool cfi_ok = false;
    if (info->kind == S2_FLASH_AMD_AAA || info->kind == S2_FLASH_AMD_AAA_554) {
        cfi_ok = probe_cfi_at(info, 0x00AAU, &cfi_algo);
        if (!cfi_ok) cfi_ok = probe_cfi_at(info, 0x0055U, &cfi_algo);
    } else {
        cfi_ok = probe_cfi_at(info, 0x0055U, &cfi_algo);
        if (!cfi_ok) cfi_ok = probe_cfi_at(info, 0x00AAU, &cfi_algo);
    }

    /* If Autoselect missed but CFI returned valid 'Q','R','Y', enable flashing from CFI algorithm! */
    if (!info->writable && cfi_ok) {
        info->cart_present = true;
        info->writable = true;
        if (cfi_algo == 0x0001U || cfi_algo == 0x0003U) {
            info->kind = S2_FLASH_INTEL;
        } else {
            info->kind = S2_FLASH_AMD_555;
        }
    }

    nor_reset_all();
    identify_chip_label(info);
    parse_gba_header(info);
}

bool slot2_erase_sector(const Slot2CartInfo *info, uint32_t byte_off) {
    if (!info->writable || byte_off >= info->total_size) return false;
    slot2_reassert_bus();
    volatile uint16_t *base = GBA_ROM_U16;
    volatile uint16_t *sec = base + (byte_off >> 1);

    if (info->kind == S2_FLASH_INTEL) {
        /* Unlock block + wait ready + Clear Status + Block Erase */
        sec[0] = 0x0060U;
        sec[0] = 0x00D0U;
        sec[0] = 0x0070U;
        intel_wait_ready(sec);
        sec[0] = 0x0050U;
        sec[0] = 0x0020U;
        sec[0] = 0x00D0U;
        bool ok = intel_wait_ready(sec);
        sec[0] = 0x0050U;
        sec[0] = 0x00FFU;
        bus_delay(32);
        return ok;
    } else {
        uint32_t c1, c2;
        amd_cmd_offsets(info->kind, &c1, &c2);
        base[c1] = 0x00AAU;
        base[c2] = 0x0055U;
        base[c1] = 0x0080U;
        base[c1] = 0x00AAU;
        base[c2] = 0x0055U;
        sec[0] = 0x0030U;
        bool ok = amd_wait_toggle(sec, 0xFFFFU);
        base[0] = 0x00F0U;
        bus_delay(32);
        return ok;
    }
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
        base[c1] = 0x00AAU;
        base[c2] = 0x0055U;
        base[c1] = 0x00A0U;
        dst[0] = val;
        bool ok = amd_wait_toggle(dst, val);
        if (!ok) {
            base[0] = 0x00F0U;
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

bool slot2_flash_gba_file(
    const Slot2CartInfo *info,
    const char *file_path,
    uint32_t file_size,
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
    uint32_t sec_size = info->sector_size > 0 ? info->sector_size : (128U * 1024U);
    uint32_t num_sectors = (file_size + sec_size - 1U) / sec_size;
    bool use_amd_buf = (is_amd_family(info->kind) && info->kind != S2_FLASH_AMD_5555 &&
                        info->write_buf_words >= 16U);
    uint32_t buf_words = use_amd_buf ? info->write_buf_words : 1U;

    /* Step 1: Erase required NOR sectors (0% -> 15%) */
    for (uint32_t s = 0; s < num_sectors; s++) {
        uint32_t off = s * sec_size;
        if (progress_cb) {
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
        slot2_reassert_bus();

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
        if (progress_cb) {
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
        slot2_reassert_bus();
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
        if (progress_cb) {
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

bool slot2_dump_rom_to_file(
    const char *out_path,
    uint32_t dump_size,
    Slot2ProgressFn progress_cb,
    char *err_out,
    int err_out_len
) {
    slot2_init_bus();
    FILE *fp = fopen(out_path, "wb");
    if (!fp) {
        snprintf(err_out, err_out_len, "No se pudo crear archivo en SD.");
        return false;
    }

    volatile uint16_t *rom16 = GBA_ROM_U16;
    uint32_t done = 0;
    while (done < dump_size) {
        slot2_reassert_bus();
        uint32_t remain = dump_size - done;
        uint32_t chunk = remain > sizeof(s_io_buf) ? sizeof(s_io_buf) : remain;
        uint16_t *dst = (uint16_t *)s_io_buf;
        uint32_t words = chunk >> 1;
        for (uint32_t i = 0; i < words; i++) {
            dst[i] = rom16[(done >> 1) + i];
        }
        if (fwrite(s_io_buf, 1, chunk, fp) != chunk) {
            fclose(fp);
            snprintf(err_out, err_out_len, "Error escribiendo SD (sin espacio?).");
            return false;
        }
        done += chunk;
        if (progress_cb) {
            int pct = (int)(((uint64_t)done * 100U) / dump_size);
            progress_cb(pct, "VOLCANDO ROM A MICROSD...", done, dump_size);
        }
    }

    fclose(fp);
    if (progress_cb) {
        progress_cb(100, "VOLCADO COMPLETADO AL 100%!", dump_size, dump_size);
    }
    return true;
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
    uint32_t sec_size = info->sector_size > 0 ? info->sector_size : (128U * 1024U);
    /*
     * Erase the safe batteryless save+backup window (0x00FA0000..0x00FDFFFF on 16 MB carts),
     * then attempt the top block (0x00FE0000) best-effort so WP#-locked M29EWL top blocks
     * never cause a false failure.
     */
    uint32_t safe_start = info->total_size - 0x60000U;
    uint32_t safe_len = 0x40000U;
    uint32_t safe_count = safe_len / sec_size;
    if (safe_count == 0) safe_count = 1;

    for (uint32_t i = 0; i < safe_count; i++) {
        uint32_t off = safe_start + i * sec_size;
        if (progress_cb) {
            progress_cb((int)((i * 80U) / safe_count), "BORRANDO SAVE NOR (0xFA-0xFD)...", i * sec_size, safe_len);
        }
        if (!slot2_erase_sector(info, off)) {
            nor_reset_read(info->kind);
            snprintf(err_out, err_out_len, "Error borrando 0x%06lX.", (unsigned long)off);
            return false;
        }
    }

    uint32_t top_off = info->total_size - sec_size;
    if (top_off >= safe_start + safe_len) {
        if (progress_cb) {
            progress_cb(90, "LIMPIANDO SECTOR FINAL...", safe_len, safe_len);
        }
        (void)slot2_erase_sector(info, top_off);
    }

    nor_reset_read(info->kind);
    if (progress_cb) {
        progress_cb(100, "PARTIDA NOR BORRADA OK!", safe_len, safe_len);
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
        slot2_reassert_bus();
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

bool slot2_restore_sram(const char *in_path, Slot2ProgressFn progress_cb, char *err_out, int err_out_len) {
    slot2_init_bus();
    FILE *fp = fopen(in_path, "rb");
    if (!fp) {
        snprintf(err_out, err_out_len, "No se pudo abrir .sav en SD.");
        return false;
    }
    volatile uint8_t *sram = GBA_SRAM_U8;
    uint32_t done = 0;
    while (done < SRAM_SIZE_BYTES) {
        size_t rd = fread(s_io_buf, 1, sizeof(s_io_buf), fp);
        if (rd == 0) break;
        slot2_reassert_bus();
        for (size_t i = 0; i < rd; i++) {
            sram[done + i] = s_io_buf[i];
        }
        done += (uint32_t)rd;
        if (progress_cb) {
            progress_cb((int)((done * 100U) / SRAM_SIZE_BYTES),
                        "RESTAURANDO SRAM EN SLOT-2...", done, SRAM_SIZE_BYTES);
        }
    }
    fclose(fp);
    return done > 0;
}
