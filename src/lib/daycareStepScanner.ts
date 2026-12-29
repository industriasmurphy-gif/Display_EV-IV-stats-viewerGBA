/**
 * Dynamic DayCare Step Counter Scanner for Gen 3 GBA ROMs
 * (pokefirered / pokeemerald / pokeruby — all languages & revisions).
 *
 * Locates `gSaveBlock1Ptr->daycare.stepCounter` (FRLG/Emerald) or
 * `gSaveBlock1.daycare.misc.countersEtc.eggCycleStepsRemaining` (Ruby/Sapphire)
 * so the EV-IV screen can compute the exact step-by-step remaining Egg hatch count:
 *   steps = ((eggCycles + 1) * 256) - ((stepCounter + 1) & 0xFF)
 */

export type DaycareEngineKind = 'pokefirered' | 'pokeemerald' | 'pokeruby';

export interface DaycareStepCounterSymbol {
  ready: boolean;
  /**
   * - pokefirered / pokeemerald: IWRAM address of `gSaveBlock1Ptr` (0x0300xxxx, dereference once).
   * - pokeruby: direct EWRAM address of `gSaveBlock1.daycare.misc.countersEtc.eggCycleStepsRemaining` (0x0202xxxx).
   */
  saveBlock1Addr: number;
  /** True for pokefirered/pokeemerald (pointer dereference required); false for pokeruby (direct EWRAM address). */
  isPointer: boolean;
  /** Byte offset from `*gSaveBlock1Ptr` to `daycare.stepCounter` (0x309A FRLG, 0x314C Emerald, 0 Ruby). */
  stepCounterOffset: number;
  source: 'daycare-scan' | 'saveblock2-fallback' | 'none';
}

// Verified Gen 3 struct offsets (identical across EN/ES/FR/DE/IT/JP & all revisions):
// - pokefirered: SaveBlock1.daycare (0x2F80) + DayCare.stepCounter (0x11A) = 0x309A
// - pokeemerald: SaveBlock1.daycare (0x3030) + DayCare.stepCounter (0x11C) = 0x314C
// - pokeruby:    SaveBlock1.daycare (0x2F9C) + DayCare.misc.countersEtc.eggCycleStepsRemaining (0x11A) = 0x30B6
//                and gSaveBlock1 = gSaveBlock2 + 0x890 (0x02024EA4 -> 0x02025734)
const STEP_OFFSET_FRLG = 0x309a;
const STEP_OFFSET_EMERALD = 0x314c;
const STEP_OFFSET_RUBY_IN_DAYCARE = 0x11a;
const STEP_OFFSET_RUBY_FROM_SB2 = 0x0890 + 0x30b6; // 0x3946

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

function decodeBlTarget(bytes: Uint8Array, off: number): number {
  const hw1 = readU16(bytes, off);
  const hw2 = readU16(bytes, off + 2);
  if ((hw1 & 0xf800) !== 0xf000 || (hw2 & 0xf800) !== 0xf800) return 0;
  let rel = ((hw1 & 0x07ff) << 12) | ((hw2 & 0x07ff) << 1);
  if (rel & 0x00400000) rel |= ~0x007fffff;
  return (0x08000000 + off + 4 + rel) >>> 0;
}

function readLdrPcLiteral(
  bytes: Uint8Array,
  off: number
): { reg: number; val: number } | null {
  const hw = readU16(bytes, off);
  if ((hw & 0xf800) !== 0x4800) return null;
  const reg = (hw >>> 8) & 7;
  const imm = (hw & 0xff) << 2;
  const poolOff = ((off + 4) & ~3) + imm;
  if (poolOff < 0 || poolOff + 4 > bytes.length) return null;
  return { reg, val: readU32(bytes, poolOff) };
}

/**
 * Dynamically scans `TryProduceOrHatchEgg` / `_ShouldEggHatch` + `ShouldEggHatch`
 * using the verified `GetMonData` address, with a clean fallback to `saveBlock2Addr`.
 */
