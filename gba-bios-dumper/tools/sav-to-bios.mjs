#!/usr/bin/env node
/**
 * Conversor y validador PC (v2.0):
 *   .sav (SRAM / GBA Flash) o .gba (volcado Flash NOR sin pila) -> gba_bios.bin (16 KB exactos)
 *
 * Uso:
 *   node tools/sav-to-bios.mjs archivo.sav [gba_bios.bin]
 *   node tools/sav-to-bios.mjs volcado_cartucho.gba [gba_bios.bin]
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const BIOS_SIZE = 16384; // 16 KB exactos (0x4000)
const NOR_MAGIC = Buffer.from('GBABIOSDUMP1', 'ascii');

// Hashes conocidos de BIOS oficiales de GBA y DS/DS Lite (modo GBA)
const KNOWN_SHA256 = {
  'fd2547724b505f487e6dcb29ec2ecff3af35a841a77ab2e85fd87350abd36570': 'GBA / GBA SP / GB Micro (Oficial)',
  '782eb3894237ec6aa411b78ffee19078bacf10413856d33cda10b44fd9c2856b': 'Nintendo DS / DS Lite - Modo GBA (Oficial)',
};

function computeCrc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 1) !== 0 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (~crc) >>> 0;
}

function computeWordSum(buf) {
  let sum = 0;
  for (let i = 0; i < buf.length; i += 4) {
    sum = (sum + buf.readUInt32LE(i)) >>> 0;
  }
  return sum >>> 0;
}

function fmtHex8(n) {
  return '0x' + (n >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

function main() {
  const args = process.argv.slice(2);
  if (args.length < 1) {
    console.error('Uso: node tools/sav-to-bios.mjs <archivo.sav | volcado.gba> [gba_bios.bin]');
    process.exit(1);
  }

  const inputPath = path.resolve(args[0]);
  const outputPath = path.resolve(args[1] || path.join(path.dirname(inputPath), 'gba_bios.bin'));

  if (!fs.existsSync(inputPath)) {
    console.error(`ERROR: No existe el archivo: ${inputPath}`);
    process.exit(1);
  }

  const raw = fs.readFileSync(inputPath);
  if (raw.length < BIOS_SIZE) {
    console.error(`ERROR: El archivo es demasiado pequeno (${raw.length} bytes; se requieren al menos 16,384 bytes).`);
    process.exit(1);
  }

  let biosBuf = null;
  let sourceKind = '';

  // 1. Detectar cabecera firmada "GBABIOSDUMP1" (v1 o v2 — presente en volcados NOR .gba y en Flash/SRAM 64KB+)
  const magicOff = raw.indexOf(NOR_MAGIC);
  if (magicOff !== -1 && magicOff + 32 + BIOS_SIZE <= raw.length) {
    const version = raw.readUInt32LE(magicOff + 12);
    const size = raw.readUInt32LE(magicOff + 16);
    const expectedCrc = raw.readUInt32LE(magicOff + 20);
    const expectedSum = raw.readUInt32LE(magicOff + 24);

    if ((version === 1 || version === 2) && size === BIOS_SIZE) {
      const candidate = raw.subarray(magicOff + 32, magicOff + 32 + BIOS_SIZE);
      const actualCrc = computeCrc32(candidate);
      const actualSum = computeWordSum(candidate);
      if (actualCrc !== expectedCrc || actualSum !== expectedSum) {
        console.error(
          `ERROR: Cabecera firmada GBABIOSDUMP1 v${version} hallada en 0x${magicOff.toString(16).toUpperCase()}, ` +
            `pero la integridad no coincide (CRC=${fmtHex8(actualCrc)} vs ${fmtHex8(expectedCrc)}).`
        );
        process.exit(1);
      }
      biosBuf = Buffer.from(candidate);
      sourceKind = `Bloque firmado GBABIOSDUMP1 v${version} (offset 0x${magicOff.toString(16).toUpperCase()})`;
    }
  }

  // 2. Si no tiene cabecera firmada, tratar como archivo SRAM/Flash raw (.sav -> primeros 16,384 bytes)
  if (!biosBuf) {
    biosBuf = Buffer.from(raw.subarray(0, BIOS_SIZE));
    sourceKind = 'SRAM / Flash RAW (.sav, primeros 16,384 bytes)';
  }

  // Comprobar que no este vacio (todo 0x00 o todo 0xFF)
  const allZero = biosBuf.every((b) => b === 0x00);
  const allFF = biosBuf.every((b) => b === 0xff);
  if (allZero || allFF) {
    console.error('ERROR: Los 16 KB extraidos estan vacios (todo 0x00 o 0xFF). No se encontro ninguna BIOS guardada.');
    process.exit(1);
  }

  const crc32 = computeCrc32(biosBuf);
  const wordSum = computeWordSum(biosBuf);
  const sha256 = crypto.createHash('sha256').update(biosBuf).digest('hex');
  const knownLabel = KNOWN_SHA256[sha256] || null;

  fs.writeFileSync(outputPath, biosBuf);

  console.log('====================================================');
  console.log('  GBA BIOS EXTRACTOR v2.0 - RESULTADO');
  console.log('====================================================');
  console.log(`Origen  : ${sourceKind}`);
  console.log(`Salida  : ${outputPath} (${biosBuf.length} bytes)`);
  console.log(`SWI Sum : ${fmtHex8(wordSum)}${wordSum === 0xbaae1880 ? ' (DS / DS Lite)' : wordSum === 0xbaae187f ? ' (GBA)' : ''}`);
  console.log(`CRC32   : ${fmtHex8(crc32)}`);
  console.log(`SHA-256 : ${sha256}`);
  if (knownLabel) {
    console.log(`Estado  : [OK] BIOS AUTENTICA VERIFICADA -> ${knownLabel}`);
  } else if (wordSum === 0xbaae187f || wordSum === 0xbaae1880) {
    console.log('Estado  : [OK] Suma SWI 0x0D oficial valida.');
  } else {
    console.log('Estado  : [AVISO] Archivo generado, pero el hash no coincide con una BIOS oficial conocida.');
  }
  console.log('====================================================');
}

main();
