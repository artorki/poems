import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Download, Image as ImageIcon, Trash2, Upload } from 'lucide-react';
import { useSingleLineSheetFit } from '../hooks/useSingleLineSheetFit';
import {
  deleteKashkoolEntry,
  exportKashkoolJson,
  importKashkoolJson,
  listKashkool,
  saveKashkoolEntry,
} from '../services/kashkoolDb';
import type { KashkoolEntry, ShareCardSubject } from '../types/corpus';
import { isProseLikeHemistich, normalizePersian, toPersianDigits } from '../utils/persian';

interface KashkoolViewProps {
  onOpenPoem: (poetSlug: string, bookSlug: string | undefined, poemId: string, coupletIndex?: number) => void;
  onOpenShareCard: (subject: ShareCardSubject) => void;
}

export function KashkoolView({ onOpenPoem, onOpenShareCard }: KashkoolViewProps) {
  const [entries, setEntries] = useState<KashkoolEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterText, setFilterText] = useState('');
  const [activeTag, setActiveTag] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftNote, setDraftNote] = useState('');
  const [draftTags, setDraftTags] = useState('');
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string>('');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setErrorMessage('');
    try {
      const list = await listKashkool();
      setEntries(list);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'خطا در گشودن کشکول محلی مرورگر');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const e of entries) {
      for (const t of e.tags) set.add(t);
    }
    return Array.from(set).sort();
  }, [entries]);

  const filtered = useMemo(() => {
    const norm = normalizePersian(filterText);
    return entries.filter((e) => {
      if (activeTag && !e.tags.includes(activeTag)) return false;
      if (!norm) return true;
      return (
        normalizePersian(`${e.m1} ${e.m2} ${e.poetName} ${e.note} ${e.tags.join(' ')}`).includes(
          norm,
        )
      );
    });
  }, [entries, filterText, activeTag]);

  useSingleLineSheetFit(
    listRef,
    {
      selector: '.hit-hemistich:not(.hemistich-prose)',
      mode: 'per-row',
      safetyPx: 10,
    },
    [filtered, loading, editingId],
  );

  const startEdit = (entry: KashkoolEntry) => {
    setEditingId(entry.id);
    setDraftNote(entry.note);
    setDraftTags(entry.tags.join('، '));
  };

  const commitEdit = async (entry: KashkoolEntry) => {
    const parsedTags = draftTags
      .split(/[،,]/)
      .map((t) => t.trim())
      .filter(Boolean);
    const updated: KashkoolEntry = {
      ...entry,
      note: draftNote.trim(),
      tags: parsedTags,
    };
    try {
      await saveKashkoolEntry(updated);
      setEditingId(null);
      await refresh();
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'خطا در ذخیرهٔ یادداشت');
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteKashkoolEntry(id);
      await refresh();
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'خطا در حذف بیت از کشکول');
    }
  };

  const handleExport = async () => {
    try {
      const json = await exportKashkoolJson();
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `kashkool-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatusMessage('نسخهٔ پشتیبان کشکول با موفقیت ذخیره شد.');
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'خطا در تهیهٔ خروجی JSON');
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const count = await importKashkoolJson(text);
      setStatusMessage(`${toPersianDigits(count)} بیت از پروندهٔ پشتیبان بازیابی شد.`);
      await refresh();
    } catch (err: unknown) {
      setStatusMessage(err instanceof Error ? err.message : 'خطا در خواندن پروندهٔ پشتیبان');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <main className="studio-page">
      <header className="studio-header">
        <div>
          <div className="masthead-kicker">ذخیره‌سازی محلی در مرورگر (IndexedDB) · آفلاین</div>
          <h1 className="studio-title">کشکول شخصی ({toPersianDigits(entries.length)})</h1>
          <p className="studio-desc">
            مجموعهٔ ابیات برگزیده، یادداشت‌های حاشیه و برچسب‌های شخصی شما؛ با قابلیت تهیهٔ
            پشتیبان JSON و ساخت کارت تایپوگرافیک.
          </p>
        </div>

        <div className="topbar-actions">
          <button type="button" className="editorial-btn" onClick={handleExport} disabled={!entries.length}>
            <Download size={14} />
            <span>خروجی JSON</span>
          </button>
          <button
            type="button"
            className="editorial-btn"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={14} />
            <span>بازیابی پشتیبان</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json"
            style={{ display: 'none' }}
            onChange={handleImportFile}
          />
        </div>
      </header>

      {errorMessage && (
        <div
          style={{
            padding: '0.75rem 1rem',
            marginBottom: '1.25rem',
            border: '1px solid var(--accent-ruby-border)',
            backgroundColor: 'var(--accent-ruby-soft)',
            color: 'var(--accent-ruby)',
            fontSize: '0.84rem',
          }}
        >
          {errorMessage}
        </div>
      )}

      {statusMessage && (
        <div
          style={{
            padding: '0.75rem 1rem',
            marginBottom: '1.25rem',
            border: '1px solid var(--accent-jade-border)',
            backgroundColor: 'var(--accent-jade-soft)',
            color: 'var(--accent-jade)',
            fontSize: '0.84rem',
          }}
        >
          {statusMessage}
        </div>
      )}

      {/* Search & Tag Filter */}
      {entries.length > 0 && (
        <div style={{ marginBottom: '1.5rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          <input
            type="search"
            className="editorial-input"
            style={{ maxWidth: '24rem' }}
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="جستجو در ابیات، یادداشت‌ها یا برچسب‌ها..."
          />
          {allTags.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
              <button
                type="button"
                className="era-pill"
                data-active={activeTag === ''}
                onClick={() => setActiveTag('')}
              >
                همهٔ برچسب‌ها
              </button>
              {allTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className="era-pill"
                  data-active={activeTag === tag}
                  onClick={() => setActiveTag((prev) => (prev === tag ? '' : tag))}
                >
                  #{tag}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {loading ? (
        <div className="editorial-state">
          <h2>در حال گشودن کشکول شخصی...</h2>
        </div>
      ) : entries.length === 0 ? (
        <div className="editorial-state">
          <h2>کشکول شما هنوز خالی است</h2>
          <p>
            هنگام مطالعهٔ هر شعر، روی هر بیت کلیک کنید و گزینهٔ «افزودن به کشکول» را بزنید تا
            بیت همراه با یادداشت در دفتر شخصی شما ثبت شود.
          </p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="editorial-state">
          <h2>بیتی با این فیلتر در کشکول یافت نشد</h2>
        </div>
      ) : (
        <div ref={listRef}>
          {filtered.map((entry) => (
            <article key={entry.id} className="kashkool-entry">
              <div className="search-hit-meta">
                <span>
                  <strong style={{ color: 'var(--ink-primary)' }}>{entry.poetName}</strong> ·{' '}
                  {entry.poemTitle} (بیت {toPersianDigits(entry.coupletIndex + 1)})
                </span>
                <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="editorial-btn"
                    onClick={() =>
                      onOpenShareCard({
                        poetSlug: entry.poetSlug,
                        poetName: entry.poetName,
                        bookSlug: entry.bookSlug,
                        poemId: entry.poemId,
                        poemTitle: entry.poemTitle,
                        coupletIndex: entry.coupletIndex,
                        m1: entry.m1,
                        m2: entry.m2,
                      })
                    }
                  >
                    <ImageIcon size={13} />
                    <span>کارت شعر</span>
                  </button>
                  <button
                    type="button"
                    className="editorial-btn"
                    onClick={() => startEdit(entry)}
                  >
                    یادداشت و برچسب
                  </button>
                  <button
                    type="button"
                    className="editorial-btn"
                    onClick={() =>
                      onOpenPoem(entry.poetSlug, entry.bookSlug || undefined, entry.poemId, entry.coupletIndex)
                    }
                  >
                    <span>شعر کامل</span>
                    <ArrowLeft size={13} />
                  </button>
                  <button
                    type="button"
                    className="editorial-btn editorial-btn-ruby"
                    onClick={() => handleDelete(entry.id)}
                    aria-label="حذف از کشکول"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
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

              {editingId === entry.id ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', maxWidth: '38rem' }}>
                  <input
                    type="text"
                    className="editorial-input"
                    value={draftTags}
                    onChange={(e) => setDraftTags(e.target.value)}
                    placeholder="برچسب‌ها (جداشده با ویرگول، مثلاً: عشق، برگزیده)"
                  />
                  <textarea
                    className="editorial-textarea"
                    value={draftNote}
                    onChange={(e) => setDraftNote(e.target.value)}
                    placeholder="یادداشت شخصی در حاشیهٔ این بیت..."
                  />
                  <div style={{ display: 'flex', gap: '0.5rem' }}>
                    <button
                      type="button"
                      className="editorial-btn editorial-btn-ruby"
                      onClick={() => commitEdit(entry)}
                    >
                      ثبت تغییرات
                    </button>
                    <button
                      type="button"
                      className="editorial-btn"
                      onClick={() => setEditingId(null)}
                    >
                      انصراف
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {entry.note && (
                    <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--ink-secondary)', lineHeight: 1.8 }}>
                      {entry.note}
                    </p>
                  )}
                  {entry.tags.length > 0 && (
                    <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                      {entry.tags.map((tag) => (
                        <span key={tag} className="tag-chip">#{tag}</span>
                      ))}
                    </div>
                  )}
                </>
              )}
            </article>
          ))}
        </div>
      )}
    </main>
  );
}
