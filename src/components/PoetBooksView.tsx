import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ChevronLeft } from 'lucide-react';
import { loadPoetBio } from '../services/corpusService';
import type { PoetMeta } from '../types/corpus';
import { toPersianDigits } from '../utils/persian';

interface PoetBooksViewProps {
  poet: PoetMeta;
  onNavigateHome: () => void;
  onNavigatePoets: () => void;
  onSelectBook: (poetSlug: string, bookSlug: string) => void;
}

export function PoetBooksView({
  poet,
  onNavigateHome,
  onNavigatePoets,
  onSelectBook,
}: PoetBooksViewProps) {
  const [fullBio, setFullBio] = useState<string>('');

  useEffect(() => {
    let active = true;
    setFullBio('');
    loadPoetBio(poet.slug)
      .then((bio) => {
        if (active && bio) {
          setFullBio(bio);
        }
      })
      .catch(() => {
        // Fallback silently to poet.bio_short from manifest.json
      });
    return () => {
      active = false;
    };
  }, [poet.slug]);

  const bioParagraphs = useMemo(() => {
    const text = (fullBio || poet.bio_short || '').trim();
    if (!text) return [];
    return text
      .split(/\n+/)
      .map((p) => p.trim())
      .filter(Boolean);
  }, [fullBio, poet.bio_short]);

  return (
    <main className="studio-page">
      <nav className="breadcrumb-trail" aria-label="مسیر" style={{ marginBottom: '1.25rem' }}>
        <button type="button" className="breadcrumb-link" onClick={onNavigateHome}>
          پیشخان
        </button>
        <ChevronLeft size={14} aria-hidden="true" />
        <button type="button" className="breadcrumb-link" onClick={onNavigatePoets}>
          دفتر سخنوران
        </button>
        <ChevronLeft size={14} aria-hidden="true" />
        <span className="breadcrumb-current">{poet.name}</span>
      </nav>

      <header className="studio-header">
        <div>
          <div className="masthead-kicker">{poet.era}</div>
          <h1 className="studio-title">{poet.name}</h1>
          {bioParagraphs.length > 0 && (
            <div className="poet-bio-block">
              {bioParagraphs.map((para, idx) => (
                <p key={idx} className="studio-desc poet-bio-paragraph">
                  {para}
                </p>
              ))}
            </div>
          )}
        </div>
        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-muted)', whiteSpace: 'nowrap' }}>
          {toPersianDigits(poet.books.length)} کتاب · {toPersianDigits(poet.poem_count)} اثر ·{' '}
          {toPersianDigits(poet.couplet_count)} بیت
        </div>
      </header>

      <section aria-label={`فهرست آثار ${poet.name}`}>
        <h2 className="ledger-heading" style={{ marginBottom: '1rem' }}>
          فهرست کتاب‌ها
        </h2>

        <div className="collection-list" role="list">
          {poet.books.map((book, idx) => (
            <button
              key={book.slug}
              type="button"
              role="listitem"
              className="collection-row"
              onClick={() => onSelectBook(poet.slug, book.slug)}
            >
              <span className="ledger-index">{toPersianDigits(idx + 1)}</span>
              <span className="collection-row-title">{book.title}</span>
              <span className="collection-row-meta">
                {toPersianDigits(book.poem_count)} اثر · {toPersianDigits(book.couplet_count)} بیت
              </span>
              <span className="ledger-arrow" aria-hidden="true">
                <ArrowLeft size={15} />
              </span>
            </button>
          ))}
        </div>
      </section>
    </main>
  );
}
