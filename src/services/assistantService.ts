import type { CorpusManifest } from '../types/corpus';
import {
  retrieveAssistantGroundedContext,
  type RetrievedPoemEvidence,
  type UserLibraryContext,
} from '../utils/assistantCorpusRetrieval';
import {
  proofreadPersianOrthography,
  verifyWordPreservation,
} from '../utils/persianProofread';
import { getGasEndpoint } from './linguisticService';
import { getTasteSummaryForAssistant } from './readingTasteService';

export type AssistantRole =
  | 'علاقه‌مند مطالعه'
  | 'دبیر ادبیات و علوم و فنون'
  | 'دانش‌آموز'
  | 'پژوهشگر'
  | 'شاعر و ویراستار';

export type AssistantDepth = 'کوتاه و روان' | 'متعادل' | 'عمیق و پژوهشی';

export const ASSISTANT_ROLES: readonly AssistantRole[] = [
  'علاقه‌مند مطالعه',
  'دبیر ادبیات و علوم و فنون',
  'دانش‌آموز',
  'پژوهشگر',
  'شاعر و ویراستار',
] as const;

export const ASSISTANT_DEPTHS: readonly AssistantDepth[] = [
  'کوتاه و روان',
  'متعادل',
  'عمیق و پژوهشی',
] as const;

export interface AssistantUserProfile {
  role: AssistantRole;
  depth: AssistantDepth;
  customNote: string;
  shareTasteWithAi: boolean;
}

export interface AssistantPoemContext {
  poetSlug?: string;
  poetName: string;
  bookSlug?: string;
  bookTitle?: string;
  poemId?: string;
  poemTitle: string;
  coupletIndex?: number;
  selectedCouplet?: string;
  text?: string;
}

export interface AssistantMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: number;
  modelUsed?: string;
}

export interface AssistantThread {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  poemContext?: AssistantPoemContext | null;
  messages: AssistantMessage[];
}

export interface SendAssistantMessageParams {
  message: string;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  userProfile?: AssistantUserProfile;
  poemContext?: AssistantPoemContext | null;
  tasteSummary?: string;
  manifest?: CorpusManifest | null;
  retrievedCorpusContext?: RetrievedPoemEvidence[];
  userLibraryContext?: UserLibraryContext;
}

export type SendAssistantMessageResult =
  | {
      ok: true;
      reply: string;
      modelUsed?: string;
      retrievedSources?: RetrievedPoemEvidence[];
    }
  | {
      ok: false;
      missingEndpoint?: boolean;
      rateLimited?: boolean;
      retryAfterSec?: number;
      error: string;
    };

export interface ProofreadOrthographyResult {
  ok: true;
  text: string;
  changed: boolean;
  source: 'ai' | 'deterministic';
  guardRejected?: boolean;
  modelUsed?: string;
  notes?: string[];
  fallbackNotice?: string;
}

const PROFILE_STORAGE_KEY = 'persian-poetry-assistant-profile-v1';
const CLIENT_ID_STORAGE_KEY = 'persian-poetry-assistant-client-id-v1';

const DB_NAME = 'persian_poetry_assistant_db';
const DB_VERSION = 1;
const THREAD_STORE_NAME = 'threads';

export const DEFAULT_ASSISTANT_PROFILE: AssistantUserProfile = {
  role: 'علاقه‌مند مطالعه',
  depth: 'متعادل',
  customNote: '',
  shareTasteWithAi: true,
};

function isValidRole(value: unknown): value is AssistantRole {
  return typeof value === 'string' && (ASSISTANT_ROLES as readonly string[]).includes(value);
}

function isValidDepth(value: unknown): value is AssistantDepth {
  return typeof value === 'string' && (ASSISTANT_DEPTHS as readonly string[]).includes(value);
}

export function getAssistantProfile(): AssistantUserProfile {
  try {
    const raw = window.localStorage.getItem(PROFILE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_ASSISTANT_PROFILE };
    const parsed = JSON.parse(raw) as Partial<AssistantUserProfile>;
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_ASSISTANT_PROFILE };
    return {
      role: isValidRole(parsed.role) ? parsed.role : DEFAULT_ASSISTANT_PROFILE.role,
      depth: isValidDepth(parsed.depth) ? parsed.depth : DEFAULT_ASSISTANT_PROFILE.depth,
      customNote:
        typeof parsed.customNote === 'string' ? parsed.customNote.slice(0, 600) : '',
      shareTasteWithAi:
        typeof parsed.shareTasteWithAi === 'boolean'
          ? parsed.shareTasteWithAi
          : DEFAULT_ASSISTANT_PROFILE.shareTasteWithAi,
    };
  } catch {
    return { ...DEFAULT_ASSISTANT_PROFILE };
  }
}

