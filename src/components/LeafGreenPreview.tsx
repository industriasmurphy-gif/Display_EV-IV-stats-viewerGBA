import React, { useEffect, useRef, useState } from 'react';
import { LeafGreenTargetId } from '../lib/leafGreenRomEngine';
import { UI_COPY, UiLang } from '../lib/i18n';
import { drawTrainerCardPreview } from './trainerCardPreviewHelper';
import { useCustomPreviewImage } from './previewAssetHelper';

export type LeafGreenPreviewView = 'page2' | 'window' | 'egg' | 'repel' | 'card';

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

function fillYellowStripes(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number
) {
  ctx.fillStyle = '#FFEB7B';
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = '#FFD35A';
  for (let row = 1; row < h; row += 2) {
    ctx.fillRect(x, y + row, w, 1);
  }
}

function drawRoundedBox(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string
) {
  ctx.fillStyle = color;
  ctx.fillRect(x + 1, y, w - 2, h);
  ctx.fillRect(x, y + 1, w, h - 2);
}

function drawPillBadge(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color = '#7B8294'
) {
  ctx.fillStyle = color;
  ctx.fillRect(x + 2, y, w - 4, h);
  ctx.fillRect(x + 1, y + 1, w - 2, h - 2);
  ctx.fillRect(x, y + 2, w, h - 4);
}

