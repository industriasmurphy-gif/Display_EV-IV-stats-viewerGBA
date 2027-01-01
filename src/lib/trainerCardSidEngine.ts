/**
 * Dynamic Gen 3 Trainer Card Secret ID (SID) Scanner & Thumb-1 Module Builder
 *
 * Supports all 3 Generation 3 engines cleanly and independently:
 *  - pokeruby    (AXVS, AXVE, AXPS, AXPE — Pokémon Ruby & Sapphire)
 *  - pokefirered (BPRS, BPRE, BPGS, BPGE — Pokémon FireRed & LeafGreen)
 *  - pokeemerald (BPES, BPEE             — Pokémon Emerald)
 *
 * Architecture:
 *  1. Dynamically locates SaveBlock2 (direct EWRAM address in pokeruby, IWRAM pointer
 *     gSaveBlock2Ptr in pokefirered & pokeemerald) so the Secret ID (u16 at SaveBlock2 + 0x0C,
 *     i.e., playerTrainerId[2..3]) is read with zero hardcoded save offsets.
 *  2. Dynamically locates PrintIdOnCard / TrainerCard_PrintIdNumber inside trainer_card.o
 *     by matching ConvertIntToDecimalStringN(..., STR_CONV_MODE_LEADING_ZEROS=2, 5)
 *     clustered alongside Money/Pokédex/PlayTime decimal conversions (and 0 GetMonData calls
 *     inside PrintIdOnCard itself).
 *  3. Extracts the exact native text printer (AddTextPrinterParameterized3 or Menu_PrintText),
 *     card windowId, cardFontId, and native sTrainerCardTextColors pointer directly from PrintIdOnCard.
 *  4. Supports all real-ROM Thumb-1 hook layouts across all 10 clean ROMs:
 *       - midBl2 (8B, 4-byte aligned): 2 consecutive BLs around `bl PrintIdOnCard` inside PrintAllOnCardFront
 *       - midBl3 (12B, any alignment): 3 consecutive BLs around `bl PrintIdOnCard` inside PrintAllOnCardFront
 *       - tail12 / tail10: `bl fn1; bl fn2; pop {r0}; bx r0` or `pop {pc}`
 *       - prologue10: `push {lr}; bl fn1; bl fn2`
 *       - epilogue8 / epilogue10: post-printer epilogue inside PrintIdOnCard itself (universal fallback)
 */

import { disassembleThumb } from './thumbDisassembler';

export type TrainerCardEngineKind = 'pokeruby' | 'pokefirered' | 'pokeemerald';

export type TrainerCardHookMode =
  | 'midBl2'
  | 'midBl3'
  | 'prologue10'
  | 'tail12'
  | 'tail10'
  | 'epilogue8'
  | 'epilogue10';

export interface TrainerCardSidSymbols {
  ready: boolean;
  engine: TrainerCardEngineKind;
  /** Direct EWRAM address (pokeruby) or IWRAM pointer gSaveBlock2Ptr (pokefirered/pokeemerald) */
  saveBlock2Addr: number;
  isSaveBlock2Pointer: boolean;
  convertIntToDecimalStringAddr: number;
  /** AddTextPrinterParameterized3 (pokefirered/pokeemerald) or Menu_PrintText (pokeruby) */
  textPrinterAddr: number;
  /** Extracted from PrintIdOnCard (pokefirered/pokeemerald), typically 1 */
  cardWindowId: number;
  /** Extracted from PrintIdOnCard (pokefirered/pokeemerald), typically 1 (FONT_NORMAL) */
  cardFontId: number;
  /** Extracted sTrainerCardTextColors ROM pointer (0 = use built-in [0, 2, 3] fallback) */
  cardColorPtr: number;
  printIdFnAddr: number;
  callerFnAddr: number;
  hookAddr: number;
  hookSize: number;
  hookMode: TrainerCardHookMode;
  resumeAddr: number;
  replayedFn1: number;
  replayedFn2: number;
  replayedFn3?: number;
  /** Exact 16-bit Thumb-1 epilogue opcodes replayed verbatim in epilogue8/epilogue10 mode */
  epiloguePrefixOpcodes?: number[];
  diagnosticNote: string;
  diagnosticLines: string[];
}

export interface TrainerCardSidHints {
  convertIntToDecimalStringAddr: number;
  getMonDataAddr: number;
  menuPrintTextAddr?: number;
  addTextPrinter3Addr?: number;
  saveBlock2Addr?: number;
}

export interface TrainerCardSidBuildResult {
  payloadBytes: Uint8Array;
  hookAddr: number;
  hookFileOffset: number;
  hookBytes: Uint8Array;
  entryGbaAddr: number;
}

function readU16(bytes: Uint8Array, off: number): number {
  if (off < 0 || off + 1 >= bytes.length) return 0;
  return bytes[off] | (bytes[off + 1] << 8);
}

function readU32(bytes: Uint8Array, off: number): number {
  if (off < 0 || off + 3 >= bytes.length) return 0;
  return (
    (bytes[off] |
      (bytes[off + 1] << 8) |
      (bytes[off + 2] << 16) |
      (bytes[off + 3] << 24)) >>>
    0
  );
}

function decodeBlTarget(bytes: Uint8Array, off: number): number | null {
  if (off < 0 || off + 3 >= bytes.length) return null;
  const hw1 = readU16(bytes, off);
  const hw2 = readU16(bytes, off + 2);
  if ((hw1 & 0xf800) !== 0xf000 || (hw2 & 0xf800) !== 0xf800) return null;
  let offset = ((hw1 & 0x07ff) << 12) | ((hw2 & 0x07ff) << 1);
  if (offset & 0x00400000) offset |= ~0x007fffff;
  const target = (0x08000000 + off + 4 + offset) >>> 0;
  if (target < 0x08000000 || target >= 0x08000000 + bytes.length) return null;
  return target;
}

function readLdrPcLiteral(bytes: Uint8Array, insOff: number): { reg: number; val: number } | null {
  const hw = readU16(bytes, insOff);
  if ((hw & 0xf800) !== 0x4800) return null;
  const reg = (hw >>> 8) & 7;
  const imm8 = hw & 0xff;
  const pcAligned = (insOff + 4) & ~3;
  const poolOff = pcAligned + imm8 * 4;
  if (poolOff < 0 || poolOff + 4 > bytes.length) return null;
  return { reg, val: readU32(bytes, poolOff) };
}

function fmtHex(addr: number): string {
  return `0x${(addr >>> 0).toString(16).toUpperCase().padStart(8, '0')}`;
}

/**
 * Checks whether any branch inside [fnStartOff, fnEndOff) jumps into [rangeStartOff, rangeEndOff).
 */
function hasInternalBranchInto(
  bytes: Uint8Array,
  fnStartOff: number,
  fnEndOff: number,
  rangeStartOff: number,
  rangeEndOff: number
): boolean {
  for (let cur = fnStartOff; cur < fnEndOff; cur += 2) {
    const hw = readU16(bytes, cur);
    if ((hw & 0xf800) === 0xf000 && cur + 2 < fnEndOff && (readU16(bytes, cur + 2) & 0xf800) === 0xf800) {
      cur += 2;
      continue;
    }
    let targetOff = -1;
    if ((hw & 0xf800) === 0xe000) {
      let imm11 = hw & 0x07ff;
      if (imm11 & 0x0400) imm11 -= 0x0800;
      targetOff = cur + 4 + imm11 * 2;
    } else if ((hw & 0xf000) === 0xd000 && (hw & 0x0f00) < 0x0e00) {
      let imm8 = hw & 0xff;
      if (imm8 & 0x80) imm8 -= 0x100;
      targetOff = cur + 4 + imm8 * 2;
    }
    if (targetOff >= rangeStartOff && targetOff < rangeEndOff) {
      return true;
    }
  }
  return false;
}

/**
 * Dynamically locates SaveBlock2 (EWRAM struct in pokeruby, IWRAM gSaveBlock2Ptr in FRLG/Emerald).
 */
