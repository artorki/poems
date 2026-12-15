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
 * Matches whether the user typed "می‌شود" (ZWNJ), "می شود" (space), or "میشود" (joined),
 * while guarding against fusing unrelated multi-word boundaries when checking compact forms.
 */
export function includesPersianLoose(haystack: string, needle: string): boolean {
  const hNorm = normalizePersian(haystack);
  const nNorm = normalizePersian(needle);
  if (!nNorm) return true;

  const hSpaced = hNorm.replace(/\u200c/g, ' ').replace(/\s+/g, ' ').trim();
  const nSpaced = nNorm.replace(/\u200c/g, ' ').replace(/\s+/g, ' ').trim();
  if (hSpaced.includes(nSpaced)) return true;

  const nCompact = nNorm.replace(/[\u200c\s]+/g, '');
  if (!nCompact) return true;

  // Match ZWNJ-joined words ("می‌شود" -> "میشود") or adjacent pairs ("می شود" -> "میشود")
  // per segment without fusing across punctuation/hemistich boundaries.
  const segments = hNorm.split(/\s*[|/\\،؛:.؟!]\s*/);
  for (const seg of segments) {
    const words = seg.split(' ').filter(Boolean);
    for (let i = 0; i < words.length; i++) {
      const wCompact = words[i].replace(/\u200c+/g, '');
      if (wCompact.includes(nCompact)) return true;
      if (i + 1 < words.length) {
        const pairCompact = wCompact + words[i + 1].replace(/\u200c+/g, '');
        if (pairCompact.includes(nCompact)) return true;
      }
      if (i + 2 < words.length && nSpaced.includes(' ')) {
        const tripleCompact =
          wCompact +
          words[i + 1].replace(/\u200c+/g, '') +
          words[i + 2].replace(/\u200c+/g, '');
        if (tripleCompact.includes(nCompact)) return true;
      }
    }
  }
  return false;
}

/** Deterministic day-of-year integer used for selecting the Featured Daily Couplet (DST-safe). */
export function getDailySeed(date: Date = new Date()): number {
  const year = date.getFullYear();
  const todayUtc = Date.UTC(year, date.getMonth(), date.getDate());
  const startUtc = Date.UTC(year, 0, 0);
  const dayOfYear = Math.floor((todayUtc - startUtc) / (1000 * 60 * 60 * 24));
  return year * 400 + dayOfYear;
}

const EDGE_PUNCT_ONLY_RE = /^[.,،؛:؟!«»"'()[\]{}\-—–…□*•·/\\]+$/;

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
  const words = trimmed.split(/\s+/).filter(Boolean);
  let meaningfulEnd = words.length;
  while (meaningfulEnd > 0 && EDGE_PUNCT_ONLY_RE.test(words[meaningfulEnd - 1])) {
    meaningfulEnd -= 1;
  }
  if (meaningfulEnd <= radifWordCount) {
    return { before: hemistich, match: '' };
  }
  const splitIdx = meaningfulEnd - radifWordCount;
  const before = words.slice(0, splitIdx).join(' ') + ' ';
  const match = words.slice(splitIdx).join(' ');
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

  let meaningfulEnd = words.length;
  while (meaningfulEnd > 0 && EDGE_PUNCT_ONLY_RE.test(words[meaningfulEnd - 1])) {
    meaningfulEnd -= 1;
  }

  let radifCount = 0;
  let radifMatched = false;
  if (isRhymingLine && radif) {
    const normLine = normalizePersian(hemistich).replace(/\u200c/g, ' ');
    const normRadif = normalizePersian(radif).replace(/\u200c/g, ' ');
    if (normRadif && (normLine === normRadif || normLine.endsWith(` ${normRadif}`))) {
      radifCount = normRadif.split(' ').length;
      radifMatched = true;
    }
  }

  const radifStartIdx =
    radifMatched && radifCount > 0 && meaningfulEnd > radifCount
      ? meaningfulEnd - radifCount
      : -1;

  let qafiehIdx = -1;
  if (isRhymingLine && qafieh && (!radif || radifMatched)) {
    const candidateIdx = radifStartIdx > 0 ? radifStartIdx - 1 : meaningfulEnd - 1;
    if (candidateIdx >= 0 && candidateIdx < words.length) {
      const normCandidate = normalizePersian(words[candidateIdx]).replace(/\u200c/g, '');
      const normQafieh = normalizePersian(qafieh).replace(/\u200c/g, '');
      if (normQafieh && normCandidate.endsWith(normQafieh)) {
        qafiehIdx = candidateIdx;
      }
    }
  }

  return words.map((word, idx) => {
    if (radifStartIdx >= 0 && idx >= radifStartIdx && idx < meaningfulEnd) {
      return { word, role: 'radif' };
    }
    if (idx === qafiehIdx) {
      return { word, role: 'qafieh' };
    }
    return { word, role: 'normal' };
  });
}

const COMBINING_MARKS_RE = /[\u064b-\u065f\u0670\u06d6-\u06ed]/g;

/**
 * Clean punctuation, tatweel, invisible marks, and edge ZWNJ around a clicked
 * or selected Persian word while preserving internal ZWNJ for readable display.
 */
export function cleanClickedPersianWord(word: string): string {
  return String(word || '')
    .replace(/[\u061c\u200b\u200d-\u200f\u202a-\u202e\u2066-\u2069\ufeff\u0640]/g, '')
    .replace(/[.,،؛:؟!«»"'()[\]{}\-—–…□*•·/\\٬٫‹›‘’“”]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\u200c]+|[\s\u200c]+$/g, '')
    .trim();
}

/**
 * Distinguish genuine classical poetic hemistichs from mistagged multi-sentence
 * prose paragraphs/notes inside corpus couplets so only prose wraps onto multiple lines.
 */
export function isProseLikeHemistich(text: string): boolean {
  const baseLength = text.replace(COMBINING_MARKS_RE, '').trim().length;
  return baseLength > 85;
}
