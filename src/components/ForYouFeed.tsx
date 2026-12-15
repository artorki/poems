import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Ban,
  Bookmark,
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  Image as ImageIcon,
  MessageCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  X,
} from 'lucide-react';
import { loadThemesCatalog } from '../services/corpusService';
import {
  deleteKashkoolEntry,
  listKashkool,
  makeKashkoolId,
  saveKashkoolEntry,
} from '../services/kashkoolDb';
import {
  DEFAULT_THEME_NAMES,
  getReadingTasteProfile,
  getTasteSummaryForAssistant,
  getTopWeightedKeys,
  markPoemSeen,
  recordFeedFeedback,
  recordReadSignal,
  recordStrongSignal,
  resetReadingTaste,
  SUPPORTED_POEM_FORMS,
  toggleExcludedForm,
  toggleExcludedTheme,
  togglePinnedForm,
  togglePinnedTheme,
  type ExplicitPreferenceState,
  type FeedFeedbackKind,
  type ReadingTasteProfile,
} from '../services/readingTasteService';
import type { CorpusManifest, ShareCardSubject } from '../types/corpus';
import { generateForYouBatch, type ForYouCardItem } from '../utils/forYouEngine';
import { isProseLikeHemistich, toPersianDigits } from '../utils/persian';

interface ForYouFeedProps {
  manifest: CorpusManifest;
  onOpenPoem: (
    poetSlug: string,
    bookSlug: string | undefined,
    poemId: string,
    coupletIndex?: number,
  ) => void;
  onOpenShareCard: (subject: ShareCardSubject) => void;
  onAskAssistant?: (card: ForYouCardItem) => void;
}

interface ForYouCardProps {
  card: ForYouCardItem;
  index: number;
  total: number;
  isSaved: boolean;
  feedbackState: FeedFeedbackKind | undefined;
  assistantHintOpen: boolean;
  onOpenPoem: () => void;
  onToggleKashkool: () => void;
  onOpenShareCard: () => void;
  onAskAssistant: () => void;
  onFeedback: (kind: FeedFeedbackKind) => void;
}

function ForYouCard({
  card,
  index,
  total,
  isSaved,
  feedbackState,
  assistantHintOpen,
  onOpenPoem,
  onToggleKashkool,
  onOpenShareCard,
  onAskAssistant,
  onFeedback,
}: ForYouCardProps) {
  return (
    <article
      className="foryou-folio"
      data-muted={feedbackState === 'less'}
      aria-label={`${card.poetName} — ${card.poemTitle}`}
    >
      <header className="foryou-card-head">
        <div className="foryou-reason-group">
          <span className="foryou-reason-tag" data-kind={card.reasonKind}>
            {card.reasonKind === 'serendipity' ? (
              <Compass size={12} aria-hidden="true" />
            ) : (
              <Sparkles size={12} aria-hidden="true" />
            )}
            <span>{card.reasonTag}</span>
          </span>
          {card.reasonDetail && (
            <span className="foryou-reason-detail">{card.reasonDetail}</span>
          )}
        </div>
        <span className="foryou-card-counter">
          {toPersianDigits(index + 1)} از {toPersianDigits(total)}
        </span>
      </header>

      <div className="foryou-verse-stage">
        {card.couplets.map(([m1, m2], cIdx) => (
          <div key={cIdx} className="foryou-couplet-pair">
            <p
              className={`foryou-hemistich${
                isProseLikeHemistich(m1) ? ' hemistich-prose' : ''
              }`}
            >
              {m1}
            </p>
            {m2 && (
              <p
                className={`foryou-hemistich${
                  isProseLikeHemistich(m2) ? ' hemistich-prose' : ''
                }`}
              >
                {m2}
              </p>
            )}
          </div>
        ))}
      </div>

      <div className="foryou-attribution-row">
        <div className="foryou-attribution">
          <strong>{card.poetName}</strong> · {card.bookTitle} ({card.poemTitle})
        </div>
        <div className="foryou-poem-meta">
          {card.form}
          {card.meterName ? ` · ${card.meterName}` : ''}
        </div>
      </div>

      <footer className="foryou-actions-bar">
        <div className="foryou-primary-actions">
          <button
            type="button"
            className="editorial-btn editorial-btn-ruby"
            onClick={onOpenPoem}
          >
            <span>مطالعهٔ کامل اثر</span>
            <ArrowLeft size={14} />
          </button>

          <button
            type="button"
            className={`editorial-btn${isSaved ? ' editorial-btn-ruby' : ''}`}
            onClick={onToggleKashkool}
          >
            <Bookmark size={14} />
            <span>{isSaved ? 'در کشکول' : 'کشکول'}</span>
          </button>

          <button type="button" className="editorial-btn" onClick={onOpenShareCard}>
            <ImageIcon size={14} />
            <span>کارت شعر</span>
          </button>

          <button type="button" className="editorial-btn" onClick={onAskAssistant}>
            <MessageCircle size={14} />
            <span>گفت‌وگو با دستیار</span>
          </button>
        </div>

        <div className="foryou-feedback-actions">
          <button
            type="button"
            className="editorial-btn foryou-feedback-btn"
            data-active={feedbackState === 'more' ? 'more' : undefined}
            onClick={() => onFeedback('more')}
          >
            <ThumbsUp size={13} />
            <span>بیشتر از این حال‌وهوا</span>
          </button>

          <button
            type="button"
            className="editorial-btn foryou-feedback-btn"
            data-active={feedbackState === 'less' ? 'less' : undefined}
            onClick={() => onFeedback('less')}
          >
            <ThumbsDown size={13} />
            <span>کمتر نشان بده</span>
          </button>
        </div>
      </footer>

      {assistantHintOpen && (
        <div className="foryou-assistant-notice" role="status">
          دستیار هوشمند مطالعه در گام بعدی به این دکمه متصل خواهد شد.
        </div>
      )}
    </article>
  );
}

