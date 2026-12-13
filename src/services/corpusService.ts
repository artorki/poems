import type {
  BookChunkPayload,
  BookMeta,
  CorpusManifest,
  GlobalSearchShardPayload,
  MoshaerehLetterPayload,
  PoemRecord,
  PoetBioPayload,
  PoetMeta,
  ThemesCatalogPayload,
} from '../types/corpus';

const DATA_ROOT = './data';

let manifestPromise: Promise<CorpusManifest> | null = null;
let themesPromise: Promise<ThemesCatalogPayload> | null = null;
const chunkCache = new Map<string, Promise<BookChunkPayload>>();
const bookPoemsCache = new Map<string, Promise<PoemRecord[]>>();
const moshaerehCache = new Map<string, Promise<MoshaerehLetterPayload>>();
const poetBioCache = new Map<string, Promise<string>>();

async function fetchJson<T>(relativePath: string): Promise<T> {
  const url = `${DATA_ROOT}/${relativePath.replace(/^\/+/, '')}`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`خطا در بارگذاری پرونده (${response.status}): ${relativePath}`);
  }
  return (await response.json()) as T;
}

/** Load and cache /public/data/manifest.json. */
export function loadManifest(): Promise<CorpusManifest> {
  if (!manifestPromise) {
    manifestPromise = fetchJson<CorpusManifest>('manifest.json').catch((err) => {
      manifestPromise = null;
      throw err;
    });
  }
  return manifestPromise;
}

/** Load and cache /public/data/themes.json. */
export function loadThemesCatalog(): Promise<ThemesCatalogPayload> {
  if (!themesPromise) {
    themesPromise = fetchJson<ThemesCatalogPayload>('themes.json').catch((err) => {
      themesPromise = null;
      throw err;
    });
  }
  return themesPromise;
}

/** Load and cache /public/data/moshaereh/{letter}.json. */
export function loadMoshaerehLetter(letter: string): Promise<MoshaerehLetterPayload> {
  const existing = moshaerehCache.get(letter);
  if (existing) return existing;

  const promise = fetchJson<MoshaerehLetterPayload>(
    `moshaereh/${encodeURIComponent(letter)}.json`,
  ).catch((err) => {
    moshaerehCache.delete(letter);
    throw err;
  });
  moshaerehCache.set(letter, promise);
  return promise;
}

/** Load and cache a single sharded book JSON chunk. */
export function loadBookChunk(chunkFile: string): Promise<BookChunkPayload> {
  const existing = chunkCache.get(chunkFile);
  if (existing) return existing;

  const promise = fetchJson<BookChunkPayload>(chunkFile).catch((err) => {
    chunkCache.delete(chunkFile);
    throw err;
  });
  chunkCache.set(chunkFile, promise);
  return promise;
}

/** Load all poems of a specific book across its shards. */
export function loadBookPoems(poetSlug: string, book: BookMeta): Promise<PoemRecord[]> {
  const cacheKey = `${poetSlug}/${book.slug}`;
  const existing = bookPoemsCache.get(cacheKey);
  if (existing) return existing;

  const promise = Promise.all(book.chunks.map((c) => loadBookChunk(c.file)))
    .then((payloads) => payloads.flatMap((p) => p.poems))
    .catch((err) => {
      bookPoemsCache.delete(cacheKey);
      throw err;
    });

  bookPoemsCache.set(cacheKey, promise);
  return promise;
}

/** Load only the first chunk of a book (fast path for initial render & daily couplet). */
export async function loadFirstChunkOfBook(book: BookMeta): Promise<PoemRecord[]> {
  if (!book.chunks.length) return [];
  const payload = await loadBookChunk(book.chunks[0].file);
  return payload.poems;
}

/** Resolve which book contains a given poemId when navigated via #/poem/{poet}/{id}. */
export async function findBookForPoemId(
  poet: PoetMeta,
  poemId: string,
): Promise<{ book: BookMeta; poem: PoemRecord } | null> {
  for (const book of poet.books) {
    const poems = await loadBookPoems(poet.slug, book);
    const found = poems.find((p) => p.id === poemId);
    if (found) return { book, poem: found };
  }
  return null;
}