export function scanDaycareStepCounter(
  bytes: Uint8Array | null | undefined,
  engine: DaycareEngineKind,
  getMonDataAddr: number,
  saveBlock2Addr?: number
): DaycareStepCounterSymbol {
  const fallback = (): DaycareStepCounterSymbol => {
    const sb2 = saveBlock2Addr ?? 0;
    if (engine === 'pokefirered' && sb2 >= 0x03004004 && sb2 < 0x03007fff && (sb2 & 3) === 0) {
      return {
        ready: true,
        saveBlock1Addr: (sb2 - 4) >>> 0,
        isPointer: true,
        stepCounterOffset: STEP_OFFSET_FRLG,
        source: 'saveblock2-fallback',
      };
    }
    if (engine === 'pokeemerald' && sb2 >= 0x03004004 && sb2 < 0x03007fff && (sb2 & 3) === 0) {
      return {
        ready: true,
        saveBlock1Addr: (sb2 - 4) >>> 0,
        isPointer: true,
        stepCounterOffset: STEP_OFFSET_EMERALD,
        source: 'saveblock2-fallback',
      };
    }
    if (engine === 'pokeruby' && sb2 >= 0x02020000 && sb2 < 0x0203b000 && (sb2 & 3) === 0) {
      return {
        ready: true,
        saveBlock1Addr: (sb2 + STEP_OFFSET_RUBY_FROM_SB2) >>> 0,
        isPointer: false,
        stepCounterOffset: 0,
        source: 'saveblock2-fallback',
      };
    }
    return {
      ready: false,
      saveBlock1Addr: 0,
      isPointer: false,
      stepCounterOffset: 0,
      source: 'none',
    };
  };

  if (!bytes || bytes.length < 0x100000 || !getMonDataAddr || getMonDataAddr < 0x08000000) {
    return fallback();
  }

  const scanEnd = Math.min(bytes.length - 0x120, 0x180000);
  for (let p = 0x020000; p < scanEnd; p += 2) {
    if (decodeBlTarget(bytes, p) !== getMonDataAddr) continue;

    // 1) Must pass MON_DATA_IS_EGG (45 = 0x2D) in r1 right before GetMonData
    let sawIsEggArg = false;
    for (let k = 2; k <= 12 && p - k >= 0; k += 2) {
      if (readU16(bytes, p - k) === 0x212d) {
        sawIsEggArg = true;
        break;
      }
    }
    if (!sawIsEggArg) continue;

    // 2) Must check `++daycare->stepCounter == 255` (`cmp rX, #0xFF`) within 64B before
    let cmp255Off = -1;
    for (let k = 4; k <= 64 && p - k >= 0; k += 2) {
      if ((readU16(bytes, p - k) & 0xf8ff) === 0x28ff) {
        cmp255Off = p - k;
        break;
      }
    }
    if (cmp255Off < 0) continue;

    // 3) Must call GetMonData(..., MON_DATA_FRIENDSHIP = 32 = 0x20) within next 140B
    let sawFriendshipCall = false;
    for (let k = 4; k <= 140 && p + k + 4 <= bytes.length; k += 2) {
      if (decodeBlTarget(bytes, p + k) !== getMonDataAddr) continue;
      for (let m = 2; m <= 12 && p + k - m >= 0; m += 2) {
        if (readU16(bytes, p + k - m) === 0x2120) {
          sawFriendshipCall = true;
          break;
        }
      }
      if (sawFriendshipCall) break;
    }
    if (!sawFriendshipCall) continue;

    // 4) Collect candidate prologues of TryProduceOrHatchEgg / _ShouldEggHatch (`push {r4.., lr}`)
    const prologues: number[] = [];
    const backLimit = Math.max(0, cmp255Off - 0x180);
    for (let q = cmp255Off - 2; q >= backLimit; q -= 2) {
      const hw = readU16(bytes, q);
      if ((hw & 0xff00) === 0xb500 && (hw & 0x00ff) !== 0) {
        prologues.push((0x08000000 + q) >>> 0);
        if (prologues.length >= 6) break;
      }
    }
    if (prologues.length === 0) continue;

    // 5) Find `ShouldEggHatch` immediately following `TryProduceOrHatchEgg` (calls `bl TryProduceOrHatchEgg`)
    const fwdEnd = Math.min(bytes.length - 4, cmp255Off + 0x280);
    for (let q = cmp255Off + 4; q < fwdEnd; q += 2) {
      const target = decodeBlTarget(bytes, q);
      if (!target || !prologues.includes(target)) continue;

      if (engine === 'pokeruby') {
        // ShouldEggHatch loads `&gSaveBlock1.daycare` (EWRAM 0x0202xxxx) directly before `bl _ShouldEggHatch`
        for (let k = 2; k <= 24 && q - k >= 0; k += 2) {
          const lit = readLdrPcLiteral(bytes, q - k);
          if (lit && lit.val >= 0x02020000 && lit.val < 0x0203f000 && (lit.val & 3) === 0) {
            return {
              ready: true,
              saveBlock1Addr: (lit.val + STEP_OFFSET_RUBY_IN_DAYCARE) >>> 0,
              isPointer: false,
              stepCounterOffset: 0,
              source: 'daycare-scan',
            };
          }
        }
      } else {
        // FRLG & Emerald: ShouldEggHatch loads `gSaveBlock1Ptr` (IWRAM 0x0300xxxx) and dereferences `[rX, #0]`
        for (let k = 2; k <= 48 && q - k >= 0; k += 2) {
          const lit = readLdrPcLiteral(bytes, q - k);
          if (!lit || lit.val < 0x03004000 || lit.val >= 0x03007fff || (lit.val & 3) !== 0) continue;
          let deref = false;
          for (let d = 2; d <= 6 && q - k + d < q; d += 2) {
            const hw = readU16(bytes, q - k + d);
            if ((hw & 0xfff8) === (0x6800 | (lit.reg << 3))) {
              deref = true;
              break;
            }
          }
          if (deref) {
            return {
              ready: true,
              saveBlock1Addr: lit.val >>> 0,
              isPointer: true,
              stepCounterOffset: engine === 'pokefirered' ? STEP_OFFSET_FRLG : STEP_OFFSET_EMERALD,
              source: 'daycare-scan',
            };
          }
        }
      }
    }
  }

  return fallback();
}
