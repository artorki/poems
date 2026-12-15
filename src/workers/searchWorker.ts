import type {
  GlobalSearchShardPayload,
  GlobalSearchTuple,
  PoetSearchShardPayload,
  SearchResultItem,
} from '../types/corpus';
import { buildDataUrl, resolveAppBaseUrl } from '../utils/baseUrl';
import { normalizePersian } from '../utils/persian';
import {
  extractMatchSnippet,
  fastMatchPreNormalized,
  fastUnifyAlef,
  getPoetSearchPriority,
  prepareSearchNeedle,
  type PreparedSearchNeedle,
} from '../utils/searchMatch';

interface PoetShardInput {
  poetSlug: string;
  poetName: string;
  shards: string[];
}

interface InitMessage {
  type: 'init';
  baseUrl?: string;
  shards: string[];
  poetNames: Record<string, string>;
  poetShards?: PoetShardInput[];
}

interface QueryMessage {
  type: 'query';
  requestId: number;
  query: string;
  limit?: number;
  phase2DelayMs?: number;
}

interface PaginateMessage {
  type: 'paginate';
  requestId: number;
  limit: number;
}

interface CancelMessage {
  type: 'cancel';
  requestId: number;
}

type WorkerInbound = InitMessage | QueryMessage | PaginateMessage | CancelMessage;

interface WorkerScope {
  onmessage: ((event: MessageEvent<WorkerInbound>) => void) | null;
  postMessage: (data: unknown) => void;
}

interface PoetShardJob {
  poetSlug: string;
  poetName: string;
  url: string;
}

interface ActiveQueryState {
  requestId: number;
  limit: number;
  phase: 1 | 2;
  done: boolean;
  totalMatches: number;
  matchesByPoet: Map<string, SearchResultItem[]>;
}

const workerScope = self as unknown as WorkerScope;

const GLOBAL_CONCURRENCY = 24;
const POET_SHARD_CONCURRENCY = 24;
const MAX_POET_SHARD_CACHE = 900;
const MAX_STORED_PER_POET_MANY = 24;
const MAX_STORED_PER_POET_FEW = 120;

let indexedItems: GlobalSearchTuple[] = [];
let indexedNorms: Array<[string, string]> = [];
let titleByPoemId = new Map<string, string>();
let poetNameMap: Record<string, string> = {};
let shardUrls: string[] = [];
let poetShardJobs: PoetShardJob[] = [];
let loaded = false;
let loadingPromise: Promise<void> | null = null;
const globalProgressListeners = new Set<() => void>();

let activeRequestId = 0;
let activeAbortController: AbortController | null = null;
let activeQueryState: ActiveQueryState | null = null;
const poetShardCache = new Map<string, PoetSearchShardPayload>();

function notifyGlobalProgress(): void {
  for (const listener of globalProgressListeners) {
    listener();
  }
}

function startGlobalShardsLoad(): Promise<void> {
  if (loaded) return Promise.resolve();
  if (!shardUrls.length) {
    loaded = true;
    return Promise.resolve();
  }
  if (loadingPromise) return loadingPromise;

  const currentShardUrls = shardUrls;
  // Load global shards in strided order so initial batches span all 280 poets A-Z
  const stride = 8;
  const loadOrder: number[] = [];
  for (let offset = 0; offset < stride; offset++) {
    for (let idx = offset; idx < currentShardUrls.length; idx += stride) {
      loadOrder.push(idx);
    }
  }

  loadingPromise = (async () => {
    let nextPos = 0;
    let failedCount = 0;

    const worker = async () => {
      while (nextPos < loadOrder.length) {
        const idx = loadOrder[nextPos++];
        const url = currentShardUrls[idx];
        try {
          const res = await fetch(url);
          if (!res.ok) {
            failedCount++;
            continue;
          }
          const payload = (await res.json()) as GlobalSearchShardPayload;
          if (currentShardUrls !== shardUrls) return;
          if (payload?.items) {
            for (let k = 0; k < payload.items.length; k++) {
              const item = payload.items[k];
              indexedItems.push(item);
              indexedNorms.push([fastUnifyAlef(item[4]), fastUnifyAlef(item[5])]);
              titleByPoemId.set(item[0], item[4]);
            }
            notifyGlobalProgress();
          }
        } catch {
          failedCount++;
        }
      }
    };

    const workers = Array.from(
      { length: Math.min(GLOBAL_CONCURRENCY, currentShardUrls.length) },
      () => worker(),
    );
    await Promise.all(workers);

    if (currentShardUrls !== shardUrls) return;
    if (failedCount > 0 && indexedItems.length === 0) {
      loadingPromise = null;
      notifyGlobalProgress();
      return;
    }
    loaded = true;
    notifyGlobalProgress();
  })().catch(() => {
    loadingPromise = null;
    notifyGlobalProgress();
  });

  return loadingPromise;
}

