#include "cart_diagnostics.h"

#include <nds.h>
#include <stdio.h>
#include <string.h>

#if defined(__has_include)
#  if __has_include(<calico/nds/ntrcard.h>)
#    define USE_CALICO_NTRCARD 1
#  endif
#endif

#define GBA_ROM_U8    ((volatile uint8_t *)0x08000000U)
#define GBA_ROM_U16   ((volatile uint16_t *)0x08000000U)
#define GBA_SRAM_U8   ((volatile uint8_t *)0x0A000000U)

/* GBA Cartridge GPIO Registers (Seiko S-3511A RTC interface) */
#define GBA_GPIO_DATA (*(volatile uint16_t *)0x080000C4U)
#define GBA_GPIO_DIR  (*(volatile uint16_t *)0x080000C6U)
#define GBA_GPIO_CNT  (*(volatile uint16_t *)0x080000C8U)

/* Official 156-byte GBA compressed Nintendo boot logo (0x04..0x9F) */
static const uint8_t GBA_NINTENDO_LOGO[156] = {
    0x24, 0xFF, 0xAE, 0x51, 0x69, 0x9A, 0xA2, 0x21, 0x3D, 0x84, 0x82, 0x0A, 0x84, 0xE4, 0x09, 0xAD,
    0x11, 0x24, 0x8B, 0x98, 0xC0, 0x81, 0x7F, 0x21, 0xA3, 0x52, 0xBE, 0x19, 0x93, 0x09, 0xCE, 0x20,
    0x10, 0x46, 0x4A, 0x4A, 0xF8, 0x27, 0x31, 0xEC, 0x58, 0xC7, 0xE8, 0x33, 0x82, 0xE3, 0xCE, 0xBF,
    0x85, 0xF4, 0xDF, 0x94, 0xCE, 0x4B, 0x09, 0xC1, 0x94, 0x56, 0x8A, 0xC0, 0x13, 0x72, 0xA7, 0xFC,
    0x9F, 0x84, 0x4D, 0x73, 0xA3, 0xCA, 0x9A, 0x61, 0x58, 0x97, 0xA3, 0x27, 0xFC, 0x03, 0x98, 0x76,
    0x23, 0x1D, 0xC7, 0x61, 0x03, 0x04, 0xAE, 0x56, 0xBF, 0x38, 0x84, 0x00, 0x40, 0xA7, 0x0E, 0xFD,
    0xFF, 0x52, 0xFE, 0x03, 0x6F, 0x95, 0x30, 0xF1, 0x97, 0xFB, 0xC0, 0x85, 0x60, 0xD6, 0x80, 0x25,
    0xA9, 0x63, 0xBE, 0x03, 0x01, 0x4E, 0x38, 0xE2, 0xF9, 0xA2, 0x34, 0xFF, 0xBB, 0x3E, 0x03, 0x44,
    0x78, 0x00, 0x90, 0xCB, 0x88, 0x11, 0x3A, 0x94, 0x65, 0xC0, 0x7C, 0x63, 0x87, 0xF0, 0x3C, 0xAF,
    0xD6, 0x25, 0xE4, 0x8B, 0x38, 0x0A, 0xAC, 0x72, 0x21, 0xD4, 0xF8, 0x07
};

static inline void diag_delay(int cycles) {
    for (volatile int i = 0; i < cycles; i++) {
        __asm__ volatile("" ::: "memory");
    }
}

static void add_alert(CartDiagReport *rep, const char *msg) {
    if (!rep || !msg || rep->alert_count >= DIAG_MAX_ALERTS) return;
    snprintf(rep->alerts[rep->alert_count], DIAG_ALERT_LEN, "%.*s", DIAG_ALERT_LEN - 1, msg);
    rep->alert_count++;
}

static uint16_t calc_nds_crc16(const uint8_t *data, size_t len) {
    uint16_t crc = 0xFFFFU;
    for (size_t i = 0; i < len; i++) {
        crc ^= data[i];
        for (int b = 0; b < 8; b++) {
            if (crc & 1U) {
                crc = (uint16_t)((crc >> 1) ^ 0xA001U);
            } else {
                crc >>= 1;
            }
        }
    }
    return crc;
}

static bool is_known_rtc_game(const char *game_id) {
    if (!game_id || strlen(game_id) < 3) return false;
    /* Pokemon Ruby (AXV*), Sapphire (AXP*), Emerald (BPE*), Boktai (U3I/U32/U33), Sennen Kazoku */
    if (strncmp(game_id, "AXV", 3) == 0) return true;
    if (strncmp(game_id, "AXP", 3) == 0) return true;
    if (strncmp(game_id, "BPE", 3) == 0) return true;
    if (strncmp(game_id, "U3I", 3) == 0) return true;
    if (strncmp(game_id, "U32", 3) == 0) return true;
    if (strncmp(game_id, "U33", 3) == 0) return true;
    if (strncmp(game_id, "BKA", 3) == 0) return true;
    return false;
}

