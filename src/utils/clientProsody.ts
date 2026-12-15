import type { MeterHint } from '../types/corpus';

export interface SyllableUnit {
  text: string;
  weight: 'U' | '—';
}

export interface FootGroup {
  rokn: string;
  symbols: string;
  syllables: SyllableUnit[];
}

export interface OfflineScansionResult {
  meterName: string;
  arkan: string;
  pattern: string;
  confidence: number;
  feet: FootGroup[];
}

const METER_ARKAN_MAP: Record<string, string[]> = {
  'هزج مثمن سالم': ['مفاعیلن', 'مفاعیلن', 'مفاعیلن', 'مفاعیلن'],
  'هزج مسدس محذوف': ['مفاعیلن', 'مفاعیلن', 'فعولن'],
  'هزج مثمن اخرب': ['مفعولُ', 'مفاعیلن', 'مفعولُ', 'مفاعیلن'],
  'هزج مثمن اخرب مکفوف محذوف': ['مفعولُ', 'مفاعیلُ', 'مفاعیلُ', 'فعولن'],
  'هزج مسدس اخرب مقبوض محذوف': ['مفعولُ', 'مفاعلن', 'فعولن'],
  'هزج مثمن مقبوض': ['مفاعلن', 'مفاعلن', 'مفاعلن', 'مفاعلن'],
  'رمل مثمن محذوف': ['فاعلاتن', 'فاعلاتن', 'فاعلاتن', 'فاعلن'],
  'رمل مثمن سالم': ['فاعلاتن', 'فاعلاتن', 'فاعلاتن', 'فاعلاتن'],
  'رمل مسدس محذوف': ['فاعلاتن', 'فاعلاتن', 'فاعلن'],
  'رمل مثمن مخبون محذوف': ['فاعلاتن', 'فعلاتن', 'فعلاتن', 'فعلن'],
  'رمل مثمن مشکول': ['فعلاتُ', 'فاعلاتن', 'فعلاتُ', 'فاعلاتن'],
  'رمل مسدس مخبون محذوف': ['فاعلاتن', 'فعلاتن', 'فعلن'],
  'مضارع مثمن اخرب': ['مفعولُ', 'فاعلاتن', 'مفعولُ', 'فاعلاتن'],
  'مضارع مثمن اخرب مکفوف محذوف': ['مفعولُ', 'فاعلاتُ', 'مفاعیلُ', 'فاعلن'],
  'مضارع مسدس اخرب': ['مفعولُ', 'فاعلاتُ', 'فعولن'],
  'مجتث مثمن مخبون محذوف': ['مفاعلن', 'فعلاتن', 'مفاعلن', 'فعلن'],
  'مجتث مثمن مخبون اصلم': ['مفاعلن', 'فعلاتن', 'مفاعلن', 'فعلن'],
  'متقارب مثمن محذوف': ['فعولن', 'فعولن', 'فعولن', 'فعل'],
  'متقارب مثمن سالم': ['فعولن', 'فعولن', 'فعولن', 'فعولن'],
  'متقارب مثمن اثلم': ['فعلن', 'فعولن', 'فعلن', 'فعولن'],
  'خفیف مسدس مخبون محذوف': ['فاعلاتن', 'مفاعلن', 'فعلن'],
  'رجز مثمن سالم': ['مستفعلن', 'مستفعلن', 'مستفعلن', 'مستفعلن'],
  'رجز مثمن مطوی مخبون': ['مفتعلن', 'مفاعلن', 'مفتعلن', 'مفاعلن'],
  'رجز مسدس سالم': ['مستفعلن', 'مستفعلن', 'مستفعلن'],
  'سریع مسدس مطوی مکشوف': ['مفتعلن', 'مفتعلن', 'فاعلن'],
  'منسرح مثمن مطوی مکشوف': ['مفتعلن', 'فاعلاتُ', 'مفتعلن', 'فاعلن'],
  'منسرح مثمن مطوی منحور': ['مفتعلن', 'فاعلاتُ', 'مفتعلن', 'فع'],
  'متدارک مثمن مخبون': ['فعلن', 'فعلن', 'فعلن', 'فعلن'],
  'کامل مثمن سالم': ['متفاعلن', 'متفاعلن', 'متفاعلن', 'متفاعلن'],
  'رباعی (هزج اخرب مقبوض ابتر)': ['مفعولُ', 'مفاعلن', 'مفاعیلُ', 'فعل'],
  'رباعی (هزج اخرب مکفوف مجبوب)': ['مفعولُ', 'مفاعیلُ', 'مفاعیلُ', 'فع'],
};

const LONG_VOWELS = new Set(['ا', 'و', 'ی']);

