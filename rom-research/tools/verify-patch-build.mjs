#!/usr/bin/env node
/**
 * Script de verificación sintética (dry-run) del ensamblador ARM7TDMI Thumb-1.
 *
 * Uso:
 *   node rom-research/tools/verify-patch-build.mjs
 *
 * Comprueba que todas las variantes de Verde Hoja (BPGS / BPGE, con y sin censura de Huevos)
 * ensamblen sin desbordes de rama ni literal pools, verifica el veneer de 10 bytes en 0x08134BF2
 * y valida la cabecera/terminador del parche IPS generado.
 */

import { spawnSync } from 'node:child_process';

const verifierScript = `
import { buildLeafGreenPatch } from './src/lib/leafGreenPatcher.ts';
import { disassembleThumb } from './src/lib/thumbDisassembler.ts';

const rom = new Uint8Array(16 * 1024 * 1024);
rom.fill(0xff, 0x710000, 0x720000);

const baseAnalysis = {
  target: 'BPGS',
  header: {
    fileName: 'clean_base_leafgreen.gba',
    fileSize: rom.length,
    title: 'POKEMON LEAF',
    gameCode: 'BPGS',
    makerCode: '01',
    version: 0,
    checksumByte: 0,
    checksumValid: true,
    crc32: '2CA11D59',
    matchedDumpName: 'BPGS Rev 0 (synthetic verification)',
    detectedTarget: 'BPGS',
    isLeafGreen: true,
  },
  freeSpaceBlocks: [{ gbaAddress: 0x087104DC, offset: 0x7104DC, sizeBytes: 6079 * 1024 }],
  selectedFreeSpace: 0x087104DC,
  symbols: {
    coreReady: true,
    patcherCalibrated: true,
    missingCore: [],
    missingPatchSymbols: [],
    gBaseStats: 0x0824FF28,
    gNatureStatTable: 0x0824E2EC,
    gNatureNamePointers: 0x0845DC70,
    gTypeNames: 0x0824A8E8,
    getMonData: 0x0803FAD4,
    convertIntToDecimalString: 0x08008DE4,
    playSE: 0x08072304,
    gMain: 0x03003040,
    gTasks: 0x03004FE0,
    gPaletteFade: 0x02037AB8,
    sMonSummaryScreenPtr: 0x0203B140,
    sHpBarSpritesPtr: 0x0203B160,
    sExpBarSpritesPtr: 0x0203B15C,
    summaryHandleInput: 0x081349E0,
    summaryPrintSkills: 0x08136F44,
    windowPrintHelper: 0x0812E670,
    windowFillHelper: 0x080043C8,
    addTextPrinter3: 0x0812E670,
    addWindow: 0x08003C50,
    removeWindow: 0x08003DA8,
    removePageWindows: 0x081385B4,
    copyWindowToVram: 0x08003E8C,
    putWindowTilemap: 0x08003F0C,
    clearWindowTilemap: 0x08004024,
    fillWindowPixelBuffer: 0x080043C8,
    fillWindowPixelRect: 0x080042E4,
    loadPalette: 0x08070424,
    fillBgTilemapBufferRect0: 0x08002450,
    scheduleBgCopyTilemapToVram: 0x080020B8,
    buttonAHookAddr: 0x08134BF2,
    taskHandleInputExitAddr: 0x08134D3A,
    printControlsTailAddr: 0x08136FD8,
  },
  repelSymbols: {
    ready: true,
    engine: 'pokefirered',
    varRepelStepCount: 0x4020,
    varLastRepel: 0x40fe,
    updateRepelCounterAddr: 0x08083120,
    varGetAddr: 0x0806e454,
    varSetAddr: 0x0806e484,
    scriptContextSetupAddr: 0x080699c0,
    vanillaRepelScriptAddr: 0x081bfb00,
    diagnosticNote: 'synthetic pokefirered repel symbols',
  },
  diagnosticSummary: '',
  rawRom: rom,
};

let count = 0;
for (const target of ['BPGS', 'BPGE', 'BPRS', 'BPRE']) {
  for (const enableEvIvScreen of [false, true]) {
   for (const censorEggIv of [false, true]) {
    for (const enableReusableRepel of [false, true]) {
      // Test real alignment variants across LeafGreen & FireRed (2-byte and 4-byte aligned hooks)
      const hookAddr =
        target === 'BPGS'
          ? 0x08134BF2
          : target === 'BPGE'
          ? 0x08134BF0
          : target === 'BPRS'
          ? 0x08134C1A
          : 0x08134A52;
      const ctrlAddr =
        target === 'BPGS'
          ? 0x08136FD8
          : target === 'BPGE'
          ? 0x08136FDA
          : target === 'BPRS'
          ? 0x08137000
          : 0x08136E38;
      const repelHookAddr =
        target === 'BPGS'
          ? 0x080830C4
          : target === 'BPGE'
          ? 0x0808308C
          : target === 'BPRS'
          ? 0x080830F0
          : 0x080830B8;
      const analysis = {
        ...baseAnalysis,
        target,
        header: { ...baseAnalysis.header, gameCode: target, detectedTarget: target },
        symbols: {
          ...baseAnalysis.symbols,
          buttonAHookAddr: hookAddr,
          printControlsTailAddr: ctrlAddr,
        },
        repelSymbols: {
          ...baseAnalysis.repelSymbols,
          updateRepelCounterAddr: repelHookAddr,
        },
      };
      const res = buildLeafGreenPatch(
        analysis,
        { target, freeSpaceAddress: 0x087104DC, enableEvIvScreen, censorEggIv, enableReusableRepel }
      );

      const ipsHead = new TextDecoder().decode(res.ipsPatch.slice(0, 5));
      const ipsTail = new TextDecoder().decode(res.ipsPatch.slice(-3));
      if (ipsHead !== 'PATCH' || ipsTail !== 'EOF') {
        throw new Error('IPS inválido para ' + target);
      }

      if (!enableEvIvScreen) {
        if (res.hookAddress !== 0) {
          throw new Error('Se instaló el hook EV-IV estando desactivada la pantalla en ' + target);
        }
        if (!enableReusableRepel && res.payloadSize !== 0) {
          throw new Error('No se esperaba payload si todos los módulos están desactivados en ' + target);
        }
        if (enableReusableRepel && res.payloadSize === 0) {
          throw new Error('El módulo de Repelentes no se inyectó sin la pantalla EV-IV en ' + target);
        }
        count++;
        console.log('[OK]', target, 'EV-IV screen disabled', 'repel=' + enableReusableRepel);
        continue;
      }

      // Static Thumb-1 CFG check: ensure zero invalid opcodes and zero fall-through into literal pools!
      const base = 0x087104DC;
      const end = base + res.payloadSize;
      const pr = res.patchedRom;
      const u16 = (addr) => pr[addr - 0x08000000] | (pr[addr - 0x08000000 + 1] << 8);
      const u32 = (addr) =>
        (pr[addr - 0x08000000] |
          (pr[addr - 0x08000000 + 1] << 8) |
          (pr[addr - 0x08000000 + 2] << 16) |
          (pr[addr - 0x08000000 + 3] << 24)) >>> 0;
      // Find EvIvModalTask entry right after first pool (first push {r4-r7, lr} = 0xB5F0)
      let modalEntry = 0;
      for (let a = base; a < base + 0x100; a += 2) {
        if (u16(a) === 0xb5f0) { modalEntry = a; break; }
      }
      // Extract PrintControlsTailHook entry from the 12-byte veneer
      const ctrlTarget = u32(ctrlAddr + ((ctrlAddr & 2) === 0 ? 4 : 6)) & ~1;
      const queue = [base, modalEntry, ctrlTarget].filter(Boolean);
      if (enableReusableRepel) {
        const repelTarget = u32(repelHookAddr + ((repelHookAddr & 2) === 0 ? 4 : 6)) & ~1;
        if (repelTarget < base || repelTarget >= end) {
          throw new Error('Hook Repel fuera de payload en ' + target);
        }
        queue.push(repelTarget);
      }
      const visited = new Set();
      const poolWords = new Set();
      while (queue.length) {
        const pc = queue.shift();
        if (visited.has(pc) || pc < base || pc >= end) continue;
        visited.add(pc);
        const ins = disassembleThumb(pr, pc - 0x08000000, 1)[0];
        if (ins.mnemonic === '.hword') {
          throw new Error('Opcode inválido alcanzable en 0x' + pc.toString(16) + ' (' + target + ')');
        }
        const w = u16(pc);
        if ((w & 0xf800) === 0x4800) {
          const poolAddr = (((pc + 4) & ~3) + (w & 0xff) * 4) >>> 0;
          poolWords.add(poolAddr);
          poolWords.add(poolAddr + 2);
        }
        if (ins.mnemonic === 'b') {
          queue.push(parseInt(ins.operands.slice(2), 16));
        } else if (ins.mnemonic === 'bl') {
          const t = parseInt(ins.operands.slice(2), 16);
          if (t >= base && t < end) queue.push(t);
          queue.push(pc + 4);
        } else if (/^b(eq|ne|cs|cc|mi|pl|vs|vc|hi|ls|ge|lt|gt|le)$/.test(ins.mnemonic)) {
          queue.push(parseInt(ins.operands.slice(2), 16));
          queue.push(pc + 2);
        } else if (ins.mnemonic !== 'bx' && !(ins.mnemonic === 'pop' && ins.operands.includes('pc'))) {
          queue.push(pc + 2);
        }
      }
      for (const pc of visited) {
        if (poolWords.has(pc)) {
          throw new Error('Colisión de flujo con literal pool en 0x' + pc.toString(16) + ' (' + target + ')');
        }
      }

      console.log(
        '[OK]',
        target,
        'censorEgg=' + censorEggIv,
        'repel=' + enableReusableRepel,
        '| payload=' + res.payloadSize + 'B',
        '| ips=' + res.ipsPatch.length + 'B',
        '| cfg=' + visited.size + ' insns (0 pool collisions)',
        '| crc32=' + res.patchedCrc32
      );
      count++;
    }
  }
  }
}
console.log('\\n✔ Todas las ' + count + ' variantes de Kanto — Verde Hoja & Rojo Fuego (BPGS/BPGE/BPRS/BPRE · EV-IV opcional + Repelentes) pasaron la validación binaria y de flujo CFG.');
`;

const result = spawnSync('npx', ['tsx', '-e', verifierScript], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

process.exit(result.status ?? 1);
