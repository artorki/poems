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

import argparse
import json
import os
import re
import shutil
import statistics
import sys
import warnings
import zipfile
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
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
from normalize_corpus_typography import normalize_line

warnings.filterwarnings("ignore", category=XMLParsedAsHTMLWarning)

ROOT_DIR = SCRIPT_DIR.parent
RAW_EPUBS_DIR = ROOT_DIR / "raw_epubs"
MISSING_EPUBS_DIR = ROOT_DIR / "missing_epubs"
OUTPUT_DATA_DIR = ROOT_DIR / "public" / "data"

# Keep every sharded JSON comfortably under 400 KB (UTF-8 bytes)
MAX_CHUNK_BYTES = 370_000
MAX_MOSHAEREH_PER_DIRECTION = 2000

FEATURED_POET_SLUGS = ("hafez", "saadi", "moulavi", "ferdousi", "khayyam", "saeb")

# Explicit exclusions for non-poetry / religious scripture / tafsir / non-Persian-poetry EPUBs
EXCLUDED_MISSING_EPUBS: Dict[str, str] = {
    "ghran-krim.epub": "non-poetry religious scripture (Quran)",
    "zrtsht.epub": "non-poetry religious scripture prose translation (Avesta)",
    "meybodi.epub": "non-poetry Quranic tafsir commentary prose (Kashf al-Asrar)",
    "shah-asmaEil-sfvi-khtaii.epub": "non-Persian poetry collection (Azerbaijani Turkish only)",
}
EXCLUDED_MISSING_EPUBS_LOWER: Dict[str, str] = {
    k.lower(): v for k, v in EXCLUDED_MISSING_EPUBS.items()
}

# ---------------------------------------------------------------------------
# Persian Text Normalization (Dual Storage)
# ---------------------------------------------------------------------------

DIACRITICS_RE = re.compile(r"[\u064b-\u065f\u0670\u06d6-\u06ed\u0640]")
BIDI_CONTROL_RE = re.compile(r"[\u202a-\u202e\u2066-\u2069]")
WHITESPACE_RE = re.compile(r"[ \t\r\f\v]+")
EDGE_PUNCT_RE = re.compile(r"^[\s\u200c\u200d\u200f\u200e.,،؛:؟!«»\"'()\[\]{}\-—–…□*•·]+|[\s\u200c\u200d\u200f\u200e.,،؛:؟!«»\"'()\[\]{}\-—–…□*•·]+$")
SEARCH_PUNCT_RE = re.compile(r"[.,،؛:؟!«»\"'()\[\]{}\-—–…□*•·/\\]+")
PERSIAN_LETTERS = set("ابپتثجچحخدذرزژسشصضطظعغفقکگلمنوهی")
ARABIC_TO_PERSIAN_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩", "0123456789")
PERSIAN_TO_ASCII_DIGITS = str.maketrans("۰۱۲۳۴۵۶۷۸۹", "0123456789")


def clean_display_text(text: str) -> str:
    """Clean layout noise and apply deterministic Persian punctuation & typographic normalization."""
    t = text.replace("\xa0", " ").replace("\ufeff", "")
    t = BIDI_CONTROL_RE.sub("", t)
    t = WHITESPACE_RE.sub(" ", t).strip()
    return normalize_line(t)


