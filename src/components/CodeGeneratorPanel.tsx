import React, { useMemo, useState } from 'react';
import { Check, Copy, Download, FileArchive, Wrench } from 'lucide-react';
import {
  assembleThumbHookTrampoline,
  buildIpsPatch,
  formatHex,
  RomAnalysisResult,
  RubyTargetId,
} from '../lib/gbaRomEngine';
import {
  generateRubyPortFiles,
  IntegrationMode,
  VisualTheme,
} from '../lib/codeGenerator';

interface CodeGeneratorPanelProps {
  analysis: RomAnalysisResult;
  onSelectTarget: (target: RubyTargetId) => void;
  integrationMode: IntegrationMode;
  onIntegrationModeChange: (m: IntegrationMode) => void;
  visualTheme: VisualTheme;
  onVisualThemeChange: (v: VisualTheme) => void;
  enableNatureColors: boolean;
  onToggleNatureColors: (v: boolean) => void;
  enableHiddenPower: boolean;
  onToggleHiddenPower: (v: boolean) => void;
  enableEggCensor: boolean;
  onToggleEggCensor: (v: boolean) => void;
  enableBaseStats: boolean;
  onToggleBaseStats: (v: boolean) => void;
}

function triggerDownload(content: string | Uint8Array, filename: string, mime: string) {
  const blobPart: BlobPart =
    typeof content === 'string' ? content : new Uint8Array(content);
  const blob = new Blob([blobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const CodeGeneratorPanel: React.FC<CodeGeneratorPanelProps> = ({
  analysis,
  onSelectTarget,
  integrationMode,
  onIntegrationModeChange,
  visualTheme,
  onVisualThemeChange,
  enableNatureColors,
  onToggleNatureColors,
  enableHiddenPower,
  onToggleHiddenPower,
  enableEggCensor,
  onToggleEggCensor,
  enableBaseStats,
  onToggleBaseStats,
}) => {
  const [activeFileIdx, setActiveFileIdx] = useState(0);
  const [copied, setCopied] = useState(false);

  const files = useMemo(
    () =>
      generateRubyPortFiles({
        target: analysis.target,
        freeSpaceAddr: analysis.selectedFreeSpace,
        integrationMode,
        visualTheme,
        enableNatureColors,
        enableHiddenPower,
        enableEggCensor,
        enableBaseStats,
        symbols: analysis.symbols,
      }),
    [
      analysis.target,
      analysis.selectedFreeSpace,
      analysis.symbols,
      integrationMode,
      visualTheme,
      enableNatureColors,
      enableHiddenPower,
      enableEggCensor,
      enableBaseStats,
    ]
  );

  const activeFile = files[activeFileIdx] ?? files[0];

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeFile.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  const handleDownloadCurrent = () => {
    const baseName = activeFile.path.split('/').pop() ?? 'source.txt';
    triggerDownload(activeFile.content, baseName, 'text/plain;charset=utf-8');
  };

  const handleDownloadSymbolMapJson = () => {
    const payload = {
      target: analysis.target,
      mode: analysis.mode,
      romHeader: analysis.header,
      freeSpaceInjection: formatHex(analysis.selectedFreeSpace),
      integrationMode,
      symbols: analysis.symbols.map((s) => ({
        id: s.id,
        name: s.name,
        address: formatHex(s.address),
        confidence: s.confidence,
      })),
    };
    triggerDownload(
      JSON.stringify(payload, null, 2),
      `ruby_${analysis.target.toLowerCase()}_symbols.json`,
      'application/json'
    );
  };

  const handleDownloadHookStubIps = () => {
    const printSkillsSym = analysis.symbols.find((s) => s.id === 'SummaryScreen_PrintSkillsPage');
    const handleInputSym = analysis.symbols.find((s) => s.id === 'SummaryScreen_HandleInput');
    if (!printSkillsSym || !handleInputSym) return;

    const freeOff = analysis.selectedFreeSpace - 0x08000000;
    const printSkillsOff = printSkillsSym.address - 0x08000000;
    const handleInputOff = handleInputSym.address - 0x08000000;

    // Trampoline stubs pointing into selected free space + safe BX LR stub in free space
    // (For safe emulator hook verification before linking compiled devkitARM object)
    const hook1 = assembleThumbHookTrampoline(analysis.selectedFreeSpace);
    const hook2 = assembleThumbHookTrampoline(analysis.selectedFreeSpace + 0x10);
    const safeStub = new Uint8Array([
      0x70, 0x47, 0x00, 0x00, // bx lr; nop
      0x00, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00,
      0x70, 0x47, 0x00, 0x00, // bx lr; nop at +0x10
    ]);

    const ipsBytes = buildIpsPatch([
      { fileOffset: printSkillsOff, data: hook1 },
      { fileOffset: handleInputOff, data: hook2 },
      { fileOffset: freeOff, data: safeStub },
    ]);

    triggerDownload(
      ipsBytes,
      `${analysis.target.toLowerCase()}_eviv_hooks_stub.ips`,
      'application/octet-stream'
    );
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Left: Build Configuration Sidebar */}
      <div className="xl:col-span-4 bg-[#131820] border border-[#232B38] rounded-xl p-5 space-y-5">
        <div className="flex items-center gap-2">
          <Wrench className="w-4 h-4 text-[#D92D4B]" />
          <h2 className="text-base font-semibold text-white">
            Configuración de compilación
          </h2>
        </div>

        {/* Target ROM */}
        <div>
          <label className="block text-xs text-[#8E9BB0] mb-1.5">ROM objetivo</label>
          <div className="grid grid-cols-2 gap-1 p-1 bg-[#0C0F14] border border-[#232B38] rounded-lg">
            <button
              onClick={() => onSelectTarget('AXVS')}
              className={`py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                analysis.target === 'AXVS'
                  ? 'bg-[#D92D4B] text-white'
                  : 'text-[#9BA8BE] hover:text-white'
              }`}
            >
              AXVS (Español)
            </button>
            <button
              onClick={() => onSelectTarget('AXVE')}
              className={`py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                analysis.target === 'AXVE'
                  ? 'bg-[#D92D4B] text-white'
                  : 'text-[#9BA8BE] hover:text-white'
              }`}
            >
              AXVE (Inglés)
            </button>
          </div>
        </div>

        {/* Hook Mode */}
        <div>
          <label className="block text-xs text-[#8E9BB0] mb-1.5">Integración en Resumen</label>
          <div className="grid grid-cols-2 gap-1 p-1 bg-[#0C0F14] border border-[#232B38] rounded-lg">
            <button
              onClick={() => onIntegrationModeChange('summary-toggle')}
              className={`py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                integrationMode === 'summary-toggle'
                  ? 'bg-[#1F2736] text-white'
                  : 'text-[#9BA8BE] hover:text-white'
              }`}
            >
              Toggle SELECT/L
            </button>
            <button
              onClick={() => onIntegrationModeChange('summary-page')}
              className={`py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                integrationMode === 'summary-page'
                  ? 'bg-[#1F2736] text-white'
                  : 'text-[#9BA8BE] hover:text-white'
              }`}
            >
              Página #4 D-Pad
            </button>
          </div>
        </div>

        {/* Theme */}
        <div>
          <label className="block text-xs text-[#8E9BB0] mb-1.5">Paleta / Plantilla visual</label>
          <select
            value={visualTheme}
            onChange={(e) => onVisualThemeChange(e.target.value as VisualTheme)}
            className="w-full bg-[#0C0F14] border border-[#283244] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-[#D92D4B]"
          >
            <option value="bw-dark">Acimut Black &amp; White Oscuro</option>
            <option value="ruby-crimson">Ruby Carmesí Personalizado</option>
            <option value="vanilla-ruby">Ruby Clásico (Mínima invasión VRAM)</option>
          </select>
        </div>

        {/* Feature Flags */}
        <div className="border-t border-[#232B38] pt-4 space-y-2.5">
          <div className="text-xs font-medium text-[#DCE3F0]">Módulos de Acimut incluidos</div>
          {[
            ['Colores por Naturaleza (+10% rojo / -10% azul)', enableNatureColors, onToggleNatureColors],
            ['Cálculo de Poder Oculto (Tipo + Potencia Gen 3)', enableHiddenPower, onToggleHiddenPower],
            ['Censura automática de datos en Huevos', enableEggCensor, onToggleEggCensor],
            ['Columna de Base Stats (gBaseStats)', enableBaseStats, onToggleBaseStats],
          ].map(([label, checked, setter]) => (
            <label
              key={label as string}
              className="flex items-start gap-2.5 text-xs text-[#9BA8BE] hover:text-white cursor-pointer select-none"
            >
              <input
                type="checkbox"
                checked={checked as boolean}
                onChange={(e) => (setter as (v: boolean) => void)(e.target.checked)}
                className="mt-0.5 accent-[#D92D4B] rounded"
              />
              <span>{label as string}</span>
            </label>
          ))}
        </div>

        {/* Export Actions */}
        <div className="border-t border-[#232B38] pt-4 space-y-2.5">
          <div className="flex items-center justify-between text-xs text-[#8E9BB0]">
            <span>Offset de inyección</span>
            <span className="font-mono text-white tabular-nums">
              {formatHex(analysis.selectedFreeSpace)}
            </span>
          </div>

          <button
            onClick={handleDownloadSymbolMapJson}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium bg-[#1C2432] hover:bg-[#253042] text-white border border-[#2F3C52] rounded-lg transition-colors cursor-pointer"
          >
            <FileArchive className="w-3.5 h-3.5 text-[#60A5FA]" />
            Exportar mapa de símbolos (.json)
          </button>

          <button
            onClick={handleDownloadHookStubIps}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium bg-[#D92D4B] hover:bg-[#BE2440] text-white rounded-lg transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Exportar parche de trampolines (.ips)
          </button>
          <p className="text-[11px] text-[#7A88A1] leading-relaxed">
            El parche <span className="font-mono">.ips</span> escribe los trampolines Thumb-1 de prueba en los offsets activos; para la pantalla completa compila el kit C + ARMIPS con <span className="font-mono">devkitARM</span>.
          </p>
        </div>
      </div>

      {/* Right: Generated C / ARMIPS / Makefile Viewer */}
      <div className="xl:col-span-8 bg-[#131820] border border-[#232B38] rounded-xl overflow-hidden">
        {/* File Tabs */}
        <div className="px-4 pt-3 border-b border-[#232B38] flex flex-wrap items-center justify-between gap-2 bg-[#0F131A]">
          <div className="flex items-center gap-1 overflow-x-auto pb-0">
            {files.map((f, idx) => {
              const active = idx === activeFileIdx;
              const shortName = f.path.split('/').pop();
              return (
                <button
                  key={f.path}
                  onClick={() => setActiveFileIdx(idx)}
                  className={`px-3 py-2 text-xs font-mono border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? 'border-[#D92D4B] text-white bg-[#131820]'
                      : 'border-transparent text-[#8E9BB0] hover:text-white'
                  }`}
                >
                  {shortName}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 pb-2">
            <button
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#1A212E] hover:bg-[#242E40] text-[#E6ECF5] border border-[#2B374C] rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[#34D399]" />
                  Copiado
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copiar
                </>
              )}
            </button>
            <button
              onClick={handleDownloadCurrent}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#1A212E] hover:bg-[#242E40] text-[#E6ECF5] border border-[#2B374C] rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Descargar
            </button>
          </div>
        </div>

        {/* File Context Strip */}
        <div className="px-5 py-2.5 bg-[#11161E] border-b border-[#1D2533] flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-mono text-[#DCE3F0]">{activeFile.path}</span>
          <span className="text-[#8E9BB0]">{activeFile.summary}</span>
        </div>

        {/* Source Code Body */}
        <pre className="p-5 bg-[#0B0E13] text-xs font-mono leading-relaxed text-[#DCE3F0] overflow-x-auto max-h-[560px] overflow-y-auto">
          <code>{activeFile.content}</code>
        </pre>
      </div>
    </div>
  );
};
