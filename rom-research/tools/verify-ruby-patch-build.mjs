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
import { scanTrainerCardSidSymbols } from './src/lib/trainerCardSidEngine.ts';
import { scanDaycareStepCounter } from './src/lib/daycareStepScanner.ts';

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

// Seed synthetic pokeruby trainer_card.o (PrintIdOnCard + Money/Pokedex/Time conv cluster + PrintAllOnCardFront)
const writeBl = (off, targetAddr) => {
  const rel = targetAddr - (0x08000000 + off + 4);
  const hi = 0xf000 | ((rel >> 12) & 0x07ff);
  const lo = 0xf800 | ((rel >> 1) & 0x07ff);
  writeU16(off, hi);
  writeU16(off + 2, lo);
};
const tcBase = 0x093200;
// TrainerCard_PrintIdNumber @ 0x08093200
writeU16(tcBase + 0, 0xb500); // push {lr}
writeU16(tcBase + 2, 0x2202); // mov r2, #2 (STR_CONV_MODE_LEADING_ZEROS)
writeU16(tcBase + 4, 0x2305); // mov r3, #5
writeBl(tcBase + 6, 0x080088d8); // bl ConvertIntToDecimalStringN
writeU16(tcBase + 10, 0x2110); // mov r1, #16
writeU16(tcBase + 12, 0x2202); // mov r2, #2
writeBl(tcBase + 14, 0x08072a18); // bl Menu_PrintText
writeU16(tcBase + 18, 0xbd00); // pop {pc}
// Neighboring Money (6 digits), Pokedex (3 digits), PlayTime (2 digits leading zero) conversions
writeU16(tcBase + 0x40, 0x2201); writeU16(tcBase + 0x42, 0x2306); writeBl(tcBase + 0x44, 0x080088d8);
writeU16(tcBase + 0x60, 0x2200); writeU16(tcBase + 0x62, 0x2303); writeBl(tcBase + 0x64, 0x080088d8);
writeU16(tcBase + 0x80, 0x2202); writeU16(tcBase + 0x82, 0x2302); writeBl(tcBase + 0x84, 0x080088d8);
// Neighboring unrelated function calling GetMonData (must NOT cause false rejection of PrintIdOnCard)
writeU16(tcBase + 0xc0, 0xb500); writeBl(tcBase + 0xc2, 0x0803be04); writeU16(tcBase + 0xc6, 0xbd00);
// TrainerCard_PrintTextOnCardFront @ 0x08093300 (realistic consecutive BLs)
const tcFrontOff = 0x093300;
writeU16(tcFrontOff + 0, 0xb500); // push {lr}
writeBl(tcFrontOff + 2, 0x08093180); // bl TrainerCard_PrintName
writeBl(tcFrontOff + 6, 0x08093200); // bl TrainerCard_PrintIdNumber (2-byte aligned -> tests midBl3!)
writeBl(tcFrontOff + 10, 0x08093240); // bl TrainerCard_PrintMoney
writeBl(tcFrontOff + 14, 0x08093260); // bl TrainerCard_PrintPokedex
writeU16(tcFrontOff + 18, 0xbd00); // pop {pc}

const scannedSid = scanTrainerCardSidSymbols(rom, 'pokeruby', {
  convertIntToDecimalStringAddr: 0x080088d8,
  getMonDataAddr: 0x0803be04,
  menuPrintTextAddr: 0x08072a18,
});
if (
  !scannedSid.ready ||
  scannedSid.saveBlock2Addr !== 0x02024ea4 ||
  scannedSid.callerFnAddr !== 0x08093300 ||
  scannedSid.printIdFnAddr !== 0x08093200 ||
  scannedSid.hookMode !== 'midBl3'
) {
  throw new Error('scanTrainerCardSidSymbols (pokeruby) falló: ' + JSON.stringify(scannedSid));
}
console.log('[OK] scanTrainerCardSidSymbols (pokeruby):', scannedSid.diagnosticNote);

