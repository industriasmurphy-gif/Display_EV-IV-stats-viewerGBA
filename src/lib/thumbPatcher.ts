/**
 * Real ARM7TDMI Thumb-1 Binary Assembler & Live .gba ROM Patcher for Pokémon Ruby & Sapphire (pokeruby)
 * Injects:
 *   1. Native Page 2 top-right red circle "(A) EV-IV" pixel-art button on BG0 (Palette 11, transparent bg)
 *   2. Instant native Page-2 overlay EV-IV screen keeping the Pokémon portrait, Nº, Poké Ball & Lv alive
 *      on the left lavender card, replacing /SPECIES with NAT: & FEL:% (or Egg Hatch Steps), and rendering
 *      Ruby/Sapphire's native dark-teal, golden-tab, mint-green & rounded white cards (P. OCULTO, POTENCIA,
 *      CARACTERIS. BS/EV/IV with red '+' / blue '-', TOTALES, and (B) SALIR) across AXVS, AXVE, AXPS, AXPE.
 */

import { computeCrc32, formatHex, RomAnalysisResult, RubyTargetId } from './gbaRomEngine';
import { buildReusableRepelModule } from './reusableRepelEngine';
import { buildWallClockRtcModule } from './wallClockEngine';
import { buildTrainerCardSidModule } from './trainerCardSidEngine';
import { scanDaycareStepCounter } from './daycareStepScanner';

export interface RubyRegionProfile {
  readonly target: RubyTargetId;
  readonly regionName: string;
  readonly titleBar: string;
  readonly exitHint: string;
  readonly exitWord: string;
  readonly eggLabel: string;
  readonly stepsLabel: string;
  readonly natPrefix: string;
  readonly happinessPrefix: string;
  readonly hpTabLabel: string;
  readonly pwrTabLabel: string;
  readonly hiddenPowerPrefix: string;
  readonly powerPrefix: string;
  readonly statsTabLabel: string;
  readonly colStatLabel: string;
  readonly totalsTabLabel: string;
  readonly totalBsLabel: string;
  readonly totalEvLabel: string;
  readonly totalIvLabel: string;
  readonly totalLabel: string;
  readonly statLabels: readonly [string, string, string, string, string, string];
  readonly headerEraseLeft: number;
  readonly headerPromptX: number;
}

export const RUBY_REGION_PROFILES: Record<RubyTargetId, RubyRegionProfile> = {
  // Pokémon Edición Rubí (Español — AXVS)
  AXVS: {
    target: 'AXVS',
    regionName: 'Español (AXVS)',
    titleBar: 'POKÉMON EV-IV',
    exitHint: '(B) SALIR',
    exitWord: 'SALIR',
    eggLabel: 'HUEVO',
    stepsLabel: 'PASOS:',
    natPrefix: 'NAT:',
    happinessPrefix: 'FEL:',
    hpTabLabel: 'P. OCULTO',
    pwrTabLabel: 'POTENCIA',
    hiddenPowerPrefix: 'PODER OCULTO: ',
    powerPrefix: 'POT: ',
    statsTabLabel: 'CARACTERIS.',
    colStatLabel: 'ESTAD.',
    totalsTabLabel: 'TOTALES',
    totalBsLabel: 'TOTAL BS',
    totalEvLabel: 'TOTAL EV:',
    totalIvLabel: 'TOTAL IV:',
    totalLabel: 'TOTAL',
    statLabels: ['PS', 'ATQ', 'DEF', 'AT.E', 'DF.E', 'VEL'],
    headerEraseLeft: 20,
    headerPromptX: 21,
  },
  // Pokémon Ruby (English USA/Europe — AXVE Rev 0/1/2)
  AXVE: {
    target: 'AXVE',
    regionName: 'English (AXVE)',
    titleBar: 'POKEMON EV-IV',
    exitHint: '(B) EXIT',
    exitWord: 'EXIT',
    eggLabel: 'EGG',
    stepsLabel: 'STEPS:',
    natPrefix: 'NAT:',
    happinessPrefix: 'HAP:',
    hpTabLabel: 'H. POWER',
    pwrTabLabel: 'POWER',
    hiddenPowerPrefix: 'HIDDEN POWER: ',
    powerPrefix: 'PWR: ',
    statsTabLabel: 'STATS',
    colStatLabel: 'STAT',
    totalsTabLabel: 'TOTALS',
    totalBsLabel: 'TOTAL BS',
    totalEvLabel: 'TOTAL EV:',
    totalIvLabel: 'TOTAL IV:',
    totalLabel: 'TOTAL',
    statLabels: ['HP', 'ATK', 'DEF', 'SPA', 'SPD', 'SPE'],
    headerEraseLeft: 20,
    headerPromptX: 21,
  },
  // Pokémon Edición Zafiro (Español — AXPS Rev 0/1)
  AXPS: {
    target: 'AXPS',
    regionName: 'Español (AXPS)',
    titleBar: 'POKÉMON EV-IV',
    exitHint: '(B) SALIR',
    exitWord: 'SALIR',
    eggLabel: 'HUEVO',
    stepsLabel: 'PASOS:',
    natPrefix: 'NAT:',
    happinessPrefix: 'FEL:',
    hpTabLabel: 'P. OCULTO',
    pwrTabLabel: 'POTENCIA',
    hiddenPowerPrefix: 'PODER OCULTO: ',
    powerPrefix: 'POT: ',
    statsTabLabel: 'CARACTERIS.',
    colStatLabel: 'ESTAD.',
    totalsTabLabel: 'TOTALES',
    totalBsLabel: 'TOTAL BS',
    totalEvLabel: 'TOTAL EV:',
    totalIvLabel: 'TOTAL IV:',
    totalLabel: 'TOTAL',
    statLabels: ['PS', 'ATQ', 'DEF', 'AT.E', 'DF.E', 'VEL'],
    headerEraseLeft: 20,
    headerPromptX: 21,
  },
  // Pokémon Sapphire (English USA/Europe — AXPE Rev 0/1/2)
  AXPE: {
    target: 'AXPE',
    regionName: 'English (AXPE)',
    titleBar: 'POKEMON EV-IV',
    exitHint: '(B) EXIT',
    exitWord: 'EXIT',
    eggLabel: 'EGG',
    stepsLabel: 'STEPS:',
    natPrefix: 'NAT:',
    happinessPrefix: 'HAP:',
    hpTabLabel: 'H. POWER',
    pwrTabLabel: 'POWER',
    hiddenPowerPrefix: 'HIDDEN POWER: ',
    powerPrefix: 'PWR: ',
    statsTabLabel: 'STATS',
    colStatLabel: 'STAT',
    totalsTabLabel: 'TOTALS',
    totalBsLabel: 'TOTAL BS',
    totalEvLabel: 'TOTAL EV:',
    totalIvLabel: 'TOTAL IV:',
    totalLabel: 'TOTAL',
    statLabels: ['HP', 'ATK', 'DEF', 'SPA', 'SPD', 'SPE'],
    headerEraseLeft: 20,
    headerPromptX: 21,
  },
};

export interface PatchOptions {
  enableEvIvScreen?: boolean; // Include native EV-IV screen + Nature colors (default true)
  enableEggCensor: boolean; // Censor Egg EV/IV/BS/HP with '?' while showing Hatch Steps
  enableReusableRepel?: boolean; // Optional BW2-style Yes/No warning prompt when any Repel wears off
  enableAutoRtcClock?: boolean; // Optional Auto-RTC bedroom wall clock pre-fill (Ruby & Sapphire)
  enableTrainerCardSid?: boolean; // Optional Secret ID (SID) display on Trainer Card
}

export interface HookSiteRecord {
  name: string;
  addr: number;
  fileOffset: number;
  bytes: Uint8Array;
}

export interface PatchExecutionReport {
  patchedRom: Uint8Array;
  outputFileName: string;
  patchedCrc32: string;
  verifiedReadback: boolean;
  hooks: HookSiteRecord[];
  hookSiteAddr: number;
  hookSiteBytes: Uint8Array;
  injectedPayloadAddr: number;
  injectedPayloadBytes: Uint8Array;
  warnings: string[];
}

/**
 * Gen 3 Pokémon Ruby/Sapphire character encoder (official pokeruby charmap.txt)
 */
const GEN3_CHAR_MAP: Record<string, number> = {
  ' ': 0x00,
  '0': 0xa1, '1': 0xa2, '2': 0xa3, '3': 0xa4, '4': 0xa5,
  '5': 0xa6, '6': 0xa7, '7': 0xa8, '8': 0xa9, '9': 0xaa,
  '!': 0xab, '?': 0xac, '.': 0xad, '-': 0xae, '/': 0xba,
  '+': 0x2e, '%': 0x5b, '(': 0x5c, ')': 0x5d, ':': 0xf0,
  A: 0xbb, B: 0xbc, C: 0xbd, D: 0xbe, E: 0xbf, F: 0xc0, G: 0xc1,
  H: 0xc2, I: 0xc3, J: 0xc4, K: 0xc5, L: 0xc6, M: 0xc7, N: 0xc8,
  O: 0xc9, P: 0xca, Q: 0xcb, R: 0xcc, S: 0xcd, T: 0xce, U: 0xcf,
  V: 0xd0, W: 0xd1, X: 0xd2, Y: 0xd3, Z: 0xd4,
  a: 0xd5, b: 0xd6, c: 0xd7, d: 0xd8, e: 0xd9, f: 0xda, g: 0xdb,
  h: 0xdc, i: 0xdd, j: 0xde, k: 0xdf, l: 0xe0, m: 0xe1, n: 0xe2,
  o: 0xe3, p: 0xe4, q: 0xe5, r: 0xe6, s: 0xe7, t: 0xe8, u: 0xe9,
  v: 0xea, w: 0xeb, x: 0xec, y: 0xed, z: 0xee,
  Á: 0x02, É: 0x06, Í: 0x5a, Ó: 0x0e, Ú: 0x12, Ñ: 0x14,
  á: 0x17, é: 0x1b, í: 0x6f, ó: 0x23, ú: 0x27, ñ: 0x29,
};

function encodeGen3(text: string, terminate = true): number[] {
  const out: number[] = [];
  for (const ch of text) {
    const b = GEN3_CHAR_MAP[ch];
    out.push(b !== undefined ? b : 0x00);
  }
  if (terminate) out.push(0xff);
  return out;
}

/**
 * Crisp 5x7 proportional GBA pixel-art font (bits 4..0 = left..right pixels)
 * Covers digits 0-9, A-Z, Spanish accented Á É Í Ó Ú Ñ, and punctuation.
 */
interface GlyphDef {
  gen3Bytes: number[];
  advance: number; // pixel advance including 1px kerning gap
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
  // A..Z (indices 10..35; lowercase maps to crisp uppercase)
  { gen3Bytes: [0xbb, 0xd5], advance: 5, rows: [0x0c, 0x12, 0x12, 0x1e, 0x12, 0x12, 0x12] }, // A
  { gen3Bytes: [0xbc, 0xd6], advance: 5, rows: [0x1c, 0x12, 0x12, 0x1c, 0x12, 0x12, 0x1c] }, // B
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
  { gen3Bytes: [0xad], advance: 3, rows: [0x00, 0x00, 0x00, 0x00, 0x00, 0x10, 0x10] }, // .
  { gen3Bytes: [0xf0], advance: 3, rows: [0x00, 0x10, 0x10, 0x00, 0x10, 0x10, 0x00] }, // :
  { gen3Bytes: [0xae], advance: 5, rows: [0x00, 0x00, 0x00, 0x1e, 0x00, 0x00, 0x00] }, // -
  { gen3Bytes: [0x2e], advance: 5, rows: [0x00, 0x08, 0x08, 0x1c, 0x08, 0x08, 0x00] }, // +
  { gen3Bytes: [0x5b], advance: 6, rows: [0x19, 0x1a, 0x04, 0x04, 0x08, 0x13, 0x13] }, // %
  { gen3Bytes: [0xac], advance: 5, rows: [0x0c, 0x12, 0x02, 0x04, 0x08, 0x00, 0x08] }, // ?
  { gen3Bytes: [0xba], advance: 5, rows: [0x02, 0x02, 0x04, 0x08, 0x10, 0x10, 0x00] }, // /
  { gen3Bytes: [0x5c], advance: 4, rows: [0x04, 0x08, 0x10, 0x10, 0x10, 0x08, 0x04] }, // (
  { gen3Bytes: [0x5d], advance: 4, rows: [0x10, 0x08, 0x04, 0x04, 0x04, 0x08, 0x10] }, // )
  { gen3Bytes: [0xab], advance: 3, rows: [0x10, 0x10, 0x10, 0x10, 0x10, 0x00, 0x10] }, // !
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
    for (const b of def.gen3Bytes) {
      gen3ToGlyph[b & 0xff] = idx;
    }
  });

  return { gen3ToGlyph, glyphAdvances, fontBitmaps };
}

/**
 * Deterministic ARM7TDMI Thumb-1 assembler with symbolic branches,
 * automatic 4-byte aligned literal pools (constants + label addresses),
 * and read-only data/pointer-table emission.
 */
class ThumbAssembler {
  private baseAddr: number;
  private halfwords: number[] = [];
  private labels = new Map<string, number>();
  private branchFixups: Array<{
    index: number;
    type: 'b' | 'bcond' | 'bl';
    cond?: number;
    label: string;
  }> = [];
  private literalPool: Array<{
    index: number;
    rd: number;
    value?: number;
    label?: string;
    thumbBit?: boolean;
  }> = [];
  private flushedPools: Array<{
    poolStartOffset: number;
    poolStartHalfword: number;
    entries: Array<{
      index: number;
      rd: number;
      value?: number;
      label?: string;
      thumbBit?: boolean;
    }>;
    litToPoolIdx: number[];
  }> = [];
  private dataBlocks: Array<{
    label: string;
    bytes: number[];
    align: number;
  }> = [];
  private ptrTables: Array<{
    label: string;
    targets: string[];
  }> = [];

  constructor(baseAddr: number) {
    this.baseAddr = baseAddr >>> 0;
  }

  get currentOffset(): number {
    return this.halfwords.length * 2;
  }

  label(name: string): this {
    this.labels.set(name, this.currentOffset);
    return this;
  }

  emit16(hw: number): this {
    this.halfwords.push(hw & 0xffff);
    return this;
  }

  nop(): this {
    return this.emit16(0x46c0);
  }

  push(regMask: number, includeLr = false): this {
    return this.emit16(0xb400 | (includeLr ? 0x0100 : 0) | (regMask & 0xff));
  }

  pop(regMask: number, includePc = false): this {
    return this.emit16(0xbc00 | (includePc ? 0x0100 : 0) | (regMask & 0xff));
  }

  movImm(rd: number, imm8: number): this {
    return this.emit16(0x2000 | ((rd & 7) << 8) | (imm8 & 0xff));
  }

  cmpImm(rd: number, imm8: number): this {
    return this.emit16(0x2800 | ((rd & 7) << 8) | (imm8 & 0xff));
  }

  addImm8(rd: number, imm8: number): this {
    return this.emit16(0x3000 | ((rd & 7) << 8) | (imm8 & 0xff));
  }

  subImm8(rd: number, imm8: number): this {
    return this.emit16(0x3800 | ((rd & 7) << 8) | (imm8 & 0xff));
  }

  movLo(rd: number, rs: number): this {
    return this.emit16(0x1c00 | ((rs & 7) << 3) | (rd & 7));
  }

  addReg(rd: number, rs: number, rn: number): this {
    return this.emit16(0x1800 | ((rn & 7) << 6) | ((rs & 7) << 3) | (rd & 7));
  }

  subReg(rd: number, rs: number, rn: number): this {
    return this.emit16(0x1a00 | ((rn & 7) << 6) | ((rs & 7) << 3) | (rd & 7));
  }

  lslImm(rd: number, rs: number, imm5: number): this {
    return this.emit16(0x0000 | ((imm5 & 0x1f) << 6) | ((rs & 7) << 3) | (rd & 7));
  }

