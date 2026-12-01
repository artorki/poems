import type { ShareCardLayout, ShareCardPalette, ShareCardSubject } from '../types/corpus';
import { toPersianDigits } from './persian';

const LAYOUT_DIMENSIONS: Record<ShareCardLayout, { width: number; height: number; label: string }> = {
  story: { width: 1080, height: 1920, label: 'استوری ۹:۱۶' },
  square: { width: 1080, height: 1080, label: 'مربع ۱:۱' },
  wallpaper: { width: 1920, height: 1080, label: 'تصویر زمینه ۱۶:۹' },
};

const PALETTE_TOKENS: Record<
  ShareCardPalette,
  { bg: string; ink: string; muted: string; hairline: string; accent: string }
> = {
  paper: {
    bg: '#d9d2c2',
    ink: '#1e1b18',
    muted: '#5a544a',
    hairline: '#2e4e43',
    accent: '#732229',
  },
  cypress: {
    bg: '#2e4e43',
    ink: '#e3ddd0',
    muted: '#b9c9c1',
    hairline: '#89a89b',
    accent: '#d9d2c2',
  },
  pomegranate: {
    bg: '#732229',
    ink: '#e3ddd0',
    muted: '#dfc1c3',
    hairline: '#c4bba7',
    accent: '#d9d2c2',
  },
};

async function ensureLocalCanvasFontsLoaded(): Promise<void> {
  if (!document.fonts) return;
  try {
    await Promise.all([
      document.fonts.load("300 26px 'Shazde'"),
      document.fonts.load("400 32px 'Shazde'"),
      document.fonts.load("700 54px 'Shazde'"),
    ]);
    await document.fonts.ready;
  } catch {
    await document.fonts.ready;
  }
}

/** Auto-fit font size so each hemistich renders crisply on a single line. */
function fitSingleLineFontSize(
  ctx: CanvasRenderingContext2D,
  lines: string[],
  startPx: number,
  maxWidth: number,
  fontWeight: number,
): number {
  let px = startPx;
  const minPx = 22;
  while (px > minPx) {
    ctx.font = `${fontWeight} ${px}px 'Shazde', Georgia, serif`;
    const widest = Math.max(...lines.map((l) => ctx.measureText(l).width));
    if (widest <= maxWidth) break;
    px -= 2;
  }
  return px;
}

