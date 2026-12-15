import { buildDataUrl } from './baseUrl';
import { buildPoemDeepLink } from '../hooks/useHashRouter';
import {
  findBookForPoemId,
  loadBookChunk,
  loadManifest,
  loadThemesCatalog,
} from '../services/corpusService';
import { listKashkool } from '../services/kashkoolDb';
import {
  getReadingTasteProfile,
  getTasteSummaryForAssistant,
  getTopWeightedKeys,
} from '../services/readingTasteService';
import type {
  BookMeta,
  CorpusManifest,
  GlobalSearchShardPayload,
  KashkoolEntry,
  PoemRecord,
  PoetMeta,
  PoetSearchShardPayload,
  ThemeEntry,
} from '../types/corpus';
import { normalizePersian } from './persian';
import { includesNormalizedLoose } from './searchMatch';

export interface RetrievedCoupletSnippet {
  index: number;
  m1: string;
  m2: string;
}

export interface RetrievedPoemEvidence {
  poetSlug: string;
  poetName: string;
  bookSlug: string;
  bookTitle: string;
  poemId: string;
  poemTitle: string;
  form: string;
  meterName?: string;
  radif?: string;
  qafieh?: string;
  themes?: string[];
  couplets: RetrievedCoupletSnippet[];
  deepLink: string;
  matchReason: string;
}

export interface UserKashkoolHighlight {
  poetName: string;
  bookSlug: string;
  poemTitle: string;
  coupletIndex: number;
  m1: string;
  m2: string;
  note?: string;
  tags?: string[];
  deepLink: string;
}

export interface UserLibraryContext {
  kashkoolCount: number;
  kashkoolHighlights: UserKashkoolHighlight[];
  readingTaste: {
    summary: string;
    likedThemes: string[];
    dislikedThemes: string[];
    likedForms: string[];
    excludedForms: string[];
    favoritePoets: string[];
    dislikedPoets: string[];
    recentPoemsCount: number;
  };
}

export interface AssistantGroundedBundle {
  retrievedCorpusContext: RetrievedPoemEvidence[];
  userLibraryContext?: UserLibraryContext;
}

interface CandidateHit {
  poetSlug: string;
  poemId: string;
  bookSlug?: string;
  chunkFile?: string;
  titleHint: string;
  score: number;
  matchReason: string;
}

const STOPWORDS = new Set<string>([
  'و', 'در', 'به', 'از', 'که', 'این', 'آن', 'است', 'را', 'با', 'برای', 'یک', 'دو', 'سه', 'هم',
  'تا', 'بر', 'یا', 'چون', 'چو', 'اگر', 'گر', 'اما', 'ولی', 'من', 'تو', 'او', 'ما',
  'شما', 'ایشان', 'خود', 'چه', 'کی', 'کجا', 'چرا', 'چطور', 'چگونه', 'چند', 'همه',
  'هیچ', 'هر', 'نیز', 'درباره', 'معنی', 'واژه', 'کلمه', 'شعر', 'بیت', 'ابیات',
  'شاعر', 'شاعران', 'سایر', 'دیگر', 'دیگه', 'دگر', 'قصیده', 'غزل', 'رباعی', 'مثنوی', 'قطعه',
  'بگو', 'بگویید', 'بده', 'بدهید', 'بنویس', 'بنویسید', 'توضیح', 'تحلیل', 'بررسی', 'مقایسه',
  'پیشنهاد', 'معرفی', 'کدام', 'هست', 'دارد', 'دارم', 'میخواهم', 'می‌خواهم',
  'لطفا', 'لطفاً', 'کن', 'کنید', 'باش', 'باشد', 'شود', 'چیست', 'کیست', 'کجاست',
  'دارند', 'بود', 'شد', 'نیست', 'ها', 'های', 'هایی', 'ترین', 'تر', 'روی', 'زیر', 'پیش',
  'پس', 'میان', 'سراسر', 'سرودن', 'وزن', 'عروض', 'قافیه', 'ردیف', 'آرایه', 'ریشه',
  'ویرایش', 'متن', 'فارسی', 'کلاسیک', 'ادب', 'ادبیات', 'مضمون', 'هم‌مضمون', 'قرابت', 'معنایی',
  'ای', 'نه', 'رو', 'یه', 'سلام', 'ممنون', 'تشکر', 'سپاس', 'آیا', 'مثل', 'مانند',
  'یعنی', 'فقط', 'خیلی', 'بسیار', 'سوال', 'پرسش', 'جواب', 'پاسخ', 'مفهوم', 'موضوع',
]);

