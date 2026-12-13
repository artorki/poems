import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  ExternalLink,
  Image as ImageIcon,
  MessageSquarePlus,
  Music,
  Plus,
  Sparkles,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  getPoemEnrichments,
  isSafeHttpUrl,
  isSafeMediaUrl,
  type ContributionKind,
  type PoemCorrectionRecord,
  type PoemManuscriptRecord,
  type PoemSongRecord,
} from '../services/enrichmentService';
import type { BookMeta, CorpusManifest, PoemRecord, PoetMeta } from '../types/corpus';
import { findSimilarPoems, type SimilarPoemMatch } from '../utils/poemSimilarity';
import { toPersianDigits } from '../utils/persian';

interface PoemSupplementarySectionProps {
  manifest: CorpusManifest;
  poet: PoetMeta;
  activeBook: BookMeta;
  poem: PoemRecord;
  sameBookPoems: PoemRecord[];
  refreshToken: number;
  onNavigateToPoem: (poetSlug: string, bookSlug: string, poemId: string) => void;
  onOpenContribute: (kind: ContributionKind) => void;
}

type SuppTab = 'similar' | 'songs' | 'manuscripts' | 'corrections';

const CATEGORY_LABELS: Record<string, string> = {
  meaning: 'معنی و تفسیر',
  prosody: 'وزن و عروض',
  rhyme: 'قافیه و ردیف',
  text: 'تصحیح متن',
  other: 'نکتهٔ تحلیلی',
};

