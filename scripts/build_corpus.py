#!/usr/bin/env python3
"""
Phase 1 Static Data ETL Pipeline for the Persian Poetry Web Application.

Reads all Ganjoor-formatted .epub files from ./raw_epubs/ and builds a
deterministic, sharded, GitHub-Pages-ready static JSON database in ./public/data/:
  - manifest.json
  - poets/{poet_slug}/{book_slug}[_partN].json   (each chunk strictly < 400 KB)
  - moshaereh/{letter}.json                      (first & last letter indexes)
  - themes.json                                  (8-theme classical lexicon + stats)
  - search/global_index[_partN].json             (titles + opening couplets)
  - search/{poet_slug}[_partN].json              (normalized full-text search shards)
"""

from __future__ import annotations

import json
import os
import re
import shutil
import statistics
import sys
import warnings
import zipfile
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple
from xml.etree import ElementTree as ET

from bs4 import BeautifulSoup, XMLParsedAsHTMLWarning

# Ensure local scripts directory is importable regardless of cwd
SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from prosody_engine import estimate_meter
from reclassify_themes import WEIGHTED_THEMES, classify_poem_themes

warnings.filterwarnings("ignore", category=XMLParsedAsHTMLWarning)

ROOT_DIR = SCRIPT_DIR.parent
RAW_EPUBS_DIR = ROOT_DIR / "raw_epubs"
OUTPUT_DATA_DIR = ROOT_DIR / "public" / "data"

# Keep every sharded JSON comfortably under 400 KB (UTF-8 bytes)
MAX_CHUNK_BYTES = 370_000
MAX_MOSHAEREH_PER_DIRECTION = 2000

# ---------------------------------------------------------------------------
# Persian Text Normalization (Dual Storage)
# ---------------------------------------------------------------------------

DIACRITICS_RE = re.compile(r"[\u064b-\u065f\u0670\u06d6-\u06ed\u0640]")
WHITESPACE_RE = re.compile(r"[ \t\r\f\v]+")
EDGE_PUNCT_RE = re.compile(r"^[\s\u200c\u200d\u200f\u200e.,،؛:؟!«»\"'()\[\]{}\-—–…□*•·]+|[\s\u200c\u200d\u200f\u200e.,،؛:؟!«»\"'()\[\]{}\-—–…□*•·]+$")
SEARCH_PUNCT_RE = re.compile(r"[.,،؛:؟!«»\"'()\[\]{}\-—–…□*•·/\\]+")
PERSIAN_LETTERS = set("ابپتثجچحخدذرزژسشصضطظعغفقکگلمنوهی")
ARABIC_TO_PERSIAN_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩", "0123456789")
PERSIAN_TO_ASCII_DIGITS = str.maketrans("۰۱۲۳۴۵۶۷۸۹", "0123456789")


def clean_display_text(text: str) -> str:
    """Preserve original Persian punctuation & diacritics while cleaning layout noise."""
    t = text.replace("\xa0", " ").replace("\ufeff", "")
    t = WHITESPACE_RE.sub(" ", t).strip()
    return t


def normalize_persian(text: str, unify_alef: bool = True) -> str:
    """
    Normalize Persian text for search, rhyme detection, and indexing:
      - ي/ى/ئ -> ی, ك -> ک, ة/ۀ -> ه, ؤ -> و
      - أ/إ/آ -> ا (when unify_alef=True)
      - Strip diacritics (اعراب) and tatweel (ـ)
      - Normalize ZWNJ (نیم‌فاصله) around whitespace
    """
    t = text.replace("\xa0", " ").replace("\ufeff", "")
    t = DIACRITICS_RE.sub("", t)
    t = (
        t.replace("ي", "ی")
        .replace("ى", "ی")
        .replace("ئ", "ی")
        .replace("ك", "ک")
        .replace("ة", "ه")
        .replace("ۀ", "ه")
        .replace("ؤ", "و")
    )
    if unify_alef:
        t = t.replace("آ", "ا").replace("أ", "ا").replace("إ", "ا").replace("ٱ", "ا")
    else:
        t = t.replace("أ", "ا").replace("إ", "ا").replace("ٱ", "ا")
    # Normalize ZWNJ sequences
    t = re.sub(r"\u200c+", "\u200c", t)
    t = re.sub(r"\s*\u200c\s*", "\u200c", t)
    t = SEARCH_PUNCT_RE.sub(" ", t)
    t = WHITESPACE_RE.sub(" ", t).strip()
    return t


def moshaereh_first_letter(text: str) -> Optional[str]:
    """Return normalized Persian starting letter for Mosha'ereh rules."""
    cleaned = normalize_persian(EDGE_PUNCT_RE.sub("", text), unify_alef=True)
    for ch in cleaned:
        if ch in PERSIAN_LETTERS:
            return ch
    return None


def moshaereh_last_letter(text: str) -> Optional[str]:
    """Return normalized Persian ending letter for Mosha'ereh rules."""
    cleaned = normalize_persian(EDGE_PUNCT_RE.sub("", text), unify_alef=True)
    for ch in reversed(cleaned):
        if ch in PERSIAN_LETTERS:
            return ch
    return None


# ---------------------------------------------------------------------------
# Poet Metadata & Era Catalog
# ---------------------------------------------------------------------------

