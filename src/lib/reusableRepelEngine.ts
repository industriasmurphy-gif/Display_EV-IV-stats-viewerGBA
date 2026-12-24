/**
 * Dynamic Gen 3 Reusable Repel Scanner & Native Script/Thumb-1 Module Builder
 * Works cleanly on BOTH pokeruby (AXVS, AXVE, AXPS, AXPE) and pokefirered (BPGS, BPGE).
 *
 * Architecture:
 *  - Dynamically locates UpdateRepelCounter() by structural binary signature:
 *    loads VAR_REPEL_STEP_COUNT (0x4021 pokeruby / 0x4020 pokefirered), calls VarGet & VarSet,
 *    and passes EventScript_RepelWoreOff (0x0F 0x00 <textPtr> 0x09 <std> 0x02) to ScriptContext1_SetupScript.
 *  - Replaces UpdateRepelCounter() with a clean Thumb-1 hook that records the last used Repel
 *    type (from initial step count 250/200/100 into unused persistent save var 0x40FE) and launches
 *    a 100% native Gen 3 Event Script when steps hit 0.
 *  - The native Event Script checks the same Repel type first, falls back to the next available
 *    Repel in the bag (Repel -> Super Repel -> Max Repel), shows a compact warning "[!]" dialog
 *    with the native floating YES/NO window (MSGBOX_YESNO = callstd 0x05), and on YES removes 1
 *    unit, refills steps (100/200/250), and plays SE_REPEL (0x0029). If the bag has no repels,
 *    it jumps straight to the original vanilla EventScript_RepelWoreOff.
 */

export type RepelEngineKind = 'pokeruby' | 'pokefirered';

export interface RepelEngineSymbols {
  ready: boolean;
  engine: RepelEngineKind;
  varRepelStepCount: number;
  varLastRepel: number;
  updateRepelCounterAddr: number;
  varGetAddr: number;
  varSetAddr: number;
  scriptContextSetupAddr: number;
  vanillaRepelScriptAddr: number;
  diagnosticNote: string;
}

export interface ReusableRepelBuildResult {
  payloadBytes: Uint8Array;
  hookAddr: number;
  hookFileOffset: number;
  hookBytes: Uint8Array;
  entryGbaAddr: number;
  scriptGbaAddr: number;
}

const ITEM_SUPER_REPEL = 83; // 0x53 -> 200 steps (verified Gen 3 items.h)
const ITEM_MAX_REPEL = 84;   // 0x54 -> 250 steps (verified Gen 3 items.h)
const ITEM_REPEL = 86;       // 0x56 -> 100 steps (verified Gen 3 items.h)
const VAR_LAST_REPEL = 0x40fe; // Unused persistent save var in both pokeruby & pokefirered
const VAR_RESULT = 0x800d;
const SE_REPEL = 0x0029; // 41 = SE_REPEL / SE_TU_SAA in both pokeruby & pokefirered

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

function readLdrPcLiteral(bytes: Uint8Array, insOff: number): { poolAddr: number; val: number } | null {
  const hw = readU16(bytes, insOff);
  if ((hw & 0xf800) !== 0x4800) return null;
  const imm8 = hw & 0xff;
  const pcAligned = (insOff + 4) & ~3;
  const poolOff = pcAligned + imm8 * 4;
  if (poolOff < 0 || poolOff + 4 > bytes.length) return null;
  return {
    poolAddr: (0x08000000 + poolOff) >>> 0,
    val: readU32(bytes, poolOff),
  };
}

function isValidGen3DialogText(bytes: Uint8Array, textGbaAddr: number): boolean {
  if (textGbaAddr < 0x08040000 || textGbaAddr >= 0x08000000 + bytes.length - 8) return false;
  const off = textGbaAddr - 0x08000000;
  let letters = 0;
  for (let i = 0; i < 128 && off + i < bytes.length; i++) {
    const b = bytes[off + i];
    if (b === 0xff) {
      return i >= 8 && letters >= 6;
    }
    if (b >= 0xbb && b <= 0xee) letters++;
  }
  return false;
}

