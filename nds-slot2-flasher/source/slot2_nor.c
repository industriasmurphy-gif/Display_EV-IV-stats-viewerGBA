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

#define NOR_POLL_TIMEOUT 0x00800000U
#define SRAM_SIZE_BYTES  65536U

/* Chunk buffer for SD <-> Slot-2 streaming (32 KB fits comfortably in NDS 4 MB main RAM) */
static uint8_t s_io_buf[32768];

static inline void bus_delay(int cycles) {
    for (volatile int i = 0; i < cycles; i++) {
        __asm__ volatile("" ::: "memory");
    }
}

void slot2_init_bus(void) {
#ifdef USE_CALICO_GBACART
    static bool s_gbacart_opened = false;
    if (!s_gbacart_opened) {
        s_gbacart_opened = gbacartOpen();
    }
#else
    sysSetCartOwner(BUS_OWNER_ARM9);
#endif
    /* Conservative Slot-2 waitstates: SRAM=18 cycles (bits 0..1=3), ROM=10/6 cycles (bits 2..4=0) */
    REG_EXMEMCNT = (REG_EXMEMCNT & ~0x001FU) | 0x0003U;
    bus_delay(64);
}

static void nor_reset_read(Slot2FlashKind kind) {
    volatile uint16_t *base = GBA_ROM_U16;
    if (kind == S2_FLASH_INTEL) {
        base[0] = 0x0050U;
        base[0] = 0x00FFU;
    } else {
        base[0] = 0x00F0U;
    }
    bus_delay(32);
}

