import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  BookMarked,
  Loader2,
  MessageSquarePlus,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  getGasEndpoint,
  type CoupletAnalysisResult,
  type GasErrorKind,
  type GlossaryEntry,
  type PoemMeaningResult,
} from '../services/linguisticService';
import { cleanClickedPersianWord, toPersianDigits } from '../utils/persian';

export type MarginaliaState =
  | { kind: 'closed' }
  | {
      kind: 'word';
      word: string;
      coupletIndex: number;
      m1: string;
      m2: string;
      loading: boolean;
      aiLoading?: boolean;
      entry: GlossaryEntry | null;
      localGlossaryUnavailable?: boolean;
      error?: string;
      errorKind?: GasErrorKind;
    }
  | {
      kind: 'couplet';
      coupletIndex: number;
      m1: string;
      m2: string;
      loading: boolean;
      aiLoading?: boolean;
      analysis: CoupletAnalysisResult | null;
    }
  | {
      kind: 'poem';
      poemTitle: string;
      loading: boolean;
      aiLoading?: boolean;
      poemMeaning: PoemMeaningResult | null;
    };

interface MarginaliaPanelProps {
  state: MarginaliaState;
  onClose: () => void;
  onRetryWord?: () => void;
  onRequestAiWord?: () => void;
  onSearchWord?: (word: string) => void;
  onSelectWord?: (word: string) => void;
  onRequestAiCouplet?: () => void;
  onRequestAiPoem?: () => void;
  onSuggestCorrection?: (payload: {
    scope: 'poem' | 'couplet' | 'word';
    coupletIndex?: number;
    word?: string;
  }) => void;
}

