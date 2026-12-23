#!/usr/bin/env node
/**
 * CLI de disección profunda de ROMs GBA (solo para desarrolladores/colaboradores).
 *
 * Uso:
 *   node rom-research/tools/rom-dissector-cli.mjs "ruta/a/tu_rom.gba"
 *
 * Detecta automáticamente el código GBA (AXVS, AXVE, AXPS, AXPE, BPGS, BPGE),
 * ejecuta el escáner real de `src/lib/` mediante `tsx`, imprime el resumen
 * en consola y guarda el volcado completo en `<nombre>_dissection_<CODE>.txt`.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const romPath = process.argv[2];
if (!romPath) {
  console.error('Uso: node rom-research/tools/rom-dissector-cli.mjs <ruta_rom.gba>');
  process.exit(1);
}

const resolvedPath = path.resolve(romPath);
if (!fs.existsSync(resolvedPath)) {
  console.error(`No se encontró el archivo: ${resolvedPath}`);
  process.exit(1);
}

const runnerScript = `
import fs from 'node:fs';
import path from 'node:path';
import { analyzeGbaRom } from './src/lib/gbaRomEngine.ts';
import { analyzeLeafGreenRom } from './src/lib/leafGreenRomEngine.ts';

const filePath = process.argv[1];
const fileName = path.basename(filePath);
const bytes = new Uint8Array(fs.readFileSync(filePath));

let gameCode = '';
for (let i = 0; i < 4; i++) {
  const c = bytes[0xac + i] ?? 0;
  gameCode += c >= 32 && c <= 126 ? String.fromCharCode(c) : '?';
}

let outputText = '';
if (gameCode === 'AXVS' || gameCode === 'AXVE' || gameCode === 'AXPS' || gameCode === 'AXPE') {
  const res = analyzeGbaRom(bytes, fileName, gameCode);
  outputText = res.diagnosticSummary ?? JSON.stringify(res.header, null, 2);
} else if (gameCode === 'BPGS' || gameCode === 'BPGE') {
  const res = analyzeLeafGreenRom(bytes, fileName, gameCode);
  outputText = res.diagnosticSummary;
} else {
  console.error('Código de juego no soportado aún:', gameCode);
  process.exit(2);
}

const outFile = path.join(
  path.dirname(filePath),
  fileName.replace(/\\.gba$/i, '') + '_dissection_' + gameCode + '.txt'
);
fs.writeFileSync(outFile, outputText, 'utf8');
console.log(outputText.split('\\n').slice(0, 14).join('\\n'));
console.log('\\n✔ Volcado completo guardado en:', outFile);
`;

const result = spawnSync('npx', ['tsx', '-e', runnerScript, resolvedPath], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

process.exit(result.status ?? 1);
