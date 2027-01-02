/**
 * src/core/romAnalyzer.js
 *
 * Diagnostico rapido y profundo de ROMs de Game Boy Advance (.gba):
 *   - Cabecera GBA estandar:
 *       0x000000..0x000003 : Vector ARM de arranque (Branch al EntryPoint)
 *       0x000004..0x00009F : Logo comprimido de Nintendo (156 bytes)
 *       0x0000A0..0x0000AB : Titulo ASCII del juego (12 bytes)
 *       0x0000AC..0x0000AF : Game ID / Codigo de juego (4 bytes, ej. BPES, AXVS, BPRS)
 *       0x0000B0..0x0000B1 : Codigo de fabricante / Maker Code (2 bytes, ej. "01")
 *       0x0000BC           : Version / Revision de la ROM (0, 1, 2)
 *       0x0000BD           : Checksum complemento de cabecera (-(sum(0xA0..0xBC)+0x19) & 0xFF)
 *   - Deteccion de firma de guardado en binario (FLASH1M_V103, FLASH1M_V102, FLASH512_V,
 *     SRAM_V, SRAM_F_V, EEPROM_V).
 *   - Deteccion de parche batteryless NOR ya presente y ubicacion exacta del banco de
 *     guardado (0x00FC0000 / 0x00FE0000 en 16 MB; 0x01FC0000 / 0x01FE0000 en 32 MB)
 *     para que el Modulo 2 (Inyector .sav) sepa automaticamente donde escribir.
 *   - Sondeo opcional con los motores web compilados (webEngines.bundle.cjs) para saber
 *     que parches Gen 3 (EV/IV, Repelente, Reloj Auto-RTC, SID, agb_flash) estan listos.
 */

const fs = require('fs');
const path = require('path');

const GBA_ROM_BASE = 0x08000000;
const SAVE_MAGIC_POKEMON_GEN3 = 0x08012025;

// Primeros 16 bytes caracteristicos del logo Nintendo GBA en 0x000004..0x000013
const NINTENDO_LOGO_HEAD = [
  0x24, 0xff, 0xae, 0x51, 0x69, 0x9a, 0xa2, 0x21,
  0x3d, 0x84, 0x82, 0x0a, 0x84, 0xe4, 0x09, 0xad,
];

/**
 * Catalogo de las 10 versiones oficiales de Pokemon Gen 3 soportadas por los motores web
 * (Rubi, Zafiro, Esmeralda, Rojo Fuego y Verde Hoja en Espanol e Ingles).
 */
const GAME_CATALOG = {
  AXVS: { name: 'Pokemon Edicion Rubi (Espanol)', engine: 'pokeruby', region: 'ES', isHoenn: true },
  AXVE: { name: 'Pokemon Ruby (English)', engine: 'pokeruby', region: 'EN', isHoenn: true },
  AXPS: { name: 'Pokemon Edicion Zafiro (Espanol)', engine: 'pokeruby', region: 'ES', isHoenn: true },
  AXPE: { name: 'Pokemon Sapphire (English)', engine: 'pokeruby', region: 'EN', isHoenn: true },
  BPES: { name: 'Pokemon Edicion Esmeralda (Espanol)', engine: 'pokeemerald', region: 'ES', isHoenn: true },
  BPEE: { name: 'Pokemon Emerald (English)', engine: 'pokeemerald', region: 'EN', isHoenn: true },
  BPRS: { name: 'Pokemon Edicion Rojo Fuego (Espanol)', engine: 'pokefirered', region: 'ES', isHoenn: false },
  BPRE: { name: 'Pokemon FireRed (English)', engine: 'pokefirered', region: 'EN', isHoenn: false },
  BPGS: { name: 'Pokemon Edicion Verde Hoja (Espanol)', engine: 'pokefirered', region: 'ES', isHoenn: false },
  BPGE: { name: 'Pokemon LeafGreen (English)', engine: 'pokefirered', region: 'EN', isHoenn: false },
};

