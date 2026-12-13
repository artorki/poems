#!/usr/bin/env python3
"""
Deterministic, word-preserving Persian orthography & punctuation normalizer
across the entire static JSON corpus in ./public/data/.

Guarantees:
- Fixes character encoding inconsistencies (ي/ى -> ی, ك -> ک, ۀ -> هٔ)
- Repairs ZWSP/LRM/RLM mistakenly used as ZWNJ between Persian letters
- Removes stray ZWNJ next to whitespace/punctuation without fusing separate words
- Applies deterministic ZWNJ (نیم‌فاصله) rules (نمی‌، می‌، همی‌، ‌ها، ‌ترین، safe ‌تر، هٔ-suffixes)
- Converts Latin , ; ? to Persian ، ؛ ؟ in Persian text context (never touching Latin script)
- Standardizes ... -> … (preserving longer manuscript lacunae like .....)
- Normalizes spacing around ، ؛ ؟ ! . : « » ( ) [ ] { }
- Strictly verifies line-by-line word-preservation skeletons before accepting any change
- Updates chunk size_bytes in manifest.json and verifies every chunk remains < 400 KB
"""

from __future__ import annotations

import json
import re
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from typing import Any, Dict, List, Tuple

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "public" / "data"

MAX_CHUNK_BYTES = 400_000

PERSIAN_LETTER_CLASS = r"\u0621-\u06cc\u067e\u0686\u0698\u06af\u06a9\u064b-\u065f\u0670"
DIACRITICS_RE = re.compile(r"[\u064b-\u065f\u0670\u06d6-\u06ed]")
HAS_PERSIAN_LETTER_RE = re.compile(r"[\u0621-\u06cc\u067e\u0686\u0698\u06af\u06a9]")