export function PoemSupplementarySection({
  manifest,
  poet,
  activeBook,
  poem,
  sameBookPoems,
  refreshToken,
  onNavigateToPoem,
  onOpenContribute,
}: PoemSupplementarySectionProps) {
  const [activeTab, setActiveTab] = useState<SuppTab>('similar');

  const [similar, setSimilar] = useState<SimilarPoemMatch[]>([]);
  const [loadingSimilar, setLoadingSimilar] = useState(true);

  const [songs, setSongs] = useState<PoemSongRecord[]>([]);
  const [manuscripts, setManuscripts] = useState<PoemManuscriptRecord[]>([]);
  const [corrections, setCorrections] = useState<PoemCorrectionRecord[]>([]);
  const [zoomedMs, setZoomedMs] = useState<PoemManuscriptRecord | null>(null);

  const loadPublic = useCallback(
    (forceRefresh: boolean) => {
      let active = true;
      getPoemEnrichments(poem.id, forceRefresh)
        .then((res) => {
          if (active) {
            setSongs(res.songs);
            setManuscripts(res.manuscripts);
            setCorrections(res.corrections);
          }
        })
        .catch(() => {});
      return () => {
        active = false;
      };
    },
    [poem.id],
  );

  useEffect(() => {
    let active = true;
    setLoadingSimilar(true);

    findSimilarPoems(manifest, poet, activeBook, poem, sameBookPoems, 6)
      .then((matches) => {
        if (active) {
          setSimilar(matches);
          setLoadingSimilar(false);
        }
      })
      .catch(() => {
        if (active) setLoadingSimilar(false);
      });

    setZoomedMs(null);

    const cleanup = loadPublic(false);
    return () => {
      active = false;
      cleanup();
    };
  }, [manifest, poet, activeBook, poem, sameBookPoems, loadPublic]);

  useEffect(() => {
    if (!zoomedMs) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setZoomedMs(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [zoomedMs]);

  useEffect(() => {
    if (refreshToken > 0) {
      return loadPublic(true);
    }
    return undefined;
  }, [refreshToken, loadPublic]);

  return (
    <section className="supplementary-section" aria-label="پیوندها و منابع تکمیلی اثر">
      <div className="supp-header">
        <h2 className="supp-heading">پیوندها و منابع تکمیلی</h2>

        <div className="supp-tabs" role="tablist" aria-label="زیربخش‌های تکمیلی اثر">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'similar'}
            className="supp-tab-btn"
            data-active={activeTab === 'similar'}
            onClick={() => setActiveTab('similar')}
          >
            <Sparkles size={13} />
            <span>آثار مشابه ({toPersianDigits(similar.length)})</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'songs'}
            className="supp-tab-btn"
            data-active={activeTab === 'songs'}
            onClick={() => setActiveTab('songs')}
          >
            <Music size={13} />
            <span>آهنگ‌های اجراشده ({toPersianDigits(songs.length)})</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'manuscripts'}
            className="supp-tab-btn"
            data-active={activeTab === 'manuscripts'}
            onClick={() => setActiveTab('manuscripts')}
          >
            <ImageIcon size={13} />
            <span>نسخ خطی ({toPersianDigits(manuscripts.length)})</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'corrections'}
            className="supp-tab-btn"
            data-active={activeTab === 'corrections'}
            onClick={() => setActiveTab('corrections')}
          >
            <MessageSquarePlus size={13} />
            <span>نقد و اصلاحیه‌ها ({toPersianDigits(corrections.length)})</span>
          </button>
        </div>
      </div>

      {/* Tab 1: Similar Poems */}
      {activeTab === 'similar' && (
        <div className="supp-panel">
          {loadingSimilar ? (
            <p className="supp-muted">در حال یافتن نزدیک‌ترین آثار بر پایهٔ وزن، قافیه و مضمون...</p>
          ) : similar.length === 0 ? (
            <p className="supp-muted">اثر مشابهی با آستانهٔ امتیاز کافی در این کتاب یافت نشد.</p>
          ) : (
            <div className="similar-list">
              {similar.map((item) => (
                <article key={item.poemId} className="similar-item">
                  <div className="similar-item-top">
                    <div>
                      <strong style={{ color: 'var(--ink-primary)' }}>{item.poetName}</strong>
                      <span className="meta-sep"> · </span>
                      <span>
                        {item.bookTitle} ({item.poemTitle})
                      </span>
                    </div>
                    <button
                      type="button"
                      className="editorial-btn"
                      onClick={() => onNavigateToPoem(item.poetSlug, item.bookSlug, item.poemId)}
                    >
                      <span>مطالعه</span>
                      <ArrowLeft size={13} />
                    </button>
                  </div>

                  <div className="similar-couplet">
                    <span>{item.openingCouplet[0]}</span>
                    {item.openingCouplet[1] && (
                      <>
                        <span className="meta-sep"> / </span>
                        <span>{item.openingCouplet[1]}</span>
                      </>
                    )}
                  </div>

                  <div className="similar-reasons">{item.reasons.join(' · ')}</div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Approved Public Songs */}
      {activeTab === 'songs' && (
        <div className="supp-panel">
          {songs.length === 0 ? (
            <div className="supp-empty">
              <Music size={20} style={{ color: 'var(--ink-muted)' }} />
              <p>
                هنوز قطعهٔ موسیقی تاییدشده‌ای برای این اثر ثبت نشده است. اگر تصنیف یا آوازی با این
                اثر می‌شناسید، پیشنهاد دهید تا پس از تایید هوشمند برای همهٔ کاربران نمایش داده شود.
              </p>
              <button
                type="button"
                className="editorial-btn"
                onClick={() => onOpenContribute('song')}
              >
                <Plus size={14} />
                <span>پیشنهاد افزودن آهنگ</span>
              </button>
            </div>
          ) : (
            <>
              <div className="enrichment-list">
                {songs.map((s) => {
                  const hasUrl = Boolean(s.platformUrl && isSafeHttpUrl(s.platformUrl));
                  const platformLabel = s.platformUrl?.includes('open.spotify.com')
                    ? 'اسپاتیفای'
                    : s.platformUrl?.includes('soundcloud.com')
                      ? 'ساندکلود'
                      : 'شنیدن';

                  const content = (
                    <>
                      <div className="similar-item-top">
                        <div>
                          <strong style={{ color: 'var(--ink-primary)' }}>{s.title}</strong>
                          <span className="meta-sep"> · </span>
                          <span>خواننده: {s.vocalist}</span>
                          {s.album && <span> · آلبوم: {s.album}</span>}
                          {s.year && <span> ({toPersianDigits(s.year)})</span>}
                        </div>
                        {hasUrl && (
                          <span className="editorial-btn">
                            <span>{platformLabel}</span>
                            <ExternalLink size={13} />
                          </span>
                        )}
                      </div>
                      {s.authorName && (
                        <div className="similar-reasons">ارسال‌شده توسط: {s.authorName}</div>
                      )}
                    </>
                  );

                  return hasUrl ? (
                    <a
                      key={s.id}
                      href={s.platformUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="similar-item song-link-item"
                    >
                      {content}
                    </a>
                  ) : (
                    <article key={s.id} className="similar-item">
                      {content}
                    </article>
                  );
                })}
              </div>
              <div style={{ marginTop: '1rem' }}>
                <button
                  type="button"
                  className="editorial-btn"
                  onClick={() => onOpenContribute('song')}
                >
                  <Plus size={14} />
                  <span>پیشنهاد افزودن آهنگ جدید</span>
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Tab 3: Approved Public Manuscripts */}
      {activeTab === 'manuscripts' && (
        <div className="supp-panel">
          {manuscripts.length === 0 ? (
            <div className="supp-empty">
              <ImageIcon size={20} style={{ color: 'var(--ink-muted)' }} />
              <p>
                هنوز تصویر نسخهٔ خطی تاییدشده‌ای برای این اثر ثبت نشده است. می‌توانید پیوند معتبر
                نسخهٔ خطی این اثر را برای بررسی و انتشار عمومی ارسال کنید.
              </p>
              <button
                type="button"
                className="editorial-btn"
                onClick={() => onOpenContribute('manuscript')}
              >
                <Plus size={14} />
                <span>ارسال نسخهٔ خطی</span>
              </button>
            </div>
          ) : (
            <>
              <div className="manuscripts-grid">
                {manuscripts
                  .filter((ms) => isSafeMediaUrl(ms.imageUrl))
                  .map((ms) => (
                  <figure key={ms.id} className="manuscript-card">
                    <button
                      type="button"
                      className="manuscript-thumb-btn"
                      onClick={() => setZoomedMs(ms)}
                      aria-label={`بزرگ‌نمایی ${ms.title}`}
                    >
                      <img src={ms.imageUrl} alt={ms.title} loading="lazy" />
                      <span className="manuscript-zoom-badge">
                        <ZoomIn size={14} />
                      </span>
                    </button>
                    <figcaption className="manuscript-caption">
                      <strong>{ms.title}</strong>
                      <span>
                        {ms.library}
                        {ms.century ? ` · ${ms.century}` : ''}
                        {ms.catalogRef ? ` · ${ms.catalogRef}` : ''}
                      </span>
                    </figcaption>
                  </figure>
                ))}
              </div>
              <div style={{ marginTop: '1rem' }}>
                <button
                  type="button"
                  className="editorial-btn"
                  onClick={() => onOpenContribute('manuscript')}
                >
                  <Plus size={14} />
                  <span>ارسال نسخهٔ خطی جدید</span>
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Tab 4: Approved Public Corrections & Literary Notes */}
      {activeTab === 'corrections' && (
        <div className="supp-panel">
          {corrections.length === 0 ? (
            <div className="supp-empty">
              <MessageSquarePlus size={20} style={{ color: 'var(--ink-muted)' }} />
              <p>
                هنوز اصلاحیه یا نکتهٔ تحلیلی تاییدشده‌ای برای این اثر ثبت نشده است. می‌توانید برای کل
                اثر، یک بیت خاص یا یک واژه پیشنهاد اصلاح معنی، عروض یا ضبط متن ارسال کنید.
              </p>
              <button
                type="button"
                className="editorial-btn"
                onClick={() => onOpenContribute('correction')}
              >
                <Plus size={14} />
                <span>ثبت گزارش یا اصلاحیه</span>
              </button>
            </div>
          ) : (
            <>
              <div className="enrichment-list">
                {corrections.map((c) => (
                  <article key={c.id} className="similar-item">
                    <div className="similar-item-top">
                      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
                        <strong style={{ color: 'var(--accent-jade)' }}>
                          {CATEGORY_LABELS[c.category] ?? 'نکتهٔ تحلیلی'}
                        </strong>
                        <span className="meta-sep">·</span>
                        <span>
                          {c.scope === 'word' && c.word
                            ? `واژهٔ «${c.word}»`
                            : c.scope === 'couplet' && c.coupletIndex !== undefined
                              ? `بیت ${toPersianDigits(c.coupletIndex + 1)}`
                              : 'کل اثر'}
                        </span>
                        {c.authorName && (
                          <>
                            <span className="meta-sep">·</span>
                            <span>{c.authorName}</span>
                          </>
                        )}
                      </div>
                    </div>
                    <p style={{ margin: 0, fontSize: 'var(--text-sm)', lineHeight: 1.9, color: 'var(--ink-primary)' }}>
                      {c.suggestedText}
                    </p>
                    {c.sourceNote && (
                      <div className="similar-reasons">منبع: {c.sourceNote}</div>
                    )}
                  </article>
                ))}
              </div>
              <div style={{ marginTop: '1rem' }}>
                <button
                  type="button"
                  className="editorial-btn"
                  onClick={() => onOpenContribute('correction')}
                >
                  <Plus size={14} />
                  <span>ثبت اصلاحیه یا نکتهٔ جدید</span>
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Manuscript Lightbox Zoom Modal */}
      {zoomedMs && isSafeMediaUrl(zoomedMs.imageUrl) && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={zoomedMs.title}
          onClick={() => setZoomedMs(null)}
        >
          <div className="manuscript-lightbox" onClick={(e) => e.stopPropagation()}>
            <header className="drawer-header">
              <div>
                <h3 className="drawer-title">{zoomedMs.title}</h3>
                <span style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-muted)' }}>
                  {zoomedMs.library}
                  {zoomedMs.century ? ` · ${zoomedMs.century}` : ''}
                  {zoomedMs.catalogRef ? ` · ${zoomedMs.catalogRef}` : ''}
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                {zoomedMs.sourceUrl && isSafeHttpUrl(zoomedMs.sourceUrl) && (
                  <a
                    href={zoomedMs.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="editorial-btn"
                  >
                    <span>گنجینهٔ گنجور</span>
                    <ExternalLink size={13} />
                  </a>
                )}
                <button
                  type="button"
                  className="editorial-btn"
                  onClick={() => setZoomedMs(null)}
                  aria-label="بستن بزرگ‌نمایی"
                >
                  <X size={15} />
                </button>
              </div>
            </header>
            <div className="manuscript-lightbox-body">
              <img src={zoomedMs.imageUrl} alt={zoomedMs.title} />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