  lsrImm(rd: number, rs: number, imm5: number): this {
    return this.emit16(0x0800 | ((imm5 & 0x1f) << 6) | ((rs & 7) << 3) | (rd & 7));
  }

  andReg(rd: number, rs: number): this {
    return this.emit16(0x4000 | ((rs & 7) << 3) | (rd & 7));
  }

  lslReg(rd: number, rs: number): this {
    return this.emit16(0x4080 | ((rs & 7) << 3) | (rd & 7));
  }

  lsrReg(rd: number, rs: number): this {
    return this.emit16(0x40c0 | ((rs & 7) << 3) | (rd & 7));
  }

  tst(rd: number, rs: number): this {
    return this.emit16(0x4200 | ((rs & 7) << 3) | (rd & 7));
  }

  negReg(rd: number, rs: number): this {
    return this.emit16(0x4240 | ((rs & 7) << 3) | (rd & 7));
  }

  cmpReg(rd: number, rs: number): this {
    return this.emit16(0x4280 | ((rs & 7) << 3) | (rd & 7));
  }

  orrReg(rd: number, rs: number): this {
    return this.emit16(0x4300 | ((rs & 7) << 3) | (rd & 7));
  }

  mul(rd: number, rs: number): this {
    return this.emit16(0x4340 | ((rs & 7) << 3) | (rd & 7));
  }

  bicReg(rd: number, rs: number): this {
    return this.emit16(0x4380 | ((rs & 7) << 3) | (rd & 7));
  }

  movHi(rd: number, rs: number): this {
    const h1 = (rd >> 3) & 1;
    const h2 = (rs >> 3) & 1;
    return this.emit16(0x4600 | (h1 << 7) | (h2 << 6) | ((rs & 7) << 3) | (rd & 7));
  }

  bx(rs: number): this {
    const h2 = (rs >> 3) & 1;
    return this.emit16(0x4700 | (h2 << 6) | ((rs & 7) << 3));
  }

  ldrReg(rd: number, rb: number, ro: number): this {
    return this.emit16(0x5800 | ((ro & 7) << 6) | ((rb & 7) << 3) | (rd & 7));
  }

  ldrbReg(rd: number, rb: number, ro: number): this {
    return this.emit16(0x5c00 | ((ro & 7) << 6) | ((rb & 7) << 3) | (rd & 7));
  }

  strImm(rd: number, rb: number, offset4 = 0): this {
    return this.emit16(0x6000 | (((offset4 >> 2) & 0x1f) << 6) | ((rb & 7) << 3) | (rd & 7));
  }

  ldrImm(rd: number, rb: number, offset4 = 0): this {
    return this.emit16(0x6800 | (((offset4 >> 2) & 0x1f) << 6) | ((rb & 7) << 3) | (rd & 7));
  }

  strbImm(rd: number, rb: number, offset = 0): this {
    return this.emit16(0x7000 | ((offset & 0x1f) << 6) | ((rb & 7) << 3) | (rd & 7));
  }

  ldrbImm(rd: number, rb: number, offset = 0): this {
    return this.emit16(0x7800 | ((offset & 0x1f) << 6) | ((rb & 7) << 3) | (rd & 7));
  }

  strhImm(rd: number, rb: number, offsetEven = 0): this {
    return this.emit16(0x8000 | (((offsetEven >> 1) & 0x1f) << 6) | ((rb & 7) << 3) | (rd & 7));
  }

  ldrhImm(rd: number, rb: number, offsetEven = 0): this {
    return this.emit16(0x8800 | (((offsetEven >> 1) & 0x1f) << 6) | ((rb & 7) << 3) | (rd & 7));
  }

  strSp(rd: number, offset4: number): this {
    return this.emit16(0x9000 | ((rd & 7) << 8) | ((offset4 >> 2) & 0xff));
  }

  ldrSp(rd: number, offset4: number): this {
    return this.emit16(0x9800 | ((rd & 7) << 8) | ((offset4 >> 2) & 0xff));
  }

  addSp(imm4: number): this {
    return this.emit16(0xb000 | ((imm4 >> 2) & 0x7f));
  }

  subSp(imm4: number): this {
    return this.emit16(0xb080 | ((imm4 >> 2) & 0x7f));
  }

  ldrLiteral(rd: number, value: number): this {
    const index = this.halfwords.length;
    this.emit16(0x4800 | ((rd & 7) << 8));
    this.literalPool.push({ index, rd, value: value >>> 0 });
    return this;
  }

  ldrLabel(rd: number, label: string, thumbBit = false): this {
    const index = this.halfwords.length;
    this.emit16(0x4800 | ((rd & 7) << 8));
    this.literalPool.push({ index, rd, label, thumbBit });
    return this;
  }

  b(label: string): this {
    const index = this.halfwords.length;
    this.emit16(0xe000);
    this.branchFixups.push({ index, type: 'b', label });
    return this;
  }

  bCond(cond: number, label: string): this {
    const index = this.halfwords.length;
    this.emit16(0xd000 | ((cond & 0xf) << 8));
    this.branchFixups.push({ index, type: 'bcond', cond, label });
    return this;
  }

  bl(label: string): this {
    const index = this.halfwords.length;
    this.emit16(0xf000);
    this.emit16(0xf800);
    this.branchFixups.push({ index, type: 'bl', label });
    return this;
  }

  /**
   * 4-argument-preserving long call via r12 (ip) and `call_ip_stub: bx ip`.
   * Preserves r0, r1, r2, r3 and sp across the call!
   */
  blxLong(targetGbaAddr: number): this {
    return this.push(1 << 3)
      .ldrLiteral(3, (targetGbaAddr | 1) >>> 0)
      .movHi(12, 3)
      .pop(1 << 3)
      .bl('call_ip_stub');
  }

  beq(label: string) { return this.bCond(0x0, label); }
  bne(label: string) { return this.bCond(0x1, label); }
  bcs(label: string) { return this.bCond(0x2, label); }
  bcc(label: string) { return this.bCond(0x3, label); }
  bge(label: string) { return this.bCond(0xa, label); }
  blt(label: string) { return this.bCond(0xb, label); }

  addData(label: string, bytes: number[], align = 4): this {
    this.dataBlocks.push({ label, bytes: [...bytes], align });
    return this;
  }

  addPtrTable(label: string, targets: string[]): this {
    this.ptrTables.push({ label, targets: [...targets] });
    return this;
  }

  getLabelGbaAddr(label: string): number {
    const off = this.labels.get(label);
    if (off === undefined) throw new Error(`Undefined Thumb label: ${label}`);
    return (this.baseAddr + off) >>> 0;
  }

  flushLiteralPool(): this {
    if (this.literalPool.length === 0) return this;
    if (this.currentOffset % 4 !== 0) {
      this.nop();
    }
    const poolKeys: string[] = [];
    const poolKeyToIdx = new Map<string, number>();
    const litToPoolIdx: number[] = [];

    for (const lit of this.literalPool) {
      const key = lit.label
        ? `L:${lit.label}:${lit.thumbBit ? 1 : 0}`
        : `V:${(lit.value ?? 0) >>> 0}`;
      let idx = poolKeyToIdx.get(key);
      if (idx === undefined) {
        idx = poolKeys.length;
        poolKeys.push(key);
        poolKeyToIdx.set(key, idx);
      }
      litToPoolIdx.push(idx);
    }

    const poolStartOffset = this.currentOffset;
    const poolStartHalfword = this.halfwords.length;
    for (let i = 0; i < poolKeys.length; i++) {
      this.emit16(0);
      this.emit16(0);
    }

    this.flushedPools.push({
      poolStartOffset,
      poolStartHalfword,
      entries: this.literalPool,
      litToPoolIdx,
    });
    this.literalPool = [];
    return this;
  }

  finalize(): Uint8Array {
    this.flushLiteralPool();

    const byteTail: number[] = [];
    const codeAndPoolBytesLen = this.halfwords.length * 2;

    const appendAligned = (align: number) => {
      while ((codeAndPoolBytesLen + byteTail.length) % align !== 0) {
        byteTail.push(0x00);
      }
    };

    for (const block of this.dataBlocks) {
      appendAligned(block.align);
      this.labels.set(block.label, codeAndPoolBytesLen + byteTail.length);
      for (const b of block.bytes) byteTail.push(b & 0xff);
    }

    for (const tbl of this.ptrTables) {
      appendAligned(4);
      this.labels.set(tbl.label, codeAndPoolBytesLen + byteTail.length);
      for (const targetLabel of tbl.targets) {
        const targetOff = this.labels.get(targetLabel);
        if (targetOff === undefined) {
          throw new Error(`Undefined pointer table target: ${targetLabel}`);
        }
        const addr = (this.baseAddr + targetOff) >>> 0;
        byteTail.push(addr & 0xff, (addr >>> 8) & 0xff, (addr >>> 16) & 0xff, (addr >>> 24) & 0xff);
      }
    }
    appendAligned(4);

    for (const pool of this.flushedPools) {
      for (let i = 0; i < pool.entries.length; i++) {
        const lit = pool.entries[i];
        const poolIdx = pool.litToPoolIdx[i];
        let resolvedVal = 0;
        if (lit.label) {
          const targetOff = this.labels.get(lit.label);
          if (targetOff === undefined) {
            throw new Error(`Undefined literal label: ${lit.label}`);
          }
          resolvedVal = ((this.baseAddr + targetOff) | (lit.thumbBit ? 1 : 0)) >>> 0;
        } else {
          resolvedVal = (lit.value ?? 0) >>> 0;
        }
        this.halfwords[pool.poolStartHalfword + poolIdx * 2] = resolvedVal & 0xffff;
        this.halfwords[pool.poolStartHalfword + poolIdx * 2 + 1] = (resolvedVal >>> 16) & 0xffff;

        const poolByteOff = pool.poolStartOffset + poolIdx * 4;
        const instrByteOff = lit.index * 2;
        const pcAligned = (instrByteOff + 4) & ~3;
        const delta = poolByteOff - pcAligned;
        if (delta < 0 || delta > 1020 || delta % 4 !== 0) {
          throw new Error(`Literal pool offset out of range (${delta} bytes) at instr ${lit.index}`);
        }
        this.halfwords[lit.index] = 0x4800 | ((lit.rd & 7) << 8) | ((delta >> 2) & 0xff);
      }
    }

    for (const fix of this.branchFixups) {
      const targetOff = this.labels.get(fix.label);
      if (targetOff === undefined) {
        throw new Error(`Undefined Thumb branch label: ${fix.label}`);
      }
      const pcOff = fix.index * 2 + 4;
      const delta = targetOff - pcOff;

      if (fix.type === 'bcond') {
        const imm8 = delta >> 1;
        if (imm8 < -128 || imm8 > 127) {
          throw new Error(`Conditional branch out of range to ${fix.label}: ${delta}`);
        }
        this.halfwords[fix.index] = 0xd000 | (((fix.cond ?? 0) & 0xf) << 8) | (imm8 & 0xff);
      } else if (fix.type === 'b') {
        const imm11 = delta >> 1;
        if (imm11 < -1024 || imm11 > 1023) {
          throw new Error(`Unconditional branch out of range to ${fix.label}: ${delta}`);
        }
        this.halfwords[fix.index] = 0xe000 | (imm11 & 0x7ff);
      } else if (fix.type === 'bl') {
        const hi = (delta >> 12) & 0x7ff;
        const lo = (delta >> 1) & 0x7ff;
        this.halfwords[fix.index] = 0xf000 | hi;
        this.halfwords[fix.index + 1] = 0xf800 | lo;
      }
    }

    const out = new Uint8Array(codeAndPoolBytesLen + byteTail.length);
    for (let i = 0; i < this.halfwords.length; i++) {
      out[i * 2] = this.halfwords[i] & 0xff;
      out[i * 2 + 1] = (this.halfwords[i] >>> 8) & 0xff;
    }
    for (let i = 0; i < byteTail.length; i++) {
      out[codeAndPoolBytesLen + i] = byteTail[i];
    }
    return out;
  }
}

/**
 * Build an 8-byte (or 10-byte if 4n+2 aligned) Thumb trampoline:
 * [nop if unaligned]; ldr r3, [pc, #0]; bx r3; .word target | 1
 */
function buildTrampoline(siteAddr: number, targetAddr: number): Uint8Array {
  const needsNop = siteAddr % 4 !== 0;
  const targetThumb = (targetAddr | 1) >>> 0;
  const bytes = new Uint8Array(needsNop ? 10 : 8);
  let i = 0;
  if (needsNop) {
    bytes[i++] = 0xc0;
    bytes[i++] = 0x46;
  }
  bytes[i++] = 0x00; // ldr r3, [pc, #0]
  bytes[i++] = 0x4b;
  bytes[i++] = 0x18; // bx r3
  bytes[i++] = 0x47;
  bytes[i++] = targetThumb & 0xff;
  bytes[i++] = (targetThumb >>> 8) & 0xff;
  bytes[i++] = (targetThumb >>> 16) & 0xff;
  bytes[i++] = (targetThumb >>> 24) & 0xff;
  return bytes;
}

function assert4ArgColoredTextPrinter(analysis: RomAnalysisResult, codeLabel: string): void {
  if (!analysis.rawRom || !analysis.nativeSymbols.summaryPrintColoredText) return;
  const fnOff = analysis.nativeSymbols.summaryPrintColoredText - 0x08000000;
  if (fnOff >= 0 && fnOff + 0x1c <= analysis.rawRom.length) {
    for (let m = 0; m < 0x1c; m += 2) {
      const hw = analysis.rawRom[fnOff + m] | (analysis.rawRom[fnOff + m + 1] << 8);
      if (hw === 0xb081 || hw === 0x9b07) {
        throw new Error(
          `Símbolo incompatible detectado en ${codeLabel} (${formatHex(analysis.nativeSymbols.summaryPrintColoredText)} usa 5 argumentos). Comparte el volcado de análisis para ajustarlo.`
        );
      }
    }
  }
}

export function patchRubyRomSpanish(
  analysis: RomAnalysisResult,
  options: PatchOptions
): PatchExecutionReport {
  if (analysis.target !== 'AXVS') {
    throw new Error(
      `Región incorrecta: el parcheador de Rubí Español (AXVS) no acepta ROMs ${analysis.header.gameCode}.`
    );
  }
  return buildPatchedRubyBinary(analysis, options, RUBY_REGION_PROFILES.AXVS);
}

export function patchRubyRomEnglish(
  analysis: RomAnalysisResult,
  options: PatchOptions
): PatchExecutionReport {
  if (analysis.target !== 'AXVE') {
    throw new Error(
      `Región incorrecta: el parcheador de Rubí Inglés (AXVE) no acepta ROMs ${analysis.header.gameCode}.`
    );
  }
  assert4ArgColoredTextPrinter(analysis, 'AXVE');
  return buildPatchedRubyBinary(analysis, options, RUBY_REGION_PROFILES.AXVE);
}

export function patchSapphireRomSpanish(
  analysis: RomAnalysisResult,
  options: PatchOptions
): PatchExecutionReport {
  if (analysis.target !== 'AXPS') {
    throw new Error(
      `Región incorrecta: el parcheador de Zafiro Español (AXPS) no acepta ROMs ${analysis.header.gameCode}.`
    );
  }
  assert4ArgColoredTextPrinter(analysis, 'AXPS');
  return buildPatchedRubyBinary(analysis, options, RUBY_REGION_PROFILES.AXPS);
}

export function patchSapphireRomEnglish(
  analysis: RomAnalysisResult,
  options: PatchOptions
): PatchExecutionReport {
  if (analysis.target !== 'AXPE') {
    throw new Error(
      `Región incorrecta: el parcheador de Zafiro Inglés (AXPE) no acepta ROMs ${analysis.header.gameCode}.`
    );
  }
  assert4ArgColoredTextPrinter(analysis, 'AXPE');
  return buildPatchedRubyBinary(analysis, options, RUBY_REGION_PROFILES.AXPE);
}