function isVanillaRepelWoreOffScript(bytes: Uint8Array, scriptGbaAddr: number): boolean {
  if (scriptGbaAddr < 0x08040000 || scriptGbaAddr >= 0x08000000 + bytes.length - 12) return false;
  let off = scriptGbaAddr - 0x08000000;

  // Optional leading lockall (0x69) or lock (0x6A)
  if (bytes[off] === 0x69 || bytes[off] === 0x6a) off++;

  // Must start with loadword 0, textPtr (0x0F 0x00 <u32>)
  if (bytes[off] !== 0x0f || bytes[off + 1] !== 0x00) return false;
  const textPtr = readU32(bytes, off + 2);
  if (!isValidGen3DialogText(bytes, textPtr)) return false;

  // Followed by callstd (0x09) + msgbox type (0x02..0x06, typically MSGBOX_SIGN = 0x03)
  if (bytes[off + 6] !== 0x09) return false;
  const stdType = bytes[off + 7];
  if (stdType < 0x02 || stdType > 0x06) return false;

  // Followed by optional wait/close/release opcodes and end (0x02)
  let tail = off + 8;
  for (let steps = 0; steps < 4 && tail < bytes.length; steps++) {
    const b = bytes[tail];
    if (b === 0x02) return true;
    if (b === 0x66 || b === 0x67 || b === 0x68 || b === 0x6b || b === 0x6c) {
      tail++;
      continue;
    }
    break;
  }
  return bytes[tail] === 0x02;
}

function fmtHex(addr: number): string {
  return `0x${(addr >>> 0).toString(16).toUpperCase().padStart(8, '0')}`;
}

/**
 * Dynamically scans any clean pokeruby or pokefirered ROM for UpdateRepelCounter()
 * and resolves VarGet, VarSet, ScriptContext1_SetupScript, and EventScript_RepelWoreOff.
 */
