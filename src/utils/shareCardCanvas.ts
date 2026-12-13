import type { Couplet, ShareCardLayout, ShareCardPalette, ShareCardSubject } from '../types/corpus';
import { formatCssFontFamily } from './customFontStore';
import { toPersianDigits } from './persian';

const LAYOUT_DIMENSIONS: Record<ShareCardLayout, { width: number; height: number; label: string }> = {
  story: { width: 1080, height: 1920, label: 'استوری ۹:۱۶' },
  square: { width: 1080, height: 1080, label: 'مربع ۱:۱' },
  wallpaper: { width: 1920, height: 1080, label: 'تصویر زمینه ۱۶:۹' },
};

interface PaletteStyle {
  bg: string;
  archFill: string;
  archInk: string;
  archMuted: string;
  outerInk: string;
}

const PALETTE_TOKENS: Record<ShareCardPalette, PaletteStyle> = {
  paper: {
    bg: '#d9d2c2',
    archFill: '#efeae0',
    archInk: '#1e1b18',
    archMuted: '#4b453d',
    outerInk: '#1e1b18',
  },
  cypress: {
    bg: '#2e4e43',
    archFill: '#d9d2c2',
    archInk: '#2e4e43',
    archMuted: '#2e4e43',
    outerInk: '#d9d2c2',
  },
  pomegranate: {
    bg: '#732229',
    archFill: '#d9d2c2',
    archInk: '#732229',
    archMuted: '#732229',
    outerInk: '#d9d2c2',
  },
};

const SITE_TAGLINE = 'تالار مطالعه و ابزار پژوهش در میراث ۲۸۰ سخنور در ادبیات فارسی';
const SITE_URL = 'www.artorki.github.io/iwan';

/** Exact Kufic wordmark ("ایوان") paths from BrandLogo.tsx (x: 0..147.83, y: 53.18..105.22). */
const WORDMARK_VIEWBOX_W = 147.83;
const WORDMARK_MIN_Y = 53.18;
const WORDMARK_VIEWBOX_H = 105.22 - WORDMARK_MIN_Y;

const WORDMARK_PATHS: Array<{ d: string; fillRule?: CanvasFillRule }> = [
  // ن
  { d: 'M0 76 A12.6 13 0 0 1 12.6 63 H19.25 V72.75 H23.48 V63 H42.73 V95.5 H0 Z' },
  { d: 'M23.27 53.18 L28.19 58.10 L23.27 63.02 L18.35 58.10 Z' },
  { d: 'M0 98.75 H42.73 V102 H0 Z' },
  // ا (left)
  { d: 'M46.58 61.36 L66.14 55.10 V82.5 A12.6 13 0 0 1 53.54 95.5 H46.58 Z' },
  { d: 'M46.58 98.75 H66.14 V102 H46.58 Z' },
  // یو
  {
    d: 'M70 79.17 A16.17 16.17 0 0 1 86.17 63 H102.43 V72.75 H106.57 V63 H124.42 V95.5 H102.57 L87.91 102 V95.5 H70 Z M84.65 77.75 H87.91 V81 H84.65 Z',
    fillRule: 'evenodd',
  },
  { d: 'M70 98.75 H84.65 V102 H70 Z' },
  { d: 'M109.34 95.38 L114.26 100.30 L109.34 105.22 L104.42 100.30 Z' },
  { d: 'M119.35 95.38 L124.27 100.30 L119.35 105.22 L114.43 100.30 Z' },
  // ا (right)
  { d: 'M128.27 61.36 L147.83 55.10 V82.5 A12.6 13 0 0 1 135.23 95.5 H128.27 Z' },
  { d: 'M128.27 98.75 H147.83 V102 H128.27 Z' },
];

async function ensureLocalCanvasFontsLoaded(fontFamily: string): Promise<void> {
  if (!document.fonts) return;
  const quoted = formatCssFontFamily(fontFamily);
  const loads: Promise<FontFace[]>[] = [
    document.fonts.load(`300 26px ${quoted}`),
    document.fonts.load(`400 32px ${quoted}`),
    document.fonts.load(`700 54px ${quoted}`),
  ];
  if (fontFamily !== 'Vazirmatn') {
    loads.push(
      document.fonts.load(`300 24px 'Vazirmatn'`),
      document.fonts.load(`400 26px 'Vazirmatn'`),
      document.fonts.load(`700 48px 'Vazirmatn'`),
    );
  }
  try {
    await Promise.all(loads);
    await document.fonts.ready;
  } catch {
    await document.fonts.ready;
  }
}