function scanSaveBlock2(
  bytes: Uint8Array,
  engine: TrainerCardEngineKind,
  hintAddr?: number
): { addr: number; isPtr: boolean } {
  if (hintAddr && hintAddr >= 0x02000000 && hintAddr < 0x04000000) {
    return { addr: hintAddr >>> 0, isPtr: engine !== 'pokeruby' };
  }

  if (engine === 'pokeruby') {
    // 1) Primary: RtcCalcLocalTime loads &gSaveBlock2.localTimeOffset (= gSaveBlock2 + 0x98)
    const rtcEnd = Math.min(bytes.length - 0x28, 0x025000);
    for (let p = 0x002000; p < rtcEnd; p += 2) {
      if (readU16(bytes, p) !== 0xb510) continue;
      if ((readU16(bytes, p + 2) & 0xff00) !== 0x4c00) continue;
      if (readU16(bytes, p + 4) !== 0x1c20) continue;
      const bl1 = decodeBlTarget(bytes, p + 6);
      if (!bl1) continue;
      if ((readU16(bytes, p + 10) & 0xff00) !== 0x4900) continue;
      if ((readU16(bytes, p + 12) & 0xff00) !== 0x4a00) continue;
      if (readU16(bytes, p + 14) !== 0x1c20) continue;
      const bl2 = decodeBlTarget(bytes, p + 16);
      if (!bl2 || bl2 === bl1) continue;
      if (readU16(bytes, p + 20) !== 0xbc10) continue;
      const offLit = readLdrPcLiteral(bytes, p + 12);
      if (offLit && offLit.val >= 0x02020098 && offLit.val < 0x02040000) {
        return { addr: (offLit.val - 0x98) >>> 0, isPtr: false };
      }
    }

    // 2) Fallback: PlayTimeCounter_Update references gSaveBlock2 directly (+0x0E, +0x10, +0x11, +0x12 with cmp #59/#60)
    const ptEnd = Math.min(bytes.length - 0x60, 0x0a0000);
    for (let p = 0x040000; p < ptEnd; p += 2) {
      const lit = readLdrPcLiteral(bytes, p);
      if (!lit || lit.val < 0x02020000 || lit.val >= 0x0203f000) continue;
      let sawCmp60 = 0;
      let sawVBlanks = false;
      let sawSeconds = false;
      let sawHours = false;
      for (let k = 2; k < 0x78 && p + k < bytes.length; k += 2) {
        const hw = readU16(bytes, p + k);
        if ((hw & 0xf8ff) === 0x283b || (hw & 0xf8ff) === 0x283c) sawCmp60++;
        if ((hw & 0xf800) === 0x7800 && ((hw >>> 6) & 0x1f) === 0x12) sawVBlanks = true;
        if ((hw & 0xf800) === 0x7800 && ((hw >>> 6) & 0x1f) === 0x11) sawSeconds = true;
        if ((hw & 0xf800) === 0x8800 && ((hw >>> 6) & 0x1f) === 0x07) sawHours = true; // ldrh +0x0E
      }
      if (sawCmp60 >= 2 && sawVBlanks && sawSeconds && sawHours) {
        return { addr: lit.val >>> 0, isPtr: false };
      }
    }
    return { addr: 0, isPtr: false };
  }

  // pokefirered & pokeemerald: gSaveBlock2Ptr in IWRAM (0x03004000..0x03007800)
  if (engine === 'pokeemerald') {
    // 1) Primary: RtcCalcLocalTime loads gSaveBlock2Ptr directly (+0x98) — verified across BPES & BPEE
    const rtcEnd = Math.min(bytes.length - 0x30, 0x060000);
    for (let p = 0x018000; p < rtcEnd; p += 2) {
      if (readU16(bytes, p) !== 0xb510) continue;
      if ((readU16(bytes, p + 2) & 0xff00) !== 0x4c00) continue;
      if (readU16(bytes, p + 4) !== 0x1c20) continue;
      const bl1 = decodeBlTarget(bytes, p + 6);
      if (!bl1) continue;
      if ((readU16(bytes, p + 10) & 0xff00) !== 0x4900) continue;
      if ((readU16(bytes, p + 12) & 0xff00) !== 0x4800) continue;
      if (readU16(bytes, p + 14) !== 0x6802) continue;
      if (readU16(bytes, p + 16) !== 0x3298) continue;
      if (readU16(bytes, p + 18) !== 0x1c20) continue;
      const bl2 = decodeBlTarget(bytes, p + 20);
      if (!bl2 || bl2 === bl1) continue;
      if (readU16(bytes, p + 24) !== 0xbc10) continue;
      const sb2Lit = readLdrPcLiteral(bytes, p + 12);
      if (sb2Lit && sb2Lit.val >= 0x03004000 && sb2Lit.val < 0x03007f00) {
        return { addr: sb2Lit.val >>> 0, isPtr: true };
      }
    }
  }

  // Universal PlayTimeCounter_Update scanner for pokefirered & pokeemerald:
  // Loads gSaveBlock2Ptr, dereferences [rX, #0], increments +0x12 (vblanks), +0x11 (sec), +0x10 (min), +0x0E (hours),
  // compares #59 (0x3B, `<= 59`) or #60 (0x3C, `< 60`).
  const votes = new Map<number, number>();
  const scanEnd = Math.min(bytes.length - 0x80, 0x120000);
  for (let p = 0x004000; p < scanEnd; p += 2) {
    const lit = readLdrPcLiteral(bytes, p);
    if (!lit || lit.val < 0x03004000 || lit.val >= 0x03007c00 || (lit.val & 3) !== 0) continue;
    // Dereference [lit.reg, #0] within next 3 instructions
    let derefAt = -1;
    for (let d = 2; d <= 6; d += 2) {
      const hw = readU16(bytes, p + d);
      if ((hw & 0xfff8) === (0x6800 | (lit.reg << 3))) {
        derefAt = d;
        break;
      }
    }
    if (derefAt < 0) continue;

    let sawCmp60 = 0;
    let saw12 = false;
    let saw11 = false;
    let saw10 = false;
    let saw0E = false;
    for (let k = derefAt + 2; k < 0x90 && p + k < bytes.length; k += 2) {
      const hw = readU16(bytes, p + k);
      if ((hw & 0xf8ff) === 0x283b || (hw & 0xf8ff) === 0x283c) sawCmp60++;
      if ((hw & 0xf800) === 0x7800) {
        const imm5 = (hw >>> 6) & 0x1f;
        if (imm5 === 0x12) saw12 = true;
        else if (imm5 === 0x11) saw11 = true;
        else if (imm5 === 0x10) saw10 = true;
      }
      if ((hw & 0xf800) === 0x8800 && ((hw >>> 6) & 0x1f) === 0x07) {
        saw0E = true; // ldrh [r, #0x0E]
      }
    }
    if (sawCmp60 >= 2 && saw12 && saw11 && saw10 && saw0E) {
      votes.set(lit.val, (votes.get(lit.val) ?? 0) + 10);
    }
  }

  let bestAddr = 0;
  let bestScore = 0;
  for (const [k, v] of votes.entries()) {
    if (v > bestScore) {
      bestScore = v;
      bestAddr = k;
    }
  }
  if (bestAddr) return { addr: bestAddr >>> 0, isPtr: true };

  // Secondary fallback: scan for gSaveBlock2Ptr->playerTrainerId[0..1] (+0x0A, +0x0B) + gender (+0x08) / playTimeHours (+0x0E)
  for (let p = 0x020000; p < Math.min(bytes.length - 0x60, 0x160000); p += 2) {
    const lit = readLdrPcLiteral(bytes, p);
    if (!lit || lit.val < 0x03004000 || lit.val >= 0x03007c00 || (lit.val & 3) !== 0) continue;
    const nextHw = readU16(bytes, p + 2);
    if ((nextHw & 0xfff8) !== (0x6800 | (lit.reg << 3))) continue;
    let saw0A = false;
    let saw0B = false;
    let saw08 = false;
    let saw0E = false;
    for (let k = 4; k < 0x58 && p + k < bytes.length; k += 2) {
      const hw = readU16(bytes, p + k);
      if ((hw & 0xf800) === 0x7800) {
        const imm5 = (hw >>> 6) & 0x1f;
        if (imm5 === 0x08) saw08 = true;
        else if (imm5 === 0x0a) saw0A = true;
        else if (imm5 === 0x0b) saw0B = true;
      }
      if ((hw & 0xf800) === 0x8800 && ((hw >>> 6) & 0x1f) === 0x07) {
        saw0E = true;
      }
    }
    if (saw0A && saw0B && (saw08 || saw0E)) {
      votes.set(lit.val, (votes.get(lit.val) ?? 0) + 1);
    }
  }
  for (const [k, v] of votes.entries()) {
    if (v > bestScore) {
      bestScore = v;
      bestAddr = k;
    }
  }
  return { addr: bestAddr >>> 0, isPtr: true };
}

