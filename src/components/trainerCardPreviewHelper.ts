/**
 * Authentic 240x160 GBA Trainer Card canvas renderer for all 3 Gen 3 engines
 * Shows the native TID ("N.º ID./ 11624" / "IDNo. 11624") with the injected
 * Secret ID ("ID SECRETO/ 39281" / "SECRET ID/ 39281") directly beneath it.
 */

export type TrainerCardTheme = 'emerald' | 'ruby' | 'sapphire' | 'leafgreen' | 'firered';

function drawCardText(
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

export function drawTrainerCardPreview(
  ctx: CanvasRenderingContext2D,
  theme: TrainerCardTheme,
  isES: boolean
) {
  const isKanto = theme === 'leafgreen' || theme === 'firered';

  // Outer striped GBA backdrop
  const bgStripeA =
    theme === 'emerald'
      ? '#E05288'
      : theme === 'ruby'
        ? '#D85870'
        : theme === 'sapphire'
          ? '#4888D8'
          : theme === 'firered'
            ? '#E07848'
            : '#48A878';
  const bgStripeB =
    theme === 'emerald'
      ? '#C83A70'
      : theme === 'ruby'
        ? '#BE4058'
        : theme === 'sapphire'
          ? '#346EC0'
          : theme === 'firered'
            ? '#C86034'
            : '#348E60';

  for (let y = 0; y < 160; y += 2) {
    ctx.fillStyle = (y / 2) % 2 === 0 ? bgStripeA : bgStripeB;
    ctx.fillRect(0, y, 240, 2);
  }

  // Card outer rounded border (dark gray + white frame)
  ctx.fillStyle = '#585858';
  ctx.fillRect(8, 8, 224, 144);
  ctx.fillStyle = '#F8F8F8';
  ctx.fillRect(10, 10, 220, 140);

  // Card accent colors (authentic green on Hoenn Emerald/RS, teal-blue on Kanto)
  const barLight = isKanto ? '#88C8F0' : '#94E088';
  const barDark = isKanto ? '#70B8E0' : '#7CD470';
  const bodyStripe = isKanto ? '#EEF8F8' : '#EBF7EC';

  // Top header green/blue striped bar (y = 14..33)
  for (let y = 14; y < 34; y += 2) {
    ctx.fillStyle = (y / 2) % 2 === 0 ? barLight : barDark;
    ctx.fillRect(10, y, 220, 2);
  }

  // Main striped white body (y = 34..112)
  for (let y = 34; y < 112; y += 2) {
    ctx.fillStyle = (y / 2) % 2 === 0 ? '#F8FCF8' : bodyStripe;
    ctx.fillRect(10, y, 220, 2);
  }

  // Bottom badges bar (y = 112..146)
  for (let y = 112; y < 146; y += 2) {
    ctx.fillStyle = (y / 2) % 2 === 0 ? barLight : barDark;
    ctx.fillRect(10, y, 220, 2);
  }

  // Top-left blue title pill ("FICHA ENTR." / "TRAINER CARD")
  ctx.fillStyle = '#58A8F0';
  ctx.fillRect(20, 18, 96, 12);
  ctx.fillStyle = '#74BCFA';
  ctx.fillRect(21, 19, 94, 10);
  drawCardText(
    ctx,
    isES ? 'FICHA ENTR.' : 'TRAINER CARD',
    68,
    20,
    '#101820',
    undefined,
    7.5,
    'center'
  );

  // Top-right vanilla Trainer ID inside header bar
  drawCardText(
    ctx,
    isES ? 'N.º ID./ 11624' : 'IDNo. 11624',
    212,
    20,
    '#505858',
    '#D0D8D0',
    8,
    'right'
  );

  // Right-side Poké Ball circle behind Trainer Sprite (y = 46..106)
  ctx.fillStyle = barLight;
  ctx.beginPath();
  ctx.arc(184, 76, 30, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#F8FCF8';
  ctx.fillRect(154, 73, 60, 6);
  ctx.beginPath();
  ctx.arc(184, 76, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = barLight;
  ctx.beginPath();
  ctx.arc(184, 76, 5, 0, Math.PI * 2);
  ctx.fill();

  // Minimal pixel Trainer Sprite silhouette inside the circle
  // Hat / bandana
  ctx.fillStyle = isKanto ? '#E03838' : '#309850';
  ctx.fillRect(176, 48, 16, 6);
  ctx.fillStyle = '#F8F8F8';
  ctx.fillRect(178, 50, 10, 2);
  // Hair + face
  ctx.fillStyle = '#684830';
  ctx.fillRect(174, 54, 20, 8);
  ctx.fillStyle = '#F8D4A8';
  ctx.fillRect(178, 55, 12, 8);
  ctx.fillStyle = '#202020';
  ctx.fillRect(180, 58, 2, 2);
  ctx.fillRect(186, 58, 2, 2);
  // Jacket / torso
  ctx.fillStyle = isKanto ? '#D83838' : '#E04838';
  ctx.fillRect(176, 63, 16, 15);
  ctx.fillStyle = '#303848';
  ctx.fillRect(177, 78, 14, 10);
  // Legs & shoes
  ctx.fillStyle = '#F8D4A8';
  ctx.fillRect(178, 88, 4, 10);
  ctx.fillRect(186, 88, 4, 10);
  ctx.fillStyle = '#E04838';
  ctx.fillRect(176, 98, 6, 4);
  ctx.fillRect(186, 98, 6, 4);

  // =========================================================================
  // INJECTED SECRET ID DIRECTLY BELOW N.º ID./ 11624 (Matches Emerald Capture!)
  // =========================================================================
  drawCardText(
    ctx,
    isES ? 'ID SECRETO/ 39281' : 'SECRET ID/ 39281',
    212,
    35,
    '#505858',
    '#D0D8D0',
    8,
    'right'
  );

  // Left-side native Trainer Card rows
  const drawSquareBullet = (y: number) => {
    ctx.fillStyle = barDark;
    ctx.fillRect(18, y + 1, 4, 7);
    ctx.fillStyle = barLight;
    ctx.fillRect(19, y + 2, 2, 5);
  };

  // NOMBRE / NAME
  drawSquareBullet(44);
  drawCardText(
    ctx,
    isES ? 'NOMBRE /MURPHY' : 'NAME /MURPHY',
    25,
    44,
    '#505858',
    '#D0D8D0',
    8
  );
  ctx.fillStyle = '#808880';
  ctx.fillRect(24, 55, 96, 1);

  // DINERO / MONEY
  drawSquareBullet(67);
  drawCardText(ctx, isES ? 'DINERO' : 'MONEY', 25, 67, '#505858', '#D0D8D0', 8);
  drawCardText(ctx, '41652₽', 135, 67, '#505858', '#D0D8D0', 8, 'right');

  // POKéDEX
  drawSquareBullet(83);
  drawCardText(ctx, 'POKéDEX', 25, 83, '#505858', '#D0D8D0', 8);
  drawCardText(ctx, '42', 135, 83, '#505858', '#D0D8D0', 8, 'right');

  // TIEMPO J. / TIME
  drawSquareBullet(99);
  drawCardText(ctx, isES ? 'TIEMPO J.' : 'TIME', 25, 99, '#505858', '#D0D8D0', 8);
  drawCardText(ctx, '28:58', 135, 99, '#505858', '#D0D8D0', 8, 'right');

  // MEDALLAS / BADGES header & 8 badge boxes
  drawCardText(ctx, isES ? 'MEDALLAS' : 'BADGES', 25, 113, '#FFFFFF', barDark, 7.5);
  for (let i = 0; i < 8; i++) {
    const bx = 32 + i * 24;
    const by = 123;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(bx, by, 17, 17);
    ctx.fillStyle = barLight;
    ctx.fillRect(bx + 1, by + 1, 15, 15);
    if (i < 6) {
      // Earned metallic pixel badge icon
      ctx.fillStyle = '#384048';
      ctx.fillRect(bx + 4, by + 4, 9, 9);
      ctx.fillStyle = '#E0E8EE';
      ctx.fillRect(bx + 5, by + 5, 7, 7);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(bx + 6, by + 6, 3, 3);
    } else {
      drawCardText(ctx, String(i + 1), bx + 13, by + 8, '#FFFFFF', undefined, 6, 'right');
    }
  }
}
