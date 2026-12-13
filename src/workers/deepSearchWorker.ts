import type {
  BookChunkPayload,
  CorpusManifest,
  DeepSearchHit,
  DeepSearchQuery,
  DeepSearchTarget,
  PoemRecord,
  PoetSearchShardPayload,
} from '../types/corpus';
import { normalizePersian } from '../utils/persian';
import {
  buildProseExcerpt,
  fastMatchPreNormalized,
  getPoetSearchPriority,
  includesNormalizedLoose,
  includesRawLoose,
  prepareSearchNeedle,
} from '../utils/searchMatch';

interface DeepSearchInitMessage {
  type: 'init';
  baseUrl: string;
}

interface DeepSearchRunMessage {
  type: 'search';
  requestId: number;
  baseUrl: string;
  manifest: CorpusManifest;
  params: DeepSearchQuery;
}

interface DeepSearchCancelMessage {
  type: 'cancel';
  requestId: number;
}

type WorkerInbound = DeepSearchInitMessage | DeepSearchRunMessage | DeepSearchCancelMessage;

interface WorkerScope {
  onmessage: ((event: MessageEvent<WorkerInbound>) => void) | null;
  postMessage: (data: unknown) => void;
}

interface ChunkJob {
  poetSlug: string;
  poetName: string;
  bookSlug: string;
  bookTitle: string;
  file: string;
}

interface ShardJob {
  poetSlug: string;
  poetName: string;
  bookTitleMap: Map<string, string>;
  shard: string;
}

interface CandidateChunkGroup {
  poetSlug: string;
  poetName: string;
  bookTitleMap: Map<string, string>;
  file: string;
  candidateIds: Set<string>;
  bookSlugById: Map<string, string>;
}

/**
 * Tuple from /public/data/search/meta_index_partN.json:
 * [poemId, poetIdx, bookIdx, chunkIdx, formIdx, meterIdx, themeMask, radif, qafieh]
 */
type MetaIndexTuple = [
  poemId: string,
  poetIdx: number,
  bookIdx: number,
  chunkIdx: number,
  formIdx: number,
  meterIdx: number,
  themeMask: number,
  radif: string,
  qafieh: string,
];

interface MetaIndexPayload {
  part: number;
  total_parts: number;
  forms: string[];
  meters: string[];
  themes: string[];
  items: MetaIndexTuple[];
}

const workerScope = self as unknown as WorkerScope;

const SHARD_CONCURRENCY = 24;
const CHUNK_CONCURRENCY = 16;
const META_CONCURRENCY = 16;
const MAX_CHUNK_CACHE = 400;
const MAX_SEARCH_SHARD_CACHE = 900;

let activeRequestId = 0;
let activeAbortController: AbortController | null = null;
const chunkCache = new Map<string, BookChunkPayload>();
const searchShardCache = new Map<string, PoetSearchShardPayload>();

let metaLoaded = false;
let metaFailed = false;
let metaLoadPromise: Promise<boolean> | null = null;
let metaForms: string[] = [];
let metaMeters: string[] = [];
let metaThemes: string[] = [];
let metaItems: MetaIndexTuple[] = [];
let metaRhymeNorms: Array<[string, string]> | null = null;

function ensureMetaIndexLoaded(baseUrl: string): Promise<boolean> {
  if (metaLoaded) return Promise.resolve(true);
  if (metaFailed) return Promise.resolve(false);
  if (metaLoadPromise) return metaLoadPromise;

  metaLoadPromise = (async () => {
    try {
      const firstUrl = new URL('data/search/meta_index_part1.json', baseUrl).toString();
      const firstRes = await fetch(firstUrl);
      if (!firstRes.ok) {
        metaFailed = true;
        return false;
      }
      const firstPayload = (await firstRes.json()) as MetaIndexPayload;
      const totalParts = firstPayload.total_parts || 1;
      const allPayloads: MetaIndexPayload[] = new Array(totalParts);
      allPayloads[0] = firstPayload;

      if (totalParts > 1) {
        let nextPart = 2;
        const worker = async () => {
          while (nextPart <= totalParts) {
            const partNum = nextPart++;
            const url = new URL(`data/search/meta_index_part${partNum}.json`, baseUrl).toString();
            const res = await fetch(url);
            if (!res.ok) throw new Error(`Failed meta part ${partNum}`);
            allPayloads[partNum - 1] = (await res.json()) as MetaIndexPayload;
          }
        };
        await Promise.all(
          Array.from({ length: Math.min(META_CONCURRENCY, totalParts - 1) }, () => worker()),
        );
      }

      metaForms = firstPayload.forms ?? [];
      metaMeters = firstPayload.meters ?? [];
      metaThemes = firstPayload.themes ?? [];

      const collected: MetaIndexTuple[] = [];
      for (const p of allPayloads) {
        if (!p?.items) continue;
        for (let i = 0; i < p.items.length; i++) {
          collected.push(p.items[i]);
        }
      }
      metaItems = collected;
      metaLoaded = true;
      return true;
    } catch {
      metaLoadPromise = null;
      return false;
    }
  })();

  return metaLoadPromise;
}

