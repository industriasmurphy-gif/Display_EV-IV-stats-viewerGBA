import React, { useEffect, useRef, useState } from 'react';
import { RubyTargetId } from '../lib/gbaRomEngine';
import { UI_COPY, UiLang } from '../lib/i18n';
import { drawTrainerCardPreview } from './trainerCardPreviewHelper';
import { useCustomPreviewImage } from './previewAssetHelper';

export type NativePreviewView = 'page2' | 'window' | 'egg' | 'repel' | 'clock' | 'card';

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
  drawText(ctx, 'A', x + 6, y + 2, '#F8F8F8', undefined, 8, 'center');
}

function drawMiniBButton(ctx: CanvasRenderingContext2D, x: number, y: number) {
  ctx.fillStyle = '#F02828';
  ctx.fillRect(x + 2, y, 5, 9);
  ctx.fillRect(x + 1, y + 1, 7, 7);
  ctx.fillRect(x, y + 2, 9, 5);
  drawText(ctx, 'B', x + 4.5, y + 1, '#F8F8F8', undefined, 7, 'center');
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

  const isSapphire = target === 'AXPS' || target === 'AXPE';
  const editionFolder = isSapphire ? 'sapphire' : 'ruby';

  // Automatically loads matching capture from `public/previews/{ruby|sapphire|hoenn}/` if present,
  // falling back cleanly to the live 240x160 pixel-art canvas otherwise.
  const staticPreviewSrc = useCustomPreviewImage('hoenn', isES ? 'es' : 'en', view, editionFolder);

  useEffect(() => {
    if (staticPreviewSrc) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;

    if (view === 'card') {
      const cardTheme = isSapphire ? 'sapphire' : 'ruby';
      drawTrainerCardPreview(ctx, cardTheme, isES);
      return;
    }

    if (view === 'clock') {
      // Ruby/Sapphire Bedroom Wall Clock Auto-Synced to Real RTC Time
      ctx.fillStyle = isSapphire ? '#1E3A6E' : '#6E1E2B';
      ctx.fillRect(0, 0, 240, 160);
      ctx.fillStyle = isSapphire ? '#295092' : '#8C2939';
      for (let y = 0; y < 160; y += 8) ctx.fillRect(0, y, 240, 4);

      ctx.fillStyle = '#332B27';
      ctx.beginPath();
      ctx.arc(120, 70, 44, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#F8F8F8';
      ctx.beginPath();
      ctx.arc(120, 70, 39, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#303030';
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

      ctx.strokeStyle = '#303030';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(120, 70);
      ctx.lineTo(120 + Math.sin(hrAng) * 20, 70 - Math.cos(hrAng) * 20);
      ctx.stroke();

      ctx.strokeStyle = isSapphire ? '#2563EB' : '#D92D4B';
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

      ctx.fillStyle = '#332B27';
      ctx.fillRect(8, 120, 224, 34);
      ctx.fillStyle = '#F8F8F8';
      ctx.fillRect(11, 123, 218, 28);
      const hh = String(now.getHours()).padStart(2, '0');
      const mm = String(mins).padStart(2, '0');
      drawText(
        ctx,
        isES ? `RTC Auto-Sync: ${hh}:${mm} (${isPm ? 'PM' : 'AM'})` : `Auto-RTC Sync: ${hh}:${mm} (${isPm ? 'PM' : 'AM'})`,
        120,
        127,
        isSapphire ? '#1D4ED8' : '#BE123C',
        '#D0D0D0',
        7,
        'center'
      );
      drawText(
        ctx,
        isES ? 'Hora real del sistema precargada' : 'Real system time pre-loaded',
        120,
        139,
        '#303030',
        '#D0D0D0',
        7,
        'center'
      );
      return;
    }

    if (view === 'repel') {
      // English Ruby/Sapphire Overworld + Native Repel Warning Dialog + YES/NO Box
      ctx.fillStyle = '#78C8A0';
      ctx.fillRect(0, 0, 240, 160);
      // Grass texture dots
      ctx.fillStyle = '#60B088';
      for (let gx = 4; gx < 240; gx += 12) {
        for (let gy = 4; gy < 112; gy += 12) {
          ctx.fillRect(gx, gy, 2, 2);
          ctx.fillRect(gx + 6, gy + 6, 2, 2);
        }
      }
      // Sandy path
      ctx.fillStyle = '#DFC888';
      ctx.fillRect(0, 68, 178, 34);
      ctx.fillRect(142, 0, 36, 110);
      ctx.fillStyle = '#C8B070';
      for (let px = 8; px < 172; px += 16) {
        ctx.fillRect(px, 76, 3, 2);
        ctx.fillRect(px + 8, 90, 3, 2);
      }
      // Mini Pokémon Center silhouette
      ctx.fillStyle = '#E05048';
      ctx.fillRect(50, 10, 62, 24);
      ctx.fillStyle = '#F07860';
      ctx.fillRect(54, 12, 54, 18);
      ctx.fillStyle = '#E8ECF4';
      ctx.fillRect(52, 34, 58, 28);
      ctx.fillStyle = '#58A0E8';
      ctx.fillRect(62, 42, 16, 20);
      ctx.fillStyle = '#D83838';
      ctx.fillRect(75, 16, 12, 12);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(78, 19, 6, 6);
      // Player sprite on path
      ctx.fillStyle = '#D83838';
      ctx.fillRect(114, 68, 10, 6);
      ctx.fillStyle = '#F8D0A8';
      ctx.fillRect(115, 74, 8, 5);
      ctx.fillStyle = '#E84838';
      ctx.fillRect(114, 79, 10, 6);
      ctx.fillStyle = '#384868';
      ctx.fillRect(115, 85, 8, 5);

      // Native Floating YES / NO Window (right side above dialog)
      drawRoundedBox(ctx, 161, 64, 54, 46, '#383040');
      drawRoundedBox(ctx, 163, 66, 50, 42, '#9890A8');
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(166, 69, 44, 36);
      // Red selection border around YES
      ctx.strokeStyle = '#F04040';
      ctx.lineWidth = 1;
      ctx.strokeRect(167.5, 70.5, 41, 16);
      drawText(ctx, 'YES', 172, 74, '#383838', '#D8D8D8', 8);
      drawText(ctx, 'NO', 172, 91, '#383838', '#D8D8D8', 8);

      // Native Ruby/Sapphire Bottom Message Box
      drawRoundedBox(ctx, 4, 114, 232, 42, '#58A0E0');
      drawRoundedBox(ctx, 6, 116, 228, 38, '#A0D0F8');
      drawRoundedBox(ctx, 8, 118, 224, 34, '#FFFFFF');
      drawText(ctx, '(!)', 16, 123, '#2860E0', '#C0D0F0', 8);
      drawText(ctx, "REPEL's effect wore off.", 38, 123, '#E82020', '#F8C0C0', 8);
      drawText(ctx, 'Use another REPEL?', 16, 137, '#E82020', '#F8C0C0', 8);
      return;
    }

    const isEggView = view === 'egg';

    // =========================================================================
    // 1. NATIVE RUBY & SAPPHIRE TOP BAR (y = 0..15)
    // =========================================================================
    ctx.fillStyle = '#F8F0B8';
    ctx.fillRect(0, 0, 240, 16);
    ctx.fillStyle = '#E0C848';
    ctx.fillRect(0, 0, 150, 16);
    ctx.fillStyle = '#889060';
    ctx.fillRect(0, 0, 114, 16);

    const headerTitle = isEggView
      ? isES
        ? 'INFO. POKÉMON'
        : 'POKEMON INFO'
      : isES
        ? 'HABIL. POKÉMON'
        : 'POKEMON SKILLS';
    drawText(ctx, headerTitle, 4, 4, '#F8F8F8', '#505838', 7);

    // 4 native page indicator dots
    const activeDot = isEggView ? 0 : 1;
    [92, 106, 120, 134].forEach((dx, idx) => {
      ctx.fillStyle = idx === activeDot ? '#F8F8F8' : idx < activeDot ? '#707848' : '#484030';
      ctx.fillRect(dx, 5, 6, 6);
    });

    // Top-right crisp Red Circle (A) + EV-IV on both Page 2 and EV-IV screen!
    drawRedAButton(ctx, 189, 2);
    drawText(ctx, 'EV-IV', 205, 5, '#303030', '#C0C0C0', 7);

    // =========================================================================
    // 2. NATIVE LEFT LAVENDER PORTRAIT CARD (x = 0..79, y = 16..159)
    // =========================================================================
    ctx.fillStyle = '#6B5952';
    ctx.fillRect(0, 16, 80, 144);
    ctx.fillStyle = '#BDAAEF';
    ctx.fillRect(0, 16, 79, 134);
    ctx.fillStyle = '#9080B8';
    ctx.fillRect(78, 16, 1, 134);

    drawText(ctx, isEggView ? 'Nº ???' : 'No004', 6, 20, '#F8F8F8', '#8070A0', 8);

    // White horizontal-striped sprite frame
    ctx.fillStyle = '#F8F8F8';
    ctx.fillRect(8, 32, 64, 62);
    ctx.fillStyle = '#E8E8EC';
    for (let sy = 34; sy < 94; sy += 4) {
      ctx.fillRect(8, sy, 64, 2);
    }

    if (isEggView) {
      drawEggSprite(ctx, 40, 64);
      drawText(ctx, isES ? 'HUEVO' : 'EGG', 6, 100, '#F8F8F8', '#8070A0', 8);
      drawText(ctx, isES ? 'PASOS:' : 'STEPS:', 4, 113, '#F8F8F8', '#8070A0', 7);
      drawText(ctx, '5355', 4, 121, '#F8F8F8', '#8070A0', 7);
    } else {
      drawTreeckoSprite(ctx, 40, 65);
      drawText(ctx, 'TREECKO', 6, 100, '#F8F8F8', '#8070A0', 8);
      if (view === 'page2') {
        drawText(ctx, '/TREECKO', 5, 114, '#F8F8F8', '#8070A0', 8);
      } else {
        drawText(ctx, isES ? 'NAT:GROSERA' : 'NAT:IMPISH', 4, 113, '#F8F8F8', '#8070A0', 6.5);
        drawText(ctx, isES ? 'FEL:32%' : 'HAP:27%', 4, 121, '#F8F8F8', '#8070A0', 6.5);
      }
      drawPokeballIcon(ctx, 3, 134);
      drawText(ctx, isES ? 'Nv7' : 'Lv5', 24, 136, '#F8F8F8', '#8070A0', 8);
      drawText(ctx, '♂', 56, 135, '#28A0F8', '#185088', 9);
    }

    // =========================================================================
    // 3. RIGHT PANEL (x = 80..239, y = 16..159)
    // =========================================================================
    const rx = 80;
    const ry = 16;

    // Exact native Ruby/Sapphire dark teal background + brown outer frame (top 4px, bottom 7px) + 2px #4A4139 bevel
    ctx.fillStyle = '#29717B';
    ctx.fillRect(rx, ry, 160, 144);
    ctx.fillStyle = '#6B5952';
    ctx.fillRect(rx, ry, 160, 4);
    ctx.fillRect(rx, ry + 137, 160, 7);
    ctx.fillStyle = '#4A4139';
    ctx.fillRect(rx, ry + 4, 160, 2);
    ctx.fillRect(rx, ry + 4, 2, 133);
    ctx.fillRect(rx, ry + 135, 160, 2);

    if (view === 'page2') {
      // Native Vanilla Page 2 (ITEM, RIBBONS, STATS, EXP. POINTS)
      drawGoldTab(ctx, rx + 11, ry + 4, 59, 9);
      drawText(ctx, isES ? 'OBJETO' : 'ITEM', rx + 22, ry + 5, '#F8F8F8', '#408060', 7);
      drawRoundedBox(ctx, rx + 6, ry + 13, 73, 14, '#70D0A0');
      drawRoundedBox(ctx, rx + 7, ry + 14, 71, 12, '#F8F8F8');
      drawText(ctx, isES ? 'NO TIENE' : 'NONE', rx + 12, ry + 16, '#303030', '#C0C0C0', 7);

      drawGoldTab(ctx, rx + 91, ry + 4, 57, 9);
      drawText(ctx, isES ? 'CINTAS' : 'RIBBONS', rx + 100, ry + 5, '#F8F8F8', '#408060', 7);
      drawRoundedBox(ctx, rx + 83, ry + 13, 73, 14, '#70D0A0');
      drawRoundedBox(ctx, rx + 84, ry + 14, 71, 12, '#F8F8F8');
      drawText(ctx, isES ? 'NO TIENE' : 'NONE', rx + 89, ry + 16, '#303030', '#C0C0C0', 7);

      drawGoldTab(ctx, rx + 11, ry + 28, 67, 9);
      drawText(ctx, isES ? 'CARACTERIS.' : 'STATS', rx + 16, ry + 29, '#F8F8F8', '#408060', 7);
      drawRoundedBox(ctx, rx + 6, ry + 37, 150, 50, '#70D0A0');
      ctx.fillStyle = '#F8F8F8';
      ctx.fillRect(rx + 48, ry + 39, 36, 46);
      ctx.fillRect(rx + 124, ry + 39, 30, 46);

      drawText(ctx, isES ? 'PS' : 'HP', rx + 18, ry + 42, '#F8F8F8', '#408060', 7);
      drawText(ctx, isES ? 'ATAQUE' : 'ATTACK', rx + 9, ry + 57, '#F8F8F8', '#408060', 7);
      drawText(ctx, isES ? 'DEFENSA' : 'DEFENSE', rx + 9, ry + 72, '#F8F8F8', '#408060', 7);
      drawText(ctx, '19/19', rx + 82, ry + 42, '#303030', '#C0C0C0', 7, 'right');
      drawText(ctx, '10', rx + 80, ry + 57, '#303030', '#C0C0C0', 7, 'right');
      drawText(ctx, '8', rx + 80, ry + 72, '#303030', '#C0C0C0', 7, 'right');

      drawText(ctx, isES ? 'AT.ESP' : 'SP.ATK', rx + 87, ry + 42, '#F8F8F8', '#408060', 7);
      drawText(ctx, isES ? 'DF.ESP' : 'SP.DEF', rx + 87, ry + 57, '#F8F8F8', '#408060', 7);
      drawText(ctx, isES ? 'VELOC.' : 'SPEED', rx + 87, ry + 72, '#F8F8F8', '#408060', 7);
      drawText(ctx, '9', rx + 150, ry + 42, '#303030', '#C0C0C0', 7, 'right');
      drawText(ctx, '11', rx + 150, ry + 57, '#303030', '#C0C0C0', 7, 'right');
      drawText(ctx, '12', rx + 150, ry + 72, '#303030', '#C0C0C0', 7, 'right');

      drawGoldTab(ctx, rx + 11, ry + 91, 67, 9);
      drawText(ctx, isES ? 'EXPERIENCIA' : 'EXP. POINTS', rx + 15, ry + 92, '#F8F8F8', '#408060', 7);
      drawRoundedBox(ctx, rx + 6, ry + 100, 150, 29, '#70D0A0');
      ctx.fillStyle = '#F8F8F8';
      ctx.fillRect(rx + 84, ry + 102, 70, 25);
      drawText(ctx, isES ? 'PUNTOS EXP.' : 'EXP. POINTS', rx + 10, ry + 104, '#F8F8F8', '#408060', 7);
      drawText(ctx, isES ? 'SIG. NIVEL' : 'NEXT LV.', rx + 10, ry + 116, '#F8F8F8', '#408060', 7);
      drawText(ctx, '150', rx + 150, ry + 104, '#303030', '#C0C0C0', 7, 'right');
      drawText(ctx, '29', rx + 150, ry + 116, '#303030', '#C0C0C0', 7, 'right');

      // Native EXP Bar
      drawText(ctx, 'EXP', rx + 66, ry + 132, '#F8B800', '#185058', 6.5);
      ctx.fillStyle = '#F8F8F8';
      ctx.fillRect(rx + 84, ry + 132, 70, 6);
      ctx.fillStyle = '#485050';
      ctx.fillRect(rx + 85, ry + 133, 68, 4);
      ctx.fillStyle = '#50C8F8';
      ctx.fillRect(rx + 85, ry + 133, 24, 4);
    } else {
      // =====================================================================
      // NATIVE PAGE-2 EV-IV OVERLAY (Ruby/Sapphire Teal/Mint/Gold Template)
      // =====================================================================
      drawGoldTab(ctx, rx + 11, ry + 4, 59, 9);
      drawText(ctx, isES ? 'P. OCULTO' : 'H. POWER', rx + 16, ry + 5, '#F8F8F8', '#408060', 7);
      drawRoundedBox(ctx, rx + 6, ry + 13, 73, 14, '#70D0A0');
      drawRoundedBox(ctx, rx + 7, ry + 14, 71, 12, '#F8F8F8');
      drawText(
        ctx,
        isEggView ? '?' : isES ? 'VENENO' : 'POISON',
        isEggView ? rx + 38 : rx + 12,
        ry + 16,
        '#303030',
        '#C0C0C0',
        7
      );

      drawGoldTab(ctx, rx + 91, ry + 4, 57, 9);
      drawText(ctx, isES ? 'POTENCIA' : 'POWER', rx + 98, ry + 5, '#F8F8F8', '#408060', 7);
      drawRoundedBox(ctx, rx + 83, ry + 13, 73, 14, '#70D0A0');
      drawRoundedBox(ctx, rx + 84, ry + 14, 71, 12, '#F8F8F8');
      drawText(
        ctx,
        isEggView ? (isES ? 'POT: ?' : 'PWR: ?') : isES ? 'POT: 70' : 'PWR: 70',
        rx + 90,
        ry + 16,
        '#303030',
        '#C0C0C0',
        7
      );

      drawGoldTab(ctx, rx + 11, ry + 28, 67, 9);
      drawText(ctx, isES ? 'CARACTERIS.' : 'STATS', rx + 16, ry + 29, '#F8F8F8', '#408060', 7);

      drawRoundedBox(ctx, rx + 6, ry + 37, 150, 72, '#70D0A0');
      ctx.fillStyle = '#F8F8F8';
      ctx.fillRect(rx + 53, ry + 48, 102, 60);
      ctx.fillStyle = '#50A880';
      ctx.fillRect(rx + 87, ry + 38, 1, 70);
      ctx.fillRect(rx + 121, ry + 38, 1, 70);

      drawText(ctx, isES ? 'ESTAD.' : 'STAT', rx + 10, ry + 39, '#F8F8F8', '#408060', 7);
      drawText(ctx, 'BS', rx + 65, ry + 39, '#F8F8F8', '#408060', 7);
      drawText(ctx, 'EV', rx + 99, ry + 39, '#F8F8F8', '#408060', 7);
      drawText(ctx, 'IV', rx + 134, ry + 39, '#F8F8F8', '#408060', 7);

      const statRows = isES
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
            { lbl: 'DEF', bs: '35', ev: '0', iv: '26', mod: 1 },
            { lbl: 'SPA', bs: '65', ev: '1', iv: '18', mod: -1 },
            { lbl: 'SPD', bs: '55', ev: '0', iv: '22', mod: 0 },
            { lbl: 'SPE', bs: '70', ev: '1', iv: '3', mod: 0 },
          ];

      statRows.forEach((row, idx) => {
        const rowY = ry + 49 + idx * 10;
        if (idx < 5) {
          ctx.fillStyle = '#50A880';
          ctx.fillRect(rx + 7, rowY + 8, 148, 1);
        }
        const lblCol = !isEggView && row.mod > 0 ? '#F02828' : !isEggView && row.mod < 0 ? '#2088F8' : '#F8F8F8';
        drawText(ctx, row.lbl, rx + 10, rowY, lblCol, '#408060', 7);
        if (!isEggView && row.mod !== 0) {
          const signX = rx + 10 + row.lbl.length * 4.7 + 1;
          drawText(
            ctx,
            row.mod > 0 ? '+' : '-',
            signX,
            rowY,
            row.mod > 0 ? '#F02828' : '#2088F8',
            undefined,
            7
          );
        }
        if (isEggView) {
          drawText(ctx, '?', rx + 81, rowY, '#303030', '#C0C0C0', 7, 'right');
          drawText(ctx, '?', rx + 115, rowY, '#303030', '#C0C0C0', 7, 'right');
          drawText(ctx, '?', rx + 149, rowY, '#303030', '#C0C0C0', 7, 'right');
        } else {
          drawText(ctx, row.bs, rx + 81, rowY, '#303030', '#C0C0C0', 7, 'right');
          drawText(ctx, row.ev, rx + 115, rowY, '#303030', '#C0C0C0', 7, 'right');
          const ivCol = row.mod > 0 ? '#F02828' : row.mod < 0 ? '#2088F8' : '#303030';
          drawText(ctx, row.iv, rx + 149, rowY, ivCol, '#C0C0C0', 7, 'right');
        }
      });

      drawGoldTab(ctx, rx + 11, ry + 110, 51, 9);
      drawText(ctx, isES ? 'TOTALES' : 'TOTALS', rx + 15, ry + 111, '#F8F8F8', '#408060', 7);

      drawRoundedBox(ctx, rx + 6, ry + 119, 150, 22, '#70D0A0');
      ctx.fillStyle = '#F8F8F8';
      ctx.fillRect(rx + 53, ry + 120, 34, 10);
      ctx.fillRect(rx + 132, ry + 120, 23, 10);
      ctx.fillRect(rx + 53, ry + 130, 102, 10);
      ctx.fillStyle = '#50A880';
      ctx.fillRect(rx + 7, ry + 130, 148, 1);

      drawText(ctx, 'TOTAL BS', rx + 9, ry + 121, '#F8F8F8', '#408060', 6.5);
      drawText(ctx, 'TOTAL IV:', rx + 89, ry + 121, '#F8F8F8', '#408060', 6.5);
      drawText(ctx, 'TOTAL EV:', rx + 9, ry + 132, '#F8F8F8', '#408060', 6.5);

      drawText(ctx, isEggView ? '?' : '310', rx + 82, ry + 121, '#303030', '#C0C0C0', 7, 'right');
      drawText(ctx, isEggView ? '?' : '98', rx + 151, ry + 121, '#303030', '#C0C0C0', 7, 'right');
      drawText(ctx, isEggView ? '?' : '4', rx + 82, ry + 132, '#303030', '#C0C0C0', 7, 'right');

      const bx = isES ? rx + 108 : rx + 113;
      drawMiniBButton(ctx, bx, ry + 131);
      drawText(ctx, isES ? 'SALIR' : 'EXIT', bx + 12, ry + 132, '#303030', '#C0C0C0', 7);
    }
  }, [target, isES, view, staticPreviewSrc]);

  return (
    <div className="space-y-3">
      <div className="bg-[#090C11] border border-[#252E3E] rounded-lg p-3">
        <div className="w-full aspect-[3/2] bg-black rounded overflow-hidden border border-[#1E2634]">
          {staticPreviewSrc ? (
            <img
              src={staticPreviewSrc}
              alt={
                view === 'repel'
                  ? 'Vista previa aviso de Repelente reutilizable Sí / No en Pokémon Rubí en español'
                  : isES
                    ? view === 'page2'
                      ? 'Vista previa Página 2 en español con botón (A) EV-IV'
                      : 'Vista previa pantalla EV-IV en español'
                    : 'English Ruby EV-IV screen preview'
              }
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
          ] as Array<[NativePreviewView, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setView(id)}
            className={`px-2 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
              view === id
                ? isSapphire
                  ? 'bg-[#2563EB] border-[#2563EB] text-white'
                  : 'bg-[#D92D4B] border-[#D92D4B] text-white'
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
