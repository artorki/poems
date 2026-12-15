/**
 * Deterministic, zero-hallucination Persian orthographic & punctuation normalizer.
 *
 * Fixes ONLY:
 * - Spacing & line-edge whitespace cleanup
 * - ZWNJ (نیم‌فاصله) placement for می‌، نمی‌، ‌ها، ‌ترین، ‌تر (safe comparatives), and هٔ-suffixes (ه‌ام، ه‌ای، ه‌ایم، ه‌اید، ه‌اند)
 * - Arabic/Persian letter consistency (ي → ی, ك → ک)
 * - Punctuation spacing (، ؛ ؟ ! . : « » ( ))
 *
 * Never modifies any word, archaic spelling, diacritic, or sentence structure.
 */

export interface ProofreadResult {
  text: string;
  changed: boolean;
  changeCount: number;
}

const VERB_STEMS_FOR_MI = [
  // بودن / شدن / کردن / داشتن / خواستن / توانستن / بایستن / دانستن
  'باشم', 'باشی', 'باشد', 'باشیم', 'باشید', 'باشند',
  'بودم', 'بودی', 'بود', 'بودیم', 'بودید', 'بودند', 'بوده',
  'شوم', 'شوی', 'شود', 'شویم', 'شوید', 'شوند', 'شد', 'شدم', 'شدی', 'شدیم', 'شدید', 'شدند', 'شده',
  'کنم', 'کنی', 'کند', 'کنیم', 'کنید', 'کنند', 'کرد', 'کردم', 'کردی', 'کردیم', 'کردید', 'کردند', 'کرده',
  'دارم', 'داری', 'دارد', 'داریم', 'دارید', 'دارند', 'داشت', 'داشتم', 'داشتی', 'داشتیم', 'داشتید', 'داشتند', 'داشته',
  'خواهم', 'خواهی', 'خواهد', 'خواهیم', 'خواهید', 'خواهند', 'خواست', 'خواستم', 'خواستی', 'خواستیم', 'خواستید', 'خواستند', 'خواسته',
  'توانم', 'توانی', 'تواند', 'توانیم', 'توانید', 'توانند', 'توانست', 'توانستم', 'توانستی', 'توانستیم', 'توانستید', 'توانستند', 'توان',
  'باید', 'بایست', 'شاید', 'شایست',
  'دانم', 'دانی', 'داند', 'دانیم', 'دانید', 'دانند', 'دانست', 'دانستم', 'دانستی', 'دانستیم', 'دانستید', 'دانستند', 'دانسته',
  // گفتن / آمدن / رفتن / دیدن / دادن / بردن / زدن / گرفتن / ماندن
  'گویم', 'گویی', 'گوید', 'گوییم', 'گویید', 'گویند', 'گفت', 'گفتم', 'گفتی', 'گفتیم', 'گفتید', 'گفتند', 'گفته',
  'آیم', 'آیی', 'آید', 'آییم', 'آیید', 'آیند', 'آمد', 'آمدم', 'آمدی', 'آمدیم', 'آمدید', 'آمدند', 'آمده',
  'روم', 'روی', 'رود', 'رویم', 'روید', 'روند', 'رفت', 'رفتم', 'رفتی', 'رفتیم', 'رفتید', 'رفتند', 'رفته',
  'بینم', 'بینی', 'بیند', 'بینیم', 'بینید', 'بینند', 'دید', 'دیدم', 'دیدی', 'دیدیم', 'دیدید', 'دیدند', 'دیده',
  'دهم', 'دهی', 'دهد', 'دهیم', 'دهید', 'دهند', 'داد', 'دادم', 'دادی', 'دادیم', 'دادید', 'دادند', 'داده',
  'برم', 'بری', 'برد', 'بریم', 'برید', 'برند', 'بردم', 'بردی', 'بردیم', 'بردید', 'بردند', 'برده',
  'زنم', 'زنی', 'زند', 'زنیم', 'زنید', 'زنند', 'زد', 'زدم', 'زدی', 'زدیم', 'زدید', 'زدند', 'زده',
  'گیرم', 'گیری', 'گیرد', 'گیریم', 'گیرید', 'گیرند', 'گرفت', 'گرفتم', 'گرفتی', 'گرفتیم', 'گرفتید', 'گرفتند', 'گرفته',
  'مانم', 'مانی', 'ماند', 'مانیم', 'مانید', 'مانند', 'ماندم', 'ماندی', 'ماندیم', 'ماندید', 'ماندند', 'مانده',
  // کشیدن / ساختن / سوزانیدن / سوختن / نشستن / خواندن / نوشتن / یافتن / آوردن / انداختن
  'کشم', 'کشی', 'کشد', 'کشیم', 'کشید', 'کشند', 'کشیدم', 'کشیدی', 'کشیدیم', 'کشیدید', 'کشیدند', 'کشیده',
  'سازم', 'سازی', 'سازد', 'سازیم', 'سازید', 'سازند', 'ساخت', 'ساختم', 'ساختی', 'ساختیم', 'ساختید', 'ساختند', 'ساخته',
  'سوزم', 'سوزی', 'سوزد', 'سوزیم', 'سوزید', 'سوزند', 'سوخت', 'سوختم', 'سوختی', 'سوخته',
  'نشینم', 'نشینی', 'نشیند', 'نشینیم', 'نشینید', 'نشینند', 'نشست', 'نشستم', 'نشستی', 'نشستیم', 'نشستید', 'نشستند', 'نشسته',
  'خوانم', 'خوانی', 'خواند', 'خوانیم', 'خوانید', 'خوانند', 'خواندم', 'خواندی', 'خوانده',
  'نویسم', 'نویسی', 'نویسد', 'نویسیم', 'نویسید', 'نویسند', 'نوشت', 'نوشتم', 'نوشتی', 'نوشته',
  'یابم', 'یابی', 'یابد', 'یابیم', 'یابید', 'یابند', 'یافت', 'یافتم', 'یافتی', 'یافته',
  'آورم', 'آوری', 'آورد', 'آوریم', 'آورید', 'آورند', 'آوردم', 'آوردی', 'آورده',
  'آرم', 'آری', 'آرد', 'آریم', 'آرید', 'آرند',
  'اندازم', 'اندازی', 'اندازد', 'اندازیم', 'اندازید', 'اندازند', 'انداخت', 'انداخته',
  // افعال شعری پرکاربرد
  'بارد', 'بارم', 'باری', 'بارید',
  'چکد', 'چکم', 'چکید',
  'دمد', 'دمید',
  'وزد', 'وزید',
  'تپد', 'تپید',
  'خیزد', 'خیزم', 'خیزی', 'خاست',
  'ریزد', 'ریزم', 'ریزی', 'ریخت',
  'افتد', 'افتم', 'افتی', 'افتاد',
  'گذرد', 'گذرم', 'گذری', 'گذشت',
  'گذارد', 'گذارم', 'گذاری', 'گذاشت',
  'نهد', 'نهم', 'نهی', 'نهاد',
  'رسد', 'رسم', 'رسی', 'رسند', 'رسید',
  'پرسد', 'پرسم', 'پرسی', 'پرسند', 'پرسید',
  'ترسد', 'ترسم', 'ترسی', 'ترسند', 'ترسید',
  'نگرد', 'نگرم', 'نگری', 'نگرند', 'نگریست',
  'نماید', 'نمایم', 'نمایی', 'نمایند', 'نمود',
  'گشاید', 'گشایم', 'گشایی', 'گشایند', 'گشود',
  'سراید', 'سرایم', 'سرایی', 'سرایند', 'سرود',
  'ستاید', 'ستایم', 'ستایی', 'ستایند', 'ستود',
  'فزاید', 'فزایم', 'فزایی', 'فزایند', 'فزود',
  'آراید', 'آرایم', 'آرایی', 'آرایند', 'آراست',
  'رباید', 'ربایم', 'ربایی', 'ربایند', 'ربود',
  'فرماید', 'فرمایم', 'فرمایی', 'فرمایند', 'فرمود',
  'پوید', 'پویم', 'پویی', 'پویند',
  'جوید', 'جویم', 'جویی', 'جویند', 'جست',
  'شوید', 'شویم', 'شویی', 'شویند', 'شست',
  'روید', 'رویم', 'رویید', 'رست',
  'موید', 'مویم', 'مویید',
  'گرید', 'گریم', 'گریی', 'گریند', 'گریست',
  'خندد', 'خندم', 'خندی', 'خندند', 'خندید',
  'نالد', 'نالم', 'نالی', 'نالند', 'نالید',
  'بالد', 'بالم', 'بالی', 'بالند', 'بالید',
  'لرزد', 'لرزم', 'لرزی', 'لرزند', 'لرزید',
  'شکند', 'شکنم', 'شکنی', 'شکنند', 'شکست',
  'شکفد', 'شکفند', 'شکفت',
  'گریزد', 'گریزم', 'گریزی', 'گریزند', 'گریخت',
  'آمیزد', 'آمیزم', 'آمیزی', 'آمیخت',
  'انگیزد', 'انگیزم', 'انگیزی', 'انگیخت',
  'پرهیزد', 'پرهیزم', 'پرهیزی', 'پرهیزند',
  'سنجد', 'سنجم', 'سنجی', 'سنجند', 'سنجید',
  'رنجد', 'رنجم', 'رنجی', 'رنجند', 'رنجید',
  'بندد', 'بندم', 'بندی', 'بندند', 'بست',
  'پیوندد', 'پیوندم', 'پیوندی', 'پیوست',
  'دوزد', 'دوزم', 'دوزی', 'دوخت',
  'آموزد', 'آموزم', 'آموزی', 'آموخت',
  'افروزد', 'افروزم', 'افروزی', 'افروخت',
  'اندوزد', 'اندوزم', 'اندوزی', 'اندوخت',
  'فروشد', 'فروشم', 'فروشی', 'فروشند', 'فروخت',
  'تازد', 'تازم', 'تازی', 'تاخت',
  'نازد', 'نازم', 'نازی', 'نازید',
  'بازد', 'بازم', 'بازی', 'باخت',
  'نوازد', 'نوازم', 'نوازی', 'نواخت',
  'پردازد', 'پردازم', 'پردازی', 'پرداخت',
  'تراشد', 'تراشم', 'تراشی', 'تراشید',
  'تابد', 'تابم', 'تابی', 'تابند', 'تابید', 'تافت',
  'شتابد', 'شتابم', 'شتابی', 'شتابند', 'شتافت',
  'نشاند', 'نشانم', 'نشانی', 'نشاندند',
  'رساند', 'رسانم', 'رسانی', 'رساندند',
  'گرداند', 'گردانم', 'گردانی', 'گردید', 'گردد', 'گردم', 'گردی', 'گردند', 'گشت', 'گشته',
  'شمارد', 'شمارم', 'شماری', 'شمرد',
  'سپارد', 'سپارم', 'سپاری', 'سپرد',
  'افشاند', 'افشانم', 'افشانی', 'فشاند',
  'بخشد', 'بخشم', 'بخشی', 'بخشند', 'بخشید',
  'ستاند', 'ستانم', 'ستانی', 'ستانند', 'ستد',
  'پندارد', 'پندارم', 'پنداری', 'پنداشت',
  'انگارد', 'انگارم', 'انگاری', 'انگاشت',
  'شنود', 'شنوم', 'شنوی', 'شنوند', 'شنید', 'شنیده',
  'بوسد', 'بوسم', 'بوسی', 'بوسند', 'بوسید',
  'بیندیشد', 'اندیشد', 'اندیشم', 'اندیشی', 'اندیشند', 'اندیشید',
  'چیند', 'چینم', 'چینی', 'چید',
  'گزیند', 'گزینم', 'گزینی', 'گزید',
  'آفریند', 'آفرینم', 'آفرینی', 'آفرید',
  'خرم', 'خری', 'خرد', 'خرند', 'خرید',
  'برم', 'بری', 'برد', 'برند', 'برید',
  'درم', 'دری', 'درد', 'درند', 'درید',
  'پوشد', 'پوشم', 'پوشی', 'پوشند', 'پوشید',
  'نوشد', 'نوشم', 'نوشی', 'نوشند', 'نوشید',
  'کوشد', 'کوشم', 'کوشی', 'کوشند', 'کوشید',
  'جوشد', 'جوشم', 'جوشی', 'جوشند', 'جوشید',
  'کاهد', 'کاهم', 'کاهی', 'کاست',
  'چرخد', 'چرخم', 'چرخی', 'چرخید',
  'درخشد', 'درخشید',
  'پذیرد', 'پذیرم', 'پذیری', 'پذیرند', 'پذیرفت',
  'فریبد', 'فریبم', 'فریبی', 'فریبند', 'فریفت',
  'پسندد', 'پسندم', 'پسندی', 'پسندند', 'پسندید',
  'ایستد', 'ایستم', 'ایستی', 'ایستند', 'ایستاد',
  'فرستد', 'فرستم', 'فرستی', 'فرستند', 'فرستاد',
  'شکیبد', 'شکیبم', 'شکیبی', 'شکیبند',
];

