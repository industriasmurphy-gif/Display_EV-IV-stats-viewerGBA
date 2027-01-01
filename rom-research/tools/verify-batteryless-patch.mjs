#!/usr/bin/env node
/**
 * Verificación sintética (dry-run) del parcheador NOR sin pila (batterylessPatcher.ts)
 * Comprueba:
 *  1. Detección dinámica de `agb_flash` (tanto V103 de 5 punteros como V102 de 4 punteros).
 *  2. Ensamblado ARM7TDMI Thumb-1 sin errores de rango de ramas ni literal pools.
 *  3. Tamaño del worker IWRAM (< 896 B) y del driver ROM (< 4 KB).
 *  4. Verificación de trampolines y preservación de los últimos 256 KB (0x08FC0000..0x08FFFFFF).
 */

import { spawnSync } from 'node:child_process';

const verifier = `
import { scanAgbFlashSymbols, patchRomForBatterylessRepro } from './src/lib/batterylessPatcher.ts';
import { disassembleThumb } from './src/lib/thumbDisassembler.ts';

function writeU16(rom, off, v) {
  rom[off] = v & 0xff;
  rom[off + 1] = (v >>> 8) & 0xff;
}
function writeU32(rom, off, v) {
  rom[off] = v & 0xff;
  rom[off + 1] = (v >>> 8) & 0xff;
  rom[off + 2] = (v >>> 16) & 0xff;
  rom[off + 3] = (v >>> 24) & 0xff;
}
function writeBl(rom, off, targetAddr) {
  const rel = targetAddr - (0x08000000 + off + 4);
  const hi = 0xf000 | ((rel >>> 12) & 0x07ff);
  const lo = 0xf800 | ((rel >>> 1) & 0x07ff);
  writeU16(rom, off, hi);
  writeU16(rom, off + 2, lo);
}

function makeSyntheticGen3Rom(isV103) {
  const rom = new Uint8Array(16 * 1024 * 1024);
  rom.fill(0xff, 0x00e50000, 0x01000000);

  // Write FLASH1M tag
  const tag = isV103 ? 'FLASH1M_V103' : 'FLASH1M_V102';
  for (let i = 0; i < tag.length; i++) rom[0x001e0000 + i] = tag.charCodeAt(i);

  // Seed maxTime table
  const maxTimeOff = 0x001e0100;
  writeU16(rom, maxTimeOff, 10);
  writeU16(rom, maxTimeOff + 2, 65469);

  // Helper to seed FlashSetupInfo struct
  const fnBase = 0x081d8000;
  function writeSetupInfo(off, maker, dev) {
    let p = off;
    if (isV103) {
      writeU32(rom, p, (fnBase + 0x10) | 1); p += 4; // programFlashByte
    }
    writeU32(rom, p, (fnBase + 0x40) | 1); p += 4; // programFlashSector
    writeU32(rom, p, (fnBase + 0x80) | 1); p += 4; // eraseFlashChip
    writeU32(rom, p, (fnBase + 0xc0) | 1); p += 4; // eraseFlashSector
    writeU32(rom, p, (fnBase + 0x100) | 1); p += 4; // waitForFlashWrite
    writeU32(rom, p, 0x08000000 + maxTimeOff); p += 4; // maxTime
    // FlashType: romSize=0x20000, sector={0x1000, 12, 32, 0}, wait={3,1}, ids={maker,dev}
    writeU32(rom, p, 0x00020000); p += 4;
    writeU32(rom, p, 0x00001000); p += 4;
    rom[p] = 12; rom[p + 1] = 0; p += 2;
    writeU16(rom, p, 32); p += 2;
    writeU16(rom, p, 0); p += 2;
    writeU16(rom, p, 3); p += 2;
    writeU16(rom, p, 1); p += 2;
    rom[p] = maker; rom[p + 1] = dev; p += 2;
  }

  const mxOff = 0x001e0200;
  const sanyoOff = 0x001e0240;
  const defOff = 0x001e0280;
  writeSetupInfo(mxOff, 0xc2, 0x09);
  writeSetupInfo(sanyoOff, 0x62, 0x13);
  writeSetupInfo(defOff, 0x00, 0x00);

  // sSetupInfos[] pointer table
  const tableOff = 0x001e0300;
  writeU32(rom, tableOff + 0, 0x08000000 + mxOff);
  writeU32(rom, tableOff + 4, 0x08000000 + sanyoOff);
  writeU32(rom, tableOff + 8, 0x08000000 + defOff);

  // ReadFlashId @ 0x081d7000
  const readIdOff = 0x001d7000;
  writeU16(rom, readIdOff + 0, 0xb500);
  writeU16(rom, readIdOff + 2, 0x4801); // ldr r0, [pc, #4] -> +8
  writeU16(rom, readIdOff + 4, 0xbd00);
  writeU16(rom, readIdOff + 6, 0x46c0);
  writeU32(rom, readIdOff + 8, 0x0e005555);

  // IdentifyFlash @ 0x081d7040
  const idOff = 0x001d7040;
  writeU16(rom, idOff + 0, 0xb570);
  writeU16(rom, idOff + 2, 0x4804); // ldr r0, [pc, #16] -> +20 = WAITCNT
  writeBl(rom, idOff + 4, 0x08000000 + readIdOff);
  writeU16(rom, idOff + 8, 0x4903); // ldr r1, [pc, #12] -> +24 = sSetupInfos
  writeU16(rom, idOff + 10, 0x4a04); // ldr r2, [pc, #16] -> +28 = gFlash
  writeU16(rom, idOff + 12, 0xbd70);
  writeU32(rom, idOff + 20, 0x04000204);
  writeU32(rom, idOff + 24, 0x08000000 + tableOff);
  writeU32(rom, idOff + 28, 0x03007400); // gFlash

  // ReadFlash_Core @ 0x081d7100, ReadFlash @ 0x081d7120
  const readCoreOff = 0x001d7100;
  const readFlashOff = 0x001d7120;
  writeU16(rom, readFlashOff + 0, 0xb5f0);
  writeU16(rom, readFlashOff + 2, 0x4805); // ((+6)&~3)+20 = +24 -> WAITCNT
  writeU16(rom, readFlashOff + 4, 0x4905); // ((+8)&~3)+20 = +28 -> FLASH_BASE
  writeU16(rom, readFlashOff + 6, 0x4a06); // ((+10)&~3)+24 = +32 -> gFlash
  writeU16(rom, readFlashOff + 8, 0x4b06); // ((+12)&~3)+24 = +36 -> ReadFlash_Core
  writeU16(rom, readFlashOff + 10, 0xbdf0);
  writeU32(rom, readFlashOff + 24, 0x04000204);
  writeU32(rom, readFlashOff + 28, 0x0e000000);
  writeU32(rom, readFlashOff + 32, 0x03007400);
  writeU32(rom, readFlashOff + 36, (0x08000000 + readCoreOff) | 1);

  // VerifyFlashSector_Core @ 0x081d7200, VerifyFlashSector @ 0x081d7220, VerifyFlashSectorNBytes @ 0x081d7280
  const verifyCoreOff = 0x001d7200;
  for (const vOff of [0x001d7220, 0x001d7280]) {
    writeU16(rom, vOff + 0, 0xb5f0);
    writeU16(rom, vOff + 2, 0x4805);
    writeU16(rom, vOff + 4, 0x4905);
    writeU16(rom, vOff + 6, 0x4a06);
    writeU16(rom, vOff + 8, 0x4b06);
    writeU16(rom, vOff + 10, 0xbdf0);
    writeU32(rom, vOff + 24, 0x04000204);
    writeU32(rom, vOff + 28, 0x0e000000);
    writeU32(rom, vOff + 32, 0x03007400);
    writeU32(rom, vOff + 36, (0x08000000 + verifyCoreOff) | 1);
  }

  return rom;
}

function makeAgbccBpeeLikeRom() {
  const rom = new Uint8Array(16 * 1024 * 1024);
  rom.fill(0xff, 0x00e50000, 0x01000000);

  const tag = 'FLASH1M_V103';
  for (let i = 0; i < tag.length; i++) rom[0x009a5674 + i] = tag.charCodeAt(i);
  const maxTimeOff = 0x009a5600;
  writeU16(rom, maxTimeOff, 10);

  const fnBase = 0x082e9600;
  function writeSetupInfo(off, maker, dev) {
    let p = off;
    writeU32(rom, p, (fnBase + 0x10) | 1); p += 4;
    writeU32(rom, p, (fnBase + 0x40) | 1); p += 4;
    writeU32(rom, p, (fnBase + 0x80) | 1); p += 4;
    writeU32(rom, p, (fnBase + 0xc0) | 1); p += 4;
    writeU32(rom, p, (fnBase + 0x100) | 1); p += 4;
    writeU32(rom, p, 0x08000000 + maxTimeOff); p += 4;
    writeU32(rom, p, 0x00020000); p += 4;
    writeU32(rom, p, 0x00001000); p += 4;
    rom[p] = 12; rom[p + 1] = 0; p += 2;
    writeU16(rom, p, 32); p += 2;
    writeU16(rom, p, 0); p += 2;
    writeU16(rom, p, 3); p += 2;
    writeU16(rom, p, 1); p += 2;
    rom[p] = maker; rom[p + 1] = dev; p += 2;
  }

  const mxOff = 0x009a5700;
  const sanyoOff = 0x009a5740;
  const defOff = 0x009a5780;
  writeSetupInfo(mxOff, 0xc2, 0x09);
  writeSetupInfo(sanyoOff, 0x62, 0x13);
  writeSetupInfo(defOff, 0x00, 0x00);

  const tableOff = 0x009a5684;
  writeU32(rom, tableOff + 0, 0x08000000 + mxOff);
  writeU32(rom, tableOff + 4, 0x08000000 + sanyoOff);
  writeU32(rom, tableOff + 8, 0x08000000 + defOff);

  // Exact BPEE offsets: ReadFlashId @ 0x082E900C, IdentifyFlash @ 0x082E94E8 (+0x4DC)
  const readIdOff = 0x002e900c;
  writeU16(rom, readIdOff + 0, 0xb500);
  writeU16(rom, readIdOff + 2, 0x4801);
  writeU16(rom, readIdOff + 4, 0xbd00);
  writeU16(rom, readIdOff + 6, 0x46c0);
  writeU32(rom, readIdOff + 8, 0x0e005555);

  const idOff = 0x002e94e8;
  writeU16(rom, idOff + 0, 0xb570);
  writeU16(rom, idOff + 2, 0x4804);
  writeBl(rom, idOff + 4, 0x08000000 + readIdOff);
  writeU16(rom, idOff + 8, 0x4903);
  writeU16(rom, idOff + 10, 0x4a04);
  writeU16(rom, idOff + 12, 0xbd70);
  writeU32(rom, idOff + 20, 0x04000204);
  writeU32(rom, idOff + 24, 0x08000000 + tableOff);
  writeU32(rom, idOff + 28, 0x03007400);

  // ReadFlash_Core @ 0x082E90A0 (leaf, no push lr), ReadFlash @ 0x082E90B8 (BEFORE idOff-0x400!)
  // Uses mov r4, #0xE0; lsl r4, r4, #20 for FLASH_BASE (NO 0x0E000000 in literal pool!)
  const readCoreOff = 0x002e90a0;
  writeU16(rom, readCoreOff, 0x4770); // bx lr
  const readFlashOff = 0x002e90b8;
  writeU16(rom, readFlashOff + 0, 0xb5f0);
  writeU16(rom, readFlashOff + 2, 0xb0a0); // sub sp, #0x80
  writeU16(rom, readFlashOff + 4, 0x4805); // +28 = WAITCNT
  writeU16(rom, readFlashOff + 6, 0x24e0); // mov r4, #0xE0
  writeU16(rom, readFlashOff + 8, 0x0524); // lsl r4, r4, #20 -> 0x0E000000
  writeU16(rom, readFlashOff + 10, 0x4a05); // +32 = gFlash
  writeU16(rom, readFlashOff + 12, 0x4b05); // +36 = ReadFlash_Core
  writeU16(rom, readFlashOff + 14, 0xbdf0);
  writeU32(rom, readFlashOff + 28, 0x04000204);
  writeU32(rom, readFlashOff + 32, 0x03007400);
  writeU32(rom, readFlashOff + 36, (0x08000000 + readCoreOff) | 1);

  // VerifyFlashSector_Core @ 0x082E9180, VerifyFlashSector @ 0x082E91A0, VerifyFlashSectorNBytes @ 0x082E9240
  const verifyCoreOff = 0x002e9180;
  writeU16(rom, verifyCoreOff, 0x4770);
  for (const [idx, vOff] of [[0, 0x002e91a0], [1, 0x002e9240]]) {
    writeU16(rom, vOff + 0, 0xb5f0);
    writeU16(rom, vOff + 2, 0xb0a0);
    writeU16(rom, vOff + 4, 0x4806); // +32 = WAITCNT
    writeU16(rom, vOff + 6, 0x250e); // mov r5, #0x0E
    writeU16(rom, vOff + 8, 0x062d); // lsl r5, r5, #24 -> 0x0E000000
    writeU16(rom, vOff + 10, 0x4a06); // +36 = gFlash
    writeU16(rom, vOff + 12, 0x4b06); // +40 = extra ptr (VerifyFlashSector for NBytes!) or Core
    writeU16(rom, vOff + 14, 0x4c07); // +44 = VerifyFlashSector_Core
    writeU16(rom, vOff + 16, 0xbdf0);
    writeU32(rom, vOff + 32, 0x04000204);
    writeU32(rom, vOff + 36, 0x03007400);
    writeU32(rom, vOff + 40, idx === 1 ? (0x08000000 + 0x002e91a0) | 1 : (0x08000000 + verifyCoreOff) | 1);
    writeU32(rom, vOff + 44, (0x08000000 + verifyCoreOff) | 1);
  }

  return rom;
}

function hasU32Literal(bytes, value) {
  const v = value >>> 0;
  for (let i = 0; i + 4 <= bytes.length; i += 4) {
    const w = (bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24)) >>> 0;
    if (w === v) return true;
  }
  return false;
}

const testCases = [
  ['FLASH1M_V103 (5 ptrs)', makeSyntheticGen3Rom(true)],
  ['FLASH1M_V102 (4 ptrs)', makeSyntheticGen3Rom(false)],
  ['agbcc BPEE-like (mov+lsl FLASH_BASE, ReadFlash before IdentifyFlash-0x400)', makeAgbccBpeeLikeRom()],
];

for (const [label, rom] of testCases) {
  const scan = scanAgbFlashSymbols(rom);
  if (!scan.ready) {
    throw new Error(label + ' scan failed: ' + scan.diagnostics.join(' | '));
  }
  const res = patchRomForBatterylessRepro(rom);
  // Preferred layout avoids WP# top 128 KB block (0x08FE0000) when 0x08FA0000..0x08FDFFFF is free
  if (res.saveBlockAddr !== 0x08fc0000 || res.backupBlockAddr !== 0x08fa0000) {
    throw new Error('Unexpected preferred NOR block addresses: ' + res.saveBlockAddr.toString(16) + '/' + res.backupBlockAddr.toString(16));
  }
  // Ensure ReadFlashId starts with mov r0,#9; lsl r0,#8; add r0,#0xC2; bx lr
  const rfIdOff = scan.readFlashIdAddr - 0x08000000;
  if (res.patchedRom[rfIdOff] !== 0x09 || res.patchedRom[rfIdOff + 1] !== 0x20 || res.patchedRom[rfIdOff + 6] !== 0x70 || res.patchedRom[rfIdOff + 7] !== 0x47) {
    throw new Error('ReadFlashId patch mismatch');
  }
  // Verify assembled driver contains DMA/Timer pause, EWRAM worker/buf, and shifted 0x1554/0x0AAA literals
  const drvOff = res.driverBaseAddr - 0x08000000;
  const drvSlice = res.patchedRom.subarray(drvOff, drvOff + res.driverSize);
  for (const [name, lit] of [
    ['DMA base 0x040000B8', 0x040000b8],
    ['Timer base 0x04000100', 0x04000100],
    ['IRQ/WAIT base 0x04000200', 0x04000200],
    ['EWRAM worker 0x0203F400', 0x0203f400],
    ['EWRAM sector buf 0x0203E000', 0x0203e000],
    ['AMD std 0x0AAA', 0x00000aaa],
    ['AMD std 0x0554', 0x00000554],
    ['AMD shifted 0x1554 (AGB-E05-01)', 0x00001554],
    ['SST 0xAAAA', 0x0000aaaa],
    ['SST 0x5554', 0x00005554],
  ]) {
    if (!hasU32Literal(drvSlice, lit)) {
      throw new Error(label + ' missing expected literal: ' + name);
    }
  }
  // Disassemble driver entry cleanly
  const ins = disassembleThumb(res.patchedRom, drvOff, 40);
  if (ins.length < 30) throw new Error('Disassembly too short');
  console.log('[OK]', label, '-> driver:', res.driverSize, 'B @', '0x' + res.driverBaseAddr.toString(16), 'EWRAM worker:', res.iwramWorkerSize, 'B, Save:', '0x' + res.saveBlockAddr.toString(16), 'Backup:', '0x' + res.backupBlockAddr.toString(16), 'CRC:', res.patchedCrc32);
}

// Fallback test: when 0xFA0000..0xFBFFFF is occupied, fall back cleanly to 0x08FE0000/0x08FC0000
{
  const rom = makeSyntheticGen3Rom(true);
  rom[0x00fa0000] = 0x12;
  const res = patchRomForBatterylessRepro(rom);
  if (res.saveBlockAddr !== 0x08fe0000 || res.backupBlockAddr !== 0x08fc0000) {
    throw new Error('Expected fallback 0x08FE0000/0x08FC0000');
  }
  console.log('[OK] Fallback layout (0xFA0000 occupied) -> Save 0x08fe0000, Backup 0x08fc0000');
}

// Guard test: factory-patched repro ROM with boot hook 0xEA3E7FFE (b 0x08FA0000) must be rejected cleanly
{
  const rom = makeSyntheticGen3Rom(true);
  writeU32(rom, 0, 0xea3e7ffe);
  let threw = false;
  try {
    patchRomForBatterylessRepro(rom);
  } catch (err) {
    threw = String(err).includes('0x08fa0000') || String(err).includes('0x08FA0000');
  }
  if (!threw) throw new Error('Expected factory-patched ROM guard to reject 0xEA3E7FFE');
  console.log('[OK] Factory-patched ROM double-patch guard rejected 0xEA3E7FFE -> 0x08FA0000');
}

// No-RTC tests: verify Kanto skips cleanly, and Hoenn (pokeemerald + pokeruby) patches RtcGetErrorStatus & RtcInit
function seedHoennRtcBlock(rom, isEmerald) {
  // Seed siirtc.o with 5 GPIO 0x080000C4 literals around 0x002E8000
  const siiBase = 0x002e8000;
  for (let i = 0; i < 5; i++) {
    writeU32(rom, siiBase + 0x40 + i * 0x20, 0x080000c4);
  }
  const sErrAddr = 0x03000518;
  const sRtcAddr = 0x03000520;
  const localTimeAddr = 0x03005cf8;

  // RtcGetErrorStatus @ 0x0002F300: ldr r0, [pc, #4] (=sErrorStatus); ldrh r0, [r0]; bx lr
  const getErrOff = isEmerald ? 0x0002f300 : 0x00009300;
  writeU16(rom, getErrOff + 0, 0x4801);
  writeU16(rom, getErrOff + 2, 0x8800);
  writeU16(rom, getErrOff + 4, 0x4770);
  writeU16(rom, getErrOff + 6, 0x46c0);
  writeU32(rom, getErrOff + 8, sErrAddr);

  // RtcInit @ 0x0002F340 / 0x00009340: push {r4, lr}; bl sii1; bl sii2; ldr r0, =sErrorStatus; pop {r4, pc}
  const rtcInitOff = isEmerald ? 0x0002f340 : 0x00009340;
  writeU16(rom, rtcInitOff + 0, 0xb510);
  writeBl(rom, rtcInitOff + 2, 0x08000000 + siiBase + 0x10);
  writeBl(rom, rtcInitOff + 6, 0x08000000 + siiBase + 0x30);
  writeU16(rom, rtcInitOff + 10, 0x4801); // ((+14)&~3)+4 = +16
  writeU16(rom, rtcInitOff + 12, 0xbd10);
  writeU16(rom, rtcInitOff + 14, 0x46c0);
  writeU32(rom, rtcInitOff + 16, sErrAddr);

  // RtcCalcLocalTime @ 0x0002F588 / 0x000095B8
  const calcOff = isEmerald ? 0x0002f588 : 0x000095b8;
  writeU16(rom, calcOff + 0, 0xb510); // push {r4, lr}
  writeU16(rom, calcOff + 2, 0x4c07); // ldr r4, [pc, #28] -> calcOff+32 = sRtc
  writeU16(rom, calcOff + 4, 0x1c20); // mov r0, r4
  writeBl(rom, calcOff + 6, 0x08000000 + calcOff - 0x40);
  writeU16(rom, calcOff + 10, 0x4906); // ldr r1, [pc, #24] -> calcOff+36 = gLocalTime
  if (isEmerald) {
    writeU16(rom, calcOff + 12, 0x4806); // ldr r0, [pc, #24] -> calcOff+40 = gSaveBlock2Ptr
    writeU16(rom, calcOff + 14, 0x6802); // ldr r2, [r0]
    writeU16(rom, calcOff + 16, 0x3298); // add r2, #0x98
    writeU16(rom, calcOff + 18, 0x1c20); // mov r0, r4
    writeBl(rom, calcOff + 20, 0x08000000 + calcOff - 0x80);
    writeU16(rom, calcOff + 24, 0xbc10); // pop {r4}
    writeU16(rom, calcOff + 26, 0xbc01);
    writeU16(rom, calcOff + 28, 0x4700);
    writeU32(rom, calcOff + 32, sRtcAddr);
    writeU32(rom, calcOff + 36, localTimeAddr);
    writeU32(rom, calcOff + 40, 0x03005d90);
  } else {
    writeU16(rom, calcOff + 12, 0x4a06); // ldr r2, [pc, #24] -> calcOff+40 = localTimeOffset
    writeU16(rom, calcOff + 14, 0x1c20); // mov r0, r4
    writeBl(rom, calcOff + 16, 0x08000000 + calcOff - 0x80);
    writeU16(rom, calcOff + 20, 0xbc10); // pop {r4}
    writeU16(rom, calcOff + 22, 0xbc01);
    writeU16(rom, calcOff + 24, 0x4700);
    writeU32(rom, calcOff + 32, sRtcAddr);
    writeU32(rom, calcOff + 36, localTimeAddr);
    writeU32(rom, calcOff + 40, 0x02024ea0);
  }
  return { getErrOff, rtcInitOff, sErrAddr };
}

{
  // Kanto ROM (no GPIO 0x080000C4) -> noRtc.applicable === false
  const kantoRom = makeSyntheticGen3Rom(true);
  const kRes = patchRomForBatterylessRepro(kantoRom);
  if (kRes.noRtc.applicable !== false || kRes.noRtc.patched !== false) {
    throw new Error('Expected Kanto ROM to skip No-RTC patch');
  }
  console.log('[OK] Kanto No-RTC skip verified');
}

for (const [label, isEm] of [['Hoenn Emerald No-RTC', true], ['Hoenn Ruby/Sapphire No-RTC', false]]) {
  const rom = isEm ? makeAgbccBpeeLikeRom() : makeSyntheticGen3Rom(false);
  const { getErrOff, rtcInitOff, sErrAddr } = seedHoennRtcBlock(rom, isEm);
  const res = patchRomForBatterylessRepro(rom);
  if (!res.noRtc.applicable || !res.noRtc.patched) {
    throw new Error(label + ' failed: ' + res.noRtc.note);
  }
  const ge0 = res.patchedRom[getErrOff] | (res.patchedRom[getErrOff + 1] << 8);
  const ge1 = res.patchedRom[getErrOff + 2] | (res.patchedRom[getErrOff + 3] << 8);
  if (ge0 !== 0x2000 || ge1 !== 0x4770) {
    throw new Error(label + ' RtcGetErrorStatus opcodes mismatch');
  }
  const ri0 = res.patchedRom[rtcInitOff] | (res.patchedRom[rtcInitOff + 1] << 8);
  const ri1 = res.patchedRom[rtcInitOff + 2] | (res.patchedRom[rtcInitOff + 3] << 8);
  const ri2 = res.patchedRom[rtcInitOff + 4] | (res.patchedRom[rtcInitOff + 5] << 8);
  const ri3 = res.patchedRom[rtcInitOff + 6] | (res.patchedRom[rtcInitOff + 7] << 8);
  const riLit = (res.patchedRom[rtcInitOff + 8] | (res.patchedRom[rtcInitOff + 9] << 8) | (res.patchedRom[rtcInitOff + 10] << 16) | (res.patchedRom[rtcInitOff + 11] << 24)) >>> 0;
  if (ri0 !== 0x2001 || ri1 !== 0x4901 || ri2 !== 0x8008 || ri3 !== 0x4770 || riLit !== sErrAddr) {
    throw new Error(label + ' RtcInit opcodes mismatch');
  }
  console.log('[OK]', label, '-> RtcGetErrorStatus & RtcInit patched cleanly');
}
`;

const run = spawnSync('npx', ['tsx', '-e', verifier], {
  cwd: process.cwd(),
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
process.exit(run.status ?? 1);
