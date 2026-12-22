/**
 * ARM7TDMI Thumb-1 Disassembler for GBA ROMs (0x08000000+ ROM space)
 */

export interface ThumbInstruction {
  address: number;
  rawHex: string;
  size: 2 | 4;
  mnemonic: string;
  operands: string;
  comment?: string;
}

const COND_CODES = [
  'eq', 'ne', 'cs', 'cc', 'mi', 'pl', 'vs', 'vc',
  'hi', 'ls', 'ge', 'lt', 'gt', 'le', 'al', 'nv',
];

const ALU_OPS = [
  'and', 'eor', 'lsl', 'lsr', 'asr', 'adc', 'sbc', 'ror',
  'tst', 'neg', 'cmp', 'cmn', 'orr', 'mul', 'bic', 'mvn',
];

function hex(n: number, pad = 2): string {
  return (n >>> 0).toString(16).toUpperCase().padStart(pad, '0');
}

function regName(r: number): string {
  if (r === 13) return 'sp';
  if (r === 14) return 'lr';
  if (r === 15) return 'pc';
  return `r${r}`;
}

function formatRegList(mask: number, extraReg?: string): string {
  const parts: string[] = [];
  let i = 0;
  while (i < 8) {
    if (mask & (1 << i)) {
      const start = i;
      while (i + 1 < 8 && (mask & (1 << (i + 1)))) i++;
      if (i > start) {
        parts.push(`r${start}-r${i}`);
      } else {
        parts.push(`r${start}`);
      }
    }
    i++;
  }
  if (extraReg) parts.push(extraReg);
  return `{${parts.join(', ')}}`;
}

