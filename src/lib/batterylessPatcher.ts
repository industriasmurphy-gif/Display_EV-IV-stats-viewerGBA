/**
 * Batteryless NOR Flash Save Patcher for Pokémon Gen 3 GBA ROMs
 * (Ruby / Sapphire / Emerald / FireRed / LeafGreen — ES & EN, all revisions)
 *
 * Designed for batteryless GBA reproduction cartridges (including JS28F128M29EWL / M29EW
 * 16 MB TSOP56 AGB-E05-01 boards, Spansion S29GL, Macronix, SST, and Intel/Sharp 28F chips).
 *
 * Architecture:
 *   - Dynamically locates Nintendo's `agb_flash` 1M driver (`MX29L010` / `LE26FV10N1TS_10` /
 *     `DefaultFlash` structs, `sSetupInfos`, `IdentifyFlash`, `ReadFlashId`, `ReadFlash`,
 *     `VerifyFlashSector`, `VerifyFlashSectorNBytes`) without relying on hardcoded addresses.
 *   - Stores the full 128 KB (32 × 4 KB) Pokémon save directly in the final 128 KB NOR block
 *     of the 16 MB ROM (`0x08FE0000..0x08FFFFFF`), using the preceding 128 KB NOR block
 *     (`0x08FC0000..0x08FDFFFF`) as an atomic power-loss-safe backup block during erases.
 *   - Completely independent of volatile SRAM / coin-cell batteries: saves synchronously inside
 *     Pokémon's normal "Saving... Don't turn off the power." screen with zero screen glitches.
 *   - Runs all NOR Flash erase/program loops from a position-independent Thumb-1 worker copied
 *     onto the IWRAM stack with interrupts disabled and conservative waitstates.
 *   - Auto-detects NOR command sets (AMD/M29EW 0x555/0x2AA, Intel/Sharp 28F, SST 0x5555/0x2AAA)
 *     and CFI erase block geometry (128 KB vs 64 KB) at runtime.
 */

import { computeCrc32, formatHex } from './gbaRomEngine';

export interface FlashSetupInfoHit {
  structAddr: number;
  flashTypeAddr: number;
  hasProgramByte: boolean; // true for FLASH1M_V103 (5 fn ptrs), false for FLASH1M_V102 (4 fn ptrs)
  makerId: number;
  deviceId: number;
  programFlashByteAddr: number | null;
  programFlashSectorAddr: number;
  eraseFlashChipAddr: number;
  eraseFlashSectorAddr: number;
  waitForFlashWriteAddr: number;
}

export interface AgbFlashScanResult {
  ready: boolean;
  flashTag: string | null;
  flashTagAddr: number | null;
  setupInfos: FlashSetupInfoHit[];
  setupTableAddr: number | null;
  identifyFlashAddr: number | null;
  readFlashIdAddr: number | null;
  readFlashAddr: number | null;
  verifyFlashSectorAddr: number | null;
  verifyFlashSectorNBytesAddr: number | null;
  gFlashIwramAddr: number | null;
  diagnostics: string[];
}

export interface BatterylessPatchResult {
  patchedRom: Uint8Array;
  originalCrc32: string;
  patchedCrc32: string;
  driverBaseAddr: number;
  driverSize: number;
  iwramWorkerSize: number;
  backupBlockAddr: number;
  saveBlockAddr: number;
  scan: AgbFlashScanResult;
  verificationLog: string[];
}

const GBA_ROM_BASE = 0x08000000;
const SAVE_MAGIC_POKEMON_GEN3 = 0x08012025;

function readU16(rom: Uint8Array, off: number): number {
  return rom[off] | (rom[off + 1] << 8);
}

function readU32(rom: Uint8Array, off: number): number {
  return (
    (rom[off] | (rom[off + 1] << 8) | (rom[off + 2] << 16) | (rom[off + 3] << 24)) >>> 0
  );
}

function writeU16(rom: Uint8Array, off: number, val: number): void {
  rom[off] = val & 0xff;
  rom[off + 1] = (val >>> 8) & 0xff;
}

function writeU32(rom: Uint8Array, off: number, val: number): void {
  rom[off] = val & 0xff;
  rom[off + 1] = (val >>> 8) & 0xff;
  rom[off + 2] = (val >>> 16) & 0xff;
  rom[off + 3] = (val >>> 24) & 0xff;
}

function isRomThumbPtr(addr: number, romLen: number): boolean {
  return (addr & 1) === 1 && addr >= GBA_ROM_BASE && addr - GBA_ROM_BASE < romLen;
}

function isRomAlignedPtr(addr: number, romLen: number): boolean {
  return (addr & 3) === 0 && addr >= GBA_ROM_BASE && addr - GBA_ROM_BASE < romLen;
}

function isIwramAddr(addr: number): boolean {
  return addr >= 0x03000000 && addr < 0x03008000;
}

function findAscii(rom: Uint8Array, needle: string): number {
  const bytes = Array.from(needle, (c) => c.charCodeAt(0));
  const limit = rom.length - bytes.length;
  for (let i = 0; i <= limit; i++) {
    let ok = true;
    for (let j = 0; j < bytes.length; j++) {
      if (rom[i + j] !== bytes[j]) {
        ok = false;
        break;
      }
    }
    if (ok) return i;
  }
  return -1;
}

function findU32Occurrences(rom: Uint8Array, target: number, start = 0, end = rom.length): number[] {
  const hits: number[] = [];
  const s = Math.max(0, start & ~3);
  const e = Math.min(rom.length - 4, end & ~3);
  for (let off = s; off <= e; off += 4) {
    if (readU32(rom, off) === (target >>> 0)) {
      hits.push(off);
    }
  }
  return hits;
}

function decodeBlTarget(rom: Uint8Array, off: number): number | null {
  if (off < 0 || off + 4 > rom.length) return null;
  const hi = readU16(rom, off);
  const lo = readU16(rom, off + 2);
  if ((hi & 0xf800) !== 0xf000 || (lo & 0xf800) !== 0xf800) return null;
  let imm = ((hi & 0x07ff) << 12) | ((lo & 0x07ff) << 1);
  if (imm & 0x00400000) imm |= ~0x007fffff;
  return (GBA_ROM_BASE + off + 4 + imm) >>> 0;
}

function collectFunctionLiteralPool(rom: Uint8Array, funcOff: number, maxScan = 0x160): Map<number, number> {
  const pool = new Map<number, number>();
  const limit = Math.min(rom.length - 2, funcOff + maxScan);
  for (let off = funcOff; off < limit; off += 2) {
    const ins = readU16(rom, off);
    // Stop cleanly if we encounter another function prologue after the first 8 bytes
    if (off > funcOff + 8 && (ins & 0xff00) === 0xb500) break;
    // ldr rD, [pc, #imm8*4] -> 01001 ddd iiiiiiii
    if ((ins & 0xf800) === 0x4800) {
      const imm8 = ins & 0xff;
      const poolOff = (((off + 4) & ~3) + imm8 * 4) >>> 0;
      if (poolOff + 4 <= rom.length) {
        pool.set(poolOff, readU32(rom, poolOff));
      }
    }
  }
  return pool;
}

function findEnclosingThumbPrologue(rom: Uint8Array, poolOff: number, maxBack = 0x140): number | null {
  // Find a Thumb ldr [pc, #imm] referencing poolOff first
  const minOff = Math.max(0, poolOff - maxBack);
  let refOff = -1;
  for (let off = (poolOff - 2) & ~1; off >= minOff; off -= 2) {
    const ins = readU16(rom, off);
    if ((ins & 0xf800) === 0x4800) {
      const target = (((off + 4) & ~3) + (ins & 0xff) * 4) >>> 0;
      if (target === poolOff) {
        refOff = off;
        break;
      }
    }
  }
  if (refOff < 0) return null;

  // Walk backward to the nearest push {..., lr} (0xB5xx)
  const prologueMin = Math.max(0, refOff - 0x100);
  for (let off = refOff; off >= prologueMin; off -= 2) {
    const ins = readU16(rom, off);
    if ((ins & 0xff00) === 0xb500) {
      return off;
    }
  }
  return null;
}

function isRangeAllFF(rom: Uint8Array, start: number, length: number): boolean {
  if (start < 0 || start + length > rom.length) return false;
  for (let i = start; i < start + length; i++) {
    if (rom[i] !== 0xff) return false;
  }
  return true;
}

/**
 * Dynamically locates Nintendo's `agb_flash` 1M save driver across any Pokémon Gen 3 ROM
 * (Ruby, Sapphire, Emerald, FireRed, LeafGreen — ES & EN, Rev 0/1/2).
 */