VERB_STEMS_FOR_MI = {
    "باشم", "باشی", "باشد", "باشیم", "باشید", "باشند",
    "بودم", "بودی", "بود", "بودیم", "بودید", "بودند", "بوده",
    "شوم", "شوی", "شود", "شویم", "شوید", "شوند", "شد", "شدم", "شدی", "شدیم", "شدید", "شدند", "شده",
    "کنم", "کنی", "کند", "کنیم", "کنید", "کنند", "کرد", "کردم", "کردی", "کردیم", "کردید", "کردند", "کرده",
    "دارم", "داری", "دارد", "داریم", "دارید", "دارند", "داشت", "داشتم", "داشتی", "داشتیم", "داشتید", "داشتند", "داشته",
    "خواهم", "خواهی", "خواهد", "خواهیم", "خواهید", "خواهند", "خواست", "خواستم", "خواستی", "خواستیم", "خواستید", "خواستند", "خواسته",
    "توانم", "توانی", "تواند", "توانیم", "توانید", "توانند", "توانست", "توانستم", "توانستی", "توانستیم", "توانستید", "توانستند", "توان",
    "باید", "بایست", "شاید", "شایست",
    "دانم", "دانی", "داند", "دانیم", "دانید", "دانند", "دانست", "دانستم", "دانستی", "دانستیم", "دانستید", "دانستند", "دانسته",
    "گویم", "گویی", "گوید", "گوییم", "گویید", "گویند", "گفت", "گفتم", "گفتی", "گفتیم", "گفتید", "گفتند", "گفته",
    "آیم", "آیی", "آید", "آییم", "آیید", "آیند", "آمد", "آمدم", "آمدی", "آمدیم", "آمدید", "آمدند", "آمده",
    "روم", "روی", "رود", "رویم", "روید", "روند", "رفت", "رفتم", "رفتی", "رفتیم", "رفتید", "رفتند", "رفته",
    "بینم", "بینی", "بیند", "بینیم", "بینید", "بینند", "دید", "دیدم", "دیدی", "دیدیم", "دیدید", "دیدند", "دیده",
    "دهم", "دهی", "دهد", "دهیم", "دهید", "دهند", "داد", "دادم", "دادی", "دادیم", "دادید", "دادند", "داده",
    "برم", "بری", "برد", "بریم", "برید", "برند", "بردم", "بردی", "بردیم", "بردید", "بردند", "برده",
    "زنم", "زنی", "زند", "زنیم", "زنید", "زنند", "زد", "زدم", "زدی", "زدیم", "زدید", "زدند", "زده",
    "گیرم", "گیری", "گیرد", "گیریم", "گیرید", "گیرند", "گرفت", "گرفتم", "گرفتی", "گرفتیم", "گرفتید", "گرفتند", "گرفته",
    "مانم", "مانی", "ماند", "مانیم", "مانید", "مانند", "ماندم", "ماندی", "ماندیم", "ماندید", "ماندند", "مانده",
    "کشم", "کشی", "کشد", "کشیم", "کشید", "کشند", "کشیدم", "کشیدی", "کشیدیم", "کشیدید", "کشیدند", "کشیده",
    "سازم", "سازی", "سازد", "سازیم", "سازید", "سازند", "ساخت", "ساختم", "ساختی", "ساختیم", "ساختید", "ساختند", "ساخته",
    "سوزم", "سوزی", "سوزد", "سوزیم", "سوزید", "سوزند", "سوخت", "سوختم", "سوختی", "سوخته",
    "نشینم", "نشینی", "نشیند", "نشینیم", "نشینید", "نشینند", "نشست", "نشستم", "نشستی", "نشستیم", "نشستید", "نشستند", "نشسته",
    "خوانم", "خوانی", "خواند", "خوانیم", "خوانید", "خوانند", "خواندم", "خواندی", "خوانده",
    "نویسم", "نویسی", "نویسد", "نویسیم", "نویسید", "نویسند", "نوشت", "نوشتم", "نوشتی", "نوشته",
    "یابم", "یابی", "یابد", "یابیم", "یابید", "یابند", "یافت", "یافتم", "یافتی", "یافته",
    "آورم", "آوری", "آورد", "آوریم", "آورید", "آورند", "آوردم", "آوردی", "آورده",
    "آرم", "آری", "آرد", "آریم", "آرید", "آرند",
    "اندازم", "اندازی", "اندازد", "اندازیم", "اندازید", "اندازند", "انداخت", "انداخته",
    "بارد", "بارم", "باری", "بارید", "چکد", "چکم", "چکید", "دمد", "دمید", "وزد", "وزید", "تپد", "تپید",
    "خیزد", "خیزم", "خیزی", "خاست", "ریزد", "ریزم", "ریزی", "ریخت", "افتد", "افتم", "افتی", "افتاد",
    "گذرد", "گذرم", "گذری", "گذشت", "گذارد", "گذارم", "گذاری", "گذاشت", "نهد", "نهم", "نهی", "نهاد",
    "رسد", "رسم", "رسی", "رسند", "رسید", "پرسد", "پرسم", "پرسی", "پرسند", "پرسید",
    "ترسد", "ترسم", "ترسی", "ترسند", "ترسید", "نگرد", "نگرم", "نگری", "نگرند", "نگریست",
    "نماید", "نمایم", "نمایی", "نمایند", "نمود", "گشاید", "گشایم", "گشایی", "گشایند", "گشود",
    "سراید", "سرایم", "سرایی", "سرایند", "سرود", "ستاید", "ستایم", "ستایی", "ستایند", "ستود",
    "فزاید", "فزایم", "فزایی", "فزایند", "فزود", "آراید", "آرایم", "آرایی", "آرایند", "آراست",
    "رباید", "ربایم", "ربایی", "ربایند", "ربود", "فرماید", "فرمایم", "فرمایی", "فرمایند", "فرمود",
    "پوید", "پویم", "پویی", "پویند", "جوید", "جویم", "جویی", "جویند", "جست",
    "شوید", "شویم", "شویی", "شویند", "شست", "روید", "رویم", "رویید", "رست",
    "موید", "مویم", "مویید", "گرید", "گریم", "گریی", "گریند", "گریست",
    "خندد", "خندم", "خندی", "خندند", "خندید", "نالد", "نالم", "نالی", "نالند", "نالید",
    "بالد", "بالم", "بالی", "بالند", "بالید", "لرزد", "لرزم", "لرزی", "لرزند", "لرزید",
    "شکند", "شکنم", "شکنی", "شکنند", "شکست", "شکفد", "شکفند", "شکفت",
    "گریزد", "گریزم", "گریزی", "گریزند", "گریخت", "آمیزد", "آمیزم", "آمیزی", "آمیخت",
    "انگیزد", "انگیزم", "انگیزی", "انگیخت", "پرهیزد", "پرهیزم", "پرهیزی", "پرهیزند",
    "سنجد", "سنجم", "سنجی", "سنجند", "سنجید", "رنجد", "رنجم", "رنجی", "رنجند", "رنجید",
    "بندد", "بندم", "بندی", "بندند", "بست", "پیوندد", "پیوندم", "پیوندی", "پیوست",
    "دوزد", "دوزم", "دوزی", "دوخت", "آموزد", "آموزم", "آموزی", "آموخت",
    "افروزد", "افروزم", "افروزی", "افروخت", "اندوزد", "اندوزم", "اندوزی", "اندوخت",
    "فروشد", "فروشم", "فروشی", "فروشند", "فروخت", "تازد", "تازم", "تازی", "تاخت",
    "نازد", "نازم", "نازی", "نازید", "بازد", "بازم", "بازی", "باخت",
    "نوازد", "نوازم", "نوازی", "نواخت", "پردازد", "پردازم", "پردازی", "پرداخت",
    "تراشد", "تراشم", "تراشی", "تراشید", "تابد", "تابم", "تابی", "تابند", "تابید", "تافت",
    "شتابد", "شتابم", "شتابی", "شتابند", "شتافت", "نشاند", "نشانم", "نشانی", "نشاندند",
    "رساند", "رسانم", "رسانی", "رساندند", "گرداند", "گردانم", "گردانی",
    "گردید", "گردد", "گردم", "گردی", "گردند", "گشت", "گشته",
    "شمارد", "شمارم", "شماری", "شمرد", "سپارد", "سپارم", "سپاری", "سپرد",
    "افشاند", "افشانم", "افشانی", "فشاند", "بخشد", "بخشم", "بخشی", "بخشند", "بخشید",
    "ستاند", "ستانم", "ستانی", "ستانند", "ستد", "پندارد", "پندارم", "پنداری", "پنداشت",
    "انگارد", "انگارم", "انگاری", "انگاشت", "شنود", "شنوم", "شنوی", "شنوند", "شنید", "شنیده",
    "بوسد", "بوسم", "بوسی", "بوسند", "بوسید", "بیندیشد", "اندیشد", "اندیشم", "اندیشی", "اندیشند", "اندیشید",
    "چیند", "چینم", "چینی", "چید", "گزیند", "گزینم", "گزینی", "گزید", "آفریند", "آفرینم", "آفرینی", "آفرید",
    "خرم", "خری", "خرد", "خرند", "خرید", "درم", "دری", "درد", "درند", "درید",
    "پوشد", "پوشم", "پوشی", "پوشند", "پوشید", "نوشد", "نوشم", "نوشی", "نوشند", "نوشید",
    "کوشد", "کوشم", "کوشی", "کوشند", "کوشید", "جوشد", "جوشم", "جوشی", "جوشند", "جوشید",
    "کاهد", "کاهم", "کاهی", "کاست", "چرخد", "چرخم", "چرخی", "چرخید", "درخشد", "درخشید",
    "پذیرد", "پذیرم", "پذیری", "پذیرند", "پذیرفت", "فریبد", "فریبم", "فریبی", "فریبند", "فریفت",
    "پسندد", "پسندم", "پسندی", "پسندند", "پسندید", "ایستد", "ایستم", "ایستی", "ایستند", "ایستاد",
    "فرستد", "فرستم", "فرستی", "فرستند", "فرستاد", "شکیبد", "شکیبم", "شکیبی", "شکیبند",
}