function readU16(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readU32(bytes: Uint8Array, offset: number): number {
  return (
    bytes[offset] |
    (bytes[offset + 1] << 8) |
    (bytes[offset + 2] << 16) |
    (bytes[offset + 3] << 24)
  ) >>> 0;
}

function signExtend(val: number, bits: number): number {
  const shift = 32 - bits;
  return (val << shift) >> shift;
}

export function disassembleThumb(
  rom: Uint8Array,
  fileOffset: number,
  instructionCount = 32,
  knownSymbols?: Map<number, string>
): ThumbInstruction[] {
  const results: ThumbInstruction[] = [];
  let offset = fileOffset & ~1;

  for (let count = 0; count < instructionCount && offset + 1 < rom.length; count++) {
    const addr = (0x08000000 + offset) >>> 0;
    const hw = readU16(rom, offset);

    // Format 19: Long branch with link (32-bit BL pair)
    if ((hw & 0xf800) === 0xf000 && offset + 3 < rom.length) {
      const hw2 = readU16(rom, offset + 2);
      if ((hw2 & 0xf800) === 0xf800) {
        const hi = signExtend(hw & 0x7ff, 11) << 12;
        const lo = (hw2 & 0x7ff) << 1;
        const target = (addr + 4 + hi + lo) >>> 0;
        const sym = knownSymbols?.get(target) ?? knownSymbols?.get(target & ~1);
        results.push({
          address: addr,
          rawHex: `${hex(hw, 4)} ${hex(hw2, 4)}`,
          size: 4,
          mnemonic: 'bl',
          operands: `0x${hex(target, 8)}`,
          comment: sym ? `call ${sym}` : undefined,
        });
        offset += 4;
        continue;
      }
    }

    const rawHex = hex(hw, 4);
    let mnemonic = '.hword';
    let operands = `0x${rawHex}`;
    let comment: string | undefined;

    // Format 1: Move shifted register (LSL, LSR, ASR)
    if ((hw & 0xe000) === 0x0000 && (hw & 0x1800) !== 0x1800) {
      const op = (hw >> 11) & 3;
      const imm5 = (hw >> 6) & 0x1f;
      const rs = (hw >> 3) & 7;
      const rd = hw & 7;
      mnemonic = ['lsl', 'lsr', 'asr'][op];
      operands = `r${rd}, r${rs}, #0x${hex(imm5, 1)}`;
    }
    // Format 2: Add / Subtract
    else if ((hw & 0xf800) === 0x1800) {
      const isImm = (hw >> 10) & 1;
      const isSub = (hw >> 9) & 1;
      const rnOrImm = (hw >> 6) & 7;
      const rs = (hw >> 3) & 7;
      const rd = hw & 7;
      mnemonic = isSub ? 'sub' : 'add';
      operands = isImm
        ? `r${rd}, r${rs}, #${rnOrImm}`
        : `r${rd}, r${rs}, r${rnOrImm}`;
    }
    // Format 3: Move / Compare / Add / Subtract immediate
    else if ((hw & 0xe000) === 0x2000) {
      const op = (hw >> 11) & 3;
      const rd = (hw >> 8) & 7;
      const imm8 = hw & 0xff;
      mnemonic = ['mov', 'cmp', 'add', 'sub'][op];
      operands = `r${rd}, #0x${hex(imm8, 2)}`;
      if (op === 0 && imm8 >= 0x1a && imm8 <= 0x3f) {
        const monDataLabels: Record<number, string> = {
          0x1a: 'MON_DATA_HP_EV (26)',
          0x1b: 'MON_DATA_ATK_EV (27)',
          0x1c: 'MON_DATA_DEF_EV (28)',
          0x1d: 'MON_DATA_SPEED_EV (29)',
          0x1e: 'MON_DATA_SPATK_EV (30)',
          0x1f: 'MON_DATA_SPDEF_EV (31)',
          0x27: 'MON_DATA_HP_IV (39)',
          0x28: 'MON_DATA_ATK_IV (40)',
          0x29: 'MON_DATA_DEF_IV (41)',
          0x2a: 'MON_DATA_SPEED_IV (42)',
          0x2b: 'MON_DATA_SPATK_IV (43)',
          0x2c: 'MON_DATA_SPDEF_IV (44)',
          0x2d: 'MON_DATA_IS_EGG (45)',
          0x38: 'MON_DATA_LEVEL (56)',
          0x39: 'MON_DATA_HP (57)',
          0x3a: 'MON_DATA_MAX_HP (58)',
          0x3b: 'MON_DATA_ATK (59)',
          0x3c: 'MON_DATA_DEF (60)',
          0x3d: 'MON_DATA_SPEED (61)',
          0x3e: 'MON_DATA_SPATK (62)',
          0x3f: 'MON_DATA_SPDEF (63)',
        };
        if (monDataLabels[imm8]) {
          comment = monDataLabels[imm8];
        }
      }
    }
    // Format 4: ALU operations
    else if ((hw & 0xfc00) === 0x4000) {
      const op = (hw >> 6) & 0xf;
      const rs = (hw >> 3) & 7;
      const rd = hw & 7;
      mnemonic = ALU_OPS[op];
      operands = `r${rd}, r${rs}`;
    }
    // Format 5: Hi register operations / Branch exchange
    else if ((hw & 0xfc00) === 0x4400) {
      const op = (hw >> 8) & 3;
      const h1 = (hw >> 7) & 1;
      const h2 = (hw >> 6) & 1;
      const rs = ((hw >> 3) & 7) | (h2 << 3);
      const rd = (hw & 7) | (h1 << 3);
      if (op === 3) {
        mnemonic = 'bx';
        operands = regName(rs);
      } else {
        mnemonic = ['add', 'cmp', 'mov'][op];
        operands = `${regName(rd)}, ${regName(rs)}`;
      }
    }
    // Format 6: PC-relative load
    else if ((hw & 0xf800) === 0x4800) {
      const rd = (hw >> 8) & 7;
      const imm = (hw & 0xff) << 2;
      const poolAddr = ((addr + 4) & ~3) + imm;
      const poolFileOff = poolAddr - 0x08000000;
      mnemonic = 'ldr';
      operands = `r${rd}, [pc, #0x${hex(imm, 2)}]`;
      if (poolFileOff >= 0 && poolFileOff + 4 <= rom.length) {
        const val = readU32(rom, poolFileOff);
        const sym = knownSymbols?.get(val) ?? knownSymbols?.get(val & ~1);
        comment = `=0x${hex(val, 8)}${sym ? ` (${sym})` : ''}`;
      }
    }
    // Format 7 & 8: Load/store with register offset
    else if ((hw & 0xf000) === 0x5000) {
      const ro = (hw >> 6) & 7;
      const rb = (hw >> 3) & 7;
      const rd = hw & 7;
      const op = (hw >> 9) & 7;
      const table = ['str', 'strh', 'strb', 'ldsb', 'ldr', 'ldrh', 'ldrb', 'ldsh'];
      mnemonic = table[op];
      operands = `r${rd}, [r${rb}, r${ro}]`;
    }
    // Format 9: Load/store with immediate offset
    else if ((hw & 0xe000) === 0x6000) {
      const isByte = (hw >> 12) & 1;
      const isLoad = (hw >> 11) & 1;
      const imm5 = (hw >> 6) & 0x1f;
      const rb = (hw >> 3) & 7;
      const rd = hw & 7;
      const offsetVal = isByte ? imm5 : imm5 << 2;
      mnemonic = (isLoad ? 'ldr' : 'str') + (isByte ? 'b' : '');
      operands = `r${rd}, [r${rb}, #0x${hex(offsetVal, 1)}]`;
    }
    // Format 10: Load/store halfword
    else if ((hw & 0xf000) === 0x8000) {
      const isLoad = (hw >> 11) & 1;
      const imm5 = ((hw >> 6) & 0x1f) << 1;
      const rb = (hw >> 3) & 7;
      const rd = hw & 7;
      mnemonic = isLoad ? 'ldrh' : 'strh';
      operands = `r${rd}, [r${rb}, #0x${hex(imm5, 1)}]`;
    }
    // Format 11: SP-relative load/store
    else if ((hw & 0xf000) === 0x9000) {
      const isLoad = (hw >> 11) & 1;
      const rd = (hw >> 8) & 7;
      const imm = (hw & 0xff) << 2;
      mnemonic = isLoad ? 'ldr' : 'str';
      operands = `r${rd}, [sp, #0x${hex(imm, 2)}]`;
    }
    // Format 12: Load address
    else if ((hw & 0xf000) === 0xa000) {
      const isSp = (hw >> 11) & 1;
      const rd = (hw >> 8) & 7;
      const imm = (hw & 0xff) << 2;
      mnemonic = 'add';
      operands = `r${rd}, ${isSp ? 'sp' : 'pc'}, #0x${hex(imm, 2)}`;
    }
    // Format 13: Add offset to stack pointer
    else if ((hw & 0xff00) === 0xb000) {
      const isSub = (hw >> 7) & 1;
      const imm = (hw & 0x7f) << 2;
      mnemonic = isSub ? 'sub' : 'add';
      operands = `sp, #0x${hex(imm, 2)}`;
    }
    // Format 14: Push / Pop registers
    else if ((hw & 0xf600) === 0xb400) {
      const isPop = (hw >> 11) & 1;
      const rBit = (hw >> 8) & 1;
      const mask = hw & 0xff;
      mnemonic = isPop ? 'pop' : 'push';
      operands = formatRegList(mask, rBit ? (isPop ? 'pc' : 'lr') : undefined);
    }
    // Format 15: Multiple load/store
    else if ((hw & 0xf000) === 0xc000) {
      const isLoad = (hw >> 11) & 1;
      const rb = (hw >> 8) & 7;
      const mask = hw & 0xff;
      mnemonic = isLoad ? 'ldmia' : 'stmia';
      operands = `r${rb}!, ${formatRegList(mask)}`;
    }
    // Format 16 & 17: Conditional branch & SWI
    else if ((hw & 0xf000) === 0xd000) {
      const cond = (hw >> 8) & 0xf;
      const imm8 = hw & 0xff;
      if (cond === 0xf) {
        mnemonic = 'swi';
        operands = `#0x${hex(imm8, 2)}`;
      } else {
        const rel = signExtend(imm8, 8) << 1;
        const target = (addr + 4 + rel) >>> 0;
        mnemonic = `b${COND_CODES[cond]}`;
        operands = `0x${hex(target, 8)}`;
      }
    }
    // Format 18: Unconditional branch
    else if ((hw & 0xf800) === 0xe000) {
      const rel = signExtend(hw & 0x7ff, 11) << 1;
      const target = (addr + 4 + rel) >>> 0;
      mnemonic = 'b';
      operands = `0x${hex(target, 8)}`;
    }

    results.push({
      address: addr,
      rawHex,
      size: 2,
      mnemonic,
      operands,
      comment,
    });
    offset += 2;
  }

  return results;
}