export function scanAgbFlashSymbols(rom: Uint8Array): AgbFlashScanResult {
  const diagnostics: string[] = [];

  // 1. Optional FLASH1M_V10x version tag
  let flashTag: string | null = null;
  let flashTagOff = findAscii(rom, 'FLASH1M_V103');
  if (flashTagOff >= 0) {
    flashTag = 'FLASH1M_V103';
  } else {
    flashTagOff = findAscii(rom, 'FLASH1M_V102');
    if (flashTagOff >= 0) flashTag = 'FLASH1M_V102';
  }
  const flashTagAddr = flashTagOff >= 0 ? (GBA_ROM_BASE + flashTagOff) >>> 0 : null;
  diagnostics.push(`Save tag: ${flashTag ?? 'not found'} (${flashTagAddr ? formatHex(flashTagAddr) : 'N/A'})`);

  // 2. Locate all `struct FlashSetupInfo` definitions via the unique 1M `FlashType` header:
  //    romSize = 0x00020000, sector.size = 0x00001000, sector.shift = 12, sector.count = 32, sector.top = 0
  const setupInfos: FlashSetupInfoHit[] = [];
  const rawCandidates: Array<{
    flashTypeOff: number;
    makerId: number;
    deviceId: number;
    has5Ptrs: boolean;
    has4Ptrs: boolean;
  }> = [];

  for (let off = 0x20; off <= rom.length - 0x20; off += 4) {
    if (readU32(rom, off) !== 0x00020000) continue;
    if (readU32(rom, off + 4) !== 0x00001000) continue;
    if (rom[off + 8] !== 12) continue;
    if (readU16(rom, off + 10) !== 32) continue;
    if (readU16(rom, off + 12) !== 0) continue;

    // Extract makerId/deviceId (supports both u8 wait[2] @ +14..15 -> ids @ +16..17
    // and u16 wait[2] @ +16..19 -> ids @ +20..21)
    let makerId = -1;
    let deviceId = -1;
    for (const idRel of [16, 18, 20]) {
      const m = rom[off + idRel];
      const d = rom[off + idRel + 1];
      if ((m === 0xc2 && d === 0x09) || (m === 0x62 && d === 0x13) || (m === 0x00 && d === 0x00)) {
        makerId = m;
        deviceId = d;
        break;
      }
    }
    if (makerId < 0) continue;

    const maxTimePtr = readU32(rom, off - 4);
    if (!isRomAlignedPtr(maxTimePtr, rom.length)) continue;

    const pWait = readU32(rom, off - 8);
    const pEraseSec = readU32(rom, off - 12);
    const pEraseChip = readU32(rom, off - 16);
    const pProgSec = readU32(rom, off - 20);
    const pProgByte = readU32(rom, off - 24);

    const has4Ptrs =
      isRomThumbPtr(pWait, rom.length) &&
      isRomThumbPtr(pEraseSec, rom.length) &&
      isRomThumbPtr(pEraseChip, rom.length) &&
      isRomThumbPtr(pProgSec, rom.length);
    const has5Ptrs = has4Ptrs && isRomThumbPtr(pProgByte, rom.length);

    if (has4Ptrs) {
      rawCandidates.push({ flashTypeOff: off, makerId, deviceId, has5Ptrs, has4Ptrs });
    }
  }

  // Disambiguate 5-pointer (V103) vs 4-pointer (V102) by locating `sSetupInfos[]` pointer table
  let setupTableOff: number | null = null;
  let detectedHas5Ptrs = true;

  for (const try5 of [true, false]) {
    const structAddrs = rawCandidates
      .filter((c) => (try5 ? c.has5Ptrs : c.has4Ptrs))
      .map((c) => (GBA_ROM_BASE + c.flashTypeOff - (try5 ? 0x18 : 0x14)) >>> 0);
    if (structAddrs.length < 2) continue;

    const addrSet = new Set(structAddrs);
    for (const firstAddr of structAddrs) {
      const refs = findU32Occurrences(rom, firstAddr);
      for (const refOff of refs) {
        // Count consecutive pointer entries in sSetupInfos[] belonging to addrSet
        let count = 0;
        let back = refOff;
        while (back >= 4 && addrSet.has(readU32(rom, back - 4))) {
          back -= 4;
        }
        let cur = back;
        while (cur + 4 <= rom.length && addrSet.has(readU32(rom, cur))) {
          count++;
          cur += 4;
        }
        if (count >= 2) {
          setupTableOff = back;
          detectedHas5Ptrs = try5;
          break;
        }
      }
      if (setupTableOff !== null) break;
    }
    if (setupTableOff !== null) break;
  }

  for (const c of rawCandidates) {
    const use5 = detectedHas5Ptrs && c.has5Ptrs;
    const structOff = c.flashTypeOff - (use5 ? 0x18 : 0x14);
    setupInfos.push({
      structAddr: (GBA_ROM_BASE + structOff) >>> 0,
      flashTypeAddr: (GBA_ROM_BASE + c.flashTypeOff) >>> 0,
      hasProgramByte: use5,
      makerId: c.makerId,
      deviceId: c.deviceId,
      programFlashByteAddr: use5 ? readU32(rom, c.flashTypeOff - 24) : null,
      programFlashSectorAddr: readU32(rom, c.flashTypeOff - 20),
      eraseFlashChipAddr: readU32(rom, c.flashTypeOff - 16),
      eraseFlashSectorAddr: readU32(rom, c.flashTypeOff - 12),
      waitForFlashWriteAddr: readU32(rom, c.flashTypeOff - 8),
    });
  }

  const setupTableAddr = setupTableOff !== null ? (GBA_ROM_BASE + setupTableOff) >>> 0 : null;
  diagnostics.push(
    `FlashSetupInfo hits: ${setupInfos.length} (${detectedHas5Ptrs ? '5-ptr V103' : '4-ptr V102'}), sSetupInfos=${setupTableAddr ? formatHex(setupTableAddr) : 'N/A'}`
  );

  // 3. Locate `IdentifyFlash` via literal pool reference to `sSetupInfos`
  let identifyFlashOff: number | null = null;
  let readFlashIdOff: number | null = null;
  let gFlashIwramAddr: number | null = null;

  if (setupTableAddr !== null) {
    const poolRefs = findU32Occurrences(rom, setupTableAddr);
    for (const poolOff of poolRefs) {
      const fnOff = findEnclosingThumbPrologue(rom, poolOff);
      if (fnOff === null) continue;
      // Verify it calls ReadFlashId via BL and references REG_WAITCNT (0x04000204)
      const pool = collectFunctionLiteralPool(rom, fnOff, 0x120);
      const poolVals = Array.from(pool.values());
      if (!poolVals.includes(0x04000204)) continue;

      let foundReadId: number | null = null;
      for (let off = fnOff; off < fnOff + 0x90; off += 2) {
        const tgt = decodeBlTarget(rom, off);
        if (tgt !== null && tgt >= GBA_ROM_BASE && tgt - GBA_ROM_BASE < rom.length) {
          const tgtOff = (tgt - GBA_ROM_BASE) >>> 0;
          const tgtPool = Array.from(collectFunctionLiteralPool(rom, tgtOff, 0x90).values());
          if (tgtPool.includes(0x0e005555) || tgtPool.includes(0x0e002aaa)) {
            foundReadId = tgtOff;
            break;
          }
        }
      }

      if (foundReadId !== null) {
        identifyFlashOff = fnOff;
        readFlashIdOff = foundReadId;
        // Identify gFlash IWRAM address: IdentifyFlash stores `&(*setupInfo)->type` last into gFlash,
        // so collect all IWRAM pointers from IdentifyFlash's literal pool (we verify which one is used by ReadFlash)
        const iwramPtrs = poolVals.filter(isIwramAddr);
        if (iwramPtrs.length > 0) {
          gFlashIwramAddr = iwramPtrs[iwramPtrs.length - 1];
        }
        break;
      }
    }
  }

  diagnostics.push(
    `IdentifyFlash=${identifyFlashOff !== null ? formatHex(GBA_ROM_BASE + identifyFlashOff) : 'N/A'}, ReadFlashId=${readFlashIdOff !== null ? formatHex(GBA_ROM_BASE + readFlashIdOff) : 'N/A'}`
  );

  // 4. Locate `ReadFlash`, `VerifyFlashSector`, and `VerifyFlashSectorNBytes` in `agb_flash.o`
  let readFlashOff: number | null = null;
  let verifyFlashSectorOff: number | null = null;
  let verifyFlashSectorNBytesOff: number | null = null;

  function functionReferencesFlashBase(funcOff: number, poolVals: number[], maxScan = 0x180): boolean {
    if (poolVals.includes(0x0e000000)) return true;
    // agbcc / GCC Thumb-1 normally synthesizes 0x0E000000 with `mov rD, #imm8; lsl rX, rD, #s`
    // (e.g. mov #0xE0; lsl #20 or mov #0x0E; lsl #24 or mov #7; lsl #25) without a literal pool entry.
    const limit = Math.min(rom.length - 2, funcOff + maxScan);
    for (let off = funcOff; off < limit; off += 2) {
      const ins = readU16(rom, off);
      if (off > funcOff + 8 && (ins & 0xff00) === 0xb500) break;
      if ((ins & 0xf800) === 0x2000) {
        const rd = (ins >>> 8) & 7;
        const imm8 = ins & 0xff;
        if (imm8 === 0) continue;
        const lookEnd = Math.min(limit, off + 32);
        for (let off2 = off + 2; off2 < lookEnd; off2 += 2) {
          const ins2 = readU16(rom, off2);
          if ((ins2 & 0xff00) === 0xb500) break;
          // LSL rX, rY, #imm5 -> 00000 iiiii yyy xxx
          if ((ins2 & 0xf800) === 0x0000) {
            const rs = (ins2 >>> 3) & 7;
            const shift = (ins2 >>> 6) & 0x1f;
            if (rs === rd && shift > 0 && ((imm8 << shift) >>> 0) === 0x0e000000) {
              return true;
            }
          }
        }
      }
    }
    return false;
  }

  function functionHasStackBuffer(funcOff: number): boolean {
    const limit = Math.min(rom.length - 2, funcOff + 32);
    for (let off = funcOff; off < limit; off += 2) {
      const ins = readU16(rom, off);
      if (off > funcOff + 2 && (ins & 0xff00) === 0xb500) break;
      // sub sp, #imm7*4 -> 1011 0000 1 iiiiiii (0xB080..0xB0FF)
      if ((ins & 0xff80) === 0xb080) return true;
    }
    return false;
  }

  if (identifyFlashOff !== null) {
    const idPoolVals = Array.from(collectFunctionLiteralPool(rom, identifyFlashOff, 0x140).values());
    const idIwramSet = new Set(idPoolVals.filter(isIwramAddr));

    // Exclude already-identified agb_flash routines so they can never be confused with Read/Verify
    const knownFnOffs = new Set<number>([identifyFlashOff]);
    if (readFlashIdOff !== null) knownFnOffs.add(readFlashIdOff);
    for (const s of setupInfos) {
      const ptrs = [
        s.programFlashByteAddr,
        s.programFlashSectorAddr,
        s.eraseFlashChipAddr,
        s.eraseFlashSectorAddr,
        s.waitForFlashWriteAddr,
      ];
      for (const p of ptrs) {
        if (p !== null && p >= GBA_ROM_BASE) {
          knownFnOffs.add(((p & ~1) - GBA_ROM_BASE) >>> 0);
        }
      }
    }

    // Cover both agb_flash.o (around ReadFlashId) and agb_flash_1m.o (around IdentifyFlash)
    const anchorMin =
      readFlashIdOff !== null ? Math.min(identifyFlashOff, readFlashIdOff) : identifyFlashOff;
    const anchorMax =
      readFlashIdOff !== null ? Math.max(identifyFlashOff, readFlashIdOff) : identifyFlashOff;
    const winStart = Math.max(0, anchorMin - 0x1000);
    const winEnd = Math.min(rom.length - 0x20, anchorMax + 0x1800);

    interface FlashAccessCandidate {
      off: number;
      leafCorePtrs: number[];
      corePtrs: number[];
      usesGFlash: number;
      hasFlashBase: boolean;
      hasStackBuf: boolean;
    }
    const candidates: FlashAccessCandidate[] = [];

    for (let off = winStart; off < winEnd; off += 2) {
      if (knownFnOffs.has(off)) continue;
      const ins = readU16(rom, off);
      if ((ins & 0xff00) !== 0xb500) continue; // push {..., lr}

      const pool = collectFunctionLiteralPool(rom, off, 0x180);
      const vals = Array.from(pool.values());
      if (!vals.includes(0x04000204) && !vals.includes(0x04000200)) continue; // REG_WAITCNT

      // Must reference one of IdentifyFlash's IWRAM globals (`gFlash`)
      const sharedIwram = vals.find((v) => idIwramSet.has(v)) ?? null;
      if (sharedIwram === null) continue;

      const fnAddr = (GBA_ROM_BASE + off) >>> 0;
      const hasFlashBase = functionReferencesFlashBase(off, vals, 0x180);
      const hasStackBuf = functionHasStackBuffer(off);

      // Nearby ROM addresses (`*_Core` routines copied to stack live right before ReadFlash / VerifyFlashSector)
      const nearbyRomPtrs = vals.filter((v) => {
        if (v < GBA_ROM_BASE || v - GBA_ROM_BASE >= rom.length) return false;
        const even = (v & ~1) >>> 0;
        if (even === fnAddr) return false;
        return Math.abs((even - fnAddr) | 0) <= 0x400;
      });
      const leafCorePtrs = nearbyRomPtrs.filter((v) => {
        const even = (v & ~1) >>> 0;
        if (even >= fnAddr) return false;
        const firstIns = readU16(rom, even - GBA_ROM_BASE);
        return (firstIns & 0xff00) !== 0xb500;
      });

      if (nearbyRomPtrs.length === 0 && !(hasFlashBase && hasStackBuf)) continue;

      candidates.push({
        off,
        leafCorePtrs,
        corePtrs: leafCorePtrs.length > 0 ? leafCorePtrs : nearbyRomPtrs,
        usesGFlash: sharedIwram,
        hasFlashBase,
        hasStackBuf,
      });
    }

    // Prefer candidates that reference FLASH_BASE if there are more than 3
    const activeCandidates =
      candidates.length > 3 && candidates.filter((c) => c.hasFlashBase).length >= 3
        ? candidates.filter((c) => c.hasFlashBase)
        : candidates;

    // Group candidates by shared *_Core ROM pointer (checking set intersection, not only index 0):
    //   - `VerifyFlashSector` and `VerifyFlashSectorNBytes` share `VerifyFlashSector_Core`
    //   - `ReadFlash` has its own `ReadFlash_Core` (and sits before `VerifyFlashSector`)
    if (activeCandidates.length >= 3) {
      const byCore = new Map<number, FlashAccessCandidate[]>();
      for (const cand of activeCandidates) {
        const seenKeys = new Set<number>();
        for (const p of cand.corePtrs) {
          const key = (p & ~1) >>> 0;
          if (seenKeys.has(key)) continue;
          seenKeys.add(key);
          const list = byCore.get(key) ?? [];
          list.push(cand);
          byCore.set(key, list);
        }
      }

      let verifyPair: FlashAccessCandidate[] | null = null;
      for (const [, group] of byCore) {
        if (group.length === 2) {
          verifyPair = [...group].sort((a, b) => a.off - b.off);
          break;
        }
      }

      if (verifyPair !== null) {
        verifyFlashSectorOff = verifyPair[0].off;
        verifyFlashSectorNBytesOff = verifyPair[1].off;
        gFlashIwramAddr = verifyPair[0].usesGFlash;

        const others = activeCandidates
          .filter((c) => c.off !== verifyFlashSectorOff && c.off !== verifyFlashSectorNBytesOff)
          .sort((a, b) => a.off - b.off);
        // Prefer the candidate closest before VerifyFlashSector (standard agb_flash.c order)
        const beforeVerify = others.filter((c) => c.off < verifyFlashSectorOff!);
        const pickedRead =
          beforeVerify.length > 0 ? beforeVerify[beforeVerify.length - 1] : others[0];
        if (pickedRead) {
          readFlashOff = pickedRead.off;
        }
      }

      // Fallback ordering if all 3 candidates were found in sequence (ReadFlash -> Verify -> VerifyNBytes)
      if (
        readFlashOff === null ||
        verifyFlashSectorOff === null ||
        verifyFlashSectorNBytesOff === null
      ) {
        const sorted = [...activeCandidates].sort((a, b) => a.off - b.off);
        readFlashOff = sorted[0].off;
        verifyFlashSectorOff = sorted[1].off;
        verifyFlashSectorNBytesOff = sorted[2].off;
        gFlashIwramAddr = sorted[0].usesGFlash;
      }
    } else if (candidates.length > 0) {
      diagnostics.push(
        `Partial Read/Verify candidates (${candidates.length}): ${candidates
          .map((c) => `${formatHex(GBA_ROM_BASE + c.off)}(fb=${c.hasFlashBase ? 1 : 0},cores=${c.corePtrs.length})`)
          .join(', ')}`
      );
    }
  }

  diagnostics.push(
    `ReadFlash=${readFlashOff !== null ? formatHex(GBA_ROM_BASE + readFlashOff) : 'N/A'}, VerifyFlashSector=${verifyFlashSectorOff !== null ? formatHex(GBA_ROM_BASE + verifyFlashSectorOff) : 'N/A'}, VerifyFlashSectorNBytes=${verifyFlashSectorNBytesOff !== null ? formatHex(GBA_ROM_BASE + verifyFlashSectorNBytesOff) : 'N/A'}`
  );

  const ready =
    setupInfos.length >= 2 &&
    identifyFlashOff !== null &&
    readFlashIdOff !== null &&
    readFlashOff !== null &&
    verifyFlashSectorOff !== null &&
    verifyFlashSectorNBytesOff !== null;

  return {
    ready,
    flashTag,
    flashTagAddr,
    setupInfos,
    setupTableAddr,
    identifyFlashAddr: identifyFlashOff !== null ? (GBA_ROM_BASE + identifyFlashOff) >>> 0 : null,
    readFlashIdAddr: readFlashIdOff !== null ? (GBA_ROM_BASE + readFlashIdOff) >>> 0 : null,
    readFlashAddr: readFlashOff !== null ? (GBA_ROM_BASE + readFlashOff) >>> 0 : null,
    verifyFlashSectorAddr:
      verifyFlashSectorOff !== null ? (GBA_ROM_BASE + verifyFlashSectorOff) >>> 0 : null,
    verifyFlashSectorNBytesAddr:
      verifyFlashSectorNBytesOff !== null
        ? (GBA_ROM_BASE + verifyFlashSectorNBytesOff) >>> 0
        : null,
    gFlashIwramAddr,
    diagnostics,
  };
}