/**
 * Checks whether the 2..24 bytes before `blOff` (stopping at any prior BL or push)
 * load `mov r2, #mode` and `mov r3, #digits`.
 */
function matchConvIntArgs(bytes: Uint8Array, blOff: number, mode: number | null, digits: number): boolean {
  let sawMode = mode === null;
  let sawDigits = false;
  for (let b = 2; b <= 40 && blOff - b >= 0; b += 2) {
    const pos = blOff - b;
    const hw = readU16(bytes, pos);
    // Stop if we crossed into a previous function prologue or previous BL
    if ((hw & 0xff00) === 0xb500) break;
    if (b >= 4 && decodeBlTarget(bytes, pos) !== null) break;
    if (mode !== null && hw === (0x2200 | (mode & 0xff))) sawMode = true;
    if (hw === (0x2300 | (digits & 0xff))) sawDigits = true;
    if (sawMode && sawDigits) return true;
  }
  return sawMode && sawDigits;
}

/**
 * Attempts to match a clean, position-independent epilogue immediately after a BL inside PrintIdOnCard.
 * Matches: [add sp, #imm] [pop {lo}] [mov hi, lo]* (pop {rX}; bx rX  OR  pop {regs, pc})
 */
function findPrintIdEpilogueHook(
  bytes: Uint8Array,
  fnOff: number,
  fnEnd: number,
  afterPrinterOff: number
): {
  hookAddr: number;
  hookSize: number;
  hookMode: 'epilogue8' | 'epilogue10';
  epiloguePrefixOpcodes: number[];
} | null {
  const prefix: number[] = [];
  let cur = afterPrinterOff;
  let endOff = -1;

  while (cur < fnEnd && prefix.length < 10) {
    const hw = readU16(bytes, cur);

    // Return form A: pop {rX}; bx rX  (rX in r0..r3)
    if (
      (hw === 0xbc01 || hw === 0xbc02 || hw === 0xbc04 || hw === 0xbc08) &&
      cur + 2 < fnEnd
    ) {
      const regIdx = hw === 0xbc01 ? 0 : hw === 0xbc02 ? 1 : hw === 0xbc04 ? 2 : 3;
      if (readU16(bytes, cur + 2) === (0x4700 | (regIdx << 3))) {
        endOff = cur + 4;
        break;
      }
    }

    // Return form B: pop {regs, pc} (0xBDxx)
    if ((hw & 0xff00) === 0xbd00) {
      const regMask = hw & 0xff;
      if (regMask !== 0) {
        prefix.push(0xbc00 | regMask); // pop {regs} before calling DrawSecretIdOnCard
      }
      endOff = cur + 2;
      break;
    }

    // Allowed position-independent epilogue instructions:
    //  - add sp, #imm  (0xB000..0xB07F)
    //  - pop {r0..r7}  (0xBC01..0xBCFF)
    //  - mov r8..r11, r0..r7 (0x4680..0x46BF: D=1, H2=0, Rd=0..3 => r8..r11)
    if (
      (hw & 0xff80) === 0xb000 ||
      ((hw & 0xff00) === 0xbc00 && (hw & 0x00ff) !== 0) ||
      ((hw & 0xffc0) === 0x4680 && (hw & 7) <= 3)
    ) {
      prefix.push(hw);
      cur += 2;
      continue;
    }

    // Anything else (e.g. branch, PC-relative load, etc.): abort
    return null;
  }

  if (endOff < 0) return null;
  const totalBytes = endOff - afterPrinterOff;
  // Scan only executable code [fnOff, endOff) so literal pool words after endOff are never misinterpreted as branches
  if (hasInternalBranchInto(bytes, fnOff, endOff, afterPrinterOff + 2, endOff)) {
    return null;
  }

  // If the function returns on a 2-byte-aligned address before a 4-byte-aligned literal pool (e.g. BPRE 0x08089FCA,
  // BPGE 0x08089F9E), agbcc emits a dead 2-byte alignment pad (0x0000 or 0x46C0) that can never be an ldr [pc] target.
  let usableBytes = totalBytes;
  if ((endOff & 2) !== 0 && endOff + 2 <= fnEnd) {
    const padHw = readU16(bytes, endOff);
    if (padHw === 0x0000 || padHw === 0x46c0) {
      usableBytes += 2;
    }
  }

  if ((afterPrinterOff & 2) === 0 && usableBytes >= 8) {
    return {
      hookAddr: (0x08000000 + afterPrinterOff) >>> 0,
      hookSize: 8,
      hookMode: 'epilogue8',
      epiloguePrefixOpcodes: prefix,
    };
  }
  if (usableBytes >= 10) {
    return {
      hookAddr: (0x08000000 + afterPrinterOff) >>> 0,
      hookSize: 10,
      hookMode: 'epilogue10',
      epiloguePrefixOpcodes: prefix,
    };
  }
  return null;
}

/**
 * In pokeruby (AXPE/AXVE/AXPS/AXVS), SummaryScreen_PrintSkills calls 2-arg ConvertIntToDecimalString
 * (e.g. 0x08006DDC EN / 0x08006F3C ES), whereas TrainerCard_PrintIdNumber and our SID payload use
 * 4-arg ConvertIntToDecimalStringN (e.g. 0x08006BC4 EN / 0x08006D24 ES, ~0x218 bytes earlier).
 * If hintConvAddr itself already has 4-arg (mode=2, digits=5) callers, keeps it untouched; otherwise
 * dynamically resolves 4-arg ConvertIntToDecimalStringN by call-site voting in [hint - 0x600, hint + 0x200].
 */
function resolvePokerubyConvertIntN(bytes: Uint8Array, hintConvAddr: number): number {
  const scanStart = 0x030000;
  const scanEnd = Math.min(bytes.length - 4, 0x220000);

  // 1. Check if hintConvAddr is already 4-arg ConvertIntToDecimalStringN
  for (let off = scanStart; off < scanEnd; off += 2) {
    const bl = decodeBlTarget(bytes, off);
    if (bl === null) continue;
    if (bl === hintConvAddr && matchConvIntArgs(bytes, off, 2, 5)) {
      return hintConvAddr;
    }
    off += 2;
  }

  // 2. Vote for nearby 4-arg ConvertIntToDecimalStringN in string_util.o
  const minTarget = Math.max(0x08005000, (hintConvAddr - 0x600) >>> 0);
  const maxTarget = (hintConvAddr + 0x200) >>> 0;
  const voteEnd = Math.min(bytes.length - 4, 0x180000);
  const votes = new Map<number, number>();

  for (let off = scanStart; off < voteEnd; off += 2) {
    const bl = decodeBlTarget(bytes, off);
    if (bl === null) continue;
    if (bl !== hintConvAddr && bl >= minTarget && bl <= maxTarget) {
      if (matchConvIntArgs(bytes, off, 2, 5)) {
        votes.set(bl, (votes.get(bl) ?? 0) + 5);
      } else if (
        matchConvIntArgs(bytes, off, 2, 2) ||
        matchConvIntArgs(bytes, off, 1, 3) ||
        matchConvIntArgs(bytes, off, 0, 3) ||
        matchConvIntArgs(bytes, off, 1, 6) ||
        matchConvIntArgs(bytes, off, 1, 7)
      ) {
        votes.set(bl, (votes.get(bl) ?? 0) + 1);
      }
    }
    off += 2;
  }

  let bestAddr = hintConvAddr;
  let bestVotes = 2; // require at least 3 weighted votes
  for (const [addr, count] of votes.entries()) {
    if (count > bestVotes) {
      bestVotes = count;
      bestAddr = addr;
    }
  }
  return bestAddr >>> 0;
}

/**
 * Dynamically scans any clean Gen 3 ROM for Trainer Card SID symbols & safe hook site.
 */
