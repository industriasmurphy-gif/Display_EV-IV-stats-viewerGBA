/**
 * Real ARM7TDMI Thumb-1 Binary Assembler & Live .gba ROM Patcher
 * Injects a 100% Native Pokémon Ruby "(A) EV-IV" prompt & Acimut-inspired EV/IV/Base Stats/
 * Nature/Friendship/Hidden Power + Egg Hatch Steps screen directly into Pokémon Ruby English
 * (AXVE) and Spanish (AXVS) ROM binaries, reusing ONLY Ruby's native sprites, palettes, fonts,
 * sound effects (PlaySE), and GBA hardware fade registers (zero custom palettes/tilesets).
 */

import { computeCrc32, formatHex, RomAnalysisResult, RubyTargetId } from './gbaRomEngine';

export interface RubyRegionProfile {
  readonly target: RubyTargetId;
  readonly regionName: string;
  readonly titleBar: string;
  readonly exitHint: string;
  readonly eggLabel: string;
  readonly stepsLabel: string;
  readonly happinessPrefix: string;
  readonly hiddenPowerPrefix: string;
  readonly powerPrefix: string;
  readonly totalLabel: string;
  readonly statLabels: readonly [string, string, string, string, string, string];
  readonly headerEraseLeft: number;
  readonly headerPromptX: number;
}

export const RUBY_REGION_PROFILES: Record<RubyTargetId, RubyRegionProfile> = {
  // Verified working profile for Pokémon Edición Rubí (Español — AXVS)
  AXVS: {
    target: 'AXVS',
    regionName: 'Español (AXVS)',
    titleBar: 'POKÉMON EV-IV',
    exitHint: '(B) SALIR',
    eggLabel: 'HUEVO',
    stepsLabel: 'PASOS:',
    happinessPrefix: 'FEL:',
    hiddenPowerPrefix: 'PODER OCULTO: ',
    powerPrefix: 'POT:',
    totalLabel: 'TOTAL',
    statLabels: ['PS', 'ATQ', 'DEF', 'AT.E', 'DF.E', 'VEL'],
    headerEraseLeft: 20,
    headerPromptX: 21,
  },
  // Independent profile for Pokémon Ruby (English USA/Europe — AXVE Rev 0/1/2)
  AXVE: {
    target: 'AXVE',
    regionName: 'English (AXVE)',
    titleBar: 'POKEMON EV-IV',
    exitHint: '(B) BACK',
    eggLabel: 'EGG',
    stepsLabel: 'STEPS:',
    happinessPrefix: 'HAP:',
    hiddenPowerPrefix: 'HIDDEN POWER: ',
    powerPrefix: 'PWR:',
    totalLabel: 'TOTAL',
    statLabels: ['HP', 'ATK', 'DEF', 'SPA', 'SPD', 'SPE'],
    headerEraseLeft: 20,
    headerPromptX: 21,
  },
  // Independent profile for Pokémon Edición Zafiro (Español — AXPS Rev 0/1)
  AXPS: {
    target: 'AXPS',
    regionName: 'Español (AXPS)',
    titleBar: 'POKÉMON EV-IV',
    exitHint: '(B) SALIR',
    eggLabel: 'HUEVO',
    stepsLabel: 'PASOS:',
    happinessPrefix: 'FEL:',
    hiddenPowerPrefix: 'PODER OCULTO: ',
    powerPrefix: 'POT:',
    totalLabel: 'TOTAL',
    statLabels: ['PS', 'ATQ', 'DEF', 'AT.E', 'DF.E', 'VEL'],
    headerEraseLeft: 20,
    headerPromptX: 21,
  },
  // Independent profile for Pokémon Sapphire (English USA/Europe — AXPE Rev 0/1/2)
  AXPE: {
    target: 'AXPE',
    regionName: 'English (AXPE)',
    titleBar: 'POKEMON EV-IV',
    exitHint: '(B) BACK',
    eggLabel: 'EGG',
    stepsLabel: 'STEPS:',
    happinessPrefix: 'HAP:',
    hiddenPowerPrefix: 'HIDDEN POWER: ',
    powerPrefix: 'PWR:',
    totalLabel: 'TOTAL',
    statLabels: ['HP', 'ATK', 'DEF', 'SPA', 'SPD', 'SPE'],
    headerEraseLeft: 20,
    headerPromptX: 21,
  },
};

export interface PatchOptions {
  enableEggCensor: boolean; // Censor Egg EV/IV/BS/HP with '?' while showing Hatch Steps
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
 * Gen 3 Pokémon Ruby character encoder (pokeruby charmap)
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
  Á: 0x17, É: 0x1b, Í: 0x20, Ó: 0x24, Ú: 0x27, Ñ: 0x22,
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

/**
 * Dedicated Ruby Spanish (AXVS) patcher entrypoint — locked to the verified AXVS profile.
 */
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

/**
 * Dedicated Ruby English (AXVE) patcher entrypoint — isolated from AXVS with Rev 0/1/2 safety checks.
 */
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

/**
 * Dedicated Sapphire Spanish (AXPS) patcher entrypoint — completely isolated from Ruby.
 */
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

/**
 * Dedicated Sapphire English (AXPE) patcher entrypoint — completely isolated from Ruby & AXPS.
 */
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

/**
 * Region-aware dispatcher: routes each Ruby & Sapphire edition to its isolated entrypoint.
 */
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
 * Internal ARM7TDMI Thumb-1 assembler & ROM injector parameterized by an isolated RubyRegionProfile.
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

