import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  BookOpen,
  Compass,
  Feather,
  HelpCircle,
  MessageCircle,
  MessageSquare,
  Search,
  Sparkles,
} from 'lucide-react';
import type { AppSection } from '../hooks/useHashRouter';
import { useSingleLineSheetFit } from '../hooks/useSingleLineSheetFit';
import { loadDailyFeaturedCouplet } from '../services/corpusService';
import type { BookMeta, CorpusManifest, PoemRecord, PoetMeta } from '../types/corpus';
import { getDailySeed, isProseLikeHemistich, toPersianDigits } from '../utils/persian';

interface EditorialHomeProps {
  manifest: CorpusManifest;
  onNavigateSection: (section: AppSection) => void;
  onOpenPoem: (poetSlug: string, bookSlug: string, poemId: string) => void;
  onOpenCommandPalette: () => void;
}

interface DailyFeature {
  poet: PoetMeta;
  book: BookMeta;
  poem: PoemRecord;
  couplet: [string, string];
  coupletIndex: number;
}

export function EditorialHome({
  manifest,
  onNavigateSection,
  onOpenPoem,
  onOpenCommandPalette,
}: EditorialHomeProps) {
  const [daily, setDaily] = useState<DailyFeature | null>(null);
  const dailyBlockRef = useRef<HTMLDivElement | null>(null);

  useSingleLineSheetFit(
    dailyBlockRef,
    {
      selector: '.daily-hemistich:not(.hemistich-prose)',
      mode: 'sheet',
      safetyPx: 8,
    },
    [Boolean(daily), daily?.poem.id, daily?.coupletIndex],
  );

  useEffect(() => {
    let active = true;
    const seed = getDailySeed();
    loadDailyFeaturedCouplet(manifest, seed)
      .then((res) => {
        if (active && res) setDaily(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [manifest]);

  const sections: Array<{
    id: AppSection;
    title: string;
    desc: string;
    meta?: string;
    accent?: 'ruby' | 'jade';
    span?: 'full';
    icon: React.ReactNode;
  }> = [
    {
      id: 'poets',
      title: 'دفتر سخنوران',
      desc: 'مرور کارنامهٔ سخنوران کهن و معاصر، فهرست کتاب‌ها و آثار هر یک',
      meta: `${toPersianDigits(manifest.stats.poet_count)} سخنور`,
      accent: 'jade',
      span: 'full',
      icon: <BookOpen size={17} />,
    },
    {
      id: 'discover',
      title: 'بیت اتفاقی و اطلس موضوعی',
      desc: 'کشف تصادفی آثار و گشت‌وگذار در هشت قلمرو موضوعی ادب فارسی',
      icon: <Compass size={17} />,
    },
    {
      id: 'fal',
      title: 'تفأل به دیوان حافظ',
      desc: 'لحظهٔ نیت، مهر تفأل، نمایش شاهد غزل و شرح و تعبیر فال',
      accent: 'ruby',
      icon: <Sparkles size={17} />,
    },
    {
      id: 'moshaereh',
      title: 'تالار مشاعره',
      desc: 'جدول ۳۲ حرفی آغازین و پایانی ابیات به همراه تمرین زندهٔ مشاعره',
      icon: <MessageSquare size={17} />,
    },
    {
      id: 'for-you',
      title: 'برای شما',
      desc: 'چینش پیوسته و آفلاین ابیات برگزیده، هم‌راستا با ذائقهٔ مطالعهٔ شما همراه با کشف سخنوران تازه',
      meta: 'شخصی‌سازی محلی',
      accent: 'jade',
      icon: <Feather size={17} />,
    },
    {
      id: 'assistant',
      title: 'دستیار شخصی',
      desc: 'گفت‌وگوی چندنوبتی دربارهٔ شرح ابیات، آرایه‌ها، عروض، ویراستاری فارسی و طراحی پرسش متناسب با نقش شما',
      meta: 'همراه ادبی',
      accent: 'ruby',
      icon: <MessageCircle size={17} />,
    },
    {
      id: 'kashkool',
      title: 'کشکول شخصی',
      desc: 'ابیات برگزیده، یادداشت‌ها، برچسب‌ها و پشتیبان‌گیری آفلاین',
      icon: <Bookmark size={17} />,
    },
    {
      id: 'search',
      title: 'جستجوی پیشرفته',
      desc: 'جستجوی چندوجهی در متون و ابیات، وزن عروضی، قافیه و ردیف و موضوع',
      meta: `${toPersianDigits(manifest.stats.poem_count)} اثر`,
      icon: <Search size={17} />,
    },
    {
      id: 'guide',
      title: 'معرفی امکانات سایت',
      desc: 'راهنمای مطالعه برای علاقه‌مندان و ابزارهای تخصصی پژوهشگران ادب',
      icon: <HelpCircle size={17} />,
    },
  ];

  return (
    <main className="editorial-home home-clean">
      {/* 1. Calm Site Title & Concise One-Line Description */}
      <header className="home-hero">
        <h1 className="home-hero-title">گنجینهٔ ادب پارسی</h1>
        <p className="home-hero-subtitle">
          تالار مطالعهٔ آفلاین و ابزار پژوهش در میراث {toPersianDigits(manifest.stats.poet_count)} سخنور،{' '}
          شامل {toPersianDigits(manifest.stats.poem_count)} اثر و{' '}
          {toPersianDigits(manifest.stats.couplet_count)} بیت از ادب فارسی.
        </p>
      </header>

      {/* 2. Featured Daily Couplet */}
      <section className="home-daily-card" aria-label="بیت برگزیدهٔ روز">
        <div className="daily-header">
          <span className="ruby-seal-badge">
            <Sparkles size={13} aria-hidden="true" />
            بیت برگزیدهٔ روز
          </span>
          <button
            type="button"
            className="editorial-btn"
            onClick={onOpenCommandPalette}
          >
            <Search size={14} />
            <span>جستجوی سریع</span>
            <span className="kbd-chip hide-mobile">/</span>
          </button>
        </div>

        {daily ? (
          <>
            <div ref={dailyBlockRef} className="daily-verse-block">
              <p className={`daily-hemistich${isProseLikeHemistich(daily.couplet[0]) ? ' hemistich-prose' : ''}`}>
                {daily.couplet[0]}
              </p>
              {daily.couplet[1] && (
                <p className={`daily-hemistich${isProseLikeHemistich(daily.couplet[1]) ? ' hemistich-prose' : ''}`}>
                  {daily.couplet[1]}
                </p>
              )}
            </div>
            <div className="daily-footer">
              <div className="daily-attribution">
                <strong>{daily.poet.name}</strong> · {daily.book.title} ({daily.poem.title})
              </div>
              <button
                type="button"
                className="editorial-btn editorial-btn-ruby"
                onClick={() => onOpenPoem(daily.poet.slug, daily.book.slug, daily.poem.id)}
              >
                <span>مطالعهٔ کامل شعر</span>
                <ArrowLeft size={14} />
              </button>
            </div>
          </>
        ) : (
          <div className="daily-verse-block">
            <p className="daily-hemistich" style={{ color: 'var(--ink-muted)' }}>
              در حال گشودن بیت برگزیدهٔ روز...
            </p>
          </div>
        )}
      </section>

      {/* 3. Cohesive Directory of All Site Sections */}
      <section aria-label="بخش‌های گنجینه">
        <div className="home-directory-grid">
          {sections.map((item) => (
            <button
              key={item.id}
              type="button"
              className="home-dir-item"
              data-accent={item.accent}
              data-span={item.span}
              onClick={() => onNavigateSection(item.id)}
            >
              <div className="home-dir-top">
                <span className="home-dir-icon" aria-hidden="true">
                  {item.icon}
                </span>
                <span className="home-dir-title">{item.title}</span>
                {item.meta && <span className="home-dir-meta">{item.meta}</span>}
              </div>
              <p className="home-dir-desc">{item.desc}</p>
              <span className="home-dir-arrow" aria-hidden="true">
                <ArrowLeft size={14} />
              </span>
            </button>
          ))}
        </div>
      </section>
    </main>
  );
}
