import { useMemo, useState } from 'react';
import { ArrowLeft, ChevronLeft } from 'lucide-react';
import type { CorpusManifest, PoetMeta } from '../types/corpus';
import { includesPersianLoose, toPersianDigits } from '../utils/persian';

interface PoetsDirectoryViewProps {
  manifest: CorpusManifest;
  onNavigateHome: () => void;
  onOpenPoetBooks: (poetSlug: string) => void;
}

const ERA_GROUPS = [
  { id: 'all', label: 'همهٔ دوره‌ها' },
  { id: 'featured', label: 'سخنوران شاخص' },
  { id: 'early', label: 'قرن ۴ تا ۶' },
  { id: 'iraqi', label: 'قرن ۷ تا ۹ (عراقی)' },
  { id: 'indian', label: 'قرن ۱۰ تا ۱۳ (هندی و بازگشت)' },
  { id: 'modern', label: 'قرن ۱۴ (معاصر)' },
] as const;

type EraGroupId = (typeof ERA_GROUPS)[number]['id'];

const FEATURED_POET_SLUGS = new Set([
  'hafez',
  'saadi',
  'moulavi',
  'ferdousi',
  'khayyam',
  'saeb',
]);

function matchesEraGroup(poet: PoetMeta, group: EraGroupId): boolean {
  if (group === 'all') return true;
  if (group === 'featured') return FEATURED_POET_SLUGS.has(poet.slug);
  if (group === 'early') return /قرن [۴۵۶]/.test(poet.era);
  if (group === 'iraqi') return /قرن [۷۸۹]/.test(poet.era);
  if (group === 'indian') return /قرن (۱۰|۱۱|۱۲|۱۳)/.test(poet.era);
  if (group === 'modern') return poet.era.includes('۱۴') || poet.era.includes('معاصر');
  return true;
}

export function PoetsDirectoryView({
  manifest,
  onNavigateHome,
  onOpenPoetBooks,
}: PoetsDirectoryViewProps) {
  const [eraGroup, setEraGroup] = useState<EraGroupId>('all');
  const [ledgerQuery, setLedgerQuery] = useState('');

  const filteredPoets = useMemo(() => {
    return manifest.poets.filter((poet) => {
      if (!matchesEraGroup(poet, eraGroup)) return false;
      if (!ledgerQuery.trim()) return true;
      return (
        includesPersianLoose(poet.name, ledgerQuery) ||
        includesPersianLoose(poet.era, ledgerQuery) ||
        includesPersianLoose(poet.bio_short, ledgerQuery)
      );
    });
  }, [manifest.poets, eraGroup, ledgerQuery]);

  return (
    <main className="studio-page">
      <nav className="breadcrumb-trail" aria-label="مسیر" style={{ marginBottom: '1.15rem' }}>
        <button type="button" className="breadcrumb-link" onClick={onNavigateHome}>
          پیشخوان
        </button>
        <ChevronLeft size={14} aria-hidden="true" />
        <span className="breadcrumb-current">دفتر سخنوران</span>
      </nav>

      <header className="studio-header">
        <div>
          <div className="masthead-kicker">
            {toPersianDigits(manifest.stats.poet_count)} سخنور ·{' '}
            {toPersianDigits(manifest.stats.poem_count)} اثر ·{' '}
            {toPersianDigits(manifest.stats.couplet_count)} بیت
          </div>
          <h1 className="studio-title">دفتر سخنوران</h1>
          <p className="studio-desc">
            نام هر سخنور را برگزینید تا فهرست کتاب‌های او گشوده شود؛ یا بر پایهٔ دورهٔ
            ادبی و نام سخنور فیلتر کنید.
          </p>
        </div>

        <div className="ledger-controls">
          <input
            type="search"
            className="ledger-filter-input"
            value={ledgerQuery}
            onChange={(e) => setLedgerQuery(e.target.value)}
            placeholder="فیلتر نام سخنور یا دوره..."
            aria-label="فیلتر فهرست سخنوران"
          />
        </div>
      </header>

      <div className="era-strip" role="tablist" aria-label="فیلتر دورهٔ ادبی">
        {ERA_GROUPS.map((g) => (
          <button
            key={g.id}
            type="button"
            role="tab"
            aria-selected={eraGroup === g.id}
            className="era-pill"
            data-active={eraGroup === g.id}
            onClick={() => setEraGroup(g.id)}
          >
            {g.label}
          </button>
        ))}
      </div>

      <div className="poet-ledger" role="list">
        <div className="ledger-row ledger-row-head" aria-hidden="true">
          <span>ردیف</span>
          <span>نام سخنور</span>
          <span className="ledger-era">دورهٔ ادبی</span>
          <span className="ledger-bio">معرفی کوتاه</span>
          <span className="ledger-counts">شمارگان اثر</span>
          <span className="ledger-arrow" />
        </div>

        {filteredPoets.length === 0 ? (
          <div className="editorial-state">
            <h2>سخنوری با این مشخصات یافت نشد</h2>
            <p>فیلتر جستجو یا دورهٔ ادبی را تغییر دهید تا فهرست کامل سخنوران نمایش داده شود.</p>
            <button
              type="button"
              className="editorial-btn"
              onClick={() => {
                setLedgerQuery('');
                setEraGroup('all');
              }}
            >
              نمایش همهٔ سخنوران
            </button>
          </div>
        ) : (
          filteredPoets.map((poet, index) => (
            <button
              key={poet.slug}
              type="button"
              role="listitem"
              className="ledger-row ledger-row-item"
              onClick={() => onOpenPoetBooks(poet.slug)}
            >
              <span className="ledger-index">{toPersianDigits(index + 1)}</span>
              <span className="ledger-name">{poet.name}</span>
              <span className="ledger-era">{poet.era}</span>
              <span className="ledger-bio">{poet.bio_short}</span>
              <span className="ledger-counts">
                {toPersianDigits(poet.books.length)} کتاب · {toPersianDigits(poet.poem_count)} اثر
              </span>
              <span className="ledger-arrow" aria-hidden="true">
                <ArrowLeft size={15} />
              </span>
            </button>
          ))
        )}
      </div>
    </main>
  );
}