export function ForYouFeed({
  manifest,
  onOpenPoem,
  onOpenShareCard,
  onAskAssistant,
}: ForYouFeedProps) {
  const [cards, setCards] = useState<ForYouCardItem[]>([]);
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [activeIndex, setActiveIndex] = useState(0);
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const [feedbackMap, setFeedbackMap] = useState<Record<string, FeedFeedbackKind>>({});
  const [assistantNoticeCardId, setAssistantNoticeCardId] = useState<string | null>(null);

  const [tastePanelOpen, setTastePanelOpen] = useState(false);
  const [tasteProfile, setTasteProfile] = useState<ReadingTasteProfile>(() =>
    getReadingTasteProfile(),
  );
  const [themeOptions, setThemeOptions] = useState<string[]>([...DEFAULT_THEME_NAMES]);
  const [replaceVersion, setReplaceVersion] = useState(0);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const cardSlotRefs = useRef<Array<HTMLDivElement | null>>([]);
  const sessionSeenPoemIdsRef = useRef<Set<string>>(new Set());
  const loadingMoreRef = useRef(false);
  const dwellRecordedCardIdsRef = useRef<Set<string>>(new Set());
  const replaceRequestIdRef = useRef(0);
  const appendRequestIdRef = useRef(0);
  const programmaticScrollRef = useRef<{ index: number; until: number } | null>(null);
  const lessScrollTimerRef = useRef<number | null>(null);
  const cardsRef = useRef<ForYouCardItem[]>([]);
  cardsRef.current = cards;

  const poetNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const p of manifest.poets) {
      map[p.slug] = p.name;
    }
    return map;
  }, [manifest.poets]);

  const refreshTasteSnapshot = useCallback(() => {
    setTasteProfile(getReadingTasteProfile());
  }, []);

  useEffect(() => {
    listKashkool()
      .then((items) => setSavedIds(new Set(items.map((i) => i.id))))
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadThemesCatalog()
      .then((catalog) => {
        const names = catalog.themes.map((t) => t.name).filter(Boolean);
        if (names.length > 0) {
          setThemeOptions(names);
        }
      })
      .catch(() => {});
  }, []);

  const loadBatch = useCallback(
    async (mode: 'replace' | 'append') => {
      if (mode === 'append' && loadingMoreRef.current) return;
      const expectedReplaceId =
        mode === 'replace' ? replaceRequestIdRef.current + 1 : replaceRequestIdRef.current;
      let appendId = appendRequestIdRef.current;

      if (mode === 'replace') {
        replaceRequestIdRef.current = expectedReplaceId;
        appendRequestIdRef.current += 1;
        loadingMoreRef.current = false;
        programmaticScrollRef.current = null;
        if (lessScrollTimerRef.current !== null) {
          window.clearTimeout(lessScrollTimerRef.current);
          lessScrollTimerRef.current = null;
        }
        setLoadingMore(false);
        setLoadingInitial(true);
        setError(null);
      } else {
        appendId = appendRequestIdRef.current + 1;
        appendRequestIdRef.current = appendId;
        loadingMoreRef.current = true;
        setLoadingMore(true);
      }

      try {
        const recentPoetSlugs =
          mode === 'append'
            ? cardsRef.current.slice(-4).map((c) => c.poetSlug)
            : [];

        const batch = await generateForYouBatch(manifest, {
          batchSize: 10,
          extraSeenPoemIds: sessionSeenPoemIdsRef.current,
          recentPoetSlugs,
        });

        if (replaceRequestIdRef.current !== expectedReplaceId) {
          return;
        }

        for (const item of batch) {
          sessionSeenPoemIdsRef.current.add(item.poemId);
        }

        if (mode === 'replace') {
          setCards(batch);
          setActiveIndex(0);
          setFeedbackMap({});
          setReplaceVersion((v) => v + 1);
        } else if (batch.length > 0) {
          setCards((prev) => [...prev, ...batch]);
        }
      } catch (err: unknown) {
        if (mode === 'replace' && replaceRequestIdRef.current === expectedReplaceId) {
          setError(err instanceof Error ? err.message : 'خطا در ساخت چینش پیشنهادی');
        }
      } finally {
        if (mode === 'replace') {
          if (replaceRequestIdRef.current === expectedReplaceId) {
            setLoadingInitial(false);
          }
        } else if (appendRequestIdRef.current === appendId) {
          loadingMoreRef.current = false;
          setLoadingMore(false);
        }
      }
    },
    [manifest],
  );

  useEffect(() => {
    loadBatch('replace');
    return () => {
      if (lessScrollTimerRef.current !== null) {
        window.clearTimeout(lessScrollTimerRef.current);
      }
    };
  }, [loadBatch]);

  // Reset scroll to the first card instantaneously whenever a replacement batch mounts
  useLayoutEffect(() => {
    if (loadingInitial || replaceVersion === 0) return;
    const viewport = viewportRef.current;
    if (!viewport) return;
    viewport.style.scrollBehavior = 'auto';
    viewport.scrollTop = 0;
    viewport.style.scrollBehavior = '';
  }, [replaceVersion, loadingInitial]);

  // Track which card is currently snapped in view (re-attach whenever cards or viewport mount state changes)
  useEffect(() => {
    cardSlotRefs.current.length = cards.length;
    const root = viewportRef.current;
    if (loadingInitial || !root || !cards.length) return;

    const observer = new IntersectionObserver(
      (entries) => {
        let bestIdx = -1;
        let bestRatio = 0;
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio > bestRatio) {
            const idxAttr = entry.target.getAttribute('data-card-index');
            if (idxAttr !== null) {
              bestRatio = entry.intersectionRatio;
              bestIdx = Number(idxAttr);
            }
          }
        }
        if (bestIdx >= 0 && bestRatio >= 0.55) {
          const prog = programmaticScrollRef.current;
          if (prog && Date.now() < prog.until) {
            if (bestIdx === prog.index) {
              programmaticScrollRef.current = null;
              setActiveIndex(bestIdx);
            }
            return;
          }
          programmaticScrollRef.current = null;
          setActiveIndex(bestIdx);
        }
      },
      { root, threshold: [0.55, 0.8] },
    );

    cardSlotRefs.current.forEach((el) => {
      if (el) observer.observe(el);
    });

    return () => observer.disconnect();
  }, [cards, loadingInitial]);

  const activeCard = cards[activeIndex];
  const activeCardId = activeCard?.cardId;

  // Mark seen quickly & record passive dwell signal if user stays on a card
  useEffect(() => {
    const card = cardsRef.current[activeIndex];
    if (!card || !activeCardId) return;

    const seenTimer = window.setTimeout(() => {
      markPoemSeen(card.poemId);
    }, 900);

    const dwellTimer = window.setTimeout(() => {
      if (dwellRecordedCardIdsRef.current.has(card.cardId)) return;
      dwellRecordedCardIdsRef.current.add(card.cardId);
      recordReadSignal({
        poetSlug: card.poetSlug,
        poetName: card.poetName,
        poemId: card.poemId,
        form: card.form,
        meterName: card.meterName,
        themes: card.themes,
        dwellMs: 4500,
      });
      refreshTasteSnapshot();
    }, 4500);

    return () => {
      window.clearTimeout(seenTimer);
      window.clearTimeout(dwellTimer);
    };
  }, [activeCardId, activeIndex, refreshTasteSnapshot]);

  // Auto-prefetch next batch as user nears the end
  useEffect(() => {
    if (!cards.length || loadingInitial) return;
    if (activeIndex >= cards.length - 3) {
      loadBatch('append');
    }
  }, [activeIndex, cards.length, loadingInitial, loadBatch]);

  const scrollToCard = useCallback(
    (targetIdx: number) => {
      const clamped = Math.max(0, Math.min(cards.length - 1, targetIdx));
      const el = cardSlotRefs.current[clamped];
      const viewport = viewportRef.current;
      if (el) {
        programmaticScrollRef.current = { index: clamped, until: Date.now() + 650 };
        if (viewport) {
          viewport.scrollTo({ top: el.offsetTop, behavior: 'smooth' });
        } else {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        setActiveIndex(clamped);
      }
    },
    [cards.length],
  );

  // Keyboard ↑ / ↓ support on desktop
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        scrollToCard(activeIndex + 1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        scrollToCard(activeIndex - 1);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeIndex, scrollToCard]);

  const handleToggleKashkool = async (card: ForYouCardItem) => {
    const primary = card.couplets[0];
    if (!primary) return;
    const entryId = makeKashkoolId(card.poetSlug, card.poemId, card.coupletIndex);

    try {
      if (savedIds.has(entryId)) {
        await deleteKashkoolEntry(entryId);
        setSavedIds((prev) => {
          const next = new Set(prev);
          next.delete(entryId);
          return next;
        });
      } else {
        await saveKashkoolEntry({
          id: entryId,
          poetSlug: card.poetSlug,
          poetName: card.poetName,
          bookSlug: card.bookSlug,
          poemId: card.poemId,
          poemTitle: card.poemTitle,
          coupletIndex: card.coupletIndex,
          m1: primary[0],
          m2: primary[1],
          tags: card.themes.slice(0, 2),
          note: '',
          createdAt: Date.now(),
        });
        setSavedIds((prev) => new Set(prev).add(entryId));
        recordStrongSignal(
          {
            poetSlug: card.poetSlug,
            poetName: card.poetName,
            poemId: card.poemId,
            form: card.form,
            meterName: card.meterName,
            themes: card.themes,
          },
          'kashkool',
        );
        refreshTasteSnapshot();
      }
    } catch {
      // Ignore IndexedDB quota/private-mode errors without breaking feed
    }
  };

  const handleOpenShare = (card: ForYouCardItem) => {
    const primary = card.couplets[0];
    if (!primary) return;
    recordStrongSignal(
      {
        poetSlug: card.poetSlug,
        poetName: card.poetName,
        poemId: card.poemId,
        form: card.form,
        meterName: card.meterName,
        themes: card.themes,
      },
      'share',
    );
    refreshTasteSnapshot();
    onOpenShareCard({
      poetSlug: card.poetSlug,
      poetName: card.poetName,
      bookSlug: card.bookSlug,
      poemId: card.poemId,
      poemTitle: card.poemTitle,
      coupletIndex: card.coupletIndex,
      m1: primary[0],
      m2: primary[1],
      couplets: card.couplets,
    });
  };

  const handleAskAssistant = (card: ForYouCardItem) => {
    if (onAskAssistant) {
      onAskAssistant(card);
      return;
    }
    setAssistantNoticeCardId((prev) => (prev === card.cardId ? null : card.cardId));
  };

  const handleFeedback = (card: ForYouCardItem, idx: number, kind: FeedFeedbackKind) => {
    if (feedbackMap[card.cardId] === kind) return;
    recordFeedFeedback(
      {
        poetSlug: card.poetSlug,
        poetName: card.poetName,
        poemId: card.poemId,
        form: card.form,
        meterName: card.meterName,
        themes: card.themes,
      },
      kind,
    );
    setFeedbackMap((prev) => ({ ...prev, [card.cardId]: kind }));
    refreshTasteSnapshot();

    if (kind === 'less' && idx < cards.length - 1) {
      if (lessScrollTimerRef.current !== null) {
        window.clearTimeout(lessScrollTimerRef.current);
      }
      lessScrollTimerRef.current = window.setTimeout(() => {
        lessScrollTimerRef.current = null;
        scrollToCard(idx + 1);
      }, 220);
    }
  };

  const handleResetTaste = () => {
    const fresh = resetReadingTaste();
    setTasteProfile(fresh);
    sessionSeenPoemIdsRef.current.clear();
    dwellRecordedCardIdsRef.current.clear();
    loadBatch('replace');
  };

  const handleTogglePinnedForm = (form: string) => {
    const updated = togglePinnedForm(form);
    setTasteProfile(updated);
    loadBatch('replace');
  };

  const handleToggleExcludedForm = (form: string) => {
    const updated = toggleExcludedForm(form);
    setTasteProfile(updated);
    loadBatch('replace');
  };

  const handleTogglePinnedTheme = (theme: string) => {
    const updated = togglePinnedTheme(theme);
    setTasteProfile(updated);
    loadBatch('replace');
  };

  const handleToggleExcludedTheme = (theme: string) => {
    const updated = toggleExcludedTheme(theme);
    setTasteProfile(updated);
    loadBatch('replace');
  };

  const getFormState = (form: string): ExplicitPreferenceState => {
    if (tasteProfile.pinnedForms.includes(form)) return 'pinned';
    if (tasteProfile.excludedForms.includes(form)) return 'excluded';
    return 'neutral';
  };

  const getThemeState = (theme: string): ExplicitPreferenceState => {
    if (tasteProfile.pinnedThemes.includes(theme)) return 'pinned';
    if (tasteProfile.excludedThemes.includes(theme)) {
      return 'excluded';
    }
    return 'neutral';
  };

  const explicitPrefCount =
    tasteProfile.pinnedForms.length +
    tasteProfile.excludedForms.length +
    tasteProfile.pinnedThemes.length +
    tasteProfile.excludedThemes.length;

  const topPoets = useMemo(
    () =>
      getTopWeightedKeys(tasteProfile.poets, 3, tasteProfile.dislikedPoets).map((item) => ({
        slug: item.key,
        label: poetNameMap[item.key] || tasteProfile.poetNames[item.key] || item.key,
      })),
    [tasteProfile, poetNameMap],
  );

  const tasteSummary = useMemo(
    () => getTasteSummaryForAssistant(poetNameMap),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tasteProfile, poetNameMap],
  );

  return (
    <main className="foryou-shell" aria-label="چینش شخصی برای شما">
      {/* Minimal Top Control Strip */}
      <div className="foryou-top-strip">
        <div className="foryou-top-strip-inner">
          <div className="foryou-strip-title-group">
            <h1 className="foryou-strip-title">برای شما</h1>
            <span className="foryou-strip-meta">
              {explicitPrefCount > 0
                ? `${toPersianDigits(explicitPrefCount)} ترجیح برگزیده`
                : tasteProfile.signalCount > 0
                  ? `${toPersianDigits(tasteProfile.signalCount)} نشانهٔ مطالعه`
                  : 'چینش آغازین'}
            </span>
          </div>

          <div className="foryou-strip-controls">
            <button
              type="button"
              className="foryou-icon-btn hide-mobile"
              disabled={activeIndex <= 0 || !cards.length}
              onClick={() => scrollToCard(activeIndex - 1)}
              title="بیت قبلی (↑)"
              aria-label="بیت قبلی"
            >
              <ChevronUp size={15} />
            </button>

            <button
              type="button"
              className="foryou-icon-btn hide-mobile"
              disabled={activeIndex >= cards.length - 1 || !cards.length}
              onClick={() => scrollToCard(activeIndex + 1)}
              title="بیت بعدی (↓)"
              aria-label="بیت بعدی"
            >
              <ChevronDown size={15} />
            </button>

            <button
              type="button"
              className="editorial-btn foryou-strip-btn"
              data-active={tastePanelOpen}
              onClick={() => setTastePanelOpen((prev) => !prev)}
            >
              <SlidersHorizontal size={13} />
              <span>ذائقهٔ مطالعه</span>
            </button>

            <button
              type="button"
              className="editorial-btn foryou-strip-btn"
              disabled={loadingInitial}
              onClick={() => loadBatch('replace')}
            >
              <RefreshCw size={13} />
              <span>چینش تازه</span>
            </button>
          </div>
        </div>
      </div>

      {/* Collapsible Editable Reading Taste Panel & Reset */}
      {tastePanelOpen && (
        <section className="foryou-taste-panel" aria-label="نمایهٔ ذائقهٔ مطالعه">
          <div className="foryou-taste-panel-inner">
            <div className="foryou-taste-head">
              <div className="foryou-taste-head-title">
                <span className="foryou-taste-heading">تنظیم ذائقهٔ مطالعه (محلی و آفلاین)</span>
                <span className="foryou-taste-hint">
                  با لمس هر گزینه آن را برگزیده کنید و با نشانهٔ ⊘ از چینش کنار بگذارید.
                </span>
              </div>
              <button
                type="button"
                className="editorial-btn foryou-strip-btn"
                onClick={() => setTastePanelOpen(false)}
                aria-label="بستن نمایهٔ ذائقه"
              >
                <X size={13} />
              </button>
            </div>

            <div className="foryou-taste-controls-grid">
              {/* Preferred Forms */}
              <div className="foryou-taste-group">
                <div className="foryou-taste-group-label">قالب‌های دلخواه</div>
                <div className="foryou-pref-pills" role="group" aria-label="انتخاب قالب‌های دلخواه">
                  {SUPPORTED_POEM_FORMS.map((form) => {
                    const state = getFormState(form);
                    const inferred = state === 'neutral' && (tasteProfile.forms[form] ?? 0) > 0;
                    return (
                      <div
                        key={form}
                        className="foryou-pref-pill"
                        data-state={state}
                        data-inferred={inferred ? 'true' : undefined}
                      >
                        <button
                          type="button"
                          className="foryou-pref-main"
                          aria-pressed={state === 'pinned'}
                          onClick={() => handleTogglePinnedForm(form)}
                          title={
                            state === 'pinned'
                              ? `حذف «${form}» از قالب‌های برگزیده`
                              : `افزودن «${form}» به قالب‌های برگزیده`
                          }
                        >
                          {state === 'pinned' ? (
                            <Check size={12} aria-hidden="true" />
                          ) : state === 'neutral' ? (
                            <Plus size={12} aria-hidden="true" />
                          ) : null}
                          <span>{form}</span>
                          {inferred && (
                            <span
                              className="foryou-pref-dot"
                              title="برگرفته از مطالعهٔ پیشین"
                              aria-hidden="true"
                            />
                          )}
                        </button>
                        <button
                          type="button"
                          className="foryou-pref-exclude"
                          aria-pressed={state === 'excluded'}
                          aria-label={
                            state === 'excluded'
                              ? `لغو کنار گذاشتن قالب ${form}`
                              : `کنار گذاشتن قالب ${form}`
                          }
                          title={
                            state === 'excluded'
                              ? 'لغو کنار گذاشتن'
                              : 'حذف از پیشنهادها'
                          }
                          onClick={() => handleToggleExcludedForm(form)}
                        >
                          <Ban size={11} aria-hidden="true" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Preferred Themes */}
              <div className="foryou-taste-group">
                <div className="foryou-taste-group-label">موضوعات دلخواه</div>
                <div className="foryou-pref-pills" role="group" aria-label="انتخاب موضوعات دلخواه">
                  {themeOptions.map((theme) => {
                    const state = getThemeState(theme);
                    const inferred = state === 'neutral' && (tasteProfile.themes[theme] ?? 0) > 0;
                    return (
                      <div
                        key={theme}
                        className="foryou-pref-pill"
                        data-state={state}
                        data-inferred={inferred ? 'true' : undefined}
                      >
                        <button
                          type="button"
                          className="foryou-pref-main"
                          aria-pressed={state === 'pinned'}
                          onClick={() => handleTogglePinnedTheme(theme)}
                          title={
                            state === 'pinned'
                              ? `حذف «${theme}» از موضوعات برگزیده`
                              : `افزودن «${theme}» به موضوعات برگزیده`
                          }
                        >
                          {state === 'pinned' ? (
                            <Check size={12} aria-hidden="true" />
                          ) : state === 'neutral' ? (
                            <Plus size={12} aria-hidden="true" />
                          ) : null}
                          <span>{theme}</span>
                          {inferred && (
                            <span
                              className="foryou-pref-dot"
                              title="برگرفته از مطالعهٔ پیشین"
                              aria-hidden="true"
                            />
                          )}
                        </button>
                        <button
                          type="button"
                          className="foryou-pref-exclude"
                          aria-pressed={state === 'excluded'}
                          aria-label={
                            state === 'excluded'
                              ? `لغو کنار گذاشتن موضوع ${theme}`
                              : `کنار گذاشتن موضوع ${theme}`
                          }
                          title={
                            state === 'excluded'
                              ? 'لغو کنار گذاشتن'
                              : 'حذف از پیشنهادها'
                          }
                          onClick={() => handleToggleExcludedTheme(theme)}
                        >
                          <Ban size={11} aria-hidden="true" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            <p className="foryou-taste-summary">{tasteSummary}</p>

            {topPoets.length > 0 && (
              <div className="foryou-taste-chips">
                {topPoets.map((p) => (
                  <span key={p.slug} className="foryou-taste-chip" data-kind="poet">
                    سخنور خوانده‌شده: {p.label}
                  </span>
                ))}
              </div>
            )}

            <div className="foryou-taste-foot">
              <span className="foryou-taste-privacy">
                وزن اصلی پیشنهادها با موضوع و قالب دلخواه شماست و سخنوران تازه از میان {toPersianDigits(manifest.stats.poet_count)} شاعر نیز معرفی می‌شوند.
              </span>
              <button
                type="button"
                className="editorial-btn editorial-btn-ruby foryou-strip-btn"
                onClick={handleResetTaste}
              >
                <RotateCcw size={13} />
                <span>بازنشانی ذائقه</span>
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Full-Viewport Vertical Snap-Scroll Feed */}
      {loadingInitial ? (
        <div className="editorial-state">
          <h2>در حال آراستن چینش «برای شما»...</h2>
          <p>انتخاب ابیات هم‌راستا با ذائقهٔ مطالعه و کشف سخنوران تازه</p>
        </div>
      ) : error ? (
        <div className="editorial-state">
          <h2>امکان آماده‌سازی پیشنهادها فراهم نشد</h2>
          <p>{error}</p>
          <button
            type="button"
            className="editorial-btn editorial-btn-ruby"
            onClick={() => loadBatch('replace')}
          >
            تلاش دوباره
          </button>
        </div>
      ) : cards.length === 0 ? (
        <div className="editorial-state">
          <h2>اثری برای نمایش در این چینش یافت نشد</h2>
          <p>می‌توانید ذائقهٔ مطالعه را بازنشانی کنید یا چینش تازه‌ای بسازید.</p>
          <button
            type="button"
            className="editorial-btn editorial-btn-ruby"
            onClick={handleResetTaste}
          >
            بازنشانی و چینش دوباره
          </button>
        </div>
      ) : (
        <div ref={viewportRef} className="foryou-snap-viewport">
          {cards.map((card, idx) => {
            const entryId = makeKashkoolId(card.poetSlug, card.poemId, card.coupletIndex);
            const isSaved = savedIds.has(entryId);
            return (
              <div
                key={card.cardId}
                ref={(el) => {
                  cardSlotRefs.current[idx] = el;
                }}
                data-card-index={idx}
                className="foryou-card"
              >
                <ForYouCard
                  card={card}
                  index={idx}
                  total={cards.length}
                  isSaved={isSaved}
                  feedbackState={feedbackMap[card.cardId]}
                  assistantHintOpen={assistantNoticeCardId === card.cardId}
                  onOpenPoem={() =>
                    onOpenPoem(card.poetSlug, card.bookSlug, card.poemId, card.coupletIndex)
                  }
                  onToggleKashkool={() => handleToggleKashkool(card)}
                  onOpenShareCard={() => handleOpenShare(card)}
                  onAskAssistant={() => handleAskAssistant(card)}
                  onFeedback={(kind) => handleFeedback(card, idx, kind)}
                />
              </div>
            );
          })}

          {loadingMore && (
            <div className="foryou-loading-tail" aria-live="polite">
              در حال افزودن ابیات تازه به چینش شما...
            </div>
          )}
        </div>
      )}
    </main>
  );
}
