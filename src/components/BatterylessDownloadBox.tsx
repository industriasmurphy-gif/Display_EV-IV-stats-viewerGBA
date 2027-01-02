import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Cpu, Download } from 'lucide-react';
import { formatHex } from '../lib/gbaRomEngine';
import { BatterylessPatchResult, patchRomForBatterylessRepro } from '../lib/batterylessPatcher';
import { UiLang } from '../lib/i18n';

interface BatterylessDownloadBoxProps {
  patchedRom: Uint8Array;
  baseFileName: string;
  uiLang: UiLang;
}

function triggerBinaryDownload(bytes: Uint8Array, filename: string) {
  const safeCopy = new Uint8Array(bytes.byteLength);
  safeCopy.set(bytes);
  const blob = new Blob([safeCopy.buffer], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function BatterylessDownloadBox({
  patchedRom,
  baseFileName,
  uiLang,
}: BatterylessDownloadBoxProps) {
  const [result, setResult] = useState<BatterylessPatchResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isEs = uiLang === 'es';

  const handleDownloadBatteryless = () => {
    setErrorMsg(null);
    try {
      const res = patchRomForBatterylessRepro(patchedRom);
      setResult(res);
      const cleanBase = baseFileName.replace(/\.gba$/i, '');
      triggerBinaryDownload(res.patchedRom, `${cleanBase}_BATTERYLESS_REPRO.gba`);
    } catch (err) {
      setResult(null);
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="pt-3.5 border-t border-[#1E6248]/60 space-y-2.5">
      <div className="flex items-start gap-2.5">
        <Cpu className="w-4 h-4 text-[#FBBF24] shrink-0 mt-0.5" />
        <div className="space-y-0.5">
          <div className="text-xs font-semibold text-[#FDE68A]">
            {isEs
              ? 'Opción 2 · Cartucho pirata / repro sin pila (guardado en NOR Flash + No-RTC)'
              : 'Option 2 · Batteryless repro / bootleg cart (NOR Flash save + No-RTC)'}
          </div>
          <p className="text-[11px] text-[#B8D8CA] leading-relaxed">
            {isEs
              ? 'Usa SIEMPRE este botón para grabar en tus cartuchos repro (copia el .gba a /murphysync/ROM/ en tu R4): compatible con Spansion S29GL 227E SWP (0002:227D y 008A:227D, D0/D1-swapped), M29EW, Macronix e Intel 28F, guarda 128 KB directo en NOR y elimina el aviso de pila agotada en las 10 versiones Gen 3 (Rubí, Zafiro, Esmeralda, Rojo Fuego y Verde Hoja ES/EN).'
              : 'Always use this button for repro carts (copy the .gba into /murphysync/ROM/ on your R4): supports Spansion S29GL 227E SWP (0002:227D & 008A:227D, D0/D1-swapped), M29EW, Macronix & Intel 28F, saves 128 KB directly to NOR Flash, and suppresses the dry-battery warning across all 10 Gen 3 ROMs.'}
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={handleDownloadBatteryless}
        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold text-[#1A1205] bg-[#F59E0B] hover:bg-[#FBBF24] rounded-lg transition-colors cursor-pointer"
      >
        <Download className="w-4 h-4 shrink-0" />
        <span>
          {isEs
            ? 'Descargar ROM lista para cartucho repro (227E SWP / Sin Pila .gba)'
            : 'Download ROM ready for repro cart (227E SWP / Batteryless .gba)'}
        </span>
      </button>

      {result && (
        <div className="flex items-start gap-2 bg-[#081913] border border-[#1E5942] rounded-lg px-3 py-2 text-[11px] text-[#A7F3D0]">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#34D399]" />
          <span className="font-mono leading-relaxed">
            {isEs ? 'Lista para /murphysync/ROM/' : 'Ready for /murphysync/ROM/'} · 227E SWP + 7-NOR · CRC{' '}
            {result.patchedCrc32} · Save {formatHex(result.saveBlockAddr)} · Backup{' '}
            {formatHex(result.backupBlockAddr)}
            {result.noRtc.applicable
              ? result.noRtc.patched
                ? ' · No-RTC OK'
                : ' · No-RTC N/A'
              : ''}{' '}
            ({result.driverSize} B)
          </span>
        </div>
      )}

      {errorMsg && (
        <div className="flex items-start gap-2 bg-[#2B1418] border border-[#7F1D1D] rounded-lg px-3 py-2 text-[11px] text-[#FCA5A5]">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#F87171]" />
          <span>{errorMsg}</span>
        </div>
      )}
    </div>
  );
}
