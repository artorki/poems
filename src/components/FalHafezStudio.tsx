import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, ChevronUp, RotateCcw, Sparkles } from 'lucide-react';
import { loadBookPoems } from '../services/corpusService';
import {
  getGasEndpoint,
  interpretFalHafezWithGasDetailed,
  type FalAiResult,
} from '../services/linguisticService';
import type { CorpusManifest, PoemRecord, ReaderSettings } from '../types/corpus';
import { isProseLikeHemistich, toPersianDigits } from '../utils/persian';

interface FalHafezStudioProps {
  manifest: CorpusManifest;
  settings: ReaderSettings;
  onOpenPoem: (poetSlug: string, bookSlug: string, poemId: string, coupletIndex?: number) => void;
}

const THEME_INTERPRETATIONS: Record<string, string> = {
  'عشق و وصال':
    'نشانه‌های این غزل از گشایش، همدلی و نزدیک‌شدن به مقصود حکایت دارد. با صدق نیت و گشاده‌رویی گام بردارید که راه وصال هموار است.',
  'فراق و حسرت':
    'دورهٔ انتظار و دلتنگی رو به سپری‌شدن است. شکیبایی و پرهیز از شتاب‌زدگی، گره این روزها را به نیکی خواهد گشود.',
  'عرفان و سلوک':
    'این فال دعوت به آرامش درونی، توکل و نگریستن فراتر از ظاهر ماجراست. پاسخ پرسش شما در روشنایی دل و راستی اندیشه نهفته است.',
  'می و ساقی':
    'زمان رها کردن وسواس‌ها و غم‌های بیهوده فرا رسیده است. فرصت حال را غنیمت بشمارید و با روحیه‌ای زنده به پیشواز کار نو بروید.',
  'طبیعت و بهار':
    'فصل نوشدن و برآمدن نشانه‌های امید در پیش است. همان‌گونه که پس از زمستان بهار می‌رسد، دگرگونی خوشایندی در مسیر شماست.',
  'پند و حکمت':
    'تدبیر، خویشتن‌داری و مشورت با اهل خرد کلید موفقیت در نیت شماست. از تصمیم‌های هیجانی بپرهیزید و بر اصول خود استوار بمانید.',
  'حماسه و پهلوانی':
    'این غزل نشان از دلیری، بلندهمتی و ایستادگی در برابر دشواری‌ها دارد. با عزم راسخ و تکیه بر شرافت و پیمان خود پیش بروید که پیروزی از آنِ پایداران است.',
  'شکایت از روزگار':
    'اگرچه دشواری‌هایی از ناسازگاری زمانه پدید آمده، اما این تنگنا پایدار نیست؛ پایداری و بلندنظری شما بر ناملایمات چیره خواهد شد.',
};

function buildHeuristicInterpretation(poem: PoemRecord, shahedIndex: number): string {
  const parts: string[] = [];
  for (const theme of poem.themes) {
    if (THEME_INTERPRETATIONS[theme]) {
      parts.push(THEME_INTERPRETATIONS[theme]);
    }
  }
  if (!parts.length) {
    parts.push(
      'این غزل شما را به آرامش، راستی نیت و استواری در مسیر دعوت می‌کند. اگر با شکیبایی و روشن‌بینی پیگیری کنید، سرانجام کار به خیر و گشایش خواهد انجامید.',
    );
  }
  const shahed = poem.couplets[shahedIndex];
  if (shahed) {
    parts.push(`شاهد اصلی این تفأل بیت ${toPersianDigits(shahedIndex + 1)} است: «${shahed[0]} / ${shahed[1]}».`);
  }
  return parts.join(' ');
}

