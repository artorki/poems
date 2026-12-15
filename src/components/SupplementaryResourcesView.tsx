import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  ExternalLink,
  Image as ImageIcon,
  Library,
  Music,
  RotateCcw,
  Search,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  isSafeHttpUrl,
  isSafeMediaUrl,
  loadEnrichmentPoemIndex,
  loadStaticEnrichmentRegistry,
  type PoemManuscriptRecord,
  type PoemSongRecord,
} from '../services/enrichmentService';
import type { CorpusManifest, PoetMeta } from '../types/corpus';
import { includesPersianLoose, isProseLikeHemistich, toPersianDigits } from '../utils/persian';

interface SupplementaryResourcesViewProps {
  manifest: CorpusManifest;
  onNavigateHome: () => void;
  onOpenPoem: (poetSlug: string, bookSlug: string, poemId: string) => void;
}

type ResourceTab = 'all' | 'manuscripts' | 'songs';

interface EnrichedWorkEntry {
  poemId: string;
  numericId: number;
  poetSlug: string;
  poetName: string;
  bookSlug: string;
  bookTitle: string;
  bookOrder: number;
  poemTitle: string;
  m1: string;
  m2: string;
  manuscripts: PoemManuscriptRecord[];
  songs: PoemSongRecord[];
  searchHaystack: string;
}

interface PoetAggregate {
  slug: string;
  name: string;
  poemCount: number;
  manuscriptPoemCount: number;
  songPoemCount: number;
  manuscriptCount: number;
  songCount: number;
}

const PAGE_SIZE = 20;
const COLLAPSED_SONG_LIMIT = 4;

function extractNumericId(poemId: string): number {
  const parts = poemId.split('-');
  const tail = Number(parts[parts.length - 1]);
  return Number.isFinite(tail) ? tail : 0;
}

function getPlatformLabel(url?: string): string {
  if (!url) return 'شنیدن';
  if (url.includes('open.spotify.com')) return 'اسپاتیفای';
  if (url.includes('soundcloud.com')) return 'ساندکلود';
  return 'شنیدن';
}