/**
 * Compact, verified ARM7TDMI Thumb-1 micro-assembler for building our batteryless driver
 * and its position-independent IWRAM NOR Flash worker.
 */
class MiniThumbAsm {
  private readonly buf: number[] = [];
  private readonly labels = new Map<string, number>();
  private readonly branchFixups: Array<{ off: number; label: string; cond: number | null; isBl: boolean }> = [];
  private readonly ldrPoolFixups: Array<{ off: number; rd: number; value: number }> = [];
  private readonly adrLabelFixups: Array<{ off: number; rd: number; label: string }> = [];
  readonly baseAddr: number;

  constructor(baseAddr: number) {
    this.baseAddr = baseAddr >>> 0;
  }

  get offset(): number {
    return this.buf.length;
  }

  get pc(): number {
    return (this.baseAddr + this.buf.length) >>> 0;
  }

  label(name: string): void {
    if (this.labels.has(name)) {
      throw new Error(`Duplicate label: ${name}`);
    }
    this.labels.set(name, this.buf.length);
  }

  labelAddr(name: string): number {
    const off = this.labels.get(name);
    if (off === undefined) throw new Error(`Unknown label: ${name}`);
    return (this.baseAddr + off) >>> 0;
  }

  emit16(hw: number): void {
    this.buf.push(hw & 0xff, (hw >>> 8) & 0xff);
  }

  emit32(word: number): void {
    this.buf.push(word & 0xff, (word >>> 8) & 0xff, (word >>> 16) & 0xff, (word >>> 24) & 0xff);
  }

  align4(): void {
    if ((this.buf.length & 2) !== 0) {
      this.emit16(0x46c0); // nop
    }
  }