NEMI_STOP_FOLLOWERS = {
    "از", "در", "به", "بر", "با", "تا", "که", "را", "و", "یا", "نیز", "هم",
    "این", "آن", "او", "ما", "تو", "من", "چه", "هر", "ای", "چو", "چون",
    "گر", "اگر", "مگر", "ولی", "اما", "زیرا", "چرا", "کجا", "کی",
}

HA_BLOCKED_PREFIXES = {
    "و", "به", "از", "در", "با", "تا", "که", "را", "یا", "ای", "نه", "چه",
    "گر", "ار", "مر", "هم", "بر", "بی", "جز", "مگر", "ولی", "اما", "چو",
    "ها", "های",
}

SAFE_COMPARATIVE_BASES = {
    "بیش", "کم", "به", "بد", "خوب", "خوش", "دوست", "نزدیک", "دور", "سخت",
    "آسان", "روشن", "تاریک", "بلند", "کوتاه", "زیبا", "تازه", "پاک", "ساده",
    "پیش", "پس", "بزرگ", "کوچک", "سبک", "سنگین", "تند", "کند", "گرم", "سرد",
    "تلخ", "شیرین", "دیر", "زود", "صاف", "پنهان", "آشکار", "فراوان", "افزون",
    "فزون", "نیک", "زشت", "درشت", "نرم", "محکم", "استوار", "ناگوار", "سزاوار",
    "پایدار", "نازک", "گران", "ارزان", "پهن", "تنگ", "گسترده", "بالا", "فراتر",
    "پست", "عزیز", "شریف", "لطیف", "کامل", "دقیق", "عمیق", "والا", "برجسته",
}

