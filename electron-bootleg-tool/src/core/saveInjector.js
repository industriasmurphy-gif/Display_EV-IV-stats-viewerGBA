/**
 * src/core/saveInjector.js
 *
 * Modulo 2 — Analizador e Inyector de partidas guardadas (.sav / .srm / .dsv / .raw / .dat)
 * dentro de ROMs GBA preparadas para cartuchos piratas (bootleg) sin bateria (NOR Flash).
 *
 * Caracteristicas clave:
 *   - Detecta y recorta automaticamente el pie de 122 bytes de partidas DeSmuME (.dsv)
 *     identificado por la firma ASCII "|-DESMUME SAVE-|".
 *   - Detecta partidas vacias (todo 0x00 o todo 0xFF) y emite advertencia clara.
 *   - Verifica la estructura interna de Pokemon Gen 3:
 *       * 32 sectores de 4 KB (128 KB total)
 *       * Firma oficial 0x08012025 en offset +0xFF8 de cada sector valido
 *       * ID de seccion (0..13) en +0xFF4 y Save Index (contador de guardado) en +0xFFC
 *       * Compara Slot A (sectores 0..13) vs Slot B (sectores 14..27) y Hall of Fame (28..31)
 *   - Maneja partidas de 64 KB (512K / SRAM) y 128 KB (Flash 1M):
 *       * 128 KB -> copia exacta de los 131.072 bytes.
 *       * 64 KB  -> alineacion configurable:
 *            - 'pad_ff'    (recomendado): 64 KB utiles + 64 KB de relleno 0xFF (total 128 KB)
 *            - 'mirror_ab' (opcional):    duplica los 64 KB en ambos bancos (A y B)
 *       * >128 KB (ej. dumps con footer/RTC de 128 KB + 16 B) -> recorta limpiamente a 128 KB.
 *   - Inyecta la partida en el offset NOR detectado automaticamente en la ROM
 *     (por defecto 0x00FC0000 en 16 MB, o 0x00FE0000 / 0x01FC0000 segun layout o seleccion manual)
 *     y limpia el banco de respaldo atomico (ej. 0x00FA0000) con 0xFF para evitar conflictos
 *     con partidas antiguas al arrancar en el cartucho fisico.
 */

const fs = require('fs');
const path = require('path');

const {
  SAVE_MAGIC_POKEMON_GEN3,
  computeCrc32Buf,
  formatHex,
  detectBatterylessSaveLayout,
} = require('./romAnalyzer');

const SAVE_64KB = 0x10000;  // 65.536 bytes (SRAM / Flash 512K)
const SAVE_128KB = 0x20000; // 131.072 bytes (Pokemon Gen 3 Flash 1M)
const DESMUME_FOOTER_SIZE = 122;
const DESMUME_FOOTER_MAGIC = '|-DESMUME SAVE-|';

/**
 * Si el archivo tiene pie DeSmuME (.dsv), retorna un subarray limpio sin los 122 bytes finales.
 */
function stripDesmumeFooter(buf) {
  if (buf.length > DESMUME_FOOTER_SIZE) {
    const tail = buf.subarray(buf.length - DESMUME_FOOTER_SIZE);
    if (tail.indexOf(DESMUME_FOOTER_MAGIC, 0, 'ascii') >= 0) {
      return {
        raw: buf.subarray(0, buf.length - DESMUME_FOOTER_SIZE),
        wasDesmumeDsv: true,
      };
    }
  }
  return { raw: buf, wasDesmumeDsv: false };
}

/**
 * Comprueba si un buffer esta completamente vacio (todo 0x00 o todo 0xFF).
 */
function checkEmptySave(buf) {
  if (buf.length === 0) return { isEmpty: true, fillType: '0 bytes' };
  let allZero = true;
  let allFF = true;
  for (let i = 0; i < buf.length; i++) {
    const b = buf[i];
    if (b !== 0x00) allZero = false;
    if (b !== 0xff) allFF = false;
    if (!allZero && !allFF) return { isEmpty: false, fillType: null };
  }
  return {
    isEmpty: true,
    fillType: allZero ? 'todo 0x00 (ceros)' : 'todo 0xFF (borrado)',
  };
}

