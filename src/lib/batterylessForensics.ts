/**
 * Read-Only Batteryless & Save-System Forensic Analyzer for GBA Pokémon Gen 3 ROMs
 *
 * Strictly read-only (never mutates `rom`). Appends a structured diagnostic block to
 * the `.txt` dissection report so two `.gba` dumps (e.g. factory batteryless repro
 * backups vs. patched ROMs) can be inspected and compared side by side:
 *
 *  1. Save-type tags (FLASH1M_V, FLASH512_V, FLASH_V, SRAM_V, SRAM_F_V, EEPROM_V) + exact offsets
 *  2. Batteryless NOR Flash / SRAM save routine detection, entry offset, Flash command family
 *     (Intel/Micron 28F vs. AMD/Spansion/M29EW/Macronix vs. SST), hex dump & disassembly
 *  3. Real free space at end of ROM (total size, last non-0xFF/0x00 byte, free KB, last 128KB/256KB)
 *  4. Estimated save block offset inside the ROM (Gen 3 save magic 0x08012025 + routine literals)
 *  5. Collision / compatibility checks against previous patches (EV-IV, Repel, SID, RTC)
 *  6. Hardware RTC (GPIO 0x080000C4/C6/C8) reference detection
 */

import { scanAgbFlashSymbols } from './batterylessPatcher';
import { disassembleThumb } from './thumbDisassembler';

export interface BatterylessForensicsContext {
  engine: 'pokeruby' | 'pokefirered' | 'pokeemerald';
  gameCode: string;
  selectedFreeSpace?: number;
  hookAddresses?: Array<{ label: string; addr: number }>;
  wallClockRtcReady?: boolean;
}

interface SaveTagHit {
  tag: string;
  fileOffset: number;
  gbaAddr: number;
}

interface DataIsland {
  start: number;
  end: number; // exclusive
  size: number;
}

interface RoutineCandidate {
  startOff: number;
  endOff: number;
  source: string;
  mode: 'ARM' | 'Thumb' | 'Mixto';
  family: string;
  literals: number[];
  keyCommands: string[];
  referencedSaveBlocks: number[];
  keyCmdOff: number;
}

const GBA_ROM_BASE = 0x08000000;
const GEN3_SAVE_MAGIC = 0x08012025;

function readU16(rom: Uint8Array, off: number): number {
  if (off < 0 || off + 2 > rom.length) return 0;
  return rom[off] | (rom[off + 1] << 8);
}

function readU32(rom: Uint8Array, off: number): number {
  if (off < 0 || off + 4 > rom.length) return 0;
  return (
    (rom[off] | (rom[off + 1] << 8) | (rom[off + 2] << 16) | (rom[off + 3] << 24)) >>> 0
  );
}

function hex8(v: number): string {
  return `0x${(v >>> 0).toString(16).toUpperCase().padStart(8, '0')}`;
}

function hex6(v: number): string {
  return `0x${(v >>> 0).toString(16).toUpperCase().padStart(6, '0')}`;
}

function hex4(v: number): string {
  return `0x${(v & 0xffff).toString(16).toUpperCase().padStart(4, '0')}`;
}

function hex2(v: number): string {
  return (v & 0xff).toString(16).toUpperCase().padStart(2, '0');
}

