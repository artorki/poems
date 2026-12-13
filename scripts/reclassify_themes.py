#!/usr/bin/env python3
"""
Upgraded High-Precision Thematic Classifier for the Persian Poetry Corpus.

Fixes 4 systematic weaknesses of the initial Phase 1 raw-count classifier:
  1. Removes high-frequency homographs/stop-like words ('نام', 'نیک', 'بد', 'باد', 'شاه', 'ماه')
     that skewed >51% of poems into 'پند و حکمت' and misclassified Hafez Ghazals as epic.
  2. Uses 3-tier specificity weights (Core 3.0, Domain 1.8, Supporting 0.9) with
     Persian suffix stemming (ها، های، ان، ی، م، ت، ش، ا...).
  3. Applies sublinear TF damping (1 + 0.45 * ln(count)), radif de-inflation (capping
     repeated radif words at count=1), and distinct-keyword diversity bonus.
  4. Adds epic disambiguation guard & short-poem (Rubaiyat/Dobeyti) threshold adaptation
     plus a 55% secondary-theme ratio gate to prevent noisy secondary tags.
"""

from __future__ import annotations

import json
import math
import re
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any, Dict, List, Set, Tuple

DATA_DIR = Path(__file__).resolve().parent.parent / "public" / "data"

DIACRITICS_RE = re.compile(r"[\u064b-\u065f\u0670\u06d6-\u06ed\u0640]")
SEARCH_PUNCT_RE = re.compile(r"[.,،؛:؟!«»\"'()\[\]{}\-—–…□*•·/\\]+")
WHITESPACE_RE = re.compile(r"\s+")

