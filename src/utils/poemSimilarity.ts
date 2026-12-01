import { loadBookChunk, loadThemesCatalog } from '../services/corpusService';
import type { BookMeta, CorpusManifest, PoemRecord, PoetMeta } from '../types/corpus';
import { normalizePersian } from './persian';

export interface SimilarPoemMatch {
  poetSlug: string;
  poetName: string;
  bookSlug: string;
  bookTitle: string;
  poemId: string;
  poemTitle: string;
  openingCouplet: [string, string];
  score: number;
  reasons: string[];
}

const PERSIAN_STOPWORDS = new Set([
  'از', 'به', 'در', 'که', 'و', 'را', 'بر', 'تا', 'با', 'بی', 'چو', 'چون', 'اگر', 'گر',
  'است', 'بود', 'شد', 'شود', 'شده', 'هست', 'نیست', 'این', 'آن', 'من', 'تو', 'او', 'ما',
  'شما', 'ایشان', 'خود', 'هر', 'همه', 'هم', 'نه', 'یا', 'ای', 'درین', 'ازین', 'کان',
  'کز', 'وز', 'دران', 'برون', 'اندر', 'همی', 'می', 'نمی', 'راست', 'گفت', 'گفتا', 'کرد',
  'کند', 'کنی', 'کنم', 'دارد', 'دارم', 'داری', 'آمد', 'آید', 'رفت', 'رود', 'باش', 'باشد',
  'باد', 'چه', 'کی', 'کو', 'کجا', 'چرا', 'بس', 'بسی', 'یک', 'دو', 'صد', 'هزار',
]);

function extractContentTokens(couplets: [string, string][], maxCouplets = 10): Set<string> {
  const set = new Set<string>();
  const limit = Math.min(couplets.length, maxCouplets);
  for (let i = 0; i < limit; i++) {
    const line = normalizePersian(`${couplets[i][0]} ${couplets[i][1]}`);
    for (const tok of line.split(' ')) {
      if (tok.length >= 3 && !PERSIAN_STOPWORDS.has(tok)) {
        set.add(tok);
      }
    }
  }
  return set;
}

function getBahrFamily(meterName?: string): string {
  if (!meterName) return '';
  return meterName.trim().split(/\s+/)[0] ?? '';
}

function scoreCandidate(
  source: PoemRecord,
  sourceTokens: Set<string>,
  sourceBahr: string,
  cand: PoemRecord,
): { score: number; reasons: string[] } {
  let score = 0;
  const reasons: string[] = [];

  // 1. Prosody / Meter similarity
  const srcMeter = source.meter_hint?.meter_name ?? '';
  const candMeter = cand.meter_hint?.meter_name ?? '';
  if (srcMeter && candMeter) {
    if (srcMeter === candMeter) {
      score += 35;
      reasons.push('هم‌وزن');
    } else if (sourceBahr && sourceBahr === getBahrFamily(candMeter)) {
      score += 16;
      reasons.push(`بحر ${sourceBahr}`);
    }
  }

  // 2. Radif & Qafieh similarity
  if (source.radif && cand.radif && normalizePersian(source.radif) === normalizePersian(cand.radif)) {
    score += 24;
    reasons.push(`هم‌ردیف («${source.radif}»)`);
  }
  if (source.qafieh && cand.qafieh && normalizePersian(source.qafieh) === normalizePersian(cand.qafieh)) {
    score += 14;
    reasons.push('هم‌قافیه');
  }

  // 3. Shared thematic tags
  if (source.themes.length && cand.themes.length) {
    const shared = source.themes.filter((t) => cand.themes.includes(t));
    if (shared.length > 0) {
      score += shared.length * 14;
      reasons.push(`هم‌موضوع (${shared[0]})`);
    }
  }

  // 4. Semantic / Lexical Jaccard overlap
  const candTokens = extractContentTokens(cand.couplets, 10);
  if (sourceTokens.size > 0 && candTokens.size > 0) {
    let intersection = 0;
    for (const tok of sourceTokens) {
      if (candTokens.has(tok)) intersection += 1;
    }
    const union = sourceTokens.size + candTokens.size - intersection;
    const jaccard = union > 0 ? intersection / union : 0;
    if (intersection >= 2 && jaccard > 0.03) {
      const lexPts = Math.min(30, Math.round(jaccard * 180) + Math.min(8, intersection * 2));
      score += lexPts;
      reasons.push('شباهت واژگانی');
    }
  }

  return { score, reasons };
}