export async function renderShareCardDataUrl(
  subject: ShareCardSubject,
  layout: ShareCardLayout,
  palette: ShareCardPalette,
  fontScale: number = 1,
): Promise<string> {
  await ensureLocalCanvasFontsLoaded();

  const { width, height } = LAYOUT_DIMENSIONS[layout];
  const colors = PALETTE_TOKENS[palette];

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('مرورگر امکان رندر HTML5 Canvas را ندارد.');
  }

  // 1. Solid Editorial Ground
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, width, height);

  // 2. Subtle deterministic paper grain
  ctx.save();
  ctx.globalAlpha = 0.032;
  ctx.fillStyle = colors.ink;
  let seed = 42;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  for (let i = 0; i < 4200; i++) {
    ctx.fillRect(nextRand() * width, nextRand() * height, 2, 2);
  }
  ctx.restore();

  // 3. Double Hairline Manuscript Frame (NO top logo box)
  const padOuter = Math.round(Math.min(width, height) * 0.055);
  const padInner = padOuter + 14;

  ctx.strokeStyle = colors.hairline;
  ctx.lineWidth = 2;
  ctx.strokeRect(padOuter, padOuter, width - padOuter * 2, height - padOuter * 2);

  ctx.globalAlpha = 0.45;
  ctx.lineWidth = 1;
  ctx.strokeRect(padInner, padInner, width - padInner * 2, height - padInner * 2);
  ctx.globalAlpha = 1;

  // Geometric corner ticks
  const tick = 16;
  ctx.strokeStyle = colors.accent;
  ctx.lineWidth = 2;
  const corners: Array<[number, number, number, number]> = [
    [padOuter, padOuter, 1, 1],
    [width - padOuter, padOuter, -1, 1],
    [padOuter, height - padOuter, 1, -1],
    [width - padOuter, height - padOuter, -1, -1],
  ];
  for (const [cx, cy, dx, dy] of corners) {
    ctx.beginPath();
    ctx.moveTo(cx, cy + dy * tick);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx + dx * tick, cy);
    ctx.stroke();
  }

  // 4. Centered Single-Line Verse (Bold 700 — noticeably bolder than attribution)
  const m1 = toPersianDigits(subject.m1.trim());
  const m2 = subject.m2 ? toPersianDigits(subject.m2.trim()) : '';
  const verseLines = m2 ? [m1, m2] : [m1];

  const baseFontPx = layout === 'wallpaper' ? 58 : layout === 'story' ? 50 : 46;
  const desiredPx = Math.round(baseFontPx * fontScale);
  const maxTextWidth = width - padInner * 2 - 110;
  const verseFontPx = fitSingleLineFontSize(ctx, verseLines, desiredPx, maxTextWidth, 700);
  const verseGap = Math.round(verseFontPx * 1.9);

  // Attribution text positioned directly one line below the couplet (lighter weight 300/400)
  const metaFontPx = Math.max(20, Math.round(verseFontPx * 0.56));
  const attributionGap = Math.round(verseFontPx * 1.45);
  const attributionLine = subject.poemTitle
    ? `${subject.poetName}  ·  ${toPersianDigits(subject.poemTitle)}`
    : subject.poetName;

  const totalBlockHeight =
    (verseLines.length - 1) * verseGap + attributionGap;
  let cursorY = Math.round(height / 2 - totalBlockHeight / 2);

  ctx.direction = 'rtl';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Draw hemistichs in Shazde Bold (700)
  ctx.font = `700 ${verseFontPx}px 'Shazde', Georgia, serif`;
  ctx.fillStyle = colors.ink;
  ctx.fillText(m1, width / 2, cursorY);

  if (m2) {
    cursorY += verseGap;
    ctx.fillText(m2, width / 2, cursorY);
  }

  // Draw poet name & poem info directly one line below the verse (lighter weight 300)
  cursorY += attributionGap;
  ctx.fillStyle = colors.muted;
  const fittedMetaPx = fitSingleLineFontSize(
    ctx,
    [attributionLine],
    metaFontPx,
    maxTextWidth,
    300,
  );
  ctx.font = `300 ${fittedMetaPx}px 'Shazde', sans-serif`;
  ctx.fillText(attributionLine, width / 2, cursorY, maxTextWidth);

  // 5. Site URL cleanly at the bottom of the card (artorki.github.io/poems)
  const footerY = height - padInner - 48;
  ctx.save();
  ctx.direction = 'ltr';
  ctx.textAlign = 'center';
  ctx.fillStyle = colors.muted;
  ctx.globalAlpha = 0.78;
  ctx.font = `300 ${Math.max(18, Math.round(baseFontPx * 0.42))}px ui-sans-serif, system-ui, -apple-system, sans-serif`;
  ctx.fillText('artorki.github.io/poems', width / 2, footerY);
  ctx.restore();

  return canvas.toDataURL('image/png');
}

export const SHARE_CARD_LAYOUTS: Array<{ id: ShareCardLayout; label: string }> = [
  { id: 'story', label: 'استوری ۹:۱۶' },
  { id: 'square', label: 'مربع ۱:۱' },
  { id: 'wallpaper', label: 'تصویر زمینه ۱۶:۹' },
];

export const SHARE_CARD_PALETTES: Array<{ id: ShareCardPalette; label: string; swatch: string }> = [
  { id: 'paper', label: 'کاغذ آهارمهره', swatch: '#d9d2c2' },
  { id: 'cypress', label: 'سبز یشمی', swatch: '#2e4e43' },
  { id: 'pomegranate', label: 'عنابی لاکی', swatch: '#732229' },
];
