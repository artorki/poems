import { loadBookChunk, loadThemesCatalog } from '../services/corpusService';
import {
  getReadingTasteProfile,
  getTopWeightedKeys,
  type ReadingTasteProfile,
} from '../services/readingTasteService';
import type { BookMeta, CorpusManifest, Couplet, PoemRecord, PoetMeta } from '../types/corpus';
import { isProseLikeHemistich } from './persian';

export type ForYouReasonKind = 'taste' | 'serendipity' | 'curated';

export interface ForYouCardItem {
  cardId: string;
  poetSlug: string;
  poetName: string;
  poetEra: string;
  bookSlug: string;
  bookTitle: string;
  poemId: string;
  poemTitle: string;
  form: string;
  meterName: string | null;
  themes: string[];
  couplets: Couplet[];
  coupletIndex: number;
  reasonKind: ForYouReasonKind;
  reasonTag: string;
  reasonDetail?: string;
}

interface ChunkTarget {
  poet: PoetMeta;
  book: BookMeta;
  chunkFile: string;
}

interface ScoredCandidate {
  poet: PoetMeta;
  book: BookMeta;
  poem: PoemRecord;
  couplets: Couplet[];
  coupletIndex: number;
  score: number;
  matchedPoet: boolean;
  matchedThemes: string[];
  matchedForm: boolean;
  matchedMeter: boolean;
  isUnvisitedPoet: boolean;
}

const CURATED_ANCHOR_SLUGS = [
  'hafez',
  'saadi',
  'moulavi',
  'khayyam',
  'attar',
  'saeb',
  'forooghi',
  'shahriar',
  'parvin',
  'babataher',
  'nezami',
  'vahshi',
];

const CURATED_ANCHOR_SET = new Set<string>(CURATED_ANCHOR_SLUGS);

/** Minimum number of cards between two appearances of the same poet. */
const POET_SLIDING_WINDOW = 4;

const FORM_TO_BOOK_SLUG_HINTS: Record<string, string[]> = {
  غزل: ['ghazaliat', 'divan', 'divan-shams', 'divan-farsi', 'ashaar'],
  رباعی: ['robaiyat', 'dobeyti'],
  دوبیتی: ['dobeyti', 'robaiyat'],
  قصیده: ['ghasayed', 'divan'],
  قطعه: ['ghetaat', 'moghattaat', 'divan'],
  مثنوی: [
    'masnaviat',
    'masnavi',
    'mantegh-al-tayr',
    'asrar-nameh',
    'boostan',
    'shahnameh',
    'khosro-shirin',
  ],
  'شعر نو': ['ashaar-no', 'book-01', 'book-02'],
  نثر: ['golestan', 'mavaez', 'dastanha', 'book-01'],
};

const STRICT_FORM_BOOK_SLUGS: Record<string, string[]> = {
  غزل: ['ghazaliat', 'divan-shams'],
  رباعی: ['robaiyat'],
  دوبیتی: ['dobeyti'],
  قصیده: ['ghasayed'],
  قطعه: ['ghetaat', 'moghattaat'],
  مثنوی: ['masnaviat', 'masnavi', 'mantegh-al-tayr', 'asrar-nameh', 'boostan', 'shahnameh', 'khosro-shirin'],
  'شعر نو': ['ashaar-no'],
  نثر: ['golestan', 'mavaez', 'dastanha'],
};

