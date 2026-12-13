import { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';
import type { ShareCardLayout, ShareCardPalette, ShareCardSubject } from '../types/corpus';
import { toPersianDigits } from '../utils/persian';
import {
  renderShareCardDataUrl,
  SHARE_CARD_LAYOUTS,
  SHARE_CARD_PALETTES,
} from '../utils/shareCardCanvas';

interface ShareCardModalProps {
  subject: ShareCardSubject | null;
  fontFamily?: string;
  onClose: () => void;
}

export function ShareCardModal({ subject, fontFamily = 'Vazirmatn', onClose }: ShareCardModalProps) {
  const [layout, setLayout] = useState<ShareCardLayout>('story');
  const [palette, setPalette] = useState<ShareCardPalette>('pomegranate');
  const [scope, setScope] = useState<'full' | 'couplet'>('full');
  const [fontScale, setFontScale] = useState<number>(1);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [rendering, setRendering] = useState(false);

  const hasFullShortPoem = Boolean(subject?.fullPoemCouplets && subject.fullPoemCouplets.length === 2);

  useEffect(() => {
    setScope('full');
  }, [subject]);

  useEffect(() => {
    if (!subject) {
      setPreviewUrl('');
      setRendering(false);
      return;
    }
    let active = true;
    setPreviewUrl('');
    setRendering(true);
    const resolvedSubject: ShareCardSubject =
      hasFullShortPoem && scope === 'full'
        ? { ...subject, couplets: subject.fullPoemCouplets }
        : subject;
    renderShareCardDataUrl(resolvedSubject, layout, palette, fontScale, fontFamily)
      .then((url) => {
        if (active) {
          setPreviewUrl(url);
          setRendering(false);
        }
      })
      .catch(() => {
        if (active) setRendering(false);
      });
    return () => {
      active = false;
    };
  }, [subject, layout, palette, scope, hasFullShortPoem, fontScale, fontFamily]);

  if (!subject) return null;

  const handleDownload = () => {
    if (!previewUrl) return;
    const link = document.createElement('a');
    link.href = previewUrl;
    link.download = `sher-${subject.poetSlug}-${subject.poemId}-${layout}.png`;
    link.click();
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="کارت‌ساز تایپوگرافیک شعر"
      onClick={onClose}
    >
      <div className="share-studio-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="share-preview-pane">
          {previewUrl ? (
            <img
              src={previewUrl}
              alt={`کارت شعر ${subject.poetName}`}
              className="share-preview-img"
              style={{ opacity: rendering ? 0.65 : 1 }}
            />
          ) : (
            <span style={{ color: 'var(--ink-muted)', fontSize: '0.88rem' }}>
              در حال نگارش کارت تایپوگرافیک...
            </span>
          )}
        </div>

        <div className="share-controls-pane">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border-hairline)', paddingBottom: '0.85rem' }}>
            <h2 className="drawer-title">کارت‌ساز تایپوگرافیک شعر</h2>
            <button type="button" className="editorial-btn" onClick={onClose} aria-label="بستن">
              <X size={15} />
            </button>
          </div>

          <div className="control-group">
            <div className="control-label-row">
              <span>ابعاد و قاب‌بندی</span>
            </div>
            <div className="segmented-grid segmented-grid-3">
              {SHARE_CARD_LAYOUTS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="segment-btn"
                  data-active={layout === item.id}
                  onClick={() => setLayout(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="control-group">
            <div className="control-label-row">
              <span>پالت رنگی نسخه</span>
            </div>
            <div className="segmented-grid segmented-grid-3">
              {SHARE_CARD_PALETTES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="segment-btn"
                  data-active={palette === item.id}
                  onClick={() => setPalette(item.id)}
                >
                  <span
                    style={{
                      display: 'inline-block',
                      width: '0.7rem',
                      height: '0.7rem',
                      backgroundColor: item.swatch,
                      border: '1px solid var(--border-strong)',
                      marginInlineEnd: '0.35rem',
                      verticalAlign: '-1px',
                    }}
                  />
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {hasFullShortPoem && (
            <div className="control-group">
              <div className="control-label-row">
                <span>متن روی کارت</span>
              </div>
              <div className="segmented-grid">
                <button
                  type="button"
                  className="segment-btn"
                  data-active={scope === 'full'}
                  onClick={() => setScope('full')}
                >
                  کل شعر (۴ مصراع)
                </button>
                <button
                  type="button"
                  className="segment-btn"
                  data-active={scope === 'couplet'}
                  onClick={() => setScope('couplet')}
                >
                  همین بیت (۲ مصراع)
                </button>
              </div>
            </div>
          )}

          <div className="control-group">
            <div className="control-label-row">
              <label htmlFor="share-font-scale">اندازهٔ قلم بیت</label>
              <span className="control-value">{toPersianDigits(Math.round(fontScale * 100))}٪</span>
            </div>
            <input
              id="share-font-scale"
              type="range"
              className="editorial-range"
              min={0.75}
              max={1.3}
              step={0.05}
              value={fontScale}
              onChange={(e) => setFontScale(Number(e.target.value))}
            />
          </div>

          <button
            type="button"
            className="editorial-btn editorial-btn-ruby"
            style={{ justifyContent: 'center', height: '2.6rem', fontWeight: 700 }}
            disabled={!previewUrl || rendering}
            onClick={handleDownload}
          >
            <Download size={16} />
            <span>دریافت تصویر باکیفیت (PNG)</span>
          </button>
        </div>
      </div>
    </div>
  );
}
