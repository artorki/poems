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
  includesRawLoose,
  matchesPreNormalizedFast,
} from '../utils/searchMatch';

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

type WorkerInbound = DeepSearchRunMessage | DeepSearchCancelMessage;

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

const workerScope = self as unknown as WorkerScope;

const FETCH_BATCH_SIZE = 16;
const MAX_CHUNK_CACHE = 160;
const MAX_SEARCH_SHARD_CACHE = 750;

let activeRequestId = 0;
let activeAbortController: AbortController | null = null;
const chunkCache = new Map<string, BookChunkPayload>();
const searchShardCache = new Map<string, PoetSearchShardPayload>();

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
    searchShardCache.delete(shard);
    searchShardCache.set(shard, cached);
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
      const matched = isPhrase
        ? includesRawLoose(m1, cleanedQuery) ||
          includesRawLoose(m2, cleanedQuery) ||
          includesRawLoose(`${m1} ${m2}`, cleanedQuery)
        : tokens.every((tok) => includesRawLoose(m1, tok) || includesRawLoose(m2, tok));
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

  // Poem-level co-occurrence
  const segments = [
    poem.title,
    ...poem.couplets.flatMap(([a, b]) => [a, b]).filter(Boolean),
  ];
  if (!tokens.every((tok) => segments.some((seg) => includesRawLoose(seg, tok)))) {
    return null;
  }

  let bestIdx = 0;
  let bestScore = 0;
  for (let ci = 0; ci < poem.couplets.length; ci++) {
    const [cm1, cm2] = poem.couplets[ci];
    let score = 0;
    for (const tok of tokens) {
      if (includesRawLoose(cm1, tok) || includesRawLoose(cm2, tok)) {
        score++;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestIdx = ci;
      if (score === tokens.length) break;
    }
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

  for (let i = 0; i < totalJobs; i += FETCH_BATCH_SIZE) {
    if (activeRequestId !== requestId || hits.length >= limit) break;

    const batch = jobs.slice(i, i + FETCH_BATCH_SIZE);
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
  shardJobs: ShardJob[],
  params: DeepSearchQuery,
  effectiveTarget: DeepSearchTarget,
  cleanedQuery: string,
  tokens: string[],
  limit: number,
  signal: AbortSignal,
): Promise<void> {
  const hits: DeepSearchHit[] = [];
  const totalShards = shardJobs.length;
  let scannedShards = 0;

  for (let i = 0; i < totalShards; i += FETCH_BATCH_SIZE) {
    if (activeRequestId !== requestId || hits.length >= limit) break;

    const batch = shardJobs.slice(i, i + FETCH_BATCH_SIZE);
    const shardPayloads = await Promise.all(
      batch.map((job) => fetchSearchShard(baseUrl, job.shard, signal)),
    );
    scannedShards = Math.min(i + batch.length, totalShards);

    if (activeRequestId !== requestId) return;

    // Stage 1: collect exact (poemId, book, file) candidates grouped by full poet chunk file
    const chunkGroupMap = new Map<string, CandidateChunkGroup>();

    for (let b = 0; b < batch.length; b++) {
      const shardPayload = shardPayloads[b];
      if (!shardPayload?.items) continue;
      const job = batch[b];

      for (let k = 0; k < shardPayload.items.length; k++) {
        const [poemId, bookSlug, file, titleNorm, textNorm] = shardPayload.items[k];
        if (params.bookSlug && bookSlug !== params.bookSlug) continue;

        let preMatched = false;
        if (effectiveTarget === 'phrase') {
          preMatched = matchesPreNormalizedFast(textNorm, cleanedQuery);
        } else if (effectiveTarget === 'couplet') {
          preMatched = tokens.every((tok) => matchesPreNormalizedFast(textNorm, tok));
        } else {
          preMatched = tokens.every(
            (tok) =>
              matchesPreNormalizedFast(titleNorm, tok) ||
              matchesPreNormalizedFast(textNorm, tok),
          );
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
    }

    // Stage 2: fetch ONLY candidate full poet chunks and verify constraints + facets
    if (chunkGroupMap.size > 0) {
      const candidateGroups = Array.from(chunkGroupMap.values());
      for (let c = 0; c < candidateGroups.length; c += FETCH_BATCH_SIZE) {
        if (activeRequestId !== requestId || hits.length >= limit) break;

        const chunkBatch = candidateGroups.slice(c, c + FETCH_BATCH_SIZE);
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

    workerScope.postMessage({
      type: 'progress',
      requestId,
      scanned: scannedShards,
      total: totalShards,
      hits: [...hits],
      done: false,
    });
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

  const targetPoets = params.poetSlug
    ? manifest.poets.filter((p) => p.slug === params.poetSlug)
    : manifest.poets;

  const chunkJobs: ChunkJob[] = [];
  const shardJobs: ShardJob[] = [];
  let allPoetsHaveShards = targetPoets.length > 0;

  for (const poet of targetPoets) {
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
