import { useCallback, useEffect, useState } from 'react';
import type { ReaderSettings } from '../types/corpus';

const STORAGE_KEY = 'persian-poetry-reader-settings-v1';

const DEFAULT_SETTINGS: ReaderSettings = {
  theme: 'paper',
  fontPreset: 'classical',
  fontSize: 1.25,
  lineHeight: 2.15,
  showCoupletNumbers: true,
  showCenterOrnament: true,
  zenMode: false,
};

function loadSavedSettings(): ReaderSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<ReaderSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      zenMode: false, // Never trap user in Zen mode on fresh page load
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function useReaderSettings() {
  const [settings, setSettings] = useState<ReaderSettings>(loadSavedSettings);

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', settings.theme);
    root.setAttribute('data-font-preset', settings.fontPreset);
    root.style.setProperty('--reader-font-size', `${settings.fontSize}rem`);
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
