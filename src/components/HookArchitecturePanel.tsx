import React from 'react';
import { ArrowRight, Layers, ShieldCheck } from 'lucide-react';
import { IntegrationMode } from '../lib/codeGenerator';

interface HookArchitecturePanelProps {
  integrationMode: IntegrationMode;
  onIntegrationModeChange: (mode: IntegrationMode) => void;
}

const COMPARISON_ROWS = [
  {
    subsystem: 'Motor de texto y ventanas',
    acimutOriginal: 'window.c (Gen 3.5): AddWindow, FillWindowPixelBuffer, PutWindowTilemap, CopyWindowToVram',
    rubyPort: 'text.c (Gen 3.0): Text_InitWindow, Menu_PrintText y escritura directa de tilemaps BG1/BG2',
  },
  {
    subsystem: 'Estructura activa del Resumen',
    acimutOriginal: 'sMonSummaryScreen asignado dinámicamente en heap (AllocZeroed) con puntero a struct Pokemon',
    rubyPort: 'eSummaryScreen alojado en gSharedMem (EWRAM 0x02018000), accesible en Equipo, PC y Combate',
  },
  {
    subsystem: 'Extracción de IVs / EVs / Huevo',
    acimutOriginal: 'GetMonData con MON_DATA_HP_EV (26..31), MON_DATA_HP_IV (39..44), MON_DATA_IS_EGG (45)',
    rubyPort: 'Idénticos índices MON_DATA en pokeruby (AXVE y AXVS); solo cambia la dirección ROM de GetMonData',
  },
  {
    subsystem: 'Diferencias Inglés vs Español',
    acimutOriginal: 'BPRE vs BPRS / BPEE vs BPES definidos mediante macros en config.mk y archivos .ld separados',
    rubyPort: 'AXVE vs AXVS: los textos en español desplazan gBaseStats, gNatureStatTable y bloque 0x0809xxxx–0x080Axxxx',
  },
  {
    subsystem: 'Colores por Naturaleza y Poder Oculto',
    acimutOriginal: 'Lee gNatureStatTable (25×5 s8) y calcula Poder Oculto usando bits 0 y 1 de los 6 IVs',
    rubyPort: 'Exactamente la misma fórmula matemática Gen 3 y la misma matriz 25×5 localizada por firma exacta',
  },
];

