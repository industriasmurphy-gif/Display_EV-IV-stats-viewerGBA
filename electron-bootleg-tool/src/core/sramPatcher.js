/**
 * src/core/sramPatcher.js
 *
 * Parcheador ARM7TDMI Thumb-1: FLASH 1M (128 KB) -> SRAM 64 KB (bus 8-bit en 0x0E000000)
 * para cartuchos piratas (repro) que SI incluyen un chip SRAM (o FRAM) en la placa PCB.
 *
 * Arquitectura del parche (100% dinamica, sin offsets fijos por juego/region):
 *   1. Localiza el driver `agb_flash` de Nintendo mediante `scanAgbFlashSymbols(rom)`.
 *   2. Parchea `ReadFlashId()` para devolver `0x09C2` (MX29L010) y evitar el error
 *      "El circuito secundario de 1M no esta instalado".
 *   3. Inyecta un driver compacto Thumb-1 (~240 bytes) en espacio libre 0xFF de la ROM:
 *        - Todas las lecturas/escrituras a SRAM (`0x0E000000..0x0E00FFFF`) se realizan
 *          estrictamente byte a byte (`ldrb` / `strb`), requisito obligatorio del bus
 *          de 8 bits del Game Pak SRAM en hardware GBA real.
 *        - Mapea sectores con mascara `(sector & 0x0F) << 12` (16 sectores x 4 KB = 64 KB)
 *          para que los accesos al banco B nunca desborden fuera del espacio SRAM de 64 KB.
 *        - Implementa:
 *            * `sram_read_flash(sector, offset, dst, size)`
 *            * `sram_program_sector(sector, src)`          -> 4096 bytes -> SRAM, retorna 0
 *            * `sram_program_byte(sector, offset, data)`   -> 1 byte -> SRAM, retorna 0
 *            * `sram_verify_sector(sector, src)`           -> verifica 4096 bytes, retorna 0 si OK
 *            * `sram_verify_nbytes(sector, src, n)`        -> verifica n bytes, retorna 0 si OK
 *            * `sram_erase_chip()`                         -> rellena 64 KB con 0xFF, retorna 0
 *            * `sram_nop_ok()`                             -> retorna 0 (EraseSector / WaitWrite)
 *   4. Actualiza la firma ASCII `FLASH1M_V10x` -> `SRAM_V113\0\0\0` para que grabadores,
 *      flashcards y emuladores reconozcan la ROM como SRAM automaticamente.
 *
 * Nota tecnica importante:
 *   Pokemon Gen 3 usa 128 KB en cartucho original (Banco A 56 KB + Banco B 56 KB + Hall of Fame).
 *   En un chip SRAM de 64 KB los sectores 16..31 se envuelven sobre 0..15; es totalmente funcional
 *   en placas con SRAM/FRAM, aunque si tu cartucho pirata tiene NOR grabable sin chip SRAM,
 *   el modo "NOR sin pila (Batteryless 128 KB)" conserva los 128 KB integros sin perdida de
 *   Hall of Fame ni respaldo dual.
 */

const { GBA_ROM_BASE, formatHex } = require('./romAnalyzer');

const SRAM_BASE = 0x0e000000;

function writeU16(rom, off, val) {
  rom[off] = val & 0xff;
  rom[off + 1] = (val >>> 8) & 0xff;
}

function writeU32(rom, off, val) {
  rom[off] = val & 0xff;
  rom[off + 1] = (val >>> 8) & 0xff;
  rom[off + 2] = (val >>> 16) & 0xff;
  rom[off + 3] = (val >>> 24) & 0xff;
}

function isRangeAllFF(rom, start, len) {
  if (start < 0 || start + len > rom.length) return false;
  for (let i = start; i < start + len; i++) {
    if (rom[i] !== 0xff) return false;
  }
  return true;
}

/**
 * Escribe un trampolin Thumb-1 seguro (12 bytes) que preserva r0..r3 y salta a targetAddr:
 *   push {r4}
 *   ldr  r4, [pc, #4]  (o [pc, #4] tras alineacion)
 *   mov  r12, r4
 *   pop  {r4}
 *   bx   r12
 *   .word targetAddr | 1
 */