function drawCharmanderSprite(ctx: CanvasRenderingContext2D, cx: number, cy: number) {
  // Tail flame
  ctx.fillStyle = '#F97316';
  ctx.fillRect(cx - 22, cy - 12, 7, 10);
  ctx.fillStyle = '#FACC15';
  ctx.fillRect(cx - 20, cy - 9, 4, 6);
  // Tail
  ctx.fillStyle = '#E86A33';
  ctx.fillRect(cx - 17, cy - 2, 7, 6);
  ctx.fillRect(cx - 12, cy + 2, 7, 6);
  // Head & body
  ctx.fillStyle = '#F07838';
  ctx.fillRect(cx - 6, cy - 16, 13, 12);
  ctx.fillRect(cx - 8, cy - 4, 16, 16);
  // Cream belly
  ctx.fillStyle = '#FDE68A';
  ctx.fillRect(cx - 3, cy - 1, 9, 12);
  // Eye
  ctx.fillStyle = '#1E3A5F';
  ctx.fillRect(cx + 1, cy - 12, 3, 4);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(cx + 1, cy - 12, 1, 1);
  // Arms & legs
  ctx.fillStyle = '#E86A33';
  ctx.fillRect(cx - 11, cy - 2, 4, 5);
  ctx.fillRect(cx + 7, cy - 2, 4, 5);
  ctx.fillRect(cx - 7, cy + 12, 5, 6);
  ctx.fillRect(cx + 3, cy + 12, 5, 6);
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

function drawLeafGreenChrome(
  ctx: CanvasRenderingContext2D,
  isES: boolean,
  isEgg: boolean
) {
  // Authentic LeafGreen top blue + beige header bar (y=0..16)
  ctx.fillStyle = '#0878C0';
  ctx.fillRect(0, 0, 240, 16);
  ctx.fillStyle = '#68B8C8';
  ctx.fillRect(126, 0, 24, 16);
  ctx.fillStyle = '#E0D098';
  ctx.fillRect(0, 0, 130, 16);
  drawText(
    ctx,
    isES ? 'HABIL. POKÉMON' : 'POKEMON SKILLS',
    4,
    4,
    '#FFFFFF',
    '#605848',
    8
  );
  // Page dots
  ctx.fillStyle = '#A89860';
  ctx.fillRect(105, 5, 6, 7);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(121, 5, 6, 7);
  ctx.fillStyle = '#084888';
  ctx.fillRect(137, 5, 6, 7);

  // Page 2 top-bar native Page-1-style "[A]EV-IV" directly on the blue bar next to untouched +PÁG. / +PAGE
  if (!isEgg) {
    // Crisp white rounded-square [A] button icon with dark shadow (x=171..177, y=4..10)
    ctx.fillStyle = '#084878';
    ctx.fillRect(172, 11, 6, 1);
    ctx.fillRect(178, 5, 1, 6);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(172, 4, 5, 7);
    ctx.fillRect(171, 5, 7, 5);
    // Cutout letter "A" inside the [A] button
    ctx.fillStyle = '#084878';
    ctx.fillRect(174, 5, 1, 1);
    ctx.fillRect(173, 6, 1, 4);
    ctx.fillRect(175, 6, 1, 4);
    ctx.fillRect(174, 8, 1, 1);
    // Compact "EV-IV" text right next to [A] on the exact same baseline as +PÁG.
    drawText(ctx, 'EV-IV', 179, 4, '#FFFFFF', '#084878', 7);
  }

  drawText(ctx, isES ? '+PÁG.' : '+PAGE', 208, 4, '#FFFFFF', '#084878', 8);

  // Left lavender Pokémon portrait card (x=0..120, y=16..104)
  ctx.fillStyle = '#686878';
  ctx.fillRect(0, 16, 120, 88);
  ctx.fillStyle = '#C8A8E8';
  ctx.fillRect(2, 18, 116, 80);
  drawText(
    ctx,
    isEgg ? (isES ? 'HUEVO' : 'EGG') : isES ? 'Nv.5   CHARMANDER' : 'Lv.5   CHARMANDER',
    4,
    20,
    '#FFFFFF',
    '#605078',
    7
  );
  if (!isEgg) {
    drawText(ctx, '♀', 105, 19, '#EF4444', '#605078', 8);
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(4, 34, 112, 62);
  ctx.fillStyle = '#E8ECEF';
  for (let sy = 36; sy < 95; sy += 4) {
    ctx.fillRect(4, sy, 112, 2);
  }
  if (isEgg) {
    drawEggSprite(ctx, 60, 65);
  } else {
    drawCharmanderSprite(ctx, 64, 66);
    drawPokeballIcon(ctx, 100, 81);
  }
  // Subtle separator line below portrait
  ctx.fillStyle = '#FFEB7B';
  ctx.fillRect(0, 100, 120, 4);
}

export const LeafGreenPreview: React.FC<LeafGreenPreviewProps> = ({
  target,
  uiLang = 'es',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [view, setView] = useState<LeafGreenPreviewView>('window');
  const isES = target === 'BPGS' || target === 'BPRS';
  const tabs = UI_COPY[uiLang].previewTabs;

  const isFireRed = target === 'BPRS' || target === 'BPRE';
  const editionFolder = isFireRed ? 'firered' : 'leafgreen';
  const staticPreviewSrc = useCustomPreviewImage('kanto', isES ? 'es' : 'en', view, editionFolder);

  useEffect(() => {
    if (staticPreviewSrc) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;

    if (view === 'card') {
      const cardTheme = target === 'BPRS' || target === 'BPRE' ? 'firered' : 'leafgreen';
      drawTrainerCardPreview(ctx, cardTheme, isES);
      return;
    }

    if (view === 'repel') {
      // LeafGreen / Kanto Overworld + Native FRLG Warning Dialog + YES / NO Box
      ctx.fillStyle = '#68C068';
      ctx.fillRect(0, 0, 240, 160);
      // Grass texture tufts
      ctx.fillStyle = '#4CA050';
      for (let gx = 4; gx < 240; gx += 12) {
        for (let gy = 4; gy < 112; gy += 12) {
          ctx.fillRect(gx, gy, 3, 2);
          ctx.fillRect(gx + 6, gy + 6, 3, 2);
        }
      }
      // Route path
      ctx.fillStyle = '#E8D498';
      ctx.fillRect(0, 62, 240, 32);
      ctx.fillStyle = '#D2BC7C';
      for (let px = 8; px < 232; px += 18) {
        ctx.fillRect(px, 70, 4, 2);
        ctx.fillRect(px + 9, 84, 4, 2);
      }
      // Kanto trees along top edge
      for (let tx = 8; tx < 232; tx += 34) {
        ctx.fillStyle = '#246838';
        ctx.fillRect(tx, 8, 24, 24);
        ctx.fillStyle = '#389048';
        ctx.fillRect(tx + 2, 10, 20, 18);
        ctx.fillStyle = '#50B058';
        ctx.fillRect(tx + 5, 12, 14, 10);
      }
      // Player sprite (Leaf / Red)
      ctx.fillStyle = '#E03838';
      ctx.fillRect(114, 64, 10, 6);
      ctx.fillStyle = '#F8D4A8';
      ctx.fillRect(115, 70, 8, 5);
      ctx.fillStyle = '#E03838';
      ctx.fillRect(114, 75, 10, 6);
      ctx.fillStyle = '#3058A8';
      ctx.fillRect(115, 81, 8, 5);

      // Native Floating YES / NO Window (FRLG blue-gray frame)
      drawRoundedBox(ctx, 161, 64, 54, 46, '#384860');
      drawRoundedBox(ctx, 163, 66, 50, 42, '#90A8C8');
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(166, 69, 44, 36);
      // Cursor arrow on YES / SÍ
      drawText(ctx, '▶', 168, 74, '#424142', '#DEDBC6', 7);
      drawText(ctx, isES ? 'SÍ' : 'YES', 178, 74, '#424142', '#DEDBC6', 8);
      drawText(ctx, 'NO', 178, 91, '#424142', '#DEDBC6', 8);

      // Native FRLG Bottom Message Box
      drawRoundedBox(ctx, 4, 114, 232, 42, '#405070');
      drawRoundedBox(ctx, 6, 116, 228, 38, '#98B0D0');
      drawRoundedBox(ctx, 8, 118, 224, 34, '#FFFFFF');
      drawText(ctx, '(!)', 16, 123, '#E70808', '#FFBA73', 8);
      drawText(
        ctx,
        isES ? 'Se acabó el Repelente.' : "REPEL's effect wore off.",
        38,
        123,
        '#424142',
        '#DEDBC6',
        8
      );
      drawText(
        ctx,
        isES ? '¿Usar otro REPELENTE?' : 'Use another REPEL?',
        16,
        137,
        '#424142',
        '#DEDBC6',
        8
      );
      return;
    }

    const isEggView = view === 'egg';
    drawLeafGreenChrome(ctx, isES, isEggView);

    // Seamless yellow-striped right & bottom areas
    fillYellowStripes(ctx, 120, 16, 120, 88);
    fillYellowStripes(ctx, 0, 104, 240, 56);

    // Native LeafGreen 3D frame borders (top, left, portrait bevel join, bottom shadow bevel & edge)
    ctx.fillStyle = '#63697B';
    ctx.fillRect(120, 16, 120, 2); // top dark slate border
    ctx.fillRect(120, 16, 1, 84);  // right edge of portrait
    ctx.fillRect(0, 100, 2, 60);   // left dark slate border
    ctx.fillRect(0, 158, 240, 2);  // bottom dark slate border
    ctx.fillStyle = '#FFF3C6';
    ctx.fillRect(121, 18, 119, 2); // top cream bevel
    ctx.fillRect(121, 18, 2, 82);  // vertical cream bevel right of portrait
    ctx.fillRect(2, 100, 119, 2);  // horizontal cream bevel below portrait
    ctx.fillRect(2, 102, 2, 54);   // left cream bevel
    ctx.fillStyle = '#FFD35A';
    ctx.fillRect(2, 156, 2, 2);    // bottom-left golden corner
    ctx.fillStyle = '#F0B850';
    ctx.fillRect(4, 156, 236, 2);  // bottom warm amber bevel

    if (view === 'page2') {
      // Vanilla LeafGreen Skills Page (Press A to toggle EV-IV)
      const rows = isES
        ? [
            ['PS', '18/18'],
            ['ATAQUE', '9'],
            ['DEFENSA', '9'],
            ['AT.ESP.', '11'],
            ['DEF.ESP.', '10'],
            ['VELOCID.', '11'],
          ]
        : [
            ['HP', '18/18'],
            ['ATTACK', '9'],
            ['DEFENSE', '9'],
            ['SP.ATK', '11'],
            ['SP.DEF', '10'],
            ['SPEED', '11'],
          ];

      rows.forEach(([lbl, val], i) => {
        const y = 22 + i * 13;
        drawPillBadge(ctx, 125, y, 44, 10);
        drawText(ctx, lbl, 147, y + 2, '#FFFBFF', '#63697B', 6, 'center');
        drawRoundedBox(ctx, 174, y, 62, 10, '#FFFBDE');
        drawText(ctx, val, 233, y + 1, '#424142', '#DEDBC6', 7, 'right');
      });

      drawPillBadge(ctx, 6, 111, 56, 10);
      drawText(ctx, isES ? 'EXPERIENCIA' : 'EXP. POINTS', 34, 113, '#FFFBFF', '#63697B', 6, 'center');
      drawRoundedBox(ctx, 65, 110, 171, 12, '#FFFBDE');
      drawText(ctx, isES ? 'PUNTOS EXP.' : 'EXP. POINTS', 69, 112, '#424142', '#DEDBC6', 7);
      drawText(ctx, '135', 232, 112, '#424142', '#DEDBC6', 7, 'right');

      drawPillBadge(ctx, 6, 127, 56, 10);
      drawText(ctx, isES ? 'HABILIDAD' : 'ABILITY', 34, 129, '#FFFBFF', '#63697B', 6, 'center');
      drawRoundedBox(ctx, 65, 126, 171, 25, '#FFFBDE');
      drawText(ctx, isES ? 'MAR LLAMAS' : 'BLAZE', 69, 128, '#424142', '#DEDBC6', 7);
      drawText(
        ctx,
        isES ? 'Pulsa (A) para EV-IV' : 'Press (A) for EV-IV',
        69,
        140,
        '#3151CE',
        '#A5C3F7',
        7
      );
      return;
    }

    // =========================================================================
    // EV-IV NATIVE YELLOW-STRIPED OVERLAY (Palette 14) — exact target layout!
    // =========================================================================
    // Header row inside Window A (x=120..240, y=16..104)
    drawPillBadge(ctx, 125, 21, 38, 10);
    drawText(
      ctx,
      isEggView ? (isES ? 'HUEVO' : 'EGG') : isES ? 'ESTAD.' : 'STAT',
      144,
      23,
      '#FFFBFF',
      '#63697B',
      7,
      'center'
    );
    drawText(
      ctx,
      isEggView ? (isES ? 'PASOS' : 'STEPS') : 'EV',
      isEggView ? 170 : 189,
      22,
      '#424142',
      '#FFEFA5',
      7,
      'center'
    );
    drawText(ctx, 'IV', 221, 22, '#424142', '#FFEFA5', 7, 'center');

    const statRows: Array<{
      lbl: string;
      ev: string;
      iv: string;
      natMod: -1 | 0 | 1;
      ivColor: string;
      ivShadow: string;
    }> = isES
      ? [
          { lbl: 'PS', ev: '0', iv: '0', natMod: 0, ivColor: '#424142', ivShadow: '#DEDBC6' },
          { lbl: 'ATQ', ev: '0', iv: '3', natMod: -1, ivColor: '#3151CE', ivShadow: '#A5C3F7' },
          { lbl: 'DEF', ev: '0', iv: '13', natMod: 1, ivColor: '#E70808', ivShadow: '#FFBA73' },
          { lbl: 'AT.E', ev: '0', iv: '17', natMod: 0, ivColor: '#424142', ivShadow: '#DEDBC6' },
          { lbl: 'DF.E', ev: '0', iv: '6', natMod: 0, ivColor: '#424142', ivShadow: '#DEDBC6' },
          { lbl: 'VEL', ev: '0', iv: '9', natMod: 0, ivColor: '#424142', ivShadow: '#DEDBC6' },
        ]
      : [
          { lbl: 'HP', ev: '0', iv: '0', natMod: 0, ivColor: '#424142', ivShadow: '#DEDBC6' },
          { lbl: 'ATK', ev: '0', iv: '3', natMod: -1, ivColor: '#3151CE', ivShadow: '#A5C3F7' },
          { lbl: 'DEF', ev: '0', iv: '13', natMod: 1, ivColor: '#E70808', ivShadow: '#FFBA73' },
          { lbl: 'SPA', ev: '0', iv: '17', natMod: 0, ivColor: '#424142', ivShadow: '#DEDBC6' },
          { lbl: 'SPD', ev: '0', iv: '6', natMod: 0, ivColor: '#424142', ivShadow: '#DEDBC6' },
          { lbl: 'SPE', ev: '0', iv: '9', natMod: 0, ivColor: '#424142', ivShadow: '#DEDBC6' },
        ];

    statRows.forEach((row, i) => {
      const boxY = 32 + i * 12;
      drawPillBadge(ctx, 125, boxY, 38, 10, '#7B8294');
      drawText(ctx, row.lbl, 144, boxY + 2, '#FFFBFF', '#63697B', 7, 'center');

      if (!isEggView && row.natMod !== 0) {
        drawText(
          ctx,
          row.natMod > 0 ? '+' : '-',
          165,
          boxY + 1,
          row.natMod > 0 ? '#E70808' : '#3151CE',
          row.natMod > 0 ? '#FFBA73' : '#A5C3F7',
          8
        );
      }

      if (!isEggView) {
        drawRoundedBox(ctx, 173, boxY, 31, 10, '#FFFBDE');
        drawText(ctx, row.ev, 194, boxY + 1, '#424142', '#DEDBC6', 7, 'right');
      }

      drawRoundedBox(ctx, 207, boxY, 29, 10, '#FFFBDE');
      drawText(
        ctx,
        row.iv,
        226,
        boxY + 1,
        row.ivColor,
        row.ivShadow,
        7,
        'right'
      );
    });

    if (isEggView) {
      drawRoundedBox(ctx, 171, 32, 34, 10, '#FFFBDE');
      drawText(ctx, '5120', 188, 33, '#3151CE', '#A5C3F7', 7, 'center');
      drawPillBadge(ctx, 171, 56, 34, 10);
      drawText(ctx, isES ? 'CICLOS' : 'CYCLES', 188, 58, '#FFFBFF', '#63697B', 6, 'center');
      drawRoundedBox(ctx, 171, 68, 34, 10, '#FFFBDE');
      drawText(ctx, '20', 188, 69, '#424142', '#DEDBC6', 7, 'center');
    }

    // Window B Row 1: 3 rounded cream cards with embedded slate pill badges (x=6..235)
    drawRoundedBox(ctx, 6, 112, 64, 13, '#FFFBDE');
    if (isEggView) {
      drawPillBadge(ctx, 7, 113, 24, 11);
      drawText(ctx, isES ? 'PAS' : 'STP', 19, 115, '#FFFBFF', '#63697B', 7, 'center');
      drawText(ctx, ':5120', 32, 115, '#424142', '#DEDBC6', 7);
    } else {
      drawPillBadge(ctx, 7, 113, 18, 11);
      drawText(ctx, 'EV', 16, 115, '#FFFBFF', '#63697B', 7, 'center');
      drawText(ctx, ':0/510', 26, 115, '#424142', '#DEDBC6', 7);
    }

    drawRoundedBox(ctx, 73, 112, 62, 13, '#FFFBDE');
    drawPillBadge(ctx, 74, 113, 16, 11);
    drawText(ctx, 'IV', 82, 115, '#FFFBFF', '#63697B', 7, 'center');
    drawText(ctx, ':48/186', 91, 115, '#424142', '#DEDBC6', 7);

    drawRoundedBox(ctx, 138, 112, 98, 13, '#FFFBDE');
    drawPillBadge(ctx, 139, 113, 24, 11);
    drawText(ctx, 'NAT', 151, 115, '#FFFBFF', '#63697B', 7, 'center');
    drawText(ctx, isES ? ':OSADA' : ':BOLD', 164, 115, '#424142', '#DEDBC6', 7);

    // Window B Row 2: Full-width cream card ([PO]:ACERO 51 + Red Circle (B) SALIR/EXIT) [x=6..235]
    drawRoundedBox(ctx, 6, 130, 230, 21, '#FFFBDE');
    drawPillBadge(ctx, 8, 135, 18, 11);
    drawText(ctx, isES ? 'PO' : 'HP', 17, 137, '#FFFBFF', '#63697B', 7, 'center');
    drawText(ctx, isES ? ':ACERO 51' : ':STEEL 51', 27, 137, '#424142', '#DEDBC6', 7);
    const bCircleX = isES ? 185 : 191;
    ctx.fillStyle = '#E70808';
    ctx.fillRect(bCircleX + 3, 135, 5, 11);
    ctx.fillRect(bCircleX + 1, 136, 9, 9);
    ctx.fillRect(bCircleX, 138, 11, 5);
    drawText(ctx, 'B', bCircleX + 5.5, 137, '#FFFBFF', undefined, 7, 'center');
    drawText(
      ctx,
      isES ? 'SALIR' : 'EXIT',
      bCircleX + 14,
      137,
      '#424142',
      '#DEDBC6',
      7
    );
  }, [target, isES, view, staticPreviewSrc]);

  return (
    <div className="space-y-3">
      <div className="bg-[#090C11] border border-[#22352D] rounded-lg p-3">
        <div className="w-full aspect-[3/2] bg-black rounded overflow-hidden border border-[#1B2C25]">
          {staticPreviewSrc ? (
            <img
              src={staticPreviewSrc}
              alt={isES ? `Vista previa Kanto (${view})` : `Kanto preview (${view})`}
              referrerPolicy="no-referrer"
              className="gba-pixel-canvas w-full h-full block object-cover"
            />
          ) : (
            <canvas
              ref={canvasRef}
              width={240}
              height={160}
              className="gba-pixel-canvas w-full h-full block"
            />
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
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
        <button
          type="button"
          onClick={() => setView('repel')}
          className={`px-2 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
            view === 'repel'
              ? 'bg-[#059669] border-[#059669] text-white'
              : 'bg-[#121720] border-[#252E3E] text-[#9BA8BE] hover:text-white'
          }`}
        >
          {tabs.repel}
        </button>
        <button
          type="button"
          onClick={() => setView('card')}
          className={`col-span-2 sm:col-span-1 px-2 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
            view === 'card'
              ? 'bg-[#059669] border-[#059669] text-white'
              : 'bg-[#121720] border-[#252E3E] text-[#9BA8BE] hover:text-white'
          }`}
        >
          {tabs.card}
        </button>
      </div>
    </div>
  );
};