function pickRandom<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function shuffleArray<T>(arr: readonly T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function getBahrFamily(meterName?: string | null): string {
  if (!meterName) return '';
  return meterName.trim().split(/\s+/)[0] ?? '';
}

function isCleanVerseCouplet(c: Couplet, allowFreeVerseLength = false): boolean {
  const m1 = c[0]?.trim() ?? '';
  const m2 = c[1]?.trim() ?? '';
  if (!m1) return false;
  if (allowFreeVerseLength) {
    return m1.length <= 180 && (!m2 || m2.length <= 180);
  }
  if (isProseLikeHemistich(m1)) return false;
  if (m2 && isProseLikeHemistich(m2)) return false;
  return true;
}

function trimProseSnippet(text: string, maxChars = 280): string {
  const clean = text.trim();
  if (clean.length <= maxChars) return clean;
  const sliced = clean.slice(0, maxChars);
  const lastSpace = sliced.lastIndexOf(' ');
  return `${(lastSpace > maxChars * 0.6 ? sliced.slice(0, lastSpace) : sliced).trim()}…`;
}

/**
 * Select 1 crisp couplet (or 2 for short forms like رباعی/دوبیتی, or a compact
 * prose excerpt when نثر is explicitly enabled) suitable for a centered card.
 */
function pickDisplayCouplets(
  poem: PoemRecord,
  allowProse: boolean,
): { couplets: Couplet[]; coupletIndex: number } | null {
  if (!poem.couplets.length) return null;

  if (poem.form === 'نثر') {
    if (!allowProse) return null;
    const validIndices: number[] = [];
    for (let i = 0; i < poem.couplets.length; i += 1) {
      const m1 = poem.couplets[i][0]?.trim() ?? '';
      if (m1.length >= 16) {
        validIndices.push(i);
      }
    }
    if (!validIndices.length) return null;
    const chosenIdx = validIndices[0];
    const [raw1, raw2] = poem.couplets[chosenIdx];
    const m1 = trimProseSnippet(raw1 ?? '', 290);
    const m2 = raw2?.trim() ? trimProseSnippet(raw2, 160) : '';
    return {
      couplets: [[m1, m2]],
      coupletIndex: chosenIdx,
    };
  }

  const isFreeVerse = poem.form === 'شعر نو';
  const isShortClassical =
    (poem.form === 'رباعی' || poem.form === 'دوبیتی' || poem.couplets.length <= 2) &&
    poem.couplets.length <= 2;

  if (
    isShortClassical &&
    poem.couplets.every((c) => isCleanVerseCouplet(c, isFreeVerse) && Boolean(c[1]?.trim()))
  ) {
    return {
      couplets: poem.couplets,
      coupletIndex: 0,
    };
  }

  const twoPartCleanIndices: number[] = [];
  const anyCleanIndices: number[] = [];

  for (let i = 0; i < poem.couplets.length; i += 1) {
    const c = poem.couplets[i];
    if (!isCleanVerseCouplet(c, isFreeVerse)) continue;
    anyCleanIndices.push(i);
    if (c[0].trim() && c[1].trim()) {
      twoPartCleanIndices.push(i);
    }
  }

  const pool = twoPartCleanIndices.length > 0 ? twoPartCleanIndices : anyCleanIndices;
  if (!pool.length) return null;

  // Prefer opening lines (index 0) roughly 35% of the time, or another evocative couplet
  const chosenIdx =
    pool.includes(0) && Math.random() < 0.35 ? 0 : pickRandom(pool);

  return {
    couplets: [poem.couplets[chosenIdx]],
    coupletIndex: chosenIdx,
  };
}

const PROSE_BOOK_TITLE_RE =
  /نثر|گلستان|مواعظ|رسا[ئا]ل|تاریخ|مقاله|مقامات|معارف|مناجات|طبقات|صد میدان|مخاطبات|تذکر[هة]|سخنان|بدا[یئ]ع|وقایع|صلاح الصحاح|عقد العلی|چهارمقاله|داستان/;
const FREE_VERSE_ERA_RE = /سپید|نیمایی|-\s*نو/;

function poetMatchesFormHint(poet: PoetMeta, form: string): number {
  if (form === 'شعر نو') {
    if (
      FREE_VERSE_ERA_RE.test(poet.era) ||
      poet.books.some(
        (b) => b.slug === 'ashaar-no' || b.title.includes('نو') || b.title.includes('سپید'),
      )
    ) {
      return 3;
    }
    if (poet.era.includes('معاصر')) return 1;
    return 0;
  }

  if (form === 'نثر') {
    if (
      poet.era.includes('نثر') ||
      poet.books.some(
        (b) =>
          b.slug === 'golestan' ||
          b.slug === 'mavaez' ||
          b.slug === 'dastanha' ||
          PROSE_BOOK_TITLE_RE.test(b.title),
      )
    ) {
      return 3;
    }
    return 0;
  }

  const strictSlugs = STRICT_FORM_BOOK_SLUGS[form] ?? [];
  if (poet.books.some((b) => strictSlugs.includes(b.slug) || b.title.includes(form))) {
    return 2;
  }
  const hints = FORM_TO_BOOK_SLUG_HINTS[form] ?? [];
  if (poet.books.some((b) => hints.includes(b.slug))) {
    return 1;
  }
  return 0;
}

function bookMatchesFormHint(poet: PoetMeta, book: BookMeta, form: string): boolean {
  if (form === 'شعر نو') {
    if (book.slug === 'ashaar-no' || book.title.includes('نو') || book.title.includes('سپید')) {
      return true;
    }
    return FREE_VERSE_ERA_RE.test(poet.era) && /^book-\d+$/.test(book.slug);
  }
  if (form === 'نثر') {
    return (
      book.slug === 'golestan' ||
      book.slug === 'mavaez' ||
      book.slug === 'dastanha' ||
      PROSE_BOOK_TITLE_RE.test(book.title)
    );
  }
  const slugHints = FORM_TO_BOOK_SLUG_HINTS[form] ?? [];
  return slugHints.includes(book.slug) || book.title.includes(form);
}

function chooseBookForPoet(
  poet: PoetMeta,
  preferredForms: string[],
  excludedForms: ReadonlySet<string>,
  hasPinnedForms: boolean,
): BookMeta {
  const nonEmpty = poet.books.filter((b) => b.chunks.length > 0 && b.poem_count > 0);
  const availableBooks = nonEmpty.length > 0 ? nonEmpty : poet.books;
  if (availableBooks.length === 1) return availableBooks[0];

  const matchingBooks: BookMeta[] = [];
  for (const form of preferredForms) {
    for (const b of availableBooks) {
      if (bookMatchesFormHint(poet, b, form) && !matchingBooks.includes(b)) {
        matchingBooks.push(b);
      }
    }
  }

  if (matchingBooks.length > 0 && Math.random() < (hasPinnedForms ? 0.95 : 0.72)) {
    return pickRandom(matchingBooks);
  }

  // Avoid books that strongly correspond to an explicitly excluded form
  const filteredBooks = availableBooks.filter((b) => {
    for (const exForm of excludedForms) {
      const strict = STRICT_FORM_BOOK_SLUGS[exForm] ?? [];
      if (strict.includes(b.slug) || b.title.includes(exForm)) {
        return false;
      }
    }
    return true;
  });

  const pool = filteredBooks.length > 0 ? filteredBooks : availableBooks;
  return pickRandom(pool);
}

function buildBahrScores(profile: ReadingTasteProfile): Map<string, number> {
  const bahrMap = new Map<string, number>();
  for (const [meter, score] of Object.entries(profile.meters)) {
    if (score <= 0) continue;
    const bahr = getBahrFamily(meter);
    if (!bahr) continue;
    bahrMap.set(bahr, Math.max(bahrMap.get(bahr) ?? 0, score));
  }
  return bahrMap;
}

interface ScoringScaleContext {
  maxPoetScore: number;
  maxThemeScore: number;
  maxFormScore: number;
  maxMeterScore: number;
  pinnedThemesSet: Set<string>;
  pinnedFormsSet: Set<string>;
  dislikedThemesSet: Set<string>;
  hasExplicitOrInferredTaste: boolean;
}

function createScoringContext(profile: ReadingTasteProfile): ScoringScaleContext {
  const maxPositive = (map: Record<string, number>) => {
    let maxVal = 1;
    for (const val of Object.values(map)) {
      if (val > maxVal) maxVal = val;
    }
    return maxVal;
  };

  const pinnedThemesSet = new Set(profile.pinnedThemes);
  const pinnedFormsSet = new Set(profile.pinnedForms);
  const dislikedThemesSet = new Set(
    profile.dislikedThemes.filter((t) => !pinnedThemesSet.has(t)),
  );
  const hasAnyPositive = (map: Record<string, number>) =>
    Object.values(map).some((v) => v > 0);

  return {
    maxPoetScore: maxPositive(profile.poets),
    maxThemeScore: maxPositive(profile.themes),
    maxFormScore: maxPositive(profile.forms),
    maxMeterScore: maxPositive(profile.meters),
    pinnedThemesSet,
    pinnedFormsSet,
    dislikedThemesSet,
    hasExplicitOrInferredTaste:
      pinnedThemesSet.size > 0 ||
      pinnedFormsSet.size > 0 ||
      hasAnyPositive(profile.themes) ||
      hasAnyPositive(profile.forms) ||
      hasAnyPositive(profile.meters) ||
      hasAnyPositive(profile.poets),
  };
}

/**
 * Normalized scoring (~88% Themes + Forms + Meters, ~12% max Poet tie-breaker)
 * plus a discovery boost for unvisited & lesser-known poets matching preferred taste.
 */
function scorePoemForTaste(
  poet: PoetMeta,
  poem: PoemRecord,
  profile: ReadingTasteProfile,
  bahrScores: Map<string, number>,
  ctx: ScoringScaleContext,
): Omit<ScoredCandidate, 'book' | 'couplets' | 'coupletIndex'> {
  let score = Math.random() * 3; // gentle organic jitter

  // 1. Themes (up to 50 pts / 50%)
  const matchedThemes: string[] = [];
  let pinnedThemeMatches = 0;
  let inferredThemeNormSum = 0;
  let themePenalty = 0;

  for (const theme of poem.themes) {
    if (ctx.pinnedThemesSet.has(theme)) {
      pinnedThemeMatches += 1;
      matchedThemes.push(theme);
    }
    const tScore = profile.themes[theme] ?? 0;
    if (tScore > 0) {
      inferredThemeNormSum += Math.min(1, tScore / ctx.maxThemeScore);
      if (!matchedThemes.includes(theme)) {
        matchedThemes.push(theme);
      }
    } else if (!ctx.pinnedThemesSet.has(theme) && (tScore < 0 || ctx.dislikedThemesSet.has(theme))) {
      themePenalty += ctx.dislikedThemesSet.has(theme) ? 14 : Math.min(12, Math.abs(tScore) * 2);
    }
  }

  if (ctx.pinnedThemesSet.size > 0) {
    if (pinnedThemeMatches > 0) {
      score += Math.min(44, 36 + (pinnedThemeMatches - 1) * 8);
      score += Math.min(6, inferredThemeNormSum * 4);
    } else if (inferredThemeNormSum > 0) {
      score += Math.min(14, inferredThemeNormSum * 10);
    }
  } else if (inferredThemeNormSum > 0) {
    score += Math.min(50, inferredThemeNormSum * 36);
  }
  if (themePenalty > 0) {
    score -= Math.min(28, themePenalty);
  }

  // 2. Forms (up to 25 pts / 25%) — pinned forms strictly outrank non-pinned forms
  const formScore = profile.forms[poem.form] ?? 0;
  let matchedForm = false;
  if (ctx.pinnedFormsSet.size > 0) {
    if (ctx.pinnedFormsSet.has(poem.form)) {
      score += 32;
      matchedForm = true;
    } else {
      score -= 80;
    }
  } else if (formScore > 0) {
    score += Math.min(25, (formScore / ctx.maxFormScore) * 25);
    matchedForm = true;
  } else if (formScore < 0) {
    score -= Math.min(14, Math.abs(formScore) * 2);
  } else if (poem.form === 'غزل' || poem.form === 'رباعی' || poem.form === 'دوبیتی') {
    score += 1.5;
  }

  // 3. Meters (up to 13 pts / 13%) -> Total Primary Taste = 88 pts (88%)
  let matchedMeter = false;
  const meterName = poem.meter_hint?.meter_name ?? '';
  if (meterName) {
    const exactMeterScore = profile.meters[meterName] ?? 0;
    if (exactMeterScore > 0) {
      score += Math.min(13, (exactMeterScore / ctx.maxMeterScore) * 13);
      matchedMeter = true;
    } else {
      const bahrScore = bahrScores.get(getBahrFamily(meterName)) ?? 0;
      if (bahrScore > 0) {
        score += Math.min(7, (bahrScore / ctx.maxMeterScore) * 7);
        matchedMeter = true;
      }
    }
  }

  // 4. Poet Affinity as Minor Tie-Breaker (~12% max = 12 pts)
  const poetScore = profile.poets[poet.slug] ?? 0;
  const matchedPoet = poetScore > 0;
  const isUnvisitedPoet = poetScore <= 0;

  if (poetScore > 0) {
    score += Math.min(12, (poetScore / ctx.maxPoetScore) * 12);
  } else if (
    matchedThemes.length > 0 ||
    matchedForm ||
    !ctx.hasExplicitOrInferredTaste
  ) {
    // Actively surface unvisited & lesser-known poets whose poems fit preferred themes/forms
    score += 8;
    if (!CURATED_ANCHOR_SET.has(poet.slug)) {
      score += 3;
    }
  }

  return {
    poet,
    poem,
    score,
    matchedPoet,
    matchedThemes,
    matchedForm,
    matchedMeter,
    isUnvisitedPoet,
  };
}

function formatTasteReason(cand: ScoredCandidate, hasProfile: boolean): {
  reasonKind: ForYouReasonKind;
  reasonTag: string;
  reasonDetail?: string;
} {
  if (!hasProfile) {
    return {
      reasonKind: 'curated',
      reasonTag: 'گزیدهٔ ادب پارسی',
      reasonDetail: cand.poem.themes[0]
        ? `${cand.poem.form} · ${cand.poem.themes[0]}`
        : cand.poem.form,
    };
  }

  const detailParts: string[] = [];
  if (cand.matchedThemes.length > 0) {
    detailParts.push(cand.matchedThemes[0]);
  } else if (cand.poem.themes[0]) {
    detailParts.push(cand.poem.themes[0]);
  }

  if (cand.matchedForm) {
    detailParts.push(cand.poem.form);
  } else if (cand.matchedMeter && cand.poem.meter_hint?.meter_name) {
    detailParts.push(`وزن ${getBahrFamily(cand.poem.meter_hint.meter_name)}`);
  } else {
    detailParts.push(cand.poem.form);
  }

  if (detailParts.length < 2 && cand.matchedPoet) {
    detailParts.push(`آشنا با ${cand.poet.name}`);
  }

  return {
    reasonKind: 'taste',
    reasonTag: 'هم‌راستا با ذائقهٔ شما',
    reasonDetail: detailParts.slice(0, 2).join(' · ') || cand.poem.form,
  };
}

let cardSeq = 0;

function makeCardId(poemId: string, coupletIndex: number): string {
  cardSeq += 1;
  const nonce = Math.random().toString(36).slice(2, 7);
  return `${poemId}:${coupletIndex}:${cardSeq}:${nonce}`;
}

function toCardItem(cand: ScoredCandidate, hasProfile: boolean): ForYouCardItem {
  const reason = formatTasteReason(cand, hasProfile);
  return {
    cardId: makeCardId(cand.poem.id, cand.coupletIndex),
    poetSlug: cand.poet.slug,
    poetName: cand.poet.name,
    poetEra: cand.poet.era,
    bookSlug: cand.book.slug,
    bookTitle: cand.book.title,
    poemId: cand.poem.id,
    poemTitle: cand.poem.title,
    form: cand.poem.form,
    meterName: cand.poem.meter_hint?.meter_name ?? null,
    themes: cand.poem.themes,
    couplets: cand.couplets,
    coupletIndex: cand.coupletIndex,
    ...reason,
  };
}

function pickDiversePoetTargets(
  eligiblePoets: PoetMeta[],
  profile: ReadingTasteProfile,
  preferredForms: string[],
  themeSamplePoetSlugs: Set<string>,
  targetCount: number,
  topPoetEntries: Array<{ key: string; score: number }>,
): PoetMeta[] {
  const poetBySlug = new Map<string, PoetMeta>();
  for (const p of eligiblePoets) poetBySlug.set(p.slug, p);

  const selected: PoetMeta[] = [];
  const usedSlugs = new Set<string>();

  const addPoet = (p: PoetMeta | undefined) => {
    if (!p || usedSlugs.has(p.slug)) return false;
    selected.push(p);
    usedSlugs.add(p.slug);
    return true;
  };

  const formScoreForPoet = (poet: PoetMeta): number => {
    if (!preferredForms.length) return 0;
    let best = 0;
    for (const form of preferredForms) {
      best = Math.max(best, poetMatchesFormHint(poet, form));
    }
    return best;
  };

  // Partition corpus poets into unvisited lesser-known, unvisited anchor, and visited
  const unvisitedLesserKnown = shuffleArray(
    eligiblePoets.filter(
      (p) => (profile.poets[p.slug] ?? 0) <= 0 && !CURATED_ANCHOR_SET.has(p.slug),
    ),
  );
  const unvisitedAnchors = shuffleArray(
    eligiblePoets.filter(
      (p) => (profile.poets[p.slug] ?? 0) <= 0 && CURATED_ANCHOR_SET.has(p.slug),
    ),
  );

  // Sort pools so form-compatible & theme-sample poets rise to the front while preserving randomness
  const prioritizePool = (pool: PoetMeta[]): PoetMeta[] =>
    [...pool].sort((a, b) => {
      const fa = formScoreForPoet(a);
      const fb = formScoreForPoet(b);
      if (fb !== fa) return fb - fa;
      const ta = themeSamplePoetSlugs.has(a.slug) ? 1 : 0;
      const tb = themeSamplePoetSlugs.has(b.slug) ? 1 : 0;
      return tb - ta;
    });

  const prioritizedLesserKnown = prioritizePool(unvisitedLesserKnown);
  const prioritizedAnchors = prioritizePool(unvisitedAnchors);

  // 1. At most 1-2 already-visited poets (only as a small tie-breaker presence, avoiding trapping)
  const visitedQuota = preferredForms.length > 0 ? 1 : 2;
  const visitedCandidates = shuffleArray(topPoetEntries)
    .map((e) => poetBySlug.get(e.key))
    .filter((p): p is PoetMeta => Boolean(p))
    .sort((a, b) => formScoreForPoet(b) - formScoreForPoet(a));

  for (const p of visitedCandidates) {
    if (selected.length >= visitedQuota) break;
    if (preferredForms.length > 0 && formScoreForPoet(p) === 0) continue;
    addPoet(p);
  }

  // 2. Actively surface unvisited lesser-known poets across the 280-poet corpus (majority of pool)
  const lesserKnownTarget = Math.max(8, targetCount - 3);
  for (const p of prioritizedLesserKnown) {
    if (selected.length >= lesserKnownTarget) break;
    addPoet(p);
  }

  // 3. Mix in 2-3 unvisited anchor poets (or more if needed)
  for (const p of prioritizedAnchors) {
    if (selected.length >= targetCount) break;
    addPoet(p);
  }

  // 4. Fill any remaining slots from all eligible poets
  if (selected.length < targetCount) {
    const rest = prioritizePool(shuffleArray(eligiblePoets));
    for (const p of rest) {
      if (selected.length >= targetCount) break;
      addPoet(p);
    }
  }

  return selected;
}

function canPlaceInWindow(
  windowSlugs: readonly string[],
  poetSlug: string,
  windowSize: number,
): boolean {
  const start = Math.max(0, windowSlugs.length - windowSize);
  for (let i = start; i < windowSlugs.length; i += 1) {
    if (windowSlugs[i] === poetSlug) return false;
  }
  return true;
}

function selectDiverseTasteCards(
  scoredTaste: ScoredCandidate[],
  tasteTargetCount: number,
  hasProfile: boolean,
  initialWindow: readonly string[],
): { cards: ForYouCardItem[]; chosenPoemIds: Set<string> } {
  const chosenCards: ForYouCardItem[] = [];
  const chosenPoemIds = new Set<string>();
  const poetCountInBatch = new Map<string, number>();
  const windowSlugs = [...initialWindow];

  const runSelectionPass = (maxPerPoet: number, windowSize: number) => {
    while (chosenCards.length < tasteTargetCount) {
      let picked: ScoredCandidate | null = null;
      for (const cand of scoredTaste) {
        if (chosenPoemIds.has(cand.poem.id)) continue;
        const count = poetCountInBatch.get(cand.poet.slug) ?? 0;
        if (count >= maxPerPoet) continue;
        if (windowSize > 0 && !canPlaceInWindow(windowSlugs, cand.poet.slug, windowSize)) {
          continue;
        }
        picked = cand;
        break;
      }
      if (!picked) break;

      chosenPoemIds.add(picked.poem.id);
      poetCountInBatch.set(picked.poet.slug, (poetCountInBatch.get(picked.poet.slug) ?? 0) + 1);
      windowSlugs.push(picked.poet.slug);
      chosenCards.push(toCardItem(picked, hasProfile));
    }
  };

  // Pass 1: Strictly 1 card per poet and no repeats within sliding window
  runSelectionPass(1, POET_SLIDING_WINDOW);
  // Pass 2: Allow up to 2 per poet while still respecting sliding window
  runSelectionPass(2, POET_SLIDING_WINDOW);
  // Pass 3: Narrow corpus fallback — prevent immediate back-to-back repeats
  runSelectionPass(4, 1);
  // Pass 4: Last resort if only 1 poet exists in the matching pool
  runSelectionPass(Number.POSITIVE_INFINITY, 0);

  return { cards: chosenCards, chosenPoemIds };
}

/**
 * Generate a 100% offline batch of personalized cards:
 * - ~88% primary scoring weight on explicit + inferred themes, forms, and meters
 * - ~12% max poet affinity tie-breaker
 * - Sliding-window poet diversity + active discovery of unvisited/lesser-known poets
 * - ~20% dedicated serendipity cards from unvisited poets
 */
export async function generateForYouBatch(
  manifest: CorpusManifest,
  options: {
    batchSize?: number;
    extraSeenPoemIds?: ReadonlySet<string>;
    recentPoetSlugs?: readonly string[];
  } = {},
): Promise<ForYouCardItem[]> {
  const batchSize = options.batchSize ?? 10;
  const profile = getReadingTasteProfile();

  const dislikedPoetsSet = new Set(profile.dislikedPoets);
  const excludedFormsSet = new Set(profile.excludedForms);
  const pinnedThemesSet = new Set(profile.pinnedThemes);
  const excludedThemesSet = new Set(
    profile.excludedThemes.filter((t) => !pinnedThemesSet.has(t)),
  );
  const seenSet = new Set<string>(profile.seenPoemIds);
  if (options.extraSeenPoemIds) {
    for (const id of options.extraSeenPoemIds) seenSet.add(id);
  }

  const allPoets = manifest.poets.filter(
    (p) => p.slug !== 'sadgh-hdait' && p.books.length > 0,
  );
  const nonDislikedPoets = allPoets.filter((p) => !dislikedPoetsSet.has(p.slug));
  const eligiblePoets = nonDislikedPoets.length > 0 ? nonDislikedPoets : allPoets;
  if (!eligiblePoets.length) return [];

  const topPoetEntries = getTopWeightedKeys(profile.poets, 6, profile.dislikedPoets);
  const topThemeEntries = getTopWeightedKeys(profile.themes, 5, [
    ...profile.excludedThemes,
    ...profile.dislikedThemes,
  ]);
  const topFormEntries = getTopWeightedKeys(profile.forms, 3, profile.excludedForms);
  const topMeterEntries = getTopWeightedKeys(profile.meters, 3);

  const hasPinnedForms = profile.pinnedForms.length > 0;
  const hasPinnedThemes = profile.pinnedThemes.length > 0;

  const hasProfile =
    hasPinnedForms ||
    hasPinnedThemes ||
    topPoetEntries.length > 0 ||
    topThemeEntries.length > 0 ||
    topFormEntries.length > 0 ||
    topMeterEntries.length > 0;

  const preferredForms = hasPinnedForms
    ? [...profile.pinnedForms]
    : topFormEntries.map((e) => e.key);
  const preferredThemes = hasPinnedThemes
    ? [...profile.pinnedThemes]
    : topThemeEntries.map((e) => e.key);

  const allowProse =
    !excludedFormsSet.has('نثر') && profile.pinnedForms.includes('نثر');

  // Gather sample poet hints for preferred themes (100% local cached themes.json)
  const themeSamplePoetSlugs = new Set<string>();
  if (preferredThemes.length > 0) {
    try {
      const catalog = await loadThemesCatalog();
      const targetNames = new Set(preferredThemes);
      for (const entry of catalog.themes) {
        if (targetNames.has(entry.name)) {
          for (const sample of entry.samples) {
            themeSamplePoetSlugs.add(sample.p);
          }
        }
      }
    } catch {
      // Non-fatal; manifest sampling still works offline
    }
  }

  const bahrScores = buildBahrScores(profile);
  const scoringCtx = createScoringContext(profile);

  const serendipityTargetCount = Math.max(1, Math.round(batchSize * 0.2));
  const tasteTargetCount = Math.max(1, batchSize - serendipityTargetCount);

  // 1. Select diverse chunk targets across the 280-poet corpus (favoring unvisited/lesser-known poets)
  const tastePoets = pickDiversePoetTargets(
    eligiblePoets,
    profile,
    preferredForms,
    themeSamplePoetSlugs,
    14,
    topPoetEntries,
  );
  const usedTasteSlugs = new Set(tastePoets.map((p) => p.slug));

  const tasteChunkTargets: ChunkTarget[] = tastePoets.map((poet) => {
    const book = chooseBookForPoet(poet, preferredForms, excludedFormsSet, hasPinnedForms);
    const chunk = pickRandom(book.chunks);
    return { poet, book, chunkFile: chunk.file };
  });

  // 2. Select chunk targets for the ~20% serendipity bucket (unseen/lesser-known poets)
  const unseenLesserKnown = eligiblePoets.filter(
    (p) =>
      (profile.poets[p.slug] ?? 0) <= 0 &&
      !usedTasteSlugs.has(p.slug) &&
      !CURATED_ANCHOR_SET.has(p.slug),
  );
  const unseenAny = eligiblePoets.filter(
    (p) => (profile.poets[p.slug] ?? 0) <= 0 && !usedTasteSlugs.has(p.slug),
  );
  const serendipityBasePool =
    unseenLesserKnown.length >= serendipityTargetCount
      ? unseenLesserKnown
      : unseenAny.length >= serendipityTargetCount
        ? unseenAny
        : eligiblePoets.filter((p) => !usedTasteSlugs.has(p.slug));

  const serendipityPoolByForm =
    excludedFormsSet.size > 0 && preferredForms.length > 0
      ? serendipityBasePool.filter((p) =>
          preferredForms.some((f) => poetMatchesFormHint(p, f) > 0),
        )
      : serendipityBasePool;

  const serendipityPoets = shuffleArray(
    serendipityPoolByForm.length > 0
      ? serendipityPoolByForm
      : serendipityBasePool.length > 0
        ? serendipityBasePool
        : eligiblePoets,
  ).slice(0, serendipityTargetCount + 4);

  const serendipityChunkTargets: ChunkTarget[] = serendipityPoets.map((poet) => {
    const book = chooseBookForPoet(
      poet,
      preferredForms,
      excludedFormsSet,
      excludedFormsSet.size > 0 && hasPinnedForms,
    );
    const chunk = pickRandom(book.chunks);
    return { poet, book, chunkFile: chunk.file };
  });

  // 3. Lazy-load selected chunks in parallel (100% local static JSON)
  const [tastePayloads, serendipityPayloads] = await Promise.all([
    Promise.allSettled(tasteChunkTargets.map((t) => loadBookChunk(t.chunkFile))),
    Promise.allSettled(serendipityChunkTargets.map((t) => loadBookChunk(t.chunkFile))),
  ]);

  const scoredTaste: ScoredCandidate[] = [];
  const loadedChunkFiles = new Set<string>(tasteChunkTargets.map((t) => t.chunkFile));

  const collectCandidates = (
    payloads: PromiseSettledResult<Awaited<ReturnType<typeof loadBookChunk>>>[],
    targets: ChunkTarget[],
  ) => {
    payloads.forEach((res, idx) => {
      if (res.status !== 'fulfilled') return;
      const { poet, book } = targets[idx];
      for (const poem of res.value.poems) {
        if (seenSet.has(poem.id)) continue;
        if (excludedFormsSet.has(poem.form)) continue;
        if (poem.themes.some((t) => excludedThemesSet.has(t))) continue;

        const picked = pickDisplayCouplets(poem, allowProse);
        if (!picked) continue;

        const scored = scorePoemForTaste(poet, poem, profile, bahrScores, scoringCtx);
        scoredTaste.push({
          ...scored,
          book,
          couplets: picked.couplets,
          coupletIndex: picked.coupletIndex,
        });
      }
    });
  };

  collectCandidates(tastePayloads, tasteChunkTargets);

  // Wave 2 fallback if explicit pinned forms/themes yielded too few strong matches
  const strongPinnedMatchCount = scoredTaste.filter((c) => {
    const okForm = !hasPinnedForms || c.matchedForm;
    const okTheme = !hasPinnedThemes || c.matchedThemes.some((t) => profile.pinnedThemes.includes(t));
    return okForm && okTheme;
  }).length;

  let wave2Payloads: PromiseSettledResult<Awaited<ReturnType<typeof loadBookChunk>>>[] = [];
  const wave2Targets: ChunkTarget[] = [];

  if (strongPinnedMatchCount < tasteTargetCount && (hasPinnedForms || hasPinnedThemes)) {
    const formMatchedPool = hasPinnedForms
      ? shuffleArray(eligiblePoets)
          .filter((p) => preferredForms.some((f) => poetMatchesFormHint(p, f) >= 2))
          .slice(0, 14)
      : [];
    const fallbackPool = shuffleArray(eligiblePoets)
      .filter((p) => {
        if (hasPinnedForms) {
          return preferredForms.some((f) => poetMatchesFormHint(p, f) > 0);
        }
        return !usedTasteSlugs.has(p.slug);
      })
      .slice(0, 12);
    const extraPool = formMatchedPool.length > 0 ? formMatchedPool : fallbackPool;

    for (const poet of extraPool) {
      const nonEmpty = poet.books.filter((b) => b.chunks.length > 0 && b.poem_count > 0);
      const booksPool = nonEmpty.length > 0 ? nonEmpty : poet.books;
      const matchingBooks = hasPinnedForms
        ? booksPool.filter((b) =>
            preferredForms.some((f) => bookMatchesFormHint(poet, b, f)),
          )
        : [];
      const candidateBooks = matchingBooks.length > 0 ? matchingBooks : [
        chooseBookForPoet(poet, preferredForms, excludedFormsSet, hasPinnedForms),
      ];
      const remainingChunks = candidateBooks.flatMap((b) =>
        b.chunks
          .filter((c) => !loadedChunkFiles.has(c.file))
          .map((c) => ({ book: b, chunk: c })),
      );
      if (!remainingChunks.length) continue;
      const pickedChunk = pickRandom(remainingChunks);
      loadedChunkFiles.add(pickedChunk.chunk.file);
      wave2Targets.push({
        poet,
        book: pickedChunk.book,
        chunkFile: pickedChunk.chunk.file,
      });
    }

    if (wave2Targets.length > 0) {
      wave2Payloads = await Promise.allSettled(
        wave2Targets.map((t) => loadBookChunk(t.chunkFile)),
      );
      collectCandidates(wave2Payloads, wave2Targets);
    }
  }

  // Last-resort relaxation if seenSet exhausted candidates in a very narrow filter
  if (scoredTaste.length < tasteTargetCount) {
    const existingIds = new Set(scoredTaste.map((c) => c.poem.id));
    const relaxFrom = (
      payloads: PromiseSettledResult<Awaited<ReturnType<typeof loadBookChunk>>>[],
      targets: ChunkTarget[],
    ) => {
      payloads.forEach((res, idx) => {
        if (res.status !== 'fulfilled') return;
        const { poet, book } = targets[idx];
        for (const poem of res.value.poems) {
          if (existingIds.has(poem.id)) continue;
          if (excludedFormsSet.has(poem.form)) continue;
          if (poem.themes.some((t) => excludedThemesSet.has(t))) continue;
          const picked = pickDisplayCouplets(poem, allowProse);
          if (!picked) continue;
          existingIds.add(poem.id);
          const scored = scorePoemForTaste(poet, poem, profile, bahrScores, scoringCtx);
          scoredTaste.push({
            ...scored,
            book,
            couplets: picked.couplets,
            coupletIndex: picked.coupletIndex,
          });
        }
      });
    };
    relaxFrom(tastePayloads, tasteChunkTargets);
    if (wave2Payloads.length > 0) {
      relaxFrom(wave2Payloads, wave2Targets);
    }
  }

  scoredTaste.sort((a, b) => b.score - a.score);

  const initialWindow = options.recentPoetSlugs
    ? options.recentPoetSlugs.slice(-POET_SLIDING_WINDOW)
    : [];

  const { cards: chosenTasteCards, chosenPoemIds } = selectDiverseTasteCards(
    scoredTaste,
    tasteTargetCount,
    hasProfile,
    initialWindow,
  );

  // 5. Select serendipity cards (unseen / lesser-known poets)
  const chosenSerendipityCards: ForYouCardItem[] = [];
  const serendipityPoetsUsed = new Set<string>();

  serendipityPayloads.forEach((res, idx) => {
    if (chosenSerendipityCards.length >= serendipityTargetCount) return;
    if (res.status !== 'fulfilled') return;
    const { poet, book } = serendipityChunkTargets[idx];
    if (serendipityPoetsUsed.has(poet.slug)) return;

    const candidates = shuffleArray(res.value.poems).filter(
      (poem) =>
        !seenSet.has(poem.id) &&
        !chosenPoemIds.has(poem.id) &&
        !excludedFormsSet.has(poem.form) &&
        !poem.themes.some((t) => excludedThemesSet.has(t)),
    );

    for (const poem of candidates) {
      const picked = pickDisplayCouplets(poem, allowProse);
      if (!picked) continue;
      chosenPoemIds.add(poem.id);
      serendipityPoetsUsed.add(poet.slug);
      const detail = [poet.era || poem.form, poem.themes[0]].filter(Boolean).join(' · ');
      chosenSerendipityCards.push({
        cardId: makeCardId(poem.id, picked.coupletIndex),
        poetSlug: poet.slug,
        poetName: poet.name,
        poetEra: poet.era,
        bookSlug: book.slug,
        bookTitle: book.title,
        poemId: poem.id,
        poemTitle: poem.title,
        form: poem.form,
        meterName: poem.meter_hint?.meter_name ?? null,
        themes: poem.themes,
        couplets: picked.couplets,
        coupletIndex: picked.coupletIndex,
        reasonKind: 'serendipity',
        reasonTag: 'کشف تازه',
        reasonDetail: detail || undefined,
      });
      break;
    }
  });

  // 6. Interleave ~80% taste-aligned + ~20% serendipity while preserving sliding-window poet diversity
  const merged: ForYouCardItem[] = [];
  const tasteQueue = [...chosenTasteCards];
  const serendipityQueue = [...chosenSerendipityCards];
  const mergedWindow = [...initialWindow];

  const takeFromQueueWithWindow = (queue: ForYouCardItem[]): ForYouCardItem | undefined => {
    const validIdx = queue.findIndex((item) =>
      canPlaceInWindow(mergedWindow, item.poetSlug, POET_SLIDING_WINDOW),
    );
    if (validIdx >= 0) {
      return queue.splice(validIdx, 1)[0];
    }
    return queue.shift();
  };

  let idx = 0;
  while (tasteQueue.length > 0 || serendipityQueue.length > 0) {
    const shouldInsertSerendipity =
      serendipityQueue.length > 0 && (idx === 3 || idx === 8 || tasteQueue.length === 0);
    const nextItem = shouldInsertSerendipity
      ? takeFromQueueWithWindow(serendipityQueue)
      : takeFromQueueWithWindow(tasteQueue);

    if (nextItem) {
      merged.push(nextItem);
      mergedWindow.push(nextItem.poetSlug);
    }
    idx += 1;
  }

  return merged;
}