HEH_EY_BLOCKED_PREV = {"که", "چه", "نه", "سه", "مه", "ده", "ره", "شه", "به", "ته", "زه", "گه"}

VOCATIVE_EY_FOLLOWERS = {
    "دل", "جان", "یار", "دوست", "ساقی", "صبا", "گل", "خدا", "پادشاه", "پادشه",
    "حافظ", "سعدی", "شاهد", "نگار", "صنم", "بت", "خواجه", "زاهد", "صوفی", "شیخ",
    "عاشق", "مطرب", "بلبل", "پیر", "پسر", "برادر", "مونس", "همدم", "کریم", "رحیم",
    "فلک", "چرخ", "دلا", "جانا", "یارا", "ساقیا",
}

# Precompiled regexes
RE_ALEF_MAKSURA = re.compile(r"\u0649(?!\u0670)")
RE_WEIRD_SPACES = re.compile(r"[\u00a0\u2000-\u200a\u202f\u205f\u3000\t]+")
RE_FAKE_ZWNJ = re.compile(rf"([{PERSIAN_LETTER_CLASS}])[\u200b\u200e\u200f]([{PERSIAN_LETTER_CLASS}])")
RE_INVISIBLE_CTRL = re.compile(r"[\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]")
RE_MULTI_ZWNJ = re.compile(r"\u200c+")
RE_SPACE_BEFORE_ZWNJ = re.compile(r"\s+\u200c+")
RE_ZWNJ_BEFORE_SPACE = re.compile(r"([^\s\u200c]+(?:\u200c[^\s\u200c]+)*)\u200c+\s+(\S+)")
RE_KEEP_PREFIX = re.compile(r"(?:^|[\s«(\"'\[\\u200c])(?:ن?می|همی|بی)$".replace("\\u200c", "\u200c"))
RE_KEEP_SUFFIX = re.compile(
    r"^(?:ها(?:ی(?:م|ت|ش|مان|تان|شان|ی)?|ست|م|ت|ش)?|ترین(?:ها(?:ی(?:ی|ش|م|ت|مان|تان|شان)?)?|ش|م|ت)?|ام|ای|ایم|اید|اند)$"
)
RE_TER_SUFFIX = re.compile(r"^تر(?:ی|ین|ش|م|ت|یم|ید|ند|اند|ها|های)?$")
RE_MULTI_SPACE = re.compile(r" {2,}")

RE_NEMI = re.compile(r"(?<![^\s«(\"'\[])نمی (?=([\u0621-\u06cc\u067e\u0686\u0698\u06af\u06a9\u064b-\u065f\u0670]{2,}))")
RE_MI = re.compile(r"(?<![^\s«(\"'\[])(همی|می) (?=([\u0621-\u06cc\u067e\u0686\u0698\u06af\u06a9\u064b-\u065f\u0670]{2,}))")
RE_HA = re.compile(
    r"([\u0621-\u06cc\u067e\u0686\u0698\u06af\u06a9\u064b-\u065f\u0670]{2,}) "
    r"(ها(?:ی(?:م|ت|ش|مان|تان|شان|ی)?|ست|م|ت|ش)?)(?=$|[\s.,،؛:؟!«»\"')\]}])(?!\s+و\s+هو)"
)
RE_TARIN = re.compile(
    r"([\u0621-\u06cc\u067e\u0686\u0698\u06af\u06a9\u064b-\u065f\u0670]{2,}) "
    r"(ترین(?:ها(?:ی(?:ی|ش|م|ت|مان|تان|شان)?)?|ش|م|ت)?)(?=$|[\s.,،؛:؟!«»\"')\]}])"
)
RE_TAR = re.compile(
    r"([\u0621-\u06cc\u067e\u0686\u0698\u06af\u06a9\u064b-\u065f\u0670]{2,}) "
    r"(تر(?:ی|ین|ش|م|ت|یم|ید|ند|اند|ها|های)?)(?=$|[\s.,،؛:؟!«»\"')\]}])"
)
RE_HEH_VERB = re.compile(
    r"([\u0621-\u06cc\u067e\u0686\u0698\u06af\u06a9\u064b-\u065f\u0670]{2,}ه[\u064b-\u065f\u0670]*) "
    r"(ام|ایم|اید|اند)(?=$|[\s.,،؛:؟!«»\"')\]}])"
)
RE_HEH_EY = re.compile(
    r"([\u0621-\u06cc\u067e\u0686\u0698\u06af\u06a9\u064b-\u065f\u0670]{2,}ه[\u064b-\u065f\u0670]*) "
    r"ای(?=$|[\s.,،؛:؟!«»\"')\]}])(?=(?:\s+([^\s.,،؛:؟!«»\"')\]}]+))?)"
)