POET_ERA_MAP: Dict[str, str] = {
    "roodaki": "قرن ۴ هجری (سامانی)",
    "ferdousi": "قرن ۴ و ۵ هجری (سامانی - غزنوی)",
    "babataher": "قرن ۵ هجری",
    "khayyam": "قرن ۵ و ۶ هجری (سلجوقی)",
    "sanaee": "قرن ۵ و ۶ هجری (غزنوی)",
    "anvari": "قرن ۶ هجری (سلجوقی)",
    "khaghani": "قرن ۶ هجری",
    "nezami": "قرن ۶ هجری (سبک آذربایجانی)",
    "attar": "قرن ۶ و ۷ هجری",
    "moulavi": "قرن ۷ هجری (سبک عراقی)",
    "saadi": "قرن ۷ هجری (سبک عراقی)",
    "khosro": "قرن ۷ و ۸ هجری",
    "nezari": "قرن ۷ و ۸ هجری",
    "shabestari": "قرن ۷ و ۸ هجری",
    "khajoo": "قرن ۸ هجری (سبک عراقی)",
    "obeyd": "قرن ۸ هجری",
    "hafez": "قرن ۸ هجری (سبک عراقی)",
    "jami": "قرن ۹ هجری (تیموری)",
    "helali": "قرن ۹ و ۱۰ هجری",
    "ahli": "قرن ۹ و ۱۰ هجری",
    "vahshi": "قرن ۱۰ هجری (مکتب وقوع)",
    "bahaee": "قرن ۱۰ و ۱۱ هجری (صفوی)",
    "taleb": "قرن ۱۱ هجری (سبک هندی)",
    "fasihi": "قرن ۱۱ هجری (سبک هندی)",
    "salim": "قرن ۱۱ هجری (سبک هندی)",
    "saeb": "قرن ۱۱ هجری (سبک هندی)",
    "bidel": "قرن ۱۱ و ۱۲ هجری (سبک هندی)",
    "hazin": "قرن ۱۲ هجری",
    "forooghi": "قرن ۱۳ هجری (بازگشت ادبی)",
    "ghaani": "قرن ۱۳ هجری (بازگشت ادبی)",
    "bahar": "قرن ۱۴ (مشروطه و معاصر)",
    "iqbal": "قرن ۱۴ (معاصر)",
    "nima-ivshij": "قرن ۱۴ (معاصر - نیمایی)",
    "parvin": "قرن ۱۴ (معاصر)",
    "sadgh-hdait": "قرن ۱۴ (معاصر - نثر)",
    "shahriar": "قرن ۱۴ (معاصر)",
    "amam-khmini": "قرن ۱۴ (معاصر)",
    "ahmd-shamlv": "قرن ۱۴ (معاصر - سپید)",
    "fridvn-mshiri": "قرن ۱۴ (معاصر)",
    "saih": "قرن ۱۴ (معاصر)",
    "mhdi-akhvan-sals": "قرن ۱۴ (معاصر - نیمایی)",
    "shrab-sphri": "قرن ۱۴ (معاصر - نو)",
    "frvgh-frkhzad": "قرن ۱۴ (معاصر - نو)",
    "mhmdrza-shfiei-kdkni": "قرن ۱۴ (معاصر)",
    "mhmdeli-bhmni": "قرن ۱۴ (معاصر)",
    "fazl-nzri": "قرن ۱۴ (معاصر)",
    "shiva-frazmnd": "قرن ۱۴ (معاصر)",
}

MODERN_FREE_VERSE_POETS = {
    "ahmd-shamlv", "frvgh-frkhzad", "nima-ivshij", "shrab-sphri",
    "mhdi-akhvan-sals", "fridvn-mshiri", "shiva-frazmnd",
}
PROSE_POETS = {"sadgh-hdait"}


# ---------------------------------------------------------------------------
# Extensible 8-Theme Persian Classical Poetry Lexicon
# ---------------------------------------------------------------------------