/** Pick a deterministic featured daily couplet from classical masters. */
export async function loadDailyFeaturedCouplet(
  manifest: CorpusManifest,
  dailySeed: number,
): Promise<{
  poet: PoetMeta;
  book: BookMeta;
  poem: PoemRecord;
  couplet: [string, string];
  coupletIndex: number;
} | null> {
  const preferredSlugs = ['hafez', 'saadi', 'moulavi', 'khayyam', 'attar', 'saeb'];
  const candidates = preferredSlugs
    .map((slug) => manifest.poets.find((p) => p.slug === slug))
    .filter((p): p is PoetMeta => Boolean(p && p.books.length > 0));

  const pool = candidates.length > 0 ? candidates : manifest.poets.filter((p) => p.books.length > 0);
  if (!pool.length) return null;

  const poet = pool[dailySeed % pool.length];
  const book =
    poet.books.find((b) => b.slug === 'ghazaliat' || b.slug === 'robaiyat') ?? poet.books[0];
  const poems = await loadFirstChunkOfBook(book);
  const classicalPoems = poems.filter(
    (p) => p.couplets.length > 0 && p.couplets[0][0] && p.couplets[0][1],
  );
  if (!classicalPoems.length) return null;

  const poem = classicalPoems[dailySeed % classicalPoems.length];
  const coupletIndex = dailySeed % poem.couplets.length;
  const couplet = poem.couplets[coupletIndex][1]
    ? poem.couplets[coupletIndex]
    : poem.couplets[0];

  return {
    poet,
    book,
    poem,
    couplet,
    coupletIndex: poem.couplets[coupletIndex][1] ? coupletIndex : 0,
  };
}

/** Pick a random poem & couplet either globally or within a specific poet. */
export async function loadRandomDiscovery(
  manifest: CorpusManifest,
  poetSlug?: string,
): Promise<{
  poet: PoetMeta;
  book: BookMeta;
  poem: PoemRecord;
  couplet: [string, string];
  coupletIndex: number;
} | null> {
  const eligiblePoets = poetSlug
    ? manifest.poets.filter((p) => p.slug === poetSlug && p.books.length > 0)
    : manifest.poets.filter((p) => p.slug !== 'sadgh-hdait' && p.books.length > 0);

  if (!eligiblePoets.length) return null;
  const poet = eligiblePoets[Math.floor(Math.random() * eligiblePoets.length)];
  const book = poet.books[Math.floor(Math.random() * poet.books.length)];
  const chunkMeta = book.chunks[Math.floor(Math.random() * book.chunks.length)];
  const payload = await loadBookChunk(chunkMeta.file);
  const validPoems = payload.poems.filter((p) => p.couplets.length > 0 && p.couplets[0][0]);
  if (!validPoems.length) return null;

  const poem = validPoems[Math.floor(Math.random() * validPoems.length)];
  const twoPartIndices = poem.couplets
    .map((c, idx) => (c[0] && c[1] ? idx : -1))
    .filter((idx) => idx >= 0);
  const coupletIndex = twoPartIndices.length
    ? twoPartIndices[Math.floor(Math.random() * twoPartIndices.length)]
    : 0;

  return {
    poet,
    book,
    poem,
    couplet: poem.couplets[coupletIndex],
    coupletIndex,
  };
}

/** Load a global search shard by relative path. */
export function loadGlobalSearchShard(shardFile: string): Promise<GlobalSearchShardPayload> {
  return fetchJson<GlobalSearchShardPayload>(shardFile);
}

/** Load and cache a poet's full biography from /public/data/poets/{slug}/bio.json. */
export function loadPoetBio(poetSlug: string): Promise<string> {
  const existing = poetBioCache.get(poetSlug);
  if (existing) return existing;

  const promise = fetchJson<PoetBioPayload>(`poets/${encodeURIComponent(poetSlug)}/bio.json`)
    .then((payload) => (payload.bio ?? '').trim())
    .catch((err) => {
      poetBioCache.delete(poetSlug);
      throw err;
    });

  poetBioCache.set(poetSlug, promise);
  return promise;
}
