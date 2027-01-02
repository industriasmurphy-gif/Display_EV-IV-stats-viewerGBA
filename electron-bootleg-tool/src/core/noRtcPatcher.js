/**
 * src/core/noRtcPatcher.js
 *
 * Parcheador No-RTC independiente para Pokemon Hoenn (Rubi, Zafiro y Esmeralda — ES & EN).
 *
 * Que hace y por que es critico en cartuchos piratas sin pila/RTC:
 *   1. Localiza dinamicamente el modulo `siirtc.o` buscando literales al puerto GPIO del
 *      reloj interno en la cabecera de ROM (`0x080000C4`).
 *   2. Localiza `RtcGetErrorStatus()` y `RtcInit()` en `rtc.o`.
 *   3. Parchea `RtcGetErrorStatus()` con:
 *        mov r0, #0   (0x2000)
 *        bx  lr       (0x4770)
 *        nop          (0x46C0)
 *      -> Elimina permanentemente la pantalla "La pila interna se ha agotado".
 *   4. Parchea `RtcInit()` para fijar `sErrorStatus = 1` en RAM y retornar de inmediato
 *      sin escribir nunca en `0x080000C4` (GPIO), evitando comandos espurios sobre chips
 *      NOR Flash de cartuchos repro al arrancar o jugar.
 *
 * Se usa cuando el usuario elige Modo Bootleg + "Sin RTC / Pila agotada" junto con
 * guardado SRAM 64 KB o Flash 1M dedicado (en modo Batteryless NOR ya viene integrado).
 */

const { GBA_ROM_BASE, formatHex } = require('./romAnalyzer');

function readU16(rom, off) {
  return rom[off] | (rom[off + 1] << 8);
}

function readU32(rom, off) {
  return (rom[off] | (rom[off + 1] << 8) | (rom[off + 2] << 16) | (rom[off + 3] << 24)) >>> 0;
}

function writeU16(rom, off, val) {
  rom[off] = val & 0xff;
  rom[off + 1] = (val >>> 8) & 0xff;
}

function writeU32(rom, off, val) {
  rom[off] = val & 0xff;
  rom[off + 1] = (val >>> 8) & 0xff;
  rom[off + 2] = (val >>> 16) & 0xff;
  rom[off + 3] = (val >>> 24) & 0xff;
}

function isIwramAddr(addr) {
  return addr >= 0x03000000 && addr < 0x03008000;
}

function findU32Occurrences(rom, target, start = 0, end = rom.length) {
  const hits = [];
  const s = Math.max(0, start & ~3);
  const e = Math.min(rom.length - 4, end & ~3);
  const needle = target >>> 0;
  for (let off = s; off <= e; off += 4) {
    if (readU32(rom, off) === needle) hits.push(off);
  }
  return hits;
}

function decodeBlTarget(rom, off) {
  if (off < 0 || off + 4 > rom.length) return null;
  const hi = readU16(rom, off);
  const lo = readU16(rom, off + 2);
  if ((hi & 0xf800) !== 0xf000 || (lo & 0xf800) !== 0xf800) return null;
  let imm = ((hi & 0x07ff) << 12) | ((lo & 0x07ff) << 1);
  if (imm & 0x00400000) imm |= ~0x007fffff;
  return (GBA_ROM_BASE + off + 4 + imm) >>> 0;
}

function collectFunctionLiteralPool(rom, funcOff, maxScan = 0x160) {
  const vals = [];
  const limit = Math.min(rom.length - 2, funcOff + maxScan);
  for (let off = funcOff; off < limit; off += 2) {
    const ins = readU16(rom, off);
    if (off > funcOff + 8 && (ins & 0xff00) === 0xb500) break;
    if ((ins & 0xf800) === 0x4800) {
      const poolOff = (((off + 4) & ~3) + (ins & 0xff) * 4) >>> 0;
      if (poolOff + 4 <= rom.length) {
        vals.push(readU32(rom, poolOff));
      }
    }
  }
  return vals;
}

/**
 * Aplica el parche No-RTC sobre un Uint8Array de ROM GBA (modifica in-place).
 * Devuelve un informe con las direcciones parcheadas.
 */
