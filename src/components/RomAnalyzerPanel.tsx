import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Edit3,
  FileCode2,
  HardDrive,
  Search,
  Upload,
} from 'lucide-react';
import {
  assembleThumbHookTrampoline,
  DiscoveredSymbol,
  formatHex,
  RomAnalysisResult,
  RubyTargetId,
  SymbolConfidence,
} from '../lib/gbaRomEngine';
import { disassembleThumb } from '../lib/thumbDisassembler';

interface RomAnalyzerPanelProps {
  analysis: RomAnalysisResult;
  onUploadRom: (file: File) => void;
  onSelectTarget: (target: RubyTargetId) => void;
  onUpdateSymbolAddress: (symbolId: string, newAddress: number) => void;
  onSelectFreeSpace: (gbaAddr: number) => void;
}

function ConfidenceLabel({ confidence }: { confidence: SymbolConfidence }) {
  if (confidence === 'verified') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#34D399]">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        Verificado
      </span>
    );
  }
  if (confidence === 'heuristic') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#FBBF24]">
        <Search className="w-3.5 h-3.5 shrink-0" />
        Heurístico
      </span>
    );
  }
  if (confidence === 'manual') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#60A5FA]">
        <Edit3 className="w-3.5 h-3.5 shrink-0" />
        Manual
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#9BA8BE]">
      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
      Referencia
    </span>
  );
}

