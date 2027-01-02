/**
 * src/core/webEnginesEntry.ts
 *
 * Punto de entrada de solo lectura que reexporta los motores de parcheo Gen 3
 * ya verificados en la aplicacion web (../../../src/lib/*) para compilarlos
 * dentro de electron-bootleg-tool/src/core/webEngines.bundle.cjs sin tocar
 * absolutamente ningun archivo fuera de electron-bootleg-tool/.
 */

export {
  analyzeGbaRom,
  buildIpsPatch,
  computeCrc32,
  formatHex,
  parseRomHeader,
} from '../../../src/lib/gbaRomEngine';

export {
  patchRubyRomEnglish,
  patchRubyRomSpanish,
  patchSapphireRomEnglish,
  patchSapphireRomSpanish,
} from '../../../src/lib/thumbPatcher';

export { analyzeEmeraldRom } from '../../../src/lib/emeraldRomEngine';
export { patchEmeraldRom } from '../../../src/lib/emeraldPatcher';

export { analyzeLeafGreenRom } from '../../../src/lib/leafGreenRomEngine';
export { buildLeafGreenPatch } from '../../../src/lib/leafGreenPatcher';

export {
  patchRomForBatterylessRepro,
  scanAgbFlashSymbols,
} from '../../../src/lib/batterylessPatcher';