export function saveAssistantProfile(profile: AssistantUserProfile): AssistantUserProfile {
  const sanitized: AssistantUserProfile = {
    role: isValidRole(profile.role) ? profile.role : DEFAULT_ASSISTANT_PROFILE.role,
    depth: isValidDepth(profile.depth) ? profile.depth : DEFAULT_ASSISTANT_PROFILE.depth,
    customNote: String(profile.customNote ?? '').slice(0, 600),
    shareTasteWithAi: Boolean(profile.shareTasteWithAi),
  };
  try {
    window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota or private mode failures
  }
  return sanitized;
}

export function getAssistantClientId(): string {
  try {
    const existing = window.localStorage.getItem(CLIENT_ID_STORAGE_KEY);
    if (existing && existing.trim()) {
      return existing.trim();
    }
    const generated = `ast_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(CLIENT_ID_STORAGE_KEY, generated);
    return generated;
  } catch {
    return 'anonymous';
  }
}

export function makeAssistantId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function formatAssistantModelName(modelUsed?: string): string {
  const raw = String(modelUsed || '').trim();
  if (!raw) return 'Gemini';
  const lower = raw.toLowerCase();
  if (lower === 'gemini-4-hydrogen' || lower.includes('gemini-4-hydrogen')) {
    return 'Gemini 4 Hydrogen';
  }
  if (lower === 'gemini-3.8-flash' || lower.includes('gemini-3.8-flash')) {
    return 'Gemini 3.8 Flash';
  }
  return raw;
}

// ---------------------------------------------------------------------------
// IndexedDB Thread Persistence
// ---------------------------------------------------------------------------

function openAssistantDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      reject(new Error('IndexedDB در این مرورگر پشتیبانی نمی‌شود.'));
      return;
    }
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(THREAD_STORE_NAME)) {
        const store = db.createObjectStore(THREAD_STORE_NAME, { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('خطا در گشودن حافظهٔ گفت‌وگوهای دستیار'));
  });
}

function buildThreadTitle(poemContext?: AssistantPoemContext | null, explicitTitle?: string): string {
  if (explicitTitle && explicitTitle.trim()) return explicitTitle.trim();
  if (poemContext?.poemTitle && poemContext?.poetName) {
    return `${poemContext.poetName} — ${poemContext.poemTitle}`;
  }
  if (poemContext?.poetName) {
    return `گفت‌وگو دربارهٔ ${poemContext.poetName}`;
  }
  return 'گفت‌وگوی تازه';
}

export function buildDraftThread(
  poemContext?: AssistantPoemContext | null,
  title?: string,
): AssistantThread {
  const now = Date.now();
  return {
    id: makeAssistantId('thread'),
    title: buildThreadTitle(poemContext, title),
    createdAt: now,
    updatedAt: now,
    poemContext: poemContext ?? null,
    messages: [],
  };
}

export async function createAssistantThread(
  poemContext?: AssistantPoemContext | null,
  title?: string,
): Promise<AssistantThread> {
  const thread = buildDraftThread(poemContext, title);
  await saveAssistantThread(thread);
  return thread;
}

export async function listAssistantThreads(): Promise<AssistantThread[]> {
  const db = await openAssistantDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(THREAD_STORE_NAME, 'readonly');
    const req = tx.objectStore(THREAD_STORE_NAME).getAll();
    req.onsuccess = () => {
      const list = ((req.result as AssistantThread[]) ?? []).sort(
        (a, b) => b.updatedAt - a.updatedAt,
      );
      resolve(list);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function loadAssistantThread(id: string): Promise<AssistantThread | null> {
  const db = await openAssistantDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(THREAD_STORE_NAME, 'readonly');
    const req = tx.objectStore(THREAD_STORE_NAME).get(id);
    req.onsuccess = () => resolve((req.result as AssistantThread | undefined) ?? null);
    req.onerror = () => reject(req.error);
  });
}

export async function saveAssistantThread(thread: AssistantThread): Promise<void> {
  const db = await openAssistantDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(THREAD_STORE_NAME, 'readwrite');
    tx.objectStore(THREAD_STORE_NAME).put(thread);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteAssistantThread(id: string): Promise<void> {
  const db = await openAssistantDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(THREAD_STORE_NAME, 'readwrite');
    tx.objectStore(THREAD_STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// ---------------------------------------------------------------------------
// GAS Assistant Chat API Client
// ---------------------------------------------------------------------------

export async function sendAssistantMessage(
  params: SendAssistantMessageParams,
): Promise<SendAssistantMessageResult> {
  const endpoint = getGasEndpoint();
  if (!endpoint) {
    return {
      ok: false,
      missingEndpoint: true,
      error:
        'برای گفت‌وگو با دستیار شخصی، نشانی وب‌اپ Google Apps Script (GAS) هنوز تنظیم نشده است. می‌توانید آن را از بخش «تنظیمات قلم، صفحه‌آرایی و سرور GAS» در منو وارد کنید.',
    };
  }

  const trimmedMessage = params.message.trim();
  if (!trimmedMessage) {
    return {
      ok: false,
      error: 'متن پرسش خالی است. لطفاً پیام خود را بنویسید.',
    };
  }

  const profile = params.userProfile ?? getAssistantProfile();
  const tasteSummary = profile.shareTasteWithAi
    ? params.tasteSummary ?? getTasteSummaryForAssistant()
    : '';

  const grounded =
    params.retrievedCorpusContext !== undefined
      ? {
          retrievedCorpusContext: params.retrievedCorpusContext,
          userLibraryContext: profile.shareTasteWithAi ? params.userLibraryContext : undefined,
        }
      : await retrieveAssistantGroundedContext(trimmedMessage, {
          manifest: params.manifest,
          activePoetSlug: params.poemContext?.poetSlug,
          activePoemId: params.poemContext?.poemId,
          shareTasteWithAi: profile.shareTasteWithAi,
        }).catch(() => ({
          retrievedCorpusContext: [] as RetrievedPoemEvidence[],
          userLibraryContext: undefined,
        }));

  const poemContextPayload = params.poemContext
    ? {
        poetName: params.poemContext.poetName,
        bookTitle: params.poemContext.bookTitle ?? '',
        poemTitle: params.poemContext.poemTitle,
        selectedCouplet: params.poemContext.selectedCouplet ?? '',
        text: (params.poemContext.text ?? '').slice(0, 8000),
      }
    : undefined;

  const compactCorpusContext = grounded.retrievedCorpusContext.slice(0, 5).map((item) => ({
    poetName: item.poetName,
    bookTitle: item.bookTitle,
    poemTitle: item.poemTitle,
    form: item.form,
    meterName: item.meterName ?? '',
    radif: item.radif ?? '',
    qafieh: item.qafieh ?? '',
    deepLink: item.deepLink,
    matchReason: item.matchReason,
    couplets: item.couplets.map((c) => ({
      index: c.index,
      m1: c.m1,
      m2: c.m2,
    })),
  }));

  const payload = {
    action: 'assistant_chat',
    clientId: getAssistantClientId(),
    message: trimmedMessage.slice(0, 4000),
    history: params.history.slice(-16).map((item) => ({
      role: item.role === 'assistant' ? 'model' : 'user',
      text: item.text.slice(0, 3000),
    })),
    userProfile: {
      role: profile.role,
      depth: profile.depth,
      customNote: profile.customNote.slice(0, 600),
    },
    ...(poemContextPayload ? { poemContext: poemContextPayload } : {}),
    ...(tasteSummary ? { tasteSummary: tasteSummary.slice(0, 1500) } : {}),
    ...(compactCorpusContext.length > 0 ? { retrievedCorpusContext: compactCorpusContext } : {}),
    ...(profile.shareTasteWithAi && grounded.userLibraryContext
      ? { userLibraryContext: grounded.userLibraryContext }
      : {}),
  };

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 35000);

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!response.ok) {
      return {
        ok: false,
        error: `پاسخ غیرمنتظره از سرور GAS دریافت شد (کد ${response.status}). لطفاً دسترسی Web App را بررسی کنید.`,
      };
    }

    const json = (await response.json()) as {
      ok?: boolean;
      reply?: string;
      modelUsed?: string;
      error?: string;
      rateLimited?: boolean;
      retryAfterSec?: number;
    };

    if (!json || json.ok === false) {
      return {
        ok: false,
        rateLimited: Boolean(json?.rateLimited),
        retryAfterSec: typeof json?.retryAfterSec === 'number' ? json.retryAfterSec : undefined,
        error:
          (typeof json?.error === 'string' && json.error.trim()) ||
          'پاسخی از دستیار دریافت نشد. لطفاً دوباره تلاش کنید.',
      };
    }

    const replyText = typeof json.reply === 'string' ? json.reply.trim() : '';
    if (!replyText) {
      return {
        ok: false,
        error: 'پاسخ دستیار خالی بود. لطفاً پرسش خود را با عبارت دیگری بپرسید.',
      };
    }

    return {
      ok: true,
      reply: replyText,
      modelUsed: typeof json.modelUsed === 'string' ? json.modelUsed : undefined,
      retrievedSources: grounded.retrievedCorpusContext,
    };
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {
        ok: false,
        error: 'زمان انتظار برای دریافت پاسخ دستیار به پایان رسید. لطفاً دوباره تلاش کنید.',
      };
    }
    return {
      ok: false,
      error:
        'برقراری ارتباط با سرور GAS ممکن نشد. اتصال اینترنت یا نشانی Web App را بررسی کنید.',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Run orthographic & punctuation proofreading with deterministic baseline + optional GAS AI check.
 * Enforces strict client-side word-preservation verification so no word is ever added, deleted, or rewritten.
 */
export async function proofreadOrthographyWithAi(
  rawText: string,
  useAi = true,
): Promise<ProofreadOrthographyResult> {
  const deterministic = proofreadPersianOrthography(rawText);
  if (!rawText.trim()) {
    return {
      ok: true,
      text: rawText,
      changed: false,
      source: 'deterministic',
    };
  }

  const endpoint = getGasEndpoint();
  if (!useAi || !endpoint) {
    return {
      ok: true,
      text: deterministic.text,
      changed: deterministic.changed,
      source: 'deterministic',
      fallbackNotice: !endpoint && useAi
        ? 'ویرایش نگارشی به‌صورت آنی و آفلاین انجام شد (سرور GAS تنظیم نشده است).'
        : undefined,
    };
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 20000);

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'proofread_orthography',
        clientId: getAssistantClientId(),
        text: rawText.slice(0, 8000),
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      return {
        ok: true,
        text: deterministic.text,
        changed: deterministic.changed,
        source: 'deterministic',
        fallbackNotice: `پاسخ سرور در دسترس نبود (کد ${response.status})؛ نسخهٔ نگارشی قطعی اعمال شد.`,
      };
    }

    const json = (await response.json()) as {
      ok?: boolean;
      corrected?: string;
      source?: string;
      guardRejected?: boolean;
      modelUsed?: string;
      notes?: unknown[];
    };

    const candidate = typeof json?.corrected === 'string' ? json.corrected : '';
    if (!json?.ok || !candidate || !verifyWordPreservation(rawText, candidate)) {
      return {
        ok: true,
        text: deterministic.text,
        changed: deterministic.changed,
        source: 'deterministic',
        guardRejected: true,
        fallbackNotice:
          'پیشنهاد هوشمند به‌دلیل تغییر واژگانی توسط نگهبان واژه رد شد و اصلاح قطعی جایگزین گردید.',
      };
    }

    const notes = Array.isArray(json.notes)
      ? json.notes.map((n) => String(n).trim()).filter(Boolean).slice(0, 6)
      : undefined;

    return {
      ok: true,
      text: candidate,
      changed: candidate !== rawText,
      source: json.source === 'ai' ? 'ai' : 'deterministic',
      guardRejected: Boolean(json.guardRejected),
      modelUsed: typeof json.modelUsed === 'string' ? json.modelUsed : undefined,
      notes,
      fallbackNotice: json.guardRejected
        ? 'اصلاح هوشمند تغییر واژه داشت و به‌صورت خودکار به خروجی قطعی بازگردانده شد.'
        : undefined,
    };
  } catch {
    return {
      ok: true,
      text: deterministic.text,
      changed: deterministic.changed,
      source: 'deterministic',
      fallbackNotice: 'اتصال به سرور ممکن نشد؛ اصلاح نگارشی قطعی اعمال شد.',
    };
  } finally {
    window.clearTimeout(timer);
  }
}