function writeRegSafeTrampoline(rom, hookOff, targetAddr) {
  const thumbTarget = (targetAddr | 1) >>> 0;
  if ((hookOff & 3) === 0) {
    // 0: b410 push {r4}
    // 2: 4c02 ldr r4, [pc, #8] -> (2+4)&~3 + 8 = 12 -> +0x0C
    // 4: 46a4 mov ip, r4
    // 6: bc10 pop {r4}
    // 8: 4760 bx ip
    // 10: 46c0 nop
    // 12: .word thumbTarget
    writeU16(rom, hookOff + 0, 0xb410);
    writeU16(rom, hookOff + 2, 0x4c02);
    writeU16(rom, hookOff + 4, 0x46a4);
    writeU16(rom, hookOff + 6, 0xbc10);
    writeU16(rom, hookOff + 8, 0x4760);
    writeU16(rom, hookOff + 10, 0x46c0);
    writeU32(rom, hookOff + 12, thumbTarget);
  } else {
    // hookOff % 4 === 2:
    // +0: b410 push {r4}
    // +2: 4c01 ldr r4, [pc, #4] -> ((hookOff+2+4)&~3)+4 = (hookOff+6)+4 = hookOff+10
    // +4: 46a4 mov ip, r4
    // +6: bc10 pop {r4}
    // +8: 4760 bx ip
    // +10: .word thumbTarget (4-byte aligned!)
    writeU16(rom, hookOff + 0, 0xb410);
    writeU16(rom, hookOff + 2, 0x4c01);
    writeU16(rom, hookOff + 4, 0x46a4);
    writeU16(rom, hookOff + 6, 0xbc10);
    writeU16(rom, hookOff + 8, 0x4760);
    writeU32(rom, hookOff + 10, thumbTarget);
  }
}

/**
 * Mini-ensamblador Thumb-1 compacto para construir el driver SRAM de 64 KB.
 */
class SramThumbAsm {
  constructor(baseAddr) {
    this.baseAddr = baseAddr >>> 0;
    this.bytes = [];
    this.labels = new Map();
    this.branches = [];
    this.lits = [];
  }

  label(name) {
    this.labels.set(name, this.bytes.length);
  }

  labelAddr(name) {
    const off = this.labels.get(name);
    if (off === undefined) throw new Error(`Etiqueta Thumb no encontrada: ${name}`);
    return (this.baseAddr + off) >>> 0;
  }

  emit16(hw) {
    this.bytes.push(hw & 0xff, (hw >>> 8) & 0xff);
  }

  emit32(w) {
    this.bytes.push(w & 0xff, (w >>> 8) & 0xff, (w >>> 16) & 0xff, (w >>> 24) & 0xff);
  }

  align4() {
    while ((this.bytes.length & 3) !== 0) this.emit16(0x46c0);
  }

  push(regMask, lr = false) {
    this.emit16(0xb400 | (lr ? 0x0100 : 0) | (regMask & 0xff));
  }

  pop(regMask, pc = false) {
    this.emit16(0xbc00 | (pc ? 0x0100 : 0) | (regMask & 0xff));
  }

  movImm(rd, imm8) {
    this.emit16(0x2000 | ((rd & 7) << 8) | (imm8 & 0xff));
  }

  movReg(rd, rs) {
    this.emit16(0x1c00 | ((rs & 7) << 3) | (rd & 7));
  }

  lslImm(rd, rs, imm5) {
    this.emit16(0x0000 | ((imm5 & 31) << 6) | ((rs & 7) << 3) | (rd & 7));
  }

  andReg(rd, rs) {
    this.emit16(0x4000 | ((rs & 7) << 3) | (rd & 7));
  }

  addReg(rd, rn, rm) {
    this.emit16(0x1800 | ((rm & 7) << 6) | ((rn & 7) << 3) | (rd & 7));
  }

  addImm8(rd, imm8) {
    this.emit16(0x3000 | ((rd & 7) << 8) | (imm8 & 0xff));
  }

  subImm8(rd, imm8) {
    this.emit16(0x3800 | ((rd & 7) << 8) | (imm8 & 0xff));
  }

  cmpImm(rd, imm8) {
    this.emit16(0x2800 | ((rd & 7) << 8) | (imm8 & 0xff));
  }

  cmpReg(rd, rm) {
    this.emit16(0x4280 | ((rm & 7) << 3) | (rd & 7));
  }

  ldrbImm(rd, rb, imm5) {
    this.emit16(0x7800 | ((imm5 & 31) << 6) | ((rb & 7) << 3) | (rd & 7));
  }

  strbImm(rd, rb, imm5) {
    this.emit16(0x7000 | ((imm5 & 31) << 6) | ((rb & 7) << 3) | (rd & 7));
  }

  bx(rs) {
    this.emit16(0x4700 | ((rs & 15) << 3));
  }

  ldrLit(rd, value) {
    const off = this.bytes.length;
    this.emit16(0x4800 | ((rd & 7) << 8));
    this.lits.push({ off, rd, value: value >>> 0 });
  }