async function fetchPoetShard(
  url: string,
  signal: AbortSignal,
): Promise<PoetSearchShardPayload | null> {
  const cached = poetShardCache.get(url);
  if (cached) {
    return cached;
  }

  try {
    const res = await fetch(url, { signal });
    if (!res.ok) return null;
    const data = (await res.json()) as PoetSearchShardPayload;
    if (poetShardCache.size >= MAX_POET_SHARD_CACHE) {
      const oldestKey = poetShardCache.keys().next().value;
      if (oldestKey) poetShardCache.delete(oldestKey);
    }
    poetShardCache.set(url, data);
    return data;
  } catch {
    return null;
  }
}

function recordMatchedItem(
  state: ActiveQueryState,
  item: SearchResultItem,
): void {
  state.totalMatches += 1;
  let bucket = state.matchesByPoet.get(item.poetSlug);
  if (!bucket) {
    bucket = [];
    state.matchesByPoet.set(item.poetSlug, bucket);
  }
  const maxPerPoet =
    state.matchesByPoet.size <= 15 ? MAX_STORED_PER_POET_FEW : MAX_STORED_PER_POET_MANY;
  if (bucket.length < maxPerPoet) {
    bucket.push(item);
  }
}

function buildDiversePage(
  state: ActiveQueryState,
  limit: number,
): { items: SearchResultItem[]; hasMore: boolean } {
  const poetSlugs = Array.from(state.matchesByPoet.keys()).sort((a, b) => {
    const pa = getPoetSearchPriority(a);
    const pb = getPoetSearchPriority(b);
    if (pa !== pb) return pa - pb;
    return a.localeCompare(b);
  });

  let totalStored = 0;
  for (const slug of poetSlugs) {
    totalStored += state.matchesByPoet.get(slug)!.length;
  }

  const items: SearchResultItem[] = [];
  let round = 0;
  while (items.length < limit) {
    let addedInRound = false;
    for (let i = 0; i < poetSlugs.length && items.length < limit; i++) {
      const list = state.matchesByPoet.get(poetSlugs[i])!;
      if (round < list.length) {
        items.push(list[round]);
        addedInRound = true;
      }
    }
    if (!addedInRound) break;
    round++;
  }

  return {
    items,
    hasMore: items.length < totalStored,
  };
}

function postQueryResults(state: ActiveQueryState): void {
  if (activeRequestId !== state.requestId) return;
  const { items, hasMore } = buildDiversePage(state, state.limit);
  workerScope.postMessage({
    type: 'results',
    requestId: state.requestId,
    items,
    phase: state.phase,
    done: state.done,
    totalMatches: state.totalMatches,
    matchedPoetCount: state.matchesByPoet.size,
    hasMore,
  });
}

function scanGlobalRange(
  startIdx: number,
  endIdx: number,
  prepTokens: PreparedSearchNeedle[],
  seenPoemIds: Set<string>,
  state: ActiveQueryState,
): number {
  let added = 0;
  for (let i = startIdx; i < endIdx; i++) {
    const [titleNorm, coupletNorm] = indexedNorms[i];
    let matched = true;
    for (let t = 0; t < prepTokens.length; t++) {
      const prep = prepTokens[t];
      if (!fastMatchPreNormalized(titleNorm, prep) && !fastMatchPreNormalized(coupletNorm, prep)) {
        matched = false;
        break;
      }
    }
    if (!matched) continue;

    const [id, poetSlug, bookSlug, , titleDisplay, firstCoupletDisplay] = indexedItems[i];
    if (seenPoemIds.has(id)) continue;
    seenPoemIds.add(id);
    recordMatchedItem(state, {
      kind: 'poem',
      poetSlug,
      poetName: poetNameMap[poetSlug] ?? poetSlug,
      bookSlug,
      poemId: id,
      title: titleDisplay,
      subtitle: firstCoupletDisplay,
    });
    added++;
  }
  return added;
}