# 3-Tier Weighted Classical Persian Poetry Thematic Lexicon
# Tiers: core (3.0), domain (1.8), supporting (0.9)
WEIGHTED_THEMES: List[Dict[str, Any]] = [
    {
        "id": "eshgh-vesal",
        "name": "عشق و وصال",
        "core": [
            "عشق", "عاشق", "معشوق", "وصال", "دلبر", "دلدار", "بوسه", "آغوش",
            "شیفته", "شیدا", "محبت", "مهرورزی", "معشوقه", "دلباخته", "عاشقی",
        ],
        "domain": [
            "یار", "نگار", "زلف", "گیسو", "رخسار", "مژگان", "ابرو", "جمال",
            "وصل", "شوق", "صنم", "مونس", "همدم", "خلوت", "دلبری", "ناز", "کرشمه",
            "غمزه", "عارض", "عذار", "طره", "کاکل", "خال", "خط", "چشمک",
        ],
        "supporting": [
            "لب", "رخ", "چشم", "حسن", "دوست", "کنار", "مهر", "محبوب", "شاهد",
        ],
    },
    {
        "id": "feragh-hasrat",
        "name": "فراق و حسرت",
        "core": [
            "فراق", "هجر", "هجران", "جدایی", "حسرت", "اندوه", "فغان", "ماتم",
            "سوگ", "افسوس", "دریغ", "دریغا", "غربت", "تنهایی", "بیکس", "دلتنگ",
            "دلتنگی", "اشکبار", "غمگین", "غمناک", "نالان", "گریان",
        ],
        "domain": [
            "دوری", "غم", "درد", "داغ", "ناله", "آه", "اشک", "گریه", "انتظار",
            "غریب", "سوز", "گداز", "پریشان", "سرگردان", "بیقرار", "محنت", "ملال",
            "زاری", "شیون", "نوحه", "آوارگی", "بیدل", "خونین",
        ],
        "supporting": [
            "خسته", "شکسته", "تلخ", "تاریک", "سرد", "خاموش",
        ],
    },
    {
        "id": "erfan-soluk",
        "name": "عرفان و سلوک",
        "core": [
            "عرفان", "عارف", "صوفی", "درویش", "قلندر", "مرشد", "طریقت", "سلوک",
            "سالک", "توحید", "وحدت", "سماع", "خرقه", "خانقاه", "معرفت", "شهود",
            "تجلی", "مناجات", "تسبیح", "محراب", "سجاده", "فنا", "بقا", "لاهوت",
            "ناسوت", "جبروت", "ملکوت", "کشف", "کرامت", "زاهد", "صومعه", "چله",
        ],
        "domain": [
            "پیر", "حقیقت", "شریعت", "الهی", "جانان", "روح", "ذکر", "اسرار",
            "غیب", "سجده", "کعبه", "دیر", "مغان", "خلوتگاه", "توبه", "تقوا",
            "اخلاص", "توکل", "حیرت", "مقام", "حال", "وجد", "نیاز", "دعا",
            "تضرع", "پاکباز", "وارسته", "حق",
        ],
        "supporting": [
            "خدا", "رب", "نور", "نفس", "ایمان", "دین", "مسجد", "نماز",
        ],
    },
    {
        "id": "mey-saghi",
        "name": "می و ساقی",
        "core": [
            "می", "شراب", "باده", "ساقی", "ساغر", "پیاله", "سبو", "میخانه",
            "میکده", "خرابات", "مستی", "مخمور", "خمار", "رند", "رندی", "مطرب",
            "صراحی", "میگسار", "بادهنوش", "خراباتی", "خمخانه", "میفروش",
        ],
        "domain": [
            "جام", "قدح", "خم", "خمره", "مست", "چنگ", "دف", "بزم", "جرعه",
            "دردی", "ارغوانی", "نشاط", "طرب", "عشرت", "مستانه", "سرمست",
            "هشیار", "میپرست", "رباب", "عود", "بربط", "تنبور",
        ],
        "supporting": [
            "نی", "مجلس", "لعل", "شادی", "خنده", "پیمانه",
        ],
    },
    {
        "id": "tabiat-bahar",
        "name": "طبیعت و بهار",
        "core": [
            "بهار", "گلستان", "گلشن", "چمن", "لاله", "نرگس", "بنفشه", "سوسن",
            "سنبل", "نسترن", "یاسمن", "شمشاد", "صنوبر", "بلبل", "هزاردستان",
            "قمری", "صبا", "شبنم", "نوروز", "ارغوان", "خزان", "پاییز", "زمستان",
            "باران", "برف", "شکوفه", "غنچه", "بستان", "بوستان", "جویبار",
        ],
        "domain": [
            "گل", "باغ", "سرو", "نسیم", "ابر", "رود", "جوی", "دریا", "کوه",
            "دشت", "صحرا", "خورشید", "ستاره", "سحر", "سپیده", "سبزه", "درخت",
            "شاخه", "برگ", "میوه", "باغبان", "مرغزار", "لالهزار", "چشمه", "موج",
        ],
        "supporting": [
            "صبح", "آسمان", "آفتاب", "سایه", "خار", "آب",
        ],
    },
    {
        "id": "pand-hekmat",
        "name": "پند و حکمت",
        "core": [
            "پند", "نصیحت", "حکمت", "حکیم", "قناعت", "تواضع", "جوانمردی",
            "مروت", "سخاوت", "عبرت", "انصاف", "عدالت", "پرهیز", "خردمند",
            "اندرز", "موعظه", "فضیلت", "رستگاری", "آزادگی", "خویشتنداری",
        ],
        "domain": [
            "خرد", "دانش", "ادب", "هنر", "عدل", "صبر", "شکیب", "کبر", "حرص",
            "آز", "طمع", "بخشش", "کرم", "راستی", "دروغ", "تجربه", "تأمل",
            "تدبیر", "همت", "کوشش", "آبرو", "ننگ", "دانا", "نادان", "جاهل",
            "عاقل", "نیکویی", "نیکبخت", "پارسایی", "درستی", "امانت", "شرم",
        ],
        "supporting": [
            "علم", "نیکی", "بدی", "ظلم", "تلاش", "عقل", "گناه", "ثواب",
        ],
    },
    {
        "id": "hamaseh-pahlevani",
        "name": "حماسه و پهلوانی",
        "core": [
            "رستم", "سهراب", "سیاوش", "اسفندیار", "کیخسرو", "کاووس", "فریدون",
            "ضحاک", "افراسیاب", "توران", "پهلوان", "لشکر", "سپاه", "نبرد",
            "رزم", "گرز", "خفتان", "رخش", "درفش", "پیکار", "رزمگاه", "سپهبد",
            "یلان", "پهلوانی", "جنگاور", "بهمن", "گیو", "طوس", "گودرز", "بیژن",
        ],
        "domain": [
            "ایران", "پادشاه", "سوار", "یل", "گرد", "دلیر", "جنگ", "میدان",
            "شمشیر", "نیزه", "کمان", "سپر", "زره", "خود", "پیروز", "کین",
            "خنجر", "سواران", "دشمنان", "هزیمت", "کمند", "کشتار", "دلیران",
        ],
        "supporting": [
            "تیغ", "اسب", "پیروزی", "شجاعت", "مردانگی",
        ],
    },
    {
        "id": "shekayat-ruzegar",
        "name": "شکایت از روزگار",
        "core": [
            "روزگار", "زمانه", "گردون", "دهر", "بیداد", "بیوفا", "بیوفایی",
            "ناکسان", "بدخواه", "شکایت", "بیبقا", "ناسازگار", "ستمگر", "نامردمی",
            "فریادرس", "تیربخت", "نگونبخت", "سفله", "دونپرور", "نامراد",
        ],
        "domain": [
            "چرخ", "فلک", "سپهر", "دوران", "بخت", "طالع", "تقدیر", "قضا",
            "قدر", "جفا", "ستم", "فریب", "نیرنگ", "دون", "حسود", "رقیب",
            "فتنه", "آشوب", "بلا", "آفت", "گله", "مرگ", "اجل", "فانی", "زوال",
            "گذران", "غدر", "مکر", "حیله",
        ],
        "supporting": [
            "دشمن", "رنج", "سختی", "نومید", "ناامید",
        ],
    },
]