/**
 * Escanea sectores de 4 KB buscando estructura valida de Pokemon Gen 3.
 */
function inspectGen3SaveStructure(buf) {
  const maxSectors = Math.min(32, Math.floor(buf.length / 0x1000));
  let validSectors = 0;
  let slotASectors = 0;
  let slotBSectors = 0;
  let slotAMaxIndex = -1;
  let slotBMaxIndex = -1;
  let hofSectors = 0;

  for (let s = 0; s < maxSectors; s++) {
    const base = s * 0x1000;
    const sectionId = buf.readUInt16LE(base + 0xff4);
    const magic = buf.readUInt32LE(base + 0xff8);
    const saveIndex = buf.readUInt32LE(base + 0xffc);

    if (magic === SAVE_MAGIC_POKEMON_GEN3) {
      validSectors++;
      if (s < 14 && sectionId < 14) {
        slotASectors++;
        if (saveIndex > slotAMaxIndex) slotAMaxIndex = saveIndex;
      } else if (s >= 14 && s < 28 && sectionId < 14) {
        slotBSectors++;
        if (saveIndex > slotBMaxIndex) slotBMaxIndex = saveIndex;
      } else if (s >= 28) {
        hofSectors++;
      }
    }
  }

  let activeSlot = 'No detectado';
  if (slotASectors > 0 || slotBSectors > 0) {
    if (slotASectors > 0 && slotBSectors === 0) activeSlot = `Slot A (guardado #${slotAMaxIndex})`;
    else if (slotBSectors > 0 && slotASectors === 0) activeSlot = `Slot B (guardado #${slotBMaxIndex})`;
    else {
      activeSlot =
        slotBMaxIndex > slotAMaxIndex
          ? `Slot B (guardado #${slotBMaxIndex} vs A #${slotAMaxIndex})`
          : `Slot A (guardado #${slotAMaxIndex} vs B #${slotBMaxIndex})`;
    }
  }

  return {
    isGen3PokemonSave: validSectors >= 1,
    totalScannedSectors: maxSectors,
    validSectors,
    slotASectors,
    slotBSectors,
    hofSectors,
    slotAMaxIndex,
    slotBMaxIndex,
    activeSlot,
  };
}

/**
 * Analiza un archivo de partida (.sav / .srm / .dsv / .raw / .dat) antes de inyectar.
 */
function analyzeSaveFile(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`El archivo de partida no existe: ${filePath}`);
  }
  const rawDisk = fs.readFileSync(filePath);
  const fileName = path.basename(filePath);
  const { raw, wasDesmumeDsv } = stripDesmumeFooter(rawDisk);
  const emptyCheck = checkEmptySave(raw);
  const gen3 = inspectGen3SaveStructure(raw);

  const warnings = [];
  let sizeCategory = 'no_estandar';
  let sizeLabel = `${raw.length} bytes (${(raw.length / 1024).toFixed(2)} KB)`;

  if (raw.length === SAVE_128KB) {
    sizeCategory = '128kb';
    sizeLabel = '128 KB exactos (FLASH 1M — estandar Pokemon Gen 3)';
  } else if (raw.length === SAVE_64KB) {
    sizeCategory = '64kb';
    sizeLabel = '64 KB exactos (SRAM / Flash 512K — se alineara a 128 KB)';
    warnings.push(
      'La partida es de 64 KB (16 sectores). Se alineara automaticamente a 128 KB para el bloque NOR del cartucho.'
    );
  } else if (raw.length === SAVE_128KB + 16) {
    sizeCategory = '128kb_rtc';
    sizeLabel = '128 KB + 16 bytes (formato VBA/mGBA con pie RTC — se recortara a 128 KB)';
  } else if (raw.length < SAVE_64KB) {
    sizeCategory = 'small';
    warnings.push(
      `Tamano inusual (${raw.length} bytes < 64 KB). Verifica que no sea una partida de EEPROM/SRAM de otro juego.`
    );
  } else if (raw.length > SAVE_128KB) {
    sizeCategory = 'oversized';
    warnings.push(
      `La partida supera los 128 KB (${raw.length} bytes). Al inyectar se tomaran unicamente los primeros 128 KB utiles.`
    );
  } else {
    warnings.push(
      `Tamano intermedio (${raw.length} bytes). Se rellenara con 0xFF hasta completar el bloque de 128 KB.`
    );
  }

  if (wasDesmumeDsv) {
    warnings.push('Se detecto formato DeSmuME (.dsv): el pie de 122 bytes se eliminara automaticamente.');
  }
  if (emptyCheck.isEmpty) {
    warnings.push(`ADVERTENCIA CRITICA: el archivo de partida esta vacio (${emptyCheck.fillType}).`);
  } else if (!gen3.isGen3PokemonSave) {
    warnings.push(
      'No se encontro la firma 0x08012025 de Pokemon Gen 3. Puede ser un .sav de otro juego GBA o estar danado.'
    );
  }

  return {
    filePath,
    fileName,
    diskBytes: rawDisk.length,
    effectiveBytes: raw.length,
    sizeCategory,
    sizeLabel,
    wasDesmumeDsv,
    isEmpty: emptyCheck.isEmpty,
    emptyFillType: emptyCheck.fillType,
    crc32: computeCrc32Buf(raw),
    gen3,
    warnings,
  };
}

