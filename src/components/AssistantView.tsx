import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  History,
  Loader2,
  MessageSquarePlus,
  RotateCcw,
  Send,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  SpellCheck2,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import {
  ASSISTANT_DEPTHS,
  ASSISTANT_ROLES,
  buildDraftThread,
  deleteAssistantThread,
  formatAssistantModelName,
  getAssistantProfile,
  listAssistantThreads,
  makeAssistantId,
  proofreadOrthographyWithAi,
  saveAssistantProfile,
  saveAssistantThread,
  sendAssistantMessage,
  type AssistantMessage,
  type AssistantPoemContext,
  type AssistantThread,
  type AssistantUserProfile,
} from '../services/assistantService';
import { getGasEndpoint } from '../services/linguisticService';
import { getTasteSummaryForAssistant } from '../services/readingTasteService';
import type { CorpusManifest } from '../types/corpus';
import { toPersianDigits } from '../utils/persian';

interface AssistantViewProps {
  manifest: CorpusManifest;
  initialContext?: AssistantPoemContext | null;
  contextLaunchKey?: number;
  onDismissContext?: () => void;
  onOpenPoem: (
    poetSlug: string,
    bookSlug: string | undefined,
    poemId: string,
    coupletIndex?: number,
  ) => void;
  onOpenSettings: () => void;
}

type DrawerTab = 'history' | 'profile';

type OpenPoemHandler = (
  poetSlug: string,
  bookSlug: string | undefined,
  poemId: string,
  coupletIndex?: number,
) => void;