static bool is_known_gen3_pokemon(const char *game_id) {
    if (!game_id || strlen(game_id) < 3) return false;
    return (strncmp(game_id, "AXV", 3) == 0 ||
            strncmp(game_id, "AXP", 3) == 0 ||
            strncmp(game_id, "BPE", 3) == 0 ||
            strncmp(game_id, "BPR", 3) == 0 ||
            strncmp(game_id, "BPG", 3) == 0);
}

/* Estimate real GBA ROM size by checking mirror boundaries at 4MB, 8MB, 16MB */
static uint32_t detect_gba_rom_mirror_size(const Slot2CartInfo *s2) {
    volatile uint8_t *rom = GBA_ROM_U8;
    uint8_t base_sig[32];
    for (int i = 0; i < 32; i++) {
        base_sig[i] = rom[0xA0 + i];
    }

    const uint32_t probes[3] = {
        4U * 1024U * 1024U,
        8U * 1024U * 1024U,
        16U * 1024U * 1024U
    };

    for (int p = 0; p < 3; p++) {
        uint32_t off = probes[p];
        bool same_as_zero = true;
        for (int i = 0; i < 32; i++) {
            if (rom[off + 0xA0 + i] != base_sig[i]) {
                same_as_zero = false;
                break;
            }
        }
        if (same_as_zero) {
            return off;
        }

        /* Only treat boundary as empty ROM if 4 spread probes across the upper region are all 0xFF */
        bool region_all_ff = true;
        uint32_t step = off >> 2;
        for (int s = 0; s < 4 && region_all_ff; s++) {
            uint32_t base = off + (uint32_t)s * step + 0xA0U;
            if (base + 32U >= 32U * 1024U * 1024U) break;
            for (int i = 0; i < 32; i++) {
                if (rom[base + i] != 0xFFU) {
                    region_all_ff = false;
                    break;
                }
            }
        }
        if (region_all_ff) {
            return off;
        }
    }
    if (s2 && s2->total_size > 0 && s2->total_size <= 32U * 1024U * 1024U) {
        return s2->total_size;
    }
    return 32U * 1024U * 1024U;
}

/* Fast scan of GBA ROM for Nintendo SDK save type marker strings */
static void scan_gba_sdk_save_string(uint32_t scan_limit, char *out_str, size_t out_len) {
    static const char *MARKERS[6] = {
        "FLASH1M_V",
        "FLASH512_V",
        "FLASH_V",
        "SRAM_F_V",
        "SRAM_V",
        "EEPROM_V"
    };
    snprintf(out_str, out_len, "NONE");
    if (scan_limit > 16U * 1024U * 1024U) scan_limit = 16U * 1024U * 1024U;
    if (scan_limit < 0x1000U) return;

    volatile uint8_t *rom = GBA_ROM_U8;
    /* GBA SDK save markers are 4-byte aligned in official and patched ROMs */
    for (uint32_t off = 0x200U; off + 16U < scan_limit; off += 4U) {
        uint8_t c0 = rom[off];
        if (c0 != 'F' && c0 != 'S' && c0 != 'E') continue;
        for (int m = 0; m < 6; m++) {
            const char *pat = MARKERS[m];
            size_t plen = strlen(pat);
            bool match = true;
            for (size_t k = 0; k < plen; k++) {
                if (rom[off + k] != (uint8_t)pat[k]) {
                    match = false;
                    break;
                }
            }
            if (match) {
                size_t len = 0;
                while (len + 1 < out_len && len < 16U) {
                    uint8_t ch = rom[off + len];
                    if (ch < 0x20 || ch > 0x7E) break;
                    out_str[len++] = (char)ch;
                }
                out_str[len] = '\0';
                return;
            }
        }
    }
}

/* Check tail NOR sectors (16MB tail 0xFA0000..0xFEFFFF and 32MB tail if applicable) */
static void inspect_nor_tail_save_sectors(CartDiagReport *rep, uint32_t chip_size) {
    rep->nor_tail_has_save_data = false;
    rep->nor_tail_has_pkmn_magic = false;
    if (chip_size < 0x00100000U) return;

    volatile uint8_t *rom = GBA_ROM_U8;
    uint32_t tail_bases[6];
    int tail_count = 0;

    if (chip_size >= 16U * 1024U * 1024U) {
        tail_bases[tail_count++] = 0x0FA0000U;
        tail_bases[tail_count++] = 0x0FC0000U;
        tail_bases[tail_count++] = 0x0FE0000U;
    }
    if (chip_size >= 32U * 1024U * 1024U) {
        tail_bases[tail_count++] = 0x1FA0000U;
        tail_bases[tail_count++] = 0x1FC0000U;
        tail_bases[tail_count++] = 0x1FE0000U;
    } else if (tail_count == 0) {
        tail_bases[tail_count++] = chip_size - 0x40000U;
        tail_bases[tail_count++] = chip_size - 0x20000U;
    }

    for (int t = 0; t < tail_count; t++) {
        uint32_t base = tail_bases[t];
        int non_ff = 0;
        for (uint32_t off = 0; off < 0x20000U; off += 0x1000U) {
            for (int k = 0; k < 16; k++) {
                uint8_t b = rom[base + off + k];
                if (b != 0xFFU && b != 0x00U) non_ff++;
            }
            uint32_t sig = (uint32_t)rom[base + off + 0xFF8U] |
                           ((uint32_t)rom[base + off + 0xFF9U] << 8) |
                           ((uint32_t)rom[base + off + 0xFFAU] << 16) |
                           ((uint32_t)rom[base + off + 0xFFBU] << 24);
            if (sig == 0x08012025U) {
                rep->nor_tail_has_pkmn_magic = true;
                rep->nor_tail_has_save_data = true;
            }
        }
        if (non_ff >= 8) {
            rep->nor_tail_has_save_data = true;
        }
    }
}