/**
 * Inyecta una partida (.sav/.dsv) en el bloque NOR de una ROM .gba y devuelve el Buffer final.
 *
 * @param {string} romPath  Ruta a la ROM .gba (preferiblemente ya parcheada para bootleg NOR)
 * @param {string} savePath Ruta al archivo .sav / .srm / .dsv
 * @param {object} options
 *   - targetOffsetMode: 'auto' | 'manual'
 *   - manualOffsetHex:  ej. '0x00FC0000', '0x00FE0000', '0x01FC0000'
 *   - pad64Mode:        'pad_ff' (default) | 'mirror_ab'
 *   - clearBackupBank:  boolean (default true -> rellena banco de respaldo NOR con 0xFF)
 *   - allowEmptySave:   boolean (default false)
 */
function injectSaveIntoRom(romPath, savePath, options = {}) {
  if (!fs.existsSync(romPath)) throw new Error(`No se encontro la ROM destino: ${romPath}`);
  if (!fs.existsSync(savePath)) throw new Error(`No se encontro el archivo .sav: ${savePath}`);

  const romBuf = fs.readFileSync(romPath);
  const saveInfo = analyzeSaveFile(savePath);
  const rawDiskSave = fs.readFileSync(savePath);
  const { raw: cleanSave } = stripDesmumeFooter(rawDiskSave);

  if (saveInfo.isEmpty && !options.allowEmptySave) {
    throw new Error(
      `El archivo "${saveInfo.fileName}" esta completamente vacio (${saveInfo.emptyFillType}). Si realmente deseas inyectar un guardado en blanco, activa la casilla "Permitir inyectar partida vacia".`
    );
  }

  // 1. Determinar offset NOR destino y offset de respaldo atomico
  const layout = detectBatterylessSaveLayout(romBuf);
  const logs = [];
  const warnings = [...saveInfo.warnings];

  let saveOffset = layout.saveOffset;
  let backupOffset = layout.backupOffset;

  if (options.targetOffsetMode === 'manual' && options.manualOffsetHex) {
    const parsed = Number.parseInt(String(options.manualOffsetHex).trim(), 16);
    if (!Number.isFinite(parsed) || parsed < 0 || (parsed & 0xffff) !== 0) {
      throw new Error(
        `Offset manual invalido (${options.manualOffsetHex}). Debe ser un valor hexadecimal alineado a 64 KB (ej. 0x00FC0000).`
      );
    }
    saveOffset = parsed;
    // Si coincide con 0xFC0000 o 0x1FC0000, el banco de respaldo atomico esta 128 KB antes
    backupOffset = saveOffset >= 0x40000 ? saveOffset - 0x20000 : -1;
    logs.push(`Offset manual seleccionado por el usuario: ${formatHex(saveOffset)}`);
  } else {
    logs.push(`Auto-deteccion NOR: ${layout.detectionReason}`);
  }

  if (saveOffset < 0 || saveOffset + SAVE_128KB > romBuf.length) {
    throw new Error(
      `El offset destino ${formatHex(saveOffset)} + 128 KB excede el tamano de la ROM (${formatHex(romBuf.length)}).`
    );
  }

  if (!layout.isBatterylessPatched) {
    warnings.push(
      'AVISO: No se detecto driver Batteryless NOR en esta ROM. Asegurate de pasarla primero por el Modulo 1 en modo "Cartucho Pirata -> NOR sin pila" para que el cartucho lea esta partida.'
    );
  }

  // 2. Normalizar payload de partida exactamente a 128 KB (0x20000 bytes)
  const normalizedSave = Buffer.alloc(SAVE_128KB, 0xff);
  const pad64Mode = options.pad64Mode === 'mirror_ab' ? 'mirror_ab' : 'pad_ff';

  if (cleanSave.length === SAVE_128KB) {
    cleanSave.copy(normalizedSave, 0, 0, SAVE_128KB);
    logs.push('Partida de 128 KB exactos copiada integramente (32 sectores de 4 KB).');
  } else if (cleanSave.length === SAVE_64KB) {
    cleanSave.copy(normalizedSave, 0, 0, SAVE_64KB);
    if (pad64Mode === 'mirror_ab') {
      cleanSave.copy(normalizedSave, SAVE_64KB, 0, SAVE_64KB);
      logs.push('Partida de 64 KB duplicada en ambos bancos (0x00000..0x0FFFF y 0x10000..0x1FFFF).');
    } else {
      logs.push('Partida de 64 KB alineada a 128 KB con relleno 0xFF en la segunda mitad.');
    }
  } else if (cleanSave.length > SAVE_128KB) {
    cleanSave.copy(normalizedSave, 0, 0, SAVE_128KB);
    logs.push(`Partida recortada de ${cleanSave.length} bytes a los primeros 128 KB (0x20000 bytes).`);
  } else {
    cleanSave.copy(normalizedSave, 0, 0, cleanSave.length);
    logs.push(`Partida de ${cleanSave.length} bytes rellenada con 0xFF hasta 128 KB.`);
  }

  // 3. Crear copia limpia de la ROM e inyectar los 128 KB en saveOffset
  const outBuf = Buffer.from(romBuf);
  normalizedSave.copy(outBuf, saveOffset, 0, SAVE_128KB);
  logs.push(
    `Partida inyectada en ROM @ ${formatHex(saveOffset)}..${formatHex(saveOffset + SAVE_128KB - 1)} (128 KB).`
  );

  // 4. Limpiar banco de respaldo atomico (ej. 0x00FA0000) con 0xFF para que no interfiera
  const clearBackup = options.clearBackupBank !== false;
  if (clearBackup && backupOffset >= 0 && backupOffset + SAVE_128KB <= outBuf.length) {
    // Solo limpiar si parece ser realmente el banco de respaldo (evitar borrar codigo de ROM no parcheada)
    if (layout.isBatterylessPatched || options.targetOffsetMode === 'manual') {
      outBuf.fill(0xff, backupOffset, backupOffset + SAVE_128KB);
      logs.push(
        `Banco de respaldo atomico @ ${formatHex(backupOffset)} limpiado con 0xFF (128 KB) para arranque limpio.`
      );
    } else {
      logs.push(
        `Banco ${formatHex(backupOffset)} conservado intacto porque la ROM no reporto driver batteryless.`
      );
    }
  }

  const romBaseName = path.basename(romPath).replace(/\.gba$/i, '');
  const suggestedFileName = `${romBaseName}_CON_SAV.gba`;

  return {
    outputBuffer: outBuf,
    suggestedFileName,
    summary: {
      romFileName: path.basename(romPath),
      saveFileName: saveInfo.fileName,
      saveOffsetHex: formatHex(saveOffset),
      backupOffsetHex: backupOffset >= 0 ? formatHex(backupOffset) : 'N/A',
      originalRomCrc32: computeCrc32Buf(romBuf),
      outputRomCrc32: computeCrc32Buf(outBuf),
      saveCrc32: saveInfo.crc32,
      validGen3Sectors: saveInfo.gen3.validSectors,
      activeSlot: saveInfo.gen3.activeSlot,
      warnings,
      logs,
    },
  };
}

module.exports = {
  SAVE_64KB,
  SAVE_128KB,
  analyzeSaveFile,
  injectSaveIntoRom,
};
