import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Search, X } from 'lucide-react';
import type {
  CorpusManifest,
  DeepSearchHit,
  DeepSearchTarget,
} from '../types/corpus';
import { resolveAppBaseUrl } from '../utils/baseUrl';
import { includesPersianLoose, isProseLikeHemistich, normalizePersian, toPersianDigits } from '../utils/persian';

interface SearchStudioProps {
  manifest: CorpusManifest;
  onOpenPoem: (poetSlug: string, bookSlug: string, poemId: string, coupletIndex?: number) => void;
}

const TARGET_OPTIONS: Array<{ id: DeepSearchTarget; label: string }> = [
  { id: 'couplet', label: 'هم‌نشینی در یک بیت' },
  { id: 'poem', label: 'هم‌نشینی در یک اثر' },
  { id: 'phrase', label: 'عبارت دقیق ("...")' },
  { id: 'rhyme', label: 'قافیه و ردیف' },
];

const FORMS_LIST = ['غزل', 'رباعی', 'مثنوی', 'قصیده', 'قطعه', 'شعر نو', 'نثر'];

const COMMON_METERS = [
  'هزج مثمن سالم',
  'هزج مسدس محذوف',
  'هزج مثمن اخرب',
  'هزج مثمن اخرب مکفوف محذوف',
  'هزج مسدس اخرب مقبوض محذوف',
  'هزج مثمن مقبوض',
  'رمل مثمن محذوف',
  'رمل مثمن سالم',
  'رمل مسدس محذوف',
  'رمل مثمن مخبون محذوف',
  'رمل مثمن مشکول',
  'رمل مسدس مخبون محذوف',
  'مضارع مثمن اخرب',
  'مضارع مثمن اخرب مکفوف محذوف',
  'مضارع مسدس اخرب',
  'مجتث مثمن مخبون محذوف',
  'مجتث مثمن مخبون اصلم',
  'متقارب مثمن محذوف',
  'متقارب مثمن سالم',
  'متقارب مثمن اثلم',
  'خفیف مسدس مخبون محذوف',
  'رجز مثمن سالم',
  'رجز مثمن مطوی مخبون',
  'رجز مسدس سالم',
  'سریع مسدس مطوی مکشوف',
  'منسرح مثمن مطوی مکشوف',
  'منسرح مثمن مطوی منحور',
  'متدارک مثمن مخبون',
  'کامل مثمن سالم',
  'رباعی (هزج اخرب مقبوض ابتر)',
  'رباعی (هزج اخرب مکفوف مجبوب)',
];

const THEMES_LIST = [
  'عشق و وصال',
  'فراق و حسرت',
  'عرفان و سلوک',
  'می و ساقی',
  'طبیعت و بهار',
  'پند و حکمت',
  'حماسه و پهلوانی',
  'شکایت از روزگار',
];

function renderHighlighted(text: string, rawQuery: string): React.ReactNode {
  const trimmed = rawQuery.trim().replace(/^"|"$/g, '');
  const normTokens = normalizePersian(trimmed)
    .replace(/\u200c/g, ' ')
    .split(' ')
    .filter((t) => t.length >= 2);
  if (!normTokens.length || !text) return text;

  const parts = text.split(/(\s+)/);
  const hitIndices = new Set<number>();

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part.trim()) continue;
    if (normTokens.some((tok) => includesPersianLoose(part, tok))) {
      hitIndices.add(i);
    }
    // Match ZWNJ-split words like "می شود" when query was "می‌شود" or "میشود"
    if (i + 2 < parts.length && parts[i + 2].trim()) {
      const pair = `${part} ${parts[i + 2]}`;
      if (normTokens.some((tok) => includesPersianLoose(pair, tok))) {
        hitIndices.add(i);
        hitIndices.add(i + 2);
      }
    }
  }

  return parts.map((part, idx) =>
    hitIndices.has(idx) ? (
      <mark key={idx} className="search-highlight">
        {part}
      </mark>
    ) : (
      part
    ),
  );
}

const PAGE_SIZE = 80;

