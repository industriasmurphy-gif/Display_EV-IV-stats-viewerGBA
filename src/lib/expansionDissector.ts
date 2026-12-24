/**
 * Read-Only ROM Deep Dissector for Upcoming Gen 3 Expansion Editions:
 *  - Kanto (pokefirered): Pokémon FireRed — BPRS (Spanish), BPRE (English)
 *  - Hoenn (pokeemerald): Pokémon Emerald — BPES (Spanish), BPEE (English)
 *
 * Strictly isolated from the 6 active verified patchers (AXVS, AXVE, AXPS, AXPE, BPGS, BPGE).
 * Produces structured .txt dissection reports so real clean ROMs can be calibrated with 100% precision.
 */

import { computeCrc32, formatHex, FreeSpaceBlock } from './gbaRomEngine';
import { analyzeLeafGreenRom } from './leafGreenRomEngine';
import { scanRepelEngineSymbols } from './reusableRepelEngine';
import { scanWallClockDissection } from './wallClockEngine';
import { disassembleThumb } from './thumbDisassembler';

export type ExpansionTargetId = 'BPRS' | 'BPRE' | 'BPES' | 'BPEE';
export type ExpansionEditionId = 'FIRERED' | 'EMERALD';

export interface ExpansionHeaderInfo {
  fileName: string;
  fileSize: number;
  title: string;
  gameCode: string;
  makerCode: string;
  version: number;
  checksumByte: number;
  checksumValid: boolean;
  crc32: string;
  matchedDumpName: string | null;
}

export interface ExpansionCheckItem {
  label: string;
  addr: number;
  ok: boolean;
  detail?: string;
}

export interface ExpansionDissectionResult {
  target: ExpansionTargetId;
  edition: ExpansionEditionId;
  engine: 'pokefirered' | 'pokeemerald';
  header: ExpansionHeaderInfo;
  freeSpaceBlocks: FreeSpaceBlock[];
  checks: ExpansionCheckItem[];
  readyCount: number;
  totalChecks: number;
  diagnosticSummary: string;
  suggestedFileName: string;
}

const KNOWN_EXPANSION_DUMPS: Record<string, string> = {
  // FireRed (Spain / USA)
  DD88761C: 'Pokémon FireRed Version (USA) [BPRE Rev 0]',
  '84EE4776': 'Pokémon FireRed Version (USA, Europe) (Rev 1) [BPRE Rev 1]',
  '9F08064E': 'Pokémon Edición Rojo Fuego (Spain) [BPRS Rev 0]',
  '900B0B1B': 'Pokémon Edición Rojo Fuego (Spain) (Rev 1) [BPRS Rev 1]',
  // Emerald (Spain / USA)
  '1F1C08FB': 'Pokémon Emerald Version (USA, Europe) [BPEE Rev 0]',
  '8C4D3108': 'Pokémon Edición Esmeralda (Spain) [BPES Rev 0]',
};

const GEN3_CHAR: Record<string, number> = {
  ' ': 0x00,
  A: 0xbb, B: 0xbc, C: 0xbd, D: 0xbe, E: 0xbf, F: 0xc0, G: 0xc1, H: 0xc2,
  I: 0xc3, J: 0xc4, K: 0xc5, L: 0xc6, M: 0xc7, N: 0xc8, O: 0xc9, P: 0xca,
  Q: 0xcb, R: 0xcc, S: 0xcd, T: 0xce, U: 0xcf, V: 0xd0, W: 0xd1, X: 0xd2,
  Y: 0xd3, Z: 0xd4,
  a: 0xd5, b: 0xd6, c: 0xd7, d: 0xd8, e: 0xd9, f: 0xda, g: 0xdb, h: 0xdc,
  i: 0xdd, j: 0xde, k: 0xdf, l: 0xe0, m: 0xe1, n: 0xe2, o: 0xe3, p: 0xe4,
  q: 0xe5, r: 0xe6, s: 0xe7, t: 0xe8, u: 0xe9, v: 0xea, w: 0xeb, x: 0xec,
  y: 0xed, z: 0xee,
};

function encodeGen3(str: string): number[] {
  const out: number[] = [];
  for (const ch of str) out.push(GEN3_CHAR[ch] ?? 0x00);
  out.push(0xff);
  return out;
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
  const hi = readU16(bytes, off);
  const lo = readU16(bytes, off + 2);
  if ((hi & 0xf800) !== 0xf000 || (lo & 0xf800) !== 0xf800) return null;
  let offset = ((hi & 0x07ff) << 12) | ((lo & 0x07ff) << 1);
  if (offset & 0x00400000) offset |= ~0x007fffff;
  const target = (0x08000000 + off + 4 + offset) >>> 0;
  if (target < 0x08000000 || target >= 0x08000000 + bytes.length) return null;
  return target;
}

function findPattern(bytes: Uint8Array, pat: number[], start: number, end: number, align = 1): number {
  const limit = Math.min(end, bytes.length - pat.length);
  for (let i = start; i <= limit; i += align) {
    let ok = true;
    for (let j = 0; j < pat.length; j++) {
      if (bytes[i + j] !== pat[j]) {
        ok = false;
        break;
      }
    }
    if (ok) return i;
  }
  return -1;
}

function findFreeSpaceBlocks(bytes: Uint8Array): FreeSpaceBlock[] {
  const blocks: FreeSpaceBlock[] = [];
  const startOff = Math.min(0x00600000, bytes.length);
  let runStart = -1;
  for (let i = startOff; i < bytes.length; i++) {
    if (bytes[i] === 0xff) {
      if (runStart < 0) runStart = i;
    } else {
      if (runStart >= 0) {
        const aligned = (runStart + 15) & ~15;
        const size = i - aligned;
        if (size >= 4096) {
          blocks.push({
            fileOffset: aligned,
            gbaAddress: (0x08000000 + aligned) >>> 0,
            sizeBytes: size,
            fillByte: 0xff,
          });
        }
        runStart = -1;
      }
    }
  }
  if (runStart >= 0) {
    const aligned = (runStart + 15) & ~15;
    const size = bytes.length - aligned;
    if (size >= 4096) {
      blocks.push({
        fileOffset: aligned,
        gbaAddress: (0x08000000 + aligned) >>> 0,
        sizeBytes: size,
        fillByte: 0xff,
      });
    }
  }
  blocks.sort((a, b) => b.sizeBytes - a.sizeBytes);
  return blocks;
}