/* Safe, non-destructive probe of Slot-2 save chip at 0x0A000000 (Flash 1M/512K vs SRAM/FRAM) */
static void probe_gba_save_hardware(CartDiagReport *rep) {
    volatile uint8_t *sram = GBA_SRAM_U8;

    /* 1. Probe GBA Dedicated Save Flash (512K / 1M) via JEDEC ID command at 0x0A005555/2AAA */
    uint8_t orig0 = sram[0x0000U];
    uint8_t orig1 = sram[0x0001U];

    sram[0x5555U] = 0xAAU;
    sram[0x2AAAU] = 0x55U;
    sram[0x5555U] = 0x90U;
    diag_delay(128);
    uint8_t manf = sram[0x0000U];
    uint8_t dev  = sram[0x0001U];

    /* Cleanly exit Flash ID mode */
    sram[0x5555U] = 0xAAU;
    sram[0x2AAAU] = 0x55U;
    sram[0x5555U] = 0xF0U;
    sram[0x0000U] = 0xF0U;
    diag_delay(128);

    bool flash_id_matched = false;
    if ((manf == 0xC2U && dev == 0x09U) || (manf == 0x62U && dev == 0x13U)) {
        rep->save_hw = DIAG_SAVE_HW_FLASH1M;
        rep->flash_save_manf = manf;
        rep->flash_save_dev = dev;
        snprintf(rep->save_hw_label, sizeof(rep->save_hw_label),
                 (manf == 0xC2U) ? "Flash 1M (Macronix 128KB)" : "Flash 1M (Sanyo 128KB)");
        flash_id_matched = true;
    } else if ((manf == 0xBFU && dev == 0xD4U) ||
               (manf == 0xC2U && dev == 0x1CU) ||
               (manf == 0x32U && dev == 0x1BU) ||
               (manf == 0x1FU && dev == 0x3DU)) {
        rep->save_hw = DIAG_SAVE_HW_FLASH512;
        rep->flash_save_manf = manf;
        rep->flash_save_dev = dev;
        snprintf(rep->save_hw_label, sizeof(rep->save_hw_label), "Flash 512K (64KB Chip)");
        flash_id_matched = true;
    }

    if (flash_id_matched) {
        return;
    }

    /* Restore bytes 0/1 if writing 0xF0 touched an SRAM chip (keep SRAM intact!) */
    if (sram[0x0000U] != orig0) {
        sram[0x0000U] = orig0;
    }
    if (sram[0x0001U] != orig1) {
        sram[0x0001U] = orig1;
    }

    /* 2. Non-destructive SRAM / FRAM retention test at 0x0A007FFF (saves & restores exact byte) */
    uint8_t saved_tail = sram[0x7FFFU];
    uint8_t test_val = (uint8_t)(saved_tail ^ 0x5AU);
    sram[0x7FFFU] = test_val;
    diag_delay(64);
    uint8_t rb = sram[0x7FFFU];
    /* Immediately restore original byte */
    sram[0x7FFFU] = saved_tail;
    diag_delay(64);

    if (rb == test_val) {
        rep->sram_retains_data = true;
        /* Distinguish 32 KB vs 64 KB SRAM via mirror test at 0x7FFF vs 0xFFFF */
        uint8_t hi_orig = sram[0xFFFFU];
        uint8_t lo_probe = (uint8_t)(saved_tail ^ 0xA5U);
        sram[0x7FFFU] = lo_probe;
        diag_delay(32);
        bool mirrored_32k = (sram[0xFFFFU] == lo_probe && hi_orig == saved_tail);
        sram[0x7FFFU] = saved_tail;
        sram[0xFFFFU] = hi_orig;
        diag_delay(32);

        if (mirrored_32k) {
            rep->save_hw = DIAG_SAVE_HW_SRAM_32K;
            snprintf(rep->save_hw_label, sizeof(rep->save_hw_label), "SRAM / FRAM 32KB (Chip)");
        } else {
            rep->save_hw = DIAG_SAVE_HW_SRAM_64K;
            snprintf(rep->save_hw_label, sizeof(rep->save_hw_label), "SRAM / FRAM 64KB (Chip)");
        }
        return;
    }

    /* 3. Check if SDK indicates EEPROM (uses ROM bus DMA serial protocol, not 0x0A000000) */
    if (strncmp(rep->sdk_save_str, "EEPROM", 6) == 0 && !rep->s2_info.writable) {
        rep->save_hw = DIAG_SAVE_HW_EEPROM;
        snprintf(rep->save_hw_label, sizeof(rep->save_hw_label), "EEPROM (Serial ROM Bus)");
        return;
    }

    rep->save_hw = DIAG_SAVE_HW_NONE;
    snprintf(rep->save_hw_label, sizeof(rep->save_hw_label), "Sin chip dedicado en 0x0A");
}