export function scanTrainerCardSidSymbols(
  bytes: Uint8Array,
  engine: TrainerCardEngineKind,
  hints: TrainerCardSidHints
): TrainerCardSidSymbols {
  const hintConvAddr = hints.convertIntToDecimalStringAddr >>> 0;
  const getMonAddr = hints.getMonDataAddr >>> 0;
  const diagLines: string[] = [`=== TRAINER CARD SID ENGINE (${engine}) ===`];

  const convAddr =
    engine === 'pokeruby' && hintConvAddr
      ? resolvePokerubyConvertIntN(bytes, hintConvAddr)
      : hintConvAddr;
  if (engine === 'pokeruby' && hintConvAddr && convAddr !== hintConvAddr) {
    diagLines.push(
      `Resolved 4-arg ConvertIntToDecimalStringN=${fmtHex(convAddr)} (from 2-arg hint ${fmtHex(hintConvAddr)})`
    );
  }

  const makeEmpty = (note: string): TrainerCardSidSymbols => {
    diagLines.push(`TrainerCardSid: NOT READY (${note})`);
    return {
      ready: false,
      engine,
      saveBlock2Addr: 0,
      isSaveBlock2Pointer: engine !== 'pokeruby',
      convertIntToDecimalStringAddr: convAddr,
      textPrinterAddr: 0,
      cardWindowId: 1,
      cardFontId: 1,
      cardColorPtr: 0,
      printIdFnAddr: 0,
      callerFnAddr: 0,
      hookAddr: 0,
      hookSize: 0,
      hookMode: 'prologue10',
      resumeAddr: 0,
      replayedFn1: 0,
      replayedFn2: 0,
      diagnosticNote: note,
      diagnosticLines: diagLines,
    };
  };

  if (!convAddr) {
    return makeEmpty('ConvertIntToDecimalStringN no disponible');
  }

  const sb2 = scanSaveBlock2(bytes, engine, hints.saveBlock2Addr);
  if (!sb2.addr) {
    return makeEmpty('SaveBlock2 / gSaveBlock2Ptr no localizado');
  }

  // 1. Locate PrintIdOnCard / TrainerCard_PrintIdNumber via ConvertIntToDecimalStringN(buf, id, 2, 5)
  const scanStart = 0x030000;
  const scanEnd = Math.min(bytes.length - 0x40, 0x220000);
  const candidates: Array<{
    blOff: number;
    fnOff: number;
    fnEnd: number;
    score: number;
    details: string;
  }> = [];
  const nearMisses: string[] = [];

  for (let off = scanStart; off < scanEnd; off += 2) {
    const bl = decodeBlTarget(bytes, off);
    if (bl !== convAddr) continue;

    const exactMode2 = matchConvIntArgs(bytes, off, 2, 5);
    const anyMode5 = exactMode2 || matchConvIntArgs(bytes, off, null, 5);
    if (!anyMode5) continue;

    // Walk back to enclosing push {..., lr} (up to 0x100 bytes)
    let fnOff = -1;
    for (let b = 2; b <= 0x100 && off - b >= 0; b += 2) {
      const hw = readU16(bytes, off - b);
      if ((hw & 0xff00) === 0xb500) {
        fnOff = off - b;
        break;
      }
    }
    if (fnOff < 0) {
      off += 2;
      continue;
    }

    // Determine end of candidate PrintIdOnCard function (up to +0x160 bytes after BL)
    let fnEnd = Math.min(bytes.length - 4, off + 0x160);
    for (let cur = off + 4; cur < fnEnd; cur += 2) {
      const hw = readU16(bytes, cur);
      if ((hw & 0xff00) === 0xb500) {
        fnEnd = cur;
        break;
      }
    }

    // Reject ONLY if GetMonData is called INSIDE this same function (Summary Screen OT ID calls GetMonData; PrintIdOnCard never does)
    let fnCallsGetMonData = false;
    let fnCallsMenuPrintText = false;
    let fnConvCalls = 0;
    for (let cur = fnOff; cur < fnEnd - 2; cur += 2) {
      const fbl = decodeBlTarget(bytes, cur);
      if (fbl !== null) {
        if (getMonAddr && fbl === getMonAddr) {
          fnCallsGetMonData = true;
          break;
        }
        if (fbl === convAddr) {
          fnConvCalls++;
        }
        if (engine === 'pokeruby' && hints.menuPrintTextAddr && fbl === hints.menuPrintTextAddr) {
          fnCallsMenuPrintText = true;
        }
        cur += 2;
      }
    }
    if (fnCallsGetMonData) {
      if (nearMisses.length < 12) {
        nearMisses.push(`  skip(GetMonData) fn=${fmtHex(0x08000000 + fnOff)} bl=${fmtHex(0x08000000 + off)} mode2=${exactMode2}`);
      }
      off += 2;
      continue;
    }

    if (!exactMode2 && !(engine === 'pokeruby' && fnCallsMenuPrintText)) {
      if (nearMisses.length < 12) {
        nearMisses.push(`  skip(mode!=2) fn=${fmtHex(0x08000000 + fnOff)} bl=${fmtHex(0x08000000 + off)} menuPrint=${fnCallsMenuPrintText}`);
      }
      off += 2;
      continue;
    }

    // Score surrounding trainer_card.o neighborhood for sibling Money/Pokédex/PlayTime conversions
    const winStart = Math.max(0, off - 0x1200);
    const winEnd = Math.min(bytes.length - 4, off + 0x1400);
    let hasDigits3 = false;
    let hasMin2 = false;
    let hasMoney67 = false;
    let hasOtherConv = 0;

    for (let k = winStart; k < winEnd; k += 2) {
      const nbl = decodeBlTarget(bytes, k);
      if (nbl === null) continue;
      if (nbl === convAddr && k !== off) {
        hasOtherConv++;
        if (matchConvIntArgs(bytes, k, null, 3)) hasDigits3 = true;
        if (matchConvIntArgs(bytes, k, 2, 2)) hasMin2 = true;
        if (matchConvIntArgs(bytes, k, null, 6) || matchConvIntArgs(bytes, k, null, 7)) hasMoney67 = true;
      }
      k += 2;
    }

    let score = 0;
    if (exactMode2) score += 2;
    if (fnCallsMenuPrintText) score += 3;
    if (hasDigits3) score += 3;
    if (hasMin2) score += 3;
    if (hasMoney67) score += 2;
    if (hasOtherConv >= 2) score += 2;
    if (fnConvCalls === 1 && fnEnd - fnOff <= 0x90) score += 2;
    if (engine === 'pokeruby' && off >= 0x078000 && off <= 0x0f0000) {
      score += 4;
    } else if (
      (engine === 'pokefirered' && off >= 0x070000 && off <= 0x120000) ||
      (engine === 'pokeemerald' && off >= 0x0a0000 && off <= 0x150000)
    ) {
      score += 2;
    }

    if (score >= 4) {
      candidates.push({
        blOff: off,
        fnOff,
        fnEnd,
        score,
        details: `score=${score} m2_id=${exactMode2} menu=${fnCallsMenuPrintText} d3=${hasDigits3} m2=${hasMin2} money=${hasMoney67} conv=${hasOtherConv}`,
      });
    } else if (nearMisses.length < 12) {
      nearMisses.push(`  lowScore(${score}) fn=${fmtHex(0x08000000 + fnOff)} bl=${fmtHex(0x08000000 + off)} m2_id=${exactMode2} menu=${fnCallsMenuPrintText} conv=${hasOtherConv}`);
    }
    off += 2;
  }

  candidates.sort((a, b) => b.score - a.score);
  if (candidates.length === 0) {
    if (nearMisses.length > 0) {
      diagLines.push('ConvInt(digits=5) near misses:', ...nearMisses);
    } else {
      diagLines.push(`No ConvInt(${fmtHex(convAddr)}) calls with digits=5 found in 0x030000..0x220000.`);
    }
    return makeEmpty('PrintIdOnCard no localizado en trainer_card.o');
  }

  // Try each candidate in descending score order until one resolves BOTH textPrinter & a verified hook site
  for (const cand of candidates.slice(0, 6)) {
    const printIdFnAddr = (0x08000000 + cand.fnOff) >>> 0;

    // 2. Extract native text printer, windowId, fontId, colorPtr, and printer call site from PrintIdOnCard
    let textPrinterAddr =
      engine === 'pokeruby'
        ? (hints.menuPrintTextAddr ?? 0) >>> 0
        : (hints.addTextPrinter3Addr ?? 0) >>> 0;
    let cardWindowId = 1;
    let cardFontId = 1;
    let cardColorPtr = 0;
    let printerCallOff = -1;

    if (engine !== 'pokeruby') {
      for (let cur = cand.blOff + 4; cur < cand.fnEnd - 2; cur += 2) {
        const bl = decodeBlTarget(bytes, cur);
        if (bl === null) continue;

        let matchedPrinter = Boolean(hints.addTextPrinter3Addr && bl === hints.addTextPrinter3Addr);
        if (!matchedPrinter) {
          // Check if stack args [sp+0], [sp+4], [sp+8] (AddTextPrinterParameterized3) were written before this BL
          // and NOT [sp+12]/[sp+16] (which would be AddTextPrinterParameterized4)
          let s0 = false;
          let s4 = false;
          let s8 = false;
          let s12 = false;
          for (let b = 2; b <= 48 && cur - b >= cand.blOff; b += 2) {
            const hw = readU16(bytes, cur - b);
            if (b >= 4 && decodeBlTarget(bytes, cur - b) !== null) break;
            if ((hw & 0xf8ff) === 0x9000) s0 = true;
            if ((hw & 0xf8ff) === 0x9001) s4 = true;
            if ((hw & 0xf8ff) === 0x9002) s8 = true;
            if ((hw & 0xf8ff) === 0x9003 || (hw & 0xf8ff) === 0x9004) s12 = true;
          }
          if (s0 && s4 && s8 && !s12) {
            matchedPrinter = true;
            textPrinterAddr = bl;
          }
        }

        if (matchedPrinter) {
          textPrinterAddr = bl;
          printerCallOff = cur;

          // Extract cardWindowId (r0), cardFontId (r1), and cardColorPtr ([sp+0]) stopping at any prior BL
          let foundR0 = -1;
          let foundR1 = -1;
          let r1CopiedFromR0 = false;
          let r0CopiedFromR1 = false;
          let colorReg = -1;

          for (let b = 2; b <= 44 && cur - b >= cand.fnOff; b += 2) {
            const pos = cur - b;
            const hw = readU16(bytes, pos);
            if (b >= 4 && decodeBlTarget(bytes, pos) !== null) break;

            if (foundR0 < 0) {
              if ((hw & 0xff00) === 0x2000 && (hw & 0xff) <= 7) {
                foundR0 = hw & 0xff;
              } else if (hw === 0x1c08) {
                // mov r0, r1
                r0CopiedFromR1 = true;
              }
            }
            if (foundR1 < 0) {
              if ((hw & 0xff00) === 0x2100 && (hw & 0xff) <= 7) {
                foundR1 = hw & 0xff;
              } else if (hw === 0x1c01) {
                // mov r1, r0
                r1CopiedFromR0 = true;
              }
            }
            if (colorReg < 0 && (hw & 0xf8ff) === 0x9000) {
              colorReg = (hw >>> 8) & 7;
              for (let k = b + 2; k <= b + 28 && cur - k >= cand.fnOff; k += 2) {
                const lit = readLdrPcLiteral(bytes, cur - k);
                if (lit && lit.reg === colorReg && lit.val >= 0x08080000 && lit.val < 0x08f80000) {
                  cardColorPtr = lit.val >>> 0;
                  break;
                }
              }
            }
          }

          if (foundR0 >= 0) cardWindowId = foundR0;
          else if (r0CopiedFromR1 && foundR1 >= 0) cardWindowId = foundR1;

          if (foundR1 >= 0) cardFontId = foundR1;
          else if (r1CopiedFromR0 && foundR0 >= 0) cardFontId = foundR0;

          break;
        }
        cur += 2;
      }
    } else {
      // pokeruby: keep hints.menuPrintTextAddr if known, and always record the LAST BL before epilogue
      let lastBlOff = -1;
      for (let cur = cand.blOff + 4; cur < cand.fnEnd - 2; cur += 2) {
        const bl = decodeBlTarget(bytes, cur);
        if (bl === null) continue;
        lastBlOff = cur;
        if (hints.menuPrintTextAddr && bl === hints.menuPrintTextAddr) {
          textPrinterAddr = bl;
        } else if (!textPrinterAddr && bl >= 0x08068000 && bl <= 0x08080000) {
          textPrinterAddr = bl;
        }
        cur += 2;
      }
      if (lastBlOff >= 0) {
        printerCallOff = lastBlOff;
      }
    }

    if (!textPrinterAddr) {
      diagLines.push(
        `Candidate ${fmtHex(printIdFnAddr)} (${cand.details}): TextPrinter not resolved`
      );
      continue;
    }

    // 3. Locate caller (PrintAllOnCardFront / TrainerCard_PrintTextOnCardFront) calling `bl printIdFnAddr`
    let callerFnAddr = 0;
    let hookAddr = 0;
    let hookSize = 0;
    let hookMode: TrainerCardHookMode = 'midBl2';
    let resumeAddr = 0;
    let replayedFn1 = 0;
    let replayedFn2 = 0;
    let replayedFn3 = 0;
    let epiloguePrefixOpcodes: number[] | undefined;

    const callerSearchStart = Math.max(0, cand.fnOff - 0x2000);
    const callerSearchEnd = Math.min(bytes.length - 4, cand.fnOff + 0x2000);

    for (let off = callerSearchStart; off < callerSearchEnd; off += 2) {
      const bl = decodeBlTarget(bytes, off);
      if (bl !== printIdFnAddr) continue;

      // Walk backward up to 0x80 bytes to find caller's push {..., lr}
      let cPro = -1;
      for (let b = 2; b <= 0x80 && off - b >= 0; b += 2) {
        const hw = readU16(bytes, off - b);
        if ((hw & 0xff00) === 0xb500) {
          cPro = off - b;
          break;
        }
      }
      if (cPro < 0) continue;

      // Determine end of caller function
      let cEnd = Math.min(bytes.length - 4, cPro + 0xc0);
      for (let cur = cPro + 2; cur < cEnd; cur += 2) {
        const hw = readU16(bytes, cur);
        if ((hw & 0xff00) === 0xb500) {
          cEnd = cur;
          break;
        }
      }

      // Helper: verify b1Off does not have live r0-r3 arguments loaded right before it
      // (true for `bl PrintIdOnCard` itself, right after `push {lr}`, or immediately following another BL)
      const isZeroArgCallSite = (pos: number): boolean =>
        pos === off || pos === cPro + 2 || decodeBlTarget(bytes, pos - 4) !== null;

      // Strategy 1 (preferred for real Emerald/FRLG/Ruby): Clean 8-byte 4-byte-aligned 2-BL run containing `bl PrintIdOnCard`
      // Guaranteed AFTER FillWindowPixelBuffer and BEFORE CopyWindowToVram!
      const pairCandidates: Array<[number, number]> = [
        [off, off + 4],
        [off - 4, off],
      ];
      for (const [b1Off, b2Off] of pairCandidates) {
        if (b1Off <= cPro || b2Off + 4 > cEnd) continue;
        if ((b1Off & 2) !== 0) continue; // Needs 4-byte alignment for exact 8-byte trampoline
        if (!isZeroArgCallSite(b1Off)) continue;
        const f1 = decodeBlTarget(bytes, b1Off);
        const f2 = decodeBlTarget(bytes, b2Off);
        if (
          f1 !== null &&
          f2 !== null &&
          !hasInternalBranchInto(bytes, cPro, cEnd, b1Off + 2, b1Off + 8)
        ) {
          callerFnAddr = (0x08000000 + cPro) >>> 0;
          hookAddr = (0x08000000 + b1Off) >>> 0;
          hookSize = 8;
          hookMode = 'midBl2';
          resumeAddr = (hookAddr + 8) >>> 0;
          replayedFn1 = f1;
          replayedFn2 = f2;
          break;
        }
      }
      if (hookAddr) break;

      // Strategy 2 (works for ANY alignment — 2-byte OR 4-byte!): 12-byte 3-BL run containing `bl PrintIdOnCard`
      const tripleCandidates: Array<[number, number, number]> = [
        [off, off + 4, off + 8],
        [off - 4, off, off + 4],
        [off - 8, off - 4, off],
      ];
      for (const [b1Off, b2Off, b3Off] of tripleCandidates) {
        if (b1Off <= cPro || b3Off + 4 > cEnd) continue;
        if (!isZeroArgCallSite(b1Off)) continue;
        const f1 = decodeBlTarget(bytes, b1Off);
        const f2 = decodeBlTarget(bytes, b2Off);
        const f3 = decodeBlTarget(bytes, b3Off);
        if (
          f1 !== null &&
          f2 !== null &&
          f3 !== null &&
          !hasInternalBranchInto(bytes, cPro, cEnd, b1Off + 2, b1Off + 12)
        ) {
          callerFnAddr = (0x08000000 + cPro) >>> 0;
          hookAddr = (0x08000000 + b1Off) >>> 0;
          hookSize = 12;
          hookMode = 'midBl3';
          resumeAddr = (hookAddr + 12) >>> 0;
          replayedFn1 = f1;
          replayedFn2 = f2;
          replayedFn3 = f3;
          break;
        }
      }
      if (hookAddr) break;

      // Strategy 3: Clean 12-byte tail `bl fn1; bl fn2; pop {r0}; bx r0` or 10-byte `bl fn1; bl fn2; pop {pc}`
      for (let cur = cPro + 2; cur <= cEnd - 10; cur += 2) {
        const fn1 = decodeBlTarget(bytes, cur);
        const fn2 = decodeBlTarget(bytes, cur + 4);
        if (fn1 === null || fn2 === null) continue;
        if (readU16(bytes, cur + 8) === 0xbc01 && readU16(bytes, cur + 10) === 0x4700) {
          if (!hasInternalBranchInto(bytes, cPro, cEnd, cur + 2, cur + 12)) {
            callerFnAddr = (0x08000000 + cPro) >>> 0;
            hookAddr = (0x08000000 + cur) >>> 0;
            hookSize = 12;
            hookMode = 'tail12';
            resumeAddr = 0;
            replayedFn1 = fn1;
            replayedFn2 = fn2;
            break;
          }
        } else if (readU16(bytes, cur + 8) === 0xbd00) {
          if (!hasInternalBranchInto(bytes, cPro, cEnd, cur + 2, cur + 10)) {
            callerFnAddr = (0x08000000 + cPro) >>> 0;
            hookAddr = (0x08000000 + cur) >>> 0;
            hookSize = 10;
            hookMode = 'tail10';
            resumeAddr = 0;
            replayedFn1 = fn1;
            replayedFn2 = fn2;
            break;
          }
        }
      }
      if (hookAddr) break;

      // Strategy 4: Clean 10-byte prologue `push {lr} (0xB500); bl fn1; bl fn2`
      if (readU16(bytes, cPro) === 0xb500) {
        const fn1 = decodeBlTarget(bytes, cPro + 2);
        const fn2 = decodeBlTarget(bytes, cPro + 6);
        if (
          fn1 !== null &&
          fn2 !== null &&
          !hasInternalBranchInto(bytes, cPro, cEnd, cPro + 2, cPro + 10)
        ) {
          callerFnAddr = (0x08000000 + cPro) >>> 0;
          hookAddr = callerFnAddr;
          hookSize = 10;
          hookMode = 'prologue10';
          resumeAddr = (callerFnAddr + 10) >>> 0;
          replayedFn1 = fn1;
          replayedFn2 = fn2;
          break;
        }
      }
    }

    // Strategy 5 (universal fallback): Hook PrintIdOnCard's own post-printer epilogue!
    // Works even if PrintIdOnCard is called from a switch/jump table with zero adjacent BLs.
    if (!hookAddr && printerCallOff >= 0) {
      const epi = findPrintIdEpilogueHook(bytes, cand.fnOff, cand.fnEnd, printerCallOff + 4);
      if (epi) {
        callerFnAddr = printIdFnAddr;
        hookAddr = epi.hookAddr;
        hookSize = epi.hookSize;
        hookMode = epi.hookMode;
        resumeAddr = 0;
        replayedFn1 = 0;
        replayedFn2 = 0;
        epiloguePrefixOpcodes = epi.epiloguePrefixOpcodes;
      }
    }

    if (hookAddr) {
      const note = `Hook=${fmtHex(hookAddr)}(${hookMode}) PrintId=${fmtHex(printIdFnAddr)} SaveBlock2=${fmtHex(sb2.addr)}${sb2.isPtr ? '*' : ''} Printer=${fmtHex(textPrinterAddr)} Win=${cardWindowId} Font=${cardFontId}`;
      diagLines.push(`TrainerCardSid: READY (${note})`);

      return {
        ready: true,
        engine,
        saveBlock2Addr: sb2.addr,
        isSaveBlock2Pointer: sb2.isPtr,
        convertIntToDecimalStringAddr: convAddr,
        textPrinterAddr,
        cardWindowId,
        cardFontId,
        cardColorPtr,
        printIdFnAddr,
        callerFnAddr,
        hookAddr,
        hookSize,
        hookMode,
        resumeAddr,
        replayedFn1,
        replayedFn2,
        replayedFn3: replayedFn3 || undefined,
        epiloguePrefixOpcodes,
        diagnosticNote: note,
        diagnosticLines: diagLines,
      };
    }

    diagLines.push(
      `Candidate ${fmtHex(printIdFnAddr)} (${cand.details}) SaveBlock2=${fmtHex(sb2.addr)} Printer=${fmtHex(textPrinterAddr)}: no clean hook site`
    );
  }

  // Dump top candidate & its direct caller disassembly for diagnostics
  const top = candidates[0];
  const topAddr = (0x08000000 + top.fnOff) >>> 0;
  diagLines.push('', `--- Top PrintIdOnCard candidate (${fmtHex(topAddr)}, ${top.details}) ---`);
  for (const ins of disassembleThumb(bytes, top.fnOff, 48)) {
    diagLines.push(`  ${fmtHex(ins.address)}  ${ins.rawHex.padEnd(9)}  ${ins.mnemonic} ${ins.operands}`);
  }
  const cStart = Math.max(0, top.fnOff - 0x2000);
  const cEnd = Math.min(bytes.length - 4, top.fnOff + 0x2000);
  let callersDumped = 0;
  for (let off = cStart; off < cEnd && callersDumped < 2; off += 2) {
    if (decodeBlTarget(bytes, off) === topAddr) {
      let cPro = off;
      for (let b = 2; b <= 0x80 && off - b >= 0; b += 2) {
        if ((readU16(bytes, off - b) & 0xff00) === 0xb500) {
          cPro = off - b;
          break;
        }
      }
      diagLines.push('', `--- Caller of ${fmtHex(topAddr)} at BL=${fmtHex(0x08000000 + off)} (fn=${fmtHex(0x08000000 + cPro)}) ---`);
      for (const ins of disassembleThumb(bytes, cPro, 48)) {
        diagLines.push(`  ${fmtHex(ins.address)}  ${ins.rawHex.padEnd(9)}  ${ins.mnemonic} ${ins.operands}`);
      }
      callersDumped++;
    }
  }
  return makeEmpty(`Hook de Ficha de Entrenador no verificado (top=${fmtHex(topAddr)})`);
}

