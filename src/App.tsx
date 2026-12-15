import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Menu, Moon, Search, SlidersHorizontal, Sun, X } from 'lucide-react';
import { AssistantView } from './components/AssistantView';
import { BookPoemsView } from './components/BookPoemsView';
import { BrandLogo } from './components/BrandLogo';
import { CommandPalette } from './components/CommandPalette';
import { DiscoveryAtlas } from './components/DiscoveryAtlas';
import { EditorialHome } from './components/EditorialHome';
import { FalHafezStudio } from './components/FalHafezStudio';
import { FeaturesGuideView } from './components/FeaturesGuideView';
import { ForYouFeed } from './components/ForYouFeed';
import { KashkoolView } from './components/KashkoolView';
import { MoshaerehStudio } from './components/MoshaerehStudio';
import { PoemReader } from './components/PoemReader';
import { PoetBooksView } from './components/PoetBooksView';
import { PoetsDirectoryView } from './components/PoetsDirectoryView';
import { SearchStudio } from './components/SearchStudio';
import { ShareCardModal } from './components/ShareCardModal';
import { SupplementaryResourcesView } from './components/SupplementaryResourcesView';
import { TypographyDrawer } from './components/TypographyDrawer';
import { useHashRouter } from './hooks/useHashRouter';
import { useReaderSettings } from './hooks/useReaderSettings';
import type { AssistantPoemContext } from './services/assistantService';
import { loadManifest } from './services/corpusService';
import type { CorpusManifest, SearchResultItem, ShareCardSubject } from './types/corpus';
import type { ForYouCardItem } from './utils/forYouEngine';