/* ---- Independent Seiko S-3511A RTC GPIO Bit-Bang Probing (0x080000C4..C8) ---- */
static void rtc_write_byte_msb(uint8_t val) {
    GBA_GPIO_DIR = 0x07U; /* SCK=out, SIO=out, CS=out */
    for (int i = 7; i >= 0; i--) {
        uint16_t bit = (uint16_t)(((val >> i) & 1U) << 1);
        GBA_GPIO_DATA = (uint16_t)(0x04U | bit);        /* CS=1, SCK=0, SIO=bit */
        diag_delay(24);
        GBA_GPIO_DATA = (uint16_t)(0x04U | 0x01U | bit);/* CS=1, SCK=1, SIO=bit */
        diag_delay(24);
    }
}

static uint8_t rtc_read_byte_lsb(void) {
    GBA_GPIO_DIR = 0x05U; /* SCK=out, SIO=in, CS=out */
    uint8_t val = 0;
    for (int i = 0; i < 8; i++) {
        GBA_GPIO_DATA = 0x04U; /* CS=1, SCK=0 */
        diag_delay(24);
        GBA_GPIO_DATA = 0x05U; /* CS=1, SCK=1 */
        diag_delay(24);
        uint16_t d = GBA_GPIO_DATA;
        if (d & 0x02U) {
            val |= (uint8_t)(1U << i);
        }
    }
    return val;
}

static bool is_valid_bcd(uint8_t b, int min_v, int max_v) {
    int hi = (b >> 4) & 0x0F;
    int lo = b & 0x0F;
    if (hi > 9 || lo > 9) return false;
    int v = hi * 10 + lo;
    return (v >= min_v && v <= max_v);
}

static int bcd_to_int(uint8_t b) {
    return ((b >> 4) & 0x0F) * 10 + (b & 0x0F);
}

static void probe_gba_rtc_hardware(CartDiagReport *rep) {
    rep->rtc_raw_status = 0xFFU;
    snprintf(rep->rtc_time_str, sizeof(rep->rtc_time_str), "--");

    /* Read baseline ROM words at 0xC4/C6/C8 before enabling GPIO */
    uint16_t rom_c6 = GBA_GPIO_DIR;
    uint16_t rom_c8 = GBA_GPIO_CNT;

    /* Enable GPIO read+write */
    GBA_GPIO_CNT = 0x0001U;
    GBA_GPIO_DIR = 0x0007U;
    GBA_GPIO_DATA = 0x0001U; /* CS=0, SCK=1 */
    diag_delay(64);
    DC_InvalidateRange((void *)0x080000C0U, 32U);

    uint16_t cnt_rb = GBA_GPIO_CNT;
    uint16_t dir_rb = GBA_GPIO_DIR;

    /* If 0xC8 and 0xC6 did not switch to GPIO registers, PCB has NO GPIO/RTC hardware */
    if ((cnt_rb & 0x0001U) == 0U || (cnt_rb == rom_c8 && dir_rb == rom_c6 && rom_c8 != 0x0001U)) {
        GBA_GPIO_CNT = 0x0000U;
        rep->rtc_status = DIAG_RTC_ABSENT;
        snprintf(rep->rtc_label, sizeof(rep->rtc_label), "AUSENTE (Sin hardware GPIO/RTC)");
        return;
    }

    /* Transaction 1: Read S-3511A Status Register (cmd 0x63) */
    GBA_GPIO_DIR = 0x07U;
    GBA_GPIO_DATA = 0x01U; /* CS=0, SCK=1 */
    diag_delay(32);
    GBA_GPIO_DATA = 0x05U; /* CS=1, SCK=1 */
    diag_delay(32);
    rtc_write_byte_msb(0x63U);
    uint8_t st = rtc_read_byte_lsb();
    GBA_GPIO_DIR = 0x07U;
    GBA_GPIO_DATA = 0x01U; /* CS=0 */
    diag_delay(48);

    /* Transaction 2: Read S-3511A Date & Time (cmd 0x65, 7 BCD bytes) */
    GBA_GPIO_DATA = 0x05U; /* CS=1, SCK=1 */
    diag_delay(32);
    rtc_write_byte_msb(0x65U);
    uint8_t dt[7];
    for (int i = 0; i < 7; i++) {
        dt[i] = rtc_read_byte_lsb();
    }
    GBA_GPIO_DIR = 0x07U;
    GBA_GPIO_DATA = 0x01U; /* CS=0 */
    GBA_GPIO_CNT = 0x0000U; /* Restore ROM mapping */
    diag_delay(48);

    rep->rtc_raw_status = st;

    bool all_ff = (st == 0xFFU && dt[0] == 0xFFU && dt[1] == 0xFFU);
    bool all_00 = (st == 0x00U && dt[0] == 0x00U && dt[1] == 0x00U && dt[2] == 0x00U);
    uint8_t hr_bcd = (uint8_t)(dt[4] & 0x3FU);
    bool bcd_ok = is_valid_bcd(dt[0], 0, 99) &&
                  is_valid_bcd(dt[1], 1, 12) &&
                  is_valid_bcd(dt[2], 1, 31) &&
                  is_valid_bcd(hr_bcd, 0, 23) &&
                  is_valid_bcd(dt[5], 0, 59) &&
                  is_valid_bcd(dt[6], 0, 59);

    if (all_ff || (!bcd_ok && all_00)) {
        rep->rtc_status = DIAG_RTC_INACCESSIBLE;
        snprintf(rep->rtc_label, sizeof(rep->rtc_label), "INACCESIBLE / NO RESPONDE");
        return;
    }

    if (bcd_ok) {
        snprintf(rep->rtc_time_str, sizeof(rep->rtc_time_str), "20%02d-%02d-%02d %02d:%02d:%02d",
                 bcd_to_int(dt[0]), bcd_to_int(dt[1]), bcd_to_int(dt[2]),
                 bcd_to_int(hr_bcd), bcd_to_int(dt[5]), bcd_to_int(dt[6]));
    }

    if ((st & 0x80U) != 0U) {
        rep->rtc_status = DIAG_RTC_BATTERY_DEAD;
        snprintf(rep->rtc_label, sizeof(rep->rtc_label), "PRESENTE - PILA AGOTADA (ST:%02X)", st);
    } else if (bcd_ok) {
        rep->rtc_status = DIAG_RTC_PRESENT_OK;
        snprintf(rep->rtc_label, sizeof(rep->rtc_label), "PRESENTE Y FUNCIONAL (S-3511A)");
    } else {
        rep->rtc_status = DIAG_RTC_INACCESSIBLE;
        snprintf(rep->rtc_label, sizeof(rep->rtc_label), "INACCESIBLE (BCD INVALIDO)");
    }
}

