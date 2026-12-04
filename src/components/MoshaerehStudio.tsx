import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Send, Shuffle } from 'lucide-react';
import { useSingleLineSheetFit } from '../hooks/useSingleLineSheetFit';
import { loadMoshaerehLetter } from '../services/corpusService';
import type { CorpusManifest, MoshaerehEntry, MoshaerehLetterPayload } from '../types/corpus';
import { isProseLikeHemistich, normalizePersian, toPersianDigits } from '../utils/persian';

interface MoshaerehStudioProps {
  manifest: CorpusManifest;
  onOpenPoem: (poetSlug: string, bookSlug: string | undefined, poemId: string, coupletIndex?: number) => void;
}

const PERSIAN_ALPHABET = [
  'ا', 'ب', 'پ', 'ت', 'ث', 'ج', 'چ', 'ح', 'خ', 'د', 'ذ', 'ر', 'ز', 'ژ', 'س', 'ش',
  'ص', 'ض', 'ط', 'ظ', 'ع', 'غ', 'ف', 'ق', 'ک', 'گ', 'ل', 'م', 'ن', 'و', 'ه', 'ی',
] as const;

const SILENT_HE_EXCEPTIONS = new Set(['ماه', 'شاه', 'راه', 'چاه', 'گاه', 'نگاه', 'سپاه', 'کلاه', 'گناه', 'اه', 'مه', 'شه', 'ره', 'ده', 'به', 'که', 'چه', 'نه']);
const PERSIAN_LETTER_SET = new Set<string>(PERSIAN_ALPHABET);

function detectEndingLetter(verse: string, phoneticSilentHe: boolean): string | null {
  const norm = normalizePersian(verse);
  const words = norm.split(' ').filter(Boolean);
  if (!words.length) return null;
  const lastWord = words[words.length - 1];
  const letters = Array.from(lastWord).filter((ch) => PERSIAN_LETTER_SET.has(ch));
  if (!letters.length) return null;

  const last = letters[letters.length - 1];
  // Phonetic mode: if word ends in silent 'ه' (e.g., خانه، نامه) and is not a pronounced-he word,
  // allow matching on the preceding consonant or 'ه' cleanly
  if (phoneticSilentHe && last === 'ه' && letters.length >= 3 && !SILENT_HE_EXCEPTIONS.has(lastWord)) {
    const prev = letters[letters.length - 2];
    if (prev !== 'ا' && prev !== 'و' && prev !== 'ی') {
      return prev;
    }
  }
  return last;
}

interface PracticeTurn {
  role: 'user' | 'system';
  m1: string;
  m2?: string;
  poetName?: string;
  poetSlug?: string;
  poemId?: string;
  coupletIndex?: number;
  letter: string;
}

