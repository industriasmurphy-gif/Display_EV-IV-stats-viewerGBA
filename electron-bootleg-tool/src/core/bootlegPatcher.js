/**
 * src/core/bootlegPatcher.js
 *
 * Orquestador unificado del Modulo 1 (Parcheador de ROM GBA):
 *
 * Soporta ambos flujos de trabajo solicitados:
 *   A) MODO ORIGINAL / EMULADOR (`targetMode: 'original'`):
 *        - Aplica unicamente los parches Gen 3 de la web seleccionados por el usuario
 *          (Pantalla EV/IV, Censura de Huevo, Repelente Reutilizable, Reloj de Pared Auto-RTC
 *          en Hoenn, SID en Ficha de Entrenador) para las 10 versiones de Pokemon Gen 3
 *          (Rubi, Zafiro, Esmeralda, Rojo Fuego y Verde Hoja en ES/EN).
 *        - Mantiene intacto el guardado nativo FLASH 1M (128 KB) y el RTC nativo.
 *
 *   B) MODO CARTUCHO PIRATA / REPRO (`targetMode: 'bootleg'`):
 *        - Aplica primero los parches Gen 3 de la web seleccionados (opcionales: el usuario
 *          incluso puede desmarcarlos todos si solo quiere convertir una ROM a bootleg).
 *        - Aplica la configuracion exacta de hardware del cartucho pirata elegida:
 *            * Guardado (`storageMode`):
 *                - 'batteryless' : Autoguardado en NOR ROM sin pila (128 KB en 0x08FC0000 +
 *                                  respaldo atomico en 0x08FA0000, silenciado de audio,
 *                                  proteccion ECC M29EW y soporte 7 protocolos NOR).
 *                - 'sram'        : Parche FLASH1M -> SRAM 64 KB en 0x0E000000 (para repros
 *                                  con chip SRAM/FRAM en la placa).
 *                - 'flash1m'     : Conserva FLASH 1M dedicado (para repros con chip Flash 1M).
 *            * Reloj interno (`rtcMode`):
 *                - 'nortc'       : Elimina el aviso de pila agotada en Hoenn y bloquea
 *                                  escrituras GPIO a 0x080000C4.
 *                - 'keep'        : Conserva el reloj RTC original intacto (incluso en modo
 *                                  batteryless restaura los bytes de RtcGetErrorStatus y
 *                                  RtcInit si el usuario tiene un repro con RTC funcional).
 */

const fs = require('fs');
const path = require('path');

const {
  GBA_ROM_BASE,
  GAME_CATALOG,
  computeCrc32Buf,
  formatHex,
  loadWebEngines,
} = require('./romAnalyzer');
const { patchHoennNoRtc } = require('./noRtcPatcher');
const { patchRomForSramRepro } = require('./sramPatcher');

/**
 * Ejecuta la capa de parches de la aplicacion web (EV/IV, Huevo, Repelente, Auto-RTC, SID)
 * sobre el juego Gen 3 detectado.
 */