function formatKb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB (${bytes} B)`;
}

/**
 * 1. Scan entire ROM for standard GBA SDK save-type ASCII tags + common batteryless strings.
 */
function scanSaveTypeTags(rom: Uint8Array): { sdkTags: SaveTagHit[]; customTags: SaveTagHit[] } {
  const sdkPrefixes = [
    'FLASH1M_V',
    'FLASH512_V',
    'FLASH_V',
    'SRAM_F_V',
    'SRAM_V',
    'EEPROM_V',
  ];
  const customNeedles = ['BATTERYLESS', 'BTLESS', 'LESSERKUMA', 'NO_BAT', 'SRAM_PATCH'];

  const sdkTags: SaveTagHit[] = [];
  const customTags: SaveTagHit[] = [];
  const seenOffsets = new Set<number>();

  const matchAsciiAt = (off: number, str: string): boolean => {
    if (off + str.length > rom.length) return false;
    for (let i = 0; i < str.length; i++) {
      if (rom[off + i] !== str.charCodeAt(i)) return false;
    }
    return true;
  };

  for (let i = 0; i < rom.length - 8; i++) {
    const c = rom[i];
    if (c === 0x46 || c === 0x53 || c === 0x45) {
      // 'F', 'S', 'E'
      for (const prefix of sdkPrefixes) {
        if (matchAsciiAt(i, prefix)) {
          // Read printable ASCII suffix up to 16 chars
          let len = prefix.length;
          while (len < 16 && i + len < rom.length) {
            const b = rom[i + len];
            if (b >= 0x20 && b <= 0x7e) len++;
            else break;
          }
          const tag = String.fromCharCode(...rom.subarray(i, i + len));
          if (!seenOffsets.has(i)) {
            seenOffsets.add(i);
            sdkTags.push({ tag, fileOffset: i, gbaAddr: (GBA_ROM_BASE + i) >>> 0 });
          }
          i += len - 1;
          break;
        }
      }
    }
    if (c === 0x42 || c === 0x4c || c === 0x4e || c === 0x53) {
      for (const needle of customNeedles) {
        if (matchAsciiAt(i, needle)) {
          let len = needle.length;
          while (len < 24 && i + len < rom.length) {
            const b = rom[i + len];
            if (b >= 0x20 && b <= 0x7e) len++;
            else break;
          }
          const tag = String.fromCharCode(...rom.subarray(i, i + len));
          if (!seenOffsets.has(i)) {
            seenOffsets.add(i);
            customTags.push({ tag, fileOffset: i, gbaAddr: (GBA_ROM_BASE + i) >>> 0 });
          }
          break;
        }
      }
    }
  }

  return { sdkTags, customTags };
}

/**
 * Inspects the entry bytes of a GBA function to detect whether it has been hooked with a
 * Thumb trampoline, ARM trampoline, or trivial SRAM/stub patch.
 */
function inspectFunctionHook(
  rom: Uint8Array,
  gbaAddr: number
): { hooked: boolean; kind: string; targetAddr: number | null; rawBytesHex: string } {
  const off = (gbaAddr & ~1) - GBA_ROM_BASE;
  if (off < 0 || off + 12 > rom.length) {
    return { hooked: false, kind: 'fuera de rango', targetAddr: null, rawBytesHex: '' };
  }
  const rawBytesHex = Array.from(rom.subarray(off, off + 12), hex2).join(' ');
  const hw0 = readU16(rom, off);
  const hw1 = readU16(rom, off + 2);
  const hw2 = readU16(rom, off + 4);
  const w0 = readU32(rom, off);

  // Thumb 8-byte trampoline: ldr rX, [pc, #0] (0x4800..0x4F00); bx rX (0x4700 | (rX<<3)); .word target
  if ((hw0 & 0xf8ff) === 0x4800 && hw1 === (0x4700 | (((hw0 >>> 8) & 7) << 3)) && (off & 2) === 0) {
    const target = readU32(rom, off + 4);
    if (target >= GBA_ROM_BASE && target < GBA_ROM_BASE + rom.length) {
      return { hooked: true, kind: 'Thumb ldr+bx (8B)', targetAddr: target, rawBytesHex };
    }
  }
  // Thumb 10-byte aligned trampoline: nop (0x46C0); ldr rX, [pc, #0]; bx rX; .word target
  if (
    hw0 === 0x46c0 &&
    (hw1 & 0xf8ff) === 0x4800 &&
    hw2 === (0x4700 | (((hw1 >>> 8) & 7) << 3)) &&
    (off & 2) !== 0
  ) {
    const target = readU32(rom, off + 6);
    if (target >= GBA_ROM_BASE && target < GBA_ROM_BASE + rom.length) {
      return { hooked: true, kind: 'Thumb nop+ldr+bx (10B)', targetAddr: target, rawBytesHex };
    }
  }
  // Thumb push {r0}; ldr r0, [pc, #...]; mov ip/lr/bx ... or ARM ldr pc, [pc, #-4] (0xE51FF004)
  if (w0 === 0xe51ff004) {
    const target = readU32(rom, off + 4);
    return { hooked: true, kind: 'ARM ldr pc, [pc, #-4]', targetAddr: target, rawBytesHex };
  }
  // Stub return 0 (mov r0, #0; bx lr -> 2000 4770) or (mov r0, #1; bx lr -> 2001 4770)
  if ((hw0 === 0x2000 || hw0 === 0x2001) && hw1 === 0x4770) {
    return { hooked: true, kind: `Stub return #${hw0 & 0xff} (posible parche SRAM/no-Flash)`, targetAddr: null, rawBytesHex };
  }
  // Thumb BL at entry (e.g. factory SRAM patch overwriting Flash routine with direct BL)
  if ((hw0 & 0xf800) === 0xf000 && (hw1 & 0xf800) === 0xf800) {
    let imm = ((hw0 & 0x07ff) << 12) | ((hw1 & 0x07ff) << 1);
    if (imm & 0x00400000) imm |= ~0x007fffff;
    const target = (GBA_ROM_BASE + off + 4 + imm) >>> 0;
    if (target >= GBA_ROM_BASE + 0x400000 && target < GBA_ROM_BASE + rom.length) {
      return { hooked: true, kind: 'Thumb BL a zona alta', targetAddr: target, rawBytesHex };
    }
  }

  return { hooked: false, kind: 'código nativo', targetAddr: null, rawBytesHex };
}

/**
 * Classifies a code region (ARM or Thumb) for NOR Flash command sets and extracts literals/commands.
 */
