import { useCallback, useEffect, useState } from 'react';
import type { FontPreset, ReaderSettings } from '../types/corpus';

const STORAGE_KEY = 'persian-poetry-reader-settings-v1';

const DEFAULT_FONT_SIZE = 1.15;
const MIN_FONT_SIZE = 0.85;
const MAX_FONT_SIZE = 1.65;

const DEFAULT_SETTINGS: ReaderSettings = {
  theme: 'paper',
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
    const parsed = JSON.parse(raw) as Omit<Partial<ReaderSettings>, 'fontPreset'> & {
      fontPreset?: string;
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
    return {
      theme: parsed.theme === 'night' ? 'night' : 'paper',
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

  useEffect(() => {
    const root = document.documentElement;
    const preset = PRESET_MAP[settings.fontPreset] ?? PRESET_MAP.regular;
    const scale = Number((settings.fontSize / DEFAULT_FONT_SIZE).toFixed(3));

    root.setAttribute('data-theme', settings.theme);
    root.setAttribute('data-font-preset', settings.fontPreset);

    // Apply all reader tokens explicitly on :root so no specificity conflict can override them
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
  }, [settings]);

  const updateSettings = useCallback((patch: Partial<ReaderSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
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
    setSettings(DEFAULT_SETTINGS);
  }, []);

  return {
    settings,
    updateSettings,
    toggleTheme,
    toggleZenMode,
    resetSettings,
  };
}