export const RomAnalyzerPanel: React.FC<RomAnalyzerPanelProps> = ({
  analysis,
  onUploadRom,
  onSelectTarget,
  onUpdateSymbolAddress,
  onSelectFreeSpace,
}) => {
  const [selectedSymbolId, setSelectedSymbolId] = useState<string>('SummaryScreen_PrintSkillsPage');
  const [inspectorView, setInspectorView] = useState<'thumb' | 'hex'>('thumb');
  const [editingSymbolId, setEditingSymbolId] = useState<string | null>(null);
  const [editHexInput, setEditHexInput] = useState<string>('');
  const [customAddrInput, setCustomAddrInput] = useState<string>('');
  const [inspectOverrideAddr, setInspectOverrideAddr] = useState<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const selectedSymbol = useMemo(
    () => analysis.symbols.find((s) => s.id === selectedSymbolId) ?? analysis.symbols[0],
    [analysis.symbols, selectedSymbolId]
  );

  const activeInspectAddr = inspectOverrideAddr ?? selectedSymbol?.address ?? 0x080a15e8;

  const knownSymbolMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const s of analysis.symbols) {
      map.set(s.address, s.name);
      map.set(s.address | 1, s.name);
    }
    return map;
  }, [analysis.symbols]);

  const disassembly = useMemo(() => {
    if (!analysis.rawRom) return [];
    if (activeInspectAddr < 0x08000000) return [];
    const fileOff = activeInspectAddr - 0x08000000;
    if (fileOff < 0 || fileOff >= analysis.rawRom.length) return [];
    return disassembleThumb(analysis.rawRom, fileOff, 24, knownSymbolMap);
  }, [analysis.rawRom, activeInspectAddr, knownSymbolMap]);

  const hexDumpRows = useMemo(() => {
    if (!analysis.rawRom || activeInspectAddr < 0x08000000) return [];
    const startOff = activeInspectAddr - 0x08000000;
    if (startOff < 0 || startOff >= analysis.rawRom.length) return [];
    const rows: Array<{ addr: number; bytes: number[]; ascii: string }> = [];
    for (let r = 0; r < 14; r++) {
      const rowOff = startOff + r * 16;
      if (rowOff >= analysis.rawRom.length) break;
      const bytes: number[] = [];
      let ascii = '';
      for (let c = 0; c < 16 && rowOff + c < analysis.rawRom.length; c++) {
        const b = analysis.rawRom[rowOff + c];
        bytes.push(b);
        ascii += b >= 32 && b <= 126 ? String.fromCharCode(b) : '.';
      }
      rows.push({ addr: 0x08000000 + rowOff, bytes, ascii });
    }
    return rows;
  }, [analysis.rawRom, activeInspectAddr]);

  const sampleTrampoline = useMemo(
    () => assembleThumbHookTrampoline(analysis.selectedFreeSpace),
    [analysis.selectedFreeSpace]
  );

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onUploadRom(file);
  };

  const commitEdit = (symbolId: string) => {
    const cleaned = editHexInput.trim().replace(/^0x/i, '');
    const parsed = parseInt(cleaned, 16);
    if (!Number.isNaN(parsed) && parsed > 0) {
      onUpdateSymbolAddress(symbolId, parsed >>> 0);
    }
    setEditingSymbolId(null);
  };

  const jumpToCustomAddress = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = customAddrInput.trim().replace(/^0x/i, '');
    const parsed = parseInt(cleaned, 16);
    if (!Number.isNaN(parsed)) {
      const normalized = parsed < 0x08000000 ? (0x08000000 + parsed) >>> 0 : parsed >>> 0;
      setInspectOverrideAddr(normalized);
    }
  };

  const verifiedCount = analysis.symbols.filter(
    (s) => s.confidence === 'verified' || s.confidence === 'manual'
  ).length;

  return (
    <div className="space-y-6">
      {/* Top ROM Binary Status & Dropzone Strip */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={`bg-[#131820] border rounded-xl p-5 transition-colors ${
          isDragging ? 'border-[#D92D4B] bg-[#191F2B]' : 'border-[#232B38]'
        }`}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#8E9BB0]">
              <span className="font-mono font-semibold text-white">{analysis.header.gameCode}</span>
              <span aria-hidden="true">·</span>
              <span>{analysis.mode === 'live-rom' ? 'Binario .gba analizado localmente' : 'Modo referencia pokeruby'}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                CRC32 {analysis.header.crc32}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {(analysis.header.fileSize / (1024 * 1024)).toFixed(1)} MB
              </span>
              <span aria-hidden="true">·</span>
              <span className={analysis.header.checksumValid ? 'text-[#34D399]' : 'text-[#F87171]'}>
                Header {analysis.header.checksumValid ? 'OK' : 'Inválido'}
              </span>
            </div>

            <h2 className="text-lg font-semibold text-white truncate">
              {analysis.header.matchedDumpName ?? analysis.header.fileName}
            </h2>

            {!analysis.header.isRuby && analysis.mode === 'live-rom' && (
              <p className="text-xs text-[#FBBF24]">
                Aviso: Esta ROM tiene código <span className="font-mono">{analysis.header.gameCode}</span> (no es AXVE/AXVS). Los offsets de Ruby no coincidirán con FireRed/Emerald.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            {analysis.mode === 'reference' && (
              <div className="flex items-center gap-1 p-1 bg-[#0C0F14] border border-[#232B38] rounded-lg">
                <button
                  onClick={() => onSelectTarget('AXVS')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    analysis.target === 'AXVS'
                      ? 'bg-[#D92D4B] text-white'
                      : 'text-[#9BA8BE] hover:text-white'
                  }`}
                >
                  Perfil AXVS (ES)
                </button>
                <button
                  onClick={() => onSelectTarget('AXVE')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    analysis.target === 'AXVE'
                      ? 'bg-[#D92D4B] text-white'
                      : 'text-[#9BA8BE] hover:text-white'
                  }`}
                >
                  Perfil AXVE (EN)
                </button>
              </div>
            )}

            <label className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#1C2432] hover:bg-[#253042] text-white border border-[#303C52] rounded-lg cursor-pointer transition-colors whitespace-nowrap shrink-0">
              <Upload className="w-3.5 h-3.5 text-[#D92D4B]" />
              <span>Arrastra o selecciona .gba</span>
              <input
                type="file"
                accept=".gba,.bin"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onUploadRom(f);
                  e.target.value = '';
                }}
              />
            </label>
          </div>
        </div>
      </div>

      {/* Main Two-Column Reverse-Engineering Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Symbol Map Table + Free Space Locator */}
        <div className="xl:col-span-7 space-y-6">
          <div className="bg-[#131820] border border-[#232B38] rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#232B38] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-white">
                  Mapa de símbolos y puntos de hook ({analysis.target})
                </h3>
                <p className="text-xs text-[#8E9BB0] mt-0.5">
                  {verifiedCount} de {analysis.symbols.length} direcciones verificadas · Haz clic en una fila para desensamblar o edita cualquier offset manualmente
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#1E2634] text-xs text-[#8E9BB0] bg-[#0F131A]">
                    <th className="py-2.5 px-4 font-medium">Símbolo</th>
                    <th className="py-2.5 px-3 font-medium">Dirección GBA</th>
                    <th className="py-2.5 px-3 font-medium">Estado</th>
                    <th className="py-2.5 px-4 font-medium text-right">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1D2432] text-xs">
                  {analysis.symbols.map((sym) => {
                    const isSelected = sym.id === selectedSymbol?.id && inspectOverrideAddr === null;
                    const isEditing = editingSymbolId === sym.id;
                    return (
                      <tr
                        key={sym.id}
                        onClick={() => {
                          setSelectedSymbolId(sym.id);
                          setInspectOverrideAddr(null);
                          setInspectorView(sym.isThumbCode ? 'thumb' : 'hex');
                        }}
                        className={`transition-colors cursor-pointer ${
                          isSelected ? 'bg-[#1A2230]' : 'hover:bg-[#171E29]'
                        }`}
                      >
                        <td className="py-3 px-4">
                          <div className="font-mono font-medium text-white">{sym.name}</div>
                          <div className="text-[11px] text-[#8E9BB0] mt-0.5 line-clamp-1">
                            {sym.description}
                          </div>
                        </td>
                        <td className="py-3 px-3 font-mono tabular-nums whitespace-nowrap">
                          {isEditing ? (
                            <div
                              className="flex items-center gap-1"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <input
                                type="text"
                                value={editHexInput}
                                onChange={(e) => setEditHexInput(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') commitEdit(sym.id);
                                  if (e.key === 'Escape') setEditingSymbolId(null);
                                }}
                                className="w-28 bg-[#0B0E13] border border-[#D92D4B] rounded px-2 py-1 text-xs font-mono text-white focus:outline-none"
                                autoFocus
                              />
                              <button
                                onClick={() => commitEdit(sym.id)}
                                className="px-2 py-1 bg-[#D92D4B] text-white rounded text-[11px] cursor-pointer"
                              >
                                OK
                              </button>
                            </div>
                          ) : (
                            <span className="text-[#E6ECF5]">{formatHex(sym.address)}</span>
                          )}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <ConfidenceLabel confidence={sym.confidence} />
                        </td>
                        <td
                          className="py-3 px-4 text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            onClick={() => {
                              setEditingSymbolId(sym.id);
                              setEditHexInput(formatHex(sym.address));
                            }}
                            className="text-xs text-[#9BA8BE] hover:text-white underline underline-offset-4 cursor-pointer"
                          >
                            Editar
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Free Space Block Selector */}
          <div className="bg-[#131820] border border-[#232B38] rounded-xl p-5">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-[#D92D4B]" />
                <h3 className="text-base font-semibold text-white">
                  Bloques de espacio libre (0xFF alineado a 16 bytes)
                </h3>
              </div>
              <span className="text-xs font-mono tabular-nums text-[#8E9BB0]">
                Activo: {formatHex(analysis.selectedFreeSpace)}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {analysis.freeSpaceBlocks.slice(0, 6).map((blk) => {
                const active = blk.gbaAddress === analysis.selectedFreeSpace;
                return (
                  <button
                    key={blk.gbaAddress}
                    onClick={() => onSelectFreeSpace(blk.gbaAddress)}
                    className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#D92D4B]/15 border-[#D92D4B]'
                        : 'bg-[#0E1219] border-[#232B38] hover:border-[#3A465C]'
                    }`}
                  >
                    <div className="font-mono text-xs font-semibold text-white tabular-nums">
                      {formatHex(blk.gbaAddress)}
                    </div>
                    <div className="text-[11px] text-[#8E9BB0] mt-1 font-mono tabular-nums">
                      {(blk.sizeBytes / 1024).toFixed(0)} KB libres · File {formatHex(blk.fileOffset, 6)}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right: Live ARM7TDMI Thumb-1 Disassembler & Hex Viewer */}
        <div className="xl:col-span-5 bg-[#131820] border border-[#232B38] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#232B38] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Cpu className="w-4 h-4 text-[#D92D4B]" />
                <h3 className="text-base font-semibold text-white">
                  Inspector ARM7TDMI Thumb-1
                </h3>
              </div>

              <div className="flex items-center gap-1 p-1 bg-[#0C0F14] border border-[#232B38] rounded-lg">
                <button
                  onClick={() => setInspectorView('thumb')}
                  className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer transition-colors ${
                    inspectorView === 'thumb'
                      ? 'bg-[#1F2736] text-white'
                      : 'text-[#8E9BB0] hover:text-white'
                  }`}
                >
                  Thumb ASM
                </button>
                <button
                  onClick={() => setInspectorView('hex')}
                  className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer transition-colors ${
                    inspectorView === 'hex'
                      ? 'bg-[#1F2736] text-white'
                      : 'text-[#8E9BB0] hover:text-white'
                  }`}
                >
                  Hex Dump
                </button>
              </div>
            </div>

            <form onSubmit={jumpToCustomAddress} className="flex items-center gap-2">
              <input
                type="text"
                value={customAddrInput}
                onChange={(e) => setCustomAddrInput(e.target.value)}
                placeholder={`Saltar a offset (ej. ${formatHex(activeInspectAddr)})`}
                className="flex-1 bg-[#0B0E13] border border-[#283244] rounded-lg px-3 py-1.5 text-xs font-mono text-white placeholder-[#606F87] focus:outline-none focus:border-[#D92D4B]"
              />
              <button
                type="submit"
                className="px-3 py-1.5 text-xs font-medium bg-[#1C2432] hover:bg-[#273245] text-white border border-[#2E3B50] rounded-lg cursor-pointer whitespace-nowrap shrink-0"
              >
                Ir
              </button>
            </form>

            {selectedSymbol && inspectOverrideAddr === null && (
              <p className="text-[11px] text-[#8E9BB0] leading-relaxed">
                <span className="font-mono text-[#DCE3F0]">{selectedSymbol.name}</span> —{' '}
                {selectedSymbol.signatureNote}
              </p>
            )}
          </div>

          {/* Disassembly or Hex Body */}
          <div className="p-4 bg-[#0B0E13] font-mono text-[11px] leading-5 overflow-x-auto min-h-[380px]">
            {analysis.rawRom ? (
              activeInspectAddr < 0x08000000 ? (
                <div className="py-12 text-center space-y-2">
                  <p className="text-xs text-[#DCE3F0] font-sans font-medium">
                    Dirección en RAM GBA ({formatHex(activeInspectAddr)})
                  </p>
                  <p className="text-xs text-[#8E9BB0] font-sans max-w-sm mx-auto">
                    Las direcciones 0x02xxxxxx (EWRAM) y 0x03xxxxxx (IWRAM) solo existen en tiempo de ejecución dentro de mGBA/hardware. Selecciona un símbolo ROM (0x08xxxxxx) para desensamblarlo.
                  </p>
                </div>
              ) : inspectorView === 'thumb' ? (
                <div className="space-y-0.5">
                  {disassembly.map((ins) => (
                    <div
                      key={ins.address}
                      className="grid grid-cols-12 gap-2 hover:bg-[#141A24] px-1.5 py-0.5 rounded"
                    >
                      <span className="col-span-3 text-[#6E7E99] tabular-nums">
                        {formatHex(ins.address)}
                      </span>
                      <span className="col-span-3 text-[#526077] tabular-nums">{ins.rawHex}</span>
                      <span className="col-span-6 text-[#E6ECF5]">
                        <span className="text-[#FF7D8F] font-semibold">{ins.mnemonic}</span>{' '}
                        <span>{ins.operands}</span>
                        {ins.comment && (
                          <span className="text-[#34D399] ml-2">; {ins.comment}</span>
                        )}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="space-y-1">
                  {hexDumpRows.map((row) => (
                    <div key={row.addr} className="flex items-center gap-3 hover:bg-[#141A24] px-1">
                      <span className="text-[#6E7E99] tabular-nums shrink-0">
                        {formatHex(row.addr)}
                      </span>
                      <span className="text-[#DCE3F0] tabular-nums shrink-0">
                        {row.bytes.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ')}
                      </span>
                      <span className="text-[#6E7E99] shrink-0">{row.ascii}</span>
                    </div>
                  ))}
                </div>
              )
            ) : (
              <div className="py-6 space-y-5 font-sans">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-xs font-medium text-white">
                    <FileCode2 className="w-4 h-4 text-[#D92D4B]" />
                    <span>Carga tu ROM .gba para activar el desensamblador en vivo</span>
                  </div>
                  <p className="text-xs text-[#8E9BB0] leading-relaxed">
                    El análisis ocurre 100% en tu navegador (ningún archivo sale de tu equipo). Al cargar tu copia de Pokémon Ruby (<span className="font-mono text-[#DCE3F0]">AXVE</span> o <span className="font-mono text-[#DCE3F0]">AXVS</span>), el escáner buscará las firmas deterministas de <span className="font-mono">gBaseStats</span>, <span className="font-mono">gNatureStatTable</span>, <span className="font-mono">GetMonData</span>, <span className="font-mono">SummaryScreen_PrintSkillsPage</span> y bloques de espacio libre <span className="font-mono">0xFF</span>.
                  </p>
                </div>

                <div className="border-t border-[#1E2634] pt-4 space-y-2">
                  <div className="text-xs font-medium text-[#DCE3F0]">
                    Trampolín Thumb-1 que se inyectará en el hook ({formatHex(analysis.selectedFreeSpace)})
                  </div>
                  <div className="bg-[#11161F] border border-[#232B38] rounded-lg p-3 font-mono text-[11px] space-y-1">
                    <div className="text-[#9BA8BE]">
                      Bytes generados:{' '}
                      <span className="text-[#F5C451]">
                        {Array.from(sampleTrampoline)
                          .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
                          .join(' ')}
                      </span>
                    </div>
                    <div className="text-[#E6ECF5]">
                      <span className="text-[#FF7D8F]">ldr</span> r3, [pc, #0x00]{' '}
                      <span className="text-[#34D399]">
                        ; ={formatHex((analysis.selectedFreeSpace | 1) >>> 0)} (bit0=1 Thumb)
                      </span>
                    </div>
                    <div className="text-[#E6ECF5]">
                      <span className="text-[#FF7D8F]">bx</span> r3{' '}
                      <span className="text-[#8E9BB0]">; salto largo a rutina C compilada</span>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