  bCond(cond, label) {
    const off = this.bytes.length;
    this.emit16(0xd000 | ((cond & 15) << 8));
    this.branches.push({ off, label, cond });
  }

  b(label) {
    const off = this.bytes.length;
    this.emit16(0xe000);
    this.branches.push({ off, label, cond: null });
  }

  beq(label) { this.bCond(0, label); }
  bne(label) { this.bCond(1, label); }

  finalize() {
    // Emitir pool de literales al final (alineado a 4 bytes)
    this.align4();
    const poolMap = new Map();
    for (const lit of this.lits) {
      let poolOff = poolMap.get(lit.value);
      if (poolOff === undefined) {
        poolOff = this.bytes.length;
        this.emit32(lit.value);
        poolMap.set(lit.value, poolOff);
      }
      const pcAligned = (lit.off + 4) & ~3;
      const delta = poolOff - pcAligned;
      if (delta < 0 || delta > 1020 || (delta & 3) !== 0) {
        throw new Error(`Literal SRAM fuera de rango Thumb: ${delta}`);
      }
      const hw = 0x4800 | ((lit.rd & 7) << 8) | (delta >>> 2);
      this.bytes[lit.off] = hw & 0xff;
      this.bytes[lit.off + 1] = (hw >>> 8) & 0xff;
    }

    // Resolver saltos relativos
    for (const br of this.branches) {
      const targetOff = this.labels.get(br.label);
      if (targetOff === undefined) throw new Error(`Etiqueta no definida: ${br.label}`);
      const disp = (targetOff - (br.off + 4)) >> 1;
      let hw;
      if (br.cond !== null) {
        if (disp < -128 || disp > 127) throw new Error(`Salto condicional fuera de rango: ${br.label}`);
        hw = 0xd000 | ((br.cond & 15) << 8) | (disp & 0xff);
      } else {
        if (disp < -1024 || disp > 1023) throw new Error(`Salto incondicional fuera de rango: ${br.label}`);
        hw = 0xe000 | (disp & 0x07ff);
      }
      this.bytes[br.off] = hw & 0xff;
      this.bytes[br.off + 1] = (hw >>> 8) & 0xff;
    }

    return new Uint8Array(this.bytes);
  }
}

/**
 * Parchea una copia de la ROM GBA para usar SRAM 64 KB (0x0E000000).
 * @param {Uint8Array} inputRom ROM de entrada (no se muta)
 * @param {Function} scanAgbFlashSymbols Funcion del bundle web para localizar agb_flash
 */
