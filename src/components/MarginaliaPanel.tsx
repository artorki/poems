import { BookMarked, MessageSquarePlus, Sparkles, X } from 'lucide-react';
import type { CoupletAnalysisResult, GlossaryEntry } from '../services/linguisticService';
import { getGasEndpoint } from '../services/linguisticService';
import { toPersianDigits } from '../utils/persian';

export type MarginaliaState =
  | { kind: 'closed' }
  | {
      kind: 'word';
      word: string;
      coupletIndex: number;
      loading: boolean;
      entry: GlossaryEntry | null;
    }
  | {
      kind: 'couplet';
      coupletIndex: number;
      m1: string;
      m2: string;
      loading: boolean;
      analysis: CoupletAnalysisResult | null;
    };

interface MarginaliaPanelProps {
  state: MarginaliaState;
  onClose: () => void;
  onRequestAiCouplet?: () => void;
  onSuggestCorrection?: (payload: { scope: 'word' | 'couplet'; coupletIndex: number; word?: string }) => void;
}

export function MarginaliaPanel({
  state,
  onClose,
  onRequestAiCouplet,
  onSuggestCorrection,
}: MarginaliaPanelProps) {
  if (state.kind === 'closed') return null;

  const hasGas = Boolean(getGasEndpoint());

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
            </div>
          ) : (
            <div className="marginalia-section">
              <p className="marginalia-text">
                واژهٔ «{state.word}» در فرهنگ واژگان پایهٔ آفلاین یافت نشد.
              </p>
              <p className="marginalia-muted">
                {hasGas
                  ? 'در حال حاضر پاسخی از سرور GAS دریافت نشد.'
                  : 'برای دریافت معنی بافتی همهٔ واژگان، می‌توانید نشانی اختیاری Google Apps Script را در بخش صفحه‌آرایی تنظیم کنید.'}
              </p>
            </div>
          )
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

            {/* Visual Scansion (تقطیع عروضی بصری grouped by ارکان) */}
            <div>
              <div className="marginalia-label">تقطیع عروضی بصری (ارکان و هجاها)</div>
              <div className="scansion-arkan-line">{state.analysis.arkan}</div>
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
            </div>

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

            {/* On-Demand GAS Deep Upgrade Button */}
            {state.analysis.source === 'offline' && hasGas && onRequestAiCouplet && (
              <button
                type="button"
                className="editorial-btn editorial-btn-ruby"
                style={{ justifyContent: 'center', width: '100%' }}
                onClick={onRequestAiCouplet}
              >
                <Sparkles size={14} />
                <span>دریافت شرح و آرایه با هوش مصنوعی (GAS)</span>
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
                    : { scope: 'couplet', coupletIndex: state.coupletIndex },
                )
              }
            >
              <MessageSquarePlus size={14} />
              <span>
                {state.kind === 'word'
                  ? 'گزارش یا پیشنهاد اصلاح معنی این واژه'
                  : 'گزارش یا پیشنهاد اصلاح عروض و شرح این بیت'}
              </span>
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
