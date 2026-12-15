import { buildDataUrl } from '../utils/baseUrl';
import { getGasEndpoint, postToGasDetailed } from './linguisticService';

export type ContributionStatus = 'pending' | 'approved' | 'rejected';
export type ContributionKind = 'correction' | 'song' | 'manuscript';
export type CorrectionScope = 'poem' | 'couplet' | 'word';
export type CorrectionCategory = 'meaning' | 'prosody' | 'rhyme' | 'text' | 'other';

export interface PoemSongRecord {
  id: string;
  title: string;
  vocalist: string;
  composer?: string;
  album?: string;
  year?: string;
  platformUrl?: string;
  note?: string;
  authorName?: string;
  status?: ContributionStatus;
  submittedAt?: string;
}

export interface PoemManuscriptRecord {
  id: string;
  title: string;
  library: string;
  century?: string;
  catalogRef?: string;
  imageUrl: string;
  sourceUrl?: string;
  authorName?: string;
  status?: ContributionStatus;
  submittedAt?: string;
}

export interface PoemCorrectionRecord {
  id: string;
  scope: CorrectionScope;
  coupletIndex?: number;
  word?: string;
  category: CorrectionCategory;
  suggestedText: string;
  sourceNote?: string;
  authorName?: string;
  status?: ContributionStatus;
  submittedAt?: string;
}

export interface PoemPublicEnrichments {
  songs: PoemSongRecord[];
  manuscripts: PoemManuscriptRecord[];
  corrections: PoemCorrectionRecord[];
}

export interface SubmissionOutcome {
  ok: boolean;
  status: ContributionStatus;
  aiModerated: boolean;
  reason: string;
  gasConfigured: boolean;
  record?: PoemSongRecord | PoemManuscriptRecord | PoemCorrectionRecord;
}

export interface EnrichmentRegistryPayload {
  version: string;
  songs: Record<string, PoemSongRecord[]>;
  manuscripts: Record<string, PoemManuscriptRecord[]>;
  corrections?: Record<string, PoemCorrectionRecord[]>;
}

/** Compact tuple: [bookSlug, poemTitle, openingM1, openingM2] */
export type EnrichmentPoemTuple = [string, string, string, string];

export interface EnrichmentPoemIndexPayload {
  version: string;
  poems: Record<string, EnrichmentPoemTuple>;
}

let registryPromise: Promise<EnrichmentRegistryPayload> | null = null;
let poemIndexPromise: Promise<EnrichmentPoemIndexPayload> | null = null;
const publicCache = new Map<string, PoemPublicEnrichments>();
let cachedEndpointSnapshot = '';

export function isSafeHttpUrl(url: string | undefined | null): boolean {
  if (!url) return false;
  return /^https?:\/\/[^\s"'<>]+$/i.test(url.trim());
}

/** Accept safe external HTTP(S) URLs or bundled local manuscript assets under `./manuscripts/`. */
export function isSafeMediaUrl(url: string | undefined | null): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (isSafeHttpUrl(trimmed)) return true;
  return /^\.?\/?manuscripts\/[a-zA-Z0-9._/-]+$/.test(trimmed) && !trimmed.includes('..');
}

/** Load and cache static curated manuscripts, songs, and corrections registry. */
export function loadStaticEnrichmentRegistry(): Promise<EnrichmentRegistryPayload> {
  if (!registryPromise) {
    registryPromise = fetch(buildDataUrl('enrichment_registry.json'))
      .then((res) => {
        if (!res.ok) throw new Error('registry unavailable');
        return res.json() as Promise<EnrichmentRegistryPayload>;
      })
      .catch((err) => {
        registryPromise = null;
        throw err;
      });
  }
  return registryPromise;
}

/** Load and cache compact poem metadata index for enriched works. */
export function loadEnrichmentPoemIndex(): Promise<EnrichmentPoemIndexPayload> {
  if (!poemIndexPromise) {
    poemIndexPromise = fetch(buildDataUrl('enrichment_poems.json'))
      .then((res) => {
        if (!res.ok) throw new Error('poem index unavailable');
        return res.json() as Promise<EnrichmentPoemIndexPayload>;
      })
      .catch((err) => {
        poemIndexPromise = null;
        throw err;
      });
  }
  return poemIndexPromise;
}

