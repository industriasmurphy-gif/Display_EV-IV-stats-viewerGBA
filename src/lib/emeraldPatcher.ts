/**
 * Native ARM7TDMI Thumb-1 Patcher for Pokémon Emerald (pokeemerald: BPES Spanish / BPEE English)
 *
 * Authentic Emerald Page 2 Visual Architecture:
 *  - Preserves native Emerald purple/lilac header bar ("HABIL. POKéMON" / "POKÉMON SKILLS" + page dots)
 *    and adds the crisp top-right red circle "(A) EV-IV" on BG0 (WinTop, transparent bg).
 *  - Preserves native Emerald aqua-green left portrait card (Nº, markings, live Pokémon sprite,
 *    Name, Poké Ball, Lv, gender) and seamlessly replaces "/SPECIES" with "NAT:<Nature>" + "FEL:<pct>%"
 *    (or Egg Hatch Steps) using exact native aqua fill (#9CDBA5) on WinLeft.
 *  - Renders the exact Emerald Page 2 right panel on WinMain (20x18 tiles = 160x144 px):
 *      - Native dark teal top strip (#006963) + 2px brown bevel (#4A4139) + Emerald purple bg (#7359D6)
 *      - Golden-yellow section tabs (#F8B800/#D08800) + olive-green rounded boxes (#CEDB7B) + cream cells (#F7FBEF)
 *      - Top dual cards: P. OCULTO / H. POWER & POTENCIA / POWER
 *      - Central CARACTERIS. / STATS table: ESTAD. | BS | EV | IV with red '+' / blue '-' AND nature-colored IVs
 *      - Bottom TOTALES / TOTALS card: TOTAL BS, TOTAL IV:, TOTAL EV: + red circle "(B) SALIR" / "(B) EXIT"
 *  - Optional modules: Egg IV Censor, Reusable Repels (B2W2 prompt), Auto-RTC Bedroom Wall Clock.
 *
 * Zero hardcoded ROM offsets — all addresses are resolved dynamically by emeraldRomEngine.ts.
 */

import { computeCrc32, formatHex } from './gbaRomEngine';
import { EmeraldAnalysisResult, EmeraldTargetId } from './emeraldRomEngine';
import { buildReusableRepelModule } from './reusableRepelEngine';
import { buildWallClockRtcModule } from './wallClockEngine';
import { buildTrainerCardSidModule } from './trainerCardSidEngine';
import { scanDaycareStepCounter } from './daycareStepScanner';

export interface EmeraldPatchOptions {
  target: EmeraldTargetId;
  freeSpaceAddress: number;
  enableEvIvScreen?: boolean;
  censorEggIv: boolean;
  enableReusableRepel?: boolean;
  enableAutoRtcClock?: boolean;
  enableTrainerCardSid?: boolean;
}

export interface EmeraldPatchResult {
  patchedRom: Uint8Array;
  ipsPatch: Uint8Array;
  payloadSize: number;
  payloadAddress: number;
  hookAddress: number;
  originalCrc32: string;
  patchedCrc32: string;
  outputFileName: string;
  verificationLog: string[];
}

function generateIpsPatch(original: Uint8Array, patched: Uint8Array): Uint8Array {
  const chunks: number[] = [0x50, 0x41, 0x54, 0x43, 0x48]; // "PATCH"
  const len = Math.min(original.length, patched.length);
  let i = 0;

  while (i < len) {
    if (original[i] === patched[i]) {
      i++;
      continue;
    }
    let start = i;
    while (i < len && i - start < 0xffff) {
      if (original[i] !== patched[i]) {
        i++;
      } else {
        let gap = 0;
        while (i + gap < len && gap <= 5 && original[i + gap] === patched[i + gap]) gap++;
        if (gap <= 5 && i + gap < len && i + gap - start < 0xffff) {
          i += gap;
        } else {
          break;
        }
      }
    }
    if (start === 0x454f46 && start > 0) start--;
    const size = i - start;
    chunks.push((start >>> 16) & 0xff, (start >>> 8) & 0xff, start & 0xff);
    chunks.push((size >>> 8) & 0xff, size & 0xff);
    for (let k = 0; k < size; k++) chunks.push(patched[start + k]);
  }

  chunks.push(0x45, 0x4f, 0x46); // "EOF"
  return new Uint8Array(chunks);
}

const GEN3_ENCODE_MAP: Record<string, number> = {
  ' ': 0x00,
  '0': 0xa1, '1': 0xa2, '2': 0xa3, '3': 0xa4, '4': 0xa5,
  '5': 0xa6, '6': 0xa7, '7': 0xa8, '8': 0xa9, '9': 0xaa,
  '!': 0xab, '?': 0xac, '.': 0xad, '-': 0xae, '/': 0xba,
  '+': 0x2e, '%': 0x5b, '(': 0x5c, ')': 0x5d, ':': 0xf0,
  A: 0xbb, B: 0xbc, C: 0xbd, D: 0xbe, E: 0xbf,
  F: 0xc0, G: 0xc1, H: 0xc2, I: 0xc3, J: 0xc4,
  K: 0xc5, L: 0xc6, M: 0xc7, N: 0xc8, O: 0xc9,
  P: 0xca, Q: 0xcb, R: 0xcc, S: 0xcd, T: 0xce,
  U: 0xcf, V: 0xd0, W: 0xd1, X: 0xd2, Y: 0xd3, Z: 0xd4,
  a: 0xd5, b: 0xd6, c: 0xd7, d: 0xd8, e: 0xd9,
  f: 0xda, g: 0xdb, h: 0xdc, i: 0xdd, j: 0xde,
  k: 0xdf, l: 0xe0, m: 0xe1, n: 0xe2, o: 0xe3,
  p: 0xe4, q: 0xe5, r: 0xe6, s: 0xe7, t: 0xe8,
  u: 0xe9, v: 0xea, w: 0xeb, x: 0xec, y: 0xed, z: 0xee,
  Á: 0x02, É: 0x06, Í: 0x5a, Ó: 0x0e, Ú: 0x12, Ñ: 0x14,
  á: 0x17, é: 0x1b, í: 0x6f, ó: 0x23, ú: 0x27, ñ: 0x29,
};

function encodeGen3Str(text: string): number[] {
  const bytes: number[] = [];
  for (const ch of text) {
    bytes.push(GEN3_ENCODE_MAP[ch] ?? 0x00);
  }
  bytes.push(0xff);
  return bytes;
}

/**
 * Crisp 5x7 proportional GBA pixel-art font (bits 4..0 = left..right pixels).
 * Covers digits 0-9, A-Z, Spanish accented Á É Í Ó Ú Ñ, and punctuation.
 */
interface GlyphDef {
  gen3Bytes: number[];
  advance: number;
  rows: [number, number, number, number, number, number, number];
}

const PIXEL_FONT_DEFS: GlyphDef[] = [
  // 0..9 (indices 0..9)
  { gen3Bytes: [0xa1], advance: 5, rows: [0x0c, 0x12, 0x12, 0x12, 0x12, 0x12, 0x0c] }, // 0
  { gen3Bytes: [0xa2], advance: 4, rows: [0x08, 0x18, 0x08, 0x08, 0x08, 0x08, 0x1c] }, // 1
  { gen3Bytes: [0xa3], advance: 5, rows: [0x0c, 0x12, 0x02, 0x04, 0x08, 0x10, 0x1e] }, // 2
  { gen3Bytes: [0xa4], advance: 5, rows: [0x1c, 0x02, 0x02, 0x0c, 0x02, 0x02, 0x1c] }, // 3
  { gen3Bytes: [0xa5], advance: 5, rows: [0x04, 0x0c, 0x14, 0x1e, 0x04, 0x04, 0x04] }, // 4
  { gen3Bytes: [0xa6], advance: 5, rows: [0x1e, 0x10, 0x1c, 0x02, 0x02, 0x12, 0x0c] }, // 5
  { gen3Bytes: [0xa7], advance: 5, rows: [0x0c, 0x10, 0x1c, 0x12, 0x12, 0x12, 0x0c] }, // 6
  { gen3Bytes: [0xa8], advance: 5, rows: [0x1e, 0x02, 0x02, 0x04, 0x08, 0x08, 0x08] }, // 7
  { gen3Bytes: [0xa9], advance: 5, rows: [0x0c, 0x12, 0x12, 0x0c, 0x12, 0x12, 0x0c] }, // 8
  { gen3Bytes: [0xaa], advance: 5, rows: [0x0c, 0x12, 0x12, 0x0e, 0x02, 0x04, 0x18] }, // 9
  // A..Z (indices 10..35)
  { gen3Bytes: [0xbb, 0xd5], advance: 5, rows: [0x0c, 0x12, 0x12, 0x1e, 0x12, 0x12, 0x12] }, // A (10)
  { gen3Bytes: [0xbc, 0xd6], advance: 5, rows: [0x1c, 0x12, 0x12, 0x1c, 0x12, 0x12, 0x1c] }, // B (11)
  { gen3Bytes: [0xbd, 0xd7], advance: 5, rows: [0x0c, 0x12, 0x10, 0x10, 0x10, 0x12, 0x0c] }, // C
  { gen3Bytes: [0xbe, 0xd8], advance: 5, rows: [0x1c, 0x12, 0x12, 0x12, 0x12, 0x12, 0x1c] }, // D
  { gen3Bytes: [0xbf, 0xd9], advance: 5, rows: [0x1e, 0x10, 0x10, 0x1c, 0x10, 0x10, 0x1e] }, // E
  { gen3Bytes: [0xc0, 0xda], advance: 5, rows: [0x1e, 0x10, 0x10, 0x1c, 0x10, 0x10, 0x10] }, // F
  { gen3Bytes: [0xc1, 0xdb], advance: 5, rows: [0x0e, 0x10, 0x10, 0x16, 0x12, 0x12, 0x0e] }, // G
  { gen3Bytes: [0xc2, 0xdc], advance: 5, rows: [0x12, 0x12, 0x12, 0x1e, 0x12, 0x12, 0x12] }, // H
  { gen3Bytes: [0xc3, 0xdd], advance: 4, rows: [0x1c, 0x08, 0x08, 0x08, 0x08, 0x08, 0x1c] }, // I
  { gen3Bytes: [0xc4, 0xde], advance: 5, rows: [0x0e, 0x04, 0x04, 0x04, 0x14, 0x14, 0x08] }, // J
  { gen3Bytes: [0xc5, 0xdf], advance: 5, rows: [0x12, 0x14, 0x18, 0x18, 0x14, 0x12, 0x12] }, // K
  { gen3Bytes: [0xc6, 0xe0], advance: 5, rows: [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1e] }, // L
  { gen3Bytes: [0xc7, 0xe1], advance: 6, rows: [0x11, 0x1b, 0x15, 0x11, 0x11, 0x11, 0x11] }, // M
  { gen3Bytes: [0xc8, 0xe2], advance: 5, rows: [0x12, 0x1a, 0x16, 0x12, 0x12, 0x12, 0x12] }, // N
  { gen3Bytes: [0xc9, 0xe3], advance: 5, rows: [0x0c, 0x12, 0x12, 0x12, 0x12, 0x12, 0x0c] }, // O
  { gen3Bytes: [0xca, 0xe4], advance: 5, rows: [0x1c, 0x12, 0x12, 0x1c, 0x10, 0x10, 0x10] }, // P
  { gen3Bytes: [0xcb, 0xe5], advance: 5, rows: [0x0c, 0x12, 0x12, 0x12, 0x16, 0x14, 0x0e] }, // Q
  { gen3Bytes: [0xcc, 0xe6], advance: 5, rows: [0x1c, 0x12, 0x12, 0x1c, 0x14, 0x12, 0x12] }, // R
  { gen3Bytes: [0xcd, 0xe7], advance: 5, rows: [0x0e, 0x10, 0x10, 0x0c, 0x02, 0x02, 0x1c] }, // S
  { gen3Bytes: [0xce, 0xe8], advance: 4, rows: [0x1c, 0x08, 0x08, 0x08, 0x08, 0x08, 0x08] }, // T
  { gen3Bytes: [0xcf, 0xe9], advance: 5, rows: [0x12, 0x12, 0x12, 0x12, 0x12, 0x12, 0x0c] }, // U
  { gen3Bytes: [0xd0, 0xea], advance: 5, rows: [0x12, 0x12, 0x12, 0x12, 0x12, 0x0c, 0x0c] }, // V
  { gen3Bytes: [0xd1, 0xeb], advance: 6, rows: [0x11, 0x11, 0x11, 0x15, 0x15, 0x1b, 0x11] }, // W
  { gen3Bytes: [0xd2, 0xec], advance: 5, rows: [0x12, 0x12, 0x0c, 0x0c, 0x0c, 0x12, 0x12] }, // X
  { gen3Bytes: [0xd3, 0xed], advance: 4, rows: [0x14, 0x14, 0x14, 0x08, 0x08, 0x08, 0x08] }, // Y
  { gen3Bytes: [0xd4, 0xee], advance: 5, rows: [0x1e, 0x02, 0x04, 0x08, 0x10, 0x10, 0x1e] }, // Z
  // Accented Spanish (indices 36..41)
  { gen3Bytes: [0x02, 0x17, 0x01, 0x16], advance: 5, rows: [0x04, 0x0c, 0x12, 0x1e, 0x12, 0x12, 0x12] }, // Á
  { gen3Bytes: [0x06, 0x1b, 0x05, 0x1a], advance: 5, rows: [0x04, 0x1e, 0x10, 0x1c, 0x10, 0x10, 0x1e] }, // É
  { gen3Bytes: [0x5a, 0x6f, 0x09, 0x1f], advance: 4, rows: [0x04, 0x1c, 0x08, 0x08, 0x08, 0x08, 0x1c] }, // Í
  { gen3Bytes: [0x0e, 0x23, 0x0d, 0x22], advance: 5, rows: [0x04, 0x0c, 0x12, 0x12, 0x12, 0x12, 0x0c] }, // Ó
  { gen3Bytes: [0x12, 0x27, 0x11, 0x26], advance: 5, rows: [0x04, 0x12, 0x12, 0x12, 0x12, 0x12, 0x0c] }, // Ú
  { gen3Bytes: [0x14, 0x29], advance: 5, rows: [0x0e, 0x00, 0x12, 0x1a, 0x16, 0x12, 0x12] }, // Ñ
  // Punctuation (indices 42..51)
  { gen3Bytes: [0xad], advance: 3, rows: [0x00, 0x00, 0x00, 0x00, 0x00, 0x10, 0x10] }, // . (42)
  { gen3Bytes: [0xf0], advance: 3, rows: [0x00, 0x10, 0x10, 0x00, 0x10, 0x10, 0x00] }, // : (43)
  { gen3Bytes: [0xae], advance: 5, rows: [0x00, 0x00, 0x00, 0x1e, 0x00, 0x00, 0x00] }, // - (44)
  { gen3Bytes: [0x2e], advance: 5, rows: [0x00, 0x08, 0x08, 0x1c, 0x08, 0x08, 0x00] }, // + (45)
  { gen3Bytes: [0x5b], advance: 6, rows: [0x19, 0x1a, 0x04, 0x04, 0x08, 0x13, 0x13] }, // % (46)
  { gen3Bytes: [0xac], advance: 5, rows: [0x0c, 0x12, 0x02, 0x04, 0x08, 0x00, 0x08] }, // ? (47)
  { gen3Bytes: [0xba], advance: 5, rows: [0x02, 0x02, 0x04, 0x08, 0x10, 0x10, 0x00] }, // / (48)
  { gen3Bytes: [0x5c], advance: 4, rows: [0x04, 0x08, 0x10, 0x10, 0x10, 0x08, 0x04] }, // ( (49)
  { gen3Bytes: [0x5d], advance: 4, rows: [0x10, 0x08, 0x04, 0x04, 0x04, 0x08, 0x10] }, // ) (50)
  { gen3Bytes: [0xab], advance: 3, rows: [0x10, 0x10, 0x10, 0x10, 0x10, 0x00, 0x10] }, // ! (51)
];

function buildFontTables(): {
  gen3ToGlyph: number[];
  glyphAdvances: number[];
  fontBitmaps: number[];
} {
  const gen3ToGlyph = new Array<number>(256).fill(0xff);
  const glyphAdvances: number[] = [];
  const fontBitmaps: number[] = [];
  PIXEL_FONT_DEFS.forEach((def, idx) => {
    glyphAdvances.push(def.advance);
    for (const r of def.rows) fontBitmaps.push(r & 0x1f);
    for (const b of def.gen3Bytes) gen3ToGlyph[b & 0xff] = idx;
  });
  return { gen3ToGlyph, glyphAdvances, fontBitmaps };
}

/**
 * Self-contained Thumb-1 assembler with automatic nearby literal pools and branch fixups.
 */
class EmeraldThumbAssembler {
  private buf: number[] = [];
  private labels = new Map<string, number>();
  private branchFixups: Array<{ offset: number; label: string; kind: 'b' | 'bcc' | 'bl'; cond?: number }> = [];
  private literalFixups: Array<{ offset: number; reg: number; value?: number; label?: string; labelThumb?: boolean }> = [];
  private poolEntries: Array<{ poolOffset: number; value?: number; label?: string; labelThumb?: boolean }> = [];
  private poolSkipCounter = 0;
  private baseAddr: number;

