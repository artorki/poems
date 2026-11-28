import type {
  BookChunkPayload,
  CorpusManifest,
  DeepSearchHit,
  DeepSearchQuery,
} from '../types/corpus';

interface DeepSearchRunMessage {
  type: 'search';
  requestId: number;
  baseUrl: string;
  manifest: CorpusManifest;
  params: DeepSearchQuery;
}

interface WorkerScope {
  onmessage: ((event: MessageEvent<DeepSearchRunMessage>) => void) | null;
  postMessage: (data: unknown) => void;
}

const workerScope = self as unknown as WorkerScope;

let activeRequestId = 0;
const chunkCache = new Map<string, BookChunkPayload>();

function norm(text: string): string {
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

function includesLoose(haystackNorm: string, needleNorm: string): boolean {
  if (haystackNorm.includes(needleNorm)) return true;
  return haystackNorm.replace(/\s+/g, '').includes(needleNorm.replace(/\s+/g, ''));
}

async function fetchChunk(baseUrl: string, file: string): Promise<BookChunkPayload | null> {
  const cached = chunkCache.get(file);
  if (cached) return cached;
  try {
    const url = new URL(`data/${file}`, baseUrl).toString();
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = (await res.json()) as BookChunkPayload;
    if (chunkCache.size > 160) {
      const oldestKey = chunkCache.keys().next().value;
      if (oldestKey) chunkCache.delete(oldestKey);
    }
    chunkCache.set(file, data);
    return data;
  } catch {
    return null;
  }
}

workerScope.onmessage = async (event: MessageEvent<DeepSearchRunMessage>) => {
  const msg = event.data;
  if (msg.type !== 'search') return;

  const { requestId, baseUrl, manifest, params } = msg;
  activeRequestId = requestId;

  const rawQuery = params.query.trim();
  const isQuoted = rawQuery.startsWith('"') && rawQuery.endsWith('"') && rawQuery.length > 2;
  const effectiveTarget = isQuoted ? 'phrase' : params.target;
  const cleanedQuery = norm(isQuoted ? rawQuery.slice(1, -1) : rawQuery);
  const tokens = cleanedQuery ? cleanedQuery.split(' ').filter(Boolean) : [];
  const limit = params.limit ?? 80;

  const targetPoets = params.poetSlug
    ? manifest.poets.filter((p) => p.slug === params.poetSlug)
    : manifest.poets;

  const jobs: Array<{ poetSlug: string; poetName: string; bookSlug: string; bookTitle: string; file: string }> = [];
  for (const poet of targetPoets) {
    const books = params.bookSlug
      ? poet.books.filter((b) => b.slug === params.bookSlug)
      : poet.books;
    for (const book of books) {
      for (const ch of book.chunks) {
        jobs.push({
          poetSlug: poet.slug,
          poetName: poet.name,
          bookSlug: book.slug,
          bookTitle: book.title,
          file: ch.file,
        });
      }
    }
  }

  const hits: DeepSearchHit[] = [];
  const batchSize = 6;
  const totalJobs = jobs.length;

  for (let i = 0; i < totalJobs; i += batchSize) {
    if (activeRequestId !== requestId || hits.length >= limit) break;

    const batch = jobs.slice(i, i + batchSize);
    const payloads = await Promise.all(batch.map((j) => fetchChunk(baseUrl, j.file)));

    if (activeRequestId !== requestId) return;

    for (let b = 0; b < batch.length; b++) {
      const payload = payloads[b];
      if (!payload) continue;
      const job = batch[b];

      for (const poem of payload.poems) {
        if (hits.length >= limit) break;

        if (params.form && poem.form !== params.form) continue;
        if (params.meter && poem.meter_hint?.meter_name !== params.meter) continue;
        if (params.theme && !poem.themes.includes(params.theme)) continue;

        if (!cleanedQuery) {
          const first = poem.couplets[0];
          if (first) {
            hits.push({
              poetSlug: job.poetSlug,
              poetName: job.poetName,
              bookSlug: job.bookSlug,
              bookTitle: job.bookTitle,
              poemId: poem.id,
              poemTitle: poem.title,
              form: poem.form,
              coupletIndex: 0,
              m1: first[0],
              m2: first[1],
              radif: poem.radif,
              qafieh: poem.qafieh,
              meterName: poem.meter_hint?.meter_name ?? '',
            });
          }
          continue;
        }

        if (effectiveTarget === 'rhyme') {
          const rhymeField = norm(`${poem.radif} ${poem.qafieh}`);
          if (!rhymeField || !tokens.every((tok) => includesLoose(rhymeField, tok))) continue;
          const first = poem.couplets[0];
          if (first) {
            hits.push({
              poetSlug: job.poetSlug,
              poetName: job.poetName,
              bookSlug: job.bookSlug,
              bookTitle: job.bookTitle,
              poemId: poem.id,
              poemTitle: poem.title,
              form: poem.form,
              coupletIndex: 0,
              m1: first[0],
              m2: first[1],
              radif: poem.radif,
              qafieh: poem.qafieh,
              meterName: poem.meter_hint?.meter_name ?? '',
            });
          }
          continue;
        }

        if (effectiveTarget === 'phrase' || effectiveTarget === 'couplet') {
          for (let ci = 0; ci < poem.couplets.length; ci++) {
            const [m1, m2] = poem.couplets[ci];
            const coupletNorm = norm(`${m1} ${m2}`);
            const matched =
              effectiveTarget === 'phrase'
                ? includesLoose(coupletNorm, cleanedQuery)
                : tokens.every((tok) => includesLoose(coupletNorm, tok));
            if (matched) {
              hits.push({
                poetSlug: job.poetSlug,
                poetName: job.poetName,
                bookSlug: job.bookSlug,
                bookTitle: job.bookTitle,
                poemId: poem.id,
                poemTitle: poem.title,
                form: poem.form,
                coupletIndex: ci,
                m1,
                m2,
                radif: poem.radif,
                qafieh: poem.qafieh,
                meterName: poem.meter_hint?.meter_name ?? '',
              });
              break;
            }
          }
          continue;
        }

        const poemNorm = norm(
          `${poem.title} ${poem.couplets.map(([a, b]) => `${a} ${b}`).join(' ')}`,
        );
        if (tokens.every((tok) => includesLoose(poemNorm, tok))) {
          let bestIdx = 0;
          for (let ci = 0; ci < poem.couplets.length; ci++) {
            const cn = norm(`${poem.couplets[ci][0]} ${poem.couplets[ci][1]}`);
            if (tokens.some((tok) => includesLoose(cn, tok))) {
              bestIdx = ci;
              break;
            }
          }
          const targetC = poem.couplets[bestIdx] ?? poem.couplets[0];
          if (targetC) {
            hits.push({
              poetSlug: job.poetSlug,
              poetName: job.poetName,
              bookSlug: job.bookSlug,
              bookTitle: job.bookTitle,
              poemId: poem.id,
              poemTitle: poem.title,
              form: poem.form,
              coupletIndex: bestIdx,
              m1: targetC[0],
              m2: targetC[1],
              radif: poem.radif,
              qafieh: poem.qafieh,
              meterName: poem.meter_hint?.meter_name ?? '',
            });
          }
        }
      }
    }

    workerScope.postMessage({
      type: 'progress',
      requestId,
      scanned: Math.min(i + batchSize, totalJobs),
      total: totalJobs,
      hits: [...hits],
      done: false,
    });
  }

  if (activeRequestId === requestId) {
    workerScope.postMessage({
      type: 'progress',
      requestId,
      scanned: totalJobs,
      total: totalJobs,
      hits,
      done: true,
    });
  }
};
