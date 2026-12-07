import type {
  GlobalSearchShardPayload,
  GlobalSearchTuple,
  PoetSearchShardPayload,
  SearchResultItem,
} from '../types/corpus';
import { normalizePersian } from '../utils/persian';
import { extractMatchSnippet, includesNormalizedLoose } from '../utils/searchMatch';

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

const GLOBAL_BATCH_SIZE = 8;
const POET_SHARD_BATCH_SIZE = 16;
const MAX_POET_SHARD_CACHE = 250;

let indexedItems: GlobalSearchTuple[] = [];
let indexedNorms: Array<[string, string]> = [];
let titleByPoemId = new Map<string, string>();
let poetNameMap: Record<string, string> = {};
let shardUrls: string[] = [];
let poetShardJobs: PoetShardJob[] = [];
let loaded = false;
let loadingPromise: Promise<void> | null = null;

let activeRequestId = 0;
let activeAbortController: AbortController | null = null;
const poetShardCache = new Map<string, PoetSearchShardPayload>();

async function ensureShardsLoaded(): Promise<void> {
  if (loaded) return;
  if (!shardUrls.length) return;
  if (loadingPromise) return loadingPromise;

  loadingPromise = (async () => {
    const collected: GlobalSearchTuple[] = [];
    const norms: Array<[string, string]> = [];
    const titles = new Map<string, string>();
    let failed = false;

    for (let i = 0; i < shardUrls.length; i += GLOBAL_BATCH_SIZE) {
      const slice = shardUrls.slice(i, i + GLOBAL_BATCH_SIZE);
      const payloads = await Promise.all(
        slice.map(async (url) => {
          try {
            const res = await fetch(url);
            if (!res.ok) {
              failed = true;
              return null;
            }
            return (await res.json()) as GlobalSearchShardPayload;
          } catch {
            failed = true;
            return null;
          }
        }),
      );
      for (const payload of payloads) {
        if (payload?.items) {
          for (const item of payload.items) {
            collected.push(item);
            norms.push([normalizePersian(item[4]), normalizePersian(item[5])]);
            titles.set(item[0], item[4]);
          }
        }
      }
    }
    if (failed && collected.length === 0) {
      loadingPromise = null;
      return;
    }
    indexedItems = collected;
    indexedNorms = norms;
    titleByPoemId = titles;
    loaded = true;
  })().catch(() => {
    loadingPromise = null;
  });

  return loadingPromise;
}

async function fetchPoetShard(
  url: string,
  signal: AbortSignal,
): Promise<PoetSearchShardPayload | null> {
  const cached = poetShardCache.get(url);
  if (cached) {
    // Refresh LRU order
    poetShardCache.delete(url);
    poetShardCache.set(url, cached);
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

function runPhase1Search(
  tokens: string[],
  limit: number,
  seenPoemIds: Set<string>,
): SearchResultItem[] {
  const results: SearchResultItem[] = [];

  for (let i = 0; i < indexedItems.length; i++) {
    const [titleNorm, coupletNorm] = indexedNorms[i];
    const matched = tokens.every(
      (tok) =>
        includesNormalizedLoose(titleNorm, tok) ||
        includesNormalizedLoose(coupletNorm, tok),
    );
    if (!matched) continue;

    const [id, poetSlug, bookSlug, , titleDisplay, firstCoupletDisplay] = indexedItems[i];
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
    if (results.length >= limit) {
      break;
    }
  }

  return results;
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
      const jobs: PoetShardJob[] = [];
      for (const p of msg.poetShards) {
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

    // Preload Phase 1 global index silently so the first query returns <50ms
    void ensureShardsLoaded();
    return;
  }

  if (msg.type === 'cancel') {
    activeRequestId = msg.requestId;
    activeAbortController?.abort();
    activeAbortController = null;
    return;
  }

  if (msg.type === 'query') {
    const { requestId, query, limit = 20 } = msg;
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

    if (!loaded) {
      await ensureShardsLoaded();
    }
    if (activeRequestId !== requestId) return;

    const seenPoemIds = new Set<string>();
    const results = runPhase1Search(tokens, limit, seenPoemIds);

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

    // Phase 1 instant results (<50ms) before streaming Phase 2 full-text matches
    workerScope.postMessage({
      type: 'results',
      requestId,
      items: [...results],
      phase: 1,
      done: false,
    });

    for (let i = 0; i < poetShardJobs.length; i += POET_SHARD_BATCH_SIZE) {
      if (activeRequestId !== requestId || results.length >= limit) break;

      const batch = poetShardJobs.slice(i, i + POET_SHARD_BATCH_SIZE);
      const payloads = await Promise.all(
        batch.map((job) => fetchPoetShard(job.url, abortController.signal)),
      );

      if (activeRequestId !== requestId) return;

      let addedInBatch = 0;
      for (let b = 0; b < batch.length; b++) {
        const payload = payloads[b];
        if (!payload?.items) continue;
        const job = batch[b];

        for (let k = 0; k < payload.items.length; k++) {
          const [id, bookSlug, , titleNorm, textNorm] = payload.items[k];
          if (seenPoemIds.has(id)) continue;

          const matched = tokens.every(
            (tok) =>
              includesNormalizedLoose(titleNorm, tok) ||
              includesNormalizedLoose(textNorm, tok),
          );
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
          addedInBatch++;

          if (results.length >= limit) break;
        }
        if (results.length >= limit) break;
      }

      if (addedInBatch > 0 && results.length < limit && activeRequestId === requestId) {
        workerScope.postMessage({
          type: 'results',
          requestId,
          items: [...results],
          phase: 2,
          done: false,
        });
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