TIER_WEIGHTS = {"core": 3.0, "domain": 1.8, "supporting": 0.9}
STEM_SUFFIXES = ("های", "ها", "ان", "ات", "ام", "اش", "یم", "ید", "ند", "ی", "م", "ت", "ش", "ا")


def normalize_persian(text: str) -> str:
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
        .replace("آ", "ا")
        .replace("أ", "ا")
        .replace("إ", "ا")
        .replace("ٱ", "ا")
    )
    t = re.sub(r"\u200c+", "", t)
    t = SEARCH_PUNCT_RE.sub(" ", t)
    t = WHITESPACE_RE.sub(" ", t).strip()
    return t


# Precompute lookup tables: normalized_kw -> (theme_idx, weight, tier)
KW_LOOKUP: Dict[str, List[Tuple[int, float, str]]] = defaultdict(list)
for t_idx, t_def in enumerate(WEIGHTED_THEMES):
    for tier, weight in TIER_WEIGHTS.items():
        for kw in t_def[tier]:
            nkw = normalize_persian(kw)
            if nkw:
                KW_LOOKUP[nkw].append((t_idx, weight, tier))


def stem_token(tok: str) -> str:
    if tok in KW_LOOKUP:
        return tok
    for suf in STEM_SUFFIXES:
        if len(tok) > len(suf) + 2 and tok.endswith(suf):
            cand = tok[: -len(suf)]
            if cand in KW_LOOKUP:
                return cand
    return tok


