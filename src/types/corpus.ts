export interface BookChunkMeta {
  file: string;
  poem_count: number;
  size_bytes: number;
}

export interface BookMeta {
  id: string;
  slug: string;
  title: string;
  poem_count: number;
  couplet_count: number;
  chunks: BookChunkMeta[];
}

export interface PoetMeta {
  id: number;
  slug: string;
  name: string;
  era: string;
  bio_short: string;
  poem_count: number;
  couplet_count: number;
  search_shards: string[];
  books: BookMeta[];
}

export interface PoetBioPayload {
  slug: string;
  bio: string;
}

export interface MoshaerehLetterMeta {
  file: string;
  starts_indexed: number;
  ends_indexed: number;
  total_starts: number;
  total_ends: number;
  size_bytes: number;
}

export interface CorpusManifest {
  version: string;
  stats: {
    poet_count: number;
    poem_count: number;
    couplet_count: number;
    radif_detected_count: number;
    meter_tagged_count: number;
    forms: Record<string, number>;
  };
  global_search_shards: string[];
  moshaereh_letters: Record<string, MoshaerehLetterMeta>;
  poets: PoetMeta[];
}

export interface MeterHint {
  meter_name: string;
  scansion_pattern: string;
  confidence: number;
}

export type Couplet = [string, string];

export interface PoemRecord {
  id: string;
  title: string;
  form: string;
  couplets: Couplet[];
  radif: string;
  qafieh: string;
  meter_hint: MeterHint | null;
  themes: string[];
}

export interface BookChunkPayload {
  poet: string;
  book: string;
  title: string;
  part: number;
  total_parts: number;
  poems: PoemRecord[];
}

/** Tuple format from /public/data/search/global_index_partN.json */
export type GlobalSearchTuple = [
  id: string,
  poet: string,
  book: string,
  file: string,
  titleNorm: string,
  firstCoupletNorm: string,
];

export interface GlobalSearchShardPayload {
  part: number;
  total_parts: number;
  fields: string[];
  items: GlobalSearchTuple[];
}

/** Tuple format from /public/data/search/{poet}*.json */
export type PoetSearchTuple = [
  id: string,
  book: string,
  file: string,
  titleNorm: string,
  textNorm: string,
];

export interface PoetSearchShardPayload {
  poet: string;
  part: number;
  total_parts: number;
  fields: string[];
  items: PoetSearchTuple[];
}

export interface SearchResultItem {
  kind: 'poet' | 'poem';
  poetSlug: string;
  poetName: string;
  bookSlug?: string;
  poemId?: string;
  title: string;
  subtitle: string;
}

/** Mosha'ereh index structures (/public/data/moshaereh/{letter}.json) */
export interface MoshaerehEntry {
  p: string;
  id: string;
  b: number;
  m1: string;
  m2: string;
}

export interface MoshaerehLetterPayload {
  letter: string;
  total_starts_with: number;
  total_ends_with: number;
  starts_with: MoshaerehEntry[];
  ends_with: MoshaerehEntry[];
}

/** Thematic Atlas structures (/public/data/themes.json) */
export interface ThemeSample {
  p: string;
  id: string;
  t: string;
  b: string;
}

export interface ThemeEntry {
  id: string;
  name: string;
  poem_count: number;
  keywords: string[];
  samples: ThemeSample[];
}

export interface ThemesCatalogPayload {
  themes: ThemeEntry[];
}

/** Deep Search Studio types */
export type DeepSearchTarget = 'poem' | 'couplet' | 'phrase' | 'rhyme';

export interface DeepSearchQuery {
  query: string;
  target: DeepSearchTarget;
  poetSlug: string;   // '' = all poets
  bookSlug: string;   // '' = all books
  form: string;       // '' = all forms
  meter: string;      // '' = all meters
  theme: string;      // '' = all themes
  limit?: number;
}

export interface ProseExcerpt {
  lines: string[];
  matchLineIndex: number;
  truncatedBefore: boolean;
  truncatedAfter: boolean;
}

export interface DeepSearchHit {
  poetSlug: string;
  poetName: string;
  bookSlug: string;
  bookTitle: string;
  poemId: string;
  poemTitle: string;
  form: string;
  coupletIndex: number;
  m1: string;
  m2: string;
  radif: string;
  qafieh: string;
  meterName: string;
  excerpt?: ProseExcerpt;
}

/** Personal Kashkool (IndexedDB Anthology) */
export interface KashkoolEntry {
  id: string; // `${poetSlug}:${poemId}:${coupletIndex}`
  poetSlug: string;
  poetName: string;
  bookSlug: string;
  poemId: string;
  poemTitle: string;
  coupletIndex: number;
  m1: string;
  m2: string;
  tags: string[];
  note: string;
  createdAt: number;
}

/** Editorial Share Card Studio */
export type ShareCardLayout = 'story' | 'square' | 'wallpaper';
export type ShareCardPalette = 'paper' | 'cypress' | 'pomegranate';

export interface ShareCardSubject {
  poetSlug: string;
  poetName: string;
  bookSlug: string;
  poemId: string;
  poemTitle: string;
  coupletIndex: number;
  m1: string;
  m2: string;
  /** Optional explicit couplets to render (e.g., 2 couplets for رباعی/دوبیتی). */
  couplets?: Couplet[];
  /** Optional full short-poem couplets when opened from a single-couplet toolbar. */
  fullPoemCouplets?: Couplet[];
}

export type ThemeMode = 'paper' | 'night';
export type FontPreset = 'regular' | 'bold';
export type FontFamilyChoice = 'vazir' | 'samim' | 'custom';
export type CustomFontSource = 'file' | 'system' | '';

export interface ReaderSettings {
  theme: ThemeMode;
  fontFamily: FontFamilyChoice;
  customFontSource: CustomFontSource;
  customFontName: string;
  fontPreset: FontPreset;
  fontSize: number;      // rem (0.85 - 1.65)
  lineHeight: number;    // unitless (1.7 - 2.6)
  showCoupletNumbers: boolean;
  showCenterOrnament: boolean;
  zenMode: boolean;
}