THEMES_LEXICON: List[Dict[str, Any]] = [
    {
        "id": "eshgh-vesal",
        "name": "عشق و وصال",
        "keywords": [
            "عشق", "عاشق", "معشوق", "وصال", "وصل", "یار", "دلبر", "دلدار", "نگار",
            "بوسه", "آغوش", "کنار", "زلف", "گیسو", "لب", "رخ", "رخسار", "چشم",
            "مژگان", "ابرو", "جمال", "حسن", "مهر", "محبت", "شوق", "شیفته", "شیدا",
            "دوست", "صنم", "بت", "شاهد", "مونس", "همدم", "خلوت", "کام", "مراد",
        ],
    },
    {
        "id": "feragh-hasrat",
        "name": "فراق و حسرت",
        "keywords": [
            "فراق", "هجر", "هجران", "جدایی", "دوری", "حسرت", "غم", "اندوه", "درد",
            "داغ", "ناله", "فغان", "آه", "اشک", "گریه", "ماتم", "سوگ", "افسوس",
            "دریغ", "انتظار", "غریب", "غربت", "تنهایی", "بیکس", "خسته", "شکسته",
            "سوز", "گداز", "پریشان", "سرگردان", "بیقرار", "محنت", "ملال",
        ],
    },
    {
        "id": "erfan-soluk",
        "name": "عرفان و سلوک",
        "keywords": [
            "عرفان", "عارف", "صوفی", "درویش", "قلندر", "پیر", "مرشد", "طریقت",
            "حقیقت", "شریعت", "سلوک", "سالک", "فنا", "بقا", "توحید", "وحدت",
            "حق", "خدا", "الهی", "رب", "جانان", "روح", "نفس", "ذکر", "سماع",
            "خرقه", "خانقاه", "معرفت", "اسرار", "غیب", "شهود", "نور", "تجلی",
            "عقل", "کشف", "مناجات", "تسبیح", "سجده", "محراب", "کعبه", "دیر",
        ],
    },
    {
        "id": "mey-saghi",
        "name": "می و ساقی",
        "keywords": [
            "می", "شراب", "باده", "ساقی", "جام", "قدح", "ساغر", "پیاله", "سبو",
            "خم", "خمره", "میخانه", "میکده", "خرابات", "مغان", "مست", "مستی",
            "مخمور", "خمار", "رند", "رندی", "مطرب", "چنگ", "دف", "نی", "بزم",
            "مجلس", "صراحی", "جرعه", "دردی", "لعل", "ارغوانی", "نشاط", "طرب",
        ],
    },
    {
        "id": "tabiat-bahar",
        "name": "طبیعت و بهار",
        "keywords": [
            "بهار", "گل", "گلستان", "گلشن", "باغ", "بستان", "چمن", "لاله", "نرگس",
            "بنفشه", "سوسن", "سنبل", "نسترن", "یاسمن", "سرو", "شمشاد", "صنوبر",
            "بلبل", "هزار", "قمری", "نسیم", "صبا", "باد", "ابر", "باران", "شبنم",
            "رود", "جوی", "دریا", "کوه", "دشت", "صحرا", "خورشید", "ماه", "ستاره",
            "صبح", "سحر", "سپیده", "خزان", "پاییز", "زمستان", "برف", "نوروز",
        ],
    },
    {
        "id": "pand-hekmat",
        "name": "پند و حکمت",
        "keywords": [
            "پند", "نصیحت", "حکمت", "حکیم", "خرد", "دانش", "علم", "ادب", "هنر",
            "نیک", "نیکی", "بد", "بدی", "عدل", "انصاف", "ظلم", "ستم", "قناعت",
            "صبر", "شکیب", "تواضع", "کبر", "حرص", "آز", "طمع", "بخشش", "کرم",
            "سخاوت", "مروت", "جوانمردی", "راستی", "دروغ", "عبرت", "تجربه", "تأمل",
            "تدبیر", "همت", "کوشش", "تلاش", "آبرو", "نام", "ننگ", "پرهیز", "تقوا",
        ],
    },
    {
        "id": "hamaseh-pahlevani",
        "name": "حماسه و پهلوانی",
        "keywords": [
            "رستم", "سهراب", "سیاوش", "اسفندیار", "کیخسرو", "کاووس", "فریدون",
            "ضحاک", "افراسیاب", "ایران", "توران", "شاه", "پادشاه", "سپاه", "لشکر",
            "سوار", "پهلوان", "یل", "گرد", "دلیر", "شیر", "رزم", "نبرد", "جنگ",
            "میدان", "شمشیر", "تیغ", "خنجر", "نیزه", "تیر", "کمان", "گرز", "سپر",
            "زره", "خفتان", "خود", "رخش", "اسب", "تاج", "تخت", "درفش", "پیروز",
        ],
    },
    {
        "id": "shekayat-ruzegar",
        "name": "شکایت از روزگار",
        "keywords": [
            "روزگار", "زمانه", "چرخ", "فلک", "سپهر", "گردون", "دوران", "دهر",
            "بخت", "طالع", "تقدیر", "قضا", "قدر", "جفا", "ستم", "بیداد", "بیوفا",
            "بیوفایی", "فریب", "نیرنگ", "دون", "ناکسان", "حسود", "رقیب", "دشمن",
            "بدخواه", "فتنه", "آشوب", "بلا", "آفت", "محنت", "شکایت", "گله",
            "مرگ", "اجل", "فانی", "بیبقا", "زوال", "گذران",
        ],
    },
]

# Pre-normalize keyword sets for fast O(1) lookup
THEME_KEYWORD_SETS: List[Tuple[str, str, set]] = [
    (
        t["id"],
        t["name"],
        {normalize_persian(kw, unify_alef=True) for kw in t["keywords"]},
    )
    for t in THEMES_LEXICON
]


def classify_themes(norm_full_text: str) -> List[str]:
    """Score normalized poem text against the 8-theme lexicon and return top 1–2 theme names."""
    tokens = norm_full_text.split()
    if not tokens:
        return []
    token_counts = Counter(tokens)
    scores: List[Tuple[int, str]] = []
    for _tid, tname, kw_set in THEME_KEYWORD_SETS:
        score = 0
        for tok, cnt in token_counts.items():
            if tok in kw_set:
                score += cnt
        if score >= 2:
            scores.append((score, tname))
    scores.sort(key=lambda x: (-x[0], x[1]))
    return [name for _, name in scores[:2]]


# ---------------------------------------------------------------------------
# Form Detection & Rhyme / Radif Extractor
# ---------------------------------------------------------------------------

def detect_poem_form(
    poet_slug: str,
    book_title: str,
    poem_title: str,
    couplets: Sequence[Sequence[str]],
) -> str:
    """Detect classical/modern poetic form from book title, poem title, and structure."""
    if poet_slug in PROSE_POETS:
        return "نثر"

    combined = normalize_persian(f"{book_title} {poem_title}", unify_alef=True)
    if "گلستان" in combined and any(len(c[0]) > 110 for c in couplets[:5]):
        return "نثر"
    if "غزل" in combined:
        return "غزل"
    if "رباعی" in combined or "رباعیات" in combined:
        return "رباعی"
    if "دوبیتی" in combined:
        return "رباعی"
    if "قصیده" in combined or "قصاید" in combined or "قصائد" in combined:
        return "قصیده"
    if "قطعه" in combined or "قطعات" in combined or "مقطعات" in combined:
        return "قطعه"
    if "مثنوی" in combined or "شاهنامه" in combined or "بوستان" in combined or "منطق" in combined or "خسرو" in combined or "لیلی" in combined or "مخزن" in combined or "هفت پیکر" in combined or "اسکندرنامه" in combined or "حدیقه" in combined:
        return "مثنوی"
    if "ترجیع" in combined or "ترکیب" in combined or "مسمط" in combined or "مخمس" in combined:
        return "قصیده"

    if poet_slug in MODERN_FREE_VERSE_POETS:
        if "سپید" in combined or any(not c[1] for c in couplets):
            return "شعر نو"
        lines = [m for c in couplets for m in c if m]
        if len(lines) >= 4:
            lens = [len(ln) for ln in lines]
            ratio = max(lens) / max(1, min(lens))
            stdev = statistics.pstdev(lens)
            if ratio >= 2.15 or stdev >= 6.2:
                return "شعر نو"

    n_couplets = len(couplets)
    if n_couplets == 2:
        return "رباعی"
    if 3 <= n_couplets <= 16:
        return "غزل"
    if n_couplets > 25:
        return "مثنوی"
    return "قطعه"