/** Auto-fit font size so each line fits within maxWidth. */
function fitSingleLineFontSize(
  ctx: CanvasRenderingContext2D,
  lines: string[],
  startPx: number,
  maxWidth: number,
  fontWeight: number,
  fontStack: string,
  minPx: number = 18,
): number {
  let px = startPx;
  while (px > minPx) {
    ctx.font = `${fontWeight} ${px}px ${fontStack}`;
    const widest = Math.max(...lines.map((l) => ctx.measureText(l).width));
    if (widest <= maxWidth) break;
    px -= 2;
  }
  return px;
}

/** Wrap text by spaces if a single line still exceeds maxWidth at minimum font size. */
function wrapLineIfNeeded(
  ctx: CanvasRenderingContext2D,
  line: string,
  maxWidth: number,
): string[] {
  if (ctx.measureText(line).width <= maxWidth) {
    return [line];
  }
  const words = line.split(/\s+/).filter(Boolean);
  if (words.length <= 1) return [line];

  const wrapped: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      wrapped.push(current);
      current = words[i];
    }
  }
  wrapped.push(current);
  return wrapped;
}

function drawIwanArch(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  rightHeight: number,
  leftHeight: number,
  fill: string,
): void {
  const radius = width / 2;
  ctx.save();
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(x, y + leftHeight);
  ctx.lineTo(x, y + radius);
  ctx.arc(x + radius, y + radius, radius, Math.PI, 0, false);
  ctx.lineTo(x + width, y + rightHeight);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawKuficWordmark(
  ctx: CanvasRenderingContext2D,
  rightX: number,
  topY: number,
  targetWidth: number,
  fill: string,
): number {
  const scale = targetWidth / WORDMARK_VIEWBOX_W;
  const targetHeight = WORDMARK_VIEWBOX_H * scale;
  const leftX = rightX - targetWidth;

  ctx.save();
  ctx.translate(leftX, topY);
  ctx.scale(scale, scale);
  ctx.translate(0, -WORDMARK_MIN_Y);
  ctx.fillStyle = fill;
  for (const part of WORDMARK_PATHS) {
    ctx.fill(new Path2D(part.d), part.fillRule ?? 'nonzero');
  }
  ctx.restore();

  return targetHeight;
}

function measureTrackedTextWidth(
  ctx: CanvasRenderingContext2D,
  text: string,
  trackingPx: number,
): number {
  if (!text.length) return 0;
  let total = 0;
  for (let i = 0; i < text.length; i++) {
    total += ctx.measureText(text[i]).width;
    if (i < text.length - 1) total += trackingPx;
  }
  return total;
}

function drawTrackedLtrText(
  ctx: CanvasRenderingContext2D,
  text: string,
  anchorX: number,
  y: number,
  trackingPx: number,
  align: 'center' | 'right',
): void {
  const totalWidth = measureTrackedTextWidth(ctx, text, trackingPx);
  let cursorX = align === 'center' ? anchorX - totalWidth / 2 : anchorX - totalWidth;

  ctx.save();
  ctx.direction = 'ltr';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    ctx.fillText(ch, cursorX, y);
    cursorX += ctx.measureText(ch).width + trackingPx;
  }
  ctx.restore();
}

function extractVerseLines(subject: ShareCardSubject): string[] {
  const sourceCouplets: Couplet[] =
    subject.couplets && subject.couplets.length > 0
      ? subject.couplets
      : [[subject.m1, subject.m2]];

  const lines: string[] = [];
  for (const [m1, m2] of sourceCouplets) {
    const t1 = toPersianDigits(m1.trim());
    if (t1) lines.push(t1);
    const t2 = m2 ? toPersianDigits(m2.trim()) : '';
    if (t2) lines.push(t2);
  }
  return lines.length > 0 ? lines : [toPersianDigits(subject.m1.trim())];
}