function analyzeRoutineRegion(
  rom: Uint8Array,
  startOff: number,
  maxBytes: number,
  source: string
): RoutineCandidate {
  const safeStart = Math.max(0, startOff & ~1);
  const limit = Math.min(rom.length, safeStart + maxBytes);

  // Determine end of non-0xFF contiguous block (allowing small 16-byte internal padding)
  let endOff = safeStart;
  let ffRun = 0;
  for (let p = safeStart; p < limit; p++) {
    if (rom[p] === 0xff) {
      ffRun++;
      if (ffRun >= 32) break;
    } else {
      ffRun = 0;
      endOff = p + 1;
    }
  }
  endOff = Math.min(limit, Math.max(safeStart + 0x40, (endOff + 3) & ~3));

  // Heuristic: check ARM vs Thumb instruction density
  let armCondWords = 0;
  let thumbPushOrLdr = 0;
  const wordCount = Math.min(64, Math.floor((endOff - safeStart) / 4));
  for (let i = 0; i < wordCount; i++) {
    const w = readU32(rom, safeStart + i * 4);
    const cond = (w >>> 28) & 0xf;
    if (cond === 0xe && w !== 0xffffffff) armCondWords++;
  }
  const hwCount = Math.min(128, Math.floor((endOff - safeStart) / 2));
  for (let i = 0; i < hwCount; i++) {
    const hw = readU16(rom, safeStart + i * 2);
    if ((hw & 0xff00) === 0xb500 || (hw & 0xf800) === 0x4800 || hw === 0x4770) thumbPushOrLdr++;
  }
  const mode: 'ARM' | 'Thumb' | 'Mixto' =
    armCondWords >= 12 && thumbPushOrLdr < 4
      ? 'ARM'
      : armCondWords >= 8 && thumbPushOrLdr >= 4
        ? 'Mixto'
        : 'Thumb';

  // Collect interesting 32-bit literals inside the region
  const literalSet = new Set<number>();
  const referencedSaveBlocks = new Set<number>();
  let keyCmdOff = -1;
  for (let p = safeStart & ~3; p + 4 <= endOff; p += 4) {
    const w = readU32(rom, p);
    const isReg = w >= 0x04000000 && w <= 0x04000400;
    const isSram = w >= 0x0e000000 && w <= 0x0e010000;
    const isNorUnlock =
      w === 0x08000aaa ||
      w === 0x08000555 ||
      w === 0x08000554 ||
      w === 0x080002aa ||
      w === 0x08001554 ||
      w === 0x08000aa8 ||
      w === 0x0800aaaa ||
      w === 0x08005554 ||
      w === 0x08005555 ||
      w === 0x08002aaa ||
      w === 0x080000aa ||
      w === 0x08000055;
    const isHighRom = w >= 0x08800000 && w < 0x0a000000 && (w & 0xfff) === 0;
    const isIwram = w >= 0x03000000 && w <= 0x03007fff;
    if (isReg || isSram || isNorUnlock || isHighRom || isIwram) {
      literalSet.add(w);
    }
    if (keyCmdOff < 0 && (isNorUnlock || w === 0x04000208)) {
      keyCmdOff = p;
    }
    if (w >= 0x08c00000 && w < 0x0a000000 && (w & 0xffff) === 0) {
      referencedSaveBlocks.add(w);
    }
  }

  // Detect NOR Flash command words in Thumb immediates (mov rX, #imm -> 0x2000..0x27FF),
  // ARM immediates (mov rX, #imm -> 0xE3A0x0xx), and 16-bit/32-bit constants.
  const immBytes = new Set<number>();
  for (let p = safeStart; p + 2 <= endOff; p += 2) {
    const hw = readU16(rom, p);
    if ((hw & 0xf800) === 0x2000) immBytes.add(hw & 0xff); // Thumb mov rD, #imm8
    if ((hw & 0xf800) === 0x2800) immBytes.add(hw & 0xff); // Thumb cmp rD, #imm8
  }
  for (let p = safeStart & ~3; p + 4 <= endOff; p += 4) {
    const w = readU32(rom, p);
    // ARM mov rD, #imm8 (no rotate) or cmp rN, #imm8
    if ((w & 0x0fff0f00) === 0x03a00000 || (w & 0x0ff0ff00) === 0x03500000) {
      immBytes.add(w & 0xff);
    }
  }

  const keyCommands: string[] = [];
  const hasAmdUnlockAddr =
    literalSet.has(0x08000aaa) ||
    literalSet.has(0x08000555) ||
    literalSet.has(0x08000554) ||
    literalSet.has(0x08001554) ||
    literalSet.has(0x08000aa8);
  const hasSstUnlockAddr =
    literalSet.has(0x0800aaaa) ||
    literalSet.has(0x08005554) ||
    literalSet.has(0x08005555) ||
    literalSet.has(0x08002aaa);

  const hasAmdCmds = immBytes.has(0xaa) && immBytes.has(0x55) && (immBytes.has(0x80) || immBytes.has(0xa0) || immBytes.has(0x30));
  const hasAmdBuffered = immBytes.has(0x25) && immBytes.has(0x29);
  const hasIntelCmds =
    immBytes.has(0x20) &&
    immBytes.has(0xd0) &&
    (immBytes.has(0x40) || immBytes.has(0xe8)) &&
    (immBytes.has(0x70) || immBytes.has(0x60) || immBytes.has(0x50));
  const hasIntelUnlock = immBytes.has(0x60) && immBytes.has(0xd0);

  if (hasAmdUnlockAddr) {
    const addrs = [0x08000aaa, 0x08000555, 0x08000554, 0x08001554, 0x08000aa8]
      .filter((a) => literalSet.has(a))
      .map(hex8);
    keyCommands.push(`AMD/M29EW unlock addrs: ${addrs.join(', ')}`);
  }
  if (hasSstUnlockAddr) {
    const addrs = [0x0800aaaa, 0x08005554, 0x08005555, 0x08002aaa]
      .filter((a) => literalSet.has(a))
      .map(hex8);
    keyCommands.push(`SST unlock addrs: ${addrs.join(', ')}`);
  }
  if (hasAmdCmds) {
    const cmds = [0xaa, 0x55, 0x80, 0x30, 0xa0, 0xf0, 0x25, 0x29]
      .filter((c) => immBytes.has(c))
      .map((c) => `0x${hex2(c)}`);
    keyCommands.push(`AMD/Spansion/M29EW cmds: ${cmds.join(', ')}${hasAmdBuffered ? ' (incluye Write-Buffer 0x25/0x29)' : ''}`);
  }
  if (hasIntelCmds || hasIntelUnlock) {
    const cmds = [0x60, 0x20, 0xd0, 0x40, 0xe8, 0x70, 0x50, 0xff]
      .filter((c) => immBytes.has(c))
      .map((c) => `0x${hex2(c)}`);
    keyCommands.push(`Intel/Sharp 28F cmds: ${cmds.join(', ')}`);
  }
  if (literalSet.has(0x0e000000)) keyCommands.push('Referencia SRAM 0x0E000000');
  if (literalSet.has(0x04000208)) keyCommands.push('Deshabilita IRQ (REG_IME 0x04000208)');
  if (literalSet.has(0x04000204)) keyCommands.push('Configura WAITCNT (0x04000204)');

  let family = 'No concluyente (revisar volcado hex/ASM abajo)';
  if ((hasAmdUnlockAddr || hasAmdCmds) && (hasIntelCmds || hasIntelUnlock)) {
    family = 'Multi-chip (soporta AMD/Spansion/M29EW + Intel/Sharp 28F)';
  } else if (hasSstUnlockAddr && !hasAmdUnlockAddr) {
    family = 'SST / 0x5555-0x2AAA';
  } else if (hasAmdUnlockAddr || hasAmdCmds) {
    family = 'AMD / Spansion / Micron M29EW / Macronix (0xAA/0x55/0x80/0x30/0xA0)';
  } else if (hasIntelCmds || hasIntelUnlock) {
    family = 'Intel / Sharp 28F StrataFlash (0x60/0x20/0xD0/0x40-0xE8/0x70/0xFF)';
  } else if (literalSet.has(0x0e000000)) {
    family = 'Rutina SRAM directa (0x0E000000, sin comandos NOR detectados en este bloque)';
  }

  return {
    startOff: safeStart,
    endOff,
    source,
    mode,
    family,
    literals: Array.from(literalSet).sort((a, b) => a - b),
    keyCommands,
    referencedSaveBlocks: Array.from(referencedSaveBlocks).sort((a, b) => a - b),
    keyCmdOff,
  };
}