  constructor(baseAddr: number) {
    this.baseAddr = baseAddr >>> 0;
  }

  get size(): number {
    return this.buf.length;
  }

  label(name: string): void {
    this.labels.set(name, this.buf.length);
  }

  getLabelAddr(name: string): number {
    const off = this.labels.get(name);
    if (off === undefined) throw new Error(`Undefined Emerald label: ${name}`);
    return (this.baseAddr + off) >>> 0;
  }

  align4(): void {
    if ((this.buf.length & 1) !== 0) this.buf.push(0x00);
    if ((this.buf.length & 2) !== 0) this.emit16(0x46c0);
  }

  align4Data(): void {
    while ((this.buf.length & 3) !== 0) this.buf.push(0x00);
  }

  emit8(v: number): void { this.buf.push(v & 0xff); }
  emitBytes(arr: number[]): void { for (const b of arr) this.buf.push(b & 0xff); }
  emit16(v: number): void { this.buf.push(v & 0xff, (v >>> 8) & 0xff); }
  emit32(v: number): void { this.buf.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff); }

  nop(): void { this.emit16(0x46c0); }
  push(mask: number, lr = false): void { this.emit16(0xb400 | (lr ? 0x100 : 0) | (mask & 0xff)); }
  pop(mask: number, pc = false): void { this.emit16(0xbc00 | (pc ? 0x100 : 0) | (mask & 0xff)); }
  subSp(bytes: number): void {
    if ((bytes & 3) !== 0 || bytes < 0 || bytes > 508) throw new Error(`Invalid subSp(${bytes})`);
    this.emit16(0xb080 | (bytes >>> 2));
  }
  addSp(bytes: number): void {
    if ((bytes & 3) !== 0 || bytes < 0 || bytes > 508) throw new Error(`Invalid addSp(${bytes})`);
    this.emit16(0xb000 | (bytes >>> 2));
  }
  addRegSp(rd: number, bytes: number): void {
    if ((bytes & 3) !== 0 || bytes < 0 || bytes > 1020) throw new Error(`Invalid addRegSp(${bytes})`);
    this.emit16(0xa800 | ((rd & 7) << 8) | (bytes >>> 2));
  }
  movImm(rd: number, imm8: number): void { this.emit16(0x2000 | ((rd & 7) << 8) | (imm8 & 0xff)); }
  cmpImm(rn: number, imm8: number): void { this.emit16(0x2800 | ((rn & 7) << 8) | (imm8 & 0xff)); }
  addImm8(rd: number, imm8: number): void { this.emit16(0x3000 | ((rd & 7) << 8) | (imm8 & 0xff)); }
  subImm8(rd: number, imm8: number): void { this.emit16(0x3800 | ((rd & 7) << 8) | (imm8 & 0xff)); }
  movReg(rd: number, rs: number): void { this.emit16(0x1c00 | ((rs & 7) << 3) | (rd & 7)); }
  addReg(rd: number, rn: number, rm: number): void {
    this.emit16(0x1800 | ((rm & 7) << 6) | ((rn & 7) << 3) | (rd & 7));
  }
  subReg(rd: number, rn: number, rm: number): void {
    this.emit16(0x1a00 | ((rm & 7) << 6) | ((rn & 7) << 3) | (rd & 7));
  }
  lslImm(rd: number, rm: number, imm5: number): void {
    this.emit16(0x0000 | ((imm5 & 31) << 6) | ((rm & 7) << 3) | (rd & 7));
  }
  lsrImm(rd: number, rm: number, imm5: number): void {
    this.emit16(0x0800 | ((imm5 & 31) << 6) | ((rm & 7) << 3) | (rd & 7));
  }
  andReg(rd: number, rm: number): void { this.emit16(0x4000 | ((rm & 7) << 3) | (rd & 7)); }
  lslReg(rd: number, rm: number): void { this.emit16(0x4080 | ((rm & 7) << 3) | (rd & 7)); }
  lsrReg(rd: number, rm: number): void { this.emit16(0x40c0 | ((rm & 7) << 3) | (rd & 7)); }
  orrReg(rd: number, rm: number): void { this.emit16(0x4300 | ((rm & 7) << 3) | (rd & 7)); }
  mulReg(rd: number, rm: number): void { this.emit16(0x4340 | ((rm & 7) << 3) | (rd & 7)); }
  bicReg(rd: number, rm: number): void { this.emit16(0x4380 | ((rm & 7) << 3) | (rd & 7)); }
  negReg(rd: number, rm: number): void { this.emit16(0x4240 | ((rm & 7) << 3) | (rd & 7)); }
  cmpReg(rn: number, rm: number): void { this.emit16(0x4280 | ((rm & 7) << 3) | (rn & 7)); }
  bx(rm: number): void { this.emit16(0x4700 | ((rm & 15) << 3)); }

  ldrImm(rd: number, rn: number, bytes: number): void {
    this.emit16(0x6800 | (((bytes >>> 2) & 31) << 6) | ((rn & 7) << 3) | (rd & 7));
  }
  strImm(rd: number, rn: number, bytes: number): void {
    this.emit16(0x6000 | (((bytes >>> 2) & 31) << 6) | ((rn & 7) << 3) | (rd & 7));
  }
  ldrbImm(rd: number, rn: number, imm5: number): void {
    this.emit16(0x7800 | ((imm5 & 31) << 6) | ((rn & 7) << 3) | (rd & 7));
  }
  strbImm(rd: number, rn: number, imm5: number): void {
    this.emit16(0x7000 | ((imm5 & 31) << 6) | ((rn & 7) << 3) | (rd & 7));
  }
  ldrhImm(rd: number, rn: number, bytes: number): void {
    this.emit16(0x8800 | (((bytes >>> 1) & 31) << 6) | ((rn & 7) << 3) | (rd & 7));
  }
  strhImm(rd: number, rn: number, bytes: number): void {
    this.emit16(0x8000 | (((bytes >>> 1) & 31) << 6) | ((rn & 7) << 3) | (rd & 7));
  }
  ldrbReg(rd: number, rn: number, rm: number): void {
    this.emit16(0x5c00 | ((rm & 7) << 6) | ((rn & 7) << 3) | (rd & 7));
  }
  strbReg(rd: number, rn: number, rm: number): void {
    this.emit16(0x5400 | ((rm & 7) << 6) | ((rn & 7) << 3) | (rd & 7));
  }
  ldrsbReg(rd: number, rn: number, rm: number): void {
    this.emit16(0x5600 | ((rm & 7) << 6) | ((rn & 7) << 3) | (rd & 7));
  }
  ldrReg(rd: number, rn: number, rm: number): void {
    this.emit16(0x5800 | ((rm & 7) << 6) | ((rn & 7) << 3) | (rd & 7));
  }
  ldrSp(rd: number, bytes: number): void {
    this.emit16(0x9800 | ((rd & 7) << 8) | ((bytes >>> 2) & 0xff));
  }
  strSp(rd: number, bytes: number): void {
    this.emit16(0x9000 | ((rd & 7) << 8) | ((bytes >>> 2) & 0xff));
  }

  b(label: string): void {
    this.branchFixups.push({ offset: this.buf.length, label, kind: 'b' });
    this.emit16(0xe000);
  }
  bcc(cond: number, label: string): void {
    this.branchFixups.push({ offset: this.buf.length, label, kind: 'bcc', cond });
    this.emit16(0xd000 | ((cond & 15) << 8));
  }
  beq(label: string): void { this.bcc(0x0, label); }
  bne(label: string): void { this.bcc(0x1, label); }
  bcs(label: string): void { this.bcc(0x2, label); }
  bccLo(label: string): void { this.bcc(0x3, label); }
  bgt(label: string): void { this.bcc(0xc, label); }
  blt(label: string): void { this.bcc(0xb, label); }
  bl(label: string): void {
    this.branchFixups.push({ offset: this.buf.length, label, kind: 'bl' });
    this.emit16(0xf000);
    this.emit16(0xf800);
  }

  ldrLit(rd: number, value: number): void {
    this.literalFixups.push({ offset: this.buf.length, reg: rd & 7, value: value >>> 0 });
    this.emit16(0x4800 | ((rd & 7) << 8));
  }
  ldrLabel(rd: number, label: string, thumbBit = false): void {
    this.literalFixups.push({ offset: this.buf.length, reg: rd & 7, label, labelThumb: thumbBit });
    this.emit16(0x4800 | ((rd & 7) << 8));
  }
  callRom(addr: number): void {
    this.ldrLit(7, (addr | 1) >>> 0);
    this.bl('__bx_r7');
  }

  flushPool(emitSkipBranch = false): void {
    if (this.literalFixups.length === 0) return;
    let skipLabel: string | null = null;
    if (emitSkipBranch) {
      skipLabel = `__pool_skip_${this.poolSkipCounter++}`;
      this.b(skipLabel);
    }
    this.align4Data();
    const pending = this.literalFixups.splice(0, this.literalFixups.length);
    const valMap = new Map<number, number>();
    const lblMap = new Map<string, number>();

    for (const fix of pending) {
      let poolOff: number;
      if (fix.label !== undefined) {
        const key = `${fix.label}:${fix.labelThumb ? 1 : 0}`;
        const existing = lblMap.get(key);
        if (existing !== undefined) {
          poolOff = existing;
        } else {
          poolOff = this.buf.length;
          lblMap.set(key, poolOff);
          this.poolEntries.push({ poolOffset: poolOff, label: fix.label, labelThumb: fix.labelThumb });
          this.emit32(0);
        }
      } else {
        const v = fix.value!;
        const existing = valMap.get(v);
        if (existing !== undefined) {
          poolOff = existing;
        } else {
          poolOff = this.buf.length;
          valMap.set(v, poolOff);
          this.poolEntries.push({ poolOffset: poolOff, value: v });
          this.emit32(v);
        }
      }
      const pcAligned = (fix.offset + 4) & ~3;
      const disp = poolOff - pcAligned;
      if (disp < 0 || disp > 1020 || (disp & 3) !== 0) {
        throw new Error(`Emerald literal pool out of range at 0x${fix.offset.toString(16)} (disp=${disp})`);
      }
      const ins = 0x4800 | ((fix.reg & 7) << 8) | (disp >>> 2);
      this.buf[fix.offset] = ins & 0xff;
      this.buf[fix.offset + 1] = (ins >>> 8) & 0xff;
    }

    if (skipLabel !== null) {
      this.label(skipLabel);
    }
  }

  finalize(): Uint8Array {
    this.flushPool();

    for (const pe of this.poolEntries) {
      if (pe.label !== undefined) {
        const targetOff = this.labels.get(pe.label);
        if (targetOff === undefined) throw new Error(`Undefined Emerald label: ${pe.label}`);
        const addr = ((this.baseAddr + targetOff) | (pe.labelThumb ? 1 : 0)) >>> 0;
        this.buf[pe.poolOffset] = addr & 0xff;
        this.buf[pe.poolOffset + 1] = (addr >>> 8) & 0xff;
        this.buf[pe.poolOffset + 2] = (addr >>> 16) & 0xff;
        this.buf[pe.poolOffset + 3] = (addr >>> 24) & 0xff;
      }
    }

    for (const bf of this.branchFixups) {
      const targetOff = this.labels.get(bf.label);
      if (targetOff === undefined) throw new Error(`Undefined Emerald branch label: ${bf.label}`);
      const delta = targetOff - (bf.offset + 4);
      if (bf.kind === 'b') {
        if (delta < -2048 || delta > 2046 || (delta & 1) !== 0) {
          throw new Error(`B out of range to ${bf.label}: ${delta}`);
        }
        const ins = 0xe000 | ((delta >>> 1) & 0x07ff);
        this.buf[bf.offset] = ins & 0xff;
        this.buf[bf.offset + 1] = (ins >>> 8) & 0xff;
      } else if (bf.kind === 'bcc') {
        if (delta < -256 || delta > 254 || (delta & 1) !== 0) {
          throw new Error(`Bcc out of range to ${bf.label}: ${delta}`);
        }
        const ins = 0xd000 | (((bf.cond ?? 0) & 0xf) << 8) | ((delta >>> 1) & 0xff);
        this.buf[bf.offset] = ins & 0xff;
        this.buf[bf.offset + 1] = (ins >>> 8) & 0xff;
      } else {
        const hi = 0xf000 | ((delta >> 12) & 0x07ff);
        const lo = 0xf800 | ((delta >> 1) & 0x07ff);
        this.buf[bf.offset] = hi & 0xff;
        this.buf[bf.offset + 1] = (hi >>> 8) & 0xff;
        this.buf[bf.offset + 2] = lo & 0xff;
        this.buf[bf.offset + 3] = (lo >>> 8) & 0xff;
      }
    }

    this.align4Data();
    return new Uint8Array(this.buf);
  }
}

/**
 * Patches a verified clean Pokémon Emerald ROM (BPES Spanish or BPEE English).
 */