// Firmas ASCII estandar de guardado en SDK agb_flash / agb_sram / agb_eeprom de Nintendo
const SAVE_SIGNATURES = [
  { tag: 'FLASH1M_V103', type: 'FLASH 128 KB (1M)', chipClass: 'flash1m' },
  { tag: 'FLASH1M_V102', type: 'FLASH 128 KB (1M)', chipClass: 'flash1m' },
  { tag: 'FLASH1M_V', type: 'FLASH 128 KB (1M)', chipClass: 'flash1m' },
  { tag: 'FLASH512_V', type: 'FLASH 64 KB (512K)', chipClass: 'flash512' },
  { tag: 'FLASH_V', type: 'FLASH 64 KB', chipClass: 'flash512' },
  { tag: 'SRAM_F_V', type: 'SRAM / FRAM 32-64 KB', chipClass: 'sram' },
  { tag: 'SRAM_V', type: 'SRAM 32-64 KB', chipClass: 'sram' },
  { tag: 'EEPROM_V', type: 'EEPROM 512 B / 8 KB', chipClass: 'eeprom' },
];

// Tabla precalculada de CRC32 IEEE 802.3
const CRC32_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[i] = c >>> 0;
  }
  return tbl;
})();

function computeCrc32Buf(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return ((crc ^ 0xffffffff) >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

function formatHex(num, pad = 8) {
  return '0x' + (num >>> 0).toString(16).toUpperCase().padStart(pad, '0');
}

let cachedWebEngines = null;

/**
 * Carga el bundle CJS con los motores de parcheo Gen 3 + Batteryless compilados desde
 * ../src/lib/ por scripts/bundle-engines.js.
 */
function loadWebEngines() {
  if (cachedWebEngines) return cachedWebEngines;
  const bundlePath = path.join(__dirname, 'webEngines.bundle.cjs');
  if (!fs.existsSync(bundlePath)) {
    throw new Error(
      'Falta src/core/webEngines.bundle.cjs. Ejecuta "npm run bundle:engines" (o "npm start") en electron-bootleg-tool/.'
    );
  }
  cachedWebEngines = require(bundlePath);
  return cachedWebEngines;
}

function cleanAscii(buf, start, len) {
  let out = '';
  for (let i = start; i < start + len && i < buf.length; i++) {
    const b = buf[i];
    if (b === 0) break;
    out += b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : ' ';
  }
  return out.trim();
}

function checkNintendoLogo(buf) {
  if (buf.length < 0xa0) return false;
  for (let i = 0; i < NINTENDO_LOGO_HEAD.length; i++) {
    if (buf[4 + i] !== NINTENDO_LOGO_HEAD[i]) return false;
  }
  return true;
}

function computeHeaderChecksum(buf) {
  // Algoritmo oficial GBA: chk = -(sum(ROM[0xA0..0xBC]) + 0x19) & 0xFF
  let sum = 0;
  for (let i = 0xa0; i <= 0xbc; i++) {
    sum = (sum + buf[i]) & 0xff;
  }
  return (-(sum + 0x19)) & 0xff;
}

function detectSaveSignature(buf) {
  for (const sig of SAVE_SIGNATURES) {
    const off = buf.indexOf(sig.tag, 0, 'ascii');
    if (off >= 0) {
      // Lee hasta 16 caracteres imprimibles para mostrar la version exacta (ej. FLASH1M_V103)
      const fullTag = cleanAscii(buf, off, 16).split(/\s+/)[0];
      return {
        found: true,
        tag: fullTag || sig.tag,
        type: sig.type,
        chipClass: sig.chipClass,
        offset: off,
        offsetHex: formatHex(off),
      };
    }
  }
  return {
    found: false,
    tag: 'No detectado',
    type: 'Desconocido / Sin firma SDK',
    chipClass: 'unknown',
    offset: -1,
    offsetHex: 'N/A',
  };
}

/**
 * Comprueba si un bloque de 128 KB (32 sectores de 4 KB) contiene al menos un sector
 * valido de Pokemon Gen 3 (firma 0x08012025 en offset +0xFF8 de cualquier sector).
 */
function countGen3SaveSectorsInRomSlice(buf, startOff) {
  if (startOff < 0 || startOff + 0x20000 > buf.length) return 0;
  let count = 0;
  for (let s = 0; s < 32; s++) {
    const sigOff = startOff + s * 0x1000 + 0xff8;
    if (buf.readUInt32LE(sigOff) === SAVE_MAGIC_POKEMON_GEN3) {
      count++;
    }
  }
  return count;
}

/**
 * Busca ocurrencias alineadas a 4 bytes de un literal u32 en un rango de ROM.
 * Usado para detectar la direccion real del banco de guardado NOR dentro del driver
 * batteryless (ej. 0x08FC0000 o 0x08FE0000).
 */
function hasU32LiteralInRange(buf, value, startOff, endOff) {
  const s = Math.max(0, startOff & ~3);
  const e = Math.min(buf.length - 4, endOff & ~3);
  const needle = value >>> 0;
  for (let off = s; off <= e; off += 4) {
    if (buf.readUInt32LE(off) === needle) return off;
  }
  return -1;
}

function isRangeAllFF(buf, start, len) {
  if (start < 0 || start + len > buf.length) return false;
  for (let i = start; i < start + len; i++) {
    if (buf[i] !== 0xff) return false;
  }
  return true;
}

/**
 * Detecta si la ROM ya tiene un parche batteryless NOR (nuestro o de fabrica) y cual es
 * el offset exacto de 128 KB donde reside el guardado y el respaldo atomico.
 *
 * Offsets estandar:
 *   - ROM 16 MB (0x01000000):
 *       Preferido (evita ultimo bloque WP# protegido en M29EWH / AGB-E05-01):
 *         saveOffset   = 0x00FC0000 (GBA 0x08FC0000, 128 KB)
 *         backupOffset = 0x00FA0000 (GBA 0x08FA0000, 128 KB)
 *       Alternativo (algunos parches externos / fallback):
 *         saveOffset   = 0x00FE0000 (GBA 0x08FE0000, 128 KB)
 *         backupOffset = 0x00FC0000 (GBA 0x08FC0000, 128 KB)
 *   - ROM 32 MB (0x02000000):
 *         saveOffset   = 0x01FC0000 (GBA 0x09FC0000, 128 KB)
 *         backupOffset = 0x01FA0000 (GBA 0x09FA0000, 128 KB)
 */
function detectBatterylessSaveLayout(buf) {
  const romLen = buf.length;
  const preferredSave = romLen >= 0x00800000 ? romLen - 0x40000 : -1;
  const preferredBackup = romLen >= 0x00800000 ? romLen - 0x60000 : -1;
  const altSave = romLen >= 0x00400000 ? romLen - 0x20000 : -1;
  const altBackup = romLen >= 0x00400000 ? romLen - 0x40000 : -1;

  // 1. Verificar vector de arranque ARM (0x00000000) por si es un repro dump de fabrica
  let isFactoryReproBoot = false;
  let bootTarget = 0;
  if (romLen >= 4) {
    const bootWord = buf.readUInt32LE(0);
    if (((bootWord & 0xff000000) >>> 0) === 0xea000000) {
      let imm24 = bootWord & 0x00ffffff;
      if ((imm24 & 0x800000) !== 0) imm24 |= ~0x00ffffff;
      bootTarget = (GBA_ROM_BASE + 8 + imm24 * 4) >>> 0;
      if (bootTarget >= 0x08800000) {
        isFactoryReproBoot = true;
      }
    }
  }

  // 2. Comprobar si ya existe una partida Gen 3 grabada en alguno de los bloques NOR tipicos
  const sectorsAtPreferred = preferredSave >= 0 ? countGen3SaveSectorsInRomSlice(buf, preferredSave) : 0;
  const sectorsAtAlt = altSave >= 0 ? countGen3SaveSectorsInRomSlice(buf, altSave) : 0;

  // 3. Buscar firma del driver batteryless Murphy (referencias a saveBlockAddr y EWRAM worker 0x0203F400)
  const scanStart = Math.max(0x00600000, romLen - 0x00300000);
  const scanEnd = Math.max(scanStart, romLen - 0x00040000);
  const ewramWorkerLit = hasU32LiteralInRange(buf, 0x0203f400, scanStart, scanEnd);

  let driverDetected = false;
  let detectedSaveOffset = preferredSave;
  let detectedBackupOffset = preferredBackup;
  let detectionReason = 'ROM estandar (sin driver batteryless detectado).';

  if (ewramWorkerLit >= 0) {
    driverDetected = true;
    const prefAddr = (GBA_ROM_BASE + preferredSave) >>> 0;
    const altAddr = (GBA_ROM_BASE + altSave) >>> 0;
    const hasPrefLit = hasU32LiteralInRange(buf, prefAddr, Math.max(0, ewramWorkerLit - 0x1000), ewramWorkerLit + 0x1000) >= 0;
    const hasAltLit = hasU32LiteralInRange(buf, altAddr, Math.max(0, ewramWorkerLit - 0x1000), ewramWorkerLit + 0x1000) >= 0;
    if (hasPrefLit) {
      detectedSaveOffset = preferredSave;
      detectedBackupOffset = preferredBackup;
      detectionReason = `Driver Batteryless NOR detectado -> banco ${formatHex(preferredSave)} (respaldo ${formatHex(preferredBackup)}).`;
    } else if (hasAltLit) {
      detectedSaveOffset = altSave;
      detectedBackupOffset = altBackup;
      detectionReason = `Driver Batteryless NOR detectado -> banco alternativo ${formatHex(altSave)} (respaldo ${formatHex(altBackup)}).`;
    } else {
      detectionReason = `Driver Batteryless NOR detectado -> banco sugerido ${formatHex(preferredSave)}.`;
    }
  } else if (sectorsAtPreferred > 0) {
    driverDetected = true;
    detectedSaveOffset = preferredSave;
    detectedBackupOffset = preferredBackup;
    detectionReason = `Partida Gen 3 existente detectada en ${formatHex(preferredSave)} (${sectorsAtPreferred} sectores).`;
  } else if (sectorsAtAlt > 0) {
    driverDetected = true;
    detectedSaveOffset = altSave;
    detectedBackupOffset = altBackup;
    detectionReason = `Partida Gen 3 existente detectada en ${formatHex(altSave)} (${sectorsAtAlt} sectores).`;
  } else if (isFactoryReproBoot) {
    driverDetected = true;
    detectedSaveOffset = preferredSave;
    detectedBackupOffset = preferredBackup;
    detectionReason = `Loader batteryless/SRAM de fabrica en arranque (${formatHex(bootTarget)}).`;
  } else if (preferredSave >= 0 && !isRangeAllFF(buf, preferredSave, 0x20000) && altSave >= 0 && isRangeAllFF(buf, altSave, 0x20000)) {
    detectedSaveOffset = altSave;
    detectedBackupOffset = -1;
    detectionReason = `Sin driver batteryless detectado; bloque ${formatHex(preferredSave)} ocupado, sugerido ${formatHex(altSave)}.`;
  }

  const existingSectors =
    detectedSaveOffset === preferredSave
      ? sectorsAtPreferred
      : detectedSaveOffset === altSave
      ? sectorsAtAlt
      : 0;

  return {
    isBatterylessPatched: driverDetected,
    isFactoryReproBoot,
    bootTargetHex: bootTarget ? formatHex(bootTarget) : 'N/A',
    saveOffset: detectedSaveOffset,
    saveOffsetHex: detectedSaveOffset >= 0 ? formatHex(detectedSaveOffset) : 'N/A',
    saveGbaAddrHex: detectedSaveOffset >= 0 ? formatHex((GBA_ROM_BASE + detectedSaveOffset) >>> 0) : 'N/A',
    backupOffset: detectedBackupOffset,
    backupOffsetHex: detectedBackupOffset >= 0 ? formatHex(detectedBackupOffset) : 'N/A',
    existingSaveSectors: existingSectors,
    targetAreaEmptyFF: detectedSaveOffset >= 0 ? isRangeAllFF(buf, detectedSaveOffset, 0x20000) : false,
    detectionReason,
  };
}

/**
 * Ejecuta diagnostico completo de una ROM .gba para ambos modulos.
 */
function analyzeGbaRomQuick(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`El archivo no existe: ${filePath}`);
  }
  const stat = fs.statSync(filePath);
  if (stat.size < 0xc0) {
    throw new Error('El archivo es demasiado pequeno para ser una ROM GBA valida (< 192 bytes).');
  }

  const buf = fs.readFileSync(filePath);
  const fileName = path.basename(filePath);

  const title = cleanAscii(buf, 0xa0, 12) || '(Sin titulo)';
  const gameCode = cleanAscii(buf, 0xac, 4) || '????';
  const makerCode = cleanAscii(buf, 0xb0, 2) || '??';
  const version = buf[0xbc];
  const headerChecksum = buf[0xbd];
  const expectedChecksum = computeHeaderChecksum(buf);
  const checksumValid = headerChecksum === expectedChecksum;
  const logoValid = checkNintendoLogo(buf);
  const crc32 = computeCrc32Buf(buf);

  const catalogEntry = GAME_CATALOG[gameCode] || null;
  const saveSig = detectSaveSignature(buf);
  const batteryless = detectBatterylessSaveLayout(buf);

  // Sondeo profundo con motores web (disponibilidad exacta de cada parche)
  const webFeatures = {
    bundleLoaded: false,
    supportedGen3: Boolean(catalogEntry),
    evIvReady: false,
    repelReady: false,
    wallClockReady: false,
    trainerCardSidReady: false,
    agbFlashReady: false,
    bundleError: null,
  };

  try {
    const engines = loadWebEngines();
    webFeatures.bundleLoaded = true;
    const u8 = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);

    // Escaneo agb_flash 1M (sirve para Batteryless NOR y parche SRAM 64 KB)
    const flashScan = engines.scanAgbFlashSymbols(u8);
    webFeatures.agbFlashReady = Boolean(flashScan && flashScan.ready);

    if (catalogEntry) {
      if (catalogEntry.engine === 'pokeruby') {
        const a = engines.analyzeGbaRom(u8, fileName, gameCode);
        webFeatures.evIvReady = Boolean(a.nativeSymbols && a.nativeSymbols.ready);
        webFeatures.repelReady = Boolean(a.repelSymbols && a.repelSymbols.ready);
        webFeatures.wallClockReady = Boolean(a.wallClockSymbols && a.wallClockSymbols.ready);
        webFeatures.trainerCardSidReady = Boolean(a.trainerCardSidSymbols && a.trainerCardSidSymbols.ready);
      } else if (catalogEntry.engine === 'pokeemerald') {
        const a = engines.analyzeEmeraldRom(u8, fileName, gameCode);
        webFeatures.evIvReady = Boolean(a.symbols && a.symbols.patcherCalibrated);
        webFeatures.repelReady = Boolean(a.repelSymbols && a.repelSymbols.ready);
        webFeatures.wallClockReady = Boolean(a.wallClockSymbols && a.wallClockSymbols.ready);
        webFeatures.trainerCardSidReady = Boolean(a.trainerCardSidSymbols && a.trainerCardSidSymbols.ready);
      } else if (catalogEntry.engine === 'pokefirered') {
        const a = engines.analyzeLeafGreenRom(u8, fileName, gameCode);
        webFeatures.evIvReady = Boolean(a.symbols && a.symbols.patcherCalibrated);
        webFeatures.repelReady = Boolean(a.repelSymbols && a.repelSymbols.ready);
        webFeatures.wallClockReady = false; // Kanto no tiene reloj de pared RTC
        webFeatures.trainerCardSidReady = Boolean(a.trainerCardSidSymbols && a.trainerCardSidSymbols.ready);
      }
    }
  } catch (err) {
    webFeatures.bundleError = err instanceof Error ? err.message : String(err);
  }

  return {
    filePath,
    fileName,
    sizeBytes: buf.length,
    sizeMB: Number((buf.length / (1024 * 1024)).toFixed(2)),
    title,
    gameCode,
    makerCode,
    version,
    crc32,
    logoValid,
    checksumValid,
    headerChecksumHex: formatHex(headerChecksum, 2),
    gameName: catalogEntry ? catalogEntry.name : `ROM GBA generica (${gameCode})`,
    engine: catalogEntry ? catalogEntry.engine : 'generic',
    region: catalogEntry ? catalogEntry.region : 'N/A',
    isHoenn: catalogEntry ? catalogEntry.isHoenn : false,
    saveSig,
    batteryless,
    webFeatures,
  };
}

module.exports = {
  GBA_ROM_BASE,
  SAVE_MAGIC_POKEMON_GEN3,
  GAME_CATALOG,
  computeCrc32Buf,
  formatHex,
  loadWebEngines,
  detectBatterylessSaveLayout,
  analyzeGbaRomQuick,
};