/**
 * Find the closest real poems in the corpus based on prosody (meter/bahr),
 * rhyme/radif, themes, and lexical/semantic overlap.
 */
export async function findSimilarPoems(
  manifest: CorpusManifest,
  poet: PoetMeta,
  activeBook: BookMeta,
  sourcePoem: PoemRecord,
  sameBookPoems: PoemRecord[],
  maxResults = 6,
): Promise<SimilarPoemMatch[]> {
  const sourceTokens = extractContentTokens(sourcePoem.couplets, 10);
  const sourceBahr = getBahrFamily(sourcePoem.meter_hint?.meter_name);
  const seenIds = new Set<string>([sourcePoem.id]);
  const scored: SimilarPoemMatch[] = [];

  // Pool A: Same book poems (already in memory — instant)
  for (const cand of sameBookPoems) {
    if (seenIds.has(cand.id) || !cand.couplets.length) continue;
    seenIds.add(cand.id);
    const { score, reasons } = scoreCandidate(sourcePoem, sourceTokens, sourceBahr, cand);
    if (score >= 22 && reasons.length > 0) {
      scored.push({
        poetSlug: poet.slug,
        poetName: poet.name,
        bookSlug: activeBook.slug,
        bookTitle: activeBook.title,
        poemId: cand.id,
        poemTitle: cand.title,
        openingCouplet: cand.couplets[0],
        score,
        reasons: reasons.slice(0, 3),
      });
    }
  }

  // Pool B: Cross-poet classical peers sharing the primary theme (1-2 lightweight chunks)
  try {
    const primaryTheme = sourcePoem.themes[0];
    if (primaryTheme) {
      const themesCatalog = await loadThemesCatalog();
      const themeEntry = themesCatalog.themes.find((t) => t.name === primaryTheme);
      const peerSlugs: string[] = [];
      if (themeEntry) {
        for (const s of themeEntry.samples) {
          if (s.p !== poet.slug && !peerSlugs.includes(s.p)) {
            peerSlugs.push(s.p);
            if (peerSlugs.length >= 3) break;
          }
        }
      }

      const peerPayloads = await Promise.all(
        peerSlugs.map(async (slug) => {
          const peerPoet = manifest.poets.find((p) => p.slug === slug);
          const peerBook =
            peerPoet?.books.find((b) => b.slug === 'ghazaliat' || b.slug === 'robaiyat') ??
            peerPoet?.books[0];
          if (!peerPoet || !peerBook?.chunks[0]) return null;
          const chunk = await loadBookChunk(peerBook.chunks[0].file);
          return { peerPoet, peerBook, poems: chunk.poems };
        }),
      );

      for (const item of peerPayloads) {
        if (!item) continue;
        for (const cand of item.poems) {
          if (seenIds.has(cand.id) || !cand.couplets.length) continue;
          seenIds.add(cand.id);
          const { score, reasons } = scoreCandidate(sourcePoem, sourceTokens, sourceBahr, cand);
          if (score >= 28 && reasons.length >= 2) {
            scored.push({
              poetSlug: item.peerPoet.slug,
              poetName: item.peerPoet.name,
              bookSlug: item.peerBook.slug,
              bookTitle: item.peerBook.title,
              poemId: cand.id,
              poemTitle: cand.title,
              openingCouplet: cand.couplets[0],
              score: score + 4, // Slight diversity bonus for cross-poet discovery
              reasons: reasons.slice(0, 3),
            });
          }
        }
      }
    }
  } catch {
    // Non-blocking: same-book matches still work 100% offline
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, maxResults);
}
