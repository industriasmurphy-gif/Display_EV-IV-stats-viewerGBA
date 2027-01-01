/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Eye,
  FileCode2,
  Languages,
  Microscope,
  RotateCcw,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import {
  analyzeGbaRom,
  buildIpsPatch,
  formatHex,
  GameEditionId,
  parseRomHeader,
  RomAnalysisResult,
  RubyTargetId,
} from './lib/gbaRomEngine';
import {
  PatchExecutionReport,
  patchRubyRomEnglish,
  patchRubyRomSpanish,
  patchSapphireRomEnglish,
  patchSapphireRomSpanish,
} from './lib/thumbPatcher';
import { disassembleThumb } from './lib/thumbDisassembler';
import { CompactGbaPreview } from './components/CompactGbaPreview';
import { LeafGreenMark, LeafGreenPage } from './components/LeafGreenPage';
import { LeafGreenPreview } from './components/LeafGreenPreview';
import { EmeraldPage } from './components/EmeraldPage';
import { EmeraldPreview } from './components/EmeraldPreview';
import { EmeraldMark, FireRedMark } from './components/ExpansionDissectorPanel';
import { BatterylessDownloadBox } from './components/BatterylessDownloadBox';
import { detectInitialUiLang, UI_COPY, UiLang } from './lib/i18n';

type WorldRegionId = 'HOENN' | 'KANTO';
type WorkspaceEditionId = 'RUBY' | 'SAPPHIRE' | 'EMERALD' | 'LEAFGREEN' | 'FIRERED';

function parseRouteFromHash(): { region: WorldRegionId; edition: WorkspaceEditionId } {
  if (typeof window === 'undefined') return { region: 'HOENN', edition: 'RUBY' };
  const h = window.location.hash.toLowerCase();
  if (h.includes('rojo-fuego') || h.includes('firered')) {
    return { region: 'KANTO', edition: 'FIRERED' };
  }
  if (h.includes('verde-hoja') || h.includes('leafgreen') || h.includes('kanto')) {
    return { region: 'KANTO', edition: 'LEAFGREEN' };
  }
  if (h.includes('esmeralda') || h.includes('emerald')) {
    return { region: 'HOENN', edition: 'EMERALD' };
  }
  if (h.includes('zafiro') || h.includes('sapphire')) {
    return { region: 'HOENN', edition: 'SAPPHIRE' };
  }
  return { region: 'HOENN', edition: 'RUBY' };
}

function hashForEdition(edition: WorkspaceEditionId): string {
  switch (edition) {
    case 'SAPPHIRE':
      return '#/hoenn/zafiro';
    case 'EMERALD':
      return '#/hoenn/esmeralda';
    case 'LEAFGREEN':
      return '#/kanto/verde-hoja';
    case 'FIRERED':
      return '#/kanto/rojo-fuego';
    default:
      return '#/hoenn/rubi';
  }
}

interface RegionSlotState {
  analysis: RomAnalysisResult | null;
  patchReport: PatchExecutionReport | null;
  errorMsg: string | null;
  isScanning: boolean;
  isPatching: boolean;
  showDissection: boolean;
  showPatchAsm: boolean;
  enableEvIvScreen: boolean;
  enableEggCensor: boolean;
  enableReusableRepel: boolean;
  enableAutoRtcClock: boolean;
  enableTrainerCardSid: boolean;
}

const createInitialSlot = (): RegionSlotState => ({
  analysis: null,
  patchReport: null,
  errorMsg: null,
  isScanning: false,
  isPatching: false,
  showDissection: false,
  showPatchAsm: false,
  enableEvIvScreen: true,
  enableEggCensor: true,
  enableReusableRepel: true,
  enableAutoRtcClock: true,
  enableTrainerCardSid: true,
});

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

/** Bespoke minimal geometric Ruby / Sapphire crystal mark */
function EditionGemMark({
  edition,
  className = 'w-5 h-5',
}: {
  edition: GameEditionId;
  className?: string;
}) {
  const isSapphire = edition === 'SAPPHIRE';
  const gradId = isSapphire ? 'sapphireGemGrad' : 'rubyGemGrad';
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path
        d="M7 3.5H17L21 9.5L12 20.5L3 9.5L7 3.5Z"
        fill={`url(#${gradId})`}
        stroke={isSapphire ? '#60A5FA' : '#FF6B84'}
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <path
        d="M3 9.5H21"
        stroke={isSapphire ? '#93C5FD' : '#FF8FA3'}
        strokeOpacity="0.55"
        strokeWidth="1.2"
      />
      <path
        d="M7 3.5L9 9.5L12 20.5L15 9.5L17 3.5"
        stroke={isSapphire ? '#93C5FD' : '#FF8FA3'}
        strokeOpacity="0.45"
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
      <defs>
        <linearGradient id={gradId} x1="12" y1="3.5" x2="12" y2="20.5" gradientUnits="userSpaceOnUse">
          <stop stopColor={isSapphire ? '#3B82F6' : '#F43F5E'} />
          <stop offset="1" stopColor={isSapphire ? '#1E3A8A' : '#881337'} />
        </linearGradient>
      </defs>
    </svg>
  );
}

