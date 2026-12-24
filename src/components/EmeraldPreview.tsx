import React, { useEffect, useRef, useState } from 'react';
import { EmeraldTargetId } from '../lib/emeraldRomEngine';
import { UiLang } from '../lib/i18n';

export type EmeraldPreviewView = 'window' | 'egg' | 'repel' | 'clock';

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

function drawTreeckoSprite(ctx: CanvasRenderingContext2D, cx: number, cy: number) {
  // Tail (dark forest green)
  ctx.fillStyle = '#1E6B47';
  ctx.fillRect(cx - 20, cy + 4, 12, 8);
  ctx.fillRect(cx - 24, cy + 1, 8, 7);
  // Head & body (emerald leaf green)
  ctx.fillStyle = '#48C070';
  ctx.fillRect(cx - 9, cy - 16, 17, 13);
  ctx.fillRect(cx - 7, cy - 3, 13, 15);
  // Crimson belly
  ctx.fillStyle = '#DC4C4C';
  ctx.fillRect(cx - 4, cy + 1, 9, 10);
  // Golden eye
  ctx.fillStyle = '#FACC15';
  ctx.fillRect(cx + 1, cy - 12, 5, 5);
  ctx.fillStyle = '#1E293B';
  ctx.fillRect(cx + 3, cy - 11, 2, 4);
  // Limbs
  ctx.fillStyle = '#38A85E';
  ctx.fillRect(cx - 10, cy, 4, 6);
  ctx.fillRect(cx + 6, cy, 4, 6);
  ctx.fillRect(cx - 6, cy + 12, 4, 6);
  ctx.fillRect(cx + 2, cy + 12, 4, 6);
}

function drawEggSprite(ctx: CanvasRenderingContext2D, cx: number, cy: number) {
  ctx.fillStyle = '#264638';
  ctx.fillRect(cx - 10, cy - 12, 20, 26);
  ctx.fillRect(cx - 8, cy - 15, 16, 32);
  ctx.fillRect(cx - 12, cy - 7, 24, 18);
  ctx.fillStyle = '#F0EBD2';
  ctx.fillRect(cx - 9, cy - 11, 18, 24);
  ctx.fillRect(cx - 7, cy - 14, 14, 30);
  ctx.fillRect(cx - 11, cy - 6, 22, 16);
  ctx.fillStyle = '#D8D0B0';
  ctx.fillRect(cx - 9, cy + 5, 18, 8);
  ctx.fillStyle = '#4CA872';
  ctx.fillRect(cx - 7, cy - 6, 5, 5);
  ctx.fillRect(cx + 3, cy - 1, 6, 5);
  ctx.fillRect(cx - 3, cy + 6, 5, 4);
}