  // Core Thumb-1 instructions
  nop(): void { this.emit16(0x46c0); }
  push(regMask: number, lr = false): void { this.emit16(0xb400 | (lr ? 0x0100 : 0) | (regMask & 0xff)); }
  pop(regMask: number, pc = false): void { this.emit16(0xbc00 | (pc ? 0x0100 : 0) | (regMask & 0xff)); }
  bx(rm: number): void { this.emit16(0x4700 | ((rm & 0xf) << 3)); }
  movImm(rd: number, imm8: number): void { this.emit16(0x2000 | ((rd & 7) << 8) | (imm8 & 0xff)); }
  cmpImm(rn: number, imm8: number): void { this.emit16(0x2800 | ((rn & 7) << 8) | (imm8 & 0xff)); }
  addImm8(rd: number, imm8: number): void { this.emit16(0x3000 | ((rd & 7) << 8) | (imm8 & 0xff)); }
  subImm8(rd: number, imm8: number): void { this.emit16(0x3800 | ((rd & 7) << 8) | (imm8 & 0xff)); }
  addImm3(rd: number, rn: number, imm3: number): void { this.emit16(0x1c00 | ((imm3 & 7) << 6) | ((rn & 7) << 3) | (rd & 7)); }
  subImm3(rd: number, rn: number, imm3: number): void { this.emit16(0x1e00 | ((imm3 & 7) << 6) | ((rn & 7) << 3) | (rd & 7)); }
  addReg(rd: number, rn: number, rm: number): void { this.emit16(0x1800 | ((rm & 7) << 6) | ((rn & 7) << 3) | (rd & 7)); }
  subReg(rd: number, rn: number, rm: number): void { this.emit16(0x1a00 | ((rm & 7) << 6) | ((rn & 7) << 3) | (rd & 7)); }
  movReg(rd: number, rs: number): void {
    // Low-to-low uses add rd, rs, #0; high regs use mov hi-reg (0x4600)
    if (rd < 8 && rs < 8) {
      this.emit16(0x1c00 | ((rs & 7) << 3) | (rd & 7));
    } else {
      const h1 = rd >= 8 ? 0x80 : 0;
      const h2 = rs >= 8 ? 0x40 : 0;
      this.emit16(0x4600 | h1 | h2 | ((rs & 7) << 3) | (rd & 7));
    }
  }
  lslImm(rd: number, rm: number, imm5: number): void { this.emit16(0x0000 | ((imm5 & 31) << 6) | ((rm & 7) << 3) | (rd & 7)); }
  lsrImm(rd: number, rm: number, imm5: number): void { this.emit16(0x0800 | ((imm5 & 31) << 6) | ((rm & 7) << 3) | (rd & 7)); }
  andReg(rd: number, rm: number): void { this.emit16(0x4000 | ((rm & 7) << 3) | (rd & 7)); }
  eorReg(rd: number, rm: number): void { this.emit16(0x4040 | ((rm & 7) << 3) | (rd & 7)); }
  orrReg(rd: number, rm: number): void { this.emit16(0x4300 | ((rm & 7) << 3) | (rd & 7)); }
  bicReg(rd: number, rm: number): void { this.emit16(0x4380 | ((rm & 7) << 3) | (rd & 7)); }
  tstReg(rn: number, rm: number): void { this.emit16(0x4200 | ((rm & 7) << 3) | (rn & 7)); }
  cmpReg(rn: number, rm: number): void { this.emit16(0x4280 | ((rm & 7) << 3) | (rn & 7)); }
  ldrbImm(rd: number, rb: number, imm5 = 0): void { this.emit16(0x7800 | ((imm5 & 31) << 6) | ((rb & 7) << 3) | (rd & 7)); }
  strbImm(rd: number, rb: number, imm5 = 0): void { this.emit16(0x7000 | ((imm5 & 31) << 6) | ((rb & 7) << 3) | (rd & 7)); }
  ldrbReg(rd: number, rb: number, ro: number): void { this.emit16(0x5c00 | ((ro & 7) << 6) | ((rb & 7) << 3) | (rd & 7)); }
  ldrhImm(rd: number, rb: number, byteOff = 0): void { this.emit16(0x8800 | (((byteOff >>> 1) & 31) << 6) | ((rb & 7) << 3) | (rd & 7)); }
  strhImm(rd: number, rb: number, byteOff = 0): void { this.emit16(0x8000 | (((byteOff >>> 1) & 31) << 6) | ((rb & 7) << 3) | (rd & 7)); }
  ldrhReg(rd: number, rb: number, ro: number): void { this.emit16(0x5a00 | ((ro & 7) << 6) | ((rb & 7) << 3) | (rd & 7)); }
  strhReg(rd: number, rb: number, ro: number): void { this.emit16(0x5200 | ((ro & 7) << 6) | ((rb & 7) << 3) | (rd & 7)); }
  ldrImm(rd: number, rb: number, byteOff = 0): void { this.emit16(0x6800 | (((byteOff >>> 2) & 31) << 6) | ((rb & 7) << 3) | (rd & 7)); }
  strImm(rd: number, rb: number, byteOff = 0): void { this.emit16(0x6000 | (((byteOff >>> 2) & 31) << 6) | ((rb & 7) << 3) | (rd & 7)); }
  ldrSp(rd: number, byteOff: number): void { this.emit16(0x9800 | ((rd & 7) << 8) | ((byteOff >>> 2) & 0xff)); }
  strSp(rd: number, byteOff: number): void { this.emit16(0x9000 | ((rd & 7) << 8) | ((byteOff >>> 2) & 0xff)); }
  subSp(bytes: number): void {
    let rem = bytes;
    while (rem > 0) {
      const chunk = Math.min(rem, 508);
      this.emit16(0xb080 | ((chunk >>> 2) & 0x7f));
      rem -= chunk;
    }
  }
  addSp(bytes: number): void {
    let rem = bytes;
    while (rem > 0) {
      const chunk = Math.min(rem, 508);
      this.emit16(0xb000 | ((chunk >>> 2) & 0x7f));
      rem -= chunk;
    }
  }

  // Branches & pools
  b(label: string): void {
    this.branchFixups.push({ off: this.buf.length, label, cond: null, isBl: false });
    this.emit16(0xe000);
  }
  bCond(cond: number, label: string): void {
    this.branchFixups.push({ off: this.buf.length, label, cond, isBl: false });
    this.emit16(0xd000 | ((cond & 0xf) << 8));
  }
  beq(label: string): void { this.bCond(0x0, label); }
  bne(label: string): void { this.bCond(0x1, label); }
  bcs(label: string): void { this.bCond(0x2, label); }
  bcc(label: string): void { this.bCond(0x3, label); }
  bhi(label: string): void { this.bCond(0x8, label); }
  bls(label: string): void { this.bCond(0x9, label); }
  blt(label: string): void { this.bCond(0xb, label); }
  bge(label: string): void { this.bCond(0xa, label); }
  bl(label: string): void {
    this.branchFixups.push({ off: this.buf.length, label, cond: null, isBl: true });
    this.emit16(0xf000);
    this.emit16(0xf800);
  }
  ldrLit(rd: number, value: number): void {
    this.ldrPoolFixups.push({ off: this.buf.length, rd: rd & 7, value: value >>> 0 });
    this.emit16(0x4800 | ((rd & 7) << 8));
  }
  adrLabel(rd: number, label: string): void {
    this.adrLabelFixups.push({ off: this.buf.length, rd: rd & 7, label });
    this.emit16(0xa000 | ((rd & 7) << 8));
  }

  /** Emits all pending literal pool entries right here (keep within +1020 bytes of loads). */
  flushPool(): void {
    if (this.ldrPoolFixups.length === 0) return;
    this.align4();
    const placed = new Map<number, number>();
    for (const fix of this.ldrPoolFixups) {
      let poolOff = placed.get(fix.value);
      if (poolOff === undefined) {
        poolOff = this.buf.length;
        this.emit32(fix.value);
        placed.set(fix.value, poolOff);
      }
      const pcAligned = (fix.off + 4) & ~3;
      const delta = poolOff - pcAligned;
      if (delta < 0 || delta > 1020 || (delta & 3) !== 0) {
        throw new Error(
          `Literal pool out of range at +0x${fix.off.toString(16)} -> +0x${poolOff.toString(16)} (delta=${delta})`
        );
      }
      const hw = 0x4800 | (fix.rd << 8) | ((delta >>> 2) & 0xff);
      this.buf[fix.off] = hw & 0xff;
      this.buf[fix.off + 1] = (hw >>> 8) & 0xff;
    }
    this.ldrPoolFixups.length = 0;
  }

  finalize(): Uint8Array {
    this.flushPool();
    for (const fix of this.adrLabelFixups) {
      const targetOff = this.labels.get(fix.label);
      if (targetOff === undefined) throw new Error(`Undefined adr label: ${fix.label}`);
      const pcAligned = (fix.off + 4) & ~3;
      const delta = targetOff - pcAligned;
      if (delta < 0 || delta > 1020 || (delta & 3) !== 0) {
        throw new Error(`ADR out of range for ${fix.label}: delta=${delta}`);
      }
      const hw = 0xa000 | (fix.rd << 8) | ((delta >>> 2) & 0xff);
      this.buf[fix.off] = hw & 0xff;
      this.buf[fix.off + 1] = (hw >>> 8) & 0xff;
    }
    for (const fix of this.branchFixups) {
      const targetOff = this.labels.get(fix.label);
      if (targetOff === undefined) throw new Error(`Undefined branch label: ${fix.label}`);
      const rel = targetOff - (fix.off + 4);
      if (fix.isBl) {
        if (rel < -0x400000 || rel > 0x3ffffe || (rel & 1) !== 0) {
          throw new Error(`BL out of range to ${fix.label}: rel=${rel}`);
        }
        const hi = 0xf000 | ((rel >>> 12) & 0x07ff);
        const lo = 0xf800 | ((rel >>> 1) & 0x07ff);
        this.buf[fix.off] = hi & 0xff;
        this.buf[fix.off + 1] = (hi >>> 8) & 0xff;
        this.buf[fix.off + 2] = lo & 0xff;
        this.buf[fix.off + 3] = (lo >>> 8) & 0xff;
      } else if (fix.cond === null) {
        if (rel < -2048 || rel > 2046 || (rel & 1) !== 0) {
          throw new Error(`B out of range to ${fix.label}: rel=${rel}`);
        }
        const hw = 0xe000 | ((rel >>> 1) & 0x07ff);
        this.buf[fix.off] = hw & 0xff;
        this.buf[fix.off + 1] = (hw >>> 8) & 0xff;
      } else {
        if (rel < -256 || rel > 254 || (rel & 1) !== 0) {
          throw new Error(`Bcc out of range to ${fix.label}: rel=${rel}`);
        }
        const hw = 0xd000 | ((fix.cond & 0xf) << 8) | ((rel >>> 1) & 0xff);
        this.buf[fix.off] = hw & 0xff;
        this.buf[fix.off + 1] = (hw >>> 8) & 0xff;
      }
    }
    return new Uint8Array(this.buf);
  }
}

/**
 * Builds the 100% position-independent Thumb-1 IWRAM NOR Flash worker.
 * Copied onto the GBA IWRAM stack before disabling interrupts and issuing NOR commands.
 *
 * Entry ABI:
 *   r0 = sectorNum (0..31), OR 0xFFFF = EraseFlashChip, OR 0x8000|sectorNum = ProgramFlashByte
 *   r1 = src (const u8* in EWRAM/IWRAM) [or byteOffset for ProgramFlashByte]
 *   r2 = SAVE_BASE (0x08FE0000)         [or byteVal for ProgramFlashByte]
 *   r3 = BACKUP_BASE (0x08FC0000)       [or SAVE_BASE for ProgramFlashByte]
 * Returns:
 *   r0 = 0 on success, 1 on error / no writable NOR flash detected
 */