function patchRomForSramRepro(inputRom, scanAgbFlashSymbols) {
  const rom = new Uint8Array(inputRom);
  const log = [];

  const scan = scanAgbFlashSymbols(rom);
  log.push(...scan.diagnostics);
  if (!scan.ready) {
    throw new Error(
      `No se localizaron las rutinas agb_flash 1M necesarias para convertir a SRAM 64 KB (${scan.diagnostics.join(' | ')}).`
    );
  }

  // Buscar 512 bytes de espacio libre 0xFF (alineado a 0x100) en la zona alta segura de la ROM
  let driverOff = -1;
  const searchStart = Math.max(0x00600000, rom.length - 0x00200000);
  const searchEnd = rom.length - 0x00001000;
  for (let probe = searchEnd & ~0xff; probe >= searchStart; probe -= 0x100) {
    if (isRangeAllFF(rom, probe, 0x200)) {
      driverOff = probe;
      break;
    }
  }
  if (driverOff < 0) {
    throw new Error('No se encontro espacio libre de 512 bytes (0xFF) para instalar el driver SRAM.');
  }

  const driverBaseAddr = (GBA_ROM_BASE + driverOff) >>> 0;
  const asm = new SramThumbAsm(driverBaseAddr);

  // --------------------------------------------------------------------------
  // 1) sram_nop_ok(): retorna 0 (usado para EraseFlashSector y WaitForFlashWrite)
  // --------------------------------------------------------------------------
  asm.label('sram_nop_ok');
  asm.movImm(0, 0);
  asm.bx(14);

  // --------------------------------------------------------------------------
  // 2) sram_read_flash(r0=sector, r1=offset, r2=dst, r3=size)
  //    src = 0x0E000000 + ((sector & 0x0F) << 12) + offset
  // --------------------------------------------------------------------------
  asm.label('sram_read_flash');
  asm.push(0x30, false); // push {r4, r5}
  asm.movImm(4, 0x0f);
  asm.andReg(0, 4);
  asm.lslImm(0, 0, 12);
  asm.addReg(0, 0, 1);
  asm.ldrLit(4, SRAM_BASE);
  asm.addReg(0, 0, 4); // r0 = src en SRAM
  asm.cmpImm(3, 0);
  asm.beq('sram_read_done');
  asm.label('sram_read_loop');
  asm.ldrbImm(5, 0, 0);
  asm.strbImm(5, 2, 0);
  asm.addImm8(0, 1);
  asm.addImm8(2, 1);
  asm.subImm8(3, 1);
  asm.bne('sram_read_loop');
  asm.label('sram_read_done');
  asm.pop(0x30, false);
  asm.bx(14);

  // --------------------------------------------------------------------------
  // 3) sram_program_sector(r0=sector, r1=src) -> copia 4096 bytes a SRAM, retorna 0
  // --------------------------------------------------------------------------
  asm.label('sram_program_sector');
  asm.push(0x30, false); // push {r4, r5}
  asm.movImm(4, 0x0f);
  asm.andReg(0, 4);
  asm.lslImm(0, 0, 12);
  asm.ldrLit(4, SRAM_BASE);
  asm.addReg(0, 0, 4); // r0 = dst en SRAM
  asm.movImm(2, 1);
  asm.lslImm(2, 2, 12); // r2 = 4096 (0x1000)
  asm.label('sram_prog_loop');
  asm.ldrbImm(5, 1, 0);
  asm.strbImm(5, 0, 0);
  asm.addImm8(1, 1);
  asm.addImm8(0, 1);
  asm.subImm8(2, 1);
  asm.bne('sram_prog_loop');
  asm.movImm(0, 0);
  asm.pop(0x30, false);
  asm.bx(14);

  // --------------------------------------------------------------------------
  // 4) sram_program_byte(r0=sector, r1=offset, r2=data) -> escribe 1 byte, retorna 0
  // --------------------------------------------------------------------------
  asm.label('sram_program_byte');
  asm.push(0x10, false); // push {r4}
  asm.movImm(4, 0x0f);
  asm.andReg(0, 4);
  asm.lslImm(0, 0, 12);
  asm.addReg(0, 0, 1);
  asm.ldrLit(4, SRAM_BASE);
  asm.addReg(0, 0, 4);
  asm.strbImm(2, 0, 0);
  asm.movImm(0, 0);
  asm.pop(0x10, false);
  asm.bx(14);

  // --------------------------------------------------------------------------
  // 5) sram_verify_sector(r0=sector, r1=src) -> compara 4096 bytes, retorna 0 si OK
  // --------------------------------------------------------------------------
  asm.label('sram_verify_sector');
  asm.movImm(2, 1);
  asm.lslImm(2, 2, 12); // r2 = 4096 y cae en sram_verify_nbytes

  // --------------------------------------------------------------------------
  // 6) sram_verify_nbytes(r0=sector, r1=src, r2=size) -> retorna 0 si OK, addr si difiere
  // --------------------------------------------------------------------------
  asm.label('sram_verify_nbytes');
  asm.push(0x70, false); // push {r4, r5, r6}
  asm.movImm(4, 0x0f);
  asm.andReg(0, 4);
  asm.lslImm(0, 0, 12);
  asm.ldrLit(4, SRAM_BASE);
  asm.addReg(0, 0, 4); // r0 = ptr SRAM
  asm.cmpImm(2, 0);
  asm.beq('sram_ver_ok');
  asm.label('sram_ver_loop');
  asm.ldrbImm(5, 0, 0);
  asm.ldrbImm(6, 1, 0);
  asm.cmpReg(5, 6);
  asm.bne('sram_ver_fail');
  asm.addImm8(0, 1);
  asm.addImm8(1, 1);
  asm.subImm8(2, 1);
  asm.bne('sram_ver_loop');
  asm.label('sram_ver_ok');
  asm.movImm(0, 0);
  asm.label('sram_ver_fail'); // en fallo r0 ya contiene la direccion SRAM que fallo
  asm.pop(0x70, false);
  asm.bx(14);

  // --------------------------------------------------------------------------
  // 7) sram_erase_chip(): borra los 64 KB completos de SRAM con 0xFF, retorna 0
  // --------------------------------------------------------------------------
  asm.label('sram_erase_chip');
  asm.push(0x10, false); // push {r4}
  asm.ldrLit(0, SRAM_BASE);
  asm.movImm(1, 1);
  asm.lslImm(1, 1, 16); // r1 = 65536 (64 KB)
  asm.movImm(4, 0xff);
  asm.label('sram_erase_loop');
  asm.strbImm(4, 0, 0);
  asm.addImm8(0, 1);
  asm.subImm8(1, 1);
  asm.bne('sram_erase_loop');
  asm.movImm(0, 0);
  asm.pop(0x10, false);
  asm.bx(14);

  const driverBytes = asm.finalize();
  if (driverBytes.length > 0x200) {
    throw new Error(`Driver SRAM excedio 512 bytes (${driverBytes.length} B).`);
  }
  rom.set(driverBytes, driverOff);

  const fnNopOk = asm.labelAddr('sram_nop_ok');
  const fnReadFlash = asm.labelAddr('sram_read_flash');
  const fnProgSector = asm.labelAddr('sram_program_sector');
  const fnProgByte = asm.labelAddr('sram_program_byte');
  const fnVerifySector = asm.labelAddr('sram_verify_sector');
  const fnVerifyNBytes = asm.labelAddr('sram_verify_nbytes');
  const fnEraseChip = asm.labelAddr('sram_erase_chip');

  // Hook 1: ReadFlashId() -> devuelve 0x09C2 (MX29L010)
  const readFlashIdOff = (scan.readFlashIdAddr - GBA_ROM_BASE) >>> 0;
  writeU16(rom, readFlashIdOff + 0, 0x2009); // mov r0, #0x09
  writeU16(rom, readFlashIdOff + 2, 0x0200); // lsl r0, r0, #8
  writeU16(rom, readFlashIdOff + 4, 0x30c2); // add r0, #0xC2
  writeU16(rom, readFlashIdOff + 6, 0x4770); // bx lr
  log.push(`SRAM: ReadFlashId @ ${formatHex(scan.readFlashIdAddr)} -> 0x09C2`);

  // Hook 2: Redirigir todas las tablas FlashSetupInfo encontradas hacia el driver SRAM
  for (const info of scan.setupInfos) {
    const baseOff = (info.structAddr - GBA_ROM_BASE) >>> 0;
    if (info.hasProgramByte) {
      writeU32(rom, baseOff + 0, (fnProgByte | 1) >>> 0);
      writeU32(rom, baseOff + 4, (fnProgSector | 1) >>> 0);
      writeU32(rom, baseOff + 8, (fnEraseChip | 1) >>> 0);
      writeU32(rom, baseOff + 12, (fnNopOk | 1) >>> 0);
      writeU32(rom, baseOff + 16, (fnNopOk | 1) >>> 0);
    } else {
      writeU32(rom, baseOff + 0, (fnProgSector | 1) >>> 0);
      writeU32(rom, baseOff + 4, (fnEraseChip | 1) >>> 0);
      writeU32(rom, baseOff + 8, (fnNopOk | 1) >>> 0);
      writeU32(rom, baseOff + 12, (fnNopOk | 1) >>> 0);
    }
  }
  log.push(`SRAM: ${scan.setupInfos.length} estructuras FlashSetupInfo redirigidas a 0x0E000000`);

  // Hook 3: Redirigir ReadFlash, VerifyFlashSector, VerifyFlashSectorNBytes
  writeRegSafeTrampoline(rom, (scan.readFlashAddr - GBA_ROM_BASE) >>> 0, fnReadFlash);
  writeRegSafeTrampoline(rom, (scan.verifyFlashSectorAddr - GBA_ROM_BASE) >>> 0, fnVerifySector);
  writeRegSafeTrampoline(rom, (scan.verifyFlashSectorNBytesAddr - GBA_ROM_BASE) >>> 0, fnVerifyNBytes);
  log.push(
    `SRAM: Hooked ReadFlash (${formatHex(scan.readFlashAddr)}), VerifySector (${formatHex(scan.verifyFlashSectorAddr)}), VerifyNBytes (${formatHex(scan.verifyFlashSectorNBytesAddr)})`
  );

  // Hook 4: Reemplazar firma ASCII "FLASH1M_V10x" por "SRAM_V113\0\0\0"
  if (scan.flashTagAddr !== null) {
    const tagOff = (scan.flashTagAddr - GBA_ROM_BASE) >>> 0;
    const replacement = 'SRAM_V113\0\0\0';
    for (let i = 0; i < replacement.length; i++) {
      rom[tagOff + i] = replacement.charCodeAt(i);
    }
    log.push(`SRAM: Firma SDK actualizada @ ${formatHex(scan.flashTagAddr)} -> SRAM_V113`);
  }

  log.push(`SRAM: Driver Thumb-1 instalado @ ${formatHex(driverBaseAddr)} (${driverBytes.length} bytes)`);

  return {
    patchedRom: rom,
    driverBaseAddr,
    driverSize: driverBytes.length,
    verificationLog: log,
  };
}

module.exports = {
  patchRomForSramRepro,
};
