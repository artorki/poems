import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Shuffle } from 'lucide-react';
import { useSingleLineSheetFit } from '../hooks/useSingleLineSheetFit';
import { loadRandomDiscovery, loadThemesCatalog } from '../services/corpusService';
import type {
  BookMeta,
  CorpusManifest,
  PoemRecord,
  PoetMeta,
  ThemeEntry,
} from '../types/corpus';
import { isProseLikeHemistich, toPersianDigits } from '../utils/persian';

interface DiscoveryAtlasProps {
  manifest: CorpusManifest;
  onOpenPoem: (poetSlug: string, bookSlug: string | undefined, poemId: string, coupletIndex?: number) => void;
}

interface RandomPick {
  poet: PoetMeta;
  book: BookMeta;
  poem: PoemRecord;
  couplet: [string, string];
  coupletIndex: number;
}

export function DiscoveryAtlas({ manifest, onOpenPoem }: DiscoveryAtlasProps) {
  const [randomPoetScope, setRandomPoetScope] = useState<string>('');
  const [randomPick, setRandomPick] = useState<RandomPick | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const [themes, setThemes] = useState<ThemeEntry[]>([]);
  const [activeThemeId, setActiveThemeId] = useState<string>('');
  const [atlasPoetFilter, setAtlasPoetFilter] = useState<string>('');
  const [themesError, setThemesError] = useState<string | null>(null);
  const dailyBlockRef = useRef<HTMLDivElement | null>(null);

  useSingleLineSheetFit(
    dailyBlockRef,
    {
      selector: '.daily-hemistich:not(.hemistich-prose)',
      mode: 'sheet',
      safetyPx: 8,
    },
    [randomPick?.poem.id, randomPick?.coupletIndex],
  );

  const poetNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const p of manifest.poets) map[p.slug] = p.name;
    return map;
  }, [manifest.poets]);

  const rollRandom = useCallback(
    async (scope: string) => {
      setRefreshing(true);
      try {
        const pick = await loadRandomDiscovery(manifest, scope || undefined);
        if (pick) setRandomPick(pick);
      } finally {
        setRefreshing(false);
      }
    },
    [manifest],
  );

  useEffect(() => {
    rollRandom(randomPoetScope);
  }, [rollRandom, randomPoetScope]);

  useEffect(() => {
    let active = true;
    loadThemesCatalog()
      .then((catalog) => {
        if (active) {
          setThemes(catalog.themes);
          if (catalog.themes.length) {
            setActiveThemeId(catalog.themes[0].id);
          }
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setThemesError(err instanceof Error ? err.message : 'خطا در بارگذاری اطلس موضوعی');
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const activeTheme = useMemo(
    () => themes.find((t) => t.id === activeThemeId) ?? themes[0] ?? null,
    [themes, activeThemeId],
  );

  const filteredSamples = useMemo(() => {
    if (!activeTheme) return [];
    if (!atlasPoetFilter) return activeTheme.samples;
    return activeTheme.samples.filter((s) => s.p === atlasPoetFilter);
  }, [activeTheme, atlasPoetFilter]);

  return (
    <main className="studio-page">
      <header className="studio-header">
        <div>
          <div className="masthead-kicker">کشف تصادفی و نقشه‌برداری مضامین کلاسیک</div>
          <h1 className="studio-title">بیت اتفاقی و اطلس موضوعی</h1>
          <p className="studio-desc">
            گشتی آزاد میان آثار {toPersianDigits(manifest.stats.poet_count)} سخنور با انتخاب تصادفی اثر و بیت، یا کاوش موضوعی در هشت
            قلمرو اصلی ادب فارسی.
          </p>
        </div>
      </header>

      <section className="random-stage" data-refreshing={refreshing} aria-label="اثر و بیت اتفاقی">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '0.75rem',
            marginBottom: '1.25rem',
          }}
        >
          <span className="ruby-seal-badge">بیت اتفاقی</span>
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <select
              className="editorial-select"
              style={{ width: '12rem' }}
              value={randomPoetScope}
              onChange={(e) => setRandomPoetScope(e.target.value)}
              aria-label="دامنهٔ سخنور برای انتخاب تصادفی"
            >
              <option value="">همهٔ سخنوران</option>
              {manifest.poets.map((p) => (
                <option key={p.slug} value={p.slug}>{p.name}</option>
              ))}
            </select>
            <button
              type="button"
              className="editorial-btn editorial-btn-ruby"
              onClick={() => rollRandom(randomPoetScope)}
              disabled={refreshing}
            >
              <Shuffle size={14} />
              <span>بیت تازه</span>
            </button>
          </div>
        </div>

        {randomPick ? (
          <>
            <div ref={dailyBlockRef} className="daily-verse-block">
              <p className={`daily-hemistich${isProseLikeHemistich(randomPick.couplet[0]) ? ' hemistich-prose' : ''}`}>
                {randomPick.couplet[0]}
              </p>
              {randomPick.couplet[1] && (
                <p className={`daily-hemistich${isProseLikeHemistich(randomPick.couplet[1]) ? ' hemistich-prose' : ''}`}>
                  {randomPick.couplet[1]}
                </p>
              )}
            </div>
            <div className="daily-footer" style={{ marginTop: '1.1rem' }}>
              <div className="daily-attribution">
                <strong>{randomPick.poet.name}</strong> · {randomPick.book.title} ({randomPick.poem.title})
                {randomPick.poem.meter_hint && (
                  <span style={{ color: 'var(--accent-jade)', marginInlineStart: '0.5rem' }}>
                    · {randomPick.poem.meter_hint.meter_name}
                  </span>
                )}
              </div>
              <button
                type="button"
                className="editorial-btn"
                onClick={() =>
                  onOpenPoem(
                    randomPick.poet.slug,
                    randomPick.book.slug,
                    randomPick.poem.id,
                    randomPick.coupletIndex,
                  )
                }
              >
                <span>مطالعهٔ کامل اثر</span>
                <ArrowLeft size={14} />
              </button>
            </div>
          </>
        ) : (
          <p style={{ color: 'var(--ink-muted)' }}>در حال انتخاب بیتی از گنجینه...</p>
        )}
      </section>

      <section aria-label="اطلس موضوعی ادب فارسی">
        <div className="ledger-section-header">
          <h2 className="ledger-heading">اطلس موضوعی ادب فارسی</h2>
          <select
            className="editorial-select"
            style={{ width: '13rem' }}
            value={atlasPoetFilter}
            onChange={(e) => setAtlasPoetFilter(e.target.value)}
            aria-label="فیلتر سخنور در اطلس موضوعی"
          >
            <option value="">همهٔ سخنوران</option>
            {manifest.poets.map((p) => (
              <option key={p.slug} value={p.slug}>{p.name}</option>
            ))}
          </select>
        </div>

        {themesError ? (
          <div className="editorial-state">
            <h2>خطا در بارگذاری اطلس</h2>
            <p>{themesError}</p>
          </div>
        ) : (
          <>
            <div className="themes-grid" role="tablist" aria-label="موضوعات کلاسیک">
              {themes.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={activeTheme?.id === t.id}
                  className="theme-tile"
                  data-active={activeTheme?.id === t.id}
                  onClick={() => setActiveThemeId(t.id)}
                >
                  <strong style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: '1rem' }}>
                    {t.name}
                  </strong>
                  <span style={{ fontSize: 'var(--text-xs)', color: 'var(--accent-jade)' }}>
                    {toPersianDigits(t.poem_count)} اثر نمایه‌شده
                  </span>
                </button>
              ))}
            </div>

            {activeTheme && (
              <div>
                <div style={{ marginBottom: '1rem', fontSize: 'var(--text-xs)', color: 'var(--ink-muted)', lineHeight: 1.9 }}>
                  کلیدواژه‌ها: {activeTheme.keywords.slice(0, 14).join('، ')}
                </div>

                {filteredSamples.length === 0 ? (
                  <div className="editorial-state">
                    <h2>نمونه‌ای برای این سخنور در فهرست منتخب این موضوع نیست</h2>
                    <p>فیلتر سخنور را روی «همهٔ سخنوران» قرار دهید یا در بخش جستجو موضوع را فیلتر کنید.</p>
                  </div>
                ) : (
                  filteredSamples.map((sample, idx) => (
                    <article key={`${sample.id}-${idx}`} className="search-hit-row">
                      <div className="search-hit-meta">
                        <span>
                          <strong style={{ color: 'var(--ink-primary)' }}>
                            {poetNameMap[sample.p] ?? sample.p}
                          </strong>{' '}
                          · {sample.t}
                        </span>
                        <button
                          type="button"
                          className="editorial-btn"
                          onClick={() => onOpenPoem(sample.p, undefined, sample.id, 0)}
                        >
                          <span>مطالعهٔ اثر</span>
                          <ArrowLeft size={13} />
                        </button>
                      </div>
                      <div style={{ fontFamily: 'var(--font-poetry)', fontWeight: 'var(--reader-font-weight)', fontSize: 'var(--reader-font-size)', lineHeight: 'var(--reader-line-height)', textAlign: 'center' }}>
                        {sample.b}
                      </div>
                    </article>
                  ))
                )}
              </div>
            )}
          </>
        )}
      </section>
    </main>
  );
}
