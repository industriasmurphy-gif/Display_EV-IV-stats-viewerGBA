import React, { useEffect, useRef, useState } from 'react';
import { LeafGreenTargetId } from '../lib/leafGreenRomEngine';
import { UI_COPY, UiLang } from '../lib/i18n';

export type LeafGreenPreviewView = 'page2' | 'window' | 'egg';

interface LeafGreenPreviewProps {
  target: LeafGreenTargetId;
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

function drawBulbasaurSprite(ctx: CanvasRenderingContext2D, cx: number, cy: number) {
  // Bulb on back
  ctx.fillStyle = '#2E8B57';
  ctx.fillRect(cx - 4, cy - 19, 14, 11);
  ctx.fillStyle = '#3CB371';
  ctx.fillRect(cx - 2, cy - 22, 10, 8);
  // Teal body & head
  ctx.fillStyle = '#48B8A8';
  ctx.fillRect(cx - 12, cy - 10, 22, 16);
  ctx.fillRect(cx - 14, cy - 7, 10, 11);
  // Darker teal spots
  ctx.fillStyle = '#227068';
  ctx.fillRect(cx - 2, cy - 6, 4, 4);
  ctx.fillRect(cx + 4, cy - 2, 4, 4);
  // Red eye
  ctx.fillStyle = '#D93838';
  ctx.fillRect(cx - 11, cy - 4, 3, 3);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(cx - 11, cy - 4, 1, 1);
  // Legs
  ctx.fillStyle = '#389E90';
  ctx.fillRect(cx - 10, cy + 6, 5, 7);
  ctx.fillRect(cx + 3, cy + 6, 5, 7);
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

export const LeafGreenPreview: React.FC<LeafGreenPreviewProps> = ({
  target,
  uiLang = 'es',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [view, setView] = useState<LeafGreenPreviewView>('window');
  const isES = target === 'BPGS';
  const tabs = UI_COPY[uiLang].previewTabs;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;

    if (view === 'page2') {
      // Authentic FRLG Summary Screen Page 2 (Skills) Palette
      ctx.fillStyle = '#2B7A58';
      ctx.fillRect(0, 0, 240, 16);
      ctx.fillStyle = '#389E70';
      ctx.fillRect(0, 0, 146, 16);
      drawText(ctx, isES ? 'HABIL. POKÉMON' : 'POKEMON SKILLS', 4, 4, '#FFFFFF', '#1B4D36', 8);
      [104, 116, 128].forEach((dx, idx) => {
        ctx.fillStyle = idx === 1 ? '#FFFFFF' : '#1E543C';
        ctx.fillRect(dx, 6, 5, 5);
      });
      drawText(ctx, '(A) EV-IV', 168, 4, '#FFFFFF', '#1B4D36', 8);

      // Left Kanto Card
      ctx.fillStyle = '#88C8A0';
      ctx.fillRect(0, 16, 100, 144);
      ctx.fillStyle = '#488868';
      ctx.fillRect(98, 16, 2, 144);
      drawText(ctx, isES ? 'Nv5  BULBASAUR' : 'Lv5  BULBASAUR', 5, 20, '#FFFFFF', '#2C5C44', 7);

      ctx.fillStyle = '#F8FAF8';
      ctx.fillRect(8, 36, 82, 68);
      ctx.fillStyle = '#E0EFE6';
      for (let sy = 38; sy < 104; sy += 4) {
        ctx.fillRect(8, sy, 82, 2);
      }
      drawBulbasaurSprite(ctx, 49, 72);
      drawPokeballIcon(ctx, 6, 134);
      drawText(ctx, 'No.001', 24, 136, '#FFFFFF', '#2C5C44', 8);

      // Right FRLG Skills panel
      ctx.fillStyle = '#4CA67C';
      ctx.fillRect(100, 16, 140, 144);
      ctx.fillStyle = '#F8FAF8';
      ctx.fillRect(106, 22, 128, 86);

      const rows = isES
        ? [
            ['PS', '20/20'],
            ['ATAQUE', '11'],
            ['DEFENSA', '11'],
            ['AT.ESP.', '13'],
            ['DEF.ESP.', '13'],
            ['VELOCID.', '10'],
          ]
        : [
            ['HP', '20/20'],
            ['ATTACK', '11'],
            ['DEFENSE', '11'],
            ['SP. ATK', '13'],
            ['SP. DEF', '13'],
            ['SPEED', '10'],
          ];

      rows.forEach(([lbl, val], i) => {
        const y = 26 + i * 13;
        drawText(ctx, lbl, 111, y, '#2B6E4E', undefined, 7);
        drawText(ctx, val, 229, y, '#202428', undefined, 7, 'right');
      });

      ctx.fillStyle = '#2B7A58';
      ctx.fillRect(106, 114, 128, 38);
      ctx.fillStyle = '#F8FAF8';
      ctx.fillRect(108, 125, 124, 25);
      drawText(ctx, isES ? 'HABILIDAD' : 'ABILITY', 112, 116, '#FFFFFF', '#184430', 7);
      drawText(ctx, isES ? 'ESPESURA' : 'OVERGROW', 112, 129, '#202428', undefined, 8);
    } else {
      const isEggView = view === 'egg';
      const EMERALD = '#1D7A54';
      const SLATE = '#546460';
      const WHITE = '#F8FAF8';
      const GREEN_TXT = '#166544';
      const SOFT_SH = '#D0E0D8';

      ctx.fillStyle = EMERALD;
      ctx.fillRect(0, 0, 240, 16);
      drawText(ctx, isES ? 'POKÉMON EV-IV' : 'POKEMON EV-IV', 6, 4, WHITE, '#10442F', 8);
      drawText(ctx, isES ? '(B) SALIR' : '(B) BACK', 172, 4, WHITE, '#10442F', 8);

      ctx.fillStyle = SLATE;
      ctx.fillRect(0, 16, 240, 16);
      drawText(ctx, isEggView ? (isES ? 'HUEVO' : 'EGG') : 'BULBASAUR', 6, 20, WHITE, '#143828', 8);
      drawText(ctx, 'BS', 152, 20, WHITE, '#143828', 8, 'right');
      drawText(ctx, 'EV', 188, 20, WHITE, '#143828', 8, 'right');
      drawText(ctx, 'IV', 224, 20, WHITE, '#143828', 8, 'right');

      ctx.fillStyle = SLATE;
      ctx.fillRect(0, 32, 84, 96);
      ctx.fillStyle = WHITE;
      ctx.fillRect(4, 32, 76, 64);
      ctx.fillRect(84, 32, 156, 96);

      if (isEggView) {
        drawEggSprite(ctx, 42, 64);
        drawText(ctx, isES ? 'PASOS:' : 'STEPS:', 6, 100, WHITE, '#143828', 8);
        drawText(ctx, '5120', 6, 116, WHITE, '#143828', 8);
      } else {
        drawBulbasaurSprite(ctx, 42, 64);
        drawText(ctx, isES ? 'MODESTA' : 'MODEST', 6, 100, WHITE, '#143828', 8);
        drawText(ctx, isES ? 'FEL:100%' : 'HAP:100%', 6, 116, WHITE, '#143828', 8);
      }

      const statRows = isES
        ? [
            ['PS', '45', '0', '24'],
            ['ATQ-', '49', '0', '8'],
            ['DEF', '49', '0', '19'],
            ['AT.E+', '65', '0', '31'],
            ['DF.E', '65', '0', '27'],
            ['VEL', '45', '0', '30'],
          ]
        : [
            ['HP', '45', '0', '24'],
            ['ATK-', '49', '0', '8'],
            ['DEF', '49', '0', '19'],
            ['SPA+', '65', '0', '31'],
            ['SPD', '65', '0', '27'],
            ['SPE', '45', '0', '30'],
          ];

      statRows.forEach(([lbl, bs, ev, iv], idx) => {
        const py = 36 + idx * 16;
        const cleanLbl = isEggView ? lbl.replace(/[+-]/g, '') : lbl;
        drawText(ctx, cleanLbl, 88, py, GREEN_TXT, SOFT_SH, 8);
        drawText(ctx, isEggView ? '?' : bs, 152, py, GREEN_TXT, SOFT_SH, 8, 'right');
        drawText(ctx, isEggView ? '?' : ev, 188, py, GREEN_TXT, SOFT_SH, 8, 'right');
        drawText(ctx, isEggView ? '?' : iv, 224, py, GREEN_TXT, SOFT_SH, 8, 'right');
      });

      ctx.fillStyle = SLATE;
      ctx.fillRect(0, 128, 240, 16);
      if (!isEggView) {
        drawPokeballIcon(ctx, 4, 134);
      }
      drawText(ctx, 'TOTAL', 88, 132, WHITE, '#143828', 8);
      drawText(ctx, isEggView ? '?' : '318', 152, 132, WHITE, '#143828', 8, 'right');
      drawText(ctx, isEggView ? '?' : '0', 188, 132, WHITE, '#143828', 8, 'right');
      drawText(ctx, isEggView ? '?' : '139', 224, 132, WHITE, '#143828', 8, 'right');

      ctx.fillStyle = EMERALD;
      ctx.fillRect(0, 144, 240, 16);
      if (isEggView) {
        drawText(ctx, isES ? 'PODER OCULTO: ?' : 'HIDDEN POWER: ?', 24, 148, WHITE, '#10442F', 8);
      } else {
        drawText(ctx, isES ? 'PODER OCULTO: FUEGO' : 'HIDDEN POWER: FIRE', 24, 148, WHITE, '#10442F', 8);
        drawText(ctx, isES ? 'POT:70' : 'PWR:70', 182, 148, WHITE, '#10442F', 8);
      }
    }
  }, [target, isES, view]);

  return (
    <div className="space-y-3">
      <div className="bg-[#090C11] border border-[#22352D] rounded-lg p-3">
        <div className="w-full aspect-[3/2] bg-black rounded overflow-hidden border border-[#1B2C25]">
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
          type="button"
          onClick={() => setView('page2')}
          className={`px-2 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
            view === 'page2'
              ? 'bg-[#059669] border-[#059669] text-white'
              : 'bg-[#121720] border-[#252E3E] text-[#9BA8BE] hover:text-white'
          }`}
        >
          {tabs.page2}
        </button>
        <button
          type="button"
          onClick={() => setView('window')}
          className={`px-2 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
            view === 'window'
              ? 'bg-[#059669] border-[#059669] text-white'
              : 'bg-[#121720] border-[#252E3E] text-[#9BA8BE] hover:text-white'
          }`}
        >
          {tabs.pokemon}
        </button>
        <button
          type="button"
          onClick={() => setView('egg')}
          className={`px-2 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
            view === 'egg'
              ? 'bg-[#059669] border-[#059669] text-white'
              : 'bg-[#121720] border-[#252E3E] text-[#9BA8BE] hover:text-white'
          }`}
        >
          {tabs.egg}
        </button>
      </div>
    </div>
  );
};