def normalize_persian(text: str, unify_alef: bool = True) -> str:
    """
    Normalize Persian text for search, rhyme detection, and indexing:
      - ي/ى/ئ -> ی, ك -> ک, ة/ۀ -> ه, ؤ -> و
      - أ/إ/آ -> ا (when unify_alef=True)
      - Strip diacritics (اعراب) and tatweel (ـ)
      - Normalize ZWNJ (نیم‌فاصله) around whitespace
    """
    t = text.replace("\xa0", " ").replace("\ufeff", "")
    t = re.sub(r"[\u200b\u200e\u200f]", "\u200c", t)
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
    # Extended corpus (233 valid poets from missing_epubs/)
    "abbadi": "قرن ۵ و ۶ هجری",
    "abdullah": "قرن ۵ هجری",
    "abolala": "قرن ۴ هجری (سامانی)",
    "abolhasan": "قرن ۱۱ هجری (سبک هندی)",
    "abolhoseyn": "قرن ۴ هجری (سامانی)",
    "abolmoayyed": "قرن ۴ هجری (سامانی)",
    "abueshagh": "قرن ۴ هجری (سامانی)",
    "abusaeed": "قرن ۴ و ۵ هجری",
    "adib": "قرن ۱۴ (مشروطه و معاصر)",
    "afsar": "قرن ۱۴ (معاصر)",
    "afzal": "قرن ۶ هجری",
    "ahmd-prvin": "قرن ۱۴ (معاصر)",
    "akhsikati": "قرن ۶ هجری",
    "aliar": "قرن ۱۴ و ۱۵ (معاصر)",
    "amagh": "قرن ۵ و ۶ هجری",
    "amir": "قرن ۵ و ۶ هجری (سلجوقی)",
    "aref": "قرن ۱۴ (مشروطه و معاصر)",
    "aroozi": "قرن ۶ هجری (نثر)",
    "asad": "قرن ۵ هجری",
    "asadi": "قرن ۵ هجری",
    "ashofte": "قرن ۱۳ هجری (بازگشت ادبی)",
    "ashtari": "قرن ۱۴ (معاصر)",
    "asiri": "قرن ۹ و ۱۰ هجری",
    "asjadi": "قرن ۴ و ۵ هجری (غزنوی)",
    "asrar": "قرن ۱۳ هجری",
    "ayatib": "قرن ۱۴ (معاصر)",
    "ayeshe": "قرن ۶ هجری",
    "ayyooghi": "قرن ۵ هجری (غزنوی)",
    "azar": "قرن ۱۲ هجری (بازگشت ادبی)",
    "azraghi": "قرن ۵ هجری (سلجوقی)",
    "babaafzal": "قرن ۶ و ۷ هجری",
    "baghr-fdaghi-larstani": "قرن ۱۳ هجری (بومی‌سرا)",
    "baha": "قرن ۶ و ۷ هجری",
    "bahoo": "قرن ۱۱ و ۱۲ هجری",
    "bajeyee": "قرن ۷ و ۸ هجری",
    "balami": "قرن ۴ هجری (سامانی)",
    "barmaki": "قرن ۴ هجری",
    "bassam": "قرن ۴ هجری (سدهٔ ۳ و ۴ - آغاز شعر فارسی)",
    "beyhaghi": "قرن ۵ هجری (غزنوی - نثر)",
    "beylaghani": "قرن ۶ هجری (سبک آذربایجانی)",
    "bhram-salki": "قرن ۱۴ (معاصر)",
    "bolandeghbal": "قرن ۱۳ هجری",
    "bolmasal": "قرن ۴ هجری (سامانی)",
    "daghighi": "قرن ۴ هجری (سامانی)",
    "davvd-mlkzadh": "قرن ۱۴ (معاصر)",
    "daye": "قرن ۶ و ۷ هجری",
    "dowlatshah": "قرن ۹ هجری (تیموری)",
    "ebdalghhar-easi": "قرن ۱۴ (معاصر - نو)",
    "ebneemad": "قرن ۸ هجری",
    "ebnehesam": "قرن ۸ و ۹ هجری",
    "ebneyamin": "قرن ۸ هجری",
    "elhami": "قرن ۱۳ هجری",
    "emad": "قرن ۱۴ (معاصر)",
    "emadi": "قرن ۶ هجری",
    "emami": "قرن ۷ هجری",
    "eraghi": "قرن ۷ هجری (سبک عراقی)",
    "eshraghb": "قرن ۱۲ و ۱۳ هجری",
    "eynolghozat": "قرن ۶ هجری",
    "faghani": "قرن ۹ و ۱۰ هجری (مکتب وقوع)",
    "falaki": "قرن ۶ هجری (سبک آذربایجانی)",
    "fani": "قرن ۹ هجری (تیموری)",
    "fanoodi": "قرن ۱۳ و ۱۴",
    "faralavi": "قرن ۴ هجری (سامانی)",
    "farrokhi": "قرن ۴ و ۵ هجری (غزنوی)",
    "fathalishah": "قرن ۱۳ هجری (بازگشت ادبی)",
    "fayez": "قرن ۱۳ و ۱۴ (بومی‌سرا)",
    "fayyaz": "قرن ۱۱ هجری (صفوی)",
    "feyz": "قرن ۱۱ هجری (صفوی)",
    "firooz": "قرن ۴ هجری (سدهٔ ۳ و ۴ - آغاز شعر فارسی)",
    "fosooli": "قرن ۱۴ (معاصر)",
    "fozooli": "قرن ۱۰ هجری",
    "frasheri": "قرن ۱۳ و ۱۴",
    "ghaemmagham": "قرن ۱۳ هجری (بازگشت ادبی)",
    "ghaleb": "قرن ۱۳ هجری (سبک هندی)",
    "ghani": "قرن ۱۱ هجری (سبک هندی)",
    "ghari": "قرن ۹ هجری",
    "ghasem": "قرن ۸ و ۹ هجری",
    "ghassab": "قرن ۱۱ و ۱۲ هجری (صفوی)",
    "ghatran": "قرن ۵ هجری",
    "ghavami": "قرن ۶ هجری",
    "ghazzali": "قرن ۵ و ۶ هجری (نثر)",
    "ghobar": "قرن ۱۳ هجری (بازگشت ادبی)",
    "ghodsi": "قرن ۱۱ هجری (سبک هندی)",
    "ghomri": "قرن ۶ و ۷ هجری",
    "gilani": "قرن ۵ و ۶ هجری",
    "gorgani": "قرن ۴ هجری (سدهٔ ۳ و ۴ - آغاز شعر فارسی)",
    "hajeb": "قرن ۱۳ و ۱۴",
    "hamedani": "قرن ۱۴ (معاصر)",
    "hamgar": "قرن ۷ هجری",
    "hamid": "قرن ۶ هجری",
    "hanzale": "قرن ۴ هجری (سدهٔ ۳ و ۴ - آغاز شعر فارسی)",
    "hasan": "قرن ۶ هجری (غزنوی - سلجوقی)",
    "hatef": "قرن ۱۲ هجری (بازگشت ادبی)",
    "heydar": "قرن ۸ هجری",
    "hmid-msdgh": "قرن ۱۴ (معاصر - نو)",
    "hojviri": "قرن ۵ هجری (نثر)",
    "homam": "قرن ۷ و ۸ هجری (سبک عراقی)",
    "hoseyn": "قرن ۸ و ۹ هجری",
    "hoseyni": "قرن ۷ و ۸ هجری",
    "iraj": "قرن ۱۴ (مشروطه و معاصر)",
    "iranshan": "قرن ۵ و ۶ هجری",
    "jabali": "قرن ۶ هجری",
    "jahan": "قرن ۸ هجری",
    "jalal": "قرن ۸ هجری",
    "jamal": "قرن ۶ هجری",
    "jarooni": "قرن ۹ هجری (تیموری)",
    "jeyhoon": "قرن ۱۳ هجری",
    "jollab": "قرن ۴ هجری (سامانی)",
    "joneyd": "قرن ۸ هجری",
    "jooya": "قرن ۱۱ و ۱۲ هجری (سبک هندی)",
    "kalim": "قرن ۱۱ هجری (سبک هندی)",
    "kamal": "قرن ۶ و ۷ هجری",
    "kambiz-sdighi-ksmaii": "قرن ۱۴ (معاصر)",
    "karv": "قرن ۱۴ (معاصر - نو)",
    "kashi": "قرن ۴ هجری (سامانی)",
    "kavh-svkhk-lari-shkib": "قرن ۱۴ (معاصر)",
    "keikavus": "قرن ۵ هجری (نثر)",
    "kermani": "قرن ۱۳ هجری",
    "kesayee": "قرن ۴ هجری (سامانی - غزنوی)",
    "khajenasir": "قرن ۷ هجری (نثر)",
    "khaled": "قرن ۱۳ هجری",
    "khalili": "قرن ۱۴ (معاصر)",
    "khiali": "قرن ۹ هجری (تیموری)",
    "khojandi": "قرن ۸ هجری (سبک عراقی)",
    "khsrv-glsrkhi": "قرن ۱۴ (معاصر - نو)",
    "khusfi": "قرن ۱۳ هجری",
    "koohi": "قرن ۹ هجری",
    "koosaj": "قرن ۸ هجری",
    "labibi": "قرن ۵ هجری (غزنوی)",
    "maghrebi": "قرن ۸ و ۹ هجری",
    "mahabadi": "قرن ۱۳ هجری",
    "mahsati": "قرن ۶ هجری",
    "majzoob": "قرن ۱۱ هجری (صفوی)",
    "manoochehri": "قرن ۵ هجری (غزنوی)",
    "masih": "قرن ۱۱ هجری (سبک هندی)",
    "masood": "قرن ۵ و ۶ هجری (غزنوی)",
    "masoudi": "قرن ۴ هجری (سدهٔ ۳ و ۴ - آغاز شعر فارسی)",
    "meyli": "قرن ۱۰ هجری (مکتب وقوع)",
    "mhdi-shili": "قرن ۱۴ (معاصر)",
    "mhmdhsn-bargh-shfiei": "قرن ۱۴ (معاصر - نو)",
    "mmon": "قرن ۶ هجری (نثر)",
    "moftagher": "قرن ۱۴ (معاصر)",
    "mohit": "قرن ۱۳ هجری",
    "mohtasham": "قرن ۱۰ هجری (صفوی)",
    "mokhallad": "قرن ۴ هجری (سدهٔ ۳ و ۴ - آغاز شعر فارسی)",
    "mokhtari": "قرن ۵ و ۶ هجری (غزنوی)",
    "monshi": "قرن ۶ هجری (غزنوی - نثر)",
    "moradi": "قرن ۴ هجری (سامانی)",
    "mosabi": "قرن ۴ هجری (سامانی)",
    "moshtagh": "قرن ۱۲ هجری (بازگشت ادبی)",
    "mstfi-mjidi": "قرن ۱۴ (معاصر)",
    "nadr-nadrpvr": "قرن ۱۴ (معاصر - نو)",
    "naraghi": "قرن ۱۳ هجری",
    "nasafi": "قرن ۱۱ و ۱۲ هجری (سبک هندی)",
    "naser": "قرن ۸ هجری",
    "naserkhosro": "قرن ۵ هجری",
    "nashenas": "قرن ۵ هجری",
    "nasimi": "قرن ۸ هجری",
    "nayyer": "قرن ۱۳ هجری",
    "naziri": "قرن ۱۰ و ۱۱ هجری (سبک هندی)",
    "neshat": "قرن ۱۳ هجری (بازگشت ادبی)",
    "njmh-zare": "قرن ۱۴ (معاصر)",
    "noorali": "قرن ۱۲ و ۱۳ هجری",
    "nouee": "قرن ۱۰ و ۱۱ هجری (سبک هندی)",
    "nowras": "قرن ۱۱ هجری (سبک هندی)",
    "omman": "قرن ۱۳ هجری",
    "onsori": "قرن ۴ و ۵ هجری (غزنوی)",
    "orfi": "قرن ۱۰ هجری (سبک هندی)",
    "osmani": "قرن ۵ هجری (نثر)",
    "ouhad": "قرن ۶ و ۷ هجری",
    "ouhadi": "قرن ۷ و ۸ هجری (سبک عراقی)",
    "pazevari": "قرن ۱۰ و ۱۱ هجری (بومی‌سرا)",
    "prviz-natl-khanlri": "قرن ۱۴ (معاصر)",
    "pzhman-bkhtiari": "قرن ۱۴ (معاصر)",
    "rafigh": "قرن ۱۲ هجری (بازگشت ادبی)",
    "rahi": "قرن ۱۴ (معاصر)",
    "rashhe": "قرن ۱۳ هجری",
    "razi": "قرن ۱۰ و ۱۱ هجری (صفوی)",
    "rhedayat": "قرن ۱۳ هجری (بازگشت ادبی)",
    "rn": "قرن ۶ هجری",
    "rooh": "قرن ۸ هجری",
    "rooni": "قرن ۵ و ۶ هجری (غزنوی)",
    "rownaghi": "قرن ۴ هجری (سامانی)",
    "saaghar": "قرن ۱۳ هجری (بازگشت ادبی)",
    "saber": "قرن ۶ هجری (سلجوقی)",
    "sadgh-srmd": "قرن ۱۴ (معاصر)",
    "saeeda": "قرن ۱۱ هجری (سبک هندی)",
    "safa": "قرن ۱۳ هجری",
    "safayee": "قرن ۱۳ هجری",
    "safi": "قرن ۱۳ هجری",
    "saghir": "قرن ۱۴ (معاصر)",
    "sahab": "قرن ۱۲ و ۱۳ هجری (بازگشت ادبی)",
    "salman": "قرن ۸ هجری (سبک عراقی)",
    "sam": "قرن ۱۰ هجری (صفوی)",
    "samet": "قرن ۱۳ و ۱۴",
    "sane": "قرن ۴ هجری (سامانی)",
    "sbhan-gnji": "قرن ۱۴ (معاصر)",
    "sepehri": "قرن ۴ هجری (سامانی)",
    "seyf": "قرن ۷ و ۸ هجری",
    "shahedi": "قرن ۹ و ۱۰ هجری",
    "shahi": "قرن ۹ هجری (تیموری)",
    "shahid": "قرن ۴ هجری (سامانی)",
    "shahnematollah": "قرن ۸ و ۹ هجری",
    "shahrestani": "قرن ۱۱ هجری (سبک هندی)",
    "shaker": "قرن ۴ هجری (سامانی)",
    "shater": "قرن ۱۳ و ۱۴",
    "shivn-fvmni": "قرن ۱۴ (معاصر)",
    "shooshtari": "قرن ۱۳ هجری",
    "siavsh-ksraii": "قرن ۱۴ (معاصر - نیمایی)",
    "sid-hamd-ahmdi": "قرن ۱۴ (معاصر)",
    "sid-hmidrza-brghei": "قرن ۱۴ (معاصر)",
    "simin-bhbhani": "قرن ۱۴ (معاصر)",
    "soghdi": "قرن ۴ هجری (سدهٔ ۳ و ۴ - آغاز شعر فارسی)",
    "soofi": "قرن ۹ هجری (تیموری)",
    "soozani": "قرن ۶ هجری",
    "tabib": "قرن ۱۲ هجری (بازگشت ادبی)",
    "toghra": "قرن ۱۱ هجری (سبک هندی)",
    "toghrol": "قرن ۱۴ (مشروطه و معاصر)",
    "tokhari": "قرن ۴ هجری (سامانی)",
    "torki": "قرن ۱۴ (مشروطه و معاصر)",
    "vaez": "قرن ۱۱ هجری (صفوی)",
    "vahdat": "قرن ۱۳ هجری",
    "vahid": "قرن ۱۱ هجری (صفوی)",
    "valad": "قرن ۷ و ۸ هجری",
    "varavini": "قرن ۷ هجری (نثر)",
    "varragh": "قرن ۴ هجری (سدهٔ ۳ و ۴ - آغاز شعر فارسی)",
    "vasif": "قرن ۴ هجری (سدهٔ ۳ و ۴ - آغاز شعر فارسی)",
    "vatvat": "قرن ۶ هجری",
    "waqif": "قرن ۱۲ هجری (سبک هندی)",
    "yaghma": "قرن ۱۳ هجری (بازگشت ادبی)",
    "yazdi": "قرن ۱۴ (مشروطه و معاصر)",
    "zahir": "قرن ۶ هجری",
    "zahiri": "قرن ۶ و ۷ هجری",
}