class MiniSidAssembler {
  private buf: number[] = [];
  private labels = new Map<string, number>();
  private branchFixups: Array<{ off: number; label: string; kind: 'b' | 'bcc' | 'bl'; cond?: number }> = [];
  private ldrFixups: Array<{ insOff: number; reg: number; val?: number; label?: string }> = [];

  constructor(private readonly baseAddr: number) {}

  get pc(): number {
    return (this.baseAddr + this.buf.length) >>> 0;
  }

  label(name: string): this {
    this.labels.set(name, this.buf.length);
    return this;
  }

  emit8(v: number): this {
    this.buf.push(v & 0xff);
    return this;
  }

  emitBytes(arr: number[]): this {
    for (const b of arr) this.buf.push(b & 0xff);
    return this;
  }

  emit16(v: number): this {
    this.buf.push(v & 0xff, (v >>> 8) & 0xff);
    return this;
  }

  emit32(v: number): this {
    this.buf.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
    return this;
  }

  align4Data(): this {
    while ((this.buf.length & 3) !== 0) this.buf.push(0);
    return this;
  }

  ldrLit(reg: number, val: number): this {
    this.ldrFixups.push({ insOff: this.buf.length, reg, val: val >>> 0 });
    this.emit16(0x4800 | ((reg & 7) << 8));
    return this;
  }