export function App() {
  const {
    route,
    navigateHome,
    navigateSection,
    navigateToPoet,
    navigateToBook,
    navigateToPoem,
  } = useHashRouter();
  const {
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
  } = useReaderSettings();

  const [manifest, setManifest] = useState<CorpusManifest | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [menuOpen, setMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [typoOpen, setTypoOpen] = useState(false);
  const [shareSubject, setShareSubject] = useState<ShareCardSubject | null>(null);
  const [assistantContext, setAssistantContext] = useState<AssistantPoemContext | null>(null);
  const [assistantLaunchKey, setAssistantLaunchKey] = useState(0);
  const prevRouteViewRef = useRef(route.view);

  useEffect(() => {
    if (prevRouteViewRef.current === 'assistant' && route.view !== 'assistant') {
      setAssistantContext(null);
    }
    prevRouteViewRef.current = route.view;
  }, [route.view]);

  const fetchManifest = useCallback(() => {
    setLoading(true);
    setError(null);
    loadManifest()
      .then((data) => {
        setManifest(data);
        setLoading(false);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'خطا در بارگذاری فهرست ایوان');
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    fetchManifest();
  }, [fetchManifest]);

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
        if (shareSubject) setShareSubject(null);
        else if (paletteOpen) setPaletteOpen(false);
        else if (typoOpen) setTypoOpen(false);
        else if (menuOpen) setMenuOpen(false);
        else if (settings.zenMode && !document.querySelector('[role="dialog"]')) {
          updateSettings({ zenMode: false });
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [shareSubject, paletteOpen, typoOpen, menuOpen, settings.zenMode, updateSettings]);

  const activePoet = useMemo(() => {
    if (!manifest) return null;
    if (
      route.view === 'poet-books' ||
      route.view === 'book-poems' ||
      route.view === 'reader'
    ) {
      return manifest.poets.find((p) => p.slug === route.poetSlug) ?? null;
    }
    return null;
  }, [manifest, route]);

  const activeBook = useMemo(() => {
    if (!activePoet || route.view !== 'book-poems') return null;
    return activePoet.books.find((b) => b.slug === route.bookSlug) ?? activePoet.books[0] ?? null;
  }, [activePoet, route]);

  const handleSearchSelect = useCallback(
    (item: SearchResultItem) => {
      if (item.kind === 'poet') {
        navigateToPoet(item.poetSlug);
      } else {
        navigateToPoem(item.poetSlug, item.bookSlug, item.poemId);
      }
    },
    [navigateToPoet, navigateToPoem],
  );

  const openAssistantWithContext = useCallback(
    (ctx: AssistantPoemContext) => {
      setAssistantContext(ctx);
      setAssistantLaunchKey((prev) => prev + 1);
      navigateSection('assistant');
    },
    [navigateSection],
  );

  const handleAskAssistantFromForYou = useCallback(
    (card: ForYouCardItem) => {
      const primary = card.couplets[0];
      const selectedCouplet = primary
        ? primary[1]
          ? `${primary[0]}\n${primary[1]}`
          : primary[0]
        : undefined;
      const excerptText = card.couplets
        .map(([a, b]) => (b ? `${a}\n${b}` : a))
        .join('\n\n');

      openAssistantWithContext({
        poetSlug: card.poetSlug,
        poetName: card.poetName,
        bookSlug: card.bookSlug,
        bookTitle: card.bookTitle,
        poemId: card.poemId,
        poemTitle: card.poemTitle,
        coupletIndex: card.coupletIndex,
        selectedCouplet,
        text: excerptText,
      });
    },
    [openAssistantWithContext],
  );

  useEffect(() => {
    if (route.view !== 'reader' && settings.zenMode) {
      updateSettings({ zenMode: false });
    }
  }, [route.view, settings.zenMode, updateSettings]);

  const isReaderView = route.view === 'reader';
  const isForYouView = route.view === 'for-you';

  return (
    <div
      className={`app-shell${settings.zenMode ? ' zen-active' : ''}${
        isForYouView ? ' app-shell-foryou' : ''
      }`}
    >
      {/* Clean Editorial Topbar */}
      <header className="editorial-topbar">
        <div className="topbar-inner">
          <button
            type="button"
            className="brand-anchor"
            onClick={navigateHome}
            aria-label="ایوان — صفحهٔ اصلی"
          >
            <BrandLogo variant="header" decorative />
          </button>

          {!isReaderView && (
            <nav className="topbar-nav" aria-label="بخش‌های اصلی">
              <button
                type="button"
                className="nav-tab-btn"
                data-active={route.view === 'home'}
                onClick={navigateHome}
              >
                پیشخان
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
                data-active={route.view === 'assistant'}
                onClick={() => {
                  setAssistantContext(null);
                  navigateSection('assistant');
                }}
              >
                دستیار شخصی
              </button>
              <button
                type="button"
                className="nav-tab-btn"
                data-active={route.view === 'kashkool'}
                onClick={() => navigateSection('kashkool')}
              >
                کشکول
              </button>
              <button
                type="button"
                className="nav-tab-btn"
                data-active={route.view === 'for-you'}
                onClick={() => navigateSection('for-you')}
              >
                برای شما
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
                data-active={route.view === 'moshaereh'}
                onClick={() => navigateSection('moshaereh')}
              >
                مشاعره
              </button>
              <button
                type="button"
                className="nav-tab-btn"
                data-active={route.view === 'poets' || route.view === 'poet-books' || route.view === 'book-poems'}
                onClick={() => navigateSection('poets')}
              >
                دفتر سخنوران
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
                data-active={route.view === 'resources'}
                onClick={() => navigateSection('resources')}
              >
                نسخ خطی و موسیقی‌ها
              </button>
              <button
                type="button"
                className="nav-tab-btn"
                data-active={route.view === 'guide'}
                onClick={() => navigateSection('guide')}
              >
                معرفی امکانات
              </button>
            </nav>
          )}

          <div className="topbar-actions">
            <button
              type="button"
              className="editorial-btn"
              onClick={() => setMenuOpen(true)}
              aria-label="گشودن منو"
            >
              <Menu size={15} />
              <span>منو</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Route View */}
      {loading ? (
        <main className="editorial-state">
          <h2>در حال گشودن ایوان...</h2>
          <p>بارگذاری فهرست سخنوران و نمایه‌های ادبی</p>
        </main>
      ) : error || !manifest ? (
        <main className="editorial-state">
          <h2>امکان بارگذاری فهرست ایوان فراهم نشد</h2>
          <p>{error ?? 'پروندهٔ manifest.json در دسترس نیست.'}</p>
          <button type="button" className="editorial-btn editorial-btn-ruby" onClick={fetchManifest}>
            تلاش دوباره
          </button>
        </main>
      ) : route.view === 'home' ? (
        <EditorialHome
          manifest={manifest}
          onNavigateSection={navigateSection}
          onOpenPoem={navigateToPoem}
          onOpenCommandPalette={() => setPaletteOpen(true)}
        />
      ) : route.view === 'poets' ? (
        <PoetsDirectoryView
          manifest={manifest}
          onNavigateHome={navigateHome}
          onOpenPoetBooks={navigateToPoet}
        />
      ) : route.view === 'for-you' ? (
        <ForYouFeed
          manifest={manifest}
          onOpenPoem={navigateToPoem}
          onOpenShareCard={setShareSubject}
          onAskAssistant={handleAskAssistantFromForYou}
        />
      ) : route.view === 'assistant' ? (
        <AssistantView
          manifest={manifest}
          initialContext={assistantContext}
          contextLaunchKey={assistantLaunchKey}
          onDismissContext={() => setAssistantContext(null)}
          onOpenPoem={navigateToPoem}
        />
      ) : route.view === 'resources' ? (
        <SupplementaryResourcesView
          manifest={manifest}
          onNavigateHome={navigateHome}
          onOpenPoem={navigateToPoem}
        />
      ) : route.view === 'guide' ? (
        <FeaturesGuideView
          manifest={manifest}
          onNavigateHome={navigateHome}
          onNavigateSection={navigateSection}
        />
      ) : route.view === 'search' ? (
        <SearchStudio manifest={manifest} onOpenPoem={navigateToPoem} />
      ) : route.view === 'moshaereh' ? (
        <MoshaerehStudio manifest={manifest} onOpenPoem={navigateToPoem} />
      ) : route.view === 'fal' ? (
        <FalHafezStudio manifest={manifest} settings={settings} onOpenPoem={navigateToPoem} />
      ) : route.view === 'discover' ? (
        <DiscoveryAtlas manifest={manifest} onOpenPoem={navigateToPoem} />
      ) : route.view === 'kashkool' ? (
        <KashkoolView onOpenPoem={navigateToPoem} onOpenShareCard={setShareSubject} />
      ) : route.view === 'poet-books' && activePoet ? (
        <PoetBooksView
          poet={activePoet}
          onNavigateHome={navigateHome}
          onNavigatePoets={() => navigateSection('poets')}
          onSelectBook={navigateToBook}
        />
      ) : route.view === 'book-poems' && activePoet && activeBook ? (
        <BookPoemsView
          poet={activePoet}
          book={activeBook}
          onNavigateHome={navigateHome}
          onNavigatePoet={navigateToPoet}
          onSelectPoem={navigateToPoem}
        />
      ) : route.view === 'reader' && activePoet ? (
        <PoemReader
          manifest={manifest}
          poet={activePoet}
          bookSlug={route.bookSlug}
          poemId={route.poemId}
          highlightCoupletIndex={route.coupletIndex}
          settings={settings}
          onNavigateHome={navigateHome}
          onNavigatePoet={navigateToPoet}
          onNavigateBook={navigateToBook}
          onNavigateToPoem={navigateToPoem}
          onToggleZen={toggleZenMode}
          onOpenShareCard={setShareSubject}
          onAskAssistant={openAssistantWithContext}
        />
      ) : (
        <main className="editorial-state">
          <h2>صفحهٔ مورد نظر یافت نشد</h2>
          <p>نشانی درخواستی با هیچ‌یک از سخنوران یا کتاب‌های موجود تطابق ندارد.</p>
          <button type="button" className="editorial-btn" onClick={navigateHome}>
            بازگشت به پیشخان
          </button>
        </main>
      )}

      {/* Subtle Site Footer */}
      {!isForYouView && (
        <footer className="site-footer">
          توسعه‌دهنده: امین‌رضا ترکی
        </footer>
      )}

      {/* Unified Menu Drawer */}
      {menuOpen && (
        <div
          className="drawer-backdrop"
          data-side="end"
          role="dialog"
          aria-modal="true"
          aria-label="منوی ایوان"
          onClick={() => setMenuOpen(false)}
        >
          <aside className="drawer-panel" onClick={(e) => e.stopPropagation()}>
            <header className="drawer-header">
              <h2 className="drawer-title">منو</h2>
              <button
                type="button"
                className="editorial-btn"
                onClick={() => setMenuOpen(false)}
                aria-label="بستن منو"
              >
                <X size={15} />
              </button>
            </header>

            <div className="drawer-body">
              <div className="menu-section-label">بخش‌ها</div>
              <nav className="menu-nav-list" aria-label="ناوبری کامل">
                <button
                  type="button"
                  className="menu-nav-item"
                  data-active={route.view === 'home'}
                  onClick={() => {
                    navigateHome();
                    setMenuOpen(false);
                  }}
                >
                  <span>پیشخان</span>
                </button>
                <button
                  type="button"
                  className="menu-nav-item"
                  data-active={route.view === 'for-you'}
                  onClick={() => {
                    navigateSection('for-you');
                    setMenuOpen(false);
                  }}
                >
                  <span>برای شما</span>
                </button>
                <button
                  type="button"
                  className="menu-nav-item"
                  data-active={route.view === 'assistant'}
                  onClick={() => {
                    setAssistantContext(null);
                    navigateSection('assistant');
                    setMenuOpen(false);
                  }}
                >
                  <span>دستیار شخصی ادب پارسی</span>
                </button>
                <button
                  type="button"
                  className="menu-nav-item"
                  data-active={route.view === 'poets'}
                  onClick={() => {
                    navigateSection('poets');
                    setMenuOpen(false);
                  }}
                >
                  <span>دفتر سخنوران</span>
                </button>
                <button
                  type="button"
                  className="menu-nav-item"
                  data-active={route.view === 'search'}
                  onClick={() => {
                    navigateSection('search');
                    setMenuOpen(false);
                  }}
                >
                  <span>جستجوی پیشرفته</span>
                </button>
                <button
                  type="button"
                  className="menu-nav-item"
                  data-active={route.view === 'moshaereh'}
                  onClick={() => {
                    navigateSection('moshaereh');
                    setMenuOpen(false);
                  }}
                >
                  <span>تالار مشاعره</span>
                </button>
                <button
                  type="button"
                  className="menu-nav-item"
                  data-active={route.view === 'fal'}
                  onClick={() => {
                    navigateSection('fal');
                    setMenuOpen(false);
                  }}
                >
                  <span>تفأل به دیوان حافظ</span>
                </button>
                <button
                  type="button"
                  className="menu-nav-item"
                  data-active={route.view === 'discover'}
                  onClick={() => {
                    navigateSection('discover');
                    setMenuOpen(false);
                  }}
                >
                  <span>بیت اتفاقی و اطلس موضوعی</span>
                </button>
                <button
                  type="button"
                  className="menu-nav-item"
                  data-active={route.view === 'kashkool'}
                  onClick={() => {
                    navigateSection('kashkool');
                    setMenuOpen(false);
                  }}
                >
                  <span>کشکول شخصی</span>
                </button>
                <button
                  type="button"
                  className="menu-nav-item"
                  data-active={route.view === 'resources'}
                  onClick={() => {
                    navigateSection('resources');
                    setMenuOpen(false);
                  }}
                >
                  <span>نسخ خطی و موسیقی‌ها</span>
                </button>
                <button
                  type="button"
                  className="menu-nav-item mobile-only-nav-item"
                  data-active={route.view === 'guide'}
                  onClick={() => {
                    navigateSection('guide');
                    setMenuOpen(false);
                  }}
                >
                  <span>معرفی امکانات سایت</span>
                </button>
              </nav>

              <div className="menu-section-label">ابزارها و تنظیمات نمایش</div>
              <div className="menu-nav-list">
                <button
                  type="button"
                  className="menu-nav-item"
                  onClick={() => {
                    setMenuOpen(false);
                    setPaletteOpen(true);
                  }}
                >
                  <span>جستجوی سریع</span>
                  <Search size={15} />
                </button>
                <button
                  type="button"
                  className="menu-nav-item"
                  onClick={() => {
                    setMenuOpen(false);
                    setTypoOpen(true);
                  }}
                >
                  <span>تنظیمات قلم و صفحه‌آرایی</span>
                  <SlidersHorizontal size={15} />
                </button>
                <button
                  type="button"
                  className="menu-nav-item"
                  onClick={() => {
                    toggleTheme();
                    setMenuOpen(false);
                  }}
                >
                  <span>
                    {settings.theme === 'paper' ? 'فعال‌سازی حالت شب‌خوانی' : 'بازگشت به حالت کاغذی'}
                  </span>
                  {settings.theme === 'paper' ? <Moon size={15} /> : <Sun size={15} />}
                </button>
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* Command Palette */}
      {manifest && (
        <CommandPalette
          open={paletteOpen}
          prewarm={menuOpen}
          manifest={manifest}
          onClose={() => setPaletteOpen(false)}
          onSelect={handleSearchSelect}
        />
      )}

      {/* Typography & Settings Drawer */}
      <TypographyDrawer
        open={typoOpen}
        settings={settings}
        customFontReady={customFontReady}
        onUpdate={updateSettings}
        onApplyCustomFontFile={applyCustomFontFile}
        onApplyCustomSystemFont={applyCustomSystemFont}
        onClearCustomFont={clearCustomFont}
        onReset={resetSettings}
        onClose={() => setTypoOpen(false)}
      />

      {/* Editorial Share Card Studio Modal */}
      <ShareCardModal
        subject={shareSubject}
        fontFamily={activeFontFamily}
        onClose={() => setShareSubject(null)}
      />
    </div>
  );
}

export default App;
