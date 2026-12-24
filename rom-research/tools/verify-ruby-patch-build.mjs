#!/usr/bin/env node
/**
 * Script de verificación sintética (dry-run) del ensamblador ARM7TDMI Thumb-1 para Rubí y Zafiro.
 *
 * Uso:
 *   node rom-research/tools/verify-ruby-patch-build.mjs
 *
 * Comprueba que las 8 variantes de Hoenn (AXVS, AXVE, AXPS, AXPE × censura de Huevos off/on)
 * ensamblen sin desbordes de rama ni literal pools, verifica los 3 trampolines de hooks y ejecuta
 * un recorrido estático del grafo de flujo (CFG) desde cada punto de entrada + task_ev_iv_wait.
 */

import { spawnSync } from 'node:child_process';

const verifierScript = `
import { patchRubyRomBinary } from './src/lib/thumbPatcher.ts';
import { disassembleThumb } from './src/lib/thumbDisassembler.ts';

const rom = new Uint8Array(16 * 1024 * 1024);
rom.fill(0xff, 0x710000, 0x720000);

// Real verified pokeruby addresses (e.g., AXVS/AXVE/AXPS/AXPE)
// Ensure summaryPrintColoredText has a valid 4-arg prologue (push {r4-r7, lr} = 0xB5F0, no sub sp)
const printColoredOff = 0x09e120;
rom[printColoredOff] = 0xf0;
rom[printColoredOff + 1] = 0xb5;
rom[printColoredOff + 2] = 0x00;
rom[printColoredOff + 3] = 0x00;

const baseNative = {
  ready: true,
  missing: [],
  gBaseStats: 0x081fec18,
  gNatureStatTable: 0x08207978,
  gNatureNamePointers: 0x083d2374,
  gTypeNames: 0x081f9864,
  getMonData: 0x0803be04,
  convertIntToDecimalString: 0x080088d8,
  gStringVar1: 0x02021cd0,
  gMain: 0x03001770,
  gTasks: 0x03004b20,
  gPaletteFade: 0x0202f388,
  gPlttBufferUnfaded: 0x0202eb88,
  gPlttBufferFaded: 0x0202ef88,
  eSummaryScreenData: 0x02018000,
  summaryHandleInput: 0x0809e860,
  summaryPrintSkills: 0x080a0214,
  summaryEnterSkills: 0x0809fb20,
  summaryPrintSkillsLabels: 0x0809fc40,
  summaryRedrawSkills: 0x0809fd10,
  summaryClearSkills: 0x0809fb90,
  summaryGetCurrentMon: 0x0809e690,
  summaryPrintColoredText: 0x08000000 + printColoredOff,
  menuPrintText: 0x08072a18,
  menuEraseWindowRect: 0x08071f4c,
  menuBlankWindowRect: 0x08072004,
  playSE: 0x080722cc,
  summaryChangeMon: 0x0809ec10,
};

for (const target of ['AXVS', 'AXVE', 'AXPS', 'AXPE']) {
  for (const enableEggCensor of [false, true]) {
    // Vary 4-byte vs 2-byte hook alignment across targets to test trampoline alignment paths
    const alignBump = (target === 'AXVE' || target === 'AXPE') ? 2 : 0;
    const analysis = {
      mode: 'live-rom',
      target,
      header: {
        fileName: 'clean_base_' + target + '.gba',
        fileSize: rom.length,
        title: target.startsWith('AXV') ? 'POKEMON RUBY' : 'POKEMON SAPP',
        gameCode: target,
        makerCode: '01',
        version: 1,
        checksumByte: 0,
        checksumValid: true,
        crc32: '610B9B39',
        matchedDumpName: target + ' synthetic verification',
        detectedTarget: target,
        isRuby: target.startsWith('AXV'),
        isSapphire: target.startsWith('AXP'),
      },
      symbols: [],
      freeSpaceBlocks: [{ gbaAddress: 0x087104dc, offset: 0x7104dc, sizeBytes: 6000 * 1024 }],
      selectedFreeSpace: 0x087104dc,
      skillsRangeStart: 0x0809e000,
      skillsRangeEnd: 0x080a2000,
      statCandidates: [],
      nativeSymbols: {
        ...baseNative,
        summaryHandleInput: baseNative.summaryHandleInput + alignBump,
        summaryEnterSkills: baseNative.summaryEnterSkills + alignBump,
        summaryRedrawSkills: baseNative.summaryRedrawSkills + alignBump,
      },
      diagnosticSummary: '',
      rawRom: rom,
    };

    const res = patchRubyRomBinary(analysis, { enableEggCensor });
    if (!res.verifiedReadback) {
      throw new Error('verifiedReadback=false para ' + target);
    }

    const base = res.injectedPayloadAddr;
    const end = base + res.injectedPayloadBytes.length;
    const pr = res.patchedRom;
    const u16 = (addr) => pr[addr - 0x08000000] | (pr[addr - 0x08000000 + 1] << 8);
    const u32 = (addr) =>
      (pr[addr - 0x08000000] |
        (pr[addr - 0x08000000 + 1] << 8) |
        (pr[addr - 0x08000000 + 2] << 16) |
        (pr[addr - 0x08000000 + 3] << 24)) >>> 0;

    // Extract targets of all 3 trampolines
    const entryPoints = [];
    for (const h of res.hooks) {
      const wordAddr = h.addr + ((h.addr & 2) === 0 ? 4 : 6);
      const targetAddr = u32(wordAddr) & ~1;
      if (targetAddr < base || targetAddr >= end) {
        throw new Error('Trampolín fuera de payload: ' + h.name + ' -> 0x' + targetAddr.toString(16));
      }
      entryPoints.push(targetAddr);
    }

    // Also discover any internal function pointers loaded via ldr rX, [pc, #imm] (e.g., task_ev_iv_wait)
    const visited = new Set();
    const poolWords = new Set();
    const queue = [...entryPoints];

    while (queue.length) {
      const pc = queue.shift();
      if (visited.has(pc) || pc < base || pc >= end) continue;
      visited.add(pc);
      const ins = disassembleThumb(pr, pc - 0x08000000, 1)[0];
      if (!ins || ins.mnemonic === '.hword') {
        throw new Error('Opcode inválido alcanzable en 0x' + pc.toString(16) + ' (' + target + ')');
      }
      const w = u16(pc);
      if ((w & 0xf800) === 0x4800) {
        const poolAddr = (((pc + 4) & ~3) + (w & 0xff) * 4) >>> 0;
        poolWords.add(poolAddr);
        poolWords.add(poolAddr + 2);
        if (poolAddr >= base && poolAddr + 4 <= end) {
          const val = u32(poolAddr);
          // If it's a Thumb function pointer inside our payload (odd address), add to CFG!
          if ((val & 1) === 1 && (val & ~1) >= base && (val & ~1) < end) {
            queue.push(val & ~1);
          }
        }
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
      'censorEgg=' + enableEggCensor,
      '| payload=' + res.injectedPayloadBytes.length + 'B',
      '| cfg=' + visited.size + ' insns (0 pool collisions)',
      '| crc32=' + res.patchedCrc32
    );

    if (!enableEggCensor) {
      for (const h of res.hooks) {
        const cnt = (h.addr & 2) ? 3 : 2;
        const dis = disassembleThumb(pr, h.fileOffset, cnt);
        console.log('     ' + h.name + ':', dis.map((i) => i.mnemonic + ' ' + i.operands).join(' ; '));
      }
    }
  }
}
console.log('\\n✔ Todas las 8 variantes de Rubí/Zafiro ensamblaron y pasaron la validación binaria y de flujo CFG.');
`;

const result = spawnSync('npx', ['tsx', '-e', verifierScript], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

process.exit(result.status ?? 1);