RE_EDGE_ZWNJ = re.compile(r"^\u200c+|\u200c+$")
RE_PUNCT_AFTER_ZWNJ = re.compile(r"([.,،؛:؟!«»\"'()\[\]{}\-—–…])\u200c+")
RE_ZWNJ_BEFORE_PUNCT = re.compile(r"\u200c+([.,،؛:؟!«»\"'()\[\]{}\-—–…])")

RE_LATIN_COMMA = re.compile(r"(?<![A-Za-z0-9]),(?![A-Za-z0-9])")
RE_LATIN_SEMI = re.compile(r"(?<![A-Za-z]);(?![A-Za-z])")
RE_LATIN_QMARK = re.compile(r"(?<![A-Za-z])\?(?![A-Za-z])")
RE_ELLIPSIS = re.compile(r"(?<!\.)\.\.\.(?!\.)")

RE_SPACE_BEFORE_PUNCT = re.compile(r" +([،؛؟!])")
RE_SPACE_BEFORE_DOT = re.compile(r" +(\.(?!\.))")
RE_SPACE_BEFORE_COLON = re.compile(r" +(:)")
RE_SPACE_BEFORE_CLOSE = re.compile(r" +([»)\]}])")
RE_SPACE_AFTER_OPEN = re.compile(r"([«(\[{]) +")
RE_NO_SPACE_AFTER_PUNCT = re.compile(r"([،؛؟!])([^\s،؛؟!.»)\]}\"'…])")
RE_NO_SPACE_AFTER_COLON = re.compile(r":([^\s\d۰-۹/،؛؟!.»)\]}\"'])")
RE_NO_SPACE_AFTER_DOT = re.compile(r"([^\d۰-۹.])\.([\u0621-\u06cc\u067e\u0686\u0698\u06af\u06a9«(\[])")
RE_SPACE_BEFORE_OPEN_GUIL = re.compile(r"([^\s(\[{«])«")
RE_SPACE_AFTER_CLOSE_GUIL = re.compile(r"»([^\s.,،؛:؟!)\]}»])")
RE_SPACE_BEFORE_OPEN_PAREN = re.compile(r"([\u0621-\u06cc\u067e\u0686\u0698\u06af\u06a9۰-۹،؛:.؟!»])\(")
RE_SPACE_AFTER_CLOSE_PAREN = re.compile(r"\)([\u0621-\u06cc\u067e\u0686\u0698\u06af\u06a9۰-۹«(])")

RE_SKELETON_STRIP_WS = re.compile(r"[\s\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]+")
RE_SKELETON_STRIP_PUNCT = re.compile(r"[.,;،؛:?؟!«»\"'()\[\]{}\-—–…·•*\\/|]+")


def strip_diacritics(word: str) -> str:
    return DIACRITICS_RE.sub("", word)


def skeleton(text: str) -> str:
    s = text.replace("\u064a", "ی").replace("\u0643", "ک")
    s = RE_ALEF_MAKSURA.sub("ی", s).replace("\u06c0", "ه\u0654")
    s = RE_SKELETON_STRIP_WS.sub("", s)
    s = RE_SKELETON_STRIP_PUNCT.sub("", s)
    return s


