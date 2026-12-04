import { useEffect, useState } from 'react';
import { CheckCircle2, Clock, Image as ImageIcon, MessageSquarePlus, Music, X, XCircle } from 'lucide-react';
import {
  submitCommunityContribution,
  type ContributionKind,
  type CorrectionCategory,
  type CorrectionScope,
  type SubmissionOutcome,
} from '../services/enrichmentService';
import type { PoemRecord } from '../types/corpus';
import { toPersianDigits } from '../utils/persian';

export interface ContributionModalContext {
  kind: ContributionKind;
  scope?: CorrectionScope;
  coupletIndex?: number;
  word?: string;
}

interface ContributionModalProps {
  context: ContributionModalContext | null;
  poetName: string;
  bookTitle: string;
  poem: PoemRecord;
  onClose: () => void;
  onApproved: () => void;
}

const CORRECTION_CATEGORIES: Array<{ id: CorrectionCategory; label: string }> = [
  { id: 'meaning', label: 'معنی و تفسیر' },
  { id: 'prosody', label: 'وزن و عروض' },
  { id: 'rhyme', label: 'قافیه و ردیف' },
  { id: 'text', label: 'تصحیح متن' },
  { id: 'other', label: 'سایر نکات تحلیلی' },
];

export function ContributionModal({
  context,
  poetName,
  bookTitle,
  poem,
  onClose,
  onApproved,
}: ContributionModalProps) {
  const [kind, setKind] = useState<ContributionKind>('correction');
  const [submitting, setSubmitting] = useState(false);
  const [outcome, setOutcome] = useState<SubmissionOutcome | null>(null);

  // Correction fields
  const [scope, setScope] = useState<CorrectionScope>('poem');
  const [coupletIndex, setCoupletIndex] = useState<number>(0);
  const [word, setWord] = useState<string>('');
  const [category, setCategory] = useState<CorrectionCategory>('meaning');
  const [suggestedText, setSuggestedText] = useState<string>('');
  const [sourceNote, setSourceNote] = useState<string>('');

  // Song fields
  const [songTitle, setSongTitle] = useState('');
  const [songVocalist, setSongVocalist] = useState('');
  const [songAlbum, setSongAlbum] = useState('');
  const [songYear, setSongYear] = useState('');
  const [songUrl, setSongUrl] = useState('');

  // Manuscript fields
  const [msTitle, setMsTitle] = useState('');
  const [msLibrary, setMsLibrary] = useState('');
  const [msRef, setMsRef] = useState('');
  const [msImageUrl, setMsImageUrl] = useState('');
  const [msSourceUrl, setMsSourceUrl] = useState('');

  // Shared optional author name
  const [authorName, setAuthorName] = useState('');

  useEffect(() => {
    if (!context) return;
    setKind(context.kind);
    setScope(context.scope ?? 'poem');
    setCoupletIndex(context.coupletIndex ?? 0);
    setWord(context.word ?? '');
    setOutcome(null);
  }, [context]);

  useEffect(() => {
    if (!context) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [context, onClose]);

  if (!context) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setOutcome(null);

    let data: Record<string, unknown> = { authorName: authorName.trim() || undefined };
    if (kind === 'correction') {
      data = {
        ...data,
        scope,
        coupletIndex: scope === 'couplet' || scope === 'word' ? coupletIndex : undefined,
        word: scope === 'word' ? word.trim() : undefined,
        category,
        suggestedText: suggestedText.trim(),
        sourceNote: sourceNote.trim() || undefined,
      };
    } else if (kind === 'song') {
      data = {
        ...data,
        title: songTitle.trim(),
        vocalist: songVocalist.trim(),
        album: songAlbum.trim() || undefined,
        year: songYear.trim() || undefined,
        platformUrl: songUrl.trim() || undefined,
      };
    } else {
      data = {
        ...data,
        title: msTitle.trim(),
        library: msLibrary.trim(),
        catalogRef: msRef.trim() || undefined,
        imageUrl: msImageUrl.trim(),
        sourceUrl: msSourceUrl.trim() || undefined,
      };
    }

    const res = await submitCommunityContribution({
      poemId: poem.id,
      kind,
      poemMeta: {
        poetName,
        bookTitle,
        poemTitle: poem.title,
        opening: poem.couplets[0]?.join(' / ') ?? '',
      },
      data,
    });

    setSubmitting(false);
    setOutcome(res);

    if (res.ok && (res.status === 'approved' || res.status === 'pending')) {
      if (res.status === 'approved') {
        onApproved();
      }
      setSuggestedText('');
      setSourceNote('');
      setSongTitle('');
      setSongVocalist('');
      setSongAlbum('');
      setSongYear('');
      setSongUrl('');
      setMsTitle('');
      setMsLibrary('');
      setMsRef('');
      setMsImageUrl('');
      setMsSourceUrl('');
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="ثبت مشارکت و پیشنهاد برای این اثر"
      onClick={onClose}
    >
      <div className="contrib-modal" onClick={(e) => e.stopPropagation()}>
        <header className="drawer-header">
          <div>
            <h2 className="drawer-title">مشارکت و پیشنهاد برای اثر</h2>
            <span style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-muted)' }}>
              {poetName} · {poem.title}
            </span>
          </div>
          <button type="button" className="editorial-btn" onClick={onClose} aria-label="بستن">
            <X size={15} />
          </button>
        </header>

        <div className="contrib-modal-body">
          {/* Format Switcher */}
          <div className="segmented-grid segmented-grid-3" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={kind === 'correction'}
              className="segment-btn"
              data-active={kind === 'correction'}
              onClick={() => {
                setKind('correction');
                setOutcome(null);
              }}
            >
              <MessageSquarePlus size={13} style={{ marginInlineEnd: '0.3rem', verticalAlign: '-2px' }} />
              گزارش و اصلاحیه
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={kind === 'song'}
              className="segment-btn"
              data-active={kind === 'song'}
              onClick={() => {
                setKind('song');
                setOutcome(null);
              }}
            >
              <Music size={13} style={{ marginInlineEnd: '0.3rem', verticalAlign: '-2px' }} />
              پیشنهاد آهنگ
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={kind === 'manuscript'}
              className="segment-btn"
              data-active={kind === 'manuscript'}
              onClick={() => {
                setKind('manuscript');
                setOutcome(null);
              }}
            >
              <ImageIcon size={13} style={{ marginInlineEnd: '0.3rem', verticalAlign: '-2px' }} />
              ارسال نسخهٔ خطی
            </button>
          </div>

          {outcome && (
            <div className="moderation-banner" data-status={outcome.status}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontWeight: 700 }}>
                {outcome.status === 'approved' ? (
                  <>
                    <CheckCircle2 size={16} />
                    <span>تایید و برای همهٔ کاربران منتشر شد</span>
                  </>
                ) : outcome.status === 'rejected' ? (
                  <>
                    <XCircle size={16} />
                    <span>پیشنهاد تایید نشد</span>
                  </>
                ) : (
                  <>
                    <Clock size={16} />
                    <span>ثبت در وضعیت انتظار بررسی</span>
                  </>
                )}
              </div>
              <p style={{ margin: '0.35rem 0 0', lineHeight: 1.8 }}>{outcome.reason}</p>
            </div>
          )}

          <form className="contrib-form" style={{ marginTop: 0, paddingTop: 0, borderTop: 'none' }} onSubmit={handleSubmit}>
            {kind === 'correction' && (
              <>
                <div className="contrib-grid">
                  <div className="facet-field">
                    <label className="facet-label" htmlFor="corr-scope">محدودهٔ اصلاحیه</label>
                    <select
                      id="corr-scope"
                      className="editorial-select"
                      value={scope}
                      onChange={(e) => setScope(e.target.value as CorrectionScope)}
                    >
                      <option value="poem">کل اثر</option>
                      <option value="couplet">بیت خاص</option>
                      <option value="word">واژهٔ خاص</option>
                    </select>
                  </div>

                  <div className="facet-field">
                    <label className="facet-label" htmlFor="corr-cat">موضوع اصلاحیه</label>
                    <select
                      id="corr-cat"
                      className="editorial-select"
                      value={category}
                      onChange={(e) => setCategory(e.target.value as CorrectionCategory)}
                    >
                      {CORRECTION_CATEGORIES.map((c) => (
                        <option key={c.id} value={c.id}>{c.label}</option>
                      ))}
                    </select>
                  </div>
                </div>

                {(scope === 'couplet' || scope === 'word') && (
                  <div className="contrib-grid">
                    <div className="facet-field">
                      <label className="facet-label" htmlFor="corr-couplet">شمارهٔ بیت</label>
                      <select
                        id="corr-couplet"
                        className="editorial-select"
                        value={coupletIndex}
                        onChange={(e) => setCoupletIndex(Number(e.target.value))}
                      >
                        {poem.couplets.map((c, idx) => (
                          <option key={idx} value={idx}>
                            بیت {toPersianDigits(idx + 1)} — {c[0].slice(0, 28)}...
                          </option>
                        ))}
                      </select>
                    </div>

                    {scope === 'word' && (
                      <div className="facet-field">
                        <label className="facet-label" htmlFor="corr-word">واژهٔ مورد نظر</label>
                        <input
                          id="corr-word"
                          type="text"
                          required
                          className="editorial-input"
                          value={word}
                          onChange={(e) => setWord(e.target.value)}
                          placeholder="مثلاً: ساقی"
                        />
                      </div>
                    )}
                  </div>
                )}

                <div className="facet-field">
                  <label className="facet-label" htmlFor="corr-text">شرح اصلاحیه یا پیشنهاد تحلیلی *</label>
                  <textarea
                    id="corr-text"
                    required
                    minLength={8}
                    className="editorial-textarea"
                    value={suggestedText}
                    onChange={(e) => setSuggestedText(e.target.value)}
                    placeholder="نقد یا اصلاح پیشنهادی برای معنی، عروض، قافیه یا ضبط متن را بنویسید..."
                  />
                </div>

                <input
                  type="text"
                  className="editorial-input"
                  value={sourceNote}
                  onChange={(e) => setSourceNote(e.target.value)}
                  placeholder="منبع یا تصحیح مرجع (اختیاری، مثلاً: تصحیح قزوینی-غنی)"
                />
              </>
            )}

            {kind === 'song' && (
              <>
                <div className="contrib-grid">
                  <input
                    type="text"
                    required
                    className="editorial-input"
                    value={songTitle}
                    onChange={(e) => setSongTitle(e.target.value)}
                    placeholder="نام قطعه یا تصنیف *"
                  />
                  <input
                    type="text"
                    required
                    className="editorial-input"
                    value={songVocalist}
                    onChange={(e) => setSongVocalist(e.target.value)}
                    placeholder="نام خواننده *"
                  />
                  <input
                    type="text"
                    className="editorial-input"
                    value={songAlbum}
                    onChange={(e) => setSongAlbum(e.target.value)}
                    placeholder="نام آلبوم (اختیاری)"
                  />
                  <input
                    type="text"
                    className="editorial-input"
                    value={songYear}
                    onChange={(e) => setSongYear(e.target.value)}
                    placeholder="سال انتشار (اختیاری)"
                  />
                </div>
                <input
                  type="url"
                  dir="ltr"
                  className="editorial-input"
                  value={songUrl}
                  onChange={(e) => setSongUrl(e.target.value)}
                  placeholder="https://... (پیوند معتبر شنیداری — اختیاری)"
                />
              </>
            )}

            {kind === 'manuscript' && (
              <>
                <div className="contrib-grid">
                  <input
                    type="text"
                    required
                    className="editorial-input"
                    value={msTitle}
                    onChange={(e) => setMsTitle(e.target.value)}
                    placeholder="عنوان نسخهٔ خطی *"
                  />
                  <input
                    type="text"
                    required
                    className="editorial-input"
                    value={msLibrary}
                    onChange={(e) => setMsLibrary(e.target.value)}
                    placeholder="نام کتابخانه یا منبع *"
                  />
                </div>
                <input
                  type="text"
                  className="editorial-input"
                  value={msRef}
                  onChange={(e) => setMsRef(e.target.value)}
                  placeholder="شمارهٔ نسخه یا قرن کتابت (اختیاری)"
                />
                <input
                  type="url"
                  required
                  dir="ltr"
                  className="editorial-input"
                  value={msImageUrl}
                  onChange={(e) => setMsImageUrl(e.target.value)}
                  placeholder="https://... (نشانی مستقیم تصویر نسخهٔ خطی) *"
                />
                <input
                  type="url"
                  dir="ltr"
                  className="editorial-input"
                  value={msSourceUrl}
                  onChange={(e) => setMsSourceUrl(e.target.value)}
                  placeholder="https://... (نشانی صفحهٔ منبع در کتابخانه — اختیاری)"
                />
              </>
            )}

            <input
              type="text"
              className="editorial-input"
              value={authorName}
              onChange={(e) => setAuthorName(e.target.value)}
              placeholder="نام شما برای درج کنار مشارکت تاییدشده (اختیاری)"
            />

            <p style={{ margin: 0, fontSize: 'var(--text-xs)', color: 'var(--ink-muted)', lineHeight: 1.75 }}>
              پیشنهاد شما توسط لایهٔ بررسی هوشمند سرور (GAS) از نظر ارتباط و دقت ادبی ارزیابی و در صورت
              تایید به‌طور خودکار برای همهٔ کاربران منتشر می‌شود.
            </p>

            <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>
              <button type="button" className="editorial-btn" onClick={onClose}>
                بستن
              </button>
              <button
                type="submit"
                className="editorial-btn editorial-btn-ruby"
                disabled={submitting}
              >
                {submitting ? 'در حال بررسی هوشمند...' : 'ارسال برای بررسی و انتشار'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