const MI_VERB_SET = new Set<string>(VERB_STEMS_FOR_MI);

const NEMI_STOP_FOLLOWERS = new Set<string>([
  'از', 'در', 'به', 'بر', 'با', 'تا', 'که', 'را', 'و', 'یا', 'نیز', 'هم',
  'این', 'آن', 'او', 'ما', 'تو', 'من', 'چه', 'هر', 'ای', 'چو', 'چون',
  'گر', 'اگر', 'مگر', 'ولی', 'اما', 'زیرا', 'چرا', 'کجا', 'کی',
]);

const HA_BLOCKED_PREFIXES = new Set<string>([
  'و', 'به', 'از', 'در', 'با', 'تا', 'که', 'را', 'یا', 'ای', 'نه', 'چه',
  'گر', 'ار', 'مر', 'هم', 'بر', 'بی', 'جز', 'مگر', 'ولی', 'اما', 'چو',
  'ها', 'های',
]);

const SAFE_COMPARATIVE_BASES = new Set<string>([
  'بیش', 'کم', 'به', 'بد', 'خوب', 'خوش', 'دوست', 'نزدیک', 'دور', 'سخت',
  'آسان', 'روشن', 'تاریک', 'بلند', 'کوتاه', 'زیبا', 'تازه', 'پاک', 'ساده',
  'پیش', 'پس', 'بزرگ', 'کوچک', 'سبک', 'سنگین', 'تند', 'کند', 'گرم', 'سرد',
  'تلخ', 'شیرین', 'دیر', 'زود', 'صاف', 'پنهان', 'آشکار', 'فراوان', 'افزون',
  'فزون', 'نیک', 'زشت', 'درشت', 'نرم', 'محکم', 'استوار', 'ناگوار', 'سزاوار',
  'پایدار', 'نازک', 'گران', 'ارزان', 'پهن', 'تنگ', 'گسترده', 'بالا', 'فراتر',
  'پست', 'عزیز', 'شریف', 'لطیف', 'کامل', 'دقیق', 'عمیق', 'والا', 'برجسته',
]);

