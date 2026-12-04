import type { MeterHint } from '../types/corpus';
import { buildOfflineVisualScansion, type OfflineScansionResult } from '../utils/clientProsody';
import { normalizePersian } from '../utils/persian';

const GAS_STORAGE_KEY = 'persian-poetry-gas-endpoint-v1';

export interface GlossaryEntry {
  term: string;
  meaning: string;
  literary_sense: string;
  category: string;
  source: 'local' | 'ai';
  cached?: boolean;
}

export interface CoupletAnalysisResult {
  meterName: string;
  arkan: string;
  scansionPattern: string;
  meaning: string;
  devices: string[];
  source: 'offline' | 'ai';
  cached?: boolean;
  offlineScansion: OfflineScansionResult;
}

export interface FalAiResult {
  interpretation: string;
  guidance: string;
  cached?: boolean;
}

interface CoreGlossaryPayload {
  version: string;
  entries: Array<Omit<GlossaryEntry, 'source'>>;
}

let glossaryMapPromise: Promise<Map<string, GlossaryEntry>> | null = null;

/** Read active GAS endpoint (user runtime override -> build-time VITE_GAS_ENDPOINT -> empty). */
export function getGasEndpoint(): string {
  try {
    const saved = window.localStorage.getItem(GAS_STORAGE_KEY);
    if (saved !== null) return saved.trim();
  } catch {
    // ignore
  }
  const envUrl = import.meta.env.VITE_GAS_ENDPOINT;
  return typeof envUrl === 'string' ? envUrl.trim() : '';
}

export function setGasEndpoint(url: string): void {
  try {
    const cleaned = url.trim();
    if (cleaned) {
      window.localStorage.setItem(GAS_STORAGE_KEY, cleaned);
    } else {
      window.localStorage.removeItem(GAS_STORAGE_KEY);
    }
    window.dispatchEvent(new Event('gas-endpoint-updated'));
  } catch {
    // ignore
  }
}

async function loadLocalGlossaryMap(): Promise<Map<string, GlossaryEntry>> {
  if (!glossaryMapPromise) {
    glossaryMapPromise = fetch('./data/glossary_core.json')
      .then((res) => {
        if (!res.ok) throw new Error('glossary load failed');
        return res.json() as Promise<CoreGlossaryPayload>;
      })
      .then((payload) => {
        const map = new Map<string, GlossaryEntry>();
        for (const item of payload.entries) {
          const key = normalizePersian(item.term);
          map.set(key, { ...item, source: 'local' });
        }
        return map;
      })
      .catch(() => {
        glossaryMapPromise = null;
        return new Map<string, GlossaryEntry>();
      });
  }
  return glossaryMapPromise;
}

/** Generate Persian stem candidates by stripping common poetic suffixes (م، ت، ش، ها، ان، ا، ی). */
function stemCandidates(rawWord: string): string[] {
  const norm = normalizePersian(rawWord);
  if (!norm) return [];
  const candidates = [norm];
  const suffixes = ['های', 'ها', 'ان', 'ات', 'ام', 'اش', 'یم', 'ید', 'ند', 'م', 'ت', 'ش', 'ی', 'ا'];
  for (const suf of suffixes) {
    if (norm.length > suf.length + 1 && norm.endsWith(suf)) {
      candidates.push(norm.slice(0, -suf.length));
    }
  }
  return candidates;
}

/** CORS-safe POST helper using text/plain;charset=utf-8 to bypass GAS preflight issues. */
async function postToGas<T>(payload: Record<string, unknown>): Promise<T | null> {
  const endpoint = getGasEndpoint();
  if (!endpoint) return null;

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 14000);

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const json = (await response.json()) as { ok?: boolean } & T;
    if (!json || json.ok === false) return null;
    return json;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function testGasHealth(): Promise<{ ok: boolean; geminiConfigured?: boolean; model?: string }> {
  const res = await postToGas<{ ok: boolean; geminiConfigured?: boolean; model?: string }>({
    action: 'health',
  });
  return res ?? { ok: false };
}