// Seed pokeruby _ShouldEggHatch (@ 0x08042400) + ShouldEggHatch (@ 0x08042460) loading &gSaveBlock1.daycare (0x020286D0)
const dcOff = 0x042400;
writeU16(dcOff + 0, 0xb5f0); // push {r4-r7, lr}
writeU16(dcOff + 2, 0x28ff); // cmp r0, #255
writeU16(dcOff + 4, 0xd110);
writeU16(dcOff + 6, 0x212d); // mov r1, #45 (MON_DATA_IS_EGG)
writeU16(dcOff + 8, 0x2200);
writeBl(dcOff + 10, 0x0803be04); // bl GetMonData
writeU16(dcOff + 14, 0x2120); // mov r1, #32 (MON_DATA_FRIENDSHIP)
writeU16(dcOff + 16, 0x2200);
writeBl(dcOff + 18, 0x0803be04); // bl GetMonData
writeU16(dcOff + 22, 0xbdf0);
const sehOff = 0x042460;
writeU16(sehOff + 0, 0xb500);
writeU16(sehOff + 2, 0x4802); // ldr r0, [pc, #0x08] -> 0x04246C
writeBl(sehOff + 4, 0x08042400); // bl _ShouldEggHatch
writeU16(sehOff + 8, 0xbd00);
writeU16(sehOff + 10, 0x0000);
writeU32(sehOff + 0x0c, 0x020286d0); // &gSaveBlock1.daycare (0x02025734 + 0x2F9C)
const scannedDaycare = scanDaycareStepCounter(rom, 'pokeruby', 0x0803be04, scannedSid.saveBlock2Addr);
if (
  !scannedDaycare.ready ||
  scannedDaycare.source !== 'daycare-scan' ||
  scannedDaycare.saveBlock1Addr !== 0x020287ea ||
  scannedDaycare.isPointer ||
  scannedDaycare.stepCounterOffset !== 0
) {
  throw new Error('scanDaycareStepCounter (pokeruby) falló: ' + JSON.stringify(scannedDaycare));
}
console.log('[OK] scanDaycareStepCounter (pokeruby):', JSON.stringify(scannedDaycare));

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
  for (const enableEggCensor of [false, true]) {
    for (const enableReusableRepel of [false, true]) {
      for (const enableAutoRtcClock of [false, true]) {
        for (const enableTrainerCardSid of [false, true]) {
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
            trainerCardSidSymbols: {
              ...scannedSid,
              hookAddr: (scannedSid.hookAddr + alignBump) >>> 0,
              resumeAddr: (scannedSid.resumeAddr + alignBump) >>> 0,
            },
            diagnosticSummary: '',
            rawRom: rom,
          };

          const res = patchRubyRomBinary(analysis, {
            enableEggCensor,
            enableReusableRepel,
            enableAutoRtcClock,
            enableTrainerCardSid,
          });
          if (!res.verifiedReadback) {
            throw new Error('verifiedReadback=false para ' + target);
          }
          if (res.patchedRom.length !== rom.length) {
            throw new Error('Tamaño de ROM alterado para ' + target);
          }

          const expectedHooks =
            3 +
            (enableReusableRepel ? 1 : 0) +
            (enableAutoRtcClock ? 1 : 0) +
            (enableTrainerCardSid ? 1 : 0);
          if (res.hooks.length !== expectedHooks) {
            throw new Error('Esperaba ' + expectedHooks + ' hooks para ' + target + ', obtuvo ' + res.hooks.length);
          }

          const hasRtcName = res.outputFileName.includes('_RTC_');
          if (enableAutoRtcClock !== hasRtcName) {
            throw new Error('Nombre de salida inconsistente con RTC: ' + res.outputFileName);
          }
          const hasSidName = res.outputFileName.includes('_SID_');
          if (enableTrainerCardSid !== hasSidName) {
            throw new Error('Nombre de salida inconsistente con SID: ' + res.outputFileName);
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
          if (enableTrainerCardSid) {
            neededLiterals.add(scannedSid.saveBlock2Addr >>> 0);
            neededLiterals.add((scannedSid.textPrinterAddr | 1) >>> 0);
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
            'sid=' + enableTrainerCardSid,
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
console.log('\\n✔ Todas las ' + totalPassed + ' variantes de Rubí/Zafiro (EV-IV + Naturalezas + Repelentes + Reloj RTC + Ficha SID) pasaron la validación binaria y de flujo CFG.');
`;

const result = spawnSync('npx', ['tsx', '-e', verifierScript], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

process.exit(result.status ?? 1);