/**
 * Formats a clean 16-byte-per-line hex dump for copy/paste comparison.
 */
function formatHexDump(rom: Uint8Array, startOff: number, length: number): string[] {
  const lines: string[] = [];
  const end = Math.min(rom.length, startOff + length);
  for (let off = startOff; off < end; off += 16) {
    const rowEnd = Math.min(end, off + 16);
    const bytes: string[] = [];
    for (let i = off; i < rowEnd; i++) {
      bytes.push(hex2(rom[i]));
    }
    lines.push(`    ${hex8(GBA_ROM_BASE + off)} (${hex6(off)}): ${bytes.join(' ')}`);
  }
  return lines;
}

/**
 * Scans high ROM for contiguous non-0xFF/non-0x00 data islands.
 */
function findDataIslands(rom: Uint8Array, startOff: number, endOff: number, minGap = 256): DataIsland[] {
  const islands: DataIsland[] = [];
  const s = Math.max(0, startOff);
  const e = Math.min(rom.length, endOff);
  let curStart = -1;
  let lastData = -1;

  for (let i = s; i < e; i++) {
    const b = rom[i];
    if (b !== 0xff && b !== 0x00) {
      if (curStart < 0) curStart = i;
      lastData = i;
    } else if (curStart >= 0 && i - lastData >= minGap) {
      islands.push({ start: curStart, end: lastData + 1, size: lastData + 1 - curStart });
      curStart = -1;
    }
  }
  if (curStart >= 0 && lastData >= curStart) {
    islands.push({ start: curStart, end: lastData + 1, size: lastData + 1 - curStart });
  }
  return islands;
}

/**
 * Scans the entire ROM on 4 KB sector boundaries for Pokémon Gen 3 save sectors (magic 0x08012025 at +0x0FF8).
 */
function scanGen3SaveSectors(rom: Uint8Array): Array<{ startOff: number; endOff: number; sectorCount: number }> {
  const hits: number[] = [];
  for (let sec = 0; sec + 0x1000 <= rom.length; sec += 0x1000) {
    if (readU32(rom, sec + 0x0ff8) === GEN3_SAVE_MAGIC) {
      hits.push(sec);
    }
  }
  if (hits.length === 0) return [];

  // Group into contiguous or <= 128KB-apart save regions
  const groups: Array<{ startOff: number; endOff: number; sectorCount: number }> = [];
  let gStart = hits[0];
  let gEnd = hits[0] + 0x1000;
  let gCount = 1;
  for (let i = 1; i < hits.length; i++) {
    if (hits[i] - gEnd <= 0x20000) {
      gEnd = hits[i] + 0x1000;
      gCount++;
    } else {
      groups.push({ startOff: gStart, endOff: gEnd, sectorCount: gCount });
      gStart = hits[i];
      gEnd = hits[i] + 0x1000;
      gCount = 1;
    }
  }
  groups.push({ startOff: gStart, endOff: gEnd, sectorCount: gCount });
  return groups;
}

/**
 * Classifies a byte range (e.g. last 128 KB / last 256 KB) cleanly.
 */
function classifyRomTailRegion(
  rom: Uint8Array,
  startOff: number,
  endOff: number,
  saveGroups: Array<{ startOff: number; endOff: number; sectorCount: number }>
): string {
  if (startOff < 0 || endOff > rom.length || startOff >= endOff) return 'N/A';
  let nonFF = 0;
  let nonZero = 0;
  for (let i = startOff; i < endOff; i++) {
    if (rom[i] !== 0xff) nonFF++;
    if (rom[i] !== 0x00) nonZero++;
  }
  if (nonFF === 0) return 'LIBRE (100% 0xFF)';
  if (nonZero === 0) return 'VACÍO (100% 0x00)';
  const hasGen3Save = saveGroups.some((g) => g.startOff < endOff && g.endOff > startOff);
  if (hasGen3Save) {
    return `CON DATOS DE GUARDADO GEN 3 (${nonFF} B != 0xFF)`;
  }
  return `OCUPADO POR CÓDIGO/DATOS (${nonFF} B != 0xFF)`;
}

/**
 * Scans literal pools across the ROM for GBA Cartridge GPIO / Seiko RTC registers
 * (0x080000C4 GPIO_DATA, 0x080000C6 GPIO_DIR, 0x080000C8 GPIO_CNT).
 */
function scanRtcReferences(rom: Uint8Array): {
  c4Hits: number[];
  c6Hits: number[];
  c8Hits: number[];
  headerGpioHex: string;
} {
  const c4Hits: number[] = [];
  const c6Hits: number[] = [];
  const c8Hits: number[] = [];

  // Scan code space up to min(rom.length, 0x400000) + high ROM if injected
  const scanLimit = Math.min(rom.length - 4, 0x400000);
  for (let off = 0x200; off < scanLimit; off += 4) {
    const w = readU32(rom, off);
    if (w === 0x080000c4 && c4Hits.length < 16) c4Hits.push(off);
    else if (w === 0x080000c6 && c6Hits.length < 16) c6Hits.push(off);
    else if (w === 0x080000c8 && c8Hits.length < 16) c8Hits.push(off);
  }

  const headerGpioHex =
    rom.length >= 0xca ? Array.from(rom.subarray(0xc4, 0xca), hex2).join(' ') : 'N/A';

  return { c4Hits, c6Hits, c8Hits, headerGpioHex };
}

