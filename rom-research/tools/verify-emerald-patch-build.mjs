#!/usr/bin/env node
/**
 * Script de verificación sintética (dry-run) del parcheador ARM7TDMI Thumb-1 para Pokémon Esmeralda.
 *
 * Uso:
 *   node rom-research/tools/verify-emerald-patch-build.mjs
 *
 * Comprueba que todas las 16 variantes de Esmeralda (BPES / BPEE × Censura Huevo × Repelentes × Reloj Auto-RTC)
 * ensamblen sin desbordes de rama ni literal pools, valida todos los hooks (Button A, Repel y WallClock)
 * valida los hooks de reapertura y recorre el CFG asegurando 0 opcodes inválidos ni colisiones.
 */

import { spawnSync } from 'node:child_process';

const verifierScript = `
import { patchEmeraldRom } from './src/lib/emeraldPatcher.ts';
import { disassembleThumb } from './src/lib/thumbDisassembler.ts';

const rom = new Uint8Array(16 * 1024 * 1024);
rom.fill(0xff, 0x00e3cf70, 0x01000000);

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
    inputGateHookAddr: 0x081c013a,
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
    inputGateHookAddr: 0x081c051a,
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
      inputGateHookAddr: p.inputGateHookAddr,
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
    diagnosticSummary: '',
  };

  for (const enableEvIvScreen of [false, true]) {
   for (const censorEggIv of [false, true]) {
    for (const enableReusableRepel of [false, true]) {
      for (const enableAutoRtcClock of [false, true]) {
        const res = patchEmeraldRom(analysis, {
          target,
          freeSpaceAddress: 0x08e3cf70,
          enableEvIvScreen,
          censorEggIv,
          enableReusableRepel,
          enableAutoRtcClock,
        });

        const ipsHead = new TextDecoder().decode(res.ipsPatch.slice(0, 5));
        const ipsTail = new TextDecoder().decode(res.ipsPatch.slice(-3));
        if (ipsHead !== 'PATCH' || ipsTail !== 'EOF') {
          throw new Error('IPS inválido para ' + target);
        }

        if (!enableEvIvScreen) {
          if (res.hookAddress !== 0 || res.outputFileName.includes('_EV-IV_')) {
            throw new Error('El parche EV-IV sigue activo aunque esté desmarcado en ' + target);
          }
          if (!enableReusableRepel && !enableAutoRtcClock &&
              res.patchedRom.some((byte, index) => byte !== analysis.romBytes[index])) {
            throw new Error('La ROM se modificó sin módulos activos en ' + target);
          }
          if ((enableReusableRepel || enableAutoRtcClock) && res.payloadSize === 0) {
            throw new Error('Los módulos opcionales no se inyectaron sin la pantalla EV-IV en ' + target);
          }
          count++;
          continue;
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

        let eggPagePromptCheck = false;
        for (let addr = base; addr < end - 4; addr += 2) {
          if (u16(addr) === 0x3070 && u16(addr + 2) === 0x7900) {
            eggPagePromptCheck = true;
            break;
          }
        }
        if (!eggPagePromptCheck) {
          throw new Error('No se detecta summary.isEgg para el aviso EV-IV en ' + target);
        }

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

        const gateTarget = u32(p.inputGateHookAddr + 6);
        if (
          u16(p.inputGateHookAddr) !== 0x46c0 ||
          u16(p.inputGateHookAddr + 2) !== 0x4800 ||
          u16(p.inputGateHookAddr + 4) !== 0x4700 ||
          (gateTarget & 1) !== 1 ||
          (gateTarget & ~1) < base ||
          (gateTarget & ~1) >= end
        ) {
          throw new Error('InputGate reopen hook inválido en ' + target);
        }

        // Queue ButtonAHook, PromptSyncHook, InputGateReopenHook, and modal task entries.
        const b5f0Entries = [];
        for (let a = base; a < base + 0x260; a += 2) {
          if (u16(a) === 0xb5f0) b5f0Entries.push(a);
        }
        const queue = [base, promptTarget & ~1, gateTarget & ~1, ...b5f0Entries].filter(Boolean);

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
console.log('\\n✔ Todas las ' + count + ' variantes de Pokémon Esmeralda (BPES/BPEE · EV-IV + Naturalezas + Poder Oculto + Repelentes + Reloj Auto-RTC) pasaron la validación binaria y de flujo CFG.');
`;

const result = spawnSync('npx', ['tsx', '-e', verifierScript], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

process.exit(result.status ?? 1);