export function MarginaliaPanel({
  state,
  onClose,
  onRetryWord,
  onRequestAiWord,
  onSearchWord,
  onSelectWord,
  onRequestAiCouplet,
  onRequestAiPoem,
  onSuggestCorrection,
}: MarginaliaPanelProps) {
  const hasGas = Boolean(getGasEndpoint());
  const [wordQuery, setWordQuery] = useState('');

  const currentWord = state.kind === 'word' ? state.word : '';
  useEffect(() => {
    if (state.kind === 'word') {
      setWordQuery(currentWord);
    }
  }, [state.kind, currentWord]);

  if (state.kind === 'closed') return null;

  const handleWordSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!onSearchWord) return;
    const cleaned = cleanClickedPersianWord(wordQuery);
    if (!cleaned) return;
    onSearchWord(cleaned);
  };

  return (
    <aside
      className="marginalia-panel"
      aria-label="حاشیهٔ کتابی و شرح ادبی"
    >
      <header className="marginalia-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
          <BookMarked size={15} style={{ color: 'var(--accent-jade)' }} />
          <h2 className="marginalia-title">
            {state.kind === 'word'
              ? `معنی واژه: «${state.word}»`
              : state.kind === 'poem'
                ? 'معنی و شرح شعر'
                : `عروض و شرح بیت ${toPersianDigits(state.coupletIndex + 1)}`}
          </h2>
        </div>
        <button
          type="button"
          className="editorial-btn"
          onClick={onClose}
          aria-label="بستن حاشیه"
        >
          <X size={14} />
        </button>
      </header>

      <div className="marginalia-body">
        {state.kind === 'word' && onSearchWord && (
          <form className="marginalia-word-search" onSubmit={handleWordSearchSubmit}>
            <input
              type="search"
              className="editorial-input"
              value={wordQuery}
              onChange={(e) => setWordQuery(e.target.value)}
              placeholder="جستجوی واژه در فرهنگ..."
              aria-label="جستجوی معنی واژه"
            />
            <button
              type="submit"
              className="editorial-btn"
              disabled={state.loading || !cleanClickedPersianWord(wordQuery)}
              aria-label="جستجوی واژه"
            >
              <Search size={13} />
              <span>بیاب</span>
            </button>
          </form>
        )}

        {state.kind === 'word' ? (
          state.loading ? (
            <p className="marginalia-muted">در حال جستجو در فرهنگ واژگان...</p>
          ) : state.entry ? (
            <div className="marginalia-section">
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                <span className="meta-pill meta-pill-ruby">{state.entry.term}</span>
                {state.entry.category && <span className="meta-pill">{state.entry.category}</span>}
                <span className="meta-pill meta-pill-jade">
                  {state.entry.source === 'local'
                    ? 'فرهنگ محلی آفلاین'
                    : state.entry.cached
                      ? 'هوش مصنوعی (کش‌شده)'
                      : 'تأییدشده با هوش مصنوعی'}
                </span>
              </div>

              {state.aiLoading && (
                <div className="marginalia-inline-loading" role="status">
                  <Loader2 size={13} className="spin-icon" aria-hidden="true" />
                  <span>در حال دریافت معنی بافتی این واژه از هوش مصنوعی...</span>
                </div>
              )}

              <div>
                <div className="marginalia-label">معنی لغوی</div>
                <p className="marginalia-text">{state.entry.meaning}</p>
              </div>

              {state.entry.literary_sense && (
                <div>
                  <div className="marginalia-label">کاربرد ادبی و عرفانی</div>
                  <p className="marginalia-text">{state.entry.literary_sense}</p>
                </div>
              )}

              {state.error && (
                <div className="marginalia-error-box" role="alert">
                  <div className="marginalia-error-head">
                    <AlertCircle size={14} aria-hidden="true" />
                    <span>خطا در دریافت معنی بافتی هوشمند</span>
                  </div>
                  <p className="marginalia-error-text">{state.error}</p>
                  {onRequestAiWord && hasGas && (
                    <div className="marginalia-error-actions">
                      <button type="button" className="editorial-btn" onClick={onRequestAiWord}>
                        <RotateCcw size={13} />
                        <span>تلاش دوباره</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {state.entry.source === 'local' && !state.aiLoading && hasGas && onRequestAiWord && state.m1 && (
                <button
                  type="button"
                  className="editorial-btn"
                  style={{ justifyContent: 'center', width: '100%' }}
                  onClick={onRequestAiWord}
                >
                  <Sparkles size={13} />
                  <span>تحلیل بافتی در این بیت با هوش مصنوعی</span>
                </button>
              )}
            </div>
          ) : (
            <div className="marginalia-section">
              <p className="marginalia-text">
                {state.localGlossaryUnavailable
                  ? `بارگذاری فرهنگ واژگان پایهٔ آفلاین ممکن نشد و واژهٔ «${state.word}» در دسترس نیست.`
                  : `واژهٔ «${state.word}» در فرهنگ واژگان پایهٔ آفلاین یافت نشد.`}
              </p>

              {state.aiLoading ? (
                <div className="marginalia-inline-loading" role="status">
                  <Loader2 size={13} className="spin-icon" aria-hidden="true" />
                  <span>در حال جستجو و استعلام معنی واژه از هوش مصنوعی...</span>
                </div>
              ) : state.error ? (
                <div className="marginalia-error-box" role="alert">
                  <div className="marginalia-error-head">
                    <AlertCircle size={14} aria-hidden="true" />
                    <span>خطا در دریافت معنی هوشمند</span>
                  </div>
                  <p className="marginalia-error-text">{state.error}</p>
                  {onRetryWord && (
                    <div className="marginalia-error-actions">
                      <button
                        type="button"
                        className="editorial-btn"
                        onClick={onRetryWord}
                      >
                        <RotateCcw size={13} />
                        <span>تلاش دوباره</span>
                      </button>
                    </div>
                  )}
                </div>
              ) : !hasGas ? (
                <div className="marginalia-hint-box">
                  <p className="marginalia-muted">
                    در حال حاضر سرور تحلیل هوشمند برای این نسخه پیکربندی نشده است؛ واژگان فرهنگ
                    پایه به‌صورت آفلاین در دسترس‌اند.
                  </p>
                </div>
              ) : (
                <div className="marginalia-hint-box">
                  <p className="marginalia-muted">
                    در حال حاضر پاسخی برای این واژه از سرور دریافت نشد.
                  </p>
                  {onRetryWord && (
                    <button
                      type="button"
                      className="editorial-btn"
                      style={{ marginTop: '0.55rem', width: '100%', justifyContent: 'center' }}
                      onClick={onRetryWord}
                    >
                      <RotateCcw size={13} />
                      <span>جستجوی دوباره</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )
        ) : state.kind === 'poem' ? (
          state.loading ? (
            <p className="marginalia-muted">در حال آماده‌سازی معنی و شرح شعر...</p>
          ) : state.poemMeaning ? (
            <div className="marginalia-section">
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                <span className="meta-pill meta-pill-jade">{state.poemTitle}</span>
                <span className="meta-pill">
                  {state.poemMeaning.source === 'offline'
                    ? 'تحلیلگر آفلاین'
                    : state.poemMeaning.cached
                      ? 'تحلیل AI (کش‌شده)'
                      : 'تأییدشده با هوش مصنوعی'}
                </span>
              </div>

              {state.aiLoading && (
                <div className="marginalia-inline-loading" role="status">
                  <Loader2 size={13} className="spin-icon" aria-hidden="true" />
                  <span>در حال دریافت معنی و شرح کامل شعر با هوش مصنوعی...</span>
                </div>
              )}

              <div>
                <div className="marginalia-label">معنی و درون‌مایهٔ کلی شعر</div>
                <p className="marginalia-text">{state.poemMeaning.overview}</p>
              </div>

              {state.poemMeaning.keyTakeaway && (
                <div>
                  <div className="marginalia-label">چکیدهٔ پیام</div>
                  <p className="marginalia-text">{state.poemMeaning.keyTakeaway}</p>
                </div>
              )}

              {state.poemMeaning.coupletNotes.length > 0 && (
                <div>
                  <div className="marginalia-label">شرح ابیات و بندهای کلیدی</div>
                  <ul className="marginalia-notes-list">
                    {state.poemMeaning.coupletNotes.map((item, idx) => (
                      <li key={idx} className="marginalia-note-item">
                        {item.coupletIndex !== undefined && (
                          <strong className="marginalia-note-num">
                            بیت {toPersianDigits(item.coupletIndex + 1)}:{' '}
                          </strong>
                        )}
                        <span>{item.note}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {state.poemMeaning.imagery.length > 0 && (
                <div>
                  <div className="marginalia-label">تصاویر، نمادها و نکات ادبی</div>
                  <ul className="marginalia-device-list">
                    {state.poemMeaning.imagery.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}

              {state.poemMeaning.matchedTerms.length > 0 && (
                <div>
                  <div className="marginalia-label">واژگان کلیدی و اصطلاحات ادبی در شعر</div>
                  <div className="marginalia-chip-list">
                    {state.poemMeaning.matchedTerms.map((term) => (
                      <button
                        key={term.term}
                        type="button"
                        className="marginalia-word-chip"
                        title={`${term.term}: ${term.meaning}`}
                        onClick={() => onSelectWord?.(term.term)}
                      >
                        <strong>{term.term}</strong>
                        <span>{term.meaning}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {state.poemMeaning.aiError && (
                <div className="marginalia-error-box" role="alert">
                  <div className="marginalia-error-head">
                    <AlertCircle size={14} aria-hidden="true" />
                    <span>خطا در دریافت شرح هوشمند شعر</span>
                  </div>
                  <p className="marginalia-error-text">{state.poemMeaning.aiError}</p>
                  {onRequestAiPoem && hasGas && (
                    <div className="marginalia-error-actions">
                      <button
                        type="button"
                        className="editorial-btn"
                        onClick={onRequestAiPoem}
                      >
                        <RotateCcw size={13} />
                        <span>تلاش دوباره</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {state.poemMeaning.source === 'offline' &&
                !state.aiLoading &&
                hasGas &&
                onRequestAiPoem &&
                !state.poemMeaning.aiError && (
                  <button
                    type="button"
                    className="editorial-btn editorial-btn-ruby"
                    style={{ justifyContent: 'center', width: '100%' }}
                    onClick={onRequestAiPoem}
                  >
                    <Sparkles size={14} />
                    <span>دریافت معنی و شرح کامل با هوش مصنوعی</span>
                  </button>
                )}
            </div>
          ) : null
        ) : state.loading ? (
          <p className="marginalia-muted">در حال تقطیع عروضی و تحلیل بیت...</p>
        ) : state.analysis ? (
          <div className="marginalia-section">
            {/* Source & Meter Badge */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
              <span className="meta-pill meta-pill-jade">
                {state.analysis.meterName}
              </span>
              <span className="meta-pill">
                {state.analysis.source === 'offline'
                  ? 'تحلیلگر آفلاین'
                  : state.analysis.cached
                    ? 'تحلیل AI (کش‌شده)'
                    : 'تأییدشده با هوش مصنوعی'}
              </span>
            </div>

            {state.aiLoading && (
              <div className="marginalia-inline-loading" role="status">
                <Loader2 size={13} className="spin-icon" aria-hidden="true" />
                <span>در حال دریافت شرح و آرایه‌های بیت از هوش مصنوعی...</span>
              </div>
            )}

            {/* Visual Scansion (تقطیع عروضی بصری grouped by ارکان) */}
            {(state.analysis.arkan || state.analysis.offlineScansion.feet.length > 0) && (
              <div>
                <div className="marginalia-label">تقطیع عروضی بصری (ارکان و هجاها)</div>
                {state.analysis.arkan && (
                  <div className="scansion-arkan-line">{state.analysis.arkan}</div>
                )}
                {state.analysis.offlineScansion.feet.length > 0 && (
                  <>
                    <div className="scansion-feet-grid">
                      {state.analysis.offlineScansion.feet.map((foot, fIdx) => (
                        <div key={fIdx} className="scansion-foot-box">
                          <div className="scansion-rokn-name">{foot.rokn}</div>
                          <div className="scansion-syllables-row">
                            {foot.syllables.map((syl, sIdx) => (
                              <span key={sIdx} className="scansion-syllable-chip">
                                <span className="syl-text">{syl.text}</span>
                                <span
                                  className="syl-weight"
                                  data-weight={syl.weight === '—' ? 'long' : 'short'}
                                >
                                  {syl.weight}
                                </span>
                              </span>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="marginalia-muted" style={{ marginTop: '0.35rem', fontSize: '0.74rem' }}>
                      — هجای بلند · U هجای کوتاه
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Verse Meaning */}
            <div>
              <div className="marginalia-label">معنی و شرح روان بیت</div>
              <p className="marginalia-text">{state.analysis.meaning}</p>
            </div>

            {/* Rhetorical Devices */}
            {state.analysis.devices.length > 0 && (
              <div>
                <div className="marginalia-label">آرایه‌ها و نکات ادبی</div>
                <ul className="marginalia-device-list">
                  {state.analysis.devices.map((dev, idx) => (
                    <li key={idx}>{dev}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Offline Glossary Terms Found in Couplet */}
            {state.analysis.matchedTerms && state.analysis.matchedTerms.length > 0 && (
              <div>
                <div className="marginalia-label">واژگان ادبی در این بیت</div>
                <div className="marginalia-chip-list">
                  {state.analysis.matchedTerms.map((term) => (
                    <button
                      key={term.term}
                      type="button"
                      className="marginalia-word-chip"
                      title={`${term.term}: ${term.meaning}`}
                      onClick={() => onSelectWord?.(term.term)}
                    >
                      <strong>{term.term}</strong>
                      <span>{term.meaning}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Actionable AI Error Feedback (never fail silently) */}
            {state.analysis.aiError && (
              <div className="marginalia-error-box" role="alert">
                <div className="marginalia-error-head">
                  <AlertCircle size={14} aria-hidden="true" />
                  <span>خطا در دریافت شرح هوشمند</span>
                </div>
                <p className="marginalia-error-text">{state.analysis.aiError}</p>
                {onRequestAiCouplet && hasGas && (
                  <div className="marginalia-error-actions">
                    <button
                      type="button"
                      className="editorial-btn"
                      onClick={onRequestAiCouplet}
                    >
                      <RotateCcw size={13} />
                      <span>تلاش دوباره</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* On-Demand GAS Deep Upgrade Button */}
            {state.analysis.source === 'offline' &&
              !state.aiLoading &&
              hasGas &&
              onRequestAiCouplet &&
              !state.analysis.aiError && (
                <button
                  type="button"
                  className="editorial-btn editorial-btn-ruby"
                  style={{ justifyContent: 'center', width: '100%' }}
                  onClick={onRequestAiCouplet}
                >
                  <Sparkles size={14} />
                  <span>دریافت شرح و آرایه با هوش مصنوعی</span>
                </button>
              )}
          </div>
        ) : null}
        {onSuggestCorrection && (
          <div style={{ marginTop: '1.15rem', paddingTop: '0.9rem', borderTop: '1px solid var(--border-subtle)' }}>
            <button
              type="button"
              className="editorial-btn"
              style={{ width: '100%', justifyContent: 'center' }}
              onClick={() =>
                onSuggestCorrection(
                  state.kind === 'word'
                    ? { scope: 'word', coupletIndex: state.coupletIndex, word: state.word }
                    : state.kind === 'poem'
                      ? { scope: 'poem' }
                      : { scope: 'couplet', coupletIndex: state.coupletIndex },
                )
              }
            >
              <MessageSquarePlus size={14} />
              <span>
                {state.kind === 'word'
                  ? 'گزارش یا پیشنهاد اصلاح معنی این واژه'
                  : state.kind === 'poem'
                    ? 'گزارش یا پیشنهاد اصلاح معنی این شعر'
                    : 'گزارش یا پیشنهاد اصلاح عروض و شرح این بیت'}
              </span>
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
