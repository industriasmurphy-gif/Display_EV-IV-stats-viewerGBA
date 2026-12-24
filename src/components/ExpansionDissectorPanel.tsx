import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Microscope,
  RotateCcw,
  Upload,
} from 'lucide-react';
import { formatHex } from '../lib/gbaRomEngine';
import {
  dissectExpansionRom,
  ExpansionDissectionResult,
  ExpansionEditionId,
  ExpansionTargetId,
  parseExpansionHeader,
} from '../lib/expansionDissector';
import { UiLang } from '../lib/i18n';

interface DissectorSlotState {
  result: ExpansionDissectionResult | null;
  errorMsg: string | null;
  isScanning: boolean;
  showDump: boolean;
}

const createEmptySlot = (): DissectorSlotState => ({
  result: null,
  errorMsg: null,
  isScanning: false,
  showDump: false,
});

function downloadTextFile(text: string, filename: string) {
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

/** Minimal geometric FireRed flame mark */
export function FireRedMark({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path
        d="M12.6 2.8C13.4 6.1 10.6 7.8 9.9 10.3C9.4 12.1 10.5 13.7 12 14.1C13.6 14.5 15.1 13.2 15.3 11.4C15.5 10.2 15.1 9.2 14.6 8.3C17.4 9.6 19 12.2 18.8 15.1C18.5 18.6 15.6 21.2 12 21.2C8.1 21.2 5.2 18.3 5.2 14.6C5.2 10.2 8.4 6.5 12.6 2.8Z"
        fill="url(#fireRedGrad)"
        stroke="#FB923C"
        strokeWidth="1.35"
        strokeLinejoin="round"
      />
      <defs>
        <linearGradient id="fireRedGrad" x1="12" y1="3" x2="12" y2="21" gradientUnits="userSpaceOnUse">
          <stop stopColor="#FDBA74" />
          <stop offset="0.5" stopColor="#F97316" />
          <stop offset="1" stopColor="#B91C1C" />
        </linearGradient>
      </defs>
    </svg>
  );
}

/** Minimal geometric Emerald crystal mark */
export function EmeraldMark({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path
        d="M12 2.5L19 7.8L16.8 19.2L12 21.5L7.2 19.2L5 7.8L12 2.5Z"
        fill="url(#emeraldGrad)"
        stroke="#34D399"
        strokeWidth="1.35"
        strokeLinejoin="round"
      />
      <path
        d="M12 2.5L15 8.5L12 21.5L9 8.5L12 2.5Z"
        fill="#A7F3D0"
        fillOpacity="0.22"
      />
      <defs>
        <linearGradient id="emeraldGrad" x1="12" y1="2.5" x2="12" y2="21.5" gradientUnits="userSpaceOnUse">
          <stop stopColor="#34D399" />
          <stop offset="1" stopColor="#047857" />
        </linearGradient>
      </defs>
    </svg>
  );
}

interface ExpansionDissectorPanelProps {
  edition: ExpansionEditionId;
  uiLang: UiLang;
}

const EXPANSION_META: Record<
  ExpansionEditionId,
  {
    targets: [ExpansionTargetId, ExpansionTargetId];
    accentText: string;
    accentBtn: string;
    accentBorder: string;
    accentDragBg: string;
    es: {
      intro: string;
      statusNote: string;
      targets: Record<string, { label: string; gameTitle: string; revisions: string; desc: string }>;
    };
    en: {
      intro: string;
      statusNote: string;
      targets: Record<string, { label: string; gameTitle: string; revisions: string; desc: string }>;
    };
  }
> = {
  FIRERED: {
    targets: ['BPRS', 'BPRE'],
    accentText: 'text-[#FB923C]',
    accentBtn: 'bg-[#EA580C] hover:bg-[#C2410C]',
    accentBorder: 'border-[#F97316]/60',
    accentDragBg: 'border-[#FB923C] bg-[#F97316]/10',
    es: {
      intro:
        'Sección en Modo Disector .txt para Pokémon Rojo Fuego (motor pokefirered). Carga tu ROM base limpia sin modificación en español (BPRS) o inglés (BPRE) para generar el reporte .txt y calibrar el parcheador en la siguiente fase.',
      statusNote: 'Modo Disector .txt (calibración pendiente)',
      targets: {
        BPRS: {
          label: 'Español (BPRS)',
          gameTitle: 'Pokémon Edición Rojo Fuego',
          revisions: 'España · Rev 0 / Rev 1',
          desc: 'Analiza en solo lectura los 29 símbolos FRLG, tablas de datos y Repelentes de tu ROM base limpia sin modificación en español y descarga el .txt.',
        },
        BPRE: {
          label: 'Inglés (BPRE)',
          gameTitle: 'Pokémon FireRed Version',
          revisions: 'USA / Europe · Rev 0 / Rev 1',
          desc: 'Analiza en solo lectura los 29 símbolos FRLG, tablas de datos y Repelentes de tu ROM base limpia sin modificación en inglés y descarga el .txt.',
        },
      },
    },
    en: {
      intro:
        '.txt Dissector Mode for Pokémon FireRed (pokefirered engine). Upload your clean unmodified base ROM in Spanish (BPRS) or English (BPRE) to export the .txt report used to calibrate the patcher in the next phase.',
      statusNote: '.txt Dissector Mode (pending calibration)',
      targets: {
        BPRS: {
          label: 'Spanish (BPRS)',
          gameTitle: 'Pokémon Edición Rojo Fuego',
          revisions: 'Spain · Rev 0 / Rev 1',
          desc: 'Runs read-only checks for all 29 FRLG symbols, data tables, and Repels on your clean unmodified Spanish ROM and exports the .txt dump.',
        },
        BPRE: {
          label: 'English (BPRE)',
          gameTitle: 'Pokémon FireRed Version',
          revisions: 'USA / Europe · Rev 0 / Rev 1',
          desc: 'Runs read-only checks for all 29 FRLG symbols, data tables, and Repels on your clean unmodified English ROM and exports the .txt dump.',
        },
      },
    },
  },
  EMERALD: {
    targets: ['BPES', 'BPEE'],
    accentText: 'text-[#34D399]',
    accentBtn: 'bg-[#059669] hover:bg-[#047857]',
    accentBorder: 'border-[#10B981]/60',
    accentDragBg: 'border-[#34D399] bg-[#10B981]/10',
    es: {
      intro:
        'Sección en Modo Disector .txt para Pokémon Esmeralda (motor pokeemerald). Carga tu ROM base limpia sin modificación en español (BPES) o inglés (BPEE) para generar el volcado .txt (resumen, Repelentes y Reloj RTC) y construir el parcheador calibrado.',
      statusNote: 'Modo Disector .txt (calibración pendiente)',
      targets: {
        BPES: {
          label: 'Español (BPES)',
          gameTitle: 'Pokémon Edición Esmeralda',
          revisions: 'España · Rev 0',
          desc: 'Extrae cabecera, CRC32, tablas Gen 3, anclaje de pokemon_summary_screen, Repelentes y Reloj RTC de tu ROM base limpia sin modificación en español.',
        },
        BPEE: {
          label: 'Inglés (BPEE)',
          gameTitle: 'Pokémon Emerald Version',
          revisions: 'USA / Europe · Rev 0',
          desc: 'Extrae cabecera, CRC32, tablas Gen 3, anclaje de pokemon_summary_screen, Repelentes y Reloj RTC de tu ROM base limpia sin modificación en inglés.',
        },
      },
    },
    en: {
      intro:
        '.txt Dissector Mode for Pokémon Emerald (pokeemerald engine). Upload your clean unmodified base ROM in Spanish (BPES) or English (BPEE) to export the .txt report (summary screen, Repels, and RTC clock) for patcher calibration.',
      statusNote: '.txt Dissector Mode (pending calibration)',
      targets: {
        BPES: {
          label: 'Spanish (BPES)',
          gameTitle: 'Pokémon Edición Esmeralda',
          revisions: 'Spain · Rev 0',
          desc: 'Extracts header, CRC32, Gen 3 tables, pokemon_summary_screen anchor, Repels, and RTC clock info from your clean unmodified Spanish ROM.',
        },
        BPEE: {
          label: 'English (BPEE)',
          gameTitle: 'Pokémon Emerald Version',
          revisions: 'USA / Europe · Rev 0',
          desc: 'Extracts header, CRC32, Gen 3 tables, pokemon_summary_screen anchor, Repels, and RTC clock info from your clean unmodified English ROM.',
        },
      },
    },
  },
};

export const ExpansionDissectorPanel: React.FC<ExpansionDissectorPanelProps> = ({
  edition,
  uiLang,
}) => {
  const cfg = EXPANSION_META[edition];
  const copy = cfg[uiLang];
  const [openTarget, setOpenTarget] = useState<ExpansionTargetId | null>(cfg.targets[0]);
  const [draggingTarget, setDraggingTarget] = useState<ExpansionTargetId | null>(null);
  const [copiedTarget, setCopiedTarget] = useState<ExpansionTargetId | null>(null);
  const [slots, setSlots] = useState<Record<ExpansionTargetId, DissectorSlotState>>({
    BPRS: createEmptySlot(),
    BPRE: createEmptySlot(),
    BPES: createEmptySlot(),
    BPEE: createEmptySlot(),
  });

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadTargetRef = useRef<ExpansionTargetId>(cfg.targets[0]);

  const handleLoadRom = async (target: ExpansionTargetId, file: File) => {
    setOpenTarget(target);
    setSlots((prev) => ({
      ...prev,
      [target]: { ...prev[target], errorMsg: null, isScanning: true },
    }));

    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      if (bytes.length < 1024 * 1024 || bytes.length > 32 * 1024 * 1024) {
        setSlots((prev) => ({
          ...prev,
          [target]: {
            ...prev[target],
            isScanning: false,
            errorMsg:
              uiLang === 'es'
                ? 'El archivo no parece una ROM de GBA válida (debe pesar entre 1 MB y 32 MB).'
                : 'This file does not look like a valid GBA ROM (must be between 1 MB and 32 MB).',
          },
        }));
        return;
      }

      const hdr = parseExpansionHeader(bytes, file.name);
      if (hdr.gameCode !== target) {
        setSlots((prev) => ({
          ...prev,
          [target]: {
            ...prev[target],
            isScanning: false,
            errorMsg:
              uiLang === 'es'
                ? `La ROM cargada tiene código ${hdr.gameCode || 'desconocido'}, pero este bloque espera exactamente ${target}. Sube una ROM base limpia sin modificación ${target}.`
                : `The uploaded ROM has game code ${hdr.gameCode || 'unknown'}, but this slot expects ${target}. Please upload a clean unmodified base ${target} ROM.`,
          },
        }));
        return;
      }

      const result = dissectExpansionRom(bytes, file.name, target);
      setSlots((prev) => ({
        ...prev,
        [target]: {
          result,
          errorMsg: null,
          isScanning: false,
          showDump: false,
        },
      }));
    } catch {
      setSlots((prev) => ({
        ...prev,
        [target]: {
          ...prev[target],
          isScanning: false,
          errorMsg:
            uiLang === 'es'
              ? 'No se pudo leer el archivo binario. Verifica que sea una ROM .gba válida.'
              : 'Could not read the binary file. Make sure it is a valid .gba ROM.',
        },
      }));
    }
  };

  const handleCopy = async (target: ExpansionTargetId, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTarget(target);
      window.setTimeout(() => setCopiedTarget(null), 1800);
    } catch {
      // Fallback: user can download .txt directly
    }
  };

  return (
    <div className="space-y-5">
      <input
        ref={fileInputRef}
        type="file"
        accept=".gba,.bin"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleLoadRom(uploadTargetRef.current, f);
          e.target.value = '';
        }}
      />

      <div className="space-y-1.5">
        <p className="text-xs sm:text-sm text-[#9BA8BE] leading-relaxed">{copy.intro}</p>
        <p className="text-xs text-[#7E8CA3]">
          {uiLang === 'es'
            ? 'Solo lectura · No modifica tu ROM · Cuando descargues los .txt podrás enviarlos para activar el parcheador.'
            : 'Read-only · Never modifies your ROM · Download the .txt reports and share them to enable patching.'}
        </p>
      </div>

      <div className="space-y-4">
        {cfg.targets.map((targetId) => {
          const meta = copy.targets[targetId];
          const slot = slots[targetId];
          const isOpen = openTarget === targetId;
          const isDragging = draggingTarget === targetId;

          return (
            <section
              key={targetId}
              className={`rounded-2xl border transition-colors ${
                isOpen
                  ? `bg-[#10151D] ${cfg.accentBorder}`
                  : 'bg-[#0E131A] border-[#1F2836] hover:border-[#2E3B50]'
              }`}
            >
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => setOpenTarget((prev) => (prev === targetId ? null : targetId))}
                className="w-full px-5 sm:px-6 py-4 sm:py-5 flex items-center justify-between gap-4 text-left cursor-pointer"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base sm:text-lg font-bold text-white tracking-tight">
                      {meta.gameTitle}
                    </span>
                    <span className={`font-mono text-xs font-semibold ${cfg.accentText}`}>
                      {meta.label}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#8E9BB0]">
                    <span>{meta.revisions}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {slot.result
                        ? `${slot.result.header.crc32} · ${slot.result.readyCount}/${slot.result.totalChecks} ${
                            uiLang === 'es' ? 'verificados' : 'detected'
                          }`
                        : copy.statusNote}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0 text-xs font-semibold text-[#9BA8BE]">
                  <span className="hidden sm:inline">
                    {isOpen
                      ? uiLang === 'es'
                        ? 'Abierto'
                        : 'Open'
                      : uiLang === 'es'
                        ? 'Toca para abrir'
                        : 'Tap to open'}
                  </span>
                  {isOpen ? (
                    <ChevronUp className="w-4 h-4 text-white" />
                  ) : (
                    <ChevronDown className="w-4 h-4" />
                  )}
                </div>
              </button>

              {isOpen && (
                <div className="px-5 sm:px-6 pb-6 pt-1 border-t border-[#1C2432] space-y-5">
                  <p className="text-xs sm:text-sm text-[#9BA8BE] leading-relaxed pt-3">
                    {meta.desc}
                  </p>

                  {slot.errorMsg && (
                    <div className="p-3.5 rounded-xl bg-[#2A1217] border border-[#7F1D1D] flex items-start gap-2.5 text-xs text-[#FCA5A5]">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#F87171]" />
                      <span>{slot.errorMsg}</span>
                    </div>
                  )}

                  {!slot.result ? (
                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDraggingTarget(targetId);
                      }}
                      onDragLeave={() => setDraggingTarget(null)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setDraggingTarget(null);
                        const f = e.dataTransfer.files?.[0];
                        if (f) handleLoadRom(targetId, f);
                      }}
                      className={`rounded-xl border-2 border-dashed p-6 sm:p-8 text-center transition-colors ${
                        isDragging
                          ? cfg.accentDragBg
                          : 'border-[#293447] bg-[#0B0F15] hover:border-[#3A4963]'
                      }`}
                    >
                      <Upload className={`w-7 h-7 mx-auto mb-3 ${cfg.accentText}`} />
                      <p className="text-sm font-semibold text-white">
                        {slot.isScanning
                          ? uiLang === 'es'
                            ? `Analizando ROM ${targetId}...`
                            : `Analyzing ${targetId} ROM...`
                          : uiLang === 'es'
                            ? `Coloca aquí tu ROM base limpia sin modificación ${targetId} (.gba)`
                            : `Drop your clean unmodified base ${targetId} ROM here (.gba)`}
                      </p>
                      <p className="text-xs text-[#8E9BB0] mt-1.5 max-w-md mx-auto">
                        {uiLang === 'es'
                          ? `Solo acepta archivos ${targetId} de 16 MB sin modificación. Genera el volcado .txt en tu navegador sin subir nada a internet.`
                          : `Only accepts clean unmodified 16 MB ${targetId} ROMs. Generates the .txt dissection locally in your browser.`}
                      </p>
                      <button
                        type="button"
                        disabled={slot.isScanning}
                        onClick={() => {
                          uploadTargetRef.current = targetId;
                          fileInputRef.current?.click();
                        }}
                        className={`mt-4 inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white rounded-lg transition-colors cursor-pointer disabled:opacity-60 ${cfg.accentBtn}`}
                      >
                        <Microscope className="w-4 h-4" />
                        <span>
                          {uiLang === 'es'
                            ? `Seleccionar ROM ${targetId} para disección (.gba)`
                            : `Select ${targetId} ROM to dissect (.gba)`}
                        </span>
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {/* Header & CRC32 Summary */}
                      <div className="rounded-xl bg-[#0B0F15] border border-[#222C3D] p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-white truncate">
                              {slot.result.header.fileName}
                            </p>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-mono tabular-nums text-[#9BA8BE] mt-0.5">
                              <span>{slot.result.header.gameCode}</span>
                              <span>·</span>
                              <span>Rev {slot.result.header.version}</span>
                              <span>·</span>
                              <span>CRC32 {slot.result.header.crc32}</span>
                              <span>·</span>
                              <span>{Math.round(slot.result.header.fileSize / 1024)} KB</span>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              uploadTargetRef.current = targetId;
                              fileInputRef.current?.click();
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#CBD5E1] hover:text-white bg-[#151D2B] hover:bg-[#1E293B] border border-[#2A364B] rounded-lg transition-colors cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>{uiLang === 'es' ? 'Cambiar ROM' : 'Change ROM'}</span>
                          </button>
                        </div>

                        {/* Symbol Detection Rows */}
                        <div className="divide-y divide-[#1A2230] border-t border-[#1A2230] pt-2">
                          {slot.result.checks.map((item) => (
                            <div
                              key={item.label}
                              className="py-2 flex items-center justify-between gap-3 text-xs"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <CheckCircle2
                                  className={`w-3.5 h-3.5 shrink-0 ${
                                    item.ok ? 'text-[#34D399]' : 'text-[#F59E0B]'
                                  }`}
                                />
                                <span className="text-[#E2E8F0] truncate">{item.label}</span>
                              </div>
                              <span className="font-mono tabular-nums text-[11px] text-[#9BA8BE] shrink-0">
                                {item.ok && item.addr
                                  ? formatHex(item.addr)
                                  : item.ok
                                    ? 'OK'
                                    : uiLang === 'es'
                                      ? 'Pendiente en .txt'
                                      : 'Inspect in .txt'}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* Primary Action: Export .txt Dissection */}
                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() =>
                            slot.result &&
                            downloadTextFile(
                              slot.result.diagnosticSummary,
                              slot.result.suggestedFileName
                            )
                          }
                          className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white rounded-lg transition-colors cursor-pointer ${cfg.accentBtn}`}
                        >
                          <Download className="w-4 h-4" />
                          <span>
                            {uiLang === 'es'
                              ? `Descargar disección ${targetId} (.txt)`
                              : `Download ${targetId} dissection (.txt)`}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            slot.result &&
                            handleCopy(targetId, slot.result.diagnosticSummary)
                          }
                          className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold text-[#E2E8F0] hover:text-white bg-[#151D2B] hover:bg-[#1E293B] border border-[#2A364B] rounded-lg transition-colors cursor-pointer"
                        >
                          {copiedTarget === targetId ? (
                            <Check className="w-3.5 h-3.5 text-[#34D399]" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {copiedTarget === targetId
                              ? uiLang === 'es'
                                ? 'Copiado'
                                : 'Copied'
                              : uiLang === 'es'
                                ? 'Copiar .txt'
                                : 'Copy .txt'}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            setSlots((prev) => ({
                              ...prev,
                              [targetId]: { ...prev[targetId], showDump: !prev[targetId].showDump },
                            }))
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-semibold text-[#9BA8BE] hover:text-white transition-colors cursor-pointer"
                        >
                          <span>
                            {slot.showDump
                              ? uiLang === 'es'
                                ? 'Ocultar vista previa'
                                : 'Hide preview'
                              : uiLang === 'es'
                                ? 'Ver volcado'
                                : 'View dump'}
                          </span>
                        </button>
                      </div>

                      {slot.showDump && (
                        <pre className="p-3.5 rounded-xl bg-[#070A0F] border border-[#1C2432] text-[11px] font-mono text-[#A8B8CF] overflow-x-auto max-h-72 leading-relaxed">
                          {slot.result.diagnosticSummary}
                        </pre>
                      )}
                    </div>
                  )}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
};