export function scanRepelEngineSymbols(
  bytes: Uint8Array,
  engine: RepelEngineKind
): RepelEngineSymbols {
  const varRepelStepCount = engine === 'pokeruby' ? 0x4021 : 0x4020;

  const empty: RepelEngineSymbols = {
    ready: false,
    engine,
    varRepelStepCount,
    varLastRepel: VAR_LAST_REPEL,
    updateRepelCounterAddr: 0,
    varGetAddr: 0,
    varSetAddr: 0,
    scriptContextSetupAddr: 0,
    vanillaRepelScriptAddr: 0,
    diagnosticNote: 'UpdateRepelCounter no localizado en esta ROM',
  };

  const scanStart = 0x038000;
  const scanEnd = Math.min(bytes.length - 0x80, 0x0e0000);

  for (let fnOff = scanStart; fnOff < scanEnd; fnOff += 2) {
    const pro = readU16(bytes, fnOff);
    // UpdateRepelCounter always starts with push {..., lr} (0xB5xx)
    if ((pro & 0xff00) !== 0xb500) continue;

    let loadedRepelVarAt = -1;
    let detectedRepelVar = varRepelStepCount;
    const blCalls: Array<{ off: number; target: number }> = [];
    let scriptLit: { insOff: number; scriptAddr: number } | null = null;
    let bodyEnd = fnOff + 0x90;

    for (let cur = fnOff + 2; cur < fnOff + 0x90 && cur + 2 <= bytes.length; cur += 2) {
      const hw = readU16(bytes, cur);

      // Check for BL (32-bit Thumb instruction)
      const blT = decodeBlTarget(bytes, cur);
      if (blT !== null) {
        blCalls.push({ off: cur, target: blT });
        cur += 2; // advance past second halfword
        continue;
      }

      // Check for LDR rX, [pc, #imm]
      if ((hw & 0xf800) === 0x4800) {
        const lit = readLdrPcLiteral(bytes, cur);
        if (lit) {
          if ((lit.val === 0x4020 || lit.val === 0x4021) && loadedRepelVarAt === -1) {
            loadedRepelVarAt = cur;
            detectedRepelVar = lit.val;
          } else if (
            !scriptLit &&
            isVanillaRepelWoreOffScript(bytes, lit.val)
          ) {
            scriptLit = { insOff: cur, scriptAddr: lit.val };
          }
        }
      }

      // Also support shifted immediate construction of 0x4020 / 0x4021 in any registers rS -> rD:
      //   mov rS, #0x40; lsl rD, rS, #8; add rD, #0x20/#0x21
      //   mov rS, #0x80; lsl rD, rS, #7; add rD, #0x20/#0x21
      if (loadedRepelVarAt === -1 && (hw & 0xf800) === 0x2000 && cur + 6 <= bytes.length) {
        const srcReg = (hw >>> 8) & 7;
        const imm = hw & 0xff;
        const hw2 = readU16(bytes, cur + 2);
        const hw3 = readU16(bytes, cur + 4);
        const dstReg = hw2 & 7;
        const is40Shift8 = imm === 0x40 && (hw2 & 0xfff8) === (0x0200 | (srcReg << 3));
        const is80Shift7 = imm === 0x80 && (hw2 & 0xfff8) === (0x01c0 | (srcReg << 3));
        if ((is40Shift8 || is80Shift7) && (hw3 & 0xff00) === (0x3000 | (dstReg << 8))) {
          const lo = hw3 & 0xff;
          if (lo === 0x20 || lo === 0x21) {
            loadedRepelVarAt = cur;
            detectedRepelVar = 0x4000 | lo;
          }
        }
      }

      // Stop if we reach the start of the next function (push {..., lr})
      if (cur >= fnOff + 0x18 && (hw & 0xff00) === 0xb500) {
        bodyEnd = cur;
        break;
      }

      // Stop on return only AFTER we've already seen the script literal
      if (scriptLit && ((hw & 0xff00) === 0xbd00 || (hw & 0xff87) === 0x4700)) {
        bodyEnd = cur + 2;
        break;
      }
    }

    if (loadedRepelVarAt === -1 || !scriptLit || blCalls.length < 3) continue;
    // Need at least 12 bytes of function body before epilogue for safe trampoline
    if (bodyEnd - fnOff < 0x18) continue;

    // Identify VarGet (first BL after loading varRepelStepCount), VarSet (next BL nearby in ROM),
    // and ScriptContext1_SetupScript (first BL after loading EventScript_RepelWoreOff).
    let varGetAddr = 0;
    let varSetAddr = 0;
    let scriptContextSetupAddr = 0;

    for (let i = 0; i < blCalls.length; i++) {
      if (!varGetAddr && blCalls[i].off > loadedRepelVarAt) {
        varGetAddr = blCalls[i].target;
        continue;
      }
      if (varGetAddr && !varSetAddr && blCalls[i].off < scriptLit.insOff) {
        if (
          blCalls[i].target !== varGetAddr &&
          Math.abs(blCalls[i].target - varGetAddr) <= 0x800
        ) {
          varSetAddr = blCalls[i].target;
        }
      }
      if (blCalls[i].off > scriptLit.insOff && !scriptContextSetupAddr) {
        scriptContextSetupAddr = blCalls[i].target;
        break;
      }
    }

    if (varGetAddr && varSetAddr && scriptContextSetupAddr) {
      const fnAddr = (0x08000000 + fnOff) >>> 0;
      return {
        ready: true,
        engine,
        varRepelStepCount: detectedRepelVar,
        varLastRepel: VAR_LAST_REPEL,
        updateRepelCounterAddr: fnAddr,
        varGetAddr,
        varSetAddr,
        scriptContextSetupAddr,
        vanillaRepelScriptAddr: scriptLit.scriptAddr,
        diagnosticNote: `UpdateRepel=${fmtHex(fnAddr)} Var=${fmtHex(detectedRepelVar)} VarGet=${fmtHex(varGetAddr)} VarSet=${fmtHex(varSetAddr)} SetupScript=${fmtHex(scriptContextSetupAddr)} VanillaScript=${fmtHex(scriptLit.scriptAddr)}`,
      };
    }
  }

  return empty;
}

