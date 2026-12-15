export interface ReadingTasteProfile {
  version: 1;
  updatedAt: number;
  poets: Record<string, number>;
  themes: Record<string, number>;
  forms: Record<string, number>;
  meters: Record<string, number>;
  poetNames: Record<string, string>;
  seenPoemIds: string[];
  dislikedPoets: string[];
  dislikedThemes: string[];
  pinnedForms: string[];
  excludedForms: string[];
  pinnedThemes: string[];
  excludedThemes: string[];
  signalCount: number;
}

export type ExplicitPreferenceState = 'pinned' | 'excluded' | 'neutral';

export const SUPPORTED_POEM_FORMS = [
  'غزل',
  'رباعی',
  'مثنوی',
  'قصیده',
  'قطعه',
  'شعر نو',
  'نثر',
] as const;

export const DEFAULT_THEME_NAMES = [
  'عشق و وصال',
  'فراق و حسرت',
  'عرفان و سلوک',
  'می و ساقی',
  'طبیعت و بهار',
  'پند و حکمت',
  'حماسه و پهلوانی',
  'شکایت از روزگار',
] as const;

export interface TasteSignalInput {
  poetSlug: string;
  poetName?: string;
  poemId?: string;
  form?: string;
  meterName?: string | null;
  themes?: string[];
  dwellMs?: number;
}

export type StrongSignalKind = 'kashkool' | 'copy' | 'share';
export type FeedFeedbackKind = 'more' | 'less';

const STORAGE_KEY = 'persian-poetry-reading-taste-v1';
const SEEN_RING_BUFFER_LIMIT = 300;
const SCORE_SOFT_CAP = 200;
const SCORE_DECAY_FACTOR = 0.85;

function createEmptyProfile(): ReadingTasteProfile {
  return {
    version: 1,
    updatedAt: Date.now(),
    poets: {},
    themes: {},
    forms: {},
    meters: {},
    poetNames: {},
    seenPoemIds: [],
    dislikedPoets: [],
    dislikedThemes: [],
    pinnedForms: [],
    excludedForms: [],
    pinnedThemes: [],
    excludedThemes: [],
    signalCount: 0,
  };
}

function sanitizeScoreMap(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, number> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof key === 'string' && key.trim() && typeof val === 'number' && Number.isFinite(val)) {
      out[key] = val;
    }
  }
  return out;
}

function sanitizeStringMap(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, string> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof key === 'string' && key.trim() && typeof val === 'string' && val.trim()) {
      out[key] = val.trim();
    }
  }
  return out;
}

function sanitizeStringList(raw: unknown, limit?: number): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item === 'string' && item.trim()) {
      seen.add(item.trim());
    }
  }
  const arr = Array.from(seen);
  if (limit !== undefined && arr.length > limit) {
    return arr.slice(arr.length - limit);
  }
  return arr;
}

function loadProfile(): ReadingTasteProfile {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createEmptyProfile();
    const parsed = JSON.parse(raw) as Partial<ReadingTasteProfile>;
    if (!parsed || typeof parsed !== 'object') return createEmptyProfile();
    return {
      version: 1,
      updatedAt:
        typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt)
          ? parsed.updatedAt
          : Date.now(),
      poets: sanitizeScoreMap(parsed.poets),
      themes: sanitizeScoreMap(parsed.themes),
      forms: sanitizeScoreMap(parsed.forms),
      meters: sanitizeScoreMap(parsed.meters),
      poetNames: sanitizeStringMap(parsed.poetNames),
      seenPoemIds: sanitizeStringList(parsed.seenPoemIds, SEEN_RING_BUFFER_LIMIT),
      dislikedPoets: sanitizeStringList(parsed.dislikedPoets),
      dislikedThemes: sanitizeStringList(parsed.dislikedThemes),
      pinnedForms: sanitizeStringList(parsed.pinnedForms),
      excludedForms: sanitizeStringList(parsed.excludedForms),
      pinnedThemes: sanitizeStringList(parsed.pinnedThemes),
      excludedThemes: sanitizeStringList(parsed.excludedThemes),
      signalCount:
        typeof parsed.signalCount === 'number' && Number.isFinite(parsed.signalCount)
          ? Math.max(0, Math.floor(parsed.signalCount))
          : 0,
    };
  } catch {
    return createEmptyProfile();
  }
}

