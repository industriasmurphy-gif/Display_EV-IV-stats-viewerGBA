/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileCode2,
  Globe2,
  Microscope,
  RotateCcw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import {
  analyzeGbaRom,
  buildIpsPatch,
  formatHex,
  parseRomHeader,
  RomAnalysisResult,
  RubyTargetId,
} from './lib/gbaRomEngine';
import {
  PatchExecutionReport,
  patchRubyRomEnglish,
  patchRubyRomSpanish,
} from './lib/thumbPatcher';
import { disassembleThumb } from './lib/thumbDisassembler';
import { CompactGbaPreview } from './components/CompactGbaPreview';

function downloadBinary(bytes: Uint8Array, filename: string) {
  const blob = new Blob([new Uint8Array(bytes)], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function downloadText(text: string, filename: string) {
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

const REGION_META: Record<
  RubyTargetId,
  {
    code: RubyTargetId;
    label: string;
    gameTitle: string;
    revisions: string;
    statusLabel: string;
    skillsPageName: string;
    infoPageName: string;
    description: string;
  }
> = {
  AXVS: {
    code: 'AXVS',
    label: 'Español (AXVS)',
    gameTitle: 'Pokémon Edición Rubí',
    revisions: 'España · Rev 0 / Rev 1',
    statusLabel: 'Verificada y lista',
    skillsPageName: 'HABIL. POKÉMON',
    infoPageName: 'INFO. POKÉMON',
    description:
      'Perfil dedicado y bloqueado para la versión española (AXVS). Incluye textos en español, pasos de eclosión en Huevos y cambio fluido con arriba/abajo.',
  },
  AXVE: {
    code: 'AXVE',
    label: 'Inglés (AXVE)',
    gameTitle: 'Pokémon Ruby Version',
    revisions: 'USA / Europe · Rev 0 / Rev 1 / Rev 2',
    statusLabel: 'Perfil independiente',
    skillsPageName: 'POKéMON SKILLS',
    infoPageName: 'POKéMON INFO',
    description:
      'Perfil aparte para la versión inglesa (AXVE Rev 0, 1 y 2). Usa su propio parcheador aislado para no mezclar ni alterar la versión española.',
  },
};

export default function App() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedRegion, setSelectedRegion] = useState<RubyTargetId | null>(null);
  const [analysis, setAnalysis] = useState<RomAnalysisResult | null>(null);
  const [patchReport, setPatchReport] = useState<PatchExecutionReport | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [isPatching, setIsPatching] = useState(false);
  const [copiedDump, setCopiedDump] = useState(false);
  const [showDissection, setShowDissection] = useState(false);
  const [showPatchAsm, setShowPatchAsm] = useState(false);
  const [enableEggCensor, setEnableEggCensor] = useState(true);

  const activeRegionMeta = selectedRegion ? REGION_META[selectedRegion] : null;

  const handleSelectRegion = (region: RubyTargetId) => {
    setSelectedRegion(region);
    setAnalysis(null);
    setPatchReport(null);
    setErrorMsg(null);
    setShowDissection(false);
    setShowPatchAsm(false);
  };

  const handleChangeRegion = () => {
    setSelectedRegion(null);
    setAnalysis(null);
    setPatchReport(null);
    setErrorMsg(null);
    setShowDissection(false);
    setShowPatchAsm(false);
  };

  const handleLoadRom = async (file: File) => {
    if (!selectedRegion) {
      setErrorMsg('Primero debes elegir obligatoriamente la región (Español AXVS o Inglés AXVE).');
      return;
    }

    setErrorMsg(null);
    setPatchReport(null);

    if (file.size < 0x100000 || file.size > 32 * 1024 * 1024 + 4096) {
      setErrorMsg('El archivo no parece una ROM de GBA válida (debe pesar entre 1 MB y 32 MB).');
      return;
    }

    setIsScanning(true);
    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      const header = parseRomHeader(bytes, file.name);

      if (header.detectedTarget !== selectedRegion) {
        if (header.detectedTarget === 'AXVS' || header.detectedTarget === 'AXVE') {
          const uploadedLabel = REGION_META[header.detectedTarget].label;
          const expectedLabel = REGION_META[selectedRegion].label;
          setErrorMsg(
            `Esta ROM es ${uploadedLabel}, pero elegiste ${expectedLabel}. Pulsa "Cambiar región" y selecciona ${uploadedLabel} para mantener ambas versiones separadas.`
          );
        } else {
          setErrorMsg(
            `La ROM cargada (${header.gameCode}) no es Pokémon Ruby ${REGION_META[selectedRegion].label}. Sube una ROM limpia correspondiente a la región elegida.`
          );
        }
        return;
      }

      const result = analyzeGbaRom(bytes, file.name, selectedRegion);
      setAnalysis(result);
      setShowDissection(!result.nativeSymbols.ready);
    } catch {
      setErrorMsg('No se pudo leer el archivo binario. Verifica que sea una ROM .gba válida.');
    } finally {
      setIsScanning(false);
    }
  };

  const handleCopyDissection = async () => {
    if (!analysis?.diagnosticSummary) return;
    try {
      await navigator.clipboard.writeText(analysis.diagnosticSummary);
      setCopiedDump(true);
      setTimeout(() => setCopiedDump(false), 2000);
    } catch {
      setErrorMsg('No se pudo copiar al portapapeles. Usa el botón .txt.');
    }
  };

  const handleDownloadDissection = () => {
    if (!analysis?.diagnosticSummary) return;
    const base = analysis.header.fileName.replace(/\.gba$/i, '');
    downloadText(analysis.diagnosticSummary, `${base}_dissection_${analysis.target}.txt`);
  };

  const handlePatchRom = () => {
    if (!analysis || !selectedRegion) return;
    setErrorMsg(null);
    setIsPatching(true);
    try {
      const report =
        selectedRegion === 'AXVS'
          ? patchRubyRomSpanish(analysis, { enableEggCensor })
          : patchRubyRomEnglish(analysis, { enableEggCensor });
      setPatchReport(report);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Ocurrió un error al inyectar el código en la ROM.'
      );
    } finally {
      setIsPatching(false);
    }
  };

  const handleDownloadPatchedRom = () => {
    if (!patchReport) return;
    downloadBinary(patchReport.patchedRom, patchReport.outputFileName);
  };

  const handleDownloadIps = () => {
    if (!patchReport) return;
    const ips = buildIpsPatch([
      ...patchReport.hooks.map((h) => ({
        fileOffset: h.fileOffset,
        data: h.bytes,
      })),
      {
        fileOffset: patchReport.injectedPayloadAddr - 0x08000000,
        data: patchReport.injectedPayloadBytes,
      },
    ]);
    const base = patchReport.outputFileName.replace(/\.gba$/i, '');
    downloadBinary(ips, `${base}.ips`);
  };

  const handleResetRom = () => {
    setAnalysis(null);
    setPatchReport(null);
    setErrorMsg(null);
  };

  const verifiedNativeList = useMemo(() => {
    if (!analysis) return [];
    const ns = analysis.nativeSymbols;
    return [
      { name: 'SummaryScreen_HandleInput (Botón A)', addr: ns.summaryHandleInput },
      { name: 'SummaryScreen_EnterSkillsPage (Prompt A)', addr: ns.summaryEnterSkills },
      { name: 'SummaryScreen_RedrawSkillsPage', addr: ns.summaryRedrawSkills },
      { name: 'SummaryScreen_GetCurrentMon (Equipo/PC)', addr: ns.summaryGetCurrentMon },
      { name: 'SummaryScreen_PrintColoredText (4-arg)', addr: ns.summaryPrintColoredText },
      { name: 'Menu_BlankWindowRect / Menu_PrintText', addr: ns.menuBlankWindowRect },
      { name: 'GetMonData + gBaseStats + Naturalezas', addr: ns.getMonData },
    ];
  }, [analysis]);

  const injectedDisassembly = useMemo(() => {
    if (!patchReport) return [];
    return disassembleThumb(
      patchReport.patchedRom,
      patchReport.injectedPayloadAddr - 0x08000000,
      44
    );
  }, [patchReport]);

  return (
    <div className="min-h-screen flex flex-col bg-[#0B0E13] text-[#E6ECF5]">
      <input
        ref={fileInputRef}
        type="file"
        accept=".gba,.bin"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleLoadRom(f);
          e.target.value = '';
        }}
      />

      {/* Minimal Top Bar */}
      <header className="border-b border-[#1E2532] bg-[#0B0E13]">
        <div className="max-w-[1100px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <span
            className="text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            RubyEV Patcher
          </span>

          <div className="hidden sm:flex items-center gap-4 text-xs text-[#8E9BB0]">
            <span>Pantalla Completa Nativa (A) EV-IV · AXVS / AXVE</span>
            <span aria-hidden="true">·</span>
            <span>Sin paletas ni texturas extra</span>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1100px] w-full mx-auto px-6 py-8 space-y-6">
        <div className="space-y-2 max-w-3xl">
          <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-white">
            Parcheador Nativo (A) EV-IV para Pokémon Ruby
          </h1>
          <p className="text-sm text-[#9BA8BE] leading-relaxed">
            Selecciona primero la región de tu ROM limpia para mantener completamente separadas la versión <span className="font-mono text-[#DCE3F0]">Español (AXVS)</span> y la versión <span className="font-mono text-[#DCE3F0]">Inglés (AXVE)</span>. Inyecta el aviso <span className="font-mono text-white">(A) EV-IV</span> y la pantalla nativa (240×160) usando solo recursos originales del juego.
          </p>
        </div>

        {errorMsg && (
          <div className="bg-[#2A151B] border border-[#7F2435] rounded-xl px-4 py-3 text-xs text-[#FCA5A5] flex items-center gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* STEP 1: MANDATORY REGION SELECTOR BEFORE ROM UPLOAD */}
        {!selectedRegion ? (
          <section className="space-y-5 pt-2">
            <div className="flex items-center gap-2.5 text-xs font-medium text-[#9BA8BE]">
              <Globe2 className="w-4 h-4 text-[#D92D4B]" />
              <span>Paso 1 obligatorio: elige la región de tu ROM antes de subir el archivo .gba</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {(['AXVS', 'AXVE'] as RubyTargetId[]).map((regionId) => {
                const meta = REGION_META[regionId];
                const isSpanish = regionId === 'AXVS';
                return (
                  <button
                    key={regionId}
                    type="button"
                    onClick={() => handleSelectRegion(regionId)}
                    className="group text-left bg-[#131820] hover:bg-[#171E2A] border border-[#263042] hover:border-[#D92D4B] rounded-xl p-6 transition-colors cursor-pointer flex flex-col justify-between gap-6"
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-3">
                        <span className="font-mono text-xs font-bold tracking-wider text-white bg-[#1D2534] border border-[#313E55] px-2.5 py-1 rounded">
                          {meta.code}
                        </span>
                        <span
                          className={`text-xs font-medium inline-flex items-center gap-1.5 ${
                            isSpanish ? 'text-[#34D399]' : 'text-[#93C5FD]'
                          }`}
                        >
                          <ShieldCheck className="w-3.5 h-3.5" />
                          {meta.statusLabel}
                        </span>
                      </div>

                      <div>
                        <h2 className="text-lg font-bold text-white group-hover:text-white">
                          {meta.label}
                        </h2>
                        <p className="text-xs text-[#8E9BB0] mt-0.5">
                          {meta.gameTitle} · {meta.revisions}
                        </p>
                      </div>

                      <p className="text-xs text-[#9BA8BE] leading-relaxed">
                        {meta.description}
                      </p>
                    </div>

                    <div className="pt-4 border-t border-[#1E2635] flex items-center justify-between text-xs font-semibold text-[#E6ECF5] group-hover:text-white">
                      <span>Continuar con {meta.label}</span>
                      <ArrowRight className="w-4 h-4 text-[#D92D4B] transition-transform group-hover:translate-x-0.5" />
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        ) : (
          <div className="space-y-6">
            {/* Active Region Strip */}
            <div className="bg-[#131820] border border-[#232B38] rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <span className="font-mono font-bold text-white bg-[#1D2534] border border-[#313E55] px-2.5 py-1 rounded">
                  {activeRegionMeta!.code}
                </span>
                <span className="font-semibold text-white">{activeRegionMeta!.label}</span>
                <span aria-hidden="true" className="text-[#4B5870]">·</span>
                <span className="text-[#8E9BB0]">
                  {activeRegionMeta!.gameTitle} ({activeRegionMeta!.revisions})
                </span>
              </div>

              <button
                type="button"
                onClick={handleChangeRegion}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#DCE3F0] hover:text-white bg-[#1A212D] hover:bg-[#232C3C] border border-[#2C374C] rounded-lg transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Cambiar región
              </button>
            </div>

            {/* STEP 2: REGION-LOCKED ROM UPLOAD */}
            {!analysis ? (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  const f = e.dataTransfer.files?.[0];
                  if (f) handleLoadRom(f);
                }}
                onClick={() => fileInputRef.current?.click()}
                className={`bg-[#131820] border-2 border-dashed rounded-xl p-12 text-center transition-colors cursor-pointer ${
                  isDragging
                    ? 'border-[#D92D4B] bg-[#1B1D28]'
                    : 'border-[#2A3446] hover:border-[#465570]'
                }`}
              >
                <div className="w-12 h-12 mx-auto mb-4 rounded-xl bg-[#1B2230] border border-[#2C374B] flex items-center justify-center">
                  <Upload className="w-5 h-5 text-[#D92D4B]" />
                </div>
                <h2 className="text-lg font-semibold text-white">
                  {isScanning
                    ? `Analizando ROM ${activeRegionMeta!.label}...`
                    : `Sube tu ROM limpia de ${activeRegionMeta!.gameTitle} — ${activeRegionMeta!.label}`}
                </h2>
                <p className="text-xs text-[#8E9BB0] mt-2 max-w-lg mx-auto leading-relaxed">
                  Solo aceptará archivos <span className="font-mono text-[#DCE3F0]">{activeRegionMeta!.code}</span> para evitar mezclar regiones. Detecta automáticamente los 22 símbolos nativos y el espacio libre <span className="font-mono">0xFF</span>.
                </p>
                <div className="mt-6">
                  <span className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-[#D92D4B] hover:bg-[#BE2440] rounded-lg transition-colors">
                    Seleccionar ROM {activeRegionMeta!.code} (.gba)
                  </span>
                </div>
              </div>
            ) : (
              <div className="space-y-6">
                {/* MAIN WORKSPACE: Patcher + Live Native Preview */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                  <div className="lg:col-span-7 bg-[#131820] border border-[#232B38] rounded-xl p-6 space-y-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-[#8E9BB0]">
                          <span className="font-mono font-semibold text-white">
                            {analysis.header.gameCode} Rev {analysis.header.version}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">CRC32 {analysis.header.crc32}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {(analysis.header.fileSize / (1024 * 1024)).toFixed(0)} MB
                          </span>
                        </div>
                        <h2 className="text-base font-semibold text-white truncate">
                          {analysis.header.matchedDumpName ?? analysis.header.fileName}
                        </h2>
                      </div>

                      <button
                        onClick={handleResetRom}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-[#9BA8BE] hover:text-white bg-[#1A212D] border border-[#2A3446] rounded-lg transition-colors cursor-pointer shrink-0"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Otra ROM {activeRegionMeta!.code}
                      </button>
                    </div>

                    {/* Native Window Verification Checklist */}
                    <div className="divide-y divide-[#1D2432] bg-[#0D1117] border border-[#202836] rounded-lg px-4">
                      <div className="py-2.5 flex items-center justify-between gap-3 text-xs">
                        <span className="font-medium text-white">
                          Verificación motor nativo {activeRegionMeta!.label}
                        </span>
                        <span
                          className={`font-mono font-semibold ${
                            analysis.nativeSymbols.ready ? 'text-[#34D399]' : 'text-[#FBBF24]'
                          }`}
                        >
                          {analysis.nativeSymbols.ready
                            ? '22/22 LISTO'
                            : `Faltan ${analysis.nativeSymbols.missing.length}`}
                        </span>
                      </div>

                      {verifiedNativeList.map((item) => {
                        const ok = item.addr > 0;
                        return (
                          <div
                            key={item.name}
                            className="py-2 flex items-center justify-between gap-3 text-xs"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              {ok ? (
                                <CheckCircle2 className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                              ) : (
                                <AlertTriangle className="w-3.5 h-3.5 text-[#FBBF24] shrink-0" />
                              )}
                              <span className="font-mono text-[#DCE3F0] truncate">{item.name}</span>
                            </div>
                            <span className="font-mono tabular-nums text-[#8E9BB0] shrink-0">
                              {ok ? formatHex(item.addr) : 'N/A'}
                            </span>
                          </div>
                        );
                      })}

                      <div className="py-2.5 flex items-center justify-between gap-3 text-xs">
                        <div className="flex items-center gap-2">
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                          <span className="text-[#E6ECF5]">Espacio libre (0xFF)</span>
                        </div>
                        <select
                          value={analysis.selectedFreeSpace}
                          onChange={(e) => {
                            setAnalysis((prev) =>
                              prev ? { ...prev, selectedFreeSpace: Number(e.target.value) } : prev
                            );
                            setPatchReport(null);
                          }}
                          className="bg-[#131820] border border-[#283244] rounded px-2 py-1 font-mono text-xs text-white"
                        >
                          {analysis.freeSpaceBlocks.map((b) => (
                            <option key={b.gbaAddress} value={b.gbaAddress}>
                              {formatHex(b.gbaAddress)} ({Math.round(b.sizeBytes / 1024)} KB)
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <label className="flex items-center gap-2.5 px-3.5 py-2.5 bg-[#0D1117] border border-[#202836] rounded-lg text-xs text-[#DCE3F0] cursor-pointer select-none hover:border-[#344056] transition-colors">
                      <input
                        type="checkbox"
                        checked={enableEggCensor}
                        onChange={(e) => {
                          setEnableEggCensor(e.target.checked);
                          setPatchReport(null);
                        }}
                        className="accent-[#D92D4B] rounded"
                      />
                      <span>Censurar EV, IV y BS en Huevos con &apos;?&apos; (mostrar solo pasos de eclosión)</span>
                    </label>

                    {/* Primary Patch -> Download CTA */}
                    {!patchReport ? (
                      <button
                        onClick={handlePatchRom}
                        disabled={isPatching || !analysis.nativeSymbols.ready}
                        className="w-full inline-flex items-center justify-center gap-2.5 px-6 py-3.5 text-sm font-semibold text-white bg-[#D92D4B] hover:bg-[#BE2440] disabled:opacity-50 rounded-xl transition-colors cursor-pointer"
                      >
                        <FileCode2 className="w-4 h-4" />
                        {isPatching
                          ? `Compilando e inyectando Thumb-1 (${activeRegionMeta!.code})...`
                          : `Parchear ROM ${activeRegionMeta!.label} con pantalla (A) EV-IV`}
                      </button>
                    ) : (
                      <div className="bg-[#0F211B] border border-[#1E5640] rounded-xl p-5 space-y-4">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="space-y-1 min-w-0">
                            <div className="flex items-center gap-2 text-sm font-semibold text-[#34D399]">
                              <CheckCircle2 className="w-4 h-4 shrink-0" />
                              <span>ROM {activeRegionMeta!.code} parcheada · Lista para My Boy! / mGBA</span>
                            </div>
                            <div className="text-xs text-[#A7D9C4] font-mono tabular-nums">
                              {patchReport.outputFileName} · CRC32 {patchReport.patchedCrc32} ·{' '}
                              {patchReport.injectedPayloadBytes.length} bytes en{' '}
                              {formatHex(patchReport.injectedPayloadAddr)}
                            </div>
                          </div>
                          <button
                            onClick={() => setShowPatchAsm((v) => !v)}
                            className="text-xs text-[#9EE8C8] hover:text-white underline underline-offset-4 cursor-pointer"
                          >
                            {showPatchAsm ? 'Ocultar ASM' : 'Ver ASM inyectado'}
                          </button>
                        </div>

                        <div className="flex flex-col sm:flex-row gap-2.5">
                          <button
                            onClick={handleDownloadPatchedRom}
                            className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-[#061811] bg-[#34D399] hover:bg-[#2BC08A] rounded-lg transition-colors cursor-pointer"
                          >
                            <Download className="w-4 h-4" />
                            Descargar ROM parcheada (.gba)
                          </button>
                          <button
                            onClick={handleDownloadIps}
                            className="inline-flex items-center justify-center px-4 py-3 text-xs font-medium text-[#D1F5E5] bg-[#143026] hover:bg-[#1A3E31] border border-[#25634A] rounded-lg transition-colors cursor-pointer"
                          >
                            Descargar .ips
                          </button>
                        </div>

                        {showPatchAsm && (
                          <div className="bg-[#08120F] border border-[#1E4737] rounded-lg p-3 font-mono text-[11px] leading-5 overflow-x-auto max-h-56 overflow-y-auto">
                            {injectedDisassembly.map((ins) => (
                              <div key={ins.address} className="flex gap-3">
                                <span className="text-[#6E9E8B] tabular-nums shrink-0">
                                  {formatHex(ins.address)}
                                </span>
                                <span className="text-[#E6ECF5]">
                                  <span className="text-[#34D399]">{ins.mnemonic}</span> {ins.operands}
                                  {ins.comment && (
                                    <span className="text-[#8E9BB0] ml-2">; {ins.comment}</span>
                                  )}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Right Column: Live Native Ruby (A) EV-IV Window Preview */}
                  <div className="lg:col-span-5 bg-[#131820] border border-[#232B38] rounded-xl p-5 space-y-4">
                    <div>
                      <h2 className="text-base font-semibold text-white">
                        Cómo se verá en tu emulador
                      </h2>
                      <p className="text-xs text-[#8E9BB0] mt-1 leading-relaxed">
                        En la página 2 (<span className="font-mono text-white">{activeRegionMeta!.skillsPageName}</span>) aparecerá <span className="font-mono text-white">(A) EV-IV</span> arriba a la derecha. Pulsa <span className="font-mono text-white">A</span> para abrir la pantalla nativa, <span className="font-mono text-white">Arriba/Abajo</span> para cambiar de Pokémon y <span className="font-mono text-white">A</span> o <span className="font-mono text-white">B</span> para salir.
                      </p>
                    </div>

                    <CompactGbaPreview target={analysis.target} />
                  </div>
                </div>

                {/* Collapsible Deep Reverse-Engineering Dissector (for inspecting or adapting other ROMs) */}
                <section className="bg-[#131820] border border-[#232B38] rounded-xl overflow-hidden">
                  <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-3">
                    <button
                      onClick={() => setShowDissection((v) => !v)}
                      className="inline-flex items-center gap-2 text-xs font-semibold text-[#DCE3F0] hover:text-white cursor-pointer"
                    >
                      <Microscope className="w-4 h-4 text-[#D92D4B]" />
                      <span>Ingeniería inversa profunda (volcado Thumb-1 y direcciones)</span>
                      {showDissection ? (
                        <ChevronUp className="w-3.5 h-3.5 text-[#8E9BB0]" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-[#8E9BB0]" />
                      )}
                    </button>

                    <div className="flex items-center gap-2">
                      <button
                        onClick={handleCopyDissection}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#DCE3F0] bg-[#1A212D] hover:bg-[#242E40] border border-[#2C374C] rounded-lg transition-colors cursor-pointer"
                      >
                        {copiedDump ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-[#34D399]" />
                            Copiado
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            Copiar análisis
                          </>
                        )}
                      </button>
                      <button
                        onClick={handleDownloadDissection}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#DCE3F0] bg-[#1A212D] hover:bg-[#242E40] border border-[#2C374C] rounded-lg transition-colors cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        .txt
                      </button>
                    </div>
                  </div>

                  {showDissection && (
                    <pre className="p-5 bg-[#0A0D12] border-t border-[#1E2532] text-[11px] font-mono leading-5 text-[#DCE3F0] overflow-x-auto max-h-80 overflow-y-auto">
                      <code>{analysis.diagnosticSummary}</code>
                    </pre>
                  )}
                </section>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