function delayWithSignal(ms: number, signal: AbortSignal): Promise<boolean> {
  if (ms <= 0) return Promise.resolve(!signal.aborted);
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function yieldToMacrotask(signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve(!signal.aborted);
    }, 0);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function scanPoetPayload(
  payload: PoetSearchShardPayload,
  job: PoetShardJob,
  prepTokens: PreparedSearchNeedle[],
  tokens: string[],
  seenPoemIds: Set<string>,
  state: ActiveQueryState,
): number {
  let added = 0;
  const items = payload.items;
  for (let k = 0; k < items.length; k++) {
    const [id, bookSlug, , titleNorm, textNorm] = items[k];
    if (seenPoemIds.has(id)) continue;

    let matched = true;
    for (let t = 0; t < prepTokens.length; t++) {
      const prep = prepTokens[t];
      if (!fastMatchPreNormalized(titleNorm, prep) && !fastMatchPreNormalized(textNorm, prep)) {
        matched = false;
        break;
      }
    }
    if (!matched) continue;

    seenPoemIds.add(id);
    recordMatchedItem(state, {
      kind: 'poem',
      poetSlug: job.poetSlug,
      poetName: job.poetName,
      bookSlug,
      poemId: id,
      title: titleByPoemId.get(id) ?? titleNorm,
      subtitle: extractMatchSnippet(textNorm, tokens),
    });
    added++;
  }
  return added;
}