function buildIwramNorWorker(): Uint8Array {
  const a = new MiniThumbAsm(0);

  // Stack frame layout inside worker (24 bytes):
  //   [sp+0]  = sectorNum / op
  //   [sp+4]  = src / offset
  //   [sp+8]  = SAVE_BASE
  //   [sp+12] = BACKUP_BASE
  //   [sp+16] = kindFlags (low byte: 1=AMD555, 2=Intel, 3=AMD5555; bit8: two64k)
  //   [sp+20] = skipStart | (skipEnd << 8)
  a.label('worker_entry');
  a.push(0xf0, true); // push {r4-r7, lr}
  a.subSp(24);
  a.strSp(0, 0);
  a.strSp(1, 4);
  a.strSp(2, 8);
  a.strSp(3, 12);

  // 1. Auto-detect NOR Flash command set + CFI sector geometry
  a.bl('nor_detect');
  a.cmpImm(0, 0);
  a.bne('worker_has_flash');
  a.movImm(0, 1);
  a.b('worker_exit');

  a.label('worker_has_flash');
  a.strSp(0, 16); // save kindFlags

  // Dispatch special ops (use short skip + unconditional b for +/-2KB range)
  a.ldrSp(0, 0);
  a.ldrLit(4, 0x0000ffff);
  a.cmpReg(0, 4);
  a.bne('not_erase_chip');
  a.b('worker_erase_chip');
  a.label('not_erase_chip');

  a.ldrLit(4, 0x00008000);
  a.tstReg(0, 4);
  a.beq('not_prog_byte');
  a.b('worker_prog_byte');
  a.label('not_prog_byte');

  // === Normal ProgramFlashSector(sectorNum, src, SAVE_BASE, BACKUP_BASE) ===
  // Validate sectorNum < 32
  a.cmpImm(0, 32);
  a.bcc('worker_sec_valid');
  a.movImm(0, 1);
  a.b('worker_exit');

  a.label('worker_sec_valid');
  // r4 = dst = SAVE_BASE + (sectorNum << 12)
  a.lslImm(4, 0, 12);
  a.ldrSp(5, 8);
  a.addReg(4, 4, 5);
  a.ldrSp(5, 4); // r5 = src (byte ptr)

  // Fast-path scan: check if every halfword satisfies (cur & newVal) == newVal
  a.movImm(6, 0); // byte offset i = 0..4094
  a.movImm(7, 1);
  a.lslImm(7, 7, 12); // 0x1000
  a.label('fast_scan_loop');
  a.ldrbReg(0, 5, 6);
  a.addImm3(1, 6, 1);
  a.ldrbReg(1, 5, 1);
  a.lslImm(1, 1, 8);
  a.orrReg(0, 1); // r0 = new halfword
  a.ldrhReg(1, 4, 6); // r1 = current NOR halfword
  a.andReg(1, 0); // r1 = cur & new
  a.cmpReg(1, 0);
  a.bne('worker_need_erase');
  a.addImm8(6, 2);
  a.cmpReg(6, 7);
  a.bcc('fast_scan_loop');

  // Fast path: program ONLY changed halfwords directly into dst (0 erase!)
  a.movImm(6, 0);
  a.label('fast_prog_loop');
  a.ldrbReg(1, 5, 6);
  a.addImm3(2, 6, 1);
  a.ldrbReg(2, 5, 2);
  a.lslImm(2, 2, 8);
  a.orrReg(1, 2); // r1 = new halfword
  a.ldrhReg(2, 4, 6);
  a.cmpReg(1, 2);
  a.beq('fast_prog_skip');
  a.addReg(0, 4, 6); // r0 = dst + i
  a.ldrSp(2, 16); // kindFlags
  a.bl('nor_prog_u16');
  a.cmpImm(0, 0);
  a.beq('fast_prog_skip');
  a.b('worker_fail');
  a.label('fast_prog_skip');
  a.addImm8(6, 2);
  a.cmpReg(6, 7);
  a.bcc('fast_prog_loop');
  a.movImm(0, 0);
  a.b('worker_exit');

  // === Erase-and-Update Path (atomic via BACKUP_BASE) ===
  a.label('worker_need_erase');
  // Default: preserve all 31 other sectors (skipStart = sectorNum, skipEnd = sectorNum + 1)
  a.ldrSp(0, 0); // sectorNum
  a.addImm3(1, 0, 1);
  a.lslImm(1, 1, 8);
  a.orrReg(1, 0); // r1 = skipStart | (skipEnd << 8)

  // Smart Pokémon Gen 3 slot bulk-clear: if writing a brand-new full save cycle (signature
  // 0x08012025 at +0xFF8 and newCounter > oldCounter) into Slot A (0..13) or Slot B (14..27),
  // leave the other 13 sectors of THIS slot as 0xFFFF while preserving the OTHER slot + HoF intact!
  // This cuts a 14-sector save from 14 NOR erases down to 1 single NOR erase!
  a.cmpImm(0, 28);
  a.bcs('store_skip_range');
  a.ldrLit(6, 0x00000ff8);
  // Read signature from src + 0xFF8 (byte-safe)
  a.addReg(2, 5, 6);
  a.bl('read_u32_unaligned');
  a.ldrLit(3, SAVE_MAGIC_POKEMON_GEN3);
  a.cmpReg(0, 3);
  a.bne('store_skip_range');
  // Read newCounter from src + 0xFFC
  a.addImm8(2, 4);
  a.bl('read_u32_unaligned');
  a.movReg(7, 0); // r7 = newCounter
  // Read oldCounter from dst + 0xFFC (aligned ROM word)
  a.addReg(2, 4, 6);
  a.ldrImm(3, 2, 4); // oldCounter
  a.ldrLit(6, 0xffffffff);
  a.cmpReg(3, 6);
  a.beq('use_slot_bulk');
  a.cmpReg(7, 3);
  a.bls('store_skip_range'); // newCounter <= oldCounter -> partial SAVE_LINK update, keep all 31!

  a.label('use_slot_bulk');
  a.ldrSp(0, 0);
  a.cmpImm(0, 14);
  a.bcs('bulk_slot_b');
  // Slot A: skipStart = 0, skipEnd = 14
  a.movImm(1, 14);
  a.lslImm(1, 1, 8);
  a.b('store_skip_range');
  a.label('bulk_slot_b');
  // Slot B: skipStart = 14, skipEnd = 28
  a.movImm(1, 28);
  a.lslImm(1, 1, 8);
  a.addImm8(1, 14);

  a.label('store_skip_range');
  a.strSp(1, 20);

  // Step A: Erase BACKUP_BASE (128 KB)
  a.ldrSp(0, 12);
  a.ldrSp(1, 16);
  a.bl('nor_erase_block');
  a.cmpImm(0, 0);
  a.bne('worker_fail');

  // Step B: Copy preserved sectors SAVE_BASE -> BACKUP_BASE
  a.ldrSp(0, 8);  // srcBase = SAVE_BASE
  a.ldrSp(1, 12); // dstBase = BACKUP_BASE
  a.ldrSp(2, 20); // skipRange
  a.ldrSp(3, 16); // kindFlags
  a.bl('nor_copy_preserved');
  a.cmpImm(0, 0);
  a.bne('worker_fail');

  // Step C: Erase SAVE_BASE (128 KB)
  a.ldrSp(0, 8);
  a.ldrSp(1, 16);
  a.bl('nor_erase_block');
  a.cmpImm(0, 0);
  a.bne('worker_fail');

  // Step D: Copy preserved sectors BACKUP_BASE -> SAVE_BASE
  a.ldrSp(0, 12); // srcBase = BACKUP_BASE
  a.ldrSp(1, 8);  // dstBase = SAVE_BASE
  a.ldrSp(2, 20); // skipRange
  a.ldrSp(3, 16); // kindFlags
  a.bl('nor_copy_preserved');
  a.cmpImm(0, 0);
  a.bne('worker_fail');

  // Step E: Program new 4 KB `src` -> SAVE_BASE + (sectorNum << 12)
  a.ldrSp(4, 0);
  a.lslImm(4, 4, 12);
  a.ldrSp(5, 8);
  a.addReg(4, 4, 5); // dst
  a.ldrSp(5, 4);     // src
  a.movImm(6, 0);
  a.movImm(7, 1);
  a.lslImm(7, 7, 12);
  a.label('final_prog_loop');
  a.ldrbReg(1, 5, 6);
  a.addImm3(2, 6, 1);
  a.ldrbReg(2, 5, 2);
  a.lslImm(2, 2, 8);
  a.orrReg(1, 2);
  a.addReg(0, 4, 6);
  a.ldrSp(2, 16);
  a.bl('nor_prog_u16');
  a.cmpImm(0, 0);
  a.bne('worker_fail');
  a.addImm8(6, 2);
  a.cmpReg(6, 7);
  a.bcc('final_prog_loop');

  a.movImm(0, 0);
  a.b('worker_exit');

  // === EraseFlashChip: erase SAVE_BASE and BACKUP_BASE ===
  a.label('worker_erase_chip');
  a.ldrSp(0, 8);
  a.ldrSp(1, 16);
  a.bl('nor_erase_block');
  a.cmpImm(0, 0);
  a.bne('worker_fail');
  a.ldrSp(0, 12);
  a.ldrSp(1, 16);
  a.bl('nor_erase_block');
  a.b('worker_exit');

  // === ProgramFlashByte(0x8000|sectorNum, offset, data, SAVE_BASE) ===
  a.label('worker_prog_byte');
  a.movImm(4, 0x1f);
  a.andReg(0, 4); // sectorNum 0..31
  a.lslImm(0, 0, 12);
  a.ldrSp(4, 12); // SAVE_BASE passed in r3
  a.addReg(0, 0, 4);
  a.ldrSp(5, 4);  // offset
  a.addReg(0, 0, 5);
  a.movImm(6, 1);
  a.andReg(6, 0); // odd byte?
  a.movImm(4, 1);
  a.bicReg(0, 4); // halfword-aligned addr
  a.ldrhImm(4, 0, 0); // cur halfword
  a.ldrSp(5, 8); // data byte
  a.movImm(7, 0xff);
  a.andReg(5, 7);
  a.cmpImm(6, 0);
  a.beq('pb_low_byte');
  a.lslImm(5, 5, 8);
  a.andReg(4, 7); // keep low byte
  a.orrReg(4, 5);
  a.b('pb_do_prog');
  a.label('pb_low_byte');
  a.lslImm(7, 7, 8); // 0xFF00
  a.andReg(4, 7); // keep high byte
  a.orrReg(4, 5);
  a.label('pb_do_prog');
  a.movReg(1, 4);
  a.ldrSp(2, 16);
  a.bl('nor_prog_u16');
  a.b('worker_exit');

  a.label('worker_fail');
  a.movImm(0, 1);

  a.label('worker_exit');
  // Return NOR cleanly to Read Array mode
  a.ldrLit(4, GBA_ROM_BASE);
  a.movImm(5, 0xff);
  a.strhImm(5, 4, 0);
  a.movImm(5, 0xf0);
  a.strhImm(5, 4, 0);
  a.addSp(24);
  a.pop(0xf0, false); // pop {r4-r7}
  a.pop(0x02, false); // pop {r1} = lr
  a.bx(1);

  // Flush pool #1 before helper subroutines
  a.flushPool();

  // Helper: read_u32_unaligned(r2 = ptr) -> r0 (preserves r1, r2, r4-r7)
  a.label('read_u32_unaligned');
  a.ldrbImm(0, 2, 3);
  a.lslImm(0, 0, 8);
  a.ldrbImm(3, 2, 2);
  a.orrReg(0, 3);
  a.lslImm(0, 0, 8);
  a.ldrbImm(3, 2, 1);
  a.orrReg(0, 3);
  a.lslImm(0, 0, 8);
  a.ldrbImm(3, 2, 0);
  a.orrReg(0, 3);
  a.bx(14);

  // Helper: nor_copy_preserved(r0=srcBase, r1=dstBase, r2=skipRange, r3=kindFlags) -> r0 (0=ok, 1=err)
  a.label('nor_copy_preserved');
  a.push(0xf0, true); // push {r4-r7, lr}
  a.subSp(16);
  a.strSp(0, 0);  // srcBase
  a.strSp(1, 4);  // dstBase
  a.strSp(2, 8);  // skipRange
  a.strSp(3, 12); // kindFlags

  a.movImm(4, 0); // sector s = 0..31
  a.label('cp_sec_loop');
  a.ldrSp(2, 8);
  a.movImm(5, 0xff);
  a.andReg(5, 2); // skipStart
  a.lsrImm(6, 2, 8); // skipEnd
  a.cmpReg(4, 5);
  a.bcc('cp_do_sec');
  a.cmpReg(4, 6);
  a.bcc('cp_next_sec');

  a.label('cp_do_sec');
  a.lslImm(5, 4, 12); // secOff = s << 12
  a.ldrSp(6, 0);
  a.addReg(6, 6, 5); // srcSec
  a.ldrSp(7, 4);
  a.addReg(7, 7, 5); // dstSec
  a.movImm(5, 0); // byte i = 0..4094
  a.label('cp_word_loop');
  a.ldrhReg(1, 6, 5); // read halfword from Read-Array NOR
  a.ldrLit(0, 0x0000ffff);
  a.cmpReg(1, 0);
  a.beq('cp_word_skip');
  a.addReg(0, 7, 5); // target addr
  a.ldrSp(2, 12); // kindFlags
  a.bl('nor_prog_u16');
  a.cmpImm(0, 0);
  a.bne('cp_fail');
  a.label('cp_word_skip');
  a.addImm8(5, 2);
  a.ldrLit(0, 0x00001000);
  a.cmpReg(5, 0);
  a.bcc('cp_word_loop');

  a.label('cp_next_sec');
  a.addImm8(4, 1);
  a.cmpImm(4, 32);
  a.bcc('cp_sec_loop');
  a.movImm(0, 0);
  a.b('cp_exit');

  a.label('cp_fail');
  a.movImm(0, 1);
  a.label('cp_exit');
  a.addSp(16);
  a.pop(0xf0, false);
  a.pop(0x02, false);
  a.bx(1);

  // Helper: nor_detect() -> r0 = kind | (two64k << 8)
  //   1 = AMD/M29EW/Spansion/Macronix (0x555/0x2AA — e.g. JS28F128M29EWL!)
  //   2 = Intel/Sharp 28F (0x90/0x20/0x40/0xFF)
  //   3 = SST/legacy AMD (0x5555/0x2AAA)
  //   0 = Not detected (read-only ROM / emulator)
  a.label('nor_detect');
  a.push(0xf0, true); // push {r4-r7, lr}
  a.ldrLit(4, GBA_ROM_BASE);
  a.ldrhImm(5, 4, 0); // orig0
  a.ldrhImm(6, 4, 2); // orig1

  // 1) Probe AMD/M29EW (0x0AAA / 0x0554 byte offsets) FIRST — matches JS28F128M29EWL natively!
  a.movImm(0, 0xf0);
  a.strhImm(0, 4, 0);
  a.ldrLit(2, 0x00000aaa);
  a.ldrLit(3, 0x00000554);
  a.movImm(0, 0xaa);
  a.strhReg(0, 4, 2);
  a.movImm(0, 0x55);
  a.strhReg(0, 4, 3);
  a.movImm(0, 0x90);
  a.strhReg(0, 4, 2);
  a.ldrhImm(0, 4, 0); // id0
  a.ldrhImm(1, 4, 2); // id1
  a.movImm(7, 0xf0);
  a.strhImm(7, 4, 0);

  a.bl('nor_id_changed');
  a.cmpImm(0, 0);
  a.beq('det_try_intel');
  a.movImm(7, 1); // FLASH_AMD_555
  a.b('det_check_cfi');

  // 2) Probe Intel/Sharp 28F (0x90 @ 0x0000)
  a.label('det_try_intel');
  a.movImm(0, 0xff);
  a.strhImm(0, 4, 0);
  a.movImm(0, 0x90);
  a.strhImm(0, 4, 0);
  a.ldrhImm(0, 4, 0);
  a.ldrhImm(1, 4, 2);
  a.movImm(7, 0xff);
  a.strhImm(7, 4, 0);

  a.bl('nor_id_changed');
  a.cmpImm(0, 0);
  a.beq('det_try_sst');
  a.movImm(7, 2); // FLASH_INTEL
  a.b('det_check_cfi');

  // 3) Probe SST / legacy AMD (0xAAAA / 0x5554 byte offsets)
  a.label('det_try_sst');
  a.movImm(0, 0xf0);
  a.strhImm(0, 4, 0);
  a.ldrLit(2, 0x0000aaaa);
  a.ldrLit(3, 0x00005554);
  a.movImm(0, 0xaa);
  a.strhReg(0, 4, 2);
  a.movImm(0, 0x55);
  a.strhReg(0, 4, 3);
  a.movImm(0, 0x90);
  a.strhReg(0, 4, 2);
  a.ldrhImm(0, 4, 0);
  a.ldrhImm(1, 4, 2);
  a.movImm(7, 0xf0);
  a.strhImm(7, 4, 0);

  a.bl('nor_id_changed');
  a.cmpImm(0, 0);
  a.beq('det_none');
  a.movImm(7, 3); // FLASH_AMD_5555

  // 4) Query CFI (0x98 @ word 0x55 = byte 0xAA) to detect 64 KB vs 128 KB erase block size
  a.label('det_check_cfi');
  a.movImm(2, 0xaa);
  a.movImm(0, 0x98);
  a.strhReg(0, 4, 2);
  a.ldrhImm(0, 4, 0x20); // word 0x10 = 'Q' (0x51)
  a.ldrhImm(1, 4, 0x22); // word 0x11 = 'R' (0x52)
  a.ldrhImm(2, 4, 0x24); // word 0x12 = 'Y' (0x59)
  a.movImm(3, 0x60);     // word 0x30 = erase block size high byte (2 = 128KB, 1 = 64KB)
  a.ldrhReg(3, 4, 3);
  // Reset back to Read Array
  a.cmpImm(7, 2);
  a.beq('cfi_rst_intel');
  a.movImm(6, 0xf0);
  a.strhImm(6, 4, 0);
  a.b('cfi_parse');
  a.label('cfi_rst_intel');
  a.movImm(6, 0xff);
  a.strhImm(6, 4, 0);

  a.label('cfi_parse');
  a.cmpImm(0, 0x51); // 'Q'
  a.bne('det_done');
  a.cmpImm(1, 0x52); // 'R'
  a.bne('det_done');
  a.cmpImm(2, 0x59); // 'Y'
  a.bne('det_done');
  a.movImm(0, 0xff);
  a.andReg(3, 0);
  a.cmpImm(3, 2);
  a.bcs('det_done'); // >= 128 KB uniform blocks (e.g. JS28F128M29EWL -> 2)
  // 64 KB sector chip -> set bit 8 so every 128 KB erase erases both 64 KB halves
  a.movImm(0, 1);
  a.lslImm(0, 0, 8);
  a.orrReg(7, 0);
  a.b('det_done');

  a.label('det_none');
  a.movImm(7, 0);
  a.label('det_done');
  a.movReg(0, 7);
  a.pop(0xf0, false);
  a.pop(0x02, false);
  a.bx(1);

  // Tiny check: r0=id0, r1=id1, r5=orig0, r6=orig1 -> r0 = 1 if valid changed ID, else 0
  a.label('nor_id_changed');
  a.cmpImm(0, 0);
  a.beq('nic_no');
  a.ldrLit(2, 0x0000ffff);
  a.cmpReg(0, 2);
  a.beq('nic_no');
  a.cmpReg(0, 5);
  a.bne('nic_yes');
  a.cmpReg(1, 6);
  a.bne('nic_yes');
  a.label('nic_no');
  a.movImm(0, 0);
  a.bx(14);
  a.label('nic_yes');
  a.movImm(0, 1);
  a.bx(14);

  a.flushPool();

  // Helper: nor_erase_block(r0=blockAddr, r1=kindFlags) -> r0 (0=ok, 1=err)
  // Erases 128 KB block (if bit 8 of kindFlags is set, erases blockAddr and blockAddr+0x10000)
  a.label('nor_erase_block');
  a.push(0xf0, true); // push {r4-r7, lr}
  a.movReg(4, 0); // blockAddr
  a.movReg(5, 1); // kindFlags
  a.bl('nor_erase_single');
  a.cmpImm(0, 0);
  a.bne('eb_exit');
  a.lsrImm(0, 5, 8);
  a.cmpImm(0, 0);
  a.beq('eb_ok');
  // Second 64 KB half
  a.movImm(0, 1);
  a.lslImm(0, 0, 16); // 0x10000
  a.addReg(0, 4, 0);
  a.movReg(1, 5);
  a.bl('nor_erase_single');
  a.b('eb_exit');
  a.label('eb_ok');
  a.movImm(0, 0);
  a.label('eb_exit');
  a.pop(0xf0, false);
  a.pop(0x02, false);
  a.bx(1);

  // Helper: nor_erase_single(r0=addr, r1=kindFlags) -> r0 (0=ok, 1=err)
  a.label('nor_erase_single');
  a.push(0xf0, true);
  a.movReg(4, 0); // addr
  a.movImm(5, 0xff);
  a.andReg(5, 1); // kind = 1, 2, or 3
  a.ldrLit(6, GBA_ROM_BASE);

  a.cmpImm(5, 2);
  a.beq('es_intel');

  // AMD / M29EW / SST sector erase
  a.cmpImm(5, 1);
  a.beq('es_amd555');
  a.ldrLit(2, 0x0000aaaa);
  a.ldrLit(3, 0x00005554);
  a.b('es_amd_go');
  a.label('es_amd555');
  a.ldrLit(2, 0x00000aaa);
  a.ldrLit(3, 0x00000554);
  a.label('es_amd_go');
  a.movImm(0, 0xaa);
  a.strhReg(0, 6, 2);
  a.movImm(1, 0x55);
  a.strhReg(1, 6, 3);
  a.movImm(7, 0x80);
  a.strhReg(7, 6, 2);
  a.strhReg(0, 6, 2);
  a.strhReg(1, 6, 3);
  a.movImm(7, 0x30);
  a.strhImm(7, 4, 0);
  a.movReg(0, 4);
  a.ldrLit(1, 0x0000ffff);
  a.bl('nor_amd_wait');
  a.movImm(7, 0xf0);
  a.strhImm(7, 6, 0);
  a.b('es_exit');

  // Intel 28F unlock + block erase
  a.label('es_intel');
  a.movImm(0, 0x60);
  a.strhImm(0, 4, 0);
  a.movImm(0, 0xd0);
  a.strhImm(0, 4, 0);
  a.movImm(0, 0x50);
  a.strhImm(0, 4, 0);
  a.movImm(0, 0x20);
  a.strhImm(0, 4, 0);
  a.movImm(0, 0xd0);
  a.strhImm(0, 4, 0);
  a.movReg(0, 4);
  a.bl('nor_intel_wait');
  a.movImm(7, 0xff);
  a.strhImm(7, 4, 0);

  a.label('es_exit');
  a.pop(0xf0, false);
  a.pop(0x02, false);
  a.bx(1);

  // Helper: nor_prog_u16(r0=addr, r1=val, r2=kindFlags) -> r0 (0=ok, 1=err)
  a.label('nor_prog_u16');
  a.push(0xf0, true);
  a.ldrLit(3, 0x0000ffff);
  a.cmpReg(1, 3);
  a.beq('np_ok'); // 0xFFFF is already erased!

  a.movReg(4, 0); // addr
  a.movReg(5, 1); // val
  a.movImm(7, 0xff);
  a.andReg(7, 2); // kind
  a.ldrLit(6, GBA_ROM_BASE);

  a.cmpImm(7, 2);
  a.beq('np_intel');

  // AMD / M29EW / SST word program
  a.cmpImm(7, 1);
  a.beq('np_amd555');
  a.ldrLit(2, 0x0000aaaa);
  a.ldrLit(3, 0x00005554);
  a.b('np_amd_go');
  a.label('np_amd555');
  a.ldrLit(2, 0x00000aaa);
  a.ldrLit(3, 0x00000554);
  a.label('np_amd_go');
  a.movImm(0, 0xaa);
  a.strhReg(0, 6, 2);
  a.movImm(1, 0x55);
  a.strhReg(1, 6, 3);
  a.movImm(0, 0xa0);
  a.strhReg(0, 6, 2);
  a.strhImm(5, 4, 0);
  a.movReg(0, 4);
  a.movReg(1, 5);
  a.bl('nor_amd_wait');
  a.cmpImm(0, 0);
  a.beq('np_exit');
  a.movImm(7, 0xf0);
  a.strhImm(7, 6, 0);
  a.b('np_exit');

  // Intel 28F word program + return to Read Array
  a.label('np_intel');
  a.movImm(0, 0x50);
  a.strhImm(0, 4, 0);
  a.movImm(0, 0x40);
  a.strhImm(0, 4, 0);
  a.strhImm(5, 4, 0);
  a.movReg(0, 4);
  a.bl('nor_intel_wait');
  a.movImm(7, 0xff);
  a.strhImm(7, 4, 0);
  a.b('np_exit');

  a.label('np_ok');
  a.movImm(0, 0);
  a.label('np_exit');
  a.pop(0xf0, false);
  a.pop(0x02, false);
  a.bx(1);

  // Helper: nor_amd_wait(r0=addr, r1=expected) -> r0 (0=ok, 1=err)
  a.label('nor_amd_wait');
  a.push(0x30, false); // push {r4, r5}
  a.ldrLit(2, 0x00400000); // timeout
  a.label('aw_loop');
  a.ldrhImm(3, 0, 0); // a
  a.ldrhImm(4, 0, 0); // b
  a.movReg(5, 3);
  a.eorReg(5, 4);
  a.movImm(3, 0x40); // DQ6 toggle bit
  a.tstReg(5, 3);
  a.bne('aw_check_dq5');
  a.cmpReg(4, 1);
  a.beq('aw_ok');
  a.label('aw_check_dq5');
  a.movImm(3, 0x20); // DQ5 timeout/err bit
  a.tstReg(4, 3);
  a.beq('aw_next');
  // Re-read once after DQ5
  a.ldrhImm(3, 0, 0);
  a.ldrhImm(4, 0, 0);
  a.movReg(5, 3);
  a.eorReg(5, 4);
  a.movImm(3, 0x40);
  a.tstReg(5, 3);
  a.bne('aw_err');
  a.cmpReg(4, 1);
  a.beq('aw_ok');
  a.b('aw_err');
  a.label('aw_next');
  a.subImm8(2, 1);
  a.bne('aw_loop');
  a.label('aw_err');
  a.movImm(0, 1);
  a.pop(0x30, false);
  a.bx(14);
  a.label('aw_ok');
  a.movImm(0, 0);
  a.pop(0x30, false);
  a.bx(14);

  // Helper: nor_intel_wait(r0=addr) -> r0 (0=ok, 1=err)
  a.label('nor_intel_wait');
  a.ldrLit(2, 0x00400000);
  a.label('iw_loop');
  a.ldrhImm(1, 0, 0);
  a.movImm(3, 0x80); // SR.7 ready
  a.tstReg(1, 3);
  a.bne('iw_ready');
  a.subImm8(2, 1);
  a.bne('iw_loop');
  a.movImm(0, 1);
  a.bx(14);
  a.label('iw_ready');
  a.movImm(3, 0x3a); // SR.5 | SR.4 | SR.3 | SR.1 error bits
  a.tstReg(1, 3);
  a.bne('iw_err');
  a.movImm(0, 0);
  a.bx(14);
  a.label('iw_err');
  a.movImm(0, 1);
  a.bx(14);

  return a.finalize();
}