MODERN_FREE_VERSE_POETS = {
    "ahmd-shamlv", "frvgh-frkhzad", "nima-ivshij", "shrab-sphri",
    "mhdi-akhvan-sals", "fridvn-mshiri", "shiva-frazmnd",
    "bhram-salki", "ebdalghhar-easi", "hmid-msdgh", "kambiz-sdighi-ksmaii",
    "karv", "khsrv-glsrkhi", "mhmdhsn-bargh-shfiei", "mstfi-mjidi",
    "nadr-nadrpvr", "sbhan-gnji", "siavsh-ksraii",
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
    if any(len(m) > 220 for c in couplets[:12] for m in c if m):
        return "نثر"
    if any(len(m) > 115 for c in couplets[:10] for m in c if m) and not any(
        k in combined for k in ("غزل", "رباعی", "دوبیتی", "قصیده", "قصاید", "قصائد", "مثنوی", "قطعه", "قطعات", "مقطعات")
    ):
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
        "غزل‌ها": "ghazaliat",
        "غزلها": "ghazaliat",
        "رباعیات": "robaiyat",
        "رباعی‌ها": "robaiyat",
        "رباعیها": "robaiyat",
        "قطعات": "ghetaat",
        "مقطعات": "moghattaat",
        "قصاید": "ghasayed",
        "قصائد": "ghasayed",
        "قصیده‌ها": "ghasayed",
        "مثنوی": "masnavi",
        "مثنوی معنوی": "masnavi",
        "مثنویات": "masnaviat",
        "مثنوی‌ها": "masnaviat",
        "دیوان اشعار": "divan",
        "دیوان": "divan",
        "دیوان فارسی": "divan-farsi",
        "دیوان اشعار فارسی": "divan-farsi",
        "دیوان شمس": "divan-shams",
        "اشعار": "ashaar",
        "اشعار نو": "ashaar-no",
        "مجموعه اشعار": "majmooeh",
        "گزیدهٔ اشعار": "gozideh",
        "گزیده اشعار": "gozideh",
        "اشعار پراکنده": "parakandeh",
        "ابیات پراکنده": "parakandeh",
        "شاهنامه": "shahnameh",
        "بوستان": "boostan",
        "گلستان": "golestan",
        "ترجیعات": "tarjiat",
        "ترجیع بند": "tarjiband",
        "ترکیب بند": "tarkibband",
        "ترکیب‌بندها": "tarkibband",
        "ترکیبات": "tarkibband",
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

    # Write compact sharded poem metadata index for fast Search Studio facet/rhyme filtering
    build_meta_search_index(manifest_poets)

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


def _parse_epub_worker(args: Tuple[str, str]) -> Tuple[str, Optional[Dict[str, Any]], Optional[str]]:
    """Top-level worker function (Windows spawn-safe) to parse a single EPUB."""
    epub_str, poet_slug = args
    try:
        data = parse_epub_poems(Path(epub_str), poet_slug)
        total_p = sum(len(v) for v in data["books_poems"].values())
        if total_p == 0:
            return (epub_str, None, "empty EPUB (0 parsed poems)")
        return (epub_str, data, None)
    except Exception as exc:
        return (epub_str, None, f"parse/zip error: {exc}")


def _quick_epub_title(epub_path: Path) -> Optional[str]:
    """Read dc:title from an EPUB OPF quickly for deduplication."""
    try:
        with zipfile.ZipFile(epub_path, "r") as zf:
            opf = next((n for n in zf.namelist() if n.endswith(".opf")), None)
            if not opf:
                return None
            soup = BeautifulSoup(zf.read(opf), "xml")
            title_el = soup.find("dc:title") or soup.find("title")
            return clean_display_text(title_el.text) if title_el and title_el.text else None
    except Exception:
        return None


def merge_missing_epubs(missing_dir: Path = MISSING_EPUBS_DIR, workers: int = 0) -> None:
    """
    Incrementally ingest all valid new EPUBs from missing_dir into public/data/
    while keeping all existing poets in manifest.json 100% intact.
    """
    manifest_path = OUTPUT_DATA_DIR / "manifest.json"
    if not manifest_path.exists():
        raise FileNotFoundError(f"Existing manifest not found: {manifest_path}")
    if not missing_dir.exists():
        raise FileNotFoundError(f"Missing EPUBs directory not found: {missing_dir}")

    existing_manifest = json.loads(manifest_path.read_text("utf-8"))
    existing_poets: List[Dict[str, Any]] = existing_manifest.get("poets", [])
    before_count = len(existing_poets)

    existing_slugs = {p["slug"].lower() for p in existing_poets}
    existing_names_norm = {normalize_persian(p["name"], unify_alef=True) for p in existing_poets}

    epub_files = sorted(missing_dir.glob("*.epub"))
    print(f"Existing poets in manifest.json: {before_count}")
    print(f"Scanning {len(epub_files)} EPUB files in {missing_dir}...")

    skipped: List[Tuple[str, str]] = []
    candidates: List[Tuple[str, str]] = []
    batch_slugs: set = set()
    batch_names: set = set()

    for epub_path in epub_files:
        fname_lower = epub_path.name.lower()
        if fname_lower in EXCLUDED_MISSING_EPUBS_LOWER:
            skipped.append((epub_path.name, EXCLUDED_MISSING_EPUBS_LOWER[fname_lower]))
            continue

        slug = epub_path.stem.lower()
        if slug in existing_slugs or slug in batch_slugs:
            skipped.append((epub_path.name, f"duplicate slug ({slug})"))
            continue

        title = _quick_epub_title(epub_path)
        if not title:
            skipped.append((epub_path.name, "corrupted archive or missing OPF title"))
            continue

        title_norm = normalize_persian(title, unify_alef=True)
        if title_norm in existing_names_norm or title_norm in batch_names:
            skipped.append((epub_path.name, f"duplicate poet name ({title})"))
            continue

        batch_slugs.add(slug)
        batch_names.add(title_norm)
        candidates.append((str(epub_path), slug))

    print(f"Valid new EPUBs to ingest: {len(candidates)} | Skipped: {len(skipped)}")

    # Parse new EPUBs in parallel (Windows-safe ProcessPoolExecutor)
    max_workers = workers if workers > 0 else max(1, min(os.cpu_count() or 4, 6))
    parsed_new: List[Dict[str, Any]] = []

    if max_workers > 1 and len(candidates) > 4:
        print(f"Parsing {len(candidates)} EPUBs using {max_workers} parallel workers...")
        with ProcessPoolExecutor(max_workers=max_workers) as pool:
            for idx, (epub_str, data, err) in enumerate(pool.map(_parse_epub_worker, candidates), 1):
                if err or not data:
                    skipped.append((Path(epub_str).name, err or "empty"))
                else:
                    parsed_new.append(data)
                if idx % 25 == 0 or idx == len(candidates):
                    print(f"  Parsed {idx}/{len(candidates)} EPUBs...", flush=True)
    else:
        for idx, item in enumerate(candidates, 1):
            epub_str, data, err = _parse_epub_worker(item)
            if err or not data:
                skipped.append((Path(epub_str).name, err or "empty"))
            else:
                parsed_new.append(data)

    # Write sharded poet & per-poet search files for every newly parsed poet
    next_poet_id = max((int(p.get("id", 0)) for p in existing_poets), default=0) + 1
    new_manifest_poets: List[Dict[str, Any]] = []
    search_dir = OUTPUT_DATA_DIR / "search"
    search_dir.mkdir(parents=True, exist_ok=True)

    for poet_data in parsed_new:
        poet_slug = poet_data["slug"]
        poet_dir = OUTPUT_DATA_DIR / "poets" / poet_slug
        if poet_dir.exists():
            shutil.rmtree(poet_dir)
        poet_dir.mkdir(parents=True, exist_ok=True)

        poet_poem_count = 0
        poet_couplet_count = 0
        manifest_books: List[Dict[str, Any]] = []
        poet_search_records: List[List[str]] = []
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

            public_poems: List[Dict[str, Any]] = []
            book_couplets = 0
            for poem in poems:
                poem.pop("_norm_full", None)
                book_couplets += len(poem["couplets"])
                public_poems.append(poem)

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

            poem_cursor = 0
            for cm in chunks_meta:
                chunk_file = cm["file"]
                chunk_slice = public_poems[poem_cursor : poem_cursor + cm["count"]]
                poem_cursor += cm["count"]
                for poem in chunk_slice:
                    title_norm = normalize_persian(poem["title"], unify_alef=True)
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

        new_manifest_poets.append(
            {
                "id": next_poet_id,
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
        next_poet_id += 1

    all_poets = existing_poets + new_manifest_poets
    print(f"Rebuilding global indexes across all {len(all_poets)} poets...")

    # Rebuild global_index, moshaereh, themes, and stats cleanly from on-disk poet JSONs
    global_search_entries: List[List[str]] = []
    moshaereh_starts: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    moshaereh_ends: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    moshaereh_total_starts: Counter = Counter()
    moshaereh_total_ends: Counter = Counter()
    theme_counts: Counter = Counter()
    theme_samples: Dict[str, List[Dict[str, str]]] = defaultdict(list)
    form_counts: Counter = Counter()

    total_poems = 0
    total_couplets = 0
    total_radif_detected = 0
    total_meter_tagged = 0

    # Fair per-poet cap (featured poets get higher weight, all poets represented)
    for poet_meta in all_poets:
        poet_slug = poet_meta["slug"]
        cap = 55 if poet_slug in FEATURED_POET_SLUGS else 12
        poet_mosh_start_seen: Counter = Counter()
        poet_mosh_end_seen: Counter = Counter()

        for book in poet_meta.get("books", []):
            book_slug = book["slug"]
            for ch in book.get("chunks", []):
                chunk_path = OUTPUT_DATA_DIR / ch["file"]
                chunk_file = Path(ch["file"]).name
                payload = json.loads(chunk_path.read_text("utf-8"))
                for poem in payload.get("poems", []):
                    couplets = poem.get("couplets", [])
                    total_poems += 1
                    total_couplets += len(couplets)
                    form = poem.get("form", "غزل")
                    form_counts[form] += 1
                    if poem.get("radif"):
                        total_radif_detected += 1
                    if poem.get("meter_hint"):
                        total_meter_tagged += 1

                    # Global search entry (title + first couplet)
                    if couplets:
                        first_c = couplets[0]
                        first_display = normalize_persian(
                            f"{first_c[0]} {first_c[1]}".strip(), unify_alef=False
                        )
                        title_display = normalize_persian(poem.get("title", ""), unify_alef=False)
                        global_search_entries.append(
                            [poem["id"], poet_slug, book_slug, chunk_file, title_display, first_display]
                        )

                    # Theme stats & diverse samples
                    for tname in poem.get("themes", []):
                        theme_counts[tname] += 1
                        samples = theme_samples[tname]
                        if len(samples) < 48:
                            poet_seen = sum(1 for s in samples if s["p"] == poet_slug)
                            if poet_seen < 2 and couplets:
                                samples.append(
                                    {
                                        "p": poet_slug,
                                        "id": poem["id"],
                                        "t": poem.get("title", ""),
                                        "b": couplets[0][0],
                                    }
                                )

                    # Mosha'ereh indexing
                    if form not in ("نثر", "شعر نو") and poet_slug not in PROSE_POETS:
                        for b_i, (m1, m2) in enumerate(couplets):
                            if not m1 or not m2 or len(m1) > 95 or len(m2) > 95:
                                continue
                            first_ch = moshaereh_first_letter(m1)
                            last_ch = moshaereh_last_letter(m2)
                            if first_ch:
                                moshaereh_total_starts[first_ch] += 1
                                if poet_mosh_start_seen[first_ch] < cap:
                                    poet_mosh_start_seen[first_ch] += 1
                                    moshaereh_starts[first_ch].append(
                                        {"p": poet_slug, "id": poem["id"], "b": b_i, "m1": m1, "m2": m2}
                                    )
                            if last_ch:
                                moshaereh_total_ends[last_ch] += 1
                                if poet_mosh_end_seen[last_ch] < cap:
                                    poet_mosh_end_seen[last_ch] += 1
                                    moshaereh_ends[last_ch].append(
                                        {"p": poet_slug, "id": poem["id"], "b": b_i, "m1": m1, "m2": m2}
                                    )

    # Remove stale global_index shards before writing new ones
    for old_gi in search_dir.glob("global_index*.json"):
        old_gi.unlink()

    global_search_chunks = write_sharded_list(
        global_search_entries,
        search_dir,
        "global_index",
        wrapper_fn=lambda chunk, part, total: {
            "part": part,
            "total_parts": total,
            "fields": ["id", "poet", "book", "file", "title", "first_couplet"],
            "items": chunk,
        },
    )

    # Write Mosha'ereh letter indexes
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

    # Write Themes Catalog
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

    # Write compact sharded poem metadata index for fast Search Studio facet/rhyme filtering
    build_meta_search_index(all_poets)

    # Write Updated Root Manifest
    manifest_payload = {
        "version": "1.0.0",
        "stats": {
            "poet_count": len(all_poets),
            "poem_count": total_poems,
            "couplet_count": total_couplets,
            "radif_detected_count": total_radif_detected,
            "meter_tagged_count": total_meter_tagged,
            "forms": dict(form_counts),
        },
        "global_search_shards": [f"search/{cm['file']}" for cm in global_search_chunks],
        "moshaereh_letters": mosh_manifest,
        "poets": all_poets,
    }
    manifest_path.write_bytes(
        json.dumps(manifest_payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    )

    # Compute final footprint
    total_bytes = sum(p.stat().st_size for p in OUTPUT_DATA_DIR.rglob("*.json"))
    print("\n=== INCREMENTAL MERGE COMPLETE ===")
    print(f"  Poets before -> after : {before_count} -> {len(all_poets)} (+{len(new_manifest_poets)})")
    print(f"  Total poems           : {total_poems:,}")
    print(f"  Total couplets        : {total_couplets:,}")
    print(f"  Global search shards  : {len(global_search_chunks)}")
    print(f"  public/data size      : {total_bytes / (1024 * 1024):.2f} MB")
    print(f"  Skipped files ({len(skipped)}):")
    for fn, reason in skipped:
        print(f"    - {fn}: {reason}")


def build_meta_search_index(all_poets: Sequence[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """
    Build a compact sharded poem metadata index (`search/meta_index_partN.json`)
    from on-disk poet chunks so Search Studio can evaluate form/meter/theme/rhyme
    filters in milliseconds without scanning 500+ MB of full book chunks.
    """
    search_dir = OUTPUT_DATA_DIR / "search"
    search_dir.mkdir(parents=True, exist_ok=True)
    for old_meta in search_dir.glob("meta_index*.json"):
        old_meta.unlink()

    forms: List[str] = []
    form_map: Dict[str, int] = {}
    meters: List[str] = []
    meter_map: Dict[str, int] = {}
    themes: List[str] = []
    theme_map: Dict[str, int] = {}
    items: List[List[Any]] = []

    for poet_idx, poet_meta in enumerate(all_poets):
        for book_idx, book in enumerate(poet_meta.get("books", [])):
            for chunk_idx, ch in enumerate(book.get("chunks", [])):
                chunk_path = OUTPUT_DATA_DIR / ch["file"]
                if not chunk_path.exists():
                    continue
                payload = json.loads(chunk_path.read_text("utf-8"))
                for poem in payload.get("poems", []):
                    form_name = poem.get("form") or "غزل"
                    fi = form_map.get(form_name)
                    if fi is None:
                        fi = len(forms)
                        forms.append(form_name)
                        form_map[form_name] = fi

                    meter_name = (poem.get("meter_hint") or {}).get("meter_name") or ""
                    mi = -1
                    if meter_name:
                        mi = meter_map.get(meter_name)
                        if mi is None:
                            mi = len(meters)
                            meters.append(meter_name)
                            meter_map[meter_name] = mi

                    theme_mask = 0
                    for tname in poem.get("themes", []):
                        ti = theme_map.get(tname)
                        if ti is None:
                            ti = len(themes)
                            themes.append(tname)
                            theme_map[tname] = ti
                        theme_mask |= 1 << ti

                    items.append(
                        [
                            poem["id"],
                            poet_idx,
                            book_idx,
                            chunk_idx,
                            fi,
                            mi,
                            theme_mask,
                            poem.get("radif") or "",
                            poem.get("qafieh") or "",
                        ]
                    )

    header_bytes = len(
        json.dumps(
            {"forms": forms, "meters": meters, "themes": themes},
            ensure_ascii=False,
            separators=(",", ":"),
        ).encode("utf-8")
    )
    meta_chunks = write_sharded_list(
        items,
        search_dir,
        "meta_index",
        wrapper_fn=lambda chunk, part, total: {
            "part": part,
            "total_parts": total,
            "forms": forms,
            "meters": meters,
            "themes": themes,
            "items": chunk,
        },
        max_bytes=MAX_CHUNK_BYTES - header_bytes - 128,
    )
    # Normalize single-part edge case so meta_index_part1.json always exists
    single_path = search_dir / "meta_index.json"
    if single_path.exists():
        part1_path = search_dir / "meta_index_part1.json"
        single_path.replace(part1_path)
        if meta_chunks:
            meta_chunks[0]["file"] = "meta_index_part1.json"

    total_meta_bytes = sum(cm["size_bytes"] for cm in meta_chunks)
    print(
        f"  Meta search index: {len(items):,} poems across {len(meta_chunks)} shard(s) "
        f"({total_meta_bytes / (1024 * 1024):.2f} MB)"
    )
    return meta_chunks


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Persian Poetry Corpus ETL & Incremental Merge Pipeline"
    )
    parser.add_argument(
        "--merge-missing",
        action="store_true",
        help="Incrementally merge valid EPUBs from ./missing_epubs/ alongside existing poets in ./public/data/.",
    )
    parser.add_argument(
        "--full-rebuild",
        action="store_true",
        help="Rebuild the entire corpus from scratch using ./raw_epubs/.",
    )
    parser.add_argument(
        "--build-meta-index",
        action="store_true",
        help="Rebuild only search/meta_index_partN.json from existing ./public/data/manifest.json and chunks.",
    )
    parser.add_argument(
        "--workers",
        type=int,
        default=0,
        help="Number of parallel worker processes for --merge-missing (0 = auto).",
    )
    args = parser.parse_args()

    if args.build_meta_index:
        manifest_path = OUTPUT_DATA_DIR / "manifest.json"
        manifest = json.loads(manifest_path.read_text("utf-8"))
        build_meta_search_index(manifest.get("poets", []))
    elif args.full_rebuild:
        build_corpus()
    elif args.merge_missing or (not RAW_EPUBS_DIR.exists() and MISSING_EPUBS_DIR.exists()):
        merge_missing_epubs(MISSING_EPUBS_DIR, workers=args.workers)
    else:
        build_corpus()


if __name__ == "__main__":
    main()