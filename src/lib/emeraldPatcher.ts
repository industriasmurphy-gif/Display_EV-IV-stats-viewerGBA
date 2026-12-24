/**
 * Native ARM7TDMI Thumb-1 Patcher for Pokémon Emerald (pokeemerald: BPES Spanish / BPEE English)
 *
 * Features:
 *  - Clean BG0 EV-IV + Actual Stats overlay card on Summary Screen Page 1 (Skills) & Eggs
 *  - Colored Natures (+10% Red / -10% Blue), native Nature Name, Total EV / 510, & Hidden Power Type+Power
 *  - Optional Egg IV Censor (hides Egg IVs/HP as ?? and displays remaining Egg Cycles)
 *  - Optional Reusable Repels (B2W2-style prompt when Repel wears off)
 *  - Optional Auto-RTC Bedroom Wall Clock pre-fill (syncs 10:00 AM default to live emulator/console RTC)
 *
 * Zero hardcoded ROM offsets — all addresses are resolved dynamically by emeraldRomEngine.ts.
 */

import { computeCrc32, formatHex } from './gbaRomEngine';
import { EmeraldAnalysisResult, EmeraldTargetId } from './emeraldRomEngine';
import { buildReusableRepelModule } from './reusableRepelEngine';
import { buildWallClockRtcModule } from './wallClockEngine';

export interface EmeraldPatchOptions {
  target: EmeraldTargetId;
  freeSpaceAddress: number;
  censorEggIv: boolean;
  enableReusableRepel?: boolean;
  enableAutoRtcClock?: boolean;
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
  ':': 0xf0, '[': 0x5c, ']': 0x5d, '(': 0x5c, ')': 0x5d,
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
};

function encodeGen3Str(text: string): number[] {
  const bytes: number[] = [];
  for (const ch of text) {
    bytes.push(GEN3_ENCODE_MAP[ch] ?? 0x00);
  }
  bytes.push(0xff);
  return bytes;
}

function rgbToBgr555(r: number, g: number, b: number): number {
  const r5 = (r >>> 3) & 31;
  const g5 = (g >>> 3) & 31;
  const b5 = (b >>> 3) & 31;
  return r5 | (g5 << 5) | (b5 << 10);
}

/**
 * Self-contained Thumb-1 assembler with automatic nearby literal pools and branch fixups.
 */
class EmeraldThumbAssembler {
  private buf: number[] = [];
  private labels = new Map<string, number>();
  private branchFixups: Array<{ offset: number; label: string; kind: 'b' | 'bcc' | 'bl'; cond?: number }> = [];
  private literalFixups: Array<{ offset: number; reg: number; value?: number; label?: string; labelThumb?: boolean }> = [];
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

