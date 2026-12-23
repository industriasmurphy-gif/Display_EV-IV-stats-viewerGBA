import React, { useEffect, useRef, useState } from 'react';
import { RubyTargetId } from '../lib/gbaRomEngine';
import { UI_COPY, UiLang } from '../lib/i18n';

export type NativePreviewView = 'page2' | 'window' | 'egg';

interface CompactGbaPreviewProps {
  target: RubyTargetId;
  uiLang?: UiLang;
}

function drawText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string,
  shadow?: string,
  size = 8,
  align: CanvasTextAlign = 'left'
) {
  ctx.font = `bold ${size}px "JetBrains Mono", monospace`;
  ctx.textBaseline = 'top';
  ctx.textAlign = align;
  if (shadow) {
    ctx.fillStyle = shadow;
    ctx.fillText(text, Math.round(x) + 1, Math.round(y) + 1);
  }
  ctx.fillStyle = color;
  ctx.fillText(text, Math.round(x), Math.round(y));
}

function drawTorchicSprite(ctx: CanvasRenderingContext2D, cx: number, cy: number) {
  ctx.fillStyle = '#E85828';
  ctx.fillRect(cx - 8, cy - 16, 16, 14);
  ctx.fillRect(cx - 10, cy - 2, 20, 16);
  ctx.fillStyle = '#F8B820';
  ctx.fillRect(cx - 4, cy - 23, 8, 7);
  ctx.fillRect(cx - 10, cy + 2, 20, 8);
  ctx.fillStyle = '#181818';
  ctx.fillRect(cx - 5, cy - 11, 3, 3);
  ctx.fillStyle = '#F8D860';
  ctx.fillRect(cx - 11, cy - 8, 4, 3);
  ctx.fillStyle = '#D89030';
  ctx.fillRect(cx - 5, cy + 14, 3, 7);
  ctx.fillRect(cx + 2, cy + 14, 3, 7);
}

function drawEggSprite(ctx: CanvasRenderingContext2D, cx: number, cy: number) {
  ctx.fillStyle = '#485040';
  ctx.fillRect(cx - 10, cy - 12, 20, 26);
  ctx.fillRect(cx - 8, cy - 15, 16, 32);
  ctx.fillRect(cx - 12, cy - 7, 24, 18);
  ctx.fillStyle = '#F0E8C8';
  ctx.fillRect(cx - 9, cy - 11, 18, 24);
  ctx.fillRect(cx - 7, cy - 14, 14, 30);
  ctx.fillRect(cx - 11, cy - 6, 22, 16);
  ctx.fillStyle = '#D8CEAA';
  ctx.fillRect(cx - 9, cy + 5, 18, 8);
  ctx.fillStyle = '#88B858';
  ctx.fillRect(cx - 7, cy - 6, 5, 5);
  ctx.fillRect(cx + 3, cy - 1, 6, 5);
  ctx.fillRect(cx - 3, cy + 6, 5, 4);
}

function drawPokeballIcon(ctx: CanvasRenderingContext2D, x: number, y: number) {
  ctx.fillStyle = '#202428';
  ctx.fillRect(x + 2, y, 8, 12);
  ctx.fillRect(x, y + 2, 12, 8);
  ctx.fillStyle = '#D83838';
  ctx.fillRect(x + 2, y + 1, 8, 4);
  ctx.fillRect(x + 1, y + 2, 10, 3);
  ctx.fillStyle = '#F8F8F8';
  ctx.fillRect(x + 2, y + 7, 8, 4);
  ctx.fillRect(x + 1, y + 7, 10, 3);
  ctx.fillStyle = '#202428';
  ctx.fillRect(x + 1, y + 5, 10, 2);
  ctx.fillStyle = '#F8F8F8';
  ctx.fillRect(x + 5, y + 5, 2, 2);
}