export function FalHafezStudio({ manifest, settings, onOpenPoem }: FalHafezStudioProps) {
  const [ghazals, setGhazals] = useState<PoemRecord[]>([]);
  const [loadingCorpus, setLoadingCorpus] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [holding, setHolding] = useState(false);
  const [holdProgress, setHoldProgress] = useState(0);
  const rafRef = useRef<number | null>(null);
  const holdStartRef = useRef<number>(0);

  const [revealed, setRevealed] = useState<{ poem: PoemRecord; shahedIndex: number } | null>(null);
  const [interpretationOpen, setInterpretationOpen] = useState(false);
  const [aiFal, setAiFal] = useState<FalAiResult | null>(null);
  const [aiFalError, setAiFalError] = useState<string>('');
  const [loadingAiFal, setLoadingAiFal] = useState(false);
  const hasGas = Boolean(getGasEndpoint());
  const falReqIdRef = useRef(0);

  const hafezPoet = manifest.poets.find((p) => p.slug === 'hafez');
  const ghazaliatBook =
    hafezPoet?.books.find((b) => b.slug === 'ghazaliat') ?? hafezPoet?.books[0];

  useEffect(() => {
    if (!hafezPoet || !ghazaliatBook) {
      setError('دیوان حافظ در گنجینه یافت نشد.');
      setLoadingCorpus(false);
      return;
    }
    let active = true;
    loadBookPoems(hafezPoet.slug, ghazaliatBook)
      .then((list) => {
        if (active) {
          setGhazals(list.filter((p) => p.couplets.length >= 3));
          setLoadingCorpus(false);
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setError(err instanceof Error ? err.message : 'خطا در بارگذاری غزلیات حافظ');
          setLoadingCorpus(false);
        }
      });
    return () => {
      active = false;
    };
  }, [hafezPoet, ghazaliatBook]);

  const revealRandomFal = useCallback(() => {
    if (!ghazals.length) return;
    falReqIdRef.current += 1;
    const poem = ghazals[Math.floor(Math.random() * ghazals.length)];
    const maxIdx = Math.max(1, poem.couplets.length - 1);
    const shahedIndex = Math.min(maxIdx - 1, Math.floor(Math.random() * maxIdx));
    setRevealed({ poem, shahedIndex });
    setInterpretationOpen(false);
    setAiFal(null);
    setAiFalError('');
    setLoadingAiFal(false);
    setHolding(false);
    setHoldProgress(0);
  }, [ghazals]);

  const cancelHold = useCallback(() => {
    setHolding(false);
    setHoldProgress(0);
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const startHold = useCallback(() => {
    if (loadingCorpus || !ghazals.length) return;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    setHolding(true);
    holdStartRef.current = performance.now();
    const durationMs = 850;

    const tick = (now: number) => {
      const elapsed = now - holdStartRef.current;
      const ratio = Math.min(1, elapsed / durationMs);
      setHoldProgress(ratio);
      if (ratio >= 1) {
        rafRef.current = null;
        revealRandomFal();
      } else {
        rafRef.current = requestAnimationFrame(tick);
      }
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [loadingCorpus, ghazals.length, revealRandomFal]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const handleRequestDeepInterpretation = async () => {
    if (!revealed) return;
    const reqId = ++falReqIdRef.current;
    setLoadingAiFal(true);
    setAiFalError('');
    try {
      const shahedPair = revealed.poem.couplets[revealed.shahedIndex] ?? revealed.poem.couplets[0];
      const openingPair = revealed.poem.couplets[0];
      const res = await interpretFalHafezWithGasDetailed({
        poemId: revealed.poem.id,
        shahedIndex: revealed.shahedIndex,
        poemTitle: revealed.poem.title,
        opening: openingPair[1] ? `${openingPair[0]} / ${openingPair[1]}` : openingPair[0],
        shahed: shahedPair[1] ? `${shahedPair[0]} / ${shahedPair[1]}` : shahedPair[0],
      });
      if (falReqIdRef.current !== reqId) return;
      setLoadingAiFal(false);
      if (res.result) {
        setAiFal(res.result);
      } else {
        setAiFalError(
          res.error ||
            'دریافت تعبیر هوشمند میسر نشد؛ لطفاً اتصال اینترنت را بررسی کرده و دوباره تلاش کنید.',
        );
      }
    } catch {
      if (falReqIdRef.current !== reqId) return;
      setLoadingAiFal(false);
      setAiFalError(
        'دریافت تعبیر هوشمند با خطای غیرمنتظره مواجه شد. لطفاً دوباره تلاش کنید.',
      );
    }
  };

  const radius = 78;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - holdProgress);

  return (
    <main className="fal-canvas">
      {error ? (
        <div className="editorial-state">
          <h2>امکان گشودن دیوان حافظ فراهم نشد</h2>
          <p>{error}</p>
        </div>
      ) : !revealed ? (
        <section className="fal-intention-stage" aria-label="لحظهٔ نیت تفأل">
          <span className="ruby-seal-badge">لسان‌الغیب · تفأل به دیوان حافظ</span>

          <div style={{ maxWidth: '30rem' }}>
            <h1 className="studio-title" style={{ marginBottom: '0.75rem' }}>
              لحظه‌ای درنگ کنید و نیت خود را در دل بگذرانید
            </h1>
            <p className="studio-desc" style={{ margin: '0 auto' }}>
              انگشت خود را بر مهر تفأل نگه دارید تا صفحه‌ای از میان{' '}
              {toPersianDigits(ghazals.length || 495)} غزل خواجه شیراز گشوده شود.
            </p>
          </div>

          <button
            type="button"
            className="fal-seal-btn"
            data-holding={holding}
            disabled={loadingCorpus}
            onPointerDown={startHold}
            onPointerUp={cancelHold}
            onPointerLeave={cancelHold}
            onPointerCancel={cancelHold}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                revealRandomFal();
              }
            }}
            aria-label="نگه‌داشتن مهر تفأل برای گشودن فال حافظ"
          >
            <svg className="fal-seal-ring" viewBox="0 0 164 164" aria-hidden="true">
              <circle
                cx="82"
                cy="82"
                r={radius}
                fill="none"
                stroke="var(--border-hairline)"
                strokeWidth="1.5"
              />
              <circle
                cx="82"
                cy="82"
                r={radius}
                fill="none"
                stroke="var(--accent-ruby)"
                strokeWidth="2.5"
                strokeDasharray={circumference}
                strokeDashoffset={dashOffset}
              />
            </svg>
            <span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: '1.15rem' }}>
              مهر تفأل
            </span>
            <span style={{ fontSize: '0.75rem', color: 'var(--ink-muted)' }}>
              {loadingCorpus ? 'در حال آماده شدن...' : holding ? 'در حال گشودن...' : 'نگه دارید'}
            </span>
          </button>

          <button
            type="button"
            className="editorial-btn"
            disabled={loadingCorpus}
            onClick={revealRandomFal}
          >
            گشودن فوری با یک کلیک
          </button>
        </section>
      ) : (
        <article aria-label={`فال حافظ — ${revealed.poem.title}`}>
          <header className="poem-header">
            <div className="poem-poet-kicker">تفأل به دیوان حافظ شیرازی</div>
            <h1 className="poem-title">{revealed.poem.title}</h1>
            <div className="poem-meta-line">
              <span className="meta-accent-ruby">
                شاهد فال: بیت {toPersianDigits(revealed.shahedIndex + 1)}
              </span>
              {revealed.poem.meter_hint && (
                <>
                  <span className="meta-sep">·</span>
                  <span className="meta-accent-jade">
                    وزن: {revealed.poem.meter_hint.meter_name}
                  </span>
                </>
              )}
              {revealed.poem.themes.length > 0 && (
                <>
                  <span className="meta-sep">·</span>
                  <span>{revealed.poem.themes.join('، ')}</span>
                </>
              )}
            </div>
          </header>

          <div className="couplets-sheet">
            {revealed.poem.couplets.map(([m1, m2], idx) => (
              <div
                key={idx}
                className={`couplet-row${idx === revealed.shahedIndex ? ' fal-shahed-row' : ''}`}
                data-ornament={Boolean(m2 && settings.showCenterOrnament)}
              >
                {settings.showCoupletNumbers && (
                  <span className="couplet-margin-num" aria-hidden="true">
                    {toPersianDigits(idx + 1)}
                  </span>
                )}
                {m2 ? (
                  <>
                    <p className={`hemistich${isProseLikeHemistich(m1) ? ' hemistich-prose' : ''}`}>{m1}</p>
                    {settings.showCenterOrnament && (
                      <span className="couplet-ornament" aria-hidden="true">❖</span>
                    )}
                    <p className={`hemistich${isProseLikeHemistich(m2) ? ' hemistich-prose' : ''}`}>{m2}</p>
                  </>
                ) : (
                  <p className={`hemistich hemistich-single${isProseLikeHemistich(m1) ? ' hemistich-prose' : ''}`}>{m1}</p>
                )}
              </div>
            ))}
          </div>

          <section className="fal-interpretation-box" aria-label="تعبیر و شرح فال">
            <button
              type="button"
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                fontFamily: 'var(--font-display)',
                fontWeight: 700,
                fontSize: '1rem',
                color: 'var(--accent-jade)',
              }}
              onClick={() => setInterpretationOpen((prev) => !prev)}
            >
              <span>تعبیر و شرح فال</span>
              {interpretationOpen ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
            </button>

            {interpretationOpen && (
              <div style={{ marginTop: '1rem', lineHeight: 2, fontSize: 'var(--text-sm)', color: 'var(--ink-secondary)' }}>
                {aiFal ? (
                  <>
                    <p style={{ margin: '0 0 0.75rem' }}>{aiFal.interpretation}</p>
                    {aiFal.guidance && (
                      <p style={{ margin: '0 0 0.5rem', color: 'var(--accent-ruby)', fontWeight: 700 }}>
                        {aiFal.guidance}
                      </p>
                    )}
                    <span style={{ fontSize: 'var(--text-xs)', color: 'var(--accent-jade)' }}>
                      {aiFal.cached ? 'تعبیر هوشمند (کش‌شده)' : 'تعبیر تفصیلی هوشمند'}
                    </span>
                  </>
                ) : (
                  <>
                    <p style={{ margin: '0 0 0.85rem' }}>
                      {buildHeuristicInterpretation(revealed.poem, revealed.shahedIndex)}
                    </p>
                    {hasGas && (
                      <button
                        type="button"
                        className="editorial-btn editorial-btn-ruby"
                        disabled={loadingAiFal}
                        onClick={handleRequestDeepInterpretation}
                      >
                        <Sparkles size={14} />
                        <span>
                          {loadingAiFal ? 'در حال دریافت شرح تفصیلی...' : 'دریافت تعبیر تفصیلی هوشمند'}
                        </span>
                      </button>
                    )}
                    {aiFalError && (
                      <p style={{ margin: '0.65rem 0 0', fontSize: 'var(--text-xs)', color: 'var(--accent-ruby)' }}>
                        {aiFalError}
                      </p>
                    )}
                  </>
                )}
              </div>
            )}
          </section>

          <div
            style={{
              marginTop: '2rem',
              display: 'flex',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '0.75rem',
            }}
          >
            <button
              type="button"
              className="editorial-btn editorial-btn-ruby"
              onClick={() => setRevealed(null)}
            >
              <RotateCcw size={14} />
              <span>تفأل دوباره</span>
            </button>

            {hafezPoet && ghazaliatBook && (
              <button
                type="button"
                className="editorial-btn"
                onClick={() =>
                  onOpenPoem(
                    hafezPoet.slug,
                    ghazaliatBook.slug,
                    revealed.poem.id,
                    revealed.shahedIndex,
                  )
                }
              >
                <span>مطالعهٔ کامل و کارت شعر</span>
                <ArrowLeft size={14} />
              </button>
            )}
          </div>
        </article>
      )}
    </main>
  );
}