/**
 * Builds the complete, read-only batteryless & save forensic report block for `.txt` export.
 */
export function buildBatterylessForensicsReport(
  rom: Uint8Array,
  ctx?: BatterylessForensicsContext
): string[] {
  const lines: string[] = [];
  lines.push('========================================================================');
  lines.push('=== ANÁLISIS TÉCNICO DE GUARDADO Y CARTUCHO SIN PILA (BATTERYLESS) ===');
  lines.push('========================================================================');
  lines.push('Modo: SOLO LECTURA (la ROM analizada no ha sido modificada)');

  // -------------------------------------------------------------------------
  // 1. TIPO DE GUARDADO DETECTADO EN LA ROM Y OFFSET EXACTO
  // -------------------------------------------------------------------------
  lines.push('');
  lines.push('[1] TIPO DE GUARDADO DETECTADO EN LA ROM');
  const { sdkTags, customTags } = scanSaveTypeTags(rom);
  if (sdkTags.length > 0) {
    for (const hit of sdkTags) {
      lines.push(`  - Tag SDK: "${hit.tag}" @ offset ${hex6(hit.fileOffset)} (GBA ${hex8(hit.gbaAddr)})`);
    }
  } else {
    lines.push('  - Tag SDK: NO DETECTADO (posible ROM parcheada con tag borrado/alterado)');
  }
  if (customTags.length > 0) {
    for (const hit of customTags) {
      lines.push(`  - Marca adicional: "${hit.tag}" @ offset ${hex6(hit.fileOffset)} (GBA ${hex8(hit.gbaAddr)})`);
    }
  }

  const agbFlash = scanAgbFlashSymbols(rom);
  lines.push(
    `  - Driver agb_flash nativo: ${agbFlash.ready ? 'DETECTADO' : 'PARCIAL / MODIFICADO'} ` +
      `(IdentifyFlash=${agbFlash.identifyFlashAddr ? hex8(agbFlash.identifyFlashAddr) : 'N/A'}, ` +
      `ReadFlashId=${agbFlash.readFlashIdAddr ? hex8(agbFlash.readFlashIdAddr) : 'N/A'}, ` +
      `ReadFlash=${agbFlash.readFlashAddr ? hex8(agbFlash.readFlashAddr) : 'N/A'}, ` +
      `VerifySector=${agbFlash.verifyFlashSectorAddr ? hex8(agbFlash.verifyFlashSectorAddr) : 'N/A'}, ` +
      `SetupInfos=${agbFlash.setupInfos.length})`
  );

  // -------------------------------------------------------------------------
  // 2. PRESENCIA DE RUTINA BATTERYLESS (AUTOGUARDADO EN NOR FLASH)
  // -------------------------------------------------------------------------
  lines.push('');
  lines.push('[2] RUTINA BATTERYLESS (AUTOGUARDADO EN NOR FLASH / PARCHE SRAM)');

  const routines: RoutineCandidate[] = [];
  const seenRoutineStarts = new Set<number>();
  const addRoutine = (off: number, maxLen: number, source: string) => {
    const bucket = off & ~0x7ff;
    if (seenRoutineStarts.has(bucket) || off < 0x200 || off >= rom.length) return;
    seenRoutineStarts.add(bucket);
    routines.push(analyzeRoutineRegion(rom, off, maxLen, source));
  };

  // 2A. Check GBA ROM Entry Vector @ 0x08000000 (lesserkuma / Chinese factory bootloaders hook this!)
  const entryWord = readU32(rom, 0);
  let entryHookTarget: number | null = null;
  if ((entryWord >>> 24) === 0xea) {
    let imm24 = entryWord & 0x00ffffff;
    if (imm24 & 0x00800000) imm24 |= ~0x00ffffff;
    const targetOff = (8 + (imm24 << 2)) >>> 0;
    const targetAddr = (GBA_ROM_BASE + targetOff) >>> 0;
    if (targetOff !== 0xc0) {
      entryHookTarget = targetAddr;
      lines.push(
        `  - Vector de arranque 0x08000000: HOOK DETECTADO (${hex8(entryWord)} -> b ${hex8(targetAddr)}, normal=0x080000C0)`
      );
      addRoutine(targetOff, 0x1000, `Hook de arranque @ 0x08000000 -> ${hex8(targetAddr)}`);
    } else {
      lines.push(`  - Vector de arranque 0x08000000: ESTÁNDAR (${hex8(entryWord)} -> b 0x080000C0)`);
    }
  } else {
    lines.push(`  - Vector de arranque 0x08000000: INUSUAL (${hex8(entryWord)})`);
  }

  // 2B. Inspect every agb_flash function for hooks / SRAM conversion stubs
  const agbCheckList: Array<{ label: string; addr: number | null }> = [
    { label: 'IdentifyFlash', addr: agbFlash.identifyFlashAddr },
    { label: 'ReadFlashId', addr: agbFlash.readFlashIdAddr },
    { label: 'ReadFlash', addr: agbFlash.readFlashAddr },
    { label: 'VerifyFlashSector', addr: agbFlash.verifyFlashSectorAddr },
    { label: 'VerifyFlashSectorNBytes', addr: agbFlash.verifyFlashSectorNBytesAddr },
  ];
  for (const si of agbFlash.setupInfos.slice(0, 2)) {
    agbCheckList.push({ label: `ProgramFlashSector(${hex4((si.makerId << 8) | si.deviceId)})`, addr: si.programFlashSectorAddr });
    agbCheckList.push({ label: `EraseFlashSector(${hex4((si.makerId << 8) | si.deviceId)})`, addr: si.eraseFlashSectorAddr });
  }

  const hasSramTag = sdkTags.some((t) => t.tag.startsWith('SRAM_'));
  const hookedAgbNotes: string[] = [];
  const rawAgbNotes: string[] = [];
  for (const item of agbCheckList) {
    if (!item.addr) continue;
    const info = inspectFunctionHook(rom, item.addr);
    if (info.hooked) {
      hookedAgbNotes.push(
        `    * ${item.label} (${hex8(item.addr)}): ${info.kind}` +
          (info.targetAddr ? ` -> ${hex8(info.targetAddr)}` : '') +
          ` | bytes: ${info.rawBytesHex}`
      );
      if (info.targetAddr && info.targetAddr >= GBA_ROM_BASE && info.targetAddr < GBA_ROM_BASE + rom.length) {
        addRoutine(info.targetAddr - GBA_ROM_BASE, 0x1000, `Hook desde ${item.label} (${hex8(item.addr)})`);
      }
    } else if (hasSramTag) {
      rawAgbNotes.push(`    * ${item.label} (${hex8(item.addr)}): ${info.rawBytesHex}`);
    }
  }
  if (hookedAgbNotes.length > 0) {
    lines.push('  - Rutinas agb_flash modificadas/enganchadas:');
    lines.push(...hookedAgbNotes);
  } else {
    lines.push('  - Rutinas agb_flash modificadas/enganchadas: ninguna detectada');
    if (rawAgbNotes.length > 0) {
      lines.push('  - Cabecera de rutinas agb_flash (ROM con tag SRAM_V — inspección in-place):');
      lines.push(...rawAgbNotes);
    }
  }

  // 2C. Full-ROM scan for NOR Flash unlock literals or batteryless (REG_IME + SRAM/HighROM) clusters
  const norUnlockSet = new Set([
    0x08000aaa,
    0x08000555,
    0x08000554,
    0x080002aa,
    0x08001554,
    0x08000aa8,
    0x0800aaaa,
    0x08005554,
    0x08005555,
    0x08002aaa,
  ]);
  const highScanStart = Math.min(rom.length, 0x400000);
  const candidateHitOffsets: Array<{ off: number; reason: string }> = [];

  for (let p = 0x4000; p + 4 <= rom.length; p += 4) {
    const w = readU32(rom, p);
    if (norUnlockSet.has(w)) {
      candidateHitOffsets.push({ off: p, reason: `Literal NOR unlock ${hex8(w)}` });
      p += 0x400; // jump past cluster
      continue;
    }
    if (p >= highScanStart && (w === 0x04000208 || w === 0x0e000000)) {
      // Check +/- 0x400 for partner literal (REG_IME + SRAM / WAITCNT / HighROM block)
      let hasPartner = false;
      const wStart = Math.max(highScanStart, p - 0x300);
      const wEnd = Math.min(rom.length - 4, p + 0x400);
      for (let q = wStart; q <= wEnd; q += 4) {
        const pw = readU32(rom, q);
        if (
          (w === 0x04000208 && (pw === 0x0e000000 || pw === 0x04000204 || (pw >= 0x08c00000 && pw < 0x0a000000 && (pw & 0xffff) === 0))) ||
          (w === 0x0e000000 && (pw === 0x04000208 || pw === 0x04000204 || (pw >= 0x08c00000 && pw < 0x0a000000 && (pw & 0xffff) === 0)))
        ) {
          hasPartner = true;
          break;
        }
      }
      if (hasPartner) {
        candidateHitOffsets.push({ off: p, reason: `Cluster batteryless/SRAM (${hex8(w)}) en zona alta` });
        p += 0x600;
      }
    }
  }

  for (const hit of candidateHitOffsets.slice(0, 6)) {
    // Walk back to start of non-0xFF code block (up to 0x400 bytes)
    let startOff = hit.off;
    const minBack = Math.max(0x200, hit.off - 0x400);
    let ffCount = 0;
    for (let b = hit.off; b >= minBack; b--) {
      if (rom[b] === 0xff) {
        ffCount++;
        if (ffCount >= 16) {
          startOff = (b + ffCount + 3) & ~3;
          break;
        }
      } else {
        ffCount = 0;
        startOff = b & ~3;
      }
    }
    addRoutine(startOff, 0x1000, hit.reason);
  }

  if (routines.length === 0) {
    lines.push('  - Estado: NO se detectó código inyectado para escribir en NOR Flash.');
    lines.push('  - Familia Flash de la rutina: N/A (ROM limpia o sin parche batteryless NOR).');
  } else {
    lines.push(`  - Estado: SÍ — ${routines.length} bloque(s) de rutina batteryless / guardado detectado(s)`);
    routines.forEach((r, idx) => {
      lines.push('');
      lines.push(`  --- Rutina #${idx + 1}: ${r.source} ---`);
      lines.push(
        `  * Inicio: offset ${hex6(r.startOff)} (GBA ${hex8(GBA_ROM_BASE + r.startOff)}) | Fin aprox.: ${hex6(r.endOff)} (${r.endOff - r.startOff} B) | Modo: ${r.mode}`
      );
      lines.push(`  * Familia Flash inferida: ${r.family}`);
      if (r.keyCommands.length > 0) {
        lines.push(`  * Comandos/claves detectados: ${r.keyCommands.join(' | ')}`);
      }
      if (r.literals.length > 0) {
        lines.push(`  * Literales clave (pool): ${r.literals.slice(0, 20).map(hex8).join(', ')}`);
      }
      lines.push('  * Volcado hex (primeros 128 B):');
      lines.push(...formatHexDump(rom, r.startOff, Math.min(128, r.endOff - r.startOff)));
      if (r.keyCmdOff >= r.startOff + 128) {
        const winStart = Math.max(r.startOff + 128, (r.keyCmdOff - 64) & ~15);
        const winLen = Math.min(128, r.endOff - winStart);
        if (winLen > 0) {
          lines.push(`  * Volcado hex alrededor de comandos/literales clave (${hex6(winStart)}):`);
          lines.push(...formatHexDump(rom, winStart, winLen));
        }
      }
      if (r.mode !== 'ARM') {
        lines.push('  * Desensamblado Thumb (primeras 80 instrucciones):');
        const insns = disassembleThumb(rom, r.startOff, 80);
        for (const ins of insns) {
          const cmt = ins.comment ? ` ; ${ins.comment}` : '';
          lines.push(`    ${hex8(ins.address)}  ${ins.rawHex.padEnd(9)}  ${ins.mnemonic} ${ins.operands}${cmt}`);
        }
      } else {
        lines.push('  * Palabras ARM32 (primeras 64 palabras):');
        const armCount = Math.min(64, Math.floor((r.endOff - r.startOff) / 4));
        for (let i = 0; i < armCount; i += 4) {
          const chunk: string[] = [];
          for (let j = i; j < Math.min(armCount, i + 4); j++) {
            chunk.push(hex8(readU32(rom, r.startOff + j * 4)));
          }
          lines.push(`    ${hex8(GBA_ROM_BASE + r.startOff + i * 4)}: ${chunk.join('  ')}`);
        }
      }
    });
  }

  // -------------------------------------------------------------------------
  // 3. ESPACIO LIBRE REAL AL FINAL DE LA ROM
  // -------------------------------------------------------------------------
  lines.push('');
  lines.push('[3] ESPACIO LIBRE REAL AL FINAL DE LA ROM');

  const saveGroups = scanGen3SaveSectors(rom);
  let lastDataOff = -1;
  for (let i = rom.length - 1; i >= 0; i--) {
    if (rom[i] !== 0xff && rom[i] !== 0x00) {
      lastDataOff = i;
      break;
    }
  }
  const trailingFreeBytes = lastDataOff >= 0 ? rom.length - 1 - lastDataOff : rom.length;

  // Also find last data byte BEFORE the final 256 KB (useful when a factory cart dump already contains a save at EOF!)
  const pre256Limit = Math.max(0, rom.length - 0x40000);
  let lastDataBefore256Off = -1;
  for (let i = pre256Limit - 1; i >= 0; i--) {
    if (rom[i] !== 0xff && rom[i] !== 0x00) {
      lastDataBefore256Off = i;
      break;
    }
  }

  const last128Start = Math.max(0, rom.length - 0x20000);
  const last256Start = Math.max(0, rom.length - 0x40000);

  lines.push(
    `  - Tamaño total del archivo: ${rom.length} bytes (${(rom.length / (1024 * 1024)).toFixed(2)} MB)`
  );
  lines.push(
    `  - Último byte con datos (no 0xFF/0x00): ${lastDataOff >= 0 ? `${hex6(lastDataOff)} (GBA ${hex8(GBA_ROM_BASE + lastDataOff)})` : 'NINGUNO'}`
  );
  lines.push(`  - Espacio libre continuo al final: ${formatKb(trailingFreeBytes)}`);
  if (lastDataOff >= last256Start) {
    const freeBeforeLast256 = lastDataBefore256Off >= 0 ? pre256Limit - 1 - lastDataBefore256Off : pre256Limit;
    lines.push(
      `  - Último byte de datos ANTES de los últimos 256 KB: ${lastDataBefore256Off >= 0 ? `${hex6(lastDataBefore256Off)} (GBA ${hex8(GBA_ROM_BASE + lastDataBefore256Off)})` : 'NINGUNO'} | Margen previo: ${formatKb(freeBeforeLast256)}`
    );
  }
  lines.push(
    `  - Últimos 128 KB (${hex6(last128Start)}..${hex6(rom.length - 1)}): ${classifyRomTailRegion(rom, last128Start, rom.length, saveGroups)}`
  );
  lines.push(
    `  - Últimos 256 KB (${hex6(last256Start)}..${hex6(rom.length - 1)}): ${classifyRomTailRegion(rom, last256Start, rom.length, saveGroups)}`
  );

  // -------------------------------------------------------------------------
  // 4. OFFSET ESTIMADO DEL BLOQUE DE GUARDADO (SI ES ROM DE CARTUCHO PIRATA)
  // -------------------------------------------------------------------------
  lines.push('');
  lines.push('[4] OFFSET ESTIMADO DEL BLOQUE DE GUARDADO DENTRO DE LA ROM');

  const routineSaveRefs = Array.from(
    new Set(routines.flatMap((r) => r.referencedSaveBlocks))
  ).sort((a, b) => a - b);

  if (saveGroups.length > 0) {
    for (const g of saveGroups) {
      lines.push(
        `  - Partida Gen 3 detectada (firma 0x08012025): offset ${hex6(g.startOff)}..${hex6(g.endOff - 1)} ` +
          `(GBA ${hex8(GBA_ROM_BASE + g.startOff)}) | ${g.sectorCount} sector(es) de 4 KB (${formatKb(g.endOff - g.startOff)})`
      );
    }
  } else {
    lines.push('  - Firma de partida Gen 3 (0x08012025) dentro de la ROM: no encontrada (bloque vacío o sin guardar aún)');
  }

  if (routineSaveRefs.length > 0) {
    lines.push(
      `  - Direcciones de bloque NOR referenciadas por la rutina batteryless: ${routineSaveRefs
        .map((a) => `${hex8(a)} (offset ${hex6(a - GBA_ROM_BASE)})`)
        .join(', ')}`
    );
  } else {
    lines.push('  - Direcciones de bloque NOR referenciadas por rutina: ninguna detectada');
  }

  const tail512Start = Math.max(0, rom.length - 0x80000);
  const tailIslands = findDataIslands(rom, tail512Start, rom.length, 512);
  if (tailIslands.length > 0) {
    lines.push(`  - Bloques con datos en los últimos 512 KB (${hex6(tail512Start)}..${hex6(rom.length - 1)}):`);
    for (const isl of tailIslands.slice(0, 8)) {
      lines.push(
        `    * ${hex6(isl.start)}..${hex6(isl.end - 1)} (GBA ${hex8(GBA_ROM_BASE + isl.start)}) — ${formatKb(isl.size)}`
      );
    }
  } else {
    lines.push(`  - Bloques con datos en los últimos 512 KB: ninguno (100% libre 0xFF/0x00)`);
  }

  // -------------------------------------------------------------------------
  // 5. COMPATIBILIDAD / RIESGO DE COLISIÓN CON PARCHES PREVIOS
  // -------------------------------------------------------------------------
  lines.push('');
  lines.push('[5] COMPATIBILIDAD Y RIESGO DE COLISIÓN CON PARCHES PREVIOS');

  const alerts: string[] = [];
  const detectedHooks: string[] = [];

  if (ctx?.hookAddresses) {
    for (const h of ctx.hookAddresses) {
      if (!h.addr || h.addr < GBA_ROM_BASE) continue;
      const info = inspectFunctionHook(rom, h.addr);
      if (info.hooked) {
        detectedHooks.push(
          `    * ${h.label} (${hex8(h.addr)}): ${info.kind}${info.targetAddr ? ` -> ${hex8(info.targetAddr)}` : ''}`
        );
        if (info.targetAddr && info.targetAddr - GBA_ROM_BASE >= last256Start) {
          alerts.push(
            `ALERTA: El parche "${h.label}" apunta a ${hex8(info.targetAddr)}, invadiendo los últimos 256 KB reservados para guardado NOR.`
          );
        }
      }
    }
  }

  if (detectedHooks.length > 0) {
    lines.push('  - Parches previos detectados en ganchos del juego (EV-IV / Repelente / ID Secreto / RTC):');
    lines.push(...detectedHooks);
  } else {
    lines.push('  - Parches previos detectados en ganchos del juego: ninguno (ROM base limpia en los puntos de gancho)');
  }

  if (ctx?.selectedFreeSpace) {
    const fsOff = ctx.selectedFreeSpace - GBA_ROM_BASE;
    lines.push(
      `  - Zona libre elegida por el parcheador: ${hex8(ctx.selectedFreeSpace)} (offset ${hex6(fsOff)})`
    );
    if (fsOff >= last256Start) {
      alerts.push(
        `ALERTA: La zona libre elegida (${hex8(ctx.selectedFreeSpace)}) invade los últimos 256 KB (${hex6(last256Start)}..${hex6(rom.length - 1)}).`
      );
    }
    for (const r of routines) {
      if (fsOff < r.endOff + 0x2000 && fsOff + 0x4000 > r.startOff) {
        alerts.push(
          `ALERTA: La zona libre elegida (${hex8(ctx.selectedFreeSpace)}) se solapa con la rutina batteryless en ${hex6(r.startOff)}..${hex6(r.endOff)}.`
        );
      }
    }
  }

  // Check if non-save code/data occupies last 128 KB / 256 KB
  const nonSaveTail256 = tailIslands.filter(
    (isl) =>
      isl.end > last256Start &&
      !saveGroups.some((g) => g.startOff <= isl.end && g.endOff >= isl.start) &&
      !routines.some((r) => r.startOff <= isl.end && r.endOff >= isl.start)
  );
  if (nonSaveTail256.length > 0) {
    for (const isl of nonSaveTail256.slice(0, 4)) {
      const zone = isl.end > last128Start ? 'últimos 128 KB' : 'últimos 256 KB';
      alerts.push(
        `ALERTA: Datos no identificados en los ${zone}: ${hex6(isl.start)}..${hex6(isl.end - 1)} (${formatKb(isl.size)}). Verificar que no sea un parche previo ni código de la ROM.`
      );
    }
  }

  if (entryHookTarget && hookedAgbNotes.length > 0) {
    alerts.push(
      'AVISO: Se detectaron tanto hook de arranque (0x08000000) como hooks en agb_flash; evita apilar dos parches batteryless distintos.'
    );
  }

  if (alerts.length === 0) {
    lines.push('  - Resultado de colisión: OK — SIN COLISIÓN (los últimos 256 KB y la zona de guardado están libres de parches EV-IV/Repelente/SID).');
  } else {
    for (const a of alerts) {
      lines.push(`  - ${a}`);
    }
  }

  // -------------------------------------------------------------------------
  // 6. DETECCIÓN DE REFERENCIAS A RTC (RELOJ INTERNO)
  // -------------------------------------------------------------------------
  lines.push('');
  lines.push('[6] DETECCIÓN DE REFERENCIAS A RTC (RELOJ INTERNO GPIO 0x080000C4/C6/C8)');
  const rtc = scanRtcReferences(rom);
  const totalRtcRefs = rtc.c4Hits.length + rtc.c6Hits.length + rtc.c8Hits.length;
  lines.push(`  - Bytes de cabecera 0x0000C4..0x0000C9: ${rtc.headerGpioHex}`);
  lines.push(
    `  - Referencias GPIO encontradas: 0x080000C4=${rtc.c4Hits.length}, 0x080000C6=${rtc.c6Hits.length}, 0x080000C8=${rtc.c8Hits.length}`
  );
  if (totalRtcRefs > 0) {
    const sample = [...rtc.c4Hits.slice(0, 3), ...rtc.c6Hits.slice(0, 2), ...rtc.c8Hits.slice(0, 2)]
      .map((o) => hex8(GBA_ROM_BASE + o))
      .join(', ');
    lines.push(`  - Primeros sitios con literal GPIO/RTC: ${sample}`);
    lines.push(
      '  - Conclusión RTC: SÍ — esta ROM usa reloj físico (Hoenn). En un cartucho sin pila/sin chip RTC mostrará aviso de batería seca salvo que apliques parche no-RTC / reloj.'
    );
  } else {
    lines.push(
      '  - Conclusión RTC: NO — sin referencias a registros GPIO/RTC (Rojo Fuego / Verde Hoja no dependen de reloj físico; no requiere parche no-RTC).'
    );
  }

  lines.push('========================================================================');
  return lines;
}