const POET_ALIASES: Record<string, string[]> = {
  hafez: ['حافظ', 'حافظ شیرازی', 'لسان الغیب', 'خواجه شیراز'],
  saadi: ['سعدی', 'سعدی شیرازی', 'شیخ اجل', 'بوستان', 'گلستان'],
  moulavi: ['مولانا', 'مولوی', 'رومی', 'جلال الدین', 'شمس تبریزی', 'مثنوی معنوی', 'دیوان شمس'],
  ferdousi: ['فردوسی', 'حکیم فردوسی', 'شاهنامه'],
  khayyam: ['خیام', 'خیام نیشابوری'],
  attar: ['عطار', 'عطار نیشابوری', 'منطق الطیر', 'تذکره الاولیا'],
  nezami: ['نظامی', 'نظامی گنجوی', 'خسرو و شیرین', 'لیلی و مجنون', 'هفت پیکر', 'مخزن الاسرار'],
  saeb: ['صائب', 'صایب', 'صائب تبریزی'],
  bidel: ['بیدل', 'بیدل دهلوی'],
  babataher: ['باباطاهر', 'بابا طاهر'],
  parvin: ['پروین', 'پروین اعتصامی', 'اعتصامی'],
  shahriar: ['شهریار'],
  'ahmd-shamlv': ['شاملو', 'احمد شاملو'],
  'shrab-sphri': ['سهراب', 'سپهری', 'سهراب سپهری'],
  'frvgh-frkhzad': ['فروغ', 'فرخزاد', 'فروغ فرخزاد'],
  'mhdi-akhvan-sals': ['اخوان', 'اخوان ثالث', 'مهدی اخوان'],
  'nima-ivshij': ['نیما', 'یوشیج', 'نیما یوشیج'],
  saih: ['سایه', 'هوشنگ ابتهاج', 'ابتهاج'],
  rahi: ['رهی', 'معیری', 'رهی معیری'],
  iqbal: ['اقبال', 'اقبال لاهوری', 'علامه اقبال'],
  'fridvn-mshiri': ['مشیری', 'فریدون مشیری'],
  'mhmdrza-shfiei-kdkni': ['شفیعی', 'شفیعی کدکنی'],
  'mhmdeli-bhmni': ['بهمنی', 'محمدعلی بهمنی'],
  khaghani: ['خاقانی'],
  sanaee: ['سنایی'],
  anvari: ['انوری'],
  roodaki: ['رودکی'],
  jami: ['جامی'],
  eraghi: ['عراقی'],
  vahshi: ['وحشی', 'وحشی بافقی'],
  forooghi: ['فروغی', 'فروغی بسطامی'],
  bahar: ['ملک الشعرا بهار', 'بهار'],
  naserkhosro: ['ناصرخسرو', 'ناصر خسرو'],
  bahaee: ['شیخ بهایی', 'بهایی'],
  shabestari: ['شبستری', 'محمود شبستری', 'گلشن راز'],
  abusaeed: ['ابوسعید', 'ابوسعید ابوالخیر'],
  obeyd: ['عبید', 'عبید زاکانی'],
  khosro: ['امیرخسرو', 'امیر خسرو', 'خسرو دهلوی'],
  khajoo: ['خواجو', 'خواجوی کرمانی'],
  hatef: ['هاتف', 'هاتف اصفهانی'],
  manoochehri: ['منوچهری', 'منوچهری دامغانی'],
  farrokhi: ['فرخی', 'فرخی سیستانی'],
  onsori: ['عنصری'],
  mohtasham: ['محتشم', 'محتشم کاشانی'],
  'fazl-nzri': ['فاضل نظری'],
  'simin-bhbhani': ['سیمین بهبهانی', 'بهبهانی'],
};

const CORE_CLASSICAL_POET_SLUGS = [
  'hafez',
  'saadi',
  'moulavi',
  'khayyam',
  'attar',
  'saeb',
  'parvin',
  'ferdousi',
  'shrab-sphri',
  'frvgh-frkhzad',
];

const MAX_POET_SHARD_CACHE = 48;
const MAX_GLOBAL_SHARD_CACHE = 24;
const poetShardCache = new Map<string, PoetSearchShardPayload>();
const globalShardCache = new Map<string, GlobalSearchShardPayload>();