export const CompactGbaPreview: React.FC<CompactGbaPreviewProps> = ({
  target,
  uiLang = 'es',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [view, setView] = useState<NativePreviewView>('window');
  const isES = target === 'AXVS' || target === 'AXPS';
  const tabs = UI_COPY[uiLang].previewTabs;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;

    if (view === 'page2') {
      ctx.fillStyle = '#506858';
      ctx.fillRect(0, 0, 240, 16);
      ctx.fillStyle = '#708868';
      ctx.fillRect(0, 0, 146, 16);
      drawText(ctx, isES ? 'HABIL. POKÉMON' : 'POKEMON SKILLS', 4, 4, '#FFFFFF', '#304030', 8);
      [98, 110, 122, 134].forEach((dx, idx) => {
        ctx.fillStyle = idx === 1 ? '#FFFFFF' : '#384438';
        ctx.fillRect(dx, 6, 5, 5);
      });
      drawText(ctx, '(A) EV-IV', 168, 4, '#FFFFFF', '#283028', 8);

      ctx.fillStyle = '#B8A8E8';
      ctx.fillRect(0, 16, 88, 144);
      ctx.fillStyle = '#706098';
      ctx.fillRect(86, 16, 2, 144);
      drawText(ctx, 'Nº 004', 5, 20, '#FFFFFF', '#584880', 8);

      ctx.fillStyle = '#F8F8F8';
      ctx.fillRect(6, 34, 72, 60);
      ctx.fillStyle = '#E4E4F0';
      for (let sy = 36; sy < 94; sy += 4) {
        ctx.fillRect(6, sy, 72, 2);
      }
      drawTorchicSprite(ctx, 42, 66);
      drawPokeballIcon(ctx, 4, 134);

      drawText(ctx, 'TORCHIC', 6, 104, '#FFFFFF', '#584880', 8);
      drawText(ctx, '/TORCHIC', 6, 116, '#FFFFFF', '#584880', 8);
      drawText(ctx, isES ? 'Nv5' : 'Lv5', 22, 136, '#FFFFFF', '#584880', 8);

      ctx.fillStyle = '#287878';
      ctx.fillRect(88, 16, 152, 144);

      ctx.fillStyle = '#D8B028';
      ctx.fillRect(92, 20, 66, 10);
      ctx.fillRect(166, 20, 66, 10);
      drawText(ctx, isES ? 'OBJETO' : 'ITEM', 96, 21, '#FFFFFF', '#685010', 7);
      drawText(ctx, isES ? 'CINTAS' : 'RIBBONS', 170, 21, '#FFFFFF', '#685010', 7);

      ctx.fillStyle = '#F8F8F0';
      ctx.fillRect(90, 30, 70, 15);
      ctx.fillRect(164, 30, 70, 15);
      drawText(ctx, isES ? 'NO TIENE' : 'NONE', 93, 34, '#282828', undefined, 7);
      drawText(ctx, isES ? 'NO TIENE' : 'NONE', 167, 34, '#282828', undefined, 7);

      ctx.fillStyle = '#D8B028';
      ctx.fillRect(92, 48, 74, 10);
      drawText(ctx, isES ? 'CARACTERÍS.' : 'STATS', 95, 49, '#FFFFFF', '#685010', 7);

      ctx.fillStyle = '#78D8A8';
      ctx.fillRect(89, 58, 146, 52);
      ctx.fillStyle = '#F8F8F0';
      ctx.fillRect(132, 60, 34, 48);
      ctx.fillRect(204, 60, 29, 48);

      drawText(ctx, isES ? 'PS' : 'HP', 104, 62, '#FFFFFF', '#387858', 7);
      drawText(ctx, isES ? 'ATAQUE' : 'ATTACK', 91, 78, '#FFFFFF', '#387858', 7);
      drawText(ctx, isES ? 'DEFENSA' : 'DEFENSE', 91, 94, '#FFFFFF', '#387858', 7);
      drawText(ctx, '21/21', 165, 63, '#202020', undefined, 7, 'right');
      drawText(ctx, '11', 162, 78, '#202020', undefined, 8, 'right');
      drawText(ctx, '9', 162, 94, '#202020', undefined, 8, 'right');

      drawText(ctx, isES ? 'AT.ESP' : 'SP.ATK', 168, 62, '#FFFFFF', '#387858', 7);
      drawText(ctx, isES ? 'DF.ESP' : 'SP.DEF', 168, 78, '#FFFFFF', '#387858', 7);
      drawText(ctx, isES ? 'VELOC.' : 'SPEED', 168, 94, '#FFFFFF', '#387858', 7);
      drawText(ctx, '12', 231, 62, '#202020', undefined, 8, 'right');
      drawText(ctx, '9', 231, 78, '#202020', undefined, 8, 'right');
      drawText(ctx, '11', 231, 94, '#202020', undefined, 8, 'right');

      ctx.fillStyle = '#D8B028';
      ctx.fillRect(92, 112, 72, 10);
      drawText(ctx, isES ? 'EXPERIENCIA' : 'EXP. POINTS', 95, 113, '#FFFFFF', '#685010', 7);

      ctx.fillStyle = '#78D8A8';
      ctx.fillRect(89, 122, 146, 28);
      ctx.fillStyle = '#F8F8F0';
      ctx.fillRect(166, 124, 67, 24);
      drawText(ctx, isES ? 'PUNTOS EXP.' : 'EXP. POINTS', 92, 126, '#FFFFFF', '#387858', 7);
      drawText(ctx, isES ? 'SIG. NIVEL' : 'NEXT LV.', 92, 138, '#FFFFFF', '#387858', 7);
      drawText(ctx, '135', 230, 126, '#202020', undefined, 8, 'right');
      drawText(ctx, '44', 230, 138, '#202020', undefined, 8, 'right');
    } else {
      const isEggView = view === 'egg';
      // Native Ruby Summary palette colors observed on real hardware:
      // 0x02 = Ruby Teal (#0084B5), 0x0E = Slate Gray (#687078), 0x0D = Pure White (#F8F8F8)
      const TEAL = '#0084B5';
      const SLATE = '#6C747C';
      const WHITE = '#F8F8F8';
      const TEAL_TXT = '#0074A4';
      const SOFT_SH = '#D4DCE4';

      // Row 0 (Y=0..1): Full-width 240px Teal Title Bar
      ctx.fillStyle = TEAL;
      ctx.fillRect(0, 0, 240, 16);
      drawText(ctx, isES ? 'POKÉMON EV-IV' : 'POKEMON EV-IV', 6, 4, WHITE, '#384858', 8);
      drawText(ctx, isES ? '(B) SALIR' : '(B) BACK', 172, 4, WHITE, '#384858', 8);

      // Row 1 (Y=2..3): Full-width 240px Slate Sub-header Bar
      ctx.fillStyle = SLATE;
      ctx.fillRect(0, 16, 240, 16);
      drawText(ctx, isEggView ? (isES ? 'HUEVO' : 'EGG') : 'TORCHIC', 6, 20, WHITE, '#005A80', 8);
      drawText(ctx, 'BS', 152, 20, WHITE, '#005A80', 8, 'right');
      drawText(ctx, 'EV', 188, 20, WHITE, '#005A80', 8, 'right');
      drawText(ctx, 'IV', 224, 20, WHITE, '#005A80', 8, 'right');

      // Rows 2..5 (Y=4..11): Left framed pure white sprite box (X=4..80) + Slate divider (X=80..84) + Right pure white table (X=84..240)
      ctx.fillStyle = SLATE;
      ctx.fillRect(0, 32, 84, 96);
      ctx.fillStyle = WHITE;
      ctx.fillRect(4, 32, 76, 64);
      ctx.fillRect(84, 32, 156, 96);

      // Real native OBJ sprite rendered cleanly inside the white card!
      if (isEggView) {
        drawEggSprite(ctx, 42, 64);
        drawText(ctx, isES ? 'PASOS:' : 'STEPS:', 6, 100, WHITE, '#005A80', 8);
        drawText(ctx, '5355', 6, 116, WHITE, '#005A80', 8);
      } else {
        drawTorchicSprite(ctx, 42, 64);
        drawText(ctx, isES ? 'AGITADA' : 'IMPISH', 6, 100, WHITE, '#005A80', 8);
        drawText(ctx, isES ? 'FEL:100%' : 'HAP:100%', 6, 116, WHITE, '#005A80', 8);
      }

      const statRows = isES
        ? [
            ['PS', '45', '0', '21'],
            ['ATQ', '60', '0', '6'],
            ['DEF+', '40', '0', '4'],
            ['AT.E-', '70', '0', '24'],
            ['DF.E', '50', '0', '12'],
            ['VEL', '45', '0', '17'],
          ]
        : [
            ['HP', '45', '0', '21'],
            ['ATK', '60', '0', '6'],
            ['DEF+', '40', '0', '4'],
            ['SPA-', '70', '0', '24'],
            ['SPD', '50', '0', '12'],
            ['SPE', '45', '0', '17'],
          ];

      statRows.forEach(([lbl, bs, ev, iv], idx) => {
        const py = 36 + idx * 16;
        const cleanLbl = isEggView ? lbl.replace(/[+-]/g, '') : lbl;
        drawText(ctx, cleanLbl, 88, py, TEAL_TXT, SOFT_SH, 8);
        drawText(ctx, isEggView ? '?' : bs, 152, py, TEAL_TXT, SOFT_SH, 8, 'right');
        drawText(ctx, isEggView ? '?' : ev, 188, py, TEAL_TXT, SOFT_SH, 8, 'right');
        drawText(ctx, isEggView ? '?' : iv, 224, py, TEAL_TXT, SOFT_SH, 8, 'right');
      });

      // Row 8 (Y=16..17): Full-width 240px Slate TOTAL Bar (left clear for Poké Ball OBJ)
      ctx.fillStyle = SLATE;
      ctx.fillRect(0, 128, 240, 16);
      if (!isEggView) {
        drawPokeballIcon(ctx, 4, 134);
      }
      drawText(ctx, 'TOTAL', 88, 132, WHITE, '#005A80', 8);
      drawText(ctx, isEggView ? '?' : '310', 152, 132, WHITE, '#005A80', 8, 'right');
      drawText(ctx, isEggView ? '?' : '0', 188, 132, WHITE, '#005A80', 8, 'right');
      drawText(ctx, isEggView ? '?' : '84', 224, 132, WHITE, '#005A80', 8, 'right');

      // Row 9 (Y=18..19): Full-width 240px Teal Hidden Power Footer Bar
      ctx.fillStyle = TEAL;
      ctx.fillRect(0, 144, 240, 16);
      if (isEggView) {
        drawText(ctx, isES ? 'PODER OCULTO: ?' : 'HIDDEN POWER: ?', 24, 148, WHITE, '#384858', 8);
      } else {
        drawText(ctx, isES ? 'PODER OCULTO: LUCHA' : 'HIDDEN POWER: FIGHT', 24, 148, WHITE, '#384858', 8);
        drawText(ctx, isES ? 'POT:63' : 'PWR:63', 182, 148, WHITE, '#384858', 8);
      }
    }
  }, [target, isES, view]);

  return (
    <div className="space-y-3">
      <div className="bg-[#090C11] border border-[#252E3E] rounded-lg p-3">
        <div className="w-full aspect-[3/2] bg-black rounded overflow-hidden border border-[#1E2634]">
          <canvas
            ref={canvasRef}
            width={240}
            height={160}
            className="gba-pixel-canvas w-full h-full block"
          />
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <button
          onClick={() => setView('page2')}
          className={`px-2 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
            view === 'page2'
              ? 'bg-[#D92D4B] border-[#D92D4B] text-white'
              : 'bg-[#121720] border-[#252E3E] text-[#9BA8BE] hover:text-white'
          }`}
        >
          {tabs.page2}
        </button>
        <button
          onClick={() => setView('window')}
          className={`px-2 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
            view === 'window'
              ? 'bg-[#D92D4B] border-[#D92D4B] text-white'
              : 'bg-[#121720] border-[#252E3E] text-[#9BA8BE] hover:text-white'
          }`}
        >
          {tabs.pokemon}
        </button>
        <button
          onClick={() => setView('egg')}
          className={`px-2 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
            view === 'egg'
              ? 'bg-[#D92D4B] border-[#D92D4B] text-white'
              : 'bg-[#121720] border-[#252E3E] text-[#9BA8BE] hover:text-white'
          }`}
        >
          {tabs.egg}
        </button>
      </div>
    </div>
  );
};