def normalize_line(raw: str) -> str:
    if not raw:
        return raw
    out = raw
    if "\u064a" in out:
        out = out.replace("\u064a", "ی")
    if "\u0643" in out:
        out = out.replace("\u0643", "ک")
    if "\u0649" in out:
        out = RE_ALEF_MAKSURA.sub("ی", out)
    if "\u06c0" in out:
        out = out.replace("\u06c0", "ه\u0654")
    out = RE_WEIRD_SPACES.sub(" ", out)
    if "\u200b" in out or "\u200e" in out or "\u200f" in out:
        out = RE_FAKE_ZWNJ.sub("\\1\u200c\\2", out)
    out = RE_INVISIBLE_CTRL.sub("", out)
    if "\u200c" in out:
        out = RE_MULTI_ZWNJ.sub("\u200c", out)
        out = RE_SPACE_BEFORE_ZWNJ.sub(" ", out)

        def _fix_zwnj_space(m: re.Match[str]) -> str:
            before, after = m.group(1), m.group(2)
            bare_after = strip_diacritics(after).rstrip(".,،؛:؟!«»\"')]}")
            bare_before = strip_diacritics(before).lstrip("«(\"'[")
            if (
                RE_KEEP_PREFIX.search(before)
                or RE_KEEP_SUFFIX.match(bare_after)
                or (RE_TER_SUFFIX.match(bare_after) and bare_before in SAFE_COMPARATIVE_BASES)
            ):
                return f"{before}\u200c{after}"
            return f"{before} {after}"

        out = RE_ZWNJ_BEFORE_SPACE.sub(_fix_zwnj_space, out)
    if "  " in out:
        out = RE_MULTI_SPACE.sub(" ", out)
    out = out.strip()

    # ZWNJ pass (guarded by fast C-level substring checks)
    if "نمی " in out:
        out = RE_NEMI.sub(
            lambda m: m.group(0)
            if strip_diacritics(m.group(1)) in NEMI_STOP_FOLLOWERS
            else "نمی\u200c",
            out,
        )
    if "می " in out:
        out = RE_MI.sub(
            lambda m: m.group(0)
            if strip_diacritics(m.group(2)) not in VERB_STEMS_FOR_MI
            else f"{m.group(1)}\u200c",
            out,
        )
    if " ها" in out:
        out = RE_HA.sub(
            lambda m: m.group(0)
            if (strip_diacritics(m.group(1)) in HA_BLOCKED_PREFIXES or len(strip_diacritics(m.group(1))) < 2)
            else f"{m.group(1)}\u200c{m.group(2)}",
            out,
        )
    if " ترین" in out:
        out = RE_TARIN.sub(
            lambda m: m.group(0)
            if strip_diacritics(m.group(1)) in HA_BLOCKED_PREFIXES
            else f"{m.group(1)}\u200c{m.group(2)}",
            out,
        )
    if " تر" in out:
        out = RE_TAR.sub(
            lambda m: m.group(0)
            if strip_diacritics(m.group(1)) not in SAFE_COMPARATIVE_BASES
            else f"{m.group(1)}\u200c{m.group(2)}",
            out,
        )
    if " ا" in out:
        out = RE_HEH_VERB.sub(
            lambda m: m.group(0)
            if (len(strip_diacritics(m.group(1))) < 3 or strip_diacritics(m.group(1)) in HEH_EY_BLOCKED_PREV)
            else f"{m.group(1)}\u200c{m.group(2)}",
            out,
        )
        out = RE_HEH_EY.sub(
            lambda m: m.group(0)
            if (
                len(strip_diacritics(m.group(1))) < 3
                or strip_diacritics(m.group(1)) in HEH_EY_BLOCKED_PREV
                or (m.group(2) and strip_diacritics(m.group(2)) in VOCATIVE_EY_FOLLOWERS)
            )
            else f"{m.group(1)}\u200cای",
            out,
        )

    if "\u200c" in out:
        out = RE_EDGE_ZWNJ.sub("", out)
        out = RE_PUNCT_AFTER_ZWNJ.sub(r"\1", out)
        out = RE_ZWNJ_BEFORE_PUNCT.sub(r"\1", out)

    # Punctuation & spacing pass
    if ("," in out or ";" in out or "?" in out) and HAS_PERSIAN_LETTER_RE.search(out):
        out = RE_LATIN_COMMA.sub("،", out)
        out = RE_LATIN_SEMI.sub("؛", out)
        out = RE_LATIN_QMARK.sub("؟", out)

    if "..." in out:
        out = RE_ELLIPSIS.sub("…", out)
    if "،" in out or "؛" in out or "؟" in out or "!" in out:
        out = RE_SPACE_BEFORE_PUNCT.sub(r"\1", out)
        out = RE_NO_SPACE_AFTER_PUNCT.sub(r"\1 \2", out)
    if "." in out:
        out = RE_SPACE_BEFORE_DOT.sub(r"\1", out)
        out = RE_NO_SPACE_AFTER_DOT.sub(r"\1. \2", out)
    if ":" in out:
        out = RE_SPACE_BEFORE_COLON.sub(r"\1", out)
        out = RE_NO_SPACE_AFTER_COLON.sub(r": \1", out)
    if "»" in out or ")" in out or "]" in out or "}" in out:
        out = RE_SPACE_BEFORE_CLOSE.sub(r"\1", out)
    if "«" in out or "(" in out or "[" in out or "{" in out:
        out = RE_SPACE_AFTER_OPEN.sub(r"\1", out)
    if "«" in out:
        out = RE_SPACE_BEFORE_OPEN_GUIL.sub(r"\1 «", out)
    if "»" in out:
        out = RE_SPACE_AFTER_CLOSE_GUIL.sub(r"» \1", out)
    if "(" in out:
        out = RE_SPACE_BEFORE_OPEN_PAREN.sub(r"\1 (", out)
    if ")" in out:
        out = RE_SPACE_AFTER_CLOSE_PAREN.sub(r") \1", out)
    if "  " in out:
        out = RE_MULTI_SPACE.sub(" ", out)
    out = out.strip()

    if out != raw and skeleton(raw) != skeleton(out):
        return raw
    return out


