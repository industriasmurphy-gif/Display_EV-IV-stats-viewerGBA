/**
 * Native ARM7TDMI Thumb-1 Patcher for Pokémon LeafGreen (pokefirered)
 * Supports Spanish (BPGS) and English (BPGE) using 100% native in-game BG0 Window API,
 * Palette 7 colors (crisp white background), native GBA small font, and native Nature/Type tables.
 * Completely isolated from Ruby/Sapphire (pokeruby).
 */

import { computeCrc32, formatHex } from './gbaRomEngine';
import { LeafGreenAnalysisResult, LeafGreenTargetId } from './leafGreenRomEngine';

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
  censorEggIv: boolean;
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
  '!': 0xab, '?': 0xac, '.': 0xad, '-': 0xae, '/': 0xba,
  ':': 0xf0, '~': 0xae, '[': 0x5c, ']': 0x5d, '(': 0x5c, ')': 0x5d,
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

  const isES = options.target === 'BPGS';
  const a = new ThumbAssembler(baseAddr);

  // Stack offsets inside OpenEvIvOverlay (80-byte frame)
  const SP_ARG0 = 0x00;
  const SP_ARG1 = 0x04;
  const SP_STRBUF = 0x08; // 32 bytes (0x08..0x27)
  const SP_TASKID = 0x28;
  const SP_MONPTR = 0x2c;
  const SP_WINA = 0x30;
  const SP_WINB = 0x34;
  const SP_EVTOT = 0x38;
  const SP_IVTOT = 0x3c;
  const SP_NATURE = 0x40;
  const SP_ISEGG = 0x44;
  const SP_HPBITS = 0x48; // low byte = typeBits, high byte = powBits
  const SP_CYCLES = 0x4c;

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
  a.bl('OpenEvIvOverlay');
  a.ldrLit(0, (sym.taskHandleInputExitAddr | 1) >>> 0);
  a.bx(0);

  // Shared trampoline for long ROM calls
  a.label('__bx_r7');
  a.bx(7);

  a.flushPool();

  // =========================================================================
  // 2. MODAL TASK: EvIvModalTask(u8 taskId)
  // Waits for A or B button, removes our 2 BG0 windows, restores the untouched
  // vanilla BG0 page windows in-place (zero BG1/BG2 page swap!), unhides HP/EXP
  // bar sprites, and restores Task_HandleInput.
  // =========================================================================
  a.label('EvIvModalTask');
  a.push(0xf0, true); // push {r4-r7, lr}
  a.subSp(0x08);      // 8 bytes for FillBgTilemapBufferRect_Palette0 stack args
  a.lslImm(0, 0, 24);
  a.lsrImm(4, 0, 24); // r4 = taskId

  // Check gMain.newKeys & (A_BUTTON | B_BUTTON)
  a.ldrLit(0, sym.gMain);
  a.ldrhImm(1, 0, 0x2e);
  a.movImm(0, 0x03);
  a.andReg(0, 1);
  a.cmpImm(0, 0);
  a.beq('ModalReturn');

  // PlaySE(SE_SELECT = 5)
  a.movImm(0, 5);
  a.callRom(sym.playSE);

  // r5 = &gTasks[taskId] = gTasks + taskId * 40
  a.lslImm(0, 4, 2);
  a.addReg(0, 0, 4);
  a.lslImm(0, 0, 3);
  a.ldrLit(1, sym.gTasks);
  a.addReg(5, 0, 1);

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

  // Restore gTasks[taskId].func = Task_HandleInput | 1 (do NOT touch state3270!)
  a.ldrLit(0, (sym.summaryHandleInput | 1) >>> 0);
  a.strImm(0, 5, 0);

  a.label('ModalReturn');
  a.addSp(0x08);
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

  a.flushPool();

  // =========================================================================
  // 4. MAIN OVERLAY RENDERER: OpenEvIvOverlay(u8 taskId)
  // =========================================================================
  a.label('OpenEvIvOverlay');
  a.push(0xf0, true); // push {r4-r7, lr}
  a.subSp(0x50);
  a.strSp(0, SP_TASKID);

  // PlaySE(SE_SELECT = 5)
  a.movImm(0, 5);
  a.callRom(sym.playSE);

  // Compute monPtr = *sMonSummaryScreenPtr + 0x3290
  a.ldrLit(0, sym.sMonSummaryScreenPtr);
  a.ldrImm(0, 0, 0);
  a.ldrLit(1, 0x00003290);
  a.addReg(0, 0, 1);
  a.strSp(0, SP_MONPTR);

  // Hide HP & EXP bar OAM sprites while EV-IV overlay is visible (only on Skills page)
  a.movImm(0, 1);
  a.bl('SetBarsVisibility');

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

  // Create Window A (right EV-IV card: x=15, y=2, w=15, h=11, pal=7, base=0x001)
  a.ldrLabel(0, 'WinTemplateA');
  a.callRom(sym.addWindow);
  a.strSp(0, SP_WINA);
  a.movImm(1, 0x11); // Palette 7 index 1 = crisp solid pure White (#FFFBFF)!
  a.callRom(sym.fillWindowPixelBuffer);

  // Create Window B (full-width bottom card: x=0, y=13, w=30, h=7, pal=7, base=0x0A6)
  a.ldrLabel(0, 'WinTemplateB');
  a.callRom(sym.addWindow);
  a.strSp(0, SP_WINB);
  a.movImm(1, 0x11); // Palette 7 index 1 = crisp solid pure White (#FFFBFF)!
  a.callRom(sym.fillWindowPixelBuffer);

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

  // Zero totals & HP bit accumulators
  a.movImm(0, 0);
  a.strSp(0, SP_EVTOT);
  a.strSp(0, SP_IVTOT);
  a.strSp(0, SP_HPBITS);

  // Draw Window A Header (y=0 inside 120x88 window -> pixels 4..11)
  a.ldrSp(0, SP_ISEGG);
  a.cmpImm(0, 0);
  a.bne('HeaderEgg');

  // Normal header: STAT (x=4), EV (x=64), IV (x=96)
  a.ldrSp(0, SP_WINA);
  a.ldrLit(1, (0 << 8) | 4);
  a.ldrLabel(2, 'ColDark');
  a.ldrLabel(3, 'StrHdrStat');
  a.bl('DrawStr');

  a.ldrSp(0, SP_WINA);
  a.ldrLit(1, (0 << 8) | 64);
  a.ldrLabel(2, 'ColDark');
  a.ldrLabel(3, 'StrHdrEv');
  a.bl('DrawStr');

  a.ldrSp(0, SP_WINA);
  a.ldrLit(1, (0 << 8) | 96);
  a.ldrLabel(2, 'ColDark');
  a.ldrLabel(3, 'StrHdrIv');
  a.bl('DrawStr');
  a.b('HeaderDone');

  a.label('HeaderEgg');
  // Egg header: HUEVO/EGG (x=4), PASOS/STEPS (x=46), IV (x=96)
  a.ldrSp(0, SP_WINA);
  a.ldrLit(1, (0 << 8) | 4);
  a.ldrLabel(2, 'ColRed');
  a.ldrLabel(3, 'StrEggTitle');
  a.bl('DrawStr');

  a.ldrSp(0, SP_WINA);
  a.ldrLit(1, (0 << 8) | 46);
  a.ldrLabel(2, 'ColDark');
  a.ldrLabel(3, 'StrEggStepsHdr');
  a.bl('DrawStr');

  a.ldrSp(0, SP_WINA);
  a.ldrLit(1, (0 << 8) | 96);
  a.ldrLabel(2, 'ColDark');
  a.ldrLabel(3, 'StrHdrIv');
  a.bl('DrawStr');

  a.label('HeaderDone');
  a.flushPool(true);

  // =========================================================================
  // 5. STAT LOOP (r4 = 0..5: HP, ATK, DEF, SPA, SPD, SPE)
  // =========================================================================
  a.movImm(4, 0);
  a.label('StatLoop');

  // Compute y = 13 + r4 * 12 -> store in r6 (fits cleanly inside 88px height: 13..73)
  a.movImm(6, 12);
  a.mulReg(6, 4);
  a.addImm8(6, 13);

  // Determine stat label color by Nature (row 0 = HP is always neutral)
  a.ldrLabel(5, 'ColDark'); // default colorPtr in r5
  a.cmpImm(4, 0);
  a.beq('StatColorDone');

  // Check if Egg & censored -> skip nature color hint
  if (options.censorEggIv) {
    a.ldrSp(0, SP_ISEGG);
    a.cmpImm(0, 0);
    a.bne('StatColorDone');
  }

  // r0 = NatureStatIdxTable[r4] (0=ATK, 1=DEF, 3=SPA, 4=SPD, 2=SPE)
  a.ldrLabel(1, 'NatureStatIdxTable');
  a.ldrbReg(0, 1, 4);
  // r2 = nature * 5 + r0
  a.ldrSp(2, SP_NATURE);
  a.lslImm(3, 2, 2);
  a.addReg(2, 3, 2); // nature * 5
  a.addReg(2, 2, 0);
  a.ldrLit(1, sym.gNatureStatTable);
  a.ldrsbReg(0, 1, 2); // signed s8: +1 boost, -1 nerf, 0 neutral
  a.cmpImm(0, 0);
  a.beq('StatColorDone');
  a.blt('StatColorBlue');
  a.ldrLabel(5, 'ColRed');
  a.b('StatColorDone');
  a.label('StatColorBlue');
  a.ldrLabel(5, 'ColBlue');

  a.label('StatColorDone');
  // Print Stat Name at (x=4, y=r6) using color r5
  // String pointer = StatLabelPtrs[r4]
  a.ldrLabel(1, 'StatLabelPtrs');
  a.lslImm(0, 4, 2);
  a.ldrReg(3, 1, 0); // r3 = stat label strPtr
  a.lslImm(1, 6, 8);
  a.addImm8(1, 4);   // r1 = (y << 8) | 4
  a.movReg(2, 5);    // r2 = colorPtr
  a.ldrSp(0, SP_WINA);
  a.bl('DrawStr');

  // Read EV = GetMonData(monPtr, EvFieldIds[r4], 0)
  a.ldrLabel(0, 'EvFieldIds');
  a.ldrbReg(1, 0, 4);
  a.ldrSp(0, SP_MONPTR);
  a.movImm(2, 0);
  a.callRom(sym.getMonData);
  a.movReg(5, 0); // r5 = EV value

  // Accumulate EV total
  a.ldrSp(1, SP_EVTOT);
  a.addReg(1, 1, 5);
  a.strSp(1, SP_EVTOT);

  // If NOT Egg, print EV number right-aligned (3 digits) at (x=58, y=r6)
  a.ldrSp(0, SP_ISEGG);
  a.cmpImm(0, 0);
  a.bne('SkipEvPrint');

  a.addRegSp(0, SP_STRBUF);
  a.movReg(1, 5); // EV value
  a.movImm(2, 1); // STR_CONV_MODE_RIGHT_ALIGN
  a.movImm(3, 3); // 3 digits
  a.callRom(sym.convertIntToDecimalString);

  a.ldrSp(0, SP_WINA);
  a.lslImm(1, 6, 8);
  a.addImm8(1, 58);
  a.ldrLabel(2, 'ColDark');
  a.addRegSp(3, SP_STRBUF);
  a.bl('DrawStr');

  a.label('SkipEvPrint');

  // Read IV = GetMonData(monPtr, IvFieldIds[r4], 0)
  a.ldrLabel(0, 'IvFieldIds');
  a.ldrbReg(1, 0, 4);
  a.ldrSp(0, SP_MONPTR);
  a.movImm(2, 0);
  a.callRom(sym.getMonData);
  a.movReg(5, 0); // r5 = IV value (0..31)

  // Accumulate IV total
  a.ldrSp(1, SP_IVTOT);
  a.addReg(1, 1, 5);
  a.strSp(1, SP_IVTOT);

  // Accumulate Hidden Power LSB bits using HpBitShiftTable[r4] (HP=0, ATK=1, DEF=2, SPA=4, SPD=5, SPE=3)
  a.ldrLabel(0, 'HpBitShiftTable');
  a.ldrbReg(2, 0, 4); // bit index (0..5)
  a.ldrSp(3, SP_HPBITS);
  // typeBit: (iv & 1) << bitIdx
  a.movImm(0, 1);
  a.andReg(0, 5);
  a.movReg(1, 2);
  a.emit16(0x4088); // lsl r0, r1 (r0 <<= r1)
  a.orrReg(3, 0);
  // powBit: ((iv & 2) >> 1) << (bitIdx + 8)
  a.movImm(0, 2);
  a.andReg(0, 5);
  a.lsrImm(0, 0, 1);
  a.addImm8(1, 8);
  a.emit16(0x4088); // lsl r0, r1
  a.orrReg(3, 0);
  a.strSp(3, SP_HPBITS);

  // Print IV (or '?' if Egg and censorEggIv is enabled)
  if (options.censorEggIv) {
    a.ldrSp(0, SP_ISEGG);
    a.cmpImm(0, 0);
    a.beq('PrintRealIv');

    a.ldrSp(0, SP_WINA);
    a.lslImm(1, 6, 8);
    a.addImm8(1, 98);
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

  // Highlight 31 IV in Red, otherwise Dark
  a.ldrLabel(2, 'ColDark');
  a.cmpImm(5, 31);
  a.bne('IvColorOk');
  a.ldrLabel(2, 'ColRed');
  a.label('IvColorOk');
  a.ldrSp(0, SP_WINA);
  a.lslImm(1, 6, 8);
  a.addImm8(1, 94);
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
  // 6. EGG EXTRA INFO IN WINDOW A MIDDLE COLUMN (Steps & Cycles)
  // =========================================================================
  a.ldrSp(0, SP_ISEGG);
  a.cmpImm(0, 0);
  a.beq('DrawWindowB');

  // Print "~XXXX" (cycles * 256) at (x=46, y=13)
  a.addRegSp(0, SP_STRBUF);
  a.ldrSp(1, SP_CYCLES);
  a.lslImm(1, 1, 8); // cycles * 256
  a.movImm(2, 0);    // LEFT_ALIGN
  a.movImm(3, 5);    // up to 5 digits
  a.callRom(sym.convertIntToDecimalString);

  a.ldrSp(0, SP_WINA);
  a.ldrLit(1, (13 << 8) | 46);
  a.ldrLabel(2, 'ColBlue');
  a.addRegSp(3, SP_STRBUF);
  a.bl('DrawStr');

  // Print "CICLOS" / "CYCLES" at (x=46, y=37) and cycles number at (x=46, y=49)
  a.ldrSp(0, SP_WINA);
  a.ldrLit(1, (37 << 8) | 46);
  a.ldrLabel(2, 'ColDark');
  a.ldrLabel(3, 'StrEggCyclesHdr');
  a.bl('DrawStr');

  a.addRegSp(0, SP_STRBUF);
  a.ldrSp(1, SP_CYCLES);
  a.movImm(2, 0); // LEFT_ALIGN
  a.movImm(3, 3);
  a.callRom(sym.convertIntToDecimalString);

  a.ldrSp(0, SP_WINA);
  a.ldrLit(1, (49 << 8) | 46);
  a.ldrLabel(2, 'ColDark');
  a.addRegSp(3, SP_STRBUF);
  a.bl('DrawStr');

  // =========================================================================
  // 7. WINDOW B: FULL-WIDTH BOTTOM SUMMARY CARD (240x56 px)
  // Line 1 (y=8):  "EV:510/510" (x=8) | "IV:186/186" (x=76) | "NAT: <Native>" (x=144)
  // Line 2 (y=28): "PO: <Type> <Pow>" (x=8) | "(A/B) VOLVER" (x=152)
  // =========================================================================
  a.label('DrawWindowB');

  // -- Left item on Line 1: EV:XXX/510 (or PASOS:XXXX for Egg) --
  a.addRegSp(0, SP_STRBUF);
  a.ldrSp(1, SP_ISEGG);
  a.cmpImm(1, 0);
  a.bne('WinBEggSteps');

  a.ldrLabel(1, 'StrEvPrefix');
  a.bl('AppendStr');
  a.ldrSp(1, SP_EVTOT);
  a.movImm(2, 0); // LEFT_ALIGN
  a.movImm(3, 3);
  a.callRom(sym.convertIntToDecimalString);
  a.ldrLabel(1, 'StrSlash510');
  a.bl('AppendStr');
  a.b('WinBPrintEv');

  a.label('WinBEggSteps');
  a.ldrLabel(1, 'StrStepsPrefix');
  a.bl('AppendStr');
  a.ldrSp(1, SP_CYCLES);
  a.lslImm(1, 1, 8);
  a.movImm(2, 0);
  a.movImm(3, 5);
  a.callRom(sym.convertIntToDecimalString);

  a.label('WinBPrintEv');
  a.ldrSp(0, SP_WINB);
  a.ldrLit(1, (8 << 8) | 8);
  a.ldrLabel(2, 'ColDark');
  a.addRegSp(3, SP_STRBUF);
  a.bl('DrawStr');

  // -- Middle item on Line 1: IV:XXX/186 (or IV:??? if censored Egg) --
  a.addRegSp(0, SP_STRBUF);
  a.ldrLabel(1, 'StrIvPrefix');
  a.bl('AppendStr');
  if (options.censorEggIv) {
    a.ldrSp(1, SP_ISEGG);
    a.cmpImm(1, 0);
    a.beq('WinBRealIvTot');
    a.ldrLabel(1, 'StrTripleQ');
    a.bl('AppendStr');
    a.b('WinBPrintIvTot');
  }
  a.label('WinBRealIvTot');
  a.ldrSp(1, SP_IVTOT);
  a.movImm(2, 0);
  a.movImm(3, 3);
  a.callRom(sym.convertIntToDecimalString);
  a.ldrLabel(1, 'StrSlash186');
  a.bl('AppendStr');

  a.label('WinBPrintIvTot');
  a.ldrSp(0, SP_WINB);
  a.ldrLit(1, (8 << 8) | 76);
  a.ldrLabel(2, 'ColDark');
  a.addRegSp(3, SP_STRBUF);
  a.bl('DrawStr');

  // -- Right item on Line 1: NAT: <native gNatureNamePointers[nature]> --
  a.addRegSp(0, SP_STRBUF);
  a.ldrLabel(1, 'StrNatPrefix');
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
  a.ldrLit(1, (8 << 8) | 144);
  a.ldrLabel(2, 'ColDark');
  a.addRegSp(3, SP_STRBUF);
  a.bl('DrawStr');

  a.flushPool(true);

  // -- Left item on Line 2 (y=16): PO/HP: <native TypeName> <Power> --
  a.addRegSp(0, SP_STRBUF);
  a.ldrLabel(1, 'StrHpPrefix');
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
  // r4 = strEndPtr
  a.movReg(4, 0);
  // hpTypeIdx = (typeBits * 15) / 63
  a.ldrSp(5, SP_HPBITS);
  a.lslImm(0, 5, 24);
  a.lsrImm(0, 0, 24); // typeBits (0..63)
  a.movImm(1, 15);
  a.mulReg(0, 1);
  a.movImm(1, 63);
  a.bl('DivMod'); // r0 = 0..15
  // Map to TYPE_* ID via HpTypeMap[r0]
  a.ldrLabel(1, 'HpTypeMap');
  a.ldrbReg(0, 1, 0); // TYPE_* id
  // gTypeNames entry = gTypeNames + typeId * 7
  a.movImm(1, 7);
  a.mulReg(0, 1);
  a.ldrLit(1, sym.gTypeNames);
  a.addReg(1, 1, 0);
  a.movReg(0, 4);
  a.bl('AppendStr');
  // Append space
  a.movImm(1, 0x00); // GBA space
  a.strbImm(1, 0, 0);
  a.addImm8(0, 1);
  a.movReg(4, 0);
  // hpPower = ((powBits * 40) / 63) + 30
  a.lsrImm(0, 5, 8);
  a.lslImm(0, 0, 24);
  a.lsrImm(0, 0, 24); // powBits (0..63)
  a.movImm(1, 40);
  a.mulReg(0, 1);
  a.movImm(1, 63);
  a.bl('DivMod');
  a.addImm8(0, 30); // power (30..70)
  a.movReg(1, 0);
  a.movReg(0, 4);
  a.movImm(2, 0); // LEFT_ALIGN
  a.movImm(3, 2);
  a.callRom(sym.convertIntToDecimalString);

  a.label('WinBPrintHp');
  a.ldrSp(0, SP_WINB);
  a.ldrLit(1, (28 << 8) | 8);
  a.ldrLabel(2, 'ColBlue');
  a.addRegSp(3, SP_STRBUF);
  a.bl('DrawStr');

  // -- Right item on Line 2 (y=28): (A/B) VOLVER / BACK --
  a.ldrSp(0, SP_WINB);
  a.ldrLit(1, (28 << 8) | 152);
  a.ldrLabel(2, 'ColDark');
  a.ldrLabel(3, 'StrBackHint');
  a.bl('DrawStr');

  // =========================================================================
  // 8. COMMIT BOTH WINDOWS TO BG0 TILEMAP + VRAM & INSTALL MODAL TASK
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

  a.movImm(0, 0);
  a.callRom(sym.scheduleBgCopyTilemapToVram);

  // Store winA & winB in gTasks[taskId].data[14..15] and swap task func to EvIvModalTask!
  a.ldrSp(0, SP_TASKID);
  a.lslImm(1, 0, 2);
  a.addReg(1, 1, 0);
  a.lslImm(1, 1, 3); // taskId * 40
  a.ldrLit(2, sym.gTasks);
  a.addReg(2, 2, 1);
  a.strhImm(4, 2, 0x24); // data[14] = winA
  a.strhImm(5, 2, 0x26); // data[15] = winB
  a.ldrLabel(0, 'EvIvModalTask', true);
  a.strImm(0, 2, 0x00);  // gTasks[taskId].func = EvIvModalTask | 1

  a.addSp(0x50);
  a.pop(0xf0, true);
  a.flushPool();

  // =========================================================================
  // 9. READ-ONLY DATA TABLES, WINDOW TEMPLATES, PALETTE 7 COLORS, GEN 3 STRINGS
  // =========================================================================
  a.align4Data();

  // WindowTemplate A: {bg=0, left=15, top=2, width=15, height=11, pal=7, base=0x0001} (165 tiles)
  a.label('WinTemplateA');
  a.emitBytes([0, 15, 2, 15, 11, 7]);
  a.emit16(0x0001);

  // WindowTemplate B: {bg=0, left=0, top=13, width=30, height=7, pal=7, base=0x00A6} (210 tiles)
  a.label('WinTemplateB');
  a.emitBytes([0, 0, 13, 30, 7, 7]);
  a.emit16(0x00a6);

  // Native Palette 7 text colors (1 = pure white #FFFBFF bg; [0,2,3] dark charcoal; [0,5,4] red; [0,9,8] blue)
  a.label('ColDark');
  a.emitBytes([0, 2, 3, 0]);
  a.label('ColRed');
  a.emitBytes([0, 5, 4, 0]);
  a.label('ColBlue');
  a.emitBytes([0, 9, 8, 0]);

  // Display order tables: [HP, ATK, DEF, SPA, SPD, SPE]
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

  // Stat label pointer table (6 entries)
  a.align4Data();
  a.label('StatLabelPtrs');
  for (let i = 0; i < 6; i++) {
    // Filled via label words using a helper pattern: emit placeholder via ldrLabel not needed; use manual table below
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
  a.label('StrHdrEv');
  a.emitBytes(encodeGen3Str('EV'));
  a.label('StrHdrIv');
  a.emitBytes(encodeGen3Str('IV'));

  a.label('StrEggTitle');
  a.emitBytes(encodeGen3Str(isES ? 'HUEVO' : 'EGG'));
  a.label('StrEggStepsHdr');
  a.emitBytes(encodeGen3Str(isES ? 'PASOS' : 'STEPS'));
  a.label('StrEggCyclesHdr');
  a.emitBytes(encodeGen3Str(isES ? 'CICLOS' : 'CYCLES'));

  a.label('StrEvPrefix');
  a.emitBytes(encodeGen3Str('EV:'));
  a.label('StrStepsPrefix');
  a.emitBytes(encodeGen3Str(isES ? 'PASOS:' : 'STEPS:'));
  a.label('StrSlash510');
  a.emitBytes(encodeGen3Str('/510'));
  a.label('StrIvPrefix');
  a.emitBytes(encodeGen3Str('IV:'));
  a.label('StrSlash186');
  a.emitBytes(encodeGen3Str('/186'));
  a.label('StrNatPrefix');
  a.emitBytes(encodeGen3Str('NAT:'));
  a.label('StrHpPrefix');
  a.emitBytes(encodeGen3Str(isES ? 'PO:' : 'HP:'));
  a.label('StrBackHint');
  a.emitBytes(encodeGen3Str(isES ? '(A/B) VOLVER' : '(A/B) BACK'));
  a.label('StrQuestion');
  a.emitBytes(encodeGen3Str('?'));
  a.label('StrTripleQ');
  a.emitBytes(encodeGen3Str('???'));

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
  patchedRom.set(payload, freeOff);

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
  patchedRom.set(veneer, hookOff);

  const ipsPatch = generateIpsPatch(rom, patchedRom);
  const originalCrc32 = analysis.header.crc32;
  const patchedCrc32 = computeCrc32(patchedRom);

  const verificationLog = [
    `Target: LeafGreen (${options.target}) — pokefirered native BG0 Window API`,
    `Hook Site: ${formatHex(sym.buttonAHookAddr)} (10-byte veneer -> ${formatHex(entryThumb)})`,
    `Resume Vanilla: ${formatHex(sym.buttonAHookAddr + 10)} | Epilogue: ${formatHex(sym.taskHandleInputExitAddr)}`,
    `Payload: ${formatHex(baseAddr)} (${payload.length} bytes, 100% native assets)`,
    `Egg Censor Mode: ${options.censorEggIv ? 'ON (IV/Nature/HP hidden as ?)' : 'OFF (Full Egg IV + Hatch Steps)'}`,
    `CRC32: ${originalCrc32} -> ${patchedCrc32} | IPS: ${ipsPatch.length} bytes`,
  ];

  return {
    patchedRom,
    ipsPatch,
    payloadSize: payload.length,
    payloadAddress: baseAddr,
    hookAddress: sym.buttonAHookAddr,
    originalCrc32,
    patchedCrc32,
    verificationLog,
  };
}