static bool amd_wait_toggle(volatile uint16_t *addr, uint16_t expected) {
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

static inline void amd_cmd_offsets(Slot2FlashKind kind, uint32_t *c1, uint32_t *c2) {
    if (kind == S2_FLASH_AMD_AAA) {
        *c1 = 0x0AAAU;
        *c2 = 0x0555U;
    } else if (kind == S2_FLASH_AMD_5555) {
        *c1 = 0x5555U;
        *c2 = 0x2AAAU;
    } else {
        *c1 = 0x0555U;
        *c2 = 0x02AAU;
    }
}

static void identify_chip_label(Slot2CartInfo *info) {
    uint16_t m = info->manf_id;
    uint16_t d = info->dev_id;
    uint16_t e1 = info->ext_id1;

    if (info->kind == S2_FLASH_AMD_555 || info->kind == S2_FLASH_AMD_AAA) {
        const char *tag = (info->kind == S2_FLASH_AMD_AAA) ? " AAA" : "";
        if ((m == 0x0089U || m == 0x0020U) && d == 0x227EU) {
            if (e1 == 0x2221U || info->total_size == 16U * 1024U * 1024U) {
                snprintf(info->chip_name, sizeof(info->chip_name), "JS28F128M29EWL%s", tag);
            } else {
                snprintf(info->chip_name, sizeof(info->chip_name), "Micron M29EW%s", tag);
            }
        } else if (m == 0x0001U && d == 0x227EU) {
            snprintf(info->chip_name, sizeof(info->chip_name), "Spansion S29GL%s", tag);
        } else if (m == 0x00C2U) {
            snprintf(info->chip_name, sizeof(info->chip_name), "Macronix MX29GL%s", tag);
        } else if (m == 0x0004U || m == 0x0020U) {
            snprintf(info->chip_name, sizeof(info->chip_name), "Fujitsu/ST M29W%s", tag);
        } else {
            snprintf(info->chip_name, sizeof(info->chip_name),
                     info->kind == S2_FLASH_AMD_AAA ? "NOR AMD 0xAAA/M29EW" : "NOR Flash AMD 0x555");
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

void slot2_probe_cart(Slot2CartInfo *info) {
    memset(info, 0, sizeof(*info));
    slot2_init_bus();

    volatile uint16_t *base = GBA_ROM_U16;
    base[0] = 0x00FFU;
    base[0] = 0x00F0U;
    bus_delay(48);

    uint16_t orig0 = base[0];
    uint16_t orig1 = base[1];

    /* Check if Slot-2 bus appears completely floating / empty */
    bool all_zero = (orig0 == 0x0000U && orig1 == 0x0000U && base[2] == 0x0000U && base[3] == 0x0000U);
    bool open_bus = (orig0 == 0x0000U && orig1 == 0x0001U && base[2] == 0x0002U && base[3] == 0x0003U);

    info->cart_present = !(all_zero || open_bus);
    info->total_size = 16U * 1024U * 1024U;
    info->sector_size = 128U * 1024U;
    info->write_buf_words = 1U;

    /* 1. Probe AMD / M29EW / Spansion / Macronix (0x555 / 0x2AA) FIRST (matches JS28F128M29EWL!) */
    base[0] = 0x00F0U;
    bus_delay(24);
    base[0x0555U] = 0x00AAU;
    base[0x02AAU] = 0x0055U;
    base[0x0555U] = 0x0090U;
    bus_delay(32);
    uint16_t id0 = base[0];
    uint16_t id1 = base[1];
    uint16_t ext1 = base[0x0EU];
    uint16_t ext2 = base[0x0FU];
    base[0] = 0x00F0U;
    bus_delay(32);

    if ((id0 != orig0 || id1 != orig1) && id0 != 0xFFFFU && id0 != 0x0000U) {
        info->cart_present = true;
        info->writable = true;
        info->kind = S2_FLASH_AMD_555;
        info->manf_id = id0;
        info->dev_id = id1;
        info->ext_id1 = ext1;
        info->ext_id2 = ext2;
    }

    /* 1b. Probe shifted AMD / M29EW (0x0AAA / 0x0555 word = 0x1554 / 0x0AAA byte, AGB-E05-01 clones) */
    if (!info->writable) {
        base[0] = 0x00F0U;
        bus_delay(24);
        base[0x0AAAU] = 0x00AAU;
        base[0x0555U] = 0x0055U;
        base[0x0AAAU] = 0x0090U;
        bus_delay(32);
        id0 = base[0];
        id1 = base[1];
        ext1 = base[0x0EU];
        ext2 = base[0x0FU];
        uint16_t id2 = base[2];
        base[0] = 0x00F0U;
        bus_delay(32);
        if ((id0 != orig0 || id1 != orig1) && id0 != 0xFFFFU && id0 != 0x0000U) {
            info->cart_present = true;
            info->writable = true;
            info->kind = S2_FLASH_AMD_AAA;
            info->manf_id = id0;
            info->dev_id = (id1 == orig1 && id2 != orig0) ? id2 : id1;
            info->ext_id1 = ext1;
            info->ext_id2 = ext2;
        }
    }

    /* 2. Probe Intel / Sharp 28F (0x90 @ 0x0000) */
    if (!info->writable) {
        base[0] = 0x00FFU;
        bus_delay(24);
        base[0] = 0x0090U;
        bus_delay(32);
        id0 = base[0];
        id1 = base[1];
        base[0] = 0x00FFU;
        bus_delay(32);
        if ((id0 != orig0 || id1 != orig1) && id0 != 0xFFFFU && id0 != 0x0000U &&
            (id0 == 0x0089U || id0 == 0x00B0U || id0 == 0x0020U || id0 == 0x0001U)) {
            info->cart_present = true;
            info->writable = true;
            info->kind = S2_FLASH_INTEL;
            info->manf_id = id0;
            info->dev_id = id1;
        }
    }

    /* 3. Probe SST / Legacy AMD (0x5555 / 0x2AAA) */
    if (!info->writable) {
        base[0] = 0x00F0U;
        bus_delay(24);
        base[0x5555U] = 0x00AAU;
        base[0x2AAAU] = 0x0055U;
        base[0x5555U] = 0x0090U;
        bus_delay(32);
        id0 = base[0];
        id1 = base[1];
        base[0] = 0x00F0U;
        bus_delay(32);
        if ((id0 != orig0 || id1 != orig1) && id0 != 0xFFFFU && id0 != 0x0000U) {
            info->cart_present = true;
            info->writable = true;
            info->kind = S2_FLASH_AMD_5555;
            info->manf_id = id0;
            info->dev_id = id1;
        }
    }

    /* 4. Query CFI (0x98 @ word 0x55 or 0xAA for shifted boards) to read exact capacity & write buffer */
    if (info->writable) {
        uint32_t cfi_addr = (info->kind == S2_FLASH_AMD_AAA) ? 0x00AAU : 0x0055U;
        nor_reset_read(info->kind);
        base[cfi_addr] = 0x0098U;
        bus_delay(32);
        uint16_t q = base[0x10U] & 0xFFU;
        uint16_t r = base[0x11U] & 0xFFU;
        uint16_t y = base[0x12U] & 0xFFU;
        uint32_t stride = 1U;
        if (!(q == 'Q' && r == 'R' && y == 'Y') && cfi_addr != 0x0055U) {
            /* Also try standard 0x0055 CFI query even on shifted boards */
            nor_reset_read(info->kind);
            base[0x0055U] = 0x0098U;
            bus_delay(32);
            q = base[0x10U] & 0xFFU;
            r = base[0x11U] & 0xFFU;
            y = base[0x12U] & 0xFFU;
        }
        if (!(q == 'Q' && r == 'R' && y == 'Y')) {
            q = base[0x20U] & 0xFFU;
            r = base[0x22U] & 0xFFU;
            y = base[0x24U] & 0xFFU;
            stride = 2U;
        }
        if (q == 'Q' && r == 'R' && y == 'Y') {
            info->cfi_valid = true;
            uint32_t size_pow = base[0x27U * stride] & 0xFFU;
            if (size_pow >= 18U && size_pow <= 25U) {
                info->total_size = 1U << size_pow;
            }
            uint32_t blk_units = (uint32_t)(base[0x2FU * stride] & 0xFFU) |
                                 ((uint32_t)(base[0x30U * stride] & 0xFFU) << 8);
            if (blk_units >= 16U && blk_units <= 2048U) {
                info->sector_size = blk_units * 256U;
            }
            /* Max multi-byte write buffer size = 2^N bytes (e.g. N=6 -> 64 bytes = 32 words on M29EW) */
            uint32_t buf_pow = base[0x2AU * stride] & 0xFFU;
            if (buf_pow >= 4U && buf_pow <= 10U) {
                uint32_t buf_bytes = 1U << buf_pow;
                uint32_t buf_words = buf_bytes >> 1;
                if (buf_words > 32U) buf_words = 32U; /* Cap safely at 32 halfwords (64 B) */
                info->write_buf_words = buf_words;
            }
        }
        nor_reset_read(info->kind);
    }

    identify_chip_label(info);
    parse_gba_header(info);
}

bool slot2_erase_sector(const Slot2CartInfo *info, uint32_t byte_off) {
    if (!info->writable || byte_off >= info->total_size) return false;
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

/* Fast AMD/M29EW Write-to-Buffer (32 words = 64 bytes per cycle on JS28F128M29EWL!) */
static bool amd_program_buffer(
    const Slot2CartInfo *info,
    uint32_t byte_off,
    const uint16_t *words,
    uint32_t count
) {
    if (count == 0) return true;
    /* Skip completely blank 0xFFFF buffers instantly */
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
    bool use_amd_buf = ((info->kind == S2_FLASH_AMD_555 || info->kind == S2_FLASH_AMD_AAA) &&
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
        /* Pad odd trailing byte with 0xFF */
        if ((chunk & 1U) != 0U) {
            s_io_buf[chunk++] = 0xFFU;
        }

        uint32_t words_in_chunk = chunk >> 1;
        const uint16_t *wptr = (const uint16_t *)s_io_buf;
        uint32_t wi = 0;

        while (wi < words_in_chunk) {
            uint32_t cur_byte_off = written + (wi << 1);
            if (use_amd_buf) {
                /* Keep buffered write inside same aligned write-buffer page */
                uint32_t page_mask = (buf_words << 1) - 1U;
                uint32_t words_to_page_end = ((buf_words << 1) - (cur_byte_off & page_mask)) >> 1;
                uint32_t cnt = words_in_chunk - wi;
                if (cnt > words_to_page_end) cnt = words_to_page_end;
                if (cnt > buf_words) cnt = buf_words;

                if (!amd_program_buffer(info, cur_byte_off, &wptr[wi], cnt)) {
                    /* Automatic fallback to word-by-word if chip rejects buffered write */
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

    /* Best-effort erase of legacy top sector (e.g. 0x00FE0000) if not WP#-protected */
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