  ldrLabel(reg: number, label: string): this {
    this.ldrFixups.push({ insOff: this.buf.length, reg, label });
    this.emit16(0x4800 | ((reg & 7) << 8));
    return this;
  }

  b(label: string): this {
    this.branchFixups.push({ off: this.buf.length, label, kind: 'b' });
    this.emit16(0xe000);
    return this;
  }

  bl(label: string): this {
    this.branchFixups.push({ off: this.buf.length, label, kind: 'bl' });
    this.emit16(0xf000);
    this.emit16(0xf800);
    return this;
  }

  flushPool(): this {
    if (this.ldrFixups.length === 0) return this;
    while ((this.buf.length & 3) !== 0) this.emit16(0x46c0);
    const pending = this.ldrFixups.splice(0, this.ldrFixups.length);
    for (const f of pending) {
      const poolOff = this.buf.length;
      if (f.label !== undefined) {
        const targetOff = this.labels.get(f.label);
        if (targetOff === undefined) {
          throw new Error(`Etiqueta de datos no definida en TrainerCardSid: ${f.label}`);
        }
        this.emit32((this.baseAddr + targetOff) >>> 0);
      } else {
        this.emit32((f.val ?? 0) >>> 0);
      }
      const pcAligned = (f.insOff + 4) & ~3;
      const disp = poolOff - pcAligned;
      if (disp < 0 || disp > 1020 || (disp & 3) !== 0) {
        throw new Error(`TrainerCardSid literal pool fuera de rango (${disp})`);
      }
      const ins = 0x4800 | ((f.reg & 7) << 8) | (disp >>> 2);
      this.buf[f.insOff] = ins & 0xff;
      this.buf[f.insOff + 1] = (ins >>> 8) & 0xff;
    }
    return this;
  }

