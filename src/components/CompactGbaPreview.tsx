import React, { useEffect, useRef, useState } from 'react';
import { RubyTargetId } from '../lib/gbaRomEngine';

export type NativePreviewView = 'page2' | 'window';

interface CompactGbaPreviewProps {
  target: RubyTargetId;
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

export const CompactGbaPreview: React.FC<CompactGbaPreviewProps> = ({ target }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [view, setView] = useState<NativePreviewView>('window');
  const isES = target === 'AXVS';

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;

    // Top bar: Ruby olive-yellow + darker left header + 4 page dots
    ctx.fillStyle = '#506858';
    ctx.fillRect(0, 0, 240, 16);
    ctx.fillStyle = '#708868';
    ctx.fillRect(0, 0, 146, 16);

    drawText(ctx, isES ? 'HABIL. POKÉMON' : 'POKEMON SKILLS', 4, 4, '#FFFFFF', '#304030', 8);

    // 4 page dots (page 2 white active)
    [98, 110, 122, 134].forEach((dx, idx) => {
      ctx.fillStyle = idx === 1 ? '#FFFFFF' : '#384438';
      ctx.fillRect(dx, 6, 5, 5);
    });

    // Top-right native prompt at tile X=21 (px 168), Y=0
    const promptText =
      view === 'window'
        ? isES
          ? '(B) SALIR'
          : '(B) BACK'
        : '(A) EV-IV';
    drawText(ctx, promptText, 168, 4, '#FFFFFF', '#283028', 8);

    // Left Lavender Pokémon Card (X=0..87, tiles 0..10 — stays visible in BOTH views!)
    ctx.fillStyle = '#B8A8E8';
    ctx.fillRect(0, 16, 88, 144);
    ctx.fillStyle = '#706098';
    ctx.fillRect(86, 16, 2, 144);

    drawText(ctx, 'Nº 004', 5, 20, '#FFFFFF', '#584880', 8);

    // White striped sprite frame
    ctx.fillStyle = '#F8F8F8';
    ctx.fillRect(6, 34, 72, 60);
    ctx.fillStyle = '#E4E4F0';
    for (let sy = 36; sy < 94; sy += 4) {
      ctx.fillRect(6, sy, 72, 2);
    }

    // Pixel Torchic silhouette
    const cx = 42;
    const cy = 66;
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

    drawText(ctx, 'TORCHIC', 6, 104, '#FFFFFF', '#584880', 8);
    drawText(ctx, '/TORCHIC', 6, 116, '#FFFFFF', '#584880', 8);
    drawText(ctx, isES ? 'Nv5' : 'Lv5', 22, 136, '#FFFFFF', '#584880', 8);

    if (view === 'page2') {
      // Standard Ruby Page 2 right card (tiles 11..29)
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
      // NATIVE OPAQUE RUBY TABLE (X=88..239, Y=16..159) using Ruby's existing 4 palette colors + FONT_SMALL
      // Row 0 (Y=2..3 -> px 16..31): Dark charcoal banner with crisp white text
      ctx.fillStyle = '#383840';
      ctx.fillRect(88, 16, 152, 16);
      drawText(ctx, isES ? 'FUERTE' : 'HARDY', 92, 21, '#F8F8F8', '#202024', 7);
      drawText(ctx, isES ? 'PO:ACERO 51' : 'HP:STEEL 51', 152, 21, '#F8F8F8', '#202024', 7);

      // Row 1 (Y=4..5 -> px 32..47): Soft light-gray column header bar
      ctx.fillStyle = '#D8DCE0';
      ctx.fillRect(88, 32, 152, 16);
      drawText(ctx, 'STAT', 92, 37, '#303438', '#F8F8F8', 7);
      drawText(ctx, 'BS', 155, 37, '#303438', '#F8F8F8', 7, 'right');
      drawText(ctx, 'EV', 189, 37, '#303438', '#F8F8F8', 7, 'right');
      drawText(ctx, 'IV', 223, 37, '#303438', '#F8F8F8', 7, 'right');

      // Rows 2-7 (Y=6..17 -> px 48..143): Solid pure-white stat body
      ctx.fillStyle = '#F8F8F8';
      ctx.fillRect(88, 48, 152, 96);

      const rows = isES
        ? [
            ['PS', '45', '0', '6'],
            ['ATQ', '60', '0', '4'],
            ['DEF', '40', '0', '0'],
            ['AT.E', '70', '0', '14'],
            ['DF.E', '50', '0', '11'],
            ['VEL', '45', '0', '20'],
          ]
        : [
            ['HP', '45', '0', '6'],
            ['ATK', '60', '0', '4'],
            ['DEF', '40', '0', '0'],
            ['SPA', '70', '0', '14'],
            ['SPD', '50', '0', '11'],
            ['SPE', '45', '0', '20'],
          ];

      rows.forEach(([lbl, bs, ev, iv], idx) => {
        const py = 53 + idx * 16;
        drawText(ctx, lbl, 92, py, '#303438', '#D8DCE0', 7);
        drawText(ctx, bs, 155, py, '#303438', '#D8DCE0', 7, 'right');
        drawText(ctx, ev, 189, py, '#303438', '#D8DCE0', 7, 'right');
        drawText(ctx, iv, 223, py, '#303438', '#D8DCE0', 7, 'right');
      });

      // Row 8 (Y=18..19 -> px 144..159): Soft light-gray TOTAL footer bar
      ctx.fillStyle = '#D8DCE0';
      ctx.fillRect(88, 144, 152, 16);
      drawText(ctx, 'TOTAL', 92, 149, '#303438', '#F8F8F8', 7);
      drawText(ctx, '310', 155, 149, '#303438', '#F8F8F8', 7, 'right');
      drawText(ctx, '0', 189, 149, '#303438', '#F8F8F8', 7, 'right');
      drawText(ctx, '55', 223, 149, '#303438', '#F8F8F8', 7, 'right');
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

      <div className="grid grid-cols-2 gap-2">
        <button
          onClick={() => setView('page2')}
          className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
            view === 'page2'
              ? 'bg-[#D92D4B] border-[#D92D4B] text-white'
              : 'bg-[#121720] border-[#252E3E] text-[#9BA8BE] hover:text-white'
          }`}
        >
          Página 2 · (A) EV-IV
        </button>
        <button
          onClick={() => setView('window')}
          className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
            view === 'window'
              ? 'bg-[#D92D4B] border-[#D92D4B] text-white'
              : 'bg-[#121720] border-[#252E3E] text-[#9BA8BE] hover:text-white'
          }`}
        >
          Presionar A · Ventana nativa
        </button>
      </div>
    </div>
  );
};