function patchHoennNoRtc(rom, log = []) {
  // Buscar literales GPIO 0x080000C4 propios del driver SII RTC de Hoenn
  const gpioHits = findU32Occurrences(rom, 0x080000c4, 0x000200, Math.min(rom.length, 0x400000));
  if (gpioHits.length < 2) {
    log.push('No-RTC: ROM sin driver de reloj fisico SII RTC (Kanto / no aplica).');
    return {
      applicable: false,
      patched: false,
      rtcGetErrorStatusAddr: null,
      rtcInitAddr: null,
      note: 'No aplicable (Kanto / sin RTC fisico)',
    };
  }

  const siiMin = (GBA_ROM_BASE + Math.max(0, gpioHits[0] - 0x200)) >>> 0;
  const siiMax = (GBA_ROM_BASE + Math.min(rom.length, gpioHits[gpioHits.length - 1] + 0x900)) >>> 0;

  function readLdrPcVal(insOff) {
    const hw = readU16(rom, insOff);
    if ((hw & 0xf800) !== 0x4800) return null;
    const poolOff = (((insOff + 4) & ~3) + (hw & 0xff) * 4) >>> 0;
    if (poolOff + 4 > rom.length) return null;
    return readU32(rom, poolOff);
  }

  // 1. Localizar RtcCalcLocalTime() como ancla de rtc.o
  let rtcCalcOff = null;
  const emEnd = Math.min(rom.length - 0x30, 0x060000);
  for (let p = 0x002000; p < emEnd; p += 2) {
    if (readU16(rom, p) !== 0xb510) continue; // push {r4, lr}
    if ((readU16(rom, p + 2) & 0xff00) !== 0x4c00) continue; // ldr r4, =sRtc
    if (readU16(rom, p + 4) !== 0x1c20) continue; // mov r0, r4
    if (!decodeBlTarget(rom, p + 6)) continue;
    if ((readU16(rom, p + 10) & 0xff00) !== 0x4900) continue; // ldr r1, =gLocalTime

    // Variante pokeemerald
    if (
      (readU16(rom, p + 12) & 0xff00) === 0x4800 &&
      readU16(rom, p + 14) === 0x6802 &&
      readU16(rom, p + 16) === 0x3298 &&
      readU16(rom, p + 18) === 0x1c20 &&
      decodeBlTarget(rom, p + 20) !== null &&
      readU16(rom, p + 24) === 0xbc10
    ) {
      const sRtc = readLdrPcVal(p + 2);
      const localTime = readLdrPcVal(p + 10);
      if (sRtc && isIwramAddr(sRtc) && localTime && isIwramAddr(localTime) && sRtc !== localTime) {
        rtcCalcOff = p;
        break;
      }
    }

    // Variante pokeruby
    if (
      (readU16(rom, p + 12) & 0xff00) === 0x4a00 &&
      readU16(rom, p + 14) === 0x1c20 &&
      decodeBlTarget(rom, p + 16) !== null &&
      readU16(rom, p + 20) === 0xbc10
    ) {
      const sRtc = readLdrPcVal(p + 2);
      const localTime = readLdrPcVal(p + 10);
      const offPtr = readLdrPcVal(p + 12);
      if (
        sRtc && isIwramAddr(sRtc) &&
        localTime && isIwramAddr(localTime) &&
        sRtc !== localTime &&
        offPtr && offPtr >= 0x02020000 && offPtr < 0x02040000
      ) {
        rtcCalcOff = p;
        break;
      }
    }
  }

  let winStart = 0;
  let winEnd = 0;
  if (rtcCalcOff !== null) {
    winStart = Math.max(0, rtcCalcOff - 0x500);
    winEnd = Math.min(rom.length - 0x20, rtcCalcOff + 0x300);
  } else {
    // Fallback: localizar cualquier funcion en rtc.o con >= 2 llamadas BL hacia siirtc.o
    const scanEnd = Math.min(rom.length - 0x40, 0x200000);
    for (let p = 0x001000; p < scanEnd; p += 2) {
      if ((readU16(rom, p) & 0xff00) !== 0xb500) continue;
      let siiCalls = 0;
      for (let q = p; q < Math.min(rom.length - 4, p + 0xe0); q += 2) {
        if (q > p + 4 && (readU16(rom, q) & 0xff00) === 0xb500) break;
        const tgt = decodeBlTarget(rom, q);
        if (tgt !== null && tgt >= siiMin && tgt <= siiMax) {
          siiCalls++;
          q += 2;
        }
      }
      if (siiCalls >= 2) {
        winStart = Math.max(0, p - 0x500);
        winEnd = Math.min(rom.length - 0x20, p + 0x500);
        break;
      }
    }
    if (winEnd === 0) {
      log.push('No-RTC: No se pudo localizar rtc.o en esta ROM.');
      return {
        applicable: true,
        patched: false,
        rtcGetErrorStatusAddr: null,
        rtcInitAddr: null,
        note: 'No se localizo rtc.o',
      };
    }
  }

  // 2. Buscar RtcGetErrorStatus(): ldr r0, =sErrorStatus; ldrh r0, [r0, #0]; bx lr
  const errCandidates = [];
  for (let p = winStart; p < winEnd; p += 2) {
    const ins0 = readU16(rom, p);
    const ins1 = readU16(rom, p + 2);
    const ins2 = readU16(rom, p + 4);
    if ((ins0 & 0xff00) === 0x4800 && ins1 === 0x8800 && ins2 === 0x4770) {
      const val = readLdrPcVal(p);
      if (val !== null && (isIwramAddr(val) || (val >= 0x02000000 && val < 0x02040000))) {
        errCandidates.push({ off: p, ram: val });
      }
    }
  }

  let rtcGetErrorStatusOff = null;
  let sErrorStatusAddr = null;
  let rtcInitOff = null;

  for (const cand of errCandidates) {
    for (let p = winStart; p < winEnd; p += 2) {
      if ((readU16(rom, p) & 0xff00) !== 0xb500) continue;
      const poolVals = collectFunctionLiteralPool(rom, p, 0x160);
      if (!poolVals.includes(cand.ram)) continue;

      let siiCalls = 0;
      for (let q = p; q < Math.min(rom.length - 4, p + 0xe0); q += 2) {
        if (q > p + 4 && (readU16(rom, q) & 0xff00) === 0xb500) break;
        const tgt = decodeBlTarget(rom, q);
        if (tgt !== null && tgt >= siiMin && tgt <= siiMax) {
          siiCalls++;
          q += 2;
        }
      }
      if (siiCalls >= 2) {
        rtcGetErrorStatusOff = cand.off;
        sErrorStatusAddr = cand.ram;
        rtcInitOff = p;
        break;
      }
    }
    if (rtcInitOff !== null) break;
  }

  if (rtcGetErrorStatusOff === null && errCandidates.length === 1) {
    rtcGetErrorStatusOff = errCandidates[0].off;
    sErrorStatusAddr = errCandidates[0].ram;
  }

  let patchedAny = false;
  if (rtcGetErrorStatusOff !== null) {
    writeU16(rom, rtcGetErrorStatusOff + 0, 0x2000); // mov r0, #0
    writeU16(rom, rtcGetErrorStatusOff + 2, 0x4770); // bx lr
    writeU16(rom, rtcGetErrorStatusOff + 4, 0x46c0); // nop
    patchedAny = true;
    log.push(
      `No-RTC: RtcGetErrorStatus @ ${formatHex(GBA_ROM_BASE + rtcGetErrorStatusOff)} -> retorna 0 (aviso de pila eliminado)`
    );
  }

  if (rtcInitOff !== null && sErrorStatusAddr !== null) {
    if ((rtcInitOff & 3) === 0) {
      writeU16(rom, rtcInitOff + 0, 0x2001); // mov r0, #1
      writeU16(rom, rtcInitOff + 2, 0x4901); // ldr r1, [pc, #4] -> +8
      writeU16(rom, rtcInitOff + 4, 0x8008); // strh r0, [r1, #0]
      writeU16(rom, rtcInitOff + 6, 0x4770); // bx lr
      writeU32(rom, rtcInitOff + 8, sErrorStatusAddr);
    } else {
      writeU16(rom, rtcInitOff + 0, 0x2001);
      writeU16(rom, rtcInitOff + 2, 0x4901); // ldr r1, [pc, #4] -> +10
      writeU16(rom, rtcInitOff + 4, 0x8008);
      writeU16(rom, rtcInitOff + 6, 0x4770);
      writeU16(rom, rtcInitOff + 8, 0x46c0);
      writeU32(rom, rtcInitOff + 10, sErrorStatusAddr);
    }
    patchedAny = true;
    log.push(
      `No-RTC: RtcInit @ ${formatHex(GBA_ROM_BASE + rtcInitOff)} -> bloqueadas escrituras GPIO 0x080000C4`
    );
  }

  return {
    applicable: true,
    patched: patchedAny,
    rtcGetErrorStatusAddr: rtcGetErrorStatusOff !== null ? (GBA_ROM_BASE + rtcGetErrorStatusOff) >>> 0 : null,
    rtcInitAddr: rtcInitOff !== null ? (GBA_ROM_BASE + rtcInitOff) >>> 0 : null,
    note: patchedAny
      ? 'No-RTC aplicado (sin aviso de pila agotada ni accesos GPIO)'
      : 'No se pudo aplicar No-RTC automaticamente',
  };
}

module.exports = {
  patchHoennNoRtc,
};