  finalize(): Uint8Array {
    this.flushPool();
    for (const bf of this.branchFixups) {
      const targetOff = this.labels.get(bf.label);
      if (targetOff === undefined) {
        throw new Error(`Etiqueta de salto no definida en TrainerCardSid: ${bf.label}`);
      }
      const delta = targetOff - (bf.off + 4);
      if (bf.kind === 'b') {
        const ins = 0xe000 | ((delta >>> 1) & 0x07ff);
        this.buf[bf.off] = ins & 0xff;
        this.buf[bf.off + 1] = (ins >>> 8) & 0xff;
      } else if (bf.kind === 'bcc') {
        const ins = 0xd000 | (((bf.cond ?? 0) & 0xf) << 8) | ((delta >>> 1) & 0xff);
        this.buf[bf.off] = ins & 0xff;
        this.buf[bf.off + 1] = (ins >>> 8) & 0xff;
      } else {
        const hi = 0xf000 | ((delta >> 12) & 0x07ff);
        const lo = 0xf800 | ((delta >> 1) & 0x07ff);
        this.buf[bf.off] = hi & 0xff;
        this.buf[bf.off + 1] = (hi >>> 8) & 0xff;
        this.buf[bf.off + 2] = lo & 0xff;
        this.buf[bf.off + 3] = (lo >>> 8) & 0xff;
      }
    }
    this.align4Data();
    return new Uint8Array(this.buf);
  }
}

/**
 * Builds the Thumb-1 Trainer Card Secret ID payload & exact 8/10/12-byte hook trampoline.
 *
 * Visual placement (matching native Trainer Card layout directly beneath N.º ID./ / IDNo.):
 *  - Emerald (`pokeemerald`):     `ID SECRETO/ XXXXX` (ES) / `SECRET ID/ XXXXX` (EN) in native FONT_NORMAL at (x=109/115, y=25)
 *  - FireRed/LG (`pokefirered`):  `ID SECRETO/ XXXXX` (ES) / `SECRET ID/ XXXXX` (EN) in native FONT_NORMAL at (x=109/115, y=24)
 *  - Ruby/Sapphire (`pokeruby`):  `ID SECRETO/ XXXXX` (ES) / `SECRET ID/ XXXXX` (EN) in native card font via Menu_PrintText at tile (15/16, 4)
 */