def extract_radif_and_qafieh(
    couplets: Sequence[Sequence[str]],
    form: str,
) -> Tuple[str, str]:
    """
    Detect repeating trailing words (radif) and rhyming word/suffix (qafieh)
    for monorhyme forms (غزل، قصیده، رباعی، قطعه).
    """
    if form not in ("غزل", "قصیده", "رباعی", "قطعه") or len(couplets) < 2:
        return "", ""

    # Collect rhyming hemistichs (m2 of each couplet)
    rhyme_lines: List[List[str]] = []
    for c in couplets:
        if len(c) >= 2 and c[1]:
            toks = normalize_persian(c[1], unify_alef=False).split()
            if toks:
                rhyme_lines.append(toks)

    if len(rhyme_lines) < 2:
        return "", ""

    total = len(rhyme_lines)
    threshold = max(2, int(total * 0.6))

    # Iteratively peel longest common trailing word(s) as radif (up to 4 words)
    radif_words: List[str] = []
    for k in range(1, 5):
        endings = [line[-k] for line in rhyme_lines if len(line) >= k + 1]
        if not endings:
            break
        top_word, top_count = Counter(endings).most_common(1)[0]
        if top_count >= threshold:
            radif_words.append(top_word)
        else:
            break

    radif_words.reverse()
    radif = " ".join(radif_words).strip("\u200c ")

    # Extract qafieh candidate words immediately preceding the radif
    offset = len(radif_words) + 1
    qafieh_candidates = [
        line[-offset]
        for line in rhyme_lines
        if len(line) >= offset
    ]
    if not qafieh_candidates:
        return radif, ""

    # Find longest common suffix (1 to 3 chars) shared by >= 55% of qafieh words
    best_suffix = ""
    q_threshold = max(2, int(len(qafieh_candidates) * 0.55))
    for slen in (3, 2, 1):
        suffixes = [w[-slen:] for w in qafieh_candidates if len(w) >= slen]
        if not suffixes:
            continue
        top_suf, top_cnt = Counter(suffixes).most_common(1)[0]
        cleaned_suf = top_suf.strip("\u200c")
        if top_cnt >= q_threshold and cleaned_suf:
            best_suffix = cleaned_suf
            break

    return radif, best_suffix


# ---------------------------------------------------------------------------
# EPUB Parsing Helpers (Ganjoor EPUB Structure)
# ---------------------------------------------------------------------------

def slugify_book(title: str, fallback_idx: int) -> str:
    """Create a deterministic, URL-safe ASCII/slug identifier for a book."""
    known = {
        "غزلیات": "ghazaliat",
        "رباعیات": "robaiyat",
        "قطعات": "ghetaat",
        "قصاید": "ghasayed",
        "قصائد": "ghasayed",
        "مثنوی": "masnavi",
        "مثنوی معنوی": "masnavi",
        "مثنویات": "masnaviat",
        "دیوان اشعار": "divan",
        "دیوان شمس": "divan-shams",
        "شاهنامه": "shahnameh",
        "بوستان": "boostan",
        "گلستان": "golestan",
        "ترجیعات": "tarjiat",
        "ترجیع بند": "tarjiband",
        "ترکیب بند": "tarkibband",
        "مسمطات": "mosammatat",
        "ساقی نامه": "saghinameh",
        "ساقی‌نامه": "saghinameh",
        "ملحقات و مفردات": "molhaghat",
        "مفردات": "mofradat",
        "دوبیتی‌ها": "dobeyti",
        "منطق‌الطیر": "mantegh-al-tayr",
        "الهی‌نامه": "elahi-nameh",
        "مصیبت‌نامه": "mosibat-nameh",
        "اسرارنامه": "asrar-nameh",
        "خسرو و شیرین": "khosro-shirin",
        "لیلی و مجنون": "leyli-majnoon",
        "مخزن‌الاسرار": "makhzan-al-asrar",
        "هفت پیکر": "haft-peykar",
        "شرفنامه": "sharafnameh",
        "اقبالنامه": "eghbalnameh",
        "مواعظ": "mavaez",
        "داستان ها": "dastanha",
    }
    norm = normalize_persian(title, unify_alef=False)
    for k, v in known.items():
        if norm == normalize_persian(k, unify_alef=False):
            return v
    return f"book-{fallback_idx:02d}"


