import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Sliders,
} from 'lucide-react';
import { RubyTargetId } from '../lib/gbaRomEngine';
import {
  calculateGen3HiddenPower,
  calculateGen3Stats,
  GEN3_NATURES,
  HOENN_PRESETS,
  STAT_KEYS,
  STAT_LABELS,
  StatBlock,
  StatKey,
} from '../lib/pokemonGen3Math';
import { IntegrationMode, VisualTheme } from '../lib/codeGenerator';

interface GbaSummarySimulatorProps {
  target: RubyTargetId;
  onTargetChange: (t: RubyTargetId) => void;
  visualTheme: VisualTheme;
  onVisualThemeChange: (v: VisualTheme) => void;
  integrationMode: IntegrationMode;
  enableNatureColors: boolean;
  enableHiddenPower: boolean;
  enableEggCensor: boolean;
  enableBaseStats: boolean;
}

type SummaryPage = 0 | 1 | 2 | 3; // 0=Info, 1=Skills, 2=EV/IV Acimut, 3=Moves

// Minimal crisp 5x7 pixel bitmap font renderer for authentic GBA 240x160 feel
function drawGbaText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string,
  shadowColor?: string,
  size = 8,
  align: CanvasTextAlign = 'left'
) {
  ctx.font = `bold ${size}px "JetBrains Mono", monospace`;
  ctx.textBaseline = 'top';
  ctx.textAlign = align;
  if (shadowColor) {
    ctx.fillStyle = shadowColor;
    ctx.fillText(text, Math.round(x) + 1, Math.round(y) + 1);
  }
  ctx.fillStyle = color;
  ctx.fillText(text, Math.round(x), Math.round(y));
}

// Draw stylized pixel silhouette sprite for each Hoenn preset on the 240x160 GBA LCD
function drawPixelPokemonArt(
  ctx: CanvasRenderingContext2D,
  presetIndex: number,
  primary: string,
  secondary: string,
  accent: string
) {
  const cx = 42;
  const cy = 74;

  // Pedestal shadow
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.fillRect(cx - 22, cy + 20, 44, 6);
  ctx.fillRect(cx - 18, cy + 18, 36, 2);

  if (presetIndex === 5) {
    // Pokémon Egg (pixel art)
    const eggRows = [
      [0, 0, 0, 1, 1, 1, 1, 0, 0, 0],
      [0, 0, 1, 1, 1, 1, 1, 1, 0, 0],
      [0, 1, 1, 2, 2, 1, 1, 1, 1, 0],
      [0, 1, 1, 2, 2, 1, 1, 1, 1, 0],
      [1, 1, 1, 1, 1, 1, 2, 2, 1, 1],
      [1, 1, 1, 1, 1, 1, 2, 2, 1, 1],
      [1, 1, 2, 1, 1, 1, 1, 1, 1, 1],
      [1, 1, 2, 2, 1, 1, 1, 3, 3, 1],
      [0, 1, 1, 1, 1, 1, 3, 3, 1, 0],
      [0, 0, 1, 1, 3, 3, 3, 1, 0, 0],
    ];
    eggRows.forEach((row, ry) => {
      row.forEach((px, rx) => {
        if (!px) return;
        ctx.fillStyle = px === 1 ? primary : px === 2 ? secondary : accent;
        ctx.fillRect(cx - 15 + rx * 3, cy - 12 + ry * 3, 3, 3);
      });
    });
    return;
  }

  // Stylized pixel-art creature emblem tailored to preset
  const pxSize = 3;
  // Crest / Head
  ctx.fillStyle = secondary;
  ctx.fillRect(cx - 4 * pxSize, cy - 10 * pxSize, 8 * pxSize, 3 * pxSize);
  ctx.fillRect(cx - 2 * pxSize, cy - 12 * pxSize, 4 * pxSize, 2 * pxSize);

  // Main body
  ctx.fillStyle = primary;
  ctx.fillRect(cx - 6 * pxSize, cy - 7 * pxSize, 12 * pxSize, 10 * pxSize);
  ctx.fillRect(cx - 8 * pxSize, cy - 4 * pxSize, 16 * pxSize, 6 * pxSize);

  // Chest / Crest accent
  ctx.fillStyle = accent;
  ctx.fillRect(cx - 3 * pxSize, cy - 4 * pxSize, 6 * pxSize, 5 * pxSize);

  // Eyes (sharp Gen 3 pixel eyes)
  ctx.fillStyle = '#11161F';
  ctx.fillRect(cx - 4 * pxSize, cy - 6 * pxSize, 2 * pxSize, 2 * pxSize);
  ctx.fillRect(cx + 2 * pxSize, cy - 6 * pxSize, 2 * pxSize, 2 * pxSize);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(cx - 4 * pxSize, cy - 6 * pxSize, pxSize, pxSize);
  ctx.fillRect(cx + 2 * pxSize, cy - 6 * pxSize, pxSize, pxSize);

  // Limbs / Wings
  ctx.fillStyle = secondary;
  ctx.fillRect(cx - 10 * pxSize, cy - 3 * pxSize, 3 * pxSize, 6 * pxSize);
  ctx.fillRect(cx + 7 * pxSize, cy - 3 * pxSize, 3 * pxSize, 6 * pxSize);

  // Feet
  ctx.fillStyle = primary;
  ctx.fillRect(cx - 5 * pxSize, cy + 3 * pxSize, 3 * pxSize, 4 * pxSize);
  ctx.fillRect(cx + 2 * pxSize, cy + 3 * pxSize, 3 * pxSize, 4 * pxSize);
}