function saveProfile(profile: ReadingTasteProfile): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

function pushSeenRingBuffer(list: string[], poemId?: string): string[] {
  if (!poemId || !poemId.trim()) return list;
  const cleanId = poemId.trim();
  const filtered = list.filter((id) => id !== cleanId);
  filtered.push(cleanId);
  if (filtered.length > SEEN_RING_BUFFER_LIMIT) {
    return filtered.slice(filtered.length - SEEN_RING_BUFFER_LIMIT);
  }
  return filtered;
}

function addWeight(map: Record<string, number>, key: string | null | undefined, delta: number): void {
  if (!key) return;
  const cleanKey = key.trim();
  if (!cleanKey || !Number.isFinite(delta) || delta === 0) return;
  const next = Number(((map[cleanKey] ?? 0) + delta).toFixed(3));
  if (next === 0) {
    delete map[cleanKey];
  } else {
    map[cleanKey] = Math.max(-25, next);
  }
}

function normalizeMapIfNeeded(map: Record<string, number>): void {
  let maxAbs = 0;
  for (const val of Object.values(map)) {
    maxAbs = Math.max(maxAbs, Math.abs(val));
  }
  if (maxAbs <= SCORE_SOFT_CAP) return;
  for (const key of Object.keys(map)) {
    const decayed = Number((map[key] * SCORE_DECAY_FACTOR).toFixed(3));
    if (Math.abs(decayed) < 0.05) {
      delete map[key];
    } else {
      map[key] = decayed;
    }
  }
}

function applySignalWeights(
  profile: ReadingTasteProfile,
  input: TasteSignalInput,
  baseWeight: number,
): void {
  if (input.poetSlug) {
    addWeight(profile.poets, input.poetSlug, baseWeight);
    if (input.poetName) {
      profile.poetNames[input.poetSlug] = input.poetName;
    }
  }
  if (input.form) {
    addWeight(profile.forms, input.form, baseWeight * 0.7);
  }
  if (input.meterName) {
    addWeight(profile.meters, input.meterName, baseWeight * 0.65);
  }
  if (Array.isArray(input.themes)) {
    for (const theme of input.themes) {
      addWeight(profile.themes, theme, baseWeight * 0.85);
    }
  }

  normalizeMapIfNeeded(profile.poets);
  normalizeMapIfNeeded(profile.themes);
  normalizeMapIfNeeded(profile.forms);
  normalizeMapIfNeeded(profile.meters);

  profile.seenPoemIds = pushSeenRingBuffer(profile.seenPoemIds, input.poemId);
  profile.updatedAt = Date.now();
}

/** Return a snapshot of the persisted local reading taste profile. */
export function getReadingTasteProfile(): ReadingTasteProfile {
  return loadProfile();
}

/** Record a poem ID in the bounded seen-items ring buffer without altering taste weights. */
export function markPoemSeen(poemId: string): void {
  if (!poemId || !poemId.trim()) return;
  const profile = loadProfile();
  profile.seenPoemIds = pushSeenRingBuffer(profile.seenPoemIds, poemId);
  profile.updatedAt = Date.now();
  saveProfile(profile);
}

/** Record a passive reading dwell or view signal from the reader or feed. */
export function recordReadSignal(input: TasteSignalInput): ReadingTasteProfile {
  const profile = loadProfile();
  let weight = 1;
  if (typeof input.dwellMs === 'number' && Number.isFinite(input.dwellMs)) {
    if (input.dwellMs < 3000) weight = 0.6;
    else if (input.dwellMs < 15000) weight = 1.25;
    else weight = 2.1;
  }

  applySignalWeights(profile, input, weight);
  profile.signalCount += 1;
  saveProfile(profile);
  return profile;
}