function ensureMetaRhymeNorms(): Array<[string, string]> {
  if (metaRhymeNorms) return metaRhymeNorms;
  const arr: Array<[string, string]> = new Array(metaItems.length);
  for (let i = 0; i < metaItems.length; i++) {
    const [, , , , , , , radif, qafieh] = metaItems[i];
    arr[i] = [
      radif ? normalizePersian(radif) : '',
      qafieh ? normalizePersian(qafieh) : '',
    ];
  }
  metaRhymeNorms = arr;
  return arr;
}

function extractRhymeWords(couplets: [string, string][], radif: string): string[] {
  const radifWordCount = radif
    ? normalizePersian(radif).replace(/\u200c/g, ' ').split(' ').filter(Boolean).length
    : 0;
  const rhymeWords: string[] = [];
  const sampleCount = Math.min(couplets.length, 4);
  for (let i = 0; i < sampleCount; i++) {
    const m2 = couplets[i]?.[1];
    if (!m2) continue;
    const words = normalizePersian(m2).split(' ').filter(Boolean);
    const idx = words.length - 1 - radifWordCount;
    if (idx >= 0) {
      rhymeWords.push(words[idx]);
    }
  }
  return rhymeWords;
}

async function fetchChunk(
  baseUrl: string,
  file: string,
  signal: AbortSignal,
): Promise<BookChunkPayload | null> {
  const cached = chunkCache.get(file);
  if (cached) {
    chunkCache.delete(file);
    chunkCache.set(file, cached);
    return cached;
  }
  try {
    const url = new URL(`data/${file}`, baseUrl).toString();
    const res = await fetch(url, { signal });
    if (!res.ok) return null;
    const data = (await res.json()) as BookChunkPayload;
    if (chunkCache.size >= MAX_CHUNK_CACHE) {
      const oldestKey = chunkCache.keys().next().value;
      if (oldestKey) chunkCache.delete(oldestKey);
    }
    chunkCache.set(file, data);
    return data;
  } catch {
    return null;
  }
}

async function fetchSearchShard(
  baseUrl: string,
  shard: string,
  signal: AbortSignal,
): Promise<PoetSearchShardPayload | null> {
  const cached = searchShardCache.get(shard);
  if (cached) {
    return cached;
  }
  try {
    const url = new URL(`data/${shard}`, baseUrl).toString();
    const res = await fetch(url, { signal });
    if (!res.ok) return null;
    const data = (await res.json()) as PoetSearchShardPayload;
    if (searchShardCache.size >= MAX_SEARCH_SHARD_CACHE) {
      const oldestKey = searchShardCache.keys().next().value;
      if (oldestKey) searchShardCache.delete(oldestKey);
    }
    searchShardCache.set(shard, data);
    return data;
  } catch {
    return null;
  }
}

function makeHit(
  poem: PoemRecord,
  coupletIndex: number,
  poetSlug: string,
  poetName: string,
  bookSlug: string,
  bookTitle: string,
  cleanedQuery: string,
  tokens: string[],
  isPhrase: boolean,
): DeepSearchHit | null {
  const couplet = poem.couplets[coupletIndex];
  if (!couplet) return null;
  const [m1, m2] = couplet;
  const excerpt = buildProseExcerpt(
    poem.couplets,
    coupletIndex,
    poem.form,
    cleanedQuery,
    tokens,
    isPhrase,
  );
  return {
    poetSlug,
    poetName,
    bookSlug,
    bookTitle,
    poemId: poem.id,
    poemTitle: poem.title,
    form: poem.form,
    coupletIndex,
    m1,
    m2,
    radif: poem.radif,
    qafieh: poem.qafieh,
    meterName: poem.meter_hint?.meter_name ?? '',
    ...(excerpt ? { excerpt } : {}),
  };
}

