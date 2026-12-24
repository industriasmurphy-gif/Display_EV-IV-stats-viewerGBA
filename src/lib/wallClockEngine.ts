/**
 * Dynamic Wall Clock & RTC Pre-Fill Module for Pokémon Ruby & Sapphire (pokeruby: AXVS, AXVE, AXPS, AXPE)
 *
 * Architecture:
 *  - Dynamically locates `RtcCalcLocalTime()` + `gLocalTime` in rtc.o by exact Thumb-1 structural
 *    signature, and locates the exact 22-byte `10:00 AM` initialization block inside
 *    `CB2_StartWallClock()` in wallclock.o.
 *  - Replaces that 22-byte block with a Thumb-1 trampoline into free space that:
 *      1) Initializes vanilla 10:00 AM defaults (tMoveDir=0, tCheckOnly=0, etc.)
 *      2) Calls RtcCalcLocalTime() to read the emulator / console real-time clock into gLocalTime
 *      3) Validates range (0..23h, 0..59m) and detects dead battery / disabled RTC (sRtcDummy =
 *         2000-01-01 00:00:00 -> days <= 1 && 00:00:00), keeping 10:00 AM safely if RTC is off
 *      4) Writes exact tHours, tMinutes, tMinuteHandAngle (m*6), tPeriod (AM/PM), and
 *         tHourHandAngle ((h%12)*30 + (m/10)*5) before CB2_StartWallClock creates the clock sprites.
 */

import { disassembleThumb } from './thumbDisassembler';

export interface WallClockSymbols {
  ready: boolean;
  startWallClockInitAddr: number;
  startWallClockResumeAddr: number;
  rtcCalcLocalTimeAddr: number;
  gLocalTimeAddr: number;
  diagnosticNote: string;
}

export interface WallClockBuildResult {
  payloadBytes: Uint8Array;
  hookAddr: number;
  hookFileOffset: number;
  hookBytes: Uint8Array;
  entryGbaAddr: number;
}

export interface WallClockDissectionReport {
  symbols: WallClockSymbols;
  sNumDaysInMonthsAddr: number;
  rtcModuleCenter: number;
  diagnosticLines: string[];
}

export type WallClockEngineMode = 'pokeruby' | 'pokeemerald';

// Exact 22-byte 10:00 AM task-data initialization sequence inside CB2_StartWallClock (verified across AXVS, AXVE, AXPS, AXPE)
const START_WALLCLOCK_10AM_PATTERN_RUBY = [
  0x00, 0x22, // mov r2, #0x00
  0x0a, 0x21, // mov r1, #0x0A (10 hours)
  0x81, 0x81, // strh r1, [r0, #0x0C] (tHours)
  0xc2, 0x81, // strh r2, [r0, #0x0E] (tMinutes)
  0x02, 0x82, // strh r2, [r0, #0x10] (tMoveDir)
  0x42, 0x82, // strh r2, [r0, #0x12] (tPeriod = AM)
  0x82, 0x82, // strh r2, [r0, #0x14] (tCheckOnly)
  0x02, 0x81, // strh r2, [r0, #0x08] (tMinuteHandAngle = 0)
  0x96, 0x21, // mov r1, #0x96 (150)
  0x49, 0x00, // lsl r1, r1, #1 (300 deg)
  0x41, 0x81, // strh r1, [r0, #0x0A] (tHourHandAngle)
];

// Exact 22-byte 10:00 AM task-data initialization sequence inside CB2_StartWallClock (verified across BPES & BPEE)
const START_WALLCLOCK_10AM_PATTERN_EMERALD = [
  0x0a, 0x21, // mov r1, #0x0A (10 hours)
  0x81, 0x81, // strh r1, [r0, #0x0C] (tHours)
  0x42, 0x46, // mov r2, r8 (0)
  0xc2, 0x81, // strh r2, [r0, #0x0E] (tMinutes)
  0x02, 0x82, // strh r2, [r0, #0x10] (tMoveDir)
  0x42, 0x82, // strh r2, [r0, #0x12] (tPeriod = AM)
  0x82, 0x82, // strh r2, [r0, #0x14] (tCheckOnly)
  0x02, 0x81, // strh r2, [r0, #0x08] (tMinuteHandAngle = 0)
  0x96, 0x21, // mov r1, #0x96 (150)
  0x49, 0x00, // lsl r1, r1, #1 (300 deg)
  0x41, 0x81, // strh r1, [r0, #0x0A] (tHourHandAngle)
];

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