export function patchRubyRomBinary(
  analysis: RomAnalysisResult,
  options: PatchOptions
): PatchExecutionReport {
  switch (analysis.target) {
    case 'AXVS':
      return patchRubyRomSpanish(analysis, options);
    case 'AXVE':
      return patchRubyRomEnglish(analysis, options);
    case 'AXPS':
      return patchSapphireRomSpanish(analysis, options);
    case 'AXPE':
      return patchSapphireRomEnglish(analysis, options);
  }
}

/**
 * Internal ARM7TDMI Thumb-1 assembler & ROM injector for Ruby & Sapphire (pokeruby).
 * Uses BG0 4bpp 16-bit-safe pixel rendering + Palette 13 (exact native Ruby/Sapphire Page 2 colors)
 * so the left portrait card, animated Pokémon sprite, top bar, Poké Ball & Lv remain 100% live!
 */
function buildPatchedRubyBinary(
  analysis: RomAnalysisResult,
  options: PatchOptions,
  profile: RubyRegionProfile
): PatchExecutionReport {
  if (!analysis.rawRom) {
    throw new Error(`Primero debes cargar una ROM .gba limpia (${profile.regionName}).`);
  }

  const ns = analysis.nativeSymbols;
  if (!ns.ready) {
    throw new Error(
      `No se pudieron verificar todos los símbolos nativos (${ns.missing.join(', ')}). Comparte el análisis profundo para ajustarlo sin riesgo.`
    );
  }
  const daycareStep = ns.daycareStepCounter?.ready
    ? ns.daycareStepCounter
    : scanDaycareStepCounter(
        analysis.rawRom,
        'pokeruby',
        ns.getMonData,
        analysis.trainerCardSidSymbols?.saveBlock2Addr
      );

  const warnings: string[] = [];
  if (!analysis.header.isRuby && !analysis.header.isSapphire) {
    warnings.push(
      `La ROM cargada (${analysis.header.gameCode}) no es AXVE/AXVS/AXPE/AXPS. Prueba en copia de respaldo.`
    );
  }
  if (!ns.playSE) {
    warnings.push('No se localizó PlaySE en esta ROM; la pantalla abrirá en silencio.');
  }

  const romCopy = new Uint8Array(analysis.rawRom);
  const freeSpaceAddr = (analysis.selectedFreeSpace + 3) & ~3;
  const freeSpaceFileOff = freeSpaceAddr - 0x08000000;

  if (freeSpaceFileOff < 0 || freeSpaceFileOff + 0x1800 > romCopy.length) {
    throw new Error(`Offset de espacio libre fuera de rango: ${formatHex(freeSpaceAddr)}`);
  }

  const asm = new ThumbAssembler(freeSpaceAddr);

  const R0 = 1 << 0;
  const R1 = 1 << 1;
  const R2 = 1 << 2;
  const R3 = 1 << 3;
  const R4 = 1 << 4;
  const R5 = 1 << 5;
  const R6 = 1 << 6;
  const R7 = 1 << 7;

  // Proven-safe EWRAM scratch inside gSharedMem (0x02019000..0x0201E82F)
  const EWRAM_CHAR_BACKUP = 0x02019000;   // 20 KB (640 tiles = covers full 30x20 BG0 grid 0..599 + header 608..621; 4KB below ScreenBase 28)
  const EWRAM_MAP_BACKUP = 0x0201e000;    // 2 KB (32x32 BG0 tilemap)
  const EWRAM_BG0CNT_SAVED = 0x0201e806;  // u16 REG_BG0CNT
  const EWRAM_SILENT_OPEN = 0x0201e80a;   // u8 1 = Up/Down switch reopen (skip SE_WIN_OPEN)
  const EWRAM_STAY_MAGIC = 0x0201e80c;    // u32 'RUBY' = auto-reopen EV-IV after native Task_SwitchMon
  const EWRAM_VRAM_MAP = 0x0201e810;      // u32 live BG0 MapBase in VRAM
  const EWRAM_VRAM_CHAR = 0x0201e814;     // u32 live BG0 CharBase in VRAM
  const EWRAM_CANV_BASE = 0x0201e818;     // u32 active canvas starting tileId
  const EWRAM_CANV_WT = 0x0201e81c;       // u32 active canvas width in tiles
  const STAY_MAGIC_VAL = 0x52554259; // STATE_REOPEN
  const STAY_FLIP_DOWN = 0x5255425a; // Page 1->0 (DPAD_LEFT), then ChangeMon(+1), then reopen
  const STAY_FLIP_UP = 0x5255425b;   // Page 1->0 (DPAD_LEFT), then ChangeMon(-1), then reopen
  const STAY_SW_DOWN = 0x5255425c;   // Page 0 ready -> ChangeMon(+1), then reopen
  const STAY_SW_UP = 0x5255425d;     // Page 0 ready -> ChangeMon(-1), then reopen
  const STAY_REOPEN_NOW = 0x5255425e; // One-shot reopen after Egg->Normal DPAD_RIGHT flip

  const REG_BG0CNT = 0x04000008;
  const GBA_VRAM = 0x06000000;
  // IMPORTANT: BG Palette 13 (0x1A0) is pokeruby's native Summary Screen text palette!
  // BG Palette 11 (0x160) is completely unused across all Summary Screen pages (Info, Skills, Moves, Egg).
  const PAL_SLOT = 11;
  const BG_PLTT_EVIV = (0x05000000 + PAL_SLOT * 32) >>> 0; // 0x05000160

  const plttUnfadedEvIv =
    ((ns.gPlttBufferUnfaded || (ns.gPaletteFade - 0x800)) + PAL_SLOT * 32) >>> 0;
  const plttFadedEvIv =
    ((ns.gPlttBufferFaded || (ns.gPaletteFade - 0x400)) + PAL_SLOT * 32) >>> 0;

  // Palette 11 Color Indices (100% Native Ruby & Sapphire Page 2 palette)
  const C_TRANS = 0;  // transparent
  const C_TEAL = 1;   // #207878 dark teal panel background
  const C_DTEAL = 2;  // #185058 deep teal border/shadow
  const C_GOLD = 3;   // #F8B800 golden-yellow tab center
  const C_AMBER = 4;  // #D08800 warm amber tab edge
  const C_MINT = 5;   // #70D0A0 native mint green bar & card border
  const C_DMINT = 6;  // #50A880 medium mint table divider
  const C_WHITE = 7;  // #F8F8F8 pure white value boxes & white text
  const C_DARK = 8;   // #303030 crisp dark charcoal text
  const C_LGRAY = 9;  // #C0C0C0 light gray text shadow on white
  const C_MSHD = 10;  // #408060 teal-gray text shadow on mint/gold
  const C_RED = 11;   // #F02828 crisp red for (A) circle & '+' boost
  const C_BLUE = 12;  // #2878E8 crisp blue for '-' drop
  const C_LAV = 13;   // #B8A8E0 native lavender portrait panel fill
  const C_LSHD = 14;  // #8070A0 lavender text shadow
  const C_BROWN = 15; // #585040 dark brown outer border

  // =========================================================================
  // 1. LOW-LEVEL HELPERS (call_ip_stub, copy_u32, fill_u32, udivmod, copy_str)
  // =========================================================================
  asm.label('call_ip_stub').bx(12);

  // copy_u32(r0=dst, r1=src, r2=wordCount)
  asm
    .label('copy_u32')
    .ldrImm(3, 1, 0)
    .strImm(3, 0, 0)
    .addImm8(0, 4)
    .addImm8(1, 4)
    .subImm8(2, 1)
    .bne('copy_u32')
    .bx(14);

  // fill_u32(r0=dst, r1=wordVal, r2=wordCount)
  asm
    .label('fill_u32')
    .strImm(1, 0, 0)
    .addImm8(0, 4)
    .subImm8(2, 1)
    .bne('fill_u32')
    .bx(14);

  // copy_str(r0=dst, r1=src) -> returns r0 = ptr to 0xFF
  asm
    .label('copy_str')
    .ldrbImm(2, 1, 0)
    .strbImm(2, 0, 0)
    .cmpImm(2, 0xff)
    .beq('copy_str_done')
    .addImm8(0, 1)
    .addImm8(1, 1)
    .b('copy_str')
    .label('copy_str_done')
    .bx(14);

  // udivmod(r0=dividend, r1=divisor) -> r0=quotient, r1=remainder
  asm
    .label('udivmod')
    .push(R4)
    .movImm(2, 0)
    .movImm(4, 0)
    .movImm(3, 32)
    .label('udiv_loop')
    .lslImm(4, 4, 1)
    .lslImm(2, 2, 1)
    .lslImm(0, 0, 1)
    .bcc('udiv_nobit')
    .addImm8(2, 1)
    .label('udiv_nobit')
    .cmpReg(2, 1)
    .bcc('udiv_next')
    .subReg(2, 2, 1)
    .addImm8(4, 1)
    .label('udiv_next')
    .subImm8(3, 1)
    .bne('udiv_loop')
    .movLo(0, 4)
    .movLo(1, 2)
    .pop(R4)
    .bx(14);

  // refresh_bg0_vram_ptrs() -> reads REG_BG0CNT and caches MapBase & CharBase in EWRAM
  asm
    .label('refresh_bg0_vram_ptrs')
    .ldrLiteral(0, REG_BG0CNT)
    .ldrhImm(1, 0, 0)
    .ldrLiteral(2, EWRAM_BG0CNT_SAVED)
    .strhImm(1, 2, 0)
    .lsrImm(0, 1, 8)
    .movImm(2, 0x1f)
    .andReg(0, 2)
    .lslImm(0, 0, 11)
    .ldrLiteral(3, GBA_VRAM)
    .addReg(0, 0, 3)
    .ldrLiteral(2, EWRAM_VRAM_MAP)
    .strImm(0, 2, 0)
    .lsrImm(0, 1, 2)
    .movImm(2, 3)
    .andReg(0, 2)
    .lslImm(0, 0, 14)
    .addReg(0, 0, 3)
    .ldrLiteral(2, EWRAM_VRAM_CHAR)
    .strImm(0, 2, 0)
    .bx(14);

  // load_eviv_palette() -> installs Palette 11 into Unfaded, Faded & hardware BG_PLTT (never touches Pal 13!)
  asm
    .label('load_eviv_palette')
    .push(R4, true)
    .ldrLabel(4, 'eviv_palette_11')
    .ldrLiteral(0, plttUnfadedEvIv)
    .movLo(1, 4)
    .movImm(2, 8)
    .bl('copy_u32')
    .ldrLiteral(0, plttFadedEvIv)
    .movLo(1, 4)
    .movImm(2, 8)
    .bl('copy_u32')
    .ldrLiteral(0, BG_PLTT_EVIV)
    .movLo(1, 4)
    .movImm(2, 8)
    .bl('copy_u32')
    .pop(R4, true);

  // copy_bg0_vram(r0=dir: 0=VRAM->EWRAM, 1=EWRAM->VRAM)
  asm
    .label('copy_bg0_vram')
    .push(R4 | R5, true)
    .movLo(4, 0)
    .ldrLiteral(0, EWRAM_VRAM_MAP)
    .ldrImm(1, 0, 0)
    .ldrLiteral(0, EWRAM_MAP_BACKUP)
    .cmpImm(4, 0)
    .beq('cbv_m_go')
    .movLo(5, 0)
    .movLo(0, 1)
    .movLo(1, 5)
    .label('cbv_m_go')
    .movImm(2, 2)
    .lslImm(2, 2, 8) // 512 words = 2 KB
    .bl('copy_u32')
    .ldrLiteral(0, EWRAM_VRAM_CHAR)
    .ldrImm(1, 0, 0)
    .ldrLiteral(0, EWRAM_CHAR_BACKUP)
    .cmpImm(4, 0)
    .beq('cbv_c_go')
    .movLo(5, 0)
    .movLo(0, 1)
    .movLo(1, 5)
    .label('cbv_c_go')
    .movImm(2, 0x14)
    .lslImm(2, 2, 8) // 5120 words = 20 KB (640 tiles: covers full 30x20 grid 0..599 + header 608..621)
    .bl('copy_u32')
    .pop(R4 | R5, true)
    .flushLiteralPool();

  // =========================================================================
  // 2. GBA 16-BIT-SAFE BG0 PIXEL CANVAS & PROPORTIONAL 5x7 FONT RENDERER
  // =========================================================================

  // compact_preserved_bg0_tiles()
  // Moves all preserved vanilla BG0 tiles (top bar tx=0..22, left portrait card tx=0..9 except ty=14..15)
  // sequentially into tileId 1..127 so tileId 128..621 is 100% free with ZERO overlap!
  asm
    .label('compact_preserved_bg0_tiles')
    .push(R4 | R5 | R6 | R7, true)
    .movImm(4, 1) // r4 = nextFreeTile (1..126)
    .movImm(5, 0) // r5 = ty (0..19)
    .label('cpt_ty_loop')
    .movImm(6, 0) // r6 = tx (0..29)
    .label('cpt_tx_loop')
    // Skip right panel (ty >= 2 && tx >= 10)
    .cmpImm(5, 2)
    .bcc('cpt_check_hdr')
    .cmpImm(6, 10)
    .bcs('cpt_next_tx')
    // Skip left NAT/FEL patch (ty == 14 || ty == 15) across full tx=0..9 (erases '/' of /SPECIES too!)
    .cmpImm(5, 14)
    .bcc('cpt_keep')
    .cmpImm(5, 16)
    .bcs('cpt_keep')
    .b('cpt_next_tx')
    .label('cpt_check_hdr')
    // Skip top-right (A) EV-IV area (ty <= 1 && tx >= 23)
    .cmpImm(6, 23)
    .bcs('cpt_next_tx')
    .label('cpt_keep')
    // offset = ((ty << 5) + tx) << 1
    .lslImm(7, 5, 5)
    .addReg(7, 7, 6)
    .lslImm(7, 7, 1)
    .ldrLiteral(0, EWRAM_MAP_BACKUP)
    .addReg(0, 0, 7)
    .ldrhImm(2, 0, 0) // r2 = old tilemap entry
    .ldrLiteral(3, 0x03ff)
    .movLo(1, 2)
    .andReg(1, 3) // r1 = oldTileId
    .cmpImm(1, 0)
    .beq('cpt_next_tx')
    // Leave static high BG0 tiles (e.g. 'Nº' at tileId >= 640) completely untouched in place!
    .ldrLiteral(3, 624)
    .cmpReg(1, 3)
    .bcs('cpt_next_tx')
    .cmpImm(4, 127)
    .bcs('cpt_next_tx')
    // Copy 32 bytes (8 words) from EWRAM_CHAR_BACKUP + (oldTileId << 5) -> vramChar + (r4 << 5)
    .push(R2)
    .lslImm(1, 1, 5)
    .ldrLiteral(0, EWRAM_CHAR_BACKUP)
    .addReg(1, 1, 0) // r1 = src
    .lslImm(0, 4, 5)
    .ldrLiteral(3, EWRAM_VRAM_CHAR)
    .ldrImm(3, 3, 0)
    .addReg(0, 0, 3) // r0 = dst
    .movImm(2, 8)
    .bl('copy_u32')
    .pop(R2)
    // Update live vramMap entry with new compacted tileId r4, preserving palette & flip bits!
    .ldrLiteral(3, 0xfc00)
    .andReg(2, 3)
    .orrReg(2, 4)
    .ldrLiteral(0, EWRAM_VRAM_MAP)
    .ldrImm(0, 0, 0)
    .addReg(0, 0, 7)
    .strhImm(2, 0, 0)
    .addImm8(4, 1)
    .label('cpt_next_tx')
    .addImm8(6, 1)
    .cmpImm(6, 30)
    .bcc('cpt_tx_loop')
    .addImm8(5, 1)
    .cmpImm(5, 20)
    .bcc('cpt_ty_loop')
    .pop(R4 | R5 | R6 | R7, true)
    .flushLiteralPool();

  // init_canvas(r0=(topTy<<8)|leftTx, r1=(hTiles<<8)|wTiles, r2=baseTile, r3=fillWord32)
  // Sets active canvas, fills all its tiles with fillWord32, and writes Palette 13 tilemap entries.
  asm
    .label('init_canvas')
    .push(R4 | R5 | R6 | R7, true)
    .movLo(4, 0) // r4 = (topTy<<8)|leftTx
    .movLo(5, 1) // r5 = (hTiles<<8)|wTiles
    .movLo(6, 2) // r6 = baseTile
    .movLo(7, 3) // r7 = fillWord32
    // Save baseTile & wTiles in EWRAM
    .ldrLiteral(0, EWRAM_CANV_BASE)
    .strImm(6, 0, 0)
    .movImm(1, 0xff)
    .andReg(1, 5) // wTiles
    .ldrLiteral(0, EWRAM_CANV_WT)
    .strImm(1, 0, 0)
    // Fill wTiles * hTiles * 8 words at vramChar + (baseTile << 5)
    .lsrImm(2, 5, 8) // hTiles
    .mul(2, 1)       // totalTiles
    .lslImm(2, 2, 3) // totalWords = totalTiles * 8
    .lslImm(0, 6, 5)
    .ldrLiteral(3, EWRAM_VRAM_CHAR)
    .ldrImm(3, 3, 0)
    .addReg(0, 0, 3)
    .movLo(1, 7)
    .bl('fill_u32')
    // Write BG0 tilemap entries for (leftTx..leftTx+w-1, topTy..topTy+h-1) with Palette 13
    .movImm(7, 0) // dy = 0..hTiles-1
    .label('ic_dy_loop')
    .lsrImm(0, 5, 8)
    .cmpReg(7, 0)
    .bcs('ic_done')
    .movImm(3, 0) // dx = 0..wTiles-1
    .label('ic_dx_loop')
    .movImm(0, 0xff)
    .andReg(0, 5) // wTiles
    .cmpReg(3, 0)
    .bcs('ic_next_dy')
    // tilemap offset = (((topTy + dy) << 5) + (leftTx + dx)) << 1
    .lsrImm(1, 4, 8)
    .addReg(1, 1, 7)
    .lslImm(1, 1, 5)
    .movImm(2, 0xff)
    .andReg(2, 4)
    .addReg(2, 2, 3)
    .addReg(1, 1, 2)
    .lslImm(1, 1, 1)
    .ldrLiteral(2, EWRAM_VRAM_MAP)
    .ldrImm(2, 2, 0)
    .addReg(1, 1, 2)
    // entry = (PAL_SLOT << 12) | curTile (r6)
    .ldrLiteral(2, PAL_SLOT << 12)
    .orrReg(2, 6)
    .strhImm(2, 1, 0)
    .addImm8(6, 1)
    .addImm8(3, 1)
    .b('ic_dx_loop')
    .label('ic_next_dy')
    .addImm8(7, 1)
    .b('ic_dy_loop')
    .label('ic_done')
    .pop(R4 | R5 | R6 | R7, true);

  // put_pixel(r0=px, r1=py, r2=color) — 100% GBA 16-bit halfword VRAM safe!
  asm
    .label('put_pixel')
    .push(R4 | R5 | R6 | R7)
    .lsrImm(4, 0, 3) // tx = px >> 3
    .lsrImm(5, 1, 3) // ty = py >> 3
    .ldrLiteral(6, EWRAM_CANV_WT)
    .ldrImm(6, 6, 0)
    .mul(5, 6)
    .addReg(5, 5, 4)
    .ldrLiteral(6, EWRAM_CANV_BASE)
    .ldrImm(6, 6, 0)
    .addReg(5, 5, 6) // tileId
    .lslImm(5, 5, 5)
    .ldrLiteral(6, EWRAM_VRAM_CHAR)
    .ldrImm(6, 6, 0)
    .addReg(5, 5, 6) // tileAddr
    .movImm(6, 7)
    .andReg(6, 1)    // py & 7
    .lslImm(6, 6, 2) // row * 4
    .addReg(5, 5, 6)
    .movImm(6, 4)
    .andReg(6, 0)    // px & 4
    .lsrImm(6, 6, 1) // 0 or 2 (always even halfword offset!)
    .addReg(5, 5, 6)
    .movImm(6, 3)
    .andReg(6, 0)    // px & 3
    .lslImm(6, 6, 2) // shift = (px & 3) * 4 (0, 4, 8, 12)
    .movImm(7, 0x0f)
    .lslReg(7, 6)    // nibble mask
    .movImm(4, 0x0f)
    .andReg(4, 2)    // color & 0xF
    .lslReg(4, 6)    // shifted color nibble
    .ldrhImm(3, 5, 0)
    .bicReg(3, 7)
    .orrReg(3, 4)
    .strhImm(3, 5, 0)
    .pop(R4 | R5 | R6 | R7)
    .bx(14);

  // fill_rect(r0=(y<<8)|x, r1=(h<<8)|w, r2=color)
  asm
    .label('fill_rect')
    .push(R4 | R5 | R6 | R7, true)
    .subSp(0x0c)
    .movImm(4, 0xff)
    .andReg(4, 0) // x
    .strSp(4, 0x00)
    .lsrImm(5, 0, 8) // y
    .movImm(6, 0xff)
    .andReg(6, 1) // w
    .strSp(6, 0x04)
    .lsrImm(7, 1, 8) // h
    .strSp(2, 0x08) // color
    .label('fr_y_loop')
    .cmpImm(7, 0)
    .beq('fr_done')
    .ldrSp(4, 0x00) // curX = x
    .ldrSp(6, 0x04) // remW = w
    .label('fr_x_loop')
    .cmpImm(6, 0)
    .beq('fr_next_y')
    .movLo(0, 4)
    .movLo(1, 5)
    .ldrSp(2, 0x08)
    .bl('put_pixel')
    .addImm8(4, 1)
    .subImm8(6, 1)
    .b('fr_x_loop')
    .label('fr_next_y')
    .addImm8(5, 1)
    .subImm8(7, 1)
    .b('fr_y_loop')
    .label('fr_done')
    .addSp(0x0c)
    .pop(R4 | R5 | R6 | R7, true);

  // draw_rounded_box(r0=(y<<8)|x, r1=(h<<8)|w, r2=color) -> 1px chamfered rounded rectangle
  asm
    .label('draw_rounded_box')
    .push(R4 | R5 | R6, true)
    .movLo(4, 0) // (y<<8)|x
    .movLo(5, 1) // (h<<8)|w
    .movLo(6, 2) // color
    // Horizontal center strip: (x+1, y, w-2, h)
    .addImm8(0, 1)
    .subImm8(1, 2)
    .bl('fill_rect')
    // Vertical center strip: (x, y+1, w, h-2)
    .movImm(3, 1)
    .lslImm(3, 3, 8)
    .addReg(0, 4, 3)
    .movImm(3, 2)
    .lslImm(3, 3, 8)
    .subReg(1, 5, 3)
    .movLo(2, 6)
    .bl('fill_rect')
    .pop(R4 | R5 | R6, true);

  // draw_gold_tab(r0=(y<<8)|x, r1=(h<<8)|w) -> Ruby/Sapphire signature golden-yellow section tab!
  asm
    .label('draw_gold_tab')
    .push(R4 | R5, true)
    .movLo(4, 0)
    .movLo(5, 1)
    // Amber outer edges (full width)
    .movImm(2, C_AMBER)
    .bl('fill_rect')
    // Bright gold center (x+2, y, w-4, h)
    .movLo(0, 4)
    .addImm8(0, 2)
    .movLo(1, 5)
    .subImm8(1, 4)
    .movImm(2, C_GOLD)
    .bl('fill_rect')
    .pop(R4 | R5, true)
    .flushLiteralPool();

  // draw_glyph(r0=x, r1=y, r2=(shadowCol<<8)|fgCol, r3=glyphIdx)
  // Renders crisp 5x7 glyph: pass 1 draws shadow at (x+1, y+1), pass 2 draws fg at (x, y).
  asm
    .label('draw_glyph')
    .push(R4 | R5 | R6 | R7, true)
    .subSp(0x10)
    .strSp(0, 0x00) // baseX
    .strSp(1, 0x04) // baseY
    .strSp(2, 0x08) // colors
    // glyphPtr = font_bitmaps + glyphIdx * 7
    .movImm(0, 7)
    .mul(3, 0)
    .ldrLabel(0, 'font_bitmaps')
    .addReg(0, 0, 3)
    .strSp(0, 0x0c) // glyphPtr
    // Pass 0 = shadow (if shadowCol != 0xFF), Pass 1 = fg
    .movImm(7, 0)
    .label('dg_pass')
    .ldrSp(2, 0x08)
    .cmpImm(7, 0)
    .bne('dg_use_fg')
    .lsrImm(2, 2, 8) // shadowCol
    .cmpImm(2, 0xff)
    .beq('dg_next_pass')
    .b('dg_have_col')
    .label('dg_use_fg')
    .movImm(0, 0xff)
    .andReg(2, 0) // fgCol
    .label('dg_have_col')
    .movLo(6, 2) // r6 = drawColor
    .movImm(4, 0) // row = 0..6
    .label('dg_row')
    .ldrSp(0, 0x0c)
    .ldrbReg(5, 0, 4) // r5 = rowBits (bits 4..0)
    .cmpImm(5, 0)
    .beq('dg_next_row')
    .movImm(3, 0) // col = 0..4
    .label('dg_col')
    .movImm(0, 4)
    .subReg(0, 0, 3) // 4 - col
    .movLo(1, 5)
    .lsrReg(1, 0)
    .movImm(0, 1)
    .andReg(1, 0)
    .cmpImm(1, 0)
    .beq('dg_next_col')
    // Plot pixel at (baseX + col + (pass==0?1:0), baseY + row + (pass==0?1:0))
    .ldrSp(0, 0x00)
    .addReg(0, 0, 3)
    .ldrSp(1, 0x04)
    .addReg(1, 1, 4)
    .cmpImm(7, 0)
    .bne('dg_no_shd_off')
    .addImm8(0, 1)
    .addImm8(1, 1)
    .label('dg_no_shd_off')
    .movLo(2, 6)
    .push(R3)
    .bl('put_pixel')
    .pop(R3)
    .label('dg_next_col')
    .addImm8(3, 1)
    .cmpImm(3, 5)
    .bcc('dg_col')
    .label('dg_next_row')
    .addImm8(4, 1)
    .cmpImm(4, 7)
    .bcc('dg_row')
    .label('dg_next_pass')
    .addImm8(7, 1)
    .cmpImm(7, 2)
    .bcc('dg_pass')
    .addSp(0x10)
    .pop(R4 | R5 | R6 | R7, true);

  // draw_str(r0=(y<<8)|x, r1=(shadowCol<<8)|fgCol, r2=gen3StrPtr) -> returns r0 = final X
  asm
    .label('draw_str')
    .push(R4 | R5 | R6 | R7, true)
    .movImm(4, 0xff)
    .andReg(4, 0)    // r4 = curX
    .lsrImm(5, 0, 8) // r5 = y
    .movLo(6, 1)     // r6 = colors
    .movLo(7, 2)     // r7 = strPtr
    .label('ds_loop')
    .ldrbImm(0, 7, 0)
    .cmpImm(0, 0xff)
    .beq('ds_done')
    .addImm8(7, 1)
    .cmpImm(0, 0x00) // space
    .bne('ds_not_space')
    .addImm8(4, 3)
    .b('ds_loop')
    .label('ds_not_space')
    // Safety clip: stop if curX + 6 > canvasWidthPx (prevents wrap/corruption on long custom strings)
    .ldrLiteral(1, EWRAM_CANV_WT)
    .ldrImm(1, 1, 0)
    .lslImm(1, 1, 3)
    .movLo(2, 4)
    .addImm8(2, 6)
    .cmpReg(2, 1)
    .bcs('ds_done')
    .ldrLabel(1, 'gen3_to_glyph')
    .ldrbReg(3, 1, 0) // r3 = glyphIdx
    .cmpImm(3, 0xff)
    .beq('ds_loop')
    .push(R3)
    .movLo(0, 4)
    .movLo(1, 5)
    .movLo(2, 6)
    .bl('draw_glyph')
    .pop(R3)
    .ldrLabel(1, 'glyph_advances')
    .ldrbReg(0, 1, 3)
    .addReg(4, 4, 0)
    .b('ds_loop')
    .label('ds_done')
    .movLo(0, 4)
    .pop(R4 | R5 | R6 | R7, true);

  // draw_num_right(r0=(y<<8)|rightX, r1=(shadowCol<<8)|fgCol, r2=value)
  asm
    .label('draw_num_right')
    .push(R4 | R5 | R6 | R7, true)
    .movImm(4, 0xff)
    .andReg(4, 0)    // r4 = rightX
    .lsrImm(5, 0, 8) // r5 = y
    .movLo(6, 1)     // r6 = colors
    .ldrLiteral(0, ns.gStringVar1)
    .movLo(1, 2)
    .blxLong(ns.convertIntToDecimalString)
    // Compute exact pixel width of gStringVar1
    .ldrLiteral(7, ns.gStringVar1)
    .movImm(3, 0) // totalWidth
    .label('dnr_w_loop')
    .ldrbImm(0, 7, 0)
    .cmpImm(0, 0xff)
    .beq('dnr_w_done')
    .addImm8(7, 1)
    .ldrLabel(1, 'gen3_to_glyph')
    .ldrbReg(0, 1, 0)
    .cmpImm(0, 0xff)
    .beq('dnr_w_loop')
    .ldrLabel(1, 'glyph_advances')
    .ldrbReg(0, 1, 0)
    .addReg(3, 3, 0)
    .b('dnr_w_loop')
    .label('dnr_w_done')
    .subReg(4, 4, 3) // startX = rightX - width
    .lslImm(0, 5, 8)
    .orrReg(0, 4)
    .movLo(1, 6)
    .ldrLiteral(2, ns.gStringVar1)
    .bl('draw_str')
    .pop(R4 | R5 | R6 | R7, true);

  // draw_red_a_button(r0=x, r1=y) -> crisp 12x12 red pixel-art circle with white 'A'
  asm
    .label('draw_red_a_button')
    .push(R4 | R5 | R6 | R7, true)
    .movLo(4, 0) // x
    .movLo(5, 1) // y
    // 12x12 rounded red circle built from 4 symmetric rects
    .lslImm(0, 5, 8).orrReg(0, 4).addImm8(0, 4)
    .ldrLiteral(1, (12 << 8) | 4).movImm(2, C_RED).bl('fill_rect') // (x+4, y, 4, 12)
    .lslImm(0, 5, 8).orrReg(0, 4).addImm8(0, 2)
    .ldrLiteral(3, 1 << 8).addReg(0, 0, 3)
    .ldrLiteral(1, (10 << 8) | 8).movImm(2, C_RED).bl('fill_rect') // (x+2, y+1, 8, 10)
    .lslImm(0, 5, 8).orrReg(0, 4).addImm8(0, 1)
    .ldrLiteral(3, 2 << 8).addReg(0, 0, 3)
    .ldrLiteral(1, (8 << 8) | 10).movImm(2, C_RED).bl('fill_rect') // (x+1, y+2, 10, 8)
    .lslImm(0, 5, 8).orrReg(0, 4)
    .ldrLiteral(3, 4 << 8).addReg(0, 0, 3)
    .ldrLiteral(1, (4 << 8) | 12).movImm(2, C_RED).bl('fill_rect') // (x, y+4, 12, 4)
    // Centered white 'A' (glyph 10) at (x+4, y+3) with no shadow (0xFF)
    .movLo(0, 4).addImm8(0, 4)
    .movLo(1, 5).addImm8(1, 3)
    .ldrLiteral(2, (0xff << 8) | C_WHITE)
    .movImm(3, 10) // 'A'
    .bl('draw_glyph')
    .pop(R4 | R5 | R6 | R7, true);

  // draw_mini_b_button(r0=x, r1=y) -> crisp 9x9 red circle with white 'B' (matching top-right red (A) button)
  asm
    .label('draw_mini_b_button')
    .push(R4 | R5, true)
    .movLo(4, 0)
    .movLo(5, 1)
    // Solid red 9x9 rounded circle
    .lslImm(0, 5, 8).orrReg(0, 4).addImm8(0, 2)
    .ldrLiteral(1, (9 << 8) | 5).movImm(2, C_RED).bl('fill_rect')
    .lslImm(0, 5, 8).orrReg(0, 4).addImm8(0, 1)
    .ldrLiteral(3, 1 << 8).addReg(0, 0, 3)
    .ldrLiteral(1, (7 << 8) | 7).movImm(2, C_RED).bl('fill_rect')
    .lslImm(0, 5, 8).orrReg(0, 4)
    .ldrLiteral(3, 2 << 8).addReg(0, 0, 3)
    .ldrLiteral(1, (5 << 8) | 9).movImm(2, C_RED).bl('fill_rect')
    // Centered white 'B' (glyph 11) at (x+3, y+1) with no shadow (0xFF)
    .movLo(0, 4).addImm8(0, 3)
    .movLo(1, 5).addImm8(1, 1)
    .ldrLiteral(2, (0xff << 8) | C_WHITE)
    .movImm(3, 11) // 'B'
    .bl('draw_glyph')
    .pop(R4 | R5, true)
    .flushLiteralPool();

  // =========================================================================
  // 3. HEADER PROMPT UPDATER: draws crisp Red Circle (A) + "EV-IV" on Page 2
  //    Uses dedicated high tiles 624..637 (tx=23..29, ty=0..1, 56x16 px) with
  //    transparent color 0 so Ruby/Sapphire's native yellow-cream bar shows through!
  // =========================================================================
  asm
    .label('update_header_prompt')
    .push(R4, true)
    // Clear any prior text at tx=20..29, ty=0..1
    .movImm(0, 20)
    .movImm(1, 0)
    .movImm(2, 29)
    .movImm(3, 1)
    .blxLong(ns.menuEraseWindowRect)
    .bl('refresh_bg0_vram_ptrs')
    .bl('load_eviv_palette')
    // Init 7x2 transparent header canvas at (tx=23, ty=0), baseTile=608 (tiles 608..621, strictly above 30x20=600 vanilla text grid!)
    .ldrLiteral(0, (0 << 8) | 23)
    .ldrLiteral(1, (2 << 8) | 7)
    .ldrLiteral(2, 608)
    .movImm(3, 0) // transparent background
    .bl('init_canvas')
    // Red circle (A) at local (x=5, y=2) -> screen x=189..200, y=2..13
    .movImm(0, 5)
    .movImm(1, 2)
    .bl('draw_red_a_button')
    // "EV-IV" in crisp dark charcoal + light gray shadow at local (x=21, y=5)
    .ldrLiteral(0, (5 << 8) | 21)
    .ldrLiteral(1, (C_LGRAY << 8) | C_DARK)
    .ldrLabel(2, 'str_EV_IV')
    .bl('draw_str')
    .pop(R4, true);

  // =========================================================================
  // 4. HOOK 1 & HOOK 2: EnterSkillsPage & RedrawSkillsPage
  // =========================================================================
  asm
    .label('hook_enter_skills')
    .push(R4, true)
    .movLo(4, 0)
    .blxLong(ns.summaryPrintSkillsLabels)
    .movLo(0, 4)
    .blxLong(ns.summaryPrintSkills)
    .bl('update_header_prompt')
    .pop(R4, true);

  asm
    .label('hook_redraw_skills')
    .push(R4, true)
    .movLo(4, 0)
    .blxLong(ns.summaryClearSkills)
    .movLo(0, 4)
    .blxLong(ns.summaryPrintSkills)
    .bl('update_header_prompt')
    .pop(R4, true);

  // =========================================================================
  // 5. HOOK 3: SummaryScreenHandleKeyInput
  //    - Page 1 (HABIL. POKÉMON): A opens native EV-IV overlay; L/R/Left/Right erases red (A) EV-IV
  //    - Page 0 (INFO. POKÉMON): A on an EGG opens EV-IV overlay with Hatch Steps!
  // =========================================================================
  const inputResumeThumb = ((ns.summaryHandleInput + 8) | 1) >>> 0;
  asm
    .label('hook_summary_input')
    .push(R4 | R5, true)
    .lslImm(0, 0, 24)
    .lsrImm(4, 0, 24) // r4 = taskId
    // Check gPaletteFade.active (bit 7 of byte +7)
    .ldrLiteral(0, ns.gPaletteFade)
    .ldrbImm(0, 0, 7)
    .movImm(1, 0x80)
    .tst(0, 1)
    .beq('hi_not_fading')
    .b('hi_vanilla')
    .label('hi_not_fading')
    // Auto-reopen / Egg-safe Page-0 relay after Up/Down switch inside EV-IV!
    .ldrLiteral(0, EWRAM_STAY_MAGIC)
    .ldrImm(1, 0, 0)
    .ldrLiteral(2, STAY_REOPEN_NOW)
    .cmpReg(1, 2)
    .beq('hi_do_reopen')
    .ldrLiteral(2, STAY_MAGIC_VAL)
    .cmpReg(1, 2)
    .bne('hi_chk_flip_down')
    // If we landed on a Normal Pokémon while on Page 0 (came from an Egg), flip back to Page 1 (SKILLS) once!
    .ldrLiteral(2, ns.eSummaryScreenData)
    .ldrbImm(2, 2, 0x0b)
    .cmpImm(2, 0)
    .bne('hi_do_reopen')
    .subSp(0x68)
    .movHi(0, 13)
    .blxLong(ns.summaryGetCurrentMon)
    .movHi(0, 13)
    .movImm(1, 45) // MON_DATA_IS_EGG
    .movImm(2, 0)
    .blxLong(ns.getMonData)
    .addSp(0x68)
    .cmpImm(0, 0)
    .bne('hi_do_reopen') // Still an Egg -> stay on Page 0!
    // Egg -> Normal Pokémon: arm one-shot STAY_REOPEN_NOW & inject DPAD_RIGHT (0x10) to restore Page 2!
    .ldrLiteral(0, EWRAM_STAY_MAGIC)
    .ldrLiteral(1, STAY_REOPEN_NOW)
    .strImm(1, 0, 0)
    .ldrLiteral(0, ns.gMain)
    .movImm(1, 0x10) // DPAD_RIGHT
    .strhImm(1, 0, 0x2e)
    .strhImm(1, 0, 0x30)
    .b('hi_vanilla')

    .label('hi_do_reopen')
    .ldrLiteral(0, EWRAM_STAY_MAGIC)
    .movImm(1, 0)
    .strImm(1, 0, 0)
    .ldrLiteral(0, EWRAM_SILENT_OPEN)
    .movImm(1, 1)
    .strbImm(1, 0, 0)
    .b('hi_open_eviv')

    .label('hi_chk_flip_down')
    .ldrLiteral(2, STAY_FLIP_DOWN)
    .cmpReg(1, 2)
    .bne('hi_chk_flip_up')
    .ldrLiteral(2, STAY_SW_DOWN)
    .strImm(2, 0, 0)
    .b('hi_do_flip_p0')

    .label('hi_chk_flip_up')
    .ldrLiteral(2, STAY_FLIP_UP)
    .cmpReg(1, 2)
    .bne('hi_chk_sw_down')
    .ldrLiteral(2, STAY_SW_UP)
    .strImm(2, 0, 0)

    .label('hi_do_flip_p0')
    // If already on Page 0, skip DPAD_LEFT and switch immediately on next branch
    .ldrLiteral(0, ns.eSummaryScreenData)
    .ldrbImm(0, 0, 0x0b)
    .cmpImm(0, 0)
    .beq('hi_flip_already_p0')
    // Erase Page 2 red (A) EV-IV prompt and inject synthetic DPAD_LEFT (0x20) -> native Page 0 flip!
    .movImm(0, 20)
    .movImm(1, 0)
    .movImm(2, 29)
    .movImm(3, 1)
    .blxLong(ns.menuEraseWindowRect)
    .ldrLiteral(0, ns.gMain)
    .movImm(1, 0x20) // DPAD_LEFT
    .strhImm(1, 0, 0x2e)
    .strhImm(1, 0, 0x30)
    .b('hi_vanilla')

    .label('hi_flip_already_p0')
    .ldrLiteral(0, EWRAM_STAY_MAGIC)
    .ldrImm(1, 0, 0)

    .label('hi_chk_sw_down')
    .ldrLiteral(2, STAY_SW_DOWN)
    .cmpReg(1, 2)
    .bne('hi_chk_sw_up')
    .ldrLiteral(2, STAY_MAGIC_VAL)
    .strImm(2, 0, 0)
    .movImm(5, 1)
    .b('hi_do_relay_sw')

    .label('hi_chk_sw_up')
    .ldrLiteral(2, STAY_SW_UP)
    .cmpReg(1, 2)
    .bne('hi_normal_input')
    .ldrLiteral(2, STAY_MAGIC_VAL)
    .strImm(2, 0, 0)
    .movImm(5, 0xff)

    .label('hi_do_relay_sw');
  if (ns.summaryChangeMon) {
    asm
      .movImm(1, 1)
      .cmpImm(5, 1)
      .beq('hi_relay_call_chg')
      .negReg(1, 1) // -1
      .label('hi_relay_call_chg')
      .movLo(0, 4)
      .blxLong(ns.summaryChangeMon)
      .pop(R4 | R5, true);
  } else {
    asm
      .ldrLiteral(0, ns.gMain)
      .movImm(1, 0x80)
      .cmpImm(5, 1)
      .beq('hi_relay_inj_key')
      .movImm(1, 0x40)
      .label('hi_relay_inj_key')
      .strhImm(1, 0, 0x2e)
      .strhImm(1, 0, 0x30)
      .b('hi_vanilla');
  }
  asm
    .label('hi_normal_input')
    // Read eSummaryScreenData->currentPage (+0x0B) & gMain.newKeys (+0x2E)
    .ldrLiteral(0, ns.eSummaryScreenData)
    .ldrbImm(5, 0, 0x0b)
    .ldrLiteral(0, ns.gMain)
    .ldrhImm(1, 0, 0x2e)
    // Case A: Page 1 (HABIL. POKÉMON)
    .cmpImm(5, 1)
    .bne('hi_check_egg_p0')
    .ldrLiteral(2, 0x0330) // L | R | LEFT | RIGHT
    .tst(1, 2)
    .beq('hi_check_a')
    .movImm(0, 20)
    .movImm(1, 0)
    .movImm(2, 29)
    .movImm(3, 1)
    .blxLong(ns.menuEraseWindowRect)
    .b('hi_vanilla')
    // Case B: Page 0 (INFO. POKÉMON) — allow pressing A on an Egg!
    .label('hi_check_egg_p0')
    .cmpImm(5, 0)
    .bne('hi_vanilla')
    .movImm(0, 0x01) // A_BUTTON
    .tst(1, 0)
    .beq('hi_vanilla')
    .subSp(0x68)
    .movHi(0, 13)
    .blxLong(ns.summaryGetCurrentMon)
    .movHi(0, 13)
    .movImm(1, 45) // MON_DATA_IS_EGG
    .movImm(2, 0)
    .blxLong(ns.getMonData)
    .addSp(0x68)
    .cmpImm(0, 0)
    .beq('hi_vanilla')
    .b('hi_fresh_open')
    .label('hi_check_a')
    .movImm(0, 0x01) // A_BUTTON
    .tst(1, 0)
    .beq('hi_vanilla')
    .label('hi_fresh_open')
    .movImm(1, 0)
    .ldrLiteral(0, EWRAM_SILENT_OPEN)
    .strbImm(1, 0, 0)
    .ldrLiteral(0, EWRAM_STAY_MAGIC)
    .strImm(1, 0, 0)
    .label('hi_open_eviv')
    .movLo(0, 4) // r0 = taskId
    .bl('open_ev_iv_window')
    .pop(R4 | R5, true)
    .label('hi_vanilla')
    .ldrLiteral(0, ns.gPaletteFade)
    .ldrLiteral(3, inputResumeThumb)
    .bx(3)
    .flushLiteralPool();

  // =========================================================================
  // 6. MODAL TASK: task_ev_iv_wait(u8 taskId)
  //    Instant, glitch-free modal handler (identical snappy feel to LeafGreen!):
  //    - A / B: restores vanilla BG0 VRAM cleanly in 1 frame + plays SE_SELECT
  //    - DPAD_UP / DPAD_DOWN: restores BG0 + calls native SummaryScreen_ChangeMon + auto-reopens!
  // =========================================================================
  asm
    .label('task_ev_iv_wait')
    .push(R4 | R5, true)
    .lslImm(0, 0, 24)
    .lsrImm(4, 0, 24) // r4 = taskId
    .ldrLiteral(0, ns.gMain)
    .ldrhImm(5, 0, 0x2e) // gMain.newKeys
    .movImm(1, 0x03)     // A_BUTTON | B_BUTTON
    .tst(5, 1)
    .beq('tw_check_dpad');

  if (ns.playSE) {
    asm
      .movImm(0, 5) // SE_SELECT
      .blxLong(ns.playSE);
  }

  asm
    // Instant tear-free restore of vanilla BG0 VRAM
    .movImm(0, 1) // EWRAM -> VRAM
    .bl('copy_bg0_vram')
    .ldrLiteral(0, EWRAM_STAY_MAGIC)
    .movImm(1, 0)
    .strImm(1, 0, 0)
    // Restore gTasks[taskId].func = SummaryScreenHandleKeyInput | 1
    .lslImm(0, 4, 2)
    .addReg(0, 0, 4)
    .lslImm(0, 0, 3)
    .ldrLiteral(1, ns.gTasks)
    .addReg(0, 0, 1)
    .ldrLiteral(1, (ns.summaryHandleInput | 1) >>> 0)
    .strImm(1, 0, 0)
    .b('tw_done')

    .label('tw_check_dpad');

  if (ns.summaryChangeMon) {
    asm
      .movImm(1, 0x40) // DPAD_UP (-1)
      .tst(5, 1)
      .beq('tw_check_down')
      .movImm(5, 0xff)
      .b('tw_switch_mon')
      .label('tw_check_down')
      .movImm(1, 0x80) // DPAD_DOWN (+1)
      .tst(5, 1)
      .beq('tw_done')
      .movImm(5, 1)
      .label('tw_switch_mon')
      // Restore vanilla BG0 + native task func before calling SummaryScreen_ChangeMon
      .movImm(0, 1)
      .bl('copy_bg0_vram')
      .lslImm(0, 4, 2)
      .addReg(0, 0, 4)
      .lslImm(0, 0, 3)
      .ldrLiteral(1, ns.gTasks)
      .addReg(0, 0, 1)
      .ldrLiteral(1, (ns.summaryHandleInput | 1) >>> 0)
      .strImm(1, 0, 0)
      // Check currentPage:
      // - On Page 0 (Egg) OR on Page 1 when next slot is a Normal Pokémon: switch directly on current page!
      // - On Page 1 ONLY when next slot is an Egg: arm Page 1->0 flip first so ChangeMon NEVER skips Eggs!
      .ldrLiteral(0, ns.eSummaryScreenData)
      .ldrbImm(0, 0, 0x0b)
      .cmpImm(0, 0)
      .beq('tw_direct_switch')
      .movLo(0, 5) // 1=Down, 0xFF=Up
      .bl('is_next_slot_egg')
      .cmpImm(0, 0)
      .beq('tw_direct_switch')
      .ldrLiteral(0, EWRAM_STAY_MAGIC)
      .ldrLiteral(1, STAY_FLIP_DOWN)
      .cmpImm(5, 1)
      .beq('tw_arm_flip')
      .ldrLiteral(1, STAY_FLIP_UP)
      .label('tw_arm_flip')
      .strImm(1, 0, 0)
      .b('tw_done')
      .label('tw_direct_switch')
      // Arm auto-reopen flag & switch directly on current page (Page 2 for Normal->Normal, Page 1 for Egg->Any)
      .ldrLiteral(0, EWRAM_STAY_MAGIC)
      .ldrLiteral(1, STAY_MAGIC_VAL)
      .strImm(1, 0, 0)
      .movImm(1, 1)
      .cmpImm(5, 1)
      .beq('tw_call_chg')
      .negReg(1, 1) // -1
      .label('tw_call_chg')
      .movLo(0, 4)
      .blxLong(ns.summaryChangeMon);
  }

  asm
    .label('tw_done')
    .pop(R4 | R5, true)
    .flushLiteralPool();

  if (ns.summaryChangeMon) {
    // Helper: is_next_slot_egg(r0 = delta: 1=Down, 0xFF=Up) -> r0 = 1 if next non-empty slot is Egg, else 0
    // In pokeruby, gPlayerParty/gEnemyParty live in IWRAM (0x03xxxxxx, stride=100, 0..5, no wrap) and
    // gPokemonStorage boxes live in EWRAM (0x02xxxxxx, stride=80, 0..29, wraps 0..29).
    asm
      .label('is_next_slot_egg')
      .push(R4 | R5 | R6 | R7, true) // 20B
      .subSp(0x7c)                   // +124B => 144B (8-byte aligned)
      .movImm(4, 1)
      .cmpImm(0, 1)
      .beq('rs_egg_delta_ok')
      .negReg(4, 4) // r4 = -1
      .label('rs_egg_delta_ok')
      .ldrLiteral(0, ns.eSummaryScreenData)
      .ldrImm(5, 0, 0) // r5 = monList (+0x00)
      .lsrImm(1, 5, 24)
      .cmpImm(1, 3) // IWRAM -> Party
      .beq('rs_egg_party')
      .cmpImm(1, 2) // EWRAM -> PC Box
      .bne('rs_egg_no')
      .movImm(6, 80)
      .movImm(1, 29)
      .strSp(1, 0x6c) // maxIdx = 29
      .movImm(1, 1)
      .strSp(1, 0x70) // isBox = 1
      .b('rs_egg_getcur')
      .label('rs_egg_party')
      .movImm(6, 100)
      .movImm(1, 5)
      .strSp(1, 0x6c) // maxIdx = 5
      .movImm(1, 0)
      .strSp(1, 0x70) // isBox = 0
      .label('rs_egg_getcur')
      .movHi(0, 13)   // sp+0x00 = struct Pokemon curMon (100B)
      .blxLong(ns.summaryGetCurrentMon)
      .movHi(7, 13)   // r7 = &curMon
      // Fast candidate: eSummary + 0x09 verified against (pid, otId), else scan 0..maxIdx
      .ldrLiteral(0, ns.eSummaryScreenData)
      .ldrbImm(0, 0, 0x09)
      .ldrSp(1, 0x6c)
      .cmpReg(0, 1)
      .bCond(0xc, 'rs_egg_scan_init') // bgt
      .movLo(1, 0)
      .mul(1, 6)
      .addReg(1, 5, 1)
      .ldrImm(2, 1, 0)
      .ldrImm(3, 7, 0)
      .cmpReg(2, 3)
      .bne('rs_egg_scan_init')
      .ldrImm(2, 1, 4)
      .ldrImm(3, 7, 4)
      .cmpReg(2, 3)
      .beq('rs_egg_have_cur')
      .label('rs_egg_scan_init')
      .movImm(0, 0)
      .label('rs_egg_scan_loop')
      .ldrSp(1, 0x6c)
      .cmpReg(0, 1)
      .bCond(0xc, 'rs_egg_no') // bgt
      .movLo(1, 0)
      .mul(1, 6)
      .addReg(1, 5, 1)
      .ldrImm(2, 1, 0)
      .ldrImm(3, 7, 0)
      .cmpReg(2, 3)
      .bne('rs_egg_scan_next')
      .ldrImm(2, 1, 4)
      .ldrImm(3, 7, 4)
      .cmpReg(2, 3)
      .beq('rs_egg_have_cur')
      .label('rs_egg_scan_next')
      .addImm8(0, 1)
      .b('rs_egg_scan_loop')

      .label('rs_egg_have_cur')
      .strSp(0, 0x68) // curIdx
      .strSp(0, 0x74) // idx
      .label('rs_egg_step_loop')
      .ldrSp(0, 0x74)
      .addReg(0, 0, 4) // idx += delta
      .ldrSp(1, 0x6c)  // maxIdx
      .ldrSp(2, 0x70)  // isBox
      .cmpImm(0, 0)
      .blt('rs_egg_under')
      .cmpReg(0, 1)
      .bCond(0xc, 'rs_egg_over') // bgt
      .b('rs_egg_in_range')
      .label('rs_egg_under')
      .cmpImm(2, 0)
      .beq('rs_egg_no') // Party: no wrap
      .movLo(0, 1)      // Box: wrap to maxIdx
      .b('rs_egg_in_range')
      .label('rs_egg_over')
      .cmpImm(2, 0)
      .beq('rs_egg_no') // Party: no wrap
      .movImm(0, 0)     // Box: wrap to 0
      .label('rs_egg_in_range')
      .ldrSp(1, 0x68)   // curIdx
      .cmpReg(0, 1)
      .beq('rs_egg_no')
      .strSp(0, 0x74)
      .mul(0, 6)
      .addReg(0, 5, 0)
      .strSp(0, 0x78)   // elemPtr
      .movImm(1, 11)    // MON_DATA_SPECIES
      .movImm(2, 0)
      .blxLong(ns.getMonData)
      .cmpImm(0, 0)
      .beq('rs_egg_step_loop')
      .ldrSp(0, 0x78)
      .movImm(1, 45)    // MON_DATA_IS_EGG
      .movImm(2, 0)
      .blxLong(ns.getMonData)
      .cmpImm(0, 0)
      .beq('rs_egg_no')
      .movImm(0, 1)
      .b('rs_egg_ret')
      .label('rs_egg_no')
      .movImm(0, 0)
      .label('rs_egg_ret')
      .addSp(0x7c)
      .pop(R4 | R5 | R6 | R7, true)
      .flushLiteralPool();
  }

  // =========================================================================
  // 7. RENDERER: open_ev_iv_window(u8 taskId)
  //    Native Page-2 Overlay (keeps portrait, top bar, Poké Ball & Lv 100% live!)
  //    Stack frame (0x98 = 152 bytes):
  //      [sp+0x00..0x63] struct Pokemon (100B)
  //      [sp+0x64] taskId
  //      [sp+0x68] species
  //      [sp+0x6C] nature (0..24)
  //      [sp+0x70] totBS
  //      [sp+0x74] totEV
  //      [sp+0x78] totIV
  //      [sp+0x7C] hpTypeBits
  //      [sp+0x80] hpPowerBits
  //      [sp+0x84] isEgg (0/1)
  //      [sp+0x88] isCensored (0/1)
  //      [sp+0x8C] friendshipPct OR eggHatchSteps
  //      [sp+0x90] silentOpen
  // =========================================================================
  asm
    .label('open_ev_iv_window')
    .push(R4 | R5 | R6 | R7, true)
    .subSp(0x98)
    .strSp(0, 0x64) // taskId
    .ldrLiteral(0, EWRAM_SILENT_OPEN)
    .ldrbImm(1, 0, 0)
    .strSp(1, 0x90)
    .movImm(2, 0)
    .strbImm(2, 0, 0);

  if (ns.playSE) {
    asm
      .cmpImm(1, 0)
      .bne('oei_skip_se')
      .movImm(0, 6) // SE_WIN_OPEN
      .blxLong(ns.playSE)
      .label('oei_skip_se');
  }

  asm
    // Copy current Pokémon/Egg into [sp+0x00]
    .movHi(0, 13)
    .blxLong(ns.summaryGetCurrentMon)
    // Query MON_DATA_IS_EGG (45)
    .movHi(0, 13)
    .movImm(1, 45)
    .movImm(2, 0)
    .blxLong(ns.getMonData)
    .cmpImm(0, 0)
    .beq('oei_egg0')
    .movImm(0, 1)
    .label('oei_egg0')
    .strSp(0, 0x84);

  if (options.enableEggCensor) {
    asm.strSp(0, 0x88);
  } else {
    asm.movImm(1, 0).strSp(1, 0x88);
  }

  asm
    // Query MON_DATA_FRIENDSHIP (32):
    // Egg -> exact remaining hatch steps = ((cycles + 1) * 256) - ((eggCycleStepsRemaining + 1) & 0xFF)
    // Mon -> (val * 100) / 255 %
    .movHi(0, 13)
    .movImm(1, 32)
    .movImm(2, 0)
    .blxLong(ns.getMonData)
    .ldrSp(1, 0x84)
    .cmpImm(1, 0)
    .beq('oei_calc_fel')
    .addImm8(0, 1)
    .lslImm(0, 0, 8);
  if (daycareStep.ready && daycareStep.saveBlock1Addr) {
    asm
      .ldrLiteral(1, daycareStep.saveBlock1Addr)
      .ldrbImm(1, 1, 0)
      .addImm8(1, 1)
      .lslImm(1, 1, 24)
      .lsrImm(1, 1, 24)
      .subReg(0, 0, 1);
  }
  asm
    .b('oei_store_fel')
    .label('oei_calc_fel')
    .movImm(1, 100)
    .mul(0, 1)
    .movImm(1, 255)
    .bl('udivmod')
    .label('oei_store_fel')
    .strSp(0, 0x8c)

    // Query Species ([sp+0x68]) & Nature ([sp+0x6C])
    .movHi(0, 13)
    .movImm(1, 11) // MON_DATA_SPECIES
    .movImm(2, 0)
    .blxLong(ns.getMonData)
    .strSp(0, 0x68)
    .movHi(0, 13)
    .movImm(1, 0) // MON_DATA_PERSONALITY
    .movImm(2, 0)
    .blxLong(ns.getMonData)
    .movImm(1, 25)
    .bl('udivmod')
    .strSp(1, 0x6c)

    // Zero totals & HP bits
    .movImm(0, 0)
    .strSp(0, 0x70)
    .strSp(0, 0x74)
    .strSp(0, 0x78)
    .strSp(0, 0x7c)
    .strSp(0, 0x80)

    // Snapshot vanilla BG0 VRAM + compact preserved top/left tiles + install Palette 13
    .bl('refresh_bg0_vram_ptrs')
    .movImm(0, 0) // VRAM -> EWRAM
    .bl('copy_bg0_vram')
    .bl('compact_preserved_bg0_tiles')
    .bl('load_eviv_palette')

    // Ensure crisp red circle (A) + EV-IV stays visible in top-right (also covers Egg Page 1 "[A] SALIR")
    .ldrLiteral(0, (0 << 8) | 23)
    .ldrLiteral(1, (2 << 8) | 7)
    .ldrLiteral(2, 608)
    .movImm(3, 0)
    .bl('init_canvas')
    .movImm(0, 5)
    .movImm(1, 2)
    .bl('draw_red_a_button')
    .ldrLiteral(0, (5 << 8) | 21)
    .ldrLiteral(1, (C_LGRAY << 8) | C_DARK)
    .ldrLabel(2, 'str_EV_IV')
    .bl('draw_str')

    .b('oei_after_p1')
    .flushLiteralPool()
    .label('oei_after_p1')

    // -----------------------------------------------------------------------
    // REGION B: LEFT LAVENDER INFO PATCH (tx=0..9, ty=14..15, 80x16 px, baseTile=488..507)
    // Replaces /SPECIES (including leading '/') seamlessly with "NAT:<Nature>" + "FEL:<pct>%" (or Egg "PASOS:")
    // Leaves x=79 transparent so the native right card border on BG2 stays untouched!
    // -----------------------------------------------------------------------
    .ldrLiteral(0, (14 << 8) | 0)
    .ldrLiteral(1, (2 << 8) | 10)
    .ldrLiteral(2, 488)
    .ldrLiteral(3, 0xdddddddd) // solid native lavender (color 13)
    .bl('init_canvas')
    // Keep right border column x=79 transparent so BG2 card edge shows cleanly
    .ldrLiteral(0, (0 << 8) | 79)
    .ldrLiteral(1, (16 << 8) | 1)
    .movImm(2, C_TRANS)
    .bl('fill_rect')

    .ldrSp(0, 0x84) // isEgg?
    .cmpImm(0, 0)
    .bne('oei_left_egg')

    // Normal Mon Row 1: "NAT:<Nature>" at x=4, y=0
    .ldrLiteral(0, ns.gStringVar1)
    .ldrLabel(1, 'str_NAT_PREFIX')
    .bl('copy_str')
    .movLo(7, 0)
    .ldrSp(0, 0x6c)
    .lslImm(0, 0, 2)
    .ldrLiteral(1, ns.gNatureNamePointers)
    .ldrReg(1, 1, 0)
    .movLo(0, 7)
    .bl('copy_str')
    .ldrLiteral(0, (0 << 8) | 4)
    .ldrLiteral(1, (C_LSHD << 8) | C_WHITE)
    .ldrLiteral(2, ns.gStringVar1)
    .bl('draw_str')

    // Normal Mon Row 2: "FEL:<pct>%" at x=4, y=8
    .ldrLiteral(0, ns.gStringVar1)
    .ldrLabel(1, 'str_FEL_PREFIX')
    .bl('copy_str')
    .ldrSp(1, 0x8c)
    .blxLong(ns.convertIntToDecimalString)
    .movImm(1, 0x5b) // '%'
    .strbImm(1, 0, 0)
    .movImm(1, 0xff)
    .strbImm(1, 0, 1)
    .ldrLiteral(0, (8 << 8) | 4)
    .ldrLiteral(1, (C_LSHD << 8) | C_WHITE)
    .ldrLiteral(2, ns.gStringVar1)
    .bl('draw_str')
    .b('oei_right_panel')

    // Egg Left Info: "PASOS:" / "<steps>" at x=4
    .label('oei_left_egg')
    .ldrLiteral(0, (0 << 8) | 4)
    .ldrLiteral(1, (C_LSHD << 8) | C_WHITE)
    .ldrLabel(2, 'str_STEPS_LBL')
    .bl('draw_str')
    .ldrLiteral(0, ns.gStringVar1)
    .ldrSp(1, 0x8c)
    .blxLong(ns.convertIntToDecimalString)
    .ldrLiteral(0, (8 << 8) | 4)
    .ldrLiteral(1, (C_LSHD << 8) | C_WHITE)
    .ldrLiteral(2, ns.gStringVar1)
    .bl('draw_str')

    // -----------------------------------------------------------------------
    // REGION C: RIGHT NATIVE TEAL/MINT/GOLD/WHITE EV-IV PANEL (tx=10..29, ty=2..19, 160x144 px, baseTile=128..487)
    // -----------------------------------------------------------------------
    .label('oei_right_panel')
    .ldrLiteral(0, (2 << 8) | 10)
    .ldrLiteral(1, (18 << 8) | 20)
    .ldrLiteral(2, 128)
    .ldrLiteral(3, 0x11111111) // solid dark teal (color 1)
    .bl('init_canvas')

    // Native Ruby/Sapphire Page 2 outer brown frame (top 4px, bottom 7px) + 2px #4A4139 inner shadow bevel!
    .ldrLiteral(0, (0 << 8) | 0).ldrLiteral(1, (4 << 8) | 160).movImm(2, C_BROWN).bl('fill_rect')
    .ldrLiteral(0, (137 << 8) | 0).ldrLiteral(1, (7 << 8) | 160).movImm(2, C_BROWN).bl('fill_rect')
    .ldrLiteral(0, (4 << 8) | 0).ldrLiteral(1, (2 << 8) | 160).movImm(2, C_DTEAL).bl('fill_rect')
    .ldrLiteral(0, (4 << 8) | 0).ldrLiteral(1, (133 << 8) | 2).movImm(2, C_DTEAL).bl('fill_rect')
    .ldrLiteral(0, (135 << 8) | 0).ldrLiteral(1, (2 << 8) | 160).movImm(2, C_DTEAL).bl('fill_rect')

    .b('oei_after_p2')
    .flushLiteralPool()
    .label('oei_after_p2')

    // --- SECTION 1: TOP DUAL CARDS (P. OCULTO & POTENCIA) [y=6..27] ---
    // Left gold tab: P. OCULTO / H. POWER
    .ldrLiteral(0, (6 << 8) | 11).ldrLiteral(1, (9 << 8) | 59).bl('draw_gold_tab')
    .ldrLiteral(0, (7 << 8) | 18).ldrLiteral(1, (C_MSHD << 8) | C_WHITE).ldrLabel(2, 'str_HP_TAB').bl('draw_str')
    // Left rounded white box (mint border + white fill)
    .ldrLiteral(0, (15 << 8) | 6).ldrLiteral(1, (13 << 8) | 73).movImm(2, C_MINT).bl('draw_rounded_box')
    .ldrLiteral(0, (16 << 8) | 7).ldrLiteral(1, (11 << 8) | 71).movImm(2, C_WHITE).bl('draw_rounded_box')

    // Right gold tab: POTENCIA / POWER
    .ldrLiteral(0, (6 << 8) | 91).ldrLiteral(1, (9 << 8) | 57).bl('draw_gold_tab')
    .ldrLiteral(0, (7 << 8) | 99).ldrLiteral(1, (C_MSHD << 8) | C_WHITE).ldrLabel(2, 'str_PWR_TAB').bl('draw_str')
    // Right rounded white box (mint border + white fill)
    .ldrLiteral(0, (15 << 8) | 83).ldrLiteral(1, (13 << 8) | 73).movImm(2, C_MINT).bl('draw_rounded_box')
    .ldrLiteral(0, (16 << 8) | 84).ldrLiteral(1, (11 << 8) | 71).movImm(2, C_WHITE).bl('draw_rounded_box')

    // --- SECTION 2: CENTRAL STATS TABLE (CARACTERIS.) [y=29..102] ---
    .ldrLiteral(0, (29 << 8) | 11).ldrLiteral(1, (9 << 8) | 67).bl('draw_gold_tab')
    .ldrLiteral(0, (30 << 8) | 16).ldrLiteral(1, (C_MSHD << 8) | C_WHITE).ldrLabel(2, 'str_STATS_TAB').bl('draw_str')

    // Full rounded mint card container (x=6..155, y=38..102, w=150, h=65)
    .ldrLiteral(0, (38 << 8) | 6).ldrLiteral(1, (65 << 8) | 150).movImm(2, C_MINT).bl('draw_rounded_box')
    // Pure white values interior (x=53..154, y=48..101, w=102, h=54)
    .ldrLiteral(0, (48 << 8) | 53).ldrLiteral(1, (54 << 8) | 102).movImm(2, C_WHITE).bl('fill_rect')
    // Vertical subtle mint dividers between BS | EV | IV (x=87, x=121)
    .ldrLiteral(0, (39 << 8) | 87).ldrLiteral(1, (63 << 8) | 1).movImm(2, C_DMINT).bl('fill_rect')
    .ldrLiteral(0, (39 << 8) | 121).ldrLiteral(1, (63 << 8) | 1).movImm(2, C_DMINT).bl('fill_rect')

    // Table Header Labels (ESTAD. | BS | EV | IV at y=39)
    .ldrLiteral(0, (39 << 8) | 10).ldrLiteral(1, (C_MSHD << 8) | C_WHITE).ldrLabel(2, 'str_COL_STAT').bl('draw_str')
    .ldrLiteral(0, (39 << 8) | 66).ldrLiteral(1, (C_MSHD << 8) | C_WHITE).ldrLabel(2, 'str_HDR_BS').bl('draw_str')
    .ldrLiteral(0, (39 << 8) | 100).ldrLiteral(1, (C_MSHD << 8) | C_WHITE).ldrLabel(2, 'str_HDR_EV').bl('draw_str')
    .ldrLiteral(0, (39 << 8) | 134).ldrLiteral(1, (C_MSHD << 8) | C_WHITE).ldrLabel(2, 'str_HDR_IV').bl('draw_str')

    .b('oei_after_p3')
    .flushLiteralPool()
    .label('oei_after_p3')

    // --- STAT LOOP (r4 = 0..5: HP, ATK, DEF, SPA, SPD, SPE) ---
    .movImm(4, 0)
    .label('stat_loop')
    .ldrLabel(0, 'stat_row_table')
    .lslImm(1, 4, 1)
    .addReg(0, 0, 1)
    .ldrbImm(5, 0, 0) // r5 = baseOff (0..5)
    .ldrbImm(6, 0, 1) // r6 = natIdx (0..4 or 0xFF)

    // rowY = 49 + r4 * 9 (fits 6 crisp rows in 54px interior with 1px divider!)
    .movImm(7, 9)
    .mul(7, 4)
    .addImm8(7, 49) // r7 = textY for this row

    // Horizontal subtle 1px separator line below rows 0..4 (y = rowY + 8)
    .cmpImm(4, 5)
    .bcs('sl_no_sep')
    .movLo(0, 7)
    .addImm8(0, 8)
    .lslImm(0, 0, 8)
    .addImm8(0, 7)
    .ldrLiteral(1, (1 << 8) | 148)
    .movImm(2, C_DMINT)
    .bl('fill_rect')
    .label('sl_no_sep')

    // Compute Nature modifier (0=neutral, 1=+10% red, 0xFF=-10% blue) into [sp+0x94]
    .movImm(1, 0)
    .ldrSp(0, 0x88) // isCensored Egg?
    .cmpImm(0, 0)
    .bne('sl_store_nat')
    .cmpImm(6, 0xff) // HP has no nature mod
    .beq('sl_store_nat')
    .ldrSp(0, 0x6c) // nature (0..24)
    .movImm(2, 5)
    .mul(0, 2)
    .addReg(0, 0, 6)
    .ldrLiteral(2, ns.gNatureStatTable)
    .ldrbReg(1, 2, 0) // 0=neutral, 1=+10%, 0xFF=-10%
    .label('sl_store_nat')
    .strSp(1, 0x94)

    // Choose stat label color from Nature: Red (+10%), Blue (-10%), White (neutral)
    .ldrLiteral(1, (C_MSHD << 8) | C_WHITE)
    .ldrSp(0, 0x94)
    .cmpImm(0, 1)
    .bne('sl_lbl_chk_blue')
    .ldrLiteral(1, (C_MSHD << 8) | C_RED)
    .b('sl_lbl_draw')
    .label('sl_lbl_chk_blue')
    .cmpImm(0, 0xff)
    .bne('sl_lbl_draw')
    .ldrLiteral(1, (C_MSHD << 8) | C_BLUE)

    .label('sl_lbl_draw')
    // Print stat name at (x=10, y=rowY)
    .ldrLabel(2, 'stat_label_ptrs')
    .lslImm(3, 4, 2)
    .ldrReg(2, 2, 3)
    .lslImm(0, 7, 8)
    .addImm8(0, 10)
    .bl('draw_str') // returns r0 = X right after stat label!
    .push(R0) // save postLabelX on stack

    // If censored Egg -> draw '?' in BS, EV, IV columns
    .ldrSp(0, 0x88 + 4) // +4 because R0 is pushed
    .cmpImm(0, 0)
    .beq('sl_real')
    .pop(R0)
    .lslImm(0, 7, 8).addImm8(0, 69).ldrLiteral(1, (C_LGRAY << 8) | C_DARK).ldrLabel(2, 'str_QMARK').bl('draw_str')
    .lslImm(0, 7, 8).addImm8(0, 103).ldrLiteral(1, (C_LGRAY << 8) | C_DARK).ldrLabel(2, 'str_QMARK').bl('draw_str')
    .lslImm(0, 7, 8).addImm8(0, 137).ldrLiteral(1, (C_LGRAY << 8) | C_DARK).ldrLabel(2, 'str_QMARK').bl('draw_str')
    .b('sl_next')

    .label('sl_real')
    .pop(R0) // r0 = postLabelX
    // Draw red '+' or blue '-' right after stat label if Nature affects this stat!
    .ldrSp(1, 0x94)
    .cmpImm(1, 1)
    .bne('sl_chk_minus')
    // Red '+' (glyph 45)
    .movLo(1, 7)
    .ldrLiteral(2, (C_MSHD << 8) | C_RED)
    .movImm(3, 45)
    .bl('draw_glyph')
    .b('sl_skip_nat')
    .label('sl_chk_minus')
    .cmpImm(1, 0xff)
    .bne('sl_skip_nat')
    // Blue '-' (glyph 44)
    .movLo(1, 7)
    .ldrLiteral(2, (C_MSHD << 8) | C_BLUE)
    .movImm(3, 44)
    .bl('draw_glyph')

    .label('sl_skip_nat')
    // 1) Base Stat -> accumulate totBS & draw right-aligned at rightX=81
    .ldrSp(0, 0x68)
    .movImm(1, 28)
    .mul(0, 1)
    .ldrLiteral(1, ns.gBaseStats)
    .addReg(0, 0, 1)
    .ldrbReg(2, 0, 5)
    .ldrSp(1, 0x70)
    .addReg(1, 1, 2)
    .strSp(1, 0x70)
    .lslImm(0, 7, 8).addImm8(0, 81)
    .ldrLiteral(1, (C_LGRAY << 8) | C_DARK)
    .bl('draw_num_right')

    // 2) EV -> accumulate totEV & draw right-aligned at rightX=115
    .movHi(0, 13)
    .movLo(1, 5)
    .addImm8(1, 26)
    .movImm(2, 0)
    .blxLong(ns.getMonData)
    .ldrSp(2, 0x74)
    .addReg(2, 2, 0)
    .strSp(2, 0x74)
    .movLo(2, 0)
    .lslImm(0, 7, 8).addImm8(0, 115)
    .ldrLiteral(1, (C_LGRAY << 8) | C_DARK)
    .bl('draw_num_right')

    // 3) IV -> accumulate totIV + HP bits & draw right-aligned at rightX=149 (colored Red/Blue by Nature!)
    .movHi(0, 13)
    .movLo(1, 5)
    .addImm8(1, 39)
    .movImm(2, 0)
    .blxLong(ns.getMonData)
    .movLo(6, 0)
    .ldrSp(2, 0x78)
    .addReg(2, 2, 6)
    .strSp(2, 0x78)
    // HP Type bit
    .movImm(1, 1)
    .andReg(1, 6)
    .lslReg(1, 5)
    .ldrSp(2, 0x7c)
    .orrReg(2, 1)
    .strSp(2, 0x7c)
    // HP Power bit
    .lsrImm(1, 6, 1)
    .movImm(2, 1)
    .andReg(1, 2)
    .lslReg(1, 5)
    .ldrSp(2, 0x80)
    .orrReg(2, 1)
    .strSp(2, 0x80)
    // Color IV by Nature: Red (+10%), Blue (-10%), Dark Charcoal (neutral)
    .ldrLiteral(1, (C_LGRAY << 8) | C_DARK)
    .ldrSp(0, 0x94)
    .cmpImm(0, 1)
    .bne('sl_iv_chk_blue')
    .ldrLiteral(1, (C_LGRAY << 8) | C_RED)
    .b('sl_iv_draw')
    .label('sl_iv_chk_blue')
    .cmpImm(0, 0xff)
    .bne('sl_iv_draw')
    .ldrLiteral(1, (C_LGRAY << 8) | C_BLUE)
    .label('sl_iv_draw')
    .movLo(2, 6)
    .lslImm(0, 7, 8).addImm8(0, 149)
    .bl('draw_num_right')

    .label('sl_next')
    .addImm8(4, 1)
    .cmpImm(4, 6)
    .bcs('stat_loop_done')
    .b('stat_loop')
    .label('stat_loop_done')

    .b('oei_after_p4')
    .flushLiteralPool()
    .label('oei_after_p4')

    // --- FILL SECTION 1 VALUES: P. OCULTO TYPE & POT: XX (y=18) ---
    .ldrSp(0, 0x88) // isCensored?
    .cmpImm(0, 0)
    .beq('oei_hp_real')
    .ldrLiteral(0, (18 << 8) | 38).ldrLiteral(1, (C_LGRAY << 8) | C_DARK).ldrLabel(2, 'str_QMARK').bl('draw_str')
    .ldrLiteral(0, (18 << 8) | 92).ldrLiteral(1, (C_LGRAY << 8) | C_DARK).ldrLabel(2, 'str_PWR_PREFIX').bl('draw_str')
    .lslImm(1, 0, 0)
    .ldrLiteral(0, (18 << 8) | 0).orrReg(0, 1)
    .ldrLiteral(1, (C_LGRAY << 8) | C_DARK).ldrLabel(2, 'str_QMARK').bl('draw_str')
    .b('oei_section3')

    .label('oei_hp_real')
    // Type = (hpTypeBits * 15) / 63 -> Gen 3 Type ID (1..8, 10..17)
    .ldrSp(0, 0x7c)
    .movImm(1, 15)
    .mul(0, 1)
    .movImm(1, 63)
    .bl('udivmod')
    .cmpImm(0, 8)
    .bcc('oei_hp_lo')
    .addImm8(0, 1)
    .label('oei_hp_lo')
    .addImm8(0, 1)
    .movImm(1, 7)
    .mul(0, 1)
    .ldrLiteral(1, ns.gTypeNames)
    .addReg(2, 0, 1)
    .ldrLiteral(0, (18 << 8) | 12)
    .ldrLiteral(1, (C_LGRAY << 8) | C_DARK)
    .bl('draw_str')

    // Power = ((hpPowerBits * 40) / 63) + 30 -> "POT: XX"
    .ldrLiteral(0, ns.gStringVar1)
    .ldrLabel(1, 'str_PWR_PREFIX')
    .bl('copy_str')
    .movLo(7, 0)
    .ldrSp(0, 0x80)
    .movImm(1, 40)
    .mul(0, 1)
    .movImm(1, 63)
    .bl('udivmod')
    .addImm8(0, 30)
    .movLo(1, 0)
    .movLo(0, 7)
    .blxLong(ns.convertIntToDecimalString)
    .ldrLiteral(0, (18 << 8) | 90)
    .ldrLiteral(1, (C_LGRAY << 8) | C_DARK)
    .ldrLiteral(2, ns.gStringVar1)
    .bl('draw_str')

    // --- SECTION 3: BOTTOM TOTALS CARD (TOTALES) [y=104..133] ---
    .label('oei_section3')
    .ldrLiteral(0, (104 << 8) | 11).ldrLiteral(1, (9 << 8) | 51).bl('draw_gold_tab')
    .ldrLiteral(0, (105 << 8) | 16).ldrLiteral(1, (C_MSHD << 8) | C_WHITE).ldrLabel(2, 'str_TOTALS_TAB').bl('draw_str')
    // Version status badge in free header strip right-aligned above the totals card
    .ldrLiteral(0, (105 << 8) | 97).ldrLiteral(1, (C_DARK << 8) | C_WHITE).ldrLabel(2, 'str_VERSION_STATUS').bl('draw_str')

    // Rounded mint container (x=6..155, y=113..133, w=150, h=21)
    .ldrLiteral(0, (113 << 8) | 6).ldrLiteral(1, (21 << 8) | 150).movImm(2, C_MINT).bl('draw_rounded_box')
    // White value cells:
    // Row 1 BS value (x=53..86, y=114..122, h=9)
    .ldrLiteral(0, (114 << 8) | 53).ldrLiteral(1, (9 << 8) | 34).movImm(2, C_WHITE).bl('fill_rect')
    // Row 1 IV value (x=132..154, y=114..122, h=9)
    .ldrLiteral(0, (114 << 8) | 132).ldrLiteral(1, (9 << 8) | 23).movImm(2, C_WHITE).bl('fill_rect')
    // Row 2 EV value + (B) SALIR full white bar (x=53..154, y=124..132, h=9)
    .ldrLiteral(0, (124 << 8) | 53).ldrLiteral(1, (9 << 8) | 102).movImm(2, C_WHITE).bl('fill_rect')
    // Subtle 1px horizontal divider between Row 1 and Row 2 (y=123)
    .ldrLiteral(0, (123 << 8) | 7).ldrLiteral(1, (1 << 8) | 148).movImm(2, C_DMINT).bl('fill_rect')

    // Mint Labels: TOTAL BS | TOTAL IV: | TOTAL EV:
    .ldrLiteral(0, (115 << 8) | 9).ldrLiteral(1, (C_MSHD << 8) | C_WHITE).ldrLabel(2, 'str_TOT_BS').bl('draw_str')
    .ldrLiteral(0, (115 << 8) | 89).ldrLiteral(1, (C_MSHD << 8) | C_WHITE).ldrLabel(2, 'str_TOT_IV').bl('draw_str')
    .ldrLiteral(0, (125 << 8) | 9).ldrLiteral(1, (C_MSHD << 8) | C_WHITE).ldrLabel(2, 'str_TOT_EV').bl('draw_str')

    // Totals values (or '?' if censored Egg)
    .ldrSp(0, 0x88)
    .cmpImm(0, 0)
    .beq('oei_tot_real')
    .ldrLiteral(0, (115 << 8) | 68).ldrLiteral(1, (C_LGRAY << 8) | C_DARK).ldrLabel(2, 'str_QMARK').bl('draw_str')
    .ldrLiteral(0, (115 << 8) | 141).ldrLiteral(1, (C_LGRAY << 8) | C_DARK).ldrLabel(2, 'str_QMARK').bl('draw_str')
    .ldrLiteral(0, (125 << 8) | 68).ldrLiteral(1, (C_LGRAY << 8) | C_DARK).ldrLabel(2, 'str_QMARK').bl('draw_str')
    .b('oei_exit_hint')

    .label('oei_tot_real')
    .ldrLiteral(0, (115 << 8) | 82).ldrLiteral(1, (C_LGRAY << 8) | C_DARK).ldrSp(2, 0x70).bl('draw_num_right')
    .ldrLiteral(0, (115 << 8) | 151).ldrLiteral(1, (C_LGRAY << 8) | C_DARK).ldrSp(2, 0x78).bl('draw_num_right')
    .ldrLiteral(0, (125 << 8) | 82).ldrLiteral(1, (C_LGRAY << 8) | C_DARK).ldrSp(2, 0x74).bl('draw_num_right')

    // Red circle (B) button + SALIR / EXIT in bottom-right corner
    .label('oei_exit_hint')
    .movImm(0, profile.exitWord === 'SALIR' ? 108 : 113)
    .movImm(1, 124)
    .bl('draw_mini_b_button')
    .ldrLiteral(0, (125 << 8) | (profile.exitWord === 'SALIR' ? 120 : 125))
    .ldrLiteral(1, (C_LGRAY << 8) | C_DARK)
    .ldrLabel(2, 'str_EXIT_WORD')
    .bl('draw_str')

    // Swap gTasks[taskId].func = task_ev_iv_wait | 1
    .ldrSp(4, 0x64)
    .lslImm(0, 4, 2)
    .addReg(0, 0, 4)
    .lslImm(0, 0, 3)
    .ldrLiteral(1, ns.gTasks)
    .addReg(0, 0, 1)
    .ldrLabel(1, 'task_ev_iv_wait', true)
    .strImm(1, 0, 0)

    .addSp(0x98)
    .pop(R4 | R5 | R6 | R7, true);

  // =========================================================================
  // 8. READ-ONLY DATA TABLES: PALETTE 11, PROPORTIONAL 5x7 FONT, GEN 3 STRINGS
  // =========================================================================
  const pal11Colors = [
    0x0000, // 0: transparent
    0x3dc5, // 1: #29717B exact native Ruby/Sapphire dark teal panel background
    0x1d09, // 2: #4A4139 exact native Ruby/Sapphire 2px dark shadow frame bevel
    0x02ff, // 3: #F8B800 golden-yellow section tab
    0x021a, // 4: #D08800 warm amber tab border
    0x534e, // 5: #70D0A0 native mint green bar
    0x42aa, // 6: #50A880 medium mint table divider
    0x7fff, // 7: #F8F8F8 pure white box & white text
    0x18c6, // 8: #303030 crisp dark charcoal text
    0x6318, // 9: #C0C0C0 soft gray shadow on white
    0x3208, // 10: #408060 teal-gray shadow on mint/gold
    0x14be, // 11: #F02828 crisp red (A) circle & '+'
    0x75e5, // 12: #2878E8 crisp blue '-'
    0x76b7, // 13: #BDAAEF exact native Ruby/Sapphire lavender portrait fill
    0x51d0, // 14: #8070A0 lavender text shadow
    0x296d, // 15: #6B5952 exact native Ruby/Sapphire dark brown outer border
  ];
  const pal11Bytes: number[] = [];
  for (const c of pal11Colors) {
    pal11Bytes.push(c & 0xff, (c >>> 8) & 0xff);
  }
  asm.addData('eviv_palette_11', pal11Bytes, 4);

  const { gen3ToGlyph, glyphAdvances, fontBitmaps } = buildFontTables();
  asm.addData('gen3_to_glyph', gen3ToGlyph, 4);
  asm.addData('glyph_advances', glyphAdvances, 4);
  asm.addData('font_bitmaps', fontBitmaps, 4);

  asm.addData('str_EV_IV', encodeGen3('EV-IV'));
  asm.addData('str_NAT_PREFIX', encodeGen3(profile.natPrefix));
  asm.addData('str_FEL_PREFIX', encodeGen3(profile.happinessPrefix));
  asm.addData('str_STEPS_LBL', encodeGen3(profile.stepsLabel));
  asm.addData('str_HP_TAB', encodeGen3(profile.hpTabLabel));
  asm.addData('str_PWR_TAB', encodeGen3(profile.pwrTabLabel));
  asm.addData('str_PWR_PREFIX', encodeGen3(profile.powerPrefix));
  asm.addData('str_STATS_TAB', encodeGen3(profile.statsTabLabel));
  asm.addData('str_COL_STAT', encodeGen3(profile.colStatLabel));
  asm.addData('str_HDR_BS', encodeGen3('BS'));
  asm.addData('str_HDR_EV', encodeGen3('EV'));
  asm.addData('str_HDR_IV', encodeGen3('IV'));
  asm.addData('str_TOTALS_TAB', encodeGen3(profile.totalsTabLabel));
  asm.addData('str_TOT_BS', encodeGen3(profile.totalBsLabel));
  asm.addData('str_TOT_EV', encodeGen3(profile.totalEvLabel));
  asm.addData('str_TOT_IV', encodeGen3(profile.totalIvLabel));
  asm.addData('str_EXIT_WORD', encodeGen3(profile.exitWord));
  asm.addData('str_QMARK', encodeGen3('?'));
  asm.addData(
    'str_VERSION_STATUS',
    encodeGen3(profile.exitWord === 'SALIR' ? 'ESTABLE V2.4' : 'STABLE V2.4')
  );

  profile.statLabels.forEach((lbl, idx) => {
    asm.addData(`str_stat_${idx}`, encodeGen3(lbl));
  });

  // [baseOff, natIdx] for display order: HP, ATK, DEF, SPA, SPD, SPE
  asm.addData('stat_row_table', [
    0, 0xff, // HP
    1, 0,    // ATK
    2, 1,    // DEF
    4, 3,    // SPA
    5, 4,    // SPD
    3, 2,    // SPE
  ]);

  asm.addPtrTable('stat_label_ptrs', [
    'str_stat_0',
    'str_stat_1',
    'str_stat_2',
    'str_stat_3',
    'str_stat_4',
    'str_stat_5',
  ]);

  // Assemble full EV-IV payload
  const evIvPayloadBytes = asm.finalize();

  const includeEvIvScreen = options.enableEvIvScreen !== false;

  // Build the 3 core EV-IV hook trampolines pointing into our assembled free-space payload (when enabled)
  const hooks: HookSiteRecord[] = includeEvIvScreen
    ? [
        {
          name: 'SummaryScreen_HandleInput (Botón A + Huevos)',
          addr: ns.summaryHandleInput,
          fileOffset: ns.summaryHandleInput - 0x08000000,
          bytes: buildTrampoline(ns.summaryHandleInput, asm.getLabelGbaAddr('hook_summary_input')),
        },
        {
          name: 'SummaryScreen_EnterSkillsPage (Botón A EV-IV)',
          addr: ns.summaryEnterSkills,
          fileOffset: ns.summaryEnterSkills - 0x08000000,
          bytes: buildTrampoline(ns.summaryEnterSkills, asm.getLabelGbaAddr('hook_enter_skills')),
        },
        {
          name: 'SummaryScreen_RedrawSkillsPage (Redibujo)',
          addr: ns.summaryRedrawSkills,
          fileOffset: ns.summaryRedrawSkills - 0x08000000,
          bytes: buildTrampoline(ns.summaryRedrawSkills, asm.getLabelGbaAddr('hook_redraw_skills')),
        },
      ]
    : [];

  // Optional Module 1: Reusable Repels with [!] Yes/No prompt (same repel or next available in bag)
  let injectedPayloadBytes: Uint8Array = includeEvIvScreen
    ? evIvPayloadBytes
    : new Uint8Array(0);
  const appendAlignedModule = (modBytes: Uint8Array): number => {
    const padLen = (4 - (injectedPayloadBytes.length & 3)) & 3;
    const modAddr = (freeSpaceAddr + injectedPayloadBytes.length + padLen) >>> 0;
    const combined = new Uint8Array(injectedPayloadBytes.length + padLen + modBytes.length);
    combined.set(injectedPayloadBytes, 0);
    combined.set(modBytes, injectedPayloadBytes.length + padLen);
    injectedPayloadBytes = combined;
    return modAddr;
  };

  if (options.enableReusableRepel) {
    if (analysis.repelSymbols?.ready) {
      const isSpanish = analysis.target === 'AXVS' || analysis.target === 'AXPS';
      const padLen = (4 - (injectedPayloadBytes.length & 3)) & 3;
      const repelBaseAddr = (freeSpaceAddr + injectedPayloadBytes.length + padLen) >>> 0;
      const repelMod = buildReusableRepelModule(analysis.repelSymbols, repelBaseAddr, isSpanish);
      appendAlignedModule(repelMod.payloadBytes);
      hooks.push({
        name: 'UpdateRepelCounter (Repelentes reutilizables Sí/No)',
        addr: repelMod.hookAddr,
        fileOffset: repelMod.hookFileOffset,
        bytes: repelMod.hookBytes,
      });
    } else {
      warnings.push(
        'No se localizó UpdateRepelCounter en esta ROM; se omitió el módulo opcional de repelentes reutilizables.'
      );
    }
  }

  // Optional Module 2: Auto-RTC Bedroom Wall Clock pre-fill (reads emulator/console RTC on first open)
  if (options.enableAutoRtcClock) {
    if (analysis.wallClockSymbols?.ready) {
      const padLen = (4 - (injectedPayloadBytes.length & 3)) & 3;
      const clockBaseAddr = (freeSpaceAddr + injectedPayloadBytes.length + padLen) >>> 0;
      const clockMod = buildWallClockRtcModule(analysis.wallClockSymbols, clockBaseAddr);
      appendAlignedModule(clockMod.payloadBytes);
      hooks.push({
        name: 'CB2_StartWallClock (Hora automática desde RTC)',
        addr: clockMod.hookAddr,
        fileOffset: clockMod.hookFileOffset,
        bytes: clockMod.hookBytes,
      });
    } else {
      warnings.push(
        'No se localizó CB2_StartWallClock/RtcCalcLocalTime en esta ROM; se omitió el módulo opcional de reloj RTC.'
      );
    }
  }

  // Optional Module 3: Trainer Card Secret ID (ID SECRETO / SECRET ID)
  if (options.enableTrainerCardSid) {
    if (analysis.trainerCardSidSymbols?.ready) {
      const isSpanish = analysis.target === 'AXVS' || analysis.target === 'AXPS';
      const padLen = (4 - (injectedPayloadBytes.length & 3)) & 3;
      const sidBaseAddr = (freeSpaceAddr + injectedPayloadBytes.length + padLen) >>> 0;
      const sidMod = buildTrainerCardSidModule(analysis.trainerCardSidSymbols, sidBaseAddr, isSpanish);
      appendAlignedModule(sidMod.payloadBytes);
      hooks.push({
        name: 'TrainerCard_PrintTextOnCardFront (ID Secreto / SID)',
        addr: sidMod.hookAddr,
        fileOffset: sidMod.hookFileOffset,
        bytes: sidMod.hookBytes,
      });
    } else {
      warnings.push(
        'No se localizó TrainerCard_PrintTextOnCardFront en esta ROM; se omitió el módulo opcional de ID Secreto.'
      );
    }
  }

  if (freeSpaceFileOff + injectedPayloadBytes.length > romCopy.length) {
    throw new Error(
      `El payload combinado (${injectedPayloadBytes.length} bytes) excede el tamaño de la ROM en ${formatHex(freeSpaceAddr)}.`
    );
  }

  // Write payload + all hook trampolines into ROM copy
  if (injectedPayloadBytes.length > 0) {
    romCopy.set(injectedPayloadBytes, freeSpaceFileOff);
  }
  for (const h of hooks) {
    if (h.fileOffset < 0 || h.fileOffset + h.bytes.length > romCopy.length) {
      throw new Error(`Offset de hook fuera de rango: ${h.name} (${formatHex(h.addr)})`);
    }
    romCopy.set(h.bytes, h.fileOffset);
  }

  const payloadOk = injectedPayloadBytes.every((b, idx) => romCopy[freeSpaceFileOff + idx] === b);
  const hooksOk = hooks.every((h) =>
    h.bytes.every((b, idx) => romCopy[h.fileOffset + idx] === b)
  );
  const patchedCrc32 = computeCrc32(romCopy);

  const cleanBaseName = analysis.header.fileName.replace(/\.gba$/i, '');
  const hasRepelHook = hooks.some((h) => h.name.startsWith('UpdateRepelCounter'));
  const hasClockHook = hooks.some((h) => h.name.startsWith('CB2_StartWallClock'));
  const hasSidHook = hooks.some((h) => h.name.startsWith('TrainerCard_PrintTextOnCardFront'));
  const featureParts = [
    includeEvIvScreen ? 'EV_IV' : null,
    hasRepelHook ? 'REPEL' : null,
    hasClockHook ? 'RTC' : null,
    hasSidHook ? 'SID' : null,
    includeEvIvScreen && !hasRepelHook && !hasClockHook && !hasSidHook ? 'v2' : null,
  ].filter(Boolean);
  const featureSuffix = featureParts.length > 0 ? featureParts.join('_') : 'MOD';
  const outputFileName = `${cleanBaseName}_${featureSuffix}_${analysis.target}.gba`;

  return {
    patchedRom: romCopy,
    outputFileName,
    patchedCrc32,
    verifiedReadback: payloadOk && hooksOk,
    hooks,
    hookSiteAddr: hooks[0]?.addr ?? 0,
    hookSiteBytes: hooks[0]?.bytes ?? new Uint8Array(0),
    injectedPayloadAddr: freeSpaceAddr,
    injectedPayloadBytes,
    warnings,
  };
}