function matchNorm(segNorm: string, tok: string): boolean {
  if (!segNorm) return false;
  if (segNorm.includes(tok)) return true;
  return includesNormalizedLoose(segNorm, tok);
}

function evaluatePoemMatch(
  poem: PoemRecord,
  poetSlug: string,
  poetName: string,
  bookSlug: string,
  bookTitle: string,
  params: DeepSearchQuery,
  effectiveTarget: DeepSearchTarget,
  cleanedQuery: string,
  tokens: string[],
): DeepSearchHit | null {
  if (params.form && poem.form !== params.form) return null;
  if (params.meter && poem.meter_hint?.meter_name !== params.meter) return null;
  if (params.theme && !poem.themes.includes(params.theme)) return null;

  if (!cleanedQuery) {
    return makeHit(poem, 0, poetSlug, poetName, bookSlug, bookTitle, '', [], false);
  }

  if (effectiveTarget === 'rhyme') {
    const rhymeWords = extractRhymeWords(poem.couplets, poem.radif);
    const rhymeSegments = [poem.radif, poem.qafieh, ...rhymeWords].filter(Boolean);
    if (
      !rhymeSegments.length ||
      !tokens.every((tok) => rhymeSegments.some((seg) => includesRawLoose(seg, tok)))
    ) {
      return null;
    }
    return makeHit(poem, 0, poetSlug, poetName, bookSlug, bookTitle, '', [], false);
  }

  if (effectiveTarget === 'phrase' || effectiveTarget === 'couplet') {
    const isPhrase = effectiveTarget === 'phrase';
    for (let ci = 0; ci < poem.couplets.length; ci++) {
      const [m1, m2] = poem.couplets[ci];
      const m1Norm = m1 ? normalizePersian(m1) : '';
      const m2Norm = m2 ? normalizePersian(m2) : '';

      let matched: boolean;
      if (isPhrase) {
        matched =
          matchNorm(m1Norm, cleanedQuery) ||
          matchNorm(m2Norm, cleanedQuery) ||
          (Boolean(m1Norm && m2Norm) && matchNorm(`${m1Norm} ${m2Norm}`, cleanedQuery));
      } else {
        matched = true;
        for (let t = 0; t < tokens.length; t++) {
          const tok = tokens[t];
          if (!matchNorm(m1Norm, tok) && !matchNorm(m2Norm, tok)) {
            matched = false;
            break;
          }
        }
      }

      if (matched) {
        return makeHit(
          poem,
          ci,
          poetSlug,
          poetName,
          bookSlug,
          bookTitle,
          cleanedQuery,
          tokens,
          isPhrase,
        );
      }
    }
    return null;
  }

  // Poem-level co-occurrence: normalize each hemistich once and track best couplet in a single pass
  const titleNorm = poem.title ? normalizePersian(poem.title) : '';
  const tokenFound = new Uint8Array(tokens.length);
  let foundCount = 0;

  if (titleNorm) {
    for (let t = 0; t < tokens.length; t++) {
      if (matchNorm(titleNorm, tokens[t])) {
        tokenFound[t] = 1;
        foundCount++;
      }
    }
  }

  let bestIdx = 0;
  let bestScore = 0;

  for (let ci = 0; ci < poem.couplets.length; ci++) {
    const [cm1, cm2] = poem.couplets[ci];
    const m1Norm = cm1 ? normalizePersian(cm1) : '';
    const m2Norm = cm2 ? normalizePersian(cm2) : '';
    let coupletScore = 0;

    for (let t = 0; t < tokens.length; t++) {
      const tok = tokens[t];
      if (matchNorm(m1Norm, tok) || matchNorm(m2Norm, tok)) {
        coupletScore++;
        if (!tokenFound[t]) {
          tokenFound[t] = 1;
          foundCount++;
        }
      }
    }

    if (coupletScore > bestScore) {
      bestScore = coupletScore;
      bestIdx = ci;
    }

    if (foundCount === tokens.length && bestScore === tokens.length) {
      break;
    }
  }

  if (foundCount < tokens.length) {
    return null;
  }

  return makeHit(
    poem,
    bestIdx,
    poetSlug,
    poetName,
    bookSlug,
    bookTitle,
    cleanedQuery,
    tokens,
    false,
  );
}

