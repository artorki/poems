import type { GlobalSearchShardPayload, GlobalSearchTuple, SearchResultItem } from '../types/corpus';

interface InitMessage {
  type: 'init';
  baseUrl: string;
  shards: string[];
  poetNames: Record<string, string>;
}

interface QueryMessage {
  type: 'query';
  requestId: number;
  query: string;
  limit?: number;
}

type WorkerInbound = InitMessage | QueryMessage;

interface WorkerScope {
  onmessage: ((event: MessageEvent<WorkerInbound>) => void) | null;
  postMessage: (data: unknown) => void;
}

const workerScope = self as unknown as WorkerScope;

let indexedItems: GlobalSearchTuple[] = [];
let poetNameMap: Record<string, string> = {};
let shardUrls: string[] = [];
let loaded = false;
let loadingPromise: Promise<void> | null = null;

function normalizeForSearch(text: string): string {
  return text
    .replace(/[\u064b-\u065f\u0670\u06d6-\u06ed\u0640]/g, '')
    .replace(/[يیىئ]/g, 'ی')
    .replace(/[كک]/g, 'ک')
    .replace(/[ةۀ]/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/[آأإٱ]/g, 'ا')
    .replace(/\u200c+/g, '\u200c')
    .replace(/\s*\u200c\s*/g, '\u200c')
    .replace(/[.,،؛:؟!«»"'()[\]{}\-—–…□*•·/\\]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function includesSegmentLoose(segmentRaw: string, tokNorm: string): boolean {
  const segNorm = normalizeForSearch(segmentRaw);
  if (!segNorm) return false;
  const segSpaced = segNorm.replace(/\u200c/g, ' ').replace(/\s+/g, ' ');
  const tokSpaced = tokNorm.replace(/\u200c/g, ' ').replace(/\s+/g, ' ');
  if (segSpaced.includes(tokSpaced)) return true;

  const tokCompact = tokNorm.replace(/[\u200c\s]+/g, '');
  if (!tokCompact) return false;
  const words = segNorm.split(' ').filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    const wCompact = words[i].replace(/\u200c+/g, '');
    if (wCompact.includes(tokCompact)) return true;
    if (i + 1 < words.length) {
      const pairCompact = wCompact + words[i + 1].replace(/\u200c+/g, '');
      if (pairCompact.includes(tokCompact)) return true;
    }
  }
  return false;
}

function matchesTokensZwnjTolerant(segments: string[], tokens: string[]): boolean {
  for (let t = 0; t < tokens.length; t++) {
    const tok = tokens[t];
    let matched = false;
    for (let s = 0; s < segments.length; s++) {
      if (includesSegmentLoose(segments[s], tok)) {
        matched = true;
        break;
      }
    }
    if (!matched) return false;
  }
  return true;
}

async function ensureShardsLoaded(): Promise<void> {
  if (loaded) return;
  if (!shardUrls.length) return;
  if (loadingPromise) return loadingPromise;

  loadingPromise = (async () => {
    const batchSize = 6;
    const collected: GlobalSearchTuple[] = [];
    let failed = false;
    for (let i = 0; i < shardUrls.length; i += batchSize) {
      const slice = shardUrls.slice(i, i + batchSize);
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
          }
        }
      }
    }
    if (failed && collected.length === 0) {
      loadingPromise = null;
      return;
    }
    indexedItems = collected;
    loaded = true;
  })().catch(() => {
    loadingPromise = null;
  });

  return loadingPromise;
}

function runSearch(rawQuery: string, limit: number): SearchResultItem[] {
  const norm = normalizeForSearch(rawQuery);
  if (!norm) return [];

  const tokens = norm.split(' ').filter(Boolean);
  const results: SearchResultItem[] = [];

  for (let i = 0; i < indexedItems.length; i++) {
    const [id, poetSlug, bookSlug, , titleDisplay, firstCoupletDisplay] = indexedItems[i];
    if (matchesTokensZwnjTolerant([titleDisplay, firstCoupletDisplay], tokens)) {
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
    if (urlsChanged) {
      shardUrls = nextUrls;
      indexedItems = [];
      loaded = false;
      loadingPromise = null;
    }
    return;
  }

  if (msg.type === 'query') {
    if (!loaded) {
      await ensureShardsLoaded();
    }
    const items = runSearch(msg.query, msg.limit ?? 24);
    workerScope.postMessage({
      type: 'results',
      requestId: msg.requestId,
      items,
    });
  }
};