export function buildTrainerCardSidModule(
  sym: TrainerCardSidSymbols,
  payloadGbaAddr: number,
  isSpanish = true
): TrainerCardSidBuildResult {
  if (!sym.ready) {
    throw new Error('Los símbolos de la Ficha de Entrenador (SID) no se verificaron en esta ROM.');
  }
  if ((payloadGbaAddr & 3) !== 0) {
    throw new Error('payloadGbaAddr del módulo SID debe estar alineado a 4 bytes.');
  }

  // Exact Gen 3 character bytes:
  // ES: "ID SECRETO/ \xFF" (12 chars + 5 digits = 94px in FONT_NORMAL)
  // EN: "SECRET ID/ \xFF"  (11 chars + 5 digits = 88px in FONT_NORMAL)
  const prefixBytes = isSpanish
    ? [0xc3, 0xbe, 0x00, 0xcd, 0xbf, 0xbd, 0xcc, 0xbf, 0xce, 0xc9, 0xba, 0x00, 0xff]
    : [0xcd, 0xbf, 0xbd, 0xcc, 0xbf, 0xce, 0x00, 0xc3, 0xbe, 0xba, 0x00, 0xff];

  const a = new MiniSidAssembler(payloadGbaAddr);

  // =========================================================================
  // 1. ENTRY HOOK: Hook_TrainerCardFrontSid
  // =========================================================================
  a.label('Hook_TrainerCardFrontSid');

  if (sym.hookMode === 'epilogue8' || sym.hookMode === 'epilogue10') {
    // Replay PrintIdOnCard's saved stack-restore + callee-saved pops verbatim
    for (const op of sym.epiloguePrefixOpcodes ?? []) {
      a.emit16(op);
    }
    // Draw Secret ID right after PrintIdOnCard finished printing Trainer ID
    a.bl('DrawSecretIdOnCard');
    // Return to PrintIdOnCard's caller
    a.emit16(0xbc01); // pop {r0}
    a.emit16(0x4700); // bx r0
  } else {
    if (sym.hookMode === 'prologue10') {
      a.emit16(0xb500); // push {lr} (replays overwritten prologue)
    }

    a.bl('CallReplayedFn1');
    a.bl('CallReplayedFn2');
    if (sym.hookMode === 'midBl3' && sym.replayedFn3) {
      a.bl('CallReplayedFn3');
    }
    a.bl('DrawSecretIdOnCard');

    if (
      sym.hookMode === 'prologue10' ||
      sym.hookMode === 'midBl2' ||
      sym.hookMode === 'midBl3'
    ) {
      a.ldrLit(0, (sym.resumeAddr | 1) >>> 0);
      a.emit16(0x4700); // bx r0
    } else {
      a.emit16(0xbc01); // pop {r0}
      a.emit16(0x4700); // bx r0
    }
  }

  // =========================================================================
  // 2. DrawSecretIdOnCard()
  // =========================================================================
  a.label('DrawSecretIdOnCard');
  a.emit16(0xb5f0); // push {r4-r7, lr} (preserves callee-saved r7 used by far-call veneers)

  if (sym.engine === 'pokeruby') {
    // Stack: [sp+0x00..0x23] = 36-byte aligned buffer (20 + 36 = 56 bytes, 8-byte aligned)
    a.emit16(0xb089); // sub sp, #0x24

    // r4 = sp (dest), r5 = StrSidPrefix
    a.emit16(0xac00); // add r4, sp, #0
    a.ldrLabel(5, 'StrSidPrefix');
    a.emit16(0x2600); // mov r6, #0 (index)
    a.label('CopyPrefixLoop');
    a.emit16(0x5da8); // ldrb r0, [r5, r6]
    a.emit16(0x28ff); // cmp r0, #0xFF
    a.emit16(0xd002); // beq +4 (CopyPrefixDone)
    a.emit16(0x55a0); // strb r0, [r4, r6]
    a.emit16(0x3601); // add r6, #1
    a.b('CopyPrefixLoop');
    a.label('CopyPrefixDone');

    // r0 = sp + r6 (right after prefix)
    a.emit16(0x19a0); // add r0, r4, r6

    // Read Secret ID (u16) from gSaveBlock2 + 0x0C (playerTrainerId[2..3])
    a.ldrLit(1, sym.saveBlock2Addr);
    a.emit16(0x8989); // ldrh r1, [r1, #0x0C]

    // ConvertIntToDecimalStringN(dest, sid, STR_CONV_MODE_LEADING_ZEROS=2, 5)
    a.emit16(0x2202); // mov r2, #2
    a.emit16(0x2305); // mov r3, #5
    a.bl('CallConvInt');

    // Menu_PrintText(sp, left=15/16, top=4) -> directly below N.º ID./ 11624, right-aligned, clear of 7-char NAME!
    const tileX = isSpanish ? 15 : 16;
    const tileY = 4;
    a.emit16(0x1c20);                  // mov r0, r4 (sp)
    a.emit16(0x2100 | (tileX & 0xff)); // mov r1, #tileX
    a.emit16(0x2200 | (tileY & 0xff)); // mov r2, #tileY
    a.bl('CallTextPrinter');

    a.emit16(0xb009); // add sp, #0x24
    a.emit16(0xbdf0); // pop {r4-r7, pc}
  } else {
    // pokefirered & pokeemerald:
    // Stack: [sp+0x00]=colorPtr, [sp+0x04]=speed(-1), [sp+0x08]=strPtr,
    //        [sp+0x0C..0x2B]=32-byte string buffer (20 + 44 = 64 bytes, 8-byte aligned)
    a.emit16(0xb08b); // sub sp, #0x2C

    // Copy "ID SECRETO/ " or "SECRET ID/ " into [sp+0x0C]
    a.emit16(0xac03); // add r4, sp, #0x0C
    a.ldrLabel(5, 'StrSidPrefix');
    a.emit16(0x2600); // mov r6, #0
    a.label('CopyModernLoop');
    a.emit16(0x5da8); // ldrb r0, [r5, r6]
    a.emit16(0x28ff); // cmp r0, #0xFF
    a.emit16(0xd002); // beq +4 (CopyModernDone)
    a.emit16(0x55a0); // strb r0, [r4, r6]
    a.emit16(0x3601); // add r6, #1
    a.b('CopyModernLoop');
    a.label('CopyModernDone');

    // r0 = (sp + 0x0C) + r6
    a.emit16(0x19a0); // add r0, r4, r6

    // Read Secret ID (u16) from (*gSaveBlock2Ptr) + 0x0C
    a.ldrLit(1, sym.saveBlock2Addr);
    if (sym.isSaveBlock2Pointer) {
      a.emit16(0x6809); // ldr r1, [r1, #0]
    }
    a.emit16(0x8989); // ldrh r1, [r1, #0x0C]

    // ConvertIntToDecimalStringN(dest, sid, STR_CONV_MODE_LEADING_ZEROS=2, 5)
    a.emit16(0x2202); // mov r2, #2
    a.emit16(0x2305); // mov r3, #5
    a.bl('CallConvInt');

    // AddTextPrinterParameterized3(cardWindowId, cardFontId, x=109/115, y=25/24, colorPtr, -1, strBuf)
    if (sym.cardColorPtr) {
      a.ldrLit(0, sym.cardColorPtr);
    } else {
      a.ldrLabel(0, 'FallbackCardColors');
    }
    a.emit16(0x9000); // str r0, [sp, #0x00] (color)
    a.emit16(0x2001); // mov r0, #1
    a.emit16(0x4240); // neg r0, r0 (-1 = TEXT_SKIP_DRAW)
    a.emit16(0x9001); // str r0, [sp, #0x04] (speed)
    a.emit16(0x9402); // str r4, [sp, #0x08] (str = sp + 0x0C)

    const xCoord = isSpanish ? 109 : 115;
    const yCoord = sym.engine === 'pokeemerald' ? 25 : 24;
    a.emit16(0x2000 | (sym.cardWindowId & 0xff)); // mov r0, #cardWindowId
    a.emit16(0x2100 | (sym.cardFontId & 0xff));   // mov r1, #cardFontId (native FONT_NORMAL)
    a.emit16(0x2200 | (xCoord & 0xff));           // mov r2, #xCoord (right-aligned under N.º ID./)
    a.emit16(0x2300 | (yCoord & 0xff));           // mov r3, #yCoord (directly below green header bar)
    a.bl('CallTextPrinter');

    a.emit16(0xb00b); // add sp, #0x2C
    a.emit16(0xbdf0); // pop {r4-r7, pc}
  }

  // =========================================================================
  // 3. FAR-CALL VENEERS (preserve LR so callees return directly to our caller)
  // =========================================================================
  if (sym.hookMode !== 'epilogue8' && sym.hookMode !== 'epilogue10') {
    a.label('CallReplayedFn1');
    a.ldrLit(3, (sym.replayedFn1 | 1) >>> 0);
    a.emit16(0x4718); // bx r3

    a.label('CallReplayedFn2');
    a.ldrLit(3, (sym.replayedFn2 | 1) >>> 0);
    a.emit16(0x4718); // bx r3

    if (sym.hookMode === 'midBl3' && sym.replayedFn3) {
      a.label('CallReplayedFn3');
      a.ldrLit(3, (sym.replayedFn3 | 1) >>> 0);
      a.emit16(0x4718); // bx r3
    }
  }

  a.label('CallConvInt');
  a.ldrLit(7, (sym.convertIntToDecimalStringAddr | 1) >>> 0);
  a.emit16(0x4738); // bx r7

  a.label('CallTextPrinter');
  a.ldrLit(7, (sym.textPrinterAddr | 1) >>> 0);
  a.emit16(0x4738); // bx r7

  // =========================================================================
  // 4. READ-ONLY GEN 3 STRINGS & FALLBACK COLOR TABLE (defined before pool flush!)
  // =========================================================================
  a.align4Data();
  a.label('StrSidPrefix');
  a.emitBytes(prefixBytes);

  a.align4Data();
  // Standard Gen 3 Trainer Card text palette triplet: [bg=0 transparent, fg=2 dark gray, shadow=3 light gray]
  a.label('FallbackCardColors');
  a.emitBytes([0x00, 0x02, 0x03, 0x00]);

  const payloadBytes = a.finalize();
  const entryThumb = (payloadGbaAddr | 1) >>> 0;

  // Build exact 8-byte, 10-byte, or 12-byte hook trampoline (handling both 2-byte and 4-byte alignment)
  const hookBytes = new Uint8Array(sym.hookSize);
  let pos = 0;
  if ((sym.hookAddr & 2) !== 0) {
    if (sym.hookSize < 10) {
      throw new Error(`Trampoline SID de ${sym.hookSize}B requiere alineación de 4 bytes en ${fmtHex(sym.hookAddr)}.`);
    }
    hookBytes[pos++] = 0xc0;
    hookBytes[pos++] = 0x46; // nop for 4-byte literal alignment
  }
  hookBytes[pos++] = 0x00;
  hookBytes[pos++] = 0x48; // ldr r0, [pc, #0]
  hookBytes[pos++] = 0x00;
  hookBytes[pos++] = 0x47; // bx r0
  hookBytes[pos++] = entryThumb & 0xff;
  hookBytes[pos++] = (entryThumb >>> 8) & 0xff;
  hookBytes[pos++] = (entryThumb >>> 16) & 0xff;
  hookBytes[pos++] = (entryThumb >>> 24) & 0xff;
  while (pos + 1 < hookBytes.length) {
    hookBytes[pos++] = 0xc0;
    hookBytes[pos++] = 0x46; // nop
  }

  return {
    payloadBytes,
    hookAddr: sym.hookAddr,
    hookFileOffset: sym.hookAddr - 0x08000000,
    hookBytes,
    entryGbaAddr: payloadGbaAddr,
  };
}