function readLdrPcLiteral(bytes: Uint8Array, insOff: number): number | null {
  const hw = readU16(bytes, insOff);
  if ((hw & 0xf800) !== 0x4800) return null;
  const imm8 = hw & 0xff;
  const pcAligned = (insOff + 4) & ~3;
  const poolOff = pcAligned + imm8 * 4;
  if (poolOff < 0 || poolOff + 4 > bytes.length) return null;
  return readU32(bytes, poolOff);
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

function fmtHex(addr: number): string {
  return `0x${(addr >>> 0).toString(16).toUpperCase().padStart(8, '0')}`;
}

/**
 * Dynamically scans any clean pokeruby (AXVS/AXVE/AXPS/AXPE) or pokeemerald (BPES/BPEE) ROM for:
 *  - RtcCalcLocalTime() + gLocalTime (in rtc.o)
 *  - CB2_StartWallClock() 10:00 AM initialization block (in wallclock.o)
 */
export function scanWallClockSymbols(
  bytes: Uint8Array,
  engine: WallClockEngineMode = 'pokeruby'
): WallClockSymbols {
  let rtcCalcLocalTimeAddr = 0;
  let gLocalTimeAddr = 0;

  if (engine === 'pokeemerald') {
    // In pokeemerald (verified BPES & BPEE):
    //   push {r4, lr}            (B510)
    //   ldr r4, =sRtc            (4Cxx)
    //   mov r0, r4               (1C20)
    //   bl RtcGetInfo            (Fxxx Fxxx)
    //   ldr r1, =gLocalTime      (49xx)
    //   ldr r0, =gSaveBlock2Ptr  (48xx)
    //   ldr r2, [r0, #0]         (6802)
    //   add r2, #0x98            (3298)
    //   mov r0, r4               (1C20)
    //   bl RtcCalcTimeDifference (Fxxx Fxxx)
    //   pop {r4}                 (BC10)
    const rtcScanEnd = Math.min(bytes.length - 0x30, 0x060000);
    for (let p = 0x018000; p < rtcScanEnd; p += 2) {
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

      const sRtcPtr = readLdrPcLiteral(bytes, p + 2);
      const localTimePtr = readLdrPcLiteral(bytes, p + 10);
      const sb2Ptr = readLdrPcLiteral(bytes, p + 12);

      if (
        sRtcPtr &&
        sRtcPtr >= 0x03000000 &&
        sRtcPtr < 0x03007f00 &&
        localTimePtr &&
        localTimePtr >= 0x03000000 &&
        localTimePtr < 0x03007f00 &&
        localTimePtr !== sRtcPtr &&
        sb2Ptr &&
        sb2Ptr >= 0x03005000 &&
        sb2Ptr < 0x03007f00
      ) {
        rtcCalcLocalTimeAddr = (0x08000000 + p) >>> 0;
        gLocalTimeAddr = localTimePtr >>> 0;
        break;
      }
    }
  } else {
    // 1. pokeruby RtcCalcLocalTime() in 0x002000..0x025000:
    //    push {r4, lr}; ldr r4, =sRtc; mov r0, r4; bl RtcGetInfo;
    //    ldr r1, =gLocalTime; ldr r2, =localTimeOffset; mov r0, r4; bl RtcCalcTimeDifference;
    //    pop {r4}; pop {r0}; bx r0
    const rtcScanEnd = Math.min(bytes.length - 0x28, 0x025000);
    for (let p = 0x002000; p < rtcScanEnd; p += 2) {
      if (readU16(bytes, p) !== 0xb510) continue; // push {r4, lr}
      if ((readU16(bytes, p + 2) & 0xff00) !== 0x4c00) continue; // ldr r4, [pc, #imm]
      if (readU16(bytes, p + 4) !== 0x1c20) continue; // mov r0, r4
      const bl1 = decodeBlTarget(bytes, p + 6);
      if (!bl1) continue;
      if ((readU16(bytes, p + 10) & 0xff00) !== 0x4900) continue; // ldr r1, [pc, #imm]
      if ((readU16(bytes, p + 12) & 0xff00) !== 0x4a00) continue; // ldr r2, [pc, #imm]
      if (readU16(bytes, p + 14) !== 0x1c20) continue; // mov r0, r4
      const bl2 = decodeBlTarget(bytes, p + 16);
      if (!bl2 || bl2 === bl1) continue;
      if (readU16(bytes, p + 20) !== 0xbc10) continue; // pop {r4}

      const sRtcPtr = readLdrPcLiteral(bytes, p + 2);
      const localTimePtr = readLdrPcLiteral(bytes, p + 10);
      const offsetPtr = readLdrPcLiteral(bytes, p + 12);

      if (
        sRtcPtr &&
        sRtcPtr >= 0x03000000 &&
        sRtcPtr < 0x03007f00 &&
        localTimePtr &&
        localTimePtr >= 0x03000000 &&
        localTimePtr < 0x03007f00 &&
        localTimePtr !== sRtcPtr &&
        offsetPtr &&
        offsetPtr >= 0x02020000 &&
        offsetPtr < 0x02040000
      ) {
        rtcCalcLocalTimeAddr = (0x08000000 + p) >>> 0;
        gLocalTimeAddr = localTimePtr >>> 0;
        break;
      }
    }
  }

  // 2. Locate exact 22-byte 10:00 AM init block inside CB2_StartWallClock
  const initPat =
    engine === 'pokeemerald'
      ? START_WALLCLOCK_10AM_PATTERN_EMERALD
      : START_WALLCLOCK_10AM_PATTERN_RUBY;
  let initOff = findPattern(bytes, initPat, 0x0c0000, Math.min(bytes.length, 0x1a0000), 2);
  if (initOff < 0) {
    initOff = findPattern(bytes, initPat, 0x040000, Math.min(bytes.length, 0x220000), 2);
  }

  const startWallClockInitAddr = initOff >= 0 ? (0x08000000 + initOff) >>> 0 : 0;
  const startWallClockResumeAddr = initOff >= 0 ? (startWallClockInitAddr + initPat.length) >>> 0 : 0;

  const ready = Boolean(rtcCalcLocalTimeAddr && gLocalTimeAddr && startWallClockInitAddr);
  const diagnosticNote = ready
    ? `WallClockInit=${fmtHex(startWallClockInitAddr)} Resume=${fmtHex(startWallClockResumeAddr)} RtcCalcLocalTime=${fmtHex(rtcCalcLocalTimeAddr)} gLocalTime=${fmtHex(gLocalTimeAddr)}`
    : `Incompleto (WallClockInit=${startWallClockInitAddr ? fmtHex(startWallClockInitAddr) : 'N/A'}, RtcCalcLocalTime=${rtcCalcLocalTimeAddr ? fmtHex(rtcCalcLocalTimeAddr) : 'N/A'})`;

  return {
    ready,
    startWallClockInitAddr,
    startWallClockResumeAddr,
    rtcCalcLocalTimeAddr,
    gLocalTimeAddr,
    diagnosticNote,
  };
}

/**
 * Produces concise WallClock & RTC verification lines for the diagnostic .txt report.
 */
export function scanWallClockDissection(
  bytes: Uint8Array,
  gTasksAddr: number,
  engine: WallClockEngineMode = 'pokeruby'
): WallClockDissectionReport {
  const symbols = scanWallClockSymbols(bytes, engine);
  const lines: string[] = [
    `=== WALLCLOCK & RTC ENGINE (${engine}) ===`,
    `WallClockRtc: ${symbols.ready ? `READY (${symbols.diagnosticNote})` : `NOT READY (${symbols.diagnosticNote})`}`,
  ];

  // Locate sNumDaysInMonths for reference
  const months = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const pat32: number[] = [];
  for (const m of months) pat32.push(m, 0, 0, 0);
  const monthsOff = findPattern(bytes, pat32, 0x080000, bytes.length, 4);
  const sNumDaysInMonthsAddr = monthsOff >= 0 ? (0x08000000 + monthsOff) >>> 0 : 0;

  const symMap = new Map<number, string>();
  if (gTasksAddr) symMap.set(gTasksAddr, 'gTasks');
  if (symbols.gLocalTimeAddr) symMap.set(symbols.gLocalTimeAddr, 'gLocalTime');
  if (symbols.rtcCalcLocalTimeAddr) symMap.set(symbols.rtcCalcLocalTimeAddr, 'RtcCalcLocalTime');

  if (symbols.startWallClockInitAddr) {
    const off = symbols.startWallClockInitAddr - 0x08000000;
    if (off >= 0 && off + 24 <= bytes.length) {
      lines.push('', `--- WallClock 10:00 AM Patch Site (${fmtHex(symbols.startWallClockInitAddr)}) ---`);
      for (const ins of disassembleThumb(bytes, off, 12, symMap)) {
        lines.push(`  ${fmtHex(ins.address)}  ${ins.rawHex.padEnd(9)}  ${ins.mnemonic} ${ins.operands}`);
      }
    }
  }

  return {
    symbols,
    sNumDaysInMonthsAddr,
    rtcModuleCenter: symbols.rtcCalcLocalTimeAddr,
    diagnosticLines: lines,
  };
}

class MiniWallClockAssembler {
  private buf: number[] = [];
  private labels = new Map<string, number>();
  private branchFixups: Array<{ off: number; label: string; kind: 'b' | 'bcc' | 'bl'; cond?: number }> = [];
  private ldrFixups: Array<{ insOff: number; reg: number; val: number }> = [];

  constructor(private readonly baseAddr: number) {}

  label(name: string): this {
    this.labels.set(name, this.buf.length);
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

  ldrLit(reg: number, val: number): this {
    this.ldrFixups.push({ insOff: this.buf.length, reg, val: val >>> 0 });
    this.emit16(0x4800 | ((reg & 7) << 8));
    return this;
  }

  b(label: string): this {
    this.branchFixups.push({ off: this.buf.length, label, kind: 'b' });
    this.emit16(0xe000);
    return this;
  }

  bCond(cond: number, label: string): this {
    this.branchFixups.push({ off: this.buf.length, label, kind: 'bcc', cond });
    this.emit16(0xd000 | ((cond & 0xf) << 8));
    return this;
  }

  bl(label: string): this {
    this.branchFixups.push({ off: this.buf.length, label, kind: 'bl' });
    this.emit16(0xf000);
    this.emit16(0xf800);
    return this;
  }

  finalize(): Uint8Array {
    // Flush literal pool (4-byte aligned)
    if (this.ldrFixups.length > 0) {
      while ((this.buf.length & 3) !== 0) this.emit16(0x46c0);
      for (const f of this.ldrFixups) {
        const poolOff = this.buf.length;
        this.emit32(f.val);
        const pcAligned = (f.insOff + 4) & ~3;
        const disp = poolOff - pcAligned;
        if (disp < 0 || disp > 1020 || (disp & 3) !== 0) {
          throw new Error(`WallClock literal pool fuera de rango (${disp})`);
        }
        const ins = 0x4800 | ((f.reg & 7) << 8) | (disp >>> 2);
        this.buf[f.insOff] = ins & 0xff;
        this.buf[f.insOff + 1] = (ins >>> 8) & 0xff;
      }
    }

    for (const bf of this.branchFixups) {
      const targetOff = this.labels.get(bf.label);
      if (targetOff === undefined) throw new Error(`Etiqueta no definida en WallClock: ${bf.label}`);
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

    while ((this.buf.length & 3) !== 0) this.buf.push(0);
    return new Uint8Array(this.buf);
  }
}

/**
 * Builds the Thumb-1 Auto-RTC Wall Clock module payload and 22-byte replacement trampoline
 * for CB2_StartWallClock().
 */
export function buildWallClockRtcModule(
  sym: WallClockSymbols,
  payloadGbaAddr: number
): WallClockBuildResult {
  if (!sym.ready) {
    throw new Error('Los símbolos del reloj RTC no se verificaron en esta ROM.');
  }
  if ((payloadGbaAddr & 3) !== 0) {
    throw new Error('payloadGbaAddr del módulo de Reloj RTC debe estar alineado a 4 bytes.');
  }

  const a = new MiniWallClockAssembler(payloadGbaAddr);

  a.label('Hook_InitWallClockFromRtc');
  a.emit16(0xb430); // push {r4, r5} (8 bytes, keeps SP 8-byte aligned)
  a.emit16(0x1c04); // mov r4, r0 (&gTasks[taskId])

  // 1) Vanilla defaults: 10:00 AM, moveDir=0, period=AM, checkOnly=0, minAngle=0, hourAngle=300
  a.emit16(0x2200); // mov r2, #0
  a.emit16(0x210a); // mov r1, #10
  a.emit16(0x81a1); // strh r1, [r4, #0x0C] (tHours = 10)
  a.emit16(0x81e2); // strh r2, [r4, #0x0E] (tMinutes = 0)
  a.emit16(0x8222); // strh r2, [r4, #0x10] (tMoveDir = 0)
  a.emit16(0x8262); // strh r2, [r4, #0x12] (tPeriod = 0 AM)
  a.emit16(0x82a2); // strh r2, [r4, #0x14] (tCheckOnly = 0)
  a.emit16(0x8122); // strh r2, [r4, #0x08] (tMinuteHandAngle = 0)
  a.emit16(0x2196); // mov r1, #150
  a.emit16(0x0049); // lsl r1, r1, #1 (300)
  a.emit16(0x8161); // strh r1, [r4, #0x0A] (tHourHandAngle = 300)

  // 2) Query emulator / console RTC via native RtcCalcLocalTime()
  a.bl('CallRtcCalcLocalTime');

  // 3) Read gLocalTime (days=+0 s16, hours=+2 s8, minutes=+3 s8, seconds=+4 s8)
  a.ldrLit(5, sym.gLocalTimeAddr);
  a.emit16(0x2002); // mov r0, #2
  a.emit16(0x5629); // ldsb r1, [r5, r0] (hours)
  a.emit16(0x2003); // mov r0, #3
  a.emit16(0x562a); // ldsb r2, [r5, r0] (minutes)

  // Validate 0 <= hours <= 23 and 0 <= minutes <= 59
  a.emit16(0x2900); // cmp r1, #0
  a.bCond(0xb, 'DoneFallback'); // blt
  a.emit16(0x2917); // cmp r1, #23
  a.bCond(0xc, 'DoneFallback'); // bgt
  a.emit16(0x2a00); // cmp r2, #0
  a.bCond(0xb, 'DoneFallback'); // blt
  a.emit16(0x2a3b); // cmp r2, #59
  a.bCond(0xc, 'DoneFallback'); // bgt

  // Reject inactive RTC / dead battery (sRtcDummy = 2000-01-01 00:00:00 -> days <= 1 && 00:00:00)
  a.emit16(0x2000); // mov r0, #0
  a.emit16(0x5e2b); // ldsh r3, [r5, r0] (days)
  a.emit16(0x2b01); // cmp r3, #1
  a.bCond(0xc, 'ApplyRtcTime'); // bgt (days >= 2 -> active RTC!)
  a.emit16(0x2900); // cmp r1, #0
  a.bCond(0x1, 'ApplyRtcTime'); // bne
  a.emit16(0x2a00); // cmp r2, #0
  a.bCond(0x1, 'ApplyRtcTime'); // bne
  a.emit16(0x7928); // ldrb r0, [r5, #4] (seconds)
  a.emit16(0x2800); // cmp r0, #0
  a.bCond(0x0, 'DoneFallback'); // beq -> keep vanilla 10:00 AM

  // 4) Apply real RTC time to wall clock task fields
  a.label('ApplyRtcTime');
  a.emit16(0x81a1); // strh r1, [r4, #0x0C] (tHours)
  a.emit16(0x81e2); // strh r2, [r4, #0x0E] (tMinutes)

  // tMinuteHandAngle = minutes * 6 = ((minutes << 1) + minutes) << 1
  a.emit16(0x0050); // lsl r0, r2, #1
  a.emit16(0x1880); // add r0, r0, r2
  a.emit16(0x0040); // lsl r0, r0, #1
  a.emit16(0x8120); // strh r0, [r4, #0x08] (tMinuteHandAngle)

  // tPeriod = (hours >= 12) ? 1 : 0; r1 = hours % 12
  a.emit16(0x2000); // mov r0, #0 (AM)
  a.emit16(0x290c); // cmp r1, #12
  a.bCond(0xb, 'StorePeriod'); // blt
  a.emit16(0x390c); // sub r1, #12
  a.emit16(0x2001); // mov r0, #1 (PM)

  a.label('StorePeriod');
  a.emit16(0x8260); // strh r0, [r4, #0x12] (tPeriod)

  // r3 = (hours % 12) * 30 = ((r1 << 4) - r1) << 1
  a.emit16(0x010b); // lsl r3, r1, #4
  a.emit16(0x1a5b); // sub r3, r3, r1
  a.emit16(0x005b); // lsl r3, r3, #1

  // r0 = (minutes / 10) * 5
  a.emit16(0x2000); // mov r0, #0
  a.emit16(0x1c11); // mov r1, r2 (minutes)
  a.label('Div10Loop');
  a.emit16(0x290a); // cmp r1, #10
  a.bCond(0xb, 'Div10Done'); // blt
  a.emit16(0x390a); // sub r1, #10
  a.emit16(0x3005); // add r0, #5
  a.b('Div10Loop');

  a.label('Div10Done');
  a.emit16(0x181b); // add r3, r3, r0
  a.emit16(0x8163); // strh r3, [r4, #0x0A] (tHourHandAngle)

  a.label('DoneFallback');
  a.emit16(0xbc30); // pop {r4, r5}
  a.ldrLit(3, (sym.startWallClockResumeAddr | 1) >>> 0);
  a.emit16(0x4718); // bx r3

  // Far-call veneer preserving LR so RtcCalcLocalTime returns directly to our hook
  a.label('CallRtcCalcLocalTime');
  a.ldrLit(3, (sym.rtcCalcLocalTimeAddr | 1) >>> 0);
  a.emit16(0x4718); // bx r3

  const payloadBytes = a.finalize();
  const entryThumb = (payloadGbaAddr | 1) >>> 0;

  // Build exact 22-byte replacement at startWallClockInitAddr (trampoline + clean NOP padding)
  const hookBytes = new Uint8Array(START_WALLCLOCK_10AM_PATTERN_RUBY.length);
  let pos = 0;
  if ((sym.startWallClockInitAddr & 2) !== 0) {
    hookBytes[pos++] = 0xc0;
    hookBytes[pos++] = 0x46; // nop for 4-byte literal alignment
  }
  hookBytes[pos++] = 0x00;
  hookBytes[pos++] = 0x4b; // ldr r3, [pc, #0]
  hookBytes[pos++] = 0x18;
  hookBytes[pos++] = 0x47; // bx r3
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
    hookAddr: sym.startWallClockInitAddr,
    hookFileOffset: sym.startWallClockInitAddr - 0x08000000,
    hookBytes,
    entryGbaAddr: payloadGbaAddr,
  };
}