/** Record a high-intent action (Kashkool save, copy couplet, or Share Card creation). */
export function recordStrongSignal(
  input: TasteSignalInput,
  kind: StrongSignalKind = 'kashkool',
): ReadingTasteProfile {
  const profile = loadProfile();
  const weight = kind === 'kashkool' ? 4 : kind === 'share' ? 3.5 : 3;

  if (input.poetSlug) {
    profile.dislikedPoets = profile.dislikedPoets.filter((slug) => slug !== input.poetSlug);
  }
  if (Array.isArray(input.themes) && input.themes.length > 0) {
    const themeSet = new Set(input.themes);
    profile.dislikedThemes = profile.dislikedThemes.filter((t) => !themeSet.has(t));
  }

  applySignalWeights(profile, input, weight);
  profile.signalCount += 1;
  saveProfile(profile);
  return profile;
}

/** Record explicit For You feed feedback ('more' boosts mood, 'less' penalizes & filters). */
export function recordFeedFeedback(
  item: TasteSignalInput,
  feedback: FeedFeedbackKind,
): ReadingTasteProfile {
  const profile = loadProfile();

  if (feedback === 'more') {
    if (item.poetSlug) {
      profile.dislikedPoets = profile.dislikedPoets.filter((slug) => slug !== item.poetSlug);
    }
    if (Array.isArray(item.themes) && item.themes.length > 0) {
      const themeSet = new Set(item.themes);
      profile.dislikedThemes = profile.dislikedThemes.filter((t) => !themeSet.has(t));
    }
    applySignalWeights(profile, item, 4.5);
  } else {
    if (item.poetSlug && !profile.dislikedPoets.includes(item.poetSlug)) {
      profile.dislikedPoets.push(item.poetSlug);
    }
    applySignalWeights(profile, item, -3.5);
    if (Array.isArray(item.themes)) {
      const pinnedSet = new Set(profile.pinnedThemes);
      for (const theme of item.themes) {
        if (
          theme &&
          !pinnedSet.has(theme) &&
          (profile.themes[theme] ?? 0) <= -5 &&
          !profile.dislikedThemes.includes(theme)
        ) {
          profile.dislikedThemes.push(theme);
        }
      }
    }
  }

  profile.signalCount += 1;
  saveProfile(profile);
  return profile;
}

/** Set explicit form preference ('pinned', 'excluded', or 'neutral') and persist locally. */
export function setFormPreference(
  form: string,
  state: ExplicitPreferenceState,
): ReadingTasteProfile {
  const clean = form.trim();
  const profile = loadProfile();
  if (!clean) return profile;

  profile.pinnedForms = profile.pinnedForms.filter((f) => f !== clean);
  profile.excludedForms = profile.excludedForms.filter((f) => f !== clean);
  if (state === 'pinned') {
    profile.pinnedForms.push(clean);
  } else if (state === 'excluded') {
    profile.excludedForms.push(clean);
  }
  profile.updatedAt = Date.now();
  saveProfile(profile);
  return profile;
}

/** Toggle a form between explicitly pinned and neutral (removes exclusion if pinned). */
export function togglePinnedForm(form: string): ReadingTasteProfile {
  const clean = form.trim();
  const profile = loadProfile();
  if (!clean) return profile;
  const isPinned = profile.pinnedForms.includes(clean);
  return setFormPreference(clean, isPinned ? 'neutral' : 'pinned');
}

/** Toggle a form between explicitly excluded and neutral (removes pin if excluded). */
export function toggleExcludedForm(form: string): ReadingTasteProfile {
  const clean = form.trim();
  const profile = loadProfile();
  if (!clean) return profile;
  const isExcluded = profile.excludedForms.includes(clean);
  return setFormPreference(clean, isExcluded ? 'neutral' : 'excluded');
}