function drawEmeraldSummaryBg(ctx: CanvasRenderingContext2D, isES: boolean, isEgg: boolean) {
  // Emerald Hoenn Summary top bar (teal-emerald header, y=0..16)
  ctx.fillStyle = '#1A6B5C';
  ctx.fillRect(0, 0, 240, 16);
  ctx.fillStyle = '#28907C';
  ctx.fillRect(0, 0, 118, 15);
  drawText(ctx, isES ? 'DATOS POKÉMON' : 'POKEMON SKILLS', 4, 4, '#FFFFFF', '#0E3F35', 7);

  // Page dots in top bar
  ctx.fillStyle = '#10463C';
  ctx.fillRect(114, 5, 6, 6);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(124, 5, 6, 6);
  ctx.fillStyle = '#10463C';
  ctx.fillRect(134, 5, 6, 6);

  // Main background (Emerald aqua-teal patterned area)
  ctx.fillStyle = '#207C6E';
  ctx.fillRect(0, 16, 240, 144);
  ctx.fillStyle = '#268C7D';
  for (let y = 16; y < 160; y += 8) {
    ctx.fillRect(0, y, 240, 4);
  }

  // Left Pokémon Portrait Card (x=4..84, y=20..148)
  ctx.fillStyle = '#123A2E';
  ctx.fillRect(4, 20, 80, 128);
  ctx.fillStyle = '#E8F7EF';
  ctx.fillRect(6, 22, 76, 124);
  ctx.fillStyle = '#1D6B57';
  ctx.fillRect(6, 22, 76, 16);
  drawText(
    ctx,
    isEgg ? (isES ? 'HUEVO' : 'EGG') : 'TREECKO',
    10,
    26,
    '#FFFFFF',
    '#0E3B2E',
    7
  );
  if (!isEgg) {
    drawText(ctx, isES ? 'Nv.50' : 'Lv.50', 10, 42, '#1C2E28', '#B8D4C6', 7);
    drawText(ctx, '♂', 70, 42, '#2563EB', '#B8D4C6', 8);
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(10, 54, 68, 62);
  if (isEgg) {
    drawEggSprite(ctx, 44, 85);
    drawText(ctx, isES ? 'CRÍA' : 'HATCH', 44, 124, '#1D6B57', '#D3EDE0', 7, 'center');
  } else {
    drawTreeckoSprite(ctx, 46, 86);
    drawText(ctx, 'No.252', 44, 124, '#1C2E28', '#D3EDE0', 7, 'center');
  }
}

export const EmeraldPreview: React.FC<EmeraldPreviewProps> = ({
  target,
  uiLang = 'es',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [view, setView] = useState<EmeraldPreviewView>('window');
  const isES = target === 'BPES';

  const tabLabels =
    uiLang === 'es'
      ? {
          window: 'EV-IV (A)',
          egg: 'Huevo',
          repel: 'Repelente',
          clock: 'Reloj RTC',
        }
      : {
          window: 'EV-IV (A)',
          egg: 'Egg',
          repel: 'Repel',
          clock: 'RTC Clock',
        };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;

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

      // Clock Face (center 120, 72)
      ctx.fillStyle = '#123A2E';
      ctx.beginPath();
      ctx.arc(120, 70, 44, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#E8F7EF';
      ctx.beginPath();
      ctx.arc(120, 70, 39, 0, Math.PI * 2);
      ctx.fill();

      // Clock ticks
      ctx.fillStyle = '#184D3D';
      for (let h = 0; h < 12; h++) {
        const ang = (h * Math.PI) / 6;
        const tx = Math.round(120 + Math.sin(ang) * 32);
        const ty = Math.round(70 - Math.cos(ang) * 32);
        ctx.fillRect(tx - 1, ty - 1, 3, 3);
      }

      // Live system clock hands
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

      // AM/PM Pill
      ctx.fillStyle = isPm ? '#1E40AF' : '#B45309';
      ctx.fillRect(104, 86, 32, 12);
      drawText(ctx, isPm ? 'PM' : 'AM', 120, 88, '#FFFFFF', '#0F172A', 7, 'center');

      // Bottom Dialog Box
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
    drawEmeraldSummaryBg(ctx, isES, isEgg);

    // =========================================================================
    // EMERALD BG0 OVERLAY WINDOW (left=11->88px, top=2->16px, w=152px, h=136px)
    // Matches Palette 14 in emeraldPatcher.ts pixel-for-pixel!
    // =========================================================================
    const ox = 88;
    const oy = 16;
    const ow = 152;
    const oh = 136;

    // Outer border (#123A2E) + Soft Mint Card BG (#E8F7EF)
    ctx.fillStyle = '#123A2E';
    ctx.fillRect(ox, oy, ow, oh);
    ctx.fillStyle = '#E8F7EF';
    ctx.fillRect(ox + 1, oy + 1, ow - 2, oh - 2);

    // Header Bar (#184D3D)
    ctx.fillStyle = '#184D3D';
    ctx.fillRect(ox + 1, oy + 1, ow - 2, 15);
    drawText(ctx, isES ? 'ESTAD.' : 'STAT', ox + 6, oy + 4, '#FFFFFF', '#0F3328', 7);
    drawText(ctx, 'EV', ox + 58, oy + 4, '#FFFFFF', '#0F3328', 7);
    drawText(ctx, 'IV', ox + 93, oy + 4, '#FFFFFF', '#0F3328', 7);
    drawText(ctx, 'TOT', ox + 122, oy + 4, '#FFFFFF', '#0F3328', 7);

    // 6 Stat Rows (Timid / Miedosa: +VEL Red, -ATQ Blue)
    const rows = isES
      ? [
          { name: 'PS', ev: '4', iv: '31', tot: '116', mod: 0 },
          { name: 'ATQ', ev: '0', iv: '0', tot: '45', mod: -1 },
          { name: 'DEF', ev: '0', iv: '30', tot: '55', mod: 0 },
          { name: 'AtE', ev: '252', iv: '31', tot: '117', mod: 0 },
          { name: 'DfE', ev: '0', iv: '31', tot: '75', mod: 0 },
          { name: 'VEL', ev: '252', iv: '31', tot: '134', mod: 1 },
        ]
      : [
          { name: 'HP', ev: '4', iv: '31', tot: '116', mod: 0 },
          { name: 'ATK', ev: '0', iv: '0', tot: '45', mod: -1 },
          { name: 'DEF', ev: '0', iv: '30', tot: '55', mod: 0 },
          { name: 'SpA', ev: '252', iv: '31', tot: '117', mod: 0 },
          { name: 'SpD', ev: '0', iv: '31', tot: '75', mod: 0 },
          { name: 'SPE', ev: '252', iv: '31', tot: '134', mod: 1 },
        ];

    rows.forEach((r, i) => {
      const ry = oy + 18 + i * 13;
      if (i % 2 === 1) {
        ctx.fillStyle = '#D3EDE0';
        ctx.fillRect(ox + 1, ry, ow - 2, 13);
      }
      const pillBg = r.mod > 0 ? '#D93838' : r.mod < 0 ? '#2563EB' : '#2B7A62';
      ctx.fillStyle = pillBg;
      ctx.fillRect(ox + 4, ry + 1, 38, 11);
      drawText(ctx, r.name, ox + 23, ry + 3, '#FFFFFF', '#0F3328', 7, 'center');

      if (isEgg) {
        drawText(ctx, '0', ox + 70, ry + 3, '#1C2E28', '#A8C6B8', 7, 'right');
        drawText(ctx, '??', ox + 104, ry + 3, '#B45309', '#A8C6B8', 7, 'right');
        drawText(ctx, '---', ox + 142, ry + 3, '#1C2E28', '#A8C6B8', 7, 'right');
      } else {
        const evCol = Number(r.ev) >= 252 ? '#0E7C47' : '#1C2E28';
        const ivCol = r.iv === '31' ? '#0E7C47' : r.iv === '0' ? '#D93838' : '#1C2E28';
        drawText(ctx, r.ev, ox + 74, ry + 3, evCol, '#A8C6B8', 7, 'right');
        drawText(ctx, r.iv, ox + 106, ry + 3, ivCol, '#A8C6B8', 7, 'right');
        drawText(ctx, r.tot, ox + 144, ry + 3, '#1C2E28', '#A8C6B8', 7, 'right');
      }
    });

    // Divider (y = 97)
    ctx.fillStyle = '#B0D4C2';
    ctx.fillRect(ox + 4, oy + 97, 144, 1);

    // Footer Line 1: Nature + EV total
    drawText(
      ctx,
      isEgg ? 'NAT: ??' : isES ? 'NAT: MIEDOSA' : 'NAT: TIMID',
      ox + 5,
      oy + 100,
      '#1C2E28',
      '#A8C6B8',
      6.5
    );
    drawText(
      ctx,
      isEgg ? 'EV:0/510' : 'EV:508/510',
      ox + 146,
      oy + 100,
      isEgg ? '#1C2E28' : '#0E7C47',
      '#A8C6B8',
      6.5,
      'right'
    );

    // Footer Line 2: Hidden Power / Egg Cycles
    drawText(
      ctx,
      isEgg
        ? isES
          ? 'HUEVO  CICLOS: 20'
          : 'EGG  CYCLES: 20'
        : isES
          ? 'PO: HIELO 70'
          : 'HP: ICE 70',
      ox + 5,
      oy + 111,
      '#B45309',
      '#A8C6B8',
      7
    );

    // Bottom Strip
    ctx.fillStyle = '#184D3D';
    ctx.fillRect(ox + 1, oy + 123, ow - 2, 12);
    drawText(
      ctx,
      isES ? '[A/B] VOLVER AL RESUMEN' : '[A/B] BACK TO SUMMARY',
      ox + 76,
      oy + 125,
      '#FFFFFF',
      '#0F3328',
      6.5,
      'center'
    );
  }, [target, isES, view]);

  return (
    <div className="space-y-3">
      <div className="bg-[#090C11] border border-[#1E3B30] rounded-lg p-3">
        <div className="w-full aspect-[3/2] bg-black rounded overflow-hidden border border-[#183027]">
          <canvas
            ref={canvasRef}
            width={240}
            height={160}
            className="gba-pixel-canvas w-full h-full block"
          />
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {(
          [
            ['window', tabLabels.window],
            ['egg', tabLabels.egg],
            ['repel', tabLabels.repel],
            ['clock', tabLabels.clock],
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
