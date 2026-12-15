import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookMarked,
  Check,
  ChevronLeft,
  Copy,
  Image as ImageIcon,
  Maximize2,
  MessageCircle,
  MessageSquarePlus,
  Minimize2,
} from 'lucide-react';
import { buildPoemDeepLink } from '../hooks/useHashRouter';
import type { AssistantPoemContext } from '../services/assistantService';
import { findBookForPoemId, loadBookPoems } from '../services/corpusService';
import {
  deleteKashkoolEntry,
  listKashkool,
  makeKashkoolId,
  saveKashkoolEntry,
} from '../services/kashkoolDb';
import {
  analyzeCouplet,
  analyzePoemMeaning,
  getGasEndpoint,
  lookupWordMeaningDetailed,
} from '../services/linguisticService';
import { recordReadSignal, recordStrongSignal } from '../services/readingTasteService';
import type {
  BookMeta,
  CorpusManifest,
  PoemRecord,
  PoetMeta,
  ReaderSettings,
  ShareCardSubject,
} from '../types/corpus';
import {
  cleanClickedPersianWord,
  includesPersianLoose,
  isProseLikeHemistich,
  tokenizeHemistichWithRhyme,
  toPersianDigits,
} from '../utils/persian';
import { proofreadPersianOrthography } from '../utils/persianProofread';
import { MarginaliaPanel, type MarginaliaState } from './MarginaliaPanel';
import { ContributionModal, type ContributionModalContext } from './ContributionModal';
import { PoemSupplementarySection } from './PoemSupplementarySection';

interface PoemReaderProps {
  manifest: CorpusManifest;
  poet: PoetMeta;
  bookSlug?: string;
  poemId: string;
  highlightCoupletIndex?: number;
  settings: ReaderSettings;
  onNavigateHome: () => void;
  onNavigatePoet: (poetSlug: string) => void;
  onNavigateBook: (poetSlug: string, bookSlug: string) => void;
  onNavigateToPoem: (poetSlug: string, bookSlug: string, poemId: string, coupletIndex?: number) => void;
  onToggleZen: () => void;
  onOpenShareCard: (subject: ShareCardSubject) => void;
  onAskAssistant?: (context: AssistantPoemContext) => void;
}

