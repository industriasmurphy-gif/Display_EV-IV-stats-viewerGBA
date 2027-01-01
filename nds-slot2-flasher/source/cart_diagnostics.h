#ifndef CART_DIAGNOSTICS_H
#define CART_DIAGNOSTICS_H

#include <stdint.h>
#include <stdbool.h>
#include "slot2_nor.h"

#define DIAG_MAX_ALERTS 8
#define DIAG_ALERT_LEN  72

typedef enum {
    DIAG_SLOT_PREF_AUTO   = 0,  /* Priority: Slot-2 (GBA) first, fallback Slot-1 (NDS) */
    DIAG_SLOT_PREF_SLOT2  = 1,  /* Force Slot-2 (GBA) inspection */
    DIAG_SLOT_PREF_SLOT1  = 2   /* Force Slot-1 (NDS) inspection */
} DiagSlotPref;

typedef enum {
    DIAG_SLOT_NONE        = 0,
    DIAG_SLOT_2_GBA       = 1,
    DIAG_SLOT_1_NDS       = 2
} DiagDetectedSlot;

typedef enum {
    DIAG_SAVE_HW_UNKNOWN  = 0,
    DIAG_SAVE_HW_NONE     = 1,
    DIAG_SAVE_HW_SRAM_32K = 2,
    DIAG_SAVE_HW_SRAM_64K = 3,
    DIAG_SAVE_HW_FLASH512 = 4,
    DIAG_SAVE_HW_FLASH1M  = 5,
    DIAG_SAVE_HW_EEPROM   = 6,
    DIAG_SAVE_HW_NDS_SPI  = 7
} DiagSaveHwType;

typedef enum {
    DIAG_STORAGE_UNKNOWN       = 0,
    DIAG_STORAGE_DEDICATED     = 1, /* Dedicated SRAM / FRAM / Flash / EEPROM chip */
    DIAG_STORAGE_IN_ROM_REPRO  = 2, /* Batteryless repro saving inside .gba NOR ROM */
    DIAG_STORAGE_SRAM_PATCHED  = 3, /* Repro using battery SRAM instead of original Flash/EEPROM */
    DIAG_STORAGE_NO_SAVE_HW    = 4  /* No writable save memory detected */
} DiagSaveStorageMode;

typedef enum {
    DIAG_RTC_NOT_APPLICABLE = 0, /* Slot-1 NDS (uses console RTC) or no cart */
    DIAG_RTC_PRESENT_OK     = 1, /* Seiko S-3511A RTC detected & ticking / valid BCD */
    DIAG_RTC_BATTERY_DEAD   = 2, /* RTC chip detected but power-loss flag set / stopped */
    DIAG_RTC_ABSENT         = 3, /* No GPIO/RTC hardware on PCB (classic repro/non-RTC cart) */
    DIAG_RTC_INACCESSIBLE   = 4  /* GPIO responded but RTC chip unresponsive / invalid BCD */
} DiagRtcStatus;

typedef struct {
    DiagSlotPref requested_slot;
    DiagDetectedSlot detected_slot;
    bool cart_present;
    bool is_repro_likely;
    bool is_flashcard_s1;
    bool rom_header_valid;
    bool nintendo_logo_ok;
    bool checksum_ok;

    /* Common Header Fields */
    char title[16];
    char game_id[8];
    char maker_code[4];
    uint8_t rom_version;
    uint8_t gba_fixed_96;
    uint8_t gba_chk_stored;
    uint8_t gba_chk_calc;
    uint16_t nds_logo_crc;
    uint16_t nds_hdr_crc_stored;
    uint16_t nds_hdr_crc_calc;
    uint8_t nds_unit_code;

    /* ROM Capacity & NOR Details */
    uint32_t rom_est_size;      /* Estimated ROM size in bytes (mirror or NDS capacity) */
    char rom_type_str[40];
    Slot2CartInfo s2_info;      /* Full Slot-2 NOR flash probe snapshot */

    /* Save Memory & Repro Storage Distinction */
    char sdk_save_str[20];      /* e.g. "FLASH1M_V103", "SRAM_V113", "NONE" */
    DiagSaveHwType save_hw;
    char save_hw_label[32];
    uint8_t flash_save_manf;
    uint8_t flash_save_dev;
    bool sram_retains_data;
    bool nor_tail_has_save_data;
    bool nor_tail_has_pkmn_magic;
    DiagSaveStorageMode storage_mode;
    char storage_label[44];

    /* Independent RTC Hardware Detection (GBA GPIO S-3511A) */
    bool game_uses_rtc;
    DiagRtcStatus rtc_status;
    uint8_t rtc_raw_status;
    char rtc_time_str[24];
    char rtc_label[44];

    /* Alerts, Patching Advice & Summary */
    int alert_count;
    char alerts[DIAG_MAX_ALERTS][DIAG_ALERT_LEN];
    char advice_line1[80];
    char advice_line2[80];
    char summary[80];
} CartDiagReport;

/* Run complete Slot-2 (priority) or Slot-1 cartridge diagnostic safely */
void cart_diag_run(CartDiagReport *rep, DiagSlotPref pref, const Slot2CartInfo *existing_s2);

#endif /* CART_DIAGNOSTICS_H */