workerScope.onmessage = async (event: MessageEvent<WorkerInbound>) => {
  const msg = event.data;
  if (msg.type === 'init') {
    const resolvedBase = msg.baseUrl || resolveAppBaseUrl();
    const nextUrls = msg.shards.map((s) => buildDataUrl(s, resolvedBase));
    const urlsChanged =
      nextUrls.length !== shardUrls.length ||
      nextUrls.some((u, idx) => u !== shardUrls[idx]);
    poetNameMap = msg.poetNames;

    if (msg.poetShards) {
      const sortedPoets = [...msg.poetShards].sort(
        (a, b) => getPoetSearchPriority(a.poetSlug) - getPoetSearchPriority(b.poetSlug),
      );
      const jobs: PoetShardJob[] = [];
      let maxShards = 0;
      for (const p of sortedPoets) {
        if (p.shards.length > maxShards) maxShards = p.shards.length;
      }
      // Interleave 1st shard of all 280 poets first, then 2nd shards, etc.
      for (let shardIdx = 0; shardIdx < maxShards; shardIdx++) {
        for (const p of sortedPoets) {
          if (shardIdx < p.shards.length) {
            jobs.push({
              poetSlug: p.poetSlug,
              poetName: p.poetName,
              url: buildDataUrl(p.shards[shardIdx], resolvedBase),
            });
          }
        }
      }
      poetShardJobs = jobs;
    }

    if (urlsChanged) {
      shardUrls = nextUrls;
      indexedItems = [];
      indexedNorms = [];
      titleByPoemId = new Map();
      loaded = false;
      loadingPromise = null;
    }

    // Preload Phase 1 global index silently
    void startGlobalShardsLoad();
    return;
  }

  if (msg.type === 'cancel') {
    activeRequestId = msg.requestId;
    activeAbortController?.abort();
    activeAbortController = null;
    activeQueryState = null;
    return;
  }

  if (msg.type === 'paginate') {
    if (activeQueryState && activeQueryState.requestId === msg.requestId) {
      activeQueryState.limit = Math.max(activeQueryState.limit, msg.limit);
      postQueryResults(activeQueryState);
    }
    return;
  }

  if (msg.type === 'query') {
    const { requestId, query, limit = 20, phase2DelayMs = 160 } = msg;
    activeRequestId = requestId;
    activeAbortController?.abort();
    const abortController = new AbortController();
    activeAbortController = abortController;

    const norm = normalizePersian(query);
    if (!norm) {
      activeQueryState = null;
      workerScope.postMessage({
        type: 'results',
        requestId,
        items: [],
        phase: 1,
        done: true,
        totalMatches: 0,
        matchedPoetCount: 0,
        hasMore: false,
      });
      return;
    }

    const tokens = norm.split(' ').filter(Boolean);
    const prepTokens = tokens.map(prepareSearchNeedle);
    const seenPoemIds = new Set<string>();
    const state: ActiveQueryState = {
      requestId,
      limit,
      phase: 1,
      done: false,
      totalMatches: 0,
      matchesByPoet: new Map(),
    };
    activeQueryState = state;

    if (!loaded) {
      const loadPromise = startGlobalShardsLoad();
      let cursor = 0;
      let lastPostedTotal = -1;

      const scanAvailable = () => {
        const len = indexedItems.length;
        if (len > cursor) {
          scanGlobalRange(cursor, len, prepTokens, seenPoemIds, state);
          cursor = len;
          if (state.totalMatches > lastPostedTotal && activeRequestId === requestId) {
            lastPostedTotal = state.totalMatches;
            postQueryResults(state);
          }
        }
      };

      // Scan anything already in memory immediately
      scanAvailable();

      // Wait until ALL 104 global shards across all 280 poets are loaded & scanned
      await new Promise<void>((resolve) => {
        const onProgress = () => {
          if (activeRequestId !== requestId || abortController.signal.aborted) {
            cleanup();
            resolve();
            return;
          }
          scanAvailable();
          if (loaded) {
            cleanup();
            resolve();
          }
        };
        const onAbort = () => {
          cleanup();
          resolve();
        };
        const cleanup = () => {
          globalProgressListeners.delete(onProgress);
          abortController.signal.removeEventListener('abort', onAbort);
        };
        if (loaded) {
          scanAvailable();
          resolve();
          return;
        }
        globalProgressListeners.add(onProgress);
        abortController.signal.addEventListener('abort', onAbort, { once: true });
        void loadPromise.then(() => {
          scanAvailable();
          cleanup();
          resolve();
        });
      });
    } else {
      scanGlobalRange(0, indexedItems.length, prepTokens, seenPoemIds, state);
    }

    if (activeRequestId !== requestId) return;

    // Always run Phase 2 across all 738 poet shards (280 poets) for queries >= 2 chars
    // so full-text matches beyond first couplets and accurate corpus counts are never skipped.
    const shouldRunPhase2 =
      query.trim().length >= 2 && poetShardJobs.length > 0;

    if (!shouldRunPhase2) {
      state.done = true;
      postQueryResults(state);
      return;
    }

    // Stream Phase 1 results immediately while preparing Phase 2 full-corpus scan
    postQueryResults(state);

    // Debounce Phase 2 full-corpus scan so fast typing does not thrash 738 shards mid-word
    const proceed = await delayWithSignal(phase2DelayMs, abortController.signal);
    if (!proceed || activeRequestId !== requestId) return;

    state.phase = 2;
    let jobIndex = 0;
    let lastEmittedTotal = state.totalMatches;

    // Scan ALL 738 shards across ALL 280 poets without stopping early
    while (jobIndex < poetShardJobs.length) {
      if (activeRequestId !== requestId) return;

      let cachedRun = 0;
      while (
        jobIndex < poetShardJobs.length &&
        poetShardCache.has(poetShardJobs[jobIndex].url)
      ) {
        const job = poetShardJobs[jobIndex++];
        const payload = poetShardCache.get(job.url)!;
        scanPoetPayload(payload, job, prepTokens, tokens, seenPoemIds, state);
        cachedRun++;
        if (cachedRun >= 48) break;
      }

      if (state.totalMatches > lastEmittedTotal && activeRequestId === requestId) {
        lastEmittedTotal = state.totalMatches;
        postQueryResults(state);
      }

      if (jobIndex >= poetShardJobs.length) break;

      if (!poetShardCache.has(poetShardJobs[jobIndex].url)) {
        const batch: PoetShardJob[] = [];
        while (jobIndex < poetShardJobs.length && batch.length < POET_SHARD_CONCURRENCY) {
          const j = poetShardJobs[jobIndex++];
          if (poetShardCache.has(j.url)) {
            scanPoetPayload(poetShardCache.get(j.url)!, j, prepTokens, tokens, seenPoemIds, state);
          } else {
            batch.push(j);
          }
        }
        if (batch.length > 0) {
          const payloads = await Promise.all(
            batch.map((job) => fetchPoetShard(job.url, abortController.signal)),
          );
          if (activeRequestId !== requestId) return;
          for (let b = 0; b < batch.length; b++) {
            const payload = payloads[b];
            if (!payload?.items) continue;
            scanPoetPayload(payload, batch[b], prepTokens, tokens, seenPoemIds, state);
          }
          if (state.totalMatches > lastEmittedTotal && activeRequestId === requestId) {
            lastEmittedTotal = state.totalMatches;
            postQueryResults(state);
          }
        }
      } else {
        const cont = await yieldToMacrotask(abortController.signal);
        if (!cont) return;
      }
    }

    if (activeRequestId === requestId) {
      state.done = true;
      postQueryResults(state);
    }
  }
};