export function PoemReader({
  manifest,
  poet,
  bookSlug,
  poemId,
  highlightCoupletIndex,
  settings,
  onNavigateHome,
  onNavigatePoet,
  onNavigateBook,
  onNavigateToPoem,
  onToggleZen,
  onOpenShareCard,
  onAskAssistant,
}: PoemReaderProps) {
  const [resolvedBookSlug, setResolvedBookSlug] = useState<string | undefined>(bookSlug);
  const [resolvingBook, setResolvingBook] = useState<boolean>(!bookSlug && Boolean(poemId));
  const [poems, setPoems] = useState<PoemRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [highlightRhyme, setHighlightRhyme] = useState<boolean>(false);
  const [orthographicPolish, setOrthographicPolish] = useState<boolean>(false);
  const [marginalia, setMarginalia] = useState<MarginaliaState>({ kind: 'closed' });
  const [activeWordKey, setActiveWordKey] = useState<string | null>(null);

  const [selectedCoupletIdx, setSelectedCoupletIdx] = useState<number | null>(null);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const [contribContext, setContribContext] = useState<ContributionModalContext | null>(null);
  const [suppRefreshToken, setSuppRefreshToken] = useState<number>(0);

  const wordReqIdRef = useRef(0);
  const analysisReqIdRef = useRef(0);

  useEffect(() => {
    if (bookSlug) {
      setResolvedBookSlug(bookSlug);
      setResolvingBook(false);
      return;
    }
    let active = true;
    setResolvingBook(true);
    setLoading(true);
    findBookForPoemId(poet, poemId)
      .then((res) => {
        if (active) {
          setResolvedBookSlug(res ? res.book.slug : poet.books[0]?.slug);
          setResolvingBook(false);
        }
      })
      .catch(() => {
        if (active) {
          setResolvedBookSlug(poet.books[0]?.slug);
          setResolvingBook(false);
        }
      });
    return () => {
      active = false;
    };
  }, [poet, bookSlug, poemId]);

  const activeBook: BookMeta | undefined = useMemo(() => {
    return poet.books.find((b) => b.slug === resolvedBookSlug) ?? poet.books[0];
  }, [poet, resolvedBookSlug]);

  const fetchBook = useCallback(() => {
    if (resolvingBook || !activeBook) return;
    let cancelled = false;
    setLoading(true);
    setError(null);

    loadBookPoems(poet.slug, activeBook)
      .then((list) => {
        if (!cancelled) {
          setPoems(list);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'خطا در بارگذاری آثار این کتاب');
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [poet.slug, activeBook, resolvingBook]);

  useEffect(() => {
    const cleanup = fetchBook();
    return cleanup;
  }, [fetchBook]);

  useEffect(() => {
    listKashkool()
      .then((items) => setSavedIds(new Set(items.map((i) => i.id))))
      .catch(() => {});
  }, []);

  const foundIndex = useMemo(() => {
    if (!poems.length) return -1;
    return poems.findIndex((p) => p.id === poemId);
  }, [poems, poemId]);

  const poemNotFound = poems.length > 0 && foundIndex === -1;
  const activeIndex = foundIndex;
  const activePoem = activeIndex >= 0 ? poems[activeIndex] : null;
  const prevPoem = activeIndex > 0 ? poems[activeIndex - 1] : null;
  const nextPoem =
    activeIndex >= 0 && activeIndex < poems.length - 1 ? poems[activeIndex + 1] : null;

  useEffect(() => {
    wordReqIdRef.current += 1;
    analysisReqIdRef.current += 1;
    setSelectedCoupletIdx(null);
    setMarginalia({ kind: 'closed' });
    setActiveWordKey(null);
  }, [activePoem?.id]);

  useEffect(() => {
    if (resolvingBook || loading || !activePoem || activePoem.id !== poemId) {
      return;
    }
    const startedAt = Date.now();
    let recorded = false;
    const payload = {
      poetSlug: poet.slug,
      poetName: poet.name,
      poemId: activePoem.id,
      form: activePoem.form,
      meterName: activePoem.meter_hint?.meter_name ?? null,
      themes: activePoem.themes,
    };

    const timer = window.setTimeout(() => {
      if (recorded) return;
      recorded = true;
      recordReadSignal({ ...payload, dwellMs: Date.now() - startedAt });
    }, 3500);

    return () => {
      window.clearTimeout(timer);
      const elapsed = Date.now() - startedAt;
      if (!recorded && elapsed >= 1500) {
        recorded = true;
        recordReadSignal({ ...payload, dwellMs: elapsed });
      }
    };
  }, [resolvingBook, loading, activePoem, poemId, poet.slug, poet.name]);

  useEffect(() => {
    if (
      resolvingBook ||
      loading ||
      highlightCoupletIndex === undefined ||
      !activePoem ||
      activePoem.id !== poemId
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      const el = document.getElementById(`couplet-${highlightCoupletIndex}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 100);
    return () => window.clearTimeout(timer);
  }, [resolvingBook, loading, activePoem, poemId, highlightCoupletIndex]);

  const goToPoem = useCallback(
    (target: PoemRecord) => {
      if (!activeBook) return;
      onNavigateToPoem(poet.slug, activeBook.slug, target.id);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [poet.slug, activeBook, onNavigateToPoem],
  );

  const goRandom = useCallback(() => {
    if (poems.length <= 1) return;
    let randIdx = Math.floor(Math.random() * poems.length);
    if (randIdx === activeIndex) {
      randIdx = (randIdx + 1) % poems.length;
    }
    goToPoem(poems[randIdx]);
  }, [poems, activeIndex, goToPoem]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (contribContext || document.querySelector('[role="dialog"]')) {
        return;
      }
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

      if (e.key === 'ArrowLeft' && nextPoem) {
        e.preventDefault();
        goToPoem(nextPoem);
      } else if (e.key === 'ArrowRight' && prevPoem) {
        e.preventDefault();
        goToPoem(prevPoem);
      } else if (e.key.toLowerCase() === 'z' || e.key === 'ظ') {
        e.preventDefault();
        onToggleZen();
      } else if (e.key.toLowerCase() === 'r' || e.key === 'ق') {
        e.preventDefault();
        goRandom();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [nextPoem, prevPoem, goToPoem, onToggleZen, goRandom, contribContext]);

  const runWordLookup = async (
    cleanedWord: string,
    coupletIndex: number,
    m1: string,
    m2: string,
    options?: { skipLocal?: boolean; forceRefresh?: boolean },
  ) => {
    const reqId = ++wordReqIdRef.current;
    analysisReqIdRef.current += 1;
    const context = m1 ? (m2 ? `${m1} / ${m2}` : m1) : '';

    if (options?.skipLocal) {
      setMarginalia((prev) =>
        prev.kind === 'word' && prev.word === cleanedWord
          ? { ...prev, aiLoading: true, error: undefined, errorKind: undefined }
          : {
              kind: 'word',
              word: cleanedWord,
              coupletIndex,
              m1,
              m2,
              loading: true,
              aiLoading: true,
              entry: null,
            },
      );
    } else {
      setMarginalia({
        kind: 'word',
        word: cleanedWord,
        coupletIndex,
        m1,
        m2,
        loading: true,
        entry: null,
      });
    }

    try {
      let res = await lookupWordMeaningDetailed(
        cleanedWord,
        context,
        Boolean(options?.skipLocal),
        options,
      );
      if (wordReqIdRef.current !== reqId) return;

      if (!options?.skipLocal && !res.entry && res.gasConfigured) {
        setMarginalia({
          kind: 'word',
          word: cleanedWord,
          coupletIndex,
          m1,
          m2,
          loading: false,
          aiLoading: true,
          entry: null,
          localGlossaryUnavailable: res.localGlossaryUnavailable,
        });

        res = await lookupWordMeaningDetailed(cleanedWord, context, true, {
          ...options,
          skipLocal: true,
        });
        if (wordReqIdRef.current !== reqId) return;
      }

      setMarginalia((prev) => {
        const keepLocalOnAiError =
          options?.skipLocal && !res.entry && prev.kind === 'word' ? prev.entry : null;
        return {
          kind: 'word',
          word: cleanedWord,
          coupletIndex,
          m1,
          m2,
          loading: false,
          aiLoading: false,
          entry: res.entry ?? keepLocalOnAiError,
          localGlossaryUnavailable: res.localGlossaryUnavailable,
          error: res.error,
          errorKind: res.errorKind,
        };
      });
    } catch {
      if (wordReqIdRef.current !== reqId) return;
      setMarginalia((prev) => {
        const keepLocalOnAiError =
          options?.skipLocal && prev.kind === 'word' ? prev.entry : null;
        return {
          kind: 'word',
          word: cleanedWord,
          coupletIndex,
          m1,
          m2,
          loading: false,
          aiLoading: false,
          entry: keepLocalOnAiError,
          error: 'در جستجوی معنی واژه خطایی رخ داد. لطفاً دوباره تلاش کنید.',
          errorKind: 'network',
        };
      });
    }
  };

  const findWordContextInPoem = (
    word: string,
    preferredIdx?: number,
    preferredM1?: string,
    preferredM2?: string,
  ): { coupletIndex: number; m1: string; m2: string } => {
    if (
      preferredM1 &&
      preferredIdx !== undefined &&
      preferredIdx >= 0 &&
      includesPersianLoose(`${preferredM1} ${preferredM2 ?? ''}`, word)
    ) {
      return { coupletIndex: preferredIdx, m1: preferredM1, m2: preferredM2 ?? '' };
    }
    const foundIdx = displayedCouplets.findIndex(([c1, c2]) =>
      includesPersianLoose(`${c1} ${c2}`, word),
    );
    if (foundIdx >= 0) {
      const [c1, c2] = displayedCouplets[foundIdx];
      return { coupletIndex: foundIdx, m1: c1, m2: c2 };
    }
    return { coupletIndex: 0, m1: '', m2: '' };
  };

  const handleWordClick = async (
    e: React.MouseEvent,
    word: string,
    wordKey: string,
    coupletIndex: number,
    m1: string,
    m2: string,
  ) => {
    e.stopPropagation();
    const cleaned = cleanClickedPersianWord(word);
    if (!cleaned) return;
    setActiveWordKey(wordKey);
    await runWordLookup(cleaned, coupletIndex, m1, m2);
  };

  const openCoupletAnalysis = async (
    idx: number,
    m1: string,
    m2: string,
    forceAi = false,
  ) => {
    if (!activePoem) return;
    const reqId = ++analysisReqIdRef.current;
    wordReqIdRef.current += 1;
    setActiveWordKey(null);
    const shouldRunAi = forceAi || Boolean(getGasEndpoint());

    setMarginalia({
      kind: 'couplet',
      coupletIndex: idx,
      m1,
      m2,
      loading: true,
      aiLoading: shouldRunAi,
      analysis: null,
    });

    let baseline;
    try {
      baseline = await analyzeCouplet({
        poemId: activePoem.id,
        coupletIndex: idx,
        poetName: poet.name,
        form: activePoem.form,
        m1,
        m2,
        meterHint: activePoem.meter_hint,
        themes: activePoem.themes,
        radif: activePoem.radif,
        useGas: false,
      });
    } catch {
      return;
    }

    if (analysisReqIdRef.current !== reqId) return;

    setMarginalia({
      kind: 'couplet',
      coupletIndex: idx,
      m1,
      m2,
      loading: false,
      aiLoading: shouldRunAi,
      analysis: baseline,
    });

    if (!shouldRunAi) return;

    try {
      const aiAnalysis = await analyzeCouplet({
        poemId: activePoem.id,
        coupletIndex: idx,
        poetName: poet.name,
        form: activePoem.form,
        m1,
        m2,
        meterHint: activePoem.meter_hint,
        themes: activePoem.themes,
        radif: activePoem.radif,
        useGas: true,
        forceRefresh: forceAi,
      });
      if (analysisReqIdRef.current !== reqId) return;
      setMarginalia({
        kind: 'couplet',
        coupletIndex: idx,
        m1,
        m2,
        loading: false,
        aiLoading: false,
        analysis: aiAnalysis,
      });
    } catch {
      if (analysisReqIdRef.current !== reqId) return;
      setMarginalia({
        kind: 'couplet',
        coupletIndex: idx,
        m1,
        m2,
        loading: false,
        aiLoading: false,
        analysis: {
          ...baseline,
          aiError: 'در دریافت شرح هوشمند بیت خطایی رخ داد. لطفاً دوباره تلاش کنید.',
          aiErrorKind: 'network',
        },
      });
    }
  };

  const openPoemMeaning = async (forceAi = false) => {
    if (!activePoem) return;
    const reqId = ++analysisReqIdRef.current;
    wordReqIdRef.current += 1;
    setActiveWordKey(null);
    const shouldRunAi = forceAi || Boolean(getGasEndpoint());

    setMarginalia({
      kind: 'poem',
      poemTitle: activePoem.title,
      loading: true,
      aiLoading: shouldRunAi,
      poemMeaning: null,
    });

    let baseline;
    try {
      baseline = await analyzePoemMeaning({
        poemId: activePoem.id,
        poetName: poet.name,
        bookTitle: activeBook?.title ?? '',
        poemTitle: activePoem.title,
        form: activePoem.form,
        couplets: displayedCouplets,
        meterHint: activePoem.meter_hint,
        themes: activePoem.themes,
        radif: activePoem.radif,
        qafieh: activePoem.qafieh,
        useGas: false,
      });
    } catch {
      return;
    }

    if (analysisReqIdRef.current !== reqId) return;

    setMarginalia({
      kind: 'poem',
      poemTitle: activePoem.title,
      loading: false,
      aiLoading: shouldRunAi,
      poemMeaning: baseline,
    });

    if (!shouldRunAi) return;

    try {
      const aiMeaning = await analyzePoemMeaning({
        poemId: activePoem.id,
        poetName: poet.name,
        bookTitle: activeBook?.title ?? '',
        poemTitle: activePoem.title,
        form: activePoem.form,
        couplets: displayedCouplets,
        meterHint: activePoem.meter_hint,
        themes: activePoem.themes,
        radif: activePoem.radif,
        qafieh: activePoem.qafieh,
        useGas: true,
        forceRefresh: forceAi,
      });
      if (analysisReqIdRef.current !== reqId) return;
      setMarginalia({
        kind: 'poem',
        poemTitle: activePoem.title,
        loading: false,
        aiLoading: false,
        poemMeaning: aiMeaning,
      });
    } catch {
      if (analysisReqIdRef.current !== reqId) return;
      setMarginalia({
        kind: 'poem',
        poemTitle: activePoem.title,
        loading: false,
        aiLoading: false,
        poemMeaning: {
          ...baseline,
          aiError: 'در دریافت معنی و شرح هوشمند شعر خطایی رخ داد. لطفاً دوباره تلاش کنید.',
          aiErrorKind: 'network',
        },
      });
    }
  };

  const handleCopyCouplet = async (idx: number, m1: string, m2: string) => {
    if (!activePoem) return;
    const deepHash = buildPoemDeepLink(poet.slug, activePoem.id, idx);
    const fullUrl = `${window.location.origin}${window.location.pathname}${deepHash}`;
    const formatted = `${m1}\n${m2}\n— ${poet.name} (${activePoem.title})\n${fullUrl}`;
    try {
      await navigator.clipboard.writeText(formatted);
      setCopiedIdx(idx);
      window.setTimeout(() => setCopiedIdx(null), 1800);
      recordStrongSignal(
        {
          poetSlug: poet.slug,
          poetName: poet.name,
          poemId: activePoem.id,
          form: activePoem.form,
          meterName: activePoem.meter_hint?.meter_name ?? null,
          themes: activePoem.themes,
        },
        'copy',
      );
    } catch {
      // ignore
    }
  };

  const handleToggleKashkool = async (idx: number, m1: string, m2: string) => {
    if (!activePoem || !activeBook) return;
    const entryId = makeKashkoolId(poet.slug, activePoem.id, idx);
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
        poetSlug: poet.slug,
        poetName: poet.name,
        bookSlug: activeBook.slug,
        poemId: activePoem.id,
        poemTitle: activePoem.title,
        coupletIndex: idx,
        m1,
        m2,
        tags: activePoem.themes.slice(0, 2),
        note: '',
        createdAt: Date.now(),
      });
      setSavedIds((prev) => new Set(prev).add(entryId));
      recordStrongSignal(
        {
          poetSlug: poet.slug,
          poetName: poet.name,
          poemId: activePoem.id,
          form: activePoem.form,
          meterName: activePoem.meter_hint?.meter_name ?? null,
          themes: activePoem.themes,
        },
        'kashkool',
      );
    }
  };

  const handleOpenShareCardWithSignal = (idx: number, m1: string, m2: string) => {
    if (!activePoem) return;
    recordStrongSignal(
      {
        poetSlug: poet.slug,
        poetName: poet.name,
        poemId: activePoem.id,
        form: activePoem.form,
        meterName: activePoem.meter_hint?.meter_name ?? null,
        themes: activePoem.themes,
      },
      'share',
    );
    const canShareFullShortPoem =
      activePoem.couplets.length === 2 &&
      (activePoem.form === 'رباعی' ||
        activePoem.form === 'دوبیتی' ||
        activePoem.couplets.every(([a, b]) => Boolean(a.trim() && b.trim())));

    onOpenShareCard({
      poetSlug: poet.slug,
      poetName: poet.name,
      bookSlug: activeBook?.slug ?? '',
      poemId: activePoem.id,
      poemTitle: activePoem.title,
      coupletIndex: idx,
      m1,
      m2,
      fullPoemCouplets: canShareFullShortPoem ? activePoem.couplets : undefined,
    });
  };

  const handleAskAssistant = (coupletIdx?: number, m1?: string, m2?: string) => {
    if (!activePoem || !onAskAssistant) return;
    const selectedCouplet =
      m1 !== undefined ? (m2 ? `${m1}\n${m2}` : m1) : undefined;
    const fullText = activePoem.couplets
      .map(([a, b]) => (b ? `${a}\n${b}` : a))
      .join('\n\n');

    onAskAssistant({
      poetSlug: poet.slug,
      poetName: poet.name,
      bookSlug: activeBook?.slug,
      bookTitle: activeBook?.title,
      poemId: activePoem.id,
      poemTitle: activePoem.title,
      coupletIndex: coupletIdx,
      selectedCouplet,
      text: fullText,
    });
  };

  const isFreeVerseOrProse = activePoem
    ? activePoem.form === 'نثر' || activePoem.form === 'شعر نو'
    : false;

  const matlaRhymes = activePoem
    ? activePoem.form !== 'قطعه' &&
      activePoem.form !== 'مثنوی' &&
      activePoem.form !== 'شعر نو' &&
      activePoem.form !== 'نثر'
    : false;

  const hasRhymeMetadata = Boolean(activePoem && (activePoem.radif || activePoem.qafieh));
  const marginaliaOpen = marginalia.kind !== 'closed' && !settings.zenMode;

  const displayedCouplets = useMemo(() => {
    if (!activePoem) return [];
    if (!orthographicPolish) return activePoem.couplets;
    return activePoem.couplets.map(
      ([m1, m2]) =>
        [
          proofreadPersianOrthography(m1).text,
          m2 ? proofreadPersianOrthography(m2).text : '',
        ] as [string, string],
    );
  }, [activePoem, orthographicPolish]);

  const renderTappableHemistich = (
    text: string,
    coupletIdx: number,
    side: 'm1' | 'm2',
    m1: string,
    m2: string,
    isRhymingLine: boolean,
  ) => {
    const tokens = tokenizeHemistichWithRhyme(
      text,
      highlightRhyme ? activePoem?.radif ?? '' : '',
      highlightRhyme ? activePoem?.qafieh ?? '' : '',
      isRhymingLine,
    );
    return tokens.map((tok, wIdx) => {
      const key = `${coupletIdx}-${side}-${wIdx}`;
      const isActiveWord = activeWordKey === key;
      const roleClass =
        tok.role === 'radif'
          ? ' radif-highlight'
          : tok.role === 'qafieh'
            ? ' qafieh-highlight'
            : '';

      const cleanedTok = cleanClickedPersianWord(tok.word);
      return (
        <span key={key}>
          {cleanedTok ? (
            <span
              className={`tappable-word${roleClass}${isActiveWord ? ' word-active' : ''}`}
              onClick={(e) => handleWordClick(e, tok.word, key, coupletIdx, m1, m2)}
            >
              {tok.word}
            </span>
          ) : (
            <span className={roleClass.trim() || undefined}>{tok.word}</span>
          )}
          {wIdx < tokens.length - 1 ? ' ' : ''}
        </span>
      );
    });
  };

  return (
    <div className="reader-page">
      {/* Ultra-Clean Breadcrumb Bar (only essential path + Zen toggle) */}
      <div className="reader-breadcrumb-bar">
        <div className="reader-breadcrumb-inner">
          <nav className="breadcrumb-trail" aria-label="مسیر مطالعه">
            <button type="button" className="breadcrumb-link" onClick={onNavigateHome}>
              پیشخان
            </button>
            <ChevronLeft size={13} aria-hidden="true" />
            <button
              type="button"
              className="breadcrumb-link"
              onClick={() => onNavigatePoet(poet.slug)}
            >
              {poet.name}
            </button>
            {activeBook && (
              <>
                <ChevronLeft size={13} aria-hidden="true" />
                <button
                  type="button"
                  className="breadcrumb-link"
                  onClick={() => onNavigateBook(poet.slug, activeBook.slug)}
                >
                  {activeBook.title}
                </button>
              </>
            )}
          </nav>

          <button
            type="button"
            className="editorial-btn"
            data-active={settings.zenMode}
            onClick={onToggleZen}
            title="حالت خلوت (Z)"
          >
            <Maximize2 size={13} />
            <span>خلوت</span>
          </button>
        </div>
      </div>

      {/* Main Workspace */}
      <div className={`reader-workspace${marginaliaOpen ? ' has-marginalia' : ''}`}>
        <main className="reader-canvas">
          {loading ? (
            <div className="editorial-state">
              <h2>در حال گشودن {activeBook?.title ?? poet.name}...</h2>
            </div>
          ) : error ? (
            <div className="editorial-state">
              <h2>خطا در بارگذاری کتاب</h2>
              <p>{error}</p>
              <button type="button" className="editorial-btn editorial-btn-ruby" onClick={fetchBook}>
                تلاش دوباره
              </button>
            </div>
          ) : poemNotFound ? (
            <div className="editorial-state">
              <h2>اثر مورد نظر در این کتاب یافت نشد</h2>
              <p>شناسهٔ «{poemId}» در {activeBook?.title ?? poet.name} موجود نیست.</p>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', justifyContent: 'center' }}>
                {poems[0] && activeBook && (
                  <button
                    type="button"
                    className="editorial-btn editorial-btn-ruby"
                    onClick={() => onNavigateToPoem(poet.slug, activeBook.slug, poems[0].id)}
                  >
                    گشودن نخستین اثر کتاب
                  </button>
                )}
                <button type="button" className="editorial-btn" onClick={onNavigateHome}>
                  بازگشت به پیشخان
                </button>
              </div>
            </div>
          ) : !activePoem ? (
            <div className="editorial-state">
              <h2>اثری در این کتاب یافت نشد</h2>
              <button type="button" className="editorial-btn" onClick={onNavigateHome}>
                بازگشت به پیشخان
              </button>
            </div>
          ) : (
            <article aria-label={activePoem.title}>
              <header className="poem-header">
                <div className="poem-poet-kicker">
                  {poet.name} · {activeBook?.title}
                </div>
                <h1 className="poem-title">{activePoem.title}</h1>

                {/* Plain Typographic Metadata Line (NO boxes for pure info) */}
                <div className="poem-meta-line">
                  <span>{activePoem.form}</span>
                  <span className="meta-sep">·</span>
                  <span>{toPersianDigits(activePoem.couplets.length)} بیت</span>

                  {activePoem.meter_hint && (
                    <>
                      <span className="meta-sep">·</span>
                      <span
                        className="meta-accent-jade"
                        title={activePoem.meter_hint.scansion_pattern}
                      >
                        وزن: {activePoem.meter_hint.meter_name}
                      </span>
                    </>
                  )}

                  {activePoem.radif && (
                    <>
                      <span className="meta-sep">·</span>
                      <span className="meta-accent-ruby">ردیف: «{activePoem.radif}»</span>
                    </>
                  )}

                  {activePoem.qafieh && (
                    <>
                      <span className="meta-sep">·</span>
                      <span className="meta-accent-jade">قافیه: {activePoem.qafieh}</span>
                    </>
                  )}

                  {activePoem.themes.length > 0 && (
                    <>
                      <span className="meta-sep">·</span>
                      <span>{activePoem.themes.join('، ')}</span>
                    </>
                  )}

                  {hasRhymeMetadata && (
                    <>
                      <span className="meta-sep">·</span>
                      <button
                        type="button"
                        className="meta-action-link"
                        onClick={() => setHighlightRhyme((prev) => !prev)}
                      >
                        {highlightRhyme ? 'لغو رنگ قافیه' : 'نمایش رنگی قافیه'}
                      </button>
                    </>
                  )}

                  <span className="meta-sep">·</span>
                  <button
                    type="button"
                    className="meta-action-link"
                    data-active={orthographicPolish}
                    aria-pressed={orthographicPolish}
                    title="اصلاح آنی نیم‌فاصله، ی/ک فارسی و فاصله‌گذاری علائم در نمایش متن (بدون تغییر دادهٔ اصلی)"
                    onClick={() => setOrthographicPolish((prev) => !prev)}
                  >
                    {orthographicPolish ? 'لغو ویرایش نگارشی' : 'ویرایش نگارشی نمایشی'}
                  </button>

                  <span className="meta-sep">·</span>
                  <button
                    type="button"
                    className="meta-action-link"
                    data-active={marginalia.kind === 'poem'}
                    aria-pressed={marginalia.kind === 'poem'}
                    onClick={() => openPoemMeaning(false)}
                  >
                    معنی و شرح شعر
                  </button>
                </div>
              </header>

              {isFreeVerseOrProse ? (
                <div className="freeverse-sheet">
                  {displayedCouplets.map(([m1, m2], idx) => {
                    const entryId = makeKashkoolId(poet.slug, activePoem.id, idx);
                    const isSaved = savedIds.has(entryId);
                    const isSelected = selectedCoupletIdx === idx;
                    const isHighlighted = highlightCoupletIndex === idx;

                    return (
                      <div key={idx} id={`couplet-${idx}`} className="couplet-wrapper">
                        <div
                          className="freeverse-couplet"
                          data-selected={isSelected}
                          data-highlighted={isHighlighted}
                          onClick={() =>
                            setSelectedCoupletIdx((prev) => (prev === idx ? null : idx))
                          }
                        >
                          {m1 && (
                            <p className="freeverse-line">
                              {renderTappableHemistich(m1, idx, 'm1', m1, m2, false)}
                            </p>
                          )}
                          {m2 && (
                            <p className="freeverse-line">
                              {renderTappableHemistich(m2, idx, 'm2', m1, m2, false)}
                            </p>
                          )}
                        </div>

                        {isSelected && (
                          <div className="couplet-inline-bar" role="toolbar" aria-label="ابزار سطر">
                            <button
                              type="button"
                              className="editorial-btn"
                              onClick={() => openCoupletAnalysis(idx, m1, m2)}
                            >
                              <BookMarked size={13} />
                              <span>شرح و معنی</span>
                            </button>

                            <button
                              type="button"
                              className="editorial-btn"
                              onClick={() => handleCopyCouplet(idx, m1, m2)}
                            >
                              {copiedIdx === idx ? <Check size={13} /> : <Copy size={13} />}
                              <span>{copiedIdx === idx ? 'کپی شد' : 'کپی بند'}</span>
                            </button>

                            <button
                              type="button"
                              className={`editorial-btn${isSaved ? ' editorial-btn-ruby' : ''}`}
                              onClick={() => handleToggleKashkool(idx, m1, m2)}
                            >
                              <Bookmark size={13} />
                              <span>{isSaved ? 'در کشکول' : 'کشکول'}</span>
                            </button>

                            <button
                              type="button"
                              className="editorial-btn"
                              onClick={() => handleOpenShareCardWithSignal(idx, m1, m2)}
                            >
                              <ImageIcon size={13} />
                              <span>کارت شعر</span>
                            </button>

                            {onAskAssistant && (
                              <button
                                type="button"
                                className="editorial-btn"
                                onClick={() => handleAskAssistant(idx, m1, m2)}
                              >
                                <MessageCircle size={13} />
                                <span>گفت‌وگو با دستیار</span>
                              </button>
                            )}

                            <button
                              type="button"
                              className="editorial-btn"
                              onClick={() =>
                                setContribContext({
                                  kind: 'correction',
                                  scope: 'couplet',
                                  coupletIndex: idx,
                                })
                              }
                            >
                              <MessageSquarePlus size={13} />
                              <span>اصلاحیه</span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="couplets-sheet">
                  {displayedCouplets.map(([m1, m2], idx) => {
                    const entryId = makeKashkoolId(poet.slug, activePoem.id, idx);
                    const isSaved = savedIds.has(entryId);
                    const isSelected = selectedCoupletIdx === idx;
                    const isHighlighted = highlightCoupletIndex === idx;

                    return (
                      <div key={idx} id={`couplet-${idx}`} className="couplet-wrapper">
                        <div
                          className="couplet-row"
                          data-selected={isSelected}
                          data-highlighted={isHighlighted}
                          data-ornament={Boolean(m2 && settings.showCenterOrnament)}
                          style={{ cursor: 'pointer' }}
                          onClick={() =>
                            setSelectedCoupletIdx((prev) => (prev === idx ? null : idx))
                          }
                        >
                          {settings.showCoupletNumbers && (
                            <span className="couplet-margin-num" aria-hidden="true">
                              {toPersianDigits(idx + 1)}
                            </span>
                          )}

                          {m2 ? (
                            <>
                              <p className={`hemistich${isProseLikeHemistich(m1) ? ' hemistich-prose' : ''}`}>
                                {renderTappableHemistich(m1, idx, 'm1', m1, m2, idx === 0 && matlaRhymes)}
                              </p>
                              {settings.showCenterOrnament && (
                                <span className="couplet-ornament" aria-hidden="true">❖</span>
                              )}
                              <p className={`hemistich${isProseLikeHemistich(m2) ? ' hemistich-prose' : ''}`}>
                                {renderTappableHemistich(m2, idx, 'm2', m1, m2, true)}
                              </p>
                            </>
                          ) : (
                            <p className={`hemistich hemistich-single${isProseLikeHemistich(m1) ? ' hemistich-prose' : ''}`}>
                              {renderTappableHemistich(m1, idx, 'm1', m1, '', false)}
                            </p>
                          )}
                        </div>

                        {isSelected && (
                          <div className="couplet-inline-bar" role="toolbar" aria-label="ابزار بیت">
                            <button
                              type="button"
                              className="editorial-btn"
                              onClick={() => openCoupletAnalysis(idx, m1, m2)}
                            >
                              <BookMarked size={13} />
                              <span>عروض و شرح</span>
                            </button>

                            <button
                              type="button"
                              className="editorial-btn"
                              onClick={() => handleCopyCouplet(idx, m1, m2)}
                            >
                              {copiedIdx === idx ? <Check size={13} /> : <Copy size={13} />}
                              <span>{copiedIdx === idx ? 'کپی شد' : 'کپی بیت'}</span>
                            </button>

                            <button
                              type="button"
                              className={`editorial-btn${isSaved ? ' editorial-btn-ruby' : ''}`}
                              onClick={() => handleToggleKashkool(idx, m1, m2)}
                            >
                              <Bookmark size={13} />
                              <span>{isSaved ? 'در کشکول' : 'کشکول'}</span>
                            </button>

                            <button
                              type="button"
                              className="editorial-btn"
                              onClick={() => handleOpenShareCardWithSignal(idx, m1, m2)}
                            >
                              <ImageIcon size={13} />
                              <span>کارت شعر</span>
                            </button>

                            {onAskAssistant && (
                              <button
                                type="button"
                                className="editorial-btn"
                                onClick={() => handleAskAssistant(idx, m1, m2)}
                              >
                                <MessageCircle size={13} />
                                <span>گفت‌وگو با دستیار</span>
                              </button>
                            )}

                            <button
                              type="button"
                              className="editorial-btn"
                              onClick={() =>
                                setContribContext({
                                  kind: 'correction',
                                  scope: 'couplet',
                                  coupletIndex: idx,
                                })
                              }
                            >
                              <MessageSquarePlus size={13} />
                              <span>اصلاحیه</span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              <nav className="reader-footer-nav" aria-label="جابه‌جایی میان آثار">
                <button
                  type="button"
                  className="nav-poem-btn nav-poem-next"
                  disabled={!prevPoem}
                  onClick={() => prevPoem && goToPoem(prevPoem)}
                  title={prevPoem ? prevPoem.title : undefined}
                >
                  <ArrowRight size={15} />
                  <span className="nav-poem-label">
                    {prevPoem ? prevPoem.title : 'آغاز کتاب'}
                  </span>
                </button>

                <span
                  className="reader-footer-center"
                  style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-muted)' }}
                >
                  {toPersianDigits(activeIndex + 1)} از {toPersianDigits(poems.length)}
                </span>

                <button
                  type="button"
                  className="nav-poem-btn nav-poem-prev"
                  disabled={!nextPoem}
                  onClick={() => nextPoem && goToPoem(nextPoem)}
                  title={nextPoem ? nextPoem.title : undefined}
                >
                  <span className="nav-poem-label">
                    {nextPoem ? nextPoem.title : 'پایان کتاب'}
                  </span>
                  <ArrowLeft size={15} />
                </button>
              </nav>

              {!settings.zenMode && (
                <div style={{ display: 'flex', justifyContent: 'center', gap: '0.6rem', flexWrap: 'wrap', marginTop: '1.5rem' }}>
                  <button
                    type="button"
                    className="editorial-btn"
                    onClick={() => openPoemMeaning(false)}
                  >
                    <BookMarked size={14} />
                    <span>معنی و شرح شعر</span>
                  </button>
                  {onAskAssistant && (
                    <button
                      type="button"
                      className="editorial-btn"
                      onClick={() => handleAskAssistant()}
                    >
                      <MessageCircle size={14} />
                      <span>گفت‌وگو با دستیار</span>
                    </button>
                  )}
                </div>
              )}

              {activeBook && (
                <PoemSupplementarySection
                  manifest={manifest}
                  poet={poet}
                  activeBook={activeBook}
                  poem={activePoem}
                  sameBookPoems={poems}
                  refreshToken={suppRefreshToken}
                  onNavigateToPoem={onNavigateToPoem}
                  onOpenContribute={(kind) => setContribContext({ kind })}
                />
              )}

              <div className="shortcut-legend" aria-hidden="true">
                <span className="shortcut-pair">
                  <span className="kbd-chip">←</span> بعدی
                </span>
                <span className="shortcut-pair">
                  <span className="kbd-chip">→</span> قبلی
                </span>
                <span className="shortcut-pair">
                  <span className="kbd-chip">Z</span> خلوت
                </span>
                <span className="shortcut-pair">
                  <span className="kbd-chip">R</span> تصادفی
                </span>
              </div>
            </article>
          )}
        </main>

        {marginaliaOpen && (
          <MarginaliaPanel
            state={marginalia}
            onClose={() => {
              wordReqIdRef.current += 1;
              analysisReqIdRef.current += 1;
              setMarginalia({ kind: 'closed' });
              setActiveWordKey(null);
            }}
            onRetryWord={
              marginalia.kind === 'word'
                ? () =>
                    runWordLookup(
                      marginalia.word,
                      marginalia.coupletIndex,
                      marginalia.m1,
                      marginalia.m2,
                      { forceRefresh: true },
                    )
                : undefined
            }
            onRequestAiWord={
              marginalia.kind === 'word'
                ? () =>
                    runWordLookup(
                      marginalia.word,
                      marginalia.coupletIndex,
                      marginalia.m1,
                      marginalia.m2,
                      { skipLocal: true, forceRefresh: true },
                    )
                : undefined
            }
            onSearchWord={
              marginalia.kind === 'word'
                ? (searchedWord) => {
                    setActiveWordKey(null);
                    const ctx = findWordContextInPoem(
                      searchedWord,
                      marginalia.coupletIndex,
                      marginalia.m1,
                      marginalia.m2,
                    );
                    void runWordLookup(searchedWord, ctx.coupletIndex, ctx.m1, ctx.m2);
                  }
                : undefined
            }
            onSelectWord={(selectedWord) => {
              setActiveWordKey(null);
              const preferredIdx =
                marginalia.kind === 'couplet' ? marginalia.coupletIndex : undefined;
              const preferredM1 = marginalia.kind === 'couplet' ? marginalia.m1 : undefined;
              const preferredM2 = marginalia.kind === 'couplet' ? marginalia.m2 : undefined;
              const ctx = findWordContextInPoem(
                selectedWord,
                preferredIdx,
                preferredM1,
                preferredM2,
              );
              void runWordLookup(selectedWord, ctx.coupletIndex, ctx.m1, ctx.m2);
            }}
            onRequestAiCouplet={
              marginalia.kind === 'couplet'
                ? () =>
                    openCoupletAnalysis(
                      marginalia.coupletIndex,
                      marginalia.m1,
                      marginalia.m2,
                      true,
                    )
                : undefined
            }
            onRequestAiPoem={
              marginalia.kind === 'poem' ? () => openPoemMeaning(true) : undefined
            }
            onSuggestCorrection={(p) =>
              setContribContext({
                kind: 'correction',
                scope: p.scope,
                coupletIndex: p.coupletIndex,
                word: p.word,
              })
            }
          />
        )}
      </div>

      {settings.zenMode && (
        <div className="zen-floating-bar" aria-label="کنترل‌های حالت خلوت">
          <button
            type="button"
            className="editorial-btn"
            disabled={!prevPoem}
            onClick={() => prevPoem && goToPoem(prevPoem)}
            title="اثر قبلی (→)"
          >
            <ArrowRight size={14} />
          </button>
          <button
            type="button"
            className="editorial-btn editorial-btn-ruby"
            onClick={onToggleZen}
          >
            <Minimize2 size={14} />
            <span>خروج از خلوت</span>
          </button>
          <button
            type="button"
            className="editorial-btn"
            disabled={!nextPoem}
            onClick={() => nextPoem && goToPoem(nextPoem)}
            title="اثر بعدی (←)"
          >
            <ArrowLeft size={14} />
          </button>
        </div>
      )}

      {activePoem && activeBook && (
        <ContributionModal
          context={contribContext}
          poetName={poet.name}
          bookTitle={activeBook.title}
          poem={activePoem}
          onClose={() => setContribContext(null)}
          onApproved={() => setSuppRefreshToken((t) => t + 1)}
        />
      )}
    </div>
  );
}