def normalize_text(raw: str) -> Tuple[str, bool]:
    if not raw:
        return raw, False
    lines = raw.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    out_lines = [normalize_line(line) for line in lines]
    out = "\n".join(out_lines)
    if skeleton(raw) != skeleton(out):
        return raw, False
    return out, (out != raw)


def _process_poet_file(path_str: str) -> Tuple[str, int, int, int]:
    p = Path(path_str)
    data = json.loads(p.read_text("utf-8"))
    poems = data if isinstance(data, list) else data.get("poems", [])
    changed_lines = 0
    changed_titles = 0

    for poem in poems:
        title = poem.get("title")
        if title:
            new_title, ch = normalize_text(title)
            if ch:
                poem["title"] = new_title
                changed_titles += 1
        couplets = poem.get("couplets", [])
        for couplet in couplets:
            for idx in range(len(couplet)):
                line = couplet[idx]
                if line:
                    new_line, ch = normalize_text(line)
                    if ch:
                        couplet[idx] = new_line
                        changed_lines += 1

    if changed_lines or changed_titles:
        encoded = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        p.write_bytes(encoded)
        return (path_str, changed_lines, changed_titles, len(encoded))
    return (path_str, 0, 0, p.stat().st_size)


def main() -> None:
    t0 = time.time()
    poet_files = sorted(
        str(p) for p in (DATA_DIR / "poets").rglob("*.json") if p.name != "bio.json"
    )
    print(f"Normalizing {len(poet_files)} poet book chunk files...", flush=True)

    total_lines = 0
    total_titles = 0
    modified_files = 0
    size_map: Dict[str, int] = {}
    oversize_files: List[Tuple[str, int]] = []

    with ProcessPoolExecutor() as pool:
        for idx, (path_str, ch_lines, ch_titles, byte_len) in enumerate(
            pool.map(_process_poet_file, poet_files, chunksize=10), 1
        ):
            rel = Path(path_str).relative_to(DATA_DIR).as_posix()
            size_map[rel] = byte_len
            if ch_lines or ch_titles:
                modified_files += 1
                total_lines += ch_lines
                total_titles += ch_titles
            if byte_len > MAX_CHUNK_BYTES:
                oversize_files.append((rel, byte_len))
            if idx % 300 == 0:
                print(f"  Progress: {idx}/{len(poet_files)} files ({time.time() - t0:.1f}s)", flush=True)

    print(
        f"Poets done in {time.time() - t0:.1f}s: "
        f"{modified_files} files modified, {total_titles:,} titles, {total_lines:,} hemistichs/lines normalized.",
        flush=True,
    )
    if oversize_files:
        print(f"WARNING: {len(oversize_files)} files > {MAX_CHUNK_BYTES} bytes: {oversize_files[:10]}", flush=True)

    # Normalize moshaereh/*.json
    mosh_files = sorted((DATA_DIR / "moshaereh").glob("*.json"))
    mosh_changed = 0
    mosh_size_map: Dict[str, int] = {}
    for mf in mosh_files:
        payload = json.loads(mf.read_text("utf-8"))
        changed = False
        for direction in ("starts_with", "ends_with"):
            for entry in payload.get(direction, []):
                for key in ("m1", "m2"):
                    val = entry.get(key)
                    if val:
                        new_val, ch = normalize_text(val)
                        if ch:
                            entry[key] = new_val
                            changed = True
                            mosh_changed += 1
        if changed:
            encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            mf.write_bytes(encoded)
            mosh_size_map[f"moshaereh/{mf.name}"] = len(encoded)
    print(f"Moshaereh normalized: {mosh_changed:,} lines across {len(mosh_files)} files.", flush=True)

    # Normalize themes.json
    themes_path = DATA_DIR / "themes.json"
    if themes_path.exists():
        themes_data = json.loads(themes_path.read_text("utf-8"))
        themes_changed = 0
        for theme in themes_data.get("themes", []):
            for sample in theme.get("samples", []):
                for key in ("t", "b"):
                    val = sample.get(key)
                    if val:
                        new_val, ch = normalize_text(val)
                        if ch:
                            sample[key] = new_val
                            themes_changed += 1
        if themes_changed:
            themes_path.write_bytes(
                json.dumps(themes_data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            )
        print(f"themes.json normalized: {themes_changed:,} sample fields.", flush=True)

    # Normalize glossary_core.json
    glossary_path = DATA_DIR / "glossary_core.json"
    if glossary_path.exists():
        glossary_data = json.loads(glossary_path.read_text("utf-8"))
        gl_changed = 0
        for entry in glossary_data.get("entries", []):
            for key in ("meaning", "literary_sense"):
                val = entry.get(key)
                if val:
                    new_val, ch = normalize_text(val)
                    if ch:
                        entry[key] = new_val
                        gl_changed += 1
        if gl_changed:
            glossary_path.write_bytes(
                json.dumps(glossary_data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            )
        print(f"glossary_core.json normalized: {gl_changed:,} fields.", flush=True)

    # Normalize manifest.json (poet names, bios, book titles, and update chunk/moshaereh size_bytes)
    manifest_path = DATA_DIR / "manifest.json"
    if manifest_path.exists():
        manifest = json.loads(manifest_path.read_text("utf-8"))
        mf_changed = 0
        for poet in manifest.get("poets", []):
            for key in ("name", "bio_short", "era"):
                val = poet.get(key)
                if val:
                    new_val, ch = normalize_text(val)
                    if ch:
                        poet[key] = new_val
                        mf_changed += 1
            for book in poet.get("books", []):
                bt = book.get("title")
                if bt:
                    new_bt, ch = normalize_text(bt)
                    if ch:
                        book["title"] = new_bt
                        mf_changed += 1
                for ch_meta in book.get("chunks", []):
                    rel = ch_meta.get("file", "")
                    if rel in size_map:
                        ch_meta["size_bytes"] = size_map[rel]
        for letter_meta in manifest.get("moshaereh_letters", {}).values():
            rel = letter_meta.get("file", "")
            if rel in mosh_size_map:
                letter_meta["size_bytes"] = mosh_size_map[rel]

        manifest_path.write_bytes(
            json.dumps(manifest, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        )
        print(f"manifest.json updated ({mf_changed} text fields normalized, sizes synced).", flush=True)

    # Normalize poets/*/bio.json
    bio_files = sorted((DATA_DIR / "poets").rglob("bio.json"))
    bio_changed = 0
    for bf in bio_files:
        bdata = json.loads(bf.read_text("utf-8"))
        bval = bdata.get("bio")
        if bval:
            new_bval, ch = normalize_text(bval)
            if ch:
                bdata["bio"] = new_bval
                bf.write_bytes(
                    json.dumps(bdata, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
                )
                bio_changed += 1
    print(f"bio.json files checked: {len(bio_files)} ({bio_changed} normalized).", flush=True)

    # Clean stray invisible chars (\u200b, \u200e, \u200f) in search shards
    search_files = sorted((DATA_DIR / "search").glob("*.json"))
    search_changed = 0
    for sf in search_files:
        if sf.name.startswith("meta_index"):
            continue
        raw_txt = sf.read_text("utf-8")
        if "\u200b" in raw_txt or "\u200e" in raw_txt or "\u200f" in raw_txt:
            cleaned_txt = RE_FAKE_ZWNJ.sub("\\1\u200c\\2", raw_txt)
            cleaned_txt = RE_INVISIBLE_CTRL.sub("", cleaned_txt)
            cleaned_txt = RE_MULTI_ZWNJ.sub("\u200c", cleaned_txt)
            if cleaned_txt != raw_txt:
                sf.write_text(cleaned_txt, encoding="utf-8")
                search_changed += 1
    print(f"search shards cleaned: {search_changed} files updated.", flush=True)

    print(f"All done in {time.time() - t0:.1f}s!", flush=True)


if __name__ == "__main__":
    main()