export function MoshaerehStudio({ manifest, onOpenPoem }: MoshaerehStudioProps) {
  const [mode, setMode] = useState<'matrix' | 'practice'>('matrix');
  const [startLetter, setStartLetter] = useState<string>('م');
  const [endLetter, setEndLetter] = useState<string>('');
  const [poetFilter, setPoetFilter] = useState<string>('');
  const [phoneticSilentHe, setPhoneticSilentHe] = useState<boolean>(false);

  const [payload, setPayload] = useState<MoshaerehLetterPayload | null>(null);
  const [silentHePayload, setSilentHePayload] = useState<MoshaerehLetterPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Practice mode state
  const [practiceInput, setPracticeInput] = useState('');
  const [practiceLog, setPracticeLog] = useState<PracticeTurn[]>([]);
  const [practiceBusy, setPracticeBusy] = useState(false);
  const [practiceHint, setPracticeHint] = useState<string>('');

  const poetNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const p of manifest.poets) map[p.slug] = p.name;
    return map;
  }, [manifest.poets]);

  const primaryLetter = startLetter || endLetter;

  useEffect(() => {
    if (!primaryLetter) {
      setPayload(null);
      setSilentHePayload(null);
      setLoading(false);
      setError(null);
      return;
    }

    let active = true;
    setLoading(true);
    setError(null);

    const needsExtraHe = Boolean(!startLetter && endLetter && phoneticSilentHe && endLetter !== 'ه');
    Promise.all([
      loadMoshaerehLetter(primaryLetter),
      needsExtraHe ? loadMoshaerehLetter('ه') : Promise.resolve(null),
    ])
      .then(([data, heData]) => {
        if (active) {
          setPayload(data);
          setSilentHePayload(heData);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setError(err instanceof Error ? err.message : 'خطا در بارگذاری نمایهٔ مشاعره');
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [primaryLetter, startLetter, endLetter, phoneticSilentHe]);

  const filteredEntries = useMemo<MoshaerehEntry[]>(() => {
    if (!payload || (!startLetter && !endLetter)) return [];
    let list: MoshaerehEntry[];
    if (startLetter && endLetter) {
      list = payload.starts_with.filter((entry) => {
        const detectedEnd = detectEndingLetter(entry.m2, phoneticSilentHe);
        return detectedEnd === endLetter;
      });
    } else if (startLetter) {
      list = payload.starts_with;
    } else if (phoneticSilentHe) {
      if (endLetter === 'ه') {
        list = payload.ends_with.filter((entry) => detectEndingLetter(entry.m2, true) === 'ه');
      } else {
        const extra = silentHePayload
          ? silentHePayload.ends_with.filter((entry) => detectEndingLetter(entry.m2, true) === endLetter)
          : [];
        const seen = new Set<string>();
        list = [];
        for (const entry of [...payload.ends_with, ...extra]) {
          const key = `${entry.id}-${entry.b}`;
          if (!seen.has(key)) {
            seen.add(key);
            list.push(entry);
          }
        }
      }
    } else {
      list = payload.ends_with;
    }

    if (poetFilter) {
      list = list.filter((e) => e.p === poetFilter);
    }
    return list;
  }, [payload, silentHePayload, startLetter, endLetter, poetFilter, phoneticSilentHe]);

  const matrixResultsRef = useRef<HTMLDivElement | null>(null);
  useSingleLineSheetFit(
    matrixResultsRef,
    {
      selector: '.hit-hemistich:not(.hemistich-prose)',
      mode: 'per-row',
      safetyPx: 10,
    },
    [mode, filteredEntries, loading, startLetter, endLetter],
  );

  const handleMatrixClick = (letter: string, target: 'start' | 'end') => {
    if (target === 'start') {
      setStartLetter((prev) => (prev === letter ? '' : letter));
    } else {
      setEndLetter((prev) => (prev === letter ? '' : letter));
    }
  };

  const respondWithLetter = async (letter: string) => {
    setPracticeBusy(true);
    setPracticeHint('');
    try {
      const data = await loadMoshaerehLetter(letter);
      const pool = poetFilter
        ? data.starts_with.filter((e) => e.p === poetFilter)
        : data.starts_with;
      const usedFallbackPoet = Boolean(poetFilter && !pool.length && data.starts_with.length);
      const candidates = pool.length ? pool : data.starts_with;
      if (!candidates.length) {
        setPracticeHint(`بیتی با حرف «${letter}» یافت نشد.`);
        setPracticeBusy(false);
        return;
      }
      const chosen = candidates[Math.floor(Math.random() * candidates.length)];
      const nextLetter = detectEndingLetter(chosen.m2, phoneticSilentHe) ?? letter;
      setPracticeLog((prev) => [
        ...prev,
        {
          role: 'system',
          m1: chosen.m1,
          m2: chosen.m2,
          poetName: poetNameMap[chosen.p] ?? chosen.p,
          poetSlug: chosen.p,
          poemId: chosen.id,
          coupletIndex: chosen.b,
          letter: nextLetter,
        },
      ]);
      setPracticeHint(
        usedFallbackPoet
          ? `بیتی با حرف «${letter}» از ${poetNameMap[poetFilter] ?? poetFilter} یافت نشد و از کل گنجینه پاسخ داده شد — نوبت شماست: بیتی با حرف «${nextLetter}» بنویسید.`
          : `نوبت شماست — بیتی با حرف «${nextLetter}» بنویسید.`,
      );
    } catch {
      setPracticeHint('خطا در دریافت بیت پاسخ از گنجینه.');
    } finally {
      setPracticeBusy(false);
    }
  };

  const handlePracticeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = practiceInput.trim();
    if (!trimmed) return;

    const endCh = detectEndingLetter(trimmed, phoneticSilentHe);
    if (!endCh) {
      setPracticeHint('لطفاً بیت فارسی معتبر وارد کنید.');
      return;
    }

    setPracticeLog((prev) => [
      ...prev,
      { role: 'user', m1: trimmed, letter: endCh },
    ]);
    setPracticeInput('');
    await respondWithLetter(endCh);
  };

  const startRandomMatch = async () => {
    const randomLetter = PERSIAN_ALPHABET[Math.floor(Math.random() * PERSIAN_ALPHABET.length)];
    setPracticeLog([]);
    await respondWithLetter(randomLetter);
  };

  return (
    <main className="studio-page">
      <header className="studio-header">
        <div>
          <div className="masthead-kicker">نمایهٔ ۳۲ حرفی · آغازین و پایانی ابیات</div>
          <h1 className="studio-title">تالار مشاعره</h1>
          <p className="studio-desc">
            جستجوی ابیات بر پایهٔ حرف آغازین، حرف پایانی یا ترکیب هر دو؛ به همراه حالت تمرین
            مشاعرهٔ زنده با پاسخ آنی از دیوان سخنوران.
          </p>
        </div>

        <div className="topbar-actions">
          <button
            type="button"
            className="editorial-btn"
            data-active={mode === 'matrix'}
            onClick={() => setMode('matrix')}
          >
            جدول حروف (الف تا ی)
          </button>
          <button
            type="button"
            className="editorial-btn editorial-btn-ruby"
            data-active={mode === 'practice'}
            onClick={() => setMode('practice')}
          >
            تمرین مشاعره
          </button>
        </div>
      </header>

      {/* Shared Controls Bar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '1rem',
          marginBottom: '1.25rem',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
          <select
            className="editorial-select"
            style={{ width: '13rem' }}
            value={poetFilter}
            onChange={(e) => setPoetFilter(e.target.value)}
            aria-label="فیلتر سخنور در مشاعره"
          >
            <option value="">همهٔ سخنوران</option>
            {manifest.poets.map((p) => (
              <option key={p.slug} value={p.slug}>{p.name}</option>
            ))}
          </select>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem', fontSize: '0.84rem', color: 'var(--ink-secondary)' }}>
            <input
              type="checkbox"
              checked={phoneticSilentHe}
              onChange={(e) => setPhoneticSilentHe(e.target.checked)}
            />
            <span>قاعدهٔ آوایی «ه» غیرملفوظ (رد کردن های بیان حرکت)</span>
          </label>
        </div>

        {mode === 'matrix' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.82rem' }}>
            <span className="meta-pill meta-pill-jade">
              آغازین: {startLetter || 'همه'}
            </span>
            <span className="meta-pill meta-pill-ruby">
              پایانی: {endLetter || 'همه'}
            </span>
          </div>
        )}
      </div>

      {mode === 'practice' ? (
        <section className="practice-panel" aria-label="تمرین زندهٔ مشاعره">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.5rem' }}>
            <strong style={{ fontFamily: 'var(--font-display)', fontSize: '1.05rem' }}>
              نوبت‌خوانی مشاعره
            </strong>
            <button type="button" className="editorial-btn" onClick={startRandomMatch} disabled={practiceBusy}>
              <Shuffle size={14} />
              <span>آغاز با بیت تصادفی سامانه</span>
            </button>
          </div>

          <div className="practice-log">
            {practiceLog.length === 0 ? (
              <p style={{ color: 'var(--ink-muted)', fontSize: '0.88rem', margin: 0 }}>
                بیتی در کادر زیر بنویسید یا دکمهٔ «آغاز با بیت تصادفی سامانه» را بزنید تا مشاعره آغاز شود.
              </p>
            ) : (
              practiceLog.map((turn, idx) => (
                <div key={idx} className="practice-turn" data-role={turn.role}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', color: 'var(--ink-muted)', marginBottom: '0.4rem' }}>
                    <span>
                      {turn.role === 'user' ? 'شما' : `پاسخ سامانه — ${turn.poetName}`} · حرف پایانی: «{turn.letter}»
                    </span>
                    {turn.role === 'system' && turn.poetSlug && turn.poemId && (
                      <button
                        type="button"
                        className="breadcrumb-link"
                        onClick={() => onOpenPoem(turn.poetSlug!, undefined, turn.poemId!, turn.coupletIndex)}
                      >
                        مطالعهٔ کامل شعر ←
                      </button>
                    )}
                  </div>
                  <div style={{ fontFamily: 'var(--font-poetry)', fontWeight: 'var(--reader-font-weight)', fontSize: 'var(--reader-font-size)', lineHeight: 'var(--reader-line-height)' }}>
                    <div>{turn.m1}</div>
                    {turn.m2 && <div style={{ color: 'var(--ink-secondary)' }}>{turn.m2}</div>}
                  </div>
                </div>
              ))
            )}
          </div>

          {practiceHint && (
            <p style={{ fontSize: '0.84rem', color: 'var(--accent-jade)', margin: '0 0 0.75rem', fontWeight: 700 }}>
              {practiceHint}
            </p>
          )}

          <form onSubmit={handlePracticeSubmit} style={{ display: 'flex', gap: '0.5rem' }}>
            <input
              type="text"
              className="editorial-input"
              value={practiceInput}
              onChange={(e) => setPracticeInput(e.target.value)}
              placeholder="بیت خود را بنویسید (مثلاً: توانا بود هر که دانا بود)..."
              disabled={practiceBusy}
            />
            <button type="submit" className="editorial-btn editorial-btn-ruby" disabled={practiceBusy}>
              <Send size={14} />
              <span>ارسال</span>
            </button>
          </form>
        </section>
      ) : (
        <>
          {/* Starting Letter Matrix */}
          <div style={{ marginBottom: '0.45rem', fontSize: '0.8rem', color: 'var(--accent-jade)', fontWeight: 700 }}>
            انتخاب حرف آغازین (کلیک مجدد برای لغو):
          </div>
          <div className="alpha-matrix" role="group" aria-label="حرف آغازین">
            {PERSIAN_ALPHABET.map((ch) => (
              <button
                key={`s-${ch}`}
                type="button"
                className="alpha-cell"
                data-active={startLetter === ch ? 'start' : undefined}
                onClick={() => handleMatrixClick(ch, 'start')}
              >
                {ch}
              </button>
            ))}
          </div>

          {/* Ending Letter Matrix */}
          <div style={{ marginBottom: '0.45rem', fontSize: '0.8rem', color: 'var(--accent-ruby)', fontWeight: 700 }}>
            انتخاب حرف پایانی (اختیاری — قابل ترکیب هم‌زمان با حرف آغازین):
          </div>
          <div className="alpha-matrix" role="group" aria-label="حرف پایانی">
            {PERSIAN_ALPHABET.map((ch) => (
              <button
                key={`e-${ch}`}
                type="button"
                className="alpha-cell"
                data-active={endLetter === ch ? 'end' : undefined}
                onClick={() => handleMatrixClick(ch, 'end')}
              >
                {ch}
              </button>
            ))}
          </div>

          {/* Results */}
          {!startLetter && !endLetter ? (
            <div className="editorial-state">
              <h2>حرف آغازین یا پایانی را انتخاب کنید</h2>
              <p>برای مشاهدهٔ ابیات مشاعره، دست‌کم یکی از حروف جدول بالا را برگزینید.</p>
            </div>
          ) : loading ? (
            <div className="editorial-state">
              <h2>در حال بارگذاری ابیات حرف «{primaryLetter}»...</h2>
            </div>
          ) : error ? (
            <div className="editorial-state">
              <h2>خطا در بارگذاری</h2>
              <p>{error}</p>
            </div>
          ) : filteredEntries.length === 0 ? (
            <div className="editorial-state">
              <h2>بیتی با این ترکیب حروف یافت نشد</h2>
              <p>فیلتر سخنور یا یکی از حروف آغازین/پایانی را تغییر دهید.</p>
            </div>
          ) : (
            <div ref={matrixResultsRef}>
              <div style={{ paddingBottom: '0.65rem', borderBottom: '1px solid var(--border-strong)', fontSize: '0.82rem', color: 'var(--ink-muted)' }}>
                نمایش {toPersianDigits(Math.min(filteredEntries.length, 100))} از{' '}
                {toPersianDigits(filteredEntries.length)} بیت نمایه‌شده
              </div>
              {filteredEntries.slice(0, 100).map((entry, idx) => (
                <article key={`${entry.id}-${entry.b}-${idx}`} className="search-hit-row">
                  <div className="search-hit-meta">
                    <span>
                      <strong style={{ color: 'var(--ink-primary)' }}>
                        {poetNameMap[entry.p] ?? entry.p}
                      </strong>{' '}
                      · بیت {toPersianDigits(entry.b + 1)}
                    </span>
                    <button
                      type="button"
                      className="editorial-btn"
                      onClick={() => onOpenPoem(entry.p, undefined, entry.id, entry.b)}
                    >
                      <span>شعر کامل</span>
                      <ArrowLeft size={13} />
                    </button>
                  </div>
                  <div className="search-hit-verses">
                    <span className={`hit-hemistich${isProseLikeHemistich(entry.m1) ? ' hemistich-prose' : ''}`}>
                      {entry.m1}
                    </span>
                    {entry.m2 && (
                      <span className={`hit-hemistich${isProseLikeHemistich(entry.m2) ? ' hemistich-prose' : ''}`}>
                        {entry.m2}
                      </span>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </>
      )}
    </main>
  );
}
