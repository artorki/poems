import { useState } from 'react';
import { ArrowLeft, ChevronLeft } from 'lucide-react';
import type { AppSection } from '../hooks/useHashRouter';
import type { CorpusManifest } from '../types/corpus';
import { toPersianDigits } from '../utils/persian';

interface FeaturesGuideViewProps {
  manifest: CorpusManifest;
  onNavigateHome: () => void;
  onNavigateSection: (section: AppSection) => void;
}

interface GuideCard {
  title: string;
  body: string;
  actionLabel?: string;
  target?: AppSection;
}

export function FeaturesGuideView({
  manifest,
  onNavigateHome,
  onNavigateSection,
}: FeaturesGuideViewProps) {
  const [audience, setAudience] = useState<'readers' | 'researchers'>('readers');

  const readerFeatures: GuideCard[] = [
    {
      title: 'چینش شخصی «برای شما» (آفلاین و هوشمند)',
      body: 'برگهٔ «برای شما» بر پایهٔ سخنوران، مضامین، قالب‌ها و اوزانی که بیشتر می‌خوانید یا در کشکول ذخیره می‌کنید، چینش پیوسته و تمام‌صفحه از ابیات می‌سازد (۸۰٪ هم‌راستا با ذائقه و ۲۰٪ کشف سخنوران تازه). تمام نشانه‌های ذائقه به‌صورت محلی در مرورگر شما می‌مانند و هر زمان قابل بازنشانی هستند.',
      actionLabel: 'گشودن بخش برای شما',
      target: 'for-you',
    },
    {
      title: 'دستیار شخصی ادب پارسی',
      body: 'گفت‌وگوی چندنوبتی و آزاد دربارهٔ شرح ابیات، واژگان کهن، آرایه‌های ادبی، معرفی بیت‌های هم‌مضمون و تصنیف‌های مرتبط، یا ویرایش و درست‌نویسی فارسی. می‌توانید از درون هر شعر یا کارت «برای شما» با یک کلیک «گفت‌وگو با دستیار» را همراه با متن همان اثر آغاز کنید.',
      actionLabel: 'گشودن دستیار شخصی',
      target: 'assistant',
    },
    {
      title: 'دفتر سخنوران و مرور کتاب به کتاب',
      body: `دسترسی منظم به آثار ${toPersianDigits(manifest.stats.poet_count)} سخنور کهن و معاصر. با انتخاب هر سخنور، ابتدا فهرست کتاب‌های او و سپس فهرست کامل آثار هر کتاب با امکان فیلتر فوری نمایش داده می‌شود.`,
      actionLabel: 'گشودن دفتر سخنوران',
      target: 'poets',
    },
    {
      title: 'مطالعهٔ آرام، حالت خلوت و شخصی‌سازی قلم',
      body: 'ابیات با فونت خوانا و درشت نمایش داده می‌شوند. از منو می‌توانید سبک قلم (عادی یا ضخیم)، اندازهٔ فونت (۲۰ تا ۳۵ پیکسل)، فاصلهٔ سطرها و حالت شب‌خوانی را تنظیم کنید، یا با دکمهٔ «خلوت» (کلید Z) تمام عناصر اضافه را محو کنید.',
    },
    {
      title: 'معنی فوری واژگان درون اثر',
      body: 'در صفحهٔ هر اثر، با کلیک یا لمس روی هر واژه، معنی لغوی و کاربرد ادبی و عرفانی آن در حاشیهٔ صفحه (یا پنل پایینی موبایل) از فرهنگ واژگان آفلاین نمایش داده می‌شود.',
    },
    {
      title: 'تفأل به دیوان حافظ',
      body: 'در محیطی آرام، پس از نیت کردن، انگشت خود را روی «مهر تفأل» نگه دارید تا غزلی از حافظ همراه با برجسته‌سازی شاهد فال و بخش قابل‌گسترش تعبیر و شرح فال نمایش داده شود.',
      actionLabel: 'رفتن به تفأل حافظ',
      target: 'fal',
    },
    {
      title: 'تالار مشاعره و تمرین زنده',
      body: 'می‌توانید ابیات را بر اساس حرف آغازین، حرف پایانی یا هر دو هم‌زمان بیابید، یا در بخش «تمرین مشاعره» بیتی بنویسید تا سامانه بر اساس حرف پایانی آن بلافاصله بیت پاسخ را از گنجینه بیاورد.',
      actionLabel: 'ورود به تالار مشاعره',
      target: 'moshaereh',
    },
    {
      title: 'کشکول شخصی و کارت‌ساز تایپوگرافیک',
      body: 'با کلیک روی هر بیت می‌توانید آن را در «کشکول شخصی» خود (ذخیره‌شده روی مرورگر با یادداشت، برچسب و خروجی پشتیبان JSON) نگه دارید، یا کارت تصویری PNG باکیفیت در ابعاد استوری، مربع و تصویر زمینه بسازید.',
      actionLabel: 'مشاهدهٔ کشکول شخصی',
      target: 'kashkool',
    },
    {
      title: 'مطالعهٔ آفلاین (PWA)',
      body: 'سایت با فونت‌های کاملاً محلی و حافظهٔ کش هوشمند کار می‌کند؛ می‌توانید آن را روی گوشی یا دسکتاپ نصب کنید و آثار دیده‌شده را بدون نیاز به اینترنت دوباره مطالعه کنید.',
    },
  ];

  const researcherFeatures: GuideCard[] = [
    {
      title: 'موتور جستجوی چندوجهی (پشتیبانی از هم‌نشینی و عبارت دقیق)',
      body: `جستجوی پس‌زمینه در ${toPersianDigits(manifest.stats.couplet_count)} بیت با چهار حالت: هم‌نشینی واژگان در یک بیت، هم‌نشینی در یک اثر، عبارت دقیق (در گیومه "...") و جستجوی قافیه و ردیف؛ همراه با فیلتر ترکیبی سخنور، کتاب، قالب ادبی، وزن عروضی و موضوع.`,
      actionLabel: 'ورود به جستجوی پیشرفته',
      target: 'search',
    },
    {
      title: 'نرمال‌سازی دقیق متن فارسی در جستجو',
      body: 'جستجو بدون حساسیت به اعراب، تشدید، کشیدگی (ـ)، تفاوت حروف عربی و فارسی (ي/ی، ك/ک، ة/ه، آ/ا) و حتی نبود یا وجود نیم‌فاصله (مانند «می‌شود»، «می شود» و «میشود») انجام می‌شود و واژگان تطابق‌یافته در خروجی زیرخط‌دار می‌شوند.',
    },
    {
      title: 'تقطیع عروضی بصری، ارکان و نشانه‌گذاری قافیه و ردیف',
      body: 'با کلیک روی هر بیت و انتخاب «عروض و شرح»، تقطیع هجایی بصری (هجای بلند «—» و کوتاه «U» در قالب ارکان مانند مفاعیلن و فاعلاتن) و نام بحر عروضی از میان بیش از ۳۰ وزن کلاسیک نمایش داده می‌شود. همچنین می‌توانید قافیه و ردیف کل شعر را با دو رنگ متمایز برجسته کنید.',
    },
    {
      title: 'نمایهٔ تحلیلی مشاعره با قاعدهٔ آوایی «ه» غیرملفوظ',
      body: 'در تالار مشاعره علاوه بر جستجوی هم‌زمان حرف آغازین و پایانی و فیلتر سخنور، می‌توانید کلید قاعدهٔ آوایی «ه» غیرملفوظ را فعال کنید تا در پایان ابیات میان «ه» ملفوظ و غیرملفوظ تمایز دقیق قائل شود.',
      actionLabel: 'گشودن تالار مشاعره',
      target: 'moshaereh',
    },
    {
      title: 'اطلس موضوعی و کشف میان‌دیوانی',
      body: 'آثار کل گنجینه بر پایهٔ واژگان شاخص در هشت قلمرو کلاسیک (عشق و وصال، فراق و حسرت، عرفان و سلوک، می و ساقی، طبیعت و بهار، پند و حکمت، حماسه و پهلوانی، شکایت از روزگار) دسته‌بندی شده‌اند و با فیلتر سخنور قابل مقایسه‌اند.',
      actionLabel: 'مشاهدهٔ اطلس موضوعی',
      target: 'discover',
    },
    {
      title: 'ارجاع‌دهی دقیق به بیت (Deep Link) و کلیدهای میانبر',
      body: 'گزینهٔ «کپی بیت» علاوه بر متن و نام سخنور، پیوند مستقیم به همان بیت (#/poem/...?b=...) را کپی می‌کند تا با باز کردن آن، صفحه مستقیم روی همان بیت اسکرول و برجسته شود. در دسکتاپ نیز میانبرهای Ctrl+K، /، ←، →، Z و R برای پیمایش سریع فعال‌اند.',
    },
    {
      title: 'دستیار شخصی برای پژوهش، تدریس و ویرایش',
      body: 'در بخش «دستیار شخصی» می‌توانید نقش خود را (پژوهشگر، دبیر ادبیات و علوم و فنون، دانش‌آموز، شاعر/ویراستار یا علاقه‌مند مطالعه) و عمق پاسخ‌ها را تنظیم کنید؛ گفت‌وگوها در حافظهٔ محلی مرورگر (IndexedDB) نگه داشته می‌شوند و پس از اتصال به سرور GAS، دستیار برای تحلیل عروض، سبک‌شناسی، قرابت معنایی، طراحی پرسش‌های آزمونی و ویرایش فنی در دسترس است.',
      actionLabel: 'ورود به دستیار شخصی',
      target: 'assistant',
    },
    {
      title: 'موتور چینش محلی «برای شما» و کنترل ذائقه',
      body: 'بخش «برای شما» بدون ارسال داده به سرور، با وزن‌دهی پویا به نشانه‌های مطالعه، کشکول، کپی، کارت شعر و بازخورد «بیشتر / کمتر»، ابیات گنجینه را رتبه‌بندی می‌کند. خلاصهٔ این ذائقه تنها در صورت رضایت شما (با کلید هم‌رسانی در نمایهٔ دستیار) برای پیشنهاد بیت هم‌سلیقه به‌کار می‌رود.',
      actionLabel: 'مشاهدهٔ چینش برای شما',
      target: 'for-you',
    },
    {
      title: 'اتصال اختیاری به سرور هوشمند (Google Apps Script)',
      body: 'سایت به‌طور پیش‌فرض ۱۰۰٪ آفلاین کار می‌کند، اما پژوهشگران می‌توانند در بخش «تنظیمات قلم، صفحه‌آرایی و سرور GAS» نشانی وب‌اپ Google Apps Script خود را وارد کنند تا دستیار شخصی، شرح بافتی واژگان، تحلیل عمیق آرایه‌های ادبی (ایهام، استعاره، تلمیح) و تعبیر تفصیلی فال فعال شود.',
    },
  ];

  const items = audience === 'readers' ? readerFeatures : researcherFeatures;

  return (
    <main className="studio-page">
      <nav className="breadcrumb-trail" aria-label="مسیر" style={{ marginBottom: '1.15rem' }}>
        <button type="button" className="breadcrumb-link" onClick={onNavigateHome}>
          پیشخوان
        </button>
        <ChevronLeft size={14} aria-hidden="true" />
        <span className="breadcrumb-current">معرفی امکانات سایت</span>
      </nav>

      <header className="studio-header">
        <div>
          <div className="masthead-kicker">راهنمای جامع استفاده از گنجینهٔ ادب پارسی</div>
          <h1 className="studio-title">معرفی قابلیت‌ها و امکانات سایت</h1>
          <p className="studio-desc">
            تمامی امکانات پیاده‌سازی‌شده در این سامانه در دو سطح برای علاقه‌مندان مطالعه و
            پژوهشگران ادبیات فارسی دسته‌بندی شده است.
          </p>
        </div>

        <div className="topbar-actions" role="tablist" aria-label="انتخاب سطح راهنما">
          <button
            type="button"
            role="tab"
            aria-selected={audience === 'readers'}
            className="editorial-btn"
            data-active={audience === 'readers'}
            onClick={() => setAudience('readers')}
          >
            برای علاقه‌مندان مطالعه
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={audience === 'researchers'}
            className="editorial-btn"
            data-active={audience === 'researchers'}
            onClick={() => setAudience('researchers')}
          >
            برای پژوهشگران ادبیات
          </button>
        </div>
      </header>

      <section className="guide-grid" aria-label="فهرست امکانات">
        {items.map((card, idx) => (
          <article key={card.title} className="guide-card">
            <div className="guide-card-num">{toPersianDigits(idx + 1)}</div>
            <h2 className="guide-card-title">{card.title}</h2>
            <p className="guide-card-body">{card.body}</p>
            {card.target && card.actionLabel && (
              <div style={{ marginTop: 'auto', paddingTop: '0.75rem' }}>
                <button
                  type="button"
                  className="editorial-btn"
                  onClick={() => onNavigateSection(card.target!)}
                >
                  <span>{card.actionLabel}</span>
                  <ArrowLeft size={13} />
                </button>
              </div>
            )}
          </article>
        ))}
      </section>
    </main>
  );
}
