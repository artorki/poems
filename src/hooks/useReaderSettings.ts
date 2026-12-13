import { useCallback, useEffect, useState } from 'react';
import type {
  CustomFontSource,
  FontFamilyChoice,
  FontPreset,
  ReaderSettings,
} from '../types/corpus';
import {
  clearCustomFontFile,
  formatCssFontFamily,
  loadCustomFontFile,
  registerCustomFontFace,
  resolveActiveFontFamilyName,
  saveCustomFontFile,
  unregisterCustomFontFace,
} from '../utils/customFontStore';

const STORAGE_KEY = 'persian-poetry-reader-settings-v1';

const DEFAULT_FONT_SIZE = 1.15;
const MIN_FONT_SIZE = 0.85;
const MAX_FONT_SIZE = 1.65;

const DEFAULT_SETTINGS: ReaderSettings = {
  theme: 'paper',
  fontFamily: 'vazir',
  customFontSource: '',
  customFontName: '',
  fontPreset: 'regular',
  fontSize: DEFAULT_FONT_SIZE,
  lineHeight: 2.15,
  showCoupletNumbers: true,
  showCenterOrnament: true,
  zenMode: false,
};

const PRESET_MAP: Record<
  FontPreset,
  { font: string; weight: string; letterSpacing: string }
> = {
  regular: {
    font: 'var(--font-poetry)',
    weight: '400',
    letterSpacing: '0',
  },
  bold: {
    font: 'var(--font-poetry)',
    weight: '700',
    letterSpacing: '0',
  },
};

function loadSavedSettings(): ReaderSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Omit<
      Partial<ReaderSettings>,
      'fontPreset' | 'fontFamily' | 'customFontSource'
    > & {
      fontPreset?: string;
      fontFamily?: string;
      customFontSource?: string;
    };
    if (!parsed || typeof parsed !== 'object') return DEFAULT_SETTINGS;
    const fontSize =
      typeof parsed.fontSize === 'number' && Number.isFinite(parsed.fontSize)
        ? Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, parsed.fontSize))
        : DEFAULT_SETTINGS.fontSize;
    const lineHeight =
      typeof parsed.lineHeight === 'number' && parsed.lineHeight >= 1.7 && parsed.lineHeight <= 2.6
        ? parsed.lineHeight
        : DEFAULT_SETTINGS.lineHeight;
    const fontPreset: FontPreset =
      parsed.fontPreset === 'bold' || parsed.fontPreset === 'calligraphic'
        ? 'bold'
        : 'regular';
    const fontFamily: FontFamilyChoice =
      parsed.fontFamily === 'samim' || parsed.fontFamily === 'custom'
        ? parsed.fontFamily
        : 'vazir';
    const customFontSource: CustomFontSource =
      parsed.customFontSource === 'file' || parsed.customFontSource === 'system'
        ? parsed.customFontSource
        : '';
    const customFontName =
      typeof parsed.customFontName === 'string' ? parsed.customFontName.slice(0, 120) : '';

    return {
      theme: parsed.theme === 'night' ? 'night' : 'paper',
      fontFamily,
      customFontSource,
      customFontName,
      fontPreset,
      fontSize,
      lineHeight,
      showCoupletNumbers:
        typeof parsed.showCoupletNumbers === 'boolean'
          ? parsed.showCoupletNumbers
          : DEFAULT_SETTINGS.showCoupletNumbers,
      showCenterOrnament:
        typeof parsed.showCenterOrnament === 'boolean'
          ? parsed.showCenterOrnament
          : DEFAULT_SETTINGS.showCenterOrnament,
      zenMode: false,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function useReaderSettings() {
  const [settings, setSettings] = useState<ReaderSettings>(loadSavedSettings);
  const [customFontReady, setCustomFontReady] = useState(false);

  // Restore persisted uploaded custom font binary from IndexedDB on initial mount
  useEffect(() => {
    let active = true;
    loadCustomFontFile()
      .then(async (stored) => {
        if (!active || !stored) return;
        await registerCustomFontFace(stored.buffer);
        if (!active) return;
        setCustomFontReady(true);
      })
      .catch(() => {
        if (active) setCustomFontReady(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const activeFontFamily = resolveActiveFontFamilyName(settings, customFontReady);

  useEffect(() => {
    const root = document.documentElement;
    const preset = PRESET_MAP[settings.fontPreset] ?? PRESET_MAP.regular;
    const scale = Number((settings.fontSize / DEFAULT_FONT_SIZE).toFixed(3));
    const cssFontFamily = formatCssFontFamily(activeFontFamily);

    root.setAttribute('data-theme', settings.theme);
    root.setAttribute('data-font-preset', settings.fontPreset);
    root.setAttribute('data-font-family', settings.fontFamily);

    // Apply all font & reader tokens explicitly on :root so the entire site updates immediately
    root.style.setProperty('--font-active-family', cssFontFamily);
    root.style.setProperty('--reader-font', preset.font);
    root.style.setProperty('--reader-font-weight', preset.weight);
    root.style.setProperty('--reader-letter-spacing', preset.letterSpacing);
    root.style.setProperty('--reader-font-size', `${settings.fontSize}rem`);
    root.style.setProperty('--reader-font-scale', String(scale));
    root.style.setProperty('--reader-line-height', String(settings.lineHeight));

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', settings.theme === 'night' ? '#141d19' : '#d9d2c2');
    }

    try {
      const persistable: ReaderSettings = { ...settings, zenMode: false };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(persistable));
    } catch {
      // Ignore storage quota errors in restricted browsing modes
    }
  }, [settings, activeFontFamily]);

  const updateSettings = useCallback((patch: Partial<ReaderSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const applyCustomFontFile = useCallback(async (file: File) => {
    const buffer = await file.arrayBuffer();
    if (!buffer.byteLength) {
      throw new Error('پروندهٔ فونت انتخاب‌شده خالی است.');
    }
    await registerCustomFontFace(buffer);
    await saveCustomFontFile(file.name, buffer);
    setCustomFontReady(true);
    setSettings((prev) => ({
      ...prev,
      fontFamily: 'custom',
      customFontSource: 'file',
      customFontName: file.name,
    }));
  }, []);

  const applyCustomSystemFont = useCallback((fontName: string) => {
    const trimmed = fontName.trim();
    if (!trimmed) return;
    setSettings((prev) => ({
      ...prev,
      fontFamily: 'custom',
      customFontSource: 'system',
      customFontName: trimmed,
    }));
  }, []);

  const clearCustomFont = useCallback(async () => {
    unregisterCustomFontFace();
    await clearCustomFontFile();
    setCustomFontReady(false);
    setSettings((prev) => ({
      ...prev,
      customFontSource: '',
      customFontName: '',
    }));
  }, []);

  const toggleTheme = useCallback(() => {
    setSettings((prev) => ({
      ...prev,
      theme: prev.theme === 'paper' ? 'night' : 'paper',
    }));
  }, []);

  const toggleZenMode = useCallback(() => {
    setSettings((prev) => ({ ...prev, zenMode: !prev.zenMode }));
  }, []);

  const resetSettings = useCallback(() => {
    unregisterCustomFontFace();
    void clearCustomFontFile();
    setCustomFontReady(false);
    setSettings(DEFAULT_SETTINGS);
  }, []);

  return {
    settings,
    activeFontFamily,
    customFontReady,
    updateSettings,
    applyCustomFontFile,
    applyCustomSystemFont,
    clearCustomFont,
    toggleTheme,
    toggleZenMode,
    resetSettings,
  };
}
