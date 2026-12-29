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
import { scanTrainerCardSidSymbols } from './src/lib/trainerCardSidEngine.ts';
import { scanDaycareStepCounter } from './src/lib/daycareStepScanner.ts';

const rom = new Uint8Array(16 * 1024 * 1024);
rom.fill(0xff, 0x710000, 0x720000);

const writeU16 = (off, v) => { rom[off] = v & 0xff; rom[off + 1] = (v >>> 8) & 0xff; };
const writeU32 = (off, v) => {
  rom[off] = v & 0xff;
  rom[off + 1] = (v >>> 8) & 0xff;
  rom[off + 2] = (v >>> 16) & 0xff;
  rom[off + 3] = (v >>> 24) & 0xff;
};
const writeBl = (off, targetAddr) => {
  const rel = targetAddr - (0x08000000 + off + 4);
  writeU16(off, 0xf000 | ((rel >> 12) & 0x07ff));
  writeU16(off + 2, 0xf800 | ((rel >> 1) & 0x07ff));
};

// Seed pokefirered PlayTimeCounter_Update (@ 0x08057100) with real agbcc cmp #59 (0x3B) referencing gSaveBlock2Ptr (0x0300500C)
const ptOff = 0x057100;
writeU16(ptOff + 0, 0x4807); // ldr r0, [pc, #0x1C] -> 0x08057120
writeU16(ptOff + 2, 0x6801); // ldr r1, [r0, #0]
writeU16(ptOff + 4, 0x7c8a); // ldrb r2, [r1, #0x12]
writeU16(ptOff + 6, 0x2a3b); // cmp r2, #59 (real agbcc codegen for <= 59)
writeU16(ptOff + 8, 0x7c4a); // ldrb r2, [r1, #0x11]
writeU16(ptOff + 10, 0x2a3b); // cmp r2, #59
writeU16(ptOff + 12, 0x7c0a); // ldrb r2, [r1, #0x10]
writeU16(ptOff + 14, 0x89ca); // ldrh r2, [r1, #0x0E]
writeU32(ptOff + 0x20, 0x0300500c); // gSaveBlock2Ptr

// Seed pokefirered trainer_card.o (PrintIdOnCard + realistic PrintAllOnCardFront)
const tcBase = 0x0c7800;
writeU16(tcBase + 0, 0xb500);
writeU16(tcBase + 2, 0x2202);
writeU16(tcBase + 4, 0x2305);
writeBl(tcBase + 6, 0x08008de4); // bl ConvertIntToDecimalStringN
writeU16(tcBase + 10, 0x4806); // ldr r0, [pc, #0x18] -> 0x080C7824 (sTrainerCardTextColors)
writeU16(tcBase + 12, 0x9000);
writeU16(tcBase + 14, 0x9101);
writeU16(tcBase + 16, 0x9202);
writeU16(tcBase + 18, 0x2001); // WIN_CARD_TEXT = 1
writeU16(tcBase + 20, 0x2101); // FONT_NORMAL = 1
writeBl(tcBase + 22, 0x0812e670); // bl AddTextPrinterParameterized3
writeU16(tcBase + 26, 0xbd00);
writeU32(tcBase + 0x24, 0x08462100);
writeU16(tcBase + 0x50, 0x2201); writeU16(tcBase + 0x52, 0x2306); writeBl(tcBase + 0x54, 0x08008de4);
writeU16(tcBase + 0x70, 0x2200); writeU16(tcBase + 0x72, 0x2303); writeBl(tcBase + 0x74, 0x08008de4);
writeU16(tcBase + 0x90, 0x2202); writeU16(tcBase + 0x92, 0x2302); writeBl(tcBase + 0x94, 0x08008de4);
// Realistic PrintAllOnCardFront @ 0x080C7900: FillWindowPixelBuffer -> BLs -> CopyWindowToVram (4-byte aligned midBl2)
const tcFrontOff = 0x0c7900;
writeU16(tcFrontOff + 0, 0xb500);
writeU16(tcFrontOff + 2, 0x2001);
writeU16(tcFrontOff + 4, 0x2100);
writeU16(tcFrontOff + 6, 0x46c0);
writeBl(tcFrontOff + 8, 0x080043c8); // bl FillWindowPixelBuffer
writeBl(tcFrontOff + 12, 0x080c7780); // bl PrintNameOnCardFront
writeBl(tcFrontOff + 16, 0x080c7800); // bl PrintIdOnCard (4-byte aligned @ 0x080C7910 -> midBl2!)
writeBl(tcFrontOff + 20, 0x080c7850); // bl PrintMoneyOnCard
writeU16(tcFrontOff + 24, 0x2001);
writeU16(tcFrontOff + 26, 0x2102);
writeBl(tcFrontOff + 28, 0x08003e8c); // bl CopyWindowToVram
writeU16(tcFrontOff + 32, 0xbd00);

const scannedSid = scanTrainerCardSidSymbols(rom, 'pokefirered', {
  convertIntToDecimalStringAddr: 0x08008de4,
  getMonDataAddr: 0x0803fad4,
  addTextPrinter3Addr: 0x0812e670,
});
if (
  !scannedSid.ready ||
  scannedSid.saveBlock2Addr !== 0x0300500c ||
  scannedSid.cardWindowId !== 1 ||
  scannedSid.cardFontId !== 1 ||
  scannedSid.cardColorPtr !== 0x08462100 ||
  scannedSid.callerFnAddr !== 0x080c7900 ||
  scannedSid.hookMode !== 'midBl2'
) {
  throw new Error('scanTrainerCardSidSymbols (pokefirered) falló: ' + JSON.stringify(scannedSid));
}
console.log('[OK] scanTrainerCardSidSymbols (pokefirered):', scannedSid.diagnosticNote);

