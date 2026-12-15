import type { MeterHint } from '../types/corpus';
import { buildDataUrl } from '../utils/baseUrl';
import {
  buildOfflineVisualScansion,
  buildVisualScansionFromPattern,
  type OfflineScansionResult,
} from '../utils/clientProsody';
import { cleanClickedPersianWord, normalizePersian } from '../utils/persian';

export const PRIMARY_GEMINI_MODEL = 'gemini-4-hydrogen';
export const FALLBACK_GEMINI_MODEL = 'gemini-3.8-flash';
export const GEMINI_MODEL_CHAIN = [PRIMARY_GEMINI_MODEL, FALLBACK_GEMINI_MODEL] as const;

/**
 * Fixed, code-side Google Apps Script Web App (/exec) URL shared by all users.
 * Set your deployed Web App URL here directly in code or via `VITE_GAS_ENDPOINT` at build time.
 * User-editable browser overrides are intentionally disabled so everyone uses the same backend.
 */
export const FIXED_GAS_ENDPOINT =
  'https://script.google.com/macros/s/AKfycbyQR-td4_YaBqTuw8wAmd1-mVUhDRRBHV1TJDmxlPvJJk39Z38Efl-b3QyEyXIvm67s6w/exec';

export type GasErrorKind =
  | 'missing_endpoint'
  | 'invalid_url'
  | 'html_auth'
  | 'html_error'
  | 'http_error'
  | 'invalid_json'
  | 'rate_limited'
  | 'missing_api_key'
  | 'api_error'
  | 'timeout'
  | 'network';

export type GasCallResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      errorKind: GasErrorKind;
      error: string;
      status?: number;
      rateLimited?: boolean;
      retryAfterSec?: number;
    };

export interface GlossaryEntry {
  term: string;
  meaning: string;
  literary_sense: string;
  category: string;
  source: 'local' | 'ai';
  cached?: boolean;
  modelUsed?: string;
}

export interface WordLookupResult {
  entry: GlossaryEntry | null;
  gasConfigured: boolean;
  gasAttempted: boolean;
  localGlossaryUnavailable?: boolean;
  error?: string;
  errorKind?: GasErrorKind;
}

export interface CoupletAnalysisResult {
  meterName: string;
  arkan: string;
  scansionPattern: string;
  meaning: string;
  devices: string[];
  matchedTerms?: GlossaryEntry[];
  source: 'offline' | 'ai';
  cached?: boolean;
  modelUsed?: string;
  aiError?: string;
  aiErrorKind?: GasErrorKind;
  offlineScansion: OfflineScansionResult;
}

export interface PoemMeaningNote {
  coupletIndex?: number;
  note: string;
}

export interface PoemMeaningResult {
  overview: string;
  keyTakeaway?: string;
  coupletNotes: PoemMeaningNote[];
  imagery: string[];
  matchedTerms: GlossaryEntry[];
  source: 'offline' | 'ai';
  cached?: boolean;
  modelUsed?: string;
  aiError?: string;
  aiErrorKind?: GasErrorKind;
}

export interface FalAiResult {
  interpretation: string;
  guidance: string;
  cached?: boolean;
  modelUsed?: string;
}

export interface FalDetailedResult {
  result: FalAiResult | null;
  error?: string;
  errorKind?: GasErrorKind;
}

export interface GasHealthResult {
  ok: boolean;
  geminiConfigured?: boolean;
  model?: string;
  models?: string[];
  message: string;
  errorKind?: GasErrorKind;
}

interface CoreGlossaryPayload {
  version: string;
  entries: Array<Omit<GlossaryEntry, 'source'>>;
}

interface GlossaryIndex {
  exactMap: Map<string, GlossaryEntry>;
  relaxedMap: Map<string, GlossaryEntry>;
  loadFailed?: boolean;
}

let glossaryIndexPromise: Promise<GlossaryIndex> | null = null;
const wordAiCache = new Map<string, GlossaryEntry>();
const coupletAiCache = new Map<string, CoupletAnalysisResult>();
const poemMeaningAiCache = new Map<string, PoemMeaningResult>();
let cachedAiEndpointSnapshot = '';

function syncAiCachesWithEndpoint(endpoint: string): void {
  if (endpoint !== cachedAiEndpointSnapshot) {
    wordAiCache.clear();
    coupletAiCache.clear();
    poemMeaningAiCache.clear();
    cachedAiEndpointSnapshot = endpoint;
  }
}

/** Read the single fixed GAS endpoint (build-time VITE_GAS_ENDPOINT or code-side FIXED_GAS_ENDPOINT). */
export function getDefaultGasEndpoint(): string {
  const envUrl = import.meta.env.VITE_GAS_ENDPOINT;
  const fromEnv = typeof envUrl === 'string' ? envUrl.trim() : '';
  return fromEnv || FIXED_GAS_ENDPOINT.trim();
}

/** Read active GAS endpoint (fixed in code/build; cannot be overridden from the UI). */
export function getGasEndpoint(): string {
  return getDefaultGasEndpoint();
}

