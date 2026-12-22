/**
 * Real ARM7TDMI Thumb-1 Binary Assembler & Live .gba ROM Patcher
 * Injects a 100% Native Pokémon Ruby "(A) EV-IV" prompt & EV/IV/Base Stats/Nature/Hidden Power
 * window directly into Pokémon Ruby English (AXVE) and Spanish (AXVS) ROM binaries,
 * reusing ONLY Ruby's native windows, palettes, and fonts (zero custom palettes/tilesets).
 */

import { computeCrc32, formatHex, RomAnalysisResult } from './gbaRomEngine';

export interface PatchOptions {
  enableEggCensor: boolean; // Protect Eggs (MON_DATA_IS_EGG)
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
  '+': 0x2e, '(': 0x5c, ')': 0x5d, ':': 0xf0,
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
  private labels = new Map<string, number>(); // label -> byte offset from baseAddr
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

  /**
   * Flush all pending LDR literal entries into an inline 4-byte-aligned pool at the current position
   * (must be called after an unconditional return/branch so execution never falls through into it).
   */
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
    // 1. Flush any remaining literals at the end of code
    this.flushLiteralPool();

    // 2. Emit read-only data blocks after final literal pool (recording label offsets)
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

    // 3. Populate all flushed literal pools & patch LDR instructions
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

