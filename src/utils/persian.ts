const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'] as const;

/** Convert ASCII digits in a number or string into Persian numerals (۰-۹). */
export function toPersianDigits(input: number | string): string {
  const str = typeof input === 'number' ? input.toLocaleString('en-US') : String(input);
  return str
    .replace(/\d/g, (d) => PERSIAN_DIGITS[Number(d)] ?? d)
    .replace(/,/g, '٬');
}

/** Normalize Persian input identically to Phase 1 ETL norm_text for instant matching. */
export function normalizePersian(text: string): string {
  return text
    .replace(/[\u064b-\u065f\u0670\u06d6-\u06ed\u0640]/g, '')
    .replace(/[يیىئ]/g, 'ی')
    .replace(/[كک]/g, 'ک')
    .replace(/[ةۀ]/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/[آأإٱ]/g, 'ا')
    .replace(/\u200c+/g, '\u200c')
    .replace(/\s*\u200c\s*/g, '\u200c')
    .replace(/[.,،؛:؟!«»"'()[\]{}\-—–…□*•·/\\]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * ZWNJ-tolerant Persian inclusion check:
 * Matches whether the user typed "می‌شود" (ZWNJ), "می شود" (space), or "میشود" (joined).
 */
export function includesPersianLoose(haystack: string, needle: string): boolean {
  const hNorm = normalizePersian(haystack);
  const nNorm = normalizePersian(needle);
  if (!nNorm) return true;

  const hSpaced = hNorm.replace(/\u200c/g, ' ').replace(/\s+/g, ' ');
  const nSpaced = nNorm.replace(/\u200c/g, ' ').replace(/\s+/g, ' ');
  if (hSpaced.includes(nSpaced)) return true;

  const hCompact = hNorm.replace(/[\u200c\s]+/g, '');
  const nCompact = nNorm.replace(/[\u200c\s]+/g, '');
  return hCompact.includes(nCompact);
}

/** Deterministic day-of-year integer used for selecting the Featured Daily Couplet. */
export function getDailySeed(date: Date = new Date()): number {
  const year = date.getFullYear();
  const start = new Date(year, 0, 0);
  const diff = date.getTime() - start.getTime();
  const dayOfYear = Math.floor(diff / (1000 * 60 * 60 * 24));
  return year * 400 + dayOfYear;
}

/** Highlight a trailing radif substring inside a hemistich if present. */
export function splitRadifHighlight(
  hemistich: string,
  radif: string,
): { before: string; match: string } {
  if (!radif || !hemistich) {
    return { before: hemistich, match: '' };
  }
  const trimmed = hemistich.trimEnd();
  const normLine = normalizePersian(trimmed);
  const normRadif = normalizePersian(radif);
  if (!normRadif || !normLine.endsWith(normRadif)) {
    return { before: hemistich, match: '' };
  }
  const radifWordCount = normRadif.split(' ').length;
  const words = trimmed.split(/\s+/);
  if (words.length <= radifWordCount) {
    return { before: hemistich, match: '' };
  }
  const before = words.slice(0, words.length - radifWordCount).join(' ') + ' ';
  const match = words.slice(words.length - radifWordCount).join(' ');
  return { before, match };
}

export interface HemistichToken {
  word: string;
  role: 'normal' | 'qafieh' | 'radif';
}

/**
 * Tokenize a hemistich into tappable words tagged as normal, qafieh (#2e4e43),
 * or radif (#732229) when Rhyme/Radif highlighting is enabled.
 */
export function tokenizeHemistichWithRhyme(
  hemistich: string,
  radif: string,
  qafieh: string,
  isRhymingLine: boolean,
): HemistichToken[] {
  const words = hemistich.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];

  let radifCount = 0;
  if (isRhymingLine && radif) {
    const normLine = normalizePersian(hemistich);
    const normRadif = normalizePersian(radif);
    if (normRadif && normLine.endsWith(normRadif)) {
      radifCount = normRadif.split(' ').length;
    }
  }

  const radifStartIdx = radifCount > 0 && words.length > radifCount ? words.length - radifCount : -1;
  const qafiehIdx =
    isRhymingLine && qafieh
      ? radifStartIdx > 0
        ? radifStartIdx - 1
        : words.length - 1
      : -1;

  return words.map((word, idx) => {
    if (radifStartIdx >= 0 && idx >= radifStartIdx) {
      return { word, role: 'radif' };
    }
    if (idx === qafiehIdx) {
      return { word, role: 'qafieh' };
    }
    return { word, role: 'normal' };
  });
}