  align4(): void {
    if ((this.buf.length & 1) !== 0) this.buf.push(0x00);
    if ((this.buf.length & 2) !== 0) this.emit16(0x46c0);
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
  orrReg(rd: number, rm: number): void { this.emit16(0x4300 | ((rm & 7) << 3) | (rd & 7)); }
  mulReg(rd: number, rm: number): void { this.emit16(0x4340 | ((rm & 7) << 3) | (rd & 7)); }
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

  private poolEntries: Array<{ poolOffset: number; value?: number; label?: string; labelThumb?: boolean }> = [];

  flushPool(): void {
    if (this.literalFixups.length === 0) return;
    this.align4();
    const pending = this.literalFixups.splice(0, this.literalFixups.length);
    for (const fix of pending) {
      const poolOff = this.buf.length;
      const pcAligned = (fix.offset + 4) & ~3;
      const disp = poolOff - pcAligned;
      if (disp < 0 || disp > 1020 || (disp & 3) !== 0) {
        throw new Error(`Emerald literal pool out of range at 0x${fix.offset.toString(16)} (disp=${disp})`);
      }
      const ins = 0x4800 | ((fix.reg & 7) << 8) | (disp >>> 2);
      this.buf[fix.offset] = ins & 0xff;
      this.buf[fix.offset + 1] = (ins >>> 8) & 0xff;
      this.poolEntries.push({
        poolOffset: poolOff,
        value: fix.value,
        label: fix.label,
        labelThumb: fix.labelThumb,
      });
      this.emit32(fix.value ?? 0);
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
  const a = new EmeraldThumbAssembler(baseAddr);

  // Stack frame layout inside OpenEvIvOverlay (0x70 = 112 bytes, 8-byte aligned with push {r4-r7, lr} = 20B -> 132B? Wait: 20 + 108 = 128B (8B aligned!))
  // Wait: push {r4-r7, lr} = 20 bytes (mod 8 = 4). So sub sp, #0x6C (108 bytes) -> total 128 bytes = exact 8-byte alignment!
  const FRAME_SIZE = 0x6c;
  const SP_WINID = 0x00;      // u32: overlay windowId
  const SP_TASKID = 0x04;     // u32: taskId
  const SP_ISEGG = 0x08;      // u32: isEgg (0/1)
  const SP_NATURE = 0x0c;     // u32: nature (0..24)
  const SP_EVTOTAL = 0x10;    // u32: total EVs (0..510)
  const SP_HPTYPE = 0x14;     // u32: hidden power type (1..17)
  const SP_HPPWR = 0x18;      // u32: hidden power base power (30..70)
  const SP_CYCLES = 0x1c;     // u32: friendship / egg cycles
  const SP_EVS = 0x20;        // 6 x u8 (0x20..0x25)
  const SP_IVS = 0x28;        // 6 x u8 (0x28..0x2D)
  const SP_STATS = 0x30;      // 6 x u16 (0x30..0x3B)
  const SP_STRBUF = 0x40;     // 40 bytes Gen3 string buffer (0x40..0x67)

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
  a.bl('OpenEvIvOverlay');
  a.ldrLit(0, (sym.taskHandleInputExitAddr | 1) >>> 0);
  a.bx(0);

  a.label('__bx_r7');
  a.bx(7);

  a.flushPool();

  // =========================================================================
  // 2. MODAL TASK: EvIvModalTask(u8 taskId)
  // Waits for A or B button, removes our BG0 overlay window, restores the
  // untouched vanilla BG0 page windows (sMonSummaryScreen->windowIds[0..7]),
  // schedules BG0 VRAM copy, and hands control back to Task_HandleInput.
  // =========================================================================
  a.label('EvIvModalTask');
  a.push(0xf0, true); // push {r4-r7, lr} (20B)
  a.subSp(0x04);      // +4B = 24B (8-byte aligned)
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

  // Remove overlay window stored in gTasks[taskId].data[15] (+0x26)
  a.ldrhImm(6, 5, 0x26);
  a.movReg(0, 6);
  a.callRom(sym.clearWindowTilemap);
  a.movReg(0, 6);
  a.callRom(sym.removeWindow);

  // Restore vanilla BG0 page windows: sMonSummaryScreen->windowIds[0..7] (+0x40CB)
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

  // ScheduleBgCopyTilemapToVram(0)
  a.movImm(0, 0);
  a.callRom(sym.scheduleBgCopyTilemapToVram);

  // Restore gTasks[taskId].func = Task_HandleInput | 1
  a.ldrLit(0, (sym.summaryHandleInput | 1) >>> 0);
  a.strImm(0, 5, 0);

  a.label('ModalReturn');
  a.addSp(0x04);
  a.pop(0xf0, true);
  a.flushPool();

  // =========================================================================
  // 3. HELPERS: DrawStr, FillRect, DivMod, AppendStr
  // =========================================================================

  // DrawStr(r0=winId, r1=(y<<8)|x, r2=colorPtr, r3=strPtr)
  // Calls Emerald AddTextPrinterParameterized4(winId, FONT_SMALL=0, x, y, 0, 0, colorPtr, -1, strPtr)
  a.label('DrawStr');
  a.push(0x90, true); // push {r4, r7, lr} (12B)
  a.subSp(0x14);      // +20B = 32B (8-byte aligned)
  a.movImm(4, 0);
  a.strSp(4, 0x00);   // letterSpacing = 0
  a.strSp(4, 0x04);   // lineSpacing = 0
  a.strSp(2, 0x08);   // colorPtr
  a.movImm(4, 1);
  a.negReg(4, 4);     // -1 = TEXT_SKIP_DRAW
  a.strSp(4, 0x0c);   // speed = -1
  a.strSp(3, 0x10);   // strPtr
  a.lsrImm(3, 1, 8);  // r3 = y
  a.lslImm(2, 1, 24);
  a.lsrImm(2, 2, 24); // r2 = x
  a.movImm(1, 0);     // r1 = FONT_SMALL (0)
  a.callRom(sym.addTextPrinter4);
  a.addSp(0x14);
  a.pop(0x90, true);

  // FillRect(r0=winId, r1=fillColor, r2=(y<<8)|x, r3=(h<<8)|w)
  // Calls FillWindowPixelRect(winId, fillColor, x, y, w, h)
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

  // DivMod(r0=u32 dividend, r1=u32 divisor) -> r0=quotient, r1=remainder
  a.label('DivMod');
  a.push(0x30, true); // push {r4, r5, lr}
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
  // 4. MAIN RENDERER: OpenEvIvOverlay(u8 taskId)
  // =========================================================================
  a.label('OpenEvIvOverlay');
  a.push(0xf0, true); // push {r4-r7, lr} (20B)
  a.subSp(FRAME_SIZE); // +108B = 128B (8-byte aligned)

  a.lslImm(0, 0, 24);
  a.lsrImm(0, 0, 24);
  a.strSp(0, SP_TASKID);

  // PlaySE(SE_SELECT = 5)
  a.movImm(0, 5);
  a.callRom(sym.playSE);

  // r6 = &sMonSummaryScreen->currentMon (base + 0x0C)
  a.ldrLit(0, sym.sMonSummaryScreenPtr);
  a.ldrImm(6, 0, 0);
  a.addImm8(6, 0x0c);

  // GetMonData(&currentMon, MON_DATA_IS_EGG=45, 0)
  a.movReg(0, 6);
  a.movImm(1, 45);
  a.movImm(2, 0);
  a.callRom(sym.getMonData);
  a.strSp(0, SP_ISEGG);

  // GetMonData(&currentMon, MON_DATA_FRIENDSHIP=36, 0) -> Egg Cycles
  a.movReg(0, 6);
  a.movImm(1, 36);
  a.movImm(2, 0);
  a.callRom(sym.getMonData);
  a.strSp(0, SP_CYCLES);

  // Nature = Personality % 25
  a.movReg(0, 6);
  a.movImm(1, 0); // MON_DATA_PERSONALITY
  a.movImm(2, 0);
  a.callRom(sym.getMonData);
  a.movImm(1, 25);
  a.bl('DivMod');
  a.strSp(1, SP_NATURE);

  // Read 6 EVs, 6 IVs, 6 Stats in display order [HP, ATK, DEF, SpA, SpD, SPE]
  a.movImm(4, 0); // i = 0..5
  a.movImm(5, 0); // evTotal = 0

  a.label('ReadStatsLoop');
  // EV
  a.ldrLabel(1, 'TblEvFields');
  a.ldrbReg(1, 1, 4);
  a.movReg(0, 6);
  a.movImm(2, 0);
  a.callRom(sym.getMonData);
  a.addRegSp(2, SP_EVS);
  a.strbReg(0, 2, 4);
  a.addReg(5, 5, 0);

  // IV
  a.ldrLabel(1, 'TblIvFields');
  a.ldrbReg(1, 1, 4);
  a.movReg(0, 6);
  a.movImm(2, 0);
  a.callRom(sym.getMonData);
  a.addRegSp(2, SP_IVS);
  a.strbReg(0, 2, 4);

  // Actual Stat (u16)
  a.ldrLabel(1, 'TblStatFields');
  a.ldrbReg(1, 1, 4);
  a.movReg(0, 6);
  a.movImm(2, 0);
  a.callRom(sym.getMonData);
  a.lslImm(3, 4, 1); // i * 2
  a.addRegSp(2, SP_STATS);
  a.addReg(2, 2, 3);
  a.strhImm(0, 2, 0);

  a.addImm8(4, 1);
  a.cmpImm(4, 6);
  a.bne('ReadStatsLoop');
  a.strSp(5, SP_EVTOTAL);

  // Compute Hidden Power Type & Power from 6 IVs
  // Bit order: [0:HP, 1:ATK, 2:DEF, 3:SPE(idx5), 4:SpA(idx3), 5:SpD(idx4)]
  a.movImm(4, 0); // typeBits
  a.movImm(5, 0); // pwrBits
  a.movImm(6, 0); // k = 0..5

  a.label('HpLoop');
  a.ldrLabel(0, 'TblHpIvOrder');
  a.ldrbReg(1, 0, 6); // ivIndex
  a.addRegSp(0, SP_IVS);
  a.ldrbReg(2, 0, 1); // ivVal

  // Bit 0 -> typeBits
  a.movImm(3, 1);
  a.andReg(3, 2);
  a.lslImm(0, 3, 0); // shift by k via loop or multiply? Use small shift helper!
  a.movReg(1, 6);
  a.bl('ShiftLeft');
  a.orrReg(4, 0);

  // Bit 1 -> pwrBits
  a.lsrImm(0, 2, 1);
  a.movImm(3, 1);
  a.andReg(0, 3);
  a.movReg(1, 6);
  a.bl('ShiftLeft');
  a.orrReg(5, 0);

  a.addImm8(6, 1);
  a.cmpImm(6, 6);
  a.bne('HpLoop');

  // hpType = ((typeBits * 15) / 63) + 1; if >= 9 (TYPE_MYSTERY) hpType += 1
  a.movImm(0, 15);
  a.mulReg(0, 4);
  a.movImm(1, 63);
  a.bl('DivMod');
  a.addImm8(0, 1);
  a.cmpImm(0, 9);
  a.blt('HpTypeStore');
  a.addImm8(0, 1);
  a.label('HpTypeStore');
  a.strSp(0, SP_HPTYPE);

  // hpPower = ((pwrBits * 40) / 63) + 30
  a.movImm(0, 40);
  a.mulReg(0, 5);
  a.movImm(1, 63);
  a.bl('DivMod');
  a.addImm8(0, 30);
  a.strSp(0, SP_HPPWR);
  a.b('AfterPool1');
  a.flushPool();
  a.label('AfterPool1');

  // Load Emerald Card Palette into BG Palette 14 (offset 0xE0, size 0x20)
  a.ldrLabel(0, 'EmeraldCardPalette');
  a.movImm(1, 0xe0);
  a.movImm(2, 0x20);
  a.callRom(sym.loadPalette);

  // Clear vanilla BG0 page windows (windowIds[0..7] at +0x40CB) so no Skills text peeks around card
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

  // Create BG0 overlay window: {bg=0, left=11, top=2, w=19, h=17, pal=14, base=0x250} (152x136 px)
  a.ldrLabel(0, 'EmeraldOverlayWinTemplate');
  a.callRom(sym.addWindow);
  a.lslImm(0, 0, 24);
  a.lsrImm(0, 0, 24);
  a.strSp(0, SP_WINID);
  a.movReg(4, 0); // r4 = winId

  // Fill background with Soft Mint (color 2 -> byte 0x22)
  a.movReg(0, 4);
  a.movImm(1, 0x22);
  a.callRom(sym.fillWindowPixelBuffer);

  // Outer 1px Deep Emerald border (color 15) around 152x136
  // Top border: x=0, y=0, w=152, h=1
  a.movReg(0, 4); a.movImm(1, 15); a.ldrLit(2, 0x0000); a.ldrLit(3, (1 << 8) | 152); a.bl('FillRect');
  // Bottom border: x=0, y=135, w=152, h=1
  a.movReg(0, 4); a.movImm(1, 15); a.ldrLit(2, (135 << 8) | 0); a.ldrLit(3, (1 << 8) | 152); a.bl('FillRect');
  // Left border: x=0, y=0, w=1, h=136
  a.movReg(0, 4); a.movImm(1, 15); a.ldrLit(2, 0x0000); a.ldrLit(3, (136 << 8) | 1); a.bl('FillRect');
  // Right border: x=151, y=0, w=1, h=136
  a.movReg(0, 4); a.movImm(1, 15); a.ldrLit(2, 151); a.ldrLit(3, (136 << 8) | 1); a.bl('FillRect');

  // Header bar (x=1, y=1, w=150, h=15, color 1 Deep Emerald)
  a.movReg(0, 4); a.movImm(1, 1); a.ldrLit(2, (1 << 8) | 1); a.ldrLit(3, (15 << 8) | 150); a.bl('FillRect');

  // Header text labels
  a.movReg(0, 4); a.ldrLit(1, (2 << 8) | 6);   a.ldrLabel(2, 'ColWhiteOnHdr'); a.ldrLabel(3, 'StrHdrStat'); a.bl('DrawStr');
  a.movReg(0, 4); a.ldrLit(1, (2 << 8) | 56);  a.ldrLabel(2, 'ColWhiteOnHdr'); a.ldrLabel(3, 'StrHdrEv');   a.bl('DrawStr');
  a.movReg(0, 4); a.ldrLit(1, (2 << 8) | 92);  a.ldrLabel(2, 'ColWhiteOnHdr'); a.ldrLabel(3, 'StrHdrIv');   a.bl('DrawStr');
  a.movReg(0, 4); a.ldrLit(1, (2 << 8) | 121); a.ldrLabel(2, 'ColWhiteOnHdr'); a.ldrLabel(3, 'StrHdrTot');  a.bl('DrawStr');
  a.b('AfterPool2');
  a.flushPool();
  a.label('AfterPool2');

  // =========================================================================
  // 5. DRAW 6 STAT ROWS (y = 18 + i*13, height = 13px each)
  // =========================================================================
  a.movImm(5, 0); // row i = 0..5

  a.label('DrawRowLoop');
  // r6 = rowY = 18 + i * 13
  a.movImm(0, 13);
  a.mulReg(0, 5);
  a.addImm8(0, 18);
  a.movReg(6, 0);

  // Alternating stripe background on odd rows (i & 1): color 3 (#D3EDE0)
  a.movImm(0, 1);
  a.andReg(0, 5);
  a.cmpImm(0, 0);
  a.beq('RowSkipStripe');
  a.ldrSp(0, SP_WINID);
  a.movImm(1, 3);
  a.lslImm(2, 6, 8);
  a.addImm8(2, 1); // x=1, y=rowY
  a.ldrLit(3, (13 << 8) | 150);
  a.bl('FillRect');
  a.label('RowSkipStripe');

  // Determine Nature modifier for row i (row 0=HP always neutral; rows 1..5 use gNatureStatTable)
  a.movImm(4, 0); // natureMod = 0 (neutral), +1 (boost), -1 (hinder)
  a.cmpImm(5, 0);
  a.beq('RowBadgeDraw');
  a.ldrSp(0, SP_NATURE);
  a.lslImm(1, 0, 2);
  a.addReg(1, 1, 0); // nature * 5
  a.ldrLabel(2, 'TblNatureCol');
  a.ldrbReg(2, 2, 5); // col for row i (0,1,3,4,2)
  a.addReg(1, 1, 2);
  a.ldrLit(0, sym.gNatureStatTable);
  a.ldrsbReg(4, 0, 1); // signed s8: -1, 0, or +1

  a.label('RowBadgeDraw');
  // Draw compact stat pill box (x=4, y=rowY+1, w=38, h=11)
  // Color: 9 (Ruby Red) if +1, 10 (Sapphire Blue) if -1, 4 (Emerald Slate) if 0
  a.movImm(1, 4);
  a.cmpImm(4, 1);
  a.bne('RowBadgeChkNeg');
  a.movImm(1, 9);
  a.b('RowBadgeFill');
  a.label('RowBadgeChkNeg');
  a.cmpImm(4, 0);
  a.beq('RowBadgeFill');
  a.movImm(1, 10);

  a.label('RowBadgeFill');
  a.ldrSp(0, SP_WINID);
  a.movReg(2, 6);
  a.addImm8(2, 1);
  a.lslImm(2, 2, 8);
  a.addImm8(2, 4);
  a.ldrLit(3, (11 << 8) | 38);
  a.bl('FillRect');

  // Draw Stat Name inside pill (white text on badge)
  a.ldrLabel(0, 'TblStatNames');
  a.lslImm(1, 5, 2); // 4-byte fixed stride per name
  a.addReg(3, 0, 1);
  a.ldrSp(0, SP_WINID);
  a.movReg(1, 6);
  a.lslImm(1, 1, 8);
  a.addImm8(1, 8);
  a.ldrLabel(2, 'ColWhiteOnPill');
  a.bl('DrawStr');

  // Check if Egg + Censor enabled
  a.ldrSp(0, SP_ISEGG);
  a.cmpImm(0, 0);
  a.beq('RowNormalVals');
  if (options.censorEggIv) {
    // Egg censored: EV="0", IV="??", TOT="---"
    a.ldrSp(0, SP_WINID);
    a.movReg(1, 6); a.lslImm(1, 1, 8); a.addImm8(1, 62);
    a.ldrLabel(2, 'ColDarkOnCard');
    a.ldrLabel(3, 'StrZero');
    a.bl('DrawStr');

    a.ldrSp(0, SP_WINID);
    a.movReg(1, 6); a.lslImm(1, 1, 8); a.addImm8(1, 93);
    a.ldrLabel(2, 'ColGoldOnCard');
    a.ldrLabel(3, 'StrCensorIv');
    a.bl('DrawStr');

    a.ldrSp(0, SP_WINID);
    a.movReg(1, 6); a.lslImm(1, 1, 8); a.addImm8(1, 122);
    a.ldrLabel(2, 'ColDarkOnCard');
    a.ldrLabel(3, 'StrCensorStat');
    a.bl('DrawStr');
    a.b('RowLoopNext');
  }

  a.label('RowNormalVals');
  // 1) EV value (3 digits right-aligned, x=54)
  a.addRegSp(0, SP_EVS);
  a.ldrbReg(1, 0, 5); // evVal
  a.movReg(4, 1);     // save evVal in r4
  a.addRegSp(0, SP_STRBUF);
  a.movImm(2, 1); // STR_CONV_MODE_RIGHT_ALIGN
  a.movImm(3, 3);
  a.callRom(sym.convertIntToDecimalString);

  a.ldrSp(0, SP_WINID);
  a.movReg(1, 6); a.lslImm(1, 1, 8); a.addImm8(1, 52);
  a.ldrLabel(2, 'ColDarkOnCard');
  a.cmpImm(4, 252);
  a.bccLo('RowDrawEv');
  a.ldrLabel(2, 'ColGreenOnCard'); // Maxed EV (>=252) in Emerald Green!
  a.label('RowDrawEv');
  a.addRegSp(3, SP_STRBUF);
  a.bl('DrawStr');

  // 2) IV value (2 digits right-aligned, x=91)
  a.addRegSp(0, SP_IVS);
  a.ldrbReg(1, 0, 5); // ivVal
  a.movReg(4, 1);     // save ivVal in r4
  a.addRegSp(0, SP_STRBUF);
  a.movImm(2, 1);
  a.movImm(3, 2);
  a.callRom(sym.convertIntToDecimalString);

  a.ldrSp(0, SP_WINID);
  a.movReg(1, 6); a.lslImm(1, 1, 8); a.addImm8(1, 91);
  a.ldrLabel(2, 'ColDarkOnCard');
  a.cmpImm(4, 31);
  a.bne('RowChkIvZero');
  a.ldrLabel(2, 'ColGreenOnCard'); // Perfect 31 IV in Emerald Green!
  a.b('RowDrawIv');
  a.label('RowChkIvZero');
  a.cmpImm(4, 0);
  a.bne('RowDrawIv');
  a.ldrLabel(2, 'ColRedOnCard'); // 0 IV in Ruby Red
  a.label('RowDrawIv');
  a.addRegSp(3, SP_STRBUF);
  a.bl('DrawStr');

  // 3) Actual Stat (3 digits right-aligned, x=122)
  a.lslImm(1, 5, 1);
  a.addRegSp(0, SP_STATS);
  a.addReg(0, 0, 1);
  a.ldrhImm(1, 0, 0);
  a.addRegSp(0, SP_STRBUF);
  a.movImm(2, 1);
  a.movImm(3, 3);
  a.callRom(sym.convertIntToDecimalString);

  a.ldrSp(0, SP_WINID);
  a.movReg(1, 6); a.lslImm(1, 1, 8); a.addImm8(1, 122);
  a.ldrLabel(2, 'ColDarkOnCard');
  a.addRegSp(3, SP_STRBUF);
  a.bl('DrawStr');

  a.label('RowLoopNext');
  a.addImm8(5, 1);
  a.cmpImm(5, 6);
  a.beq('RowsDone');
  a.b('DrawRowLoop');

  a.flushPool();

  a.label('RowsDone');

  // =========================================================================
  // 6. FOOTER: Divider, Nature + Total EVs/510, Hidden Power / Egg Cycles, Hint Bar
  // =========================================================================
  // 1px divider at y=97
  a.ldrSp(0, SP_WINID); a.movImm(1, 13); a.ldrLit(2, (97 << 8) | 4); a.ldrLit(3, (1 << 8) | 144); a.bl('FillRect');

  // Footer Line 1 (y=99): Nature name (left) + EV:xxx/510 (right)
  a.addRegSp(0, SP_STRBUF);
  a.ldrLabel(1, 'StrNatPrefix');
  a.bl('AppendStr');
  // Append native nature name from gNatureNamePointers[nature] (or "???" if censored egg)
  a.ldrSp(1, SP_ISEGG);
  a.cmpImm(1, 0);
  a.beq('FooterAppendNature');
  if (options.censorEggIv) {
    a.ldrLabel(1, 'StrCensorIv');
    a.bl('AppendStr');
    a.b('FooterDrawNature');
  }
  a.label('FooterAppendNature');
  a.ldrSp(2, SP_NATURE);
  a.lslImm(2, 2, 2);
  a.ldrLit(3, sym.gNatureNamePointers);
  a.ldrReg(1, 3, 2);
  a.bl('AppendStr');

  a.label('FooterDrawNature');
  a.ldrSp(0, SP_WINID);
  a.ldrLit(1, (99 << 8) | 5);
  a.ldrLabel(2, 'ColDarkOnCard');
  a.addRegSp(3, SP_STRBUF);
  a.bl('DrawStr');

  // Right side of Line 1 (y=99, x=94): "EV:xxx/510"
  a.addRegSp(0, SP_STRBUF);
  a.ldrLabel(1, 'StrEvTotPrefix');
  a.bl('AppendStr');
  a.ldrSp(1, SP_EVTOTAL);
  a.movImm(2, 0); // left-align
  a.movImm(3, 3);
  a.callRom(sym.convertIntToDecimalString);
  a.ldrLabel(1, 'StrSlash510');
  a.bl('AppendStr');

  a.ldrSp(0, SP_WINID);
  a.ldrLit(1, (99 << 8) | 93);
  a.ldrLabel(2, 'ColDarkOnCard');
  a.ldrSp(4, SP_EVTOTAL);
  a.ldrLit(5, 510);
  a.cmpReg(4, 5);
  a.blt('FooterDrawEvTot');
  a.ldrLabel(2, 'ColGreenOnCard');
  a.label('FooterDrawEvTot');
  a.addRegSp(3, SP_STRBUF);
  a.bl('DrawStr');

  // Footer Line 2 (y=111): If Egg -> "HUEVO · CICLOS: xx", Else -> "PO: <TYPE> <PWR>"
  a.ldrSp(0, SP_ISEGG);
  a.cmpImm(0, 0);
  a.beq('FooterDrawHp');

  // Egg cycles line
  a.addRegSp(0, SP_STRBUF);
  a.ldrLabel(1, 'StrEggCyclesPrefix');
  a.bl('AppendStr');
  a.ldrSp(1, SP_CYCLES);
  a.movImm(2, 0);
  a.movImm(3, 3);
  a.callRom(sym.convertIntToDecimalString);

  a.ldrSp(0, SP_WINID);
  a.ldrLit(1, (111 << 8) | 5);
  a.ldrLabel(2, 'ColGoldOnCard');
  a.addRegSp(3, SP_STRBUF);
  a.bl('DrawStr');
  a.b('FooterDrawBottomBar');

  a.label('FooterDrawHp');
  a.addRegSp(0, SP_STRBUF);
  a.ldrLabel(1, 'StrHpPrefix');
  a.bl('AppendStr');
  // Type name at gTypeNames + hpType * 7
  a.ldrSp(2, SP_HPTYPE);
  a.movImm(3, 7);
  a.mulReg(2, 3);
  a.ldrLit(1, sym.gTypeNames);
  a.addReg(1, 1, 2);
  a.bl('AppendStr');
  a.ldrLabel(1, 'StrSpace');
  a.bl('AppendStr');
  a.ldrSp(1, SP_HPPWR);
  a.movImm(2, 0);
  a.movImm(3, 2);
  a.callRom(sym.convertIntToDecimalString);

  a.ldrSp(0, SP_WINID);
  a.ldrLit(1, (111 << 8) | 5);
  a.ldrLabel(2, 'ColGoldOnCard');
  a.addRegSp(3, SP_STRBUF);
  a.bl('DrawStr');

  a.label('FooterDrawBottomBar');
  // Bottom Emerald Strip (x=1, y=123, w=150, h=12, color 1 Deep Emerald)
  a.ldrSp(0, SP_WINID);
  a.movImm(1, 1);
  a.ldrLit(2, (123 << 8) | 1);
  a.ldrLit(3, (12 << 8) | 150);
  a.bl('FillRect');

  a.ldrSp(0, SP_WINID);
  a.ldrLit(1, (123 << 8) | 22);
  a.ldrLabel(2, 'ColWhiteOnHdr');
  a.ldrLabel(3, 'StrFooterHint');
  a.bl('DrawStr');

  // Commit overlay window to BG0 tilemap & VRAM
  a.ldrSp(4, SP_WINID);
  a.movReg(0, 4);
  a.callRom(sym.putWindowTilemap);
  a.movReg(0, 4);
  a.movImm(1, 3); // COPYWIN_FULL
  a.callRom(sym.copyWindowToVram);
  a.movImm(0, 0);
  a.callRom(sym.scheduleBgCopyTilemapToVram);

  // Store winId in gTasks[taskId].data[15] (+0x26) and switch task func to EvIvModalTask
  a.ldrSp(5, SP_TASKID);
  a.lslImm(0, 5, 2);
  a.addReg(0, 0, 5);
  a.lslImm(0, 0, 3);
  a.ldrLit(1, sym.gTasks);
  a.addReg(5, 0, 1);
  a.strhImm(4, 5, 0x26);
  a.ldrLabel(0, 'EvIvModalTask', true);
  a.strImm(0, 5, 0);

  a.addSp(FRAME_SIZE);
  a.pop(0xf0, true);

  // Tiny helper: ShiftLeft(r0=val, r1=shiftCount) -> r0 = val << shiftCount
  a.label('ShiftLeft');
  a.cmpImm(1, 0);
  a.beq('ShlDone');
  a.label('ShlLoop');
  a.lslImm(0, 0, 1);
  a.subImm8(1, 1);
  a.bne('ShlLoop');
  a.label('ShlDone');
  a.bx(14);

  a.flushPool();

  // =========================================================================
  // 7. STATIC DATA TABLES, PALETTE 14, WINDOW TEMPLATE & STRINGS
  // =========================================================================
  a.align4Data();

  // WindowTemplate: bg=0, left=11, top=2, width=19, height=17, pal=14, baseBlock=0x250
  a.label('EmeraldOverlayWinTemplate');
  a.emit8(0);    // bg
  a.emit8(11);   // tilemapLeft
  a.emit8(2);    // tilemapTop
  a.emit8(19);   // width (152px)
  a.emit8(17);   // height (136px)
  a.emit8(14);   // paletteNum
  a.emit16(0x250); // baseBlock (0x250 + 0x143 = 0x393 < 0x400)

  // Emerald Card Palette 14 (16 BGR555 colors)
  a.label('EmeraldCardPalette');
  const palColors = [
    rgbToBgr555(0, 0, 0),       // 0: Transparent
    rgbToBgr555(24, 77, 61),    // 1: Deep Emerald Header/Footer (#184D3D)
    rgbToBgr555(232, 247, 239), // 2: Soft Mint Card BG (#E8F7EF)
    rgbToBgr555(211, 237, 224), // 3: Alternating Mint Stripe (#D3EDE0)
    rgbToBgr555(43, 122, 98),   // 4: Emerald Pill Badge (#2B7A62)
    rgbToBgr555(255, 255, 255), // 5: White Text
    rgbToBgr555(28, 46, 40),    // 6: Deep Forest Charcoal Text (#1C2E28)
    rgbToBgr555(168, 198, 184), // 7: Soft Sage Text Shadow
    rgbToBgr555(15, 51, 40),    // 8: Deep Jade Text Shadow
    rgbToBgr555(217, 56, 56),   // 9: Ruby Red (+10% Nature / 0 IV)
    rgbToBgr555(37, 99, 235),   // 10: Sapphire Blue (-10% Nature)
    rgbToBgr555(14, 124, 71),   // 11: Vivid Emerald Green (31 IV / Max EV)
    rgbToBgr555(180, 83, 9),    // 12: Warm Amber Gold (Hidden Power / Egg)
    rgbToBgr555(176, 212, 194), // 13: Subtle Divider (#B0D4C2)
    rgbToBgr555(244, 251, 247), // 14: Bright Mint-Cream
    rgbToBgr555(18, 58, 46),    // 15: Outer Border (#123A2E)
  ];
  for (const c of palColors) a.emit16(c);

  // Text Color Triplets: {bgColor, fgColor, shadowColor}
  a.label('ColWhiteOnHdr');  a.emitBytes([0, 5, 8]);
  a.label('ColWhiteOnPill'); a.emitBytes([0, 5, 8]);
  a.label('ColDarkOnCard');  a.emitBytes([0, 6, 7]);
  a.label('ColGreenOnCard'); a.emitBytes([0, 11, 7]);
  a.label('ColRedOnCard');   a.emitBytes([0, 9, 7]);
  a.label('ColGoldOnCard');  a.emitBytes([0, 12, 7]);

  // Field lookup tables in display order [HP, ATK, DEF, SpA, SpD, SPE]
  a.align4Data();
  a.label('TblEvFields');    a.emitBytes([26, 27, 28, 30, 31, 29]);
  a.align4Data();
  a.label('TblIvFields');    a.emitBytes([39, 40, 41, 43, 44, 42]);
  a.align4Data();
  a.label('TblStatFields');  a.emitBytes([58, 59, 60, 62, 63, 61]);
  a.align4Data();
  a.label('TblNatureCol');   a.emitBytes([0, 0, 1, 3, 4, 2]);
  a.align4Data();
  a.label('TblHpIvOrder');   a.emitBytes([0, 1, 2, 5, 3, 4]);

  // Fixed 4-byte stride stat names
  a.align4Data();
  a.label('TblStatNames');
  const statLabels = isSpanish
    ? ['PS ', 'ATQ', 'DEF', 'AtE', 'DfE', 'VEL']
    : ['HP ', 'ATK', 'DEF', 'SpA', 'SpD', 'SPE'];
  for (const lbl of statLabels) {
    const enc = encodeGen3Str(lbl);
    while (enc.length < 4) enc.push(0xff);
    a.emitBytes(enc.slice(0, 4));
  }

  // Localized strings
  a.label('StrHdrStat');        a.emitBytes(encodeGen3Str(isSpanish ? 'ESTAD.' : 'STAT'));
  a.label('StrHdrEv');          a.emitBytes(encodeGen3Str('EV'));
  a.label('StrHdrIv');          a.emitBytes(encodeGen3Str('IV'));
  a.label('StrHdrTot');         a.emitBytes(encodeGen3Str(isSpanish ? 'TOT' : 'TOT'));
  a.label('StrZero');           a.emitBytes(encodeGen3Str('0'));
  a.label('StrCensorIv');       a.emitBytes(encodeGen3Str('??'));
  a.label('StrCensorStat');     a.emitBytes(encodeGen3Str('---'));
  a.label('StrNatPrefix');      a.emitBytes(encodeGen3Str('NAT: '));
  a.label('StrEvTotPrefix');    a.emitBytes(encodeGen3Str('EV:'));
  a.label('StrSlash510');       a.emitBytes(encodeGen3Str('/510'));
  a.label('StrHpPrefix');       a.emitBytes(encodeGen3Str(isSpanish ? 'PO: ' : 'HP: '));
  a.label('StrSpace');          a.emitBytes(encodeGen3Str(' '));
  a.label('StrEggCyclesPrefix');
  a.emitBytes(encodeGen3Str(isSpanish ? 'HUEVO  CICLOS: ' : 'EGG  CYCLES: '));
  a.label('StrFooterHint');
  a.emitBytes(encodeGen3Str(isSpanish ? '[A/B] VOLVER AL RESUMEN' : '[A/B] BACK TO SUMMARY'));

  const evIvPayload = a.finalize();

  // Copy original ROM cleanly
  const patchedRom = new Uint8Array(analysis.romBytes);
  const verificationLog: string[] = [];

  // Write EV-IV payload
  patchedRom.set(evIvPayload, payloadFileOff);
  let cursorAddr = ((baseAddr + evIvPayload.length + 15) & ~15) >>> 0;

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
    `[OK] Emerald EV-IV payload (${evIvPayload.length} bytes) @ ${formatHex(baseAddr)}`
  );
  verificationLog.push(
    `[OK] Button A Hook (10 bytes) @ ${formatHex(sym.buttonAHookAddr)} -> ${formatHex(entryThumb)}`
  );
  verificationLog.push(
    `[OK] Egg IV Censor: ${options.censorEggIv ? 'ON (?? + Egg Cycles)' : 'OFF (Full IVs)'}`
  );

  // Optional Module 2: Reusable Repels (B2W2 prompt)
  if (options.enableReusableRepel && analysis.repelSymbols.ready) {
    const repelBuild = buildReusableRepelModule(
      analysis.repelSymbols,
      cursorAddr,
      isSpanish
    );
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
    patchedRom.set(wcBuild.payloadBytes, cursorAddr - 0x08000000);
    patchedRom.set(wcBuild.hookBytes, wcBuild.hookFileOffset);
    verificationLog.push(
      `[OK] Auto-RTC Wall Clock (${wcBuild.payloadBytes.length} bytes) @ ${formatHex(cursorAddr)} | Hook @ ${formatHex(wcBuild.hookAddr)}`
    );
    cursorAddr = ((cursorAddr + wcBuild.payloadBytes.length + 15) & ~15) >>> 0;
  }

  const totalPayloadSize = cursorAddr - baseAddr;
  const originalCrc32 = analysis.header.crc32;
  const patchedCrc32 = computeCrc32(patchedRom);
  const ipsPatch = generateIpsPatch(analysis.romBytes, patchedRom);

  const cleanBase = analysis.header.fileName.replace(/\.(gba|bin)$/i, '');
  const outputFileName = `${cleanBase}_EV-IV_${options.target}.gba`;

  return {
    patchedRom,
    ipsPatch,
    payloadSize: totalPayloadSize,
    payloadAddress: baseAddr,
    hookAddress: sym.buttonAHookAddr,
    originalCrc32,
    patchedCrc32,
    outputFileName,
    verificationLog,
  };
}