export function validateGasEndpointUrl(raw: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    return { valid: true, normalized: '' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      normalized: trimmed,
      error: 'نشانی سرور GAS یک پیوند معتبر اینترنتی (URL) نیست.',
    };
  }

  const isLocalhost = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  if (parsed.protocol !== 'https:' && !(isLocalhost && parsed.protocol === 'http:')) {
    return {
      valid: false,
      normalized: trimmed,
      error: 'نشانی سرور Google Apps Script باید با https:// آغاز شود.',
    };
  }

  if (parsed.hostname === 'script.google.com') {
    if (/\/edit(?:[/?#]|$)/i.test(parsed.pathname) || !/\/exec\/?$/i.test(parsed.pathname)) {
      return {
        valid: false,
        normalized: trimmed,
        error:
          'نشانی Web App در Google Apps Script باید به /exec ختم شود.',
      };
    }
  }

  return { valid: true, normalized: parsed.toString() };
}

export function buildMissingGasMessage(featureLabel = 'سرویس هوشمند'): string {
  return `سرور هوشمند (${featureLabel}) در این نسخه پیکربندی نشده است؛ در این حالت امکانات آفلاین همچنان در دسترس هستند.`;
}

async function loadLocalGlossaryIndex(): Promise<GlossaryIndex> {
  if (!glossaryIndexPromise) {
    const glossaryUrl = buildDataUrl('glossary_core.json');
    glossaryIndexPromise = fetch(glossaryUrl)
      .then(async (res) => {
        if (!res.ok) throw new Error(`glossary load failed (${res.status})`);
        const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
        const raw = await res.text();
        if (contentType.includes('text/html') || raw.trimStart().startsWith('<')) {
          throw new Error('glossary returned html');
        }
        return JSON.parse(raw) as CoreGlossaryPayload;
      })
      .then((payload) => {
        const exactMap = new Map<string, GlossaryEntry>();
        const relaxedMap = new Map<string, GlossaryEntry>();
        const entries = Array.isArray(payload?.entries) ? payload.entries : [];
        for (const item of entries) {
          if (!item?.term || !item?.meaning) continue;
          const entry: GlossaryEntry = { ...item, source: 'local' };
          const normKey = normalizePersian(item.term).replace(/^[\u200c\s]+|[\u200c\s]+$/g, '');
          if (!normKey) continue;
          if (!exactMap.has(normKey)) {
            exactMap.set(normKey, entry);
          }
          const compactKey = normKey.replace(/[\u200c\s]+/g, '');
          if (compactKey && !exactMap.has(compactKey)) {
            exactMap.set(compactKey, entry);
          }
          const relaxedKey = compactKey.replace(/\u0621/g, '').replace(/یی/g, 'ی');
          if (relaxedKey && !relaxedMap.has(relaxedKey)) {
            relaxedMap.set(relaxedKey, entry);
          }
        }
        return { exactMap, relaxedMap, loadFailed: false };
      })
      .catch(() => {
        glossaryIndexPromise = null;
        return {
          exactMap: new Map<string, GlossaryEntry>(),
          relaxedMap: new Map<string, GlossaryEntry>(),
          loadFailed: true,
        };
      });
  }
  return glossaryIndexPromise;
}

const PERSIAN_SUFFIXES = [
  'هایمان',
  'هایتان',
  'هایشان',
  'هایم',
  'هایت',
  'هایش',
  'هایی',
  'هاست',
  'های',
  'ها',
  'انم',
  'انت',
  'انش',
  'ایم',
  'اید',
  'اند',
  'مان',
  'تان',
  'شان',
  'است',
  'ان',
  'ات',
  'ام',
  'اش',
  'ای',
  'یم',
  'ید',
  'ند',
  'ست',
  'م',
  'ت',
  'ش',
  'ی',
  'ا',
] as const;

const FALSE_STEM_WORDS = new Set([
  'نیست',
  'نیستم',
  'نیستی',
  'نیستیم',
  'نیستید',
  'نیستند',
  'نیم',
  'نیت',
  'نیش',
  'نیا',
  'نیستان',
  'وفات',
  'غیبت',
]);

function canStripSuffixSafely(variant: string, suf: string): boolean {
  if (variant.length <= suf.length + 1 || !variant.endsWith(suf)) {
    return false;
  }
  const beforeSlice = variant.slice(0, -suf.length);
  const hadZwnjBoundary = beforeSlice.endsWith('\u200c');
  const stripped = beforeSlice.replace(/[\u200c\s]+$/g, '');
  const strippedCompact = stripped.replace(/[\u200c\s]+/g, '');
  if (strippedCompact.length < 2) return false;
  // Prevent short 3-letter words or "نیست" from collapsing into 2-letter stems like "نی"
  if (strippedCompact.length < 3 && !hadZwnjBoundary) return false;
  // In Persian, enclitics م/ت/ش after ا require ی (e.g. وفایت, not وفات)
  if ((suf === 'م' || suf === 'ت' || suf === 'ش') && stripped.endsWith('ا') && !hadZwnjBoundary) {
    return false;
  }
  return true;
}

/** Generate normalized Persian stem candidates (ZWNJ-tolerant, multi-suffix aware). */
function stemCandidates(rawWord: string): string[] {
  const cleaned = cleanClickedPersianWord(rawWord);
  const norm = normalizePersian(cleaned).replace(/^[\u200c\s]+|[\u200c\s]+$/g, '');
  if (!norm) return [];

  const seen = new Set<string>();
  const ordered: string[] = [];
  const pushCandidate = (value: string) => {
    const clean = value.replace(/^[\u200c\s]+|[\u200c\s]+$/g, '');
    if (!clean) return;
    if (!seen.has(clean)) {
      seen.add(clean);
      ordered.push(clean);
    }
    const noHamza = clean.replace(/\u0621/g, '');
    if (noHamza && !seen.has(noHamza)) {
      seen.add(noHamza);
      ordered.push(noHamza);
    }
    const compact = noHamza.replace(/[\u200c\s]+/g, '');
    if (compact && !seen.has(compact)) {
      seen.add(compact);
      ordered.push(compact);
    }
  };

  pushCandidate(norm);

  const compactBase = norm.replace(/\u0621/g, '').replace(/[\u200c\s]+/g, '');
  if (FALSE_STEM_WORDS.has(compactBase)) {
    return ordered;
  }

  const baseSeeds = [norm];
  if (norm.startsWith('ال') && norm.length >= 5) {
    baseSeeds.push(norm.slice(2));
    pushCandidate(norm.slice(2));
  }
  const noHamzaNorm = norm.replace(/\u0621/g, '');
  if (noHamzaNorm && noHamzaNorm !== norm) {
    baseSeeds.push(noHamzaNorm);
  }
  if (norm.includes(' ')) {
    for (const part of norm.split(' ')) {
      if (part.length >= 2) baseSeeds.push(part);
    }
  }

  const firstPassStems: string[] = [];
  for (const seed of baseSeeds) {
    const variants = [seed, seed.replace(/[\u200c\s]+/g, '')];
    for (const variant of variants) {
      for (const suf of PERSIAN_SUFFIXES) {
        if (canStripSuffixSafely(variant, suf)) {
          const stripped = variant.slice(0, -suf.length).replace(/[\u200c\s]+$/g, '');
          const strippedCompact = stripped.replace(/\u0621/g, '').replace(/[\u200c\s]+/g, '');
          if (FALSE_STEM_WORDS.has(strippedCompact)) {
            continue;
          }
          pushCandidate(stripped);
          firstPassStems.push(stripped);
        }
      }
    }
  }

  // Second pass handles stacked suffixes (e.g. درویشانش -> درویشان -> درویش)
  for (const stem of firstPassStems) {
    for (const suf of PERSIAN_SUFFIXES) {
      if (canStripSuffixSafely(stem, suf)) {
        const stripped = stem.slice(0, -suf.length).replace(/[\u200c\s]+$/g, '');
        const strippedCompact = stripped.replace(/\u0621/g, '').replace(/[\u200c\s]+/g, '');
        if (FALSE_STEM_WORDS.has(strippedCompact)) {
          continue;
        }
        pushCandidate(stripped);
      }
    }
  }

  return ordered;
}

function findLocalGlossaryEntry(index: GlossaryIndex, rawWord: string): GlossaryEntry | null {
  const candidates = stemCandidates(rawWord);
  for (const cand of candidates) {
    const found = index.exactMap.get(cand);
    if (found) return found;
  }
  for (const cand of candidates) {
    const relaxed = cand.replace(/\u0621/g, '').replace(/یی/g, 'ی');
    const found = index.relaxedMap.get(relaxed);
    if (found) return found;
  }
  return null;
}

/** Extract matching offline glossary terms found in a couplet or full poem. */
export async function extractGlossaryTermsFromText(
  text: string,
  limit = 10,
): Promise<GlossaryEntry[]> {
  if (!text.trim()) return [];
  const index = await loadLocalGlossaryIndex();
  if (index.loadFailed || index.exactMap.size === 0) return [];

  const tokens = text.split(/\s+/).filter(Boolean);
  const seenTerms = new Set<string>();
  const matches: GlossaryEntry[] = [];

  for (const token of tokens) {
    const cleaned = cleanClickedPersianWord(token);
    if (!cleaned || cleaned.length < 2) continue;
    const entry = findLocalGlossaryEntry(index, cleaned);
    if (entry && !seenTerms.has(entry.term)) {
      seenTerms.add(entry.term);
      matches.push(entry);
      if (matches.length >= limit) break;
    }
  }
  return matches;
}

/** Parse a GAS HTTP response safely, detecting HTML auth/error pages and invalid JSON. */
export async function parseGasHttpResponse<T extends { ok?: boolean; error?: string }>(
  response: Response,
): Promise<GasCallResult<T>> {
  const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
  const finalUrl = (response.url ?? '').toLowerCase();

  let rawText = '';
  try {
    rawText = await response.text();
  } catch {
    return {
      ok: false,
      errorKind: 'network',
      status: response.status,
      error: 'خواندن پاسخ سرور GAS ممکن نشد. اتصال اینترنت را بررسی کرده و دوباره تلاش کنید.',
    };
  }

  const trimmed = rawText.trim();
  const looksLikeHtml =
    contentType.includes('text/html') ||
    /^<(?:!doctype|html|head|body|script|div|h1)\b/i.test(trimmed) ||
    trimmed.startsWith('<');

  if (
    finalUrl.includes('accounts.google.com') ||
    finalUrl.includes('servicelogin') ||
    (looksLikeHtml &&
      /accounts\.google\.com|servicelogin|sign\s*in|google\s+accounts|you\s+need\s+access|request\s+access|authorization\s+required|ورود/i.test(
        trimmed,
      ))
  ) {
    return {
      ok: false,
      errorKind: 'html_auth',
      status: response.status,
      error:
        'سرور Google Apps Script به‌جای JSON صفحهٔ ورود گوگل را برگرداند. دسترسی Web App باید روی «Anyone» تنظیم شده باشد.',
    };
  }

  if (looksLikeHtml) {
    return {
      ok: false,
      errorKind: 'html_error',
      status: response.status,
      error: `سرور به‌جای JSON صفحهٔ HTML برگرداند (کد ${response.status}).`,
    };
  }

  if (!response.ok) {
    return {
      ok: false,
      errorKind: 'http_error',
      status: response.status,
      error: `پاسخ نامعتبر از سرور GAS دریافت شد (کد ${response.status}).`,
    };
  }

  if (!trimmed) {
    return {
      ok: false,
      errorKind: 'invalid_json',
      status: response.status,
      error: 'پاسخ سرور GAS خالی بود. استقرار اسکریپت و خروجی doPost را بررسی کنید.',
    };
  }

  let parsed: (T & { ok?: boolean; error?: string; rateLimited?: boolean; retryAfterSec?: number }) | null = null;
  try {
    parsed = JSON.parse(trimmed) as T & {
      ok?: boolean;
      error?: string;
      rateLimited?: boolean;
      retryAfterSec?: number;
    };
  } catch {
    return {
      ok: false,
      errorKind: 'invalid_json',
      status: response.status,
      error: 'ساختار پاسخ سرور GAS به شکل JSON معتبر نبود.',
    };
  }

  if (!parsed || typeof parsed !== 'object') {
    return {
      ok: false,
      errorKind: 'invalid_json',
      status: response.status,
      error: 'پاسخ دریافتی از سرور GAS معتبر نیست.',
    };
  }

  if (parsed.ok === false) {
    const rawErr = typeof parsed.error === 'string' ? parsed.error.trim() : '';
    const hasPersian = /[\u0600-\u06FF]/.test(rawErr);

    if (parsed.rateLimited || /resource_exhausted|quota|rate.?limit|\(429\)/i.test(rawErr)) {
      return {
        ok: false,
        errorKind: 'rate_limited',
        rateLimited: true,
        retryAfterSec: typeof parsed.retryAfterSec === 'number' ? parsed.retryAfterSec : undefined,
        error:
          parsed.rateLimited && hasPersian
            ? rawErr
            : 'سهمیه یا سقف موقت درخواست‌های هوش مصنوعی در سرور پر شده است. لطفاً چند لحظه دیگر دوباره تلاش کنید.',
      };
    }
    if (/GEMINI_API_KEY/i.test(rawErr)) {
      return {
        ok: false,
        errorKind: 'missing_api_key',
        error:
          'کلید GEMINI_API_KEY در Script Properties سرور Google Apps Script تنظیم نشده است. طبق راهنمای gas/SETUP.md آن را در تنظیمات اسکریپت اضافه کنید.',
      };
    }
    if (/api.?key.*(invalid|expired|not\s+valid)|api_key_invalid|invalid.*api.?key/i.test(rawErr)) {
      return {
        ok: false,
        errorKind: 'missing_api_key',
        error:
          'کلید GEMINI_API_KEY در Script Properties سرور Google Apps Script نامعتبر است یا منقضی شده است. لطفاً کلید معتبر جدیدی در تنظیمات اسکریپت ذخیره کنید.',
      };
    }
    if (/unknown\s+action/i.test(rawErr)) {
      return {
        ok: false,
        errorKind: 'api_error',
        error:
          'نسخهٔ مستقرشدهٔ gas/Code.gs قدیمی است و این درخواست را پشتیبانی نمی‌کند. کد تازهٔ gas/Code.gs را ذخیره و از بخش Deploy → Manage deployments نسخهٔ جدیدی منتشر کنید.',
      };
    }
    if (/bound\s+to\s+a\s+google\s+spreadsheet/i.test(rawErr)) {
      return {
        ok: false,
        errorKind: 'api_error',
        error:
          'اسکریپت مستقرشده به Google Sheet متصل نیست یا نسخهٔ قدیمی Code.gs است. کد به‌روزشدهٔ gas/Code.gs را منتشر کنید یا آن را از طریق Google Sheets → Extensions → Apps Script بسازید.',
      };
    }
    if (/\(503\)|\bUNAVAILABLE\b|high\s+demand|overloaded|capacity/i.test(rawErr)) {
      return {
        ok: false,
        errorKind: 'api_error',
        error:
          'سرویس هوش مصنوعی در این لحظه با ترافیک بالا روبه‌روست و موقتاً در دسترس نیست. لطفاً چند لحظه بعد دوباره تلاش کنید.',
      };
    }
    if (/\(50[024]\)|\bINTERNAL\b|\bDEADLINE_EXCEEDED\b|timed?\s*out/i.test(rawErr)) {
      return {
        ok: false,
        errorKind: 'api_error',
        error:
          'پاسخ‌گویی سرور هوش مصنوعی موقتاً با اختلال یا تأخیر مواجه شد. لطفاً دوباره تلاش کنید.',
      };
    }
    if (/\(403\)|\bPERMISSION_DENIED\b/i.test(rawErr)) {
      return {
        ok: false,
        errorKind: 'api_error',
        error:
          'دسترسی به سرویس هوش مصنوعی مجاز نیست؛ تنظیمات کلید API و مجوزهای سرور را بررسی کنید.',
      };
    }
    if (/\(404\)|\bNOT_FOUND\b|model.*not\s+found/i.test(rawErr)) {
      return {
        ok: false,
        errorKind: 'api_error',
        error: 'مدل هوش مصنوعی انتخاب‌شده در سرور در دسترس نیست.',
      };
    }
    if (/\(400\)|\bINVALID_ARGUMENT\b|\bFAILED_PRECONDITION\b/i.test(rawErr)) {
      return {
        ok: false,
        errorKind: 'api_error',
        error:
          'درخواست ارسالی توسط سرویس هوش مصنوعی پذیرفته نشد. لطفاً عبارت کوتاه‌تر یا ساده‌تری امتحان کنید.',
      };
    }
    if (/\b(SAFETY|RECITATION|PROHIBITED_CONTENT)\b|blocked/i.test(rawErr)) {
      return {
        ok: false,
        errorKind: 'api_error',
        error:
          'پاسخ هوش مصنوعی به دلیل محدودیت‌های ایمنی تولید نشد. لطفاً پرسش را با بیان دیگری مطرح کنید.',
      };
    }
    if (/gemini\s+api\s+error/i.test(rawErr) || (!hasPersian && rawErr.includes('{'))) {
      return {
        ok: false,
        errorKind: 'api_error',
        error:
          'خطای موقت در ارتباط با سرویس هوش مصنوعی رخ داد. لطفاً چند لحظه بعد دوباره تلاش کنید.',
      };
    }
    return {
      ok: false,
      errorKind: 'api_error',
      error: rawErr || 'درخواست با خطای سرور GAS مواجه شد. لطفاً دوباره تلاش کنید.',
    };
  }

  return { ok: true, data: parsed };
}

/**
 * CORS-safe POST helper using Content-Type: text/plain;charset=utf-8 to avoid browser
 * CORS preflight OPTIONS failures on Google Apps Script Web Apps, with redirect following
 * and strict HTML/JSON validation.
 */
export async function postToGasDetailed<T extends { ok?: boolean; error?: string }>(
  payload: Record<string, unknown>,
  timeoutMs = 18000,
): Promise<GasCallResult<T>> {
  const endpoint = getGasEndpoint().trim();
  if (!endpoint) {
    return {
      ok: false,
      errorKind: 'missing_endpoint',
      error: buildMissingGasMessage(),
    };
  }

  const validation = validateGasEndpointUrl(endpoint);
  if (!validation.valid) {
    return {
      ok: false,
      errorKind: 'invalid_url',
      error: validation.error ?? 'نشانی سرور GAS نامعتبر است.',
    };
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(validation.normalized, {
      method: 'POST',
      mode: 'cors',
      redirect: 'follow',
      cache: 'no-store',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    return await parseGasHttpResponse<T>(response);
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {
        ok: false,
        errorKind: 'timeout',
        error: 'زمان انتظار برای پاسخ سرور GAS به پایان رسید. لطفاً اتصال اینترنت را بررسی و دوباره تلاش کنید.',
      };
    }
    return {
      ok: false,
      errorKind: 'network',
      error:
        'برقراری ارتباط با سرور GAS ممکن نشد. لطفاً اتصال اینترنت را بررسی کرده و دوباره تلاش کنید.',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

/** Verify the fixed GAS Web App connection via CORS-safe POST { action: 'health' }. */
export async function checkGasConnection(): Promise<GasHealthResult> {
  const target = getGasEndpoint().trim();
  if (!target) {
    return {
      ok: false,
      errorKind: 'missing_endpoint',
      message: buildMissingGasMessage('آزمایش اتصال'),
    };
  }

  const res = await postToGasDetailed<{
    ok?: boolean;
    service?: string;
    geminiConfigured?: boolean;
    model?: string;
    models?: string[];
  }>({ action: 'health' }, 14000);

  if (!res.ok) {
    return {
      ok: false,
      errorKind: res.errorKind,
      message: res.error,
    };
  }

  const geminiConfigured = Boolean(res.data.geminiConfigured);
  const models = Array.isArray(res.data.models) && res.data.models.length
    ? res.data.models
    : [...GEMINI_MODEL_CHAIN];
  const primary = res.data.model || models[0] || PRIMARY_GEMINI_MODEL;

  if (!geminiConfigured) {
    return {
      ok: false,
      geminiConfigured: false,
      model: primary,
      models,
      errorKind: 'missing_api_key',
      message:
        'سرور GAS در دسترس است، اما کلید GEMINI_API_KEY در Script Properties اسکریپت تنظیم نشده است.',
    };
  }

  return {
    ok: true,
    geminiConfigured: true,
    model: primary,
    models,
    message: `اتصال با موفقیت برقرار شد (مدل اصلی: ${primary} · پشتیبان: ${models[1] ?? FALLBACK_GEMINI_MODEL}).`,
  };
}

/** Look up word meaning with detailed offline + GAS status for clear UI feedback. */
export async function lookupWordMeaningDetailed(
  rawWord: string,
  coupletContext: string,
  allowGasFallback: boolean = true,
  options?: { skipLocal?: boolean; forceRefresh?: boolean },
): Promise<WordLookupResult> {
  const cleanedWord = cleanClickedPersianWord(rawWord);
  const endpoint = getGasEndpoint();
  syncAiCachesWithEndpoint(endpoint);
  if (!cleanedWord) {
    return {
      entry: null,
      gasConfigured: Boolean(endpoint),
      gasAttempted: false,
    };
  }

  const index = await loadLocalGlossaryIndex();
  if (!options?.skipLocal) {
    const found = findLocalGlossaryEntry(index, cleanedWord);
    if (found) {
      return {
        entry: found,
        gasConfigured: Boolean(endpoint),
        gasAttempted: false,
      };
    }
  }

  const cleanContext = coupletContext.trim();
  const cacheKey = `${normalizePersian(cleanedWord)}#${normalizePersian(cleanContext)}`;
  if (!options?.forceRefresh && wordAiCache.has(cacheKey)) {
    return {
      entry: wordAiCache.get(cacheKey)!,
      gasConfigured: Boolean(endpoint),
      gasAttempted: false,
    };
  }

  if (!allowGasFallback || !endpoint) {
    return {
      entry: null,
      gasConfigured: Boolean(endpoint),
      gasAttempted: false,
      localGlossaryUnavailable: index.loadFailed,
    };
  }

  const res = await postToGasDetailed<{
    ok?: boolean;
    cached?: boolean;
    modelUsed?: string;
    data?: Omit<GlossaryEntry, 'source' | 'cached' | 'modelUsed'>;
  }>(
    {
      action: 'word_meaning',
      word: cleanedWord,
      context: cleanContext,
    },
    30000,
  );

  if (!res.ok) {
    return {
      entry: null,
      gasConfigured: true,
      gasAttempted: true,
      localGlossaryUnavailable: index.loadFailed,
      error: res.error,
      errorKind: res.errorKind,
    };
  }

  if (res.data?.data?.meaning) {
    const entry: GlossaryEntry = {
      ...res.data.data,
      term: res.data.data.term || cleanedWord,
      source: 'ai',
      cached: res.data.cached,
      modelUsed: res.data.modelUsed,
    };
    wordAiCache.set(cacheKey, entry);
    return {
      entry,
      gasConfigured: true,
      gasAttempted: true,
    };
  }

  return {
    entry: null,
    gasConfigured: true,
    gasAttempted: true,
    localGlossaryUnavailable: index.loadFailed,
    error: 'سرور پاسخی برای معنی این واژه برنگرداند. لطفاً دوباره تلاش کنید.',
    errorKind: 'api_error',
  };
}

/** Look up word meaning: bundled offline glossary first, then optional GAS AI fallback. */
export async function lookupWordMeaning(
  rawWord: string,
  coupletContext: string,
  allowGasFallback: boolean = true,
): Promise<GlossaryEntry | null> {
  const res = await lookupWordMeaningDetailed(rawWord, coupletContext, allowGasFallback);
  return res.entry;
}

/** Analyze a couplet: instant offline scansion baseline + optional GAS AI deep analysis. */
export async function analyzeCouplet(params: {
  poemId: string;
  coupletIndex: number;
  poetName: string;
  form?: string;
  m1: string;
  m2: string;
  meterHint: MeterHint | null;
  themes: string[];
  radif: string;
  useGas: boolean;
  forceRefresh?: boolean;
}): Promise<CoupletAnalysisResult> {
  const endpoint = getGasEndpoint();
  syncAiCachesWithEndpoint(endpoint);

  const offlineScansion = buildOfflineVisualScansion(params.m1, params.meterHint, params.form);
  const coupletText = params.m2 ? `${params.m1} ${params.m2}` : params.m1;
  const matchedTerms = await extractGlossaryTermsFromText(coupletText, 6);
  let aiError: string | undefined;
  let aiErrorKind: GasErrorKind | undefined;

  if (params.useGas) {
    const cacheKey = `${params.poemId}#${params.coupletIndex}#${normalizePersian(params.m1)}`;
    if (!params.forceRefresh && coupletAiCache.has(cacheKey)) {
      return coupletAiCache.get(cacheKey)!;
    }

    if (!endpoint) {
      aiError = buildMissingGasMessage('شرح و آرایه‌های بیت');
      aiErrorKind = 'missing_endpoint';
    } else {
      const res = await postToGasDetailed<{
        ok?: boolean;
        cached?: boolean;
        modelUsed?: string;
        data?: {
          meter_name?: string;
          arkan?: string;
          scansion_pattern?: string;
          meaning?: string;
          devices?: string[];
        };
      }>(
        {
          action: 'couplet_analysis',
          poemId: params.poemId,
          coupletIndex: params.coupletIndex,
          poetName: params.poetName,
          form: params.form ?? '',
          m1: params.m1,
          m2: params.m2,
        },
        30000,
      );

      if (res.ok && res.data?.data?.meaning) {
        const aiMeterName = res.data.data.meter_name || offlineScansion.meterName;
        const aiArkan = res.data.data.arkan || offlineScansion.arkan;
        const aiPattern = res.data.data.scansion_pattern || offlineScansion.pattern;
        const alignedScansion = res.data.data.scansion_pattern
          ? buildVisualScansionFromPattern(
              params.m1,
              aiMeterName,
              aiArkan,
              res.data.data.scansion_pattern,
              offlineScansion,
            )
          : offlineScansion;

        const aiResult: CoupletAnalysisResult = {
          meterName: aiMeterName,
          arkan: aiArkan,
          scansionPattern: aiPattern,
          meaning: res.data.data.meaning,
          devices: Array.isArray(res.data.data.devices) ? res.data.data.devices : [],
          matchedTerms,
          source: 'ai',
          cached: res.data.cached,
          modelUsed: res.data.modelUsed,
          offlineScansion: alignedScansion,
        };
        coupletAiCache.set(cacheKey, aiResult);
        return aiResult;
      }

      if (!res.ok) {
        aiError = res.error;
        aiErrorKind = res.errorKind;
      } else {
        aiError = 'پاسخ دریافتی از سرور شامل شرح بیت نبود. لطفاً دوباره تلاش کنید.';
        aiErrorKind = 'api_error';
      }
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

  const termPreview = matchedTerms.length
    ? ` واژگان کلیدی یافت‌شده در این بخش: ${matchedTerms.map((t) => `«${t.term}» (${t.meaning})`).join('؛ ')}.`
    : '';

  const baseNotice = endpoint
    ? 'تحلیل عروضی و واژگانی پایه به‌صورت آفلاین انجام شد؛ شرح کامل و آرایه‌های ادبی این بخش را می‌توانید با هوش مصنوعی دریافت کنید.'
    : 'تحلیل عروضی و واژگانی پایه به‌صورت کاملاً آفلاین انجام شده است.';

  return {
    meterName: offlineScansion.meterName,
    arkan: offlineScansion.arkan,
    scansionPattern: offlineScansion.pattern,
    meaning: `${baseNotice}${termPreview}`,
    devices: offlineDevices,
    matchedTerms,
    source: 'offline',
    aiError,
    aiErrorKind,
    offlineScansion,
  };
}

/** Analyze an entire poem: instant offline overview + optional GAS AI full commentary. */
export async function analyzePoemMeaning(params: {
  poemId: string;
  poetName: string;
  bookTitle: string;
  poemTitle: string;
  form: string;
  couplets: Array<[string, string]>;
  meterHint: MeterHint | null;
  themes: string[];
  radif: string;
  qafieh: string;
  useGas: boolean;
  forceRefresh?: boolean;
}): Promise<PoemMeaningResult> {
  const endpoint = getGasEndpoint();
  syncAiCachesWithEndpoint(endpoint);

  const fullText = params.couplets
    .map(([a, b]) => (b ? `${a}\n${b}` : a))
    .join('\n');
  const matchedTerms = await extractGlossaryTermsFromText(fullText, 12);

  let aiError: string | undefined;
  let aiErrorKind: GasErrorKind | undefined;

  if (params.useGas) {
    const cacheKey = `${params.poemId}#poem`;
    if (!params.forceRefresh && poemMeaningAiCache.has(cacheKey)) {
      return poemMeaningAiCache.get(cacheKey)!;
    }

    if (!endpoint) {
      aiError = buildMissingGasMessage('معنی و شرح کامل شعر');
      aiErrorKind = 'missing_endpoint';
    } else {
      const compactLines = params.couplets
        .slice(0, 30)
        .map(([a, b], idx) => `${idx + 1}. ${b ? `${a} / ${b}` : a}`)
        .join('\n')
        .slice(0, 7500);

      const res = await postToGasDetailed<{
        ok?: boolean;
        cached?: boolean;
        modelUsed?: string;
        data?: {
          overview?: string;
          key_takeaway?: string;
          couplet_notes?: Array<{ couplet_index?: number; coupletIndex?: number; note?: string }>;
          imagery?: string[];
        };
      }>(
        {
          action: 'poem_meaning',
          poemId: params.poemId,
          poetName: params.poetName,
          bookTitle: params.bookTitle,
          poemTitle: params.poemTitle,
          form: params.form,
          text: compactLines,
          totalCouplets: params.couplets.length,
        },
        32000,
      );

      if (res.ok && res.data?.data?.overview) {
        const rawNotes = Array.isArray(res.data.data.couplet_notes) ? res.data.data.couplet_notes : [];
        const coupletNotes: PoemMeaningNote[] = rawNotes
          .map((item) => ({
            coupletIndex:
              typeof item?.couplet_index === 'number'
                ? item.couplet_index
                : typeof item?.coupletIndex === 'number'
                  ? item.coupletIndex
                  : undefined,
            note: typeof item?.note === 'string' ? item.note.trim() : '',
          }))
          .filter((n) => Boolean(n.note));

        const imagery = Array.isArray(res.data.data.imagery)
          ? res.data.data.imagery.map((x) => String(x || '').trim()).filter(Boolean)
          : [];

        const aiResult: PoemMeaningResult = {
          overview: res.data.data.overview,
          keyTakeaway: res.data.data.key_takeaway?.trim() || undefined,
          coupletNotes,
          imagery,
          matchedTerms,
          source: 'ai',
          cached: res.data.cached,
          modelUsed: res.data.modelUsed,
        };
        poemMeaningAiCache.set(cacheKey, aiResult);
        return aiResult;
      }

      if (!res.ok) {
        aiError = res.error;
        aiErrorKind = res.errorKind;
      } else {
        aiError = 'پاسخ دریافتی از سرور شامل معنی و شرح شعر نبود. لطفاً دوباره تلاش کنید.';
        aiErrorKind = 'api_error';
      }
    }
  }

  const parts: string[] = [];
  parts.push(
    `این اثر از ${params.poetName} در قالب «${params.form}» سروده شده است${params.meterHint ? ` و در وزن «${params.meterHint.meter_name}» جریان دارد` : ''}.`,
  );
  if (params.themes.length) {
    parts.push(`محورهای معنایی و مضمونی آن شامل «${params.themes.join('»، «')}» است.`);
  }
  if (params.radif || params.qafieh) {
    const rhymeBits = [
      params.qafieh ? `قافیه: «${params.qafieh}»` : '',
      params.radif ? `ردیف: «${params.radif}»` : '',
    ]
      .filter(Boolean)
      .join(' و ');
    parts.push(`موسیقی پایانی اثر بر پایهٔ ${rhymeBits} شکل گرفته است.`);
  }

  const imagery: string[] = [];
  if (params.themes.length) {
    imagery.push(`مضامین اصلی: ${params.themes.join('، ')}`);
  }
  if (params.radif) {
    imagery.push(`ردیف «${params.radif}» به‌عنوان کانون تکرار و تأکید معنایی در پایان ابیات`);
  }
  if (matchedTerms.length) {
    imagery.push(
      `نمادها و کلیدواژگان پرتکرار: ${matchedTerms
        .slice(0, 5)
        .map((t) => t.term)
        .join('، ')}`,
    );
  }

  return {
    overview: parts.join(' '),
    coupletNotes: [],
    imagery,
    matchedTerms,
    source: 'offline',
    aiError,
    aiErrorKind,
  };
}

/** Optional GAS deep interpretation for Fal-e Hafez with detailed error classification. */
export async function interpretFalHafezWithGasDetailed(params: {
  poemId: string;
  shahedIndex: number;
  poemTitle: string;
  opening: string;
  shahed: string;
}): Promise<FalDetailedResult> {
  if (!getGasEndpoint()) {
    return {
      result: null,
      error: buildMissingGasMessage('تعبیر تفصیلی فال'),
      errorKind: 'missing_endpoint',
    };
  }

  const res = await postToGasDetailed<{
    ok?: boolean;
    cached?: boolean;
    modelUsed?: string;
    data?: { interpretation?: string; guidance?: string };
  }>({
    action: 'fal_interpretation',
    ...params,
  }, 30000);

  if (!res.ok) {
    return {
      result: null,
      error: res.error,
      errorKind: res.errorKind,
    };
  }

  if (res.data?.data?.interpretation) {
    return {
      result: {
        interpretation: res.data.data.interpretation,
        guidance: res.data.data.guidance ?? '',
        cached: res.data.cached,
        modelUsed: res.data.modelUsed,
      },
    };
  }

  return {
    result: null,
    error: 'پاسخ معتبری برای تعبیر فال از سرور دریافت نشد. لطفاً دوباره تلاش کنید.',
    errorKind: 'api_error',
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
  const res = await interpretFalHafezWithGasDetailed(params);
  return res.result;
}
