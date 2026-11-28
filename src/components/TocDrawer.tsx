import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import type { BookMeta, PoemRecord, PoetMeta } from '../types/corpus';
import { normalizePersian, toPersianDigits } from '../utils/persian';

interface TocDrawerProps {
  open: boolean;
  poet: PoetMeta;
  activeBook: BookMeta;
  poems: PoemRecord[];
  activePoemId?: string;
  onSelectBook: (bookSlug: string) => void;
  onSelectPoem: (poemId: string) => void;
  onClose: () => void;
}

export function TocDrawer({
  open,
  poet,
  activeBook,
  poems,
  activePoemId,
  onSelectBook,
  onSelectPoem,
  onClose,
}: TocDrawerProps) {
  const [filterText, setFilterText] = useState('');

  const filteredPoems = useMemo(() => {
    const norm = normalizePersian(filterText);
    if (!norm) return poems;
    return poems.filter((p) => {
      const firstLine = p.couplets[0]?.[0] ?? '';
      return (
        normalizePersian(p.title).includes(norm) ||
        normalizePersian(firstLine).includes(norm)
      );
    });
  }, [poems, filterText]);

  if (!open) return null;

  return (
    <div
      className="drawer-backdrop"
      data-side="start"
      role="dialog"
      aria-modal="true"
      aria-label={`فهرست آثار ${poet.name}`}
      onClick={onClose}
    >
      <aside className="drawer-panel" onClick={(e) => e.stopPropagation()}>
        <header className="drawer-header">
          <div>
            <h2 className="drawer-title">فهرست {poet.name}</h2>
            <span style={{ fontSize: '0.76rem', color: 'var(--ink-muted)' }}>
              {toPersianDigits(poet.books.length)} دفتر · {toPersianDigits(poet.poem_count)} شعر
            </span>
          </div>
          <button
            type="button"
            className="editorial-btn"
            onClick={onClose}
            aria-label="بستن فهرست"
          >
            <X size={15} />
          </button>
        </header>

        <div className="drawer-body">
          {/* Book / Section Switcher */}
          {poet.books.length > 1 && (
            <div className="toc-book-tabs" aria-label="دفترها و بخش‌ها">
              {poet.books.map((book) => (
                <button
                  key={book.slug}
                  type="button"
                  className="toc-book-btn"
                  data-active={book.slug === activeBook.slug}
                  onClick={() => {
                    setFilterText('');
                    onSelectBook(book.slug);
                  }}
                >
                  {book.title} ({toPersianDigits(book.poem_count)})
                </button>
              ))}
            </div>
          )}

          {/* Filter within active book */}
          <input
            type="search"
            className="ledger-filter-input"
            style={{ width: '100%' }}
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder={`جستجو در ${activeBook.title}...`}
            aria-label="فیلتر اشعار این دفتر"
          />

          {/* Poem List */}
          <div className="toc-poem-list">
            {filteredPoems.length === 0 ? (
              <p style={{ color: 'var(--ink-muted)', fontSize: '0.86rem' }}>
                شعری با این عبارت در این دفتر یافت نشد.
              </p>
            ) : (
              filteredPoems.slice(0, 300).map((poem) => (
                <button
                  key={poem.id}
                  type="button"
                  className="toc-poem-item"
                  data-active={poem.id === activePoemId}
                  onClick={() => {
                    onSelectPoem(poem.id);
                    onClose();
                  }}
                >
                  <span className="toc-poem-title">{poem.title}</span>
                  {poem.couplets[0]?.[0] && (
                    <span className="toc-poem-inc">{poem.couplets[0][0]}</span>
                  )}
                </button>
              ))
            )}
            {filteredPoems.length > 300 && (
              <p style={{ fontSize: '0.78rem', color: 'var(--ink-muted)', paddingTop: '0.75rem' }}>
                نمایش {toPersianDigits(300)} شعر نخست از {toPersianDigits(filteredPoems.length)} — برای یافتن دقیق‌تر از فیلتر بالا استفاده کنید.
              </p>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}