def parse_bio_short(zf: zipfile.ZipFile) -> str:
    """Extract a clean 1–2 sentence Persian biography summary from OPF/bio.xhtml."""
    if "OPF/bio.xhtml" not in zf.namelist():
        return ""
    soup = BeautifulSoup(zf.read("OPF/bio.xhtml"), "lxml")
    paras = [clean_display_text(p.get_text(" ")) for p in soup.find_all("p")]
    paras = [p for p in paras if len(p) > 20]
    if not paras:
        return ""
    full = paras[0]
    # Keep up to ~220 chars ending cleanly on a sentence boundary
    if len(full) <= 240:
        return full
    cut = full[:240]
    dot_idx = max(cut.rfind("."), cut.rfind("؟"), cut.rfind("؛"))
    if dot_idx > 80:
        return cut[: dot_idx + 1].strip()
    return cut.rsplit(" ", 1)[0].strip() + "…"


def parse_toc_book_map(zf: zipfile.ZipFile) -> Tuple[Dict[str, str], List[str]]:
    """
    Parse OPF/toc.ncx to map every 'poem-{id}' anchor to its top-level book title,
    preserving the exact book reading order.
    """
    poem_to_book: Dict[str, str] = {}
    book_order: List[str] = []

    if "OPF/toc.ncx" not in zf.namelist():
        return poem_to_book, book_order

    xml_bytes = zf.read("OPF/toc.ncx")
    root = ET.fromstring(xml_bytes)
    ns = {"ncx": "http://www.daisy.org/z3986/2005/ncx/"}
    nav_map = root.find("ncx:navMap", ns)
    if nav_map is None:
        return poem_to_book, book_order

    def get_label(np: ET.Element) -> str:
        lbl = np.find("ncx:navLabel/ncx:text", ns)
        return clean_display_text(lbl.text) if lbl is not None and lbl.text else ""

    def get_src(np: ET.Element) -> str:
        c = np.find("ncx:content", ns)
        return c.attrib.get("src", "") if c is not None else ""

    def collect_poems(np: ET.Element, book_title: str) -> None:
        src = get_src(np)
        if "#poem-" in src:
            anchor = src.split("#", 1)[1]
            poem_to_book[anchor] = book_title
        for child in np.findall("ncx:navPoint", ns):
            collect_poems(child, book_title)

    # Locate the root poet navPoint (skipping promo.xhtml and bio.xhtml)
    top_points = nav_map.findall("ncx:navPoint", ns)
    content_roots = [
        np for np in top_points
        if not get_src(np).endswith(("promo.xhtml", "bio.xhtml"))
    ]

    for croot in content_roots:
        children = croot.findall("ncx:navPoint", ns)
        # Check if children are books (categories) or direct poems
        has_sub_books = any("#poem-" not in get_src(ch) for ch in children)
        if not has_sub_books:
            btitle = get_label(croot) or "دیوان اشعار"
            if btitle not in book_order:
                book_order.append(btitle)
            collect_poems(croot, btitle)
        else:
            for ch in children:
                src = get_src(ch)
                if "#poem-" in src:
                    btitle = get_label(croot) or "دیوان اشعار"
                    if btitle not in book_order:
                        book_order.append(btitle)
                    collect_poems(ch, btitle)
                else:
                    btitle = get_label(ch) or "مجموعه اشعار"
                    # If single wrapper like "دیوان اشعار" contains sub-collections (غزلیات، رباعیات),
                    # promote sub-collections as books for cleaner UX when there are <= 12 of them
                    grandchildren = ch.findall("ncx:navPoint", ns)
                    grand_are_cats = grandchildren and all("#poem-" not in get_src(g) for g in grandchildren)
                    if btitle in ("دیوان اشعار", "دیوان", "مجموعه آثار") and grand_are_cats and len(grandchildren) <= 12:
                        for gc in grandchildren:
                            gbtitle = get_label(gc) or btitle
                            if gbtitle not in book_order:
                                book_order.append(gbtitle)
                            collect_poems(gc, gbtitle)
                    else:
                        if btitle not in book_order:
                            book_order.append(btitle)
                        collect_poems(ch, btitle)

    return poem_to_book, book_order


