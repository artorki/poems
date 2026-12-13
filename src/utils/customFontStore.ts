import type { ReaderSettings } from '../types/corpus';

export const CUSTOM_FONT_FAMILY = 'CustomUserFont';

const DB_NAME = 'persian_poetry_custom_font_db';
const DB_VERSION = 1;
const STORE_NAME = 'fonts';
const RECORD_KEY = 'active';

interface StoredCustomFontRecord {
  id: string;
  fileName: string;
  buffer: ArrayBuffer;
}

function openFontDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('خطا در گشودن حافظهٔ فونت'));
  });
}

export async function saveCustomFontFile(fileName: string, buffer: ArrayBuffer): Promise<void> {
  try {
    const db = await openFontDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const record: StoredCustomFontRecord = { id: RECORD_KEY, fileName, buffer };
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Graceful fallback if IndexedDB is blocked in private browsing
  }
}

export async function loadCustomFontFile(): Promise<{ fileName: string; buffer: ArrayBuffer } | null> {
  try {
    const db = await openFontDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(RECORD_KEY);
      req.onsuccess = () => {
        const result = req.result as StoredCustomFontRecord | undefined;
        if (result && result.buffer instanceof ArrayBuffer) {
          resolve({ fileName: result.fileName, buffer: result.buffer });
        } else {
          resolve(null);
        }
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function clearCustomFontFile(): Promise<void> {
  try {
    const db = await openFontDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(RECORD_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage errors
  }
}

export function unregisterCustomFontFace(): void {
  if (typeof document === 'undefined' || !document.fonts) return;
  const toDelete: FontFace[] = [];
  for (const face of document.fonts) {
    const clean = face.family.replace(/^["']|["']$/g, '');
    if (clean === CUSTOM_FONT_FAMILY) {
      toDelete.push(face);
    }
  }
  for (const face of toDelete) {
    document.fonts.delete(face);
  }
}

export async function registerCustomFontFace(buffer: ArrayBuffer): Promise<void> {
  if (typeof FontFace === 'undefined' || !document.fonts) {
    throw new Error('مرورگر از بارگذاری پویا و محلی فونت پشتیبانی نمی‌کند.');
  }
  unregisterCustomFontFace();
  const face = new FontFace(CUSTOM_FONT_FAMILY, buffer);
  const loaded = await face.load();
  document.fonts.add(loaded);
}

export function formatCssFontFamily(familyName: string): string {
  const escaped = familyName.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  return `'${escaped}'`;
}

export function resolveActiveFontFamilyName(
  settings: Pick<ReaderSettings, 'fontFamily' | 'customFontSource' | 'customFontName'>,
  customFileReady: boolean,
): string {
  if (settings.fontFamily === 'samim') {
    return 'Samim';
  }
  if (settings.fontFamily === 'custom') {
    if (settings.customFontSource === 'file' && customFileReady) {
      return CUSTOM_FONT_FAMILY;
    }
    if (settings.customFontSource === 'system' && settings.customFontName.trim()) {
      return settings.customFontName.trim();
    }
  }
  return 'Vazirmatn';
}
