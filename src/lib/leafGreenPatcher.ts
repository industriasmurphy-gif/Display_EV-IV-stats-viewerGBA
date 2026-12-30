/**
 * Native ARM7TDMI Thumb-1 Patcher for Pokémon LeafGreen (pokefirered)
 * Supports Spanish (BPGS) and English (BPGE) using native BG0 Window API,
 * LeafGreen yellow-striped card Palette 14 (slate pill badges + cream value boxes),
 * native GBA small font, and native Nature/Type tables.
 * Completely isolated from Ruby/Sapphire (pokeruby).
 */

import { computeCrc32, formatHex } from './gbaRomEngine';
import { LeafGreenAnalysisResult, LeafGreenTargetId } from './leafGreenRomEngine';
import { buildReusableRepelModule } from './reusableRepelEngine';
import { buildTrainerCardSidModule } from './trainerCardSidEngine';
import { scanDaycareStepCounter } from './daycareStepScanner';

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
        // Merge tiny gaps <= 5 bytes so IPS stays compact
        let gap = 0;
        while (i + gap < len && gap <= 5 && original[i + gap] === patched[i + gap]) gap++;
        if (gap <= 5 && i + gap < len && i + gap - start < 0xffff) {
          i += gap;
        } else {
          break;
        }
      }
    }
    // Standard IPS rule: offset 0x454F46 ("EOF") must be shifted back 1 byte
    if (start === 0x454f46 && start > 0) start--;
    const size = i - start;
    chunks.push((start >>> 16) & 0xff, (start >>> 8) & 0xff, start & 0xff);
    chunks.push((size >>> 8) & 0xff, size & 0xff);
    for (let k = 0; k < size; k++) chunks.push(patched[start + k]);
  }

  chunks.push(0x45, 0x4f, 0x46); // "EOF"
  return new Uint8Array(chunks);
}

export interface LeafGreenPatchOptions {
  target: LeafGreenTargetId;
  freeSpaceAddress: number;
  enableEvIvScreen?: boolean;
  censorEggIv: boolean;
  enableReusableRepel?: boolean;
  enableTrainerCardSid?: boolean;
}

export interface LeafGreenPatchResult {
  patchedRom: Uint8Array;
  ipsPatch: Uint8Array;
  payloadSize: number;
  payloadAddress: number;
  hookAddress: number;
  originalCrc32: string;
  patchedCrc32: string;
  verificationLog: string[];
}

