import { useCallback, useEffect, useMemo, useState } from 'react';
import { Moon, Search, SlidersHorizontal, Sun } from 'lucide-react';
import { CommandPalette } from './components/CommandPalette';
import { DiscoveryAtlas } from './components/DiscoveryAtlas';
import { EditorialHome } from './components/EditorialHome';
import { FalHafezStudio } from './components/FalHafezStudio';
import { KashkoolView } from './components/KashkoolView';
import { MoshaerehStudio } from './components/MoshaerehStudio';
import { PoemReader } from './components/PoemReader';
import { SearchStudio } from './components/SearchStudio';
import { ShareCardModal } from './components/ShareCardModal';
import { TypographyDrawer } from './components/TypographyDrawer';
import { useHashRouter } from './hooks/useHashRouter';
import { useReaderSettings } from './hooks/useReaderSettings';
import { loadManifest } from './services/corpusService';
import type { CorpusManifest, SearchResultItem, ShareCardSubject } from './types/corpus';

export function App() {
  const { route, navigateHome, navigateSection, navigateToPoem } = useHashRouter();
  const { settings, updateSettings, toggleTheme, toggleZenMode, resetSettings } =
    useReaderSettings();

  const [manifest, setManifest] = useState<CorpusManifest | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [typoOpen, setTypoOpen] = useState(false);
  const [shareSubject, setShareSubject] = useState<ShareCardSubject | null>(null);

  const fetchManifest = useCallback(() => {
    setLoading(true);
    setError(null);
    loadManifest()
      .then((data) => {
        setManifest(data);
        setLoading(false);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'خطا در بارگذاری فهرست گنجینه');
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    fetchManifest();
  }, [fetchManifest]);

  // Global keyboard shortcuts: Ctrl+K / '/' for Command Palette, Escape to close modals or exit Zen
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
        return;
      }

      const target = e.target as HTMLElement | null;
      const inInput = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.isContentEditable),
      );

      if (!inInput && e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setPaletteOpen(true);
        return;
      }

      if (e.key === 'Escape') {
        if (shareSubject) {
          setShareSubject(null);
        } else if (paletteOpen) {
          setPaletteOpen(false);
        } else if (typoOpen) {
          setTypoOpen(false);
        } else if (settings.zenMode) {
          updateSettings({ zenMode: false });
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [shareSubject, paletteOpen, typoOpen, settings.zenMode, updateSettings]);

  const activePoet = useMemo(() => {
    if (!manifest || route.view !== 'reader') return null;
    return manifest.poets.find((p) => p.slug === route.poetSlug) ?? null;
  }, [manifest, route]);

  const handleSearchSelect = useCallback(
    (item: SearchResultItem) => {
      if (item.kind === 'poet') {
        const poet = manifest?.poets.find((p) => p.slug === item.poetSlug);
        navigateToPoem(item.poetSlug, poet?.books[0]?.slug);
      } else {
        navigateToPoem(item.poetSlug, item.bookSlug, item.poemId);
      }
    },
    [manifest, navigateToPoem],
  );

  // Exit Zen mode when leaving Reader view
  useEffect(() => {
    if (route.view !== 'reader' && settings.zenMode) {
      updateSettings({ zenMode: false });
    }
  }, [route.view, settings.zenMode, updateSettings]);

  return (
    <div className={`app-shell${settings.zenMode ? ' zen-active' : ''}`}>
      {/* Minimal Editorial Topbar */}
      <header className="editorial-topbar">
        <div className="topbar-inner">
          <button type="button" className="brand-anchor" onClick={navigateHome}>
            <span className="brand-seal" aria-hidden="true">
              ش
            </span>
            <span>گنجینهٔ شعر پارسی</span>
          </button>

          <nav className="topbar-nav" aria-label="بخش‌های اصلی">
            <button
              type="button"
              className="nav-tab-btn"
              data-active={route.view === 'home'}
              onClick={navigateHome}
            >
              پیشخوان
            </button>
            <button
              type="button"
              className="nav-tab-btn"
              data-active={route.view === 'search'}
              onClick={() => navigateSection('search')}
            >
              جستجو
            </button>
            <button
              type="button"
              className="nav-tab-btn"
              data-active={route.view === 'moshaereh'}
              onClick={() => navigateSection('moshaereh')}
            >
              مشاعره
            </button>
            <button
              type="button"
              className="nav-tab-btn nav-tab-btn-ruby"
              data-active={route.view === 'fal'}
              onClick={() => navigateSection('fal')}
            >
              تفأل حافظ
            </button>
            <button
              type="button"
              className="nav-tab-btn"
              data-active={route.view === 'discover'}
              onClick={() => navigateSection('discover')}
            >
              اطلس و اتفاقی
            </button>
            <button
              type="button"
              className="nav-tab-btn"
              data-active={route.view === 'kashkool'}
              onClick={() => navigateSection('kashkool')}
            >
              کشکول
            </button>
          </nav>

          <div className="topbar-actions">
            <button
              type="button"
              className="editorial-btn"
              onClick={() => setPaletteOpen(true)}
              aria-label="جستجوی سریع"
            >
              <Search size={14} />
              <span className="kbd-chip hide-mobile">Ctrl+K</span>
            </button>

            <button
              type="button"
              className="editorial-btn"
              onClick={() => setTypoOpen(true)}
              aria-label="تنظیمات تایپوگرافی"
            >
              <SlidersHorizontal size={14} />
            </button>

            <button
              type="button"
              className="editorial-btn"
              onClick={toggleTheme}
              aria-label={settings.theme === 'paper' ? 'فعال‌سازی شب‌خوانی' : 'بازگشت به حالت کاغذی'}
            >
              {settings.theme === 'paper' ? <Moon size={14} /> : <Sun size={14} />}
            </button>
          </div>
        </div>

        {/* Mobile Editorial Navigation Strip (<= 760px) */}
        <nav className="mobile-nav-strip" aria-label="ناوبری موبایل">
          <button type="button" className="nav-tab-btn" data-active={route.view === 'home'} onClick={navigateHome}>
            پیشخوان
          </button>
          <button type="button" className="nav-tab-btn" data-active={route.view === 'search'} onClick={() => navigateSection('search')}>
            جستجو
          </button>
          <button type="button" className="nav-tab-btn" data-active={route.view === 'moshaereh'} onClick={() => navigateSection('moshaereh')}>
            مشاعره
          </button>
          <button type="button" className="nav-tab-btn nav-tab-btn-ruby" data-active={route.view === 'fal'} onClick={() => navigateSection('fal')}>
            تفأل حافظ
          </button>
          <button type="button" className="nav-tab-btn" data-active={route.view === 'discover'} onClick={() => navigateSection('discover')}>
            اطلس
          </button>
          <button type="button" className="nav-tab-btn" data-active={route.view === 'kashkool'} onClick={() => navigateSection('kashkool')}>
            کشکول
          </button>
        </nav>
      </header>

      {/* Main Route View */}
      {loading ? (
        <main className="editorial-state">
          <h2>در حال گشودن گنجینهٔ شعر پارسی...</h2>
          <p>بارگذاری فهرست سخنوران و نمایه‌های ادبی</p>
        </main>
      ) : error || !manifest ? (
        <main className="editorial-state">
          <h2>امکان بارگذاری فهرست گنجینه فراهم نشد</h2>
          <p>{error ?? 'پروندهٔ manifest.json در دسترس نیست.'}</p>
          <button type="button" className="editorial-btn editorial-btn-ruby" onClick={fetchManifest}>
            تلاش دوباره
          </button>
        </main>
      ) : route.view === 'home' ? (
        <EditorialHome
          manifest={manifest}
          onOpenPoet={navigateToPoem}
          onOpenCommandPalette={() => setPaletteOpen(true)}
        />
      ) : route.view === 'search' ? (
        <SearchStudio manifest={manifest} onOpenPoem={navigateToPoem} />
      ) : route.view === 'moshaereh' ? (
        <MoshaerehStudio manifest={manifest} onOpenPoem={navigateToPoem} />
      ) : route.view === 'fal' ? (
        <FalHafezStudio manifest={manifest} onOpenPoem={navigateToPoem} />
      ) : route.view === 'discover' ? (
        <DiscoveryAtlas manifest={manifest} onOpenPoem={navigateToPoem} />
      ) : route.view === 'kashkool' ? (
        <KashkoolView onOpenPoem={navigateToPoem} onOpenShareCard={setShareSubject} />
      ) : activePoet ? (
        <PoemReader
          poet={activePoet}
          bookSlug={route.bookSlug}
          poemId={route.poemId}
          highlightCoupletIndex={route.coupletIndex}
          settings={settings}
          onNavigateHome={navigateHome}
          onNavigateToPoem={navigateToPoem}
          onToggleZen={toggleZenMode}
          onOpenTypography={() => setTypoOpen(true)}
          onOpenShareCard={setShareSubject}
        />
      ) : (
        <main className="editorial-state">
          <h2>سخنور مورد نظر یافت نشد</h2>
          <p>نشانی درخواستی با هیچ‌یک از سخنوران موجود در گنجینه تطابق ندارد.</p>
          <button type="button" className="editorial-btn" onClick={navigateHome}>
            بازگشت به پیشخوان ادبی
          </button>
        </main>
      )}

      {/* Command Palette (Ctrl+K / /) */}
      {manifest && (
        <CommandPalette
          open={paletteOpen}
          manifest={manifest}
          onClose={() => setPaletteOpen(false)}
          onSelect={handleSearchSelect}
        />
      )}

      {/* Typography & Reading Mode Drawer */}
      <TypographyDrawer
        open={typoOpen}
        settings={settings}
        onUpdate={updateSettings}
        onReset={resetSettings}
        onClose={() => setTypoOpen(false)}
      />

      {/* Editorial Share Card Studio Modal */}
      <ShareCardModal subject={shareSubject} onClose={() => setShareSubject(null)} />
    </div>
  );
}

export default App;