static void run_slot2_gba_diag(CartDiagReport *rep, const Slot2CartInfo *existing_s2) {
    if (existing_s2 && existing_s2->cart_present) {
        rep->s2_info = *existing_s2;
    } else {
        slot2_probe_cart(&rep->s2_info);
    }

    if (!rep->s2_info.cart_present) {
        return;
    }

    rep->detected_slot = DIAG_SLOT_2_GBA;
    rep->cart_present = true;

    volatile uint8_t *rom = GBA_ROM_U8;

    /* 1. Header fields & checksum */
    snprintf(rep->title, sizeof(rep->title), "%s", rep->s2_info.rom_title);
    snprintf(rep->game_id, sizeof(rep->game_id), "%s", rep->s2_info.rom_code);
    for (int i = 0; i < 2; i++) {
        uint8_t c = rom[0xB0 + i];
        rep->maker_code[i] = (c >= 0x20 && c <= 0x7E) ? (char)c : '?';
    }
    rep->maker_code[2] = '\0';
    rep->gba_fixed_96 = rom[0xB2];
    rep->rom_version = rom[0xBC];
    rep->gba_chk_stored = rom[0xBD];

    uint8_t chk = 0;
    for (int i = 0xA0; i <= 0xBC; i++) {
        chk = (uint8_t)(chk - rom[i]);
    }
    chk = (uint8_t)(chk - 0x19U);
    rep->gba_chk_calc = chk;
    rep->checksum_ok = (rep->gba_fixed_96 == 0x96U && rep->gba_chk_calc == rep->gba_chk_stored);

    /* Verify full 156-byte official Nintendo compressed logo (0x04..0x9F) */
    bool logo_ok = true;
    for (int i = 0; i < 156; i++) {
        if (rom[0x04 + i] != GBA_NINTENDO_LOGO[i]) {
            logo_ok = false;
            break;
        }
    }
    rep->nintendo_logo_ok = logo_ok;
    rep->rom_header_valid = (rep->checksum_ok && rep->nintendo_logo_ok);

    /* 2. ROM type & estimated size */
    rep->rom_est_size = detect_gba_rom_mirror_size(&rep->s2_info);
    if (rep->s2_info.writable) {
        snprintf(rep->rom_type_str, sizeof(rep->rom_type_str), "NOR Regrabable (%.21s)", rep->s2_info.chip_name);
        rep->is_repro_likely = true;
    } else {
        snprintf(rep->rom_type_str, sizeof(rep->rom_type_str), "Mask ROM / Solo Lectura");
    }

    /* 3. SDK save marker & physical save hardware probe */
    scan_gba_sdk_save_string(rep->rom_est_size, rep->sdk_save_str, sizeof(rep->sdk_save_str));
    probe_gba_save_hardware(rep);
    if (rep->s2_info.writable) {
        inspect_nor_tail_save_sectors(rep, rep->s2_info.total_size);
    }

    /* 4. Critical distinction: Dedicated Save Chip vs Save-in-ROM (.gba Repro) */
    bool sdk_expects_flash1m = (strncmp(rep->sdk_save_str, "FLASH1M", 7) == 0);
    bool sdk_expects_sram = (strncmp(rep->sdk_save_str, "SRAM", 4) == 0);

    if (rep->s2_info.writable && rep->save_hw == DIAG_SAVE_HW_NONE) {
        rep->storage_mode = DIAG_STORAGE_IN_ROM_REPRO;
        snprintf(rep->storage_label, sizeof(rep->storage_label), "EN ROM (.GBA / Repro Sin Pila)");
        rep->is_repro_likely = true;
    } else if (rep->s2_info.writable &&
               (rep->save_hw == DIAG_SAVE_HW_SRAM_32K || rep->save_hw == DIAG_SAVE_HW_SRAM_64K) &&
               (rep->nor_tail_has_pkmn_magic || (!sdk_expects_sram && is_known_gen3_pokemon(rep->game_id)))) {
        /* Some repros have an unpowered SRAM footprint or active batteryless patch inside NOR */
        if (rep->nor_tail_has_pkmn_magic) {
            rep->storage_mode = DIAG_STORAGE_IN_ROM_REPRO;
            snprintf(rep->storage_label, sizeof(rep->storage_label), "EN ROM (.GBA / Parche Batteryless)");
        } else {
            rep->storage_mode = DIAG_STORAGE_SRAM_PATCHED;
            snprintf(rep->storage_label, sizeof(rep->storage_label), "Chip SRAM (Repro parcheado con pila)");
        }
        rep->is_repro_likely = true;
    } else if (rep->save_hw == DIAG_SAVE_HW_FLASH1M ||
               rep->save_hw == DIAG_SAVE_HW_FLASH512 ||
               rep->save_hw == DIAG_SAVE_HW_SRAM_32K ||
               rep->save_hw == DIAG_SAVE_HW_SRAM_64K ||
               rep->save_hw == DIAG_SAVE_HW_EEPROM) {
        rep->storage_mode = DIAG_STORAGE_DEDICATED;
        snprintf(rep->storage_label, sizeof(rep->storage_label), "Chip dedicado (%.26s)", rep->save_hw_label);
    } else {
        rep->storage_mode = DIAG_STORAGE_NO_SAVE_HW;
        snprintf(rep->storage_label, sizeof(rep->storage_label), "Sin chip de guardado detectado");
    }

    /* 5. Independent RTC Hardware Probe (Seiko S-3511A over GBA GPIO) */
    rep->game_uses_rtc = is_known_rtc_game(rep->game_id);
    probe_gba_rtc_hardware(rep);

    /* 6. Alerts, Repro Diagnostics & Actionable Patching Guidance */
    if (!rep->checksum_ok) {
        add_alert(rep, "ALERTA: Checksum de cabecera GBA invalido (posible mal contacto/ROM corrupta).");
    }
    if (!rep->nintendo_logo_ok) {
        add_alert(rep, "ALERTA: Logo Nintendo GBA alterado o no valido.");
    }
    if (rep->s2_info.writable) {
        add_alert(rep, "REPRO DETECTADO: Memoria NOR Flash regrabable en Slot-2.");
    }
    if (rep->storage_mode == DIAG_STORAGE_IN_ROM_REPRO) {
        add_alert(rep, "GUARDADO EN ROM (.GBA): Sin chip Flash/SRAM; guarda en sectores NOR.");
    } else if (rep->storage_mode == DIAG_STORAGE_SRAM_PATCHED ||
               (sdk_expects_flash1m && (rep->save_hw == DIAG_SAVE_HW_SRAM_32K || rep->save_hw == DIAG_SAVE_HW_SRAM_64K))) {
        add_alert(rep, "GUARDADO INCONSISTENTE: ROM espera Flash 1M pero placa usa SRAM (pila).");
    } else if (rep->storage_mode == DIAG_STORAGE_NO_SAVE_HW) {
        add_alert(rep, "ALERTA: No responde memoria de guardado en 0x0A000000 (bateria/repro).");
    }

    if (rep->rtc_status == DIAG_RTC_BATTERY_DEAD) {
        add_alert(rep, "RTC DETENIDO: Chip RTC presente pero pila agotada (eventos reloj parados).");
    } else if (rep->game_uses_rtc && (rep->rtc_status == DIAG_RTC_ABSENT || rep->rtc_status == DIAG_RTC_INACCESSIBLE)) {
        add_alert(rep, "SIN RTC EN PLACA: Juego requiere RTC (Rubi/Zafiro/Esmeralda) pero falta.");
    }

    /* Practical advice for flashing .gba ROMs onto this specific cartridge */
    if (rep->storage_mode == DIAG_STORAGE_IN_ROM_REPRO) {
        snprintf(rep->advice_line1, sizeof(rep->advice_line1),
                 "Grabar .gba: Aplica parche Batteryless (Save-in-ROM) compatible con NOR.");
        if (rep->game_uses_rtc && rep->rtc_status != DIAG_RTC_PRESENT_OK) {
            snprintf(rep->advice_line2, sizeof(rep->advice_line2),
                     "RTC ausente: Incluye parche No-RTC para evitar aviso de pila interna.");
        } else {
            snprintf(rep->advice_line2, sizeof(rep->advice_line2),
                     "Respaldo de partida: Usa VOLCAR 16MB (el save vive dentro del .gba).");
        }
        snprintf(rep->summary, sizeof(rep->summary),
                 "Cartucho GBA Repro NOR (Guardado en ROM / RTC %s)",
                 rep->rtc_status == DIAG_RTC_PRESENT_OK ? "OK" : "Ausente");
    } else if (rep->storage_mode == DIAG_STORAGE_SRAM_PATCHED) {
        snprintf(rep->advice_line1, sizeof(rep->advice_line1),
                 "Grabar .gba: Si PCB tiene pila usa parche SRAM 64KB; sin pila usa Batteryless.");
        snprintf(rep->advice_line2, sizeof(rep->advice_line2),
                 "Respaldo de partida: Usa pestana SAVES (.sav 64KB en /murphysync/saves/).");
        snprintf(rep->summary, sizeof(rep->summary),
                 "Cartucho GBA Repro con SRAM (%s)", rep->s2_info.chip_name);
    } else if (rep->storage_mode == DIAG_STORAGE_DEDICATED && !rep->s2_info.writable) {
        snprintf(rep->advice_line1, sizeof(rep->advice_line1),
                 "Cartucho original / Mask ROM (solo lectura, no regrabable en Slot-2).");
        snprintf(rep->advice_line2, sizeof(rep->advice_line2),
                 rep->rtc_status == DIAG_RTC_BATTERY_DEAD
                     ? "Cambia la pila CR1616 si deseas restaurar eventos del reloj RTC."
                     : "Hardware oficial saludable. Puedes volcar ROM en /murphysync/volcados/.");
        snprintf(rep->summary, sizeof(rep->summary),
                 "Cartucho GBA Original / Dedicado (%s)", rep->save_hw_label);
    } else {
        snprintf(rep->advice_line1, sizeof(rep->advice_line1),
                 "Verifica limpieza de pines del cartucho y re-escanea Slot-2.");
        snprintf(rep->advice_line2, sizeof(rep->advice_line2),
                 "Si es repro Spansion 227E, revisa diagnostico NOR en CONF.");
        snprintf(rep->summary, sizeof(rep->summary),
                 "Cartucho GBA detectado con anomalias (%d alertas)", rep->alert_count);
    }
}