export const HookArchitecturePanel: React.FC<HookArchitecturePanelProps> = ({
  integrationMode,
  onIntegrationModeChange,
}) => {
  return (
    <div className="space-y-6">
      {/* Architecture Comparison Matrix */}
      <div className="bg-[#131820] border border-[#232B38] rounded-xl overflow-hidden">
        <div className="px-6 py-5 border-b border-[#232B38]">
          <h2 className="text-lg font-semibold text-white">
            Ingeniería inversa: Acimut (FireRed/Emerald) frente a Pokémon Ruby (AXVE / AXVS)
          </h2>
          <p className="text-xs text-[#8E9BB0] mt-1 max-w-3xl leading-relaxed">
            El repositorio original de Acimut no se puede compilar directamente sobre Ruby porque FireRed y Emerald introdujeron el subsistema <span className="font-mono text-[#DCE3F0]">window.c</span>. Esta tabla resume qué piezas se portan 1:1 y cuáles requieren adaptación al motor de Ruby.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1E2634] bg-[#0F131A] text-xs text-[#8E9BB0]">
                <th className="py-3 px-6 font-medium w-1/4">Subsistema</th>
                <th className="py-3 px-4 font-medium w-[37.5%]">
                  Acimut Original (BPRE / BPEE)
                </th>
                <th className="py-3 px-6 font-medium w-[37.5%]">
                  Adaptación Pokémon Ruby (AXVE / AXVS)
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1D2432] text-xs">
              {COMPARISON_ROWS.map((row) => (
                <tr key={row.subsystem} className="hover:bg-[#171E29] transition-colors">
                  <td className="py-3.5 px-6 font-medium text-white align-top">
                    {row.subsystem}
                  </td>
                  <td className="py-3.5 px-4 text-[#9BA8BE] leading-relaxed align-top">
                    {row.acimutOriginal}
                  </td>
                  <td className="py-3.5 px-6 text-[#DCE3F0] leading-relaxed align-top">
                    {row.rubyPort}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Strategy Selector: Toggle vs New Page */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <button
          onClick={() => onIntegrationModeChange('summary-toggle')}
          className={`text-left bg-[#131820] border rounded-xl p-6 transition-colors cursor-pointer ${
            integrationMode === 'summary-toggle'
              ? 'border-[#D92D4B] bg-[#191D28]'
              : 'border-[#232B38] hover:border-[#3A465C]'
          }`}
        >
          <div className="flex items-center justify-between gap-3 mb-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <ShieldCheck className="w-4 h-4 text-[#34D399]" />
              <span>Estrategia A: Toggle SELECT / L en página Habilidades</span>
            </div>
            <span className="text-xs font-medium text-[#34D399] whitespace-nowrap">
              Recomendado en Ruby
            </span>
          </div>
          <p className="text-xs text-[#9BA8BE] leading-relaxed mb-4">
            Mantiene intacto el contador de páginas original de Ruby (3 páginas) y engancha únicamente <span className="font-mono text-[#DCE3F0]">SummaryScreen_PrintSkillsPage</span> y <span className="font-mono text-[#DCE3F0]">SummaryScreen_HandleInput</span>. Al pulsar SELECT o L, la vista alterna al instante entre Stats finales y la tabla EV/IV/Base Stats sin romper animaciones ni tilemaps de pestañas.
          </p>
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-[#8E9BB0]">
            <span>2 hooks Thumb-1 (16 bytes en ROM original)</span>
            <span aria-hidden="true">·</span>
            <span>Compatible con Equipo, PC y Combate</span>
          </div>
        </button>

        <button
          onClick={() => onIntegrationModeChange('summary-page')}
          className={`text-left bg-[#131820] border rounded-xl p-6 transition-colors cursor-pointer ${
            integrationMode === 'summary-page'
              ? 'border-[#D92D4B] bg-[#191D28]'
              : 'border-[#232B38] hover:border-[#3A465C]'
          }`}
        >
          <div className="flex items-center justify-between gap-3 mb-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Layers className="w-4 h-4 text-[#60A5FA]" />
              <span>Estrategia B: Página #4 dedicada (D-Pad Izq / Der)</span>
            </div>
            <span className="text-xs font-medium text-[#9BA8BE] whitespace-nowrap">
              Estilo rama SummaryScreen
            </span>
          </div>
          <p className="text-xs text-[#9BA8BE] leading-relaxed mb-4">
            Extiende el ciclo de paginación del Resumen de 3 a 4 páginas (Info → Habilidades → Movimientos → EV/IV/BS), replicando exactamente la rama <span className="font-mono text-[#DCE3F0]">SummaryScreen</span> de Acimut. Requiere ajustar además el tilemap de encabezado y el switch de transición de páginas.
          </p>
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-[#8E9BB0]">
            <span>Hooks en paginador + render + tilemap cabecera</span>
            <span aria-hidden="true">·</span>
            <span>Espacio libre requerido ~16 KB</span>
          </div>
        </button>
      </div>

      {/* Execution Flow Diagram */}
      <div className="bg-[#131820] border border-[#232B38] rounded-xl p-6">
        <h3 className="text-base font-semibold text-white mb-4">
          Flujo de ejecución en ARM7TDMI durante el Menú de Resumen
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-stretch">
          {[
            {
              step: '01. Apertura del Resumen',
              detail: 'Ruby copia el struct Pokemon activo (desde Equipo, Caja PC o Combate) a eSummaryScreen en EWRAM.',
            },
            {
              step: '02. Intercepción Thumb-1',
              detail: 'El trampolín de 8 bytes (LDR r3, [pc,#0]; BX r3) desvía el flujo hacia tu espacio libre 0x08XXXXXX.',
            },
            {
              step: '03. Desencriptado Gen 3',
              detail: 'Tu código C invoca GetMonData() nativo para extraer IVs (39..44), EVs (26..31), Especie y bandera Huevo.',
            },
            {
              step: '04. Renderizado text.c',
              detail: 'Calcula color de Naturaleza + Poder Oculto, formatea con ConvertIntToDecimalStringN y pinta en BG VRAM.',
            },
          ].map((node, idx) => (
            <div key={node.step} className="flex items-stretch gap-2">
              <div className="flex-1 bg-[#0E1219] border border-[#232B38] rounded-lg p-4">
                <div className="text-xs font-semibold text-white mb-1.5">{node.step}</div>
                <p className="text-[11px] text-[#8E9BB0] leading-relaxed">{node.detail}</p>
              </div>
              {idx < 3 && (
                <div className="hidden md:flex items-center text-[#4B5870]">
                  <ArrowRight className="w-4 h-4 shrink-0" />
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
