import type { KashkoolEntry } from '../types/corpus';

const DB_NAME = 'persian_poetry_kashkool_db';
const DB_VERSION = 1;
const STORE_NAME = 'couplets';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
        store.createIndex('poetSlug', 'poetSlug', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('خطا در گشودن پایگاه داده محلی کشکول'));
  });
}

export function makeKashkoolId(poetSlug: string, poemId: string, coupletIndex: number): string {
  return `${poetSlug}:${poemId}:${coupletIndex}`;
}

export async function listKashkool(): Promise<KashkoolEntry[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAll();
    req.onsuccess = () => {
      const items = (req.result as KashkoolEntry[]).sort((a, b) => b.createdAt - a.createdAt);
      resolve(items);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function saveKashkoolEntry(entry: KashkoolEntry): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(entry);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteKashkoolEntry(id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function exportKashkoolJson(): Promise<string> {
  const items = await listKashkool();
  return JSON.stringify(
    {
      format: 'persian-poetry-kashkool',
      version: 1,
      exportedAt: new Date().toISOString(),
      items,
    },
    null,
    2,
  );
}

export async function importKashkoolJson(rawJson: string): Promise<number> {
  const parsed = JSON.parse(rawJson) as { items?: unknown } | unknown[];
  const rawItems = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.items)
      ? parsed.items
      : null;

  if (!rawItems) {
    throw new Error('ساختار پروندهٔ پشتیبان کشکول معتبر نیست.');
  }

  let imported = 0;
  for (const item of rawItems) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<KashkoolEntry>;
    if (!rec.poetSlug || !rec.poemId || !rec.m1) continue;
    const coupletIndex = typeof rec.coupletIndex === 'number' ? rec.coupletIndex : 0;
    const entry: KashkoolEntry = {
      id: rec.id || makeKashkoolId(rec.poetSlug, rec.poemId, coupletIndex),
      poetSlug: rec.poetSlug,
      poetName: rec.poetName || rec.poetSlug,
      bookSlug: rec.bookSlug || '',
      poemId: rec.poemId,
      poemTitle: rec.poemTitle || '',
      coupletIndex,
      m1: rec.m1,
      m2: rec.m2 || '',
      tags: Array.isArray(rec.tags) ? rec.tags.map(String).filter(Boolean) : [],
      note: typeof rec.note === 'string' ? rec.note : '',
      createdAt: typeof rec.createdAt === 'number' ? rec.createdAt : Date.now(),
    };
    await saveKashkoolEntry(entry);
    imported += 1;
  }
  return imported;
}
