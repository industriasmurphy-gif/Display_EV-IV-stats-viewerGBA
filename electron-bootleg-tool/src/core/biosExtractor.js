/**
 * src/core/biosExtractor.js
 *
 * Extrae y valida la BIOS autentica de Game Boy Advance (16,384 bytes exactos -> gba_bios.bin)
 * a partir de:
 *   - Un volcado .gba obtenido de un cartucho pirata sin pila (bloque firmado "GBABIOSDUMP1" v1/v2 en 0x020000)
 *   - Un archivo .sav / .srm / .dsv / .raw / .bin extraido de SRAM/FRAM o GBA Flash 512K/1M
 *     (detecta primero el bloque firmado "GBABIOSDUMP1" en 0x4000 si existe, o usa los primeros 16 KB RAW).
 *
 * Valida CRC32, suma SWI 0x0D (0xBAAE1880 Nintendo DS/DS Lite | 0xBAAE187F GBA/SP/Micro)
 * y SHA-256 oficial de Nintendo. No modifica nunca el archivo de origen.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const BIOS_SIZE = 0x4000; // 16,384 bytes exactos
const MAGIC_SIG = Buffer.from('GBABIOSDUMP1', 'ascii');

const KNOWN_OFFICIAL_SHA256 = {
  fd2547724b505f487e6dcb29ec2ecff3af35a841a77ab2e85fd87350abd36570: {
    consoleLabel: 'Game Boy Advance / GBA SP / GB Micro (Oficial)',
    official: true,
  },
  '782eb3894237ec6aa411b78ffee19078bacf10413856d33cda10b44fd9c2856b': {
    consoleLabel: 'Nintendo DS / DS Lite — Modo GBA (Oficial)',
    official: true,
  },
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

function extractBiosBufferFromFile(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`No existe el archivo: ${filePath}`);
  }

  const raw = fs.readFileSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const warnings = [];
  const logs = [];

  logs.push(`[BIOS] Archivo origen: ${path.basename(filePath)} (${raw.length.toLocaleString()} bytes)`);

  if (raw.length < BIOS_SIZE) {
    throw new Error(
      `El archivo es demasiado pequeno (${raw.length} bytes). Se necesitan al menos 16,384 bytes (16 KB).`
    );
  }

  let biosBuf = null;
  let sourceKind = '';
  let signedVersion = null;
  let signedOffsetHex = null;

  // 1. Buscar firma "GBABIOSDUMP1" (v1 o v2 — usada por gba-bios-dumper.gba en NOR y Flash/SRAM 64KB+)
  let searchFrom = 0;
  while (searchFrom < raw.length) {
    const magicOff = raw.indexOf(MAGIC_SIG, searchFrom);
    if (magicOff === -1) break;
    if (magicOff + 32 + BIOS_SIZE <= raw.length) {
      const version = raw.readUInt32LE(magicOff + 12);
      const payloadSize = raw.readUInt32LE(magicOff + 16);
      const expectedCrc = raw.readUInt32LE(magicOff + 20);
      const expectedSum = raw.readUInt32LE(magicOff + 24);

      if ((version === 1 || version === 2) && payloadSize === BIOS_SIZE) {
        const candidate = raw.subarray(magicOff + 32, magicOff + 32 + BIOS_SIZE);
        const actualCrc = computeCrc32(candidate);
        const actualSum = computeWordSum(candidate);

        if (actualCrc === expectedCrc && actualSum === expectedSum) {
          biosBuf = Buffer.from(candidate);
          signedVersion = version;
          signedOffsetHex = '0x' + magicOff.toString(16).toUpperCase().padStart(6, '0');
          sourceKind =
            ext === '.gba'
              ? `Volcado NOR sin pila — bloque GBABIOSDUMP1 v${version} (${signedOffsetHex})`
              : `Volcado .sav firmado — bloque GBABIOSDUMP1 v${version} (${signedOffsetHex})`;
          logs.push(
            `[BIOS] Cabecera firmada GBABIOSDUMP1 v${version} verificada en ${signedOffsetHex} (CRC ${fmtHex8(actualCrc)} OK)`
          );
          break;
        } else {
          warnings.push(
            `Se encontro una cabecera GBABIOSDUMP1 v${version} en 0x${magicOff.toString(16).toUpperCase()}, pero su CRC no coincide (${fmtHex8(actualCrc)} vs ${fmtHex8(expectedCrc)}).`
          );
        }
      }
    }
    searchFrom = magicOff + MAGIC_SIG.length;
  }

  // 2. Respaldo RAW para archivos .sav / .srm / .dsv / .bin (primeros 16,384 bytes)
  if (!biosBuf) {
    if (ext === '.gba') {
      throw new Error(
        'Este archivo .gba no contiene ningun bloque firmado "GBABIOSDUMP1". Asegurate de ejecutar primero "GUARDAR BIOS" dentro de gba-bios-dumper.gba en tu DS Lite/GBA antes de extraer el volcado.'
      );
    }
    biosBuf = Buffer.from(raw.subarray(0, BIOS_SIZE));
    sourceKind = 'SRAM / GBA Flash RAW (primeros 16,384 bytes)';
    logs.push('[BIOS] Modo RAW: leyendo primeros 16,384 bytes del archivo .sav/.bin.');
  }

  // Comprobar que no este vacio (todo 0x00 o todo 0xFF)
  const allZero = biosBuf.every((b) => b === 0x00);
  const allFF = biosBuf.every((b) => b === 0xff);
  if (allZero || allFF) {
    throw new Error(
      `Los 16 KB extraidos estan completamente vacios (${allZero ? 'todo 0x00' : 'todo 0xFF'}). La BIOS no se guardo o la memoria perdio energia.`
    );
  }

  const crc32 = computeCrc32(biosBuf);
  const wordSum = computeWordSum(biosBuf);
  const sha256 = crypto.createHash('sha256').update(biosBuf).digest('hex');
  const known = KNOWN_OFFICIAL_SHA256[sha256] || null;

  let consoleDetected = 'Desconocida / Personalizada';
  let status = 'warning';
  let statusLabel = 'Hash no coincide con BIOS oficial conocida';

  if (known) {
    consoleDetected = known.consoleLabel;
    status = 'verified';
    statusLabel = 'BIOS AUTENTICA VERIFICADA (SHA-256 oficial)';
  } else if (wordSum === 0xbaae1880) {
    consoleDetected = 'Nintendo DS / DS Lite (Modo GBA)';
    status = 'verified';
    statusLabel = 'Suma SWI 0x0D valida (0xBAAE1880)';
  } else if (wordSum === 0xbaae187f) {
    consoleDetected = 'Game Boy Advance / SP / Micro';
    status = 'verified';
    statusLabel = 'Suma SWI 0x0D valida (0xBAAE187F)';
  } else {
    warnings.push(
      'El checksum SWI 0x0D y el SHA-256 no coinciden con las BIOS oficiales conocidas de GBA o DS Lite. Revisa que el volcado provenga de gba-bios-dumper.gba.'
    );
  }

  logs.push(`[BIOS] Consola : ${consoleDetected}`);
  logs.push(`[BIOS] CRC32   : ${fmtHex8(crc32)}`);
  logs.push(`[BIOS] SWI 0x0D: ${fmtHex8(wordSum)}`);
  logs.push(`[BIOS] SHA-256 : ${sha256}`);
  logs.push(`[BIOS] Estado  : ${statusLabel}`);

  return {
    biosBuffer: biosBuf,
    analysis: {
      filePath,
      fileName: path.basename(filePath),
      inputSizeBytes: raw.length,
      outputSizeBytes: biosBuf.length,
      sourceKind,
      signedVersion,
      signedOffsetHex,
      crc32Hex: fmtHex8(crc32),
      wordSumHex: fmtHex8(wordSum),
      sha256,
      consoleDetected,
      status,
      statusLabel,
      suggestedFileName: 'gba_bios.bin',
      warnings,
      logs,
    },
  };
}

function analyzeBiosSourceFile(filePath) {
  const { analysis } = extractBiosBufferFromFile(filePath);
  return analysis;
}

module.exports = {
  BIOS_SIZE,
  analyzeBiosSourceFile,
  extractBiosBufferFromFile,
};
