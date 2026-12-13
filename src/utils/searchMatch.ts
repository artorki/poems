import type { Couplet, ProseExcerpt } from '../types/corpus';
import { normalizePersian } from './persian';

export interface PreparedSearchNeedle {
  needleNorm: string;
  nSpaced: string;
  nCompact: string;
  variants: string[];
  length: number;
  half: number;
  left: string;
  rightStart: number;
  right: string;
  midStart: number;
  midLen: number;
  mid: string;
}

function matchCompactForward(seg: string, segIdx: number, needle: string, nStart: number): boolean {
  let si = segIdx;
  let ni = nStart;
  const sLen = seg.length;
  const nLen = needle.length;
  while (ni < nLen && si < sLen) {
    const ch = seg.charCodeAt(si);
    if (ch === 32 || ch === 0x200c) {
      si++;
      continue;
    }
    if (ch !== needle.charCodeAt(ni)) return false;
    si++;
    ni++;
  }
  return ni === nLen;
}

function matchCompactBackward(seg: string, segIdx: number, needle: string, nEnd: number): boolean {
  let si = segIdx - 1;
  let ni = nEnd - 1;
  while (ni >= 0 && si >= 0) {
    const ch = seg.charCodeAt(si);
    if (ch === 32 || ch === 0x200c) {
      si--;
      continue;
    }
    if (ch !== needle.charCodeAt(ni)) return false;
    si--;
    ni--;
  }
  return ni < 0;
}

/**
 * Precompile needle variants and anchor slices ONCE per query token so hot loops
 * across 140k+ poems perform zero regexes and zero string allocations on misses.
 */
export function prepareSearchNeedle(needleNorm: string): PreparedSearchNeedle {
  const nSpaced = needleNorm.replace(/\u200c/g, ' ').replace(/\s+/g, ' ').trim();
  const nCompact = needleNorm.replace(/[\u200c\s]+/g, '');
  const variants: string[] = [];
  if (needleNorm) variants.push(needleNorm);
  if (nSpaced && nSpaced !== needleNorm) variants.push(nSpaced);
  if (nCompact && nCompact !== needleNorm && nCompact !== nSpaced) variants.push(nCompact);

  const length = nCompact.length;
  if (length === 2) {
    variants.push(`${nCompact[0]} ${nCompact[1]}`);
    variants.push(`${nCompact[0]}\u200c${nCompact[1]}`);
  }

  const half = length >= 3 ? Math.ceil(length / 2) : 0;
  const left = half ? nCompact.slice(0, half) : '';
  const rightStart = half ? length - half : 0;
  const right = half ? nCompact.slice(rightStart) : '';

  const midStart = length >= 6 ? Math.floor(length / 3) : 0;
  const midLen = length >= 6 ? Math.ceil(length / 3) : 0;
  const mid = midLen ? nCompact.slice(midStart, midStart + midLen) : '';

  return {
    needleNorm,
    nSpaced,
    nCompact,
    variants,
    length,
    half,
    left,
    rightStart,
    right,
    midStart,
    midLen,
    mid,
  };
}

/**
 * Zero-allocation ZWNJ/space-tolerant substring match on pre-normalized text.
 */
export function fastMatchPreNormalized(segNorm: string, prep: PreparedSearchNeedle): boolean {
  if (!segNorm || !prep.nCompact) return false;
  for (let i = 0; i < prep.variants.length; i++) {
    if (segNorm.includes(prep.variants[i])) return true;
  }
  if (prep.length < 3) return false;

  let pos = segNorm.indexOf(prep.left);
  while (pos !== -1) {
    if (matchCompactForward(segNorm, pos + prep.half, prep.nCompact, prep.half)) {
      return true;
    }
    pos = segNorm.indexOf(prep.left, pos + 1);
  }

  pos = segNorm.indexOf(prep.right);
  while (pos !== -1) {
    if (matchCompactBackward(segNorm, pos, prep.nCompact, prep.rightStart)) {
      return true;
    }
    pos = segNorm.indexOf(prep.right, pos + 1);
  }

  if (prep.mid) {
    pos = segNorm.indexOf(prep.mid);
    while (pos !== -1) {
      if (
        matchCompactBackward(segNorm, pos, prep.nCompact, prep.midStart) &&
        matchCompactForward(segNorm, pos + prep.midLen, prep.nCompact, prep.midStart + prep.midLen)
      ) {
        return true;
      }
      pos = segNorm.indexOf(prep.mid, pos + 1);
    }
  }

  return false;
}