    // 5. Patch all symbolic branches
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

/**
 * Compile and inject the Native Ruby "(A) EV-IV" prompt & EV/IV/BS/Nature/Hidden Power
 * window directly into a copy of the user's .gba ROM (AXVS & AXVE).
 */
export function patchRubyRomBinary(
  analysis: RomAnalysisResult,
  options: PatchOptions
): PatchExecutionReport {
  if (!analysis.rawRom) {
    throw new Error('Primero debes cargar una ROM .gba de Pokémon Ruby (AXVE o AXVS).');
  }

  const ns = analysis.nativeSymbols;
  if (!ns.ready) {
    throw new Error(
      `No se pudieron verificar todos los símbolos nativos de Ruby (${ns.missing.join(', ')}). Comparte el análisis profundo para ajustarlo sin riesgo.`
    );
  }

  const warnings: string[] = [];
  if (!analysis.header.isRuby) {
    warnings.push(
      `La ROM cargada (${analysis.header.gameCode}) no es AXVE/AXVS. Prueba en copia de respaldo.`
    );
  }

  const romCopy = new Uint8Array(analysis.rawRom);
  const freeSpaceAddr = (analysis.selectedFreeSpace + 3) & ~3;
  const freeSpaceFileOff = freeSpaceAddr - 0x08000000;

  if (freeSpaceFileOff < 0 || freeSpaceFileOff + 0x800 > romCopy.length) {
    throw new Error(`Offset de espacio libre fuera de rango: ${formatHex(freeSpaceAddr)}`);
  }

  const isES = analysis.target === 'AXVS';
  const asm = new ThumbAssembler(freeSpaceAddr);

  const R0 = 1 << 0;
  const R1 = 1 << 1;
  const R2 = 1 << 2;
  const R3 = 1 << 3;
  const R4 = 1 << 4;
  const R5 = 1 << 5;
  const R6 = 1 << 6;
  const R7 = 1 << 7;

  // =========================================================================
  // 1. MICRO-HELPERS (call_ip_stub, copy_str, append_tab, udivmod)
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

  // begin_row(r0=dst, r1=fg, r2=bg, r3=shadow) -> sets opaque color/bg/shadow, native small font (0xFC 0x06 0x00), 4px left margin
  asm
    .label('begin_row')
    .push(R4)
    .movImm(4, 0xfc)
    .strbImm(4, 0, 0)
    .movImm(4, 0x04) // EXT_CTRL_CODE_COLOR_HIGHLIGHT_SHADOW
    .strbImm(4, 0, 1)
    .strbImm(1, 0, 2) // fg
    .strbImm(2, 0, 3) // bg (solid opaque!)
    .strbImm(3, 0, 4) // shadow
    .movImm(4, 0xfc)
    .strbImm(4, 0, 5)
    .movImm(4, 0x06) // EXT_CTRL_CODE_FONT / SIZE
    .strbImm(4, 0, 6)
    .movImm(4, 0x00) // FONT_SMALL (compact native Ruby font)
    .strbImm(4, 0, 7)
    .movImm(4, 0xfc)
    .strbImm(4, 0, 8)
    .movImm(4, 0x13) // EXT_CTRL_CODE_CLEAR_TO
    .strbImm(4, 0, 9)
    .movImm(4, 0x04) // 4px clean left padding
    .strbImm(4, 0, 10)
    .addImm8(0, 11)
    .pop(R4)
    .bx(14);

  // end_row(r0=cursor) -> fills solid opaque bg to 150px right edge, restores normal font & vanilla transparent bg, writes EOS
  asm
    .label('end_row')
    .movImm(2, 0xfc)
    .strbImm(2, 0, 0)
    .movImm(2, 0x13)
    .strbImm(2, 0, 1)
    .movImm(2, 150) // fill opaque row cleanly across tiles 11..29
    .strbImm(2, 0, 2)
    .movImm(2, 0xfc)
    .strbImm(2, 0, 3)
    .movImm(2, 0x07) // EXT_CTRL_CODE_RESET_SIZE
    .strbImm(2, 0, 4)
    .movImm(2, 0xfc)
    .strbImm(2, 0, 5)
    .movImm(2, 0x04)
    .strbImm(2, 0, 6)
    .movImm(2, 0x02) // restore vanilla fg
    .strbImm(2, 0, 7)
    .movImm(2, 0x00) // restore vanilla transparent bg
    .strbImm(2, 0, 8)
    .movImm(2, 0x03) // restore vanilla shadow
    .strbImm(2, 0, 9)
    .movImm(2, 0xff) // EOS
    .strbImm(2, 0, 10)
    .addImm8(0, 11)
    .bx(14);

  // append_num_r(r0=cursor, r1=colBaseX, r2=value) -> right-aligns 1/2/3-digit value in FONT_SMALL & formats decimal
  asm
    .label('append_num_r')
    .push(R4, true)
    .movLo(4, 2) // r4 = value
    .cmpImm(4, 10)
    .bcs('anr_ge10')
    .addImm8(1, 10) // 1-digit right indent (+10px)
    .b('anr_tab')
    .label('anr_ge10')
    .cmpImm(4, 100)
    .bcs('anr_tab')
    .addImm8(1, 5) // 2-digit right indent (+5px)
    .label('anr_tab')
    .bl('append_tab')
    .movLo(1, 4)
    .blxLong(ns.convertIntToDecimalString)
    .pop(R4, true);

  // udivmod(r0=unsigned u32 dividend, r1=divisor) -> r0=quotient, r1=remainder
  asm
    .label('udivmod')
    .push(R4)
    .movImm(2, 0) // rem = 0
    .movImm(4, 0) // quot = 0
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

  // =========================================================================
  // 2. HEADER PROMPT UPDATER: draws "(A) EV-IV" on Page 2 top-right (X=21, Y=0)
  // =========================================================================
  asm
    .label('update_header_prompt')
    .push(R4, true)
    .movLo(4, 0) // r4 = mon
    // Erase header area (20, 0, 29, 1)
    .movImm(0, 20)
    .movImm(1, 0)
    .movImm(2, 29)
    .movImm(3, 1)
    .blxLong(ns.menuEraseWindowRect);

  if (options.enableEggCensor) {
    asm
      .movLo(0, 4)
      .movImm(1, 45) // MON_DATA_IS_EGG
      .movImm(2, 0)
      .blxLong(ns.getMonData)
      .cmpImm(0, 0)
      .bne('uhp_done');
  }

  asm
    .ldrLabel(0, 'str_A_EV_IV')
    .movImm(1, 0x0d) // Native Ruby white text with dark shadow
    .movImm(2, 21) // Tile X=21
    .movImm(3, 0) // Tile Y=0
    .blxLong(ns.summaryPrintColoredText)
    .label('uhp_done')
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
  // 5. HOOK 3: SummaryScreenHandleKeyInput (handles A on Page 2 & erases prompt on page switch)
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
    // Check if eSummaryScreenData->currentPage (offset 0x0B) == 1 (HABIL. POKÉMON)
    .ldrLiteral(5, ns.eSummaryScreenData)
    .ldrbImm(1, 5, 0x0b)
    .cmpImm(1, 1)
    .bne('hi_vanilla')
    // Read gMain.newKeys (offset 0x2E)
    .ldrLiteral(2, ns.gMain)
    .ldrhImm(1, 2, 0x2e)
    // If leaving page (DPAD_LEFT=0x20, DPAD_RIGHT=0x10, L=0x200, R=0x100), erase "(A) EV-IV"
    .movImm(0, 0x03)
    .lslImm(0, 0, 8)
    .addImm8(0, 0x30) // r0 = 0x0330 (L|R|LEFT|RIGHT)
    .tst(1, 0)
    .beq('hi_check_a')
    .movImm(0, 20)
    .movImm(1, 0)
    .movImm(2, 29)
    .movImm(3, 1)
    .blxLong(ns.menuEraseWindowRect)
    .b('hi_vanilla')
    .label('hi_check_a')
    // Check A_BUTTON (0x01)
    .movImm(0, 0x01)
    .tst(1, 0)
    .beq('hi_vanilla')
    // Open native Ruby EV/IV window!
    .movLo(0, 4) // r0 = taskId
    .bl('open_ev_iv_window')
    .label('hi_ret_now')
    .pop(R4 | R5, true)
    .label('hi_vanilla')
    // Resume vanilla SummaryScreenHandleKeyInput at +8 with r0=gPaletteFade, r4=taskId, {r4,r5,lr} on stack
    .ldrLiteral(0, ns.gPaletteFade)
    .ldrLiteral(3, inputResumeThumb)
    .bx(3);

  // =========================================================================
  // 6. TASK: Task_EvIvWindowWait (waits for A or B, closes window & redraws Page 2)
  // =========================================================================
  asm
    .label('task_ev_iv_wait')
    .push(R4, true)
    .lslImm(0, 0, 24)
    .lsrImm(4, 0, 24) // r4 = taskId
    .ldrLiteral(0, ns.gMain)
    .ldrhImm(1, 0, 0x2e) // gMain.newKeys
    .movImm(2, 0x03) // A_BUTTON | B_BUTTON
    .tst(1, 2)
    .beq('wait_done')
    // Erase native EV/IV panel (11, 2, 29, 19) back to transparent
    .movImm(0, 11)
    .movImm(1, 2)
    .movImm(2, 29)
    .movImm(3, 19)
    .blxLong(ns.menuEraseWindowRect)
    // Erase "(B) SALIR" header prompt (20, 0, 29, 1)
    .movImm(0, 20)
    .movImm(1, 0)
    .movImm(2, 29)
    .movImm(3, 1)
    .blxLong(ns.menuEraseWindowRect)
    // Redraw full Page 2 (labels + stats + "(A) EV-IV") for current Party or PC mon
    .subSp(0x68)
    .movHi(0, 13) // r0 = sp
    .blxLong(ns.summaryGetCurrentMon)
    .movHi(0, 13) // r0 = sp
    .blxLong(ns.summaryEnterSkills)
    .addSp(0x68)
    // Restore gTasks[taskId].func = SummaryScreenHandleKeyInput | 1
    .lslImm(0, 4, 2)
    .addReg(0, 0, 4)
    .lslImm(0, 0, 3) // taskId * 40
    .ldrLiteral(1, ns.gTasks)
    .addReg(0, 0, 1)
    .ldrLiteral(1, (ns.summaryHandleInput | 1) >>> 0)
    .strImm(1, 0, 0)
    .label('wait_done')
    .pop(R4, true)
    .flushLiteralPool();

  // =========================================================================
  // 7. RENDERER: open_ev_iv_window(u8 taskId)
  //    Stack frame (0x88 = 136 bytes):
  //      [sp+0x00..0x63] struct Pokemon (100B)
  //      [sp+0x64] taskId
  //      [sp+0x68] species
  //      [sp+0x6C] nature (0..24)
  //      [sp+0x70] totBS
  //      [sp+0x74] totEV
  //      [sp+0x78] totIV
  //      [sp+0x7C] hpTypeBits
  //      [sp+0x80] hpPowerBits
  // =========================================================================
  asm
    .label('open_ev_iv_window')
    .push(R4 | R5 | R6 | R7, true)
    .subSp(0x88)
    .strSp(0, 0x64) // save taskId
    // Copy current Party/PC mon into [sp+0x00]
    .movHi(0, 13)
    .blxLong(ns.summaryGetCurrentMon);

  if (options.enableEggCensor) {
    asm
      .movHi(0, 13)
      .movImm(1, 45) // MON_DATA_IS_EGG
      .movImm(2, 0)
      .blxLong(ns.getMonData)
      .cmpImm(0, 0)
      .beq('oei_not_egg')
      .b('oei_exit')
      .label('oei_not_egg');
  }

  // A. Cleanly erase BG0 right card area (X=11..29, Y=2..19) — zero border tile artifacts!
  asm
    .movImm(0, 11)
    .movImm(1, 2)
    .movImm(2, 29)
    .movImm(3, 19)
    .blxLong(ns.menuEraseWindowRect)
    // B. Swap top-right prompt to "(B) SALIR" / "(B) BACK"
    .movImm(0, 20)
    .movImm(1, 0)
    .movImm(2, 29)
    .movImm(3, 1)
    .blxLong(ns.menuEraseWindowRect)
    .ldrLabel(0, 'str_B_EXIT')
    .movImm(1, 0x0d)
    .movImm(2, 21)
    .movImm(3, 0)
    .blxLong(ns.summaryPrintColoredText)
    // C. Print Column Header ("STAT   BS   EV   IV") at (11, 4) on solid light-gray bar
    .ldrLiteral(0, ns.gStringVar1)
    .movImm(1, 0x02) // dark charcoal text
    .movImm(2, 0x03) // soft light-gray opaque bar
    .movImm(3, 0x0d) // white highlight shadow
    .bl('begin_row')
    .ldrLabel(1, 'str_ColHeader')
    .bl('copy_str')
    .bl('end_row')
    .ldrLiteral(0, ns.gStringVar1)
    .movImm(1, 11)
    .movImm(2, 4)
    .blxLong(ns.menuPrintText)
    // D. Fetch species & nature = personality % 25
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
    .strSp(1, 0x6c) // nature = remainder (0..24)
    // E. Zero accumulators
    .movImm(0, 0)
    .strSp(0, 0x70) // totBS
    .strSp(0, 0x74) // totEV
    .strSp(0, 0x78) // totIV
    .strSp(0, 0x7c) // hpTypeBits
    .strSp(0, 0x80) // hpPowerBits
    // F. Loop r4 = 0..5 for HP, ATK, DEF, SPA, SPD, SPE
    .movImm(4, 0)
    .label('stat_loop')
    // Load baseOff (r5) & natIdx (r6) from stat_row_table[r4 * 2]
    .ldrLabel(0, 'stat_row_table')
    .lslImm(1, 4, 1)
    .addReg(0, 0, 1)
    .ldrbImm(5, 0, 0) // r5 = baseOff (0..5)
    .ldrbImm(6, 0, 1) // r6 = natIdx (0..4 or 0xFF)
    // Begin solid pure-white stat row with native small font + 4px left margin
    .ldrLiteral(0, ns.gStringVar1)
    .movImm(1, 0x02) // dark charcoal text
    .movImm(2, 0x0d) // pure solid white opaque row
    .movImm(3, 0x03) // soft light-gray shadow
    .bl('begin_row')
    // Copy stat label into cursor
    .ldrLabel(2, 'stat_label_ptrs')
    .lslImm(1, 4, 2)
    .ldrReg(1, 2, 1) // r1 = stat_label_ptrs[r4]
    .bl('copy_str')
    .movLo(7, 0) // r7 = string cursor
    // Append Nature '+' or '-' if natIdx != 0xFF
    .cmpImm(6, 0xff)
    .beq('skip_nat_mark')
    .ldrSp(0, 0x6c) // nature
    .movImm(1, 5)
    .mul(0, 1)
    .addReg(0, 0, 6) // nature*5 + natIdx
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
    // Base Stat (right-aligned column at px=52)
    .ldrSp(0, 0x68) // species
    .movImm(1, 28)
    .mul(0, 1)
    .ldrLiteral(1, ns.gBaseStats)
    .addReg(0, 0, 1)
    .ldrbReg(2, 0, 5) // r2 = bsVal
    .ldrSp(1, 0x70)
    .addReg(1, 1, 2)
    .strSp(1, 0x70) // totBS += bsVal
    .movLo(0, 7)
    .movImm(1, 52)
    .bl('append_num_r')
    .movLo(7, 0)
    // EV (right-aligned column at px=86)
    .movHi(0, 13) // sp = mon
    .movLo(1, 5)
    .addImm8(1, 26) // MON_DATA_HP_EV + baseOff
    .movImm(2, 0)
    .blxLong(ns.getMonData) // r0 = evVal
    .ldrSp(2, 0x74)
    .addReg(2, 2, 0)
    .strSp(2, 0x74) // totEV += evVal
    .movLo(2, 0) // r2 = evVal
    .movLo(0, 7)
    .movImm(1, 86)
    .bl('append_num_r')
    .movLo(7, 0)
    // IV (right-aligned column at px=120) + Hidden Power bit accumulation
    .movHi(0, 13)
    .movLo(1, 5)
    .addImm8(1, 39) // MON_DATA_HP_IV + baseOff
    .movImm(2, 0)
    .blxLong(ns.getMonData) // r0 = ivVal
    .movLo(6, 0) // r6 = ivVal
    .ldrSp(2, 0x78)
    .addReg(2, 2, 6)
    .strSp(2, 0x78) // totIV += ivVal
    // Hidden Power Type bit: (ivVal & 1) << baseOff
    .movImm(1, 1)
    .andReg(1, 6)
    .lslReg(1, 5)
    .ldrSp(2, 0x7c)
    .orrReg(2, 1)
    .strSp(2, 0x7c)
    // Hidden Power Power bit: ((ivVal >> 1) & 1) << baseOff
    .lsrImm(1, 6, 1)
    .movImm(2, 1)
    .andReg(1, 2)
    .lslReg(1, 5)
    .ldrSp(2, 0x80)
    .orrReg(2, 1)
    .strSp(2, 0x80)
    // Format IV + close opaque row cleanly
    .movLo(0, 7)
    .movImm(1, 120)
    .movLo(2, 6)
    .bl('append_num_r')
    .bl('end_row')
    // Print row at (11, 6 + r4 * 2)
    .ldrLiteral(0, ns.gStringVar1)
    .movImm(1, 11)
    .lslImm(2, 4, 1)
    .addImm8(2, 6)
    .blxLong(ns.menuPrintText)
    // Next stat row
    .addImm8(4, 1)
    .cmpImm(4, 6)
    .bcs('stat_loop_done')
    .b('stat_loop')
    .label('stat_loop_done')

    // G. Print TOTAL row at (11, 18) on solid light-gray footer bar
    .ldrLiteral(0, ns.gStringVar1)
    .movImm(1, 0x02) // dark text
    .movImm(2, 0x03) // soft light-gray opaque bar
    .movImm(3, 0x0d) // white highlight
    .bl('begin_row')
    .ldrLabel(1, 'str_TOT')
    .bl('copy_str')
    .movImm(1, 52)
    .ldrSp(2, 0x70)
    .bl('append_num_r')
    .movImm(1, 86)
    .ldrSp(2, 0x74)
    .bl('append_num_r')
    .movImm(1, 120)
    .ldrSp(2, 0x78)
    .bl('append_num_r')
    .bl('end_row')
    .ldrLiteral(0, ns.gStringVar1)
    .movImm(1, 11)
    .movImm(2, 18)
    .blxLong(ns.menuPrintText)

    // H. Print Top Banner at (11, 2): "<NatureName>   PO:<HPType> <HPPower>" (white on dark charcoal!)
    .ldrLiteral(0, ns.gStringVar1)
    .movImm(1, 0x0d) // crisp white text
    .movImm(2, 0x02) // solid dark charcoal banner
    .movImm(3, 0x0e) // dark gray shadow
    .bl('begin_row')
    .movLo(7, 0)
    .ldrSp(0, 0x6c) // nature (0..24)
    .lslImm(0, 0, 2)
    .ldrLiteral(1, ns.gNatureNamePointers)
    .ldrReg(1, 1, 0) // r1 = gNatureNamePointers[nature]
    .movLo(0, 7)
    .bl('copy_str')
    .movImm(1, 64) // align Hidden Power cleanly at px=64
    .bl('append_tab')
    .ldrLabel(1, 'str_PO_PREFIX')
    .bl('copy_str')
    .movLo(7, 0)
    // Compute Hidden Power Type ID: ((tBits * 15) / 63) -> skip TYPE_MYSTERY (9)
    .ldrSp(0, 0x7c)
    .movImm(1, 15)
    .mul(0, 1)
    .movImm(1, 63)
    .bl('udivmod') // r0 = 0..15
    .cmpImm(0, 8)
    .bcc('hp_type_low')
    .addImm8(0, 1)
    .label('hp_type_low')
    .addImm8(0, 1) // r0 = Gen 3 Type ID (1..8, 10..17)
    .movImm(1, 7) // sizeof(gTypeNames[0]) = 7 bytes
    .mul(0, 1)
    .ldrLiteral(1, ns.gTypeNames)
    .addReg(1, 0, 1)
    .movLo(0, 7)
    .bl('copy_str')
    .movLo(7, 0)
    // Space before Power
    .movImm(0, 0x00)
    .strbImm(0, 7, 0)
    .addImm8(7, 1)
    // Compute Hidden Power Base Power: ((pBits * 40) / 63) + 30
    .ldrSp(0, 0x80)
    .movImm(1, 40)
    .mul(0, 1)
    .movImm(1, 63)
    .bl('udivmod')
    .addImm8(0, 30)
    .movLo(1, 0)
    .movLo(0, 7)
    .blxLong(ns.convertIntToDecimalString)
    .bl('end_row')
    // Print Row 0 at (11, 2)
    .ldrLiteral(0, ns.gStringVar1)
    .movImm(1, 11)
    .movImm(2, 2)
    .blxLong(ns.menuPrintText)

    // I. Switch active task to Task_EvIvWindowWait | 1
    .ldrSp(4, 0x64) // taskId
    .lslImm(0, 4, 2)
    .addReg(0, 0, 4)
    .lslImm(0, 0, 3) // taskId * 40
    .ldrLiteral(1, ns.gTasks)
    .addReg(0, 0, 1)
    .ldrLabel(1, 'task_ev_iv_wait', true)
    .strImm(1, 0, 0)

    .label('oei_exit')
    .addSp(0x88)
    .pop(R4 | R5 | R6 | R7, true);

  // =========================================================================
  // 8. READ-ONLY GEN 3 STRINGS & STAT DESCRIPTOR TABLES
  // =========================================================================
  asm.addData('str_A_EV_IV', encodeGen3('(A) EV-IV'));
  asm.addData('str_B_EXIT', encodeGen3(isES ? '(B) SALIR' : '(B) BACK'));
  asm.addData('str_PO_PREFIX', encodeGen3(isES ? 'PO:' : 'HP:'));
  asm.addData('str_TOT', encodeGen3('TOTAL'));
  asm.addData('str_ColHeader', [
    ...encodeGen3('STAT', false),
    0xfc, 0x13, 57,
    ...encodeGen3('BS', false),
    0xfc, 0x13, 91,
    ...encodeGen3('EV', false),
    0xfc, 0x13, 125,
    ...encodeGen3('IV', true),
  ]);

  const statLabels = isES
    ? ['PS', 'ATQ', 'DEF', 'AT.E', 'DF.E', 'VEL']
    : ['HP', 'ATK', 'DEF', 'SPA', 'SPD', 'SPE'];
  statLabels.forEach((lbl, idx) => {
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
      name: 'SummaryScreen_HandleInput (Botón A)',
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
