#!/usr/bin/env python3
"""
Algorithmic Persian Prosody (Aruz / عروض) Baseline Engine.

Estimates syllable weights (short 'U', long '—', overlong '— U') from Persian
orthography and matches hemistichs against the 30 most common classical Persian
meters (بحور شعر فارسی) with a normalized confidence score.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Dict, List, Optional, Sequence, Tuple

# Diacritics & orthographic constants
SHORT_VOWELS = "\u064e\u064f\u0650"  # Fatha, Damma, Kasra
SHADDA = "\u0651"
SUKUN = "\u0652"
TANWIN = "\u064b\u064c\u064d"
ALL_DIACRITICS_RE = re.compile(r"[\u064b-\u065f\u0670\u06d6-\u06ed\u0640]")
NON_PERSIAN_RE = re.compile(r"[^\u0621-\u064a\u067e\u0686\u0698\u06a9\u06af\u06cc\u064b-\u0652\u200c\s]")

# Common Persian monosyllabic / short-ending function words
SHORT_FUNCTION_WORDS = {
    "که", "چه", "به", "نه", "و", "ز", "چو", "تو", "دو", "من", "در", "بر", "از", "با", "تا", "یا"
}
LONG_MONOSYLLABLES = {"با", "تا", "یا", "ما", "را", "جا", "پا", "نا", "لا", "آ", "او", "کو", "مو", "رو", "سو", "بو", "جو", "خو"}
WAW_MADULA_PREFIXES = ("خوا", "خوی", "خوش", "خور", "خود")
SHORT_OPEN_TRILITERALS = {
    "خرد", "سخن", "چمن", "وطن", "دگر", "پدر", "پسر", "نظر", "قمر", "سفر", "جگر",
    "بدن", "دهن", "کمر", "ثمر", "بشر", "خبر", "خطر", "گذر", "حذر", "اثر", "نفر",
    "مگر", "اگر",
}


@dataclass(frozen=True)
class ClassicalMeter:
    name: str
    pattern: str          # Human-readable pattern with foot separators
    compact: str          # Compact string of 'U' and '-' for fast alignment
    form_affinity: Tuple[str, ...] = ()


# 30 most common classical Persian meters (U = short, - = long)
CLASSICAL_METERS: Tuple[ClassicalMeter, ...] = (
    ClassicalMeter("هزج مثمن سالم", "U — — — | U — — — | U — — — | U — — —", "U---U---U---U---", ("غزل", "قصیده")),
    ClassicalMeter("هزج مسدس محذوف", "U — — — | U — — — | U — —", "U---U---U--", ("مثنوی", "دوبیتی")),
    ClassicalMeter("هزج مثمن اخرب", "— — U | U — — — | — — U | U — — —", "--UU-----UU---", ("غزل",)),
    ClassicalMeter("هزج مثمن اخرب مکفوف محذوف", "— — U | U — — U | U — — U | U — —", "--UU--UU--UU--", ("غزل", "قصیده")),
    ClassicalMeter("هزج مسدس اخرب مقبوض محذوف", "— — U | U — U — | U — —", "--UU-U-U--", ("مثنوی", "غزل")),
    ClassicalMeter("هزج مثمن مقبوض", "U — U — | U — U — | U — U — | U — U —", "U-U-U-U-U-U-U-U-", ("غزل",)),
    ClassicalMeter("رمل مثمن محذوف", "— U — — | — U — — | — U — — | — U —", "-U---U---U---U-", ("غزل", "قصیده")),
    ClassicalMeter("رمل مثمن سالم", "— U — — | — U — — | — U — — | — U — —", "-U---U---U---U--", ("غزل",)),
    ClassicalMeter("رمل مسدس محذوف", "— U — — | — U — — | — U —", "-U---U---U-", ("مثنوی", "غزل")),
    ClassicalMeter("رمل مثمن مخبون محذوف", "— U — — | U U — — | U U — — | U U —", "-U--UU--UU--UU-", ("غزل", "قصیده")),
    ClassicalMeter("رمل مثمن مشکول", "U U — U | — U — — | U U — U | — U — —", "UU-U-U--UU-U-U--", ("غزل",)),
    ClassicalMeter("رمل مسدس مخبون محذوف", "— U — — | U U — — | U U —", "-U--UU--UU-", ("غزل", "قطعه")),
    ClassicalMeter("مضارع مثمن اخرب", "— — U | — U — — | — — U | — U — —", "--U-U----U-U--", ("غزل",)),
    ClassicalMeter("مضارع مثمن اخرب مکفوف محذوف", "— — U | — U — U | U — — U | — U —", "--U-U-UU--U-U-", ("غزل", "قصیده")),
    ClassicalMeter("مضارع مسدس اخرب", "— — U | — U — U | U — —", "--U-U-UU--", ("غزل",)),
    ClassicalMeter("مجتث مثمن مخبون محذوف", "U — U — | U U — — | U — U — | U U —", "U-U-UU--U-U-UU-", ("غزل", "قصیده", "قطعه")),
    ClassicalMeter("مجتث مثمن مخبون اصلم", "U — U — | U U — — | U — U — | — —", "U-U-UU--U-U---", ("غزل",)),
    ClassicalMeter("متقارب مثمن محذوف", "U — — | U — — | U — — | U —", "U--U--U--U-", ("مثنوی", "قصیده")),
    ClassicalMeter("متقارب مثمن سالم", "U — — | U — — | U — — | U — —", "U--U--U--U--", ("غزل", "مثنوی")),
    ClassicalMeter("متقارب مثمن اثلم", "— — | U — — | — — | U — —", "--U----U--", ("غزل",)),
    ClassicalMeter("خفیف مسدس مخبون محذوف", "— U — — | U — U — | U U —", "-U--U-U-UU-", ("مثنوی", "غزل", "قصیده")),
    ClassicalMeter("رجز مثمن سالم", "— — U — | — — U — | — — U — | — — U —", "--U---U---U---U-", ("غزل", "قصیده")),
    ClassicalMeter("رجز مثمن مطوی مخبون", "— U U — | U — U — | — U U — | U — U —", "-UU-U-U--UU-U-U-", ("غزل",)),
    ClassicalMeter("رجز مسدس سالم", "— — U — | — — U — | — — U —", "--U---U---U-", ("غزل",)),
    ClassicalMeter("سریع مسدس مطوی مکشوف", "— U U — | — U U — | — U —", "-UU--UU--U-", ("مثنوی", "غزل")),
    ClassicalMeter("منسرح مثمن مطوی مکشوف", "— U U — | — U — U | — U U — | — U —", "-UU--U-U-UU--U-", ("غزل", "قصیده")),
    ClassicalMeter("منسرح مثمن مطوی منحور", "— U U — | — U — U | — U U — | —", "-UU--U-U-UU--", ("غزل",)),
    ClassicalMeter("متدارک مثمن مخبون", "U U — | U U — | U U — | U U —", "UU-UU-UU-UU-", ("غزل",)),
    ClassicalMeter("کامل مثمن سالم", "U U — U — | U U — U — | U U — U — | U U — U —", "UU-U-UU-U-UU-U-UU-U-", ("غزل",)),
    ClassicalMeter("رباعی (هزج اخرب مقبوض ابتر)", "— — U | U — U — | U — — U | U —", "--UU-U-U--UU-", ("رباعی",)),
    ClassicalMeter("رباعی (هزج اخرب مکفوف مجبوب)", "— — U | U — — U | U — — U | —", "--UU--UU--U-", ("رباعی",)),
)


def _clean_for_scansion(text: str) -> str:
    """Normalize Persian letters while preserving short vowel diacritics when present."""
    t = text.replace("ي", "ی").replace("ك", "ک").replace("ة", "ه").replace("ى", "ی")
    t = t.replace("أ", "ا").replace("إ", "ا").replace("ؤ", "و").replace("ئ", "ی")
    t = t.replace("\u0640", "")  # tatweel
    t = NON_PERSIAN_RE.sub(" ", t)
    t = re.sub(r"\s+", " ", t).strip()
    return t


def _strip_diacritics(word: str) -> str:
    return ALL_DIACRITICS_RE.sub("", word)


def _scan_word(raw_word: str) -> str:
    """
    Approximate Persian prosodic syllable weights for a single word.
    Returns a compact string of 'U' (short) and '-' (long).
    Overlong syllables (CVCC / CV:C) emit '-U'.
    """
    base = _strip_diacritics(raw_word)
    if not base:
        return ""

    # Handle exact high-frequency function words
    if base == "و":
        return "U"
    if base in LONG_MONOSYLLABLES:
        return "-"
    if base in ("که", "چه", "به", "نه", "ز"):
        return "U"
    if base in ("تو", "چو", "دو"):
        return "U"
    if base in ("من", "در", "بر", "از", "هم", "گر", "ور", "کز", "وز", "آن", "این"):
        return "-"

    # Expand shadda first if present in raw_word so later rules don't get overwritten
    work = base
    if SHADDA in raw_word:
        expanded = []
        for ch in raw_word:
            if ch == SHADDA and expanded:
                expanded.append(expanded[-1])
            elif ch not in SHORT_VOWELS and ch != SUKUN and ch not in TANWIN:
                expanded.append(ch)
        work = "".join(expanded)

    # Normalize waw-e-madula (خواب -> خاب, خوش -> خش)
    for pref in WAW_MADULA_PREFIXES:
        if work.startswith(pref):
            work = "خ" + work[2:]
            break

    if work in SHORT_OPEN_TRILITERALS:
        return "U-"

    n = len(work)
    if n == 1:
        return "U"

    syllables: List[str] = []
    i = 0
    long_vowel_letters = {"ا", "و", "ی"}

    while i < n:
        ch = work[i]
        # Initial alif-madda 'آ' is always a long syllable (CV:)
        if ch == "آ":
            if i + 1 == n - 1 and work[i + 1] not in long_vowel_letters:
                # e.g., آن، آب، آه -> overlong '-U'
                syllables.append("-U")
                i += 2
            else:
                syllables.append("-")
                i += 1
            continue

        # Standard consonant onset
        nxt = work[i + 1] if i + 1 < n else ""
        nxt2 = work[i + 2] if i + 2 < n else ""
        nxt3 = work[i + 3] if i + 3 < n else ""

        # Case 1: Consonant + Long Vowel (ا, و, ی)
        if nxt in long_vowel_letters:
            # Check for overlong CV:C (consonant + long vowel + consonant not followed by vowel)
            if nxt2 and nxt2 not in long_vowel_letters:
                if i + 2 == n - 1:
                    # Word-final CV:C (e.g., یار، ماه) -> overlong '-U'
                    syllables.append("-U")
                    i += 3
                elif nxt3 and nxt3 not in long_vowel_letters and nxt3 != "ه":
                    if i + 3 == n - 1:
                        # Word-final CV:CC (e.g., دوست، راست، پوست) -> single overlong '-U'
                        syllables.append("-U")
                        i += 4
                    else:
                        syllables.append("-U")
                        i += 3
                else:
                    syllables.append("-")
                    i += 2
            else:
                syllables.append("-")
                i += 2
            continue

        # Case 2: Word-final silent 'ه' (های غیرملفوظ e.g., خانه، جامه)
        if nxt == "ه" and i + 1 == n - 1:
            syllables.append("U")
            i += 2
            continue

        # Case 3: Consonant + Consonant
        if nxt and nxt not in long_vowel_letters:
            # End of word: CVC (e.g., دل، سر) -> long '-'
            if i + 1 == n - 1:
                syllables.append("-")
                i += 2
            # CVCC at end of word (e.g., عشق، بخت، دست) -> overlong '-U'
            elif i + 2 == n - 1 and nxt2 not in long_vowel_letters:
                syllables.append("-U")
                i += 3
            # Followed by long vowel -> CV + CV: (e.g., جهان -> ج + هان)
            elif nxt2 in long_vowel_letters:
                syllables.append("U")
                i += 1
            else:
                # Default CVC syllable
                syllables.append("-")
                i += 2
            continue

        # Trailing single consonant
        syllables.append("U")
        i += 1

    return "".join(syllables)


def scan_hemistich(text: str) -> str:
    """Return compact prosodic pattern ('U' and '-') for a Persian hemistich."""
    cleaned = _clean_for_scansion(text)
    if not cleaned:
        return ""
    tokens = re.split(r"[\s\u200c]+", cleaned)
    parts: List[str] = []
    for tok in tokens:
        if not tok:
            continue
        parts.append(_scan_word(tok))
    pattern = "".join(parts)
    # Prosodic rule: final syllable of a Persian hemistich is always treated as long '-'
    if pattern and pattern.endswith("U"):
        pattern = pattern[:-1] + "-"
    return pattern


def _levenshtein_similarity(a: str, b: str) -> float:
    """Normalized edit similarity in [0.0, 1.0] between two compact syllable strings."""
    if not a or not b:
        return 0.0
    la, lb = len(a), len(b)
    if abs(la - lb) > max(la, lb) * 0.5:
        return 0.0
    prev = list(range(lb + 1))
    for i, ca in enumerate(a, 1):
        curr = [i] + [0] * lb
        for j, cb in enumerate(b, 1):
            cost = 0 if ca == cb else 1
            curr[j] = min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost)
        prev = curr
    dist = prev[lb]
    return max(0.0, 1.0 - dist / max(la, lb))


def estimate_meter(
    couplets: Sequence[Sequence[str]],
    form_hint: Optional[str] = None,
    max_hemistichs: int = 6,
) -> Optional[Dict[str, object]]:
    """
    Estimate the classical Persian meter of a poem from its couplets.
    Returns dict with meter_name, scansion_pattern, confidence (0.0-1.0),
    or None if the poem is prose or has insufficient metrical signal.
    """
    if form_hint in ("نثر", "شعر نو", "شعر سپید"):
        return None

    hemistichs: List[str] = []
    for c in couplets:
        for m in c:
            if m and len(m.strip()) >= 8:
                hemistichs.append(m.strip())
                if len(hemistichs) >= max_hemistichs:
                    break
        if len(hemistichs) >= max_hemistichs:
            break

    if not hemistichs:
        return None

    scanned = [scan_hemistich(h) for h in hemistichs]
    scanned = [s for s in scanned if 6 <= len(s) <= 26]
    if not scanned:
        return None

    best_meter: Optional[ClassicalMeter] = None
    best_score = 0.0

    for meter in CLASSICAL_METERS:
        sims = [_levenshtein_similarity(s, meter.compact) for s in scanned]
        avg_sim = sum(sims) / len(sims)
        # Small form affinity bonus when form matches classical meter usage
        if form_hint and form_hint in meter.form_affinity:
            avg_sim = min(1.0, avg_sim + 0.04)
        if avg_sim > best_score:
            best_score = avg_sim
            best_meter = meter

    if not best_meter or best_score < 0.45:
        return None

    return {
        "meter_name": best_meter.name,
        "scansion_pattern": best_meter.pattern,
        "confidence": round(best_score, 2),
    }


if __name__ == "__main__":
    # Quick self-test on famous classical opening couplets
    samples = [
        ("حافظ", [["الا یا ایها الساقی ادر کاسا و ناولها", "که عشق آسان نمود اول ولی افتاد مشکل‌ها"]], "غزل"),
        ("فردوسی", [["به نام خداوند جان و خرد", "کزین برتر اندیشه برنگذرد"]], "مثنوی"),
        ("مولانا", [["بشنو از نی چون حکایت می‌کند", "از جدایی‌ها شکایت می‌کند"]], "مثنوی"),
    ]
    for label, couplets, form in samples:
        res = estimate_meter(couplets, form)
        print(f"{label}: {res}")