/**
 * Patches a 14-or-16-byte register-preserving trampoline at `origOff` jumping to `targetAddr | 1`.
 * Leaves original `r0..r3` untouched and pushes `lr` onto the stack (target pops `lr` to return).
 */
function writeRegSafeTrampoline(rom: Uint8Array, origOff: number, targetAddr: number): void {
  const targetThumb = (targetAddr | 1) >>> 0;
  if ((origOff & 3) === 0) {
    writeU16(rom, origOff + 0, 0xb501); // push {r0, lr}
    writeU16(rom, origOff + 2, 0x4802); // ldr  r0, [pc, #8] -> origOff + 12
    writeU16(rom, origOff + 4, 0x4684); // mov  r12, r0
    writeU16(rom, origOff + 6, 0xbc01); // pop  {r0}
    writeU16(rom, origOff + 8, 0x4760); // bx   r12
    writeU16(rom, origOff + 10, 0x46c0); // nop
    writeU32(rom, origOff + 12, targetThumb);
  } else {
    writeU16(rom, origOff + 0, 0xb501); // push {r0, lr}
    writeU16(rom, origOff + 2, 0x4801); // ldr  r0, [pc, #4] -> origOff + 10
    writeU16(rom, origOff + 4, 0x4684); // mov  r12, r0
    writeU16(rom, origOff + 6, 0xbc01); // pop  {r0}
    writeU16(rom, origOff + 8, 0x4760); // bx   r12
    writeU32(rom, origOff + 10, targetThumb);
  }
}

