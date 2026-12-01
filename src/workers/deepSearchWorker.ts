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
    .replace(/\u200c+/g, '\u200c')
    .replace(/\s*\u200c\s*/g, '\u200c')
    .replace(/[.,،؛:؟!«»"'()[\]{}\-—–…□*•·/\\]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function includesLoose(segmentRaw: string, needleNorm: string): boolean {
  const segNorm = norm(segmentRaw);
  if (!segNorm) return false;
  const segSpaced = segNorm.replace(/\u200c/g, ' ').replace(/\s+/g, ' ').trim();
  const nSpaced = needleNorm.replace(/\u200c/g, ' ').replace(/\s+/g, ' ').trim();
  if (segSpaced.includes(nSpaced)) return true;

  const nCompact = needleNorm.replace(/[\u200c\s]+/g, '');
  if (!nCompact) return false;
  const words = segNorm.split(' ').filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    const wCompact = words[i].replace(/\u200c+/g, '');
    if (wCompact.includes(nCompact)) return true;
    if (i + 1 < words.length) {
      const pairCompact = wCompact + words[i + 1].replace(/\u200c+/g, '');
      if (pairCompact.includes(nCompact)) return true;
    }
    if (i + 2 < words.length && nSpaced.includes(' ')) {
      const tripleCompact =
        wCompact +
        words[i + 1].replace(/\u200c+/g, '') +
        words[i + 2].replace(/\u200c+/g, '');
      if (tripleCompact.includes(nCompact)) return true;
    }
  }
  return false;
}

function extractRhymeWords(couplets: [string, string][], radif: string): string[] {
  const radifWordCount = radif ? norm(radif).replace(/\u200c/g, ' ').split(' ').filter(Boolean).length : 0;
  const rhymeWords: string[] = [];
  const sampleCount = Math.min(couplets.length, 4);
  for (let i = 0; i < sampleCount; i++) {
    const m2 = couplets[i]?.[1];
    if (!m2) continue;
    const words = norm(m2).split(' ').filter(Boolean);
    const idx = words.length - 1 - radifWordCount;
    if (idx >= 0) {
      rhymeWords.push(words[idx]);
    }
  }
  return rhymeWords;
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
  const tokens = cleanedQuery
    ? cleanedQuery.replace(/\u200c/g, ' ').split(' ').filter(Boolean)
    : [];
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
  let scannedChunks = 0;

  for (let i = 0; i < totalJobs; i += batchSize) {
    if (activeRequestId !== requestId || hits.length >= limit) break;

    const batch = jobs.slice(i, i + batchSize);
    const payloads = await Promise.all(batch.map((j) => fetchChunk(baseUrl, j.file)));
    scannedChunks = Math.min(i + batch.length, totalJobs);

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
          const rhymeWords = extractRhymeWords(poem.couplets, poem.radif);
          const rhymeSegments = [poem.radif, poem.qafieh, ...rhymeWords].filter(Boolean);
          if (
            !rhymeSegments.length ||
            !tokens.every((tok) => rhymeSegments.some((seg) => includesLoose(seg, tok)))
          ) {
            continue;
          }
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
            const matched =
              effectiveTarget === 'phrase'
                ? includesLoose(m1, cleanedQuery) ||
                  includesLoose(m2, cleanedQuery) ||
                  includesLoose(`${m1} ${m2}`, cleanedQuery)
                : tokens.every((tok) => includesLoose(m1, tok) || includesLoose(m2, tok));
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

        const segments = [
          poem.title,
          ...poem.couplets.flatMap(([a, b]) => [a, b]).filter(Boolean),
        ];
        if (tokens.every((tok) => segments.some((seg) => includesLoose(seg, tok)))) {
          let bestIdx = 0;
          for (let ci = 0; ci < poem.couplets.length; ci++) {
            const [cm1, cm2] = poem.couplets[ci];
            if (tokens.some((tok) => includesLoose(cm1, tok) || includesLoose(cm2, tok))) {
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
};