/** Look up word meaning: bundled offline glossary first, then optional GAS AI fallback. */
export async function lookupWordMeaning(
  rawWord: string,
  coupletContext: string,
  allowGasFallback: boolean = true,
): Promise<GlossaryEntry | null> {
  const map = await loadLocalGlossaryMap();
  for (const cand of stemCandidates(rawWord)) {
    const found = map.get(cand);
    if (found) return found;
  }

  if (!allowGasFallback || !getGasEndpoint()) {
    return null;
  }

  const res = await postToGas<{
    cached?: boolean;
    data?: Omit<GlossaryEntry, 'source' | 'cached'>;
  }>({
    action: 'word_meaning',
    word: rawWord.trim(),
    context: coupletContext,
  });

  if (res?.data?.meaning) {
    return {
      ...res.data,
      source: 'ai',
      cached: res.cached,
    };
  }
  return null;
}

/** Analyze a couplet: instant offline scansion baseline + optional GAS AI deep analysis. */
export async function analyzeCouplet(params: {
  poemId: string;
  coupletIndex: number;
  poetName: string;
  m1: string;
  m2: string;
  meterHint: MeterHint | null;
  themes: string[];
  radif: string;
  useGas: boolean;
}): Promise<CoupletAnalysisResult> {
  const offlineScansion = buildOfflineVisualScansion(params.m1, params.meterHint);

  if (params.useGas && getGasEndpoint()) {
    const res = await postToGas<{
      cached?: boolean;
      data?: {
        meter_name?: string;
        arkan?: string;
        scansion_pattern?: string;
        meaning?: string;
        devices?: string[];
      };
    }>({
      action: 'couplet_analysis',
      poemId: params.poemId,
      coupletIndex: params.coupletIndex,
      poetName: params.poetName,
      m1: params.m1,
      m2: params.m2,
    });

    if (res?.data?.meaning) {
      return {
        meterName: res.data.meter_name || offlineScansion.meterName,
        arkan: res.data.arkan || offlineScansion.arkan,
        scansionPattern: res.data.scansion_pattern || offlineScansion.pattern,
        meaning: res.data.meaning,
        devices: Array.isArray(res.data.devices) ? res.data.devices : [],
        source: 'ai',
        cached: res.cached,
        offlineScansion,
      };
    }
  }

  // Graceful 100% offline baseline explanation
  const offlineDevices: string[] = [];
  if (params.radif) {
    offlineDevices.push(`ردیف موسیقایی «${params.radif}» (تکرار هماهنگ در پایان قافیه‌ها)`);
  }
  if (params.themes.length) {
    offlineDevices.push(`مضمون غالب: ${params.themes.join(' و ')}`);
  }

  return {
    meterName: offlineScansion.meterName,
    arkan: offlineScansion.arkan,
    scansionPattern: offlineScansion.pattern,
    meaning:
      'تحلیل عروضی این بیت به‌صورت کاملاً آفلاین بر پایهٔ تقطیع هجایی انجام شده است. برای دریافت شرح روان بیت و استخراج دقیق آرایه‌های ادبی (ایهام، استعاره، تلمیح)، می‌توانید نشانی سرور اختیاری GAS را در بخش صفحه‌آرایی وارد کنید.',
    devices: offlineDevices,
    source: 'offline',
    offlineScansion,
  };
}

/** Optional GAS deep interpretation for Fal-e Hafez. */
export async function interpretFalHafezWithGas(params: {
  poemId: string;
  shahedIndex: number;
  poemTitle: string;
  opening: string;
  shahed: string;
}): Promise<FalAiResult | null> {
  if (!getGasEndpoint()) return null;
  const res = await postToGas<{
    cached?: boolean;
    data?: { interpretation?: string; guidance?: string };
  }>({
    action: 'fal_interpretation',
    ...params,
  });
  if (res?.data?.interpretation) {
    return {
      interpretation: res.data.interpretation,
      guidance: res.data.guidance ?? '',
      cached: res.cached,
    };
  }
  return null;
}