/** Split a Persian hemistich into approximate orthographic syllable chunks. */
export function segmentHemistichSyllables(hemistich: string): string[] {
  const cleaned = hemistich
    .replace(/[\u064b-\u065f\u0670\u06d6-\u06ed\u0640]/g, '')
    .replace(/[.,،؛:؟!«»"'()[\]{}\-—–…]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return [];
  const words = cleaned.split(/[\s\u200c]+/).filter(Boolean);
  const chunks: string[] = [];

  for (const word of words) {
    if (word.length <= 2) {
      chunks.push(word);
      continue;
    }
    let i = 0;
    while (i < word.length) {
      const ch = word[i];
      const nxt = word[i + 1] ?? '';
      const nxt2 = word[i + 2] ?? '';

      if (ch === 'آ') {
        if (i + 1 === word.length - 1 && !LONG_VOWELS.has(nxt)) {
          chunks.push(word.slice(i, i + 2));
          i += 2;
        } else {
          chunks.push(ch);
          i += 1;
        }
      } else if (LONG_VOWELS.has(nxt)) {
        if (nxt2 && !LONG_VOWELS.has(nxt2) && i + 2 === word.length - 1) {
          chunks.push(word.slice(i, i + 3));
          i += 3;
        } else {
          chunks.push(word.slice(i, i + 2));
          i += 2;
        }
      } else if (nxt && !LONG_VOWELS.has(nxt)) {
        if (nxt2 && LONG_VOWELS.has(nxt2)) {
          chunks.push(ch);
          i += 1;
        } else {
          chunks.push(word.slice(i, i + 2));
          i += 2;
        }
      } else {
        chunks.push(word.slice(i));
        break;
      }
    }
  }
  return chunks;
}

function normalizeScansionToken(token: string): 'U' | '—' | null {
  if (token === 'U' || token === 'u' || token === '∪') return 'U';
  if (token === '—' || token === '-' || token === '–' || token === '_') return '—';
  return null;
}

function parseScansionSymbolGroups(pattern: string): Array<Array<'U' | '—'>> {
  const parts = pattern
    .split('|')
    .map((p) => p.trim())
    .filter(Boolean);

  return parts
    .map((part) => {
      const spaced = part
        .split(/\s+/)
        .map(normalizeScansionToken)
        .filter((s): s is 'U' | '—' => s !== null);
      if (spaced.length > 0) return spaced;
      return Array.from(part)
        .map(normalizeScansionToken)
        .filter((s): s is 'U' | '—' => s !== null);
    })
    .filter((group) => group.length > 0);
}

function buildFeetFromSymbolGroups(
  hemistich: string,
  symbolGroups: Array<Array<'U' | '—'>>,
  arkanList: string[],
): FootGroup[] {
  if (!symbolGroups.length) return [];
  const rawSyllables = segmentHemistichSyllables(hemistich);
  const totalSymbols = symbolGroups.reduce((acc, g) => acc + g.length, 0) || 1;

  let cursor = 0;
  return symbolGroups.map((symbols, idx) => {
    const share = Math.max(
      1,
      Math.round((symbols.length / totalSymbols) * rawSyllables.length),
    );
    const slice =
      idx === symbolGroups.length - 1
        ? rawSyllables.slice(cursor)
        : rawSyllables.slice(cursor, cursor + share);
    cursor += slice.length;

    const aligned: SyllableUnit[] = symbols.map((weight, sIdx) => {
      let text: string;
      if (sIdx === symbols.length - 1 && slice.length > symbols.length) {
        text = slice.slice(sIdx).join('');
      } else {
        text = slice[sIdx] ?? '·';
      }
      return { text, weight };
    });

    return {
      rokn: arkanList[idx] ?? `رکن ${idx + 1}`,
      symbols: symbols.join(' '),
      syllables: aligned,
    };
  });
}

/** Build structured visual scansion feet (ارکان) from a hemistich + meter_hint. */
export function buildOfflineVisualScansion(
  hemistich: string,
  meterHint: MeterHint | null,
  form?: string,
): OfflineScansionResult {
  if (!meterHint || !meterHint.scansion_pattern) {
    const meterName =
      form === 'نثر'
        ? 'نثر ادبی (بدون وزن عروضی)'
        : form === 'شعر نو'
          ? 'شعر نو (وزن نیمایی / آزاد)'
          : 'وزن عروضی در نمایهٔ آفلاین ثبت نشده است';
    return {
      meterName,
      arkan: '',
      pattern: '',
      confidence: 0,
      feet: [],
    };
  }

  const meterName = meterHint.meter_name;
  const pattern = meterHint.scansion_pattern;
  const confidence = meterHint.confidence ?? 0.5;

  const symbolGroups = parseScansionSymbolGroups(pattern);
  const arkanList =
    METER_ARKAN_MAP[meterName] ??
    symbolGroups.map((_, idx) => `رکن ${idx + 1}`);

  const feet = buildFeetFromSymbolGroups(hemistich, symbolGroups, arkanList);

  return {
    meterName,
    arkan: arkanList.join(' | '),
    pattern,
    confidence,
    feet,
  };
}

/** Build structured visual scansion aligned to an AI-provided meter/arkan/pattern. */
export function buildVisualScansionFromPattern(
  hemistich: string,
  meterName: string,
  arkanText: string,
  pattern: string,
  fallbackScansion?: OfflineScansionResult,
): OfflineScansionResult {
  const symbolGroups = parseScansionSymbolGroups(pattern);
  if (!symbolGroups.length) {
    return (
      fallbackScansion ?? {
        meterName,
        arkan: arkanText,
        pattern,
        confidence: 1,
        feet: [],
      }
    );
  }

  const parsedArkan = arkanText
    .split('|')
    .map((s) => s.trim())
    .filter(Boolean);
  const arkanList =
    parsedArkan.length === symbolGroups.length
      ? parsedArkan
      : METER_ARKAN_MAP[meterName] ??
        symbolGroups.map((_, idx) => parsedArkan[idx] || `رکن ${idx + 1}`);

  return {
    meterName,
    arkan: arkanList.join(' | '),
    pattern: symbolGroups.map((g) => g.join(' ')).join(' | '),
    confidence: 1,
    feet: buildFeetFromSymbolGroups(hemistich, symbolGroups, arkanList),
  };
}