export function SupplementaryResourcesView({
  manifest,
  onNavigateHome,
  onOpenPoem,
}: SupplementaryResourcesViewProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [works, setWorks] = useState<EnrichedWorkEntry[]>([]);

  const [resourceTab, setResourceTab] = useState<ResourceTab>('all');
  const [selectedPoet, setSelectedPoet] = useState<string>('all');
  const [selectedBook, setSelectedBook] = useState<string>('all');
  const [selectedVocalist, setSelectedVocalist] = useState<string>('all');
  const [selectedLibrary, setSelectedLibrary] = useState<string>('all');
  const [query, setQuery] = useState<string>('');
  const [page, setPage] = useState<number>(1);
  const [showAllPoets, setShowAllPoets] = useState<boolean>(false);
  const [expandedSongs, setExpandedSongs] = useState<Record<string, boolean>>({});
  const [zoomedMs, setZoomedMs] = useState<PoemManuscriptRecord | null>(null);

  const resultsTopRef = useRef<HTMLDivElement | null>(null);

  const loadData = useCallback(() => {
    let active = true;
    setLoading(true);
    setError(null);

    Promise.all([loadStaticEnrichmentRegistry(), loadEnrichmentPoemIndex()])
      .then(([registry, poemIndex]) => {
        if (!active) return;

        const poetMap = new Map<string, PoetMeta>();
        for (const p of manifest.poets) {
          poetMap.set(p.slug, p);
        }

        const allPoemIds = new Set<string>([
          ...Object.keys(registry.manuscripts ?? {}),
          ...Object.keys(registry.songs ?? {}),
        ]);

        const poetVolume = new Map<string, number>();
        const entries: EnrichedWorkEntry[] = [];

        for (const poemId of allPoemIds) {
          const manuscripts = (registry.manuscripts?.[poemId] ?? []).filter((ms) =>
            isSafeMediaUrl(ms.imageUrl),
          );
          const songs = registry.songs?.[poemId] ?? [];
          if (!manuscripts.length && !songs.length) continue;

          const poetSlug = poemId.replace(/-\d+$/, '');
          const poet = poetMap.get(poetSlug);
          if (!poet) continue;

          const tuple = poemIndex.poems?.[poemId];
          const bookSlug = tuple?.[0] || poet.books[0]?.slug || '';
          const bookIndex = poet.books.findIndex((b) => b.slug === bookSlug);
          const book = bookIndex >= 0 ? poet.books[bookIndex] : poet.books[0];
          const bookTitle = book?.title ?? bookSlug;
          const poemTitle = tuple?.[1] || `اثر ${toPersianDigits(extractNumericId(poemId))}`;
          const m1 = tuple?.[2] || '';
          const m2 = tuple?.[3] || '';

          poetVolume.set(poetSlug, (poetVolume.get(poetSlug) ?? 0) + manuscripts.length + songs.length);

          const msText = manuscripts
            .map((m) => `${m.title} ${m.library} ${m.century ?? ''} ${m.catalogRef ?? ''}`)
            .join(' ');
          const songText = songs
            .map((s) => `${s.title} ${s.vocalist} ${s.album ?? ''} ${s.year ?? ''}`)
            .join(' ');

          entries.push({
            poemId,
            numericId: extractNumericId(poemId),
            poetSlug,
            poetName: poet.name,
            bookSlug,
            bookTitle,
            bookOrder: bookIndex >= 0 ? bookIndex : 999,
            poemTitle,
            m1,
            m2,
            manuscripts,
            songs,
            searchHaystack: `${poet.name} ${bookTitle} ${poemTitle} ${m1} ${m2} ${msText} ${songText}`,
          });
        }

        entries.sort((a, b) => {
          const volDiff = (poetVolume.get(b.poetSlug) ?? 0) - (poetVolume.get(a.poetSlug) ?? 0);
          if (volDiff !== 0) return volDiff;
          if (a.poetSlug !== b.poetSlug) return a.poetName.localeCompare(b.poetName, 'fa');
          if (a.bookOrder !== b.bookOrder) return a.bookOrder - b.bookOrder;
          return a.numericId - b.numericId;
        });

        setWorks(entries);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'خطا در بارگذاری پیوندها و منابع تکمیلی');
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [manifest.poets]);

  useEffect(() => {
    return loadData();
  }, [loadData]);

  useEffect(() => {
    if (!zoomedMs) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setZoomedMs(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [zoomedMs]);

  const totals = useMemo(() => {
    let totalManuscripts = 0;
    let totalSongs = 0;
    let msPoems = 0;
    let songPoems = 0;
    const poetSet = new Set<string>();

    for (const w of works) {
      poetSet.add(w.poetSlug);
      if (w.manuscripts.length > 0) {
        msPoems += 1;
        totalManuscripts += w.manuscripts.length;
      }
      if (w.songs.length > 0) {
        songPoems += 1;
        totalSongs += w.songs.length;
      }
    }

    return {
      totalPoems: works.length,
      totalManuscripts,
      totalSongs,
      msPoems,
      songPoems,
      poetCount: poetSet.size,
    };
  }, [works]);

  // Works matching active resource tab (all / manuscripts / songs)
  const tabWorks = useMemo(() => {
    if (resourceTab === 'manuscripts') {
      return works.filter((w) => w.manuscripts.length > 0);
    }
    if (resourceTab === 'songs') {
      return works.filter((w) => w.songs.length > 0);
    }
    return works;
  }, [works, resourceTab]);

  // Poet aggregates for the active tab
  const poetAggregates = useMemo<PoetAggregate[]>(() => {
    const map = new Map<string, PoetAggregate>();
    for (const w of tabWorks) {
      let agg = map.get(w.poetSlug);
      if (!agg) {
        agg = {
          slug: w.poetSlug,
          name: w.poetName,
          poemCount: 0,
          manuscriptPoemCount: 0,
          songPoemCount: 0,
          manuscriptCount: 0,
          songCount: 0,
        };
        map.set(w.poetSlug, agg);
      }
      agg.poemCount += 1;
      if (w.manuscripts.length > 0) {
        agg.manuscriptPoemCount += 1;
        agg.manuscriptCount += w.manuscripts.length;
      }
      if (w.songs.length > 0) {
        agg.songPoemCount += 1;
        agg.songCount += w.songs.length;
      }
    }

    return [...map.values()].sort((a, b) => {
      const scoreA =
        resourceTab === 'manuscripts'
          ? a.manuscriptCount
          : resourceTab === 'songs'
            ? a.songCount
            : a.manuscriptCount + a.songCount;
      const scoreB =
        resourceTab === 'manuscripts'
          ? b.manuscriptCount
          : resourceTab === 'songs'
            ? b.songCount
            : b.manuscriptCount + b.songCount;
      return scoreB - scoreA;
    });
  }, [tabWorks, resourceTab]);

  // Ensure selectedPoet remains valid when switching tabs
  useEffect(() => {
    if (selectedPoet !== 'all' && !poetAggregates.some((p) => p.slug === selectedPoet)) {
      setSelectedPoet('all');
      setSelectedBook('all');
    }
  }, [poetAggregates, selectedPoet]);

  // Books available for the selected poet in active tab
  const bookOptions = useMemo(() => {
    if (selectedPoet === 'all') return [];
    const map = new Map<string, { slug: string; title: string; order: number; count: number }>();
    for (const w of tabWorks) {
      if (w.poetSlug !== selectedPoet) continue;
      const prev = map.get(w.bookSlug);
      if (prev) {
        prev.count += 1;
      } else {
        map.set(w.bookSlug, {
          slug: w.bookSlug,
          title: w.bookTitle,
          order: w.bookOrder,
          count: 1,
        });
      }
    }
    return [...map.values()].sort((a, b) => a.order - b.order);
  }, [tabWorks, selectedPoet]);

  // Vocalist & Library dropdown options scoped to current tab + poet + book
  const { vocalistOptions, libraryOptions } = useMemo(() => {
    const vocalists = new Map<string, number>();
    const libraries = new Map<string, number>();

    for (const w of tabWorks) {
      if (selectedPoet !== 'all' && w.poetSlug !== selectedPoet) continue;
      if (selectedBook !== 'all' && w.bookSlug !== selectedBook) continue;

      if (resourceTab !== 'manuscripts') {
        for (const s of w.songs) {
          vocalists.set(s.vocalist, (vocalists.get(s.vocalist) ?? 0) + 1);
        }
      }
      if (resourceTab !== 'songs') {
        for (const ms of w.manuscripts) {
          libraries.set(ms.library, (libraries.get(ms.library) ?? 0) + 1);
        }
      }
    }

    return {
      vocalistOptions: [...vocalists.entries()].sort((a, b) => b[1] - a[1]),
      libraryOptions: [...libraries.entries()].sort((a, b) => b[1] - a[1]),
    };
  }, [tabWorks, selectedPoet, selectedBook, resourceTab]);

  useEffect(() => {
    if (
      selectedVocalist !== 'all' &&
      !vocalistOptions.some(([v]) => v === selectedVocalist)
    ) {
      setSelectedVocalist('all');
    }
  }, [vocalistOptions, selectedVocalist]);

  useEffect(() => {
    if (
      selectedLibrary !== 'all' &&
      !libraryOptions.some(([l]) => l === selectedLibrary)
    ) {
      setSelectedLibrary('all');
    }
  }, [libraryOptions, selectedLibrary]);

  // Final filtered works list
  const filteredWorks = useMemo(() => {
    const trimmedQuery = query.trim();
    const results: EnrichedWorkEntry[] = [];

    for (const w of tabWorks) {
      if (selectedPoet !== 'all' && w.poetSlug !== selectedPoet) continue;
      if (selectedBook !== 'all' && w.bookSlug !== selectedBook) continue;

      const visibleManuscripts =
        resourceTab === 'songs'
          ? []
          : selectedLibrary === 'all'
            ? w.manuscripts
            : w.manuscripts.filter((ms) => ms.library === selectedLibrary);

      const visibleSongs =
        resourceTab === 'manuscripts'
          ? []
          : selectedVocalist === 'all'
            ? w.songs
            : w.songs.filter((s) => s.vocalist === selectedVocalist);

      if (selectedLibrary !== 'all' && visibleManuscripts.length === 0) continue;
      if (selectedVocalist !== 'all' && visibleSongs.length === 0) continue;
      if (!visibleManuscripts.length && !visibleSongs.length) continue;

      if (trimmedQuery && !includesPersianLoose(w.searchHaystack, trimmedQuery)) {
        continue;
      }

      results.push({
        ...w,
        manuscripts: visibleManuscripts,
        songs: visibleSongs,
      });
    }

    return results;
  }, [tabWorks, selectedPoet, selectedBook, selectedLibrary, selectedVocalist, resourceTab, query]);

  // Reset page when filters change
  useEffect(() => {
    setPage(1);
  }, [resourceTab, selectedPoet, selectedBook, selectedLibrary, selectedVocalist, query]);

  const totalPages = Math.max(1, Math.ceil(filteredWorks.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * PAGE_SIZE;
  const pageItems = filteredWorks.slice(pageStart, pageStart + PAGE_SIZE);

  const visiblePoets = showAllPoets ? poetAggregates : poetAggregates.slice(0, 14);
  const hasActiveFilters =
    selectedPoet !== 'all' ||
    selectedBook !== 'all' ||
    selectedVocalist !== 'all' ||
    selectedLibrary !== 'all' ||
    query.trim().length > 0;

  const handlePageChange = (nextPage: number) => {
    setPage(nextPage);
    resultsTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleResetFilters = () => {
    setSelectedPoet('all');
    setSelectedBook('all');
    setSelectedVocalist('all');
    setSelectedLibrary('all');
    setQuery('');
    setPage(1);
  };

  return (
    <main className="studio-page">
      <nav className="breadcrumb-trail" aria-label="مسیر" style={{ marginBottom: '1.15rem' }}>
        <button type="button" className="breadcrumb-link" onClick={onNavigateHome}>
          پیشخان
        </button>
        <ChevronLeft size={14} aria-hidden="true" />
        <span className="breadcrumb-current">نسخ خطی و موسیقی‌ها</span>
      </nav>

      <header className="studio-header">
        <div>
          <div className="masthead-kicker">پیوندها و منابع تکمیلی تمامی آثار</div>
          <h1 className="studio-title">نسخ خطی و موسیقی‌ها</h1>
          <p className="studio-desc">
            فهرست جامع و تفکیک‌شدهٔ نسخه‌های خطی با نمایش باکیفیت و تصنیف‌ها و آهنگ‌های اجراشده
            بر پایهٔ اشعار سخنوران ادب فارسی؛ با امکان مرور بر اساس شاعر، کتاب، خواننده و گنجینه.
          </p>
        </div>

        {!loading && !error && (
          <div className="resources-stats-strip" aria-label="آمار منابع تکمیلی">
            <div className="resources-stat-chip">
              <strong>{toPersianDigits(totals.totalPoems)}</strong>
              <span>اثر دارای منبع</span>
            </div>
            <div className="resources-stat-chip">
              <strong>{toPersianDigits(totals.totalManuscripts)}</strong>
              <span>نسخهٔ خطی ({toPersianDigits(totals.msPoems)} اثر)</span>
            </div>
            <div className="resources-stat-chip">
              <strong>{toPersianDigits(totals.totalSongs)}</strong>
              <span>آهنگ اجراشده ({toPersianDigits(totals.songPoems)} اثر)</span>
            </div>
          </div>
        )}
      </header>

      {loading ? (
        <div className="editorial-state">
          <h2>در حال بارگذاری پیوندها و منابع تکمیلی...</h2>
          <p>فهرست نسخه‌های خطی و آهنگ‌های اجراشدهٔ تمامی آثار در حال آماده‌سازی است.</p>
        </div>
      ) : error ? (
        <div className="editorial-state">
          <h2>بارگذاری منابع تکمیلی با خطا روبه‌رو شد</h2>
          <p>{error}</p>
          <button type="button" className="editorial-btn editorial-btn-ruby" onClick={loadData}>
            تلاش دوباره
          </button>
        </div>
      ) : (
        <>
          {/* 1. Resource Kind Tabs (Separated Breakdown) */}
          <div className="resources-tabs-row" role="tablist" aria-label="تفکیک نوع منابع">
            <button
              type="button"
              role="tab"
              aria-selected={resourceTab === 'all'}
              className="supp-tab-btn"
              data-active={resourceTab === 'all'}
              onClick={() => setResourceTab('all')}
            >
              <Library size={14} />
              <span>همهٔ منابع ({toPersianDigits(totals.totalPoems)} اثر)</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={resourceTab === 'manuscripts'}
              className="supp-tab-btn"
              data-active={resourceTab === 'manuscripts'}
              onClick={() => setResourceTab('manuscripts')}
            >
              <ImageIcon size={14} />
              <span>نسخ خطی ({toPersianDigits(totals.totalManuscripts)} برگ در {toPersianDigits(totals.msPoems)} اثر)</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={resourceTab === 'songs'}
              className="supp-tab-btn"
              data-active={resourceTab === 'songs'}
              onClick={() => setResourceTab('songs')}
            >
              <Music size={14} />
              <span>آهنگ‌های اجراشده ({toPersianDigits(totals.totalSongs)} قطعه در {toPersianDigits(totals.songPoems)} اثر)</span>
            </button>
          </div>

          {/* 2. Poet Breakdown Strip */}
          <section className="resources-poets-panel" aria-label="تفکیک بر اساس سخنور">
            <div className="resources-panel-head">
              <span className="facet-label">تفکیک سخنوران ({toPersianDigits(poetAggregates.length)} سخنور)</span>
              {poetAggregates.length > 14 && (
                <button
                  type="button"
                  className="breadcrumb-link"
                  style={{ fontSize: 'var(--text-xs)' }}
                  onClick={() => setShowAllPoets((prev) => !prev)}
                >
                  {showAllPoets
                    ? 'نمایش سخنوران شاخص'
                    : `نمایش همهٔ ${toPersianDigits(poetAggregates.length)} سخنور`}
                </button>
              )}
            </div>

            <div className="resources-poet-chips">
              <button
                type="button"
                className="resources-poet-chip"
                data-active={selectedPoet === 'all'}
                onClick={() => {
                  setSelectedPoet('all');
                  setSelectedBook('all');
                }}
              >
                <strong>همهٔ سخنوران</strong>
                <span>{toPersianDigits(tabWorks.length)} اثر</span>
              </button>

              {visiblePoets.map((p) => {
                const countSummary =
                  resourceTab === 'manuscripts'
                    ? `${toPersianDigits(p.manuscriptCount)} نسخه`
                    : resourceTab === 'songs'
                      ? `${toPersianDigits(p.songCount)} آهنگ`
                      : [
                          p.manuscriptCount > 0 ? `${toPersianDigits(p.manuscriptCount)} نسخه` : '',
                          p.songCount > 0 ? `${toPersianDigits(p.songCount)} آهنگ` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ');

                return (
                  <button
                    key={p.slug}
                    type="button"
                    className="resources-poet-chip"
                    data-active={selectedPoet === p.slug}
                    onClick={() => {
                      setSelectedPoet(p.slug);
                      setSelectedBook('all');
                    }}
                  >
                    <strong>{p.name}</strong>
                    <span>{countSummary}</span>
                  </button>
                );
              })}
            </div>

            {/* Book Breakdown Pills when a specific poet is selected */}
            {selectedPoet !== 'all' && bookOptions.length > 1 && (
              <div className="resources-books-row">
                <span className="facet-label" style={{ marginInlineEnd: '0.35rem' }}>
                  کتاب‌ها:
                </span>
                <button
                  type="button"
                  className="era-pill"
                  data-active={selectedBook === 'all'}
                  onClick={() => setSelectedBook('all')}
                >
                  همهٔ کتاب‌ها
                </button>
                {bookOptions.map((b) => (
                  <button
                    key={b.slug}
                    type="button"
                    className="era-pill"
                    data-active={selectedBook === b.slug}
                    onClick={() => setSelectedBook(b.slug)}
                  >
                    {b.title} ({toPersianDigits(b.count)})
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* 3. Search & Secondary Facet Filters */}
          <div className="resources-filters-bar">
            <div className="resources-search-wrap">
              <Search size={15} className="resources-search-icon" aria-hidden="true" />
              <input
                type="search"
                className="editorial-input"
                style={{ paddingInlineStart: '2.1rem' }}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="جست‌وجو در عنوان شعر، مطلع، نام قطعه، خواننده، آلبوم یا کتابخانه..."
                aria-label="جست‌وجو در نسخ خطی و موسیقی‌ها"
              />
            </div>

            {resourceTab !== 'songs' && libraryOptions.length > 0 && (
              <select
                className="editorial-select"
                value={selectedLibrary}
                onChange={(e) => setSelectedLibrary(e.target.value)}
                aria-label="فیلتر بر اساس کتابخانه یا موزه"
              >
                <option value="all">همهٔ کتابخانه‌ها و موزه‌ها</option>
                {libraryOptions.map(([lib, cnt]) => (
                  <option key={lib} value={lib}>
                    {lib} ({toPersianDigits(cnt)})
                  </option>
                ))}
              </select>
            )}

            {resourceTab !== 'manuscripts' && vocalistOptions.length > 0 && (
              <select
                className="editorial-select"
                value={selectedVocalist}
                onChange={(e) => setSelectedVocalist(e.target.value)}
                aria-label="فیلتر بر اساس خواننده"
              >
                <option value="all">همهٔ خوانندگان و هنرمندان</option>
                {vocalistOptions.map(([voc, cnt]) => (
                  <option key={voc} value={voc}>
                    {voc} ({toPersianDigits(cnt)})
                  </option>
                ))}
              </select>
            )}

            {hasActiveFilters && (
              <button
                type="button"
                className="editorial-btn"
                onClick={handleResetFilters}
                title="پاک‌کردن فیلترها"
              >
                <RotateCcw size={14} />
                <span>بازنشانی</span>
              </button>
            )}
          </div>

          {/* 4. Results Summary & Paginated Breakdown List */}
          <div ref={resultsTopRef} className="resources-results-meta">
            <span>
              {filteredWorks.length === 0
                ? 'هیچ اثری با فیلترهای انتخاب‌شده یافت نشد'
                : `نمایش ${toPersianDigits(pageStart + 1)} تا ${toPersianDigits(
                    Math.min(pageStart + PAGE_SIZE, filteredWorks.length),
                  )} از ${toPersianDigits(filteredWorks.length)} اثر`}
            </span>
            {totalPages > 1 && (
              <span>
                صفحهٔ {toPersianDigits(safePage)} از {toPersianDigits(totalPages)}
              </span>
            )}
          </div>

          {filteredWorks.length === 0 ? (
            <div className="editorial-state">
              <h2>منبعی با این مشخصات یافت نشد</h2>
              <p>فیلتر سخنور، خواننده، کتابخانه یا عبارت جست‌وجو را تغییر دهید.</p>
              <button type="button" className="editorial-btn" onClick={handleResetFilters}>
                نمایش همهٔ منابع
              </button>
            </div>
          ) : (
            <section className="resources-works-list" aria-label="فهرست آثار و منابع تکمیلی">
              {pageItems.map((item) => {
                const showMs = resourceTab !== 'songs' && item.manuscripts.length > 0;
                const showSongs = resourceTab !== 'manuscripts' && item.songs.length > 0;
                const isSongsExpanded = Boolean(expandedSongs[item.poemId]);
                const displayedSongs =
                  isSongsExpanded || item.songs.length <= COLLAPSED_SONG_LIMIT
                    ? item.songs
                    : item.songs.slice(0, COLLAPSED_SONG_LIMIT);

                return (
                  <article key={item.poemId} className="resource-work-card">
                    <header className="resource-work-head">
                      <div className="resource-work-title-wrap">
                        <div className="resource-work-breadcrumb">
                          <strong>{item.poetName}</strong>
                          <span className="meta-sep"> · </span>
                          <span>{item.bookTitle}</span>
                          <span className="meta-sep"> · </span>
                          <span className="resource-work-poem-title">{item.poemTitle}</span>
                        </div>
                        <div className="resource-work-badges">
                          {item.manuscripts.length > 0 && resourceTab !== 'songs' && (
                            <span className="resource-count-badge" data-kind="manuscript">
                              <ImageIcon size={12} aria-hidden="true" />
                              {toPersianDigits(item.manuscripts.length)} نسخهٔ خطی
                            </span>
                          )}
                          {item.songs.length > 0 && resourceTab !== 'manuscripts' && (
                            <span className="resource-count-badge" data-kind="song">
                              <Music size={12} aria-hidden="true" />
                              {toPersianDigits(item.songs.length)} آهنگ
                            </span>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        className="editorial-btn editorial-btn-ruby"
                        onClick={() => onOpenPoem(item.poetSlug, item.bookSlug, item.poemId)}
                      >
                        <BookOpen size={14} />
                        <span>مطالعهٔ اثر</span>
                        <ArrowLeft size={13} />
                      </button>
                    </header>

                    {(item.m1 || item.m2) && (
                      <div className="resource-work-couplet">
                        {item.m1 && (
                          <span className={isProseLikeHemistich(item.m1) ? 'hemistich-prose' : ''}>
                            {item.m1}
                          </span>
                        )}
                        {item.m2 && (
                          <>
                            <span className="meta-sep"> / </span>
                            <span className={isProseLikeHemistich(item.m2) ? 'hemistich-prose' : ''}>
                              {item.m2}
                            </span>
                          </>
                        )}
                      </div>
                    )}

                    {/* Separated Sub-Blocks: Manuscripts & Performed Songs */}
                    <div className="resource-work-sections">
                      {showMs && (
                        <div className="resource-subblock">
                          <h2 className="resource-subblock-title">
                            <ImageIcon size={14} aria-hidden="true" />
                            <span>نسخه‌های خطی ({toPersianDigits(item.manuscripts.length)})</span>
                          </h2>
                          <div className="manuscripts-grid">
                            {item.manuscripts.map((ms) => (
                              <figure key={ms.id} className="manuscript-card">
                                <button
                                  type="button"
                                  className="manuscript-thumb-btn"
                                  onClick={() => setZoomedMs(ms)}
                                  aria-label={`بزرگ‌نمایی ${ms.title}`}
                                >
                                  <img src={ms.imageUrl} alt={ms.title} loading="lazy" />
                                  <span className="manuscript-zoom-badge">
                                    <ZoomIn size={14} />
                                  </span>
                                </button>
                                <figcaption className="manuscript-caption">
                                  <strong>{ms.title}</strong>
                                  <span>
                                    {ms.library}
                                    {ms.century ? ` · ${ms.century}` : ''}
                                    {ms.catalogRef ? ` · ${ms.catalogRef}` : ''}
                                  </span>
                                </figcaption>
                              </figure>
                            ))}
                          </div>
                        </div>
                      )}

                      {showSongs && (
                        <div className="resource-subblock">
                          <h2 className="resource-subblock-title">
                            <Music size={14} aria-hidden="true" />
                            <span>آهنگ‌ها و تصنیف‌های اجراشده ({toPersianDigits(item.songs.length)})</span>
                          </h2>
                          <div className="enrichment-list">
                            {displayedSongs.map((s) => {
                              const hasUrl = Boolean(s.platformUrl && isSafeHttpUrl(s.platformUrl));
                              const platformLabel = getPlatformLabel(s.platformUrl);

                              const content = (
                                <>
                                  <div className="similar-item-top">
                                    <div>
                                      <strong style={{ color: 'var(--ink-primary)' }}>
                                        {s.title}
                                      </strong>
                                      <span className="meta-sep"> · </span>
                                      <span>خواننده: {s.vocalist}</span>
                                      {s.album && <span> · آلبوم: {s.album}</span>}
                                      {s.year && <span> ({toPersianDigits(s.year)})</span>}
                                    </div>
                                    {hasUrl && (
                                      <span className="editorial-btn">
                                        <span>{platformLabel}</span>
                                        <ExternalLink size={13} />
                                      </span>
                                    )}
                                  </div>
                                  {s.authorName && (
                                    <div className="similar-reasons">
                                      ارسال‌شده توسط: {s.authorName}
                                    </div>
                                  )}
                                </>
                              );

                              return hasUrl ? (
                                <a
                                  key={s.id}
                                  href={s.platformUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="similar-item song-link-item"
                                >
                                  {content}
                                </a>
                              ) : (
                                <article key={s.id} className="similar-item">
                                  {content}
                                </article>
                              );
                            })}
                          </div>

                          {item.songs.length > COLLAPSED_SONG_LIMIT && (
                            <div style={{ marginTop: '0.65rem' }}>
                              <button
                                type="button"
                                className="editorial-btn"
                                onClick={() =>
                                  setExpandedSongs((prev) => ({
                                    ...prev,
                                    [item.poemId]: !prev[item.poemId],
                                  }))
                                }
                              >
                                {isSongsExpanded ? (
                                  <>
                                    <ChevronUp size={14} />
                                    <span>نمایش کمتر</span>
                                  </>
                                ) : (
                                  <>
                                    <ChevronDown size={14} />
                                    <span>
                                      مشاهدهٔ همهٔ {toPersianDigits(item.songs.length)} آهنگ
                                    </span>
                                  </>
                                )}
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </section>
          )}

          {/* Pagination Controls */}
          {totalPages > 1 && (
            <nav className="resources-pagination" aria-label="صفحه‌بندی نتایج">
              <button
                type="button"
                className="editorial-btn"
                disabled={safePage <= 1}
                onClick={() => handlePageChange(safePage - 1)}
              >
                <ArrowRight size={14} />
                <span>صفحهٔ قبل</span>
              </button>

              <span className="resources-page-indicator">
                صفحهٔ {toPersianDigits(safePage)} از {toPersianDigits(totalPages)}
              </span>

              <button
                type="button"
                className="editorial-btn"
                disabled={safePage >= totalPages}
                onClick={() => handlePageChange(safePage + 1)}
              >
                <span>صفحهٔ بعد</span>
                <ArrowLeft size={14} />
              </button>
            </nav>
          )}
        </>
      )}

      {/* Manuscript Lightbox Zoom Modal */}
      {zoomedMs && isSafeMediaUrl(zoomedMs.imageUrl) && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={zoomedMs.title}
          onClick={() => setZoomedMs(null)}
        >
          <div className="manuscript-lightbox" onClick={(e) => e.stopPropagation()}>
            <header className="drawer-header">
              <div>
                <h3 className="drawer-title">{zoomedMs.title}</h3>
                <span style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-muted)' }}>
                  {zoomedMs.library}
                  {zoomedMs.century ? ` · ${zoomedMs.century}` : ''}
                  {zoomedMs.catalogRef ? ` · ${zoomedMs.catalogRef}` : ''}
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                {zoomedMs.sourceUrl && isSafeHttpUrl(zoomedMs.sourceUrl) && (
                  <a
                    href={zoomedMs.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="editorial-btn"
                  >
                    <span>گنجینهٔ گنجور</span>
                    <ExternalLink size={13} />
                  </a>
                )}
                <button
                  type="button"
                  className="editorial-btn"
                  onClick={() => setZoomedMs(null)}
                  aria-label="بستن بزرگ‌نمایی"
                >
                  <X size={15} />
                </button>
              </div>
            </header>
            <div className="manuscript-lightbox-body">
              <img src={zoomedMs.imageUrl} alt={zoomedMs.title} />
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
