import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import type { CorpusManifest, SearchResultItem } from '../types/corpus';
import { resolveAppBaseUrl } from '../utils/baseUrl';
import { includesPersianLoose, normalizePersian, toPersianDigits } from '../utils/persian';

interface CommandPaletteProps {
  open: boolean;
  prewarm?: boolean;
  manifest: CorpusManifest;
  onClose: () => void;
  onSelect: (item: SearchResultItem) => void;
}

export function CommandPalette({ open, prewarm = false, manifest, onClose, onSelect }: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [poemResults, setPoemResults] = useState<SearchResultItem[]>([]);
  const [poemTotalMatches, setPoemTotalMatches] = useState(0);
  const [poemPoetCount, setPoemPoetCount] = useState(0);
  const [poemHasMore, setPoemHasMore] = useState(false);
  const [poemLimit, setPoemLimit] = useState(20);
  const [isSearchingPoems, setIsSearchingPoems] = useState(false);
  const [selectedIdx, setSelectedIdx] = useState(0);

  const inputRef = useRef<HTMLInputElement>(null);
  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef(0);

  // Initialize search Web Worker once when Command Palette is opened or prewarmed
  useEffect(() => {
    if ((!open && !prewarm) || workerRef.current) return;

    try {
      const worker = new Worker(new URL('../workers/searchWorker.ts', import.meta.url), {
        type: 'module',
      });
      const poetNames: Record<string, string> = {};
      for (const p of manifest.poets) {
        poetNames[p.slug] = p.name;
      }
      const poetShards = manifest.poets.map((p) => ({
        poetSlug: p.slug,
        poetName: p.name,
        shards: p.search_shards ?? [],
      }));
      worker.postMessage({
        type: 'init',
        baseUrl: resolveAppBaseUrl(),
        shards: manifest.global_search_shards,
        poetNames,
        poetShards,
      });
      worker.onmessage = (
        event: MessageEvent<{
          type: string;
          requestId: number;
          items: SearchResultItem[];
          done?: boolean;
          totalMatches?: number;
          matchedPoetCount?: number;
          hasMore?: boolean;
        }>,
      ) => {
        if (event.data.type === 'results' && event.data.requestId === reqIdRef.current) {
          setPoemResults(event.data.items);
          setPoemTotalMatches(event.data.totalMatches ?? event.data.items.length);
          setPoemPoetCount(event.data.matchedPoetCount ?? 0);
          setPoemHasMore(Boolean(event.data.hasMore));
          if (event.data.done !== false) {
            setIsSearchingPoems(false);
          }
        }
      };
      workerRef.current = worker;
    } catch {
      workerRef.current = null;
    }
  }, [open, prewarm, manifest]);

  // Terminate worker cleanly on unmount
  useEffect(() => {
    return () => {
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, []);

  // Focus input on open
  useEffect(() => {
    if (open) {
      setSelectedIdx(0);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    } else {
      const nextId = ++reqIdRef.current;
      workerRef.current?.postMessage({ type: 'cancel', requestId: nextId });
      setQuery('');
      setPoemResults([]);
      setPoemTotalMatches(0);
      setPoemPoetCount(0);
      setPoemHasMore(false);
      setPoemLimit(20);
      setIsSearchingPoems(false);
    }
  }, [open]);

  // Instant synchronous poet matching
  const poetResults = useMemo<SearchResultItem[]>(() => {
    const trimmed = query.trim();
    const norm = normalizePersian(trimmed);
    const list = norm
      ? manifest.poets.filter(
          (p) =>
            includesPersianLoose(p.name, trimmed) ||
            includesPersianLoose(p.era, trimmed) ||
            p.slug.includes(norm.toLowerCase()),
        )
      : manifest.poets.slice(0, 8);

    return list.slice(0, 8).map((p) => ({
      kind: 'poet',
      poetSlug: p.slug,
      poetName: p.name,
      title: p.name,
      subtitle: `${p.era} · ${toPersianDigits(p.poem_count)} اثر`,
    }));
  }, [manifest.poets, query]);

  // Trigger Web Worker poem search when query >= 2 chars
  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (trimmed.length < 2 || !workerRef.current) {
      const cancelId = ++reqIdRef.current;
      workerRef.current?.postMessage({ type: 'cancel', requestId: cancelId });
      setPoemResults([]);
      setPoemTotalMatches(0);
      setPoemPoetCount(0);
      setPoemHasMore(false);
      setPoemLimit(20);
      setIsSearchingPoems(false);
      return;
    }

    const nextReqId = ++reqIdRef.current;
    setPoemLimit(20);
    setIsSearchingPoems(true);
    const timer = window.setTimeout(() => {
      workerRef.current?.postMessage({
        type: 'query',
        requestId: nextReqId,
        query: trimmed,
        limit: 20,
        phase2DelayMs: 160,
      });
    }, 50);

    return () => window.clearTimeout(timer);
  }, [open, query]);

  const handleLoadMorePoems = () => {
    if (!workerRef.current) return;
    const nextLimit = poemLimit + 20;
    setPoemLimit(nextLimit);
    workerRef.current.postMessage({
      type: 'paginate',
      requestId: reqIdRef.current,
      limit: nextLimit,
    });
  };

  const combined = useMemo(
    () => [...poetResults, ...poemResults],
    [poetResults, poemResults],
  );

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  useEffect(() => {
    setSelectedIdx((prev) => (combined.length === 0 ? 0 : Math.min(prev, combined.length - 1)));
  }, [combined.length]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIdx((prev) => (combined.length ? (prev + 1) % combined.length : 0));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIdx((prev) =>
        combined.length ? (prev - 1 + combined.length) % combined.length : 0,
      );
      return;
    }
    if (e.key === 'Enter' && combined[selectedIdx]) {
      e.preventDefault();
      onSelect(combined[selectedIdx]);
      onClose();
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="جستجوی سریع در ایوان"
      onClick={onClose}
    >
      <div className="command-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="command-input-row">
          <Search size={18} aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            className="command-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="جستجوی سخنور، عنوان اثر یا مطلع بیت (مثلاً: حافظ، بشنو از نی، الا یا ایها الساقی)..."
            aria-label="عبارت جستجو"
          />
          <button
            type="button"
            className="editorial-btn"
            onClick={onClose}
            aria-label="بستن جستجو"
          >
            <X size={15} />
          </button>
        </div>

        <div className="command-results" role="listbox">
          {combined.length === 0 && !isSearchingPoems ? (
            <div style={{ padding: '2rem 1rem', textAlign: 'center', color: 'var(--ink-muted)' }}>
              نتیجه‌ای برای «{query}» یافت نشد.
            </div>
          ) : (
            combined.map((item, idx) => (
              <button
                key={`${item.kind}-${item.poetSlug}-${item.poemId ?? idx}`}
                type="button"
                role="option"
                aria-selected={idx === selectedIdx}
                className="command-item"
                data-selected={idx === selectedIdx}
                onMouseEnter={() => setSelectedIdx(idx)}
                onClick={() => {
                  onSelect(item);
                  onClose();
                }}
              >
                <span className="command-item-main">
                  <span className="command-item-title">{item.title}</span>
                  <span className="command-item-sub">{item.subtitle}</span>
                </span>
                <span className="command-tag">
                  {item.kind === 'poet' ? 'سخنور' : item.poetName}
                </span>
              </button>
            ))
          )}
          {poemHasMore && (
            <div style={{ padding: '0.75rem 1rem', display: 'flex', justifyContent: 'center' }}>
              <button
                type="button"
                className="editorial-btn"
                onClick={handleLoadMorePoems}
              >
                نمایش نتایج بیشتر ({toPersianDigits(poemResults.length)} از {toPersianDigits(poemTotalMatches)})
              </button>
            </div>
          )}
          {isSearchingPoems && (
            <div style={{ padding: '0.85rem 1rem', fontSize: '0.82rem', color: 'var(--accent-jade)' }}>
              در حال جستجو در میان {toPersianDigits(manifest.stats.poem_count)} اثر از {toPersianDigits(manifest.poets.length)} سخنور...
            </div>
          )}
        </div>

        <div className="command-footer">
          <span>حرکت با ↑ ↓ · گشودن با Enter · بستن با Esc</span>
          <span>
            {poemTotalMatches > 0
              ? `${toPersianDigits(combined.length)} نمایش · ${toPersianDigits(poemTotalMatches)} اثر در ${toPersianDigits(poemPoetCount)} سخنور`
              : `${toPersianDigits(combined.length)} نتیجه`}
          </span>
        </div>
      </div>
    </div>
  );
}
