import React, { useEffect, useRef, useState } from 'react';
import { EmeraldTargetId } from '../lib/emeraldRomEngine';
import { UI_COPY, UiLang } from '../lib/i18n';
import { drawTrainerCardPreview } from './trainerCardPreviewHelper';
import { useCustomPreviewImage } from './previewAssetHelper';

export type EmeraldPreviewView = 'page2' | 'window' | 'egg' | 'repel' | 'clock' | 'card';

interface EmeraldPreviewProps {
  target: EmeraldTargetId;
  uiLang?: UiLang;
}

function drawText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string,
  shadow?: string,
  size = 7,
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

function drawGoldTab(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number
) {
  ctx.fillStyle = '#D08800';
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = '#F8B800';
  ctx.fillRect(x + 2, y, w - 4, h);
}

function drawRedAButton(ctx: CanvasRenderingContext2D, x: number, y: number) {
  ctx.fillStyle = '#F02828';
  ctx.fillRect(x + 4, y, 4, 12);
  ctx.fillRect(x + 2, y + 1, 8, 10);
  ctx.fillRect(x + 1, y + 2, 10, 8);
  ctx.fillRect(x, y + 4, 12, 4);
  drawText(ctx, 'A', x + 6, y + 2, '#FFFFFF', undefined, 8, 'center');
}