async function fetchJsonCached<T>(
  relativePath: string,
  cache: Map<string, T>,
  maxSize: number,
): Promise<T | null> {
  const cleanPath = relativePath.replace(/^\/+/, '');
  const existing = cache.get(cleanPath);
  if (existing) return existing;

  try {
    const res = await fetch(buildDataUrl(cleanPath));
    if (!res.ok) return null;
    const data = (await res.json()) as T;
    if (cache.size >= maxSize) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) cache.delete(oldestKey);
    }
    cache.set(cleanPath, data);
    return data;
  } catch {
    return null;
  }
}

function extractQuotedPhrases(rawPrompt: string): string[] {
  const phrases: string[] = [];
  const regex = /[«"]([^«"\n]{4,100})[»"]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(rawPrompt)) !== null) {
    const norm = normalizePersian(match[1]);
    if (norm.length >= 4) {
      phrases.push(norm);
    }
  }
  return phrases;
}

function extractKeywords(rawPrompt: string): string[] {
  const norm = normalizePersian(rawPrompt);
  if (!norm) return [];
  const rawTokens = norm.split(' ').filter(Boolean);
  const out: string[] = [];
  const seen = new Set<string>();

  for (const tok of rawTokens) {
    const clean = tok.replace(/\u200c+/g, '');
    if (clean.length < 2 || STOPWORDS.has(tok) || STOPWORDS.has(clean)) continue;
    if (!seen.has(tok)) {
      seen.add(tok);
      out.push(tok);
    }
    // Add basic stem for plurals/suffixes so e.g. "ستاره‌ها" matches "ستاره"
    if (tok.includes('\u200cها')) {
      const stem = tok.split('\u200cها')[0];
      if (stem.length >= 2 && !seen.has(stem) && !STOPWORDS.has(stem)) {
        seen.add(stem);
        out.push(stem);
      }
    }
  }

  return out.slice(0, 12);
}