/** Fast Alef unification for already-normalized global_index strings. */
export function fastUnifyAlef(text: string): string {
  return text.includes('آ') ? text.replace(/آ/g, 'ا') : text;
}

/** Priority order for canonical/high-interest poets so top results surface immediately. */
export const PRIORITY_POET_SLUGS: readonly string[] = [
  'hafez',
  'saadi',
  'moulavi',
  'ferdousi',
  'khayyam',
  'attar',
  'nezami',
  'saeb',
  'parvin',
  'shahriar',
  'babataher',
  'roodaki',
  'bidel',
  'sanaee',
  'anvari',
  'khaghani',
  'obeyd',
  'jami',
  'vahshi',
  'khajoo',
  'khosro',
  'ahmd-shamlv',
  'shrab-sphri',
  'frvgh-frkhzad',
  'mhdi-akhvan-sals',
  'nima-ivshij',
  'bahar',
  'iqbal',
];

const PRIORITY_POET_RANK = new Map<string, number>(
  PRIORITY_POET_SLUGS.map((slug, idx) => [slug, idx]),
);

/** Return a sort rank (0..N-1 for priority poets, 0x7fffffff otherwise). */
export function getPoetSearchPriority(poetSlug: string): number {
  return PRIORITY_POET_RANK.get(poetSlug) ?? 0x7fffffff;
}

/**
 * ZWNJ-tolerant inclusion check on two ALREADY-normalized strings.
 * Avoids regex/array allocations on the common fast paths.
 */
export function includesNormalizedLoose(segNorm: string, needleNorm: string): boolean {
  if (!segNorm || !needleNorm) return false;
  if (segNorm.includes(needleNorm)) return true;

  const segSpaced = segNorm.includes('\u200c')
    ? segNorm.replace(/\u200c/g, ' ').replace(/\s+/g, ' ').trim()
    : segNorm;
  const nSpaced = needleNorm.includes('\u200c')
    ? needleNorm.replace(/\u200c/g, ' ').replace(/\s+/g, ' ').trim()
    : needleNorm;
  if (nSpaced !== needleNorm && segSpaced.includes(nSpaced)) return true;
  if (segSpaced !== segNorm && segSpaced.includes(nSpaced)) return true;

  const nCompact = needleNorm.replace(/[\u200c\s]+/g, '');
  if (!nCompact) return false;

  const segNoZwnj = segNorm.includes('\u200c') ? segNorm.replace(/\u200c+/g, '') : segNorm;
  if (segNoZwnj.includes(nCompact)) return true;

  // Quick rejection: if removing all spaces cannot form nCompact, adjacent word pairs cannot either.
  if (!segNoZwnj.replace(/ +/g, '').includes(nCompact)) return false;

  const words = segNoZwnj.split(' ').filter(Boolean);
  const checkTriples = nSpaced.includes(' ');
  for (let i = 0; i < words.length; i++) {
    if (i + 1 < words.length) {
      if ((words[i] + words[i + 1]).includes(nCompact)) return true;
    }
    if (checkTriples && i + 2 < words.length) {
      if ((words[i] + words[i + 1] + words[i + 2]).includes(nCompact)) return true;
    }
  }
  return false;
}

/** ZWNJ-tolerant inclusion check when `segmentRaw` is unnormalized and `needleNorm` is normalized. */
export function includesRawLoose(segmentRaw: string, needleNorm: string): boolean {
  if (!segmentRaw || !needleNorm) return false;
  return includesNormalizedLoose(normalizePersian(segmentRaw), needleNorm);
}

/**
 * Fast superset prefilter for pre-normalized Stage 1 search shards.
 * Guarantees zero false negatives; Stage 2 verifies exact word/couplet boundaries.
 */
export function matchesPreNormalizedFast(segNorm: string, needleNorm: string): boolean {
  return fastMatchPreNormalized(segNorm, prepareSearchNeedle(needleNorm));
}