function applyWebGen3Patches(inputBytes, fileName, gameCode, webOpts, engines, logs, warnings) {
  const catalog = GAME_CATALOG[gameCode];
  const wantsAnyWebPatch = Boolean(
    webOpts.enableEvIvScreen ||
      webOpts.enableReusableRepel ||
      webOpts.enableAutoRtcClock ||
      webOpts.enableTrainerCardSid
  );

  if (!wantsAnyWebPatch) {
    logs.push('Parches web Gen 3: omitidos por el usuario (solo transformacion de hardware).');
    return { bytes: new Uint8Array(inputBytes), appliedTags: [] };
  }

  if (!catalog) {
    warnings.push(
      `Game ID "${gameCode}" no pertenece a las 10 ROMs Pokemon Gen 3 soportadas; se omitieron los parches web.`
    );
    return { bytes: new Uint8Array(inputBytes), appliedTags: [] };
  }

  const appliedTags = [];
  if (webOpts.enableEvIvScreen) appliedTags.push('EVIV');
  if (webOpts.enableReusableRepel) appliedTags.push('REPEL');
  if (webOpts.enableAutoRtcClock && catalog.isHoenn) appliedTags.push('AUTORELOJ');
  if (webOpts.enableTrainerCardSid) appliedTags.push('SID');

  // 1) Motor pokeruby: Rubi (AXVS/AXVE) y Zafiro (AXPS/AXPE)
  if (catalog.engine === 'pokeruby') {
    const analysis = engines.analyzeGbaRom(inputBytes, fileName, gameCode);
    const opts = {
      enableEvIvScreen: Boolean(webOpts.enableEvIvScreen),
      enableEggCensor: Boolean(webOpts.censorEggIv),
      enableReusableRepel: Boolean(webOpts.enableReusableRepel),
      enableAutoRtcClock: Boolean(webOpts.enableAutoRtcClock),
      enableTrainerCardSid: Boolean(webOpts.enableTrainerCardSid),
    };

    let report;
    if (gameCode === 'AXVS') report = engines.patchRubyRomSpanish(analysis, opts);
    else if (gameCode === 'AXVE') report = engines.patchRubyRomEnglish(analysis, opts);
    else if (gameCode === 'AXPS') report = engines.patchSapphireRomSpanish(analysis, opts);
    else report = engines.patchSapphireRomEnglish(analysis, opts);

    if (Array.isArray(report.warnings)) warnings.push(...report.warnings);
    logs.push(
      `Motor pokeruby (${gameCode}): payload inyectado @ ${formatHex(report.injectedPayloadAddr)} (${report.injectedPayloadBytes.length} B, ${report.hooks.length} hooks)`
    );
    return { bytes: report.patchedRom, appliedTags };
  }

  // 2) Motor pokeemerald: Esmeralda (BPES/BPEE)
  if (catalog.engine === 'pokeemerald') {
    const analysis = engines.analyzeEmeraldRom(inputBytes, fileName, gameCode);
    const freeSpace =
      (analysis.freeSpaceBlocks && analysis.freeSpaceBlocks[0] && analysis.freeSpaceBlocks[0].gbaAddress) ||
      0x08f00000;
    const report = engines.patchEmeraldRom(analysis, {
      target: gameCode,
      freeSpaceAddress: freeSpace,
      enableEvIvScreen: Boolean(webOpts.enableEvIvScreen),
      censorEggIv: Boolean(webOpts.censorEggIv),
      enableReusableRepel: Boolean(webOpts.enableReusableRepel),
      enableAutoRtcClock: Boolean(webOpts.enableAutoRtcClock),
      enableTrainerCardSid: Boolean(webOpts.enableTrainerCardSid),
    });
    if (Array.isArray(report.verificationLog)) logs.push(...report.verificationLog);
    return { bytes: report.patchedRom, appliedTags };
  }

  // 3) Motor pokefirered: Rojo Fuego (BPRS/BPRE) y Verde Hoja (BPGS/BPGE)
  if (catalog.engine === 'pokefirered') {
    const analysis = engines.analyzeLeafGreenRom(inputBytes, fileName, gameCode);
    const freeSpace =
      analysis.selectedFreeSpace ||
      (analysis.freeSpaceBlocks && analysis.freeSpaceBlocks[0] && analysis.freeSpaceBlocks[0].gbaAddress) ||
      0x08f00000;
    const report = engines.buildLeafGreenPatch(analysis, {
      target: gameCode,
      freeSpaceAddress: freeSpace,
      enableEvIvScreen: Boolean(webOpts.enableEvIvScreen),
      censorEggIv: Boolean(webOpts.censorEggIv),
      enableReusableRepel: Boolean(webOpts.enableReusableRepel),
      enableTrainerCardSid: Boolean(webOpts.enableTrainerCardSid),
    });
    if (Array.isArray(report.verificationLog)) logs.push(...report.verificationLog);
    return { bytes: report.patchedRom, appliedTags };
  }

  return { bytes: new Uint8Array(inputBytes), appliedTags: [] };
}

/**
 * Ejecuta el pipeline completo de parcheo en memoria sin tocar la ROM original.
 */