function detectMentionedPoets(
  queryNorm: string,
  manifest: CorpusManifest,
): PoetMeta[] {
  const querySpaced = ` ${queryNorm.replace(/\u200c/g, ' ')} `;
  const scored: Array<{ poet: PoetMeta; score: number }> = [];
  const seenSlugs = new Set<string>();

  for (const poet of manifest.poets) {
    let score = 0;
    const poetNameNorm = normalizePersian(poet.name).replace(/\u200c/g, ' ');
    if (poetNameNorm && querySpaced.includes(` ${poetNameNorm} `)) {
      score += 10;
    } else {
      const parts = poetNameNorm.split(' ').filter((w) => w.length >= 4);
      for (const part of parts) {
        if (querySpaced.includes(` ${part} `)) {
          score += 5;
        }
      }
    }

    const aliases = POET_ALIASES[poet.slug];
    if (aliases) {
      for (const alias of aliases) {
        const aliasNorm = normalizePersian(alias).replace(/\u200c/g, ' ');
        if (aliasNorm && querySpaced.includes(` ${aliasNorm} `)) {
          score += 9;
        }
      }
    }

    if (score > 0 && !seenSlugs.has(poet.slug)) {
      seenSlugs.add(poet.slug);
      scored.push({ poet, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 3).map((s) => s.poet);
}

function scoreMatchedThemes(
  queryNorm: string,
  keywords: string[],
  themes: ThemeEntry[],
): Array<{ theme: ThemeEntry; score: number }> {
  const out: Array<{ theme: ThemeEntry; score: number }> = [];
  for (const theme of themes) {
    let score = 0;
    const nameNorm = normalizePersian(theme.name);
    if (includesNormalizedLoose(queryNorm, nameNorm)) {
      score += 8;
    }
    for (const kw of theme.keywords) {
      const kwNorm = normalizePersian(kw);
      if (kwNorm.length >= 2 && includesNormalizedLoose(queryNorm, kwNorm)) {
        score += 3;
      } else if (keywords.some((qkw) => qkw === kwNorm)) {
        score += 3;
      }
    }
    if (score > 0) {
      out.push({ theme, score });
    }
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, 3);
}

function scoreTextAgainstQuery(
  textNorm: string,
  titleNorm: string,
  phrases: string[],
  keywords: string[],
): number {
  let score = 0;
  for (const phrase of phrases) {
    if (includesNormalizedLoose(textNorm, phrase)) score += 14;
    if (includesNormalizedLoose(titleNorm, phrase)) score += 10;
  }
  let kwHits = 0;
  for (const kw of keywords) {
    if (includesNormalizedLoose(titleNorm, kw)) {
      score += 4;
      kwHits += 1;
    } else if (includesNormalizedLoose(textNorm, kw)) {
      score += 2.5;
      kwHits += 1;
    }
  }
  if (kwHits >= 2) {
    score += kwHits * 1.5;
  }
  return score;
}

async function resolveAndHydrateCandidate(
  candidate: CandidateHit,
  manifest: CorpusManifest,
  phrases: string[],
  keywords: string[],
): Promise<RetrievedPoemEvidence | null> {
  const poet = manifest.poets.find((p) => p.slug === candidate.poetSlug);
  if (!poet) return null;

  let book: BookMeta | undefined;
  let poem: PoemRecord | undefined;

  if (candidate.bookSlug && candidate.chunkFile) {
    book = poet.books.find((b) => b.slug === candidate.bookSlug);
    const payload = await loadBookChunk(`poets/${poet.slug}/${candidate.chunkFile}`).catch(
      () => null,
    );
    poem = payload?.poems.find((p) => p.id === candidate.poemId);
  }

  if (!poem) {
    const resolved = await findBookForPoemId(poet, candidate.poemId).catch(() => null);
    if (resolved) {
      book = resolved.book;
      poem = resolved.poem;
    }
  }

  if (!poem || !book || !poem.couplets.length) return null;

  // Pick up to 3 verified couplets (best matching couplet + opening couplet if distinct)
  let bestCoupletIdx = 0;
  let bestCoupletScore = -1;

  for (let i = 0; i < poem.couplets.length; i += 1) {
    const [m1, m2] = poem.couplets[i];
    const lineNorm = normalizePersian(`${m1} ${m2}`);
    const s = scoreTextAgainstQuery(lineNorm, '', phrases, keywords);
    if (s > bestCoupletScore) {
      bestCoupletScore = s;
      bestCoupletIdx = i;
    }
  }

  const chosenIndices: number[] = [];
  if (bestCoupletIdx > 0) {
    chosenIndices.push(bestCoupletIdx);
  }
  if (!chosenIndices.includes(0)) {
    chosenIndices.unshift(0);
  }
  if (chosenIndices.length < 3 && bestCoupletIdx + 1 < poem.couplets.length) {
    if (!chosenIndices.includes(bestCoupletIdx + 1)) {
      chosenIndices.push(bestCoupletIdx + 1);
    }
  }
  if (chosenIndices.length < 3 && poem.couplets.length > 1 && !chosenIndices.includes(1)) {
    chosenIndices.push(1);
  }

  const couplets: RetrievedCoupletSnippet[] = chosenIndices
    .slice(0, 3)
    .map((idx) => ({
      index: idx,
      m1: poem!.couplets[idx][0],
      m2: poem!.couplets[idx][1],
    }))
    .filter((c) => Boolean(c.m1));

  if (!couplets.length) return null;

  return {
    poetSlug: poet.slug,
    poetName: poet.name,
    bookSlug: book.slug,
    bookTitle: book.title,
    poemId: poem.id,
    poemTitle: poem.title,
    form: poem.form,
    meterName: poem.meter_hint?.meter_name,
    radif: poem.radif || undefined,
    qafieh: poem.qafieh || undefined,
    themes: poem.themes.length ? poem.themes.slice(0, 3) : undefined,
    couplets,
    deepLink: buildPoemDeepLink(poet.slug, poem.id, bestCoupletIdx > 0 ? bestCoupletIdx : undefined),
    matchReason: candidate.matchReason,
  };
}

export async function buildUserLibraryContext(
  manifest: CorpusManifest,
  phrases: string[],
  keywords: string[],
): Promise<UserLibraryContext | undefined> {
  try {
    const poetNameMap: Record<string, string> = {};
    for (const p of manifest.poets) {
      poetNameMap[p.slug] = p.name;
    }

    const taste = getReadingTasteProfile();
    const allExcludedThemes = [...taste.excludedThemes, ...taste.dislikedThemes];
    const likedThemes = [
      ...taste.pinnedThemes,
      ...getTopWeightedKeys(taste.themes, 4, [...allExcludedThemes, ...taste.pinnedThemes]).map(
        (x) => x.key,
      ),
    ].slice(0, 6);

    const likedForms = [
      ...taste.pinnedForms,
      ...getTopWeightedKeys(taste.forms, 4, [...taste.excludedForms, ...taste.pinnedForms]).map(
        (x) => x.key,
      ),
    ].slice(0, 5);

    const favoritePoets = getTopWeightedKeys(taste.poets, 4, taste.dislikedPoets).map(
      ({ key }) => poetNameMap[key] || taste.poetNames[key] || key,
    );

    const dislikedPoets = taste.dislikedPoets
      .map((slug) => poetNameMap[slug] || taste.poetNames[slug] || slug)
      .slice(0, 5);

    let kashkoolItems: KashkoolEntry[] = [];
    try {
      kashkoolItems = await listKashkool();
    } catch {
      kashkoolItems = [];
    }

    // Rank Kashkool entries: keyword relevance first, then recency
    const rankedKashkool = kashkoolItems
      .map((entry, idx) => {
        const textNorm = normalizePersian(
          `${entry.poetName} ${entry.poemTitle} ${entry.m1} ${entry.m2} ${entry.note} ${(entry.tags || []).join(' ')}`,
        );
        const rel = scoreTextAgainstQuery(textNorm, normalizePersian(entry.poemTitle), phrases, keywords);
        const recencyBoost = Math.max(0, 2 - idx * 0.25);
        return { entry, score: rel + recencyBoost };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 5)
      .map(({ entry }) => ({
        poetName: entry.poetName,
        bookSlug: entry.bookSlug,
        poemTitle: entry.poemTitle,
        coupletIndex: entry.coupletIndex,
        m1: entry.m1,
        m2: entry.m2,
        note: entry.note ? entry.note.slice(0, 120) : undefined,
        tags: entry.tags?.length ? entry.tags.slice(0, 3) : undefined,
        deepLink: buildPoemDeepLink(entry.poetSlug, entry.poemId, entry.coupletIndex),
      }));

    return {
      kashkoolCount: kashkoolItems.length,
      kashkoolHighlights: rankedKashkool,
      readingTaste: {
        summary: getTasteSummaryForAssistant(poetNameMap),
        likedThemes,
        dislikedThemes: Array.from(new Set(allExcludedThemes)).slice(0, 6),
        likedForms,
        excludedForms: taste.excludedForms.slice(0, 5),
        favoritePoets,
        dislikedPoets,
        recentPoemsCount: taste.seenPoemIds.length,
      },
    };
  } catch {
    return undefined;
  }
}

/**
 * Fast client-side retrieval before calling `assistant_chat`:
 * 1) Searches manifest + relevant search/ shards + themes.json for top 3-5 real poems/couplets.
 * 2) Collects user's personal Kashkool & Reading Taste when `shareTasteWithAi` is enabled.
 */
export async function retrieveAssistantGroundedContext(
  prompt: string,
  options?: {
    manifest?: CorpusManifest | null;
    activePoetSlug?: string;
    activePoemId?: string;
    activeCoupletText?: string;
    activePoemText?: string;
    historyUserHint?: string;
    shareTasteWithAi?: boolean;
  },
): Promise<AssistantGroundedBundle> {
  const startedAt = Date.now();
  const manifest = options?.manifest ?? (await loadManifest().catch(() => null));
  if (!manifest) {
    return { retrievedCorpusContext: [] };
  }

  const queryNorm = normalizePersian(prompt);
  const phrases = extractQuotedPhrases(prompt);
  let keywords = extractKeywords(prompt);
  const shareTaste = Boolean(options?.shareTasteWithAi);

  const asksOtherPoets =
    /شاعران\s+(?:دیگر|دیگه)|سایر\s+شاعران|شاعر\s+(?:دیگر|دیگه)|غیر\s+از\s+این\s+شاعر/.test(
      queryNorm.replace(/\u200c/g, ' '),
    );

  // If the user references the attached couplet/poem (e.g. "هم‌مضمون با این بیت") or asks a
  // short follow-up with few content keywords, augment keywords from the attached couplet/poem.
  const referencesAttachedContext =
    /این\s+(?:بیت|مصرع|شعر|غزل)|هم[\s\u200c]*مضمون|قرابت/.test(queryNorm);
  if ((referencesAttachedContext || keywords.length < 2) && (options?.activeCoupletText || options?.activePoemText)) {
    const contextSeed = options.activeCoupletText || (options.activePoemText ?? '').slice(0, 400);
    const contextKeywords = extractKeywords(contextSeed).slice(0, 5);
    const merged = new Set([...keywords, ...contextKeywords]);
    keywords = Array.from(merged).slice(0, 12);
  }

  const userLibraryPromise = shareTaste
    ? buildUserLibraryContext(manifest, phrases, keywords)
    : Promise.resolve(undefined);

  let mentionedPoets = detectMentionedPoets(queryNorm, manifest);
  if (mentionedPoets.length === 0 && !asksOtherPoets && options?.historyUserHint) {
    const historyNorm = normalizePersian(options.historyUserHint);
    if (historyNorm) {
      mentionedPoets = detectMentionedPoets(historyNorm, manifest);
    }
  }
  const mentionedSlugs = new Set(mentionedPoets.map((p) => p.slug));

  const candidateMap = new Map<string, CandidateHit>();
  const addCandidate = (hit: CandidateHit) => {
    if (options?.activePoemId && hit.poemId === options.activePoemId) return;
    if (asksOtherPoets && options?.activePoetSlug && hit.poetSlug === options.activePoetSlug) return;
    const prev = candidateMap.get(hit.poemId);
    if (!prev || hit.score > prev.score) {
      candidateMap.set(hit.poemId, hit);
    }
  };

  // 1) Fast thematic + sample scan via themes.json (61 KB cached)
  const themesCatalog = await loadThemesCatalog().catch(() => null);
  const themeQueryNorm =
    referencesAttachedContext && options?.activeCoupletText
      ? `${queryNorm} ${normalizePersian(options.activeCoupletText)}`
      : queryNorm;
  const matchedThemes = themesCatalog
    ? scoreMatchedThemes(themeQueryNorm, keywords, themesCatalog.themes)
    : [];

  if (themesCatalog) {
    const themePool =
      matchedThemes.length > 0
        ? matchedThemes.map((m) => m.theme)
        : themesCatalog.themes;

    for (const theme of themePool) {
      const themeBoost = matchedThemes.some((m) => m.theme.id === theme.id) ? 3 : 0;
      for (const sample of theme.samples) {
        let s = themeBoost;
        if (mentionedSlugs.has(sample.p)) s += 6;
        const sampleNorm = normalizePersian(`${sample.t} ${sample.b}`);
        s += scoreTextAgainstQuery(sampleNorm, normalizePersian(sample.t), phrases, keywords);
        if (s >= 4) {
          addCandidate({
            poetSlug: sample.p,
            poemId: sample.id,
            titleHint: sample.t,
            score: s,
            matchReason:
              themeBoost > 0
                ? `تطابق با مضمون «${theme.name}»`
                : 'تطابق موضوعی/واژگانی در نمایهٔ گنجینه',
          });
        }
      }
    }
  }

  // 2) Targeted search/ shards for explicitly mentioned poets, or user taste / classical anchor poets
  const shardTargets: Array<{ poet: PoetMeta; shard: string; isExplicitPoet: boolean }> = [];
  for (const poet of mentionedPoets) {
    for (const shard of poet.search_shards.slice(0, 3)) {
      shardTargets.push({ poet, shard, isExplicitPoet: true });
    }
  }

  // If no poet explicitly mentioned, scan taste/classical anchor first shards (plus active poet if not asking for other poets)
  if (shardTargets.length === 0 && (phrases.length > 0 || keywords.length > 0)) {
    const taste = shareTaste ? getReadingTasteProfile() : null;
    const tasteSlugs = taste
      ? getTopWeightedKeys(taste.poets, 3, taste.dislikedPoets).map((x) => x.key)
      : [];
    const activeSeed =
      !asksOtherPoets && options?.activePoetSlug ? [options.activePoetSlug] : [];
    const anchorSlugs = Array.from(
      new Set([...activeSeed, ...tasteSlugs, ...CORE_CLASSICAL_POET_SLUGS]),
    )
      .filter((slug) => !(asksOtherPoets && slug === options?.activePoetSlug))
      .slice(0, 7);
    for (const slug of anchorSlugs) {
      const p = manifest.poets.find((item) => item.slug === slug);
      if (p && p.search_shards[0]) {
        shardTargets.push({ poet: p, shard: p.search_shards[0], isExplicitPoet: false });
      }
    }
  }

  if (shardTargets.length > 0) {
    const shardsToFetch = shardTargets.slice(0, 7);
    const payloads = await Promise.all(
      shardsToFetch.map(async (target) => ({
        target,
        payload: await fetchJsonCached<PoetSearchShardPayload>(
          target.shard,
          poetShardCache,
          MAX_POET_SHARD_CACHE,
        ),
      })),
    );

    for (const { target, payload } of payloads) {
      if (!payload?.items) continue;
      for (const item of payload.items) {
        const [poemId, bookSlug, chunkFile, titleNorm, textNorm] = item;
        let score = target.isExplicitPoet ? 3 : 0;
        score += scoreTextAgainstQuery(textNorm, titleNorm, phrases, keywords);

        // If user named a poet without specific keywords (e.g. "از حافظ یک غزل بگو"), pick iconic ones
        if (target.isExplicitPoet && keywords.length === 0 && phrases.length === 0) {
          score += bookSlug === 'ghazaliat' || bookSlug === 'robaiyat' ? 3 : 1;
        }

        if (score >= 4.5) {
          addCandidate({
            poetSlug: target.poet.slug,
            poemId,
            bookSlug,
            chunkFile,
            titleHint: titleNorm,
            score,
            matchReason: target.isExplicitPoet
              ? `جست‌وجو در آثار ${target.poet.name}`
              : 'جست‌وجوی مستقیم در مخزن اشعار سایت',
          });
        }
      }
    }
  }

  // 3) Fallback bounded scan across a few global_search_shards if we still have < 3 hits and time allows
  if (
    candidateMap.size < 3 &&
    (phrases.length > 0 || keywords.length > 0) &&
    Date.now() - startedAt < 1600 &&
    manifest.global_search_shards.length > 0
  ) {
    const step = Math.max(1, Math.floor(manifest.global_search_shards.length / 4));
    const globalSlice = [0, step, step * 2, step * 3]
      .filter((idx) => idx < manifest.global_search_shards.length)
      .map((idx) => manifest.global_search_shards[idx]);

    const globalPayloads = await Promise.all(
      globalSlice.map((file) =>
        fetchJsonCached<GlobalSearchShardPayload>(file, globalShardCache, MAX_GLOBAL_SHARD_CACHE),
      ),
    );

    for (const payload of globalPayloads) {
      if (!payload?.items) continue;
      for (const item of payload.items) {
        const [poemId, poetSlug, bookSlug, chunkFile, titleNorm, firstCoupletNorm] = item;
        const s = scoreTextAgainstQuery(firstCoupletNorm, titleNorm, phrases, keywords);
        if (s >= 4) {
          addCandidate({
            poetSlug,
            poemId,
            bookSlug,
            chunkFile,
            titleHint: titleNorm,
            score: s,
            matchReason: 'یافته‌شده در نمایهٔ سراسری گنجینه',
          });
        }
      }
    }
  }

  // Pick top 5 candidates (diversify poets slightly so one poet doesn't crowd out unless explicitly asked)
  const sortedCandidates = Array.from(candidateMap.values()).sort((a, b) => b.score - a.score);
  const selectedCandidates: CandidateHit[] = [];
  const poetCounts = new Map<string, number>();

  for (const cand of sortedCandidates) {
    if (selectedCandidates.length >= 5) break;
    const count = poetCounts.get(cand.poetSlug) ?? 0;
    const limitPerPoet = mentionedSlugs.has(cand.poetSlug) ? 3 : 2;
    if (count >= limitPerPoet) continue;
    poetCounts.set(cand.poetSlug, count + 1);
    selectedCandidates.push(cand);
  }

  let hydrateTimer: number | undefined;
  const hydratePromise = Promise.all(
    selectedCandidates.map((cand) =>
      resolveAndHydrateCandidate(cand, manifest, phrases, keywords).catch(() => null),
    ),
  );
  const hydratedList = await Promise.race([
    hydratePromise,
    new Promise<Array<RetrievedPoemEvidence | null>>((resolve) => {
      hydrateTimer = window.setTimeout(() => resolve([]), 2200);
    }),
  ]).finally(() => {
    if (hydrateTimer !== undefined) {
      window.clearTimeout(hydrateTimer);
    }
  });

  const userLibraryContext = await userLibraryPromise;

  const retrievedCorpusContext = hydratedList.filter(
    (item): item is RetrievedPoemEvidence => item !== null,
  );

  return {
    retrievedCorpusContext,
    ...(userLibraryContext ? { userLibraryContext } : {}),
  };
}