export function patchEmeraldRom(
  analysis: EmeraldAnalysisResult,
  options: EmeraldPatchOptions
): EmeraldPatchResult {
  const sym = analysis.symbols;
  if (!sym.patcherCalibrated) {
    throw new Error(
      `La ROM de Esmeralda no está calibrada (faltan: ${sym.missingPatchSymbols.join(', ')}).`
    );
  }

  const baseAddr = (options.freeSpaceAddress + 3) & ~3;
  const payloadFileOff = baseAddr - 0x08000000;
  if (payloadFileOff < 0x00600000 || payloadFileOff + 0x4000 > analysis.romBytes.length) {
    throw new Error(`Dirección de espacio libre fuera de rango: ${formatHex(baseAddr)}`);
  }

  const isSpanish = options.target === 'BPES';
  const daycareStep = sym.daycareStepCounter?.ready
    ? sym.daycareStepCounter
    : scanDaycareStepCounter(
        analysis.romBytes,
        'pokeemerald',
        sym.getMonData,
        analysis.trainerCardSidSymbols?.saveBlock2Addr
      );
  const a = new EmeraldThumbAssembler(baseAddr);

  // Palette 14 Color Indices — sampled bit-exact from live Pokémon Emerald Page 2 VRAM!
  const C_TRANS = 0;   // 0x0000: transparent
  const C_PURPLE = 1;  // 0x696E: #7359D6 exact native Emerald Skills purple right-panel background
  const C_BROWN = 2;   // 0x1D09: #4A4139 exact native Emerald 2px dark brown frame bevel
  const C_GOLD = 3;    // 0x02FF: #F8B800 golden-yellow section tab center
  const C_AMBER = 4;   // 0x021A: #D08800 warm amber section tab edges
  const C_OLIVE = 5;   // 0x3F79: #CEDB7B exact native Emerald Skills olive-green rounded card
  const C_DOLIVE = 6;  // 0x2EF5: #A8B858 subtle darker olive 1px table gridline divider
  const C_CREAM = 7;   // 0x77FE: #F7FBEF exact native Emerald Skills cream-white value box
  const C_WHITE = 8;   // 0x7FFF: #FFFFFF crisp white text & (A)/(B) circle letters
  const C_DARK = 9;    // 0x14A5: #282828 crisp dark charcoal value text
  const C_LGRAY = 10;  // 0x6318: #C6C6C6 soft light-gray text shadow on cream/lilac
  const C_SHD = 11;    // 0x318C: #636163 exact native Emerald text shadow on olive/gold/aqua
  const C_RED = 12;    // 0x14BE: #F02828 crisp red for (A) circle, (B) circle, '+', boosted IV
  const C_BLUE = 13;   // 0x7E24: #2088F8 crisp blue for '-', hindered IV
  const C_AQUA = 14;   // 0x5373: #9CDBA5 exact native Emerald left-panel aqua-green fill
  const C_TEAL = 15;   // 0x31A0: #006963 exact native Emerald top outer dark teal strip

  // Stack frame layout inside OpenEvIvOverlay (0x7C = 124 bytes; +20B push {r4-r7, lr} = 144B = 8B aligned!)
  const FRAME_SIZE = 0x7c;
  const SP_WINMAIN = 0x00;  // u32: right panel windowId (20x18 tiles)
  const SP_WINLEFT = 0x04;  // u32: left NAT/FEL patch windowId (10x2 tiles)
  const SP_WINTOP = 0x08;   // u32: top-right (A) EV-IV windowId (7x2 tiles)
  const SP_TASKID = 0x0c;   // u32: taskId
  const SP_MONPTR = 0x10;   // u32: &sMonSummaryScreen->currentMon
  const SP_SPECIES = 0x14;  // u32: species (1..411)
  const SP_NATURE = 0x18;   // u32: nature (0..24)
  const SP_ISEGG = 0x1c;    // u32: isEgg (0/1)
  const SP_CENSOR = 0x20;   // u32: isCensored (0/1)
  const SP_FELVAL = 0x24;   // u32: friendship % OR egg hatch steps
  const SP_TOTBS = 0x28;    // u32: total Base Stats
  const SP_TOTEV = 0x2c;    // u32: total EVs
  const SP_TOTIV = 0x30;    // u32: total IVs
  const SP_HPTYPE = 0x34;   // u32: HP type bits (0..63)
  const SP_HPPWR = 0x38;    // u32: HP power bits (0..63)
  const SP_NATMOD = 0x3c;   // u32: row nature modifier (-1, 0, +1)
  const SP_VISMASK = 0x40;  // u32: live BG0 static window visibility bitmask (windows 0..19)
  const SP_ROWY = 0x44;     // u32: StatLoop rowY (never held in r7 across callRom!)
  const SP_TMPTOP = 0x48;   // u32: temp WinTop ID to remove on close (0xFF if reusing persistent Page 2 badge)
  const SP_STRBUF = 0x4c;   // 48 bytes Gen3 string scratch buffer (0x4C..0x7B)

  // =========================================================================
  // 1. ENTRY HOOK: ButtonAHook (called from 10-byte veneer at buttonAHookAddr)
  // On entry: r4 = taskId, r5 = gMain. DO NOT clobber r4 or r5 on vanilla resume!
  // On vanilla resume (buttonAHookAddr + 10): only r0 = currPageIndex is needed!
  // =========================================================================
  a.label('ButtonAHook');
  a.ldrLit(0, sym.sMonSummaryScreenPtr);
  a.ldrImm(2, 0, 0); // r2 = sMonSummaryScreen
  a.ldrLit(1, 0x000040c0);
  a.addReg(0, 2, 1);
  a.ldrbImm(0, 0, 0); // r0 = currPageIndex (0=INFO, 1=SKILLS, 2=MOVES)

  a.cmpImm(0, 1); // PSS_PAGE_SKILLS?
  a.beq('HookOpenEvIv');

  a.cmpImm(0, 0); // PSS_PAGE_INFO?
  a.bne('HookVanillaResume'); // Page 2 (MOVES) -> vanilla inspect/switch moves!

  // On Page 0 (INFO), check sMonSummaryScreen->summary.isEgg (+0x74)
  a.movReg(3, 2);
  a.addImm8(3, 0x70);
  a.ldrbImm(3, 3, 4); // summary.isEgg
  a.cmpImm(3, 0);
  a.bne('HookOpenEvIv');

  a.label('HookVanillaResume');
  a.ldrLit(1, ((sym.buttonAHookAddr + 10) | 1) >>> 0);
  a.bx(1);

  a.label('HookOpenEvIv');
  a.movReg(0, 4); // r0 = taskId
  a.movImm(1, 0); // r1 = silent (0 = play SE_SELECT)
  a.bl('OpenEvIvOverlay');
  a.ldrLit(0, (sym.taskHandleInputExitAddr | 1) >>> 0);
  a.bx(0);

  a.label('__bx_r7');
  a.bx(7);

  a.flushPool();

  // =========================================================================
  // 1B. PAGE 2 PROMPT & AUTO-REOPEN HOOK: PromptSyncHook (8-byte veneer at promptHookAddr)
  // 1) Ensures red circle "(A) EV-IV" appears on Page 2 (HABIL. POKéMON / POKÉMON SKILLS)
  //    BEFORE pressing A, and cleanly frees it when switching to any other page.
  // 2) Checks gTasks[taskId].data[10] (+0x1C) == 0x5256 (armed by EvIvModalTask on D-Pad
  //    UP/DOWN) to silently reopen EV-IV right after ChangeSummaryPokemon completes!
  // Preserves exact vanilla Task_HandleInput registers (r4=taskId, r5=gMain, r2=0x80,
  // r1=gMain.newKeys, r0=newKeys&0x40) before jumping back to promptHookAddr + 8.
  // =========================================================================
  a.label('PromptSyncHook');
  a.movReg(0, 4); // r0 = taskId
  a.bl('SyncPage2EvIvPrompt');
  // Check gTasks[taskId].data[10] (+0x1C):
  //   0x5256 = STATE_REOPEN      (silently reopen EV-IV)
  //   0x5257 = STATE_FLIP_DOWN   (flip Page 1->0 via DPAD_LEFT, then switch +1)
  //   0x5258 = STATE_FLIP_UP     (flip Page 1->0 via DPAD_LEFT, then switch -1)
  //   0x5259 = STATE_SWITCH_DOWN (Page 0 ready -> ChangeSummaryPokemon(+1), then reopen)
  //   0x525A = STATE_SWITCH_UP   (Page 0 ready -> ChangeSummaryPokemon(-1), then reopen)
  a.lslImm(0, 4, 2);
  a.addReg(0, 0, 4);
  a.lslImm(0, 0, 3);
  a.ldrLit(1, sym.gTasks);
  a.addReg(2, 0, 1); // r2 = &gTasks[taskId]
  a.ldrhImm(0, 2, 0x1c);

  // Case 0x525B: STATE_REOPEN_NOW (after one-shot Egg->Normal DPAD_RIGHT flip) -> open unconditionally!
  a.ldrLit(1, 0x525b);
  a.cmpReg(0, 1);
  a.beq('PromptDoReopen');

  a.ldrLit(1, 0x5256);
  a.cmpReg(0, 1);
  a.bne('PromptChkFlipDown');
  // STATE_REOPEN: if we landed on a Normal Pokémon while on Page 0 (came from an Egg), flip back to Page 1 (SKILLS) once!
  a.ldrLit(3, sym.sMonSummaryScreenPtr);
  a.ldrImm(3, 3, 0);
  a.ldrLit(1, 0x000040c0);
  a.addReg(1, 3, 1);
  a.ldrbImm(1, 1, 0); // currPageIndex
  a.cmpImm(1, 0);
  a.bne('PromptDoReopen');
  a.movReg(1, 3);
  a.addImm8(1, 0x70);
  a.ldrbImm(1, 1, 4); // summary.isEgg (+0x74)
  a.cmpImm(1, 0);
  a.bne('PromptDoReopen'); // Still an Egg -> stay on Page 0!
  // Egg -> Normal Pokémon: arm one-shot 0x525B & inject DPAD_RIGHT (0x10) to restore Page 2 (HABIL. POKÉMON)!
  a.ldrLit(1, 0x525b);
  a.strhImm(1, 2, 0x1c);
  a.ldrLit(5, sym.gMain);
  a.movImm(0, 0x10); // DPAD_RIGHT
  a.strhImm(0, 5, 0x2e);
  a.strhImm(0, 5, 0x30);
  a.b('PromptResumeVanilla');

  a.label('PromptDoReopen');
  // Clear flag & silently reopen EV-IV overlay!
  a.movImm(0, 0);
  a.strhImm(0, 2, 0x1c);
  a.movReg(0, 4); // r0 = taskId
  a.movImm(1, 1); // r1 = silent (1 = skip duplicate SE_SELECT)
  a.bl('OpenEvIvOverlay');
  a.ldrLit(0, (sym.taskHandleInputExitAddr | 1) >>> 0);
  a.bx(0);

  a.label('PromptChkFlipDown');
  a.ldrLit(1, 0x5257);
  a.cmpReg(0, 1);
  a.bne('PromptChkFlipUp');
  a.ldrLit(1, 0x5259);
  a.strhImm(1, 2, 0x1c);
  a.b('PromptDoFlipP0');

  a.label('PromptChkFlipUp');
  a.ldrLit(1, 0x5258);
  a.cmpReg(0, 1);
  a.bne('PromptChkSwDown');
  a.ldrLit(1, 0x525a);
  a.strhImm(1, 2, 0x1c);

  a.label('PromptDoFlipP0');
  // Defensive: if already on Page 0, skip DPAD_LEFT and switch immediately
  a.ldrLit(0, sym.sMonSummaryScreenPtr);
  a.ldrImm(0, 0, 0);
  a.ldrLit(1, 0x000040c0);
  a.addReg(0, 0, 1);
  a.ldrbImm(0, 0, 0);
  a.cmpImm(0, 0);
  a.beq('PromptReloadForSw');
  // Inject synthetic DPAD_LEFT (0x20) -> vanilla ChangePage(taskId, -1) flips Page 1 -> Page 0 cleanly!
  a.ldrLit(5, sym.gMain);
  a.movImm(0, 0x20);
  a.strhImm(0, 5, 0x2e);
  a.strhImm(0, 5, 0x30);
  a.b('PromptResumeVanilla');

  a.label('PromptReloadForSw');
  a.ldrhImm(0, 2, 0x1c);

  a.label('PromptChkSwDown');
  a.ldrLit(1, 0x5259);
  a.cmpReg(0, 1);
  a.bne('PromptChkSwUp');
  a.ldrLit(1, 0x5256);
  a.strhImm(1, 2, 0x1c);
  a.movReg(0, 4);
  a.movImm(1, 1); // +1 (DPAD_DOWN)
  a.callRom(sym.changeSummaryPokemon);
  a.ldrLit(0, (sym.taskHandleInputExitAddr | 1) >>> 0);
  a.bx(0);

  a.label('PromptChkSwUp');
  a.ldrLit(1, 0x525a);
  a.cmpReg(0, 1);
  a.bne('PromptResumeVanilla');
  a.ldrLit(1, 0x5256);
  a.strhImm(1, 2, 0x1c);
  a.movReg(0, 4);
  a.movImm(1, 1);
  a.negReg(1, 1); // -1 (DPAD_UP)
  a.callRom(sym.changeSummaryPokemon);
  a.ldrLit(0, (sym.taskHandleInputExitAddr | 1) >>> 0);
  a.bx(0);

  a.label('PromptResumeVanilla');
  a.ldrLit(5, sym.gMain);
  a.movImm(2, 0x80); // DPAD_DOWN (live across Task_HandleInput)
  a.ldrhImm(1, 5, 0x2e); // gMain.newKeys
  a.movImm(0, 0x40); // DPAD_UP
  a.andReg(0, 1);
  a.ldrLit(3, ((sym.promptHookAddr + 8) | 1) >>> 0);
  a.bx(3);
  a.flushPool();

  // SyncPage2EvIvPrompt(r0 = taskId)
  // Uses gTasks[taskId].data[11] (+0x1E) = winTop + 1 (0 = not allocated).
  a.label('SyncPage2EvIvPrompt');
  a.push(0xf0, true); // push {r4-r7, lr} (20B)
  a.subSp(0x04);      // +4B = 24B (8-byte aligned)
  a.lslImm(0, 0, 24);
  a.lsrImm(4, 0, 24); // r4 = taskId

  // r5 = &gTasks[taskId]
  a.lslImm(0, 4, 2);
  a.addReg(0, 0, 4);
  a.lslImm(0, 0, 3);
  a.ldrLit(1, sym.gTasks);
  a.addReg(5, 0, 1);

  // Read live BG0 VRAM tile index at (tx=23, ty=0) -> r6
  a.ldrLit(0, 0x04000008); // REG_BG0CNT
  a.ldrhImm(0, 0, 0);
  a.lsrImm(0, 0, 8);
  a.movImm(1, 0x1f);
  a.andReg(0, 1);
  a.lslImm(0, 0, 11);
  a.ldrLit(1, 0x06000000);
  a.addReg(0, 0, 1);
  a.ldrhImm(6, 0, 46); // cell (23, 0) = offset 23 * 2 = 46
  a.lslImm(6, 6, 22);
  a.lsrImm(6, 6, 22); // r6 = entry & 0x03FF

  // Check currPageIndex == 1 (PSS_PAGE_SKILLS)
  a.ldrLit(0, sym.sMonSummaryScreenPtr);
  a.ldrImm(0, 0, 0);
  a.ldrLit(1, 0x000040c0);
  a.addReg(0, 0, 1);
  a.ldrbImm(0, 0, 0);
  a.cmpImm(0, 1);
  a.bne('SyncNotPage2');

  // On Page 2: fast-path exit if already allocated and visible (tile == 0x03BC)
  a.ldrhImm(0, 5, 0x1e); // data[11]
  a.cmpImm(0, 0);
  a.beq('SyncCreateTop');
  a.ldrLit(1, 0x03bc);
  a.cmpReg(6, 1);
  a.beq('SyncDone');
  // Already allocated, re-stamp tilemap + palette 14
  a.subImm8(0, 1);
  a.strSp(0, 0x00);
  a.ldrLabel(0, 'EmeraldCardPalette');
  a.movImm(1, 0xe0);
  a.movImm(2, 0x20);
  a.callRom(sym.loadPalette);
  a.ldrSp(0, 0x00);
  a.callRom(sym.putWindowTilemap);
  a.movImm(0, 0);
  a.callRom(sym.scheduleBgCopyTilemapToVram);
  a.b('SyncDone');

  a.label('SyncCreateTop');
  a.ldrLabel(0, 'EmeraldCardPalette');
  a.movImm(1, 0xe0);
  a.movImm(2, 0x20);
  a.callRom(sym.loadPalette);
  a.ldrLabel(0, 'WinTemplateTop');
  a.callRom(sym.addWindow);
  a.lslImm(0, 0, 24);
  a.lsrImm(0, 0, 24);
  a.strSp(0, 0x00);
  a.movReg(1, 0);
  a.addImm8(1, 1);
  a.strhImm(1, 5, 0x1e); // data[11] = winTop + 1
  a.movImm(1, 0x00);
  a.callRom(sym.fillWindowPixelBuffer);
  a.ldrSp(0, 0x00);
  a.movImm(1, 5);
  a.movImm(2, 2);
  a.bl('DrawRedAButton');
  a.ldrSp(0, 0x00);
  a.ldrLit(1, (5 << 8) | 21);
  a.ldrLit(2, (C_LGRAY << 8) | C_DARK);
  a.ldrLabel(3, 'StrEvIv');
  a.bl('DrawStr');
  a.ldrSp(0, 0x00);
  a.callRom(sym.putWindowTilemap);
  a.ldrSp(0, 0x00);
  a.movImm(1, 3); // COPYWIN_FULL
  a.callRom(sym.copyWindowToVram);
  a.movImm(0, 0);
  a.callRom(sym.scheduleBgCopyTilemapToVram);
  a.b('SyncDone');

  a.label('SyncNotPage2');
  a.ldrhImm(0, 5, 0x1e);
  a.cmpImm(0, 0);
  a.beq('SyncDone');
  a.subImm8(0, 1);
  a.strSp(0, 0x00);
  a.movImm(1, 0);
  a.strhImm(1, 5, 0x1e); // clear data[11]
  a.ldrLit(1, 0x03bc);
  a.cmpReg(6, 1);
  a.bne('SyncRemOnly');
  a.callRom(sym.clearWindowTilemap);
  a.movImm(0, 0);
  a.callRom(sym.scheduleBgCopyTilemapToVram);
  a.label('SyncRemOnly');
  a.ldrSp(0, 0x00);
  a.callRom(sym.removeWindow);

  a.label('SyncDone');
  a.addSp(0x04);
  a.pop(0xf0, true);
  a.flushPool();

  // =========================================================================
  // 2. MODAL TASK: EvIvModalTask(u8 taskId)
  // - A / B: removes our overlay windows cleanly, restores EVERY static window (0..19)
  //   captured in data[12..13] + dynamic windowIds[0..7], preserves the Page 2 (A) EV-IV
  //   badge, plays SE_SELECT, and hands control back to Task_HandleInput.
  // - DPAD_UP / DPAD_DOWN: performs the exact same clean BG0 restore, arms data[10]=0x5256,
  //   and calls native ChangeSummaryPokemon(taskId, ±1) so PromptSyncHook seamlessly reopens
  //   the EV-IV screen on the next/previous party Pokémon!
  // =========================================================================
  a.label('EvIvModalTask');
  a.push(0xf0, true); // push {r4-r7, lr} (20B)
  a.subSp(0x0c);      // +12B = 32B (8-byte aligned): [sp+0]=taskId, [sp+4]=switchDelta
  a.lslImm(0, 0, 24);
  a.lsrImm(4, 0, 24); // r4 = taskId
  a.strSp(4, 0x00);

  // Read gMain.newKeys -> r6
  a.ldrLit(0, sym.gMain);
  a.ldrhImm(6, 0, 0x2e);

  // Check A_BUTTON | B_BUTTON (0x03) -> exit (switchDelta = 0)
  a.movImm(0, 0x03);
  a.andReg(0, 6);
  a.cmpImm(0, 0);
  a.beq('ModalChkUp');
  a.movImm(0, 0);
  a.strSp(0, 0x04);
  a.b('ModalDoRestore');

  // Check DPAD_UP (0x40) -> previous Pokémon (switchDelta = 0xFF => -1)
  a.label('ModalChkUp');
  a.movImm(0, 0x40);
  a.andReg(0, 6);
  a.cmpImm(0, 0);
  a.beq('ModalChkDown');
  a.movImm(0, 0xff);
  a.strSp(0, 0x04);
  a.b('ModalDoRestore');

  // Check DPAD_DOWN (0x80) -> next Pokémon (switchDelta = 1 => +1)
  a.label('ModalChkDown');
  a.movImm(0, 0x80);
  a.andReg(0, 6);
  a.cmpImm(0, 0);
  a.bne('ModalDownHit');
  a.b('ModalReturn');
  a.label('ModalDownHit');
  a.movImm(0, 1);
  a.strSp(0, 0x04);

  a.label('ModalDoRestore');
  // Play SE_SELECT only on explicit A/B exit (ChangeSummaryPokemon plays its own switch sound)
  a.ldrSp(0, 0x04);
  a.cmpImm(0, 0);
  a.bne('ModalSkipSe');
  a.movImm(0, 5);
  a.callRom(sym.playSE);
  a.label('ModalSkipSe');

  // r5 = &gTasks[taskId] = gTasks + taskId * 40
  a.ldrSp(4, 0x00);
  a.lslImm(0, 4, 2);
  a.addReg(0, 0, 4);
  a.lslImm(0, 0, 3);
  a.ldrLit(1, sym.gTasks);
  a.addReg(5, 0, 1);

  // Clear stay-open flag data[10] (+0x1C) by default
  a.movImm(0, 0);
  a.strhImm(0, 5, 0x1c);

  // Unpack data[14] (+0x24): lo=winMain, hi=winLeft
  a.ldrhImm(6, 5, 0x24);
  // Remove winMain
  a.lslImm(0, 6, 24);
  a.lsrImm(0, 0, 24);
  a.push(0x01);
  a.callRom(sym.clearWindowTilemap);
  a.pop(0x01);
  a.callRom(sym.removeWindow);

  // Remove winLeft
  a.lsrImm(0, 6, 8);
  a.push(0x01);
  a.callRom(sym.clearWindowTilemap);
  a.pop(0x01);
  a.callRom(sym.removeWindow);

  // Check data[15] (+0x26): lo=tmpWinTop (0xFF when reusing persistent Page 2 badge)
  a.ldrhImm(0, 5, 0x26);
  a.lslImm(0, 0, 24);
  a.lsrImm(0, 0, 24);
  a.cmpImm(0, 32);
  a.bcs('ModalSkipTmpTop');
  a.push(0x01);
  a.callRom(sym.clearWindowTilemap);
  a.pop(0x01);
  a.callRom(sym.removeWindow);
  a.label('ModalSkipTmpTop');

  // Restore EVERY vanilla static window (0..19) that was visible before opening EV-IV!
  // Reconstruct 32-bit visibleMask from data[12] (+0x20) | (data[13] << 16) (+0x22)
  a.ldrhImm(6, 5, 0x20);
  a.ldrhImm(0, 5, 0x22);
  a.lslImm(0, 0, 16);
  a.orrReg(6, 0);
  a.movImm(4, 0);
  a.label('ModalVisLoop');
  a.movReg(0, 6);
  a.lsrReg(0, 4);
  a.movImm(1, 1);
  a.andReg(0, 1);
  a.cmpImm(0, 0);
  a.beq('ModalVisNext');
  a.movReg(0, 4);
  a.callRom(sym.putWindowTilemap);
  a.label('ModalVisNext');
  a.addImm8(4, 1);
  a.cmpImm(4, 20);
  a.bne('ModalVisLoop');

  // Restore vanilla BG0 dynamic page windows: sMonSummaryScreen->windowIds[0..7] (+0x40CB)
  a.ldrLit(0, sym.sMonSummaryScreenPtr);
  a.ldrImm(0, 0, 0);
  a.ldrLit(1, 0x000040cb);
  a.addReg(6, 0, 1);
  a.movImm(4, 0);

  a.label('ModalRestoreLoop');
  a.ldrbReg(0, 6, 4);
  a.cmpImm(0, 32);
  a.bcs('ModalRestoreNext');
  a.callRom(sym.putWindowTilemap);
  a.ldrbReg(0, 6, 4);
  a.movImm(1, 3); // COPYWIN_FULL
  a.callRom(sym.copyWindowToVram);

  a.label('ModalRestoreNext');
  a.addImm8(4, 1);
  a.cmpImm(4, 8);
  a.bne('ModalRestoreLoop');

  // Re-put persistent Page 2 (A) EV-IV badge if active (data[11] != 0)
  a.ldrhImm(0, 5, 0x1e);
  a.cmpImm(0, 0);
  a.beq('ModalCommitBg0');
  a.subImm8(0, 1);
  a.callRom(sym.putWindowTilemap);

  // ScheduleBgCopyTilemapToVram(0)
  a.label('ModalCommitBg0');
  a.movImm(0, 0);
  a.callRom(sym.scheduleBgCopyTilemapToVram);

  // Restore gTasks[taskId].func = Task_HandleInput | 1
  a.ldrLit(0, (sym.summaryHandleInput | 1) >>> 0);
  a.strImm(0, 5, 0);

  // If DPAD_UP or DPAD_DOWN was pressed:
  // - On Page 0 (Egg) OR on Page 1 when next slot is a Normal Pokémon: switch directly on current page!
  // - On Page 1 ONLY when next slot is an Egg: arm 0x5257/0x5258 to flip Page 1 -> Page 0 first!
  a.ldrSp(6, 0x04);
  a.cmpImm(6, 0);
  a.beq('ModalReturn');
  a.ldrLit(0, sym.sMonSummaryScreenPtr);
  a.ldrImm(0, 0, 0);
  a.ldrLit(1, 0x000040c0);
  a.addReg(0, 0, 1);
  a.ldrbImm(0, 0, 0);
  a.cmpImm(0, 0);
  a.beq('ModalDirectSwitch');
  a.movReg(0, 6); // switchDelta (1=Down, 0xFF=Up)
  a.bl('IsNextSlotEgg');
  a.cmpImm(0, 0);
  a.beq('ModalDirectSwitch');
  a.ldrLit(0, 0x5257); // STATE_FLIP_DOWN (Normal -> Egg)
  a.cmpImm(6, 1);
  a.beq('ModalArmFlip');
  a.ldrLit(0, 0x5258); // STATE_FLIP_UP (Normal -> Egg)
  a.label('ModalArmFlip');
  a.strhImm(0, 5, 0x1c);
  a.b('ModalReturn');
  a.label('ModalDirectSwitch');
  a.ldrLit(0, 0x5256);
  a.strhImm(0, 5, 0x1c);
  a.ldrSp(0, 0x00); // r0 = taskId
  a.movImm(1, 1);
  a.cmpImm(6, 1);
  a.beq('ModalCallChg');
  a.negReg(1, 1);   // r1 = -1 (DPAD_UP)
  a.label('ModalCallChg');
  a.callRom(sym.changeSummaryPokemon);

  a.label('ModalReturn');
  a.addSp(0x0c);
  a.pop(0xf0, true);
  a.flushPool();

  // Helper: IsNextSlotEgg(r0 = delta: 1=Down, 0xFF=Up) -> r0 = 1 if next non-empty slot is Egg, else 0
  // Uses verified monList (+0x00) & currentMon (+0x0C), checking (+0x40BD..+0x40BF) with self-healing
  // Party (stride=100, 0..5) and Box (stride=80, 0..29) (pid, otId) verification!
  a.align4();
  a.label('IsNextSlotEgg');
  a.push(0xf0, true); // push {r4-r7, lr} (20B)
  a.subSp(0x14);      // +20B => 40B (8-byte aligned)
  a.movImm(4, 1);
  a.cmpImm(0, 1);
  a.beq('EmEggDeltaOk');
  a.negReg(4, 4);     // r4 = -1
  a.label('EmEggDeltaOk');
  a.ldrLit(1, sym.sMonSummaryScreenPtr);
  a.ldrImm(0, 1, 0);  // r0 = *sMonSummaryScreenPtr
  a.ldrImm(5, 0, 0);  // r5 = monList (+0x00)
  a.lsrImm(1, 5, 24);
  a.cmpImm(1, 2);     // valid EWRAM ptr?
  a.bne('EmEggNo');
  a.movReg(7, 0);
  a.addImm8(7, 0x0c); // r7 = &currentMon (+0x0C) — no callRom before curIdx is resolved

  // Fast path: check (+0x40BD=isBoxMon, +0x40BE=curMonIndex, +0x40BF=maxMonIndex)
  a.ldrLit(1, 0x000040bd);
  a.addReg(1, 0, 1);
  a.ldrbImm(2, 1, 0); // isBoxMon
  a.ldrbImm(0, 1, 1); // curIdx
  a.ldrbImm(3, 1, 2); // maxIdx
  a.cmpImm(3, 0);
  a.beq('EmEggTryParty');
  a.cmpImm(3, 29);
  a.bgt('EmEggTryParty');
  a.cmpReg(0, 3);
  a.bgt('EmEggTryParty');
  a.movImm(6, 100);
  a.cmpImm(2, 0);
  a.beq('EmEggFastStride');
  a.movImm(6, 80);
  a.label('EmEggFastStride');
  a.strSp(3, 0x04);   // maxIdx
  a.movReg(1, 0);
  a.mulReg(1, 6);
  a.addReg(1, 5, 1);
  a.ldrImm(2, 1, 0);
  a.ldrImm(3, 7, 0);
  a.cmpReg(2, 3);
  a.bne('EmEggTryParty');
  a.ldrImm(2, 1, 4);
  a.ldrImm(3, 7, 4);
  a.cmpReg(2, 3);
  a.beq('EmEggHaveCur');

  // Self-healing fallback 1: scan Party (stride=100, 0..5)
  a.label('EmEggTryParty');
  a.movImm(6, 100);
  a.movImm(1, 5);
  a.strSp(1, 0x04);
  a.movImm(0, 0);
  a.label('EmEggPartyLoop');
  a.cmpImm(0, 5);
  a.bgt('EmEggTryBox');
  a.movReg(1, 0);
  a.mulReg(1, 6);
  a.addReg(1, 5, 1);
  a.ldrImm(2, 1, 0);
  a.ldrImm(3, 7, 0);
  a.cmpReg(2, 3);
  a.bne('EmEggPartyNext');
  a.ldrImm(2, 1, 4);
  a.ldrImm(3, 7, 4);
  a.cmpReg(2, 3);
  a.beq('EmEggHaveCur');
  a.label('EmEggPartyNext');
  a.addImm8(0, 1);
  a.b('EmEggPartyLoop');

  // Self-healing fallback 2: scan Box (stride=80, 0..29)
  a.label('EmEggTryBox');
  a.movImm(6, 80);
  a.movImm(1, 29);
  a.strSp(1, 0x04);
  a.movImm(0, 0);
  a.label('EmEggBoxLoop');
  a.cmpImm(0, 29);
  a.bgt('EmEggNo');
  a.movReg(1, 0);
  a.mulReg(1, 6);
  a.addReg(1, 5, 1);
  a.ldrImm(2, 1, 0);
  a.ldrImm(3, 7, 0);
  a.cmpReg(2, 3);
  a.bne('EmEggBoxNext');
  a.ldrImm(2, 1, 4);
  a.ldrImm(3, 7, 4);
  a.cmpReg(2, 3);
  a.beq('EmEggHaveCur');
  a.label('EmEggBoxNext');
  a.addImm8(0, 1);
  a.b('EmEggBoxLoop');

  // Step around 0..maxIdx (Emerald wraps both Party and PC Box!)
  a.label('EmEggHaveCur');
  a.strSp(0, 0x00); // curIdx
  a.strSp(0, 0x08); // idx
  a.label('EmEggStepLoop');
  a.ldrSp(0, 0x08);
  a.addReg(0, 0, 4); // idx += delta
  a.ldrSp(1, 0x04);  // maxIdx
  a.cmpImm(0, 0);
  a.blt('EmEggUnder');
  a.cmpReg(0, 1);
  a.bgt('EmEggOver');
  a.b('EmEggInRange');
  a.label('EmEggUnder');
  a.movReg(0, 1);    // wrap to maxIdx
  a.b('EmEggInRange');
  a.label('EmEggOver');
  a.movImm(0, 0);    // wrap to 0
  a.label('EmEggInRange');
  a.ldrSp(1, 0x00);  // curIdx
  a.cmpReg(0, 1);
  a.beq('EmEggNo');
  a.strSp(0, 0x08);  // save idx
  a.mulReg(0, 6);
  a.addReg(0, 5, 0);
  a.strSp(0, 0x0c);  // elemPtr
  a.movImm(1, 11);   // MON_DATA_SPECIES
  a.movImm(2, 0);
  a.callRom(sym.getMonData);
  a.cmpImm(0, 0);
  a.beq('EmEggStepLoop');
  a.ldrSp(0, 0x0c);
  a.movImm(1, 45);   // MON_DATA_IS_EGG
  a.movImm(2, 0);
  a.callRom(sym.getMonData);
  a.cmpImm(0, 0);
  a.beq('EmEggNo');
  a.movImm(0, 1);
  a.b('EmEggRet');
  a.label('EmEggNo');
  a.movImm(0, 0);
  a.label('EmEggRet');
  a.addSp(0x14);
  a.pop(0xf0, true);
  a.flushPool();

  // =========================================================================
  // 3. EWRAM 4BPP PIXEL & 5x7 PROPORTIONAL FONT HELPERS (over gWindows[winId].tileData)
  // =========================================================================

  // PutPixel(r0=winId, r1=px, r2=py, r3=color)
  // Writes directly into gWindows[winId].tileData (EWRAM 4bpp tile buffer) — 100% safe!
  a.label('PutPixel');
  a.push(0xf0, false); // push {r4-r7}
  // r4 = &gWindows[winId] = gWindows + winId * 12
  a.lslImm(4, 0, 1);
  a.addReg(4, 4, 0);
  a.lslImm(4, 4, 2);
  a.ldrLit(5, sym.gWindows);
  a.addReg(4, 4, 5);
  a.ldrbImm(5, 4, 3);  // r5 = width in tiles
  a.lslImm(6, 5, 3);   // r6 = width in px
  a.cmpReg(1, 6);
  a.bcs('PpExit');
  a.ldrbImm(6, 4, 4);  // r6 = height in tiles
  a.lslImm(6, 6, 3);   // r6 = height in px
  a.cmpReg(2, 6);
  a.bcs('PpExit');
  a.ldrImm(4, 4, 8);   // r4 = tileData pointer (EWRAM)
  // tileIdx = (py >> 3) * wTiles + (px >> 3)
  a.lsrImm(6, 2, 3);
  a.mulReg(6, 5);
  a.lsrImm(7, 1, 3);
  a.addReg(6, 6, 7);
  // byteOff = (tileIdx << 5) + ((py & 7) << 2) + ((px & 7) >> 1)
  a.lslImm(6, 6, 5);
  a.movImm(7, 7);
  a.andReg(7, 2);
  a.lslImm(7, 7, 2);
  a.addReg(6, 6, 7);
  a.movImm(7, 7);
  a.andReg(7, 1);
  a.lsrImm(7, 7, 1);
  a.addReg(6, 6, 7);
  a.addReg(4, 4, 6);   // r4 = target byte ptr
  a.ldrbImm(5, 4, 0);
  a.movImm(6, 1);
  a.andReg(6, 1);      // odd pixel?
  a.cmpImm(6, 0);
  a.bne('PpOdd');
  a.movImm(6, 0x0f);
  a.bicReg(5, 6);
  a.andReg(3, 6);
  a.orrReg(5, 3);
  a.b('PpStore');
  a.label('PpOdd');
  a.movImm(6, 0xf0);
  a.bicReg(5, 6);
  a.lslImm(3, 3, 4);
  a.orrReg(5, 3);
  a.label('PpStore');
  a.strbImm(5, 4, 0);
  a.label('PpExit');
  a.pop(0xf0, false);
  a.bx(14);

  // FillRect(r0=winId, r1=fillColor, r2=(y<<8)|x, r3=(h<<8)|w)
  // Calls native FillWindowPixelRect(winId, fillColor, x, y, w, h)
  a.label('FillRect');
  a.push(0x90, true); // push {r4, r7, lr} (12B)
  a.subSp(0x0c);      // +12B = 24B (8-byte aligned)
  a.lslImm(4, 3, 24);
  a.lsrImm(4, 4, 24);
  a.strSp(4, 0x00);   // arg4 = w
  a.lsrImm(4, 3, 8);
  a.strSp(4, 0x04);   // arg5 = h
  a.lsrImm(3, 2, 8);  // r3 = y
  a.lslImm(2, 2, 24);
  a.lsrImm(2, 2, 24); // r2 = x
  a.callRom(sym.fillWindowPixelRect);
  a.addSp(0x0c);
  a.pop(0x90, true);

  // DrawRoundedBox(r0=winId, r1=color, r2=(y<<8)|x, r3=(h<<8)|w) -> 1px chamfered rounded rect
  a.label('DrawRoundedBox');
  a.push(0xf0, true);
  a.movReg(4, 0);
  a.movReg(5, 1);
  a.movReg(6, 2);
  a.movReg(7, 3);
  // (x+1, y, w-2, h)
  a.movReg(2, 6);
  a.addImm8(2, 1);
  a.movReg(3, 7);
  a.subImm8(3, 2);
  a.bl('FillRect');
  // (x, y+1, w, h-2)
  a.movReg(0, 4);
  a.movReg(1, 5);
  a.movImm(2, 1);
  a.lslImm(2, 2, 8);
  a.addReg(2, 6, 2);
  a.movImm(3, 2);
  a.lslImm(3, 3, 8);
  a.subReg(3, 7, 3);
  a.bl('FillRect');
  a.pop(0xf0, true);

  // DrawGoldTab(r0=winId, r1=(y<<8)|x, r2=(h<<8)|w) -> Golden-yellow tab with amber outer edges!
  a.label('DrawGoldTab');
  a.push(0x70, true); // push {r4-r6, lr}
  a.movReg(4, 0);
  a.movReg(5, 1);
  a.movReg(6, 2);
  // Amber outer edges (full width)
  a.movImm(1, C_AMBER);
  a.movReg(2, 5);
  a.movReg(3, 6);
  a.bl('FillRect');
  // Bright gold center (x+2, y, w-4, h)
  a.movReg(0, 4);
  a.movImm(1, C_GOLD);
  a.movReg(2, 5);
  a.addImm8(2, 2);
  a.movReg(3, 6);
  a.subImm8(3, 4);
  a.bl('FillRect');
  a.pop(0x70, true);

  a.flushPool();

  // DrawGlyph(r0=winId, r1=(y<<8)|x, r2=(shadowCol<<8)|fgCol, r3=glyphIdx)
  // Crisp 5x7 pixel-art glyph (pass 0 = shadow at +1,+1 if shadowCol!=0xFF, pass 1 = fg at +0,+0)
  a.label('DrawGlyph');
  a.push(0xf0, true); // push {r4-r7, lr} (20B)
  a.subSp(0x14);      // +20B = 40B (8B aligned)
  a.strSp(0, 0x00);   // winId
  a.lslImm(4, 1, 24);
  a.lsrImm(4, 4, 24);
  a.strSp(4, 0x04);   // baseX
  a.lsrImm(4, 1, 8);
  a.strSp(4, 0x08);   // baseY
  a.strSp(2, 0x0c);   // (shadow<<8)|fg
  // glyphPtr = FontBitmaps + glyphIdx * 7
  a.movImm(0, 7);
  a.mulReg(3, 0);
  a.ldrLabel(0, 'FontBitmaps');
  a.addReg(0, 0, 3);
  a.strSp(0, 0x10);   // glyphPtr

  a.movImm(7, 0); // pass = 0 (shadow), 1 (fg)
  a.label('DgPass');
  a.ldrSp(2, 0x0c);
  a.cmpImm(7, 0);
  a.bne('DgUseFg');
  a.lsrImm(2, 2, 8);
  a.cmpImm(2, 0xff);
  a.beq('DgNextPass');
  a.b('DgHaveCol');
  a.label('DgUseFg');
  a.movImm(0, 0xff);
  a.andReg(2, 0);
  a.label('DgHaveCol');
  a.movReg(6, 2); // r6 = drawColor
  a.movImm(4, 0); // row = 0..6
  a.label('DgRow');
  a.ldrSp(0, 0x10);
  a.ldrbReg(5, 0, 4); // rowBits
  a.cmpImm(5, 0);
  a.beq('DgNextRow');
  a.movImm(3, 0); // col = 0..4
  a.label('DgCol');
  a.movImm(0, 4);
  a.subReg(0, 0, 3);
  a.movReg(1, 5);
  a.lsrReg(1, 0);
  a.movImm(0, 1);
  a.andReg(1, 0);
  a.cmpImm(1, 0);
  a.beq('DgNextCol');
  // Plot pixel at (baseX + col + (pass==0?1:0), baseY + row + (pass==0?1:0))
  a.ldrSp(1, 0x04);
  a.addReg(1, 1, 3);
  a.ldrSp(2, 0x08);
  a.addReg(2, 2, 4);
  a.cmpImm(7, 0);
  a.bne('DgNoShdOff');
  a.addImm8(1, 1);
  a.addImm8(2, 1);
  a.label('DgNoShdOff');
  a.ldrSp(0, 0x00); // winId
  a.push(0x08);     // save col (r3)
  a.movReg(3, 6);   // color
  a.bl('PutPixel');
  a.pop(0x08);
  a.label('DgNextCol');
  a.addImm8(3, 1);
  a.cmpImm(3, 5);
  a.bccLo('DgCol');
  a.label('DgNextRow');
  a.addImm8(4, 1);
  a.cmpImm(4, 7);
  a.bccLo('DgRow');
  a.label('DgNextPass');
  a.addImm8(7, 1);
  a.cmpImm(7, 2);
  a.bccLo('DgPass');
  a.addSp(0x14);
  a.pop(0xf0, true);

  // DrawStr(r0=winId, r1=(y<<8)|x, r2=(shadowCol<<8)|fgCol, r3=gen3StrPtr) -> returns r0=finalX
  a.label('DrawStr');
  a.push(0xf0, true); // push {r4-r7, lr} (20B)
  a.subSp(0x0c);      // +12B = 32B (8B aligned)
  a.strSp(0, 0x00);   // winId
  // Cache maxX = gWindows[winId].width * 8 - 6 for clip safety
  a.lslImm(4, 0, 1);
  a.addReg(4, 4, 0);
  a.lslImm(4, 4, 2);
  a.ldrLit(5, sym.gWindows);
  a.addReg(4, 4, 5);
  a.ldrbImm(4, 4, 3);
  a.lslImm(4, 4, 3);
  a.strSp(4, 0x04);   // maxPx = width * 8
  a.movImm(4, 0xff);
  a.andReg(4, 1);     // r4 = curX
  a.lsrImm(5, 1, 8);  // r5 = y
  a.movReg(6, 2);     // r6 = colors
  a.movReg(7, 3);     // r7 = strPtr

  a.label('DsLoop');
  a.ldrbImm(0, 7, 0);
  a.cmpImm(0, 0xff);
  a.beq('DsDone');
  a.addImm8(7, 1);
  a.cmpImm(0, 0x00); // space
  a.bne('DsNotSpace');
  a.addImm8(4, 3);
  a.b('DsLoop');
  a.label('DsNotSpace');
  // Safety clip: stop if curX + 6 > maxPx
  a.ldrSp(1, 0x04);
  a.movReg(2, 4);
  a.addImm8(2, 6);
  a.cmpReg(2, 1);
  a.bcs('DsDone');
  a.ldrLabel(1, 'Gen3ToGlyph');
  a.ldrbReg(3, 1, 0); // glyphIdx
  a.cmpImm(3, 0xff);
  a.beq('DsLoop');
  a.push(0x08); // save glyphIdx
  a.ldrSp(0, 0x04); // winId (offset +4 due to push r3!)
  a.lslImm(1, 5, 8);
  a.orrReg(1, 4);
  a.movReg(2, 6);
  a.bl('DrawGlyph');
  a.pop(0x08);
  a.ldrLabel(1, 'GlyphAdvances');
  a.ldrbReg(0, 1, 3);
  a.addReg(4, 4, 0);
  a.b('DsLoop');
  a.label('DsDone');
  a.movReg(0, 4);
  a.addSp(0x0c);
  a.pop(0xf0, true);

  // DrawNumRight(r0=winId, r1=(y<<8)|rightX, r2=(shadowCol<<8)|fgCol, r3=value)
  a.label('DrawNumRight');
  a.push(0xf0, true); // push {r4-r7, lr} (20B)
  a.subSp(0x14);      // 20B (0x00..0x0F = temp str buf, 0x10 = winId)
  a.strSp(0, 0x10);
  a.movImm(4, 0xff);
  a.andReg(4, 1);     // r4 = rightX
  a.lsrImm(5, 1, 8);  // r5 = y
  a.movReg(6, 2);     // r6 = colors
  // ConvertIntToDecimalStringN(sp+0, value, LEFT_ALIGN=0, 5)
  a.addRegSp(0, 0x00);
  a.movReg(1, 3);
  a.movImm(2, 0);
  a.movImm(3, 5);
  a.callRom(sym.convertIntToDecimalString);
  // Measure exact pixel width of converted decimal string
  a.addRegSp(7, 0x00);
  a.movImm(3, 0); // totalWidth
  a.label('DnrWLoop');
  a.ldrbImm(0, 7, 0);
  a.cmpImm(0, 0xff);
  a.beq('DnrWDone');
  a.addImm8(7, 1);
  a.ldrLabel(1, 'Gen3ToGlyph');
  a.ldrbReg(0, 1, 0);
  a.cmpImm(0, 0xff);
  a.beq('DnrWLoop');
  a.ldrLabel(1, 'GlyphAdvances');
  a.ldrbReg(0, 1, 0);
  a.addReg(3, 3, 0);
  a.b('DnrWLoop');
  a.label('DnrWDone');
  a.subReg(4, 4, 3); // startX = rightX - width
  a.ldrSp(0, 0x10);  // winId
  a.lslImm(1, 5, 8);
  a.orrReg(1, 4);
  a.movReg(2, 6);
  a.addRegSp(3, 0x00);
  a.bl('DrawStr');
  a.addSp(0x14);
  a.pop(0xf0, true);

  // DrawRedAButton(r0=winId, r1=x, r2=y) -> crisp 12x12 Red Circle with White 'A'
  a.label('DrawRedAButton');
  a.push(0x70, true); // push {r4-r6, lr}
  a.movReg(4, 0);     // winId
  a.movReg(5, 1);     // x
  a.movReg(6, 2);     // y
  // (x+4, y, 4, 12)
  a.movReg(0, 4); a.movImm(1, C_RED);
  a.lslImm(2, 6, 8); a.orrReg(2, 5); a.addImm8(2, 4);
  a.ldrLit(3, (12 << 8) | 4); a.bl('FillRect');
  // (x+2, y+1, 8, 10)
  a.movReg(0, 4); a.movImm(1, C_RED);
  a.movReg(2, 6); a.addImm8(2, 1); a.lslImm(2, 2, 8); a.orrReg(2, 5); a.addImm8(2, 2);
  a.ldrLit(3, (10 << 8) | 8); a.bl('FillRect');
  // (x+1, y+2, 10, 8)
  a.movReg(0, 4); a.movImm(1, C_RED);
  a.movReg(2, 6); a.addImm8(2, 2); a.lslImm(2, 2, 8); a.orrReg(2, 5); a.addImm8(2, 1);
  a.ldrLit(3, (8 << 8) | 10); a.bl('FillRect');
  // (x, y+4, 12, 4)
  a.movReg(0, 4); a.movImm(1, C_RED);
  a.movReg(2, 6); a.addImm8(2, 4); a.lslImm(2, 2, 8); a.orrReg(2, 5);
  a.ldrLit(3, (4 << 8) | 12); a.bl('FillRect');
  // White 'A' (glyph 10) at (x+4, y+3) with no shadow (0xFF)
  a.movReg(0, 4);
  a.movReg(1, 6); a.addImm8(1, 3); a.lslImm(1, 1, 8); a.orrReg(1, 5); a.addImm8(1, 4);
  a.ldrLit(2, (0xff << 8) | C_WHITE);
  a.movImm(3, 10);
  a.bl('DrawGlyph');
  a.pop(0x70, true);

  // DrawRedBButton(r0=winId, r1=x, r2=y) -> crisp 9x9 Red Circle with White 'B' (matches top-right red A!)
  a.label('DrawRedBButton');
  a.push(0x70, true); // push {r4-r6, lr}
  a.movReg(4, 0);     // winId
  a.movReg(5, 1);     // x
  a.movReg(6, 2);     // y
  // (x+2, y, 5, 9)
  a.movReg(0, 4); a.movImm(1, C_RED);
  a.lslImm(2, 6, 8); a.orrReg(2, 5); a.addImm8(2, 2);
  a.ldrLit(3, (9 << 8) | 5); a.bl('FillRect');
  // (x+1, y+1, 7, 7)
  a.movReg(0, 4); a.movImm(1, C_RED);
  a.movReg(2, 6); a.addImm8(2, 1); a.lslImm(2, 2, 8); a.orrReg(2, 5); a.addImm8(2, 1);
  a.ldrLit(3, (7 << 8) | 7); a.bl('FillRect');
  // (x, y+2, 9, 5)
  a.movReg(0, 4); a.movImm(1, C_RED);
  a.movReg(2, 6); a.addImm8(2, 2); a.lslImm(2, 2, 8); a.orrReg(2, 5);
  a.ldrLit(3, (5 << 8) | 9); a.bl('FillRect');
  // White 'B' (glyph 11) at (x+3, y+1) with no shadow (0xFF)
  a.movReg(0, 4);
  a.movReg(1, 6); a.addImm8(1, 1); a.lslImm(1, 1, 8); a.orrReg(1, 5); a.addImm8(1, 3);
  a.ldrLit(2, (0xff << 8) | C_WHITE);
  a.movImm(3, 11);
  a.bl('DrawGlyph');
  a.pop(0x70, true);

  // DivMod(r0=u32 dividend, r1=u32 divisor) -> r0=quotient, r1=remainder
  a.label('DivMod');
  a.push(0x30, true);
  a.movImm(2, 0);
  a.movImm(3, 0);
  a.movImm(4, 32);
  a.label('DivLoop');
  a.lslImm(3, 3, 1);
  a.lsrImm(5, 0, 31);
  a.orrReg(3, 5);
  a.lslImm(0, 0, 1);
  a.lslImm(2, 2, 1);
  a.cmpReg(3, 1);
  a.bccLo('DivSkip');
  a.subReg(3, 3, 1);
  a.addImm8(2, 1);
  a.label('DivSkip');
  a.subImm8(4, 1);
  a.bne('DivLoop');
  a.movReg(0, 2);
  a.movReg(1, 3);
  a.pop(0x30, true);

  // AppendStr(r0=destPtr, r1=srcPtr) -> r0=pointer to terminating 0xFF
  a.label('AppendStr');
  a.label('AppLoop');
  a.ldrbImm(2, 1, 0);
  a.strbImm(2, 0, 0);
  a.cmpImm(2, 0xff);
  a.beq('AppDone');
  a.addImm8(0, 1);
  a.addImm8(1, 1);
  a.b('AppLoop');
  a.label('AppDone');
  a.bx(14);

  a.flushPool();

  // =========================================================================
  // 4. MAIN OVERLAY RENDERER: OpenEvIvOverlay(u8 taskId, u8 silent)
  // =========================================================================
  a.label('OpenEvIvOverlay');
  a.push(0xf0, true); // push {r4-r7, lr} (20B)
  a.subSp(FRAME_SIZE); // +124B = 144B (8-byte aligned)

  a.lslImm(0, 0, 24);
  a.lsrImm(0, 0, 24);
  a.strSp(0, SP_TASKID);

  // PlaySE(SE_SELECT = 5) only when opened directly with A (silent == 0)
  a.cmpImm(1, 0);
  a.bne('OeiSkipSe');
  a.movImm(0, 5);
  a.callRom(sym.playSE);
  a.label('OeiSkipSe');

  // Snapshot live BG0 VRAM tilemap to record EVERY currently visible static window (0..19)
  // so EvIvModalTask restores PS/ATAQUE/DEFENSA/AT.ESP/DF.ESP/VELOC./EXP/TORCHIC/Nv cleanly
  // and NEVER accidentally draws invisible windows (like window 14 POTENC./PRECIS.)!
  a.ldrLit(0, 0x04000008); // REG_BG0CNT
  a.ldrhImm(0, 0, 0);
  a.lsrImm(0, 0, 8);
  a.movImm(1, 0x1f);
  a.andReg(0, 1);
  a.lslImm(0, 0, 11);
  a.ldrLit(1, 0x06000000);
  a.addReg(6, 0, 1);       // r6 = bg0TilemapVram
  a.movImm(4, 0);          // r4 = visibleMask (bits 0..19)
  a.movImm(5, 0);          // r5 = w = 0..19
  a.ldrLit(7, sym.gWindows);
  a.label('SnapLoop');
  a.ldrbImm(0, 7, 0);      // bg
  a.cmpImm(0, 0);
  a.bne('SnapNext');
  a.ldrhImm(3, 7, 6);      // baseBlock
  a.cmpImm(3, 0);
  a.beq('SnapNext');
  a.ldrbImm(1, 7, 1);      // tilemapLeft
  a.cmpImm(1, 32);
  a.bcs('SnapNext');
  a.ldrbImm(2, 7, 2);      // tilemapTop
  a.cmpImm(2, 20);
  a.bcs('SnapNext');
  a.lslImm(2, 2, 5);       // top * 32
  a.addReg(2, 2, 1);       // top * 32 + left
  a.lslImm(2, 2, 1);       // byte offset
  a.addReg(0, 6, 2);
  a.ldrhImm(0, 0, 0);      // 16-bit tilemap entry
  a.lslImm(0, 0, 22);
  a.lsrImm(0, 0, 22);      // entry & 0x03FF
  a.cmpReg(0, 3);          // tileIdx == baseBlock?
  a.bne('SnapNext');
  a.movImm(0, 1);
  a.lslReg(0, 5);
  a.orrReg(4, 0);
  a.label('SnapNext');
  a.addImm8(7, 12);
  a.addImm8(5, 1);
  a.cmpImm(5, 20);
  a.bccLo('SnapLoop');
  a.strSp(4, SP_VISMASK);

  // r6 = &sMonSummaryScreen->currentMon (base + 0x0C)
  a.ldrLit(0, sym.sMonSummaryScreenPtr);
  a.ldrImm(6, 0, 0);
  a.addImm8(6, 0x0c);
  a.strSp(6, SP_MONPTR);

  // Query isEgg = GetMonData(monPtr, MON_DATA_IS_EGG=45, 0)
  a.movReg(0, 6);
  a.movImm(1, 45);
  a.movImm(2, 0);
  a.callRom(sym.getMonData);
  a.cmpImm(0, 0);
  a.beq('OeiEgg0');
  a.movImm(0, 1);
  a.label('OeiEgg0');
  a.strSp(0, SP_ISEGG);
  if (options.censorEggIv) {
    a.strSp(0, SP_CENSOR);
  } else {
    a.movImm(1, 0);
    a.strSp(1, SP_CENSOR);
  }

  // Query Friendship / Egg Cycles = GetMonData(monPtr, MON_DATA_FRIENDSHIP=32, 0)
  a.movReg(0, 6);
  a.movImm(1, 32);
  a.movImm(2, 0);
  a.callRom(sym.getMonData);
  a.ldrSp(1, SP_ISEGG);
  a.cmpImm(1, 0);
  a.beq('OeiCalcFel');
  // Egg: exact remaining hatch steps = ((cycles + 1) * 256) - ((gSaveBlock1Ptr->daycare.stepCounter + 1) & 0xFF)
  a.addImm8(0, 1);
  a.lslImm(0, 0, 8);
  if (daycareStep.ready && daycareStep.saveBlock1Addr) {
    a.ldrLit(1, daycareStep.saveBlock1Addr);
    a.ldrImm(1, 1, 0); // *gSaveBlock1Ptr
    a.cmpImm(1, 0);
    a.beq('OeiStoreFel');
    a.ldrLit(2, daycareStep.stepCounterOffset); // 0x314C
    a.ldrbReg(1, 1, 2);
    a.addImm8(1, 1);
    a.lslImm(1, 1, 24);
    a.lsrImm(1, 1, 24);
    a.subReg(0, 0, 1);
  }
  a.b('OeiStoreFel');
  a.label('OeiCalcFel');
  // Normal Mon: percentage = (friendship * 100) / 255
  a.movImm(1, 100);
  a.mulReg(0, 1);
  a.movImm(1, 255);
  a.bl('DivMod');
  a.label('OeiStoreFel');
  a.strSp(0, SP_FELVAL);

  // Query Species = GetMonData(monPtr, MON_DATA_SPECIES=11, 0)
  a.movReg(0, 6);
  a.movImm(1, 11);
  a.movImm(2, 0);
  a.callRom(sym.getMonData);
  a.strSp(0, SP_SPECIES);

  // Query Nature = Personality % 25
  a.movReg(0, 6);
  a.movImm(1, 0);
  a.movImm(2, 0);
  a.callRom(sym.getMonData);
  a.movImm(1, 25);
  a.bl('DivMod');
  a.strSp(1, SP_NATURE);

  // Zero totals & Hidden Power accumulators
  a.movImm(0, 0);
  a.strSp(0, SP_TOTBS);
  a.strSp(0, SP_TOTEV);
  a.strSp(0, SP_TOTIV);
  a.strSp(0, SP_HPTYPE);
  a.strSp(0, SP_HPPWR);

  // Load Emerald Page-2 Exact Palette into BG Palette 14 (offset 0xE0, size 0x20)
  a.ldrLabel(0, 'EmeraldCardPalette');
  a.movImm(1, 0xe0);
  a.movImm(2, 0x20);
  a.callRom(sym.loadPalette);

  // Clear vanilla BG0 page windows (windowIds[0..7] at +0x40CB)
  a.ldrLit(0, sym.sMonSummaryScreenPtr);
  a.ldrImm(0, 0, 0);
  a.ldrLit(1, 0x000040cb);
  a.addReg(5, 0, 1);
  a.movImm(4, 0);
  a.label('ClearVanillaWinLoop');
  a.ldrbReg(0, 5, 4);
  a.cmpImm(0, 32);
  a.bcs('ClearVanillaWinNext');
  a.callRom(sym.clearWindowTilemap);
  a.label('ClearVanillaWinNext');
  a.addImm8(4, 1);
  a.cmpImm(4, 8);
  a.bne('ClearVanillaWinLoop');

  a.flushPool(true);

  // =========================================================================
  // 5. REGION A: TOP-RIGHT "(A) EV-IV" BADGE (WinTop: tx=23, ty=0, w=7, h=2 = 56x16 px)
  // Reuses persistent Page 2 WinTop from gTasks[taskId].data[11] if already created,
  // or allocates a temporary WinTop on Page 0 (Egg) that EvIvModalTask cleans up on close.
  // =========================================================================
  a.ldrSp(0, SP_TASKID);
  a.lslImm(1, 0, 2);
  a.addReg(1, 1, 0);
  a.lslImm(1, 1, 3);
  a.ldrLit(2, sym.gTasks);
  a.addReg(2, 2, 1);
  a.ldrhImm(0, 2, 0x1e); // data[11] = winTop + 1 (0 if not created)
  a.cmpImm(0, 0);
  a.beq('OeiAllocTop');
  a.subImm8(0, 1);
  a.strSp(0, SP_WINTOP);
  a.movImm(1, 0xff);
  a.strSp(1, SP_TMPTOP); // keep persistent Page 2 badge alive on B-exit
  a.b('OeiTopReady');

  a.label('OeiAllocTop');
  a.ldrLabel(0, 'WinTemplateTop');
  a.callRom(sym.addWindow);
  a.lslImm(0, 0, 24);
  a.lsrImm(0, 0, 24);
  a.strSp(0, SP_WINTOP);
  a.strSp(0, SP_TMPTOP); // temporary Egg badge -> remove on B-exit
  a.movReg(4, 0);

  a.movReg(0, 4);
  a.movImm(1, 0x00); // transparent
  a.callRom(sym.fillWindowPixelBuffer);

  // Red circle (A) at local (x=5, y=2) -> screen x=189..200, y=2..13
  a.movReg(0, 4);
  a.movImm(1, 5);
  a.movImm(2, 2);
  a.bl('DrawRedAButton');

  // "EV-IV" in crisp dark charcoal + light-gray shadow at local (x=21, y=5)
  a.movReg(0, 4);
  a.ldrLit(1, (5 << 8) | 21);
  a.ldrLit(2, (C_LGRAY << 8) | C_DARK);
  a.ldrLabel(3, 'StrEvIv');
  a.bl('DrawStr');

  a.label('OeiTopReady');

  // =========================================================================
  // 6. REGION B: LEFT AQUA-GREEN INFO PATCH (WinLeft: tx=0, ty=14, w=10, h=2 = 80x16 px)
  // Covers /SPECIES with NAT:<Nature> + FEL:<pct>% (or Egg PASOS:/STEPS:)
  // Leaves x=0..2 and x=78..79 transparent so native #63B28C border is untouched!
  // =========================================================================
  a.ldrLabel(0, 'WinTemplateLeft');
  a.callRom(sym.addWindow);
  a.lslImm(0, 0, 24);
  a.lsrImm(0, 0, 24);
  a.strSp(0, SP_WINLEFT);
  a.movReg(4, 0);

  a.movReg(0, 4);
  a.movImm(1, 0x00); // transparent edges
  a.callRom(sym.fillWindowPixelBuffer);

  // Fill exact interior x=3..77 (w=75, h=16) with native Emerald aqua-green (#9CDBA5)
  a.movReg(0, 4);
  a.movImm(1, C_AQUA);
  a.ldrLit(2, (0 << 8) | 3);
  a.ldrLit(3, (16 << 8) | 75);
  a.bl('FillRect');

  a.ldrSp(0, SP_ISEGG);
  a.cmpImm(0, 0);
  a.bne('LeftEggInfo');

  // Normal Mon Row 1: "NAT:<Nature>" at (x=5, y=1)
  a.addRegSp(0, SP_STRBUF);
  a.ldrLabel(1, 'StrNatPrefix');
  a.bl('AppendStr');
  a.ldrSp(2, SP_NATURE);
  a.lslImm(2, 2, 2);
  a.ldrLit(3, sym.gNatureNamePointers);
  a.ldrReg(1, 3, 2);
  a.bl('AppendStr');
  a.ldrSp(0, SP_WINLEFT);
  a.ldrLit(1, (1 << 8) | 5);
  a.ldrLit(2, (C_SHD << 8) | C_WHITE);
  a.addRegSp(3, SP_STRBUF);
  a.bl('DrawStr');

  // Normal Mon Row 2: "FEL:<pct>%" / "HAP:<pct>%" at (x=5, y=9)
  a.addRegSp(0, SP_STRBUF);
  a.ldrLabel(1, 'StrFelPrefix');
  a.bl('AppendStr');
  a.ldrSp(1, SP_FELVAL);
  a.movImm(2, 0); // LEFT_ALIGN
  a.movImm(3, 3);
  a.callRom(sym.convertIntToDecimalString);
  a.movImm(1, 0x5b); // '%'
  a.strbImm(1, 0, 0);
  a.movImm(1, 0xff);
  a.strbImm(1, 0, 1);
  a.ldrSp(0, SP_WINLEFT);
  a.ldrLit(1, (9 << 8) | 5);
  a.ldrLit(2, (C_SHD << 8) | C_WHITE);
  a.addRegSp(3, SP_STRBUF);
  a.bl('DrawStr');
  a.b('DrawRightPanel');

  // Egg Left Info: "PASOS:" / "STEPS:" + hatch steps
  a.label('LeftEggInfo');
  a.ldrSp(0, SP_WINLEFT);
  a.ldrLit(1, (1 << 8) | 5);
  a.ldrLit(2, (C_SHD << 8) | C_WHITE);
  a.ldrLabel(3, 'StrStepsLbl');
  a.bl('DrawStr');
  a.addRegSp(0, SP_STRBUF);
  a.ldrSp(1, SP_FELVAL);
  a.movImm(2, 0);
  a.movImm(3, 5);
  a.callRom(sym.convertIntToDecimalString);
  a.ldrSp(0, SP_WINLEFT);
  a.ldrLit(1, (9 << 8) | 5);
  a.ldrLit(2, (C_SHD << 8) | C_WHITE);
  a.addRegSp(3, SP_STRBUF);
  a.bl('DrawStr');

  a.flushPool(true);

  // =========================================================================
  // 7. REGION C: RIGHT EMERALD PURPLE / OLIVE / CREAM / GOLD PANEL
  //    WinMain: tx=10, ty=2, w=20, h=18 (160x144 px, exact edge-to-edge fit!)
  // =========================================================================
  a.label('DrawRightPanel');
  a.ldrLabel(0, 'WinTemplateMain');
  a.callRom(sym.addWindow);
  a.lslImm(0, 0, 24);
  a.lsrImm(0, 0, 24);
  a.strSp(0, SP_WINMAIN);
  a.movReg(4, 0);

  // Fill entire right panel with exact native Emerald Purple (#7359D6 -> byte 0x11)
  a.movReg(0, 4);
  a.movImm(1, (C_PURPLE << 4) | C_PURPLE);
  a.callRom(sym.fillWindowPixelBuffer);

  // Top 5px native dark teal frame (#006963) continuing the left card's header seam (y=0..4)
  a.movReg(0, 4); a.movImm(1, C_TEAL);  a.ldrLit(2, (0 << 8) | 0); a.ldrLit(3, (5 << 8) | 160); a.bl('FillRect');
  // 2px native dark brown inner bevel (#4A4139): top (y=5..6) & left (x=0..1, y=5..143)
  a.movReg(0, 4); a.movImm(1, C_BROWN); a.ldrLit(2, (5 << 8) | 0); a.ldrLit(3, (2 << 8) | 160); a.bl('FillRect');
  a.movReg(0, 4); a.movImm(1, C_BROWN); a.ldrLit(2, (5 << 8) | 0); a.ldrLit(3, (139 << 8) | 2); a.bl('FillRect');

  // --- SECTION 1: TOP DUAL CARDS (P. OCULTO & POTENCIA) [y=8..29] ---
  // Left gold tab: P. OCULTO / H. POWER
  a.movReg(0, 4); a.ldrLit(1, (8 << 8) | 11); a.ldrLit(2, (9 << 8) | 59); a.bl('DrawGoldTab');
  a.movReg(0, 4); a.ldrLit(1, (9 << 8) | 16); a.ldrLit(2, (C_SHD << 8) | C_WHITE); a.ldrLabel(3, 'StrHpTab'); a.bl('DrawStr');
  // Left rounded cream box (olive outer border + cream fill)
  a.movReg(0, 4); a.movImm(1, C_OLIVE); a.ldrLit(2, (17 << 8) | 6);  a.ldrLit(3, (13 << 8) | 73); a.bl('DrawRoundedBox');
  a.movReg(0, 4); a.movImm(1, C_CREAM); a.ldrLit(2, (18 << 8) | 7);  a.ldrLit(3, (11 << 8) | 71); a.bl('DrawRoundedBox');

  // Right gold tab: POTENCIA / POWER
  a.movReg(0, 4); a.ldrLit(1, (8 << 8) | 91); a.ldrLit(2, (9 << 8) | 57); a.bl('DrawGoldTab');
  a.movReg(0, 4); a.ldrLit(1, (9 << 8) | 99); a.ldrLit(2, (C_SHD << 8) | C_WHITE); a.ldrLabel(3, 'StrPwrTab'); a.bl('DrawStr');
  // Right rounded cream box (olive outer border + cream fill)
  a.movReg(0, 4); a.movImm(1, C_OLIVE); a.ldrLit(2, (17 << 8) | 83); a.ldrLit(3, (13 << 8) | 73); a.bl('DrawRoundedBox');
  a.movReg(0, 4); a.movImm(1, C_CREAM); a.ldrLit(2, (18 << 8) | 84); a.ldrLit(3, (11 << 8) | 71); a.bl('DrawRoundedBox');

  // --- SECTION 2: CENTRAL STATS TABLE (CARACTERIS. / STATS) [y=31..104] ---
  a.movReg(0, 4); a.ldrLit(1, (31 << 8) | 11); a.ldrLit(2, (9 << 8) | 67); a.bl('DrawGoldTab');
  a.movReg(0, 4); a.ldrLit(1, (32 << 8) | 16); a.ldrLit(2, (C_SHD << 8) | C_WHITE); a.ldrLabel(3, 'StrStatsTab'); a.bl('DrawStr');

  // Olive rounded card container (x=6..155, y=40..104, w=150, h=65)
  a.movReg(0, 4); a.movImm(1, C_OLIVE); a.ldrLit(2, (40 << 8) | 6);  a.ldrLit(3, (65 << 8) | 150); a.bl('DrawRoundedBox');
  // Cream-white values interior (x=53..154, y=50..103, w=102, h=54)
  a.movReg(0, 4); a.movImm(1, C_CREAM); a.ldrLit(2, (50 << 8) | 53); a.ldrLit(3, (54 << 8) | 102); a.bl('FillRect');
  // Subtle darker-olive vertical dividers between BS | EV | IV (x=87, x=121)
  a.movReg(0, 4); a.movImm(1, C_DOLIVE); a.ldrLit(2, (41 << 8) | 87);  a.ldrLit(3, (63 << 8) | 1); a.bl('FillRect');
  a.movReg(0, 4); a.movImm(1, C_DOLIVE); a.ldrLit(2, (41 << 8) | 121); a.ldrLit(3, (63 << 8) | 1); a.bl('FillRect');

  // Table Header Labels (ESTAD. | BS | EV | IV at y=41)
  a.movReg(0, 4); a.ldrLit(1, (41 << 8) | 10);  a.ldrLit(2, (C_SHD << 8) | C_WHITE); a.ldrLabel(3, 'StrColStat'); a.bl('DrawStr');
  a.movReg(0, 4); a.ldrLit(1, (41 << 8) | 66);  a.ldrLit(2, (C_SHD << 8) | C_WHITE); a.ldrLabel(3, 'StrHdrBs');   a.bl('DrawStr');
  a.movReg(0, 4); a.ldrLit(1, (41 << 8) | 100); a.ldrLit(2, (C_SHD << 8) | C_WHITE); a.ldrLabel(3, 'StrHdrEv');   a.bl('DrawStr');
  a.movReg(0, 4); a.ldrLit(1, (41 << 8) | 134); a.ldrLit(2, (C_SHD << 8) | C_WHITE); a.ldrLabel(3, 'StrHdrIv');   a.bl('DrawStr');

  a.flushPool(true);

  // =========================================================================
  // 8. STAT LOOP (r4 = 0..5: HP, ATK, DEF, SPA, SPD, SPE)
  // =========================================================================
  a.movImm(4, 0);
  a.label('StatLoop');

  // Load baseOff (r5) & natIdx (r6) from StatRowTable
  a.ldrLabel(0, 'StatRowTable');
  a.lslImm(1, 4, 1);
  a.addReg(0, 0, 1);
  a.ldrbImm(5, 0, 0); // baseOff (0..5)
  a.ldrbImm(6, 0, 1); // natIdx (0..4 or 0xFF)

  // Store rowY = 51 + r4 * 9 on stack (SP_ROWY) — NEVER hold in r7 across callRom!
  a.movImm(0, 9);
  a.mulReg(0, 4);
  a.addImm8(0, 51);
  a.strSp(0, SP_ROWY);

  // Horizontal 1px olive divider below rows 0..4 (y = rowY + 8)
  a.cmpImm(4, 5);
  a.bcs('SlNoSep');
  a.ldrSp(0, SP_WINMAIN);
  a.movImm(1, C_DOLIVE);
  a.ldrSp(2, SP_ROWY);
  a.addImm8(2, 8);
  a.lslImm(2, 2, 8);
  a.addImm8(2, 7);
  a.ldrLit(3, (1 << 8) | 148);
  a.bl('FillRect');
  a.label('SlNoSep');

  // Compute Nature modifier (0=neutral, 1=+10%, 0xFF=-10%) into SP_NATMOD
  a.movImm(1, 0);
  a.ldrSp(0, SP_CENSOR);
  a.cmpImm(0, 0);
  a.bne('SlStoreNat');
  a.cmpImm(6, 0xff); // HP always neutral
  a.beq('SlStoreNat');
  a.ldrSp(0, SP_NATURE);
  a.movImm(2, 5);
  a.mulReg(0, 2);
  a.addReg(0, 0, 6);
  a.ldrLit(2, sym.gNatureStatTable);
  a.ldrbReg(1, 2, 0); // 0, 1, or 0xFF
  a.label('SlStoreNat');
  a.strSp(1, SP_NATMOD);

  // Choose stat label color from Nature: Red (+10%), Blue (-10%), White (neutral)
  a.ldrLit(2, (C_SHD << 8) | C_WHITE);
  a.ldrSp(0, SP_NATMOD);
  a.cmpImm(0, 1);
  a.bne('SlLblChkBlue');
  a.ldrLit(2, (C_SHD << 8) | C_RED);
  a.b('SlLblDraw');
  a.label('SlLblChkBlue');
  a.cmpImm(0, 0xff);
  a.bne('SlLblDraw');
  a.ldrLit(2, (C_SHD << 8) | C_BLUE);

  a.label('SlLblDraw');
  // Draw nature-colored stat label at (x=10, y=rowY) on olive background
  a.ldrLabel(0, 'TblStatNames');
  a.lslImm(1, 4, 3); // 8-byte fixed stride per stat string (fits 'AT.E\xFF' cleanly)
  a.addReg(3, 0, 1);
  a.ldrSp(0, SP_WINMAIN);
  a.ldrSp(1, SP_ROWY);
  a.lslImm(1, 1, 8);
  a.addImm8(1, 10);
  a.bl('DrawStr'); // returns r0 = X right after stat label!
  a.movReg(6, 0);  // r6 = postLabelX (natIdx no longer needed!)

  // If censored Egg -> draw '?' in BS, EV, IV columns
  a.ldrSp(0, SP_CENSOR);
  a.cmpImm(0, 0);
  a.beq('SlReal');
  a.ldrSp(0, SP_WINMAIN); a.ldrSp(1, SP_ROWY); a.lslImm(1, 1, 8); a.addImm8(1, 69);  a.ldrLit(2, (C_LGRAY << 8) | C_DARK); a.ldrLabel(3, 'StrQmark'); a.bl('DrawStr');
  a.ldrSp(0, SP_WINMAIN); a.ldrSp(1, SP_ROWY); a.lslImm(1, 1, 8); a.addImm8(1, 103); a.ldrLit(2, (C_LGRAY << 8) | C_DARK); a.ldrLabel(3, 'StrQmark'); a.bl('DrawStr');
  a.ldrSp(0, SP_WINMAIN); a.ldrSp(1, SP_ROWY); a.lslImm(1, 1, 8); a.addImm8(1, 137); a.ldrLit(2, (C_LGRAY << 8) | C_DARK); a.ldrLabel(3, 'StrQmark'); a.bl('DrawStr');
  a.b('SlNext');

  a.label('SlReal');
  // Draw crisp RED '+' or BLUE '-' right after stat label if Nature modifies this stat!
  a.ldrSp(2, SP_NATMOD);
  a.cmpImm(2, 1);
  a.bne('SlChkMinus');
  a.ldrSp(1, SP_ROWY);
  a.lslImm(1, 1, 8);
  a.orrReg(1, 6); // (rowY << 8) | postLabelX
  a.ldrSp(0, SP_WINMAIN);
  a.ldrLit(2, (C_SHD << 8) | C_RED);
  a.movImm(3, 45); // '+'
  a.bl('DrawGlyph');
  a.b('SlAfterSign');
  a.label('SlChkMinus');
  a.cmpImm(2, 0xff);
  a.bne('SlAfterSign');
  a.ldrSp(1, SP_ROWY);
  a.lslImm(1, 1, 8);
  a.orrReg(1, 6);
  a.ldrSp(0, SP_WINMAIN);
  a.ldrLit(2, (C_SHD << 8) | C_BLUE);
  a.movImm(3, 44); // '-'
  a.bl('DrawGlyph');

  a.label('SlAfterSign');
  // 1) Base Stat -> accumulate SP_TOTBS & draw right-aligned at rightX=81
  a.ldrSp(0, SP_SPECIES);
  a.movImm(1, 28);
  a.mulReg(0, 1);
  a.ldrLit(1, sym.gBaseStats);
  a.addReg(0, 0, 1);
  a.ldrbReg(3, 0, 5); // baseStat
  a.ldrSp(1, SP_TOTBS);
  a.addReg(1, 1, 3);
  a.strSp(1, SP_TOTBS);
  a.ldrSp(0, SP_WINMAIN);
  a.ldrSp(1, SP_ROWY); a.lslImm(1, 1, 8); a.addImm8(1, 81);
  a.ldrLit(2, (C_LGRAY << 8) | C_DARK);
  a.bl('DrawNumRight');

  // 2) EV -> accumulate SP_TOTEV & draw right-aligned at rightX=115
  a.ldrSp(0, SP_MONPTR);
  a.movReg(1, 5);
  a.addImm8(1, 26); // MON_DATA_HP_EV + baseOff
  a.movImm(2, 0);
  a.callRom(sym.getMonData);
  a.movReg(3, 0);
  a.ldrSp(1, SP_TOTEV);
  a.addReg(1, 1, 3);
  a.strSp(1, SP_TOTEV);
  a.ldrSp(0, SP_WINMAIN);
  a.ldrSp(1, SP_ROWY); a.lslImm(1, 1, 8); a.addImm8(1, 115);
  a.ldrLit(2, (C_LGRAY << 8) | C_DARK);
  a.bl('DrawNumRight');

  // 3) IV -> accumulate SP_TOTIV + Hidden Power bits & draw right-aligned at rightX=149
  //    COLORED BY NATURE: Red (+10%), Blue (-10%), Dark Charcoal (neutral)!
  a.ldrSp(0, SP_MONPTR);
  a.movReg(1, 5);
  a.addImm8(1, 39); // MON_DATA_HP_IV + baseOff
  a.movImm(2, 0);
  a.callRom(sym.getMonData);
  a.movReg(6, 0); // r6 = ivVal (0..31)
  a.ldrSp(1, SP_TOTIV);
  a.addReg(1, 1, 6);
  a.strSp(1, SP_TOTIV);

  // Hidden Power Type bit (bit 0 << baseOff)
  a.movImm(1, 1);
  a.andReg(1, 6);
  a.lslReg(1, 5);
  a.ldrSp(2, SP_HPTYPE);
  a.orrReg(2, 1);
  a.strSp(2, SP_HPTYPE);

  // Hidden Power Power bit (bit 1 << baseOff)
  a.lsrImm(1, 6, 1);
  a.movImm(2, 1);
  a.andReg(1, 2);
  a.lslReg(1, 5);
  a.ldrSp(2, SP_HPPWR);
  a.orrReg(2, 1);
  a.strSp(2, SP_HPPWR);

  // Choose IV numeric text color from SP_NATMOD
  a.ldrLit(2, (C_LGRAY << 8) | C_DARK);
  a.ldrSp(0, SP_NATMOD);
  a.cmpImm(0, 1);
  a.bne('SlIvChkBlue');
  a.ldrLit(2, (C_LGRAY << 8) | C_RED);
  a.b('SlIvDraw');
  a.label('SlIvChkBlue');
  a.cmpImm(0, 0xff);
  a.bne('SlIvDraw');
  a.ldrLit(2, (C_LGRAY << 8) | C_BLUE);
  a.label('SlIvDraw');
  a.ldrSp(0, SP_WINMAIN);
  a.ldrSp(1, SP_ROWY); a.lslImm(1, 1, 8); a.addImm8(1, 149);
  a.movReg(3, 6);
  a.bl('DrawNumRight');

  a.label('SlNext');
  a.addImm8(4, 1);
  a.cmpImm(4, 6);
  a.beq('StatLoopDone');
  a.b('StatLoop');
  a.label('StatLoopDone');

  a.flushPool(true);

  // =========================================================================
  // 9. FILL TOP DUAL CARDS: P. OCULTO TYPE & POT: XX (y=20)
  // =========================================================================
  a.ldrSp(0, SP_CENSOR);
  a.cmpImm(0, 0);
  a.beq('HpReal');
  a.ldrSp(0, SP_WINMAIN); a.ldrLit(1, (20 << 8) | 38); a.ldrLit(2, (C_LGRAY << 8) | C_DARK); a.ldrLabel(3, 'StrQmark'); a.bl('DrawStr');
  a.addRegSp(0, SP_STRBUF);
  a.ldrLabel(1, 'StrPwrPrefix');
  a.bl('AppendStr');
  a.ldrLabel(1, 'StrQmark');
  a.bl('AppendStr');
  a.ldrSp(0, SP_WINMAIN); a.ldrLit(1, (20 << 8) | 90); a.ldrLit(2, (C_LGRAY << 8) | C_DARK); a.addRegSp(3, SP_STRBUF); a.bl('DrawStr');
  a.b('DrawTotalsSection');

  a.label('HpReal');
  // Type = ((typeBits * 15) / 63) + 1; if >= 9 (TYPE_MYSTERY) += 1
  a.ldrSp(0, SP_HPTYPE);
  a.movImm(1, 15);
  a.mulReg(0, 1);
  a.movImm(1, 63);
  a.bl('DivMod');
  a.addImm8(0, 1);
  a.cmpImm(0, 9);
  a.blt('HpTypeIdxOk');
  a.addImm8(0, 1);
  a.label('HpTypeIdxOk');
  a.movImm(1, 7);
  a.mulReg(0, 1);
  a.ldrLit(1, sym.gTypeNames);
  a.addReg(3, 0, 1);
  a.ldrSp(0, SP_WINMAIN);
  a.ldrLit(1, (20 << 8) | 12);
  a.ldrLit(2, (C_LGRAY << 8) | C_DARK);
  a.bl('DrawStr');

  // Power = ((pwrBits * 40) / 63) + 30 -> "POT: XX" / "PWR: XX"
  a.addRegSp(0, SP_STRBUF);
  a.ldrLabel(1, 'StrPwrPrefix');
  a.bl('AppendStr');
  a.movReg(5, 0);
  a.ldrSp(0, SP_HPPWR);
  a.movImm(1, 40);
  a.mulReg(0, 1);
  a.movImm(1, 63);
  a.bl('DivMod');
  a.addImm8(0, 30);
  a.movReg(1, 0);
  a.movReg(0, 5);
  a.movImm(2, 0);
  a.movImm(3, 2);
  a.callRom(sym.convertIntToDecimalString);
  a.ldrSp(0, SP_WINMAIN);
  a.ldrLit(1, (20 << 8) | 90);
  a.ldrLit(2, (C_LGRAY << 8) | C_DARK);
  a.addRegSp(3, SP_STRBUF);
  a.bl('DrawStr');

  // =========================================================================
  // 10. SECTION 3: BOTTOM TOTALS CARD (TOTALES / TOTALS) [y=106..136]
  //     Includes Red Circle (B) with white 'B' + SALIR / EXIT!
  // =========================================================================
  a.label('DrawTotalsSection');
  a.ldrSp(4, SP_WINMAIN);

  a.movReg(0, 4); a.ldrLit(1, (106 << 8) | 11); a.ldrLit(2, (9 << 8) | 51); a.bl('DrawGoldTab');
  a.movReg(0, 4); a.ldrLit(1, (107 << 8) | 16); a.ldrLit(2, (C_SHD << 8) | C_WHITE); a.ldrLabel(3, 'StrTotalsTab'); a.bl('DrawStr');
  // Version status badge in free header strip right-aligned above the totals card
  a.movReg(0, 4); a.ldrLit(1, (107 << 8) | 97); a.ldrLit(2, (C_SHD << 8) | C_WHITE); a.ldrLabel(3, 'StrVersionStatus'); a.bl('DrawStr');

  // Olive rounded container (x=6..155, y=115..136, w=150, h=22)
  a.movReg(0, 4); a.movImm(1, C_OLIVE); a.ldrLit(2, (115 << 8) | 6); a.ldrLit(3, (22 << 8) | 150); a.bl('DrawRoundedBox');
  // Cream value cells:
  // Row 1 BS cell (x=53..86, y=116..124, h=9)
  a.movReg(0, 4); a.movImm(1, C_CREAM); a.ldrLit(2, (116 << 8) | 53);  a.ldrLit(3, (9 << 8) | 34); a.bl('FillRect');
  // Row 1 IV cell (x=132..154, y=116..124, h=9)
  a.movReg(0, 4); a.movImm(1, C_CREAM); a.ldrLit(2, (116 << 8) | 132); a.ldrLit(3, (9 << 8) | 23); a.bl('FillRect');
  // Row 2 EV + (B) SALIR full cream bar (x=53..154, y=126..135, h=10)
  a.movReg(0, 4); a.movImm(1, C_CREAM); a.ldrLit(2, (126 << 8) | 53);  a.ldrLit(3, (10 << 8) | 102); a.bl('FillRect');
  // 1px olive horizontal divider (y=125)
  a.movReg(0, 4); a.movImm(1, C_DOLIVE); a.ldrLit(2, (125 << 8) | 7);  a.ldrLit(3, (1 << 8) | 148); a.bl('FillRect');

  // Olive-bar white labels: TOTAL BS | TOTAL IV: | TOTAL EV:
  a.movReg(0, 4); a.ldrLit(1, (117 << 8) | 9);  a.ldrLit(2, (C_SHD << 8) | C_WHITE); a.ldrLabel(3, 'StrTotBs'); a.bl('DrawStr');
  a.movReg(0, 4); a.ldrLit(1, (117 << 8) | 89); a.ldrLit(2, (C_SHD << 8) | C_WHITE); a.ldrLabel(3, 'StrTotIv'); a.bl('DrawStr');
  a.movReg(0, 4); a.ldrLit(1, (127 << 8) | 9);  a.ldrLit(2, (C_SHD << 8) | C_WHITE); a.ldrLabel(3, 'StrTotEv'); a.bl('DrawStr');

  // Totals values (or '?' if censored Egg)
  a.ldrSp(0, SP_CENSOR);
  a.cmpImm(0, 0);
  a.beq('TotReal');
  a.movReg(0, 4); a.ldrLit(1, (117 << 8) | 68);  a.ldrLit(2, (C_LGRAY << 8) | C_DARK); a.ldrLabel(3, 'StrQmark'); a.bl('DrawStr');
  a.movReg(0, 4); a.ldrLit(1, (117 << 8) | 141); a.ldrLit(2, (C_LGRAY << 8) | C_DARK); a.ldrLabel(3, 'StrQmark'); a.bl('DrawStr');
  a.movReg(0, 4); a.ldrLit(1, (127 << 8) | 68);  a.ldrLit(2, (C_LGRAY << 8) | C_DARK); a.ldrLabel(3, 'StrQmark'); a.bl('DrawStr');
  a.b('DrawExitBtn');

  a.label('TotReal');
  a.movReg(0, 4); a.ldrLit(1, (117 << 8) | 82);  a.ldrLit(2, (C_LGRAY << 8) | C_DARK); a.ldrSp(3, SP_TOTBS); a.bl('DrawNumRight');
  a.movReg(0, 4); a.ldrLit(1, (117 << 8) | 151); a.ldrLit(2, (C_LGRAY << 8) | C_DARK); a.ldrSp(3, SP_TOTIV); a.bl('DrawNumRight');
  a.movReg(0, 4); a.ldrLit(1, (127 << 8) | 82);  a.ldrLit(2, (C_LGRAY << 8) | C_DARK); a.ldrSp(3, SP_TOTEV); a.bl('DrawNumRight');

  // Bottom-right Red Circle (B) + SALIR / EXIT
  a.label('DrawExitBtn');
  a.movReg(0, 4);
  a.movImm(1, isSpanish ? 108 : 113);
  a.movImm(2, 126);
  a.bl('DrawRedBButton');
  a.movReg(0, 4);
  a.ldrLit(1, (127 << 8) | (isSpanish ? 120 : 125));
  a.ldrLit(2, (C_LGRAY << 8) | C_DARK);
  a.ldrLabel(3, 'StrExitWord');
  a.bl('DrawStr');

  // =========================================================================
  // 11. COMMIT ALL 3 OVERLAY WINDOWS TO BG0 & INSTALL MODAL TASK
  // =========================================================================
  // WinMain
  a.ldrSp(4, SP_WINMAIN);
  a.movReg(0, 4); a.callRom(sym.putWindowTilemap);
  a.movReg(0, 4); a.movImm(1, 3); a.callRom(sym.copyWindowToVram);
  // WinLeft
  a.ldrSp(5, SP_WINLEFT);
  a.movReg(0, 5); a.callRom(sym.putWindowTilemap);
  a.movReg(0, 5); a.movImm(1, 3); a.callRom(sym.copyWindowToVram);
  // WinTop
  a.ldrSp(6, SP_WINTOP);
  a.movReg(0, 6); a.callRom(sym.putWindowTilemap);
  a.movReg(0, 6); a.movImm(1, 3); a.callRom(sym.copyWindowToVram);

  a.movImm(0, 0);
  a.callRom(sym.scheduleBgCopyTilemapToVram);

  // Pack visibility bitmask + window IDs into gTasks[taskId].data[12..15] & swap func -> EvIvModalTask | 1
  a.ldrSp(0, SP_TASKID);
  a.lslImm(1, 0, 2);
  a.addReg(1, 1, 0);
  a.lslImm(1, 1, 3);
  a.ldrLit(2, sym.gTasks);
  a.addReg(2, 2, 1); // r2 = &gTasks[taskId]

  // data[12] (+0x20) = visibleMask lo16, data[13] (+0x22) = visibleMask hi16
  a.ldrSp(0, SP_VISMASK);
  a.strhImm(0, 2, 0x20);
  a.lsrImm(0, 0, 16);
  a.strhImm(0, 2, 0x22);

  // data[14] (+0x24) = winMain | (winLeft << 8)
  a.lslImm(5, 5, 8);
  a.orrReg(4, 5);
  a.strhImm(4, 2, 0x24);

  // data[15] (+0x26) = tmpWinTop (0xFF if reusing persistent Page 2 WinTop)
  a.ldrSp(3, SP_TMPTOP);
  a.strhImm(3, 2, 0x26);

  a.ldrLabel(0, 'EvIvModalTask', true);
  a.strImm(0, 2, 0);

  a.addSp(FRAME_SIZE);
  a.pop(0xf0, true);

  a.flushPool();

  // =========================================================================
  // 12. STATIC DATA TABLES, PALETTE 14, WINDOW TEMPLATES, 5x7 FONT & STRINGS
  // =========================================================================
  a.align4Data();

  // WinTemplateMain: bg=0, left=10, top=2, width=20, height=18, pal=14, baseBlock=0x240 (360 tiles: 0x240..0x3A7)
  a.label('WinTemplateMain');
  a.emitBytes([0, 10, 2, 20, 18, 14]);
  a.emit16(0x0240);

  // WinTemplateLeft: bg=0, left=0, top=14, width=10, height=2, pal=14, baseBlock=0x3A8 (20 tiles: 0x3A8..0x3BB)
  a.label('WinTemplateLeft');
  a.emitBytes([0, 0, 14, 10, 2, 14]);
  a.emit16(0x03a8);

  // WinTemplateTop: bg=0, left=23, top=0, width=7, height=2, pal=14, baseBlock=0x3BC (14 tiles: 0x3BC..0x3C9)
  a.label('WinTemplateTop');
  a.emitBytes([0, 23, 0, 7, 2, 14]);
  a.emit16(0x03bc);

  // Exact Native Emerald Page 2 Palette 14 (16 x 15-bit BGR555 colors sampled from live BPES VRAM)
  a.align4Data();
  a.label('EmeraldCardPalette');
  const palColors = [
    0x0000, // 0: transparent
    0x696e, // 1: #7359D6 exact native Emerald Skills purple right-panel bg
    0x1d09, // 2: #4A4139 exact native Emerald 2px dark brown frame bevel
    0x02ff, // 3: #F8B800 golden-yellow section tab center
    0x021a, // 4: #D08800 warm amber section tab edges
    0x3f79, // 5: #CEDB7B exact native Emerald Skills olive-green rounded card
    0x2ef5, // 6: #A8B858 subtle darker olive 1px table gridline divider
    0x77fe, // 7: #F7FBEF exact native Emerald Skills cream-white value box
    0x7fff, // 8: #FFFFFF crisp white text & (A)/(B) letters
    0x14a5, // 9: #282828 crisp dark charcoal value text
    0x6318, // 10: #C6C6C6 soft light-gray text shadow on cream/lilac
    0x318c, // 11: #636163 exact native Emerald text shadow on olive/gold/aqua
    0x14be, // 12: #F02828 crisp red for (A) circle, (B) circle, '+', boosted IV
    0x7e24, // 13: #2088F8 crisp blue for '-', hindered IV
    0x5373, // 14: #9CDBA5 exact native Emerald left-panel aqua-green fill
    0x31a0, // 15: #006963 exact native Emerald top outer dark teal strip
  ];
  for (const c of palColors) a.emit16(c);

  // Proportional 5x7 pixel font tables
  const { gen3ToGlyph, glyphAdvances, fontBitmaps } = buildFontTables();
  a.align4Data();
  a.label('Gen3ToGlyph');
  a.emitBytes(gen3ToGlyph);
  a.align4Data();
  a.label('GlyphAdvances');
  a.emitBytes(glyphAdvances);
  a.align4Data();
  a.label('FontBitmaps');
  a.emitBytes(fontBitmaps);

  // [baseOff, natIdx] in display order: HP, ATK, DEF, SPA, SPD, SPE
  a.align4Data();
  a.label('StatRowTable');
  a.emitBytes([
    0, 0xff, // HP
    1, 0,    // ATK
    2, 1,    // DEF
    4, 3,    // SPA
    5, 4,    // SPD
    3, 2,    // SPE
  ]);

  // Fixed 8-byte stride stat names
  a.align4Data();
  a.label('TblStatNames');
  const statLabels = isSpanish
    ? ['PS', 'ATQ', 'DEF', 'AT.E', 'DF.E', 'VEL']
    : ['HP', 'ATK', 'DEF', 'SPA', 'SPD', 'SPE'];
  for (const lbl of statLabels) {
    const enc = encodeGen3Str(lbl);
    while (enc.length < 8) enc.push(0xff);
    a.emitBytes(enc.slice(0, 8));
  }

  // Localized Gen 3 strings (ES / EN)
  a.label('StrEvIv');      a.emitBytes(encodeGen3Str('EV-IV'));
  a.label('StrNatPrefix'); a.emitBytes(encodeGen3Str('NAT:'));
  a.label('StrFelPrefix'); a.emitBytes(encodeGen3Str(isSpanish ? 'FEL:' : 'HAP:'));
  a.label('StrStepsLbl');  a.emitBytes(encodeGen3Str(isSpanish ? 'PASOS:' : 'STEPS:'));
  a.label('StrHpTab');     a.emitBytes(encodeGen3Str(isSpanish ? 'P. OCULTO' : 'H. POWER'));
  a.label('StrPwrTab');    a.emitBytes(encodeGen3Str(isSpanish ? 'POTENCIA' : 'POWER'));
  a.label('StrPwrPrefix'); a.emitBytes(encodeGen3Str(isSpanish ? 'POT: ' : 'PWR: '));
  a.label('StrStatsTab');  a.emitBytes(encodeGen3Str(isSpanish ? 'CARACTERIS.' : 'STATS'));
  a.label('StrColStat');   a.emitBytes(encodeGen3Str(isSpanish ? 'ESTAD.' : 'STAT'));
  a.label('StrHdrBs');     a.emitBytes(encodeGen3Str('BS'));
  a.label('StrHdrEv');     a.emitBytes(encodeGen3Str('EV'));
  a.label('StrHdrIv');     a.emitBytes(encodeGen3Str('IV'));
  a.label('StrTotalsTab'); a.emitBytes(encodeGen3Str(isSpanish ? 'TOTALES' : 'TOTALS'));
  a.label('StrTotBs');     a.emitBytes(encodeGen3Str('TOTAL BS'));
  a.label('StrTotIv');     a.emitBytes(encodeGen3Str('TOTAL IV:'));
  a.label('StrTotEv');     a.emitBytes(encodeGen3Str('TOTAL EV:'));
  a.label('StrExitWord');      a.emitBytes(encodeGen3Str(isSpanish ? 'SALIR' : 'EXIT'));
  a.label('StrQmark');         a.emitBytes(encodeGen3Str('?'));
  a.label('StrVersionStatus'); a.emitBytes(encodeGen3Str(isSpanish ? 'ESTABLE V2.4' : 'STABLE V2.4'));

  const evIvPayload = a.finalize();
  const promptSyncThumb = (a.getLabelAddr('PromptSyncHook') | 1) >>> 0;

  // Copy original ROM cleanly (NEVER expand original 16MB ROM size)
  const patchedRom = new Uint8Array(analysis.romBytes);
  const verificationLog: string[] = [];

  const assertFreeSpaceRange = (fileOff: number, length: number, label: string) => {
    if (fileOff < 0 || fileOff + length > patchedRom.length) {
      throw new Error(
        `Límite de ROM excedido por ${label} (${length}B en ${formatHex(0x08000000 + fileOff)} > ${patchedRom.length}B).`
      );
    }
    for (let i = 0; i < length; i++) {
      if (analysis.romBytes[fileOff + i] !== 0xff) {
        throw new Error(
          `Colisión con datos de la ROM detectada para ${label} en ${formatHex(0x08000000 + fileOff + i)} (se esperaba espacio libre 0xFF).`
        );
      }
    }
  };

  const includeEvIvScreen = options.enableEvIvScreen !== false;
  let cursorAddr = baseAddr >>> 0;

  if (includeEvIvScreen) {
    // Write EV-IV payload strictly inside verified 0xFF free space
    assertFreeSpaceRange(payloadFileOff, evIvPayload.length, 'EV-IV Emerald');
    patchedRom.set(evIvPayload, payloadFileOff);
    cursorAddr = ((baseAddr + evIvPayload.length + 15) & ~15) >>> 0;

    // Write 8-byte Page 2 "(A) EV-IV" PromptSync & Up/Down Reopen trampoline at promptHookAddr (4-byte aligned!)
    const promptOff = sym.promptHookAddr - 0x08000000;
    const promptHookBytes = new Uint8Array([
      0x00, 0x48, // ldr r0, [pc, #0]
      0x00, 0x47, // bx r0
      promptSyncThumb & 0xff,
      (promptSyncThumb >>> 8) & 0xff,
      (promptSyncThumb >>> 16) & 0xff,
      (promptSyncThumb >>> 24) & 0xff,
    ]);
    patchedRom.set(promptHookBytes, promptOff);

    // Write 10-byte Button A trampoline at buttonAHookAddr (verified 4-byte aligned!)
    const hookOff = sym.buttonAHookAddr - 0x08000000;
    const entryThumb = (baseAddr | 1) >>> 0;
    const hookBytes = new Uint8Array([
      0x00, 0x48, // ldr r0, [pc, #0]
      0x00, 0x47, // bx r0
      entryThumb & 0xff,
      (entryThumb >>> 8) & 0xff,
      (entryThumb >>> 16) & 0xff,
      (entryThumb >>> 24) & 0xff,
      0xc0, 0x46, // nop
    ]);
    patchedRom.set(hookBytes, hookOff);

    verificationLog.push(
      `[OK] Emerald Native Page-2 EV-IV payload (${evIvPayload.length} bytes) @ ${formatHex(baseAddr)}`
    );
    verificationLog.push(
      `[OK] Page 2 (A) EV-IV Prompt + Up/Down Hook (8 bytes) @ ${formatHex(sym.promptHookAddr)} -> ${formatHex(promptSyncThumb)}`
    );
    verificationLog.push(
      `[OK] Button A Hook (10 bytes) @ ${formatHex(sym.buttonAHookAddr)} -> ${formatHex(entryThumb)}`
    );
    verificationLog.push(
      `[OK] Egg IV Censor: ${options.censorEggIv ? 'ON (? + Hatch Steps)' : 'OFF (Full IVs)'}`
    );
  } else {
    verificationLog.push('[SKIP] Emerald Native Page-2 EV-IV screen omitted by user');
  }

  // Optional Module 2: Reusable Repels (B2W2 prompt)
  if (options.enableReusableRepel && analysis.repelSymbols.ready) {
    const repelBuild = buildReusableRepelModule(
      analysis.repelSymbols,
      cursorAddr,
      isSpanish
    );
    assertFreeSpaceRange(cursorAddr - 0x08000000, repelBuild.payloadBytes.length, 'Reusable Repels');
    patchedRom.set(repelBuild.payloadBytes, cursorAddr - 0x08000000);
    patchedRom.set(repelBuild.hookBytes, repelBuild.hookFileOffset);
    verificationLog.push(
      `[OK] Reusable Repels (${repelBuild.payloadBytes.length} bytes) @ ${formatHex(cursorAddr)} | Hook @ ${formatHex(repelBuild.hookAddr)}`
    );
    cursorAddr = ((cursorAddr + repelBuild.payloadBytes.length + 15) & ~15) >>> 0;
  }

  // Optional Module 3: Auto-RTC Bedroom Wall Clock
  if (options.enableAutoRtcClock && analysis.wallClockSymbols.ready) {
    const wcBuild = buildWallClockRtcModule(analysis.wallClockSymbols, cursorAddr);
    assertFreeSpaceRange(cursorAddr - 0x08000000, wcBuild.payloadBytes.length, 'Auto-RTC Wall Clock');
    patchedRom.set(wcBuild.payloadBytes, cursorAddr - 0x08000000);
    patchedRom.set(wcBuild.hookBytes, wcBuild.hookFileOffset);
    verificationLog.push(
      `[OK] Auto-RTC Wall Clock (${wcBuild.payloadBytes.length} bytes) @ ${formatHex(cursorAddr)} | Hook @ ${formatHex(wcBuild.hookAddr)}`
    );
    cursorAddr = ((cursorAddr + wcBuild.payloadBytes.length + 15) & ~15) >>> 0;
  }

  // Optional Module 4: Trainer Card Secret ID (ID SECRETO / SECRET ID)
  if (options.enableTrainerCardSid && analysis.trainerCardSidSymbols.ready) {
    const sidBuild = buildTrainerCardSidModule(analysis.trainerCardSidSymbols, cursorAddr, isSpanish);
    assertFreeSpaceRange(cursorAddr - 0x08000000, sidBuild.payloadBytes.length, 'Trainer Card SID');
    patchedRom.set(sidBuild.payloadBytes, cursorAddr - 0x08000000);
    patchedRom.set(sidBuild.hookBytes, sidBuild.hookFileOffset);
    verificationLog.push(
      `[OK] Trainer Card SID (${sidBuild.payloadBytes.length} bytes) @ ${formatHex(cursorAddr)} | Hook @ ${formatHex(sidBuild.hookAddr)}`
    );
    cursorAddr = ((cursorAddr + sidBuild.payloadBytes.length + 15) & ~15) >>> 0;
  }

  const totalPayloadSize = cursorAddr - baseAddr;
  if (patchedRom.length !== analysis.romBytes.length) {
    throw new Error('Error interno: el tamaño final de la ROM cambió.');
  }
  const originalCrc32 = analysis.header.crc32;
  const patchedCrc32 = computeCrc32(patchedRom);
  const ipsPatch = generateIpsPatch(analysis.romBytes, patchedRom);

  const cleanBase = analysis.header.fileName.replace(/\.(gba|bin)$/i, '');
  const hasRepel = Boolean(options.enableReusableRepel && analysis.repelSymbols.ready);
  const hasRtc = Boolean(options.enableAutoRtcClock && analysis.wallClockSymbols.ready);
  const hasSid = Boolean(options.enableTrainerCardSid && analysis.trainerCardSidSymbols.ready);
  const featureParts = [
    includeEvIvScreen ? 'EV-IV' : null,
    hasRepel ? 'REPEL' : null,
    hasRtc ? 'RTC' : null,
    hasSid ? 'SID' : null,
  ].filter(Boolean);
  const suffix = featureParts.length > 0 ? featureParts.join('_') : 'MOD';
  const outputFileName = `${cleanBase}_${suffix}_${options.target}.gba`;

  return {
    patchedRom,
    ipsPatch,
    payloadSize: totalPayloadSize,
    payloadAddress: baseAddr,
    hookAddress: includeEvIvScreen ? sym.buttonAHookAddr : 0,
    originalCrc32,
    patchedCrc32,
    outputFileName,
    verificationLog,
  };
}