// Seed pokefirered TryProduceOrHatchEgg (@ 0x08046200) + ShouldEggHatch (@ 0x08046260) referencing gSaveBlock1Ptr (0x03005008)
const dcOff = 0x046200;
writeU16(dcOff + 0, 0xb5f0); // push {r4-r7, lr}
writeU16(dcOff + 2, 0x28ff); // cmp r0, #255 (++daycare->stepCounter == 255)
writeU16(dcOff + 4, 0xd110); // bne ...
writeU16(dcOff + 6, 0x212d); // mov r1, #45 (MON_DATA_IS_EGG)
writeU16(dcOff + 8, 0x2200);
writeBl(dcOff + 10, 0x0803fad4); // bl GetMonData
writeU16(dcOff + 14, 0x2120); // mov r1, #32 (MON_DATA_FRIENDSHIP)
writeU16(dcOff + 16, 0x2200);
writeBl(dcOff + 18, 0x0803fad4); // bl GetMonData
writeU16(dcOff + 22, 0xbdf0);
const sehOff = 0x046260;
writeU16(sehOff + 0, 0xb500);
writeU16(sehOff + 2, 0x4803); // ldr r0, [pc, #0x0C] -> 0x046270
writeU16(sehOff + 4, 0x6800); // ldr r0, [r0, #0]
writeBl(sehOff + 6, 0x08046200); // bl TryProduceOrHatchEgg
writeU16(sehOff + 10, 0xbd00);
writeU32(sehOff + 0x10, 0x03005008); // gSaveBlock1Ptr
const scannedDaycare = scanDaycareStepCounter(rom, 'pokefirered', 0x0803fad4, scannedSid.saveBlock2Addr);
if (
  !scannedDaycare.ready ||
  scannedDaycare.source !== 'daycare-scan' ||
  scannedDaycare.saveBlock1Addr !== 0x03005008 ||
  !scannedDaycare.isPointer ||
  scannedDaycare.stepCounterOffset !== 0x309a
) {
  throw new Error('scanDaycareStepCounter (pokefirered) falló: ' + JSON.stringify(scannedDaycare));
}
console.log('[OK] scanDaycareStepCounter (pokefirered):', JSON.stringify(scannedDaycare));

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
    taskFlipPageAddr: 0x08134D4C,
    taskSwitchMonAddr: 0x0813B590,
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
  for (const censorEggIv of [false, true]) {
    for (const enableReusableRepel of [false, true]) {
      for (const enableTrainerCardSid of [false, true]) {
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
        const sidBump = (target === 'BPGE' || target === 'BPRE') ? 2 : 0;
        const sidHookAddr = (scannedSid.hookAddr + sidBump) >>> 0;
        const sidSym = sidBump === 0
          ? scannedSid
          : {
              ...scannedSid,
              hookAddr: sidHookAddr,
              hookSize: 12,
              hookMode: 'midBl3',
              resumeAddr: (sidHookAddr + 12) >>> 0,
              replayedFn3: 0x080c7870,
            };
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
          trainerCardSidSymbols: sidSym,
        };
        const res = buildLeafGreenPatch(
          analysis,
          { target, freeSpaceAddress: 0x087104DC, censorEggIv, enableReusableRepel, enableTrainerCardSid }
        );

      const ipsHead = new TextDecoder().decode(res.ipsPatch.slice(0, 5));
      const ipsTail = new TextDecoder().decode(res.ipsPatch.slice(-3));
      if (ipsHead !== 'PATCH' || ipsTail !== 'EOF') {
        throw new Error('IPS inválido para ' + target);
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
      if (enableTrainerCardSid) {
        const sidTarget = u32(sidHookAddr + ((sidHookAddr & 2) === 0 ? 4 : 6)) & ~1;
        if (sidTarget < base || sidTarget >= end) {
          throw new Error('Hook TrainerCard SID fuera de payload en ' + target);
        }
        queue.push(sidTarget);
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
          // Enqueue indirect Thumb task pointers inside payload (e.g. EvIvRelayTask | 1)
          const lit = u32(poolAddr);
          if ((lit & 1) === 1) {
            const fn = (lit & ~1) >>> 0;
            if (fn >= base && fn < end && (fn & 3) === 0 && u16(fn) === 0xb5f0 && !visited.has(fn)) {
              queue.push(fn);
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

        count++;
        console.log(
          '[OK]',
          target,
          'censorEgg=' + censorEggIv,
          'repel=' + enableReusableRepel,
          'sid=' + enableTrainerCardSid,
          '| payload=' + res.payloadSize + 'B',
          '| ips=' + res.ipsPatch.length + 'B',
          '| cfg=' + visited.size + ' insns (0 pool collisions)',
          '| crc32=' + res.patchedCrc32
        );
      }
    }
  }
}
console.log('\\n✔ Todas las ' + count + ' variantes de Kanto — Verde Hoja & Rojo Fuego (BPGS/BPGE/BPRS/BPRE · EV-IV + Naturalezas + Repelentes + Ficha SID) pasaron la validación binaria y de flujo CFG.');
`;

const result = spawnSync('npx', ['tsx', '-e', verifierScript], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

process.exit(result.status ?? 1);