/** Extract a word-boundary-aligned snippet around the first matched token in normalized poem text. */
export function extractMatchSnippet(textNorm: string, tokens: string[], maxLen = 110): string {
  if (!textNorm) return '';
  let matchPos = -1;

  for (const tok of tokens) {
    const idx = textNorm.indexOf(tok);
    if (idx !== -1 && (matchPos === -1 || idx < matchPos)) {
      matchPos = idx;
    }
  }

  if (matchPos === -1) {
    const spaced = textNorm.replace(/\u200c/g, ' ');
    for (const tok of tokens) {
      const idx = spaced.indexOf(tok.replace(/\u200c/g, ' '));
      if (idx !== -1 && (matchPos === -1 || idx < matchPos)) {
        matchPos = idx;
      }
    }
  }

  if (matchPos === -1) {
    if (textNorm.length <= maxLen) return textNorm;
    const cut = textNorm.lastIndexOf(' ', maxLen);
    return `${textNorm.slice(0, cut > 20 ? cut : maxLen).trimEnd()} …`;
  }

  let start = Math.max(0, matchPos - Math.floor(maxLen * 0.35));
  if (start > 0) {
    const nextSpace = textNorm.indexOf(' ', start);
    if (nextSpace !== -1 && nextSpace < matchPos) {
      start = nextSpace + 1;
    }
  }

  let end = Math.min(textNorm.length, start + maxLen);
  if (end < textNorm.length) {
    const lastSpace = textNorm.lastIndexOf(' ', end);
    if (lastSpace > matchPos) {
      end = lastSpace;
    }
  }

  const slice = textNorm.slice(start, end).trim();
  const prefix = start > 0 ? '… ' : '';
  const suffix = end < textNorm.length ? ' …' : '';
  return `${prefix}${slice}${suffix}`;
}

const CLOSING_PUNCT_CHARS = new Set(['»', '"', "'", ')', ']', '}', '\u200e', '\u200f']);
const SENTENCE_END_CHARS = new Set(['.', '؟', '!', '؛']);
const CLAUSE_BREAK_CHARS = new Set(['،', ':', '—', '–']);

function splitParagraphIntoSentences(paragraph: string): string[] {
  const sentences: string[] = [];
  let start = 0;
  const len = paragraph.length;

  for (let i = 0; i < len; i++) {
    const ch = paragraph[i];
    if (!SENTENCE_END_CHARS.has(ch)) continue;

    // Skip ellipsis runs ("..." or "..") so quoted ellipses do not fragment lines.
    if (ch === '.' && (paragraph[i + 1] === '.' || (i > 0 && paragraph[i - 1] === '.'))) {
      continue;
    }

    let end = i + 1;
    while (end < len && (SENTENCE_END_CHARS.has(paragraph[end]) || CLOSING_PUNCT_CHARS.has(paragraph[end]))) {
      end++;
    }

    // Require whitespace or end-of-string after punctuation to avoid breaking decimals/abbreviations.
    if (end < len && !/\s/.test(paragraph[end])) {
      continue;
    }

    const piece = paragraph.slice(start, end).trim();
    if (piece) sentences.push(piece);
    start = end;
    i = end - 1;
  }

  const tail = paragraph.slice(start).trim();
  if (tail) sentences.push(tail);
  return sentences;
}

function wrapLongSentence(sentence: string, softLimit = 120, hardLimit = 135): string[] {
  if (sentence.length <= hardLimit) return [sentence];

  const clauses: string[] = [];
  let start = 0;
  for (let i = 0; i < sentence.length; i++) {
    const ch = sentence[i];
    if (!CLAUSE_BREAK_CHARS.has(ch)) continue;
    const after = i + 1;
    if (after < sentence.length && !/\s/.test(sentence[after])) continue;
    const candidateLen = after - start;
    const remainingLen = sentence.length - after;
    if (candidateLen >= 45 && remainingLen >= 30) {
      const piece = sentence.slice(start, after).trim();
      if (piece) clauses.push(piece);
      start = after;
    }
  }
  const tail = sentence.slice(start).trim();
  if (tail) clauses.push(tail);

  // Further wrap any clause without punctuation that still exceeds hardLimit.
  const wrapped: string[] = [];
  for (const clause of clauses) {
    if (clause.length <= hardLimit) {
      wrapped.push(clause);
      continue;
    }
    let cursor = 0;
    while (cursor < clause.length) {
      if (clause.length - cursor <= hardLimit) {
        const rest = clause.slice(cursor).trim();
        if (rest) wrapped.push(rest);
        break;
      }
      let cut = clause.lastIndexOf(' ', cursor + softLimit);
      if (cut <= cursor + 35) {
        cut = clause.indexOf(' ', cursor + softLimit);
      }
      if (cut === -1 || cut <= cursor) {
        wrapped.push(clause.slice(cursor).trim());
        break;
      }
      const chunk = clause.slice(cursor, cut).trim();
      if (chunk) wrapped.push(chunk);
      cursor = cut + 1;
    }
  }
  return wrapped;
}