function parsePoemDeepLink(rawHref: string): {
  poetSlug: string;
  poemId: string;
  coupletIndex?: number;
  normalizedHref: string;
} | null {
  const cleaned = rawHref.trim().replace(/^`+|`+$/g, '');
  const match = cleaned.match(/^#\/poem\/([^/?#\s]+)\/([^/?#\s]+)(?:\?b=(\d+))?$/);
  if (!match) return null;
  try {
    const poetSlug = decodeURIComponent(match[1]);
    const poemId = decodeURIComponent(match[2]);
    const coupletIndex = match[3] !== undefined ? Number(match[3]) : undefined;
    if (!poetSlug || !poemId) return null;
    return {
      poetSlug,
      poemId,
      coupletIndex,
      normalizedHref: cleaned,
    };
  } catch {
    return null;
  }
}

function renderInlineFormatting(
  text: string,
  keyPrefix: string,
  onOpenPoem?: OpenPoemHandler,
  poetNameMap?: Record<string, string>,
): React.ReactNode[] {
  const tokenRegex =
    /(\[[^\]\n]+\]\(#\/poem\/[^)\s]+\)|`#\/poem\/[^`\s]+`|#\/poem\/[^\s،؛؟!.)»\]"']+|\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g;
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];

    const mdLinkMatch = token.match(/^\[([^\]\n]+)\]\((#\/poem\/[^)\s]+)\)$/);
    if (mdLinkMatch && onOpenPoem) {
      const label = mdLinkMatch[1];
      const parsed = parsePoemDeepLink(mdLinkMatch[2]);
      if (parsed) {
        parts.push(
          <a
            key={`${keyPrefix}-pl-${idx}`}
            href={parsed.normalizedHref}
            className="assistant-poem-link"
            onClick={(e) => {
              e.preventDefault();
              onOpenPoem(parsed.poetSlug, undefined, parsed.poemId, parsed.coupletIndex);
            }}
          >
            <BookOpen size={12} aria-hidden="true" />
            <span>{label}</span>
          </a>,
        );
        lastIndex = match.index + token.length;
        idx += 1;
        continue;
      }
    }

    const bareParsed = onOpenPoem ? parsePoemDeepLink(token) : null;
    if (bareParsed && onOpenPoem) {
      const poetLabel = poetNameMap?.[bareParsed.poetSlug];
      const displayLabel = poetLabel
        ? `مشاهدهٔ اثر (${poetLabel})`
        : 'مشاهدهٔ اثر در گنجینه';
      parts.push(
        <a
          key={`${keyPrefix}-bp-${idx}`}
          href={bareParsed.normalizedHref}
          className="assistant-poem-link"
          onClick={(e) => {
            e.preventDefault();
            onOpenPoem(
              bareParsed.poetSlug,
              undefined,
              bareParsed.poemId,
              bareParsed.coupletIndex,
            );
          }}
        >
          <BookOpen size={12} aria-hidden="true" />
          <span>{displayLabel}</span>
        </a>,
      );
      lastIndex = match.index + token.length;
      idx += 1;
      continue;
    }

    if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(
        <strong key={`${keyPrefix}-b-${idx}`}>
          {renderInlineFormatting(token.slice(2, -2), `${keyPrefix}-b-${idx}`, onOpenPoem, poetNameMap)}
        </strong>,
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(
        <code key={`${keyPrefix}-c-${idx}`} className="assistant-rich-code">
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      parts.push(
        <em key={`${keyPrefix}-i-${idx}`}>
          {renderInlineFormatting(token.slice(1, -1), `${keyPrefix}-i-${idx}`, onOpenPoem, poetNameMap)}
        </em>,
      );
    } else {
      parts.push(token);
    }
    lastIndex = match.index + token.length;
    idx += 1;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

function FormattedAssistantText({
  text,
  onOpenPoem,
  poetNameMap,
}: {
  text: string;
  onOpenPoem: OpenPoemHandler;
  poetNameMap: Record<string, string>;
}) {
  const blocks = useMemo(() => {
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    const out: React.ReactNode[] = [];
    let i = 0;
    let blockKey = 0;

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed) {
        i += 1;
        continue;
      }

      if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
        out.push(<hr key={`hr-${blockKey++}`} className="assistant-rich-hr" />);
        i += 1;
        continue;
      }

      const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (headingMatch) {
        const level = headingMatch[1].length;
        const content = renderInlineFormatting(
          headingMatch[2],
          `h-${blockKey}`,
          onOpenPoem,
          poetNameMap,
        );
        if (level <= 2) {
          out.push(
            <h3 key={`h3-${blockKey++}`} className="assistant-rich-h3">
              {content}
            </h3>,
          );
        } else {
          out.push(
            <h4 key={`h4-${blockKey++}`} className="assistant-rich-h4">
              {content}
            </h4>,
          );
        }
        i += 1;
        continue;
      }

      if (trimmed.startsWith('>')) {
        const quoteLines: string[] = [];
        while (i < lines.length && lines[i].trim().startsWith('>')) {
          quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
          i += 1;
        }
        out.push(
          <blockquote key={`q-${blockKey++}`} className="assistant-rich-quote">
            {renderInlineFormatting(quoteLines.join('\n'), `q-${blockKey}`, onOpenPoem, poetNameMap)}
          </blockquote>,
        );
        continue;
      }

      if (/^[-*•]\s+/.test(trimmed)) {
        const items: string[] = [];
        while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
          i += 1;
        }
        out.push(
          <ul key={`ul-${blockKey++}`} className="assistant-rich-list">
            {items.map((item, idx) => (
              <li key={idx}>
                {renderInlineFormatting(item, `ul-${blockKey}-${idx}`, onOpenPoem, poetNameMap)}
              </li>
            ))}
          </ul>,
        );
        continue;
      }

      if (/^[\d۰-۹]+[.)]\s+/.test(trimmed)) {
        const items: string[] = [];
        while (i < lines.length && /^[\d۰-۹]+[.)]\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^[\d۰-۹]+[.)]\s+/, ''));
          i += 1;
        }
        out.push(
          <ol key={`ol-${blockKey++}`} className="assistant-rich-list">
            {items.map((item, idx) => (
              <li key={idx}>
                {renderInlineFormatting(item, `ol-${blockKey}-${idx}`, onOpenPoem, poetNameMap)}
              </li>
            ))}
          </ol>,
        );
        continue;
      }

      const paraLines: string[] = [];
      while (
        i < lines.length &&
        lines[i].trim() !== '' &&
        !/^(#{1,4}\s+|>\s?|[-*•]\s+|[\d۰-۹]+[.)]\s+|-{3,}$|\*{3,}$)/.test(lines[i].trim())
      ) {
        paraLines.push(lines[i]);
        i += 1;
      }
      out.push(
        <p key={`p-${blockKey++}`} className="assistant-rich-p">
          {renderInlineFormatting(paraLines.join('\n'), `p-${blockKey}`, onOpenPoem, poetNameMap)}
        </p>,
      );
    }

    return out;
  }, [text, onOpenPoem, poetNameMap]);

  return <div className="assistant-rich-body">{blocks}</div>;
}