export async function renderShareCardDataUrl(
  subject: ShareCardSubject,
  layout: ShareCardLayout,
  palette: ShareCardPalette,
  fontScale: number = 1,
  fontFamily: string = 'Vazirmatn',
): Promise<string> {
  await ensureLocalCanvasFontsLoaded(fontFamily);
  const quotedFont = formatCssFontFamily(fontFamily);
  const poetryFontStack = `${quotedFont}, 'Vazirmatn', Georgia, serif`;
  const uiFontStack = `${quotedFont}, 'Vazirmatn', sans-serif`;

  const { width, height } = LAYOUT_DIMENSIONS[layout];
  const colors = PALETTE_TOKENS[palette];

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('مرورگر امکان رندر HTML5 Canvas را ندارد.');
  }

  // 1. Clean Solid Editorial Ground
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, width, height);

  // 2. Layout Geometry (Arch, Wordmark, Tagline, Footer URL)
  let archX: number;
  let archY: number;
  let archWidth: number;
  let archRightH: number;
  let archLeftH: number;

  if (layout === 'story') {
    archWidth = 796;
    archX = Math.round((width - archWidth) / 2);
    archY = 136;
    archRightH = Math.round(archWidth * 1.143); // 910
    archLeftH = Math.round(archWidth * 1.7192); // 1368
  } else if (layout === 'square') {
    archWidth = 760;
    archX = Math.round((width - archWidth) / 2);
    archY = 48;
    archRightH = 560;
    archLeftH = 820;
  } else {
    // wallpaper (1920x1080): architectural 2-column BrandLogo-inspired composition
    archWidth = 780;
    archX = 1000;
    archY = 64;
    archRightH = 640;
    archLeftH = 952;
  }

  // Draw the signature Iwan Arch portal
  drawIwanArch(ctx, archX, archY, archWidth, archRightH, archLeftH, colors.archFill);

  // 3. Verse & Attribution inside the Arch
  const rawLines = extractVerseLines(subject);
  const archCenterX = archX + archWidth / 2;
  const archRadius = archWidth / 2;

  const safeTopY = archY + Math.round(archRadius * 0.36);
  const safeBottomY = archY + archRightH - 52;
  const safeHeight = safeBottomY - safeTopY;
  const maxTextWidth = Math.round(archWidth * 0.78);

  const isMultiCouplet = rawLines.length > 2;
  const defaultBasePx =
    layout === 'story'
      ? isMultiCouplet
        ? 44
        : 48
      : layout === 'square'
        ? isMultiCouplet
          ? 38
          : 44
        : isMultiCouplet
          ? 42
          : 48;

  let verseFontPx = fitSingleLineFontSize(
    ctx,
    rawLines,
    Math.round(defaultBasePx * fontScale),
    maxTextWidth,
    700,
    poetryFontStack,
    24,
  );

  const metaLines: string[] = [subject.poetName.trim()];
  if (subject.poemTitle?.trim()) {
    metaLines.push(toPersianDigits(subject.poemTitle.trim()));
  }

  const computeBlockMetrics = (vPx: number) => {
    ctx.font = `700 ${vPx}px ${poetryFontStack}`;
    const renderedLines = rawLines.flatMap((line) => wrapLineIfNeeded(ctx, line, maxTextWidth));
    const lineStep = Math.round(vPx * 1.54);
    const metaPx = Math.max(17, Math.round(vPx * 0.46));
    const metaStep = Math.round(metaPx * 1.48);
    const gapToMeta = Math.round(vPx * 1.15);

    const verseSpan = (renderedLines.length - 1) * lineStep;
    const metaSpan = (metaLines.length - 1) * metaStep;
    const totalHeight = verseSpan + gapToMeta + metaSpan + vPx * 0.9 + metaPx * 0.9;

    return {
      renderedLines,
      lineStep,
      metaPx,
      metaStep,
      gapToMeta,
      verseSpan,
      metaSpan,
      totalHeight,
    };
  };

  let metrics = computeBlockMetrics(verseFontPx);
  while (metrics.totalHeight > safeHeight && verseFontPx > 20) {
    verseFontPx -= 2;
    metrics = computeBlockMetrics(verseFontPx);
  }

  // Visually center block in the arch's upper/middle body
  const preferredCenterY = Math.round(archY + archRightH * 0.545);
  const blockTopOffset = metrics.verseSpan / 2 + verseFontPx * 0.45;
  const blockBottomOffset = metrics.verseSpan / 2 + metrics.gapToMeta + metrics.metaSpan + metrics.metaPx * 0.45;
  const minCenterY = safeTopY + blockTopOffset;
  const maxCenterY = safeBottomY - blockBottomOffset;
  const centerY =
    minCenterY <= maxCenterY
      ? Math.max(minCenterY, Math.min(maxCenterY, preferredCenterY))
      : Math.round((safeTopY + safeBottomY) / 2);

  let cursorY = centerY - (metrics.verseSpan + metrics.gapToMeta + metrics.metaSpan) / 2;

  ctx.save();
  ctx.direction = 'rtl';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Verse lines (Bold 700)
  ctx.fillStyle = colors.archInk;
  ctx.font = `700 ${verseFontPx}px ${poetryFontStack}`;
  for (let i = 0; i < metrics.renderedLines.length; i++) {
    ctx.fillText(metrics.renderedLines[i], archCenterX, cursorY);
    if (i < metrics.renderedLines.length - 1) {
      cursorY += metrics.lineStep;
    }
  }

  // Attribution lines (Light/Regular 400, 2-line poet + poem title)
  cursorY += metrics.gapToMeta;
  const fittedMetaPx = fitSingleLineFontSize(
    ctx,
    metaLines,
    metrics.metaPx,
    maxTextWidth,
    400,
    uiFontStack,
    15,
  );
  ctx.fillStyle = colors.archMuted;
  ctx.globalAlpha = 0.88;
  ctx.font = `400 ${fittedMetaPx}px ${uiFontStack}`;
  for (let i = 0; i < metaLines.length; i++) {
    ctx.fillText(metaLines[i], archCenterX, cursorY, maxTextWidth);
    if (i < metaLines.length - 1) {
      cursorY += metrics.metaStep;
    }
  }
  ctx.restore();

  // 4. Outer Brand Mark ("ایوان"), Tagline, and Site URL
  const archRight = archX + archWidth;
  const archLeftBottom = archY + archLeftH;

  if (layout === 'story') {
    const wordmarkW = 304;
    const wordmarkTop = archLeftBottom - 146;
    drawKuficWordmark(ctx, archRight, wordmarkTop, wordmarkW, colors.outerInk);

    // Tagline right-aligned under the arch/wordmark
    ctx.save();
    ctx.direction = 'rtl';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = colors.outerInk;
    ctx.globalAlpha = 0.9;
    const tagPx = fitSingleLineFontSize(ctx, [SITE_TAGLINE], 23, archWidth, 300, uiFontStack, 16);
    ctx.font = `300 ${tagPx}px ${uiFontStack}`;
    ctx.fillText(SITE_TAGLINE, archRight, archLeftBottom + 36, archWidth);
    ctx.restore();

    // Site URL centered at the bottom
    ctx.save();
    ctx.fillStyle = colors.outerInk;
    ctx.globalAlpha = 0.92;
    ctx.font = `300 24px ${uiFontStack}`;
    drawTrackedLtrText(ctx, SITE_URL, width / 2, height - 185, 6, 'center');
    ctx.restore();
  } else if (layout === 'square') {
    const wordmarkW = 256;
    const wordmarkTop = archLeftBottom - 126;
    drawKuficWordmark(ctx, archRight, wordmarkTop, wordmarkW, colors.outerInk);

    ctx.save();
    ctx.direction = 'rtl';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = colors.outerInk;
    ctx.globalAlpha = 0.9;
    const tagPx = fitSingleLineFontSize(ctx, [SITE_TAGLINE], 21, archWidth, 300, uiFontStack, 15);
    ctx.font = `300 ${tagPx}px ${uiFontStack}`;
    ctx.fillText(SITE_TAGLINE, archRight, archLeftBottom + 32, archWidth);
    ctx.restore();

    ctx.save();
    ctx.fillStyle = colors.outerInk;
    ctx.globalAlpha = 0.92;
    ctx.font = `300 21px ${uiFontStack}`;
    drawTrackedLtrText(ctx, SITE_URL, width / 2, height - 76, 5, 'center');
    ctx.restore();
  } else {
    // wallpaper (1920x1080)
    const leftColRight = 880;
    const leftColMaxW = 740;
    const wordmarkW = 360;
    const wordmarkTop = 415;
    const wordmarkH = drawKuficWordmark(ctx, leftColRight, wordmarkTop, wordmarkW, colors.outerInk);

    ctx.save();
    ctx.direction = 'rtl';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = colors.outerInk;
    ctx.globalAlpha = 0.9;
    const tagPx = fitSingleLineFontSize(ctx, [SITE_TAGLINE], 24, leftColMaxW, 300, uiFontStack, 16);
    ctx.font = `300 ${tagPx}px ${uiFontStack}`;
    ctx.fillText(SITE_TAGLINE, leftColRight, wordmarkTop + wordmarkH + 56, leftColMaxW);
    ctx.restore();

    ctx.save();
    ctx.fillStyle = colors.outerInk;
    ctx.globalAlpha = 0.9;
    ctx.font = `300 23px ${uiFontStack}`;
    drawTrackedLtrText(ctx, SITE_URL, leftColRight, archLeftBottom - 46, 5.5, 'right');
    ctx.restore();
  }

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