// Gen 3 GBA dialogue character encoding (with Spanish accents & inverted punctuation)
const GEN3_DIALOG_MAP: Record<string, number> = {
  ' ': 0x00,
  '0': 0xa1, '1': 0xa2, '2': 0xa3, '3': 0xa4, '4': 0xa5,
  '5': 0xa6, '6': 0xa7, '7': 0xa8, '8': 0xa9, '9': 0xaa,
  '!': 0xab, '?': 0xac, '.': 0xad, '-': 0xae, "'": 0xb4,
  '¿': 0x51, '¡': 0x52, '(': 0x5c, ')': 0x5d, '[': 0x5c, ']': 0x5d,
  'ó': 0x23, 'á': 0x17, 'é': 0x1b, 'í': 0x1f, 'ú': 0x27,
  '\n': 0xfe,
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

/**
 * Encodes a warning dialog string with red "[!]" prefix using Gen 3 text color control codes:
 *   0xFC 0x01 0x04 = TEXT_COLOR_RED
 *   0xFC 0x01 0x02 = TEXT_COLOR_DARK_GRAY
 */
function encodeRepelWarningDialog(bodyText: string): number[] {
  const out: number[] = [
    0xfc, 0x01, 0x04, // {COLOR RED}
    0x5c, 0xab, 0x5d, // (!) / [!] warning badge in crisp red
    0xfc, 0x01, 0x02, // {COLOR DARK_GRAY}
    0x00,             // space
  ];
  for (const ch of bodyText) {
    out.push(GEN3_DIALOG_MAP[ch] ?? 0x00);
  }
  out.push(0xff);
  return out;
}

class MiniThumbAndScriptBuilder {
  private buf: number[] = [];
  private labels = new Map<string, number>();
  private branchFixups: Array<{ off: number; label: string; kind: 'b' | 'bcc' | 'bl'; cond?: number }> = [];
  private ldrFixups: Array<{ insOff: number; reg: number; val?: number; label?: string; thumb?: boolean }> = [];
  private ptr32Fixups: Array<{ off: number; label: string }> = [];

  constructor(private readonly baseAddr: number) {}

  get pc(): number {
    return (this.baseAddr + this.buf.length) >>> 0;
  }

  get size(): number {
    return this.buf.length;
  }

  label(name: string): this {
    this.labels.set(name, this.buf.length);
    return this;
  }

  emit8(v: number): this {
    this.buf.push(v & 0xff);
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

  emitBytes(arr: number[]): this {
    for (const b of arr) this.buf.push(b & 0xff);
    return this;
  }

  emitPtrLabel(label: string): this {
    this.ptr32Fixups.push({ off: this.buf.length, label });
    this.emit32(0);
    return this;
  }

  align4Data(): this {
    while ((this.buf.length & 3) !== 0) this.buf.push(0);
    return this;
  }

  ldrLit(reg: number, val: number): this {
    this.ldrFixups.push({ insOff: this.buf.length, reg, val: val >>> 0 });
    this.emit16(0x4800 | ((reg & 7) << 8));
    return this;
  }

  ldrLabel(reg: number, label: string, thumb = false): this {
    this.ldrFixups.push({ insOff: this.buf.length, reg, label, thumb });
    this.emit16(0x4800 | ((reg & 7) << 8));
    return this;
  }

  b(label: string): this {
    this.branchFixups.push({ off: this.buf.length, label, kind: 'b' });
    this.emit16(0xe000);
    return this;
  }

  beq(label: string): this {
    this.branchFixups.push({ off: this.buf.length, label, kind: 'bcc', cond: 0 });
    this.emit16(0xd000);
    return this;
  }

  bne(label: string): this {
    this.branchFixups.push({ off: this.buf.length, label, kind: 'bcc', cond: 1 });
    this.emit16(0xd100);
    return this;
  }

  bl(label: string): this {
    this.branchFixups.push({ off: this.buf.length, label, kind: 'bl' });
    this.emit16(0xf000);
    this.emit16(0xf800);
    return this;
  }

  flushPool(): this {
    if (this.ldrFixups.length === 0) return this;
    while ((this.buf.length & 3) !== 0) this.emit16(0x46c0); // nop
    for (const f of this.ldrFixups) {
      const poolOff = this.buf.length;
      if (f.label !== undefined) {
        this.ptr32Fixups.push({ off: poolOff, label: f.label });
        this.emit32(f.thumb ? 1 : 0);
      } else {
        this.emit32(f.val ?? 0);
      }
      const pcAligned = (f.insOff + 4) & ~3;
      const disp = poolOff - pcAligned;
      if (disp < 0 || disp > 1020 || (disp & 3) !== 0) {
        throw new Error(`Repel literal pool fuera de rango (${disp})`);
      }
      const ins = 0x4800 | ((f.reg & 7) << 8) | (disp >>> 2);
      this.buf[f.insOff] = ins & 0xff;
      this.buf[f.insOff + 1] = (ins >>> 8) & 0xff;
    }
    this.ldrFixups = [];
    return this;
  }

  finalize(): Uint8Array {
    this.flushPool();

    for (const bf of this.branchFixups) {
      const targetOff = this.labels.get(bf.label);
      if (targetOff === undefined) throw new Error(`Etiqueta no definida en Repel: ${bf.label}`);
      const delta = targetOff - (bf.off + 4);
      if (bf.kind === 'b') {
        if (delta < -2048 || delta > 2046 || (delta & 1) !== 0) {
          throw new Error(`Salto B fuera de rango en Repel (${bf.label})`);
        }
        const ins = 0xe000 | ((delta >>> 1) & 0x07ff);
        this.buf[bf.off] = ins & 0xff;
        this.buf[bf.off + 1] = (ins >>> 8) & 0xff;
      } else if (bf.kind === 'bcc') {
        if (delta < -256 || delta > 254 || (delta & 1) !== 0) {
          throw new Error(`Salto Bcc fuera de rango en Repel (${bf.label})`);
        }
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

    for (const pf of this.ptr32Fixups) {
      const targetOff = this.labels.get(pf.label);
      if (targetOff === undefined) throw new Error(`Puntero de etiqueta no definido en Repel: ${pf.label}`);
      const thumbBit = this.buf[pf.off] & 1;
      const addr = ((this.baseAddr + targetOff) | thumbBit) >>> 0;
      this.buf[pf.off] = addr & 0xff;
      this.buf[pf.off + 1] = (addr >>> 8) & 0xff;
      this.buf[pf.off + 2] = (addr >>> 16) & 0xff;
      this.buf[pf.off + 3] = (addr >>> 24) & 0xff;
    }

    return new Uint8Array(this.buf);
  }

  getLabelGbaAddr(name: string): number {
    const off = this.labels.get(name);
    if (off === undefined) throw new Error(`Etiqueta Repel faltante: ${name}`);
    return (this.baseAddr + off) >>> 0;
  }
}

/**
 * Builds the complete Reusable Repel payload (Thumb-1 UpdateRepelCounter hook +
 * native Gen 3 Event Script + localized warning Yes/No strings) and trampoline hook bytes.
 */
export function buildReusableRepelModule(
  sym: RepelEngineSymbols,
  payloadGbaAddr: number,
  isES: boolean
): ReusableRepelBuildResult {
  if (!sym.ready) {
    throw new Error('Los símbolos del sistema de Repelentes no se verificaron en esta ROM.');
  }
  if ((payloadGbaAddr & 3) !== 0) {
    throw new Error('payloadGbaAddr del módulo de Repelente debe estar alineado a 4 bytes.');
  }

  const b = new MiniThumbAndScriptBuilder(payloadGbaAddr);

  // =========================================================================
  // 1. THUMB-1 HOOK: Hook_UpdateRepelCounter()
  // =========================================================================
  b.label('Hook_UpdateRepelCounter');
  b.emit16(0xb5f0); // push {r4, r5, r6, r7, lr}
  b.ldrLit(5, sym.varRepelStepCount); // r5 = VAR_REPEL_STEP_COUNT (0x4021 / 0x4020)
  b.ldrLit(6, sym.varLastRepel);      // r6 = VAR_LAST_REPEL (0x40FE)

  // r4 = u16 steps = VarGet(VAR_REPEL_STEP_COUNT)
  b.emit16(0x1c28); // mov r0, r5 (adds r0, r5, #0)
  b.bl('CallVarGet');
  b.emit16(0x0404); // lsl r4, r0, #16
  b.emit16(0x0c24); // lsr r4, r4, #16
  b.emit16(0x2c00); // cmp r4, #0
  b.beq('RetFalse');

  // If VAR_LAST_REPEL == 0, detect which repel was just used from initial step count (250/200/100)
  b.emit16(0x1c30); // mov r0, r6
  b.bl('CallVarGet');
  b.emit16(0x0400); // lsl r0, r0, #16
  b.emit16(0x0c00); // lsr r0, r0, #16
  b.emit16(0x2800); // cmp r0, #0
  b.bne('DecSteps');

  b.emit16(0x2cfa); // cmp r4, #250 (Max Repel)
  b.bne('Chk200');
  b.emit16(0x2100 | ITEM_MAX_REPEL); // mov r1, #84
  b.b('SaveLast');

  b.label('Chk200');
  b.emit16(0x2cc8); // cmp r4, #200 (Super Repel)
  b.bne('Chk100');
  b.emit16(0x2100 | ITEM_SUPER_REPEL); // mov r1, #83
  b.b('SaveLast');

  b.label('Chk100');
  b.emit16(0x2c64); // cmp r4, #100 (Repel)
  b.bne('DecSteps');
  b.emit16(0x2100 | ITEM_REPEL); // mov r1, #86

  b.label('SaveLast');
  b.emit16(0x1c30); // mov r0, r6
  b.bl('CallVarSet');

  // steps--; VarSet(VAR_REPEL_STEP_COUNT, steps)
  b.label('DecSteps');
  b.emit16(0x3c01); // sub r4, #1
  b.emit16(0x1c28); // mov r0, r5
  b.emit16(0x1c21); // mov r1, r4
  b.bl('CallVarSet');
  b.emit16(0x2c00); // cmp r4, #0
  b.bne('RetFalse');

  // Steps just reached 0 -> trigger our native Reusable Repel Event Script!
  b.ldrLabel(0, 'ReusableRepelScript', false);
  b.bl('CallSetupScript');
  b.emit16(0x2001); // mov r0, #1 (TRUE)
  b.emit16(0xbdf0); // pop {r4, r5, r6, r7, pc}

  b.label('RetFalse');
  b.emit16(0x2000); // mov r0, #0 (FALSE)
  b.emit16(0xbdf0); // pop {r4, r5, r6, r7, pc}

  // Far-call veneers (preserve LR so ROM function returns right back to caller)
  b.label('CallVarGet');
  b.ldrLit(7, (sym.varGetAddr | 1) >>> 0);
  b.emit16(0x4738); // bx r7

  b.label('CallVarSet');
  b.ldrLit(7, (sym.varSetAddr | 1) >>> 0);
  b.emit16(0x4738); // bx r7

  b.label('CallSetupScript');
  b.ldrLit(7, (sym.scriptContextSetupAddr | 1) >>> 0);
  b.emit16(0x4738); // bx r7

  b.flushPool();

  // =========================================================================
  // 2. NATIVE GEN 3 EVENT SCRIPT: ReusableRepelScript
  //    Tries last used repel first; if out, falls back to Repel -> Super -> Max.
  //    If bag has 0 repels, resets VAR_LAST_REPEL and jumps to original vanilla script.
  // =========================================================================
  b.align4Data();
  b.label('ReusableRepelScript');

  const emitCompare = (varId: number, val: number) => {
    b.emit8(0x21).emit16(varId).emit16(val);
  };
  const emitGotoIf = (cond: 1 | 5, label: string) => {
    b.emit8(0x06).emit8(cond).emitPtrLabel(label);
  };
  const emitGotoLabel = (label: string) => {
    b.emit8(0x05).emitPtrLabel(label);
  };
  const emitCheckItem = (itemId: number, qty = 1) => {
    b.emit8(0x47).emit16(itemId).emit16(qty);
  };
  const emitRemoveItem = (itemId: number, qty = 1) => {
    b.emit8(0x45).emit16(itemId).emit16(qty);
  };
  const emitSetVar = (varId: number, val: number) => {
    b.emit8(0x16).emit16(varId).emit16(val);
  };

  // --- Step 1: Prefer the same repel type that just ran out ---
  emitCompare(sym.varLastRepel, ITEM_MAX_REPEL);
  emitGotoIf(5, 'ChkLastSuper');
  emitCheckItem(ITEM_MAX_REPEL, 1);
  emitCompare(VAR_RESULT, 1);
  emitGotoIf(1, 'AskMax');

  b.label('ChkLastSuper');
  emitCompare(sym.varLastRepel, ITEM_SUPER_REPEL);
  emitGotoIf(5, 'ChkLastRepel');
  emitCheckItem(ITEM_SUPER_REPEL, 1);
  emitCompare(VAR_RESULT, 1);
  emitGotoIf(1, 'AskSuper');

  b.label('ChkLastRepel');
  emitCompare(sym.varLastRepel, ITEM_REPEL);
  emitGotoIf(5, 'FallbackNextAvailable');
  emitCheckItem(ITEM_REPEL, 1);
  emitCompare(VAR_RESULT, 1);
  emitGotoIf(1, 'AskRepel');

  // --- Step 2: Same type ran out -> pick next available in bag (Repel -> Super -> Max) ---
  b.label('FallbackNextAvailable');
  emitCheckItem(ITEM_REPEL, 1);
  emitCompare(VAR_RESULT, 1);
  emitGotoIf(1, 'AskRepel');

  emitCheckItem(ITEM_SUPER_REPEL, 1);
  emitCompare(VAR_RESULT, 1);
  emitGotoIf(1, 'AskSuper');

  emitCheckItem(ITEM_MAX_REPEL, 1);
  emitCompare(VAR_RESULT, 1);
  emitGotoIf(1, 'AskMax');

  // --- Step 3: Bag has zero repels -> clear VAR_LAST_REPEL and run vanilla message ---
  emitSetVar(sym.varLastRepel, 0);
  b.emit8(0x05).emit32(sym.vanillaRepelScriptAddr >>> 0); // goto vanillaRepelScriptAddr

  // --- Prompt & Apply helper blocks (each shows "[!] ..." + small native YES/NO window) ---
  const emitAskBlock = (
    blockLabel: string,
    textLabel: string,
    itemId: number,
    steps: number
  ) => {
    b.label(blockLabel);
    b.emit8(0x69); // lockall
    b.emit8(0x0f).emit8(0x00).emitPtrLabel(textLabel); // loadword 0, textPtr
    b.emit8(0x09).emit8(0x05); // callstd MSGBOX_YESNO (small floating YES/NO window!)
    emitCompare(VAR_RESULT, 1); // YES == 1
    emitGotoIf(5, 'Declined');
    emitRemoveItem(itemId, 1);
    emitSetVar(sym.varRepelStepCount, steps);
    emitSetVar(sym.varLastRepel, itemId);
    emitGotoLabel('ApplyDone');
  };

  emitAskBlock('AskRepel', 'TextAskRepel', ITEM_REPEL, 100);
  emitAskBlock('AskSuper', 'TextAskSuper', ITEM_SUPER_REPEL, 200);
  emitAskBlock('AskMax', 'TextAskMax', ITEM_MAX_REPEL, 250);

  b.label('ApplyDone');
  b.emit8(0x2f).emit16(SE_REPEL); // playse SE_REPEL
  b.emit8(0x30);                  // waitse
  b.emit8(0x68);                  // closemessage
  b.emit8(0x6b);                  // releaseall
  b.emit8(0x02);                  // end

  b.label('Declined');
  emitSetVar(sym.varLastRepel, 0);
  b.emit8(0x68); // closemessage
  b.emit8(0x6b); // releaseall
  b.emit8(0x02); // end

  // =========================================================================
  // 3. LOCALIZED WARNING DIALOG STRINGS (Red "[!]" + Yes/No prompt)
  // =========================================================================
  b.label('TextAskRepel');
  b.emitBytes(
    encodeRepelWarningDialog(
      isES
        ? 'Se acabó el Repelente.\n¿Usar otro REPELENTE?'
        : "REPEL's effect wore off.\nUse another REPEL?"
    )
  );

  b.label('TextAskSuper');
  b.emitBytes(
    encodeRepelWarningDialog(
      isES
        ? 'Se acabó el Repelente.\n¿Usar SUPERREPEL?'
        : "REPEL's effect wore off.\nUse a SUPER REPEL?"
    )
  );

  b.label('TextAskMax');
  b.emitBytes(
    encodeRepelWarningDialog(
      isES
        ? 'Se acabó el Repelente.\n¿Usar MAXIRREPEL?'
        : "REPEL's effect wore off.\nUse a MAX REPEL?"
    )
  );

  b.align4Data();
  const payloadBytes = b.finalize();

  const entryGbaAddr = b.getLabelGbaAddr('Hook_UpdateRepelCounter');
  const scriptGbaAddr = b.getLabelGbaAddr('ReusableRepelScript');
  const entryThumb = (entryGbaAddr | 1) >>> 0;

  // Build alignment-safe Thumb-1 trampoline for UpdateRepelCounter entry point (uses scratch r3)
  let hookBytes: Uint8Array;
  if ((sym.updateRepelCounterAddr & 2) === 0) {
    // 4-byte aligned (8 bytes): ldr r3, [pc, #0]; bx r3; .word entryThumb
    hookBytes = new Uint8Array([
      0x00, 0x4b,
      0x18, 0x47,
      entryThumb & 0xff,
      (entryThumb >>> 8) & 0xff,
      (entryThumb >>> 16) & 0xff,
      (entryThumb >>> 24) & 0xff,
    ]);
  } else {
    // 2-byte aligned (10 bytes): nop; ldr r3, [pc, #0]; bx r3; .word entryThumb
    hookBytes = new Uint8Array([
      0xc0, 0x46,
      0x00, 0x4b,
      0x18, 0x47,
      entryThumb & 0xff,
      (entryThumb >>> 8) & 0xff,
      (entryThumb >>> 16) & 0xff,
      (entryThumb >>> 24) & 0xff,
    ]);
  }

  return {
    payloadBytes,
    hookAddr: sym.updateRepelCounterAddr,
    hookFileOffset: sym.updateRepelCounterAddr - 0x08000000,
    hookBytes,
    entryGbaAddr,
    scriptGbaAddr,
  };
}
