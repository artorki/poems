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
      title: 'دفتر سخنوران و مرور کتاب به کتاب',
      body: `دسترسی منظم به آثار ${toPersianDigits(manifest.stats.poet_count)} شاعر کهن و معاصر. با انتخاب هر سخنور، ابتدا فهرست کتاب‌ها و دفترهای او و سپس فهرست کامل اشعار و حکایات هر کتاب با امکان فیلتر فوری نمایش داده می‌شود.`,
      actionLabel: 'گشودن دفتر سخنوران',
      target: 'poets',
    },
    {
      title: 'مطالعهٔ آرام، حالت خلوت و شخصی‌سازی قلم',
      body: 'ابیات به‌صورت وسط‌چین و تک‌خطی نمایش داده می‌شوند. از منو می‌توانید سبک قلم (مدرن، کتابی کلاسیک، نستعلیقِ خوانا)، اندازهٔ فونت، فاصلهٔ سطرها و حالت شب‌خوانی را تنظیم کنید، یا با دکمهٔ «خلوت» (کلید Z) تمام عناصر اضافه را محو کنید.',
    },
    {
      title: 'معنی فوری واژگان درون شعر',
      body: 'در صفحهٔ هر شعر، با کلیک یا لمس روی هر واژه، معنی لغوی و کاربرد ادبی و عرفانی آن در حاشیهٔ صفحه (یا پنل پایینی موبایل) از فرهنگ واژگان آفلاین نمایش داده می‌شود.',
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
      body: 'سایت با فونت‌های کاملاً محلی و حافظهٔ کش هوشمند کار می‌کند؛ می‌توانید آن را روی گوشی یا دسکتاپ نصب کنید و اشعار دیده‌شده را بدون نیاز به اینترنت دوباره بخوانید.',
    },
  ];

  const researcherFeatures: GuideCard[] = [
    {
      title: 'موتور جستجوی چندوجهی (پشتیبانی از هم‌نشینی و عبارت دقیق)',
      body: `جستجوی پس‌زمینه در ${toPersianDigits(manifest.stats.couplet_count)} بیت با چهار حالت: هم‌نشینی واژگان در یک بیت، هم‌نشینی در یک شعر، عبارت دقیق (در گیومه "...") و جستجوی قافیه و ردیف؛ همراه با فیلتر ترکیبی شاعر، دفتر، قالب شعری، وزن عروضی و موضوع.`,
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
      body: 'در تالار مشاعره علاوه بر جستجوی هم‌زمان حرف آغازین و پایانی و فیلتر شاعر، می‌توانید کلید قاعدهٔ آوایی «ه» غیرملفوظ را فعال کنید تا در پایان ابیات میان «ه» ملفوظ و غیرملفوظ تمایز دقیق قائل شود.',
      actionLabel: 'گشودن تالار مشاعره',
      target: 'moshaereh',
    },
    {
      title: 'اطلس موضوعی و کشف میان‌دیوانی',
      body: 'اشعار کل گنجینه بر پایهٔ واژگان شاخص در هشت قلمرو کلاسیک (عشق و وصال، فراق و حسرت، عرفان و سلوک، می و ساقی، طبیعت و بهار، پند و حکمت، حماسه و پهلوانی، شکایت از روزگار) دسته‌بندی شده‌اند و با فیلتر شاعر قابل مقایسه‌اند.',
      actionLabel: 'مشاهدهٔ اطلس موضوعی',
      target: 'discover',
    },
    {
      title: 'ارجاع‌دهی دقیق به بیت (Deep Link) و کلیدهای میانبر',
      body: 'گزینهٔ «کپی بیت» علاوه بر متن و نام شاعر، پیوند مستقیم به همان بیت (#/poem/...?b=...) را کپی می‌کند تا با باز کردن آن، صفحه مستقیم روی همان بیت اسکرول و برجسته شود. در دسکتاپ نیز میانبرهای Ctrl+K، /، ←، →، Z و R برای پیمایش سریع فعال‌اند.',
    },
    {
      title: 'اتصال اختیاری به سرور هوشمند (Google Apps Script)',
      body: 'سایت به‌طور پیش‌فرض ۱۰۰٪ آفلاین کار می‌کند، اما پژوهشگران می‌توانند در بخش «تنظیمات قلم و صفحه‌آرایی» نشانی وب‌اپ Google Apps Script خود را وارد کنند تا شرح بافتی واژگان، تحلیل عمیق آرایه‌های ادبی (ایهام، استعاره، تلمیح) و تعبیر تفصیلی فال با کش خودکار در Google Sheets فعال شود.',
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
          <div className="masthead-kicker">راهنمای جامع استفاده از گنجینهٔ شعر پارسی</div>
          <h1 className="studio-title">معرفی قابلیت‌ها و امکانات سایت</h1>
          <p className="studio-desc">
            تمامی امکانات پیاده‌سازی‌شده در این سامانه در دو سطح برای علاقه‌مندان مطالعهٔ شعر و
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
            برای علاقه‌مندان شعر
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
