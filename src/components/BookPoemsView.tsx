import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ChevronLeft } from 'lucide-react';
import { loadBookPoems } from '../services/corpusService';
import type { BookMeta, PoemRecord, PoetMeta } from '../types/corpus';
import { includesPersianLoose, toPersianDigits } from '../utils/persian';

interface BookPoemsViewProps {
  poet: PoetMeta;
  book: BookMeta;
  onNavigateHome: () => void;
  onNavigatePoet: (poetSlug: string) => void;
  onSelectPoem: (poetSlug: string, bookSlug: string, poemId: string) => void;
}

const PAGE_SIZE = 100;

export function BookPoemsView({
  poet,
  book,
  onNavigateHome,
  onNavigatePoet,
  onSelectPoem,
}: BookPoemsViewProps) {
  const [poems, setPoems] = useState<PoemRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setVisibleCount(PAGE_SIZE);

    loadBookPoems(poet.slug, book)
      .then((list) => {
        if (active) {
          setPoems(list);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setError(err instanceof Error ? err.message : 'خطا در بارگذاری فهرست اشعار');
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [poet.slug, book]);

  const filtered = useMemo(() => {
    if (!query.trim()) return poems;
    return poems.filter((p) => {
      const incipit = p.couplets[0]?.[0] ?? '';
      return includesPersianLoose(p.title, query) || includesPersianLoose(incipit, query);
    });
  }, [poems, query]);

  const displayed = filtered.slice(0, visibleCount);

  return (
    <main className="studio-page">
      <nav className="breadcrumb-trail" aria-label="مسیر" style={{ marginBottom: '1.25rem' }}>
        <button type="button" className="breadcrumb-link" onClick={onNavigateHome}>
          پیشخوان ادبی
        </button>
        <ChevronLeft size={14} aria-hidden="true" />
        <button
          type="button"
          className="breadcrumb-link"
          onClick={() => onNavigatePoet(poet.slug)}
        >
          {poet.name}
        </button>
        <ChevronLeft size={14} aria-hidden="true" />
        <span className="breadcrumb-current">{book.title}</span>
      </nav>

      <header className="studio-header">
        <div>
          <div className="masthead-kicker">{poet.name}</div>
          <h1 className="studio-title">{book.title}</h1>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
          <input
            type="search"
            className="ledger-filter-input"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setVisibleCount(PAGE_SIZE);
            }}
            placeholder={`جستجو در ${book.title}...`}
            aria-label="فیلتر فهرست اشعار این کتاب"
          />
        </div>
      </header>

      {loading ? (
        <div className="editorial-state">
          <h2>در حال گشودن فهرست {book.title}...</h2>
        </div>
      ) : error ? (
        <div className="editorial-state">
          <h2>خطا در بارگذاری</h2>
          <p>{error}</p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="editorial-state">
          <h2>اثری با این عبارت یافت نشد</h2>
          <button type="button" className="editorial-btn" onClick={() => setQuery('')}>
            نمایش همهٔ فهرست
          </button>
        </div>
      ) : (
        <>
          <div
            style={{
              fontSize: 'var(--text-xs)',
              color: 'var(--ink-muted)',
              marginBottom: '0.75rem',
            }}
          >
            {toPersianDigits(filtered.length)} اثر
          </div>

          <div className="collection-list" role="list">
            {displayed.map((poem, idx) => (
              <button
                key={poem.id}
                type="button"
                role="listitem"
                className="collection-row"
                onClick={() => onSelectPoem(poet.slug, book.slug, poem.id)}
              >
                <span className="ledger-index">{toPersianDigits(idx + 1)}</span>
                <span style={{ minWidth: 0 }}>
                  <span className="collection-row-title">{poem.title}</span>
                  {poem.couplets[0]?.[0] && (
                    <span className="collection-row-sub">{poem.couplets[0][0]}</span>
                  )}
                </span>
                <span className="collection-row-meta">
                  {toPersianDigits(poem.couplets.length)} بیت
                </span>
                <span className="ledger-arrow" aria-hidden="true">
                  <ArrowLeft size={15} />
                </span>
              </button>
            ))}
          </div>

          {visibleCount < filtered.length && (
            <div style={{ marginTop: '1.5rem', textAlign: 'center' }}>
              <button
                type="button"
                className="editorial-btn"
                onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
              >
                نمایش موارد بیشتر ({toPersianDigits(filtered.length - visibleCount)} مورد باقی‌مانده)
              </button>
            </div>
          )}
        </>
      )}
    </main>
  );
}