  if (freeSpaceFileOff < 0 || freeSpaceFileOff + 0x1000 > romCopy.length) {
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

  // Safe EWRAM scratch inside gSharedMem (ONLY 0x02019000..0x0201E80F — verified 100% safe on AXVS/AXVE!)
  const EWRAM_CHAR_BACKUP = 0x02019000;   // 20 KB (0x5000 bytes = 5120 words = 640 tiles -> all 30x20=600 screen tiles!)
  const EWRAM_MAP_BACKUP = 0x0201e000;    // 2 KB (0x0800 bytes = 512 words = full 32x32 tilemap)
  const EWRAM_DISPCNT_SAVED = 0x0201e800; // u16 saved REG_DISPCNT
  const EWRAM_BLDCNT_SAVED = 0x0201e802;  // u16 saved REG_BLDCNT
  const EWRAM_ANIM_STATE = 0x0201e804;    // u8 fade state (0=interactive, 1..7=fadeIn, 16..20=fadeOut, 22..26=fadeBack)
  const EWRAM_BG0CNT_SAVED = 0x0201e806;  // u16 saved REG_BG0CNT (priority restored on exit)
  const EWRAM_SCROLL_DELTA = 0x0201e808;  // u8 0=exit, 1=next mon (+1), 0xFF=prev mon (-1)
  const EWRAM_SILENT_OPEN = 0x0201e80a;   // u8 1 = Up/Down reopen (skip SE_WIN_OPEN & preserve EWRAM_BLDCNT_SAVED)
  const EWRAM_STAY_MAGIC = 0x0201e80c;    // u32 0x52554259 ('RUBY') = auto-reopen EV-IV after native Task_SwitchMon
  const STAY_MAGIC_VAL = 0x52554259;      // 'RUBY' — impossible to false-trigger from uninitialized gSharedMem!
  const REG_DISPCNT = 0x04000000;
  const REG_BG0CNT = 0x04000008;
  const REG_BLDCNT = 0x04000050;
  const REG_BLDY = 0x04000054;
  const GBA_VRAM = 0x06000000;

  // =========================================================================
  // 1. MICRO-HELPERS (call_ip_stub, copy_str, append_tab, append_color, copy_u32, begin_row, end_row, append_num_r, append_qmarks, udivmod)
  // =========================================================================
  asm.label('call_ip_stub').bx(12);

  // copy_str(r0=dst, r1=src) -> copies Gen3 bytes until 0xFF, returns r0 = ptr to 0xFF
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

  // append_tab(r0=cursor, r1=pixelX) -> writes [0xFC, 0x13, r1], returns r0 + 3
  asm
    .label('append_tab')
    .movImm(2, 0xfc)
    .strbImm(2, 0, 0)
    .movImm(2, 0x13)
    .strbImm(2, 0, 1)
    .strbImm(1, 0, 2)
    .addImm8(0, 3)
    .bx(14);

  // append_color(r0=cursor, r1=fg, r2=bg, r3=shadow) -> writes [0xFC, 0x04, r1, r2, r3], returns r0 + 5
  asm
    .label('append_color')
    .push(R4)
    .movImm(4, 0xfc)
    .strbImm(4, 0, 0)
    .movImm(4, 0x04) // EXT_CTRL_CODE_COLOR_HIGHLIGHT_SHADOW
    .strbImm(4, 0, 1)
    .strbImm(1, 0, 2)
    .strbImm(2, 0, 3)
    .strbImm(3, 0, 4)
    .addImm8(0, 5)
    .pop(R4)
    .bx(14);

  // copy_u32(r0=dst, r1=src, r2=wordCount) -> 100% safe CPU 32-bit block copy (never collides with Ruby Dma3Manager!)
  asm
    .label('copy_u32')
    .ldrImm(3, 1, 0)
    .strImm(3, 0, 0)
    .addImm8(0, 4)
    .addImm8(1, 4)
    .subImm8(2, 1)
    .bne('copy_u32')
    .bx(14);

  // copy_bg0_vram(r0=ewramChar, r1=ewramMap, r2=dir)
  // dir=0: VRAM -> EWRAM; dir=1: EWRAM -> VRAM (copies 2KB MapBase + 20KB CharBase cleanly)
  asm
    .label('copy_bg0_vram')
    .push(R4 | R5 | R6 | R7, true)
    .movLo(4, 0) // r4 = ewramChar
    .movLo(5, 1) // r5 = ewramMap
    .movLo(6, 2) // r6 = dir
    .ldrLiteral(0, EWRAM_BG0CNT_SAVED)
    .ldrhImm(7, 0, 0)
    .lsrImm(0, 7, 8)
    .movImm(1, 0x1f)
    .andReg(0, 1)
    .lslImm(0, 0, 11)
    .ldrLiteral(1, GBA_VRAM)
    .addReg(0, 0, 1) // r0 = vramMap
    .cmpImm(6, 0)
    .bne('cbv_map_e2v')
    .movLo(1, 0)
    .movLo(0, 5)
    .b('cbv_map_go')
    .label('cbv_map_e2v')
    .movLo(1, 5)
    .label('cbv_map_go')
    .movImm(2, 0x02)
    .lslImm(2, 2, 8) // 512 words = 2 KB
    .bl('copy_u32')
    .lsrImm(0, 7, 2)
    .movImm(1, 3)
    .andReg(0, 1)
    .lslImm(0, 0, 14)
    .ldrLiteral(1, GBA_VRAM)
    .addReg(0, 0, 1) // r0 = vramChar
    .cmpImm(6, 0)
    .bne('cbv_char_e2v')
    .movLo(1, 0)
    .movLo(0, 4)
    .b('cbv_char_go')
    .label('cbv_char_e2v')
    .movLo(1, 4)
    .label('cbv_char_go')
    .movImm(2, 0x14)
    .lslImm(2, 2, 8) // 5120 words = 20 KB = 640 tiles
    .bl('copy_u32')
    .pop(R4 | R5 | R6 | R7, true);

  // begin_row(r0=dst, r1=fg, r2=bg, r3=shadow) -> opaque color/bg/shadow + 6px left margin
  asm
    .label('begin_row')
    .push(R4, true)
    .bl('append_color')
    .movImm(1, 6)
    .bl('append_tab')
    .pop(R4, true);

  // end_row(r0=cursor) -> fills solid opaque bg across ALL 240px (tiles 0..29 edge-to-edge!), restores vanilla transparent bg, writes EOS
  asm
    .label('end_row')
    .movImm(2, 0xfc)
    .strbImm(2, 0, 0)
    .movImm(2, 0x13)
    .strbImm(2, 0, 1)
    .movImm(2, 240) // 0xF0 = full 240px (30 tiles) edge-to-edge with ZERO right gap!
    .strbImm(2, 0, 2)
    .movImm(2, 0xfc)
    .strbImm(2, 0, 3)
    .movImm(2, 0x04)
    .strbImm(2, 0, 4)
    .movImm(2, 0x02) // restore vanilla fg
    .strbImm(2, 0, 5)
    .movImm(2, 0x00) // restore vanilla transparent bg
    .strbImm(2, 0, 6)
    .movImm(2, 0x03) // restore vanilla shadow
    .strbImm(2, 0, 7)
    .movImm(2, 0xff) // EOS
    .strbImm(2, 0, 8)
    .addImm8(0, 9)
    .bx(14);

  // append_num_r(r0=cursor, r1=colBaseX, r2=value) -> right-aligns 1/2/3-digit value (6px/digit in Ruby font)
  asm
    .label('append_num_r')
    .push(R4, true)
    .movLo(4, 2)
    .cmpImm(4, 10)
    .bcs('anr_ge10')
    .addImm8(1, 12)
    .b('anr_tab')
    .label('anr_ge10')
    .cmpImm(4, 100)
    .bcs('anr_tab')
    .addImm8(1, 6)
    .label('anr_tab')
    .bl('append_tab')
    .movLo(1, 4)
    .blxLong(ns.convertIntToDecimalString)
    .pop(R4, true);

  // append_qmarks(r0=cursor) -> appends '?' at BS (146), EV (182), IV (218) for censored Eggs
  asm
    .label('append_qmarks')
    .push(R4, true)
    .movImm(1, 146)
    .bl('append_tab')
    .movImm(2, 0xac) // '?'
    .strbImm(2, 0, 0)
    .addImm8(0, 1)
    .movImm(1, 182)
    .bl('append_tab')
    .movImm(2, 0xac) // '?'
    .strbImm(2, 0, 0)
    .addImm8(0, 1)
    .movImm(1, 218)
    .bl('append_tab')
    .movImm(2, 0xac) // '?'
    .strbImm(2, 0, 0)
    .addImm8(0, 1)
    .pop(R4, true);

  // apply_eviv_dispcnt() -> hides ONLY BG1 & BG2, KEEPING BG0 + BG3 + OBJ, and sets BG0 priority=3
  // so Ruby's native animated Pokémon/Egg OBJ sprite (priority 1/2) renders IN FRONT of our white BG0 card!
  asm
    .label('apply_eviv_dispcnt')
    .ldrLiteral(0, EWRAM_DISPCNT_SAVED)
    .ldrhImm(1, 0, 0)
    .ldrLiteral(2, 0xf9ff) // clear BG1(0x0200) | BG2(0x0400), keep BG0 + BG3 + OBJ
    .andReg(1, 2)
    .ldrLiteral(2, 0x1100) // ensure BG0 (0x0100) + OBJ (0x1000) enabled
    .orrReg(1, 2)
    .ldrLiteral(0, REG_DISPCNT)
    .strhImm(1, 0, 0)
    .ldrLiteral(0, EWRAM_BG0CNT_SAVED)
    .ldrhImm(1, 0, 0)
    .movImm(2, 0x03) // BG0 priority = 3 -> behind ALL OBJ priorities (0..3), still in front of BG3!
    .orrReg(1, 2)
    .ldrLiteral(0, REG_BG0CNT)
    .strhImm(1, 0, 0)
    .bx(14);

  // udivmod(r0=unsigned u32 dividend, r1=divisor) -> r0=quotient, r1=remainder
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
    .bx(14)
    .flushLiteralPool();

  // =========================================================================
  // 2. HEADER PROMPT UPDATER: draws "(A) EV-IV" on Page 2 top-right (X=21, Y=0)
  // =========================================================================
  asm
    .label('update_header_prompt')
    .push(R4, true)
    .movLo(4, 0)
    .movImm(0, profile.headerEraseLeft)
    .movImm(1, 0)
    .movImm(2, 29)
    .movImm(3, 1)
    .blxLong(ns.menuEraseWindowRect)
    .ldrLabel(0, 'str_A_EV_IV')
    .movImm(1, 0x0d)
    .movImm(2, profile.headerPromptX)
    .movImm(3, 0)
    .blxLong(ns.summaryPrintColoredText)
    .pop(R4, true);

  // =========================================================================
  // 3. HOOK 1: SummaryScreen_EnterSkillsPage (prints labels + stats + "(A) EV-IV")
  // =========================================================================
  asm
    .label('hook_enter_skills')
    .push(R4, true)
    .movLo(4, 0)
    .blxLong(ns.summaryPrintSkillsLabels)
    .movLo(0, 4)
    .blxLong(ns.summaryPrintSkills)
    .movLo(0, 4)
    .bl('update_header_prompt')
    .pop(R4, true);

  // =========================================================================
  // 4. HOOK 2: SummaryScreen_RedrawSkillsPage (scroll Up/Down on Page 2)
  // =========================================================================
  asm
    .label('hook_redraw_skills')
    .push(R4, true)
    .movLo(4, 0)
    .blxLong(ns.summaryClearSkills)
    .movLo(0, 4)
    .blxLong(ns.summaryPrintSkills)
    .movLo(0, 4)
    .bl('update_header_prompt')
    .pop(R4, true);

  // =========================================================================
  // 5. HOOK 3: SummaryScreenHandleKeyInput
  //    - Page 1 (HABIL. POKÉMON): A opens EV-IV screen; L/R/Left/Right erases prompt
  //    - Page 0 (INFO. POKÉMON): A on an EGG opens the Egg EV-IV screen (Hatch Steps + ?)!
  // =========================================================================
  const inputResumeThumb = ((ns.summaryHandleInput + 8) | 1) >>> 0;
  asm
    .label('hook_summary_input')
    .push(R4 | R5, true)
    .lslImm(0, 0, 24)
    .lsrImm(4, 0, 24) // r4 = taskId
    // Check gPaletteFade.active (bit 7 of byte +7)
    .ldrLiteral(0, ns.gPaletteFade)
    .ldrbImm(1, 0, 7)
    .movImm(2, 0x80)
    .tst(1, 2)
    .bne('hi_ret_now')
    // Auto-reopen EV-IV screen cleanly after Ruby's native Task_SwitchMon finished an Up/Down switch!
    .ldrLiteral(0, EWRAM_STAY_MAGIC)
    .ldrImm(1, 0, 0)
    .ldrLiteral(2, STAY_MAGIC_VAL)
    .cmpReg(1, 2)
    .bne('hi_normal_input')
    .movImm(1, 0)
    .strImm(1, 0, 0) // disarm STAY_MAGIC immediately
    .ldrLiteral(0, EWRAM_SILENT_OPEN)
    .movImm(1, 1)
    .strbImm(1, 0, 0) // silent reopen (Ruby already played SE_SELECT + cry!)
    .b('hi_open_eviv')
    .label('hi_normal_input')
    // Read eSummaryScreenData->currentPage (offset 0x0B) & gMain.newKeys (offset 0x2E)
    .ldrLiteral(5, ns.eSummaryScreenData)
    .ldrbImm(3, 5, 0x0b)
    .ldrLiteral(2, ns.gMain)
    .ldrhImm(1, 2, 0x2e)
    // Case A: Page 1 (HABIL. POKÉMON)
    .cmpImm(3, 1)
    .bne('hi_check_egg_p0')
    // If leaving page (L|R|LEFT|RIGHT = 0x0330), erase "(A) EV-IV"
    .movImm(0, 0x03)
    .lslImm(0, 0, 8)
    .addImm8(0, 0x30)
    .tst(1, 0)
    .beq('hi_check_a')
    .movImm(0, 20)
    .movImm(1, 0)
    .movImm(2, 29)
    .movImm(3, 1)
    .blxLong(ns.menuEraseWindowRect)
    .b('hi_vanilla')
    // Case B: Page 0 (INFO. POKÉMON) — allow pressing A on an Egg!
    .label('hi_check_egg_p0')
    .cmpImm(3, 0)
    .bne('hi_vanilla')
    .movImm(0, 0x01) // A_BUTTON
    .tst(1, 0)
    .beq('hi_vanilla')
    // Temp 104B stack buffer to inspect MON_DATA_IS_EGG (45)
    .subSp(0x68)
    .movHi(0, 13)
    .blxLong(ns.summaryGetCurrentMon)
    .movHi(0, 13)
    .movImm(1, 45) // MON_DATA_IS_EGG
    .movImm(2, 0)
    .blxLong(ns.getMonData)
    .addSp(0x68)
    .cmpImm(0, 0)
    .beq('hi_vanilla') // normal hatched Pokémon on Page 0 -> vanilla behavior
    .b('hi_fresh_open')
    .label('hi_check_a')
    .movImm(0, 0x01) // A_BUTTON
    .tst(1, 0)
    .beq('hi_vanilla')
    .label('hi_fresh_open')
    .movImm(1, 0)
    .ldrLiteral(0, EWRAM_SILENT_OPEN)
    .strbImm(1, 0, 0)
    .ldrLiteral(0, EWRAM_SCROLL_DELTA)
    .strbImm(1, 0, 0)
    .ldrLiteral(0, EWRAM_STAY_MAGIC)
    .strImm(1, 0, 0)
    .label('hi_open_eviv')
    .movLo(0, 4) // r0 = taskId
    .bl('open_ev_iv_window')
    .label('hi_ret_now')
    .pop(R4 | R5, true)
    .label('hi_vanilla')
    .ldrLiteral(0, ns.gPaletteFade)
    .ldrLiteral(3, inputResumeThumb)
    .bx(3)
    .flushLiteralPool();

  // =========================================================================
  // 6. TASK: Task_EvIvWindowWait
  //    Smooth GBA hardware fade-in (7 frames) -> interactive -> PlaySE(SE_SELECT) +
  //    smooth fade-out (5 frames) -> tear-free 20KB VRAM + DISPCNT restore -> fade-back (4 frames)
  // =========================================================================
  asm
    .label('task_ev_iv_wait')
    .push(R4 | R5, true)
    .lslImm(0, 0, 24)
    .lsrImm(4, 0, 24) // r4 = taskId
    .ldrLiteral(0, EWRAM_ANIM_STATE)
    .ldrbImm(5, 0, 0) // r5 = animState
    .cmpImm(5, 0)
    .beq('tw_interactive')
    .cmpImm(5, 16)
    .bcc('tw_fade_in')
    .cmpImm(5, 21)
    .bcs('tw_go_fadeback')
    .b('tw_fade_out')
    .label('tw_go_fadeback')
    .b('tw_fade_back')

    // --- Phase 1: Fade-In (states 7..1 -> BLDY 12..0) ---
    .label('tw_fade_in')
    .bl('apply_eviv_dispcnt')
    .subImm8(5, 1)
    .ldrLiteral(0, EWRAM_ANIM_STATE)
    .strbImm(5, 0, 0)
    .cmpImm(5, 0)
    .bne('tw_fi_step')
    .ldrLiteral(0, REG_BLDY)
    .movImm(1, 0)
    .strhImm(1, 0, 0)
    .ldrLiteral(0, REG_BLDCNT)
    .strhImm(1, 0, 0)
    .b('tw_done')
    .label('tw_fi_step')
    .ldrLiteral(0, REG_BLDCNT)
    .movImm(1, 0xff)
    .strhImm(1, 0, 0)
    .ldrLiteral(0, REG_BLDY)
    .lslImm(1, 5, 1) // r5 * 2
    .strhImm(1, 0, 0)
    .b('tw_done')

    // --- Phase 2: Interactive (state == 0): A/B exits, DPAD_UP/DOWN fades smoothly to black & switches mon ---
    .label('tw_interactive')
    .bl('apply_eviv_dispcnt')
    .ldrLiteral(0, ns.gMain)
    .ldrhImm(1, 0, 0x2e)
    .movImm(2, 0x03) // A_BUTTON | B_BUTTON
    .tst(1, 2)
    .beq('tw_check_dpad');

  if (ns.playSE) {
    asm
      .movImm(0, 5) // SE_SELECT
      .blxLong(ns.playSE);
  }

  asm
    .ldrLiteral(0, EWRAM_SCROLL_DELTA)
    .movImm(1, 0) // 0 = exit back to Summary Screen
    .strbImm(1, 0, 0)
    .b('tw_start_fadeout')

    .label('tw_check_dpad');

  if (ns.summaryChangeMon) {
    asm
      .movImm(2, 0x40) // DPAD_UP -> previous Pokémon (-1)
      .tst(1, 2)
      .beq('tw_check_down')
      .movImm(1, 0xff)
      .b('tw_queue_switch')
      .label('tw_check_down')
      .movImm(2, 0x80) // DPAD_DOWN -> next Pokémon (+1)
      .tst(1, 2)
      .beq('tw_go_done')
      .movImm(1, 1)
      .label('tw_queue_switch')
      .ldrLiteral(0, EWRAM_SCROLL_DELTA)
      .strbImm(1, 0, 0)
      .b('tw_start_fadeout')
      .label('tw_go_done')
      .b('tw_done');
  } else {
    asm.b('tw_done');
  }

  asm
    .label('tw_start_fadeout')
    .ldrLiteral(0, EWRAM_ANIM_STATE)
    .movImm(1, 16)
    .strbImm(1, 0, 0)
    .ldrLiteral(0, REG_BLDCNT)
    .movImm(1, 0xff)
    .strhImm(1, 0, 0)
    .ldrLiteral(0, REG_BLDY)
    .movImm(1, 3)
    .strhImm(1, 0, 0)
    .b('tw_done')

    // --- Phase 3: Fade-Out (states 16..20 -> BLDY 3..15, then tear-free restore while 100% black) ---
    .label('tw_fade_out')
    .bl('apply_eviv_dispcnt')
    .movLo(1, 5)
    .subImm8(1, 15) // 1..5
    .movImm(2, 3)
    .mul(1, 2) // 3,6,9,12,15
    .ldrLiteral(0, REG_BLDCNT)
    .movImm(2, 0xff)
    .strhImm(2, 0, 0)
    .ldrLiteral(0, REG_BLDY)
    .strhImm(1, 0, 0)
    .addImm8(5, 1)
    .ldrLiteral(0, EWRAM_ANIM_STATE)
    .strbImm(5, 0, 0)
    .cmpImm(5, 21)
    .beq('tw_do_restore')
    .b('tw_done')
    .label('tw_do_restore')
    // Lock 100% black (BLDCNT=0xFF, BLDY=16) while restoring vanilla BG0 + BG0CNT + DISPCNT tear-free!
    .ldrLiteral(0, REG_BLDCNT)
    .movImm(1, 0xff)
    .strhImm(1, 0, 0)
    .ldrLiteral(0, REG_BLDY)
    .movImm(1, 16)
    .strhImm(1, 0, 0)
    .ldrLiteral(0, EWRAM_CHAR_BACKUP)
    .ldrLiteral(1, EWRAM_MAP_BACKUP)
    .movImm(2, 1) // EWRAM_VANILLA -> VRAM
    .bl('copy_bg0_vram')
    .ldrLiteral(0, EWRAM_BG0CNT_SAVED)
    .ldrhImm(5, 0, 0)
    .ldrLiteral(0, REG_BG0CNT)
    .strhImm(5, 0, 0)
    .ldrLiteral(0, EWRAM_DISPCNT_SAVED)
    .ldrhImm(1, 0, 0)
    .ldrLiteral(0, REG_DISPCNT)
    .strhImm(1, 0, 0);

  if (ns.summaryChangeMon) {
    asm
      // Check if this fade-out was triggered by DPAD_UP/DOWN (EWRAM_SCROLL_DELTA != 0)
      .ldrLiteral(0, EWRAM_SCROLL_DELTA)
      .ldrbImm(5, 0, 0)
      .cmpImm(5, 0)
      .beq('tw_exit_fadeback')
      .movImm(1, 0)
      .strbImm(1, 0, 0) // clear EWRAM_SCROLL_DELTA
      // Restore gTasks[taskId].func = SummaryScreenHandleKeyInput | 1 BEFORE calling SummaryScreen_ChangeMon
      // so Ruby sees 100% genuine vanilla task state (and handles both accepted & rejected switches cleanly!)
      .lslImm(0, 4, 2)
      .addReg(0, 0, 4)
      .lslImm(0, 0, 3) // taskId * 40
      .ldrLiteral(1, ns.gTasks)
      .addReg(0, 0, 1)
      .ldrLiteral(1, (ns.summaryHandleInput | 1) >>> 0)
      .strImm(1, 0, 0)
      // Arm 32-bit magic auto-reopen flag so hook_summary_input reopens EV-IV cleanly after native Task_SwitchMon!
      .ldrLiteral(0, EWRAM_STAY_MAGIC)
      .ldrLiteral(1, STAY_MAGIC_VAL)
      .strImm(1, 0, 0)
      // Sign-extend r5 (0x01 -> +1, 0xFF -> -1) and call Ruby's native SummaryScreen_ChangeMon(taskId, delta)
      .movImm(1, 1)
      .cmpImm(5, 1)
      .beq('tw_call_chg')
      .negReg(1, 1) // r1 = -1
      .label('tw_call_chg')
      .movLo(0, 4) // r0 = taskId
      .blxLong(ns.summaryChangeMon)
      // Keep screen smoothly black (BLDCNT=0xFF, BLDY=16) while Ruby runs Task_SwitchMon natively!
      .ldrLiteral(0, REG_BLDCNT)
      .movImm(1, 0xff)
      .strhImm(1, 0, 0)
      .ldrLiteral(0, REG_BLDY)
      .movImm(1, 16)
      .strhImm(1, 0, 0)
      .b('tw_done')
      .label('tw_exit_fadeback');
  }

  asm
    .ldrLiteral(0, EWRAM_ANIM_STATE)
    .movImm(1, 22)
    .strbImm(1, 0, 0)
    .b('tw_done')

    // --- Phase 4: Fade-Back into Summary Screen (states 22..26 -> BLDY 12,9,6,3,0) ---
    .label('tw_fade_back')
    .cmpImm(5, 26)
    .bcs('tw_restore_task')
    .movImm(1, 26)
    .subReg(1, 1, 5) // 4,3,2,1
    .movImm(2, 3)
    .mul(1, 2) // 12,9,6,3
    .ldrLiteral(0, REG_BLDCNT)
    .movImm(2, 0xff)
    .strhImm(2, 0, 0)
    .ldrLiteral(0, REG_BLDY)
    .strhImm(1, 0, 0)
    .addImm8(5, 1)
    .ldrLiteral(0, EWRAM_ANIM_STATE)
    .strbImm(5, 0, 0)
    .b('tw_done')

    .label('tw_restore_task')
    .ldrLiteral(0, REG_BLDY)
    .movImm(1, 0)
    .strhImm(1, 0, 0)
    .ldrLiteral(0, EWRAM_BLDCNT_SAVED)
    .ldrhImm(1, 0, 0)
    .ldrLiteral(0, REG_BLDCNT)
    .strhImm(1, 0, 0)
    .ldrLiteral(0, EWRAM_STAY_MAGIC)
    .movImm(1, 0)
    .strImm(1, 0, 0)
    // Restore gTasks[taskId].func = SummaryScreenHandleKeyInput | 1
    .lslImm(0, 4, 2)
    .addReg(0, 0, 4)
    .lslImm(0, 0, 3) // taskId * 40
    .ldrLiteral(1, ns.gTasks)
    .addReg(0, 0, 1)
    .ldrLiteral(1, (ns.summaryHandleInput | 1) >>> 0)
    .strImm(1, 0, 0)

    .label('tw_done')
    .pop(R4 | R5, true)
    .flushLiteralPool();

  // =========================================================================
  // 7. RENDERER: open_ev_iv_window(u8 taskId)
  //    Full 240x160 edge-to-edge native layout keeping the REAL animated Pokémon/Egg
  //    OBJ sprite framed on the left (X=4..80, Y=32..96) + Nature/Friendship/Hatch Steps
  //    below it + clean BS/EV/IV stats table on the right (X=84..240)!
  //    Stack frame (0xA8 = 168 bytes):
  //      [sp+0x00..0x63] struct Pokemon (100B)
  //      [sp+0x64] taskId
  //      [sp+0x68] species
  //      [sp+0x6C] nature (0..24)
  //      [sp+0x70] totBS
  //      [sp+0x74] totEV
  //      [sp+0x78] totIV
  //      [sp+0x7C] hpTypeBits
  //      [sp+0x80] hpPowerBits
  //      [sp+0x84..0x93] nickname buffer (16B)
  //      [sp+0x94] isEgg (0 or 1)
  //      [sp+0x98] isCensored (1 if isEgg && enableEggCensor)
  //      [sp+0x9C] friendshipPct (0..100) OR eggHatchSteps (cycles * 255)
  // =========================================================================
  asm
    .label('open_ev_iv_window')
    .push(R4 | R5 | R6 | R7, true)
    .subSp(0xa8)
    .strSp(0, 0x64) // save taskId
    // Check & clear EWRAM_SILENT_OPEN -> store in [sp+0xA0]
    .ldrLiteral(0, EWRAM_SILENT_OPEN)
    .ldrbImm(1, 0, 0)
    .strSp(1, 0xa0)
    .movImm(2, 0)
    .strbImm(2, 0, 0);

  // Play crisp window-open sound effect (SE_WIN_OPEN = 6) only on fresh open (not Up/Down scroll)
  if (ns.playSE) {
    asm
      .cmpImm(1, 0)
      .bne('oei_skip_se')
      .movImm(0, 6) // SE_WIN_OPEN
      .blxLong(ns.playSE)
      .label('oei_skip_se');
  }

  asm
    // Copy current Party/PC mon into [sp+0x00]
    .movHi(0, 13)
    .blxLong(ns.summaryGetCurrentMon)
    // Check MON_DATA_IS_EGG (45) -> [sp+0x94] and isCensored -> [sp+0x98]
    .movHi(0, 13)
    .movImm(1, 45)
    .movImm(2, 0)
    .blxLong(ns.getMonData)
    .cmpImm(0, 0)
    .beq('oei_egg_zero')
    .movImm(0, 1)
    .label('oei_egg_zero')
    .strSp(0, 0x94);

  if (options.enableEggCensor) {
    asm.strSp(0, 0x98); // isCensored = isEgg
  } else {
    asm.movImm(1, 0).strSp(1, 0x98); // isCensored = 0 (reveal Egg stats)
  }

  asm
    // Read MON_DATA_FRIENDSHIP (32): for Egg -> cycles * 255 steps; for Mon -> (val * 100) / 255 %
    .movHi(0, 13)
    .movImm(1, 32) // MON_DATA_FRIENDSHIP
    .movImm(2, 0)
    .blxLong(ns.getMonData)
    .ldrSp(1, 0x94) // isEgg
    .cmpImm(1, 0)
    .beq('oei_calc_friend')
    .movImm(1, 255)
    .mul(0, 1) // remaining hatch steps = eggCycles * 255
    .b('oei_store_metric')
    .label('oei_calc_friend')
    .movImm(1, 100)
    .mul(0, 1)
    .movImm(1, 255)
    .bl('udivmod') // r0 = (friendship * 100) / 255
    .label('oei_store_metric')
    .strSp(0, 0x9c)

    // A. Always save current native REG_DISPCNT & REG_BG0CNT (handles Pokémon <-> Egg switches cleanly!).
    //    Only save REG_BLDCNT on fresh open (silentOpen==0), because Up/Down reopen enters while screen is smoothly black (0x00FF).
    .ldrLiteral(0, REG_DISPCNT)
    .ldrhImm(1, 0, 0)
    .ldrLiteral(2, EWRAM_DISPCNT_SAVED)
    .strhImm(1, 2, 0)
    .ldrLiteral(0, REG_BG0CNT)
    .ldrhImm(1, 0, 0)
    .ldrLiteral(2, EWRAM_BG0CNT_SAVED)
    .strhImm(1, 2, 0)
    .ldrSp(1, 0xa0) // silentOpen?
    .cmpImm(1, 0)
    .bne('oei_lock_black')
    .ldrLiteral(0, REG_BLDCNT)
    .ldrhImm(1, 0, 0)
    .ldrLiteral(2, EWRAM_BLDCNT_SAVED)
    .strhImm(1, 2, 0)
    .label('oei_lock_black')
    .ldrLiteral(0, REG_BLDCNT)
    .movImm(1, 0xff)
    .strhImm(1, 0, 0) // REG_BLDCNT = 0x00FF (smooth black transition!)
    .ldrLiteral(0, REG_BLDY)
    .movImm(1, 16)
    .strhImm(1, 0, 0)
    .bl('apply_eviv_dispcnt')
    .label('oei_backup_vram')
    // Safe CPU backup of vanilla BG0 MapBase (2KB) & CharBase (20KB) into proven-safe 0x02019000..0x0201E7FF
    .ldrLiteral(0, EWRAM_CHAR_BACKUP)
    .ldrLiteral(1, EWRAM_MAP_BACKUP)
    .movImm(2, 0) // VRAM -> EWRAM_VANILLA
    .bl('copy_bg0_vram')
    // Clear entire 30x20 BG0 screen cleanly
    .movImm(0, 0)
    .movImm(1, 0)
    .movImm(2, 29)
    .movImm(3, 19)
    .blxLong(ns.menuEraseWindowRect)

    // B. Row 0 (Y=0): Top Title Bar ("POKÉMON EV-IV          (B) SALIR") — White on Ruby Teal (0x02)
    .ldrLiteral(0, ns.gStringVar1)
    .movImm(1, 0x0d)
    .movImm(2, 0x02)
    .movImm(3, 0x0e)
    .bl('begin_row')
    .ldrLabel(1, 'str_TitleBar')
    .bl('copy_str')
    .movImm(1, 172)
    .bl('append_tab')
    .ldrLabel(1, 'str_B_EXIT')
    .bl('copy_str')
    .bl('end_row')
    .ldrLiteral(0, ns.gStringVar1)
    .movImm(1, 0)
    .movImm(2, 0)
    .blxLong(ns.menuPrintText)

    // Mid-function literal pool flush #1
    .b('oei_after_pool1')
    .flushLiteralPool()
    .label('oei_after_pool1')

    // C. Row 1 (Y=2): Sub-Header ("<NICKNAME / HUEVO>      BS    EV    IV") — White on Slate (0x0E)
    .ldrLiteral(0, ns.gStringVar1)
    .movImm(1, 0x0d)
    .movImm(2, 0x0e)
    .movImm(3, 0x02)
    .bl('begin_row')
    .movLo(7, 0)
    .ldrSp(0, 0x94) // isEgg
    .cmpImm(0, 0)
    .beq('oei_fetch_nick')
    .movLo(0, 7)
    .ldrLabel(1, 'str_EGG')
    .bl('copy_str')
    .b('oei_col_hdr')
    .label('oei_fetch_nick')
    .movHi(0, 13)
    .movImm(1, 2) // MON_DATA_NICKNAME
    .movHi(2, 13)
    .addImm8(2, 0x84)
    .blxLong(ns.getMonData)
    .movHi(0, 13)
    .addImm8(0, 0x8e)
    .movImm(1, 0xff)
    .strbImm(1, 0, 0)
    .movLo(0, 7)
    .movHi(1, 13)
    .addImm8(1, 0x84)
    .bl('copy_str')
    .label('oei_col_hdr')
    .ldrLabel(1, 'str_ColHeader')
    .bl('copy_str')
    .bl('end_row')
    .ldrLiteral(0, ns.gStringVar1)
    .movImm(1, 0)
    .movImm(2, 2)
    .blxLong(ns.menuPrintText)

    // Fetch Species ([sp+0x68]) & Nature ([sp+0x6C])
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

    // D. Zero accumulators
    .movImm(0, 0)
    .strSp(0, 0x70) // totBS
    .strSp(0, 0x74) // totEV
    .strSp(0, 0x78) // totIV
    .strSp(0, 0x7c) // hpTypeBits
    .strSp(0, 0x80) // hpPowerBits

    // E. Loop r4 = 0..5 -> Rows Y = 4, 6, 8, 10, 12, 14
    //    Left (X=0..84): White Sprite Card behind real Pokémon/Egg OBJ (Y=4..11) + Nature/Friendship or Hatch Steps (Y=12..15)
    //    Right (X=84..240): Solid White Stats Table (PS/ATQ/DEF/AT.E/DF.E/VEL | BS | EV | IV)
    .movImm(4, 0)
    .label('stat_loop')
    .ldrLabel(0, 'stat_row_table')
    .lslImm(1, 4, 1)
    .addReg(0, 0, 1)
    .ldrbImm(5, 0, 0) // r5 = baseOff (0..5)
    .ldrbImm(6, 0, 1) // r6 = natIdx (0..4 or 0xFF)
    .ldrLiteral(0, ns.gStringVar1)
    .cmpImm(4, 4)
    .bcs('sl_left_info')
    // Rows 0..3 (Y=4,6,8,10): [0..4 Slate frame][4..80 Pure White sprite box][80..84 Slate divider]
    .movImm(1, 0x02)
    .movImm(2, 0x0e)
    .movImm(3, 0x03)
    .bl('append_color')
    .movImm(1, 4)
    .bl('append_tab')
    .movImm(1, 0x02)
    .movImm(2, 0x0d)
    .movImm(3, 0x03)
    .bl('append_color')
    .movImm(1, 80)
    .bl('append_tab')
    .movImm(1, 0x02)
    .movImm(2, 0x0e)
    .movImm(3, 0x03)
    .bl('append_color')
    .b('sl_right_start')

    // Rows 4..5 (Y=12,14): Left Slate Info Box under the sprite
    .label('sl_left_info')
    .movImm(1, 0x0d) // white text
    .movImm(2, 0x0e) // slate card
    .movImm(3, 0x02) // dark shadow
    .bl('begin_row')
    .movLo(7, 0)
    .cmpImm(4, 4)
    .bne('sl_left_row5')
    // Row 4 (Y=12): Egg -> "PASOS:" / "STEPS:", Mon -> Nature name
    .ldrSp(0, 0x94) // isEgg
    .cmpImm(0, 0)
    .beq('sl_left_nat')
    .movLo(0, 7)
    .ldrLabel(1, 'str_STEPS_LBL')
    .bl('copy_str')
    .b('sl_right_start')
    .label('sl_left_nat')
    .ldrSp(0, 0x6c) // nature (0..24)
    .lslImm(0, 0, 2)
    .ldrLiteral(1, ns.gNatureNamePointers)
    .ldrReg(1, 1, 0)
    .movLo(0, 7)
    .bl('copy_str')
    .b('sl_right_start')

    // Row 5 (Y=14): Egg -> "<steps>", Mon -> "FEL:<pct>%"
    .label('sl_left_row5')
    .ldrSp(0, 0x94) // isEgg
    .cmpImm(0, 0)
    .beq('sl_left_fel')
    .movLo(0, 7)
    .ldrSp(1, 0x9c) // hatch steps
    .blxLong(ns.convertIntToDecimalString)
    .b('sl_right_start')
    .label('sl_left_fel')
    .movLo(0, 7)
    .ldrLabel(1, 'str_FEL_PREFIX')
    .bl('copy_str')
    .ldrSp(1, 0x9c) // friendship %
    .blxLong(ns.convertIntToDecimalString)
    .movImm(1, 0x5b) // '%'
    .strbImm(1, 0, 0)
    .addImm8(0, 1)

    // Mid-loop literal pool flush #2 (jumped over cleanly)
    .b('sl_right_start')
    .flushLiteralPool()

    // Transition to Right White Stats Table at X=84, text starts at X=88
    .label('sl_right_start')
    .movImm(1, 84)
    .bl('append_tab')
    .movImm(1, 0x02) // teal-blue crisp text
    .movImm(2, 0x0d) // pure white opaque stat card
    .movImm(3, 0x03) // soft shadow
    .bl('append_color')
    .movImm(1, 88)
    .bl('append_tab')
    // Stat short label (PS/ATQ/DEF/AT.E/DF.E/VEL or HP/ATK/DEF/SPA/SPD/SPE)
    .ldrLabel(2, 'stat_label_ptrs')
    .lslImm(1, 4, 2)
    .ldrReg(1, 2, 1)
    .bl('copy_str')
    .movLo(7, 0)
    // If censored Egg -> draw "?   ?   ?" and skip stat math
    .ldrSp(0, 0x98)
    .cmpImm(0, 0)
    .beq('sl_real_stats')
    .movLo(0, 7)
    .bl('append_qmarks')
    .b('sl_finish_row')

    .label('sl_real_stats')
    // Append Nature '+' or '-' if natIdx != 0xFF
    .cmpImm(6, 0xff)
    .beq('skip_nat_mark')
    .ldrSp(0, 0x6c)
    .movImm(1, 5)
    .mul(0, 1)
    .addReg(0, 0, 6)
    .ldrLiteral(1, ns.gNatureStatTable)
    .ldrbReg(0, 1, 0)
    .cmpImm(0, 1)
    .bne('check_nat_minus')
    .movImm(1, 0x2e) // '+'
    .strbImm(1, 7, 0)
    .addImm8(7, 1)
    .b('skip_nat_mark')
    .label('check_nat_minus')
    .cmpImm(0, 0xff)
    .bne('skip_nat_mark')
    .movImm(1, 0xae) // '-'
    .strbImm(1, 7, 0)
    .addImm8(7, 1)
    .label('skip_nat_mark')
    // Base Stat (right-aligned at px=134)
    .ldrSp(0, 0x68)
    .movImm(1, 28)
    .mul(0, 1)
    .ldrLiteral(1, ns.gBaseStats)
    .addReg(0, 0, 1)
    .ldrbReg(2, 0, 5)
    .ldrSp(1, 0x70)
    .addReg(1, 1, 2)
    .strSp(1, 0x70)
    .movLo(0, 7)
    .movImm(1, 134)
    .bl('append_num_r')
    .movLo(7, 0)
    // EV (right-aligned at px=170)
    .movHi(0, 13)
    .movLo(1, 5)
    .addImm8(1, 26) // MON_DATA_HP_EV + baseOff
    .movImm(2, 0)
    .blxLong(ns.getMonData)
    .ldrSp(2, 0x74)
    .addReg(2, 2, 0)
    .strSp(2, 0x74)
    .movLo(2, 0)
    .movLo(0, 7)
    .movImm(1, 170)
    .bl('append_num_r')
    .movLo(7, 0)
    // IV (right-aligned at px=206) + Hidden Power bits
    .movHi(0, 13)
    .movLo(1, 5)
    .addImm8(1, 39) // MON_DATA_HP_IV + baseOff
    .movImm(2, 0)
    .blxLong(ns.getMonData)
    .movLo(6, 0)
    .ldrSp(2, 0x78)
    .addReg(2, 2, 6)
    .strSp(2, 0x78)
    // Hidden Power Type bit
    .movImm(1, 1)
    .andReg(1, 6)
    .lslReg(1, 5)
    .ldrSp(2, 0x7c)
    .orrReg(2, 1)
    .strSp(2, 0x7c)
    // Hidden Power Power bit
    .lsrImm(1, 6, 1)
    .movImm(2, 1)
    .andReg(1, 2)
    .lslReg(1, 5)
    .ldrSp(2, 0x80)
    .orrReg(2, 1)
    .strSp(2, 0x80)
    .movLo(0, 7)
    .movImm(1, 206)
    .movLo(2, 6)
    .bl('append_num_r')

    .label('sl_finish_row')
    .bl('end_row')
    // Print stat row at (0, 4 + r4 * 2)
    .ldrLiteral(0, ns.gStringVar1)
    .movImm(1, 0)
    .lslImm(2, 4, 1)
    .addImm8(2, 4)
    .blxLong(ns.menuPrintText)
    .addImm8(4, 1)
    .cmpImm(4, 6)
    .bcs('stat_loop_done')
    .b('stat_loop')
    .label('stat_loop_done')

    // Mid-function literal pool flush #3
    .b('oei_after_pool3')
    .flushLiteralPool()
    .label('oei_after_pool3')

    // F. Row 8 (Y=16): TOTAL bar on Slate (0x0E) — left 0..84 stays clear for Poké Ball OBJ icon!
    .ldrLiteral(0, ns.gStringVar1)
    .movImm(1, 0x0d)
    .movImm(2, 0x0e)
    .movImm(3, 0x02)
    .bl('begin_row')
    .movImm(1, 88)
    .bl('append_tab')
    .ldrLabel(1, 'str_TOT')
    .bl('copy_str')
    .movLo(7, 0)
    .ldrSp(0, 0x98) // isCensored
    .cmpImm(0, 0)
    .beq('tot_real')
    .movLo(0, 7)
    .bl('append_qmarks')
    .b('tot_print')
    .label('tot_real')
    .movLo(0, 7)
    .movImm(1, 134)
    .ldrSp(2, 0x70)
    .bl('append_num_r')
    .movImm(1, 170)
    .ldrSp(2, 0x74)
    .bl('append_num_r')
    .movImm(1, 206)
    .ldrSp(2, 0x78)
    .bl('append_num_r')
    .label('tot_print')
    .bl('end_row')
    .ldrLiteral(0, ns.gStringVar1)
    .movImm(1, 0)
    .movImm(2, 16)
    .blxLong(ns.menuPrintText)

    // G. Row 9 (Y=18): Bottom Hidden Power Bar on Ruby Teal (0x02) — starts at X=24 to clear Poké Ball!
    .ldrLiteral(0, ns.gStringVar1)
    .movImm(1, 0x0d)
    .movImm(2, 0x02)
    .movImm(3, 0x0e)
    .bl('begin_row')
    .movImm(1, 24)
    .bl('append_tab')
    .ldrLabel(1, 'str_HP_FULL')
    .bl('copy_str')
    .movLo(7, 0)
    .ldrSp(0, 0x98) // isCensored
    .cmpImm(0, 0)
    .beq('hp_real')
    .movImm(1, 0xac) // '?'
    .strbImm(1, 7, 0)
    .addImm8(7, 1)
    .movLo(0, 7)
    .b('hp_print')
    .label('hp_real')
    .ldrSp(0, 0x7c)
    .movImm(1, 15)
    .mul(0, 1)
    .movImm(1, 63)
    .bl('udivmod') // r0 = 0..15
    .cmpImm(0, 8)
    .bcc('hp_type_low')
    .addImm8(0, 1)
    .label('hp_type_low')
    .addImm8(0, 1) // Gen 3 Type ID (1..8, 10..17)
    .movImm(1, 7) // sizeof(gTypeNames[0]) = 7
    .mul(0, 1)
    .ldrLiteral(1, ns.gTypeNames)
    .addReg(1, 0, 1)
    .movLo(0, 7)
    .bl('copy_str')
    // Hidden Power Power at X=182
    .movImm(1, 182)
    .bl('append_tab')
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
    .label('hp_print')
    .bl('end_row')
    .ldrLiteral(0, ns.gStringVar1)
    .movImm(1, 0)
    .movImm(2, 18)
    .blxLong(ns.menuPrintText)

    // H. Smooth 7-frame fade-in from black now that all 10 EV-IV rows are 100% rendered!
    .bl('apply_eviv_dispcnt')
    .ldrLiteral(0, REG_BLDY)
    .movImm(3, 14)
    .strhImm(3, 0, 0)
    .ldrLiteral(0, EWRAM_ANIM_STATE)
    .movImm(1, 7)
    .strbImm(1, 0, 0)
    .ldrSp(4, 0x64) // taskId
    .lslImm(0, 4, 2)
    .addReg(0, 0, 4)
    .lslImm(0, 0, 3) // taskId * 40
    .ldrLiteral(1, ns.gTasks)
    .addReg(0, 0, 1)
    .ldrLabel(1, 'task_ev_iv_wait', true)
    .strImm(1, 0, 0)

    .addSp(0xa8)
    .pop(R4 | R5 | R6 | R7, true);

  // =========================================================================
  // 8. READ-ONLY GEN 3 STRINGS & STAT DESCRIPTOR TABLES
  // =========================================================================
  asm.addData('str_A_EV_IV', encodeGen3('(A) EV-IV'));
  asm.addData('str_TitleBar', encodeGen3(profile.titleBar));
  asm.addData('str_B_EXIT', encodeGen3(profile.exitHint));
  asm.addData('str_EGG', encodeGen3(profile.eggLabel));
  asm.addData('str_STEPS_LBL', encodeGen3(profile.stepsLabel));
  asm.addData('str_FEL_PREFIX', encodeGen3(profile.happinessPrefix));
  asm.addData('str_HP_FULL', encodeGen3(profile.hiddenPowerPrefix));
  asm.addData('str_PWR_PREFIX', encodeGen3(profile.powerPrefix));
  asm.addData('str_TOT', encodeGen3(profile.totalLabel));
  asm.addData('str_ColHeader', [
    0xfc, 0x13, 140,
    ...encodeGen3('BS', false),
    0xfc, 0x13, 176,
    ...encodeGen3('EV', false),
    0xfc, 0x13, 212,
    ...encodeGen3('IV', true),
  ]);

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

  // Assemble full payload
  const injectedPayloadBytes = asm.finalize();

  // Build the 3 hook trampolines pointing into our assembled free-space payload
  const hooks: HookSiteRecord[] = [
    {
      name: 'SummaryScreen_HandleInput (Botón A + Huevos)',
      addr: ns.summaryHandleInput,
      fileOffset: ns.summaryHandleInput - 0x08000000,
      bytes: buildTrampoline(ns.summaryHandleInput, asm.getLabelGbaAddr('hook_summary_input')),
    },
    {
      name: 'SummaryScreen_EnterSkillsPage (Prompt A)',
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
  ];

  // Write payload + all 3 hook trampolines into ROM copy
  romCopy.set(injectedPayloadBytes, freeSpaceFileOff);
  for (const h of hooks) {
    if (h.fileOffset < 0 || h.fileOffset + h.bytes.length > romCopy.length) {
      throw new Error(`Offset de hook fuera de rango: ${h.name} (${formatHex(h.addr)})`);
    }
    romCopy.set(h.bytes, h.fileOffset);
  }

  // Verify read-back integrity of payload and all 3 hooks
  const payloadOk = injectedPayloadBytes.every((b, idx) => romCopy[freeSpaceFileOff + idx] === b);
  const hooksOk = hooks.every((h) =>
    h.bytes.every((b, idx) => romCopy[h.fileOffset + idx] === b)
  );
  const patchedCrc32 = computeCrc32(romCopy);

  const cleanBaseName = analysis.header.fileName.replace(/\.gba$/i, '');
  const outputFileName = `${cleanBaseName}_EV_IV_A_${analysis.target}.gba`;

  return {
    patchedRom: romCopy,
    outputFileName,
    patchedCrc32,
    verifiedReadback: payloadOk && hooksOk,
    hooks,
    hookSiteAddr: hooks[0].addr,
    hookSiteBytes: hooks[0].bytes,
    injectedPayloadAddr: freeSpaceAddr,
    injectedPayloadBytes,
    warnings,
  };
}