function formatMessageTime(ts: number): string {
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

function formatThreadDate(ts: number): string {
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

function deriveThreadTitle(firstPrompt: string, poemContext?: AssistantPoemContext | null): string {
  if (poemContext?.poemTitle && poemContext?.poetName) {
    return `${poemContext.poetName} — ${poemContext.poemTitle}`;
  }
  const clean = firstPrompt.replace(/\s+/g, ' ').trim();
  if (!clean) return 'گفت‌وگوی تازه';
  return clean.length > 48 ? `${clean.slice(0, 48)}…` : clean;
}

export function AssistantView({
  manifest,
  initialContext = null,
  contextLaunchKey = 0,
  onDismissContext,
  onOpenPoem,
  onOpenSettings,
}: AssistantViewProps) {
  const [profile, setProfile] = useState<AssistantUserProfile>(() => getAssistantProfile());
  const [threads, setThreads] = useState<AssistantThread[]>([]);
  const [activeThread, setActiveThread] = useState<AssistantThread>(() =>
    buildDraftThread(initialContext),
  );
  const [threadsLoaded, setThreadsLoaded] = useState(false);

  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [proofreading, setProofreading] = useState(false);
  const [proofreadStatus, setProofreadStatus] = useState<{
    message: string;
    undoText?: string;
  } | null>(null);
  const [sendError, setSendError] = useState<{ text: string; missingEndpoint?: boolean } | null>(
    null,
  );
  const [gasConfigured, setGasConfigured] = useState<boolean>(() => Boolean(getGasEndpoint()));

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('history');

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const streamEndRef = useRef<HTMLDivElement | null>(null);
  const handledLaunchKeyRef = useRef<number>(contextLaunchKey);

  const poetNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const p of manifest.poets) {
      map[p.slug] = p.name;
    }
    return map;
  }, [manifest.poets]);

  const tastePreview = useMemo(
    () => getTasteSummaryForAssistant(poetNameMap),
    [poetNameMap],
  );

  // Sync GAS endpoint configuration state when settings change
  useEffect(() => {
    const syncGas = () => setGasConfigured(Boolean(getGasEndpoint()));
    window.addEventListener('gas-endpoint-updated', syncGas);
    window.addEventListener('focus', syncGas);
    window.addEventListener('storage', syncGas);
    return () => {
      window.removeEventListener('gas-endpoint-updated', syncGas);
      window.removeEventListener('focus', syncGas);
      window.removeEventListener('storage', syncGas);
    };
  }, []);

  // Load persisted threads from IndexedDB on mount
  useEffect(() => {
    let active = true;
    listAssistantThreads()
      .then((list) => {
        if (!active) return;
        setThreads(list);
        if (!initialContext && list.length > 0) {
          setActiveThread(list[0]);
        }
        setThreadsLoaded(true);
      })
      .catch(() => {
        if (active) setThreadsLoaded(true);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // When launched explicitly with a new poem/couplet context, open a fresh context-aware thread
  useEffect(() => {
    if (contextLaunchKey === handledLaunchKeyRef.current) return;
    handledLaunchKeyRef.current = contextLaunchKey;
    if (initialContext) {
      setActiveThread(buildDraftThread(initialContext));
      setSendError(null);
      setInput('');
      window.setTimeout(() => textareaRef.current?.focus(), 50);
    }
  }, [contextLaunchKey, initialContext]);

  // Close drawer on Escape
  useEffect(() => {
    if (!drawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen]);

  const refreshThreads = useCallback(async () => {
    try {
      const list = await listAssistantThreads();
      setThreads(list);
    } catch {
      // Ignore IDB errors
    }
  }, []);

  const updateProfile = useCallback((patch: Partial<AssistantUserProfile>) => {
    setProfile((prev) => {
      const next = saveAssistantProfile({ ...prev, ...patch });
      return next;
    });
  }, []);

  const handleNewThread = useCallback(() => {
    setActiveThread(buildDraftThread(null));
    setSendError(null);
    setInput('');
    setDrawerOpen(false);
    window.setTimeout(() => textareaRef.current?.focus(), 40);
  }, []);

  const handleSelectThread = useCallback((thread: AssistantThread) => {
    setActiveThread(thread);
    setSendError(null);
    setDrawerOpen(false);
  }, []);

  const handleDeleteThread = useCallback(
    async (id: string) => {
      try {
        await deleteAssistantThread(id);
      } catch {
        // Ignore IDB errors
      }
      const nextList = threads.filter((t) => t.id !== id);
      setThreads(nextList);
      if (activeThread.id === id) {
        setActiveThread(nextList[0] ?? buildDraftThread(null));
        setSendError(null);
      }
    },
    [threads, activeThread.id],
  );

  const handleDismissContext = useCallback(() => {
    setActiveThread((prev) => {
      const updated: AssistantThread = {
        ...prev,
        poemContext: null,
        updatedAt: prev.messages.length > 0 ? Date.now() : prev.updatedAt,
      };
      if (prev.messages.length > 0) {
        saveAssistantThread(updated).then(refreshThreads).catch(() => {});
      }
      return updated;
    });
    onDismissContext?.();
  }, [onDismissContext, refreshThreads]);

  const handleUseStarter = useCallback((starterText: string) => {
    setInput(starterText);
    setProofreadStatus(null);
    window.setTimeout(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(starterText.length, starterText.length);
      }
    }, 10);
  }, []);

  const handleProofreadInput = useCallback(async () => {
    const raw = input;
    if (!raw.trim() || proofreading || sending) return;

    setProofreading(true);
    setProofreadStatus(null);
    const res = await proofreadOrthographyWithAi(raw, gasConfigured);
    setProofreading(false);

    if (res.changed) {
      setInput(res.text);
      const sourceLabel =
        res.source === 'ai'
          ? `ویرایش نگارشی هوشمند (${formatAssistantModelName(res.modelUsed)}) اعمال شد`
          : res.guardRejected
            ? 'اصلاح نگارشی قطعی اعمال شد (نگهبان واژه از تغییر واژگان جلوگیری کرد)'
            : 'اصلاح نگارشی و نیم‌فاصله اعمال شد';
      setProofreadStatus({
        message: sourceLabel,
        undoText: raw,
      });
    } else {
      setProofreadStatus({
        message: 'نگارش و فاصله‌گذاری متن بدون نیاز به تغییر است.',
      });
    }
  }, [input, proofreading, sending, gasConfigured]);

  const handleSend = useCallback(async () => {
    const trimmed = input.trim();
    if (!trimmed || sending) return;

    setSendError(null);
    setProofreadStatus(null);
    const now = Date.now();
    const userMsg: AssistantMessage = {
      id: makeAssistantId('msg'),
      role: 'user',
      text: trimmed,
      createdAt: now,
    };

    const priorMessages = activeThread.messages;
    const isFirstTurn = priorMessages.length === 0;
    const updatedThreadWithUser: AssistantThread = {
      ...activeThread,
      title: isFirstTurn
        ? deriveThreadTitle(trimmed, activeThread.poemContext)
        : activeThread.title,
      updatedAt: now,
      messages: [...priorMessages, userMsg],
    };

    setActiveThread(updatedThreadWithUser);
    setInput('');
    setSending(true);

    try {
      await saveAssistantThread(updatedThreadWithUser);
      await refreshThreads();
    } catch {
      // Keep working in memory even if IndexedDB is restricted
    }

    window.setTimeout(() => {
      streamEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }, 30);

    const response = await sendAssistantMessage({
      message: trimmed,
      history: priorMessages.map((m) => ({ role: m.role, text: m.text })),
      userProfile: profile,
      poemContext: activeThread.poemContext,
      tasteSummary: profile.shareTasteWithAi ? tastePreview : undefined,
      manifest,
    });

    setSending(false);

    if (!response.ok) {
      setSendError({
        text: response.error,
        missingEndpoint: response.missingEndpoint,
      });
      return;
    }

    const assistantMsg: AssistantMessage = {
      id: makeAssistantId('msg'),
      role: 'assistant',
      text: response.reply,
      createdAt: Date.now(),
      modelUsed: response.modelUsed,
    };

    const completedThread: AssistantThread = {
      ...updatedThreadWithUser,
      updatedAt: assistantMsg.createdAt,
      messages: [...updatedThreadWithUser.messages, assistantMsg],
    };

    setActiveThread(completedThread);
    try {
      await saveAssistantThread(completedThread);
      await refreshThreads();
    } catch {
      // Ignore IDB errors
    }

    window.setTimeout(() => {
      streamEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }, 40);
  }, [input, sending, activeThread, profile, tastePreview, manifest, refreshThreads]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const activeModelLabel = useMemo(() => {
    for (let i = activeThread.messages.length - 1; i >= 0; i -= 1) {
      const m = activeThread.messages[i];
      if (m.role === 'assistant' && m.modelUsed) {
        return formatAssistantModelName(m.modelUsed);
      }
    }
    return null;
  }, [activeThread.messages]);

  const starterChips = useMemo(() => {
    const ctx = activeThread.poemContext;
    if (ctx?.selectedCouplet) {
      return [
        'شرح روان، لایه‌های معنایی و پیام اصلی این بیت چیست؟',
        'آرایه‌های ادبی و ایهام‌های این بیت را با شاهد بررسی کن.',
        'وزن عروضی و تقطیع هجایی دقیق این بیت را بنویس.',
        'دو بیت هم‌مضمون (قرابت معنایی) با این بیت از شاعران دیگر معرفی کن.',
      ];
    }
    if (ctx) {
      return [
        'درون‌مایه، حال‌وهوا و جهان‌بینی شاعر در این اثر چیست؟',
        'واژگان دشوار و کنایه‌های کلیدی این شعر را توضیح بده.',
        'تصنیف یا اثر موسیقی شناخته‌شده‌ای بر پایهٔ این شعر می‌شناسی؟',
        'دو پرسش استاندارد آرایه و قرابت معنایی از این شعر برای آزمون طراحی کن.',
      ];
    }
    return [
      'متن زیر را از نظر املا، نیم‌فاصله و روانی نثر یا شعر ویرایش کن:',
      'سه بیت آرام‌بخش و الهام‌بخش متناسب با ذائقهٔ مطالعه‌ام پیشنهاد بده.',
      'تفاوت سبک خراسانی و عراقی را با مثال‌های روشن و کوتاه توضیح بده.',
      'یک پرسش چهارگزینه‌ای علوم و فنون ادبی (همراه با پاسخ تشریحی) طراحی کن.',
    ];
  }, [activeThread.poemContext]);

  const ctx = activeThread.poemContext;

  return (
    <main className="assistant-shell" aria-label="دستیار شخصی ادب پارسی">
      {/* Calm Studio Header Strip */}
      <div className="assistant-top-strip">
        <div className="assistant-top-strip-inner">
          <div className="assistant-title-group">
            <h1 className="assistant-heading">دستیار شخصی ادب پارسی</h1>
            <span className="assistant-role-meta">
              {profile.role} · {profile.depth}
            </span>
            {activeModelLabel && (
              <span
                className="assistant-model-badge"
                title="مدل فعال پاسخ‌گو در این گفت‌وگو"
              >
                {activeModelLabel}
              </span>
            )}
          </div>

          <div className="assistant-strip-actions">
            <button
              type="button"
              className="editorial-btn assistant-btn-compact"
              onClick={handleNewThread}
            >
              <MessageSquarePlus size={14} />
              <span>گفت‌وگوی تازه</span>
            </button>

            <button
              type="button"
              className="editorial-btn assistant-btn-compact"
              data-active={drawerOpen}
              onClick={() => {
                setDrawerTab('history');
                setDrawerOpen(true);
              }}
            >
              <History size={14} />
              <span>
                تاریخچه و نمایه
                {threads.length > 0 ? ` (${toPersianDigits(threads.length)})` : ''}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Conversational Workspace */}
      <div className="assistant-workspace">
        {/* Graceful Setup Notice if GAS URL is Missing */}
        {!gasConfigured && (
          <section className="assistant-setup-notice" role="status">
            <div className="assistant-setup-copy">
              <h2 className="assistant-setup-title">اتصال اختیاری به سرور هوشمند (GAS) هنوز تنظیم نشده است</h2>
              <p className="assistant-setup-desc">
                برای گفت‌وگو با دستیار شخصی ادب پارسی، نشانی وب‌اپ Google Apps Script خود را در
                بخش «تنظیمات قلم، صفحه‌آرایی و سرور GAS» وارد و ذخیره کنید. پیش از تنظیم نیز
                می‌توانید نمایهٔ شخصی و تاریخچهٔ گفت‌وگوهای پیشین خود را مدیریت کنید.
              </p>
            </div>
            <button
              type="button"
              className="editorial-btn editorial-btn-ruby assistant-btn-compact"
              onClick={onOpenSettings}
            >
              <Settings2 size={14} />
              <span>تنظیم سرور GAS</span>
            </button>
          </section>
        )}

        {/* Dismissible Active Poem / Couplet Context Banner */}
        {ctx && (
          <section className="assistant-context-banner" aria-label="زمینهٔ شعر پیوست‌شده">
            <div className="assistant-context-head">
              <span className="assistant-context-label">
                <BookOpen size={14} aria-hidden="true" />
                <span>
                  {ctx.selectedCouplet ? 'زمینهٔ بیت برگزیده پیوست شد' : 'زمینهٔ اثر پیوست شد'}
                </span>
              </span>

              <div className="assistant-context-actions">
                {ctx.poetSlug && ctx.poemId && (
                  <button
                    type="button"
                    className="editorial-btn assistant-btn-compact"
                    onClick={() =>
                      onOpenPoem(ctx.poetSlug!, ctx.bookSlug, ctx.poemId!, ctx.coupletIndex)
                    }
                  >
                    <span>بازگشت به اثر</span>
                    <ArrowLeft size={13} />
                  </button>
                )}
                <button
                  type="button"
                  className="editorial-btn assistant-btn-compact"
                  onClick={handleDismissContext}
                  aria-label="حذف زمینهٔ شعر"
                  title="جدا کردن این شعر از گفت‌وگو"
                >
                  <X size={13} />
                  <span>حذف زمینه</span>
                </button>
              </div>
            </div>

            <div className="assistant-context-work">
              <strong>{ctx.poetName}</strong>
              {ctx.bookTitle ? ` · ${ctx.bookTitle}` : ''}
              {ctx.poemTitle ? ` (${ctx.poemTitle})` : ''}
            </div>

            {ctx.selectedCouplet && (
              <blockquote className="assistant-context-couplet">{ctx.selectedCouplet}</blockquote>
            )}
          </section>
        )}

        {/* Multi-Turn Message Stream */}
        <section className="assistant-stream" aria-label="جریان گفت‌وگو">
          {!threadsLoaded ? (
            <div className="assistant-thinking">
              <Loader2 size={15} className="spin-icon" />
              <span>در حال آماده‌سازی میز کار دستیار...</span>
            </div>
          ) : activeThread.messages.length === 0 ? (
            <div className="assistant-welcome">
              <div className="assistant-welcome-kicker">
                <Sparkles size={14} aria-hidden="true" />
                <span>همراه فرهیختهٔ مطالعه، پژوهش و ویرایش</span>
              </div>
              <h2 className="assistant-welcome-title">
                {ctx
                  ? `آمادهٔ گفت‌وگو دربارهٔ ${ctx.poemTitle || ctx.poetName}`
                  : 'هر پرسشی دربارهٔ شعر، عروض، آرایه یا ویرایش فارسی دارید بنویسید'}
              </h2>
              <p className="assistant-welcome-desc">
                می‌توانید به‌صورت آزاد دربارهٔ معنای ابیات، واژگان کهن، تقطیع عروضی، قرابت معنایی،
                جهان‌بینی شاعر، طراحی پرسش‌های علوم و فنون، یا ویرایش و نیم‌فاصلهٔ متن خود گفت‌وگو
                کنید. پاسخ‌ها متناسب با نقش و عمق دلخواه شما تنظیم می‌شوند.
              </p>

              <div className="assistant-welcome-profile-line">
                <span>
                  لحن فعلی: <strong>{profile.role}</strong> ({profile.depth})
                </span>
                <span>·</span>
                <button
                  type="button"
                  className="assistant-inline-link"
                  onClick={() => {
                    setDrawerTab('profile');
                    setDrawerOpen(true);
                  }}
                >
                  تغییر نقش و تنظیمات نمایهٔ شخصی
                </button>
              </div>
            </div>
          ) : (
            activeThread.messages.map((msg) => (
              <article
                key={msg.id}
                className="assistant-msg"
                data-role={msg.role}
                aria-label={msg.role === 'user' ? 'پیام شما' : 'پاسخ دستیار'}
              >
                <header className="assistant-msg-head">
                  <span className="assistant-msg-sender">
                    {msg.role === 'user' ? 'شما' : 'دستیار ادب پارسی'}
                  </span>
                  <span className="assistant-msg-meta">
                    {msg.role === 'assistant' && msg.modelUsed && (
                      <span className="assistant-msg-model-pill">
                        {formatAssistantModelName(msg.modelUsed)}
                      </span>
                    )}
                    <span>{formatMessageTime(msg.createdAt)}</span>
                  </span>
                </header>

                {msg.role === 'user' ? (
                  <p className="assistant-msg-user-text">{msg.text}</p>
                ) : (
                  <FormattedAssistantText
                    text={msg.text}
                    onOpenPoem={onOpenPoem}
                    poetNameMap={poetNameMap}
                  />
                )}
              </article>
            ))
          )}

          {sending && (
            <div className="assistant-thinking" role="status" aria-live="polite">
              <Loader2 size={15} className="spin-icon" />
              <span>دستیار در حال اندیشیدن و نگارش پاسخ است...</span>
            </div>
          )}

          {sendError && (
            <div className="assistant-error-banner" role="alert">
              <span>{sendError.text}</span>
              {sendError.missingEndpoint && (
                <button
                  type="button"
                  className="editorial-btn editorial-btn-ruby assistant-btn-compact"
                  onClick={onOpenSettings}
                >
                  تنظیم سرور GAS
                </button>
              )}
            </div>
          )}

          <div ref={streamEndRef} />
        </section>

        {/* Bottom Docked Starter Chips + Free-Form Input Composer */}
        <footer className="assistant-composer">
          {activeThread.messages.length === 0 && (
            <div className="assistant-starters" aria-label="پیشنهادهای آغاز گفت‌وگو (قابل ویرایش)">
              {starterChips.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  className="assistant-starter-chip"
                  onClick={() => handleUseStarter(chip)}
                >
                  {chip}
                </button>
              ))}
            </div>
          )}

          <div className="assistant-composer-box">
            <textarea
              ref={textareaRef}
              className="assistant-textarea"
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                if (proofreadStatus) setProofreadStatus(null);
              }}
              onKeyDown={handleKeyDown}
              placeholder="پرسش ادبی، بیت مورد نظر یا متن فارسی خود را برای ویرایش و تحلیل بنویسید..."
              rows={2}
              maxLength={4000}
              disabled={sending}
              aria-label="متن پیام به دستیار شخصی"
            />

            {proofreadStatus && (
              <div className="assistant-proofread-status" role="status">
                <span>{proofreadStatus.message}</span>
                {proofreadStatus.undoText !== undefined && (
                  <button
                    type="button"
                    className="assistant-inline-link"
                    onClick={() => {
                      setInput(proofreadStatus.undoText ?? '');
                      setProofreadStatus(null);
                    }}
                  >
                    <RotateCcw
                      size={12}
                      style={{ marginInlineEnd: '0.25rem', verticalAlign: '-2px' }}
                    />
                    بازگردانی متن پیشین
                  </button>
                )}
              </div>
            )}

            <div className="assistant-composer-foot">
              <span className="assistant-composer-hint">
                ارسال با Enter · سطر تازه با Shift+Enter
              </span>

              <div className="assistant-composer-actions">
                <button
                  type="button"
                  className="editorial-btn assistant-btn-compact"
                  disabled={!input.trim() || proofreading || sending}
                  onClick={handleProofreadInput}
                  title="اصلاح نیم‌فاصله، ی/ک فارسی و فاصلهٔ علائم نگارشی بدون تغییر هیچ واژه‌ای"
                >
                  {proofreading ? (
                    <Loader2 size={13} className="spin-icon" />
                  ) : (
                    <SpellCheck2 size={13} />
                  )}
                  <span>بررسی نگارشی</span>
                </button>

                <button
                  type="button"
                  className="editorial-btn editorial-btn-ruby"
                  disabled={!input.trim() || sending}
                  onClick={handleSend}
                >
                  {sending ? <Loader2 size={14} className="spin-icon" /> : <Send size={14} />}
                  <span>ارسال</span>
                </button>
              </div>
            </div>
          </div>
        </footer>
      </div>

      {/* Collapsible Thread History & Personal Profile Drawer */}
      {drawerOpen && (
        <div
          className="drawer-backdrop"
          data-side="start"
          role="dialog"
          aria-modal="true"
          aria-label="تاریخچهٔ گفت‌وگوها و نمایهٔ شخصی"
          onClick={() => setDrawerOpen(false)}
        >
          <aside
            className="drawer-panel assistant-drawer-panel"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="drawer-header">
              <h2 className="drawer-title">تاریخچه و نمایهٔ شخصی</h2>
              <button
                type="button"
                className="editorial-btn"
                onClick={() => setDrawerOpen(false)}
                aria-label="بستن پنل"
              >
                <X size={15} />
              </button>
            </header>

            <div className="assistant-drawer-tabs" role="tablist" aria-label="بخش‌های پنل دستیار">
              <button
                type="button"
                role="tab"
                aria-selected={drawerTab === 'history'}
                className="assistant-drawer-tab"
                data-active={drawerTab === 'history'}
                onClick={() => setDrawerTab('history')}
              >
                <History size={14} />
                <span>گفت‌وگوها ({toPersianDigits(threads.length)})</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={drawerTab === 'profile'}
                className="assistant-drawer-tab"
                data-active={drawerTab === 'profile'}
                onClick={() => setDrawerTab('profile')}
              >
                <SlidersHorizontal size={14} />
                <span>نمایهٔ شخصی</span>
              </button>
            </div>

            <div className="drawer-body">
              {drawerTab === 'history' ? (
                <>
                  <button
                    type="button"
                    className="editorial-btn editorial-btn-ruby"
                    style={{ width: '100%', justifyContent: 'center' }}
                    onClick={handleNewThread}
                  >
                    <MessageSquarePlus size={14} />
                    <span>آغاز گفت‌وگوی تازه</span>
                  </button>

                  {threads.length === 0 ? (
                    <p className="assistant-field-help">
                      هنوز گفت‌وگویی ذخیره نشده است. با ارسال نخستین پیام، گفت‌وگو به‌صورت محلی در
                      مرورگر شما نگهداری می‌شود.
                    </p>
                  ) : (
                    <div className="assistant-thread-list">
                      {threads.map((thread) => (
                        <div
                          key={thread.id}
                          className="assistant-thread-item"
                          data-active={thread.id === activeThread.id}
                        >
                          <button
                            type="button"
                            className="assistant-thread-select"
                            onClick={() => handleSelectThread(thread)}
                          >
                            <span className="assistant-thread-title">{thread.title}</span>
                            <span className="assistant-thread-meta">
                              {toPersianDigits(thread.messages.length)} پیام ·{' '}
                              {formatThreadDate(thread.updatedAt)}
                            </span>
                          </button>
                          <button
                            type="button"
                            className="assistant-thread-delete"
                            onClick={() => handleDeleteThread(thread.id)}
                            aria-label={`حذف گفت‌وگوی ${thread.title}`}
                            title="حذف گفت‌وگو"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <div className="assistant-profile-form">
                  <div className="assistant-field">
                    <span className="assistant-field-label">
                      <UserCheck
                        size={14}
                        style={{ marginInlineEnd: '0.35rem', verticalAlign: '-2px' }}
                      />
                      نقش و جایگاه شما
                    </span>
                    <div className="assistant-chip-group">
                      {ASSISTANT_ROLES.map((role) => (
                        <button
                          key={role}
                          type="button"
                          className="assistant-choice-btn"
                          data-active={profile.role === role}
                          onClick={() => updateProfile({ role })}
                        >
                          {role}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="assistant-field">
                    <span className="assistant-field-label">عمق و شیوهٔ پاسخ‌گویی</span>
                    <div className="assistant-chip-group">
                      {ASSISTANT_DEPTHS.map((depth) => (
                        <button
                          key={depth}
                          type="button"
                          className="assistant-choice-btn"
                          data-active={profile.depth === depth}
                          onClick={() => updateProfile({ depth })}
                        >
                          {depth}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="assistant-field">
                    <label htmlFor="assistant-custom-note" className="assistant-field-label">
                      یادداشت و ترجیح شخصی برای دستیار
                    </label>
                    <textarea
                      id="assistant-custom-note"
                      className="editorial-textarea"
                      rows={3}
                      maxLength={600}
                      value={profile.customNote}
                      onChange={(e) => updateProfile({ customNote: e.target.value })}
                      placeholder="مثلاً: علاقهٔ ویژه به غزلیات شمس دارم، یا برای پایهٔ دوازدهم علوم و فنون پرسش می‌خواهم..."
                    />
                    <p className="assistant-field-help">
                      این یادداشت در حافظهٔ مرورگر ذخیره می‌شود و در تمام گفت‌وگوها برای شخصی‌سازی
                      لحن دستیار به‌کار می‌رود.
                    </p>
                  </div>

                  <div className="assistant-field">
                    <label className="toggle-row">
                      <span>هم‌رسانی خلاصهٔ ذائقهٔ مطالعه با دستیار</span>
                      <input
                        type="checkbox"
                        checked={profile.shareTasteWithAi}
                        onChange={(e) =>
                          updateProfile({ shareTasteWithAi: e.target.checked })
                        }
                      />
                    </label>
                    <div className="assistant-taste-preview">
                      {profile.shareTasteWithAi
                        ? tastePreview
                        : 'خلاصهٔ ذائقهٔ مطالعه برای دستیار ارسال نمی‌شود.'}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </aside>
        </div>
      )}
    </main>
  );
}
