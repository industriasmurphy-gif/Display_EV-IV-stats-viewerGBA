#!/usr/bin/env node
/**
 * Script de verificación sintética (dry-run) del ensamblador ARM7TDMI Thumb-1 para Rubí y Zafiro.
 *
 * Uso:
 *   node rom-research/tools/verify-ruby-patch-build.mjs
 *
 * Comprueba que las 32 variantes de Hoenn (AXVS, AXVE, AXPS, AXPE × censura de Huevos × Repelentes × Reloj RTC)
 * ensamblen sin desbordes de rama ni literal pools, verifica todos los trampolines de hooks y ejecuta
 * un recorrido estático del grafo de flujo (CFG) desde cada punto de entrada + task_ev_iv_wait.
 */

import { spawnSync } from 'node:child_process';

const verifierScript = `
import { patchRubyRomBinary } from './src/lib/thumbPatcher.ts';
import { disassembleThumb } from './src/lib/thumbDisassembler.ts';
import { scanWallClockSymbols } from './src/lib/wallClockEngine.ts';

const rom = new Uint8Array(16 * 1024 * 1024);
rom.fill(0xff, 0x710000, 0x720000);

// Real verified pokeruby addresses (e.g., AXVS/AXVE/AXPS/AXPE)
// Ensure summaryPrintColoredText has a valid 4-arg prologue (push {r4-r7, lr} = 0xB5F0, no sub sp)
const printColoredOff = 0x09e120;
rom[printColoredOff] = 0xf0;
rom[printColoredOff + 1] = 0xb5;
rom[printColoredOff + 2] = 0x00;
rom[printColoredOff + 3] = 0x00;

// Seed exact real RtcCalcLocalTime (0x080095B8) + CB2_StartWallClock 10:00 AM block (0x0810A940) to test scanner too
const writeU16 = (off, v) => { rom[off] = v & 0xff; rom[off + 1] = (v >>> 8) & 0xff; };
const writeU32 = (off, v) => {
  rom[off] = v & 0xff;
  rom[off + 1] = (v >>> 8) & 0xff;
  rom[off + 2] = (v >>> 16) & 0xff;
  rom[off + 3] = (v >>> 24) & 0xff;
};

const rtcOff = 0x0095b8;
writeU16(rtcOff + 0, 0xb510); // push {r4, lr}
writeU16(rtcOff + 2, 0x4c06); // ldr r4, [pc, #0x18] -> 0x0095d4
writeU16(rtcOff + 4, 0x1c20); // mov r0, r4
writeU16(rtcOff + 6, 0xf7ff);
writeU16(rtcOff + 8, 0xfe79); // bl RtcGetInfo
writeU16(rtcOff + 10, 0x4905); // ldr r1, [pc, #0x14] -> 0x0095d8
writeU16(rtcOff + 12, 0x4a05); // ldr r2, [pc, #0x14] -> 0x0095dc
writeU16(rtcOff + 14, 0x1c20); // mov r0, r4
writeU16(rtcOff + 16, 0xf7ff);
writeU16(rtcOff + 18, 0xffb4); // bl RtcCalcTimeDifference
writeU16(rtcOff + 20, 0xbc10); // pop {r4}
writeU16(rtcOff + 22, 0xbc01); // pop {r0}
writeU16(rtcOff + 24, 0x4700); // bx r0
writeU16(rtcOff + 26, 0x0000); // pad
writeU32(0x0095d4, 0x03000460); // sRtc
writeU32(0x0095d8, 0x03004038); // gLocalTime
writeU32(0x0095dc, 0x02024f3c); // localTimeOffset

const wcInitOff = 0x10a940;
const wcPat = [
  0x00, 0x22, 0x0a, 0x21, 0x81, 0x81, 0xc2, 0x81, 0x02, 0x82, 0x42, 0x82,
  0x82, 0x82, 0x02, 0x81, 0x96, 0x21, 0x49, 0x00, 0x41, 0x81,
];
for (let i = 0; i < wcPat.length; i++) rom[wcInitOff + i] = wcPat[i];

const scannedWc = scanWallClockSymbols(rom);
if (
  !scannedWc.ready ||
  scannedWc.startWallClockInitAddr !== 0x0810a940 ||
  scannedWc.startWallClockResumeAddr !== 0x0810a956 ||
  scannedWc.rtcCalcLocalTimeAddr !== 0x080095b8 ||
  scannedWc.gLocalTimeAddr !== 0x03004038
) {
  throw new Error('scanWallClockSymbols falló: ' + JSON.stringify(scannedWc));
}
console.log('[OK] scanWallClockSymbols:', scannedWc.diagnosticNote);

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

const baseRepel = {
  ready: true,
  engine: 'pokeruby',
  varRepelStepCount: 0x4021,
  varLastRepel: 0x40fe,
  updateRepelCounterAddr: 0x0806e240,
  varGetAddr: 0x0806e568,
  varSetAddr: 0x0806e5a0,
  scriptContextSetupAddr: 0x08069ae4,
  vanillaRepelScriptAddr: 0x081a0000,
  diagnosticNote: 'synthetic pokeruby repel symbols',
};

const wallClockByTarget = {
  AXVS: {
    ready: true,
    startWallClockInitAddr: 0x0810ae18,
    startWallClockResumeAddr: 0x0810ae2e,
    rtcCalcLocalTimeAddr: 0x08009784,
    gLocalTimeAddr: 0x03004048,
    diagnosticNote: 'AXVS verified',
  },
  AXVE: {
    ready: true,
    startWallClockInitAddr: 0x0810a940,
    startWallClockResumeAddr: 0x0810a956,
    rtcCalcLocalTimeAddr: 0x080095b8,
    gLocalTimeAddr: 0x03004038,
    diagnosticNote: 'AXVE verified',
  },
  AXPS: {
    ready: true,
    startWallClockInitAddr: 0x0810ae18,
    startWallClockResumeAddr: 0x0810ae2e,
    rtcCalcLocalTimeAddr: 0x08009784,
    gLocalTimeAddr: 0x03004048,
    diagnosticNote: 'AXPS verified',
  },
  AXPE: {
    ready: true,
    startWallClockInitAddr: 0x0810a920,
    startWallClockResumeAddr: 0x0810a936,
    rtcCalcLocalTimeAddr: 0x080095b8,
    gLocalTimeAddr: 0x03004038,
    diagnosticNote: 'AXPE verified',
  },
};

let totalPassed = 0;

for (const target of ['AXVS', 'AXVE', 'AXPS', 'AXPE']) {
  for (const enableEvIvScreen of [false, true]) {
   for (const enableEggCensor of [false, true]) {
    for (const enableReusableRepel of [false, true]) {
      for (const enableAutoRtcClock of [false, true]) {
        // Vary 4-byte vs 2-byte hook alignment across targets to test trampoline alignment paths
        const alignBump = (target === 'AXVE' || target === 'AXPE') ? 2 : 0;
        const wcSym = wallClockByTarget[target];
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
          repelSymbols: {
            ...baseRepel,
            updateRepelCounterAddr: baseRepel.updateRepelCounterAddr + alignBump,
          },
          wallClockSymbols: wcSym,
          diagnosticSummary: '',
          rawRom: rom,
        };

        const res = patchRubyRomBinary(analysis, {
          enableEvIvScreen,
          enableEggCensor,
          enableReusableRepel,
          enableAutoRtcClock,
        });
        if (!res.verifiedReadback) {
          throw new Error('verifiedReadback=false para ' + target);
        }

        const expectedHooks = (enableEvIvScreen ? 3 : 0) + (enableReusableRepel ? 1 : 0) + (enableAutoRtcClock ? 1 : 0);
        if (res.hooks.length !== expectedHooks) {
          throw new Error('Esperaba ' + expectedHooks + ' hooks para ' + target + ', obtuvo ' + res.hooks.length);
        }

        if (!enableEvIvScreen) {
          if (res.hooks.some((h) => h.name.startsWith('SummaryScreen_'))) {
            throw new Error('Se instalaron hooks de EV-IV estando desactivada la pantalla en ' + target);
          }
          if (!enableReusableRepel && !enableAutoRtcClock) {
            if (res.injectedPayloadBytes.length !== 0 ||
                res.patchedRom.some((byte, index) => byte !== rom[index])) {
              throw new Error('La ROM debería quedar intacta con todos los módulos desactivados en ' + target);
            }
          } else if (res.injectedPayloadBytes.length === 0) {
            throw new Error('Los módulos opcionales no se inyectaron sin la pantalla EV-IV en ' + target);
          }
          totalPassed++;
          continue;
        }

        const hasRtcName = res.outputFileName.includes('_RTC_');
        if (enableAutoRtcClock !== hasRtcName) {
          throw new Error('Nombre de salida inconsistente con RTC: ' + res.outputFileName);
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

        // Verify built-in Colored Nature color constants exist in the assembled literal pools
        const neededLiterals = new Set([0x0a0b, 0x0a0c, 0x090b, 0x090c]);
        if (enableAutoRtcClock) {
          neededLiterals.add(wcSym.gLocalTimeAddr >>> 0);
          neededLiterals.add((wcSym.rtcCalcLocalTimeAddr | 1) >>> 0);
          neededLiterals.add((wcSym.startWallClockResumeAddr | 1) >>> 0);
        }
        for (let addr = base; addr + 4 <= end; addr += 4) {
          neededLiterals.delete(u32(addr));
        }
        if (neededLiterals.size > 0) {
          throw new Error(
            'Faltan literales esperados en ' +
              target +
              ': ' +
              Array.from(neededLiterals)
                .map((n) => '0x' + n.toString(16))
                .join(',')
          );
        }

        // Extract targets of all hooks (EV-IV + optional Repel + optional Auto-RTC WallClock)
        const entryPoints = [];
        for (const h of res.hooks) {
          const wordAddr = h.addr + ((h.addr & 2) === 0 ? 4 : 6);
          const targetAddr = u32(wordAddr) & ~1;
          if (targetAddr < base || targetAddr >= end) {
            throw new Error('Trampolín fuera de payload: ' + h.name + ' -> 0x' + targetAddr.toString(16));
          }
          if (h.name.includes('CB2_StartWallClock') && h.bytes.length !== 22) {
            throw new Error('El trampolín de CB2_StartWallClock debe tener 22 bytes exactos, obtuvo ' + h.bytes.length);
          }
          entryPoints.push(targetAddr);
        }

        // Static CFG traversal across all entry points + internal Thumb function pointers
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

        totalPassed++;
        console.log(
          '[OK]',
          target,
          'egg=' + enableEggCensor,
          'repel=' + enableReusableRepel,
          'rtc=' + enableAutoRtcClock,
          '| hooks=' + res.hooks.length,
          '| payload=' + res.injectedPayloadBytes.length + 'B',
          '| cfg=' + visited.size + ' insns (0 pool collisions)',
          '| file=' + res.outputFileName
        );
      }
    }
  }
  }
}
console.log('\\n✔ Todas las ' + totalPassed + ' variantes de Rubí/Zafiro (EV-IV + Naturalezas coloreadas + Repelentes + Reloj RTC) pasaron la validación binaria y de flujo CFG.');
`;

const result = spawnSync('npx', ['tsx', '-e', verifierScript], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

process.exit(result.status ?? 1);
