import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Search, Sparkles } from 'lucide-react';
import { loadDailyFeaturedCouplet } from '../services/corpusService';
import type { BookMeta, CorpusManifest, PoemRecord, PoetMeta } from '../types/corpus';
import { getDailySeed, normalizePersian, toPersianDigits } from '../utils/persian';

interface EditorialHomeProps {
  manifest: CorpusManifest;
  onOpenPoet: (poetSlug: string, bookSlug?: string, poemId?: string) => void;
  onOpenCommandPalette: () => void;
}

interface DailyFeature {
  poet: PoetMeta;
  book: BookMeta;
  poem: PoemRecord;
  couplet: [string, string];
  coupletIndex: number;
}

const ERA_GROUPS = [
  { id: 'all', label: 'همهٔ دوره‌ها' },
  { id: 'early', label: 'قرن ۴ تا ۶' },
  { id: 'iraqi', label: 'قرن ۷ تا ۹ (عراقی)' },
  { id: 'indian', label: 'قرن ۱۰ تا ۱۳ (هندی و بازگشت)' },
  { id: 'modern', label: 'قرن ۱۴ (معاصر)' },
] as const;

type EraGroupId = (typeof ERA_GROUPS)[number]['id'];

function matchesEraGroup(era: string, group: EraGroupId): boolean {
  if (group === 'all') return true;
  if (group === 'early') return /قرن [۴۵۶]/.test(era);
  if (group === 'iraqi') return /قرن [۷۸۹]/.test(era);
  if (group === 'indian') return /قرن (۱۰|۱۱|۱۲|۱۳)/.test(era);
  if (group === 'modern') return era.includes('۱۴') || era.includes('معاصر');
  return true;
}

export function EditorialHome({
  manifest,
  onOpenPoet,
  onOpenCommandPalette,
}: EditorialHomeProps) {
  const [daily, setDaily] = useState<DailyFeature | null>(null);
  const [eraGroup, setEraGroup] = useState<EraGroupId>('all');
  const [ledgerQuery, setLedgerQuery] = useState('');

  useEffect(() => {
    let active = true;
    const seed = getDailySeed();
    loadDailyFeaturedCouplet(manifest, seed)
      .then((res) => {
        if (active && res) setDaily(res);
      })
      .catch(() => {
        // Non-blocking: home ledger remains fully usable
      });
    return () => {
      active = false;
    };
  }, [manifest]);

  const filteredPoets = useMemo(() => {
    const norm = normalizePersian(ledgerQuery);
    return manifest.poets.filter((poet) => {
      if (!matchesEraGroup(poet.era, eraGroup)) return false;
      if (!norm) return true;
      return (
        normalizePersian(poet.name).includes(norm) ||
        normalizePersian(poet.era).includes(norm) ||
        normalizePersian(poet.bio_short).includes(norm)
      );
    });
  }, [manifest.poets, eraGroup, ledgerQuery]);

  return (
    <main className="editorial-home">
      {/* Asymmetric Editorial Masthead */}
      <section className="masthead" aria-label="پیشخوان ادبی">
        <div className="masthead-lead">
          <div>
            <div className="masthead-kicker">چاپ انتقادی دیجیتال · آفلاین و بی‌نیاز از سرور</div>
            <h1 className="masthead-title">گنجینهٔ شعر پارسی</h1>
            <p className="masthead-subtitle">
              قرائت‌خانهٔ ویراستهٔ آثار شاعران کهن و معاصر ایران؛ با چیدمان استاندارد ابیات،
              تقطیع عروضی و جستجوی آنی در تمامی دواوین.
            </p>
          </div>

          <div className="masthead-stats" aria-label="آمار گنجینه">
            <div className="stat-item">
              <span className="stat-value">{toPersianDigits(manifest.stats.poet_count)}</span>
              <span className="stat-label">سخنور</span>
            </div>
            <div className="stat-item">
              <span className="stat-value">{toPersianDigits(manifest.stats.poem_count)}</span>
              <span className="stat-label">شعر و قطعه</span>
            </div>
            <div className="stat-item">
              <span className="stat-value">{toPersianDigits(manifest.stats.couplet_count)}</span>
              <span className="stat-label">بیت نمایه‌شده</span>
            </div>
          </div>
        </div>

        {/* Featured Daily Couplet with Lacquer Ruby Seal Typography */}
        <article className="daily-couplet-panel" aria-label="بیت برگزیدهٔ روز">
          <div className="daily-header">
            <span className="ruby-seal-badge">
              <Sparkles size={13} aria-hidden="true" />
              مهر روز · بیت برگزیده
            </span>
            <button
              type="button"
              className="editorial-btn"
              onClick={onOpenCommandPalette}
            >
              <Search size={14} />
              <span>جستجوی سریع</span>
              <span className="kbd-chip">/</span>
            </button>
          </div>

          {daily ? (
            <>
              <div className="daily-verse-block">
                <p className="daily-hemistich">{daily.couplet[0]}</p>
                <p className="daily-hemistich daily-hemistich-second">{daily.couplet[1]}</p>
              </div>
              <div className="daily-footer">
                <div className="daily-attribution">
                  <strong>{daily.poet.name}</strong> — {daily.book.title} ({daily.poem.title})
                </div>
                <button
                  type="button"
                  className="editorial-btn editorial-btn-ruby"
                  onClick={() => onOpenPoet(daily.poet.slug, daily.book.slug, daily.poem.id)}
                >
                  <span>قرائت کامل شعر</span>
                  <ArrowLeft size={14} />
                </button>
              </div>
            </>
          ) : (
            <div className="daily-verse-block">
              <p className="daily-hemistich" style={{ color: 'var(--ink-muted)' }}>
                در حال گشودن دیوان برگزیدهٔ روز...
              </p>
            </div>
          )}
        </article>
      </section>

      {/* Architectural Typographic Poet Ledger (فهرست سخنوران) */}
      <section aria-label="فهرست سخنوران">
        <div className="ledger-section-header">
          <h2 className="ledger-heading">
            دفتر سخنوران ({toPersianDigits(filteredPoets.length)})
          </h2>
          <div className="ledger-controls">
            <input
              type="search"
              className="ledger-filter-input"
              value={ledgerQuery}
              onChange={(e) => setLedgerQuery(e.target.value)}
              placeholder="فیلتر نام شاعر یا دوره..."
              aria-label="فیلتر فهرست شاعران"
            />
          </div>
        </div>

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
            <span>دورهٔ ادبی</span>
            <span>معرفی کوتاه</span>
            <span style={{ textAlign: 'end' }}>شمارگان اثر</span>
            <span />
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
                onClick={() => onOpenPoet(poet.slug, poet.books[0]?.slug)}
              >
                <span className="ledger-index">{toPersianDigits(index + 1)}</span>
                <span className="ledger-name">{poet.name}</span>
                <span className="ledger-era">{poet.era}</span>
                <span className="ledger-bio">{poet.bio_short}</span>
                <span className="ledger-counts">
                  {toPersianDigits(poet.poem_count)} شعر · {toPersianDigits(poet.couplet_count)} بیت
                </span>
                <span className="ledger-arrow" aria-hidden="true">
                  <ArrowLeft size={15} />
                </span>
              </button>
            ))
          )}
        </div>
      </section>
    </main>
  );
}