export function SearchStudio({ manifest, onOpenPoem }: SearchStudioProps) {
  const [query, setQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [target, setTarget] = useState<DeepSearchTarget>('couplet');
  const [poetSlug, setPoetSlug] = useState('');
  const [bookSlug, setBookSlug] = useState('');
  const [form, setForm] = useState('');
  const [meter, setMeter] = useState('');
  const [theme, setTheme] = useState('');

  const [hits, setHits] = useState<DeepSearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [progress, setProgress] = useState({ scanned: 0, total: 0 });
  const [totalMatches, setTotalMatches] = useState(0);
  const [matchedPoetCount, setMatchedPoetCount] = useState(0);
  const [verifiedPoetCount, setVerifiedPoetCount] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [exactTotals, setExactTotals] = useState(false);
  const [stage, setStage] = useState<'scanning' | 'verifying' | 'done'>('scanning');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [hasSearched, setHasSearched] = useState(false);

  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef(0);

  const selectedPoet = useMemo(
    () => manifest.poets.find((p) => p.slug === poetSlug) ?? null,
    [manifest.poets, poetSlug],
  );

  useEffect(() => {
    setBookSlug('');
  }, [poetSlug]);

  useEffect(() => {
    const worker = new Worker(new URL('../workers/deepSearchWorker.ts', import.meta.url), {
      type: 'module',
    });
    worker.postMessage({
      type: 'init',
      baseUrl: resolveAppBaseUrl(),
    });
    worker.onmessage = (
      event: MessageEvent<{
        type: string;
        requestId: number;
        scanned: number;
        total: number;
        hits: DeepSearchHit[];
        done: boolean;
        totalMatches?: number;
        matchedPoetCount?: number;
        verifiedPoetCount?: number;
        hasMore?: boolean;
        exactTotals?: boolean;
        stage?: 'scanning' | 'verifying' | 'done';
      }>,
    ) => {
      if (event.data.type === 'progress' && event.data.requestId === reqIdRef.current) {
        setHits(event.data.hits);
        setProgress({ scanned: event.data.scanned, total: event.data.total });
        setTotalMatches(event.data.totalMatches ?? event.data.hits.length);
        setMatchedPoetCount(event.data.matchedPoetCount ?? 0);
        setVerifiedPoetCount(event.data.verifiedPoetCount ?? event.data.matchedPoetCount ?? 0);
        setHasMore(Boolean(event.data.hasMore));
        setExactTotals(Boolean(event.data.exactTotals));
        setStage(event.data.stage ?? (event.data.done ? 'done' : 'scanning'));
        if (event.data.done) {
          setSearching(false);
          setLoadingMore(false);
        }
      }
    };
    workerRef.current = worker;
    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  const executeSearch = (e?: React.FormEvent) => {
    e?.preventDefault();
    const hasCriteria = Boolean(query.trim() || poetSlug || form || meter || theme);
    if (!hasCriteria || !workerRef.current) return;

    const nextId = ++reqIdRef.current;
    setHasSearched(true);
    setSearching(true);
    setLoadingMore(false);
    setSubmittedQuery(query);
    setLimit(PAGE_SIZE);
    setHits([]);
    setProgress({ scanned: 0, total: 0 });
    setTotalMatches(0);
    setMatchedPoetCount(0);
    setVerifiedPoetCount(0);
    setHasMore(false);
    setExactTotals(false);
    setStage('scanning');

    workerRef.current.postMessage({
      type: 'search',
      requestId: nextId,
      baseUrl: resolveAppBaseUrl(),
      manifest,
      params: {
        query,
        target,
        poetSlug,
        bookSlug,
        form,
        meter,
        theme,
        limit: PAGE_SIZE,
      },
    });
  };

  const handleLoadMore = () => {
    if (!workerRef.current || searching || loadingMore || !hasMore) return;
    const nextLimit = limit + PAGE_SIZE;
    setLimit(nextLimit);
    setLoadingMore(true);
    setSearching(true);
    workerRef.current.postMessage({
      type: 'paginate',
      requestId: reqIdRef.current,
      limit: nextLimit,
    });
  };

  const resetFilters = () => {
    const cancelId = ++reqIdRef.current;
    workerRef.current?.postMessage({ type: 'cancel', requestId: cancelId });
    setQuery('');
    setSubmittedQuery('');
    setPoetSlug('');
    setBookSlug('');
    setForm('');
    setMeter('');
    setTheme('');
    setLimit(PAGE_SIZE);
    setHits([]);
    setProgress({ scanned: 0, total: 0 });
    setTotalMatches(0);
    setMatchedPoetCount(0);
    setVerifiedPoetCount(0);
    setHasMore(false);
    setExactTotals(false);
    setStage('scanning');
    setHasSearched(false);
    setSearching(false);
    setLoadingMore(false);
  };

  return (
    <main className="studio-page">
      <header className="studio-header">
        <div>
          <div className="masthead-kicker">موتور جستجوی چندوجهی · پردازش پس‌زمینه (Web Worker)</div>
          <h1 className="studio-title">جستار و پژوهش در ایوان</h1>
          <p className="studio-desc">
            جستجوی دقیق بدون حساسیت به اعراب، نیم‌فاصله و حروف عربی در{' '}
            {toPersianDigits(manifest.stats.couplet_count)} بیت؛ با فیلتر سخنور، کتاب، قالب، وزن عروضی،
            موضوع و قافیه و ردیف.
          </p>
        </div>
      </header>

      <form onSubmit={executeSearch}>
        <div className="search-target-tabs" role="tablist" aria-label="حالت جستجو">
          {TARGET_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              role="tab"
              aria-selected={target === opt.id}
              className="era-pill"
              data-active={target === opt.id}
              onClick={() => setTarget(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="search-bar-row">
          <input
            type="search"
            className="editorial-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              target === 'rhyme'
                ? 'واژهٔ ردیف یا حرف قافیه (مثلاً: دوست، است، ها)...'
                : 'واژگان یا عبارت مورد نظر (برای عبارت دقیق در گیومه "..." بنویسید)...'
            }
            aria-label="عبارت جستجوی عمیق"
          />
          <button type="submit" className="editorial-btn editorial-btn-ruby" style={{ height: '2.8rem', padding: '0 1.25rem' }}>
            <Search size={15} />
            <span>جستجو</span>
          </button>
          {(query || poetSlug || form || meter || theme) && (
            <button
              type="button"
              className="editorial-btn"
              style={{ height: '2.8rem' }}
              onClick={resetFilters}
              aria-label="پاک‌سازی فیلترها"
            >
              <X size={15} />
            </button>
          )}
        </div>

        <div className="search-facets-grid">
          <div className="facet-field">
            <label htmlFor="facet-poet" className="facet-label">سخنور</label>
            <select
              id="facet-poet"
              className="editorial-select"
              value={poetSlug}
              onChange={(e) => setPoetSlug(e.target.value)}
            >
              <option value="">همهٔ سخنوران ({toPersianDigits(manifest.poets.length)})</option>
              {manifest.poets.map((p) => (
                <option key={p.slug} value={p.slug}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          <div className="facet-field">
            <label htmlFor="facet-book" className="facet-label">کتاب</label>
            <select
              id="facet-book"
              className="editorial-select"
              value={bookSlug}
              disabled={!selectedPoet}
              onChange={(e) => setBookSlug(e.target.value)}
            >
              <option value="">همهٔ کتاب‌ها</option>
              {selectedPoet?.books.map((b) => (
                <option key={b.slug} value={b.slug}>
                  {b.title}
                </option>
              ))}
            </select>
          </div>

          <div className="facet-field">
            <label htmlFor="facet-form" className="facet-label">قالب ادبی</label>
            <select
              id="facet-form"
              className="editorial-select"
              value={form}
              onChange={(e) => setForm(e.target.value)}
            >
              <option value="">همهٔ قالب‌ها</option>
              {FORMS_LIST.map((f) => (
                <option key={f} value={f}>{f}</option>
              ))}
            </select>
          </div>

          <div className="facet-field">
            <label htmlFor="facet-meter" className="facet-label">وزن عروضی</label>
            <select
              id="facet-meter"
              className="editorial-select"
              value={meter}
              onChange={(e) => setMeter(e.target.value)}
            >
              <option value="">همهٔ اوزان</option>
              {COMMON_METERS.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </div>

          <div className="facet-field">
            <label htmlFor="facet-theme" className="facet-label">موضوع ادبی</label>
            <select
              id="facet-theme"
              className="editorial-select"
              value={theme}
              onChange={(e) => setTheme(e.target.value)}
            >
              <option value="">همهٔ موضوعات</option>
              {THEMES_LIST.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </div>
        </div>
      </form>

      {/* Progress / Summary Bar */}
      {hasSearched && (
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.75rem',
            flexWrap: 'wrap',
            paddingBottom: '0.75rem',
            borderBottom: '1px solid var(--border-strong)',
            fontSize: '0.82rem',
            color: 'var(--ink-muted)',
          }}
        >
          <span>
            {searching
              ? stage === 'scanning'
                ? `در حال پیمایش آثار ${poetSlug ? 'سخنور انتخابی' : `${toPersianDigits(manifest.poets.length)} سخنور`} (${toPersianDigits(progress.scanned)} از ${toPersianDigits(progress.total)})...`
                : `در حال استخراج و تطبیق ابیات (${toPersianDigits(hits.length)} نتیجه${verifiedPoetCount > 0 ? ` در ${toPersianDigits(verifiedPoetCount)} سخنور` : ''})...`
              : hits.length === 0
                ? '۰ نتیجه یافت شد'
                : !hasMore
                  ? `${toPersianDigits(hits.length)} نتیجه در ${toPersianDigits(matchedPoetCount)} سخنور یافت شد`
                  : exactTotals
                    ? `نمایش ${toPersianDigits(hits.length)} از ${toPersianDigits(totalMatches)} نتیجه در ${toPersianDigits(matchedPoetCount)} سخنور`
                    : `نمایش ${toPersianDigits(hits.length)} نتیجه در ${toPersianDigits(verifiedPoetCount)} سخنور (از ${toPersianDigits(totalMatches)} اثر نامزد در ${toPersianDigits(matchedPoetCount)} سخنور)`}
          </span>
          {hasMore && !searching && (
            <span>نتایج از میان همهٔ سخنوران هم‌راستا به نوبت نمایش داده می‌شوند.</span>
          )}
        </div>
      )}

      {/* Results List */}
      {hasSearched && !searching && hits.length === 0 ? (
        <div className="editorial-state">
          <h2>نتیجه‌ای با این مشخصات یافت نشد</h2>
          <p>حالت جستجو را به «هم‌نشینی در یک اثر» تغییر دهید یا برخی فیلترها را آزاد کنید.</p>
        </div>
      ) : (
        <div>
          {hits.map((hit, idx) => (
            <article key={`${hit.poemId}-${hit.coupletIndex}-${idx}`} className="search-hit-row">
              <div className="search-hit-meta">
                <div>
                  <strong style={{ color: 'var(--ink-primary)' }}>{hit.poetName}</strong> ·{' '}
                  {hit.bookTitle} · {hit.poemTitle} ({hit.form})
                  {hit.meterName && (
                    <span style={{ color: 'var(--accent-jade)', marginInlineStart: '0.6rem' }}>
                      [{hit.meterName}]
                    </span>
                  )}
                  {hit.radif && (
                    <span style={{ color: 'var(--accent-ruby)', marginInlineStart: '0.6rem' }}>
                      ردیف: {hit.radif}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  className="editorial-btn"
                  onClick={() =>
                    onOpenPoem(hit.poetSlug, hit.bookSlug, hit.poemId, hit.coupletIndex)
                  }
                >
                  <span>گشودن در متن</span>
                  <ArrowLeft size={13} />
                </button>
              </div>

              {hit.excerpt ? (
                <div className="search-hit-prose">
                  {hit.excerpt.lines.map((line, lineIdx) => {
                    const isMatchLine = lineIdx === hit.excerpt!.matchLineIndex;
                    const showLeadingEllipsis = lineIdx === 0 && hit.excerpt!.truncatedBefore;
                    const showTrailingEllipsis =
                      lineIdx === hit.excerpt!.lines.length - 1 && hit.excerpt!.truncatedAfter;
                    return (
                      <p
                        key={lineIdx}
                        className={`prose-excerpt-line${isMatchLine ? ' prose-excerpt-match' : ' prose-excerpt-context'}`}
                      >
                        {showLeadingEllipsis && (
                          <span className="prose-excerpt-ellipsis" aria-hidden="true">… </span>
                        )}
                        {renderHighlighted(line, submittedQuery)}
                        {showTrailingEllipsis && (
                          <span className="prose-excerpt-ellipsis" aria-hidden="true"> …</span>
                        )}
                      </p>
                    );
                  })}
                </div>
              ) : (
                <div className="search-hit-verses">
                  <span className={`hit-hemistich${isProseLikeHemistich(hit.m1) ? ' hemistich-prose' : ''}`}>
                    {renderHighlighted(hit.m1, submittedQuery)}
                  </span>
                  {hit.m2 && (
                    <span className={`hit-hemistich${isProseLikeHemistich(hit.m2) ? ' hemistich-prose' : ''}`}>
                      {renderHighlighted(hit.m2, submittedQuery)}
                    </span>
                  )}
                </div>
              )}
            </article>
          ))}
          {hasMore && (
            <div style={{ padding: '1.5rem 0 0.5rem', display: 'flex', justifyContent: 'center' }}>
              <button
                type="button"
                className="editorial-btn editorial-btn-ruby"
                onClick={handleLoadMore}
                disabled={searching}
              >
                {loadingMore
                  ? 'در حال بارگذاری نتایج بیشتر...'
                  : exactTotals
                    ? `نمایش نتایج بیشتر (${toPersianDigits(hits.length)} از ${toPersianDigits(totalMatches)})`
                    : `نمایش نتایج بیشتر (${toPersianDigits(hits.length)} نمایش‌داده‌شده)`}
              </button>
            </div>
          )}
        </div>
      )}
    </main>
  );
}