function loadStaticRegistrySafe(): Promise<EnrichmentRegistryPayload> {
  return loadStaticEnrichmentRegistry().catch(() => ({
    version: '1.0.0',
    songs: {},
    manuscripts: {},
    corrections: {},
  }));
}

/** Fetch static curated records merged with live public APPROVED records from GAS. */
export async function getPoemEnrichments(
  poemId: string,
  forceRefresh = false,
): Promise<PoemPublicEnrichments> {
  const endpoint = getGasEndpoint();
  if (endpoint !== cachedEndpointSnapshot) {
    publicCache.clear();
    cachedEndpointSnapshot = endpoint;
  }

  if (!forceRefresh && publicCache.has(poemId)) {
    return publicCache.get(poemId)!;
  }

  const reg = await loadStaticRegistrySafe();
  const merged: PoemPublicEnrichments = {
    songs: [...(reg.songs[poemId] ?? [])],
    manuscripts: [...(reg.manuscripts[poemId] ?? [])],
    corrections: [...(reg.corrections?.[poemId] ?? [])],
  };

  let shouldCache = true;
  if (endpoint) {
    const gasRes = await postToGasDetailed<{
      ok?: boolean;
      data?: Partial<PoemPublicEnrichments>;
    }>({ action: 'get_public_contributions', poemId }, 14000);
    if (gasRes.ok && gasRes.data.data) {
      if (Array.isArray(gasRes.data.data.songs)) merged.songs.push(...gasRes.data.data.songs);
      if (Array.isArray(gasRes.data.data.manuscripts)) {
        merged.manuscripts.push(...gasRes.data.data.manuscripts);
      }
      if (Array.isArray(gasRes.data.data.corrections)) {
        merged.corrections.push(...gasRes.data.data.corrections);
      }
    } else {
      // Graceful offline fallback: do not poison cache on transient failure
      shouldCache = false;
    }
  }

  if (shouldCache) {
    publicCache.set(poemId, merged);
  }
  return merged;
}

/**
 * Submit a user contribution (correction, song, or manuscript) to the GAS backend
 * for server-side AI moderation & public publishing (approved -> visible to all users).
 */
export async function submitCommunityContribution(params: {
  poemId: string;
  kind: ContributionKind;
  poemMeta: { poetName: string; bookTitle: string; poemTitle: string; opening?: string };
  data: Record<string, unknown>;
}): Promise<SubmissionOutcome> {
  const endpoint = getGasEndpoint();
  if (!endpoint) {
    return {
      ok: false,
      status: 'pending',
      aiModerated: false,
      gasConfigured: false,
      reason:
        'سرویس بررسی هوشمند و ثبت مشارکت‌های عمومی در این نسخه پیکربندی نشده است و در حال حاضر امکان ارسال وجود ندارد.',
    };
  }

  const gasRes = await postToGasDetailed<{
    ok?: boolean;
    status?: ContributionStatus;
    aiModerated?: boolean;
    reason?: string;
    error?: string;
    record?: PoemSongRecord | PoemManuscriptRecord | PoemCorrectionRecord;
  }>(
    {
      action: 'submit_contribution',
      poemId: params.poemId,
      kind: params.kind,
      poemMeta: params.poemMeta,
      data: params.data,
    },
    20000,
  );

  if (!gasRes.ok) {
    return {
      ok: false,
      status: 'pending',
      aiModerated: false,
      gasConfigured: true,
      reason: gasRes.error,
    };
  }

  const json = gasRes.data;
  if (json.status === 'approved') {
    publicCache.delete(params.poemId);
  }

  return {
    ok: true,
    status: json.status ?? 'pending',
    aiModerated: Boolean(json.aiModerated),
    gasConfigured: true,
    reason: json.reason || 'پیشنهاد شما با موفقیت ثبت شد.',
    record: json.record,
  };
}