const HEH_EY_BLOCKED_PREV = new Set<string>([
  'که', 'چه', 'نه', 'سه', 'مه', 'ده', 'ره', 'شه', 'به', 'ته', 'زه', 'گه',
]);

const VOCATIVE_EY_FOLLOWERS = new Set<string>([
  'دل', 'جان', 'یار', 'دوست', 'ساقی', 'صبا', 'گل', 'خدا', 'پادشاه', 'پادشه',
  'حافظ', 'سعدی', 'شاهد', 'نگار', 'صنم', 'بت', 'خواجه', 'زاهد', 'صوفی', 'شیخ',
  'عاشق', 'مطرب', 'بلبل', 'پیر', 'پسر', 'برادر', 'مونس', 'همدم', 'کریم', 'رحیم',
  'فلک', 'چرخ', 'دلا', 'جانا', 'یارا', 'ساقیا',
]);

const DIACRITICS_RE = /[\u064b-\u065f\u0670\u06d6-\u06ed]/g;
const PERSIAN_WORD_CHAR_RE = /^[\u0621-\u06cc\u067e\u0686\u0698\u06af\u06a9\u200c\u064b-\u065f\u0670]+$/;

const PERSIAN_LETTER_CLASS = '\\u0621-\\u06cc\\u067e\\u0686\\u0698\\u06af\\u06a9\\u064b-\\u065f\\u0670';
const STRAY_ZWNJ_KEEP_PREFIX_RE = /(?:^|[\s«("'\[\u200c])(?:ن?می|همی|بی)$/;
const STRAY_ZWNJ_KEEP_SUFFIX_RE = /^(?:ها(?:ی(?:م|ت|ش|مان|تان|شان|ی)?|ست|م|ت|ش)?|ترین(?:ها(?:ی(?:ی|ش|م|ت|مان|تان|شان)?)?|ش|م|ت)?|ام|ای|ایم|اید|اند)$/;
const STRAY_ZWNJ_TER_SUFFIX_RE = /^تر(?:ی|ین|ش|م|ت|یم|ید|ند|اند|ها|های)?$/;

function stripDiacritics(word: string): string {
  return word.replace(DIACRITICS_RE, '');
}

function normalizeLineSpacesAndChars(line: string): string {
  let out = line
    // Arabic Kaf, Yeh, Alef Maksura (unless dagger alef ىٰ), and single-codepoint Heh-Yeh (ۀ -> هٔ)
    .replace(/\u064a/g, 'ی')
    .replace(/\u0643/g, 'ک')
    .replace(/\u0649(?!\u0670)/g, 'ی')
    .replace(/\u06c0/g, 'ه\u0654')
    // Replace non-standard spaces (NBSP, thin spaces, tabs) with regular ASCII space
    .replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000\t]+/g, ' ')
    // Repair ZWSP/LRM/RLM mistakenly used as ZWNJ between two Persian letters
    .replace(
      new RegExp(`([${PERSIAN_LETTER_CLASS}])[\u200b\u200e\u200f]([${PERSIAN_LETTER_CLASS}])`, 'g'),
      '$1\u200c$2',
    )
    // Strip remaining invisible directional/BOM characters
    .replace(/[\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    // Collapse consecutive ZWNJs
    .replace(/\u200c+/g, '\u200c');

  // Remove stray ZWNJ right after whitespace without gluing two separate words
  out = out.replace(/\s+\u200c+/g, ' ');

  // Handle ZWNJ followed by whitespace: keep ZWNJ only for clear prefixes/suffixes, else keep space
  out = out.replace(/(\S*)\u200c+\s+(\S*)/g, (_full, before: string, after: string) => {
    const bareAfter = stripDiacritics(after).replace(/[.,،؛:؟!«»"')\]}]+$/, '');
    const bareBefore = stripDiacritics(before).replace(/^[«("'[]+/, '');
    if (
      STRAY_ZWNJ_KEEP_PREFIX_RE.test(before) ||
      STRAY_ZWNJ_KEEP_SUFFIX_RE.test(bareAfter) ||
      (STRAY_ZWNJ_TER_SUFFIX_RE.test(bareAfter) && SAFE_COMPARATIVE_BASES.has(bareBefore))
    ) {
      return `${before}\u200c${after}`;
    }
    return `${before} ${after}`;
  });

  // Collapse multiple spaces and trim
  return out.replace(/ {2,}/g, ' ').trim();
}

function normalizeLineZwnj(line: string): string {
  let out = line;

  // 1) "نمی <word>" -> "نمی‌<word>" (unless followed by a particle suggesting "نَمِی از ...")
  out = out.replace(
    /(?<=^|[\s«("'\[\u200c\u200f])نمی (?=([\u0621-\u06cc\u067e\u0686\u0698\u06af\u06a9\u064b-\u065f\u0670]{2,}))/g,
    (full, nextWord: string) => {
      const bareNext = stripDiacritics(nextWord);
      if (NEMI_STOP_FOLLOWERS.has(bareNext)) {
        return full;
      }
      return 'نمی\u200c';
    },
  );

  // 2) "می <verb>" / "همی <verb>" -> "می‌<verb>" / "همی‌<verb>" (strictly matched against known verb forms)
  out = out.replace(
    /(?<=^|[\s«("'\[\u200c\u200f])(همی|می) (?=([\u0621-\u06cc\u067e\u0686\u0698\u06af\u06a9\u064b-\u065f\u0670]{2,}))/g,
    (full, miWord: string, nextWord: string) => {
      const bareNext = stripDiacritics(nextWord);
      if (!MI_VERB_SET.has(bareNext)) {
        return full;
      }
      return `${miWord}\u200c`;
    },
  );

  // 3) "<noun> ها|های|هایی|هایم|هایت|هایش|هایمان|هایتان|هایشان|هاست|هام|هات|هاش" -> ZWNJ
  out = out.replace(
    /([\u0621-\u06cc\u067e\u0686\u0698\u06af\u06a9\u064b-\u065f\u0670]{2,}) (ها(?:ی(?:م|ت|ش|مان|تان|شان|ی)?|ست|م|ت|ش)?)(?=$|[\s.,،؛:؟!«»"')\]}])(?!\s+و\s+هو)/g,
    (full, base: string, suffix: string) => {
      const bareBase = stripDiacritics(base);
      if (HA_BLOCKED_PREFIXES.has(bareBase) || bareBase.length < 2) {
        return full;
      }
      return `${base}\u200c${suffix}`;
    },
  );

  // 4) "<word> ترین..." -> "<word>‌ترین..." (superlative suffix is unambiguous)
  out = out.replace(
    /([\u0621-\u06cc\u067e\u0686\u0698\u06af\u06a9\u064b-\u065f\u0670]{2,}) (ترین(?:ها(?:ی(?:ی|ش|م|ت|مان|تان|شان)?)?|ش|م|ت)?)(?=$|[\s.,،؛:؟!«»"')\]}])/g,
    (full, base: string, suffix: string) => {
      const bareBase = stripDiacritics(base);
      if (HA_BLOCKED_PREFIXES.has(bareBase)) return full;
      return `${base}\u200c${suffix}`;
    },
  );

  // 5) "<safeComparativeBase> تر..." -> "<base>‌تر..." (never touches "چشم تر", "گل تر", "لب تر")
  out = out.replace(
    /([\u0621-\u06cc\u067e\u0686\u0698\u06af\u06a9\u064b-\u065f\u0670]{2,}) (تر(?:ی|ین|ش|م|ت|یم|ید|ند|اند|ها|های)?)(?=$|[\s.,،؛:؟!«»"')\]}])/g,
    (full, base: string, suffix: string) => {
      const bareBase = stripDiacritics(base);
      if (!SAFE_COMPARATIVE_BASES.has(bareBase)) {
        return full;
      }
      return `${base}\u200c${suffix}`;
    },
  );

  // 6) Silent-heh + "ام|ایم|اید|اند" -> ZWNJ
  out = out.replace(
    /([\u0621-\u06cc\u067e\u0686\u0698\u06af\u06a9\u064b-\u065f\u0670]{2,}ه[\u064b-\u065f\u0670]*) (ام|ایم|اید|اند)(?=$|[\s.,،؛:؟!«»"')\]}])/g,
    (full, base: string, suffix: string) => {
      const bareBase = stripDiacritics(base);
      if (bareBase.length < 3 || HEH_EY_BLOCKED_PREV.has(bareBase)) {
        return full;
      }
      return `${base}\u200c${suffix}`;
    },
  );

  // 7) Silent-heh + "ای" -> ZWNJ (guarding against rare vocative "ای دل")
  out = out.replace(
    /([\u0621-\u06cc\u067e\u0686\u0698\u06af\u06a9\u064b-\u065f\u0670]{2,}ه[\u064b-\u065f\u0670]*) ای(?=$|[\s.,،؛:؟!«»"')\]}])(?=(?:\s+([^\s.,،؛:؟!«»"')\]}]+))?)/g,
    (full, base: string, following: string | undefined) => {
      const bareBase = stripDiacritics(base);
      if (bareBase.length < 3 || HEH_EY_BLOCKED_PREV.has(bareBase)) {
        return full;
      }
      if (following && VOCATIVE_EY_FOLLOWERS.has(stripDiacritics(following))) {
        return full;
      }
      return `${base}\u200cای`;
    },
  );

  // Clean stray ZWNJ adjacent to punctuation or line edges
  out = out
    .replace(/^\u200c+|\u200c+$/g, '')
    .replace(/([.,،؛:؟!«»"'()[\]{}\-—–…])\u200c+/g, '$1')
    .replace(/\u200c+([.,،؛:؟!«»"'()[\]{}\-—–…])/g, '$1');

  return out;
}

function normalizeLinePunctuationSpacing(line: string): string {
  let out = line;

  // Convert Latin comma/semicolon/question mark to Persian when in Persian context (not adjacent to Latin letters or digit-comma-digit)
  if (/[\u0621-\u06cc\u067e\u0686\u0698\u06af\u06a9]/.test(out)) {
    out = out
      .replace(/(?<![A-Za-z0-9]),(?![A-Za-z0-9])/g, '،')
      .replace(/(?<![A-Za-z0-9]);(?![A-Za-z0-9])/g, '؛')
      .replace(/(?<![A-Za-z0-9])\?(?![A-Za-z0-9])/g, '؟');
  }

  // Standardize 3-dot ellipsis to single ellipsis character (preserving longer lacunae like .....)
  out = out.replace(/(?<!\.)\.\.\.(?!\.)/g, '…');

  // Remove space before closing / trailing punctuation
  out = out.replace(/ +([،؛؟!])/g, '$1');
  out = out.replace(/ +(\.(?!\.))/g, '$1');
  out = out.replace(/ +(:)/g, '$1');
  out = out.replace(/ +([»)\]}])/g, '$1');

  // Remove space right after opening guillemets/brackets
  out = out.replace(/([«(\[{]) +/g, '$1');

  // Ensure single space after Persian punctuation when followed by word/opening bracket
  out = out.replace(/([،؛؟!])([^\s،؛؟!.»)\]}"'…])/g, '$1 $2');

  // Colon: add space after colon unless followed by space, punctuation, end-of-line, or digit (e.g. 12:30 / URL)
  out = out.replace(/:([^\s\d۰-۹/،؛؟!.»)\]}"'])/g, ': $1');

  // Period: add space after single period between non-digit letters (skip decimals, ellipses, and domains)
  out = out.replace(/([^\d۰-۹.])\.([\u0621-\u06cc\u067e\u0686\u0698\u06af\u06a9«(\[])/g, '$1. $2');

  // Guillemets and parentheses external spacing
  out = out.replace(/([^\s(\[{«])«/g, '$1 «');
  out = out.replace(/»([^\s.,،؛:؟!)\]}»])/g, '» $1');
  out = out.replace(/([\u0621-\u06cc\u067e\u0686\u0698\u06af\u06a9۰-۹،؛:.؟!»])\(/g, '$1 (');
  out = out.replace(/\)([\u0621-\u06cc\u067e\u0686\u0698\u06af\u06a9۰-۹«(])/g, ') $1');

  // Collapse any double spaces introduced above and trim
  out = out.replace(/ {2,}/g, ' ').trim();
  return out;
}

/**
 * Strip whitespace, ZWNJ, directional markers, and punctuation, while unifying ي/ى→ی, ك→ک, and ۀ→هٔ
 * so we can verify zero words were added, deleted, or rewritten.
 */
export function buildWordPreservationSkeleton(text: string): string {
  return String(text || '')
    .replace(/\u064a/g, 'ی')
    .replace(/\u0643/g, 'ک')
    .replace(/\u0649(?!\u0670)/g, 'ی')
    .replace(/\u06c0/g, 'ه\u0654')
    .replace(/[\s\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/[.,;،؛:?؟!«»"'()[\]{}\-—–…·•*\\/|]/g, '');
}

/**
 * Strictly verify that `candidate` preserves every word and line of `original`,
 * differing ONLY in spacing, ZWNJ, Arabic/Persian ي/ك consistency, and punctuation.
 */
export function verifyWordPreservation(original: string, candidate: string): boolean {
  const origLines = String(original || '').replace(/\r\n?/g, '\n').split('\n');
  const candLines = String(candidate || '').replace(/\r\n?/g, '\n').split('\n');

  if (origLines.length !== candLines.length) {
    return false;
  }

  for (let i = 0; i < origLines.length; i += 1) {
    if (buildWordPreservationSkeleton(origLines[i]) !== buildWordPreservationSkeleton(candLines[i])) {
      return false;
    }
  }

  return buildWordPreservationSkeleton(original) === buildWordPreservationSkeleton(candidate);
}

/**
 * Deterministically normalize Persian orthography and punctuation spacing.
 * Guarantees zero word additions, deletions, or rewrites via `verifyWordPreservation`.
 */
export function proofreadPersianOrthography(input: string): ProofreadResult {
  if (!input) {
    return { text: '', changed: false, changeCount: 0 };
  }

  const normalizedNewlines = input.replace(/\r\n?/g, '\n');
  const lines = normalizedNewlines.split('\n');
  let changeCount = 0;

  const processedLines = lines.map((rawLine) => {
    const step1 = normalizeLineSpacesAndChars(rawLine);
    const step2 = normalizeLineZwnj(step1);
    const step3 = normalizeLinePunctuationSpacing(step2);

    // Extra safety: verify line-level word preservation
    if (!verifyWordPreservation(rawLine, step3)) {
      return rawLine;
    }
    if (step3 !== rawLine) {
      changeCount += 1;
    }
    return step3;
  });

  const output = processedLines.join('\n');
  if (!verifyWordPreservation(input, output)) {
    return { text: input, changed: false, changeCount: 0 };
  }

  return {
    text: output,
    changed: output !== input,
    changeCount,
  };
}

export function isPersianWordToken(token: string): boolean {
  return PERSIAN_WORD_CHAR_RE.test(token);
}