async function runMetaIndexFastPath(
  requestId: number,
  baseUrl: string,
  manifest: CorpusManifest,
  params: DeepSearchQuery,
  effectiveTarget: DeepSearchTarget,
  tokens: string[],
  limit: number,
  signal: AbortSignal,
): Promise<boolean> {
  const ready = await ensureMetaIndexLoaded(baseUrl);
  if (!ready || activeRequestId !== requestId) return false;

  const targetFormIdx = params.form ? metaForms.indexOf(params.form) : -2;
  const targetMeterIdx = params.meter ? metaMeters.indexOf(params.meter) : -2;
  const targetThemeIdx = params.theme ? metaThemes.indexOf(params.theme) : -2;

  if (
    (params.form && targetFormIdx === -1) ||
    (params.meter && targetMeterIdx === -1) ||
    (params.theme && targetThemeIdx === -1)
  ) {
    workerScope.postMessage({
      type: 'progress',
      requestId,
      scanned: 1,
      total: 1,
      hits: [],
      done: true,
    });
    return true;
  }

  const targetThemeBit = targetThemeIdx >= 0 ? 1 << targetThemeIdx : 0;
  const targetPoetIdx = params.poetSlug
    ? manifest.poets.findIndex((p) => p.slug === params.poetSlug)
    : -1;
  const targetBookIdx =
    targetPoetIdx >= 0 && params.bookSlug
      ? manifest.poets[targetPoetIdx].books.findIndex((b) => b.slug === params.bookSlug)
      : -1;

  if ((params.poetSlug && targetPoetIdx === -1) || (params.bookSlug && targetBookIdx === -1)) {
    workerScope.postMessage({
      type: 'progress',
      requestId,
      scanned: 1,
      total: 1,
      hits: [],
      done: true,
    });
    return true;
  }

  const isRhyme = effectiveTarget === 'rhyme' && tokens.length > 0;
  const prepTokens = isRhyme ? tokens.map(prepareSearchNeedle) : [];
  const rhymeNorms = isRhyme ? ensureMetaRhymeNorms() : null;

  // Group candidate indices by poet priority so results start with major poets
  const matchedByChunk = new Map<string, {
    poetSlug: string;
    poetName: string;
    bookSlug: string;
    bookTitle: string;
    file: string;
    poemIds: Set<string>;
  }>();
  let selectedCount = 0;

  // Collect matching meta indices, then sort or scan in poet priority order
  const poetRankByIdx = new Int32Array(manifest.poets.length);
  for (let pi = 0; pi < manifest.poets.length; pi++) {
    poetRankByIdx[pi] = params.poetSlug
      ? pi
      : getPoetSearchPriority(manifest.poets[pi].slug);
  }

  // Two-pass if global (collect priority-ranked candidates, or collect all up to a cap)
  const priorityBuckets = new Map<number, number[]>();
  const nonPriorityIndices: number[] = [];

  for (let i = 0; i < metaItems.length; i++) {
    const [, pi, bi, , fi, mi, tm] = metaItems[i];
    if (targetPoetIdx >= 0 && pi !== targetPoetIdx) continue;
    if (targetBookIdx >= 0 && bi !== targetBookIdx) continue;
    if (targetFormIdx >= 0 && fi !== targetFormIdx) continue;
    if (targetMeterIdx >= 0 && mi !== targetMeterIdx) continue;
    if (targetThemeBit && (tm & targetThemeBit) === 0) continue;

    if (isRhyme && rhymeNorms) {
      const [radifNorm, qafiehNorm] = rhymeNorms[i];
      if (!radifNorm && !qafiehNorm) continue;
      let ok = true;
      for (let t = 0; t < prepTokens.length; t++) {
        const prep = prepTokens[t];
        if (!fastMatchPreNormalized(radifNorm, prep) && !fastMatchPreNormalized(qafiehNorm, prep)) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
    }

    const rank = poetRankByIdx[pi];
    if (!params.poetSlug && rank < 0x7fffffff) {
      let bucket = priorityBuckets.get(rank);
      if (!bucket) {
        bucket = [];
        priorityBuckets.set(rank, bucket);
      }
      bucket.push(i);
    } else {
      nonPriorityIndices.push(i);
      if (params.poetSlug && nonPriorityIndices.length >= limit) break;
    }
  }

  const orderedIndices: number[] = [];
  if (!params.poetSlug && priorityBuckets.size > 0) {
    const sortedRanks = Array.from(priorityBuckets.keys()).sort((a, b) => a - b);
    for (const rank of sortedRanks) {
      const bucket = priorityBuckets.get(rank)!;
      for (let j = 0; j < bucket.length; j++) {
        orderedIndices.push(bucket[j]);
        if (orderedIndices.length >= limit) break;
      }
      if (orderedIndices.length >= limit) break;
    }
  }
  for (let j = 0; j < nonPriorityIndices.length && orderedIndices.length < limit; j++) {
    orderedIndices.push(nonPriorityIndices[j]);
  }

  for (let idx = 0; idx < orderedIndices.length; idx++) {
    const [poemId, pi, bi, ci] = metaItems[orderedIndices[idx]];
    const poet = manifest.poets[pi];
    const book = poet?.books[bi];
    const chunk = book?.chunks[ci];
    if (!poet || !book || !chunk) continue;

    let group = matchedByChunk.get(chunk.file);
    if (!group) {
      group = {
        poetSlug: poet.slug,
        poetName: poet.name,
        bookSlug: book.slug,
        bookTitle: book.title,
        file: chunk.file,
        poemIds: new Set<string>(),
      };
      matchedByChunk.set(chunk.file, group);
    }
    group.poemIds.add(poemId);
    selectedCount++;
  }

  // If rhyme query had zero detected radif/qafieh matches and user narrowed poet/book, fall back to direct scan
  if (isRhyme && selectedCount === 0 && (params.poetSlug || params.bookSlug)) {
    return false;
  }

  const groups = Array.from(matchedByChunk.values());
  const hits: DeepSearchHit[] = [];
  const totalGroups = Math.max(1, groups.length);
  let scannedGroups = 0;

  for (let i = 0; i < groups.length; i += CHUNK_CONCURRENCY) {
    if (activeRequestId !== requestId || hits.length >= limit) break;
    const batch = groups.slice(i, i + CHUNK_CONCURRENCY);
    const payloads = await Promise.all(
      batch.map((g) => fetchChunk(baseUrl, g.file, signal)),
    );
    scannedGroups = Math.min(i + batch.length, groups.length);
    if (activeRequestId !== requestId) return true;

    for (let b = 0; b < batch.length; b++) {
      const payload = payloads[b];
      if (!payload) continue;
      const g = batch[b];
      for (const poem of payload.poems) {
        if (hits.length >= limit) break;
        if (!g.poemIds.has(poem.id)) continue;
        const hit = makeHit(
          poem,
          0,
          g.poetSlug,
          g.poetName,
          g.bookSlug,
          g.bookTitle,
          '',
          [],
          false,
        );
        if (hit) hits.push(hit);
      }
      if (hits.length >= limit) break;
    }

    workerScope.postMessage({
      type: 'progress',
      requestId,
      scanned: scannedGroups,
      total: totalGroups,
      hits: [...hits],
      done: false,
    });
  }

  if (activeRequestId === requestId) {
    workerScope.postMessage({
      type: 'progress',
      requestId,
      scanned: groups.length || 1,
      total: totalGroups,
      hits,
      done: true,
    });
  }
  return true;
}

async function runDirectChunkScan(
  requestId: number,
  baseUrl: string,
  jobs: ChunkJob[],
  params: DeepSearchQuery,
  effectiveTarget: DeepSearchTarget,
  cleanedQuery: string,
  tokens: string[],
  limit: number,
  signal: AbortSignal,
): Promise<void> {
  const hits: DeepSearchHit[] = [];
  const totalJobs = jobs.length;
  let scannedChunks = 0;

  for (let i = 0; i < totalJobs; i += CHUNK_CONCURRENCY) {
    if (activeRequestId !== requestId || hits.length >= limit) break;

    const batch = jobs.slice(i, i + CHUNK_CONCURRENCY);
    const payloads = await Promise.all(
      batch.map((j) => fetchChunk(baseUrl, j.file, signal)),
    );
    scannedChunks = Math.min(i + batch.length, totalJobs);

    if (activeRequestId !== requestId) return;

    for (let b = 0; b < batch.length; b++) {
      const payload = payloads[b];
      if (!payload) continue;
      const job = batch[b];

      for (const poem of payload.poems) {
        if (hits.length >= limit) break;
        const hit = evaluatePoemMatch(
          poem,
          job.poetSlug,
          job.poetName,
          job.bookSlug,
          job.bookTitle,
          params,
          effectiveTarget,
          cleanedQuery,
          tokens,
        );
        if (hit) hits.push(hit);
      }
      if (hits.length >= limit) break;
    }

    workerScope.postMessage({
      type: 'progress',
      requestId,
      scanned: scannedChunks,
      total: totalJobs,
      hits: [...hits],
      done: false,
    });
  }

  if (activeRequestId === requestId) {
    workerScope.postMessage({
      type: 'progress',
      requestId,
      scanned: scannedChunks,
      total: totalJobs,
      hits,
      done: true,
    });
  }
}

async function runTwoStageShardSearch(
  requestId: number,
  baseUrl: string,
  manifest: CorpusManifest,
  shardJobsInput: ShardJob[],
  params: DeepSearchQuery,
  effectiveTarget: DeepSearchTarget,
  cleanedQuery: string,
  tokens: string[],
  limit: number,
  signal: AbortSignal,
): Promise<void> {
  const hasFacetFilters = Boolean(params.form || params.meter || params.theme);
  let eligiblePoemIds: Set<string> | null = null;
  let shardJobs = shardJobsInput;

  // If facets are active, use meta_index to skip non-matching poets and poems before Stage 2
  if (hasFacetFilters) {
    const metaReady = await ensureMetaIndexLoaded(baseUrl);
    if (activeRequestId !== requestId) return;

    if (metaReady) {
      const targetFormIdx = params.form ? metaForms.indexOf(params.form) : -2;
      const targetMeterIdx = params.meter ? metaMeters.indexOf(params.meter) : -2;
      const targetThemeIdx = params.theme ? metaThemes.indexOf(params.theme) : -2;

      if (
        (params.form && targetFormIdx === -1) ||
        (params.meter && targetMeterIdx === -1) ||
        (params.theme && targetThemeIdx === -1)
      ) {
        workerScope.postMessage({
          type: 'progress',
          requestId,
          scanned: 1,
          total: 1,
          hits: [],
          done: true,
        });
        return;
      }

      const targetThemeBit = targetThemeIdx >= 0 ? 1 << targetThemeIdx : 0;
      const eligibleIds = new Set<string>();
      const eligiblePoetIndices = new Set<number>();

      for (let i = 0; i < metaItems.length; i++) {
        const [poemId, pi, , , fi, mi, tm] = metaItems[i];
        if (targetFormIdx >= 0 && fi !== targetFormIdx) continue;
        if (targetMeterIdx >= 0 && mi !== targetMeterIdx) continue;
        if (targetThemeBit && (tm & targetThemeBit) === 0) continue;
        eligibleIds.add(poemId);
        eligiblePoetIndices.add(pi);
      }

      if (eligibleIds.size === 0) {
        workerScope.postMessage({
          type: 'progress',
          requestId,
          scanned: 1,
          total: 1,
          hits: [],
          done: true,
        });
        return;
      }

      eligiblePoemIds = eligibleIds;
      const eligiblePoetSlugs = new Set<string>();
      for (const pi of eligiblePoetIndices) {
        const p = manifest.poets[pi];
        if (p) eligiblePoetSlugs.add(p.slug);
      }
      shardJobs = shardJobsInput.filter((j) => eligiblePoetSlugs.has(j.poetSlug));
    }
  }

  const prepPhrase = effectiveTarget === 'phrase' ? prepareSearchNeedle(cleanedQuery) : null;
  const prepTokens = tokens.map(prepareSearchNeedle);

  const hits: DeepSearchHit[] = [];
  const totalShards = shardJobs.length;
  let scannedShards = 0;

  let jobIndex = 0;
  let lastProgressAt = 0;

  while (jobIndex < totalShards && hits.length < limit) {
    if (activeRequestId !== requestId) return;

    const chunkGroupMap = new Map<string, CandidateChunkGroup>();

    const collectShardMatches = (shardPayload: PoetSearchShardPayload, job: ShardJob) => {
      const items = shardPayload.items;
      for (let k = 0; k < items.length; k++) {
        const [poemId, bookSlug, file, titleNorm, textNorm] = items[k];
        if (params.bookSlug && bookSlug !== params.bookSlug) continue;
        if (eligiblePoemIds && !eligiblePoemIds.has(poemId)) continue;

        let preMatched = false;
        if (prepPhrase) {
          preMatched = fastMatchPreNormalized(textNorm, prepPhrase);
        } else if (effectiveTarget === 'couplet') {
          preMatched = true;
          for (let t = 0; t < prepTokens.length; t++) {
            if (!fastMatchPreNormalized(textNorm, prepTokens[t])) {
              preMatched = false;
              break;
            }
          }
        } else {
          preMatched = true;
          for (let t = 0; t < prepTokens.length; t++) {
            const prep = prepTokens[t];
            if (
              !fastMatchPreNormalized(titleNorm, prep) &&
              !fastMatchPreNormalized(textNorm, prep)
            ) {
              preMatched = false;
              break;
            }
          }
        }

        if (!preMatched) continue;

        const fullFile = `poets/${job.poetSlug}/${file}`;
        let group = chunkGroupMap.get(fullFile);
        if (!group) {
          group = {
            poetSlug: job.poetSlug,
            poetName: job.poetName,
            bookTitleMap: job.bookTitleMap,
            file: fullFile,
            candidateIds: new Set(),
            bookSlugById: new Map(),
          };
          chunkGroupMap.set(fullFile, group);
        }
        group.candidateIds.add(poemId);
        group.bookSlugById.set(poemId, bookSlug);
      }
    };

    // Process cached shards synchronously until we either gather enough chunks or hit uncached shards
    let cachedProcessed = 0;
    while (
      jobIndex < totalShards &&
      searchShardCache.has(shardJobs[jobIndex].shard) &&
      cachedProcessed < 48 &&
      chunkGroupMap.size < 32
    ) {
      const job = shardJobs[jobIndex++];
      const payload = searchShardCache.get(job.shard);
      if (payload?.items) {
        collectShardMatches(payload, job);
      }
      cachedProcessed++;
      scannedShards++;
    }

    // If we hit uncached shards and still haven't queued chunks, fetch a concurrent batch
    if (jobIndex < totalShards && chunkGroupMap.size === 0 && !searchShardCache.has(shardJobs[jobIndex].shard)) {
      const batch: ShardJob[] = [];
      while (jobIndex < totalShards && batch.length < SHARD_CONCURRENCY) {
        const j = shardJobs[jobIndex++];
        if (searchShardCache.has(j.shard)) {
          const p = searchShardCache.get(j.shard);
          if (p?.items) collectShardMatches(p, j);
          scannedShards++;
        } else {
          batch.push(j);
        }
      }
      if (batch.length > 0) {
        const shardPayloads = await Promise.all(
          batch.map((job) => fetchSearchShard(baseUrl, job.shard, signal)),
        );
        scannedShards += batch.length;
        if (activeRequestId !== requestId) return;

        for (let b = 0; b < batch.length; b++) {
          const payload = shardPayloads[b];
          if (payload?.items) {
            collectShardMatches(payload, batch[b]);
          }
        }
      }
    }

    // Stage 2: verify candidate poems in their full chunk files
    if (chunkGroupMap.size > 0) {
      const candidateGroups = Array.from(chunkGroupMap.values());
      for (let c = 0; c < candidateGroups.length; c += CHUNK_CONCURRENCY) {
        if (activeRequestId !== requestId || hits.length >= limit) break;

        const chunkBatch = candidateGroups.slice(c, c + CHUNK_CONCURRENCY);
        const chunkPayloads = await Promise.all(
          chunkBatch.map((g) => fetchChunk(baseUrl, g.file, signal)),
        );

        if (activeRequestId !== requestId) return;

        for (let gIdx = 0; gIdx < chunkBatch.length; gIdx++) {
          const payload = chunkPayloads[gIdx];
          if (!payload) continue;
          const group = chunkBatch[gIdx];

          for (const poem of payload.poems) {
            if (hits.length >= limit) break;
            if (!group.candidateIds.has(poem.id)) continue;

            const bSlug = group.bookSlugById.get(poem.id) ?? payload.book;
            const bTitle = group.bookTitleMap.get(bSlug) ?? payload.title ?? bSlug;
            const hit = evaluatePoemMatch(
              poem,
              group.poetSlug,
              group.poetName,
              bSlug,
              bTitle,
              params,
              effectiveTarget,
              cleanedQuery,
              tokens,
            );
            if (hit) hits.push(hit);
          }
          if (hits.length >= limit) break;
        }
      }
    }

    if (activeRequestId !== requestId) return;

    const now = Date.now();
    if (now - lastProgressAt >= 80 || hits.length >= limit || scannedShards >= totalShards) {
      lastProgressAt = now;
      workerScope.postMessage({
        type: 'progress',
        requestId,
        scanned: scannedShards,
        total: totalShards,
        hits: [...hits],
        done: false,
      });
    } else if (cachedProcessed > 0) {
      // Yield briefly so cancel messages can preempt tight cached loops
      await Promise.resolve();
    }
  }

  if (activeRequestId === requestId) {
    workerScope.postMessage({
      type: 'progress',
      requestId,
      scanned: scannedShards,
      total: totalShards,
      hits,
      done: true,
    });
  }
}

workerScope.onmessage = async (event: MessageEvent<WorkerInbound>) => {
  const msg = event.data;
  if (msg.type === 'init') {
    void ensureMetaIndexLoaded(msg.baseUrl);
    return;
  }

  if (msg.type === 'cancel') {
    activeRequestId = msg.requestId;
    activeAbortController?.abort();
    activeAbortController = null;
    return;
  }

  if (msg.type !== 'search') return;

  const { requestId, baseUrl, manifest, params } = msg;
  activeRequestId = requestId;
  activeAbortController?.abort();
  const abortController = new AbortController();
  activeAbortController = abortController;

  const rawQuery = params.query.trim();
  const isQuoted = rawQuery.startsWith('"') && rawQuery.endsWith('"') && rawQuery.length > 2;
  const effectiveTarget = isQuoted ? 'phrase' : params.target;
  const cleanedQuery = normalizePersian(isQuoted ? rawQuery.slice(1, -1) : rawQuery);
  const tokens = cleanedQuery
    ? cleanedQuery.replace(/\u200c/g, ' ').split(' ').filter(Boolean)
    : [];
  const limit = params.limit ?? 80;

  // Fast path via meta_index for facet-only and rhyme searches
  if (!cleanedQuery || effectiveTarget === 'rhyme') {
    const handled = await runMetaIndexFastPath(
      requestId,
      baseUrl,
      manifest,
      params,
      effectiveTarget,
      tokens,
      limit,
      abortController.signal,
    );
    if (handled || activeRequestId !== requestId) return;
  }

  const targetPoetsRaw = params.poetSlug
    ? manifest.poets.filter((p) => p.slug === params.poetSlug)
    : [...manifest.poets].sort(
        (a, b) => getPoetSearchPriority(a.slug) - getPoetSearchPriority(b.slug),
      );

  const chunkJobs: ChunkJob[] = [];
  const shardJobs: ShardJob[] = [];
  let allPoetsHaveShards = targetPoetsRaw.length > 0;

  for (const poet of targetPoetsRaw) {
    const bookTitleMap = new Map<string, string>();
    for (const book of poet.books) {
      bookTitleMap.set(book.slug, book.title);
    }

    const shards = poet.search_shards ?? [];
    if (!shards.length) {
      allPoetsHaveShards = false;
    } else {
      for (const shard of shards) {
        shardJobs.push({
          poetSlug: poet.slug,
          poetName: poet.name,
          bookTitleMap,
          shard,
        });
      }
    }

    const books = params.bookSlug
      ? poet.books.filter((b) => b.slug === params.bookSlug)
      : poet.books;
    for (const book of books) {
      for (const ch of book.chunks) {
        chunkJobs.push({
          poetSlug: poet.slug,
          poetName: poet.name,
          bookSlug: book.slug,
          bookTitle: book.title,
          file: ch.file,
        });
      }
    }
  }

  const canUseTwoStagePrefilter =
    allPoetsHaveShards &&
    Boolean(cleanedQuery) &&
    (effectiveTarget === 'couplet' ||
      effectiveTarget === 'poem' ||
      effectiveTarget === 'phrase') &&
    !(params.bookSlug && chunkJobs.length <= 4);

  if (canUseTwoStagePrefilter) {
    await runTwoStageShardSearch(
      requestId,
      baseUrl,
      manifest,
      shardJobs,
      params,
      effectiveTarget,
      cleanedQuery,
      tokens,
      limit,
      abortController.signal,
    );
    return;
  }

  await runDirectChunkScan(
    requestId,
    baseUrl,
    chunkJobs,
    params,
    effectiveTarget,
    cleanedQuery,
    tokens,
    limit,
    abortController.signal,
  );
};