export default function App() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadTargetRef = useRef<RubyTargetId>('AXVS');

  const initialRoute = parseRouteFromHash();
  const [uiLang, setUiLang] = useState<UiLang>(() => detectInitialUiLang());
  const [activeRegion, setActiveRegion] = useState<WorldRegionId>(initialRoute.region);
  const [workspaceEdition, setWorkspaceEdition] = useState<WorkspaceEditionId>(
    initialRoute.edition
  );
  const [showGuide, setShowGuide] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [previewGame, setPreviewGame] = useState<'HOENN' | 'EMERALD' | 'LEAFGREEN'>('HOENN');
  const [previewLang, setPreviewLang] = useState<UiLang>(() => detectInitialUiLang());
  const [openAccordion, setOpenAccordion] = useState<RubyTargetId | null>(null);
  const [draggingRegion, setDraggingRegion] = useState<RubyTargetId | null>(null);
  const [copiedRegion, setCopiedRegion] = useState<RubyTargetId | null>(null);
  const [slots, setSlots] = useState<Record<RubyTargetId, RegionSlotState>>({
    AXVS: createInitialSlot(),
    AXVE: createInitialSlot(),
    AXPS: createInitialSlot(),
    AXPE: createInitialSlot(),
  });

  const t = UI_COPY[uiLang];
  const activeEdition: GameEditionId =
    workspaceEdition === 'SAPPHIRE' ? 'SAPPHIRE' : 'RUBY';
  const editionMeta = t.editions[activeEdition];
  const isSapphireMode = workspaceEdition === 'SAPPHIRE';

  // Edition-matched accent tokens for Ruby/Sapphire accordions
  const accentBtnBg = isSapphireMode
    ? 'bg-[#2563EB] hover:bg-[#1D4ED8]'
    : 'bg-[#D92D4B] hover:bg-[#BE2440]';
  const accentIconColor = isSapphireMode ? 'text-[#60A5FA]' : 'text-[#F43F5E]';
  const accentOpenBorder = isSapphireMode
    ? 'border-[#3B82F6]/60'
    : 'border-[#D92D4B]/55';
  const accentChevronOpen = isSapphireMode
    ? 'bg-[#2563EB]/20 border-[#3B82F6]/45 text-white'
    : 'bg-[#D92D4B]/15 border-[#D92D4B]/40 text-white';

  // Hero & toolbar visual theme across all 5 editions in Hoenn & Kanto
  const heroVisual = (() => {
    switch (workspaceEdition) {
      case 'SAPPHIRE':
        return {
          radial: 'bg-[radial-gradient(ellipse_at_top,rgba(37,99,235,0.22),transparent_68%)]',
          kickerColor: 'text-[#60A5FA]',
          iconColor: 'text-[#60A5FA]',
          subtitle: t.editions.SAPPHIRE.bannerSubtitle,
          brand: t.editions.SAPPHIRE.toolbarBrand,
          mark: <EditionGemMark edition="SAPPHIRE" className="w-4 h-4 shrink-0" />,
        };
      case 'EMERALD':
        return {
          radial: 'bg-[radial-gradient(ellipse_at_top,rgba(16,185,129,0.22),transparent_68%)]',
          kickerColor: 'text-[#34D399]',
          iconColor: 'text-[#34D399]',
          subtitle: uiLang === 'es' ? 'Región Hoenn · Pokémon Esmeralda' : 'Hoenn Region · Pokémon Emerald',
          brand: uiLang === 'es' ? 'Esmeralda EV-IV' : 'Emerald EV-IV',
          mark: <EmeraldMark className="w-4 h-4 shrink-0" />,
        };
      case 'LEAFGREEN':
        return {
          radial: 'bg-[radial-gradient(ellipse_at_top,rgba(16,185,129,0.22),transparent_68%)]',
          kickerColor: 'text-[#34D399]',
          iconColor: 'text-[#34D399]',
          subtitle: uiLang === 'es' ? 'Región Kanto · Pokémon Verde Hoja' : 'Kanto Region · Pokémon LeafGreen',
          brand: uiLang === 'es' ? 'Verde Hoja EV-IV' : 'LeafGreen EV-IV',
          mark: <LeafGreenMark className="w-4 h-4 shrink-0" />,
        };
      case 'FIRERED':
        return {
          radial: 'bg-[radial-gradient(ellipse_at_top,rgba(249,115,22,0.22),transparent_68%)]',
          kickerColor: 'text-[#FB923C]',
          iconColor: 'text-[#FB923C]',
          subtitle: uiLang === 'es' ? 'Región Kanto · Pokémon Rojo Fuego' : 'Kanto Region · Pokémon FireRed',
          brand: uiLang === 'es' ? 'Rojo Fuego EV-IV' : 'FireRed EV-IV',
          mark: <FireRedMark className="w-4 h-4 shrink-0" />,
        };
      default:
        return {
          radial: 'bg-[radial-gradient(ellipse_at_top,rgba(217,45,75,0.18),transparent_68%)]',
          kickerColor: 'text-[#FB7185]',
          iconColor: 'text-[#F43F5E]',
          subtitle: t.editions.RUBY.bannerSubtitle,
          brand: t.editions.RUBY.toolbarBrand,
          mark: <EditionGemMark edition="RUBY" className="w-4 h-4 shrink-0" />,
        };
    }
  })();

  useEffect(() => {
    document.documentElement.lang = uiLang;
    try {
      window.localStorage.setItem('rubyev_ui_lang', uiLang);
    } catch {
      // Ignore storage errors
    }
  }, [uiLang]);

  useEffect(() => {
    if (!showGuide && !showPreview) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowGuide(false);
        setShowPreview(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showGuide, showPreview]);

  const openPreviewModal = (defaultGame?: 'HOENN' | 'EMERALD' | 'LEAFGREEN') => {
    setPreviewGame(
      defaultGame ??
        (workspaceEdition === 'EMERALD'
          ? 'EMERALD'
          : activeRegion === 'KANTO'
            ? 'LEAFGREEN'
            : 'HOENN')
    );
    setPreviewLang(uiLang);
    setShowPreview(true);
  };

  useEffect(() => {
    const onHashChange = () => {
      const parsed = parseRouteFromHash();
      setActiveRegion(parsed.region);
      setWorkspaceEdition(parsed.edition);
      setOpenAccordion(null);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const selectRegion = (region: WorldRegionId) => {
    const nextEdition: WorkspaceEditionId = region === 'KANTO' ? 'LEAFGREEN' : 'RUBY';
    setActiveRegion(region);
    setWorkspaceEdition(nextEdition);
    setOpenAccordion(null);
    if (typeof window !== 'undefined') {
      window.location.hash = hashForEdition(nextEdition);
    }
  };

  const selectWorkspaceEdition = (edition: WorkspaceEditionId) => {
    const region: WorldRegionId =
      edition === 'LEAFGREEN' || edition === 'FIRERED' ? 'KANTO' : 'HOENN';
    setActiveRegion(region);
    setWorkspaceEdition(edition);
    setOpenAccordion(null);
    if (typeof window !== 'undefined') {
      window.location.hash = hashForEdition(edition);
    }
  };

  const updateSlot = (region: RubyTargetId, patch: Partial<RegionSlotState>) => {
    setSlots((prev) => ({
      ...prev,
      [region]: { ...prev[region], ...patch },
    }));
  };

  const triggerFilePicker = (region: RubyTargetId) => {
    uploadTargetRef.current = region;
    fileInputRef.current?.click();
  };

  const handleLoadRom = async (region: RubyTargetId, file: File) => {
    updateSlot(region, { errorMsg: null, patchReport: null });

    if (file.size < 0x100000 || file.size > 32 * 1024 * 1024 + 4096) {
      updateSlot(region, { errorMsg: t.errors.invalidSize });
      return;
    }

    updateSlot(region, { isScanning: true });
    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      const header = parseRomHeader(bytes, file.name);

      if (header.detectedTarget !== region) {
        const expectedMeta = t.regions[region];
        const expectedGame = t.editions[expectedMeta.edition].name;

        if (header.detectedTarget !== 'OTHER') {
          const uploadedMeta = t.regions[header.detectedTarget];
          const uploadedGame = t.editions[uploadedMeta.edition].name;
          updateSlot(region, {
            errorMsg: t.errors.regionMismatch(
              uploadedGame,
              uploadedMeta.label,
              expectedGame,
              expectedMeta.label
            ),
          });
        } else {
          updateSlot(region, {
            errorMsg: t.errors.wrongGame(header.gameCode, expectedGame, expectedMeta.label),
          });
        }
        return;
      }

      const result = analyzeGbaRom(bytes, file.name, region);
      updateSlot(region, {
        analysis: result,
        showDissection: !result.nativeSymbols.ready,
        errorMsg: null,
      });
    } catch {
      updateSlot(region, { errorMsg: t.errors.readFailed });
    } finally {
      updateSlot(region, { isScanning: false });
    }
  };

  const handlePatchRom = (region: RubyTargetId) => {
    const slot = slots[region];
    if (!slot.analysis) return;

    updateSlot(region, { errorMsg: null, isPatching: true });
    try {
      const opts = {
        enableEvIvScreen: slot.enableEvIvScreen,
        enableEggCensor: slot.enableEggCensor,
        enableReusableRepel: slot.enableReusableRepel,
        enableAutoRtcClock: slot.enableAutoRtcClock,
        enableTrainerCardSid: slot.enableTrainerCardSid,
      };
      let report: PatchExecutionReport;
      switch (region) {
        case 'AXVS':
          report = patchRubyRomSpanish(slot.analysis, opts);
          break;
        case 'AXVE':
          report = patchRubyRomEnglish(slot.analysis, opts);
          break;
        case 'AXPS':
          report = patchSapphireRomSpanish(slot.analysis, opts);
          break;
        case 'AXPE':
          report = patchSapphireRomEnglish(slot.analysis, opts);
          break;
      }
      updateSlot(region, { patchReport: report });
    } catch (err) {
      updateSlot(region, {
        errorMsg: err instanceof Error ? err.message : t.errors.patchFailed,
      });
    } finally {
      updateSlot(region, { isPatching: false });
    }
  };

  const handleCopyDissection = async (region: RubyTargetId) => {
    const summary = slots[region].analysis?.diagnosticSummary;
    if (!summary) return;
    try {
      await navigator.clipboard.writeText(summary);
      setCopiedRegion(region);
      setTimeout(() => setCopiedRegion((cur) => (cur === region ? null : cur)), 2000);
    } catch {
      updateSlot(region, { errorMsg: t.errors.copyFailed });
    }
  };

  const handleDownloadDissection = (region: RubyTargetId) => {
    const analysis = slots[region].analysis;
    if (!analysis?.diagnosticSummary) return;
    const base = analysis.header.fileName.replace(/\.gba$/i, '');
    downloadText(analysis.diagnosticSummary, `${base}_dissection_${analysis.target}.txt`);
  };

  const handleDownloadPatchedRom = (region: RubyTargetId) => {
    const report = slots[region].patchReport;
    if (!report) return;
    downloadBinary(report.patchedRom, report.outputFileName);
  };

  const handleDownloadIps = (region: RubyTargetId) => {
    const report = slots[region].patchReport;
    if (!report) return;
    const ips = buildIpsPatch([
      ...report.hooks.map((h) => ({
        fileOffset: h.fileOffset,
        data: h.bytes,
      })),
      ...(report.injectedPayloadBytes.length > 0
        ? [
            {
              fileOffset: report.injectedPayloadAddr - 0x08000000,
              data: report.injectedPayloadBytes,
            },
          ]
        : []),
    ]);
    const base = report.outputFileName.replace(/\.gba$/i, '');
    downloadBinary(ips, `${base}.ips`);
  };

  const previewCopy = t.previewDesc();

  const guideModalNode = showGuide ? (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="guide-modal-title"
      onClick={() => setShowGuide(false)}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl max-h-[88vh] flex flex-col bg-[#11161F] border border-[#283347] rounded-xl overflow-hidden shadow-2xl"
      >
        <div className="px-6 py-4 border-b border-[#1E2635] flex items-start justify-between gap-4">
          <div className="space-y-1">
            <h2
              id="guide-modal-title"
              className="text-lg font-bold text-white tracking-tight"
            >
              {t.guideModal.title}
            </h2>
            <p className="text-xs text-[#8E9BB0] leading-relaxed">
              {t.guideModal.subtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowGuide(false)}
            aria-label={t.guideModal.closeBtn}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-[#9BA8BE] hover:text-white hover:bg-[#1B2433] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 py-5 overflow-y-auto space-y-6">
          <div className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9BA8BE]">
              {t.guideModal.stepsHeading}
            </h3>
            <ol className="divide-y divide-[#1E2635]">
              {t.guideModal.steps.map((step) => (
                <li key={step.num} className="py-3 first:pt-0 last:pb-0 flex gap-3.5">
                  <span
                    className={`font-mono text-xs font-bold pt-0.5 shrink-0 ${heroVisual.iconColor}`}
                  >
                    {step.num}
                  </span>
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-white">{step.title}</p>
                    <p className="text-xs text-[#9BA8BE] leading-relaxed">{step.body}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>

          <div className="pt-3 border-t border-[#1E2635] space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9BA8BE]">
              {t.guideModal.controlsHeading}
            </h3>
            <div className="divide-y divide-[#1E2635]">
              {t.guideModal.controls.map((ctrl) => (
                <div
                  key={ctrl.keyLabel}
                  className="py-2.5 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-4"
                >
                  <span className="font-mono text-xs font-semibold text-white sm:w-44 shrink-0">
                    {ctrl.keyLabel}
                  </span>
                  <span className="text-xs text-[#9BA8BE] leading-relaxed">{ctrl.desc}</span>
                </div>
              ))}
            </div>
          </div>

          <p className="text-xs text-[#8E9BB0] pt-3 border-t border-[#1E2635] leading-relaxed">
            {t.guideModal.privacyNote}
          </p>
        </div>

        <div className="px-6 py-4 border-t border-[#1E2635] flex justify-end">
          <button
            type="button"
            onClick={() => setShowGuide(false)}
            className={`px-5 py-2.5 text-xs font-semibold text-white rounded-lg transition-colors cursor-pointer ${
              workspaceEdition === 'LEAFGREEN' || workspaceEdition === 'EMERALD'
                ? 'bg-[#059669] hover:bg-[#047857]'
                : workspaceEdition === 'FIRERED'
                ? 'bg-[#EA580C] hover:bg-[#C2410C]'
                : accentBtnBg
            }`}
          >
            {t.guideModal.closeBtn}
          </button>
        </div>
      </div>
    </div>
  ) : null;

  const previewTargetHoenn: RubyTargetId = isSapphireMode
    ? previewLang === 'es'
      ? 'AXPS'
      : 'AXPE'
    : previewLang === 'es'
      ? 'AXVS'
      : 'AXVE';

  const previewModalNode = showPreview ? (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="preview-modal-title"
      onClick={() => setShowPreview(false)}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[90vh] flex flex-col bg-[#11161F] border border-[#283347] rounded-xl overflow-hidden shadow-2xl"
      >
        <div className="px-5 sm:px-6 py-4 border-b border-[#1E2635] flex items-start justify-between gap-4">
          <div className="space-y-1">
            <h2
              id="preview-modal-title"
              className="text-lg font-bold text-white tracking-tight"
            >
              {t.previewModal.title}
            </h2>
            <p className="text-xs text-[#8E9BB0] leading-relaxed">
              {t.previewModal.subtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowPreview(false)}
            aria-label={t.previewModal.closeBtn}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-[#9BA8BE] hover:text-white hover:bg-[#1B2433] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 sm:px-6 py-4 overflow-y-auto space-y-4">
          {/* Controls Row: Edition Switcher + ROM Language Toggle */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div
              role="tablist"
              aria-label={t.previewModal.gameLabel}
              className="grid grid-cols-3 gap-1.5 p-1 bg-[#0B0F17] border border-[#1E2635] rounded-lg"
            >
              <button
                type="button"
                role="tab"
                aria-selected={previewGame === 'HOENN'}
                onClick={() => setPreviewGame('HOENN')}
                className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  previewGame === 'HOENN'
                    ? isSapphireMode
                      ? 'bg-[#172642] text-white border border-[#3B82F6]/55'
                      : 'bg-[#29131C] text-white border border-[#F43F5E]/55'
                    : 'text-[#8E9BB0] hover:text-white border border-transparent'
                }`}
              >
                <EditionGemMark edition={activeEdition} className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{t.previewModal.gameHoenn}</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={previewGame === 'EMERALD'}
                onClick={() => setPreviewGame('EMERALD')}
                className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  previewGame === 'EMERALD'
                    ? 'bg-[#0E261E] text-white border border-[#10B981]/55'
                    : 'text-[#8E9BB0] hover:text-white border border-transparent'
                }`}
              >
                <EmeraldMark className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{uiLang === 'es' ? 'Esmeralda' : 'Emerald'}</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={previewGame === 'LEAFGREEN'}
                onClick={() => setPreviewGame('LEAFGREEN')}
                className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  previewGame === 'LEAFGREEN'
                    ? 'bg-[#0F2922] text-white border border-[#34D399]/55'
                    : 'text-[#8E9BB0] hover:text-white border border-transparent'
                }`}
              >
                <LeafGreenMark className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{uiLang === 'es' ? 'Kanto' : 'Kanto'}</span>
              </button>
            </div>

            <div className="flex items-center justify-between sm:justify-end gap-2">
              <span className="text-[11px] font-medium text-[#8E9BB0]">
                {t.previewModal.romLangLabel}:
              </span>
              <div className="inline-flex p-1 bg-[#0B0F17] border border-[#1E2635] rounded-lg gap-1">
                <button
                  type="button"
                  onClick={() => setPreviewLang('es')}
                  className={`px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    previewLang === 'es'
                      ? 'bg-[#1E293B] text-white'
                      : 'text-[#8E9BB0] hover:text-white'
                  }`}
                >
                  {t.previewModal.langEs}
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewLang('en')}
                  className={`px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    previewLang === 'en'
                      ? 'bg-[#1E293B] text-white'
                      : 'text-[#8E9BB0] hover:text-white'
                  }`}
                >
                  {t.previewModal.langEn}
                </button>
              </div>
            </div>
          </div>

          {/* Interactive Emulator Preview */}
          <div className="rounded-xl bg-[#090C11] border border-[#1E2635] p-3.5 sm:p-4 flex flex-col items-center">
            <div className="w-full max-w-[440px]">
              {previewGame === 'HOENN' ? (
                <CompactGbaPreview
                  key={`preview-hoenn-${previewTargetHoenn}`}
                  target={previewTargetHoenn}
                  uiLang={uiLang}
                />
              ) : previewGame === 'EMERALD' ? (
                <EmeraldPreview
                  key={`preview-emerald-${previewLang}`}
                  target={previewLang === 'es' ? 'BPES' : 'BPEE'}
                  uiLang={uiLang}
                />
              ) : (
                <LeafGreenPreview
                  key={`preview-kanto-${workspaceEdition === 'FIRERED' ? 'fr' : 'lg'}-${previewLang}`}
                  target={
                    workspaceEdition === 'FIRERED'
                      ? previewLang === 'es'
                        ? 'BPRS'
                        : 'BPRE'
                      : previewLang === 'es'
                      ? 'BPGS'
                      : 'BPGE'
                  }
                  uiLang={uiLang}
                />
              )}
            </div>
          </div>

          <p className="text-xs text-[#9BA8BE] leading-relaxed">
            {previewGame === 'HOENN'
              ? t.previewModal.hoennCaption
              : previewGame === 'EMERALD'
                ? uiLang === 'es'
                  ? 'Pokémon Esmeralda (BPES / BPEE): ventana nativa BG0 con Paleta 14 verde esmeralda, Naturalezas a color (rojo +10%, azul -10%), Poder Oculto, censura de Huevo, Repelentes reutilizables y Reloj Auto-RTC.'
                  : 'Pokémon Emerald (BPES / BPEE): native BG0 overlay with custom Emerald Palette 14, colored Natures (red +10%, blue -10%), Hidden Power, Egg censor, Reusable Repels, and Auto-RTC Wall Clock.'
                : t.previewModal.leafGreenCaption}
          </p>
        </div>

        <div className="px-5 sm:px-6 py-3.5 border-t border-[#1E2635] flex justify-end">
          <button
            type="button"
            onClick={() => setShowPreview(false)}
            className={`px-5 py-2.5 text-xs font-semibold text-white rounded-lg transition-colors cursor-pointer ${
              previewGame === 'LEAFGREEN' || previewGame === 'EMERALD'
                ? 'bg-[#059669] hover:bg-[#047857]'
                : accentBtnBg
            }`}
          >
            {t.previewModal.closeBtn}
          </button>
        </div>
      </div>
    </div>
  ) : null;

  const isRubyOrSapphire = workspaceEdition === 'RUBY' || workspaceEdition === 'SAPPHIRE';

  return (
    <div className="min-h-screen flex flex-col bg-[#090C11] text-[#E6ECF5]">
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

      {/* TOP HERO BANNER — Adapts cleanly across Hoenn & Kanto editions */}
      <div className={`relative overflow-hidden transition-colors duration-300 ${heroVisual.radial}`}>
        <div className="max-w-[960px] mx-auto px-4 sm:px-6 pt-8 pb-6 sm:pt-10 sm:pb-8 text-center space-y-2">
          <div
            className={`inline-flex items-center justify-center gap-2 text-xs font-mono font-semibold tracking-[0.12em] ${heroVisual.kickerColor}`}
          >
            {heroVisual.mark}
            <span>{heroVisual.subtitle}</span>
          </div>
          <h1 className="text-3xl sm:text-4xl md:text-[42px] font-bold tracking-tight text-white leading-tight text-balance">
            {t.bannerTitle}
          </h1>
        </div>
      </div>

      {/* TOOLBAR STRIP — Brand + Preview + Guide + Language Select */}
      <header className="sticky top-0 z-30 border-y border-[#1E2635] bg-[#0B0E14]/95 backdrop-blur-md">
        <div className="max-w-[960px] mx-auto px-4 sm:px-6 h-14 sm:h-15 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="hidden sm:inline-flex">{heroVisual.mark}</span>
            <span
              className="text-sm sm:text-base font-bold tracking-tight text-white truncate whitespace-nowrap"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {heroVisual.brand}
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => openPreviewModal()}
              title={t.previewButton}
              aria-label={t.previewButton}
              className="inline-flex items-center gap-1 sm:gap-1.5 h-9 sm:h-10 px-2 sm:px-3.5 text-xs font-semibold text-[#E6ECF5] hover:text-white bg-[#131924] hover:bg-[#1B2433] border border-[#2A3548] hover:border-[#3E4E68] rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Eye className={`w-3.5 h-3.5 shrink-0 ${heroVisual.iconColor}`} />
              <span className="sm:hidden">{t.previewButtonShort}</span>
              <span className="hidden sm:inline">{t.previewButton}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowGuide(true)}
              className="inline-flex items-center gap-1 sm:gap-1.5 h-9 sm:h-10 px-2 sm:px-3.5 text-xs font-semibold text-[#E6ECF5] hover:text-white bg-[#131924] hover:bg-[#1B2433] border border-[#2A3548] hover:border-[#3E4E68] rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <BookOpen className={`w-3.5 h-3.5 shrink-0 ${heroVisual.iconColor}`} />
              <span>{t.guideButton}</span>
            </button>

            <div className="relative flex items-center">
              <Languages
                aria-hidden="true"
                className="w-3.5 h-3.5 text-[#8E9BB0] absolute left-2 sm:left-2.5 pointer-events-none"
              />
              <select
                aria-label={t.langSelectLabel}
                value={uiLang}
                onChange={(e) => {
                  setUiLang(e.target.value as UiLang);
                  setSlots((prev) => ({
                    AXVS: { ...prev.AXVS, errorMsg: null },
                    AXVE: { ...prev.AXVE, errorMsg: null },
                    AXPS: { ...prev.AXPS, errorMsg: null },
                    AXPE: { ...prev.AXPE, errorMsg: null },
                  }));
                }}
                className="h-9 sm:h-10 pl-7 sm:pl-8 pr-6 sm:pr-7 text-xs font-semibold text-[#E6ECF5] bg-[#131924] hover:bg-[#1B2433] border border-[#2A3548] hover:border-[#3E4E68] rounded-lg transition-colors cursor-pointer appearance-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[#F43F5E]"
              >
                <option value="es">Español</option>
                <option value="en">English</option>
              </select>
              <ChevronDown
                aria-hidden="true"
                className="w-3.5 h-3.5 text-[#8E9BB0] absolute right-1.5 sm:right-2 pointer-events-none"
              />
            </div>
          </div>
        </div>
      </header>

      {/* MAIN WORKSPACE: REGION SWITCHER (HOENN vs KANTO) + EDITION TABS + ISOLATED WORKSPACE */}
      <main className="flex-1 max-w-[960px] w-full mx-auto px-4 sm:px-6 py-7 sm:py-9 space-y-5">
        {/* Level 1: Region Selector (Hoenn vs Kanto) */}
        <div
          role="tablist"
          aria-label={uiLang === 'es' ? 'Región Pokémon GBA' : 'Pokémon GBA Region'}
          className="grid grid-cols-2 gap-2 p-1.5 bg-[#0D1118] border border-[#1E2635] rounded-xl"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeRegion === 'HOENN'}
            onClick={() => selectRegion('HOENN')}
            className={`min-h-[46px] px-4 py-2.5 rounded-lg flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2.5 transition-all cursor-pointer ${
              activeRegion === 'HOENN'
                ? 'bg-[#182030] text-white border border-[#3B4B66]'
                : 'text-[#8E9BB0] hover:text-white border border-transparent hover:bg-[#131924]'
            }`}
          >
            <span className="text-sm font-bold whitespace-nowrap">
              {uiLang === 'es' ? 'Región Hoenn' : 'Hoenn Region'}
            </span>
            <span className="text-[11px] text-[#9BA8BE] whitespace-nowrap">
              {uiLang === 'es' ? 'Rubí · Zafiro · Esmeralda' : 'Ruby · Sapphire · Emerald'}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeRegion === 'KANTO'}
            onClick={() => selectRegion('KANTO')}
            className={`min-h-[46px] px-4 py-2.5 rounded-lg flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2.5 transition-all cursor-pointer ${
              activeRegion === 'KANTO'
                ? 'bg-[#152421] text-white border border-[#2D5B4C]'
                : 'text-[#8E9BB0] hover:text-white border border-transparent hover:bg-[#131924]'
            }`}
          >
            <span className="text-sm font-bold whitespace-nowrap">
              {uiLang === 'es' ? 'Región Kanto' : 'Kanto Region'}
            </span>
            <span className="text-[11px] text-[#9BA8BE] whitespace-nowrap">
              {uiLang === 'es' ? 'Verde Hoja · Rojo Fuego' : 'LeafGreen · FireRed'}
            </span>
          </button>
        </div>

        {/* Level 2: Edition Selector inside the active Region */}
        {activeRegion === 'HOENN' ? (
          <div
            role="tablist"
            aria-label={t.gameSelectLabel}
            className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-1.5 bg-[#10151D] border border-[#202938] rounded-xl"
          >
            {(
              [
                {
                  id: 'RUBY' as WorkspaceEditionId,
                  name: t.editions.RUBY.name,
                  codes: 'AXVS / AXVE',
                  activeCls: 'bg-[#29131C] text-white border border-[#F43F5E]/55',
                  mark: <EditionGemMark edition="RUBY" className="w-4 h-4 shrink-0" />,
                },
                {
                  id: 'SAPPHIRE' as WorkspaceEditionId,
                  name: t.editions.SAPPHIRE.name,
                  codes: 'AXPS / AXPE',
                  activeCls: 'bg-[#172642] text-white border border-[#3B82F6]/55',
                  mark: <EditionGemMark edition="SAPPHIRE" className="w-4 h-4 shrink-0" />,
                },
                {
                  id: 'EMERALD' as WorkspaceEditionId,
                  name: uiLang === 'es' ? 'Pokémon Esmeralda' : 'Pokémon Emerald',
                  codes: 'BPES / BPEE',
                  activeCls: 'bg-[#0E261E] text-white border border-[#10B981]/55',
                  mark: <EmeraldMark className="w-4 h-4 shrink-0" />,
                },
              ]
            ).map((ed) => {
              const selected = workspaceEdition === ed.id;
              return (
                <button
                  key={ed.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => selectWorkspaceEdition(ed.id)}
                  className={`min-h-[44px] px-3.5 py-2.5 rounded-lg flex items-center justify-center gap-2 text-xs sm:text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${
                    selected
                      ? `${ed.activeCls} shadow-sm`
                      : 'text-[#8E9BB0] hover:text-white border border-transparent hover:bg-[#151C28]'
                  }`}
                >
                  {ed.mark}
                  <span className="truncate">{ed.name}</span>
                  <span className="font-mono text-[11px] font-medium text-[#9BA8BE] hidden md:inline">
                    {ed.codes}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <div
            role="tablist"
            aria-label={t.gameSelectLabel}
            className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-1.5 bg-[#10151D] border border-[#202938] rounded-xl"
          >
            {(
              [
                {
                  id: 'LEAFGREEN' as WorkspaceEditionId,
                  name: uiLang === 'es' ? 'Pokémon Verde Hoja' : 'Pokémon LeafGreen',
                  codes: 'BPGS / BPGE',
                  activeCls: 'bg-[#0E261E] text-white border border-[#34D399]/55',
                  mark: <LeafGreenMark className="w-4 h-4 shrink-0" />,
                },
                {
                  id: 'FIRERED' as WorkspaceEditionId,
                  name: uiLang === 'es' ? 'Pokémon Rojo Fuego' : 'Pokémon FireRed',
                  codes: 'BPRS / BPRE',
                  activeCls: 'bg-[#2B170D] text-white border border-[#F97316]/55',
                  mark: <FireRedMark className="w-4 h-4 shrink-0" />,
                },
              ]
            ).map((ed) => {
              const selected = workspaceEdition === ed.id;
              return (
                <button
                  key={ed.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => selectWorkspaceEdition(ed.id)}
                  className={`min-h-[44px] px-3.5 py-2.5 rounded-lg flex items-center justify-center gap-2 text-xs sm:text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${
                    selected
                      ? `${ed.activeCls} shadow-sm`
                      : 'text-[#8E9BB0] hover:text-white border border-transparent hover:bg-[#151C28]'
                  }`}
                >
                  {ed.mark}
                  <span className="truncate">{ed.name}</span>
                  <span className="font-mono text-[11px] font-medium text-[#9BA8BE]">
                    {ed.codes}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Active Edition Content */}
        {(workspaceEdition === 'LEAFGREEN' || workspaceEdition === 'FIRERED') && (
          <LeafGreenPage
            embedded
            edition={workspaceEdition === 'FIRERED' ? 'FIRERED' : 'LEAFGREEN'}
            uiLang={uiLang}
            onChangeUiLang={setUiLang}
            onBackToHoenn={() => selectRegion('HOENN')}
            onOpenGuide={() => setShowGuide(true)}
            onOpenPreview={() => openPreviewModal('LEAFGREEN')}
          />
        )}

        {workspaceEdition === 'EMERALD' && (
          <EmeraldPage embedded uiLang={uiLang} />
        )}

        {isRubyOrSapphire && (
          <>
            <p className="text-xs sm:text-sm text-[#9BA8BE] text-center sm:text-left">
              {editionMeta.accordionPrompt}
            </p>

            {/* THE TWO ISOLATED REGION ACCORDIONS FOR THE SELECTED HOENN GAME */}
            <div className="space-y-4">
              {editionMeta.targets.map((regionId) => {
            const meta = t.regions[regionId];
            const slot = slots[regionId];
            const isOpen = openAccordion === regionId;
            const isSpanish = regionId === 'AXVS' || regionId === 'AXPS';
            const isDragging = draggingRegion === regionId;

            const currentStep = slot.patchReport ? 2 : slot.analysis ? 1 : 0;

            const verifiedNativeList = slot.analysis
              ? [
                  {
                    name: t.verifiedLabels.handleInput,
                    addr: slot.analysis.nativeSymbols.summaryHandleInput,
                  },
                  {
                    name: t.verifiedLabels.enterSkills,
                    addr: slot.analysis.nativeSymbols.summaryEnterSkills,
                  },
                  {
                    name: t.verifiedLabels.redrawSkills,
                    addr: slot.analysis.nativeSymbols.summaryRedrawSkills,
                  },
                  {
                    name: t.verifiedLabels.getCurrentMon,
                    addr: slot.analysis.nativeSymbols.summaryGetCurrentMon,
                  },
                  {
                    name: t.verifiedLabels.coloredText,
                    addr: slot.analysis.nativeSymbols.summaryPrintColoredText,
                  },
                  {
                    name: t.verifiedLabels.menuFuncs,
                    addr: slot.analysis.nativeSymbols.menuBlankWindowRect,
                  },
                  {
                    name: t.verifiedLabels.monData,
                    addr: slot.analysis.nativeSymbols.getMonData,
                  },
                  {
                    name: t.verifiedLabels.repelEngine,
                    addr: slot.analysis.repelSymbols?.ready
                      ? slot.analysis.repelSymbols.updateRepelCounterAddr
                      : 0,
                  },
                  {
                    name: t.verifiedLabels.wallClockRtc,
                    addr: slot.analysis.wallClockSymbols?.ready
                      ? slot.analysis.wallClockSymbols.startWallClockInitAddr
                      : 0,
                  },
                  {
                    name: t.verifiedLabels.trainerCardSid,
                    addr: slot.analysis.trainerCardSidSymbols?.ready
                      ? slot.analysis.trainerCardSidSymbols.hookAddr
                      : 0,
                  },
                ]
              : [];

            const injectedDisassembly =
              slot.patchReport && slot.showPatchAsm
                ? disassembleThumb(
                    slot.patchReport.patchedRom,
                    slot.patchReport.injectedPayloadAddr - 0x08000000,
                    44
                  )
                : [];

            return (
              <section
                key={regionId}
                className={`rounded-xl border transition-colors overflow-hidden ${
                  isOpen
                    ? `bg-[#11161F] ${accentOpenBorder} shadow-[0_12px_36px_rgba(0,0,0,0.45)]`
                    : 'bg-[#10151D] border-[#232C3C] hover:border-[#36445C]'
                }`}
              >
                {/* ACCORDION HEADER BUTTON */}
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={`region-panel-${regionId}`}
                  onClick={() => setOpenAccordion((cur) => (cur === regionId ? null : regionId))}
                  className="w-full min-h-[76px] px-5 sm:px-6 py-4 flex items-center justify-between gap-4 text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#F43F5E]"
                >
                  <div className="flex items-center gap-4 min-w-0">
                    <span
                      className={`font-mono text-sm sm:text-base font-bold tracking-wider shrink-0 ${
                        isSapphireMode
                          ? isSpanish
                            ? 'text-[#60A5FA]'
                            : 'text-[#38BDF8]'
                          : isSpanish
                            ? 'text-[#FB7185]'
                            : 'text-[#93C5FD]'
                      }`}
                    >
                      {meta.code}
                    </span>

                    <span aria-hidden="true" className="w-px h-7 bg-[#253042] shrink-0" />

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                        <h2 className="text-base sm:text-lg font-bold text-white truncate">
                          {meta.label}
                        </h2>
                        <span
                          className={`text-xs font-medium inline-flex items-center gap-1 ${
                            regionId === 'AXVS'
                              ? 'text-[#34D399]'
                              : isSapphireMode
                                ? 'text-[#60A5FA]'
                                : 'text-[#93C5FD]'
                          }`}
                        >
                          <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                          <span>{meta.statusLabel}</span>
                        </span>
                      </div>
                      <p className="text-xs text-[#8E9BB0] truncate mt-0.5">
                        {meta.gameTitle} · {meta.revisions}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    <span className="hidden sm:inline text-xs text-[#8E9BB0]">
                      {isOpen ? t.accordionOpenHint : t.accordionCollapsedHint}
                    </span>
                    <span
                      className={`w-9 h-9 rounded-lg flex items-center justify-center border transition-colors ${
                        isOpen
                          ? accentChevronOpen
                          : 'bg-[#161D29] border-[#263144] text-[#9BA8BE]'
                      }`}
                    >
                      <ChevronDown
                        className={`w-4 h-4 transition-transform duration-200 ${
                          isOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </span>
                  </div>
                </button>

                {/* ACCORDION EXPANDED BODY */}
                {isOpen && (
                  <div
                    id={`region-panel-${regionId}`}
                    className="border-t border-[#1E2635] px-5 sm:px-6 py-6 space-y-6"
                  >
                    {/* Step indicator + concise region description */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-5 border-b border-[#1C2432]">
                      <p className="text-xs text-[#9BA8BE] leading-relaxed max-w-xl">
                        {meta.description}
                      </p>

                      <div className="flex items-center gap-2 text-xs font-mono shrink-0">
                        {t.stepsBar.map((stepLabel, idx) => {
                          const done = idx < currentStep;
                          const active = idx === currentStep;
                          return (
                            <React.Fragment key={stepLabel}>
                              {idx > 0 && (
                                <span aria-hidden="true" className="text-[#3A475E]">
                                  /
                                </span>
                              )}
                              <span
                                className={
                                  done
                                    ? 'text-[#34D399] font-semibold'
                                    : active
                                      ? 'text-white font-semibold'
                                      : 'text-[#64748B]'
                                }
                              >
                                {stepLabel}
                              </span>
                            </React.Fragment>
                          );
                        })}
                      </div>
                    </div>

                    {/* Region-scoped Error Banner */}
                    {slot.errorMsg && (
                      <div className="bg-[#2A151B] border border-[#7F2435] rounded-lg px-4 py-3 text-xs text-[#FCA5A5] flex items-center gap-2.5">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        <span>{slot.errorMsg}</span>
                      </div>
                    )}

                    {/* STEP 1 INSIDE ACCORDION: UPLOAD CLEAN ROM */}
                    {!slot.analysis ? (
                      <div
                        onDragOver={(e) => {
                          e.preventDefault();
                          setDraggingRegion(regionId);
                        }}
                        onDragLeave={() => setDraggingRegion(null)}
                        onDrop={(e) => {
                          e.preventDefault();
                          setDraggingRegion(null);
                          const f = e.dataTransfer.files?.[0];
                          if (f) handleLoadRom(regionId, f);
                        }}
                        onClick={() => triggerFilePicker(regionId)}
                        className={`rounded-xl border-2 border-dashed px-6 py-10 sm:py-12 text-center transition-colors cursor-pointer ${
                          isDragging
                            ? isSapphireMode
                              ? 'border-[#3B82F6] bg-[#121C2E]'
                              : 'border-[#F43F5E] bg-[#1C1620]'
                            : 'border-[#2B374B] bg-[#0D1118] hover:border-[#495B7A]'
                        }`}
                      >
                        <div className="w-12 h-12 mx-auto mb-4 rounded-xl bg-[#18202E] border border-[#2C394F] flex items-center justify-center">
                          <Upload className={`w-5 h-5 ${accentIconColor}`} />
                        </div>
                        <h3 className="text-base sm:text-lg font-semibold text-white">
                          {slot.isScanning
                            ? t.scanningRom(meta.label)
                            : t.dropzoneTitle(meta.code)}
                        </h3>
                        <p className="text-xs text-[#8E9BB0] mt-2 max-w-md mx-auto leading-relaxed">
                          {t.dropzoneHint(meta.code)}
                        </p>
                        <div className="mt-6">
                          <span
                            className={`inline-flex items-center justify-center gap-2 px-5 py-3 text-xs font-semibold text-white rounded-lg transition-colors ${accentBtnBg}`}
                          >
                            {t.selectRomBtn(meta.code)}
                          </span>
                        </div>
                      </div>
                    ) : (
                      /* STEP 2 & 3 INSIDE ACCORDION: VERIFY, PATCH, DOWNLOAD + PREVIEW */
                      <div className="space-y-6">
                        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                          {/* Left column: ROM header + verification + patch/download */}
                          <div className="lg:col-span-7 space-y-5">
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <div className="space-y-1 min-w-0">
                                <div className="flex flex-wrap items-center gap-2 text-xs text-[#8E9BB0]">
                                  <span className="font-mono font-semibold text-white">
                                    {slot.analysis.header.gameCode} Rev{' '}
                                    {slot.analysis.header.version}
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums">
                                    CRC32 {slot.analysis.header.crc32}
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums">
                                    {(slot.analysis.header.fileSize / (1024 * 1024)).toFixed(0)} MB
                                  </span>
                                </div>
                                <h3 className="text-base font-semibold text-white truncate">
                                  {slot.analysis.header.matchedDumpName ??
                                    slot.analysis.header.fileName}
                                </h3>
                              </div>

                              <button
                                type="button"
                                onClick={() =>
                                  updateSlot(regionId, {
                                    analysis: null,
                                    patchReport: null,
                                    errorMsg: null,
                                  })
                                }
                                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#9BA8BE] hover:text-white bg-[#171E2B] hover:bg-[#1F2838] border border-[#2B374B] rounded-lg transition-colors cursor-pointer shrink-0"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                {t.anotherRomBtn}
                              </button>
                            </div>

                            {/* Clean Hairline Native Verification List */}
                            <div className="divide-y divide-[#1D2534] border-y border-[#1D2534]">
                              <div className="py-2.5 flex items-center justify-between gap-3 text-xs">
                                <span className="font-semibold text-white">
                                  {t.nativeCheckTitle(meta.label)}
                                </span>
                                <span
                                  className={`font-mono font-semibold ${
                                    slot.analysis.nativeSymbols.ready
                                      ? 'text-[#34D399]'
                                      : 'text-[#FBBF24]'
                                  }`}
                                >
                                  {slot.analysis.nativeSymbols.ready
                                    ? t.readyBadge
                                    : t.missingBadge(slot.analysis.nativeSymbols.missing.length)}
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
                                      <span className="font-mono text-[#DCE3F0] truncate">
                                        {item.name}
                                      </span>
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
                                  <span className="text-[#E6ECF5]">{t.freeSpaceLabel}</span>
                                </div>
                                <select
                                  value={slot.analysis.selectedFreeSpace}
                                  onChange={(e) => {
                                    const nextFree = Number(e.target.value);
                                    setSlots((prev) => ({
                                      ...prev,
                                      [regionId]: {
                                        ...prev[regionId],
                                        analysis: prev[regionId].analysis
                                          ? {
                                              ...prev[regionId].analysis!,
                                              selectedFreeSpace: nextFree,
                                            }
                                          : null,
                                        patchReport: null,
                                      },
                                    }));
                                  }}
                                  className="bg-[#0C1017] border border-[#283347] rounded px-2.5 py-1.5 font-mono text-xs text-white"
                                >
                                  {slot.analysis.freeSpaceBlocks.map((b) => (
                                    <option key={b.gbaAddress} value={b.gbaAddress}>
                                      {formatHex(b.gbaAddress)} ({Math.round(b.sizeBytes / 1024)}{' '}
                                      KB)
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </div>

                            {/* Optional Patch Toggles */}
                            <div className="space-y-2.5">
                              <label className="flex items-start gap-3 p-3 rounded-lg bg-[#0D121A] border border-[#1E2736] text-xs text-[#DCE3F0] cursor-pointer select-none">
                                <input
                                  type="checkbox"
                                  checked={slot.enableEvIvScreen}
                                  onChange={(e) =>
                                    updateSlot(regionId, {
                                      enableEvIvScreen: e.target.checked,
                                      patchReport: null,
                                    })
                                  }
                                  className={`mt-0.5 w-4 h-4 rounded shrink-0 ${
                                    isSapphireMode ? 'accent-[#2563EB]' : 'accent-[#D92D4B]'
                                  }`}
                                />
                                <span>
                                  <span className="block font-medium leading-relaxed">
                                    {t.evIvScreenLabel}
                                  </span>
                                  <span className="block text-[#8492A6] leading-relaxed">
                                    {t.evIvScreenDesc}
                                  </span>
                                </span>
                              </label>

                              <label className="flex items-start gap-3 p-3 rounded-lg bg-[#0D121A] border border-[#1E2736] text-xs text-[#DCE3F0] cursor-pointer select-none">
                                <input
                                  type="checkbox"
                                  disabled={!slot.enableEvIvScreen}
                                  checked={slot.enableEggCensor}
                                  onChange={(e) =>
                                    updateSlot(regionId, {
                                      enableEggCensor: e.target.checked,
                                      patchReport: null,
                                    })
                                  }
                                  className={`mt-0.5 w-4 h-4 rounded shrink-0 ${
                                    isSapphireMode ? 'accent-[#2563EB]' : 'accent-[#D92D4B]'
                                  }`}
                                />
                                <span className={!slot.enableEvIvScreen ? 'opacity-50' : ''}>
                                  <span className="block font-medium leading-relaxed">
                                    {t.eggCensorLabel}
                                  </span>
                                  {!slot.enableEvIvScreen && (
                                    <span className="block text-[#8492A6] leading-relaxed">
                                      {uiLang === 'es'
                                        ? 'Disponible cuando se incluye la pantalla EV-IV.'
                                        : 'Available when the EV-IV screen is included.'}
                                    </span>
                                  )}
                                </span>
                              </label>

                              <label
                                className={`flex items-start gap-3 p-3 rounded-lg bg-[#0D121A] border border-[#1E2736] text-xs select-none ${
                                  slot.analysis.repelSymbols?.ready
                                    ? 'text-[#DCE3F0] cursor-pointer'
                                    : 'text-[#64748B] opacity-75 cursor-not-allowed'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  disabled={!slot.analysis.repelSymbols?.ready}
                                  checked={
                                    Boolean(slot.analysis.repelSymbols?.ready) &&
                                    slot.enableReusableRepel
                                  }
                                  onChange={(e) =>
                                    updateSlot(regionId, {
                                      enableReusableRepel: e.target.checked,
                                      patchReport: null,
                                    })
                                  }
                                  className={`mt-0.5 w-4 h-4 rounded shrink-0 ${
                                    isSapphireMode ? 'accent-[#2563EB]' : 'accent-[#D92D4B]'
                                  }`}
                                />
                                <div className="space-y-0.5">
                                  <div className="font-semibold text-[#E6ECF5]">
                                    {t.reusableRepelLabel}
                                  </div>
                                  <div className="text-[#8E9BB0] leading-relaxed">
                                    {slot.analysis.repelSymbols?.ready
                                      ? t.reusableRepelDesc
                                      : t.reusableRepelMissing}
                                  </div>
                                </div>
                              </label>

                              <label
                                className={`flex items-start gap-3 p-3 rounded-lg bg-[#0D121A] border border-[#1E2736] text-xs select-none ${
                                  slot.analysis.wallClockSymbols?.ready
                                    ? 'text-[#DCE3F0] cursor-pointer'
                                    : 'text-[#64748B] opacity-75 cursor-not-allowed'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  disabled={!slot.analysis.wallClockSymbols?.ready}
                                  checked={
                                    Boolean(slot.analysis.wallClockSymbols?.ready) &&
                                    slot.enableAutoRtcClock
                                  }
                                  onChange={(e) =>
                                    updateSlot(regionId, {
                                      enableAutoRtcClock: e.target.checked,
                                      patchReport: null,
                                    })
                                  }
                                  className={`mt-0.5 w-4 h-4 rounded shrink-0 ${
                                    isSapphireMode ? 'accent-[#2563EB]' : 'accent-[#D92D4B]'
                                  }`}
                                />
                                <div className="space-y-0.5">
                                  <div className="font-semibold text-[#E6ECF5]">
                                    {t.autoRtcClockLabel}
                                  </div>
                                  <div className="text-[#8E9BB0] leading-relaxed">
                                    {slot.analysis.wallClockSymbols?.ready
                                      ? t.autoRtcClockDesc
                                      : t.autoRtcClockMissing}
                                  </div>
                                </div>
                              </label>

                              <label
                                className={`flex items-start gap-3 p-3 rounded-lg bg-[#0D121A] border border-[#1E2736] text-xs select-none ${
                                  slot.analysis.trainerCardSidSymbols?.ready
                                    ? 'text-[#DCE3F0] cursor-pointer'
                                    : 'text-[#64748B] opacity-75 cursor-not-allowed'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  disabled={!slot.analysis.trainerCardSidSymbols?.ready}
                                  checked={
                                    Boolean(slot.analysis.trainerCardSidSymbols?.ready) &&
                                    slot.enableTrainerCardSid
                                  }
                                  onChange={(e) =>
                                    updateSlot(regionId, {
                                      enableTrainerCardSid: e.target.checked,
                                      patchReport: null,
                                    })
                                  }
                                  className={`mt-0.5 w-4 h-4 rounded shrink-0 ${
                                    isSapphireMode ? 'accent-[#2563EB]' : 'accent-[#D92D4B]'
                                  }`}
                                />
                                <div className="space-y-0.5">
                                  <div className="font-semibold text-[#E6ECF5]">
                                    {t.trainerCardSidLabel}
                                  </div>
                                  <div className="text-[#8E9BB0] leading-relaxed">
                                    {slot.analysis.trainerCardSidSymbols?.ready
                                      ? t.trainerCardSidDesc
                                      : t.trainerCardSidMissing}
                                  </div>
                                </div>
                              </label>
                            </div>

                            {/* Primary Action: Patch -> Download */}
                            {!slot.patchReport ? (
                              <button
                                type="button"
                                onClick={() => handlePatchRom(regionId)}
                                disabled={slot.isPatching || !slot.analysis.nativeSymbols.ready}
                                className={`w-full inline-flex items-center justify-center gap-2.5 px-6 py-3.5 text-sm font-semibold text-white disabled:opacity-50 rounded-xl transition-colors cursor-pointer ${accentBtnBg}`}
                              >
                                <FileCode2 className="w-4 h-4" />
                                {slot.isPatching
                                  ? t.patchingBtn(meta.code)
                                  : t.patchBtn(meta.code)}
                              </button>
                            ) : (
                              <div className="bg-[#0D1E18] border border-[#1E5640] rounded-xl p-5 space-y-4">
                                <div className="flex flex-wrap items-start justify-between gap-2">
                                  <div className="space-y-1 min-w-0">
                                    <div className="flex items-center gap-2 text-sm font-semibold text-[#34D399]">
                                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                                      <span>{t.patchedTitle(meta.code)}</span>
                                    </div>
                                    <div className="text-xs text-[#A7D9C4] font-mono tabular-nums break-all">
                                      {slot.patchReport.outputFileName} · CRC32{' '}
                                      {slot.patchReport.patchedCrc32} ·{' '}
                                      {slot.patchReport.injectedPayloadBytes.length} bytes @{' '}
                                      {formatHex(slot.patchReport.injectedPayloadAddr)}
                                    </div>
                                    <div className="text-xs text-[#D1F5E5] pt-0.5">
                                      {slot.enableEvIvScreen
                                        ? t.patchedModules.evIvOn
                                        : t.patchedModules.evIvOff}{' '}
                                      ·{' '}
                                      {slot.patchReport.hooks.some((h) =>
                                        h.name.startsWith('UpdateRepelCounter')
                                      )
                                        ? t.patchedModules.repelOn
                                        : t.patchedModules.repelOff}{' '}
                                      ·{' '}
                                      {slot.patchReport.hooks.some((h) =>
                                        h.name.startsWith('CB2_StartWallClock')
                                      )
                                        ? t.patchedModules.rtcOn
                                        : t.patchedModules.rtcOff}{' '}
                                      ·{' '}
                                      {slot.patchReport.hooks.some((h) =>
                                        h.name.startsWith('TrainerCard_PrintTextOnCardFront')
                                      )
                                        ? t.patchedModules.sidOn
                                        : t.patchedModules.sidOff}{' '}
                                      · {t.patchedModules.hooksCount(slot.patchReport.hooks.length)}
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateSlot(regionId, { showPatchAsm: !slot.showPatchAsm })
                                    }
                                    className="text-xs text-[#9EE8C8] hover:text-white underline underline-offset-4 cursor-pointer"
                                  >
                                    {slot.showPatchAsm ? t.hideAsm : t.showAsm}
                                  </button>
                                </div>

                                {slot.patchReport.warnings.length > 0 && (
                                  <div className="bg-[#241D0F] border border-[#6E5320] rounded-lg px-3.5 py-2.5 text-xs text-[#FDE68A] space-y-1">
                                    {slot.patchReport.warnings.map((w, idx) => (
                                      <div key={idx} className="flex items-start gap-2">
                                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#FBBF24]" />
                                        <span>{w}</span>
                                      </div>
                                    ))}
                                  </div>
                                )}

                                <div className="flex flex-col sm:flex-row gap-2.5">
                                  <button
                                    type="button"
                                    onClick={() => handleDownloadPatchedRom(regionId)}
                                    className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-[#061811] bg-[#34D399] hover:bg-[#2BC08A] rounded-lg transition-colors cursor-pointer"
                                  >
                                    <Download className="w-4 h-4" />
                                    {t.downloadGba}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDownloadIps(regionId)}
                                    className="inline-flex items-center justify-center px-4 py-3 text-xs font-medium text-[#D1F5E5] bg-[#143026] hover:bg-[#1A3E31] border border-[#25634A] rounded-lg transition-colors cursor-pointer"
                                  >
                                    {t.downloadIps}
                                  </button>
                                </div>

                                <BatterylessDownloadBox
                                  patchedRom={slot.patchReport.patchedRom}
                                  baseFileName={slot.patchReport.outputFileName}
                                  uiLang={uiLang}
                                />

                                {slot.showPatchAsm && (
                                  <div className="bg-[#08120F] border border-[#1E4737] rounded-lg p-3 font-mono text-[11px] leading-5 overflow-x-auto max-h-56 overflow-y-auto">
                                    {injectedDisassembly.map((ins) => (
                                      <div key={ins.address} className="flex gap-3">
                                        <span className="text-[#6E9E8B] tabular-nums shrink-0">
                                          {formatHex(ins.address)}
                                        </span>
                                        <span className="text-[#E6ECF5]">
                                          <span className="text-[#34D399]">{ins.mnemonic}</span>{' '}
                                          {ins.operands}
                                          {ins.comment && (
                                            <span className="text-[#8E9BB0] ml-2">
                                              ; {ins.comment}
                                            </span>
                                          )}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>

                          {/* Right column: Live GBA Preview */}
                          <div className="lg:col-span-5 lg:border-l lg:border-[#1D2534] lg:pl-7 space-y-3.5">
                            <div>
                              <h3 className="text-sm font-semibold text-white">
                                {t.previewTitle}
                              </h3>
                              <p className="text-xs text-[#8E9BB0] mt-1 leading-relaxed">
                                {previewCopy.beforePage}
                                <span className="font-mono text-white">{meta.skillsPageName}</span>
                                {previewCopy.betweenPageAndPrompt}
                                <span className="font-mono text-white">(A) EV-IV</span>
                                {previewCopy.afterPrompt}
                                <span className="font-mono text-white">A</span>
                                {previewCopy.betweenAAndDpad}
                                <span className="font-mono text-white">
                                  {previewCopy.dpadLabel}
                                </span>
                                {previewCopy.betweenDpadAndExit}
                                <span className="font-mono text-white">A</span>
                                {previewCopy.orLabel}
                                <span className="font-mono text-white">B</span>
                                {previewCopy.afterExit}
                              </p>
                            </div>

                            <CompactGbaPreview target={regionId} uiLang={uiLang} />
                          </div>
                        </div>

                        {/* Collapsible Deep Reverse-Engineering Dump */}
                        <div className="pt-4 border-t border-[#1D2534]">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <button
                              type="button"
                              onClick={() =>
                                updateSlot(regionId, { showDissection: !slot.showDissection })
                              }
                              className="inline-flex items-center gap-2 text-xs font-semibold text-[#9BA8BE] hover:text-white cursor-pointer"
                            >
                              <Microscope className={`w-4 h-4 ${accentIconColor}`} />
                              <span>{t.dissectorTitle}</span>
                              {slot.showDissection ? (
                                <ChevronUp className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5" />
                              )}
                            </button>

                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleCopyDissection(regionId)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#DCE3F0] bg-[#171E2B] hover:bg-[#222C3F] border border-[#2A3548] rounded-lg transition-colors cursor-pointer"
                              >
                                {copiedRegion === regionId ? (
                                  <>
                                    <Check className="w-3.5 h-3.5 text-[#34D399]" />
                                    {t.copied}
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3.5 h-3.5" />
                                    {t.copyAnalysis}
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDownloadDissection(regionId)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#DCE3F0] bg-[#171E2B] hover:bg-[#222C3F] border border-[#2A3548] rounded-lg transition-colors cursor-pointer"
                              >
                                <Download className="w-3.5 h-3.5" />
                                .txt
                              </button>
                            </div>
                          </div>

                          {slot.showDissection && (
                            <pre className="mt-4 p-4 rounded-lg bg-[#090C11] border border-[#1E2635] text-[11px] font-mono leading-5 text-[#DCE3F0] overflow-x-auto max-h-80 overflow-y-auto">
                              <code>{slot.analysis.diagnosticSummary}</code>
                            </pre>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </section>
            );
          })}
        </div>
          </>
        )}
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-[#18202D] py-5 px-4 sm:px-6 text-center text-xs text-[#6E7D96]">
        {t.footerNote}
      </footer>

      {guideModalNode}
      {previewModalNode}
    </div>
  );
}