// Gen 3 GBA character encoding (supports Spanish & English uppercase, digits, symbols)
const GEN3_ENCODE_MAP: Record<string, number> = {
  ' ': 0x00,
  '0': 0xa1, '1': 0xa2, '2': 0xa3, '3': 0xa4, '4': 0xa5,
  '5': 0xa6, '6': 0xa7, '7': 0xa8, '8': 0xa9, '9': 0xaa,
  '!': 0xab, '?': 0xac, '.': 0xad, '-': 0xae, '+': 0x2e, '/': 0xba, '%': 0x5b,
  ':': 0xf0, '~': 0xae, '[': 0x5c, ']': 0x5d, '(': 0x5c, ')': 0x5d,
  'Á': 0x02, 'É': 0x06, 'Í': 0x5a, 'Ó': 0x0e, 'Ú': 0x12, 'Ñ': 0x14,
  'A': 0xbb, 'B': 0xbc, 'C': 0xbd, 'D': 0xbe, 'E': 0xbf,
  'F': 0xc0, 'G': 0xc1, 'H': 0xc2, 'I': 0xc3, 'J': 0xc4,
  'K': 0xc5, 'L': 0xc6, 'M': 0xc7, 'N': 0xc8, 'O': 0xc9,
  'P': 0xca, 'Q': 0xcb, 'R': 0xcc, 'S': 0xcd, 'T': 0xce,
  'U': 0xcf, 'V': 0xd0, 'W': 0xd1, 'X': 0xd2, 'Y': 0xd3, 'Z': 0xd4,
  'a': 0xd5, 'b': 0xd6, 'c': 0xd7, 'd': 0xd8, 'e': 0xd9,
  'f': 0xda, 'g': 0xdb, 'h': 0xdc, 'i': 0xdd, 'j': 0xde,
  'k': 0xdf, 'l': 0xe0, 'm': 0xe1, 'n': 0xe2, 'o': 0xe3,
  'p': 0xe4, 'q': 0xe5, 'r': 0xe6, 's': 0xe7, 't': 0xe8,
  'u': 0xe9, 'v': 0xea, 'w': 0xeb, 'x': 0xec, 'y': 0xed, 'z': 0xee,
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
 * Self-contained Thumb-1 assembler with automatic literal pool & branch fixups.
 */
class ThumbAssembler {
  private buf: number[] = [];
  private labels = new Map<string, number>();
  private branchFixups: Array<{ offset: number; label: string; kind: 'b' | 'bcc' | 'bl'; cond?: number }> = [];
  private literalFixups: Array<{ offset: number; reg: number; value?: number; label?: string; labelThumb?: boolean }> = [];
  private baseAddr: number;

  constructor(baseAddr: number) {
    this.baseAddr = baseAddr >>> 0;
  }

  get pc(): number {
    return (this.baseAddr + this.buf.length) >>> 0;
  }

  get size(): number {
    return this.buf.length;
  }

  label(name: string): void {
    this.labels.set(name, this.buf.length);
  }

  align4(): void {
    if ((this.buf.length & 1) !== 0) this.buf.push(0x00);
    if ((this.buf.length & 2) !== 0) this.emit16(0x46c0); // nop
  }

  align4Data(): void {
    while ((this.buf.length & 3) !== 0) this.buf.push(0x00);
  }

  emit8(v: number): void {
    this.buf.push(v & 0xff);
  }

  emitBytes(arr: number[]): void {
    for (const b of arr) this.buf.push(b & 0xff);
  }

  emit16(v: number): void {
    this.buf.push(v & 0xff, (v >>> 8) & 0xff);
  }

  emit32(v: number): void {
    this.buf.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
  }

  // Basic Thumb-1 instructions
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
  movHi(rd: number, rs: number): void {
    this.emit16(0x4600 | ((rd & 8) << 4) | ((rs & 8) << 3) | ((rs & 7) << 3) | (rd & 7));
  }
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
  orrReg(rd: number, rm: number): void { this.emit16(0x4300 | ((rm & 7) << 3) | (rd & 7)); }
  bicReg(rd: number, rm: number): void { this.emit16(0x4380 | ((rm & 7) << 3) | (rd & 7)); }
  mulReg(rd: number, rm: number): void { this.emit16(0x4340 | ((rm & 7) << 3) | (rd & 7)); }
  negReg(rd: number, rm: number): void { this.emit16(0x4240 | ((rm & 7) << 3) | (rd & 7)); }
  cmpReg(rn: number, rm: number): void { this.emit16(0x4280 | ((rm & 7) << 3) | (rn & 7)); }
  tstReg(rn: number, rm: number): void { this.emit16(0x4200 | ((rm & 7) << 3) | (rn & 7)); }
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

  // Branches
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

  // PC-relative literal loads (flushed in nearby pools so offset always <= 1020)
  ldrLit(rd: number, value: number): void {
    this.literalFixups.push({ offset: this.buf.length, reg: rd & 7, value: value >>> 0 });
    this.emit16(0x4800 | ((rd & 7) << 8));
  }
  ldrLabel(rd: number, label: string, thumbBit = false): void {
    this.literalFixups.push({ offset: this.buf.length, reg: rd & 7, label, labelThumb: thumbBit });
    this.emit16(0x4800 | ((rd & 7) << 8));
  }

  // Call any 32-bit ROM Thumb function via `ldr r7, =addr|1; bl bx_r7`
  callRom(addr: number): void {
    this.ldrLit(7, (addr | 1) >>> 0);
    this.bl('__bx_r7');
  }

  private poolSkipCounter = 0;

  // Flush pending literal pool entries right here.
  // Pass emitSkipBranch = true whenever execution falls through this point!
  flushPool(emitSkipBranch = false): void {
    if (this.literalFixups.length === 0) return;
    let skipLabel: string | null = null;
    if (emitSkipBranch) {
      skipLabel = `__pool_skip_${this.poolSkipCounter++}`;
      this.b(skipLabel);
    }
    this.align4Data();
    const entries = this.literalFixups.splice(0, this.literalFixups.length);
    // Deduplicate numeric values within this pool
    const valToOffset = new Map<number, number>();
    const lblToOffset = new Map<string, number>();

    for (const fix of entries) {
      let poolOff: number;
      if (fix.label !== undefined) {
        const key = `${fix.label}:${fix.labelThumb ? 1 : 0}`;
        const existing = lblToOffset.get(key);
        if (existing !== undefined) {
          poolOff = existing;
        } else {
          poolOff = this.buf.length;
          lblToOffset.set(key, poolOff);
          // Placeholder; resolved in finalize()
          this.pendingLabelWords.push({ offset: poolOff, label: fix.label, thumb: !!fix.labelThumb });
          this.emit32(0);
        }
      } else {
        const v = fix.value!;
        const existing = valToOffset.get(v);
        if (existing !== undefined) {
          poolOff = existing;
        } else {
          poolOff = this.buf.length;
          valToOffset.set(v, poolOff);
          this.emit32(v);
        }
      }

      const pcAligned = (fix.offset + 4) & ~3;
      const diff = poolOff - pcAligned;
      if (diff < 0 || diff > 1020 || (diff & 3) !== 0) {
        throw new Error(`Literal pool out of range: diff=${diff} at offset 0x${fix.offset.toString(16)}`);
      }
      const ins = 0x4800 | (fix.reg << 8) | (diff >>> 2);
      this.buf[fix.offset] = ins & 0xff;
      this.buf[fix.offset + 1] = (ins >>> 8) & 0xff;
    }

    if (skipLabel !== null) {
      this.label(skipLabel);
    }
  }

  private pendingLabelWords: Array<{ offset: number; label: string; thumb: boolean }> = [];

  finalize(): Uint8Array {
    this.flushPool();

    for (const pw of this.pendingLabelWords) {
      const targetOff = this.labels.get(pw.label);
      if (targetOff === undefined) throw new Error(`Undefined label in pool: ${pw.label}`);
      const addr = ((this.baseAddr + targetOff) | (pw.thumb ? 1 : 0)) >>> 0;
      this.buf[pw.offset] = addr & 0xff;
      this.buf[pw.offset + 1] = (addr >>> 8) & 0xff;
      this.buf[pw.offset + 2] = (addr >>> 16) & 0xff;
      this.buf[pw.offset + 3] = (addr >>> 24) & 0xff;
    }

    for (const bf of this.branchFixups) {
      const targetOff = this.labels.get(bf.label);
      if (targetOff === undefined) throw new Error(`Undefined branch label: ${bf.label}`);
      const delta = targetOff - (bf.offset + 4);
      if (bf.kind === 'b') {
        const imm11 = delta >> 1;
        if (imm11 < -1024 || imm11 > 1023) {
          throw new Error(`B branch out of range (${delta}) to ${bf.label}`);
        }
        const ins = 0xe000 | (imm11 & 0x7ff);
        this.buf[bf.offset] = ins & 0xff;
        this.buf[bf.offset + 1] = (ins >>> 8) & 0xff;
      } else if (bf.kind === 'bcc') {
        const imm8 = delta >> 1;
        if (imm8 < -128 || imm8 > 127) {
          throw new Error(`Bcc branch out of range (${delta}) to ${bf.label}`);
        }
        const ins = 0xd000 | ((bf.cond! & 15) << 8) | (imm8 & 0xff);
        this.buf[bf.offset] = ins & 0xff;
        this.buf[bf.offset + 1] = (ins >>> 8) & 0xff;
      } else {
        const imm22 = delta >> 1;
        if (imm22 < -(1 << 21) || imm22 >= (1 << 21)) {
          throw new Error(`BL branch out of range (${delta}) to ${bf.label}`);
        }
        const hi = 0xf000 | ((imm22 >>> 11) & 0x7ff);
        const lo = 0xf800 | (imm22 & 0x7ff);
        this.buf[bf.offset] = hi & 0xff;
        this.buf[bf.offset + 1] = (hi >>> 8) & 0xff;
        this.buf[bf.offset + 2] = lo & 0xff;
        this.buf[bf.offset + 3] = (lo >>> 8) & 0xff;
      }
    }

    return new Uint8Array(this.buf);
  }
}

export function buildLeafGreenPatch(
  analysis: LeafGreenAnalysisResult,
  options: LeafGreenPatchOptions
): LeafGreenPatchResult {
  const sym = analysis.symbols;
  if (!sym.patcherCalibrated) {
    throw new Error(
      `LeafGreen ROM not calibrated for patching. Missing: ${[...sym.missingCore, ...sym.missingPatchSymbols].join(', ')}`
    );
  }

  const baseAddr = (options.freeSpaceAddress & ~3) >>> 0;
  const freeOff = baseAddr - 0x08000000;
  const rom = analysis.rawRom;
  if (freeOff < 0x100000 || freeOff + 0x1000 > rom.length) {
    throw new Error(`Invalid free space address: ${formatHex(baseAddr)}`);
  }

  // Verify free space is actually clean (0xFF or 0x00)
  for (let i = 0; i < 0x800; i++) {
    const b = rom[freeOff + i];
    if (b !== 0xff && b !== 0x00) {
      throw new Error(`Selected free space ${formatHex(baseAddr)} is not empty at +0x${i.toString(16)}`);
    }
  }

  const isES = options.target === 'BPGS' || options.target === 'BPRS';
  const isFireRed = options.target === 'BPRS' || options.target === 'BPRE';
  const includeEvIvScreen = options.enableEvIvScreen !== false;
  const daycareStep = sym.daycareStepCounter?.ready
    ? sym.daycareStepCounter
    : scanDaycareStepCounter(
        rom,
        'pokefirered',
        sym.getMonData,
        analysis.trainerCardSidSymbols?.saveBlock2Addr
      );
  const a = new ThumbAssembler(baseAddr);

  // Stack offsets inside OpenEvIvOverlay (96-byte frame, 8-byte aligned)
  const SP_ARG0 = 0x00;
  const SP_ARG1 = 0x04;
  const SP_STRBUF = 0x08; // 32 bytes (0x08..0x27)
  const SP_TASKID = 0x28;
  const SP_MONPTR = 0x2c;
  const SP_WINA = 0x30;
  const SP_WINB = 0x34;
  const SP_SPECIES = 0x38;
  const SP_BSTOT = 0x3c;
  const SP_NATURE = 0x40;
  const SP_ISEGG = 0x44;
  const SP_HPBITS = 0x48; // low byte = typeBits, high byte = powBits
  const SP_CYCLES = 0x4c;
  const SP_WINC = 0x50;
  const SP_EVTOT = 0x54;
  const SP_IVTOT = 0x58;

  // =========================================================================
  // 1. ENTRY HOOK: ButtonAHook (called from 10-byte veneer at buttonAHookAddr)
  // On entry: r8 = taskId. r4..r7 clobberable.
  // If curPageIndex == 1 (SKILLS) OR (curPageIndex == 0 && isEgg != 0):
  //   open EV-IV overlay & jump to taskHandleInputExitAddr!
  // Otherwise:
  //   restore r4 = sMonSummaryScreenPtr, r5 = 0x3214, r0 = curPageIndex,
  //   and resume vanilla Task_HandleInput at buttonAHookAddr + 10 (cmp r0, #0)!
  // =========================================================================
  a.label('ButtonAHook');
  a.ldrLit(4, sym.sMonSummaryScreenPtr);
  a.ldrImm(6, 4, 0); // r6 = sMonSummaryScreen
  a.ldrLit(5, 0x00003214);
  a.addReg(0, 6, 5);
  a.ldrbImm(0, 0, 0); // r0 = curPageIndex

  a.cmpImm(0, 1); // PSS_PAGE_SKILLS?
  a.beq('HookOpenEvIv');

  a.cmpImm(0, 0); // PSS_PAGE_INFO?
  a.bne('HookVanillaResume');

  // On Page 0 (Info), check GetMonData(&currentMon, MON_DATA_IS_EGG=45, 0)
  a.ldrLit(1, 0x00003290);
  a.addReg(0, 6, 1); // &currentMon
  a.movImm(1, 45);   // MON_DATA_IS_EGG
  a.movImm(2, 0);
  a.callRom(sym.getMonData);
  a.cmpImm(0, 0);
  a.bne('HookOpenEvIv');

  // Normal Pokémon on Info page -> restore r0=0, r4=ptr, r5=0x3214 and resume vanilla!
  a.movImm(0, 0);

  a.label('HookVanillaResume');
  a.ldrLit(1, ((sym.buttonAHookAddr + 10) | 1) >>> 0);
  a.bx(1);

  a.label('HookOpenEvIv');
  a.movHi(0, 8); // r0 = taskId
  a.movImm(1, 0); // r1 = silent (0 = play SE_SELECT)
  a.bl('OpenEvIvOverlay');
  a.ldrLit(0, (sym.taskHandleInputExitAddr | 1) >>> 0);
  a.bx(0);

  // Shared trampoline for long ROM calls
  a.label('__bx_r7');
  a.bx(7);

  a.flushPool();

  // =========================================================================
  // 2. MODAL TASK: EvIvModalTask(u8 taskId)
  // - A / B: removes our 2 BG0 windows, restores vanilla BG0 page windows
  //   in-place (zero BG1/BG2 swap!), unhides HP/EXP bars, restores Task_HandleInput.
  // - DPAD_UP / DPAD_DOWN: performs the exact same clean restore and installs
  //   EvIvRelayTask to flip Page 1->0 if needed, run vanilla ChangeMon without
  //   skipping Eggs, and silently reopen EV-IV on the next Pokémon or Egg!
  // Stack (0x10 = 16B): [sp+0]=arg0, [sp+4]=arg1, [sp+8]=taskId, [sp+12]=switchDelta
  // =========================================================================
  a.label('EvIvModalTask');
  a.push(0xf0, true); // push {r4-r7, lr}
  a.subSp(0x10);
  a.lslImm(0, 0, 24);
  a.lsrImm(4, 0, 24); // r4 = taskId
  a.strSp(4, 0x08);

  // Read gMain.newKeys -> r6
  a.ldrLit(0, sym.gMain);
  a.ldrhImm(6, 0, 0x2e);

  // Check A_BUTTON | B_BUTTON (0x03) -> exit (switchDelta = 0)
  a.movImm(0, 0x03);
  a.andReg(0, 6);
  a.cmpImm(0, 0);
  a.beq('ModalChkUp');
  a.movImm(0, 0);
  a.strSp(0, 0x0c);
  a.b('ModalDoRestore');

  // Check DPAD_UP (0x40) -> previous Pokémon/Egg (switchDelta = 0xFF => -1)
  a.label('ModalChkUp');
  a.movImm(0, 0x40);
  a.andReg(0, 6);
  a.cmpImm(0, 0);
  a.beq('ModalChkDown');
  a.movImm(0, 0xff);
  a.strSp(0, 0x0c);
  a.b('ModalDoRestore');

  // Check DPAD_DOWN (0x80) -> next Pokémon/Egg (switchDelta = 1 => +1)
  a.label('ModalChkDown');
  a.movImm(0, 0x80);
  a.andReg(0, 6);
  a.cmpImm(0, 0);
  a.beq('ModalReturn');
  a.movImm(0, 1);
  a.strSp(0, 0x0c);

  a.label('ModalDoRestore');
  // PlaySE(SE_SELECT = 5) only on explicit A/B exit
  a.ldrSp(0, 0x0c);
  a.cmpImm(0, 0);
  a.bne('ModalSkipSe');
  a.movImm(0, 5);
  a.callRom(sym.playSE);
  a.label('ModalSkipSe');

  // r5 = &gTasks[taskId] = gTasks + taskId * 40
  a.ldrSp(4, 0x08);
  a.lslImm(0, 4, 2);
  a.addReg(0, 0, 4);
  a.lslImm(0, 0, 3);
  a.ldrLit(1, sym.gTasks);
  a.addReg(5, 0, 1);

  // Remove winC (data[13] at +0x22 — portrait bottom seam mask)
  a.ldrhImm(6, 5, 0x22);
  a.movReg(0, 6);
  a.callRom(sym.clearWindowTilemap);
  a.movReg(0, 6);
  a.callRom(sym.removeWindow);

  // Remove winA (data[14] at +0x24)
  a.ldrhImm(6, 5, 0x24);
  a.movReg(0, 6);
  a.callRom(sym.clearWindowTilemap);
  a.movReg(0, 6);
  a.callRom(sym.removeWindow);

  // Remove winB (data[15] at +0x26)
  a.ldrhImm(6, 5, 0x26);
  a.movReg(0, 6);
  a.callRom(sym.clearWindowTilemap);
  a.movReg(0, 6);
  a.callRom(sym.removeWindow);

  // Clear BG0 tilemap cleanly: FillBgTilemapBufferRect_Palette0(0, 0, 0, 0, 30, 20)
  a.movImm(0, 30);
  a.strSp(0, 0x00);
  a.movImm(0, 20);
  a.strSp(0, 0x04);
  a.movImm(0, 0);
  a.movImm(1, 0);
  a.movImm(2, 0);
  a.movImm(3, 0);
  a.callRom(sym.fillBgTilemapBufferRect0);

  // Restore untouched vanilla BG0 page windows (windowIds[3..6] at +0x3003..+0x3006)
  a.ldrLit(0, sym.sMonSummaryScreenPtr);
  a.ldrImm(0, 0, 0);
  a.ldrLit(1, 0x00003003);
  a.addReg(6, 0, 1); // r6 = &sMonSummaryScreen->windowIds[3]
  a.movImm(4, 0);    // r4 = loop index 0..3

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
  a.cmpImm(4, 4);
  a.bne('ModalRestoreLoop');

  // Upload restored BG0 tilemap to VRAM
  a.movImm(0, 0);
  a.callRom(sym.scheduleBgCopyTilemapToVram);

  // Restore HP & EXP bar OAM sprites if curPageIndex == 1
  a.movImm(0, 0);
  a.bl('SetBarsVisibility');

  // Check switchDelta: 0 = explicit A/B exit -> restore vanilla Task_HandleInput
  a.ldrSp(6, 0x0c);
  a.cmpImm(6, 0);
  a.bne('ModalArmRelay');
  a.movImm(0, 0);
  a.strhImm(0, 5, 0x1c); // clear data[10]
  a.ldrLit(0, (sym.summaryHandleInput | 1) >>> 0);
  a.strImm(0, 5, 0);
  a.b('ModalReturn');

  // DPAD_UP / DPAD_DOWN: arm EvIvRelayTask (data[10] = 0x5257..0x525A, data[11] = live idle state3270)
  a.label('ModalArmRelay');
  a.ldrLit(0, sym.sMonSummaryScreenPtr);
  a.ldrImm(7, 0, 0); // r7 = *sMonSummaryScreenPtr
  // Capture live idle state3270 (2 in pokefirered) so relay never hardcodes 0!
  a.ldrLit(1, 0x00003270);
  a.addReg(0, 7, 1);
  a.ldrbImm(0, 0, 0);
  a.strhImm(0, 5, 0x1e); // data[11] = idleState (2)

  a.ldrLit(1, 0x00003214);
  a.addReg(0, 7, 1);
  a.ldrbImm(0, 0, 0); // curPageIndex
  a.cmpImm(0, 0);
  a.beq('ModalRelayDirect');
  // Page 1 (SKILLS): stay on Page 2 when next slot is a normal Pokémon!
  // Only flip Page 1 -> Page 0 when the next slot is actually an Egg!
  a.movReg(0, 6); // switchDelta (1=Down, 0xFF=Up)
  a.bl('IsNextSlotEgg');
  a.cmpImm(0, 0);
  a.beq('ModalRelayDirect');
  a.ldrLit(0, 0x5257); // STATE_FLIP_DOWN (Normal -> Egg)
  a.cmpImm(6, 1);
  a.beq('ModalRelayStore');
  a.ldrLit(0, 0x5258); // STATE_FLIP_UP (Normal -> Egg)
  a.b('ModalRelayStore');

  a.label('ModalRelayDirect');
  // Stay on current page (Page 2 for Normal->Normal, Page 1 for Egg->Any)
  a.ldrLit(0, 0x5259); // STATE_SWITCH_DOWN
  a.cmpImm(6, 1);
  a.beq('ModalRelayStore');
  a.ldrLit(0, 0x525a); // STATE_SWITCH_UP

  a.label('ModalRelayStore');
  a.strhImm(0, 5, 0x1c); // data[10]
  a.ldrLabel(0, 'EvIvRelayTask', true);
  a.strImm(0, 5, 0);     // gTasks[taskId].func = EvIvRelayTask | 1

  a.label('ModalReturn');
  a.addSp(0x10);
  a.pop(0xf0, true);
  a.flushPool();

  // =========================================================================
  // 2B. EGG-SAFE MON SWITCH RELAY: EvIvRelayTask(u8 taskId)
  // Drives vanilla Task_HandleInput(taskId) through Page 1->0 flip (if needed)
  // and DPAD_UP/DOWN ChangeMon (on Page 0, so Eggs are NEVER skipped!), waiting
  // for state3270 == idleState (2 in pokefirered), !gPaletteFade.active, and
  // both Task_FlipPage & Task_SwitchMon to finish before reopening EV-IV.
  // =========================================================================
  a.align4();
  a.label('EvIvRelayTask');
  a.push(0xf0, true); // push {r4-r7, lr} (20B)
  a.subSp(0x04);      // +4B => 24B (8-byte aligned SP for ROM calls)
  a.lslImm(0, 0, 24);
  a.lsrImm(4, 0, 24); // r4 = taskId

  // r5 = &gTasks[taskId]
  a.lslImm(0, 4, 2);
  a.addReg(0, 0, 4);
  a.lslImm(0, 0, 3);
  a.ldrLit(1, sym.gTasks);
  a.addReg(5, 0, 1);

  // r6 = *sMonSummaryScreenPtr
  a.ldrLit(0, sym.sMonSummaryScreenPtr);
  a.ldrImm(6, 0, 0);

  // 1) If state3270 != idleState (data[11], = 2 in pokefirered) -> tick vanilla & wait!
  a.ldrLit(1, 0x00003270);
  a.addReg(0, 6, 1);
  a.ldrbImm(0, 0, 0);
  a.ldrhImm(1, 5, 0x1e);
  a.cmpReg(0, 1);
  a.bne('RelayWaitVanilla');

  // 2) If gPaletteFade.active -> tick vanilla & wait!
  a.ldrLit(0, sym.gPaletteFade);
  a.ldrbImm(0, 0, 7);
  a.movImm(1, 0x80);
  a.andReg(0, 1);
  a.cmpImm(0, 0);
  a.bne('RelayWaitVanilla');

  // 3) If Task_FlipPage is still active in gTasks[0..15] -> tick vanilla & wait!
  if (sym.taskFlipPageAddr) {
    a.ldrLit(0, (sym.taskFlipPageAddr | 1) >>> 0);
    a.bl('IsTaskFuncActive');
    a.cmpImm(0, 0);
    a.bne('RelayWaitVanilla');
  }

  // 4) If Task_SwitchMon is still active in gTasks[0..15] -> tick vanilla & wait!
  if (sym.taskSwitchMonAddr) {
    a.ldrLit(0, (sym.taskSwitchMonAddr | 1) >>> 0);
    a.bl('IsTaskFuncActive');
    a.cmpImm(0, 0);
    a.bne('RelayWaitVanilla');
  }

  // Idle: advance relay state machine in data[10] (+0x1C)
  a.ldrhImm(0, 5, 0x1c);

  // Case 0x525B: STATE_REOPEN_NOW (after one-shot Egg->Normal DPAD_RIGHT flip) -> open unconditionally!
  a.ldrLit(1, 0x525b);
  a.cmpReg(0, 1);
  a.beq('RelayDoReopen');

  // Case 0x5256: STATE_REOPEN
  // If we landed on a Normal Pokémon while on Page 0 (came from an Egg), flip back to Page 1 (SKILLS) once!
  a.ldrLit(1, 0x5256);
  a.cmpReg(0, 1);
  a.bne('RelayChkFlipDown');
  a.ldrLit(1, 0x00003214);
  a.addReg(0, 6, 1);
  a.ldrbImm(0, 0, 0); // curPageIndex
  a.cmpImm(0, 0);
  a.bne('RelayDoReopen');
  a.ldrLit(1, 0x00003290);
  a.addReg(0, 6, 1); // &currentMon
  a.movImm(1, 45);   // MON_DATA_IS_EGG
  a.movImm(2, 0);
  a.callRom(sym.getMonData);
  a.cmpImm(0, 0);
  a.bne('RelayDoReopen'); // Still an Egg -> stay on Page 0!
  // Egg -> Normal Pokémon: arm one-shot 0x525B & inject DPAD_RIGHT (0x10) to restore Page 2 (HABIL. POKÉMON)!
  a.ldrLit(1, 0x525b);
  a.strhImm(1, 5, 0x1c);
  a.ldrLit(0, sym.gMain);
  a.movImm(1, 0x10); // DPAD_RIGHT
  a.strhImm(1, 0, 0x2e);
  a.strhImm(1, 0, 0x30);
  a.b('RelayTickVanilla');

  a.label('RelayDoReopen');
  a.movImm(0, 0);
  a.strhImm(0, 5, 0x1c);
  a.movReg(0, 4); // r0 = taskId
  a.movImm(1, 1); // r1 = silent (1)
  a.bl('OpenEvIvOverlay');
  a.b('RelayDone');

  // Case 0x5257: STATE_FLIP_DOWN -> advance to 0x5259 & inject DPAD_LEFT
  a.label('RelayChkFlipDown');
  a.ldrLit(1, 0x5257);
  a.cmpReg(0, 1);
  a.bne('RelayChkFlipUp');
  a.ldrLit(1, 0x5259);
  a.strhImm(1, 5, 0x1c);
  a.b('RelayDoFlipP0');

  // Case 0x5258: STATE_FLIP_UP -> advance to 0x525A & inject DPAD_LEFT
  a.label('RelayChkFlipUp');
  a.ldrLit(1, 0x5258);
  a.cmpReg(0, 1);
  a.bne('RelayChkSwDown');
  a.ldrLit(1, 0x525a);
  a.strhImm(1, 5, 0x1c);

  a.label('RelayDoFlipP0');
  // Defensive: if curPageIndex is already 0, skip DPAD_LEFT and switch immediately
  a.ldrLit(1, 0x00003214);
  a.addReg(0, 6, 1);
  a.ldrbImm(0, 0, 0);
  a.cmpImm(0, 0);
  a.beq('RelayReloadSw');
  a.ldrLit(0, sym.gMain);
  a.movImm(1, 0x20); // DPAD_LEFT
  a.strhImm(1, 0, 0x2e);
  a.strhImm(1, 0, 0x30);
  a.b('RelayTickVanilla');

  a.label('RelayReloadSw');
  a.ldrhImm(0, 5, 0x1c);

  // Case 0x5259: STATE_SWITCH_DOWN -> arm 0x5256 & inject DPAD_DOWN (0x80)
  a.label('RelayChkSwDown');
  a.ldrLit(1, 0x5259);
  a.cmpReg(0, 1);
  a.bne('RelayChkSwUp');
  a.ldrLit(1, 0x5256);
  a.strhImm(1, 5, 0x1c);
  a.ldrLit(0, sym.gMain);
  a.movImm(1, 0x80); // DPAD_DOWN
  a.strhImm(1, 0, 0x2e);
  a.strhImm(1, 0, 0x30);
  a.b('RelayTickVanilla');

  // Case 0x525A: STATE_SWITCH_UP -> arm 0x5256 & inject DPAD_UP (0x40)
  a.label('RelayChkSwUp');
  a.ldrLit(1, 0x525a);
  a.cmpReg(0, 1);
  a.bne('RelayFallback');
  a.ldrLit(1, 0x5256);
  a.strhImm(1, 5, 0x1c);
  a.ldrLit(0, sym.gMain);
  a.movImm(1, 0x40); // DPAD_UP
  a.strhImm(1, 0, 0x2e);
  a.strhImm(1, 0, 0x30);
  a.b('RelayTickVanilla');

  // Clear stray user button presses while waiting for flip/switch tasks to finish
  a.label('RelayWaitVanilla');
  a.ldrLit(0, sym.gMain);
  a.movImm(1, 0);
  a.strhImm(1, 0, 0x2e);
  a.strhImm(1, 0, 0x30);

  a.label('RelayTickVanilla');
  a.movReg(0, 4);
  a.callRom(sym.summaryHandleInput);
  a.b('RelayDone');

  a.label('RelayFallback');
  a.movImm(0, 0);
  a.strhImm(0, 5, 0x1c);
  a.ldrLit(0, (sym.summaryHandleInput | 1) >>> 0);
  a.strImm(0, 5, 0);

  a.label('RelayDone');
  a.addSp(0x04);
  a.pop(0xf0, true);

  // Leaf helper: IsTaskFuncActive(r0 = thumbFuncPtr) -> r0 = 1 if active in gTasks[0..15], else 0
  if (sym.taskFlipPageAddr || sym.taskSwitchMonAddr) {
    a.label('IsTaskFuncActive');
    a.ldrLit(1, sym.gTasks);
    a.movImm(2, 16);
    a.label('TaskScanLoop');
    a.ldrbImm(3, 1, 4); // gTasks[i].isActive
    a.cmpImm(3, 0);
    a.beq('TaskScanNext');
    a.ldrImm(3, 1, 0);  // gTasks[i].func
    a.cmpReg(3, 0);
    a.beq('TaskScanFound');
    a.label('TaskScanNext');
    a.addImm8(1, 40);   // sizeof(struct Task) = 40
    a.subImm8(2, 1);
    a.bne('TaskScanLoop');
    a.movImm(0, 0);
    a.bx(14);
    a.label('TaskScanFound');
    a.movImm(0, 1);
    a.bx(14);
  }
  // Helper: IsNextSlotEgg(r0 = delta: 1=Down, 0xFF=Up) -> r0 = 1 if next non-empty slot is Egg, else 0
  // Uses verified pokefirered offsets: monList(+0x32F4), lastIndex(+0x3210), isBoxMon(+0x321C), currentMon(+0x3290),
  // and sLastViewedMonIndex (sMonSummaryScreenPtr + 0x2C) with (pid, otId) verification & fallback scan!
  a.align4();
  a.label('IsNextSlotEgg');
  a.push(0xf0, true); // push {r4-r7, lr} (20B)
  a.subSp(0x14);      // +20B => 40B (8-byte aligned)
  a.movImm(4, 1);
  a.cmpImm(0, 1);
  a.beq('EggChkDeltaOk');
  a.negReg(4, 4);     // r4 = -1
  a.label('EggChkDeltaOk');
  a.ldrLit(1, sym.sMonSummaryScreenPtr);
  a.ldrImm(0, 1, 0);  // r0 = *sMonSummaryScreenPtr
  a.ldrLit(2, 0x000032f4);
  a.addReg(2, 0, 2);
  a.ldrImm(5, 2, 0);  // r5 = monList
  a.lsrImm(2, 5, 24);
  a.cmpImm(2, 2);     // valid EWRAM ptr?
  a.bne('EggChkNo');
  a.ldrLit(2, 0x00003210);
  a.addReg(2, 0, 2);
  a.ldrbImm(2, 2, 0); // lastIndex
  a.cmpImm(2, 0);
  a.beq('EggChkNo');
  a.cmpImm(2, 29);
  a.bgt('EggChkNo');
  a.strSp(2, 0x04);
  a.ldrLit(2, 0x0000321c);
  a.addReg(2, 0, 2);
  a.ldrbImm(2, 2, 0); // isBoxMon
  a.strSp(2, 0x08);
  a.movImm(6, 100);   // sizeof(struct Pokemon)
  a.cmpImm(2, 0);
  a.beq('EggChkStrideOk');
  a.movImm(6, 80);    // sizeof(struct BoxPokemon)
  a.label('EggChkStrideOk');
  a.ldrLit(2, 0x00003290);
  a.addReg(7, 0, 2);  // r7 = &currentMon (no callRom before curIdx is resolved)
  a.ldrLit(1, (sym.sMonSummaryScreenPtr + 0x2c) >>> 0);
  a.ldrbImm(0, 1, 0); // sLastViewedMonIndex
  a.ldrSp(1, 0x04);   // lastIndex
  a.cmpReg(0, 1);
  a.bgt('EggChkScanInit');
  a.movReg(1, 0);
  a.mulReg(1, 6);
  a.addReg(1, 5, 1);
  a.ldrImm(2, 1, 0);
  a.ldrImm(3, 7, 0);
  a.cmpReg(2, 3);
  a.bne('EggChkScanInit');
  a.ldrImm(2, 1, 4);
  a.ldrImm(3, 7, 4);
  a.cmpReg(2, 3);
  a.beq('EggChkHaveCur');

  a.label('EggChkScanInit');
  a.movImm(0, 0);
  a.label('EggChkScanLoop');
  a.ldrSp(1, 0x04);
  a.cmpReg(0, 1);
  a.bgt('EggChkNo');
  a.movReg(1, 0);
  a.mulReg(1, 6);
  a.addReg(1, 5, 1);
  a.ldrImm(2, 1, 0);
  a.ldrImm(3, 7, 0);
  a.cmpReg(2, 3);
  a.bne('EggChkScanNext');
  a.ldrImm(2, 1, 4);
  a.ldrImm(3, 7, 4);
  a.cmpReg(2, 3);
  a.beq('EggChkHaveCur');
  a.label('EggChkScanNext');
  a.addImm8(0, 1);
  a.b('EggChkScanLoop');

  a.label('EggChkHaveCur');
  a.strSp(0, 0x00); // curIdx
  a.strSp(0, 0x0c); // idx
  a.label('EggChkStepLoop');
  a.ldrSp(0, 0x0c);
  a.addReg(0, 0, 4); // idx += delta
  a.ldrSp(1, 0x04);  // lastIndex
  a.ldrSp(2, 0x08);  // isBoxMon
  a.cmpImm(0, 0);
  a.blt('EggChkUnder');
  a.cmpReg(0, 1);
  a.bgt('EggChkOver');
  a.b('EggChkInRange');
  a.label('EggChkUnder');
  a.cmpImm(2, 0);
  a.beq('EggChkNo');
  a.movReg(0, 1);
  a.b('EggChkInRange');
  a.label('EggChkOver');
  a.cmpImm(2, 0);
  a.beq('EggChkNo');
  a.movImm(0, 0);
  a.label('EggChkInRange');
  a.ldrSp(1, 0x00);
  a.cmpReg(0, 1);
  a.beq('EggChkNo');
  a.strSp(0, 0x0c);
  a.mulReg(0, 6);
  a.addReg(0, 5, 0);
  a.strSp(0, 0x10);  // elemPtr
  a.movImm(1, 11);   // MON_DATA_SPECIES (< 55 => works on Pokemon & BoxPokemon)
  a.movImm(2, 0);
  a.callRom(sym.getMonData);
  a.cmpImm(0, 0);
  a.beq('EggChkStepLoop');
  a.ldrSp(0, 0x10);
  a.movImm(1, 45);   // MON_DATA_IS_EGG (< 55 => works on Pokemon & BoxPokemon)
  a.movImm(2, 0);
  a.callRom(sym.getMonData);
  a.cmpImm(0, 0);
  a.beq('EggChkNo');
  a.movImm(0, 1);
  a.b('EggChkRet');
  a.label('EggChkNo');
  a.movImm(0, 0);
  a.label('EggChkRet');
  a.addSp(0x14);
  a.pop(0xf0, true);
  a.flushPool();

  // =========================================================================
  // 3. HELPERS: DrawStr, DivMod, AppendStr
  // =========================================================================

  // DrawStr(r0=winId, r1=(y<<8)|x, r2=colorPtr, r3=strPtr)
  a.label('DrawStr');
  a.push(0x90, true); // push {r4, r7, lr}
  a.subSp(0x0c);
  a.strSp(2, 0x00);       // arg4 = colorPtr
  a.movImm(4, 1);
  a.negReg(4, 4);         // -1 = TEXT_SKIP_DRAW
  a.strSp(4, 0x04);       // arg5 = speed (-1)
  a.strSp(3, 0x08);       // arg6 = strPtr
  a.lsrImm(3, 1, 8);      // r3 = y
  a.lslImm(2, 1, 24);
  a.lsrImm(2, 2, 24);     // r2 = x
  a.movImm(1, 0);         // r1 = fontId (0 = FONT_SMALL)
  a.callRom(sym.addTextPrinter3);
  a.addSp(0x0c);
  a.pop(0x90, true);

  // DivMod(r0=u32 dividend, r1=u32 divisor) -> r0=quotient, r1=remainder
  a.label('DivMod');
  a.push(0x30, true); // push {r4, r5, lr}
  a.movImm(2, 0); // q = 0
  a.movImm(3, 0); // rem = 0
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

  // AppendStr(r0=destPtr, r1=srcPtr) -> r0=pointer to terminating 0xFF in dest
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

  // CalcEggSteps(r1=eggCycles) -> r1=exact remaining hatch steps
  // Formula: ((cycles + 1) * 256) - ((gSaveBlock1Ptr->daycare.stepCounter + 1) & 0xFF)
  // Preserves r0, r4..r7, lr. Clobbers r2, r3.
  a.label('CalcEggSteps');
  a.addImm8(1, 1);
  a.lslImm(1, 1, 8);
  if (daycareStep.ready && daycareStep.saveBlock1Addr) {
    a.ldrLit(2, daycareStep.saveBlock1Addr);
    a.ldrImm(2, 2, 0); // *gSaveBlock1Ptr
    a.cmpImm(2, 0);
    a.beq('CalcEggStepsDone');
    a.ldrLit(3, daycareStep.stepCounterOffset); // 0x309A
    a.ldrbReg(2, 2, 3);
    a.addImm8(2, 1);
    a.lslImm(2, 2, 24);
    a.lsrImm(2, 2, 24);
    a.subReg(1, 1, 2);
    a.label('CalcEggStepsDone');
  }
  a.bx(14);
  a.flushPool(false);

  // SetBarsVisibility(r0 = hideBool: 1=hide, 0=show)
  // Hides/restores the 11 HP bar & 9 EXP bar OAM sprites via sprite->invisible (+0x3E bit 2)
  // only when on Page 1 (PSS_PAGE_SKILLS).
  a.label('SetBarsVisibility');
  a.push(0x70, true); // push {r4-r6, lr}
  a.movReg(4, 0);     // r4 = hideBool

  a.ldrLit(0, sym.sMonSummaryScreenPtr);
  a.ldrImm(0, 0, 0);
  a.ldrLit(1, 0x00003214);
  a.addReg(0, 0, 1);
  a.ldrbImm(0, 0, 0);
  a.cmpImm(0, 1);     // PSS_PAGE_SKILLS?
  a.bne('BarsDone');

  a.movImm(5, 0x3e);  // offsetof(struct Sprite, flags byte)
  a.movImm(6, 0x04);  // bit 2 = sprite->invisible

  // HP bar sprites (11 sprites: *sHpBarSpritesPtr -> sprites[0..10])
  a.ldrLit(0, sym.sHpBarSpritesPtr);
  a.ldrImm(0, 0, 0);
  a.cmpImm(0, 0);
  a.beq('BarsExp');
  a.movImm(1, 0);
  a.label('BarsHpLoop');
  a.ldrReg(2, 0, 1);
  a.cmpImm(2, 0);
  a.beq('BarsHpNext');
  a.ldrbReg(3, 2, 5);
  a.cmpImm(4, 0);
  a.beq('BarsHpShow');
  a.orrReg(3, 6);
  a.b('BarsHpStore');
  a.label('BarsHpShow');
  a.bicReg(3, 6);
  a.label('BarsHpStore');
  a.strbReg(3, 2, 5);
  a.label('BarsHpNext');
  a.addImm8(1, 4);
  a.cmpImm(1, 44); // 11 * 4
  a.bne('BarsHpLoop');

  // EXP bar sprites (9 sprites: *sExpBarSpritesPtr -> sprites[0..8])
  a.label('BarsExp');
  a.ldrLit(0, sym.sExpBarSpritesPtr);
  a.ldrImm(0, 0, 0);
  a.cmpImm(0, 0);
  a.beq('BarsDone');
  a.movImm(1, 0);
  a.label('BarsExpLoop');
  a.ldrReg(2, 0, 1);
  a.cmpImm(2, 0);
  a.beq('BarsExpNext');
  a.ldrbReg(3, 2, 5);
  a.cmpImm(4, 0);
  a.beq('BarsExpShow');
  a.orrReg(3, 6);
  a.b('BarsExpStore');
  a.label('BarsExpShow');
  a.bicReg(3, 6);
  a.label('BarsExpStore');
  a.strbReg(3, 2, 5);
  a.label('BarsExpNext');
  a.addImm8(1, 4);
  a.cmpImm(1, 36); // 9 * 4
  a.bne('BarsExpLoop');

  a.label('BarsDone');
  a.pop(0x70, true);

  // FillRect(r0=winId, r1=color, r2=(y<<8)|x, r3=(h<<8)|w)
  a.label('FillRect');
  a.push(0xf0, true); // push {r4-r7, lr}
  a.subSp(0x08);
  a.lslImm(4, 3, 24);
  a.lsrImm(4, 4, 24); // w
  a.strSp(4, 0x00);
  a.lsrImm(4, 3, 8);  // h
  a.strSp(4, 0x04);
  a.lsrImm(3, 2, 8);  // y
  a.lslImm(2, 2, 24);
  a.lsrImm(2, 2, 24); // x
  a.callRom(sym.fillWindowPixelRect);
  a.addSp(0x08);
  a.pop(0xf0, true);

  // DrawRoundedBox(r0=winId, r1=color, r2=(y<<8)|x, r3=(h<<8)|w)
  // 1px-chamfered rounded rectangle (used for cream value boxes & bottom cards)
  a.label('DrawRoundedBox');
  a.push(0xf0, true); // push {r4-r7, lr}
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

  // DrawPillBadge(r0=winId, r1=color, r2=(y<<8)|x, r3=(h<<8)|w)
  // 2px-rounded capsule pill badge (exact LeafGreen PS/ATAQUE/EXPERIENCIA shape)
  a.label('DrawPillBadge');
  a.push(0xf0, true); // push {r4-r7, lr}
  a.movReg(4, 0);
  a.movReg(5, 1);
  a.movReg(6, 2);
  a.movReg(7, 3);
  // (x+2, y, w-4, h)
  a.movReg(2, 6);
  a.addImm8(2, 2);
  a.movReg(3, 7);
  a.subImm8(3, 4);
  a.bl('FillRect');
  // (x+1, y+1, w-2, h-2)
  a.movReg(0, 4);
  a.movReg(1, 5);
  a.movImm(2, 1);
  a.lslImm(2, 2, 8);
  a.addImm8(2, 1);
  a.addReg(2, 6, 2);
  a.movImm(3, 2);
  a.lslImm(3, 3, 8);
  a.addImm8(3, 2);
  a.subReg(3, 7, 3);
  a.bl('FillRect');
  // (x, y+2, w, h-4)
  a.movReg(0, 4);
  a.movReg(1, 5);
  a.movImm(2, 2);
  a.lslImm(2, 2, 8);
  a.addReg(2, 6, 2);
  a.movImm(3, 4);
  a.lslImm(3, 3, 8);
  a.subReg(3, 7, 3);
  a.bl('FillRect');
  a.pop(0xf0, true);

  // FillYellowStripes(r0=winId, r1=widthPx, r2=heightPx)
  // Fills window with alternating LeafGreen horizontal stripes: even rows=1 (#FFEB7B), odd rows=2 (#FFD35A)
  a.label('FillYellowStripes');
  a.push(0xf0, true); // push {r4-r7, lr}
  a.movReg(4, 0);     // winId
  a.movReg(5, 1);     // widthPx
  a.movReg(6, 2);     // heightPx
  a.movImm(1, 0x11);  // color 1 = light yellow
  a.callRom(sym.fillWindowPixelBuffer);
  a.movImm(7, 1);     // y = 1 (odd rows)
  a.label('StripeLoop');
  a.cmpReg(7, 6);
  a.bcs('StripeDone');
  a.movReg(0, 4);
  a.movImm(1, 2);     // color 2 = golden yellow
  a.lslImm(2, 7, 8);  // (y << 8) | 0
  a.movImm(3, 1);
  a.lslImm(3, 3, 8);
  a.orrReg(3, 5);     // (1 << 8) | widthPx
  a.bl('FillRect');
  a.addImm8(7, 2);
  a.b('StripeLoop');
  a.label('StripeDone');
  a.pop(0xf0, true);

  a.flushPool();

  // =========================================================================
  // 4. MAIN OVERLAY RENDERER: OpenEvIvOverlay(u8 taskId, u8 silent)
  // =========================================================================
  a.label('OpenEvIvOverlay');
  a.push(0xf0, true); // push {r4-r7, lr}
  a.subSp(0x60);
  a.strSp(0, SP_TASKID);

  // PlaySE(SE_SELECT = 5) only when silent == 0
  a.cmpImm(1, 0);
  a.bne('OpenSkipSe');
  a.movImm(0, 5);
  a.callRom(sym.playSE);
  a.label('OpenSkipSe');

  // Compute monPtr = *sMonSummaryScreenPtr + 0x3290
  a.ldrLit(0, sym.sMonSummaryScreenPtr);
  a.ldrImm(0, 0, 0);
  a.ldrLit(1, 0x00003290);
  a.addReg(0, 0, 1);
  a.strSp(0, SP_MONPTR);

  // Hide HP & EXP bar OAM sprites while EV-IV overlay is visible (only on Skills page)
  a.movImm(0, 1);
  a.bl('SetBarsVisibility');

  // Load LeafGreen Skills yellow-card palette into unused BG Palette 14 (0xE0)
  a.ldrLabel(0, 'EvIvPalette');
  a.movImm(1, 0xe0);
  a.movImm(2, 0x20);
  a.callRom(sym.loadPalette);

  // Clear BG0 tilemap cleanly: FillBgTilemapBufferRect_Palette0(0, 0, 0, 0, 30, 20)
  a.movImm(0, 30);
  a.strSp(0, SP_ARG0);
  a.movImm(0, 20);
  a.strSp(0, SP_ARG1);
  a.movImm(0, 0);
  a.movImm(1, 0);
  a.movImm(2, 0);
  a.movImm(3, 0);
  a.callRom(sym.fillBgTilemapBufferRect0);

  // Create Window A (right EV-IV card: x=15, y=2, w=15, h=11, pal=14, base=0x001 -> 120x88 px)
  a.ldrLabel(0, 'WinTemplateA');
  a.callRom(sym.addWindow);
  a.strSp(0, SP_WINA);
  a.movImm(1, 120);
  a.movImm(2, 88);
  a.bl('FillYellowStripes');

  // Native LeafGreen frame borders on Window A (seamless with portrait border & top bar)
  // Top 2px dark slate border (y=0..1, x=0..119)
  a.ldrSp(0, SP_WINA);
  a.movImm(1, 6);
  a.movImm(2, 0);
  a.ldrLit(3, (2 << 8) | 120);
  a.bl('FillRect');
  // Top 2px cream bevel (y=2..3, x=1..119)
  a.ldrSp(0, SP_WINA);
  a.movImm(1, 13);
  a.ldrLit(2, (2 << 8) | 1);
  a.ldrLit(3, (2 << 8) | 119);
  a.bl('FillRect');
  // Left 1px dark slate border continuing portrait right edge (x=0, y=0..83)
  a.ldrSp(0, SP_WINA);
  a.movImm(1, 6);
  a.movImm(2, 0);
  a.ldrLit(3, (84 << 8) | 1);
  a.bl('FillRect');
  // Left 2px cream bevel (x=1..2, y=2..83)
  a.ldrSp(0, SP_WINA);
  a.movImm(1, 13);
  a.ldrLit(2, (2 << 8) | 1);
  a.ldrLit(3, (82 << 8) | 2);
  a.bl('FillRect');
  // Corner join matching portrait bottom cream bevel (x=0..2, y=84..85 -> meets vertical bevel seamlessly!)
  a.ldrSp(0, SP_WINA);
  a.movImm(1, 13);
  a.ldrLit(2, (84 << 8) | 0);
  a.ldrLit(3, (2 << 8) | 3);
  a.bl('FillRect');

  // Create Window C (portrait bottom FEL%/PASOS + seam mask: x=0, y=10, w=15, h=3, pal=14, base=0x178 -> 120x24 px)
  // Rows y=0..19 (screen y=80..99) stay transparent so the portrait, Poké Ball & purple border show untouched,
  // while printing FEL:XX% (or PASOS:XXXX for Eggs) cleanly beside the Poké Ball!
  // Rows y=20..23 (screen y=100..103) paint the opaque Palette 14 seam mask below the portrait border.
  a.ldrLabel(0, 'WinTemplateC');
  a.callRom(sym.addWindow);
  a.strSp(0, SP_WINC);
  a.movImm(1, 0x00); // transparent fill for y=0..19
  a.callRom(sym.fillWindowPixelBuffer);
  // Left 2px dark slate border (x=0..1, y=20..23)
  a.ldrSp(0, SP_WINC);
  a.movImm(1, 6);
  a.ldrLit(2, (20 << 8) | 0);
  a.ldrLit(3, (4 << 8) | 2);
  a.bl('FillRect');
  // Top 2px cream bevel right below portrait slate border (x=2..119, y=20..21)
  a.ldrSp(0, SP_WINC);
  a.movImm(1, 13);
  a.ldrLit(2, (20 << 8) | 2);
  a.ldrLit(3, (2 << 8) | 118);
  a.bl('FillRect');
  // Left 2px cream bevel (x=2..3, y=22..23)
  a.ldrSp(0, SP_WINC);
  a.movImm(1, 13);
  a.ldrLit(2, (22 << 8) | 2);
  a.ldrLit(3, (2 << 8) | 2);
  a.bl('FillRect');
  // Even stripe row y=22 (screen y=102 -> light yellow color 1, x=4..119)
  a.ldrSp(0, SP_WINC);
  a.movImm(1, 1);
  a.ldrLit(2, (22 << 8) | 4);
  a.ldrLit(3, (1 << 8) | 116);
  a.bl('FillRect');
  // Odd stripe row y=23 (screen y=103 -> golden yellow color 2, x=4..119, seamless into Window B y=104 color 1!)
  a.ldrSp(0, SP_WINC);
  a.movImm(1, 2);
  a.ldrLit(2, (23 << 8) | 4);
  a.ldrLit(3, (1 << 8) | 116);
  a.bl('FillRect');

  // Create Window B (full-width bottom card: x=0, y=13, w=30, h=7, pal=14, base=0x0A6 -> 240x56 px)
  a.ldrLabel(0, 'WinTemplateB');
  a.callRom(sym.addWindow);
  a.strSp(0, SP_WINB);
  a.movImm(1, 240);
  a.movImm(2, 56);
  a.bl('FillYellowStripes');

  // Native LeafGreen frame borders on Window B (seamless left, bottom shadow bevel & bottom slate edge)
  // Left 2px dark slate border (x=0..1, y=0..55)
  a.ldrSp(0, SP_WINB);
  a.movImm(1, 6);
  a.movImm(2, 0);
  a.ldrLit(3, (56 << 8) | 2);
  a.bl('FillRect');
  // Left 2px cream bevel (x=2..3, y=0..51)
  a.ldrSp(0, SP_WINB);
  a.movImm(1, 13);
  a.movImm(2, 2);
  a.ldrLit(3, (52 << 8) | 2);
  a.bl('FillRect');
  // Bottom-left golden corner (x=2..3, y=52..53)
  a.ldrSp(0, SP_WINB);
  a.movImm(1, 2);
  a.ldrLit(2, (52 << 8) | 2);
  a.ldrLit(3, (2 << 8) | 2);
  a.bl('FillRect');
  // Bottom 2px warm amber bevel (x=4..239, y=52..53)
  a.ldrSp(0, SP_WINB);
  a.movImm(1, 15);
  a.ldrLit(2, (52 << 8) | 4);
  a.ldrLit(3, (2 << 8) | 236);
  a.bl('FillRect');
  // Bottom 2px dark slate border (x=0..239, y=54..55)
  a.ldrSp(0, SP_WINB);
  a.movImm(1, 6);
  a.ldrLit(2, (54 << 8) | 0);
  a.ldrLit(3, (2 << 8) | 240);
  a.bl('FillRect');

  a.flushPool(true);

  // Query isEgg = GetMonData(monPtr, MON_DATA_IS_EGG = 45, 0)
  a.ldrSp(0, SP_MONPTR);
  a.movImm(1, 45);
  a.movImm(2, 0);
  a.callRom(sym.getMonData);
  a.strSp(0, SP_ISEGG);

  // Query Egg Cycles = GetMonData(monPtr, MON_DATA_FRIENDSHIP = 32, 0)
  a.ldrSp(0, SP_MONPTR);
  a.movImm(1, 32);
  a.movImm(2, 0);
  a.callRom(sym.getMonData);
  a.strSp(0, SP_CYCLES);

  // Query personality = GetMonData(monPtr, MON_DATA_PERSONALITY = 0, 0) -> nature = pid % 25
  a.ldrSp(0, SP_MONPTR);
  a.movImm(1, 0);
  a.movImm(2, 0);
  a.callRom(sym.getMonData);
  a.movImm(1, 25);
  a.bl('DivMod');
  a.strSp(1, SP_NATURE); // remainder (0..24)

  // Query species = GetMonData(monPtr, MON_DATA_SPECIES = 11, 0) for gBaseStats lookup
  a.ldrSp(0, SP_MONPTR);
  a.movImm(1, 11);
  a.movImm(2, 0);
  a.callRom(sym.getMonData);
  a.strSp(0, SP_SPECIES);

  // Zero column totals & HP bit accumulator
  a.movImm(0, 0);
  a.strSp(0, SP_BSTOT);
  a.strSp(0, SP_EVTOT);
  a.strSp(0, SP_IVTOT);
  a.strSp(0, SP_HPBITS);

  // Print portrait bottom FEL:XX% (normal Mon) or PASOS:XXXX (Egg) inside WinC beside Poké Ball
  a.ldrSp(0, SP_ISEGG);
  a.cmpImm(0, 0);
  a.bne('PortraitEggSteps');

  // Normal Mon: "FEL:<pct>%" / "HAP:<pct>%" where pct = (friendship * 100) / 255
  a.addRegSp(0, SP_STRBUF);
  a.ldrLabel(1, 'StrFelPrefix');
  a.bl('AppendStr');
  a.movReg(4, 0); // save dest ptr
  a.ldrSp(0, SP_CYCLES);
  a.movImm(1, 100);
  a.mulReg(0, 1);
  a.movImm(1, 255);
  a.bl('DivMod');
  a.movReg(1, 0); // r1 = pct (0..100)
  a.movReg(0, 4); // r0 = dest ptr
  a.movImm(2, 0); // LEFT_ALIGN
  a.movImm(3, 3);
  a.callRom(sym.convertIntToDecimalString);
  a.ldrLabel(1, 'StrPercent');
  a.bl('AppendStr');

  a.ldrSp(0, SP_WINC);
  a.ldrLit(1, (3 << 8) | 55);
  a.ldrLabel(2, 'ColDark');
  a.addRegSp(3, SP_STRBUF);
  a.bl('DrawStr');
  a.b('PortraitInfoDone');

  a.label('PortraitEggSteps');
  // Egg: "PASOS:<exactSteps>" / "STEPS:<exactSteps>"
  a.addRegSp(0, SP_STRBUF);
  a.ldrLabel(1, 'StrStepsPrefix');
  a.bl('AppendStr');
  a.ldrSp(1, SP_CYCLES);
  a.bl('CalcEggSteps');
  a.movImm(2, 0); // LEFT_ALIGN
  a.movImm(3, 5);
  a.callRom(sym.convertIntToDecimalString);

  a.ldrSp(0, SP_WINC);
  a.ldrLit(1, (3 << 8) | 42);
  a.ldrLabel(2, 'ColDark');
  a.addRegSp(3, SP_STRBUF);
  a.bl('DrawStr');

  a.label('PortraitInfoDone');

  // Draw Window A Header: slate pill badge at y=5..14 (textY=2), BS / EV / IV dark on yellow stripes
  a.ldrSp(0, SP_ISEGG);
  a.cmpImm(0, 0);
  a.bne('HeaderEgg');

  // Normal header: [ESTAD./STAT] badge + BS + EV + IV
  a.ldrSp(0, SP_WINA);
  a.movImm(1, 4); // slate pill (x=4..37, w=34)
  a.ldrLit(2, (5 << 8) | 4);
  a.ldrLit(3, (10 << 8) | 34);
  a.bl('DrawPillBadge');

  a.ldrSp(0, SP_WINA);
  a.ldrLit(1, (2 << 8) | (isES ? 6 : 11));
  a.ldrLabel(2, 'ColBadgeWhite');
  a.ldrLabel(3, 'StrHdrStat');
  a.bl('DrawStr');

  a.ldrSp(0, SP_WINA);
  a.ldrLit(1, (2 << 8) | 51);
  a.ldrLabel(2, 'ColDarkYellow');
  a.ldrLabel(3, 'StrHdrBs');
  a.bl('DrawStr');

  a.ldrSp(0, SP_WINA);
  a.ldrLit(1, (2 << 8) | 76);
  a.ldrLabel(2, 'ColDarkYellow');
  a.ldrLabel(3, 'StrHdrEv');
  a.bl('DrawStr');

  a.ldrSp(0, SP_WINA);
  a.ldrLit(1, (2 << 8) | 101);
  a.ldrLabel(2, 'ColDarkYellow');
  a.ldrLabel(3, 'StrHdrIv');
  a.bl('DrawStr');
  a.b('HeaderDone');

  a.label('HeaderEgg');
  // Egg header: [HUEVO/EGG] badge + BS + CICL./CYC. + IV
  a.ldrSp(0, SP_WINA);
  a.movImm(1, 4);
  a.ldrLit(2, (5 << 8) | 4);
  a.ldrLit(3, (10 << 8) | 34);
  a.bl('DrawPillBadge');

  a.ldrSp(0, SP_WINA);
  a.ldrLit(1, (2 << 8) | (isES ? 8 : 13));
  a.ldrLabel(2, 'ColBadgeWhite');
  a.ldrLabel(3, 'StrEggTitle');
  a.bl('DrawStr');

  a.ldrSp(0, SP_WINA);
  a.ldrLit(1, (2 << 8) | 51);
  a.ldrLabel(2, 'ColDarkYellow');
  a.ldrLabel(3, 'StrHdrBs');
  a.bl('DrawStr');

  a.ldrSp(0, SP_WINA);
  a.ldrLit(1, (2 << 8) | 71);
  a.ldrLabel(2, 'ColDarkYellow');
  a.ldrLabel(3, 'StrEggCyclesHdr');
  a.bl('DrawStr');

  a.ldrSp(0, SP_WINA);
  a.ldrLit(1, (2 << 8) | 101);
  a.ldrLabel(2, 'ColDarkYellow');
  a.ldrLabel(3, 'StrHdrIv');
  a.bl('DrawStr');

  a.label('HeaderDone');
  a.flushPool(true);

  // =========================================================================
  // 5. STAT LOOP (r4 = 0..5: HP, ATK, DEF, SPA, SPD, SPE)
  // Each row: slate pill (x=4..37, w=34), RED '+' / BLUE '-' (x=38/39),
  //           BS cream box (x=45..67, w=23, real species base stat),
  //           EV cream box (x=70..92, w=23),
  //           IV cream box (x=95..116, w=22, nature-colored)
  // =========================================================================
  a.movImm(4, 0);
  a.label('StatLoop');

  // r6 = textY = 13 + r4 * 12 (boxY = r6 + 3 = 16..76, height=10 -> 16..85 inside 88px!)
  a.movImm(6, 12);
  a.mulReg(6, 4);
  a.addImm8(6, 13);

  // 1. Draw rounded native slate stat pill badge at (x=4, y=r6+3, w=34, h=10)
  a.movReg(2, 6);
  a.addImm8(2, 3);
  a.lslImm(2, 2, 8);
  a.addImm8(2, 4);
  a.ldrLit(3, (10 << 8) | 34);
  a.ldrSp(0, SP_WINA);
  a.movImm(1, 4); // native slate gray pill (#7B8294)
  a.bl('DrawPillBadge');

  // 2. Print centered Stat Name in crisp white on slate pill
  a.ldrLabel(1, 'StatLabelPtrs');
  a.lslImm(0, 4, 2);
  a.ldrReg(3, 1, 0); // r3 = stat label strPtr
  a.ldrLabel(0, 'StatLabelX');
  a.ldrbReg(0, 0, 4); // r0 = centered x inside pill
  a.lslImm(1, 6, 8);
  a.orrReg(1, 0);     // r1 = (textY << 8) | labelX
  a.ldrLabel(2, 'ColBadgeWhite');
  a.ldrSp(0, SP_WINA);
  a.bl('DrawStr');

  // 2B. Hoenn-style Nature indicator: crisp RED '+' (+10%) or BLUE '-' (-10%) right next to stat pill
  if (options.censorEggIv) {
    a.ldrSp(0, SP_ISEGG);
    a.cmpImm(0, 0);
    a.bne('StatNatSignDone');
  }
  a.cmpImm(4, 0); // HP has no nature mod
  a.beq('StatNatSignDone');
  a.ldrLabel(1, 'NatureStatIdxTable');
  a.ldrbReg(0, 1, 4);
  a.ldrSp(2, SP_NATURE);
  a.lslImm(3, 2, 2);
  a.addReg(2, 3, 2); // nature * 5
  a.addReg(2, 2, 0);
  a.ldrLit(1, sym.gNatureStatTable);
  a.ldrsbReg(0, 1, 2);
  a.cmpImm(0, 0);
  a.beq('StatNatSignDone');
  a.blt('StatNatSignMinus');
  // Boosted (+10%): draw RED '+' at (x=38, y=r6)
  a.ldrSp(0, SP_WINA);
  a.lslImm(1, 6, 8);
  a.addImm8(1, 38);
  a.ldrLabel(2, 'ColRed');
  a.ldrLabel(3, 'StrPlus');
  a.bl('DrawStr');
  a.b('StatNatSignDone');
  a.label('StatNatSignMinus');
  // Lowered (-10%): draw BLUE '-' at (x=39, y=r6)
  a.ldrSp(0, SP_WINA);
  a.lslImm(1, 6, 8);
  a.addImm8(1, 39);
  a.ldrLabel(2, 'ColBlue');
  a.ldrLabel(3, 'StrMinus');
  a.bl('DrawStr');
  a.label('StatNatSignDone');

  // 3. Column 1 — BS (Base Stat from gBaseStats[species], stride 28): cream box (x=45..67, w=23)
  a.movReg(2, 6);
  a.addImm8(2, 3);
  a.lslImm(2, 2, 8);
  a.addImm8(2, 45);
  a.ldrLit(3, (10 << 8) | 23);
  a.ldrSp(0, SP_WINA);
  a.movImm(1, 3);
  a.bl('DrawRoundedBox');

  if (options.censorEggIv) {
    a.ldrSp(0, SP_ISEGG);
    a.cmpImm(0, 0);
    a.beq('PrintRealBs');

    a.ldrSp(0, SP_WINA);
    a.lslImm(1, 6, 8);
    a.addImm8(1, 54);
    a.ldrLabel(2, 'ColDark');
    a.ldrLabel(3, 'StrQuestion');
    a.bl('DrawStr');
    a.b('BsPrintDone');
  }

  a.label('PrintRealBs');
  a.ldrSp(0, SP_SPECIES);
  a.movImm(1, 28);
  a.mulReg(0, 1);
  a.ldrLit(1, sym.gBaseStats);
  a.addReg(0, 0, 1);
  a.ldrLabel(2, 'BaseStatOffTable');
  a.ldrbReg(2, 2, 4);
  a.ldrbReg(1, 0, 2); // r1 = gBaseStats[species].baseStat
  a.ldrSp(2, SP_BSTOT);
  a.addReg(2, 2, 1);
  a.strSp(2, SP_BSTOT);
  a.addRegSp(0, SP_STRBUF);
  a.movImm(2, 1); // STR_CONV_MODE_RIGHT_ALIGN
  a.movImm(3, 3); // 3 digits
  a.callRom(sym.convertIntToDecimalString);

  a.ldrSp(0, SP_WINA);
  a.lslImm(1, 6, 8);
  a.addImm8(1, 49);
  a.ldrLabel(2, 'ColDark');
  a.addRegSp(3, SP_STRBUF);
  a.bl('DrawStr');

  a.label('BsPrintDone');

  // 4. Column 2 — EV = GetMonData(monPtr, EvFieldIds[r4], 0): cream box (x=70..92, w=23)
  a.ldrSp(0, SP_ISEGG);
  a.cmpImm(0, 0);
  a.bne('SkipEvPrint');

  a.ldrLabel(0, 'EvFieldIds');
  a.ldrbReg(1, 0, 4);
  a.ldrSp(0, SP_MONPTR);
  a.movImm(2, 0);
  a.callRom(sym.getMonData);
  a.movReg(5, 0); // r5 = EV value

  a.ldrSp(1, SP_EVTOT);
  a.addReg(1, 1, 5);
  a.strSp(1, SP_EVTOT);

  a.movReg(2, 6);
  a.addImm8(2, 3);
  a.lslImm(2, 2, 8);
  a.addImm8(2, 70);
  a.ldrLit(3, (10 << 8) | 23);
  a.ldrSp(0, SP_WINA);
  a.movImm(1, 3); // cream box
  a.bl('DrawRoundedBox');

  a.addRegSp(0, SP_STRBUF);
  a.movReg(1, 5); // EV value
  a.movImm(2, 1); // STR_CONV_MODE_RIGHT_ALIGN
  a.movImm(3, 3); // 3 digits
  a.callRom(sym.convertIntToDecimalString);

  a.ldrSp(0, SP_WINA);
  a.lslImm(1, 6, 8);
  a.addImm8(1, 74);
  a.ldrLabel(2, 'ColDark');
  a.addRegSp(3, SP_STRBUF);
  a.bl('DrawStr');

  a.label('SkipEvPrint');

  // 5. Column 3 — IV = GetMonData(monPtr, IvFieldIds[r4], 0) & accumulate total + HP bits
  a.ldrLabel(0, 'IvFieldIds');
  a.ldrbReg(1, 0, 4);
  a.ldrSp(0, SP_MONPTR);
  a.movImm(2, 0);
  a.callRom(sym.getMonData);
  a.movReg(5, 0); // r5 = IV value (0..31)

  a.ldrSp(1, SP_IVTOT);
  a.addReg(1, 1, 5);
  a.strSp(1, SP_IVTOT);

  // Accumulate Hidden Power LSB bits using HpBitShiftTable[r4]
  a.ldrLabel(0, 'HpBitShiftTable');
  a.ldrbReg(2, 0, 4);
  a.ldrSp(3, SP_HPBITS);
  a.movImm(0, 1);
  a.andReg(0, 5);
  a.movReg(1, 2);
  a.emit16(0x4088); // lsl r0, r1
  a.orrReg(3, 0);
  a.movImm(0, 2);
  a.andReg(0, 5);
  a.lsrImm(0, 0, 1);
  a.addImm8(1, 8);
  a.emit16(0x4088); // lsl r0, r1
  a.orrReg(3, 0);
  a.strSp(3, SP_HPBITS);

  // Draw IV cream box (x=95..116, y=r6+3, w=22, h=10)
  a.movReg(2, 6);
  a.addImm8(2, 3);
  a.lslImm(2, 2, 8);
  a.addImm8(2, 95);
  a.ldrLit(3, (10 << 8) | 22);
  a.ldrSp(0, SP_WINA);
  a.movImm(1, 3);
  a.bl('DrawRoundedBox');

  // Print IV — or '?' if Egg and censorEggIv is enabled
  if (options.censorEggIv) {
    a.ldrSp(0, SP_ISEGG);
    a.cmpImm(0, 0);
    a.beq('PrintRealIv');

    a.ldrSp(0, SP_WINA);
    a.lslImm(1, 6, 8);
    a.addImm8(1, 104);
    a.ldrLabel(2, 'ColDark');
    a.ldrLabel(3, 'StrQuestion');
    a.bl('DrawStr');
    a.b('IvPrintDone');
  }

  a.label('PrintRealIv');
  a.addRegSp(0, SP_STRBUF);
  a.movReg(1, 5); // IV value
  a.movImm(2, 1); // RIGHT_ALIGN
  a.movImm(3, 2); // 2 digits
  a.callRom(sym.convertIntToDecimalString);

  // Determine IV number color from Nature: Blue (-10%), Red (+10%), Dark Charcoal (neutral)
  a.ldrLabel(3, 'ColDark');
  a.cmpImm(4, 0);
  a.beq('IvColorOk');
  a.ldrLabel(1, 'NatureStatIdxTable');
  a.ldrbReg(0, 1, 4);
  a.ldrSp(2, SP_NATURE);
  a.lslImm(3, 2, 2);
  a.addReg(2, 3, 2); // nature * 5
  a.addReg(2, 2, 0);
  a.ldrLit(1, sym.gNatureStatTable);
  a.ldrsbReg(0, 1, 2);
  a.ldrLabel(3, 'ColDark');
  a.cmpImm(0, 0);
  a.beq('IvColorOk');
  a.blt('IvColorBlue');
  a.ldrLabel(3, 'ColRed');
  a.b('IvColorOk');
  a.label('IvColorBlue');
  a.ldrLabel(3, 'ColBlue');

  a.label('IvColorOk');
  a.movReg(2, 3);
  a.ldrSp(0, SP_WINA);
  a.lslImm(1, 6, 8);
  a.addImm8(1, 101);
  a.addRegSp(3, SP_STRBUF);
  a.bl('DrawStr');

  a.label('IvPrintDone');
  a.addImm8(4, 1);
  a.cmpImm(4, 6);
  a.beq('StatLoopDone');
  a.b('StatLoop');

  a.label('StatLoopDone');
  a.flushPool(true);

  // =========================================================================
  // 6. EGG CYCLES BOX IN WINDOW A MIDDLE COLUMN (Row 0: x=70..92, y=16..25)
  // =========================================================================
  a.ldrSp(0, SP_ISEGG);
  a.cmpImm(0, 0);
  a.beq('DrawWindowB');

  a.ldrSp(0, SP_WINA);
  a.movImm(1, 3);
  a.ldrLit(2, (16 << 8) | 70);
  a.ldrLit(3, (10 << 8) | 23);
  a.bl('DrawRoundedBox');

  a.addRegSp(0, SP_STRBUF);
  a.ldrSp(1, SP_CYCLES);
  a.movImm(2, 1); // RIGHT_ALIGN
  a.movImm(3, 3);
  a.callRom(sym.convertIntToDecimalString);

  a.ldrSp(0, SP_WINA);
  a.ldrLit(1, (13 << 8) | 74);
  a.ldrLabel(2, 'ColBlue');
  a.addRegSp(3, SP_STRBUF);
  a.bl('DrawStr');

  a.flushPool(true);

  // =========================================================================
  // 7. WINDOW B: FULL-WIDTH YELLOW-STRIPED BOTTOM PANEL (240x56 px)
  // Left  (x=6..115,   y=4..49): [DATOS] card with [NAT]:<Nature> & [PO]:<Type> <Pow>
  // Right (x=124..236, y=2..11): [TOTAL] row aligned directly under BS | EV | IV
  // Right (x=120..236, y=14..35): [VERSIÓN] pill + bare yellow-stripe "ESTADO: BETA VER.: 2.3"
  // Right (x=175..236, y=37..49): (B) SALIR / EXIT cream pill
  // =========================================================================
  a.label('DrawWindowB');

  // --- A. LEFT: [DATOS] pill (y=4..13) + Spacious Cream card (y=14..49) ---
  a.ldrSp(0, SP_WINB);
  a.movImm(1, 4);
  a.ldrLit(2, (4 << 8) | 6);
  a.ldrLit(3, (10 << 8) | 34);
  a.bl('DrawPillBadge');

  a.ldrSp(0, SP_WINB);
  a.ldrLit(1, (1 << 8) | (isES ? 10 : 13));
  a.ldrLabel(2, 'ColBadgeWhite');
  a.ldrLabel(3, 'StrDatosBadge');
  a.bl('DrawStr');

  // Cream card for NAT + PO (x=6..115, y=14..49, h=36)
  a.ldrSp(0, SP_WINB);
  a.movImm(1, 3);
  a.ldrLit(2, (14 << 8) | 6);
  a.ldrLit(3, (36 << 8) | 110);
  a.bl('DrawRoundedBox');

  // Subtle 1px cream-shadow divider between NAT and PO (y=31, x=9..112)
  a.ldrSp(0, SP_WINB);
  a.movImm(1, 8);
  a.ldrLit(2, (31 << 8) | 9);
  a.ldrLit(3, (1 << 8) | 104);
  a.bl('FillRect');

  // Row 1 inside DATOS: [NAT] pill (y=18..27) + ": <Nature>"
  a.ldrSp(0, SP_WINB);
  a.movImm(1, 4);
  a.ldrLit(2, (18 << 8) | 9);
  a.ldrLit(3, (10 << 8) | 24);
  a.bl('DrawPillBadge');

  a.ldrSp(0, SP_WINB);
  a.ldrLit(1, (15 << 8) | 14);
  a.ldrLabel(2, 'ColBadgeWhite');
  a.ldrLabel(3, 'StrNatBadge');
  a.bl('DrawStr');

  a.addRegSp(0, SP_STRBUF);
  a.ldrLabel(1, 'StrColon');
  a.bl('AppendStr');
  if (options.censorEggIv) {
    a.ldrSp(1, SP_ISEGG);
    a.cmpImm(1, 0);
    a.beq('WinBRealNat');
    a.ldrLabel(1, 'StrTripleQ');
    a.bl('AppendStr');
    a.b('WinBPrintNat');
  }
  a.label('WinBRealNat');
  a.ldrSp(2, SP_NATURE);
  a.lslImm(2, 2, 2); // nature * 4
  a.ldrLit(3, sym.gNatureNamePointers);
  a.ldrReg(1, 3, 2); // r1 = gNatureNamePointers[nature]
  a.bl('AppendStr');

  a.label('WinBPrintNat');
  a.ldrSp(0, SP_WINB);
  a.ldrLit(1, (15 << 8) | 34);
  a.ldrLabel(2, 'ColDark');
  a.addRegSp(3, SP_STRBUF);
  a.bl('DrawStr');

  // Row 2 inside DATOS: [PO/HP] pill (y=35..44) + ": <Type> <Pow>"
  a.ldrSp(0, SP_WINB);
  a.movImm(1, 4);
  a.ldrLit(2, (35 << 8) | 9);
  a.ldrLit(3, (10 << 8) | 24);
  a.bl('DrawPillBadge');

  a.ldrSp(0, SP_WINB);
  a.ldrLit(1, (32 << 8) | 16);
  a.ldrLabel(2, 'ColBadgeWhite');
  a.ldrLabel(3, 'StrHpBadge');
  a.bl('DrawStr');

  a.addRegSp(0, SP_STRBUF);
  a.ldrLabel(1, 'StrColon');
  a.bl('AppendStr');
  if (options.censorEggIv) {
    a.ldrSp(1, SP_ISEGG);
    a.cmpImm(1, 0);
    a.beq('WinBRealHp');
    a.ldrLabel(1, 'StrTripleQ');
    a.bl('AppendStr');
    a.b('WinBPrintHp');
  }
  a.label('WinBRealHp');
  a.movReg(4, 0);
  // hpTypeIdx = (typeBits * 15) / 63
  a.ldrSp(5, SP_HPBITS);
  a.lslImm(0, 5, 24);
  a.lsrImm(0, 0, 24); // typeBits (0..63)
  a.movImm(1, 15);
  a.mulReg(0, 1);
  a.movImm(1, 63);
  a.bl('DivMod');
  a.ldrLabel(1, 'HpTypeMap');
  a.ldrbReg(0, 1, 0);
  a.movImm(1, 7);
  a.mulReg(0, 1);
  a.ldrLit(1, sym.gTypeNames);
  a.addReg(1, 1, 0);
  a.movReg(0, 4);
  a.bl('AppendStr');
  // Append space
  a.movImm(1, 0x00);
  a.strbImm(1, 0, 0);
  a.addImm8(0, 1);
  a.movReg(4, 0);
  // hpPower = ((powBits * 40) / 63) + 30
  a.lsrImm(0, 5, 8);
  a.lslImm(0, 0, 24);
  a.lsrImm(0, 0, 24);
  a.movImm(1, 40);
  a.mulReg(0, 1);
  a.movImm(1, 63);
  a.bl('DivMod');
  a.addImm8(0, 30);
  a.movReg(1, 0);
  a.movReg(0, 4);
  a.movImm(2, 0);
  a.movImm(3, 2);
  a.callRom(sym.convertIntToDecimalString);

  a.label('WinBPrintHp');
  a.ldrSp(0, SP_WINB);
  a.ldrLit(1, (32 << 8) | 34);
  a.ldrLabel(2, 'ColDark');
  a.addRegSp(3, SP_STRBUF);
  a.bl('DrawStr');

  a.flushPool(true);

  // --- B. RIGHT TOP: [TOTAL] ROW ALIGNED COLUMN-BY-COLUMN UNDER BS | EV | IV [y=2..11] ---
  // Slate pill [TOTAL] aligned with WinA stat pills (x=124..157, w=34)
  a.ldrSp(0, SP_WINB);
  a.movImm(1, 4);
  a.ldrLit(2, (2 << 8) | 124);
  a.ldrLit(3, (10 << 8) | 34);
  a.bl('DrawPillBadge');

  a.ldrSp(0, SP_WINB);
  a.ldrLit(1, (0 << 8) | 129);
  a.ldrLabel(2, 'ColBadgeWhite');
  a.ldrLabel(3, 'StrHdrTotal');
  a.bl('DrawStr');

  // 3 separate cream boxes matching exact WinA BS (165..187), EV (190..212), IV (215..236) columns
  a.ldrSp(0, SP_WINB);
  a.movImm(1, 3);
  a.ldrLit(2, (2 << 8) | 165);
  a.ldrLit(3, (10 << 8) | 23);
  a.bl('DrawRoundedBox');

  a.ldrSp(0, SP_WINB);
  a.movImm(1, 3);
  a.ldrLit(2, (2 << 8) | 190);
  a.ldrLit(3, (10 << 8) | 23);
  a.bl('DrawRoundedBox');

  a.ldrSp(0, SP_WINB);
  a.movImm(1, 3);
  a.ldrLit(2, (2 << 8) | 215);
  a.ldrLit(3, (10 << 8) | 22);
  a.bl('DrawRoundedBox');

  // EV Total always real (0..510, 0 for Eggs) at x=194
  a.addRegSp(0, SP_STRBUF);
  a.ldrSp(1, SP_EVTOT);
  a.movImm(2, 1); // RIGHT_ALIGN
  a.movImm(3, 3);
  a.callRom(sym.convertIntToDecimalString);

  a.ldrSp(0, SP_WINB);
  a.ldrLit(1, (0 << 8) | 194);
  a.ldrLabel(2, 'ColDark');
  a.addRegSp(3, SP_STRBUF);
  a.bl('DrawStr');

  // BS Total (x=169) & IV Total (x=218) — or '?' if Egg and censorEggIv is enabled
  if (options.censorEggIv) {
    a.ldrSp(0, SP_ISEGG);
    a.cmpImm(0, 0);
    a.beq('WinBRealTotals');

    a.ldrSp(0, SP_WINB);
    a.ldrLit(1, (0 << 8) | 174);
    a.ldrLabel(2, 'ColDark');
    a.ldrLabel(3, 'StrQuestion');
    a.bl('DrawStr');

    a.ldrSp(0, SP_WINB);
    a.ldrLit(1, (0 << 8) | 224);
    a.ldrLabel(2, 'ColDark');
    a.ldrLabel(3, 'StrQuestion');
    a.bl('DrawStr');
    a.b('WinBDrawVersion');
  }

  a.label('WinBRealTotals');
  a.addRegSp(0, SP_STRBUF);
  a.ldrSp(1, SP_BSTOT);
  a.movImm(2, 1); // RIGHT_ALIGN
  a.movImm(3, 3);
  a.callRom(sym.convertIntToDecimalString);

  a.ldrSp(0, SP_WINB);
  a.ldrLit(1, (0 << 8) | 169);
  a.ldrLabel(2, 'ColDark');
  a.addRegSp(3, SP_STRBUF);
  a.bl('DrawStr');

  a.addRegSp(0, SP_STRBUF);
  a.ldrSp(1, SP_IVTOT);
  a.movImm(2, 1); // RIGHT_ALIGN
  a.movImm(3, 3);
  a.callRom(sym.convertIntToDecimalString);

  a.ldrSp(0, SP_WINB);
  a.ldrLit(1, (0 << 8) | 218);
  a.ldrLabel(2, 'ColDark');
  a.addRegSp(3, SP_STRBUF);
  a.bl('DrawStr');

  a.flushPool(true);

  // --- C. RIGHT MIDDLE: [VERSIÓN] pill (y=14..23) + bare text on yellow stripes (y=23) ---
  a.label('WinBDrawVersion');
  a.ldrSp(0, SP_WINB);
  a.movImm(1, 4);
  a.ldrLit(2, (14 << 8) | 120);
  a.ldrLit(3, (10 << 8) | 42);
  a.bl('DrawPillBadge');

  a.ldrSp(0, SP_WINB);
  a.ldrLit(1, (12 << 8) | 124);
  a.ldrLabel(2, 'ColBadgeWhite');
  a.ldrLabel(3, 'StrVersionBadge');
  a.bl('DrawStr');

  // Status text directly on yellow stripes (no cream box, uses ColDarkYellow shadow)
  a.ldrSp(0, SP_WINB);
  a.ldrLit(1, (23 << 8) | 123);
  a.ldrLabel(2, 'ColDarkYellow');
  a.ldrLabel(3, 'StrVersionStatus');
  a.bl('DrawStr');

  // --- D. RIGHT BOTTOM: Cream pill + Red circle (B) + SALIR / EXIT [x=175..236, y=37..49] ---
  a.ldrSp(0, SP_WINB);
  a.movImm(1, 3);
  a.ldrLit(2, (37 << 8) | 175);
  a.ldrLit(3, (13 << 8) | 62);
  a.bl('DrawRoundedBox');

  const bCircleX = isES ? 185 : 189;
  a.ldrSp(0, SP_WINB);
  a.movImm(1, 9); // Palette 14 color 9 = #E70808 crisp red
  a.ldrLit(2, (38 << 8) | (bCircleX + 3));
  a.ldrLit(3, (11 << 8) | 5);
  a.bl('FillRect');

  a.ldrSp(0, SP_WINB);
  a.movImm(1, 9);
  a.ldrLit(2, (39 << 8) | (bCircleX + 1));
  a.ldrLit(3, (9 << 8) | 9);
  a.bl('FillRect');

  a.ldrSp(0, SP_WINB);
  a.movImm(1, 9);
  a.ldrLit(2, (41 << 8) | bCircleX);
  a.ldrLit(3, (5 << 8) | 11);
  a.bl('FillRect');

  a.ldrSp(0, SP_WINB);
  a.ldrLit(1, (36 << 8) | (bCircleX + 3));
  a.ldrLabel(2, 'ColWhiteNoShadow');
  a.ldrLabel(3, 'StrLetterB');
  a.bl('DrawStr');

  a.ldrSp(0, SP_WINB);
  a.ldrLit(1, (36 << 8) | (bCircleX + 14));
  a.ldrLabel(2, 'ColDark');
  a.ldrLabel(3, 'StrBackHint');
  a.bl('DrawStr');

  // =========================================================================
  // 8. COMMIT ALL 3 WINDOWS TO BG0 TILEMAP + VRAM & INSTALL MODAL TASK
  // =========================================================================
  a.ldrSp(4, SP_WINA);
  a.movReg(0, 4);
  a.callRom(sym.putWindowTilemap);
  a.movReg(0, 4);
  a.movImm(1, 3); // COPYWIN_FULL
  a.callRom(sym.copyWindowToVram);

  a.ldrSp(5, SP_WINB);
  a.movReg(0, 5);
  a.callRom(sym.putWindowTilemap);
  a.movReg(0, 5);
  a.movImm(1, 3); // COPYWIN_FULL
  a.callRom(sym.copyWindowToVram);

  a.ldrSp(6, SP_WINC);
  a.movReg(0, 6);
  a.callRom(sym.putWindowTilemap);
  a.movReg(0, 6);
  a.movImm(1, 3); // COPYWIN_FULL
  a.callRom(sym.copyWindowToVram);

  a.movImm(0, 0);
  a.callRom(sym.scheduleBgCopyTilemapToVram);

  // Store winC, winA & winB in gTasks[taskId].data[13..15] and swap task func to EvIvModalTask!
  a.ldrSp(0, SP_TASKID);
  a.lslImm(1, 0, 2);
  a.addReg(1, 1, 0);
  a.lslImm(1, 1, 3); // taskId * 40
  a.ldrLit(2, sym.gTasks);
  a.addReg(2, 2, 1);
  a.strhImm(6, 2, 0x22); // data[13] = winC
  a.strhImm(4, 2, 0x24); // data[14] = winA
  a.strhImm(5, 2, 0x26); // data[15] = winB
  a.ldrLabel(0, 'EvIvModalTask', true);
  a.strImm(0, 2, 0x00);  // gTasks[taskId].func = EvIvModalTask | 1

  a.addSp(0x60);
  a.pop(0xf0, true);
  a.flushPool();

  // =========================================================================
  // 8B. PAGE 2 TOP-BAR VISUAL INDICATOR: PrintControlsTailHook
  // Runs at the tail of PrintControlsString (after "+PÁG." / "+PAGE" is printed
  // at its exact untouched right position in windowIds[1], BG1 Palette 7).
  // When curPageIndex == 1 (Page 2 Skills), prints native "{A_BUTTON}EV-IV"
  // directly on the blue top-right bar using the exact Page 1 [A]SALIR aesthetic
  // (Palette 7 white + dark shadow, bg=0 transparent, zero palette/VRAM edits).
  // Entry: r0 = windowIds[1], sp = PrintControlsString frame (12B local + {r4-r6,lr}).
  // =========================================================================
  a.align4();
  const controlsTailEntry = (a.pc | 1) >>> 0;
  a.label('PrintControlsTailHook');
  a.push(0xf0, false); // push {r4-r7} (preserves caller's r7!)
  a.movReg(4, 0);      // r4 = windowIds[1]

  // Only draw indicator on Page 2 (curPageIndex == 1 = PSS_PAGE_SKILLS)
  a.ldrLit(0, sym.sMonSummaryScreenPtr);
  a.ldrImm(0, 0, 0);
  a.ldrLit(1, 0x00003214);
  a.addReg(0, 0, 1);
  a.ldrbImm(0, 0, 0);
  a.cmpImm(0, 1);
  a.bne('ControlsTailCommit');

  // Print native "[A]EV-IV" directly on the blue bar at (x=19, y=0) — exact same baseline & Palette 7 as "+PÁG." / "[A]SALIR"
  a.movReg(0, 4);
  a.ldrLit(1, (0 << 8) | 19);
  a.ldrLabel(2, 'ColHeaderWhite');
  a.ldrLabel(3, 'StrHeaderEvIvHint');
  a.bl('DrawStr');

  // Commit windowIds[1] pixel buffer to VRAM (COPYWIN_GFX = 2)
  a.movReg(0, 4);
  a.movImm(1, 2);
  a.callRom(sym.copyWindowToVram);

  a.label('ControlsTailCommit');
  // Original PrintControlsString tail: PutWindowTilemap(win1) + original epilogue
  a.movReg(0, 4);
  a.callRom(sym.putWindowTilemap);

  a.pop(0xf0, false); // restore caller's r4-r7
  a.addSp(0x0c);      // original PrintControlsString add sp, #0x0C
  a.pop(0x70, false); // original pop {r4-r6}
  a.pop(0x01, false); // original pop {r0}
  a.bx(0);            // original bx r0
  a.flushPool();

  // =========================================================================
  // 9. READ-ONLY DATA TABLES, WINDOW TEMPLATES, PALETTE 14, GEN 3 STRINGS
  // =========================================================================
  a.align4Data();

  // WindowTemplate A: {bg=0, left=15, top=2, width=15, height=11, pal=14, base=0x0001} (165 tiles)
  a.label('WinTemplateA');
  a.emitBytes([0, 15, 2, 15, 11, 14]);
  a.emit16(0x0001);

  // WindowTemplate B: {bg=0, left=0, top=13, width=30, height=7, pal=14, base=0x00A6} (210 tiles)
  a.label('WinTemplateB');
  a.emitBytes([0, 0, 13, 30, 7, 14]);
  a.emit16(0x00a6);

  // WindowTemplate C: {bg=0, left=0, top=10, width=15, height=3, pal=14, base=0x0178} (45 tiles -> max 0x01A4 < 0x01E4)
  a.label('WinTemplateC');
  a.emitBytes([0, 0, 10, 15, 3, 14]);
  a.emit16(0x0178);

  // LeafGreen Skills-card Palette 14 (16 x 15-bit BGR555 exact in-game colors)
  a.align4Data();
  a.label('EvIvPalette');
  const pal14Colors = [
    0x0000, // 0: transparent
    0x3fbf, // 1: #FFEB7B light yellow stripe
    0x2f5f, // 2: #FFD35A golden yellow stripe
    0x6fff, // 3: #FFFBDE cream value box
    0x4a0f, // 4: #7B8294 slate pill badge
    0x7fff, // 5: #FFFBFF white badge text
    0x3dac, // 6: #63697B slate shadow
    0x2108, // 7: #424142 dark charcoal text
    0x637b, // 8: #DEDBC6 soft cream shadow
    0x043c, // 9: #E70808 crisp red (+10%)
    0x3aff, // 10: #FFBA73 soft red shadow
    0x6546, // 11: #3151CE crisp blue (-10%)
    0x7b14, // 12: #A5C3F7 soft blue shadow
    0x63df, // 13: #FFF3C6 top/left highlight bevel
    0x53bf, // 14: #FFEFA5 soft yellow shadow (EV/IV headers)
    0x2afe, // 15: #F0B850 bottom warm amber shadow bevel
  ];
  for (const c of pal14Colors) a.emit16(c);

  // Text color triplets [bg=0, fg, shadow] for Palette 14
  a.label('ColBadgeWhite');
  a.emitBytes([0, 5, 6, 0]);
  a.label('ColDark');
  a.emitBytes([0, 7, 8, 0]);
  a.label('ColDarkYellow');
  a.emitBytes([0, 7, 14, 0]);
  a.label('ColRed');
  a.emitBytes([0, 9, 10, 0]);
  a.label('ColBlue');
  a.emitBytes([0, 11, 12, 0]);
  a.label('ColWhiteNoShadow');
  a.emitBytes([0, 5, 0, 0]);

  // Native Palette 7 white/dark-shadow text triplet (bg=0 transparent) for top-bar "[A]EV-IV" indicator
  a.align4Data();
  a.label('ColHeaderWhite');
  a.emitBytes([0, 1, 2, 0]);

  // Display order tables: [HP, ATK, DEF, SPA, SPD, SPE]
  a.label('BaseStatOffTable');
  // struct BaseStats offsets: baseHP=0, baseAttack=1, baseDefense=2, baseSpeed=3, baseSpAttack=4, baseSpDefense=5
  a.emitBytes([0, 1, 2, 4, 5, 3, 0, 0]);

  a.label('EvFieldIds');
  a.emitBytes([26, 27, 28, 30, 31, 29, 0, 0]);

  a.label('IvFieldIds');
  a.emitBytes([39, 40, 41, 43, 44, 42, 0, 0]);

  a.label('NatureStatIdxTable');
  // index 0 unused (HP); 1=ATK(0), 2=DEF(1), 3=SPA(3), 4=SPD(4), 5=SPE(2)
  a.emitBytes([0, 0, 1, 3, 4, 2, 0, 0]);

  a.label('HpBitShiftTable');
  // Gen 3 HP bit order: HP=0, ATK=1, DEF=2, SPE=3, SPA=4, SPD=5
  a.emitBytes([0, 1, 2, 4, 5, 3, 0, 0]);

  a.label('HpTypeMap');
  // Maps 0..15 to Gen 3 TYPE_* IDs (skipping NORMAL=0 and MYSTERY=9)
  a.emitBytes([1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15, 16, 17]);

  // Centered X offsets inside the 34px-wide slate stat pill badges (x=4..37)
  a.label('StatLabelX');
  a.emitBytes(isES ? [16, 14, 14, 12, 12, 14, 0, 0] : [16, 14, 14, 14, 14, 14, 0, 0]);

  // Stat label pointer table (6 entries)
  a.align4Data();
  a.label('StatLabelPtrs');
  for (let i = 0; i < 6; i++) {
    a.emit32(0);
  }
  const statPtrTableOffset = a.size - 24;

  const statStrings = isES
    ? ['PS', 'ATQ', 'DEF', 'AT.E', 'DF.E', 'VEL']
    : ['HP', 'ATK', 'DEF', 'SPA', 'SPD', 'SPE'];

  const statStrOffsets: number[] = [];
  for (let i = 0; i < 6; i++) {
    statStrOffsets.push(a.size);
    a.emitBytes(encodeGen3Str(statStrings[i]));
  }

  a.label('StrHdrStat');
  a.emitBytes(encodeGen3Str(isES ? 'ESTAD.' : 'STAT'));
  a.label('StrHdrBs');
  a.emitBytes(encodeGen3Str('BS'));
  a.label('StrHdrEv');
  a.emitBytes(encodeGen3Str('EV'));
  a.label('StrHdrIv');
  a.emitBytes(encodeGen3Str('IV'));
  a.label('StrHdrTotal');
  a.emitBytes(encodeGen3Str('TOTAL'));

  a.label('StrEggTitle');
  a.emitBytes(encodeGen3Str(isES ? 'HUEVO' : 'EGG'));
  a.label('StrEggCyclesHdr');
  a.emitBytes(encodeGen3Str(isES ? 'CICL.' : 'CYC.'));
  a.label('StrFelPrefix');
  a.emitBytes(encodeGen3Str(isES ? 'FEL:' : 'HAP:'));
  a.label('StrPercent');
  a.emitBytes(encodeGen3Str('%'));
  a.label('StrStepsPrefix');
  a.emitBytes(encodeGen3Str(isES ? 'PASOS:' : 'STEPS:'));
  a.label('StrDatosBadge');
  a.emitBytes(encodeGen3Str(isES ? 'DATOS' : 'DATA'));
  a.label('StrVersionBadge');
  a.emitBytes(encodeGen3Str(isES ? 'VERSIÓN' : 'VERSION'));
  a.label('StrVersionStatus');
  a.emitBytes(encodeGen3Str(isES ? 'ESTADO: BETA VER.: 2.3' : 'STATUS: BETA VER.: 2.3'));

  a.label('StrColon');
  a.emitBytes(encodeGen3Str(':'));
  a.label('StrNatBadge');
  a.emitBytes(encodeGen3Str('NAT'));
  a.label('StrHpBadge');
  a.emitBytes(encodeGen3Str(isES ? 'PO' : 'HP'));
  a.label('StrLetterB');
  a.emitBytes(encodeGen3Str('B'));
  a.label('StrBackHint');
  a.emitBytes(encodeGen3Str(isES ? 'SALIR' : 'EXIT'));
  a.label('StrQuestion');
  a.emitBytes(encodeGen3Str('?'));
  a.label('StrTripleQ');
  a.emitBytes(encodeGen3Str('???'));
  a.label('StrPlus');
  a.emitBytes([0x2e, 0xff]); // '+'
  a.label('StrMinus');
  a.emitBytes([0xae, 0xff]); // '-'
  a.label('StrHeaderEvIvHint');
  // Native Page-1-style {A_BUTTON}EV-IV (0xF8 0x00 = CHAR_KEYPAD_ICON + CHAR_A_BUTTON, compact spacing)
  a.emitBytes([0xf8, 0x00, ...encodeGen3Str('EV-IV')]);

  a.align4Data();
  const payload = a.finalize();

  // Populate StatLabelPtrs with exact GBA ROM addresses
  for (let i = 0; i < 6; i++) {
    const strAddr = (baseAddr + statStrOffsets[i]) >>> 0;
    const p = statPtrTableOffset + i * 4;
    payload[p] = strAddr & 0xff;
    payload[p + 1] = (strAddr >>> 8) & 0xff;
    payload[p + 2] = (strAddr >>> 16) & 0xff;
    payload[p + 3] = (strAddr >>> 24) & 0xff;
  }

  // Clone ROM and apply payload + 10-byte Button-A hook veneer
  const patchedRom = new Uint8Array(rom);
  if (includeEvIvScreen) patchedRom.set(payload, freeOff);

  const hookOff = sym.buttonAHookAddr - 0x08000000;
  const entryThumb = (baseAddr | 1) >>> 0;
  const veneer = new Uint8Array(10);

  if ((sym.buttonAHookAddr & 2) === 2) {
    // 2-byte aligned (e.g. BPGS 0x08134BF2): nop; ldr r0, [pc, #0]; bx r0; .word entryThumb
    veneer[0] = 0xc0; veneer[1] = 0x46; // nop
    veneer[2] = 0x00; veneer[3] = 0x48; // ldr r0, [pc, #0]
    veneer[4] = 0x00; veneer[5] = 0x47; // bx r0
    veneer[6] = entryThumb & 0xff;
    veneer[7] = (entryThumb >>> 8) & 0xff;
    veneer[8] = (entryThumb >>> 16) & 0xff;
    veneer[9] = (entryThumb >>> 24) & 0xff;
  } else {
    // 4-byte aligned: ldr r0, [pc, #0]; bx r0; .word entryThumb; nop
    veneer[0] = 0x00; veneer[1] = 0x48; // ldr r0, [pc, #0]
    veneer[2] = 0x00; veneer[3] = 0x47; // bx r0
    veneer[4] = entryThumb & 0xff;
    veneer[5] = (entryThumb >>> 8) & 0xff;
    veneer[6] = (entryThumb >>> 16) & 0xff;
    veneer[7] = (entryThumb >>> 24) & 0xff;
    veneer[8] = 0xc0; veneer[9] = 0x46; // nop
  }
  if (includeEvIvScreen) patchedRom.set(veneer, hookOff);

  // Install 12-byte tail veneer at PrintControlsString (Page 2 "EV-IV (A)" visual pill badge)
  if (includeEvIvScreen && sym.printControlsTailAddr >= 0x08000000) {
    const ctrlOff = sym.printControlsTailAddr - 0x08000000;
    const ctrlVeneer = new Uint8Array(12);
    if ((sym.printControlsTailAddr & 2) === 0) {
      // 4-byte aligned (e.g. BPGS 0x08136FD8): ldr r1, [pc, #0]; bx r1; .word controlsTailEntry; nop; nop
      ctrlVeneer[0] = 0x00; ctrlVeneer[1] = 0x49; // ldr r1, [pc, #0]
      ctrlVeneer[2] = 0x08; ctrlVeneer[3] = 0x47; // bx r1
      ctrlVeneer[4] = controlsTailEntry & 0xff;
      ctrlVeneer[5] = (controlsTailEntry >>> 8) & 0xff;
      ctrlVeneer[6] = (controlsTailEntry >>> 16) & 0xff;
      ctrlVeneer[7] = (controlsTailEntry >>> 24) & 0xff;
      ctrlVeneer[8] = 0xc0; ctrlVeneer[9] = 0x46; // nop
      ctrlVeneer[10] = 0xc0; ctrlVeneer[11] = 0x46; // nop
    } else {
      // 2-byte aligned: nop; ldr r1, [pc, #0]; bx r1; .word controlsTailEntry; nop
      ctrlVeneer[0] = 0xc0; ctrlVeneer[1] = 0x46; // nop
      ctrlVeneer[2] = 0x00; ctrlVeneer[3] = 0x49; // ldr r1, [pc, #0]
      ctrlVeneer[4] = 0x08; ctrlVeneer[5] = 0x47; // bx r1
      ctrlVeneer[6] = controlsTailEntry & 0xff;
      ctrlVeneer[7] = (controlsTailEntry >>> 8) & 0xff;
      ctrlVeneer[8] = (controlsTailEntry >>> 16) & 0xff;
      ctrlVeneer[9] = (controlsTailEntry >>> 24) & 0xff;
      ctrlVeneer[10] = 0xc0; ctrlVeneer[11] = 0x46; // nop
    }
    patchedRom.set(ctrlVeneer, ctrlOff);
  }

  // Optional Module: Reusable Repels with [!] Yes/No prompt (same repel or next available in bag)
  let totalPayloadSize = includeEvIvScreen ? payload.length : 0;
  let repelLogLine = 'Reusable Repels: OFF';
  if (options.enableReusableRepel) {
    if (analysis.repelSymbols?.ready) {
      const padLen = (4 - (totalPayloadSize & 3)) & 3;
      const repelBaseAddr = (baseAddr + totalPayloadSize + padLen) >>> 0;
      const repelFileOff = repelBaseAddr - 0x08000000;
      const repelMod = buildReusableRepelModule(analysis.repelSymbols, repelBaseAddr, isES);
      if (repelFileOff + repelMod.payloadBytes.length > patchedRom.length) {
        throw new Error(`Espacio libre insuficiente para el módulo de repelentes en ${formatHex(repelBaseAddr)}.`);
      }
      if (repelMod.hookFileOffset < 0 || repelMod.hookFileOffset + repelMod.hookBytes.length > patchedRom.length) {
        throw new Error(`Offset de hook UpdateRepelCounter fuera de rango: ${formatHex(repelMod.hookAddr)}`);
      }
      patchedRom.set(repelMod.payloadBytes, repelFileOff);
      patchedRom.set(repelMod.hookBytes, repelMod.hookFileOffset);
      totalPayloadSize += padLen + repelMod.payloadBytes.length;
      repelLogLine = `Reusable Repels: ON (Hook ${formatHex(repelMod.hookAddr)} -> ${formatHex(repelBaseAddr)}, ${repelMod.payloadBytes.length} bytes)`;
    } else {
      repelLogLine = 'Reusable Repels: SKIPPED (UpdateRepelCounter not found)';
    }
  }

  // Optional Module 2: Trainer Card Secret ID (ID SECRETO / SECRET ID)
  let sidLogLine = 'Trainer Card SID: OFF';
  if (options.enableTrainerCardSid) {
    if (analysis.trainerCardSidSymbols?.ready) {
      const padLen = (4 - (totalPayloadSize & 3)) & 3;
      const sidBaseAddr = (baseAddr + totalPayloadSize + padLen) >>> 0;
      const sidFileOff = sidBaseAddr - 0x08000000;
      const sidMod = buildTrainerCardSidModule(analysis.trainerCardSidSymbols, sidBaseAddr, isES);
      if (sidFileOff + sidMod.payloadBytes.length > patchedRom.length) {
        throw new Error(`Espacio libre insuficiente para el módulo SID en ${formatHex(sidBaseAddr)}.`);
      }
      if (sidMod.hookFileOffset < 0 || sidMod.hookFileOffset + sidMod.hookBytes.length > patchedRom.length) {
        throw new Error(`Offset de hook PrintAllOnCardFront fuera de rango: ${formatHex(sidMod.hookAddr)}`);
      }
      patchedRom.set(sidMod.payloadBytes, sidFileOff);
      patchedRom.set(sidMod.hookBytes, sidMod.hookFileOffset);
      totalPayloadSize += padLen + sidMod.payloadBytes.length;
      sidLogLine = `Trainer Card SID: ON (Hook ${formatHex(sidMod.hookAddr)} -> ${formatHex(sidBaseAddr)}, ${sidMod.payloadBytes.length} bytes)`;
    } else {
      sidLogLine = 'Trainer Card SID: SKIPPED (PrintAllOnCardFront not found)';
    }
  }

  if (patchedRom.length !== rom.length) {
    throw new Error('Error interno: el tamaño final de la ROM cambió.');
  }

  const ipsPatch = generateIpsPatch(rom, patchedRom);
  const originalCrc32 = analysis.header.crc32;
  const patchedCrc32 = computeCrc32(patchedRom);

  const verificationLog = [
    `Target: ${isFireRed ? 'FireRed' : 'LeafGreen'} (${options.target}) — pokefirered native BG0 Window API`,
    includeEvIvScreen
      ? `Hook Site: ${formatHex(sym.buttonAHookAddr)} (10-byte veneer -> ${formatHex(entryThumb)})`
      : 'EV-IV screen patch: OFF',
    ...(includeEvIvScreen
      ? [`Resume Vanilla: ${formatHex(sym.buttonAHookAddr + 10)} | Epilogue: ${formatHex(sym.taskHandleInputExitAddr)}`]
      : []),
    `Payload: ${formatHex(baseAddr)} (${totalPayloadSize} bytes, 100% native assets)`,
    `Egg Censor Mode: ${includeEvIvScreen && options.censorEggIv ? 'ON (IV/Nature/HP hidden as ?)' : 'OFF (Full Egg IV + Hatch Steps)'}`,
    repelLogLine,
    sidLogLine,
    `CRC32: ${originalCrc32} -> ${patchedCrc32} | IPS: ${ipsPatch.length} bytes`,
  ];

  return {
    patchedRom,
    ipsPatch,
    payloadSize: totalPayloadSize,
    payloadAddress: baseAddr,
    hookAddress: includeEvIvScreen ? sym.buttonAHookAddr : 0,
    originalCrc32,
    patchedCrc32,
    verificationLog,
  };
}