function drawRedBButton(ctx: CanvasRenderingContext2D, x: number, y: number) {
  ctx.fillStyle = '#F02828';
  ctx.fillRect(x + 2, y, 5, 9);
  ctx.fillRect(x + 1, y + 1, 7, 7);
  ctx.fillRect(x, y + 2, 9, 5);
  drawText(ctx, 'B', x + 4.5, y + 1, '#FFFFFF', undefined, 7, 'center');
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

function drawTreeckoSprite(ctx: CanvasRenderingContext2D, cx: number, cy: number) {
  // Tail
  ctx.fillStyle = '#204838';
  ctx.fillRect(cx - 22, cy + 8, 14, 7);
  ctx.fillStyle = '#409068';
  ctx.fillRect(cx - 21, cy + 9, 12, 5);
  // Head & Body
  ctx.fillStyle = '#204820';
  ctx.fillRect(cx - 8, cy - 20, 16, 15);
  ctx.fillRect(cx - 6, cy - 5, 12, 17);
  ctx.fillStyle = '#70B840';
  ctx.fillRect(cx - 7, cy - 19, 14, 13);
  ctx.fillRect(cx - 5, cy - 4, 10, 15);
  // Arms
  ctx.fillStyle = '#70B840';
  ctx.fillRect(cx - 15, cy - 5, 10, 4);
  ctx.fillRect(cx + 5, cy - 5, 10, 4);
  // Red belly
  ctx.fillStyle = '#E85838';
  ctx.fillRect(cx - 4, cy - 2, 8, 11);
  // Yellow eye + slit pupil
  ctx.fillStyle = '#F8D848';
  ctx.fillRect(cx - 5, cy - 15, 4, 5);
  ctx.fillRect(cx + 2, cy - 15, 4, 5);
  ctx.fillStyle = '#182018';
  ctx.fillRect(cx - 3, cy - 14, 1, 4);
  ctx.fillRect(cx + 3, cy - 14, 1, 4);
  // Legs
  ctx.fillStyle = '#589830';
  ctx.fillRect(cx - 6, cy + 12, 4, 7);
  ctx.fillRect(cx + 2, cy + 12, 4, 7);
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

function drawEmeraldPage2Frame(ctx: CanvasRenderingContext2D, isES: boolean, isEgg: boolean) {
  // =========================================================================
  // 1. NATIVE EMERALD PAGE 2 PURPLE/LILAC HEADER BAR (y = 0..15)
  // =========================================================================
  ctx.fillStyle = '#F8E0F8';
  ctx.fillRect(0, 0, 240, 16);
  ctx.fillStyle = '#E09CF0';
  ctx.fillRect(0, 0, 150, 16);
  ctx.fillStyle = '#BD69D6';
  ctx.fillRect(0, 0, 118, 16);
  // Curved right edge of purple/lilac header bands
  ctx.fillStyle = '#F8E0F8';
  ctx.fillRect(148, 0, 2, 2);
  ctx.fillRect(148, 14, 2, 2);

  drawText(
    ctx,
    isES ? 'HABIL. POKéMON' : 'POKEMON SKILLS',
    4,
    4,
    '#FFFFFF',
    '#636163',
    7
  );

  // 4 native page indicator dots (1 purple, 2 active white, 3-4 dark brown)
  const activeDot = isEgg ? 0 : 1;
  [92, 106, 120, 134].forEach((dx, idx) => {
    ctx.fillStyle =
      idx === activeDot ? '#FFFFFF' : idx < activeDot ? '#8B2898' : '#4A3939';
    ctx.fillRect(dx + 1, 5, 4, 6);
    ctx.fillRect(dx, 6, 6, 4);
  });

  // Top-right crisp Red Circle (A) + EV-IV
  drawRedAButton(ctx, 189, 2);
  drawText(ctx, 'EV-IV', 205, 5, '#282828', '#D0C0D0', 7);

  // =========================================================================
  // 2. NATIVE EMERALD LEFT AQUA-GREEN PORTRAIT CARD (x = 0..79, y = 16..159)
  // =========================================================================
  ctx.fillStyle = '#006963';
  ctx.fillRect(0, 16, 80, 144);
  // Aqua-green card fill (#9CDBA5) with teal-green border (#63B28C)
  ctx.fillStyle = '#63B28C';
  ctx.fillRect(0, 16, 79, 130);
  ctx.fillStyle = '#9CDBA5';
  ctx.fillRect(3, 18, 74, 126);
  // Rounded bottom-right corner of left aqua card
  ctx.fillStyle = '#006963';
  ctx.fillRect(77, 144, 2, 2);
  ctx.fillRect(78, 143, 1, 3);

  // Pokédex No + 4 lavender markings
  drawText(ctx, isEgg ? 'Nº ???' : 'Nº 001', 6, 20, '#FFFFFF', '#636163', 8);
  ctx.fillStyle = '#A888E0';
  ctx.fillRect(46, 21, 5, 5); // circle
  ctx.fillRect(53, 21, 5, 5); // square
  ctx.fillRect(60, 21, 5, 5); // triangle
  ctx.fillRect(67, 21, 5, 5); // heart

  // White horizontal-striped sprite frame
  ctx.fillStyle = '#F8F8F8';
  ctx.fillRect(8, 32, 64, 62);
  ctx.fillStyle = '#E8E8EC';
  for (let sy = 34; sy < 94; sy += 4) {
    ctx.fillRect(8, sy, 64, 2);
  }

  if (isEgg) {
    drawEggSprite(ctx, 40, 64);
    drawText(ctx, isES ? 'HUEVO' : 'EGG', 7, 99, '#FFFFFF', '#636163', 8);
    drawText(ctx, isES ? 'PASOS:' : 'STEPS:', 7, 113, '#FFFFFF', '#636163', 7);
    drawText(ctx, '5355', 7, 121, '#FFFFFF', '#636163', 7);
  } else {
    drawTreeckoSprite(ctx, 40, 65);
    drawText(ctx, 'TREECKO', 7, 99, '#FFFFFF', '#636163', 8);
    drawText(ctx, isES ? 'NAT: GROSERA' : 'NAT: SASSY', 6, 113, '#FFFFFF', '#636163', 6.5);
    drawText(ctx, isES ? 'FEL: 32%' : 'HAP: 32%', 6, 121, '#FFFFFF', '#636163', 6.5);
    drawPokeballIcon(ctx, 3, 132);
    drawText(ctx, isES ? 'Nv.7' : 'Lv.7', 24, 134, '#FFFFFF', '#636163', 8);
    drawText(ctx, '♂', 56, 133, '#2088F8', '#185088', 9);
  }
}

export const EmeraldPreview: React.FC<EmeraldPreviewProps> = ({
  target,
  uiLang = 'es',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [view, setView] = useState<EmeraldPreviewView>('window');
  const isES = target === 'BPES';

  const tabs = UI_COPY[uiLang].previewTabs;
  const staticPreviewSrc = useCustomPreviewImage('emerald', isES ? 'es' : 'en', view, 'emerald');

  useEffect(() => {
    if (staticPreviewSrc) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;

    if (view === 'card') {
      drawTrainerCardPreview(ctx, 'emerald', isES);
      return;
    }

    if (view === 'repel') {
      // Hoenn Emerald Route 101 Overworld + Native Emerald Repel YES/NO Prompt
      ctx.fillStyle = '#56B868';
      ctx.fillRect(0, 0, 240, 160);
      ctx.fillStyle = '#3E9A52';
      for (let gx = 4; gx < 240; gx += 12) {
        for (let gy = 4; gy < 112; gy += 12) {
          ctx.fillRect(gx, gy, 3, 2);
          ctx.fillRect(gx + 6, gy + 6, 3, 2);
        }
      }
      ctx.fillStyle = '#E8D8A4';
      ctx.fillRect(0, 60, 240, 32);
      // Brendan/May emerald outfit sprite
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(114, 62, 10, 5);
      ctx.fillStyle = '#10B981';
      ctx.fillRect(114, 67, 10, 2);
      ctx.fillStyle = '#F8D4A8';
      ctx.fillRect(115, 69, 8, 5);
      ctx.fillStyle = '#E04838';
      ctx.fillRect(114, 74, 10, 6);
      ctx.fillStyle = '#1E293B';
      ctx.fillRect(115, 80, 8, 5);

      // Emerald YES/NO Box
      ctx.fillStyle = '#123A2E';
      ctx.fillRect(160, 64, 56, 46);
      ctx.fillStyle = '#38A17E';
      ctx.fillRect(162, 66, 52, 42);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(165, 69, 46, 36);
      drawText(ctx, '▶', 168, 74, '#1C2E28', '#C8DED2', 7);
      drawText(ctx, isES ? 'SÍ' : 'YES', 178, 74, '#1C2E28', '#C8DED2', 8);
      drawText(ctx, 'NO', 178, 90, '#1C2E28', '#C8DED2', 8);

      // Emerald Bottom Textbox
      ctx.fillStyle = '#123A2E';
      ctx.fillRect(4, 114, 232, 42);
      ctx.fillStyle = '#38A17E';
      ctx.fillRect(6, 116, 228, 38);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(9, 119, 222, 32);
      drawText(ctx, '(!)', 16, 123, '#D93838', '#FBC8B8', 8);
      drawText(
        ctx,
        isES ? 'Se acabó el Repelente.' : "REPEL's effect wore off.",
        38,
        123,
        '#1C2E28',
        '#D3EDE0',
        8
      );
      drawText(
        ctx,
        isES ? '¿Usar otro SUPERREPEL.?' : 'Use another SUPER REPEL?',
        16,
        137,
        '#1C2E28',
        '#D3EDE0',
        8
      );
      return;
    }

    if (view === 'clock') {
      // Emerald Bedroom Wall Clock Auto-Synced to Real RTC Time
      ctx.fillStyle = '#1D5E4C';
      ctx.fillRect(0, 0, 240, 160);
      ctx.fillStyle = '#2B7A62';
      for (let y = 0; y < 160; y += 8) ctx.fillRect(0, y, 240, 4);

      ctx.fillStyle = '#123A2E';
      ctx.beginPath();
      ctx.arc(120, 70, 44, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#E8F7EF';
      ctx.beginPath();
      ctx.arc(120, 70, 39, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#184D3D';
      for (let h = 0; h < 12; h++) {
        const ang = (h * Math.PI) / 6;
        const tx = Math.round(120 + Math.sin(ang) * 32);
        const ty = Math.round(70 - Math.cos(ang) * 32);
        ctx.fillRect(tx - 1, ty - 1, 3, 3);
      }

      const now = new Date();
      const hrs = now.getHours() % 12;
      const mins = now.getMinutes();
      const isPm = now.getHours() >= 12;
      const hrAng = ((hrs + mins / 60) * Math.PI) / 6;
      const minAng = (mins * Math.PI) / 30;

      ctx.strokeStyle = '#184D3D';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(120, 70);
      ctx.lineTo(120 + Math.sin(hrAng) * 20, 70 - Math.cos(hrAng) * 20);
      ctx.stroke();

      ctx.strokeStyle = '#0E7C47';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(120, 70);
      ctx.lineTo(120 + Math.sin(minAng) * 30, 70 - Math.cos(minAng) * 30);
      ctx.stroke();

      ctx.fillStyle = '#D93838';
      ctx.fillRect(118, 68, 4, 4);

      ctx.fillStyle = isPm ? '#1E40AF' : '#B45309';
      ctx.fillRect(104, 86, 32, 12);
      drawText(ctx, isPm ? 'PM' : 'AM', 120, 88, '#FFFFFF', '#0F172A', 7, 'center');

      ctx.fillStyle = '#123A2E';
      ctx.fillRect(8, 120, 224, 34);
      ctx.fillStyle = '#E8F7EF';
      ctx.fillRect(11, 123, 218, 28);
      const hh = String(now.getHours()).padStart(2, '0');
      const mm = String(mins).padStart(2, '0');
      drawText(
        ctx,
        isES ? `RTC Auto-Sync: ${hh}:${mm} (${isPm ? 'PM' : 'AM'})` : `Auto-RTC Sync: ${hh}:${mm} (${isPm ? 'PM' : 'AM'})`,
        120,
        127,
        '#0E7C47',
        '#B8D8C8',
        7,
        'center'
      );
      drawText(
        ctx,
        isES ? 'Hora real del sistema precargada' : 'Real system time pre-loaded',
        120,
        139,
        '#1C2E28',
        '#D3EDE0',
        7,
        'center'
      );
      return;
    }

    const isEgg = view === 'egg';
    drawEmeraldPage2Frame(ctx, isES, isEgg);

    // =========================================================================
    // 3. RIGHT PURPLE PANEL (x = 80..239, y = 16..159) — AUTHENTIC EMERALD PALETTE
    //    Matches emeraldPatcher.ts BG0 Palette 14 pixel-for-pixel!
    // =========================================================================
    const rx = 80;
    const ry = 16;

    // Outer dark teal top strip + 2px brown bevel + Emerald Page 2 purple (#7359D6)
    ctx.fillStyle = '#7359D6';
    ctx.fillRect(rx, ry, 160, 144);
    ctx.fillStyle = '#006963';
    ctx.fillRect(rx, ry, 160, 4);
    ctx.fillStyle = '#4A4139';
    ctx.fillRect(rx, ry + 4, 160, 2);
    ctx.fillRect(rx, ry + 4, 2, 140);

    if (view === 'page2') {
      // Native Vanilla Emerald Page 2 (OBJETO, CINTAS, CARACTERIS., EXPERIENCIA) with (A) EV-IV on top bar
      drawGoldTab(ctx, rx + 11, ry + 7, 59, 9);
      drawText(ctx, isES ? 'OBJETO' : 'ITEM', rx + 22, ry + 8, '#FFFFFF', '#636163', 7);
      drawRoundedBox(ctx, rx + 6, ry + 16, 73, 14, '#CEDB7B');
      drawRoundedBox(ctx, rx + 7, ry + 17, 71, 12, '#F7FBEF');
      drawText(ctx, isES ? 'NO TIENE' : 'NONE', rx + 12, ry + 19, '#282828', '#D4D8CC', 7);

      drawGoldTab(ctx, rx + 91, ry + 7, 57, 9);
      drawText(ctx, isES ? 'CINTAS' : 'RIBBONS', rx + 100, ry + 8, '#FFFFFF', '#636163', 7);
      drawRoundedBox(ctx, rx + 83, ry + 16, 73, 14, '#CEDB7B');
      drawRoundedBox(ctx, rx + 84, ry + 17, 71, 12, '#F7FBEF');
      drawText(ctx, isES ? 'NO TIENE' : 'NONE', rx + 89, ry + 19, '#282828', '#D4D8CC', 7);

      drawGoldTab(ctx, rx + 11, ry + 32, 67, 9);
      drawText(ctx, isES ? 'CARACTERIS.' : 'STATS', rx + 16, ry + 33, '#FFFFFF', '#636163', 7);
      drawRoundedBox(ctx, rx + 6, ry + 41, 150, 50, '#CEDB7B');
      ctx.fillStyle = '#F7FBEF';
      ctx.fillRect(rx + 48, ry + 43, 36, 46);
      ctx.fillRect(rx + 124, ry + 43, 30, 46);

      drawText(ctx, isES ? 'PS' : 'HP', rx + 18, ry + 46, '#FFFFFF', '#636163', 7);
      drawText(ctx, isES ? 'ATAQUE' : 'ATTACK', rx + 9, ry + 61, '#FFFFFF', '#636163', 7);
      drawText(ctx, isES ? 'DEFENSA' : 'DEFENSE', rx + 9, ry + 76, '#FFFFFF', '#636163', 7);
      drawText(ctx, '23/23', rx + 82, ry + 46, '#282828', '#D4D8CC', 7, 'right');
      drawText(ctx, '12', rx + 80, ry + 61, '#282828', '#D4D8CC', 7, 'right');
      drawText(ctx, '10', rx + 80, ry + 76, '#282828', '#D4D8CC', 7, 'right');

      drawText(ctx, isES ? 'AT.ESP' : 'SP.ATK', rx + 87, ry + 46, '#FFFFFF', '#636163', 7);
      drawText(ctx, isES ? 'DF.ESP' : 'SP.DEF', rx + 87, ry + 61, '#FFFFFF', '#636163', 7);
      drawText(ctx, isES ? 'VELOC.' : 'SPEED', rx + 87, ry + 76, '#FFFFFF', '#636163', 7);
      drawText(ctx, '14', rx + 150, ry + 46, '#282828', '#D4D8CC', 7, 'right');
      drawText(ctx, '13', rx + 150, ry + 61, '#282828', '#D4D8CC', 7, 'right');
      drawText(ctx, '15', rx + 150, ry + 76, '#282828', '#D4D8CC', 7, 'right');

      drawGoldTab(ctx, rx + 11, ry + 95, 67, 9);
      drawText(ctx, isES ? 'EXPERIENCIA' : 'EXP. POINTS', rx + 15, ry + 96, '#FFFFFF', '#636163', 7);
      drawRoundedBox(ctx, rx + 6, ry + 104, 150, 29, '#CEDB7B');
      ctx.fillStyle = '#F7FBEF';
      ctx.fillRect(rx + 84, ry + 106, 70, 25);
      drawText(ctx, isES ? 'PUNTOS EXP.' : 'EXP. POINTS', rx + 10, ry + 108, '#FFFFFF', '#636163', 7);
      drawText(ctx, isES ? 'SIG. NIVEL' : 'NEXT LV.', rx + 10, ry + 120, '#FFFFFF', '#636163', 7);
      drawText(ctx, '270', rx + 150, ry + 108, '#282828', '#D4D8CC', 7, 'right');
      drawText(ctx, '45', rx + 150, ry + 120, '#282828', '#D4D8CC', 7, 'right');

      drawText(ctx, 'EXP', rx + 66, ry + 135, '#F8B800', '#4A3939', 6.5);
      ctx.fillStyle = '#F7FBEF';
      ctx.fillRect(rx + 84, ry + 135, 70, 6);
      ctx.fillStyle = '#4A4139';
      ctx.fillRect(rx + 85, ry + 136, 68, 4);
      ctx.fillStyle = '#50C8F8';
      ctx.fillRect(rx + 85, ry + 136, 30, 4);
      return;
    }

    // --- SECTION 1: TOP GOLDEN TABS & CREAM VALUE BOXES (P. OCULTO / POTENCIA) ---
    drawGoldTab(ctx, rx + 11, ry + 7, 59, 9);
    drawText(ctx, isES ? 'P. OCULTO' : 'H. POWER', rx + 16, ry + 8, '#FFFFFF', '#636163', 7);
    drawRoundedBox(ctx, rx + 6, ry + 16, 73, 14, '#CEDB7B');
    drawRoundedBox(ctx, rx + 7, ry + 17, 71, 12, '#F7FBEF');
    drawText(
      ctx,
      isEgg ? '?' : isES ? 'VENENO' : 'POISON',
      isEgg ? rx + 38 : rx + 12,
      ry + 19,
      '#282828',
      '#D4D8CC',
      7
    );

    drawGoldTab(ctx, rx + 91, ry + 7, 57, 9);
    drawText(ctx, isES ? 'POTENCIA' : 'POWER', rx + 98, ry + 8, '#FFFFFF', '#636163', 7);
    drawRoundedBox(ctx, rx + 83, ry + 16, 73, 14, '#CEDB7B');
    drawRoundedBox(ctx, rx + 84, ry + 17, 71, 12, '#F7FBEF');
    drawText(
      ctx,
      isEgg ? (isES ? 'POT: ?' : 'PWR: ?') : isES ? 'POT: 70' : 'PWR: 70',
      rx + 90,
      ry + 19,
      '#282828',
      '#D4D8CC',
      7
    );

    // --- SECTION 2: STATS TABLE (CARACTERIS. / STATS) ---
    drawGoldTab(ctx, rx + 11, ry + 31, 67, 9);
    drawText(ctx, isES ? 'CARACTERIS.' : 'STATS', rx + 16, ry + 32, '#FFFFFF', '#636163', 7);

    // Olive rounded card (#CEDB7B) + Cream data grid (#F7FBEF)
    drawRoundedBox(ctx, rx + 6, ry + 40, 150, 72, '#CEDB7B');
    ctx.fillStyle = '#F7FBEF';
    ctx.fillRect(rx + 53, ry + 51, 102, 60);
    ctx.fillStyle = '#A8B858';
    ctx.fillRect(rx + 87, ry + 41, 1, 70);
    ctx.fillRect(rx + 121, ry + 41, 1, 70);

    // Column headers on olive header band
    drawText(ctx, isES ? 'ESTAD.' : 'STAT', rx + 10, ry + 42, '#FFFFFF', '#636163', 7);
    drawText(ctx, 'BS', rx + 65, ry + 42, '#FFFFFF', '#636163', 7);
    drawText(ctx, 'EV', rx + 99, ry + 42, '#FFFFFF', '#636163', 7);
    drawText(ctx, 'IV', rx + 134, ry + 42, '#FFFFFF', '#636163', 7);

    // Exact Treecko Grosera/Sassy stats (+DF.E red 22, -VEL blue 3)
    const rows = isES
      ? [
          { lbl: 'PS', bs: '40', ev: '1', iv: '22', mod: 0 },
          { lbl: 'ATQ', bs: '45', ev: '1', iv: '7', mod: 0 },
          { lbl: 'DEF', bs: '35', ev: '0', iv: '26', mod: 0 },
          { lbl: 'AT.E', bs: '65', ev: '1', iv: '18', mod: 0 },
          { lbl: 'DF.E', bs: '55', ev: '0', iv: '22', mod: 1 },
          { lbl: 'VEL', bs: '70', ev: '1', iv: '3', mod: -1 },
        ]
      : [
          { lbl: 'HP', bs: '40', ev: '1', iv: '22', mod: 0 },
          { lbl: 'ATK', bs: '45', ev: '1', iv: '7', mod: 0 },
          { lbl: 'DEF', bs: '35', ev: '0', iv: '26', mod: 0 },
          { lbl: 'SPA', bs: '65', ev: '1', iv: '18', mod: 0 },
          { lbl: 'SPD', bs: '55', ev: '0', iv: '22', mod: 1 },
          { lbl: 'SPE', bs: '70', ev: '1', iv: '3', mod: -1 },
        ];

    rows.forEach((r, idx) => {
      const rowY = ry + 52 + idx * 10;
      if (idx < 5) {
        ctx.fillStyle = '#A8B858';
        ctx.fillRect(rx + 7, rowY + 8, 148, 1);
      }
      const lblCol = !isEgg && r.mod > 0 ? '#F02828' : !isEgg && r.mod < 0 ? '#2088F8' : '#FFFFFF';
      drawText(ctx, r.lbl, rx + 10, rowY, lblCol, '#636163', 7);
      if (!isEgg && r.mod !== 0) {
        const signX = rx + 10 + r.lbl.length * 4.7 + 1;
        drawText(
          ctx,
          r.mod > 0 ? '+' : '-',
          signX,
          rowY,
          r.mod > 0 ? '#F02828' : '#2088F8',
          undefined,
          7
        );
      }
      if (isEgg) {
        drawText(ctx, '?', rx + 81, rowY, '#282828', '#D4D8CC', 7, 'right');
        drawText(ctx, '?', rx + 115, rowY, '#282828', '#D4D8CC', 7, 'right');
        drawText(ctx, '?', rx + 149, rowY, '#282828', '#D4D8CC', 7, 'right');
      } else {
        drawText(ctx, r.bs, rx + 81, rowY, '#282828', '#D4D8CC', 7, 'right');
        drawText(ctx, r.ev, rx + 115, rowY, '#282828', '#D4D8CC', 7, 'right');
        const ivCol = r.mod > 0 ? '#F02828' : r.mod < 0 ? '#2088F8' : '#282828';
        drawText(ctx, r.iv, rx + 149, rowY, ivCol, '#D4D8CC', 7, 'right');
      }
    });

    // --- SECTION 3: BOTTOM TOTALS CARD (TOTALES / TOTALS) ---
    drawGoldTab(ctx, rx + 11, ry + 113, 51, 9);
    drawText(ctx, isES ? 'TOTALES' : 'TOTALS', rx + 16, ry + 114, '#FFFFFF', '#636163', 7);
    drawText(ctx, isES ? 'ESTABLE V2.4' : 'STABLE V2.4', rx + 97, ry + 114, '#FFFFFF', '#636163', 6.5);

    drawRoundedBox(ctx, rx + 6, ry + 122, 150, 21, '#CEDB7B');
    ctx.fillStyle = '#F7FBEF';
    ctx.fillRect(rx + 53, ry + 123, 34, 9);
    ctx.fillRect(rx + 132, ry + 123, 23, 9);
    ctx.fillRect(rx + 53, ry + 133, 102, 9);
    ctx.fillStyle = '#A8B858';
    ctx.fillRect(rx + 7, ry + 132, 148, 1);

    drawText(ctx, 'TOTAL BS', rx + 9, ry + 124, '#FFFFFF', '#636163', 6.5);
    drawText(ctx, 'TOTAL IV:', rx + 89, ry + 124, '#FFFFFF', '#636163', 6.5);
    drawText(ctx, 'TOTAL EV:', rx + 9, ry + 134, '#FFFFFF', '#636163', 6.5);

    drawText(ctx, isEgg ? '?' : '310', rx + 82, ry + 124, '#282828', '#D4D8CC', 7, 'right');
    drawText(ctx, isEgg ? '?' : '98', rx + 151, ry + 124, '#282828', '#D4D8CC', 7, 'right');
    drawText(ctx, isEgg ? '?' : '4', rx + 82, ry + 134, '#282828', '#D4D8CC', 7, 'right');

    // Bottom-right Red Circle (B) + SALIR / EXIT
    const bx = isES ? rx + 108 : rx + 113;
    drawRedBButton(ctx, bx, ry + 133);
    drawText(ctx, isES ? 'SALIR' : 'EXIT', bx + 12, ry + 134, '#282828', '#D4D8CC', 7);
  }, [target, isES, view, staticPreviewSrc]);

  return (
    <div className="space-y-3">
      <div className="bg-[#090C11] border border-[#1E3B30] rounded-lg p-3">
        <div className="w-full aspect-[3/2] bg-black rounded overflow-hidden border border-[#183027]">
          {staticPreviewSrc ? (
            <img
              src={staticPreviewSrc}
              alt={isES ? `Vista previa Esmeralda (${view})` : `Emerald preview (${view})`}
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

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        {(
          [
            ['page2', tabs.page2],
            ['window', tabs.pokemon],
            ['egg', tabs.egg],
            ['repel', tabs.repel],
            ['clock', tabs.clock],
            ['card', tabs.card],
          ] as Array<[EmeraldPreviewView, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setView(id)}
            className={`px-2 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
              view === id
                ? 'bg-[#059669] border-[#059669] text-white'
                : 'bg-[#121720] border-[#252E3E] text-[#9BA8BE] hover:text-white'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
};
