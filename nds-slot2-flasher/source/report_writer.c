#include "report_writer.h"
#include "sd_paths.h"

#include <ctype.h>
#include <stdio.h>
#include <string.h>
#include <time.h>

static void sanitize_game_id(const char *src, char *dst, size_t max_len) {
    size_t j = 0;
    if (src) {
        for (size_t i = 0; src[i] != '\0' && j + 1 < max_len; i++) {
            unsigned char c = (unsigned char)src[i];
            if (isalnum(c)) {
                dst[j++] = (char)toupper(c);
            }
        }
    }
    if (j == 0) {
        snprintf(dst, max_len, "NOCART");
    } else {
        dst[j] = '\0';
    }
}

static const char *slot_name(DiagDetectedSlot slot) {
    switch (slot) {
        case DIAG_SLOT_2_GBA: return "Slot-2 (Game Boy Advance)";
        case DIAG_SLOT_1_NDS: return "Slot-1 (Nintendo DS)";
        default:              return "Ninguna ranura / Sin cartucho";
    }
}

static const char *storage_verdict_text(DiagSaveStorageMode m) {
    switch (m) {
        case DIAG_STORAGE_DEDICATED:
            return "CHIP DE MEMORIA INTERNA DEDICADO (SRAM / FRAM / Flash / EEPROM)";
        case DIAG_STORAGE_IN_ROM_REPRO:
            return "DENTRO DE LA ROM (.GBA) - Cartucho Repro Batteryless (Sin chip dedicado)";
        case DIAG_STORAGE_SRAM_PATCHED:
            return "CHIP SRAM DEDICADO (Repro parcheado con pila en lugar de Flash original)";
        case DIAG_STORAGE_NO_SAVE_HW:
            return "SIN MEMORIA DE GUARDADO DETECTADA / INACCESIBLE";
        default:
            return "DESCONOCIDO";
    }
}

static const char *rtc_verdict_text(DiagRtcStatus s) {
    switch (s) {
        case DIAG_RTC_PRESENT_OK:     return "PRESENTE Y FUNCIONAL (Seiko S-3511A respondiendo)";
        case DIAG_RTC_BATTERY_DEAD:   return "PRESENTE PERO PILA AGOTADA / RELOJ DETENIDO (Flag Power-Loss)";
        case DIAG_RTC_ABSENT:         return "AUSENTE (Sin hardware GPIO/RTC en la placa PCB)";
        case DIAG_RTC_INACCESSIBLE:   return "INACCESIBLE / NO RESPONDE (Lectura invalida en GPIO)";
        default:                      return "NO APLICA (Slot-1 usa reloj interno de consola DS)";
    }
}

