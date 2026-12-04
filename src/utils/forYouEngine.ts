import { loadBookChunk } from '../services/corpusService';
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

const FORM_TO_BOOK_SLUG_HINTS: Record<string, string[]> = {
  غزل: ['ghazaliat', 'divan'],
  رباعی: ['robaiyat'],
  دوبیتی: ['dobeyti'],
  قصیده: ['ghasayed'],
  قطعه: ['ghetaat'],
  مثنوی: ['masnaviat'],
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

function isCleanVerseCouplet(c: Couplet): boolean {
  const m1 = c[0]?.trim() ?? '';
  const m2 = c[1]?.trim() ?? '';
  if (!m1) return false;
  if (isProseLikeHemistich(m1)) return false;
  if (m2 && isProseLikeHemistich(m2)) return false;
  return true;
}

/**
 * Select 1 crisp couplet (or 2 for short forms like رباعی/دوبیتی) suitable for a
 * single-viewport centered card without vertical overflow or prose wrapping.
 */
function pickDisplayCouplets(poem: PoemRecord): { couplets: Couplet[]; coupletIndex: number } | null {
  if (!poem.couplets.length || poem.form === 'نثر') return null;

  const isShortClassical =
    (poem.form === 'رباعی' || poem.form === 'دوبیتی' || poem.couplets.length <= 2) &&
    poem.couplets.length <= 2;

  if (isShortClassical && poem.couplets.every((c) => isCleanVerseCouplet(c) && Boolean(c[1]?.trim()))) {
    return {
      couplets: poem.couplets,
      coupletIndex: 0,
    };
  }

  const twoPartCleanIndices: number[] = [];
  const anyCleanIndices: number[] = [];

  for (let i = 0; i < poem.couplets.length; i += 1) {
    const c = poem.couplets[i];
    if (!isCleanVerseCouplet(c)) continue;
    anyCleanIndices.push(i);
    if (c[0].trim() && c[1].trim()) {
      twoPartCleanIndices.push(i);
    }
  }

  const pool = twoPartCleanIndices.length > 0 ? twoPartCleanIndices : anyCleanIndices;
  if (!pool.length) return null;

  // Prefer matla (index 0) roughly 35% of the time, or another evocative couplet
  const chosenIdx =
    pool.includes(0) && Math.random() < 0.35 ? 0 : pickRandom(pool);

  return {
    couplets: [poem.couplets[chosenIdx]],
    coupletIndex: chosenIdx,
  };
}

function chooseBookForPoet(poet: PoetMeta, preferredForms: string[]): BookMeta {
  if (poet.books.length === 1) return poet.books[0];

  for (const form of preferredForms) {
    const slugHints = FORM_TO_BOOK_SLUG_HINTS[form] ?? [];
    const match = poet.books.find(
      (b) => slugHints.includes(b.slug) || b.title.includes(form),
    );
    if (match && match.chunks.length > 0 && Math.random() < 0.72) {
      return match;
    }
  }

  const nonEmpty = poet.books.filter((b) => b.chunks.length > 0 && b.poem_count > 0);
  return nonEmpty.length > 0 ? pickRandom(nonEmpty) : poet.books[0];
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

function scorePoemForTaste(
  poet: PoetMeta,
  poem: PoemRecord,
  profile: ReadingTasteProfile,
  bahrScores: Map<string, number>,
  dislikedThemesSet: Set<string>,
): Omit<ScoredCandidate, 'book' | 'couplets' | 'coupletIndex'> {
  let score = Math.random() * 2.5; // gentle organic jitter
  const poetScore = profile.poets[poet.slug] ?? 0;
  const matchedPoet = poetScore > 0;
  if (poetScore !== 0) {
    score += poetScore * 2.2;
  }

  const matchedThemes: string[] = [];
  for (const theme of poem.themes) {
    if (dislikedThemesSet.has(theme)) {
      score -= 18;
      continue;
    }
    const tScore = profile.themes[theme] ?? 0;
    if (tScore > 0) {
      score += tScore * 2.6;
      matchedThemes.push(theme);
    }
  }

  const formScore = profile.forms[poem.form] ?? 0;
  const matchedForm = formScore > 0;
  if (formScore !== 0) {
    score += formScore * 1.4;
  }

  let matchedMeter = false;
  const meterName = poem.meter_hint?.meter_name ?? '';
  if (meterName) {
    const exactMeterScore = profile.meters[meterName] ?? 0;
    if (exactMeterScore > 0) {
      score += exactMeterScore * 1.8;
      matchedMeter = true;
    } else {
      const bahrScore = bahrScores.get(getBahrFamily(meterName)) ?? 0;
      if (bahrScore > 0) {
        score += bahrScore * 0.7;
        matchedMeter = true;
      }
    }
  }

  // Slight preference for classic concise lyric forms in discovery cards
  if (poem.form === 'غزل' || poem.form === 'رباعی' || poem.form === 'دوبیتی') {
    score += 0.6;
  }

  return {
    poet,
    poem,
    score,
    matchedPoet,
    matchedThemes,
    matchedForm,
    matchedMeter,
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
  if (cand.matchedPoet) {
    detailParts.push(`علاقه به ${cand.poet.name}`);
  }
  if (cand.matchedThemes.length > 0) {
    detailParts.push(cand.matchedThemes[0]);
  } else if (cand.poem.themes[0]) {
    detailParts.push(cand.poem.themes[0]);
  }
  if (cand.matchedForm) {
    detailParts.push(cand.poem.form);
  } else if (cand.matchedMeter && cand.poem.meter_hint?.meter_name) {
    detailParts.push(`وزن ${getBahrFamily(cand.poem.meter_hint.meter_name)}`);
  }

  return {
    reasonKind: 'taste',
    reasonTag: 'هم‌راستا با ذائقهٔ شما',
    reasonDetail: detailParts.slice(0, 2).join(' · ') || cand.poem.form,
  };
}

function makeCardId(poemId: string, coupletIndex: number): string {
  const nonce = Math.random().toString(36).slice(2, 7);
  return `${poemId}:${coupletIndex}:${nonce}`;
}

/**
 * Generate a 100% offline batch of personalized cards using 80% taste-aligned
 * scoring and 20% serendipity discovery across unseen poets.
 */
export async function generateForYouBatch(
  manifest: CorpusManifest,
  options: {
    batchSize?: number;
    extraSeenPoemIds?: ReadonlySet<string>;
  } = {},
): Promise<ForYouCardItem[]> {
  const batchSize = options.batchSize ?? 10;
  const profile = getReadingTasteProfile();

  const dislikedPoetsSet = new Set(profile.dislikedPoets);
  const dislikedThemesSet = new Set(profile.dislikedThemes);
  const seenSet = new Set<string>(profile.seenPoemIds);
  if (options.extraSeenPoemIds) {
    for (const id of options.extraSeenPoemIds) seenSet.add(id);
  }

  const eligiblePoets = manifest.poets.filter(
    (p) => p.slug !== 'sadgh-hdait' && p.books.length > 0 && !dislikedPoetsSet.has(p.slug),
  );
  if (!eligiblePoets.length) return [];

  const poetBySlug = new Map<string, PoetMeta>();
  for (const p of eligiblePoets) poetBySlug.set(p.slug, p);

  const topPoetEntries = getTopWeightedKeys(profile.poets, 6, profile.dislikedPoets);
  const topThemeEntries = getTopWeightedKeys(profile.themes, 5, profile.dislikedThemes);
  const topFormEntries = getTopWeightedKeys(profile.forms, 3);
  const topMeterEntries = getTopWeightedKeys(profile.meters, 3);

  const hasProfile =
    topPoetEntries.length > 0 ||
    topThemeEntries.length > 0 ||
    topFormEntries.length > 0 ||
    topMeterEntries.length > 0;

  const preferredForms = topFormEntries.map((e) => e.key);
  const bahrScores = buildBahrScores(profile);

  const serendipityTargetCount = Math.max(1, Math.round(batchSize * 0.2));
  const tasteTargetCount = Math.max(1, batchSize - serendipityTargetCount);

  // 1. Select chunk targets for the 80% taste-aligned bucket
  const tastePoets: PoetMeta[] = [];
  const usedTasteSlugs = new Set<string>();

  if (topPoetEntries.length > 0) {
    const pickedTop = shuffleArray(topPoetEntries).slice(0, 4);
    for (const entry of pickedTop) {
      const poet = poetBySlug.get(entry.key);
      if (poet && !usedTasteSlugs.has(poet.slug)) {
        tastePoets.push(poet);
        usedTasteSlugs.add(poet.slug);
      }
    }
  }

  // Add 2-3 complementary poets matching preferred forms or classical repertoire
  const anchorPool = shuffleArray(
    CURATED_ANCHOR_SLUGS.map((slug) => poetBySlug.get(slug)).filter((p): p is PoetMeta =>
      Boolean(p),
    ),
  );
  for (const p of anchorPool) {
    if (tastePoets.length >= 6) break;
    if (!usedTasteSlugs.has(p.slug)) {
      tastePoets.push(p);
      usedTasteSlugs.add(p.slug);
    }
  }
  if (tastePoets.length < 5) {
    for (const p of shuffleArray(eligiblePoets)) {
      if (tastePoets.length >= 5) break;
      if (!usedTasteSlugs.has(p.slug)) {
        tastePoets.push(p);
        usedTasteSlugs.add(p.slug);
      }
    }
  }

  const tasteChunkTargets: ChunkTarget[] = tastePoets.map((poet) => {
    const book = chooseBookForPoet(poet, preferredForms);
    const chunk = pickRandom(book.chunks);
    return { poet, book, chunkFile: chunk.file };
  });

  // 2. Select chunk targets for the 20% serendipity bucket (unseen poets across the corpus)
  const unseenPoets = eligiblePoets.filter(
    (p) => (profile.poets[p.slug] ?? 0) <= 0 && !usedTasteSlugs.has(p.slug),
  );
  const serendipityPool =
    unseenPoets.length >= serendipityTargetCount
      ? unseenPoets
      : eligiblePoets.filter((p) => !usedTasteSlugs.has(p.slug));

  const serendipityPoets = shuffleArray(
    serendipityPool.length > 0 ? serendipityPool : eligiblePoets,
  ).slice(0, serendipityTargetCount + 2);

  const serendipityChunkTargets: ChunkTarget[] = serendipityPoets.map((poet) => {
    const nonEmptyBooks = poet.books.filter((b) => b.chunks.length > 0);
    const book = pickRandom(nonEmptyBooks.length > 0 ? nonEmptyBooks : poet.books);
    const chunk = pickRandom(book.chunks);
    return { poet, book, chunkFile: chunk.file };
  });

  // 3. Lazy-load selected chunks in parallel (100% local static JSON)
  const [tastePayloads, serendipityPayloads] = await Promise.all([
    Promise.allSettled(tasteChunkTargets.map((t) => loadBookChunk(t.chunkFile))),
    Promise.allSettled(serendipityChunkTargets.map((t) => loadBookChunk(t.chunkFile))),
  ]);

  // 4. Score & select taste-aligned cards
  const scoredTaste: ScoredCandidate[] = [];
  tastePayloads.forEach((res, idx) => {
    if (res.status !== 'fulfilled') return;
    const { poet, book } = tasteChunkTargets[idx];
    for (const poem of res.value.poems) {
      if (seenSet.has(poem.id)) continue;
      const picked = pickDisplayCouplets(poem);
      if (!picked) continue;
      const scored = scorePoemForTaste(poet, poem, profile, bahrScores, dislikedThemesSet);
      scoredTaste.push({
        ...scored,
        book,
        couplets: picked.couplets,
        coupletIndex: picked.coupletIndex,
      });
    }
  });

  scoredTaste.sort((a, b) => b.score - a.score);

  const chosenTasteCards: ForYouCardItem[] = [];
  const chosenPoemIds = new Set<string>();
  const poetCountInBatch = new Map<string, number>();

  for (const cand of scoredTaste) {
    if (chosenTasteCards.length >= tasteTargetCount) break;
    if (chosenPoemIds.has(cand.poem.id)) continue;
    const countForPoet = poetCountInBatch.get(cand.poet.slug) ?? 0;
    if (countForPoet >= 2 && scoredTaste.length > tasteTargetCount * 2) continue;

    chosenPoemIds.add(cand.poem.id);
    poetCountInBatch.set(cand.poet.slug, countForPoet + 1);
    const reason = formatTasteReason(cand, hasProfile);

    chosenTasteCards.push({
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
    });
  }

  // Second pass without per-poet cap if pool was narrow
  if (chosenTasteCards.length < tasteTargetCount) {
    for (const cand of scoredTaste) {
      if (chosenTasteCards.length >= tasteTargetCount) break;
      if (chosenPoemIds.has(cand.poem.id)) continue;
      chosenPoemIds.add(cand.poem.id);
      const reason = formatTasteReason(cand, hasProfile);
      chosenTasteCards.push({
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
      });
    }
  }

  // 5. Select serendipity cards (unseen poets)
  const chosenSerendipityCards: ForYouCardItem[] = [];
  serendipityPayloads.forEach((res, idx) => {
    if (chosenSerendipityCards.length >= serendipityTargetCount) return;
    if (res.status !== 'fulfilled') return;
    const { poet, book } = serendipityChunkTargets[idx];

    const candidates = shuffleArray(res.value.poems).filter(
      (poem) =>
        !seenSet.has(poem.id) &&
        !chosenPoemIds.has(poem.id) &&
        !poem.themes.some((t) => dislikedThemesSet.has(t)),
    );

    for (const poem of candidates) {
      const picked = pickDisplayCouplets(poem);
      if (!picked) continue;
      chosenPoemIds.add(poem.id);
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

  // 6. Interleave 80% taste-aligned + 20% serendipity smoothly
  const merged: ForYouCardItem[] = [];
  const tasteQueue = [...chosenTasteCards];
  const serendipityQueue = [...chosenSerendipityCards];

  let idx = 0;
  while (tasteQueue.length > 0 || serendipityQueue.length > 0) {
    const shouldInsertSerendipity =
      serendipityQueue.length > 0 && (idx === 3 || idx === 8 || tasteQueue.length === 0);
    if (shouldInsertSerendipity) {
      const item = serendipityQueue.shift();
      if (item) merged.push(item);
    } else {
      const item = tasteQueue.shift();
      if (item) merged.push(item);
    }
    idx += 1;
  }

  return merged;
}