def classify_poem_themes(
    couplets: List[List[str]],
    radif: str = "",
    book_slug: str = "",
    poet_slug: str = "",
) -> List[str]:
    full_text = " ".join(m for c in couplets for m in c if m)
    norm_text = normalize_persian(full_text)
    if not norm_text:
        return []

    radif_tokens: Set[str] = set(normalize_persian(radif).split()) if radif else set()
    raw_tokens = norm_text.split()
    stemmed_counts: Counter = Counter()
    for tok in raw_tokens:
        st = stem_token(tok)
        if st in KW_LOOKUP:
            stemmed_counts[st] += 1

    # Cap radif tokens at count=1 to avoid artificial repetition inflation
    for rt in radif_tokens:
        st_rt = stem_token(rt)
        if st_rt in stemmed_counts:
            stemmed_counts[st_rt] = 1

    theme_scores: List[float] = [0.0] * len(WEIGHTED_THEMES)
    theme_unique: List[int] = [0] * len(WEIGHTED_THEMES)
    theme_core_hits: List[int] = [0] * len(WEIGHTED_THEMES)

    for st_kw, cnt in stemmed_counts.items():
        tf_damp = 1.0 + 0.45 * math.log(cnt)
        for t_idx, weight, tier in KW_LOOKUP[st_kw]:
            theme_scores[t_idx] += weight * tf_damp
            theme_unique[t_idx] += 1
            if tier == "core":
                theme_core_hits[t_idx] += 1

    # Distinct-keyword diversity bonus
    for i in range(len(WEIGHTED_THEMES)):
        if theme_unique[i] >= 2:
            theme_scores[i] += 0.75 * (theme_unique[i] - 1)

    # Contextual disambiguation for Epic (index 6: حماسه و پهلوانی)
    epic_idx = 6
    if book_slug == "shahnameh" or poet_slug == "ferdousi":
        if theme_unique[epic_idx] >= 1:
            theme_scores[epic_idx] += 2.2
    else:
        # Non-Shahnameh poems require genuine epic evidence (at least 1 core epic term or >=3 distinct epic terms)
        if theme_core_hits[epic_idx] == 0 and theme_unique[epic_idx] < 3:
            theme_scores[epic_idx] = 0.0

    # Short-poem adaptive threshold (Rubaiyat / Dobeyti <= 4 couplets)
    is_short = len(couplets) <= 4
    min_score = 1.8 if is_short else 2.7

    ranked = [
        (theme_scores[i], theme_unique[i], WEIGHTED_THEMES[i]["name"])
        for i in range(len(WEIGHTED_THEMES))
        if theme_scores[i] >= min_score
    ]
    if not ranked:
        return []

    ranked.sort(key=lambda x: (-x[0], -x[1], x[2]))
    top_score, _, top_name = ranked[0]
    selected = [top_name]

    # Secondary theme only if strongly present (>= 55% of primary theme score)
    if len(ranked) >= 2 and ranked[1][0] >= top_score * 0.55 and ranked[1][0] >= min_score:
        selected.append(ranked[1][2])

    return selected


def run_reclassification() -> None:
    poet_files = sorted(
        p for p in (DATA_DIR / "poets").rglob("*.json") if p.name != "bio.json"
    )
    total_poems = 0
    untagged = 0
    one_theme = 0
    two_themes = 0
    theme_counts: Counter = Counter()
    theme_samples: Dict[str, List[Dict[str, str]]] = defaultdict(list)
    hafez_epic = 0

    for pf in poet_files:
        payload = json.loads(pf.read_text("utf-8"))
        poet_slug = payload.get("poet", "")
        book_slug = payload.get("book", "")
        changed = False

        for poem in payload.get("poems", []):
            total_poems += 1
            new_themes = classify_poem_themes(
                poem.get("couplets", []),
                radif=poem.get("radif", ""),
                book_slug=book_slug,
                poet_slug=poet_slug,
            )
            if poem.get("themes") != new_themes:
                poem["themes"] = new_themes
                changed = True

            if not new_themes:
                untagged += 1
            elif len(new_themes) == 1:
                one_theme += 1
            else:
                two_themes += 1

            if poet_slug == "hafez" and "حماسه و پهلوانی" in new_themes:
                hafez_epic += 1

            for tname in new_themes:
                theme_counts[tname] += 1
                # Collect diverse representative samples (up to 48 per theme, max 3 per poet)
                samples = theme_samples[tname]
                if len(samples) < 48:
                    poet_seen = sum(1 for s in samples if s["p"] == poet_slug)
                    if poet_seen < 3 and poem.get("couplets"):
                        samples.append(
                            {
                                "p": poet_slug,
                                "id": poem["id"],
                                "t": poem["title"],
                                "b": poem["couplets"][0][0],
                            }
                        )

        if changed:
            pf.write_bytes(
                json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            )

    # Rebuild /public/data/themes.json with upgraded lexicon & balanced samples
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
    (DATA_DIR / "themes.json").write_bytes(
        json.dumps(themes_payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    )

    print(f"Reclassified {total_poems:,} poems cleanly.")
    print(f"Untagged (0 themes): {untagged:,} ({untagged / total_poems * 100:.1f}%)")
    print(f"1 theme: {one_theme:,} | 2 themes: {two_themes:,}")
    print(f"Hafez misclassified as حماسه و پهلوانی: {hafez_epic}")
    print("\nUpgraded theme distribution:")
    for t in WEIGHTED_THEMES:
        cnt = theme_counts[t["name"]]
        print(f"  {t['name']:<22}: {cnt:>6,} ({cnt / total_poems * 100:4.1f}%)")


if __name__ == "__main__":
    run_reclassification()
