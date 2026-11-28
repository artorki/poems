import type { ShareCardLayout, ShareCardPalette, ShareCardSubject } from '../types/corpus';
import { toPersianDigits } from './persian';

const LAYOUT_DIMENSIONS: Record<ShareCardLayout, { width: number; height: number; label: string }> = {
  story: { width: 1080, height: 1920, label: 'استوری ۹:۱۶' },
  square: { width: 1080, height: 1080, label: 'مربع ۱:۱' },
  wallpaper: { width: 1920, height: 1080, label: 'تصویر زمینه ۱۶:۹' },
};

const PALETTE_TOKENS: Record<
  ShareCardPalette,
  { bg: string; ink: string; muted: string; hairline: string; seal: string }
> = {
  paper: {
    bg: '#d9d2c2',
    ink: '#1e1b18',
    muted: '#5a544a',
    hairline: '#2e4e43',
    seal: '#732229',
  },
  cypress: {
    bg: '#2e4e43',
    ink: '#e3ddd0',
    muted: '#b5c4bc',
    hairline: '#89a89b',
    seal: '#d9d2c2',
  },
  pomegranate: {
    bg: '#732229',
    ink: '#e3ddd0',
    muted: '#d8b7b9',
    hairline: '#c4bba7',
    seal: '#d9d2c2',
  },
};

function wrapRtlLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const words = text.trim().split(/\s+/);
  if (!words.length) return [];
  const lines: string[] = [];
  let current = words[0];

  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

async function ensureLocalCanvasFontsLoaded(): Promise<void> {
  if (!document.fonts) return;
  try {
    await Promise.all([
      document.fonts.load("300 24px 'Shazde'"),
      document.fonts.load("400 48px 'Shazde'"),
      document.fonts.load("700 32px 'Shazde'"),
      document.fonts.load("900 28px 'Shazde'"),
    ]);
    await document.fonts.ready;
  } catch {
    await document.fonts.ready;
  }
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

  // 2. Subtle deterministic paper grain speckles
  ctx.save();
  ctx.globalAlpha = 0.035;
  ctx.fillStyle = colors.ink;
  let seed = 42;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  for (let i = 0; i < 4200; i++) {
    const x = nextRand() * width;
    const y = nextRand() * height;
    ctx.fillRect(x, y, 2, 2);
  }
  ctx.restore();

  // 3. Double Hairline Manuscript Frame (جدول‌کشی مدرن)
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
  const tick = 18;
  ctx.strokeStyle = colors.seal;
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

  // 4. Top Editorial Seal Mark (مهر)
  const sealSize = 54;
  const sealY = padInner + 64;
  ctx.strokeStyle = colors.seal;
  ctx.lineWidth = 2;
  ctx.strokeRect(width / 2 - sealSize / 2, sealY - sealSize / 2, sealSize, sealSize);

  ctx.direction = 'rtl';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = colors.seal;
  ctx.font = `900 28px 'Shazde', Georgia, serif`;
  ctx.fillText('ش', width / 2, sealY + 2);

  // 5. Verse Typography (Centered Classical Composition)
  const baseFontPx =
    layout === 'wallpaper' ? 56 : layout === 'story' ? 52 : 46;
  const verseFontPx = Math.round(baseFontPx * fontScale);
  const lineHeightPx = Math.round(verseFontPx * 1.95);
  const maxTextWidth = width - padInner * 2 - 120;

  ctx.font = `400 ${verseFontPx}px 'Shazde', Georgia, serif`;
  ctx.fillStyle = colors.ink;

  const lines1 = wrapRtlLines(ctx, toPersianDigits(subject.m1), maxTextWidth);
  const lines2 = subject.m2 ? wrapRtlLines(ctx, toPersianDigits(subject.m2), maxTextWidth) : [];

  const ornamentGap = lines2.length ? Math.round(verseFontPx * 1.15) : 0;
  const totalTextHeight =
    (lines1.length + lines2.length) * lineHeightPx + ornamentGap;
  let cursorY = height / 2 - totalTextHeight / 2 + lineHeightPx / 2;

  for (const line of lines1) {
    ctx.fillText(line, width / 2, cursorY);
    cursorY += lineHeightPx;
  }

  if (lines2.length) {
    ctx.save();
    ctx.fillStyle = colors.seal;
    ctx.globalAlpha = 0.7;
    ctx.font = `400 ${Math.round(verseFontPx * 0.45)}px 'Shazde', serif`;
    ctx.fillText('❖', width / 2, cursorY - lineHeightPx * 0.2 + ornamentGap * 0.35);
    ctx.restore();

    cursorY += ornamentGap;
    ctx.font = `400 ${verseFontPx}px 'Shazde', Georgia, serif`;
    ctx.fillStyle = colors.ink;
    for (const line of lines2) {
      ctx.fillText(line, width / 2, cursorY);
      cursorY += lineHeightPx;
    }
  }

  // 6. Poet Signature & Persian-Numeral Attribution
  const footerY = height - padInner - 84;
  ctx.strokeStyle = colors.hairline;
  ctx.globalAlpha = 0.5;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(width / 2 - 90, footerY - 38);
  ctx.lineTo(width / 2 + 90, footerY - 38);
  ctx.stroke();
  ctx.globalAlpha = 1;

  ctx.fillStyle = colors.ink;
  ctx.font = `700 ${Math.round(verseFontPx * 0.62)}px 'Shazde', sans-serif`;
  ctx.fillText(subject.poetName, width / 2, footerY);

  const subCaption = subject.poemTitle
    ? `${toPersianDigits(subject.poemTitle)} · بیت ${toPersianDigits(subject.coupletIndex + 1)}`
    : `بیت ${toPersianDigits(subject.coupletIndex + 1)}`;
  ctx.fillStyle = colors.muted;
  ctx.font = `300 ${Math.round(verseFontPx * 0.42)}px 'Shazde', sans-serif`;
  ctx.fillText(subCaption, width / 2, footerY + 42);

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