export function parseExpansionHeader(bytes: Uint8Array, fileName: string): ExpansionHeaderInfo {
  const readAscii = (start: number, len: number) => {
    let s = '';
    for (let i = 0; i < len && start + i < bytes.length; i++) {
      const c = bytes[start + i];
      if (c >= 0x20 && c <= 0x7e) s += String.fromCharCode(c);
    }
    return s.trim();
  };

  const title = readAscii(0xa0, 12);
  const gameCode = readAscii(0xac, 4);
  const makerCode = readAscii(0xb0, 2);
  const version = bytes.length > 0xbc ? bytes[0xbc] : 0;
  const checksumByte = bytes.length > 0xbd ? bytes[0xbd] : 0;

  let chk = 0;
  for (let i = 0xa0; i <= 0xbc && i < bytes.length; i++) {
    chk = (chk - bytes[i]) & 0xff;
  }
  chk = (chk - 0x19) & 0xff;

  const crc32 = computeCrc32(bytes);
  return {
    fileName,
    fileSize: bytes.length,
    title,
    gameCode,
    makerCode,
    version,
    checksumByte,
    checksumValid: chk === checksumByte,
    crc32,
    matchedDumpName: KNOWN_EXPANSION_DUMPS[crc32] ?? null,
  };
}

function scanGen3UniversalTables(bytes: Uint8Array, isSpanish: boolean) {
  // 1. gBaseStats (Bulbasaur -> Ivysaur -> Venusaur, stride 28)
  const bulba = [45, 49, 49, 45, 65, 65];
  const ivy = [60, 62, 63, 60, 80, 80];
  const venu = [80, 82, 83, 80, 100, 100];
  let gBaseStats = 0;
  for (let i = 0x100000; i < bytes.length - 84; i += 4) {
    if (
      bytes[i] === bulba[0] &&
      bytes[i + 1] === bulba[1] &&
      bytes[i + 2] === bulba[2] &&
      bytes[i + 3] === bulba[3] &&
      bytes[i + 4] === bulba[4] &&
      bytes[i + 5] === bulba[5] &&
      bytes[i + 28] === ivy[0] &&
      bytes[i + 29] === ivy[1] &&
      bytes[i + 30] === ivy[2] &&
      bytes[i + 56] === venu[0] &&
      bytes[i + 57] === venu[1]
    ) {
      gBaseStats = (0x08000000 + i - 28) >>> 0;
      break;
    }
  }

  // 2. gNatureStatTable (25 x 5 s8)
  const natSig = [
    0, 0, 0, 0, 0,
    1, 0xff, 0, 0, 0,
    1, 0, 0xff, 0, 0,
    1, 0, 0, 0xff, 0,
  ];
  const natOff = findPattern(bytes, natSig, 0x100000, bytes.length - 125, 1);
  const gNatureStatTable = natOff >= 0 ? (0x08000000 + natOff) >>> 0 : 0;

  // 3. gNatureNamePointers (25 pointers)
  const firstUpper = encodeGen3(isSpanish ? 'FUERTE' : 'HARDY');
  const firstTitle = encodeGen3(isSpanish ? 'Fuerte' : 'Hardy');
  const secondInitial = isSpanish ? GEN3_CHAR['H'] : GEN3_CHAR['L'];
  const thirdInitial = isSpanish ? GEN3_CHAR['A'] : GEN3_CHAR['B'];
  let gNatureNamePointers = 0;
  for (let i = 0x200000; i < bytes.length - 100; i += 4) {
    const p0 = readU32(bytes, i);
    if (p0 < 0x08000000 || p0 >= 0x08000000 + bytes.length - 16) continue;
    const o0 = p0 - 0x08000000;
    let match0 = true;
    for (let k = 0; k < firstUpper.length; k++) {
      if (bytes[o0 + k] !== firstUpper[k] && bytes[o0 + k] !== firstTitle[k]) {
        match0 = false;
        break;
      }
    }
    if (!match0) continue;
    const p1 = readU32(bytes, i + 4);
    const p2 = readU32(bytes, i + 8);
    if (
      p1 >= 0x08000000 &&
      p1 < 0x08000000 + bytes.length - 8 &&
      p2 >= 0x08000000 &&
      p2 < 0x08000000 + bytes.length - 8 &&
      bytes[p1 - 0x08000000] === secondInitial &&
      bytes[p2 - 0x08000000] === thirdInitial
    ) {
      gNatureNamePointers = (0x08000000 + i) >>> 0;
      break;
    }
  }

  // 4. gTypeNames (7-byte stride)
  const normalPat = encodeGen3('NORMAL');
  const fightPat = encodeGen3(isSpanish ? 'LUCHA' : 'FIGHT');
  let gTypeNames = 0;
  for (let i = 0x100000; i < bytes.length - 32; i++) {
    let ok = true;
    for (let k = 0; k < normalPat.length; k++) {
      if (bytes[i + k] !== normalPat[k]) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    let ok2 = true;
    for (let k = 0; k < fightPat.length; k++) {
      if (bytes[i + 7 + k] !== fightPat[k]) {
        ok2 = false;
        break;
      }
    }
    if (ok2) {
      gTypeNames = (0x08000000 + i) >>> 0;
      break;
    }
  }

  return { gBaseStats, gNatureStatTable, gNatureNamePointers, gTypeNames };
}

function scanEmeraldSummaryAnchor(bytes: Uint8Array) {
  // Search for a function calling GetMonData with MON_DATA_HP..SPDEF (57..63) in 0x180000..0x220000 (or wider 0x080000..0x240000)
  const findInRange = (start: number, end: number) => {
    let bestFn = 0;
    let bestGetMonData = 0;
    let bestHits = 0;
    const lim = Math.min(end, bytes.length - 0x120);
    for (let p = start; p < lim; p += 2) {
      const hw = readU16(bytes, p);
      if ((hw & 0xff00) !== 0xb500) continue; // push {..., lr}
      const statBlCounts = new Map<number, Set<number>>();
      for (let q = p + 2; q < p + 0x140 && q + 6 < bytes.length; q += 2) {
        const w = readU16(bytes, q);
        if ((w & 0xff00) === 0x2100) {
          const imm = w & 0xff;
          if (imm >= 57 && imm <= 63) {
            for (let k = 2; k <= 8; k += 2) {
              const target = decodeBlTarget(bytes, q + k);
              if (target) {
                let s = statBlCounts.get(target);
                if (!s) {
                  s = new Set<number>();
                  statBlCounts.set(target, s);
                }
                s.add(imm);
                break;
              }
            }
          }
        }
      }
      for (const [target, set] of statBlCounts.entries()) {
        if (set.size > bestHits) {
          bestHits = set.size;
          bestFn = (0x08000000 + p) >>> 0;
          bestGetMonData = target;
        }
      }
    }
    return { bestFn, bestGetMonData, bestHits };
  };

  let res = findInRange(0x1a0000, 0x200000);
  if (res.bestHits < 5) {
    res = findInRange(0x080000, 0x250000);
  }
  return res;
}

function findWordRefs(bytes: Uint8Array, targetWord: number, start: number, end: number): number[] {
  const refs: number[] = [];
  if (!targetWord) return refs;
  const lim = Math.min(end, bytes.length - 4);
  for (let i = Math.max(0, start) & ~3; i <= lim; i += 4) {
    if (readU32(bytes, i) === targetWord) {
      refs.push((0x08000000 + i) >>> 0);
    }
  }
  return refs;
}

function findEnclosingPrologue(bytes: Uint8Array, addr: number, maxBack = 0x280): number {
  const off = addr - 0x08000000;
  for (let p = off & ~1; p >= Math.max(0, off - maxBack); p -= 2) {
    const hw = readU16(bytes, p);
    if ((hw & 0xff00) === 0xb500) {
      return (0x08000000 + p) >>> 0;
    }
  }
  return 0;
}

function scanEmeraldDeepModule(
  bytes: Uint8Array,
  tables: { gBaseStats: number; gNatureStatTable: number; gNatureNamePointers: number; gTypeNames: number },
  getMonDataAddr: number
) {
  // 1. Locate pokemon_summary_screen.o via literal-pool xrefs to gNatureNamePointers / gTypeNames
  const natRefs = findWordRefs(bytes, tables.gNatureNamePointers, 0x000000, 0x260000);
  const typeRefs = findWordRefs(bytes, tables.gTypeNames, 0x160000, 0x240000);
  // In pokeemerald, pokemon_summary_screen.o lives around 0x081BE000..0x081CC000 (right after party_menu.o)
  const summaryNatRef =
    natRefs.find((a) => a >= 0x081b8000 && a <= 0x081e0000) ??
    natRefs.find((a) => a >= 0x08100000 && a <= 0x08220000) ??
    natRefs[natRefs.length - 1] ??
    0;
  const summaryTypeRef = typeRefs.find((a) => a >= 0x081b8000 && a <= 0x081e0000) ?? typeRefs[0] ?? 0;

  const summaryCenter = summaryNatRef || summaryTypeRef || 0x081c2000;
  const modStart = Math.max(0x180000, (summaryCenter - 0x08000000) - 0x5000);
  const modEnd = Math.min(bytes.length - 0x100, (summaryCenter - 0x08000000) + 0x5000);

  // 2. Count EWRAM 0x0203xxxx pointers inside summary module -> top hit is sMonSummaryScreen
  const ewramCounts = new Map<number, number>();
  for (let i = modStart & ~3; i < modEnd; i += 4) {
    const w = readU32(bytes, i);
    if (w >= 0x0203c000 && w <= 0x0203e000 && (w & 3) === 0) {
      ewramCounts.set(w, (ewramCounts.get(w) ?? 0) + 1);
    }
  }
  const topEwram = [...ewramCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  const sMonSummaryScreenPtr = topEwram[0]?.[0] ?? 0;

  // 3. Scan every function prologue in summary module for Task_HandleInput & PrintSkillsPage & PrintInfoPage
  let taskHandleInput = 0;
  let printSkillsPage = 0;
  let printInfoPage = summaryNatRef ? findEnclosingPrologue(bytes, summaryNatRef, 0x300) : 0;
  let gMain = 0;
  let gTasks = 0;
  let gPaletteFade = 0;
  const blFreq = new Map<number, number>();
  const summaryWindowTemplates: Array<{ addr: number; desc: string }> = [];
  const seenWinTbl = new Set<number>();

  for (let p = modStart; p < modEnd; p += 2) {
    const hw = readU16(bytes, p);
    if ((hw & 0xff00) !== 0xb500) continue;

    // Inspect up to 0x220 bytes inside this function
    let hasJoyNew = false;
    let hasMainPtr = 0;
    let hasTasksPtr = 0;
    let hasPalFade = 0;
    let hasSummaryPtr = false;
    let monDataStatCalls = 0;
    let keyTests = 0;
    let fnBls = 0;

    for (let q = p + 2; q < Math.min(modEnd, p + 0x220); q += 2) {
      const w = readU16(bytes, q);
      if (q > p + 8 && (w & 0xff00) === 0xb500) break;

      // ldr r?, [pc, #imm]
      if ((w & 0xf800) === 0x4800) {
        const litOff = ((q + 4) & ~3) + ((w & 0xff) << 2);
        const lit = readU32(bytes, litOff);
        if (lit === sMonSummaryScreenPtr) hasSummaryPtr = true;
        if (lit >= 0x03002000 && lit <= 0x03007000) {
          // Check if next few instructions load #0x2E (JOY_NEW)
          for (let k = 2; k <= 10; k += 2) {
            const nxt = readU16(bytes, q + k);
            // ldrh r?, [r?, #0x2E] -> 0x8800 | ((0x2E/2)<<6) = 0x8DC0..0x8DFF
            if ((nxt & 0xffc0) === 0x8dc0) {
              hasJoyNew = true;
              hasMainPtr = lit;
            }
          }
          if (lit >= 0x03004000 && lit <= 0x03006800 && !hasTasksPtr) {
            // Check task stride (lsl #2; add; lsl #3 -> *40)
            for (let k = -10; k <= 10; k += 2) {
              if (readU16(bytes, q + k) === 0x00c0 || (readU16(bytes, q + k) & 0xffc0) === 0x00c0) {
                hasTasksPtr = lit;
              }
            }
          }
        }
        if (lit >= 0x02037000 && lit <= 0x02039000) {
          hasPalFade = lit;
        }
        // Check if ROM literal points to a WindowTemplate array (8-byte entries)
        if (lit >= 0x08500000 && lit < 0x08700000 && (lit & 3) === 0 && !seenWinTbl.has(lit)) {
          const toff = lit - 0x08000000;
          const bg0 = bytes[toff];
          const x0 = bytes[toff + 1];
          const y0 = bytes[toff + 2];
          const w0 = bytes[toff + 3];
          const h0 = bytes[toff + 4];
          const pal0 = bytes[toff + 5];
          const base0 = readU16(bytes, toff + 6);
          if (bg0 <= 3 && x0 < 30 && y0 < 20 && w0 >= 4 && w0 <= 30 && h0 >= 2 && h0 <= 20 && pal0 < 16 && base0 > 0 && base0 < 0x400) {
            const bg1 = bytes[toff + 8];
            const w1 = bytes[toff + 11];
            const h1 = bytes[toff + 12];
            const pal1 = bytes[toff + 13];
            if (bg1 <= 3 && w1 >= 2 && w1 <= 30 && h1 >= 2 && h1 <= 20 && pal1 < 16) {
              seenWinTbl.add(lit);
              const items: string[] = [];
              for (let ti = 0; ti < 6; ti++) {
                const o = toff + ti * 8;
                const b = bytes[o];
                if (b === 0xff) break;
                items.push(`{bg=${b},x=${bytes[o + 1]},y=${bytes[o + 2]},w=${bytes[o + 3]},h=${bytes[o + 4]},pal=${bytes[o + 5]},base=0x${readU16(bytes, o + 6).toString(16)}}`);
              }
              summaryWindowTemplates.push({ addr: lit, desc: items.join(' | ') });
            }
          }
        }
      }

      // mov r?, #imm for button masks (0x10, 0x20, 0x40, 0x80, 0x01, 0x02)
      if ((w & 0xf800) === 0x2000) {
        const imm = w & 0xff;
        if (imm === 0x40 || imm === 0x80 || imm === 0x10 || imm === 0x20) keyTests++;
      }

      const bl = decodeBlTarget(bytes, q);
      if (bl) {
        fnBls++;
        blFreq.set(bl, (blFreq.get(bl) ?? 0) + 1);
        if (bl === getMonDataAddr) {
          const prev = readU16(bytes, q - 2);
          if ((prev & 0xff00) === 0x2100) {
            const field = prev & 0xff;
            if (field >= 57 && field <= 63) monDataStatCalls++;
          }
        }
        q += 2;
      }
    }

    const fnAddr = (0x08000000 + p) >>> 0;
    if (hasJoyNew && keyTests >= 2 && fnBls >= 2 && !taskHandleInput) {
      taskHandleInput = fnAddr;
      if (hasMainPtr) gMain = hasMainPtr;
      if (hasTasksPtr) gTasks = hasTasksPtr;
      if (hasPalFade) gPaletteFade = hasPalFade;
    }
    if (hasSummaryPtr && monDataStatCalls >= 4 && !printSkillsPage) {
      printSkillsPage = fnAddr;
    }
    if (hasPalFade && !gPaletteFade) gPaletteFade = hasPalFade;
    if (hasTasksPtr && !gTasks) gTasks = hasTasksPtr;
  }

  // Fallback for PrintSkillsPage: search any function inside summary module calling GetMonData >= 4 times
  if (!printSkillsPage && getMonDataAddr) {
    for (let p = modStart; p < modEnd; p += 2) {
      if ((readU16(bytes, p) & 0xff00) !== 0xb500) continue;
      let hits = 0;
      for (let q = p + 2; q < Math.min(modEnd, p + 0x240); q += 2) {
        if (q > p + 8 && (readU16(bytes, q) & 0xff00) === 0xb500) break;
        const bl = decodeBlTarget(bytes, q);
        if (bl === getMonDataAddr) hits++;
        if (bl) q += 2;
      }
      if (hits >= 5) {
        printSkillsPage = (0x08000000 + p) >>> 0;
        break;
      }
    }
  }

  // 4. Identify ConvertIntToDecimalStringN (0x08007000..0x0800B000) and real PrintSkillsPage (calls it >= 5 times)
  let convertIntAddr = 0;
  for (const [addr] of [...blFreq.entries()].sort((a, b) => b[1] - a[1])) {
    if (addr >= 0x08007800 && addr <= 0x0800a800) {
      convertIntAddr = addr;
      break;
    }
  }

  let printSkillsTextFn = 0;
  if (convertIntAddr) {
    let bestHits = 0;
    for (let p = modStart; p < modEnd; p += 2) {
      if ((readU16(bytes, p) & 0xff00) !== 0xb500) continue;
      let hits = 0;
      for (let q = p + 2; q < Math.min(modEnd, p + 0x2c0); q += 2) {
        if (q > p + 8 && (readU16(bytes, q) & 0xff00) === 0xb500) break;
        const bl = decodeBlTarget(bytes, q);
        if (bl === convertIntAddr) hits++;
        if (bl) q += 2;
      }
      if (hits > bestHits) {
        bestHits = hits;
        printSkillsTextFn = (0x08000000 + p) >>> 0;
      }
    }
    if (bestHits < 4) printSkillsTextFn = 0;
  }

  // Extract BL targets from Task_HandleInput (ChangeSummaryPokemon, ChangePage, etc.)
  const taskInputBls: number[] = [];
  let changeSummaryPokemon = 0;
  let changePage = 0;
  if (taskHandleInput >= 0x08000000) {
    const startOff = taskHandleInput - 0x08000000;
    let lastKeyImm = 0;
    for (let q = startOff; q < Math.min(bytes.length - 4, startOff + 0x110); q += 2) {
      if (q > startOff + 8 && (readU16(bytes, q) & 0xff00) === 0xb500) break;
      const w = readU16(bytes, q);
      if ((w & 0xf800) === 0x2000) {
        const imm = w & 0xff;
        if (imm === 0x40 || imm === 0x80 || imm === 0x10 || imm === 0x20) lastKeyImm = imm;
      }
      const bl = decodeBlTarget(bytes, q);
      if (bl) {
        if (!taskInputBls.includes(bl)) taskInputBls.push(bl);
        if ((lastKeyImm === 0x40 || lastKeyImm === 0x80) && !changeSummaryPokemon && bl > taskHandleInput) {
          changeSummaryPokemon = bl;
        }
        if ((lastKeyImm === 0x20 || lastKeyImm === 0x10) && !changePage && bl > taskHandleInput && bl !== changeSummaryPokemon) {
          changePage = bl;
        }
        q += 2;
      }
    }
  }

  // Top calls & internal summary screen helpers
  const sortedCalls = [...blFreq.entries()].sort((a, b) => b[1] - a[1]);
  const topSummaryCalls = sortedCalls
    .slice(0, 28)
    .map(([addr, count]) => `${formatHex(addr)}(x${count})`);

  const printTextOnWindow =
    sortedCalls.find(([addr]) => addr >= 0x081b8000 && addr <= 0x081d0000)?.[0] ?? 0;
  const addTextPrinter4 =
    sortedCalls.find(([addr]) => addr >= 0x08190000 && addr <= 0x081a8000)?.[0] ?? 0;
  const internalSummaryHelpers = sortedCalls
    .filter(([addr]) => addr >= 0x081b8000 && addr <= 0x081d0000)
    .slice(0, 6)
    .map(([addr]) => addr);
  const summaryBgCalls = sortedCalls
    .filter(([addr]) => addr >= 0x08001400 && addr < 0x08003380)
    .map(([addr]) => addr);

  // 5. Locate LoadPalette via gPlttBufferUnfaded (gPaletteFade - 0x800) & gPlttBufferFaded (gPaletteFade - 0x400)
  let loadPalette = 0;
  const loadPaletteCandidates: number[] = [];
  if (gPaletteFade >= 0x02037800) {
    const unfaded = (gPaletteFade - 0x800) >>> 0;
    const faded = (gPaletteFade - 0x400) >>> 0;
    for (let p = 0x070000; p < Math.min(bytes.length - 0x80, 0x0c0000); p += 2) {
      if ((readU16(bytes, p) & 0xff00) !== 0xb500) continue;
      let hasUnfaded = false;
      let hasFaded = false;
      for (let q = p + 2; q < Math.min(bytes.length - 4, p + 0x90); q += 2) {
        const w = readU16(bytes, q);
        if (q > p + 8 && (w & 0xff00) === 0xb500) break;
        if ((w & 0xf800) === 0x4800) {
          const litOff = ((q + 4) & ~3) + ((w & 0xff) << 2);
          const lit = readU32(bytes, litOff);
          if (lit === unfaded) hasUnfaded = true;
          if (lit === faded) hasFaded = true;
        }
      }
      if (hasUnfaded && hasFaded) {
        const fnAddr = (0x08000000 + p) >>> 0;
        loadPaletteCandidates.push(fnAddr);
        if (!loadPalette) loadPalette = fnAddr;
      }
    }
  }

  // 6. Scan FULL code section for Emerald RTC (siirtc.o GPIO 0x080000C4 + rtc.o RtcCalcLocalTime)
  const gpioRefs = findWordRefs(bytes, 0x080000c4, 0x000000, Math.min(bytes.length - 4, 0x340000));
  const rtcAnchor = gpioRefs[0] ?? 0;
  let rtcCalcLocalTime = 0;
  let gSaveBlock2Ptr = 0;
  let gLocalTime = 0;
  const rtcCandidates: number[] = [];

  // In pokeemerald, rtc.o sits around 0x0802C000..0x08040000 (separate from siirtc.o near 0x082F0000!).
  // RtcCalcLocalTime is a very short function (~0x24..0x40 bytes) referencing gSaveBlock2Ptr (0x03005Dxx) + #0x98 + 2 BLs.
  for (let p = 0x018000; p < Math.min(bytes.length - 0x60, 0x080000); p += 2) {
    if ((readU16(bytes, p) & 0xff00) !== 0xb500) continue;
    let hasOffset98 = false;
    let sb2Cand = 0;
    let localTimeCand = 0;
    let blCount = 0;
    let fnLen = 0;
    for (let q = p + 2; q < Math.min(bytes.length - 4, p + 0x70); q += 2) {
      const w = readU16(bytes, q);
      if (q > p + 8 && (w & 0xff00) === 0xb500) {
        fnLen = q - p;
        break;
      }
      if (((w & 0xf8ff) === 0x3098) || ((w & 0xf8ff) === 0x2098)) hasOffset98 = true;
      if ((w & 0xf800) === 0x4800) {
        const litOff = ((q + 4) & ~3) + ((w & 0xff) << 2);
        const lit = readU32(bytes, litOff);
        if (lit >= 0x03005800 && lit <= 0x03006200) {
          if (!sb2Cand) sb2Cand = lit;
          else if (lit !== sb2Cand && !localTimeCand) localTimeCand = lit;
        }
        if (lit >= 0x03000000 && lit < 0x03005800 && !localTimeCand) localTimeCand = lit;
        if (lit >= 0x02030000 && lit <= 0x0203d000 && !localTimeCand) localTimeCand = lit;
      }
      const bl = decodeBlTarget(bytes, q);
      if (bl) {
        blCount++;
        q += 2;
      }
    }
    if (hasOffset98 && sb2Cand && blCount >= 2 && blCount <= 4) {
      const fnAddr = (0x08000000 + p) >>> 0;
      rtcCandidates.push(fnAddr);
      if (!rtcCalcLocalTime || (fnLen > 0 && fnLen <= 0x44)) {
        rtcCalcLocalTime = fnAddr;
        gSaveBlock2Ptr = sb2Cand;
        gLocalTime = localTimeCand;
      }
    }
  }

  // Backup: find 365 (0x16D) / 86400 (0x15180) refs in 0x020000..0x060000 to locate rtc.o even if +0x98 differed
  const rtcSecsPerDayRefs = findWordRefs(bytes, 0x00015180, 0x018000, 0x080000);

  // Find callers of RtcCalcLocalTime across the ROM (specifically wallclock.o around 0x08120000..0x081A0000)
  const rtcCallers: number[] = [];
  if (rtcCalcLocalTime >= 0x08000000) {
    for (let i = 0x040000; i < Math.min(bytes.length - 4, 0x240000); i += 2) {
      if (decodeBlTarget(bytes, i) === rtcCalcLocalTime) {
        const fn = findEnclosingPrologue(bytes, (0x08000000 + i) >>> 0, 0x280);
        if (fn && !rtcCallers.includes(fn)) rtcCallers.push(fn);
      }
    }
  }

  // 7. Direct CB2_StartWallClock signature scan (10:00 AM init: mov r?, #0x96; lsl r?, r?, #1 [=300 deg] + mov r?, #0x0A [10h])
  const wallClockDirectHits: number[] = [];
  for (let i = 0x0c0000; i < Math.min(bytes.length - 0x40, 0x1e0000); i += 2) {
    const w = readU16(bytes, i);
    if ((w & 0xf8ff) !== 0x2096) continue; // mov r?, #0x96
    let hasLsl1 = false;
    for (let k = 2; k <= 6; k += 2) {
      if ((readU16(bytes, i + k) & 0xffc0) === 0x0040) {
        hasLsl1 = true;
        break;
      }
    }
    if (!hasLsl1) continue;
    let hasTen = false;
    for (let k = -0x50; k <= 0x50; k += 2) {
      if ((readU16(bytes, i + k) & 0xf8ff) === 0x200a) {
        hasTen = true;
        break;
      }
    }
    if (hasTen) {
      const fn = findEnclosingPrologue(bytes, (0x08000000 + i) >>> 0, 0x200);
      if (fn && !wallClockDirectHits.includes(fn)) wallClockDirectHits.push(fn);
    }
  }

  const wallClockCandidate =
    wallClockDirectHits[0] ??
    rtcCallers.find((a) => a >= 0x08110000 && a <= 0x081b0000) ??
    rtcCallers[0] ??
    0;

  return {
    natRefs,
    summaryNatRef,
    summaryTypeRef,
    sMonSummaryScreenPtr,
    topEwram,
    taskHandleInput,
    taskInputBls,
    changeSummaryPokemon,
    changePage,
    printSkillsPage,
    printSkillsTextFn,
    printInfoPage,
    convertIntAddr,
    printTextOnWindow,
    addTextPrinter4,
    internalSummaryHelpers,
    summaryBgCalls,
    loadPalette,
    loadPaletteCandidates,
    gMain,
    gTasks,
    gPaletteFade,
    topSummaryCalls,
    summaryWindowTemplates,
    rtcAnchor,
    gpioRefs,
    rtcCalcLocalTime,
    rtcCandidates,
    rtcSecsPerDayRefs,
    gSaveBlock2Ptr,
    gLocalTime,
    rtcCallers,
    wallClockDirectHits,
    wallClockCandidate,
  };
}

/**
 * Runs read-only deep dissection for FireRed (BPRS/BPRE) or Emerald (BPES/BPEE).
 */
export function dissectExpansionRom(
  bytes: Uint8Array,
  fileName: string,
  target: ExpansionTargetId
): ExpansionDissectionResult {
  const header = parseExpansionHeader(bytes, fileName);
  const freeSpaceBlocks = findFreeSpaceBlocks(bytes);
  const isFireRed = target === 'BPRS' || target === 'BPRE';
  const isSpanish = target === 'BPRS' || target === 'BPES';
  const baseName = fileName.replace(/\.(gba|bin)$/i, '');

  if (isFireRed) {
    // Reuse the verified pokefirered 29-symbol + Repel scanner in read-only mode
    const frAnalysis = analyzeLeafGreenRom(bytes, fileName, target);
    const s = frAnalysis.symbols;
    const rep = frAnalysis.repelSymbols;

    const checks: ExpansionCheckItem[] = [
      { label: 'gBaseStats + NatureTable + Types', addr: s.gBaseStats && s.gNatureStatTable && s.gNatureNamePointers && s.gTypeNames ? s.gBaseStats : 0, ok: Boolean(s.gBaseStats && s.gNatureStatTable && s.gNatureNamePointers && s.gTypeNames) },
      { label: 'GetMonData / ConvInt / PlaySE', addr: s.getMonData, ok: Boolean(s.getMonData && s.convertIntToDecimalString && s.playSE) },
      { label: 'Window API (window.o / bg.o)', addr: s.addWindow, ok: Boolean(s.addWindow && s.removeWindow && s.copyWindowToVram && s.fillWindowPixelRect && s.fillBgTilemapBufferRect0) },
      { label: 'LoadPalette + Sprites PS/EXP', addr: s.loadPalette, ok: Boolean(s.loadPalette && s.sHpBarSpritesPtr && s.sExpBarSpritesPtr) },
      { label: 'Task_HandleInput + ButtonA Hook', addr: s.buttonAHookAddr, ok: Boolean(s.summaryHandleInput && s.buttonAHookAddr && s.taskHandleInputExitAddr) },
      { label: 'UpdateRepelCounter (Repelentes)', addr: rep?.updateRepelCounterAddr ?? 0, ok: Boolean(rep?.ready) },
    ];

    const report = [
      `=== FIRERED DEEP ROM DISSECTION (pokefirered · READ-ONLY CALIBRATION) ===`,
      `ROM: ${header.gameCode} | Target: ${target} | Rev: ${header.version} | CRC32: ${header.crc32}`,
      `File: ${fileName} (${bytes.length} bytes) | Checksum: ${header.checksumValid ? 'OK' : 'INVALID'}`,
      `PokefireredScanner: ${s.patcherCalibrated ? '29/29 COMPATIBLE' : `MISSING (${s.missingPatchSymbols.join(', ')})`}`,
      '',
      frAnalysis.diagnosticSummary.replace(
        /^=== (LEAFGREEN|FIRERED) CALIBRATED ROM ANALYSIS \(pokefirered\) ===/,
        '--- Raw pokefirered Scanner Output ---'
      ),
    ].join('\n');

    return {
      target,
      edition: 'FIRERED',
      engine: 'pokefirered',
      header,
      freeSpaceBlocks,
      checks,
      readyCount: checks.filter((c) => c.ok).length,
      totalChecks: checks.length,
      diagnosticSummary: report,
      suggestedFileName: `${baseName}_dissection_${target}.txt`,
    };
  }

  // Pokémon Emerald (pokeemerald: BPES / BPEE) — Deep Dissector v3
  const tables = scanGen3UniversalTables(bytes, isSpanish);
  const anchor = scanEmeraldSummaryAnchor(bytes);
  const repelHoenn = scanRepelEngineSymbols(bytes, 'pokeruby');
  const repel = repelHoenn.ready ? repelHoenn : scanRepelEngineSymbols(bytes, 'pokefirered');
  const em = scanEmeraldDeepModule(bytes, tables, anchor.bestGetMonData);
  const wallClockLegacy = scanWallClockDissection(bytes, 0);

  const checks: ExpansionCheckItem[] = [
    { label: 'gBaseStats + NatureTable + Types', addr: tables.gBaseStats, ok: Boolean(tables.gBaseStats && tables.gNatureStatTable && tables.gNatureNamePointers && tables.gTypeNames) },
    { label: 'Summary Screen (sMonSummaryScreen + Input + ChangePage)', addr: em.taskHandleInput || em.sMonSummaryScreenPtr, ok: Boolean(em.sMonSummaryScreenPtr && em.taskHandleInput && em.changePage), detail: em.sMonSummaryScreenPtr ? `sMonSummary=${formatHex(em.sMonSummaryScreenPtr)}` : undefined },
    { label: 'PrintSkillsText + LoadPalette + GetMonData', addr: em.printSkillsTextFn || em.loadPalette, ok: Boolean(em.printSkillsTextFn && em.loadPalette && anchor.bestGetMonData) },
    { label: 'UpdateRepelCounter (Repelentes)', addr: repel.updateRepelCounterAddr, ok: repel.ready },
    { label: 'RtcCalcLocalTime + CB2_StartWallClock (RTC)', addr: em.wallClockCandidate || em.rtcCalcLocalTime, ok: Boolean(em.rtcCalcLocalTime && em.wallClockCandidate) },
  ];

  const lines: string[] = [
    `=== EMERALD DEEP ROM DISSECTION v3 (pokeemerald · READ-ONLY CALIBRATION) ===`,
    `ROM: ${header.gameCode} | Target: ${target} | Rev: ${header.version} | CRC32: ${header.crc32}`,
    `File: ${fileName} (${bytes.length} bytes) | Checksum: ${header.checksumValid ? 'OK' : 'INVALID'}`,
    `Tables: gBaseStats=${formatHex(tables.gBaseStats)} gNatureStatTable=${formatHex(tables.gNatureStatTable)} gNatureNamePointers=${formatHex(tables.gNatureNamePointers)} gTypeNames=${formatHex(tables.gTypeNames)}`,
    `CoreFuncs: GetMonData=${formatHex(anchor.bestGetMonData)} ConvInt=${formatHex(em.convertIntAddr)} LoadPalette=${formatHex(em.loadPalette)} (LoadPalCands=[${em.loadPaletteCandidates.map(formatHex).join(', ')}])`,
    `SummaryRAM: sMonSummaryScreenPtr=${formatHex(em.sMonSummaryScreenPtr)} gMain=${formatHex(em.gMain)} gTasks=${formatHex(em.gTasks)} gPaletteFade=${formatHex(em.gPaletteFade)}`,
    `SummaryFuncs: Task_HandleInput=${formatHex(em.taskHandleInput)} ChangeMon=${formatHex(em.changeSummaryPokemon)} ChangePage=${formatHex(em.changePage)} ExtractMon=${formatHex(em.printSkillsPage)} PrintSkillsText=${formatHex(em.printSkillsTextFn)} PrintInfoPage=${formatHex(em.printInfoPage)}`,
    `SummaryTextFuncs: PrintTextOnWindow=${formatHex(em.printTextOnWindow)} AddTextPrinter4=${formatHex(em.addTextPrinter4)} BgCalls=[${em.summaryBgCalls.map(formatHex).join(', ')}]`,
    `SummaryTopBLs: ${em.topSummaryCalls.join(', ')}`,
    `RepelEngine: ${repel.ready ? `READY (Update=${formatHex(repel.updateRepelCounterAddr)} VarGet=${formatHex(repel.varGetAddr)} VarSet=${formatHex(repel.varSetAddr)} Setup=${formatHex(repel.scriptContextSetupAddr)} Vanilla=${formatHex(repel.vanillaRepelScriptAddr)})` : `NOT READY (${repel.diagnosticNote})`}`,
    `EmeraldRTC: GPIO=${formatHex(em.rtcAnchor)} (all=[${em.gpioRefs.slice(0, 6).map(formatHex).join(', ')}]) RtcCalcLocalTime=${formatHex(em.rtcCalcLocalTime)} (cands=[${em.rtcCandidates.slice(0, 6).map(formatHex).join(', ')}]) 86400Refs=[${em.rtcSecsPerDayRefs.slice(0, 6).map(formatHex).join(', ')}]`,
    `EmeraldRtcRAM: gSaveBlock2Ptr=${formatHex(em.gSaveBlock2Ptr)} gLocalTime=${formatHex(em.gLocalTime)}`,
    `EmeraldRtcCallers: ${em.rtcCallers.slice(0, 16).map(formatHex).join(', ') || 'NONE'}`,
    `WallClockDirectHits: ${em.wallClockDirectHits.map(formatHex).join(', ') || 'NONE'} | Selected=${formatHex(em.wallClockCandidate)}`,
    `FreeSpace: ${freeSpaceBlocks.slice(0, 4).map((b) => `${formatHex(b.gbaAddress)}(${Math.round(b.sizeBytes / 1024)}KB)`).join(', ')}`,
  ];

  for (const wt of em.summaryWindowTemplates.slice(0, 6)) {
    lines.push(`WindowTemplates(${formatHex(wt.addr)}): ${wt.desc}`);
  }

  const dumpFn = (title: string, addr: number, count: number) => {
    if (addr < 0x08000000) return;
    lines.push('', `--- ASM: ${title} (${formatHex(addr)}) ---`);
    for (const ins of disassembleThumb(bytes, addr - 0x08000000, count)) {
      const cmt = ins.comment ? `  ; ${ins.comment}` : '';
      lines.push(`  ${formatHex(ins.address)}  ${ins.rawHex.padEnd(9)}  ${ins.mnemonic} ${ins.operands}${cmt}`);
    }
  };

  // 1. Summary Screen navigation, skills text printer, and helper wrappers
  dumpFn('ChangePage', em.changePage, 100);
  dumpFn('ChangeSummaryPokemon', em.changeSummaryPokemon, 60);
  dumpFn('PrintSkillsText', em.printSkillsTextFn, 110);
  dumpFn('PrintTextOnWindow', em.printTextOnWindow, 45);
  dumpFn('AddTextPrinterParameterized4', em.addTextPrinter4, 45);
  for (let i = 1; i < Math.min(em.internalSummaryHelpers.length, 5); i++) {
    dumpFn(`SummaryHelper_${i}`, em.internalSummaryHelpers[i], 35);
  }

  // 2. LoadPalette & bg.o & FillWindowPixelRect (window.o 0x080038A0..0x08003F00)
  dumpFn('LoadPalette', em.loadPalette, 35);
  for (const bgFn of em.summaryBgCalls.slice(0, 5)) {
    dumpFn(`BgCall_${formatHex(bgFn)}`, bgFn, 35);
  }

  lines.push('', '--- WINDOW.O EXTRA (0x080038A0..0x08003E80: ClearTilemap..FillRect..FillBuf) ---');
  for (let p = 0x0038a0; p < 0x003e80; p += 2) {
    if ((readU16(bytes, p) & 0xff00) !== 0xb500) continue;
    const snippet = disassembleThumb(bytes, p, 14)
      .map((ins) => `${ins.mnemonic} ${ins.operands}${ins.comment ? `[${ins.comment}]` : ''}`)
      .join(' ; ');
    lines.push(`  ${formatHex((0x08000000 + p) >>> 0)}: ${snippet}`);
  }

  lines.push('', '--- BG.O FUNCTIONS (0x08001800..0x08002400) ---');
  for (let p = 0x001800; p < 0x002400; p += 2) {
    if ((readU16(bytes, p) & 0xff00) !== 0xb500) continue;
    const snippet = disassembleThumb(bytes, p, 12)
      .map((ins) => `${ins.mnemonic} ${ins.operands}${ins.comment ? `[${ins.comment}]` : ''}`)
      .join(' ; ');
    lines.push(`  ${formatHex((0x08000000 + p) >>> 0)}: ${snippet}`);
  }

  // 3. Emerald RTC (rtc.o) & Bedroom Wall Clock (wallclock.o)
  dumpFn('RtcCalcLocalTime', em.rtcCalcLocalTime, 50);
  if (em.rtcCalcLocalTime >= 0x08000000) {
    // Also dump nearby rtc.o prologues (-0x180..+0x280) to capture RtcInitLocalTimeOffset / RtcCalcLocalTimeOffset
    const rtcScanStart = Math.max(0x010000, em.rtcCalcLocalTime - 0x08000000 - 0x180);
    const rtcScanEnd = Math.min(bytes.length - 0x20, em.rtcCalcLocalTime - 0x08000000 + 0x280);
    lines.push('', '--- RTC.O NEARBY PROLOGUES ---');
    for (let p = rtcScanStart; p < rtcScanEnd; p += 2) {
      if ((readU16(bytes, p) & 0xff00) !== 0xb500) continue;
      const snippet = disassembleThumb(bytes, p, 12)
        .map((ins) => `${ins.mnemonic} ${ins.operands}${ins.comment ? `[${ins.comment}]` : ''}`)
        .join(' ; ');
      lines.push(`  ${formatHex((0x08000000 + p) >>> 0)}: ${snippet}`);
    }
  } else if (em.rtcSecsPerDayRefs[0]) {
    const fallbackRtc = findEnclosingPrologue(bytes, em.rtcSecsPerDayRefs[0], 0x240);
    dumpFn('RtcFallback_86400', fallbackRtc, 60);
  }

  dumpFn('CB2_StartWallClock_Candidate', em.wallClockCandidate, 110);
  if (em.wallClockCandidate >= 0x08000000) {
    const wcStart = Math.max(0x040000, em.wallClockCandidate - 0x08000000 - 0x500);
    const wcEnd = Math.min(bytes.length - 0x20, em.wallClockCandidate - 0x08000000 + 0x700);
    lines.push('', '--- WALLCLOCK.O NEARBY PROLOGUES ---');
    for (let cur = wcStart; cur < wcEnd; cur += 2) {
      if ((readU16(bytes, cur) & 0xff00) !== 0xb500) continue;
      const snippet = disassembleThumb(bytes, cur, 10)
        .map((ins) => `${ins.mnemonic} ${ins.operands}${ins.comment ? `[${ins.comment}]` : ''}`)
        .join(' ; ');
      lines.push(`  ${formatHex((0x08000000 + cur) >>> 0)}: ${snippet}`);
    }
  }

  if (wallClockLegacy.symbols.ready) {
    lines.push('', ...wallClockLegacy.diagnosticLines);
  }

  return {
    target,
    edition: 'EMERALD',
    engine: 'pokeemerald',
    header,
    freeSpaceBlocks,
    checks,
    readyCount: checks.filter((c) => c.ok).length,
    totalChecks: checks.length,
    diagnosticSummary: lines.join('\n'),
    suggestedFileName: `${baseName}_dissection_v3_${target}.txt`,
  };
}