export const GbaSummarySimulator: React.FC<GbaSummarySimulatorProps> = ({
  target,
  onTargetChange,
  visualTheme,
  onVisualThemeChange,
  integrationMode,
  enableNatureColors,
  enableHiddenPower,
  enableEggCensor,
  enableBaseStats,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [page, setPage] = useState<SummaryPage>(2); // Start directly on Acimut EV/IV page
  const [selectToggleActive, setSelectToggleActive] = useState(true);
  const [presetIdx, setPresetIdx] = useState(0);
  const [level, setLevel] = useState(50);
  const [natureId, setNatureId] = useState(3); // Adamant / Firme
  const [scanlines, setScanlines] = useState(true);

  const [ivs, setIvs] = useState<StatBlock>({
    hp: 31,
    atk: 31,
    def: 28,
    spa: 14,
    spd: 29,
    spe: 31,
  });
  const [evs, setEvs] = useState<StatBlock>({
    hp: 4,
    atk: 252,
    def: 0,
    spa: 0,
    spd: 0,
    spe: 252,
  });

  const preset = HOENN_PRESETS[presetIdx];
  const nature = GEN3_NATURES[natureId];
  const isES = target === 'AXVS';
  const totalEvs = STAT_KEYS.reduce((acc, k) => acc + evs[k], 0);
  const totalIvs = STAT_KEYS.reduce((acc, k) => acc + ivs[k], 0);
  const calcStats = calculateGen3Stats(preset.baseStats, ivs, evs, level, nature);
  const hiddenPower = calculateGen3HiddenPower(ivs);

  const handleEvChange = (key: StatKey, nextVal: number) => {
    const clamped = Math.max(0, Math.min(252, nextVal));
    const others = totalEvs - evs[key];
    const allowed = Math.min(clamped, 510 - others);
    setEvs((prev) => ({ ...prev, [key]: allowed }));
  };

  const handleIvChange = (key: StatKey, nextVal: number) => {
    const clamped = Math.max(0, Math.min(31, nextVal));
    setIvs((prev) => ({ ...prev, [key]: clamped }));
  };

  const resetCompetitiveSpread = () => {
    setIvs({ hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 });
    setEvs({ hp: 6, atk: 252, def: 0, spa: 0, spd: 0, spe: 252 });
  };

  const cyclePage = (delta: -1 | 1) => {
    setPage((prev) => (((prev + delta + 4) % 4) as SummaryPage));
  };

  // Keyboard navigation when focused in simulator
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === 'ArrowRight') cyclePage(1);
      else if (e.key === 'ArrowLeft') cyclePage(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Draw crisp 240x160 GBA framebuffer
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.imageSmoothingEnabled = false;

    // Theme palettes inspired by Acimut's BW Dark / Ruby Crimson / Vanilla Ruby
    const palettes = {
      'bw-dark': {
        topBar: '#1E2430',
        topAccent: '#D92D4B',
        leftBg: '#273040',
        rightBg: '#161B24',
        panelHeader: '#2B3548',
        rowAlt: '#1D2432',
        border: '#3E4B63',
        textMain: '#F4F7FC',
        textMuted: '#99A8C2',
        textShadow: '#0A0D12',
        boost: '#FF6B7E',
        drop: '#6AB8FF',
        maxGold: '#F5C451',
      },
      'ruby-crimson': {
        topBar: '#7E1A2D',
        topAccent: '#E0425E',
        leftBg: '#3A1922',
        rightBg: '#221218',
        panelHeader: '#5A1B2A',
        rowAlt: '#2C161E',
        border: '#8E3549',
        textMain: '#FFF5F7',
        textMuted: '#D6A5B0',
        textShadow: '#16070B',
        boost: '#FF7D8F',
        drop: '#7CC6FF',
        maxGold: '#FFD166',
      },
      'vanilla-ruby': {
        topBar: '#346898',
        topAccent: '#5898D0',
        leftBg: '#D8E8F8',
        rightBg: '#F8F8F0',
        panelHeader: '#4878A8',
        rowAlt: '#E8EEF5',
        border: '#7898B8',
        textMain: '#283038',
        textMuted: '#5C6C7C',
        textShadow: '#D0D8E0',
        boost: '#D03048',
        drop: '#2868D0',
        maxGold: '#B87800',
      },
    }[visualTheme];

    // Background fill (240x160)
    ctx.fillStyle = palettes.rightBg;
    ctx.fillRect(0, 0, 240, 160);

    // Top GBA Summary Header bar (height 18px)
    ctx.fillStyle = palettes.topBar;
    ctx.fillRect(0, 0, 240, 18);
    ctx.fillStyle = palettes.topAccent;
    ctx.fillRect(0, 17, 240, 2);

    const showingEvIv =
      page === 2 || (integrationMode === 'summary-toggle' && page === 1 && selectToggleActive);

    const pageTitlesEn = ['POKEMON INFO', 'POKEMON SKILLS', 'EV / IV / BS', 'KNOWN MOVES'];
    const pageTitlesEs = ['INFO POKÉMON', 'HABILIDADES', 'EV / IV / BS', 'MOVIMIENTOS'];
    const activeTitle = showingEvIv
      ? isES
        ? 'EV / IV / BASE'
        : 'EV / IV / BASE'
      : (isES ? pageTitlesEs : pageTitlesEn)[page];

    drawGbaText(ctx, activeTitle, 6, 5, '#FFFFFF', '#0B0E14', 8);

    // Page indicator squares in header (classic Gen 3 style)
    for (let i = 0; i < 4; i++) {
      const px = 178 + i * 14;
      const active = i === page;
      ctx.fillStyle = active ? '#FFFFFF' : 'rgba(255,255,255,0.28)';
      ctx.fillRect(px, 5, 10, 7);
      if (active) {
        ctx.fillStyle = palettes.topAccent;
        ctx.fillRect(px + 2, 7, 6, 3);
      }
    }

    // Left Column (0..86px): Pokémon Portrait Box + Name + Lv
    ctx.fillStyle = palettes.leftBg;
    ctx.fillRect(0, 19, 86, 141);
    ctx.fillStyle = palettes.border;
    ctx.fillRect(86, 19, 1, 141);

    // Nameplate
    ctx.fillStyle = palettes.panelHeader;
    ctx.fillRect(4, 23, 78, 22);
    const monName = isES ? preset.nameEs : preset.nameEn;
    drawGbaText(ctx, monName, 8, 26, '#FFFFFF', '#000000', 8);
    const lvLabel = preset.isEgg ? (isES ? 'HUEVO' : 'EGG') : `Lv${level}`;
    drawGbaText(ctx, lvLabel, 8, 35, '#DDE6F5', '#000000', 7);
    if (!preset.isEgg) {
      drawGbaText(ctx, `#${String(preset.dexId).padStart(3, '0')}`, 78, 35, '#C0CEE5', '#000000', 7, 'right');
    }

    // Sprite viewport box
    ctx.fillStyle = visualTheme === 'vanilla-ruby' ? '#FFFFFF' : '#111620';
    ctx.fillRect(6, 49, 74, 58);
    ctx.strokeStyle = palettes.border;
    ctx.lineWidth = 1;
    ctx.strokeRect(6.5, 49.5, 73, 57);

    drawPixelPokemonArt(
      ctx,
      presetIdx,
      preset.primaryColor,
      preset.secondaryColor,
      preset.accentColor
    );

    // Bottom Left Metadata (Nature + Hidden Power / Egg cycles)
    ctx.fillStyle = palettes.panelHeader;
    ctx.fillRect(4, 111, 78, 44);

    if (preset.isEgg) {
      drawGbaText(ctx, isES ? 'CICLOS:' : 'STEPS:', 8, 115, '#CBD5E1', '#000', 7);
      drawGbaText(ctx, '2560', 8, 126, '#F5C451', '#000', 8);
      drawGbaText(ctx, isES ? 'ECLOSIÓN' : 'TO HATCH', 8, 139, '#94A3B8', '#000', 7);
    } else {
      const natLabel = isES ? nature.nameEs.toUpperCase() : nature.nameEn.toUpperCase();
      drawGbaText(ctx, isES ? 'NATURALEZA' : 'NATURE', 8, 114, '#B0BDD4', '#000', 6);
      drawGbaText(ctx, natLabel, 8, 122, '#FFFFFF', '#000', 8);

      if (enableHiddenPower) {
        drawGbaText(ctx, isES ? 'P. OCULTO' : 'HID. PWR', 8, 134, '#B0BDD4', '#000', 6);
        const hpName = isES ? hiddenPower.typeEs : hiddenPower.typeEn;
        ctx.fillStyle = hiddenPower.color;
        ctx.fillRect(8, 143, 52, 9);
        drawGbaText(ctx, hpName.slice(0, 7), 10, 144, '#FFFFFF', '#000', 6);
        drawGbaText(ctx, `${hiddenPower.power}`, 79, 144, '#F5C451', '#000', 7, 'right');
      }
    }

    // Right Content Viewport (87..240px)
    const rx = 91;

    if (showingEvIv) {
      // Acimut EV / IV / BS Screen adapted to Pokémon Ruby
      if (preset.isEgg && enableEggCensor) {
        ctx.fillStyle = palettes.panelHeader;
        ctx.fillRect(rx, 24, 144, 16);
        drawGbaText(
          ctx,
          isES ? 'DATOS OCULTOS (HUEVO)' : 'EGG DATA CENSORED',
          rx + 6,
          28,
          '#FFFFFF',
          '#000',
          7
        );

        drawGbaText(
          ctx,
          isES ? 'IVs / EVs protegidos' : 'IVs / EVs hidden',
          rx + 8,
          56,
          palettes.textMain,
          palettes.textShadow,
          8
        );
        drawGbaText(
          ctx,
          isES ? 'hasta que eclosione.' : 'until Pokémon hatches.',
          rx + 8,
          68,
          palettes.textMuted,
          palettes.textShadow,
          7
        );
        drawGbaText(
          ctx,
          isES ? 'FLAG: MON_DATA_IS_EGG' : 'FLAG: MON_DATA_IS_EGG',
          rx + 8,
          92,
          palettes.maxGold,
          palettes.textShadow,
          7
        );
      } else {
        // Table Header Bar
        ctx.fillStyle = palettes.panelHeader;
        ctx.fillRect(rx, 23, 144, 14);
        drawGbaText(ctx, isES ? 'STAT' : 'STAT', rx + 4, 26, '#FFFFFF', '#000', 7);
        if (enableBaseStats) {
          drawGbaText(ctx, 'BS', rx + 52, 26, '#CBD5E1', '#000', 7, 'right');
        }
        drawGbaText(ctx, 'IV', rx + 82, 26, '#CBD5E1', '#000', 7, 'right');
        drawGbaText(ctx, 'EV', rx + 114, 26, '#CBD5E1', '#000', 7, 'right');
        drawGbaText(ctx, isES ? 'BAR' : 'BAR', rx + 140, 26, '#CBD5E1', '#000', 7, 'right');

        // 6 Stat Rows
        STAT_KEYS.forEach((key, i) => {
          const y = 39 + i * 16;
          if (i % 2 === 1) {
            ctx.fillStyle = palettes.rowAlt;
            ctx.fillRect(rx, y - 1, 144, 15);
          }

          let labelColor = palettes.textMain;
          if (enableNatureColors) {
            if (nature.up === key) labelColor = palettes.boost;
            else if (nature.down === key) labelColor = palettes.drop;
          }

          const statName = STAT_LABELS[target][key];
          const arrow =
            enableNatureColors && nature.up === key
              ? '+'
              : enableNatureColors && nature.down === key
              ? '-'
              : '';

          drawGbaText(ctx, `${statName}${arrow}`, rx + 4, y + 3, labelColor, palettes.textShadow, 7);

          if (enableBaseStats) {
            drawGbaText(
              ctx,
              String(preset.baseStats[key]),
              rx + 52,
              y + 3,
              palettes.textMuted,
              palettes.textShadow,
              7,
              'right'
            );
          }

          const ivVal = ivs[key];
          const ivColor = ivVal === 31 ? palettes.maxGold : labelColor;
          drawGbaText(ctx, String(ivVal), rx + 82, y + 3, ivColor, palettes.textShadow, 8, 'right');

          const evVal = evs[key];
          const evColor = evVal >= 252 ? palettes.maxGold : palettes.textMain;
          drawGbaText(ctx, String(evVal), rx + 114, y + 3, evColor, palettes.textShadow, 8, 'right');

          // Mini GBA Tile Progress Bars (IV top 3px, EV bottom 3px)
          const bx = rx + 119;
          const bw = 22;
          ctx.fillStyle = 'rgba(0,0,0,0.45)';
          ctx.fillRect(bx, y + 2, bw, 4);
          ctx.fillRect(bx, y + 8, bw, 4);

          ctx.fillStyle = ivVal === 31 ? palettes.maxGold : '#4CC9F0';
          ctx.fillRect(bx, y + 2, Math.round((ivVal / 31) * bw), 4);

          ctx.fillStyle = evVal >= 252 ? palettes.maxGold : '#43AA8B';
          ctx.fillRect(bx, y + 8, Math.round((evVal / 252) * bw), 4);
        });

        // Footer Totals Bar
        ctx.fillStyle = palettes.panelHeader;
        ctx.fillRect(rx, 137, 144, 18);
        drawGbaText(
          ctx,
          `IV:${totalIvs}/186`,
          rx + 4,
          142,
          '#DDE6F5',
          '#000',
          7
        );
        drawGbaText(
          ctx,
          `EV:${totalEvs}/510`,
          rx + 140,
          142,
          totalEvs >= 510 ? palettes.maxGold : '#FFFFFF',
          '#000',
          7,
          'right'
        );
      }
    } else if (page === 1) {
      // Standard Ruby Skills / Stats Page
      ctx.fillStyle = palettes.panelHeader;
      ctx.fillRect(rx, 23, 144, 14);
      drawGbaText(
        ctx,
        isES ? 'ESTADÍSTICAS ACTUALES' : 'CURRENT STATS',
        rx + 4,
        26,
        '#FFFFFF',
        '#000',
        7
      );

      STAT_KEYS.forEach((key, i) => {
        const y = 40 + i * 15;
        if (i % 2 === 1) {
          ctx.fillStyle = palettes.rowAlt;
          ctx.fillRect(rx, y - 1, 144, 14);
        }
        let labelColor = palettes.textMain;
        if (enableNatureColors) {
          if (nature.up === key) labelColor = palettes.boost;
          else if (nature.down === key) labelColor = palettes.drop;
        }
        drawGbaText(ctx, STAT_LABELS[target][key], rx + 6, y + 2, labelColor, palettes.textShadow, 8);
        const valText =
          key === 'hp' ? `${calcStats.hp}/${calcStats.hp}` : String(calcStats[key]);
        drawGbaText(ctx, valText, rx + 138, y + 2, palettes.textMain, palettes.textShadow, 8, 'right');
      });

      ctx.fillStyle = palettes.panelHeader;
      ctx.fillRect(rx, 137, 144, 18);
      drawGbaText(
        ctx,
        integrationMode === 'summary-toggle'
          ? isES
            ? '[SELECT/L] VER EV/IV'
            : '[SELECT/L] SHOW EV/IV'
          : isES
          ? '[DER] PÁGINA EV/IV'
          : '[RIGHT] EV/IV PAGE',
        rx + 6,
        142,
        palettes.maxGold,
        '#000',
        7
      );
    } else if (page === 0) {
      // Info Page
      ctx.fillStyle = palettes.panelHeader;
      ctx.fillRect(rx, 23, 144, 14);
      drawGbaText(ctx, isES ? 'PERFIL DEL ENTRENADOR' : 'TRAINER MEMO', rx + 4, 26, '#FFFFFF', '#000', 7);

      const lines = isES
        ? [
            `EO: BRENDAN  ID: 48219`,
            `TIPO: ${preset.typesEs.filter(Boolean).join(' / ')}`,
            `ROM: RUBÍ ESPAÑOL (AXVS)`,
            `HOOK: ${integrationMode === 'summary-toggle' ? 'SELECT/L' : 'PÁG. #3'}`,
            `MOTOR: pokeruby text.c`,
          ]
        : [
            `OT: BRENDAN  ID: 48219`,
            `TYPE: ${preset.typesEn.filter(Boolean).join(' / ')}`,
            `ROM: RUBY ENGLISH (AXVE)`,
            `HOOK: ${integrationMode === 'summary-toggle' ? 'SELECT/L' : 'PAGE #3'}`,
            `ENGINE: pokeruby text.c`,
          ];

      lines.forEach((line, idx) => {
        drawGbaText(ctx, line, rx + 6, 44 + idx * 18, palettes.textMain, palettes.textShadow, 7);
      });
    } else {
      // Page 3: Moves
      ctx.fillStyle = palettes.panelHeader;
      ctx.fillRect(rx, 23, 144, 14);
      drawGbaText(ctx, isES ? 'MOVIMIENTOS CONOCIDOS' : 'BATTLE MOVES', rx + 4, 26, '#FFFFFF', '#000', 7);

      const moves = isES ? preset.movesEs : preset.movesEn;
      moves.forEach((mv, idx) => {
        const y = 42 + idx * 24;
        ctx.fillStyle = palettes.rowAlt;
        ctx.fillRect(rx, y, 144, 20);
        drawGbaText(ctx, mv, rx + 6, y + 6, palettes.textMain, palettes.textShadow, 8);
        drawGbaText(ctx, 'PP 15/15', rx + 138, y + 7, palettes.textMuted, palettes.textShadow, 6, 'right');
      });
    }

    // Subtle optional GBA LCD pixel grid
    if (scanlines) {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.14)';
      for (let y = 0; y < 160; y += 2) {
        ctx.fillRect(0, y, 240, 1);
      }
    }
  }, [
    target,
    visualTheme,
    page,
    selectToggleActive,
    integrationMode,
    presetIdx,
    preset,
    level,
    nature,
    ivs,
    evs,
    totalEvs,
    totalIvs,
    calcStats,
    hiddenPower,
    enableNatureColors,
    enableHiddenPower,
    enableEggCensor,
    enableBaseStats,
    scanlines,
    isES,
  ]);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Left: Hardware GBA 240x160 Bezel & Live Controls */}
      <div className="xl:col-span-7 bg-[#131820] border border-[#232B38] rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-lg font-semibold text-white">
              Simulador GBA 240×160 — Menú de Resumen
            </h2>
            <p className="text-xs text-[#8E9BB0] mt-0.5">
              Vista previa pixel-a-pixel del sistema Acimut adaptado a Pokémon Ruby ({target})
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-[#0C0F14] border border-[#232B38] rounded-lg">
            <button
              onClick={() => onTargetChange('AXVS')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                target === 'AXVS'
                  ? 'bg-[#D92D4B] text-white'
                  : 'text-[#9BA8BE] hover:text-white'
              }`}
            >
              AXVS (ES)
            </button>
            <button
              onClick={() => onTargetChange('AXVE')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                target === 'AXVE'
                  ? 'bg-[#D92D4B] text-white'
                  : 'text-[#9BA8BE] hover:text-white'
              }`}
            >
              AXVE (EN)
            </button>
          </div>
        </div>

        {/* GBA SP Matte Casing */}
        <div className="bg-[#090C11] border border-[#2A3446] rounded-lg p-4">
          <div className="relative w-full aspect-[3/2] bg-black rounded overflow-hidden border border-[#1E2634]">
            <canvas
              ref={canvasRef}
              width={240}
              height={160}
              className="gba-pixel-canvas w-full h-full block"
            />
          </div>

          {/* Interactive GBA Controls Bar */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#1D2432]">
            <div className="flex items-center gap-2">
              <button
                onClick={() => cyclePage(-1)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-[#18202C] hover:bg-[#232E40] text-white border border-[#2E3A4E] rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                D-Pad Izq
              </button>
              <button
                onClick={() => cyclePage(1)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-[#18202C] hover:bg-[#232E40] text-white border border-[#2E3A4E] rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                D-Pad Der
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
              {integrationMode === 'summary-toggle' && (
                <button
                  onClick={() => {
                    setPage(1);
                    setSelectToggleActive((v) => !v);
                  }}
                  className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    selectToggleActive && page === 1
                      ? 'bg-[#D92D4B]/20 border-[#D92D4B] text-[#FF859A]'
                      : 'bg-[#18202C] border-[#2E3A4E] text-[#CBD5E1] hover:text-white'
                  }`}
                >
                  SELECT / L: {selectToggleActive ? 'EV/IV' : 'Stats'}
                </button>
              )}
            </div>

            <div className="flex items-center gap-3 text-xs text-[#8E9BB0]">
              <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={scanlines}
                  onChange={(e) => setScanlines(e.target.checked)}
                  className="accent-[#D92D4B] rounded"
                />
                <span>Rejilla LCD</span>
              </label>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">240×160 · 15-bit BGR</span>
            </div>
          </div>
        </div>

        {/* Theme Switcher Strip */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs font-medium text-[#9BA8BE]">Tema de interfaz inyectada</span>
          <div className="flex items-center gap-1 p-1 bg-[#0C0F14] border border-[#232B38] rounded-lg">
            {(
              [
                ['bw-dark', 'Acimut BW Oscuro'],
                ['ruby-crimson', 'Ruby Carmesí'],
                ['vanilla-ruby', 'Ruby Clásico'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                onClick={() => onVisualThemeChange(id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  visualTheme === id
                    ? 'bg-[#1F2736] text-white'
                    : 'text-[#8E9BB0] hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Right: Live Struct Pokemon Editor (Tests IV/EV/Nature/HP/Egg behavior) */}
      <div className="xl:col-span-5 bg-[#131820] border border-[#232B38] rounded-xl p-5">
        <div className="flex items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-[#D92D4B]" />
            <h3 className="text-base font-semibold text-white">
              Datos de prueba (struct Pokemon)
            </h3>
          </div>
          <button
            onClick={resetCompetitiveSpread}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#CBD5E1] hover:text-white bg-[#1A212D] border border-[#2A3446] rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Spread 31/252
          </button>
        </div>

        {/* Species, Level, Nature */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-5">
          <div>
            <label className="block text-xs text-[#8E9BB0] mb-1">Especie</label>
            <select
              value={presetIdx}
              onChange={(e) => setPresetIdx(Number(e.target.value))}
              className="w-full bg-[#0C0F14] border border-[#283244] rounded-lg px-2.5 py-2 text-xs text-white focus:outline-none focus:border-[#D92D4B]"
            >
              {HOENN_PRESETS.map((sp, i) => (
                <option key={sp.nameEn} value={i}>
                  {sp.isEgg ? 'Huevo (Test Censura)' : `${sp.nameEs} (#${sp.dexId})`}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs text-[#8E9BB0] mb-1">Naturaleza</label>
            <select
              value={natureId}
              onChange={(e) => setNatureId(Number(e.target.value))}
              className="w-full bg-[#0C0F14] border border-[#283244] rounded-lg px-2.5 py-2 text-xs text-white focus:outline-none focus:border-[#D92D4B]"
            >
              {GEN3_NATURES.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.nameEs} ({n.nameEn})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs text-[#8E9BB0] mb-1">
              Nivel: <span className="font-mono text-white tabular-nums">{level}</span>
            </label>
            <input
              type="range"
              min={1}
              max={100}
              value={level}
              onChange={(e) => setLevel(Number(e.target.value))}
              className="w-full mt-2 accent-[#D92D4B]"
            />
          </div>
        </div>

        {/* IV & EV Sliders Table */}
        <div className="border-t border-[#232B38] pt-4">
          <div className="grid grid-cols-12 text-xs text-[#8E9BB0] pb-2 font-medium">
            <div className="col-span-2">Stat</div>
            <div className="col-span-4">IV (0–31)</div>
            <div className="col-span-4">EV (0–252)</div>
            <div className="col-span-2 text-right">Final</div>
          </div>

          <div className="divide-y divide-[#1D2432]">
            {STAT_KEYS.map((key) => {
              const isUp = nature.up === key;
              const isDown = nature.down === key;
              return (
                <div key={key} className="grid grid-cols-12 items-center gap-2 py-2 text-xs">
                  <div className="col-span-2 font-mono font-medium">
                    <span
                      className={
                        isUp
                          ? 'text-[#FF6B7E]'
                          : isDown
                          ? 'text-[#6AB8FF]'
                          : 'text-[#DCE3F0]'
                      }
                    >
                      {STAT_LABELS[target][key]}
                      {isUp ? '+' : isDown ? '-' : ''}
                    </span>
                  </div>

                  <div className="col-span-4 flex items-center gap-2">
                    <input
                      type="range"
                      min={0}
                      max={31}
                      value={ivs[key]}
                      onChange={(e) => handleIvChange(key, Number(e.target.value))}
                      className="w-full accent-[#4CC9F0]"
                    />
                    <span className="font-mono tabular-nums w-6 text-right text-[#E6ECF5]">
                      {ivs[key]}
                    </span>
                  </div>

                  <div className="col-span-4 flex items-center gap-2">
                    <input
                      type="range"
                      min={0}
                      max={252}
                      step={4}
                      value={evs[key]}
                      onChange={(e) => handleEvChange(key, Number(e.target.value))}
                      className="w-full accent-[#43AA8B]"
                    />
                    <span className="font-mono tabular-nums w-8 text-right text-[#E6ECF5]">
                      {evs[key]}
                    </span>
                  </div>

                  <div className="col-span-2 text-right font-mono tabular-nums text-[#9BA8BE]">
                    {preset.isEgg ? '---' : calcStats[key]}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Summary Quantitative Strip */}
        <div className="mt-4 pt-3 border-t border-[#232B38] flex flex-wrap items-center justify-between gap-2 text-xs text-[#9BA8BE]">
          <div className="font-mono tabular-nums">
            Total EVs:{' '}
            <span className={totalEvs >= 510 ? 'text-[#F5C451] font-semibold' : 'text-white'}>
              {totalEvs}/510
            </span>
          </div>
          <span aria-hidden="true">·</span>
          <div className="font-mono tabular-nums">
            Total IVs: <span className="text-white">{totalIvs}/186</span>
          </div>
          <span aria-hidden="true">·</span>
          <div className="font-mono tabular-nums">
            Poder Oculto:{' '}
            <span className="text-white">
              {isES ? hiddenPower.typeEs : hiddenPower.typeEn} ({hiddenPower.power})
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
