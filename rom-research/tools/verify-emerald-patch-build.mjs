#!/usr/bin/env node
/**
 * Script de verificación sintética (dry-run) del parcheador ARM7TDMI Thumb-1 para Pokémon Esmeralda.
 *
 * Uso:
 *   node rom-research/tools/verify-emerald-patch-build.mjs
 *
 * Comprueba que todas las 16 variantes de Esmeralda (BPES / BPEE × Censura Huevo × Repelentes × Reloj Auto-RTC)
 * ensamblen sin desbordes de rama ni literal pools, valida todos los hooks (Button A, Repel y WallClock)
 * y recorre el grafo CFG completo asegurando 0 opcodes inválidos y 0 colisiones con literal pools.
 */

import { spawnSync } from 'node:child_process';

const verifierScript = `
import { patchEmeraldRom } from './src/lib/emeraldPatcher.ts';
import { disassembleThumb } from './src/lib/thumbDisassembler.ts';
import { scanTrainerCardSidSymbols } from './src/lib/trainerCardSidEngine.ts';
import { scanDaycareStepCounter } from './src/lib/daycareStepScanner.ts';

const rom = new Uint8Array(16 * 1024 * 1024);
rom.fill(0xff, 0x00e3cf70, 0x01000000);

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

// Seed exact pokeemerald RtcCalcLocalTime (@ 0x0802F588) loading gSaveBlock2Ptr (0x03005CF8)
const rtcOff = 0x02f588;
writeU16(rtcOff + 0, 0xb510);
writeU16(rtcOff + 2, 0x4c07); // -> 0x02f5a8
writeU16(rtcOff + 4, 0x1c20);
writeBl(rtcOff + 6, 0x0802f400);
writeU16(rtcOff + 10, 0x4906); // -> 0x02f5ac
writeU16(rtcOff + 12, 0x4806); // -> 0x02f5b0
writeU16(rtcOff + 14, 0x6802);
writeU16(rtcOff + 16, 0x3298);
writeU16(rtcOff + 18, 0x1c20);
writeBl(rtcOff + 20, 0x0802f480);
writeU16(rtcOff + 24, 0xbc10);
writeU16(rtcOff + 26, 0xbc01);
writeU16(rtcOff + 28, 0x4700);
writeU16(rtcOff + 30, 0x0000);
writeU32(rtcOff + 0x20, 0x03000460);
writeU32(rtcOff + 0x24, 0x03005d00);
writeU32(rtcOff + 0x28, 0x03005cf8); // gSaveBlock2Ptr

// Seed realistic pokeemerald trainer_card.o (PrintIdOnCard with mov r1,r0 + PrintAllOnCardFront with FillWindowPixelBuffer & CopyWindowToVram)
const tcBase = 0x0c3400;
writeU16(tcBase + 0, 0xb510); // push {r4, lr}
writeU16(tcBase + 2, 0x2202); // mode=2
writeU16(tcBase + 4, 0x2305); // digits=5
writeBl(tcBase + 6, 0x08008cc0); // bl ConvertIntToDecimalStringN
writeU16(tcBase + 10, 0x4806); // ldr r0, [pc, #0x18] -> 0x080C3424 (sTrainerCardTextColors)
writeU16(tcBase + 12, 0x9000); // str r0, [sp, #0]
writeU16(tcBase + 14, 0x9101); // str r1, [sp, #4]
writeU16(tcBase + 16, 0x9202); // str r2, [sp, #8]
writeU16(tcBase + 18, 0x2001); // mov r0, #1 (WIN_CARD_TEXT)
writeU16(tcBase + 20, 0x1c01); // mov r1, r0 (agbcc optimization for FONT_NORMAL=1!)
writeBl(tcBase + 22, 0x08199ac0); // bl AddTextPrinterParameterized3
writeU16(tcBase + 26, 0xbc10); // pop {r4}
writeU16(tcBase + 28, 0xbc01); // pop {r0}
writeU16(tcBase + 30, 0x4700); // bx r0
writeU32(tcBase + 0x24, 0x085b1234); // sTrainerCardTextColors
// Neighboring Money (6), Pokedex (3), PlayTime (2 leading-zero) + unrelated GetMonData call nearby
writeU16(tcBase + 0x50, 0x2201); writeU16(tcBase + 0x52, 0x2306); writeBl(tcBase + 0x54, 0x08008cc0);
writeU16(tcBase + 0x70, 0x2200); writeU16(tcBase + 0x72, 0x2303); writeBl(tcBase + 0x74, 0x08008cc0);
writeU16(tcBase + 0x90, 0x2202); writeU16(tcBase + 0x92, 0x2302); writeBl(tcBase + 0x94, 0x08008cc0);
writeU16(tcBase + 0xc0, 0xb500); writeBl(tcBase + 0xc2, 0x0806a518); writeU16(tcBase + 0xc6, 0xbd00);
// Real pokeemerald PrintAllOnCardFront @ 0x080C3500: FillWindowPixelBuffer -> 6 BLs -> CopyWindowToVram!
const tcFrontOff = 0x0c3500;
writeU16(tcFrontOff + 0, 0xb500); // push {lr}
writeU16(tcFrontOff + 2, 0x2001); // mov r0, #1
writeU16(tcFrontOff + 4, 0x2100); // mov r1, #0
writeBl(tcFrontOff + 6, 0x08003c48); // bl FillWindowPixelBuffer
writeBl(tcFrontOff + 10, 0x080c3380); // bl PrintNameOnCardFront
writeBl(tcFrontOff + 14, 0x080c3400); // bl PrintIdOnCard (at 0x080C350E -> 2-byte aligned, tests midBl3!)
writeBl(tcFrontOff + 18, 0x080c3450); // bl PrintMoneyOnCard
writeBl(tcFrontOff + 22, 0x080c3470); // bl PrintPokedexOnCard
writeU16(tcFrontOff + 26, 0x2001); // mov r0, #1
writeU16(tcFrontOff + 28, 0x2102); // mov r1, #2
writeBl(tcFrontOff + 30, 0x08003658); // bl CopyWindowToVram
writeU16(tcFrontOff + 34, 0xbc01); // pop {r0}
writeU16(tcFrontOff + 36, 0x4700); // bx r0

const scannedSid = scanTrainerCardSidSymbols(rom, 'pokeemerald', {
  convertIntToDecimalStringAddr: 0x08008cc0,
  getMonDataAddr: 0x0806a518,
  addTextPrinter3Addr: 0x08199ac0,
});
if (
  !scannedSid.ready ||
  scannedSid.saveBlock2Addr !== 0x03005cf8 ||
  scannedSid.cardWindowId !== 1 ||
  scannedSid.cardFontId !== 1 ||
  scannedSid.cardColorPtr !== 0x085b1234 ||
  scannedSid.callerFnAddr !== 0x080c3500 ||
  scannedSid.hookMode !== 'midBl3'
) {
  throw new Error('scanTrainerCardSidSymbols (pokeemerald) falló: ' + JSON.stringify(scannedSid));
}
console.log('[OK] scanTrainerCardSidSymbols (pokeemerald):', scannedSid.diagnosticNote);

// Seed pokeemerald TryProduceOrHatchEgg (@ 0x08071200) + ShouldEggHatch (@ 0x08071260) referencing gSaveBlock1Ptr (0x03005CF4)
const dcOff = 0x071200;
writeU16(dcOff + 0, 0xb5f0); // push {r4-r7, lr}
writeU16(dcOff + 2, 0x28ff); // cmp r0, #255
writeU16(dcOff + 4, 0xd110);
writeU16(dcOff + 6, 0x212d); // mov r1, #45 (MON_DATA_IS_EGG)
writeU16(dcOff + 8, 0x2200);
writeBl(dcOff + 10, 0x0806a518); // bl GetMonData
writeU16(dcOff + 14, 0x2120); // mov r1, #32 (MON_DATA_FRIENDSHIP)
writeU16(dcOff + 16, 0x2200);
writeBl(dcOff + 18, 0x0806a518); // bl GetMonData
writeU16(dcOff + 22, 0xbdf0);
const sehOff = 0x071260;
writeU16(sehOff + 0, 0xb500);
writeU16(sehOff + 2, 0x4803); // ldr r0, [pc, #0x0C] -> 0x071270
writeU16(sehOff + 4, 0x6800); // ldr r0, [r0, #0]
writeBl(sehOff + 6, 0x08071200); // bl TryProduceOrHatchEgg
writeU16(sehOff + 10, 0xbd00);
writeU32(sehOff + 0x10, 0x03005cf4); // gSaveBlock1Ptr
const scannedDaycare = scanDaycareStepCounter(rom, 'pokeemerald', 0x0806a518, scannedSid.saveBlock2Addr);
if (
  !scannedDaycare.ready ||
  scannedDaycare.source !== 'daycare-scan' ||
  scannedDaycare.saveBlock1Addr !== 0x03005cf4 ||
  !scannedDaycare.isPointer ||
  scannedDaycare.stepCounterOffset !== 0x314c
) {
  throw new Error('scanDaycareStepCounter (pokeemerald) falló: ' + JSON.stringify(scannedDaycare));
}
console.log('[OK] scanDaycareStepCounter (pokeemerald):', JSON.stringify(scannedDaycare));

const PROFILES = {
  BPES: {
    crc32: '8C4D3108',
    gBaseStats: 0x08326688,
    gNatureStatTable: 0x08324ad4,
    gNatureNamePointers: 0x0861f46c,
    gTypeNames: 0x0832109c,
    playSE: 0x080a37b8,
    loadPalette: 0x080a188c,
    scheduleBgCopyTilemapToVram: 0x081995c0,
    addTextPrinter4: 0x08199af0,
    summaryHandleInput: 0x081c0130,
    promptHookAddr: 0x081c0150,
    buttonAHookAddr: 0x081c01cc,
    taskHandleInputExitAddr: 0x081c021e,
    repel: {
      updateRepelCounterAddr: 0x080b5884,
      varGetAddr: 0x0809d6a8,
      varSetAddr: 0x0809d6c4,
      scriptContextSetupAddr: 0x08098f0c,
      vanillaRepelScriptAddr: 0x082aadeb,
    },
    wallClock: {
      startWallClockInitAddr: 0x08134640,
      startWallClockResumeAddr: 0x08134656,
      rtcCalcLocalTimeAddr: 0x0802f588,
      gLocalTimeAddr: 0x03005cf8,
    },
  },
  BPEE: {
    crc32: '1F1C08FB',
    gBaseStats: 0x083203cc,
    gNatureStatTable: 0x0831e818,
    gNatureNamePointers: 0x0861cb50,
    gTypeNames: 0x0831ae38,
    playSE: 0x080a37a4,
    loadPalette: 0x080a1878,
    scheduleBgCopyTilemapToVram: 0x081999bc,
    addTextPrinter4: 0x08199eec,
    summaryHandleInput: 0x081c0510,
    promptHookAddr: 0x081c0530,
    buttonAHookAddr: 0x081c05ac,
    taskHandleInputExitAddr: 0x081c05fe,
    repel: {
      updateRepelCounterAddr: 0x080b5870,
      varGetAddr: 0x0809d694,
      varSetAddr: 0x0809d6b0,
      scriptContextSetupAddr: 0x08098ef8,
      vanillaRepelScriptAddr: 0x082a4b2a,
    },
    wallClock: {
      startWallClockInitAddr: 0x08134a28,
      startWallClockResumeAddr: 0x08134a3e,
      rtcCalcLocalTimeAddr: 0x0802f588,
      gLocalTimeAddr: 0x03005cf8,
    },
  },
};

let count = 0;
for (const target of ['BPES', 'BPEE']) {
  const p = PROFILES[target];
  const analysis = {
    target,
    header: {
      fileName: 'clean_base_emerald_' + target + '.gba',
      fileSize: rom.length,
      title: 'POKEMON EMER',
      gameCode: target,
      makerCode: '01',
      version: 0,
      checksumByte: 0,
      checksumValid: true,
      crc32: p.crc32,
      matchedDumpName: target + ' Rev 0 (verified calibration)',
      detectedTarget: target,
    },
    romBytes: rom,
    freeSpaceBlocks: [{ fileOffset: 0x00e3cf70, gbaAddress: 0x08e3cf70, sizeBytes: 1804 * 1024, fillByte: 0xff }],
    symbols: {
      gBaseStats: p.gBaseStats,
      gNatureStatTable: p.gNatureStatTable,
      gNatureNamePointers: p.gNatureNamePointers,
      gTypeNames: p.gTypeNames,
      sMonSummaryScreenPtr: 0x0203cf1c,
      gMain: 0x030022c0,
      gTasks: 0x03005e00,
      gPaletteFade: 0x02037fd4,
      gWindows: 0x02020004,
      getMonData: 0x0806a518,
      convertIntToDecimalString: 0x08008cc0,
      playSE: p.playSE,
      loadPalette: p.loadPalette,
      addWindow: 0x08003380,
      removeWindow: 0x08003574,
      copyWindowToVram: 0x08003658,
      putWindowTilemap: 0x0800378c,
      clearWindowTilemap: 0x080038a4,
      fillWindowPixelRect: 0x08003b64,
      fillWindowPixelBuffer: 0x08003c48,
      scheduleBgCopyTilemapToVram: p.scheduleBgCopyTilemapToVram,
      addTextPrinter4: p.addTextPrinter4,
      summaryHandleInput: p.summaryHandleInput,
      promptHookAddr: p.promptHookAddr,
      buttonAHookAddr: p.buttonAHookAddr,
      taskHandleInputExitAddr: p.taskHandleInputExitAddr,
      patcherCalibrated: true,
      missingPatchSymbols: [],
    },
    repelSymbols: {
      ready: true,
      engine: 'pokeruby',
      varRepelStepCount: 0x4021,
      varLastRepel: 0x40fe,
      ...p.repel,
      diagnosticNote: 'verified pokeemerald repel symbols',
    },
    wallClockSymbols: {
      ready: true,
      ...p.wallClock,
      diagnosticNote: 'verified pokeemerald wallclock symbols',
    },
    trainerCardSidSymbols: scannedSid,
    diagnosticSummary: '',
  };

  for (const censorEggIv of [false, true]) {
    for (const enableReusableRepel of [false, true]) {
      for (const enableAutoRtcClock of [false, true]) {
        for (const enableTrainerCardSid of [false, true]) {
          const res = patchEmeraldRom(analysis, {
            target,
            freeSpaceAddress: 0x08e3cf70,
            censorEggIv,
            enableReusableRepel,
            enableAutoRtcClock,
            enableTrainerCardSid,
          });

        const ipsHead = new TextDecoder().decode(res.ipsPatch.slice(0, 5));
        const ipsTail = new TextDecoder().decode(res.ipsPatch.slice(-3));
        if (ipsHead !== 'PATCH' || ipsTail !== 'EOF') {
          throw new Error('IPS inválido para ' + target);
        }

        const base = res.payloadAddress;
        const end = base + res.payloadSize;
        const pr = res.patchedRom;
        const u16 = (addr) => pr[addr - 0x08000000] | (pr[addr - 0x08000000 + 1] << 8);
        const u32 = (addr) =>
          (pr[addr - 0x08000000] |
            (pr[addr - 0x08000000 + 1] << 8) |
            (pr[addr - 0x08000000 + 2] << 16) |
            (pr[addr - 0x08000000 + 3] << 24)) >>> 0;

        // Verify Button A hook jumps to base|1
        const hookTarget = u32(p.buttonAHookAddr + 4);
        if (hookTarget !== ((base | 1) >>> 0)) {
          throw new Error('Button A hook inválido en ' + target);
        }

        // Verify Page 2 PromptSync hook jumps into payload with Thumb bit
        const promptTarget = u32(p.promptHookAddr + 4);
        if ((promptTarget & 1) !== 1 || (promptTarget & ~1) < base || (promptTarget & ~1) >= end) {
          throw new Error('PromptSync hook inválido en ' + target);
        }

        // Queue ButtonAHook, PromptSyncHook, and EvIvModalTask (second push {r4-r7, lr} after SyncPage2EvIvPrompt)
        const b5f0Entries = [];
        for (let a = base; a < base + 0x260; a += 2) {
          if (u16(a) === 0xb5f0) b5f0Entries.push(a);
        }
        const queue = [base, promptTarget & ~1, ...b5f0Entries].filter(Boolean);

        if (enableReusableRepel) {
          const rAddr = p.repel.updateRepelCounterAddr;
          const rTarget = u32(rAddr + ((rAddr & 2) === 0 ? 4 : 6)) & ~1;
          if (rTarget < base || rTarget >= end) {
            throw new Error('Hook Repel fuera de payload en ' + target);
          }
          queue.push(rTarget);
        }
        if (enableAutoRtcClock) {
          const wAddr = p.wallClock.startWallClockInitAddr;
          const wTarget = u32(wAddr + ((wAddr & 2) === 0 ? 4 : 6)) & ~1;
          if (wTarget < base || wTarget >= end) {
            throw new Error('Hook WallClock fuera de payload en ' + target);
          }
          queue.push(wTarget);
        }
        if (enableTrainerCardSid) {
          const sAddr = scannedSid.hookAddr;
          const sTarget = u32(sAddr + ((sAddr & 2) === 0 ? 4 : 6)) & ~1;
          if (sTarget < base || sTarget >= end) {
            throw new Error('Hook TrainerCard SID fuera de payload en ' + target);
          }
          queue.push(sTarget);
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

          count++;
          console.log(
            '[OK]',
            target,
            'censorEgg=' + censorEggIv,
            'repel=' + enableReusableRepel,
            'rtc=' + enableAutoRtcClock,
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
}
console.log('\\n✔ Todas las ' + count + ' variantes de Pokémon Esmeralda (BPES/BPEE · EV-IV + Naturalezas + Poder Oculto + Repelentes + Reloj Auto-RTC + Ficha SID) pasaron la validación binaria y de flujo CFG.');
`;

const result = spawnSync('npx', ['tsx', '-e', verifierScript], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

process.exit(result.status ?? 1);
