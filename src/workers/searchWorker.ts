import type {
  GlobalSearchShardPayload,
  GlobalSearchTuple,
  PoetSearchShardPayload,
  SearchResultItem,
} from '../types/corpus';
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
  baseUrl: string;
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

interface CancelMessage {
  type: 'cancel';
  requestId: number;
}

type WorkerInbound = InitMessage | QueryMessage | CancelMessage;

interface WorkerScope {
  onmessage: ((event: MessageEvent<WorkerInbound>) => void) | null;
  postMessage: (data: unknown) => void;
}

interface PoetShardJob {
  poetSlug: string;
  poetName: string;
  url: string;
}

const workerScope = self as unknown as WorkerScope;

const GLOBAL_CONCURRENCY = 24;
const POET_SHARD_CONCURRENCY = 24;
const MAX_POET_SHARD_CACHE = 900;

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
  loadingPromise = (async () => {
    let nextIdx = 0;
    let failedCount = 0;

    const worker = async () => {
      while (nextIdx < currentShardUrls.length) {
        const idx = nextIdx++;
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

function scanGlobalRange(
  startIdx: number,
  endIdx: number,
  prepTokens: PreparedSearchNeedle[],
  limit: number,
  seenPoemIds: Set<string>,
  results: SearchResultItem[],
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
    results.push({
      kind: 'poem',
      poetSlug,
      poetName: poetNameMap[poetSlug] ?? poetSlug,
      bookSlug,
      poemId: id,
      title: titleDisplay,
      subtitle: firstCoupletDisplay,
    });
    added++;
    if (results.length >= limit) {
      break;
    }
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

function scanPoetPayload(
  payload: PoetSearchShardPayload,
  job: PoetShardJob,
  prepTokens: PreparedSearchNeedle[],
  tokens: string[],
  limit: number,
  seenPoemIds: Set<string>,
  results: SearchResultItem[],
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
    results.push({
      kind: 'poem',
      poetSlug: job.poetSlug,
      poetName: job.poetName,
      bookSlug,
      poemId: id,
      title: titleByPoemId.get(id) ?? titleNorm,
      subtitle: extractMatchSnippet(textNorm, tokens),
    });
    added++;

    if (results.length >= limit) break;
  }
  return added;
}

workerScope.onmessage = async (event: MessageEvent<WorkerInbound>) => {
  const msg = event.data;
  if (msg.type === 'init') {
    const nextUrls = msg.shards.map((s) => new URL(`data/${s}`, msg.baseUrl).toString());
    const urlsChanged =
      nextUrls.length !== shardUrls.length ||
      nextUrls.some((u, idx) => u !== shardUrls[idx]);
    poetNameMap = msg.poetNames;

    if (msg.poetShards) {
      const sortedPoets = [...msg.poetShards].sort(
        (a, b) => getPoetSearchPriority(a.poetSlug) - getPoetSearchPriority(b.poetSlug),
      );
      const jobs: PoetShardJob[] = [];
      for (const p of sortedPoets) {
        for (const s of p.shards) {
          jobs.push({
            poetSlug: p.poetSlug,
            poetName: p.poetName,
            url: new URL(`data/${s}`, msg.baseUrl).toString(),
          });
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
      workerScope.postMessage({
        type: 'results',
        requestId,
        items: [],
        phase: 1,
        done: true,
      });
      return;
    }

    const tokens = norm.split(' ').filter(Boolean);
    const prepTokens = tokens.map(prepareSearchNeedle);
    const seenPoemIds = new Set<string>();
    const results: SearchResultItem[] = [];

    if (!loaded) {
      const loadPromise = startGlobalShardsLoad();
      let cursor = 0;
      let lastPostedCount = -1;

      const scanAvailable = () => {
        const len = indexedItems.length;
        if (len > cursor && results.length < limit) {
          scanGlobalRange(cursor, len, prepTokens, limit, seenPoemIds, results);
          cursor = len;
          if (results.length > lastPostedCount && activeRequestId === requestId) {
            lastPostedCount = results.length;
            workerScope.postMessage({
              type: 'results',
              requestId,
              items: [...results],
              phase: 1,
              done: false,
            });
          }
        }
      };

      // Scan anything already in memory immediately
      scanAvailable();

      if (results.length < limit) {
        await new Promise<void>((resolve) => {
          const onProgress = () => {
            if (activeRequestId !== requestId || abortController.signal.aborted) {
              cleanup();
              resolve();
              return;
            }
            scanAvailable();
            if (loaded || results.length >= limit) {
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
          globalProgressListeners.add(onProgress);
          abortController.signal.addEventListener('abort', onAbort, { once: true });
          void loadPromise.then(onProgress);
        });
      }
    } else {
      scanGlobalRange(0, indexedItems.length, prepTokens, limit, seenPoemIds, results);
    }

    if (activeRequestId !== requestId) return;

    const shouldRunPhase2 =
      query.trim().length >= 2 &&
      results.length < limit &&
      poetShardJobs.length > 0;

    if (!shouldRunPhase2) {
      workerScope.postMessage({
        type: 'results',
        requestId,
        items: results,
        phase: 1,
        done: true,
      });
      return;
    }

    // Stream Phase 1 results immediately
    workerScope.postMessage({
      type: 'results',
      requestId,
      items: [...results],
      phase: 1,
      done: false,
    });

    // Debounce Phase 2 full-corpus scan so fast typing does not thrash 738 shards mid-word
    const proceed = await delayWithSignal(phase2DelayMs, abortController.signal);
    if (!proceed || activeRequestId !== requestId) return;

    // Fast path: scan already-cached poet shards synchronously in priority order first
    let jobIndex = 0;
    let lastEmittedLen = results.length;

    while (jobIndex < poetShardJobs.length && results.length < limit) {
      if (activeRequestId !== requestId) return;

      // Process contiguous cached shards without async overhead
      let cachedRun = 0;
      while (
        jobIndex < poetShardJobs.length &&
        results.length < limit &&
        poetShardCache.has(poetShardJobs[jobIndex].url)
      ) {
        const job = poetShardJobs[jobIndex++];
        const payload = poetShardCache.get(job.url)!;
        scanPoetPayload(payload, job, prepTokens, tokens, limit, seenPoemIds, results);
        cachedRun++;
        if (cachedRun >= 48) break;
      }

      if (results.length > lastEmittedLen && results.length < limit && activeRequestId === requestId) {
        lastEmittedLen = results.length;
        workerScope.postMessage({
          type: 'results',
          requestId,
          items: [...results],
          phase: 2,
          done: false,
        });
      }

      if (jobIndex >= poetShardJobs.length || results.length >= limit) break;

      // If next shards are uncached, fetch a concurrent batch
      if (!poetShardCache.has(poetShardJobs[jobIndex].url)) {
        const batch: PoetShardJob[] = [];
        while (jobIndex < poetShardJobs.length && batch.length < POET_SHARD_CONCURRENCY) {
          const j = poetShardJobs[jobIndex++];
          if (poetShardCache.has(j.url)) {
            scanPoetPayload(poetShardCache.get(j.url)!, j, prepTokens, tokens, limit, seenPoemIds, results);
          } else {
            batch.push(j);
          }
        }
        if (batch.length > 0 && results.length < limit) {
          const payloads = await Promise.all(
            batch.map((job) => fetchPoetShard(job.url, abortController.signal)),
          );
          if (activeRequestId !== requestId) return;
          for (let b = 0; b < batch.length; b++) {
            const payload = payloads[b];
            if (!payload?.items) continue;
            scanPoetPayload(payload, batch[b], prepTokens, tokens, limit, seenPoemIds, results);
            if (results.length >= limit) break;
          }
          if (results.length > lastEmittedLen && results.length < limit && activeRequestId === requestId) {
            lastEmittedLen = results.length;
            workerScope.postMessage({
              type: 'results',
              requestId,
              items: [...results],
              phase: 2,
              done: false,
            });
          }
        }
      } else {
        // Yield briefly between large synchronous cached blocks so cancel messages can preempt
        await Promise.resolve();
      }
    }

    if (activeRequestId === requestId) {
      workerScope.postMessage({
        type: 'results',
        requestId,
        items: results,
        phase: 2,
        done: true,
      });
    }
  }
};