def parse_epub_poems(epub_path: Path, poet_slug: str) -> Dict[str, Any]:
    """Extract poet metadata, books, and poems from a single Ganjoor EPUB."""
    with zipfile.ZipFile(epub_path, "r") as zf:
        names = zf.namelist()
        opf_path = next(n for n in names if n.endswith(".opf"))
        opf_soup = BeautifulSoup(zf.read(opf_path), "xml")
        title_el = opf_soup.find("dc:title") or opf_soup.find("title")
        poet_name = clean_display_text(title_el.text) if title_el else poet_slug
        bio_short = parse_bio_short(zf)

        poem_to_book, book_order = parse_toc_book_map(zf)

        # Follow spine order from content.opf for deterministic poem ordering
        id_to_href: Dict[str, str] = {}
        for item in opf_soup.find_all("item"):
            if item.get("id") and item.get("href"):
                id_to_href[item["id"]] = item["href"]

        opf_dir = os.path.dirname(opf_path)
        spine_files: List[str] = []
        for itemref in opf_soup.find_all("itemref"):
            idref = itemref.get("idref")
            href = id_to_href.get(idref, "")
            if not href or "sec" not in href or not href.endswith(".xhtml"):
                continue
            full_entry = f"{opf_dir}/{href}" if opf_dir else href
            if full_entry in names:
                spine_files.append(full_entry)

        # Fallback if spine had no sec files
        if not spine_files:
            spine_files = sorted(n for n in names if "sec" in n and n.endswith(".xhtml"))

        books_poems: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
        seen_ids: set = set()

        for entry in spine_files:
            soup = BeautifulSoup(zf.read(entry), "lxml")
            body = soup.body
            if not body:
                continue

            page_title_el = soup.find("title")
            fallback_book = clean_display_text(page_title_el.text.split(" - ")[0]) if page_title_el else "دیوان اشعار"

            current_anchor: Optional[str] = None
            current_title: str = ""
            current_lines: List[str] = []

            def flush_poem() -> None:
                nonlocal current_anchor, current_title, current_lines
                if not current_anchor:
                    return
                # Filter out empty lines and standalone decorative dividers
                lines = [
                    ln for ln in current_lines
                    if ln and not re.fullmatch(r"[\s□*•·\-—–_.]+", ln)
                ]
                if not lines:
                    current_anchor = None
                    current_title = ""
                    current_lines = []
                    return

                # Build couplets [[m1, m2], ...]
                couplets: List[List[str]] = []
                for idx in range(0, len(lines), 2):
                    m1 = lines[idx]
                    m2 = lines[idx + 1] if idx + 1 < len(lines) else ""
                    if m1 or m2:
                        couplets.append([m1, m2])

                if not couplets:
                    current_anchor = None
                    current_title = ""
                    current_lines = []
                    return

                book_title = poem_to_book.get(current_anchor, fallback_book)
                if book_title not in book_order:
                    book_order.append(book_title)

                raw_num = current_anchor.replace("poem-", "")
                poem_id = f"{poet_slug}-{raw_num}"
                if poem_id in seen_ids:
                    poem_id = f"{poem_id}-{len(seen_ids)}"
                seen_ids.add(poem_id)

                form = detect_poem_form(poet_slug, book_title, current_title, couplets)
                radif, qafieh = extract_radif_and_qafieh(couplets, form)
                meter_hint = estimate_meter(couplets, form_hint=form)

                norm_full = normalize_persian(
                    " ".join(m for c in couplets for m in c if m),
                    unify_alef=True,
                )
                themes = classify_poem_themes(couplets, radif=radif, book_slug=slugify_book(book_title, 1), poet_slug=poet_slug)

                books_poems[book_title].append(
                    {
                        "id": poem_id,
                        "title": current_title or f"شعر {raw_num}",
                        "form": form,
                        "couplets": couplets,
                        "radif": radif,
                        "qafieh": qafieh,
                        "meter_hint": meter_hint,
                        "themes": themes,
                        "_norm_full": norm_full,  # Stripped before writing poet JSON
                    }
                )

                current_anchor = None
                current_title = ""
                current_lines = []

            for child in body.children:
                if not getattr(child, "name", None):
                    continue
                if child.name == "h2":
                    flush_poem()
                    a_tag = child.find("a")
                    current_anchor = a_tag.get("id") if a_tag and a_tag.get("id") else f"poem-auto-{len(seen_ids)}"
                    current_title = clean_display_text(child.get_text(" "))
                    current_lines = []
                elif child.name == "p" and current_anchor is not None:
                    txt = clean_display_text(child.get_text(" "))
                    if txt:
                        current_lines.append(txt)

            flush_poem()

        return {
            "slug": poet_slug,
            "name": poet_name,
            "era": POET_ERA_MAP.get(poet_slug.lower(), "کلاسیک"),
            "bio_short": bio_short,
            "book_order": [b for b in book_order if books_poems.get(b)],
            "books_poems": books_poems,
        }


# ---------------------------------------------------------------------------
# Sharded JSON Writer (< 400 KB guarantee)
# ---------------------------------------------------------------------------

def write_sharded_list(
    items: List[Any],
    base_dir: Path,
    base_slug: str,
    wrapper_fn=None,
    max_bytes: int = MAX_CHUNK_BYTES,
) -> List[Dict[str, Any]]:
    """
    Write a list of JSON items into one or more UTF-8 JSON files guaranteed
    to stay under max_bytes (~370 KB < 400 KB).
    """
    base_dir.mkdir(parents=True, exist_ok=True)
    chunks: List[List[Any]] = []
    current_chunk: List[Any] = []
    current_size = 64  # overhead for wrapper

    for item in items:
        item_bytes = len(json.dumps(item, ensure_ascii=False, separators=(",", ":")).encode("utf-8")) + 1
        if current_chunk and current_size + item_bytes > max_bytes:
            chunks.append(current_chunk)
            current_chunk = [item]
            current_size = 64 + item_bytes
        else:
            current_chunk.append(item)
            current_size += item_bytes

    if current_chunk:
        chunks.append(current_chunk)

    written_meta: List[Dict[str, Any]] = []
    total_parts = len(chunks)

    for idx, chunk in enumerate(chunks, 1):
        filename = f"{base_slug}.json" if total_parts == 1 else f"{base_slug}_part{idx}.json"
        out_path = base_dir / filename
        payload = wrapper_fn(chunk, idx, total_parts) if wrapper_fn else chunk
        encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        out_path.write_bytes(encoded)
        written_meta.append(
            {
                "file": filename,
                "count": len(chunk),
                "size_bytes": len(encoded),
            }
        )

    return written_meta


# ---------------------------------------------------------------------------
# Main ETL Orchestrator
# ---------------------------------------------------------------------------