function patchGbaRomUnified(inputPath, options = {}) {
  if (!fs.existsSync(inputPath)) {
    throw new Error(`No se encontro la ROM de entrada: ${inputPath}`);
  }

  const engines = loadWebEngines();
  const rawBuf = fs.readFileSync(inputPath);
  const fileName = path.basename(inputPath);
  const originalCrc32 = computeCrc32Buf(rawBuf);

  // Leer Game ID en 0xAC..0xAF
  const gameCode = rawBuf.subarray(0xac, 0xb0).toString('ascii').replace(/\0/g, '').trim();
  const catalog = GAME_CATALOG[gameCode] || null;

  const targetMode = options.targetMode === 'bootleg' ? 'bootleg' : 'original';
  const storageMode = options.storageMode || 'batteryless'; // 'batteryless' | 'sram' | 'flash1m'
  const rtcMode = options.rtcMode || 'nortc'; // 'nortc' | 'keep'

  const webOpts = {
    enableEvIvScreen: options.enableEvIvScreen !== false,
    censorEggIv: options.censorEggIv !== false,
    enableReusableRepel: Boolean(options.enableReusableRepel),
    enableAutoRtcClock: Boolean(options.enableAutoRtcClock),
    enableTrainerCardSid: Boolean(options.enableTrainerCardSid),
  };

  // Si estamos en bootleg sin RTC, desactivar automaticamente Reloj Auto-RTC para evitar conflicto
  const warnings = [];
  if (targetMode === 'bootleg' && rtcMode === 'nortc' && webOpts.enableAutoRtcClock) {
    webOpts.enableAutoRtcClock = false;
    warnings.push(
      'Se desactivo "Reloj de Pared Auto-RTC" automaticamente porque seleccionaste un cartucho pirata sin RTC.'
    );
  }

  const logs = [];
  logs.push(`Archivo de entrada: ${fileName} (${(rawBuf.length / (1024 * 1024)).toFixed(2)} MB, CRC32 ${originalCrc32})`);
  logs.push(`Juego detectado: ${catalog ? catalog.name : gameCode} [${gameCode}]`);
  logs.push(
    targetMode === 'original'
      ? 'Destino seleccionado: Emulador / Cartucho Original (FLASH 1M + RTC nativo)'
      : `Destino seleccionado: Cartucho Pirata / Repro (Guardado=${storageMode.toUpperCase()}, RTC=${rtcMode.toUpperCase()})`
  );

  // Paso 1: Parches web Gen 3
  const inputU8 = new Uint8Array(rawBuf.buffer, rawBuf.byteOffset, rawBuf.byteLength);
  const webStage = applyWebGen3Patches(inputU8, fileName, gameCode, webOpts, engines, logs, warnings);
  let workingBytes = webStage.bytes;

  // Paso 2: Parches de hardware si el destino es Cartucho Pirata / Bootleg
  let saveOffsetHex = 'Nativo (FLASH 1M)';
  let backupOffsetHex = 'N/A';
  const hwTags = [];

  if (targetMode === 'bootleg') {
    if (storageMode === 'batteryless') {
      // Guardar snapshot previo por si el usuario pidio conservar RTC (rtcMode === 'keep')
      const beforeBatteryless = rtcMode === 'keep' ? new Uint8Array(workingBytes) : null;
      const blRes = engines.patchRomForBatterylessRepro(workingBytes);
      workingBytes = blRes.patchedRom;
      logs.push(...blRes.verificationLog);
      saveOffsetHex = formatHex((blRes.saveBlockAddr - GBA_ROM_BASE) >>> 0);
      backupOffsetHex = formatHex((blRes.backupBlockAddr - GBA_ROM_BASE) >>> 0);
      hwTags.push('BOOTLEG_NOR');

      if (rtcMode === 'keep' && beforeBatteryless && blRes.noRtc && blRes.noRtc.patched) {
        // Restaurar RtcGetErrorStatus (6 bytes) y RtcInit (14 bytes max) para conservar RTC fisico
        if (blRes.noRtc.rtcGetErrorStatusAddr) {
          const off = (blRes.noRtc.rtcGetErrorStatusAddr - GBA_ROM_BASE) >>> 0;
          workingBytes.set(beforeBatteryless.subarray(off, off + 6), off);
        }
        if (blRes.noRtc.rtcInitAddr) {
          const off = (blRes.noRtc.rtcInitAddr - GBA_ROM_BASE) >>> 0;
          workingBytes.set(beforeBatteryless.subarray(off, off + 14), off);
        }
        logs.push('RTC conservado: se restauraron RtcGetErrorStatus y RtcInit originales a peticion del usuario.');
        hwTags.push('ConRTC');
      } else if (rtcMode === 'nortc') {
        hwTags.push('NoRTC');
      }
    } else if (storageMode === 'sram') {
      const sramRes = patchRomForSramRepro(workingBytes, engines.scanAgbFlashSymbols);
      workingBytes = sramRes.patchedRom;
      logs.push(...sramRes.verificationLog);
      saveOffsetHex = '0x0E000000 (SRAM 64 KB)';
      hwTags.push('BOOTLEG_SRAM');
      warnings.push(
        'Modo SRAM 64 KB aplicado: recuerda que los sectores 16..31 se envuelven en 64 KB (adecuado para repros con chip SRAM/FRAM).'
      );

      if (rtcMode === 'nortc') {
        patchHoennNoRtc(workingBytes, logs);
        hwTags.push('NoRTC');
      }
    } else if (storageMode === 'flash1m') {
      saveOffsetHex = 'FLASH 1M (Chip dedicado)';
      hwTags.push('REPRO_FLASH1M');
      if (rtcMode === 'nortc') {
        patchHoennNoRtc(workingBytes, logs);
        hwTags.push('NoRTC');
      } else {
        logs.push('Modo Flash 1M + Con RTC: no se modificaron rutinas de guardado ni RTC.');
      }
    }
  } else {
    hwTags.push('ORIGINAL');
  }

  const patchedBuffer = Buffer.from(workingBytes.buffer, workingBytes.byteOffset, workingBytes.byteLength);
  const patchedCrc32 = computeCrc32Buf(patchedBuffer);

  // Nombre sugerido claro y seguro para nunca pisar la ROM original
  const cleanBase = fileName.replace(/\.gba$/i, '');
  const suffixParts = [...webStage.appliedTags, ...hwTags];
  const suggestedFileName = `${cleanBase}_${suffixParts.join('_') || 'PATCHED'}.gba`;

  return {
    patchedBuffer,
    suggestedFileName,
    summary: {
      gameCode,
      gameName: catalog ? catalog.name : gameCode,
      targetMode,
      storageMode: targetMode === 'bootleg' ? storageMode : 'flash1m',
      rtcMode: targetMode === 'bootleg' ? rtcMode : 'keep',
      originalCrc32,
      patchedCrc32,
      saveOffsetHex,
      backupOffsetHex,
      appliedFeatures: webStage.appliedTags,
      warnings,
      logs,
    },
  };
}

module.exports = {
  patchGbaRomUnified,
};