/**
 * Applies the batteryless NOR Flash save patch onto a copy of an already-patched (or clean)
 * Pokémon Gen 3 `.gba` ROM without mutating the input buffer.
 */
export function patchRomForBatterylessRepro(inputRom: Uint8Array): BatterylessPatchResult {
  const originalCrc32 = computeCrc32(inputRom);
  const rom = new Uint8Array(inputRom);
  const log: string[] = [];

  if (rom.length < 0x01000000 || (rom.length & 0x1ffff) !== 0) {
    throw new Error(
      `Tamaño de ROM no soportado para cartucho sin pila (${rom.length} bytes; se requiere ROM GBA estándar de 16 MB o 32 MB).`
    );
  }

  const scan = scanAgbFlashSymbols(rom);
  log.push(...scan.diagnostics);
  if (!scan.ready) {
    throw new Error(
      `No se pudieron localizar todas las rutinas agb_flash 1M en esta ROM (${scan.diagnostics.join(' | ')}).`
    );
  }

  // Reserve the final two 128 KB NOR blocks (aligned to 0x20000):
  //   - saveBlockOff   = rom.length - 0x20000 (0x08FE0000 on 16 MB ROMs)
  //   - backupBlockOff = rom.length - 0x40000 (0x08FC0000 on 16 MB ROMs)
  const saveBlockOff = rom.length - 0x20000;
  const backupBlockOff = rom.length - 0x40000;
  const saveBlockAddr = (GBA_ROM_BASE + saveBlockOff) >>> 0;
  const backupBlockAddr = (GBA_ROM_BASE + backupBlockOff) >>> 0;

  if (!isRangeAllFF(rom, backupBlockOff, 0x40000)) {
    throw new Error(
      `Los últimos 256 KB de la ROM (${formatHex(backupBlockAddr)}..${formatHex(GBA_ROM_BASE + rom.length - 1)}) no están vacíos (0xFF). No se puede instalar el almacenamiento NOR sin pila sin sobrescribir datos.`
    );
  }

  // Place our ~1 KB ROM driver cleanly in free 0xFF space right before backupBlockOff (4 KB aligned)
  let driverOff = -1;
  for (let probe = backupBlockOff - 0x1000; probe >= 0x00600000; probe -= 0x1000) {
    if (isRangeAllFF(rom, probe, 0x1000)) {
      driverOff = probe;
      break;
    }
  }
  if (driverOff < 0) {
    throw new Error(
      'No se encontró un bloque libre de 4 KB (0xFF) antes del sector de respaldo para el driver NOR sin pila.'
    );
  }
  const driverBaseAddr = (GBA_ROM_BASE + driverOff) >>> 0;

  // Build position-independent IWRAM NOR worker
  const iwramWorker = buildIwramNorWorker();
  const iwramCopyBytes = (iwramWorker.length + 3) & ~3;
  if (iwramCopyBytes > 0x600) {
    throw new Error(`IWRAM NOR worker exceeded safe stack budget (${iwramCopyBytes} bytes).`);
  }

  // Build ROM-side driver wrapper
  const drv = new MiniThumbAsm(driverBaseAddr);

  // 1. bl_read_flash(r0=sectorNum, r1=offset, r2=dest, r3=size) — entered with lr on stack
  drv.label('bl_read_flash');
  drv.push(0x30, false); // push {r4, r5}
  drv.lslImm(0, 0, 12);
  drv.ldrLit(4, saveBlockAddr);
  drv.addReg(0, 0, 4);
  drv.addReg(0, 0, 1);
  drv.cmpImm(3, 0);
  drv.beq('rf_done');
  drv.label('rf_loop');
  drv.ldrbImm(5, 0, 0);
  drv.strbImm(5, 2, 0);
  drv.addImm8(0, 1);
  drv.addImm8(2, 1);
  drv.subImm8(3, 1);
  drv.bne('rf_loop');
  drv.label('rf_done');
  drv.pop(0x30, false);
  drv.pop(0x01, false); // pop {r0} = saved lr
  drv.bx(0);

  // 2. bl_verify_flash_sector(r0=sectorNum, r1=src) — entered with lr on stack
  drv.label('bl_verify_flash_sector');
  drv.movImm(2, 1);
  drv.lslImm(2, 2, 12); // 0x1000
  // fall through into bl_verify_flash_sector_nbytes

  // 3. bl_verify_flash_sector_nbytes(r0=sectorNum, r1=src, r2=nBytes) — entered with lr on stack
  drv.label('bl_verify_flash_sector_nbytes');
  drv.push(0x30, false); // push {r4, r5}
  drv.lslImm(0, 0, 12);
  drv.ldrLit(4, saveBlockAddr);
  drv.addReg(0, 0, 4);
  drv.cmpImm(2, 0);
  drv.beq('vf_ok');
  drv.label('vf_loop');
  drv.ldrbImm(4, 1, 0);
  drv.ldrbImm(5, 0, 0);
  drv.cmpReg(4, 5);
  drv.bne('vf_mismatch');
  drv.addImm8(1, 1);
  drv.addImm8(0, 1);
  drv.subImm8(2, 1);
  drv.bne('vf_loop');
  drv.label('vf_ok');
  drv.movImm(0, 0);
  drv.label('vf_mismatch');
  drv.pop(0x30, false);
  drv.pop(0x02, false); // pop {r1} = saved lr (preserves r0 return value!)
  drv.bx(1);

  // 4. bl_nop_ok() -> 0 (EraseFlashSector, WaitForFlashWrite)
  drv.label('bl_nop_ok');
  drv.movImm(0, 0);
  drv.bx(14);

  // 5. bl_program_flash_sector(r0=sectorNum, r1=src) — called via FlashSetupInfo fn ptr
  drv.label('bl_program_flash_sector');
  drv.ldrLit(2, saveBlockAddr);
  drv.ldrLit(3, backupBlockAddr);
  drv.b('bl_invoke_iwram');

  // 6. bl_erase_flash_chip() — called via FlashSetupInfo fn ptr
  drv.label('bl_erase_flash_chip');
  drv.ldrLit(0, 0x0000ffff);
  drv.movImm(1, 0);
  drv.ldrLit(2, saveBlockAddr);
  drv.ldrLit(3, backupBlockAddr);
  drv.b('bl_invoke_iwram');

  // 7. bl_program_flash_byte(r0=sectorNum, r1=offset, r2=data) — called via FlashSetupInfo fn ptr
  drv.label('bl_program_flash_byte');
  drv.ldrLit(3, 0x00008000);
  drv.orrReg(0, 3);
  drv.ldrLit(3, saveBlockAddr);
  // fall through into bl_invoke_iwram

  // 8. bl_invoke_iwram(r0, r1, r2, r3):
  //    Stashes r0..r3 at [sp+0..+12], copies `iwram_worker_blob` to sp+16, disables IME,
  //    sets WAITCNT=0x0003, invokes worker at (sp+16)|1, restores WAITCNT & IME, returns r0.
  drv.label('bl_invoke_iwram');
  drv.push(0xf0, true); // push {r4-r7, lr}
  drv.subSp(iwramCopyBytes + 16);
  drv.strSp(0, 0);
  drv.strSp(1, 4);
  drv.strSp(2, 8);
  drv.strSp(3, 12);

  // Copy iwram_worker_blob (aligned words) from ROM -> sp + 16
  drv.adrLabel(4, 'iwram_worker_blob');
  drv.movReg(5, 13); // r5 = sp
  drv.addImm8(5, 16);
  drv.ldrLit(6, iwramCopyBytes);
  drv.label('copy_iw_loop');
  drv.ldrImm(7, 4, 0);
  drv.strImm(7, 5, 0);
  drv.addImm8(4, 4);
  drv.addImm8(5, 4);
  drv.subImm8(6, 4);
  drv.bne('copy_iw_loop');

  // Save REG_IME (0x04000208) in r4 and REG_WAITCNT (0x04000204) in r5
  drv.ldrLit(6, 0x04000204);
  drv.ldrhImm(5, 6, 0); // saved WAITCNT
  drv.ldrhImm(4, 6, 4); // saved IME
  drv.movImm(7, 0);
  drv.strhImm(7, 6, 4); // REG_IME = 0
  drv.movImm(7, 3);
  drv.strhImm(7, 6, 0); // REG_WAITCNT = 0x0003 (conservative waitstates, prefetch OFF)

  // Reload r0..r3 and call IWRAM worker ((sp + 16) | 1)
  drv.ldrSp(0, 0);
  drv.ldrSp(1, 4);
  drv.ldrSp(2, 8);
  drv.ldrSp(3, 12);
  drv.movReg(7, 13); // r7 = sp
  drv.addImm8(7, 17); // +16 + Thumb bit
  drv.bl('bl_call_r7');

  // Restore REG_WAITCNT & REG_IME (preserve return value in r0!)
  drv.ldrLit(6, 0x04000204);
  drv.strhImm(5, 6, 0);
  drv.strhImm(4, 6, 4);

  drv.addSp(iwramCopyBytes + 16);
  drv.pop(0xf0, false);
  drv.pop(0x02, false); // pop {r1} = lr
  drv.bx(1);

  drv.label('bl_call_r7');
  drv.bx(7);

  drv.flushPool();
  drv.align4();
  drv.label('iwram_worker_blob');
  for (let i = 0; i < iwramCopyBytes; i += 4) {
    const b0 = i < iwramWorker.length ? iwramWorker[i] : 0;
    const b1 = i + 1 < iwramWorker.length ? iwramWorker[i + 1] : 0;
    const b2 = i + 2 < iwramWorker.length ? iwramWorker[i + 2] : 0;
    const b3 = i + 3 < iwramWorker.length ? iwramWorker[i + 3] : 0;
    drv.emit32((b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)) >>> 0);
  }

  const driverBytes = drv.finalize();
  if (driverBytes.length > 0x1000) {
    throw new Error(`Batteryless driver exceeded 4 KB allocation (${driverBytes.length} bytes).`);
  }

  // Write driver payload into ROM free space
  rom.set(driverBytes, driverOff);

  const fnReadFlash = drv.labelAddr('bl_read_flash');
  const fnVerifySector = drv.labelAddr('bl_verify_flash_sector');
  const fnVerifyNBytes = drv.labelAddr('bl_verify_flash_sector_nbytes');
  const fnNopOk = drv.labelAddr('bl_nop_ok');
  const fnProgSector = drv.labelAddr('bl_program_flash_sector');
  const fnEraseChip = drv.labelAddr('bl_erase_flash_chip');
  const fnProgByte = drv.labelAddr('bl_program_flash_byte');

  // Hook 1: Patch ReadFlashId() in-place to return 0x09C2 (MX29L010 1M Flash ID) immediately
  //         so IdentifyFlash() ALWAYS returns 0 and never shows "1M sub-circuit board not installed".
  const readFlashIdOff = (scan.readFlashIdAddr! - GBA_ROM_BASE) >>> 0;
  writeU16(rom, readFlashIdOff + 0, 0x2009); // mov r0, #0x09
  writeU16(rom, readFlashIdOff + 2, 0x0200); // lsl r0, r0, #8  -> 0x0900
  writeU16(rom, readFlashIdOff + 4, 0x30c2); // add r0, #0xC2   -> 0x09C2
  writeU16(rom, readFlashIdOff + 6, 0x4770); // bx  lr
  log.push(`Patched ReadFlashId @ ${formatHex(scan.readFlashIdAddr!)} -> return 0x09C2 (MX29L010)`);

  // Hook 2: Redirect ALL discovered FlashSetupInfo structs (MX29L010, LE26FV10N1TS_10, DefaultFlash)
  //         to our batteryless NOR Flash functions
  for (const info of scan.setupInfos) {
    const baseOff = (info.structAddr - GBA_ROM_BASE) >>> 0;
    if (info.hasProgramByte) {
      writeU32(rom, baseOff + 0, (fnProgByte | 1) >>> 0);
      writeU32(rom, baseOff + 4, (fnProgSector | 1) >>> 0);
      writeU32(rom, baseOff + 8, (fnEraseChip | 1) >>> 0);
      writeU32(rom, baseOff + 12, (fnNopOk | 1) >>> 0);
      writeU32(rom, baseOff + 16, (fnNopOk | 1) >>> 0);
    } else {
      writeU32(rom, baseOff + 0, (fnProgSector | 1) >>> 0);
      writeU32(rom, baseOff + 4, (fnEraseChip | 1) >>> 0);
      writeU32(rom, baseOff + 8, (fnNopOk | 1) >>> 0);
      writeU32(rom, baseOff + 12, (fnNopOk | 1) >>> 0);
    }
    log.push(
      `Patched FlashSetupInfo @ ${formatHex(info.structAddr)} (ID ${info.makerId.toString(16).padStart(2, '0')}:${info.deviceId.toString(16).padStart(2, '0')})`
    );
  }

  // Hook 3: Redirect ReadFlash, VerifyFlashSector, VerifyFlashSectorNBytes
  writeRegSafeTrampoline(rom, (scan.readFlashAddr! - GBA_ROM_BASE) >>> 0, fnReadFlash);
  writeRegSafeTrampoline(rom, (scan.verifyFlashSectorAddr! - GBA_ROM_BASE) >>> 0, fnVerifySector);
  writeRegSafeTrampoline(
    rom,
    (scan.verifyFlashSectorNBytesAddr! - GBA_ROM_BASE) >>> 0,
    fnVerifyNBytes
  );
  log.push(
    `Hooked ReadFlash (${formatHex(scan.readFlashAddr!)}), VerifyFlashSector (${formatHex(scan.verifyFlashSectorAddr!)}), VerifyFlashSectorNBytes (${formatHex(scan.verifyFlashSectorNBytesAddr!)})`
  );
  log.push(
    `Batteryless NOR Driver @ ${formatHex(driverBaseAddr)} (${driverBytes.length} B, IWRAM worker ${iwramWorker.length} B)`
  );
  log.push(
    `NOR Save Bank: ${formatHex(saveBlockAddr)} (128 KB) · Atomic Backup Bank: ${formatHex(backupBlockAddr)} (128 KB)`
  );

  return {
    patchedRom: rom,
    originalCrc32,
    patchedCrc32: computeCrc32(rom),
    driverBaseAddr,
    driverSize: driverBytes.length,
    iwramWorkerSize: iwramWorker.length,
    backupBlockAddr,
    saveBlockAddr,
    scan,
    verificationLog: log,
  };
}