static void run_slot1_nds_diag(CartDiagReport *rep) {
    uint8_t hdr[512];
    memset(hdr, 0, sizeof(hdr));

#pragma GCC diagnostic push
#pragma GCC diagnostic ignored "-Wdeprecated-declarations"
    sysSetCardOwner(BUS_OWNER_ARM9);
#pragma GCC diagnostic pop
    diag_delay(64);
    cardReadHeader(hdr);

    /* Check if Slot-1 returned empty/open-bus (all 0x00 or all 0xFF) */
    bool all_00 = true;
    bool all_ff = true;
    for (int i = 0; i < 32; i++) {
        if (hdr[i] != 0x00U) all_00 = false;
        if (hdr[i] != 0xFFU) all_ff = false;
    }
    if (all_00 || all_ff) {
        return;
    }

    rep->detected_slot = DIAG_SLOT_1_NDS;
    rep->cart_present = true;

    /* Parse NDS header (0x00..0x15F) */
    int tlen = 0;
    for (int i = 0; i < 12; i++) {
        uint8_t c = hdr[i];
        if (c >= 0x20 && c <= 0x7E) rep->title[tlen++] = (char)c;
        else if (c == 0) break;
    }
    rep->title[tlen] = '\0';
    if (tlen == 0) snprintf(rep->title, sizeof(rep->title), "(Sin Titulo)");

    for (int i = 0; i < 4; i++) {
        uint8_t c = hdr[0x0C + i];
        rep->game_id[i] = (c >= 0x20 && c <= 0x7E) ? (char)c : '?';
    }
    rep->game_id[4] = '\0';

    for (int i = 0; i < 2; i++) {
        uint8_t c = hdr[0x10 + i];
        rep->maker_code[i] = (c >= 0x20 && c <= 0x7E) ? (char)c : '?';
    }
    rep->maker_code[2] = '\0';

    rep->nds_unit_code = hdr[0x12];
    uint8_t dev_cap = hdr[0x14];
    rep->rom_version = hdr[0x1E];

    if (dev_cap <= 12U) {
        rep->rom_est_size = (128U * 1024U) << dev_cap;
    } else {
        rep->rom_est_size = 0U;
    }

    rep->nds_logo_crc = (uint16_t)hdr[0x15C] | ((uint16_t)hdr[0x15D] << 8);
    rep->nds_hdr_crc_stored = (uint16_t)hdr[0x15E] | ((uint16_t)hdr[0x15F] << 8);
    rep->nds_hdr_crc_calc = calc_nds_crc16(hdr, 0x15EU);

    rep->nintendo_logo_ok = (rep->nds_logo_crc == 0xCF56U);
    rep->checksum_ok = (rep->nds_hdr_crc_stored == rep->nds_hdr_crc_calc);
    rep->rom_header_valid = (rep->nintendo_logo_ok && rep->checksum_ok);

    /* Detect R4 / Flashcard running this homebrew vs retail NDS card */
    if (strstr(rep->title, "R4") != NULL ||
        strstr(rep->title, "TTMENU") != NULL ||
        strstr(rep->title, "SPONGEBOB") != NULL ||
        strstr(rep->title, "ALEX RIDER") != NULL ||
        strstr(rep->title, "BOMBERMAN") != NULL ||
        strcmp(rep->game_id, "####") == 0) {
        rep->is_flashcard_s1 = true;
        snprintf(rep->rom_type_str, sizeof(rep->rom_type_str), "Slot-1 Flashcard / R4");
    } else {
        snprintf(rep->rom_type_str, sizeof(rep->rom_type_str),
                 rep->nds_unit_code == 0x02 ? "Cartucho NDS/DSi (TWL)" : "Cartucho Nintendo DS (NTR)");
    }

    rep->save_hw = DIAG_SAVE_HW_NDS_SPI;
    snprintf(rep->sdk_save_str, sizeof(rep->sdk_save_str), "NDS_SPI_AUX");
    snprintf(rep->save_hw_label, sizeof(rep->save_hw_label),
             rep->is_flashcard_s1 ? "MicroSD (R4 DLDI)" : "SPI EEPROM / Flash NDS");
    rep->storage_mode = DIAG_STORAGE_DEDICATED;
    snprintf(rep->storage_label, sizeof(rep->storage_label),
             rep->is_flashcard_s1 ? "MicroSD en Flashcard R4" : "Chip SPI dedicado (Slot-1)");

    rep->rtc_status = DIAG_RTC_NOT_APPLICABLE;
    snprintf(rep->rtc_label, sizeof(rep->rtc_label), "Usa reloj interno de la DS");

    if (!rep->checksum_ok) {
        add_alert(rep, "ALERTA SLOT-1: Header CRC16 no coincide (posible flashcard/repro).");
    }
    if (!rep->nintendo_logo_ok) {
        add_alert(rep, "ALERTA SLOT-1: Logo Nintendo CRC16 != 0xCF56.");
    }
    if (rep->is_flashcard_s1) {
        add_alert(rep, "INFO: Slot-1 contiene Flashcard R4 (arranque actual del homebrew).");
    }

    snprintf(rep->advice_line1, sizeof(rep->advice_line1),
             rep->is_flashcard_s1
                 ? "Flashcard detectada en Slot-1. Inserta cartucho GBA en Slot-2 para diag."
                 : "Cartucho Nintendo DS valido en Slot-1 (Header CRC16 verificado).");
    snprintf(rep->advice_line2, sizeof(rep->advice_line2),
             "Todos los reportes se guardan en /murphysync/diag/.");
    snprintf(rep->summary, sizeof(rep->summary),
             rep->is_flashcard_s1 ? "Flashcard Slot-1 (%s)" : "Cartucho Nintendo DS (%s)",
             rep->game_id);
}

