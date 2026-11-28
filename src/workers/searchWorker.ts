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

function normalizeQuery(text: string): string {
  return text
    .replace(/[\u064b-\u065f\u0670\u06d6-\u06ed\u0640]/g, '')
    .replace(/[يیىئ]/g, 'ی')
    .replace(/[كک]/g, 'ک')
    .replace(/[ةۀ]/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/[آأإٱ]/g, 'ا')
    .replace(/\u200c+/g, ' ')
    .replace(/[.,،؛:؟!«»"'()[\]{}\-—–…□*•·/\\]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function matchesTokensZwnjTolerant(haystackRaw: string, tokens: string[]): boolean {
  const spaced = normalizeQuery(haystackRaw);
  const compact = spaced.replace(/\s+/g, '');
  for (let t = 0; t < tokens.length; t++) {
    const tok = tokens[t];
    if (!spaced.includes(tok) && !compact.includes(tok.replace(/\s+/g, ''))) {
      return false;
    }
  }
  return true;
}

async function ensureShardsLoaded(): Promise<void> {
  if (loaded) return;
  if (loadingPromise) return loadingPromise;

  loadingPromise = (async () => {
    const batchSize = 6;
    const collected: GlobalSearchTuple[] = [];
    for (let i = 0; i < shardUrls.length; i += batchSize) {
      const slice = shardUrls.slice(i, i + batchSize);
      const payloads = await Promise.all(
        slice.map(async (url) => {
          const res = await fetch(url);
          if (!res.ok) return null;
          return (await res.json()) as GlobalSearchShardPayload;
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
    indexedItems = collected;
    loaded = true;
  })();

  return loadingPromise;
}

function runSearch(rawQuery: string, limit: number): SearchResultItem[] {
  const norm = normalizeQuery(rawQuery);
  if (!norm) return [];

  const tokens = norm.split(' ').filter(Boolean);
  const results: SearchResultItem[] = [];

  for (let i = 0; i < indexedItems.length; i++) {
    const [id, poetSlug, bookSlug, , titleNorm, firstCoupletNorm] = indexedItems[i];
    const haystack = `${titleNorm} ${firstCoupletNorm}`;
    if (matchesTokensZwnjTolerant(haystack, tokens)) {
      results.push({
        kind: 'poem',
        poetSlug,
        poetName: poetNameMap[poetSlug] ?? poetSlug,
        bookSlug,
        poemId: id,
        title: titleNorm,
        subtitle: firstCoupletNorm,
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
    poetNameMap = msg.poetNames;
    shardUrls = msg.shards.map((s) => new URL(`data/${s}`, msg.baseUrl).toString());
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