/** Set explicit theme preference ('pinned', 'excluded', or 'neutral') and persist locally. */
export function setThemePreference(
  theme: string,
  state: ExplicitPreferenceState,
): ReadingTasteProfile {
  const clean = theme.trim();
  const profile = loadProfile();
  if (!clean) return profile;

  profile.pinnedThemes = profile.pinnedThemes.filter((t) => t !== clean);
  profile.excludedThemes = profile.excludedThemes.filter((t) => t !== clean);
  if (state !== 'excluded') {
    profile.dislikedThemes = profile.dislikedThemes.filter((t) => t !== clean);
  }
  if (state === 'pinned') {
    profile.pinnedThemes.push(clean);
  } else if (state === 'excluded') {
    profile.excludedThemes.push(clean);
  }
  profile.updatedAt = Date.now();
  saveProfile(profile);
  return profile;
}

/** Toggle a theme between explicitly pinned and neutral (clears exclusion/dislike if pinned). */
export function togglePinnedTheme(theme: string): ReadingTasteProfile {
  const clean = theme.trim();
  const profile = loadProfile();
  if (!clean) return profile;
  const isPinned = profile.pinnedThemes.includes(clean);
  return setThemePreference(clean, isPinned ? 'neutral' : 'pinned');
}

/** Toggle a theme between explicitly excluded and neutral (clears dislike when un-excluding). */
export function toggleExcludedTheme(theme: string): ReadingTasteProfile {
  const clean = theme.trim();
  const profile = loadProfile();
  if (!clean) return profile;
  const isExcluded =
    profile.excludedThemes.includes(clean) || profile.dislikedThemes.includes(clean);
  return setThemePreference(clean, isExcluded ? 'neutral' : 'excluded');
}

/** Extract the top N positively scored keys from a weighted score dictionary. */
export function getTopWeightedKeys(
  map: Record<string, number>,
  limit = 3,
  excluded: readonly string[] = [],
): Array<{ key: string; score: number }> {
  const excludedSet = new Set(excluded);
  return Object.entries(map)
    .filter(([key, score]) => score > 0 && !excludedSet.has(key))
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([key, score]) => ({ key, score }));
}

/** Build a concise Persian summary of the user's explicit & inferred reading taste. */
export function getTasteSummaryForAssistant(poetNameMap?: Record<string, string>): string {
  const profile = loadProfile();
  const allExcludedThemes = [...profile.excludedThemes, ...profile.dislikedThemes];
  const inferredThemes = getTopWeightedKeys(profile.themes, 3, [
    ...allExcludedThemes,
    ...profile.pinnedThemes,
  ]).map(({ key }) => key);
  const topThemes = [...profile.pinnedThemes, ...inferredThemes].slice(0, 4);

  const inferredForms = getTopWeightedKeys(profile.forms, 3, [
    ...profile.excludedForms,
    ...profile.pinnedForms,
  ]).map(({ key }) => key);
  const topForms = [...profile.pinnedForms, ...inferredForms].slice(0, 4);

  const topPoets = getTopWeightedKeys(profile.poets, 3, profile.dislikedPoets).map(
    ({ key }) => poetNameMap?.[key] || profile.poetNames[key] || key,
  );

  const parts: string[] = [];
  if (topThemes.length > 0) {
    parts.push(`مضامین برگزیده: ${topThemes.join('، ')}`);
  }
  if (topForms.length > 0) {
    parts.push(`قالب‌های دلخواه: ${topForms.join('، ')}`);
  }
  if (topPoets.length > 0) {
    parts.push(`سخنوران خوانده‌شده: ${topPoets.join('، ')}`);
  }

  if (!parts.length) {
    return 'هنوز الگوی مشخصی از ذائقهٔ مطالعهٔ شما ثبت نشده است.';
  }

  return parts.join(' | ');
}

/** Clear all locally stored reading taste signals and history. */
export function resetReadingTaste(): ReadingTasteProfile {
  const fresh = createEmptyProfile();
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
  return fresh;
}