void cart_diag_run(CartDiagReport *rep, DiagSlotPref pref, const Slot2CartInfo *existing_s2) {
    memset(rep, 0, sizeof(*rep));
    rep->requested_slot = pref;
    snprintf(rep->title, sizeof(rep->title), "(Ninguno)");
    snprintf(rep->game_id, sizeof(rep->game_id), "----");
    snprintf(rep->maker_code, sizeof(rep->maker_code), "--");
    snprintf(rep->rom_type_str, sizeof(rep->rom_type_str), "N/A");
    snprintf(rep->sdk_save_str, sizeof(rep->sdk_save_str), "NONE");
    snprintf(rep->save_hw_label, sizeof(rep->save_hw_label), "N/A");
    snprintf(rep->storage_label, sizeof(rep->storage_label), "N/A");
    snprintf(rep->rtc_label, sizeof(rep->rtc_label), "N/A");
    snprintf(rep->rtc_time_str, sizeof(rep->rtc_time_str), "--");

    if (pref == DIAG_SLOT_PREF_SLOT2) {
        run_slot2_gba_diag(rep, existing_s2);
    } else if (pref == DIAG_SLOT_PREF_SLOT1) {
        run_slot1_nds_diag(rep);
    } else {
        /* AUTO priority by console hardware:
         * - DSi / DSi XL (no Slot-2): target Slot-1 NDS directly.
         * - DS / DS Lite: target Slot-2 GBA ONLY (never detect R4 flashcart in Slot-1). */
        if (isDSiMode()) {
            run_slot1_nds_diag(rep);
        } else {
            run_slot2_gba_diag(rep, existing_s2);
        }
    }

    if (!rep->cart_present) {
        add_alert(rep, isDSiMode()
                           ? "SIN CARTUCHO: Inserta un cartucho Nintendo DS en Slot-1."
                           : "SIN CARTUCHO: Inserta un cartucho GBA en Slot-2 (Slot-1 R4 ignorado).");
        snprintf(rep->advice_line1, sizeof(rep->advice_line1),
                 "Limpia los contactos del cartucho y re-escanea desde la pestana DIAG.");
        snprintf(rep->advice_line2, sizeof(rep->advice_line2),
                 "Pulsa X o cambia ranura (AUTO / S2 / S1) para probar de nuevo.");
        snprintf(rep->summary, sizeof(rep->summary), "Ningun cartucho detectado");
    }
}