bool report_writer_save_txt(
    const CartDiagReport *rep,
    const char *sd_root,
    const char *diag_dir_pref,
    char *out_path,
    size_t out_path_len,
    char *err_out,
    size_t err_out_len
) {
    if (!rep || !out_path || out_path_len < 32) {
        if (err_out && err_out_len > 0) snprintf(err_out, err_out_len, "Parametros invalidos.");
        return false;
    }

    /* Strictly enforce /murphiesync/ storage directory */
    char dir[SD_PATH_MAX];
    if (diag_dir_pref && diag_dir_pref[0] != '\0') {
        snprintf(dir, sizeof(dir), "%.*s", (int)(sizeof(dir) - 2), diag_dir_pref);
    } else {
        sd_path_build(dir, sizeof(dir), sd_root, "diag/");
    }
    sd_path_enforce_dir(dir, sizeof(dir), sd_root, "diag/");
    sd_ensure_dir(dir);

    /* Timestamp from Nintendo DS internal RTC */
    time_t now = time(NULL);
    struct tm *tm_info = localtime(&now);
    char date_file[32];
    char date_human[40];
    if (tm_info && strftime(date_file, sizeof(date_file), "%Y%m%d_%H%M%S", tm_info) > 0 &&
        strftime(date_human, sizeof(date_human), "%Y-%m-%d %H:%M:%S", tm_info) > 0) {
        /* formatted cleanly */
    } else {
        snprintf(date_file, sizeof(date_file), "00000000_000000");
        snprintf(date_human, sizeof(date_human), "Fecha/hora no disponible");
    }

    char clean_id[12];
    sanitize_game_id(rep->game_id, clean_id, sizeof(clean_id));

    snprintf(out_path, out_path_len, "%sdiag_%s_%s.txt", dir, clean_id, date_file);
    if (!sd_path_is_inside_root(sd_root, out_path)) {
        if (err_out && err_out_len > 0) snprintf(err_out, err_out_len, "Ruta fuera de /murphiesync/.");
        return false;
    }

    FILE *fp = fopen(out_path, "w");
    if (!fp) {
        if (err_out && err_out_len > 0) snprintf(err_out, err_out_len, "No se pudo crear .txt en SD.");
        return false;
    }

    fprintf(fp, "============================================================\n");
    fprintf(fp, "  MURPHY GAMES - Save Sync v2.1b | REPORTE DE DIAGNOSTICO\n");
    fprintf(fp, "============================================================\n");
    fprintf(fp, "Fecha y hora      : %s\n", date_human);
    fprintf(fp, "Ranura detectada  : %s\n", slot_name(rep->detected_slot));
    fprintf(fp, "Cartucho presente : %s\n", rep->cart_present ? "SI" : "NO");
    fprintf(fp, "Archivo guardado  : %s\n\n", sd_path_short(out_path));

    fprintf(fp, "[1] CABECERA DEL CARTUCHO\n");
    fprintf(fp, "------------------------------------------------------------\n");
    fprintf(fp, "Titulo interno    : %s\n", rep->title);
    fprintf(fp, "Game ID / Codigo  : %s\n", rep->game_id);
    fprintf(fp, "Codigo fabricante : %s\n", rep->maker_code);
    fprintf(fp, "Version / Rev     : v1.%u\n", (unsigned)rep->rom_version);
    fprintf(fp, "Logo Nintendo     : %s\n", rep->nintendo_logo_ok ? "VALIDO (OK)" : "INVALIDO / ALTERADO");
    if (rep->detected_slot == DIAG_SLOT_2_GBA) {
        fprintf(fp, "Byte fijo 0xB2    : 0x%02X (%s)\n",
                (unsigned)rep->gba_fixed_96, rep->gba_fixed_96 == 0x96U ? "OK" : "ERROR");
        fprintf(fp, "Checksum cabecera : Guardado=0x%02X | Calculado=0x%02X (%s)\n",
                (unsigned)rep->gba_chk_stored, (unsigned)rep->gba_chk_calc,
                rep->checksum_ok ? "VALIDO" : "ERROR");
    } else if (rep->detected_slot == DIAG_SLOT_1_NDS) {
        fprintf(fp, "Unit Code NDS     : 0x%02X\n", (unsigned)rep->nds_unit_code);
        fprintf(fp, "Logo CRC16        : 0x%04X (Esperado 0xCF56)\n", (unsigned)rep->nds_logo_crc);
        fprintf(fp, "Header CRC16      : Guardado=0x%04X | Calculado=0x%04X (%s)\n",
                (unsigned)rep->nds_hdr_crc_stored, (unsigned)rep->nds_hdr_crc_calc,
                rep->checksum_ok ? "VALIDO" : "ERROR");
    }
    fprintf(fp, "\n");

    fprintf(fp, "[2] MEMORIA ROM Y HARDWARE DE FLASH\n");
    fprintf(fp, "------------------------------------------------------------\n");
    fprintf(fp, "Tipo de ROM       : %s\n", rep->rom_type_str);
    if (rep->rom_est_size >= 1024U * 1024U) {
        fprintf(fp, "Tamano estimado   : %lu MB (%lu bytes)\n",
                (unsigned long)(rep->rom_est_size >> 20), (unsigned long)rep->rom_est_size);
    } else {
        fprintf(fp, "Tamano estimado   : %lu KB (%lu bytes)\n",
                (unsigned long)(rep->rom_est_size >> 10), (unsigned long)rep->rom_est_size);
    }
    if (rep->detected_slot == DIAG_SLOT_2_GBA) {
        fprintf(fp, "Slot-2 grabable   : %s\n", rep->s2_info.writable ? "SI (NOR Flash Repro)" : "NO (Solo lectura)");
        fprintf(fp, "Chip NOR detectado: %s\n", rep->s2_info.chip_name);
        fprintf(fp, "JEDEC ID NOR      : %04X:%04X (Ext %04X/%04X) CFI=%s\n",
                rep->s2_info.manf_id, rep->s2_info.dev_id,
                rep->s2_info.ext_id1, rep->s2_info.ext_id2,
                rep->s2_info.cfi_valid ? "SI" : "NO");
        fprintf(fp, "Capacidad NOR/Sec : %lu MB | Sector %lu KB | EXMEM=0x%04X\n",
                (unsigned long)(rep->s2_info.total_size >> 20),
                (unsigned long)(rep->s2_info.sector_size >> 10),
                (unsigned)rep->s2_info.exmem_val);
    }
    fprintf(fp, "\n");

    fprintf(fp, "[3] MEMORIA DE GUARDADO (CHIP DEDICADO VS. GUARDADO EN ROM)\n");
    fprintf(fp, "------------------------------------------------------------\n");
    fprintf(fp, "Firma SDK en ROM  : %s\n", rep->sdk_save_str);
    fprintf(fp, "Chip detectado    : %s\n", rep->save_hw_label);
    if (rep->flash_save_manf != 0 || rep->flash_save_dev != 0) {
        fprintf(fp, "Flash Save JEDEC  : Manf=0x%02X Dev=0x%02X\n",
                (unsigned)rep->flash_save_manf, (unsigned)rep->flash_save_dev);
    }
    fprintf(fp, "Retencion SRAM    : %s\n", rep->sram_retains_data ? "SI (0x0A000000 responde)" : "NO");
    if (rep->detected_slot == DIAG_SLOT_2_GBA && rep->s2_info.writable) {
        fprintf(fp, "Datos en cola NOR : %s (Firma Pkmn Gen3: %s)\n",
                rep->nor_tail_has_save_data ? "SI (0xFA0000-0xFEFFFF con datos)" : "NO (sectores limpios)",
                rep->nor_tail_has_pkmn_magic ? "DETECTADA (0x08012025)" : "NO");
    }
    fprintf(fp, "MODO DE GUARDADO  : %s\n\n", storage_verdict_text(rep->storage_mode));

    fprintf(fp, "[4] RELOJ EN TIEMPO REAL (RTC - INDEPENDIENTE DEL GUARDADO)\n");
    fprintf(fp, "------------------------------------------------------------\n");
    fprintf(fp, "Juego requiere RTC: %s\n", rep->game_uses_rtc ? "SI (Rubi/Zafiro/Esmeralda/Boktai)" : "NO / Opcional");
    fprintf(fp, "Estado del RTC    : %s\n", rtc_verdict_text(rep->rtc_status));
    if (rep->detected_slot == DIAG_SLOT_2_GBA) {
        fprintf(fp, "Registro status   : 0x%02X\n", (unsigned)rep->rtc_raw_status);
        fprintf(fp, "Hora leida (BCD)  : %s\n", rep->rtc_time_str);
    }
    fprintf(fp, "\n");

    fprintf(fp, "[5] ALERTAS Y ANOMALIAS DETECTADAS (%d)\n", rep->alert_count);
    fprintf(fp, "------------------------------------------------------------\n");
    if (rep->alert_count == 0) {
        fprintf(fp, "- Sin anomalias criticas detectadas.\n");
    } else {
        for (int i = 0; i < rep->alert_count; i++) {
            fprintf(fp, "- %s\n", rep->alerts[i]);
        }
    }
    fprintf(fp, "\n");

    fprintf(fp, "[6] RECOMENDACION PARA GRABAR / PARCHEAR Y RESUMEN\n");
    fprintf(fp, "------------------------------------------------------------\n");
    fprintf(fp, "Resumen           : %s\n", rep->summary);
    fprintf(fp, "Guia 1            : %s\n", rep->advice_line1);
    fprintf(fp, "Guia 2            : %s\n", rep->advice_line2);
    fprintf(fp, "============================================================\n");

    if (fclose(fp) != 0) {
        if (err_out && err_out_len > 0) snprintf(err_out, err_out_len, "Error cerrando archivo .txt.");
        return false;
    }
    return true;
}