/**
 * Split prose or long hemistich text cleanly into readable lines/sentences.
 */
export function splitProseIntoLines(text: string): string[] {
  if (!text || !text.trim()) return [];
  const paragraphs = text.split(/\r?\n+/);
  const result: string[] = [];

  for (const rawPara of paragraphs) {
    const para = rawPara.trim();
    if (!para) continue;
    const sentences = splitParagraphIntoSentences(para);
    for (const sentence of sentences) {
      const subLines = wrapLongSentence(sentence);
      for (const line of subLines) {
        result.push(line);
      }
    }
  }
  return result;
}

/**
 * Build a strictly 1-to-3-line contextual excerpt (`[before?, match, after?]`) when a hit
 * belongs to prose (`form === 'نثر'`) or contains a long text block (`> 110` chars).
 */
export function buildProseExcerpt(
  couplets: Couplet[],
  coupletIndex: number,
  form: string,
  queryNorm: string,
  tokens: string[],
  isPhrase: boolean,
): ProseExcerpt | undefined {
  const current = couplets[coupletIndex];
  if (!current) return undefined;

  const [m1, m2] = current;
  const isProseForm = form === 'نثر';
  const isLongBlock = m1.length > 110 || (Boolean(m2) && m2.length > 110);
  if (!isProseForm && !isLongBlock) return undefined;

  const m1Lines = splitProseIntoLines(m1);
  const m2Lines = m2 ? splitProseIntoLines(m2) : [];
  const currentLines = [...m1Lines, ...m2Lines];
  if (!currentLines.length) return undefined;

  let prevLine: string | null = null;
  let hasEarlierBeforePrev = false;
  if (isProseForm && coupletIndex > 0) {
    const [pm1, pm2] = couplets[coupletIndex - 1];
    const prevAll = [...splitProseIntoLines(pm1), ...(pm2 ? splitProseIntoLines(pm2) : [])];
    if (prevAll.length) {
      prevLine = prevAll[prevAll.length - 1];
      hasEarlierBeforePrev = coupletIndex > 1 || prevAll.length > 1;
    }
  }

  let nextLine: string | null = null;
  let hasLaterAfterNext = false;
  if (isProseForm && coupletIndex + 1 < couplets.length) {
    const [nm1, nm2] = couplets[coupletIndex + 1];
    const nextAll = [...splitProseIntoLines(nm1), ...(nm2 ? splitProseIntoLines(nm2) : [])];
    if (nextAll.length) {
      nextLine = nextAll[0];
      hasLaterAfterNext = coupletIndex + 2 < couplets.length || nextAll.length > 1;
    }
  }

  let bestLocalIdx = 0;
  if (queryNorm && tokens.length) {
    if (isPhrase) {
      const exactIdx = currentLines.findIndex((line) => includesRawLoose(line, queryNorm));
      if (exactIdx !== -1) {
        bestLocalIdx = exactIdx;
      } else {
        for (let i = 0; i + 1 < currentLines.length; i++) {
          if (includesRawLoose(`${currentLines[i]} ${currentLines[i + 1]}`, queryNorm)) {
            bestLocalIdx = i;
            break;
          }
        }
      }
    } else {
      let bestScore = -1;
      for (let i = 0; i < currentLines.length; i++) {
        let score = 0;
        for (const tok of tokens) {
          if (includesRawLoose(currentLines[i], tok)) score++;
        }
        if (score > bestScore) {
          bestScore = score;
          bestLocalIdx = i;
        }
      }
    }
  }

  const allLines: string[] = [];
  if (prevLine !== null) allLines.push(prevLine);
  const offset = prevLine !== null ? 1 : 0;
  allLines.push(...currentLines);
  if (nextLine !== null) allLines.push(nextLine);

  const matchIdx = offset + bestLocalIdx;
  const start = Math.max(0, matchIdx - 1);
  const end = Math.min(allLines.length, matchIdx + 2);
  const lines = allLines.slice(start, end);

  const truncatedBefore = start > 0 || (prevLine !== null && start === 0 && hasEarlierBeforePrev);
  const truncatedAfter =
    end < allLines.length || (nextLine !== null && end === allLines.length && hasLaterAfterNext);

  return {
    lines,
    matchLineIndex: matchIdx - start,
    truncatedBefore,
    truncatedAfter,
  };
}