def build_corpus() -> None:
    if not RAW_EPUBS_DIR.exists():
        raise FileNotFoundError(f"Raw EPUB directory not found: {RAW_EPUBS_DIR}")

    # Clean output directory (preserve .gitkeep)
    if OUTPUT_DATA_DIR.exists():
        for child in OUTPUT_DATA_DIR.iterdir():
            if child.name in (".gitkeep", "glossary_core.json", "enrichment_registry.json"):
                continue
            if child.is_dir():
                shutil.rmtree(child)
            else:
                child.unlink()
    OUTPUT_DATA_DIR.mkdir(parents=True, exist_ok=True)

    epub_files = sorted(RAW_EPUBS_DIR.glob("*.epub"))
    print(f"Processing {len(epub_files)} EPUB files from {RAW_EPUBS_DIR}...")

    manifest_poets: List[Dict[str, Any]] = []
    global_search_entries: List[List[str]] = []

    # Mosha'ereh pools: letter -> list of compact entries
    moshaereh_starts: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    moshaereh_ends: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    moshaereh_total_starts: Counter = Counter()
    moshaereh_total_ends: Counter = Counter()

    # Theme statistics & sample references
    theme_counts: Counter = Counter()
    theme_samples: Dict[str, List[Dict[str, str]]] = defaultdict(list)

    # Global stats
    total_poems = 0
    total_couplets = 0
    total_radif_detected = 0
    total_meter_tagged = 0
    form_counts: Counter = Counter()

    # Per-poet cap for Mosha'ereh so every poet gets fair representation in each letter file
    per_poet_letter_start_cap = 90
    per_poet_letter_end_cap = 90

    for poet_idx, epub_path in enumerate(epub_files, 1):
        poet_slug = epub_path.stem.lower()
        poet_data = parse_epub_poems(epub_path, poet_slug)

        poet_dir = OUTPUT_DATA_DIR / "poets" / poet_slug
        poet_dir.mkdir(parents=True, exist_ok=True)

        poet_poem_count = 0
        poet_couplet_count = 0
        manifest_books: List[Dict[str, Any]] = []
        poet_search_records: List[List[str]] = []

        poet_mosh_start_seen: Counter = Counter()
        poet_mosh_end_seen: Counter = Counter()
        used_book_slugs: set = set()

        for b_idx, book_title in enumerate(poet_data["book_order"], 1):
            poems = poet_data["books_poems"][book_title]
            if not poems:
                continue

            base_book_slug = slugify_book(book_title, b_idx)
            book_slug = base_book_slug
            suffix = 2
            while book_slug in used_book_slugs:
                book_slug = f"{base_book_slug}-{suffix}"
                suffix += 1
            used_book_slugs.add(book_slug)

            # Prepare public poem records (strip internal _norm_full)
            public_poems: List[Dict[str, Any]] = []
            book_couplets = 0

            for poem in poems:
                norm_full = poem.pop("_norm_full")
                couplets = poem["couplets"]
                c_len = len(couplets)
                book_couplets += c_len
                total_poems += 1
                total_couplets += c_len
                form_counts[poem["form"]] += 1
                if poem["radif"]:
                    total_radif_detected += 1
                if poem["meter_hint"]:
                    total_meter_tagged += 1

                # Theme tracking (diverse samples up to 48 per theme, max 3 per poet)
                for tname in poem["themes"]:
                    theme_counts[tname] += 1
                    samples = theme_samples[tname]
                    if len(samples) < 48:
                        poet_seen = sum(1 for s in samples if s["p"] == poet_slug)
                        if poet_seen < 3:
                            samples.append(
                                {
                                    "p": poet_slug,
                                    "id": poem["id"],
                                    "t": poem["title"],
                                    "b": couplets[0][0] if couplets else "",
                                }
                            )

                # Mosha'ereh indexing (genuine two-hemistich metrical couplets only)
                if poem["form"] not in ("نثر", "شعر نو") and poet_slug not in PROSE_POETS:
                    for b_i, (m1, m2) in enumerate(couplets):
                        if not m1 or not m2 or len(m1) > 95 or len(m2) > 95:
                            continue
                        first_ch = moshaereh_first_letter(m1)
                        last_ch = moshaereh_last_letter(m2)
                        if first_ch:
                            moshaereh_total_starts[first_ch] += 1
                            if poet_mosh_start_seen[first_ch] < per_poet_letter_start_cap:
                                poet_mosh_start_seen[first_ch] += 1
                                moshaereh_starts[first_ch].append(
                                    {
                                        "p": poet_slug,
                                        "id": poem["id"],
                                        "b": b_i,
                                        "m1": m1,
                                        "m2": m2,
                                    }
                                )
                        if last_ch:
                            moshaereh_total_ends[last_ch] += 1
                            if poet_mosh_end_seen[last_ch] < per_poet_letter_end_cap:
                                poet_mosh_end_seen[last_ch] += 1
                                moshaereh_ends[last_ch].append(
                                    {
                                        "p": poet_slug,
                                        "id": poem["id"],
                                        "b": b_i,
                                        "m1": m1,
                                        "m2": m2,
                                    }
                                )

                public_poems.append(poem)

            # Write sharded book JSONs (< 400 KB each)
            chunks_meta = write_sharded_list(
                public_poems,
                poet_dir,
                book_slug,
                wrapper_fn=lambda chunk, part, total: {
                    "poet": poet_slug,
                    "book": book_slug,
                    "title": book_title,
                    "part": part,
                    "total_parts": total,
                    "poems": chunk,
                },
            )

            # Map each poem to its exact chunk file for search indexes
            poem_cursor = 0
            for cm in chunks_meta:
                chunk_file = cm["file"]
                chunk_slice = public_poems[poem_cursor : poem_cursor + cm["count"]]
                poem_cursor += cm["count"]
                for poem in chunk_slice:
                    first_c = poem["couplets"][0]
                    first_display = normalize_persian(
                        f"{first_c[0]} {first_c[1]}".strip(), unify_alef=False
                    )
                    title_display = normalize_persian(poem["title"], unify_alef=False)
                    title_norm = normalize_persian(poem["title"], unify_alef=True)
                    global_search_entries.append(
                        [poem["id"], poet_slug, book_slug, chunk_file, title_display, first_display]
                    )
                    # Compact normalized full-text search entry per poem
                    full_norm = normalize_persian(
                        " ".join(m for c in poem["couplets"] for m in c if m),
                        unify_alef=True,
                    )
                    poet_search_records.append(
                        [poem["id"], book_slug, chunk_file, title_norm, full_norm]
                    )

            poet_poem_count += len(public_poems)
            poet_couplet_count += book_couplets

            manifest_books.append(
                {
                    "id": f"{poet_slug}-{book_slug}",
                    "slug": book_slug,
                    "title": book_title,
                    "poem_count": len(public_poems),
                    "couplet_count": book_couplets,
                    "chunks": [
                        {
                            "file": f"poets/{poet_slug}/{cm['file']}",
                            "poem_count": cm["count"],
                            "size_bytes": cm["size_bytes"],
                        }
                        for cm in chunks_meta
                    ],
                }
            )

        # Write per-poet normalized search shards (< 400 KB each)
        search_dir = OUTPUT_DATA_DIR / "search"
        poet_search_chunks = write_sharded_list(
            poet_search_records,
            search_dir,
            poet_slug,
            wrapper_fn=lambda chunk, part, total: {
                "poet": poet_slug,
                "part": part,
                "total_parts": total,
                "fields": ["id", "book", "file", "title", "text"],
                "items": chunk,
            },
        )

        manifest_poets.append(
            {
                "id": poet_idx,
                "slug": poet_slug,
                "name": poet_data["name"],
                "era": poet_data["era"],
                "bio_short": poet_data["bio_short"],
                "poem_count": poet_poem_count,
                "couplet_count": poet_couplet_count,
                "search_shards": [f"search/{cm['file']}" for cm in poet_search_chunks],
                "books": manifest_books,
            }
        )

    # Write global title + first-couplet search index (sharded under 400 KB)
    global_search_chunks = write_sharded_list(
        global_search_entries,
        OUTPUT_DATA_DIR / "search",
        "global_index",
        wrapper_fn=lambda chunk, part, total: {
            "part": part,
            "total_parts": total,
            "fields": ["id", "poet", "book", "file", "title", "first_couplet"],
            "items": chunk,
        },
    )

    # Write Mosha'ereh letter indexes (/public/data/moshaereh/{letter}.json)
    mosh_dir = OUTPUT_DATA_DIR / "moshaereh"
    mosh_dir.mkdir(parents=True, exist_ok=True)
    mosh_manifest: Dict[str, Any] = {}

    for letter in sorted(PERSIAN_LETTERS):
        starts = moshaereh_starts.get(letter, [])[:MAX_MOSHAEREH_PER_DIRECTION]
        ends = moshaereh_ends.get(letter, [])[:MAX_MOSHAEREH_PER_DIRECTION]
        if not starts and not ends:
            continue
        payload = {
            "letter": letter,
            "total_starts_with": moshaereh_total_starts[letter],
            "total_ends_with": moshaereh_total_ends[letter],
            "starts_with": starts,
            "ends_with": ends,
        }
        encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        # Ensure Mosha'ereh letter file also stays <= 400 KB by trimming symmetrically if needed
        while len(encoded) > MAX_CHUNK_BYTES and (len(starts) > 100 or len(ends) > 100):
            starts = starts[: int(len(starts) * 0.85)]
            ends = ends[: int(len(ends) * 0.85)]
            payload["starts_with"] = starts
            payload["ends_with"] = ends
            encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")

        (mosh_dir / f"{letter}.json").write_bytes(encoded)
        mosh_manifest[letter] = {
            "file": f"moshaereh/{letter}.json",
            "starts_indexed": len(starts),
            "ends_indexed": len(ends),
            "total_starts": moshaereh_total_starts[letter],
            "total_ends": moshaereh_total_ends[letter],
            "size_bytes": len(encoded),
        }

    # Write Themes Catalog (/public/data/themes.json) using upgraded weighted lexicon
    themes_payload = {
        "themes": [
            {
                "id": t["id"],
                "name": t["name"],
                "poem_count": theme_counts[t["name"]],
                "keywords": t["core"] + t["domain"][:10],
                "samples": theme_samples[t["name"]],
            }
            for t in WEIGHTED_THEMES
        ]
    }
    (OUTPUT_DATA_DIR / "themes.json").write_bytes(
        json.dumps(themes_payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    )

    # Write Root Manifest (/public/data/manifest.json)
    manifest_payload = {
        "version": "1.0.0",
        "stats": {
            "poet_count": len(manifest_poets),
            "poem_count": total_poems,
            "couplet_count": total_couplets,
            "radif_detected_count": total_radif_detected,
            "meter_tagged_count": total_meter_tagged,
            "forms": dict(form_counts),
        },
        "global_search_shards": [f"search/{cm['file']}" for cm in global_search_chunks],
        "moshaereh_letters": mosh_manifest,
        "poets": manifest_poets,
    }
    (OUTPUT_DATA_DIR / "manifest.json").write_bytes(
        json.dumps(manifest_payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    )

    print("Corpus build complete!")
    print(f"  Poets:    {len(manifest_poets)}")
    print(f"  Poems:    {total_poems:,}")
    print(f"  Couplets: {total_couplets:,}")
    print(f"  Radifs:   {total_radif_detected:,}")
    print(f"  Meters:   {total_meter_tagged:,}")
    print(f"  Forms:    {dict(form_counts)}")
    print(f"  Moshaereh letters: {len(mosh_manifest)}")
    print(f"  Global search shards: {len(global_search_chunks)}")


if __name__ == "__main__":
    build_corpus()
