import { useEffect, useState } from 'react';
import { Moon, RotateCcw, Sun, X } from 'lucide-react';
import {
  getGasEndpoint,
  setGasEndpoint,
  testGasHealth,
} from '../services/linguisticService';
import type { FontPreset, ReaderSettings } from '../types/corpus';
import { toPersianDigits } from '../utils/persian';

interface TypographyDrawerProps {
  open: boolean;
  settings: ReaderSettings;
  onUpdate: (patch: Partial<ReaderSettings>) => void;
  onReset: () => void;
  onClose: () => void;
}

const FONT_PRESETS: Array<{ id: FontPreset; label: string }> = [
  { id: 'modern', label: 'مدرن' },
  { id: 'classical', label: 'کتابی کلاسیک' },
  { id: 'calligraphic', label: 'نستعلیقِ خوانا' },
];

export function TypographyDrawer({
  open,
  settings,
  onUpdate,
  onReset,
  onClose,
}: TypographyDrawerProps) {
  const [gasUrl, setGasUrl] = useState<string>(() => getGasEndpoint());
  const [gasStatus, setGasStatus] = useState<string>('');
  const [testingGas, setTestingGas] = useState(false);

  useEffect(() => {
    if (open) {
      setGasUrl(getGasEndpoint());
      setGasStatus('');
    }
  }, [open]);

  if (!open) return null;

  const handleSaveGas = () => {
    setGasEndpoint(gasUrl);
    const activeAfter = getGasEndpoint();
    setGasStatus(
      gasUrl.trim()
        ? 'نشانی سرور ذخیره شد. برای اطمینان «بررسی اتصال» را بزنید.'
        : activeAfter
          ? 'نشانی سفارشی حذف شد؛ نشانی پیش‌فرض بیلد فعال است.'
          : 'حالت کاملاً آفلاین فعال است (بدون وابستگی به سرور خارجی).',
    );
  };

  const handleTestGas = async () => {
    setGasEndpoint(gasUrl);
    if (!gasUrl.trim()) {
      setGasStatus('نشانی وارد نشده است؛ برنامه در حالت آفلاین کار می‌کند.');
      return;
    }
    setTestingGas(true);
    setGasStatus('در حال بررسی اتصال...');
    const res = await testGasHealth();
    setTestingGas(false);
    if (res.ok) {
      setGasStatus(
        res.geminiConfigured
          ? `اتصال برقرار شد (${res.model ?? 'Gemini'}).`
          : 'اتصال برقرار شد، اما کلید GEMINI_API_KEY در Script Properties تنظیم نشده است.',
      );
    } else {
      setGasStatus('اتصال برقرار نشد. نشانی Web App یا دسترسی Anyone را بررسی کنید.');
    }
  };

  return (
    <div
      className="drawer-backdrop"
      data-side="end"
      role="dialog"
      aria-modal="true"
      aria-label="تنظیمات صفحه‌آرایی و تایپوگرافی"
      onClick={onClose}
    >
      <aside className="drawer-panel" onClick={(e) => e.stopPropagation()}>
        <header className="drawer-header">
          <h2 className="drawer-title">صفحه‌آرایی و تنظیمات</h2>
          <button
            type="button"
            className="editorial-btn"
            onClick={onClose}
            aria-label="بستن تنظیمات"
          >
            <X size={15} />
          </button>
        </header>

        <div className="drawer-body">
          {/* Paper / Night Mode */}
          <div className="control-group">
            <div className="control-label-row">
              <span>حالت مطالعه</span>
              <span className="control-value">
                {settings.theme === 'paper' ? 'کاغذ آهارمهره' : 'شب‌خوانی'}
              </span>
            </div>
            <div className="segmented-grid">
              <button
                type="button"
                className="segment-btn"
                data-active={settings.theme === 'paper'}
                onClick={() => onUpdate({ theme: 'paper' })}
              >
                <Sun size={14} style={{ marginInlineEnd: '0.35rem', verticalAlign: '-2px' }} />
                کاغذی
              </button>
              <button
                type="button"
                className="segment-btn"
                data-active={settings.theme === 'night'}
                onClick={() => onUpdate({ theme: 'night' })}
              >
                <Moon size={14} style={{ marginInlineEnd: '0.35rem', verticalAlign: '-2px' }} />
                شب‌خوانی
              </button>
            </div>
          </div>

          {/* Font Family Preset */}
          <div className="control-group">
            <div className="control-label-row">
              <span>سبک قلم</span>
              <span className="control-value">فونت محلی آفلاین</span>
            </div>
            <div className="segmented-grid segmented-grid-3">
              {FONT_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className="segment-btn"
                  data-active={settings.fontPreset === preset.id}
                  onClick={() => onUpdate({ fontPreset: preset.id })}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* Font Size */}
          <div className="control-group">
            <div className="control-label-row">
              <label htmlFor="reader-font-size">اندازهٔ قلم ابیات</label>
              <span className="control-value">
                {toPersianDigits(Math.round(settings.fontSize * 16))} پیکسل
              </span>
            </div>
            <input
              id="reader-font-size"
              type="range"
              className="editorial-range"
              min={0.85}
              max={1.65}
              step={0.05}
              value={settings.fontSize}
              onChange={(e) => onUpdate({ fontSize: Number(e.target.value) })}
            />
          </div>

          {/* Line Height */}
          <div className="control-group">
            <div className="control-label-row">
              <label htmlFor="reader-line-height">فاصلهٔ سطرها</label>
              <span className="control-value">
                {toPersianDigits(settings.lineHeight.toFixed(2))}
              </span>
            </div>
            <input
              id="reader-line-height"
              type="range"
              className="editorial-range"
              min={1.7}
              max={2.6}
              step={0.05}
              value={settings.lineHeight}
              onChange={(e) => onUpdate({ lineHeight: Number(e.target.value) })}
            />
          </div>

          {/* Marginal Numbers & Center Ornament */}
          <div className="control-group">
            <div className="control-label-row">
              <span>نشانه‌های تصحیح انتقادی</span>
            </div>
            <label className="toggle-row">
              <span>شماره‌گذاری حاشیه‌ای ابیات (۱، ۲، ۳...)</span>
              <input
                type="checkbox"
                checked={settings.showCoupletNumbers}
                onChange={(e) => onUpdate({ showCoupletNumbers: e.target.checked })}
              />
            </label>
            <label className="toggle-row">
              <span>نشانهٔ میانی مصرع‌ها</span>
              <input
                type="checkbox"
                checked={settings.showCenterOrnament}
                onChange={(e) => onUpdate({ showCenterOrnament: e.target.checked })}
              />
            </label>
          </div>

          {/* Optional GAS Serverless Backend Configuration */}
          <div className="control-group">
            <div className="control-label-row">
              <label htmlFor="gas-endpoint-input">سرور هوشمند اختیاری (GAS)</label>
              <span className="control-value">{gasUrl.trim() ? 'تنظیم‌شده' : 'آفلاین'}</span>
            </div>
            <input
              id="gas-endpoint-input"
              type="url"
              dir="ltr"
              className="editorial-input"
              value={gasUrl}
              onChange={(e) => setGasUrl(e.target.value)}
              placeholder="https://script.google.com/macros/s/.../exec"
            />
            <div style={{ display: 'flex', gap: '0.45rem' }}>
              <button
                type="button"
                className="editorial-btn"
                style={{ flex: 1, justifyContent: 'center' }}
                onClick={handleSaveGas}
              >
                ذخیره
              </button>
              <button
                type="button"
                className="editorial-btn"
                style={{ flex: 1, justifyContent: 'center' }}
                disabled={testingGas}
                onClick={handleTestGas}
              >
                بررسی اتصال
              </button>
            </div>
            {gasStatus && (
              <p style={{ margin: 0, fontSize: '0.76rem', color: 'var(--accent-jade)', lineHeight: 1.7 }}>
                {gasStatus}
              </p>
            )}
          </div>

          <button
            type="button"
            className="editorial-btn"
            style={{ justifyContent: 'center', width: '100%' }}
            onClick={onReset}
          >
            <RotateCcw size={14} />
            بازگردانی به تنظیمات پیش‌فرض
          </button>
        </div>
      </aside>
    </div>
  );
}
