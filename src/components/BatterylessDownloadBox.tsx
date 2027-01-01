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
              ? 'Opción 2 · Cartucho pirata / repro sin pila (guardado en NOR Flash)'
              : 'Option 2 · Batteryless repro / bootleg cart (NOR Flash save)'}
          </div>
          <p className="text-[11px] text-[#B8D8CA] leading-relaxed">
            {isEs
              ? 'Usa SIEMPRE este botón para tu cartucho pirata sin pila (no uses el botón verde de emulador): guarda los 128 KB directo en la Flash NOR (JS28F128M29EWL / Spansion 227E / Macronix / Intel 28F) y elimina el aviso de pila agotada / reloj interno.'
              : 'Always use this button for batteryless repro carts (not the emulator button): stores the 128 KB save directly in NOR Flash (JS28F128M29EWL / Spansion 227E / Macronix / Intel 28F) and suppresses the dry-battery RTC warning.'}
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
            ? 'Descargar ROM lista para cartucho pirata sin pila (.gba)'
            : 'Download ROM ready for batteryless repro cart (.gba)'}
        </span>
      </button>

      {result && (
        <div className="flex items-start gap-2 bg-[#081913] border border-[#1E5942] rounded-lg px-3 py-2 text-[11px] text-[#A7F3D0]">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#34D399]" />
          <span className="font-mono leading-relaxed">
            {isEs ? 'Lista para grabar en Slot-2' : 'Ready to flash to Slot-2'} · CRC{' '}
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
