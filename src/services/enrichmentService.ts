import { getGasEndpoint } from './linguisticService';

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

interface EnrichmentRegistryPayload {
  version: string;
  songs: Record<string, PoemSongRecord[]>;
  manuscripts: Record<string, PoemManuscriptRecord[]>;
  corrections?: Record<string, PoemCorrectionRecord[]>;
}

let registryPromise: Promise<EnrichmentRegistryPayload> | null = null;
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

function loadStaticRegistry(): Promise<EnrichmentRegistryPayload> {
  if (!registryPromise) {
    registryPromise = fetch('./data/enrichment_registry.json')
      .then((res) => {
        if (!res.ok) throw new Error('registry unavailable');
        return res.json() as Promise<EnrichmentRegistryPayload>;
      })
      .catch(() => ({ version: '1.0.0', songs: {}, manuscripts: {}, corrections: {} }));
  }
  return registryPromise;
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

  const reg = await loadStaticRegistry();
  const merged: PoemPublicEnrichments = {
    songs: [...(reg.songs[poemId] ?? [])],
    manuscripts: [...(reg.manuscripts[poemId] ?? [])],
    corrections: [...(reg.corrections?.[poemId] ?? [])],
  };

  let shouldCache = true;
  if (endpoint) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 14000);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'get_public_contributions', poemId }),
        signal: controller.signal,
      });
      if (res.ok) {
        const json = (await res.json()) as {
          ok?: boolean;
          data?: Partial<PoemPublicEnrichments>;
        };
        if (json.ok && json.data) {
          if (Array.isArray(json.data.songs)) merged.songs.push(...json.data.songs);
          if (Array.isArray(json.data.manuscripts)) merged.manuscripts.push(...json.data.manuscripts);
          if (Array.isArray(json.data.corrections)) merged.corrections.push(...json.data.corrections);
        } else {
          shouldCache = false;
        }
      } else {
        shouldCache = false;
      }
    } catch {
      // Graceful offline fallback: do not poison cache on transient failure
      shouldCache = false;
    } finally {
      window.clearTimeout(timer);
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
        'برای بررسی هوشمند و انتشار عمومی مشارکت‌ها برای همهٔ کاربران، ابتدا نشانی سرور Google Apps Script (GAS) را در بخش «منو ← تنظیمات قلم و سرور GAS» وارد کنید.',
    };
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'submit_contribution',
        poemId: params.poemId,
        kind: params.kind,
        poemMeta: params.poemMeta,
        data: params.data,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      return {
        ok: false,
        status: 'pending',
        aiModerated: false,
        gasConfigured: true,
        reason: 'پاسخ معتبری از سرور بررسی دریافت نشد. لطفاً لحظاتی بعد دوباره تلاش کنید.',
      };
    }

    const json = (await res.json()) as {
      ok?: boolean;
      status?: ContributionStatus;
      aiModerated?: boolean;
      reason?: string;
      error?: string;
      record?: PoemSongRecord | PoemManuscriptRecord | PoemCorrectionRecord;
    };

    if (!json.ok) {
      return {
        ok: false,
        status: json.status ?? 'rejected',
        aiModerated: Boolean(json.aiModerated),
        gasConfigured: true,
        reason: json.reason || json.error || 'ارسال پیشنهاد با خطا مواجه شد.',
      };
    }

    // Invalidate cache if immediately approved so UI reloads public list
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
  } catch {
    return {
      ok: false,
      status: 'pending',
      aiModerated: false,
      gasConfigured: true,
      reason: 'خطای شبکه در اتصال به سرور GAS. اتصال اینترنت و تنظیمات دسترسی Web App را بررسی کنید.',
    };
  } finally {
    window.clearTimeout(timer);
  }
}
