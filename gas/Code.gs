/**
 * Persian Poetry Web App — Optional Serverless Linguistic Proxy (Google Apps Script)
 *
 * Security & Caching Architecture:
 * - GEMINI_API_KEY is stored ONLY in Script Properties (PropertiesService.getScriptProperties()).
 * - Never exposed to the frontend.
 * - Bound Google Sheet caches all responses in:
 *     1) Cache_Glossary  (key: normalized word)
 *     2) Cache_Analyses  (key: poem_id#couplet_index)
 *     3) Cache_Fal       (key: poem_id#shahed_index)
 * - CORS-safe protocol: frontend sends POST with Content-Type: text/plain;charset=utf-8
 *   to avoid browser preflight OPTIONS issues on Google Apps Script Web Apps.
 */

var DEFAULT_GEMINI_MODEL = 'gemini-2.0-flash';

function doGet() {
  var props = PropertiesService.getScriptProperties();
  var hasKey = Boolean(props.getProperty('GEMINI_API_KEY'));
  return jsonResponse({
    ok: true,
    service: 'persian-poetry-gas-proxy',
    geminiConfigured: hasKey,
    model: props.getProperty('GEMINI_MODEL') || DEFAULT_GEMINI_MODEL,
  });
}

function doPost(e) {
  try {
    var raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    var payload = JSON.parse(raw);
    var action = String(payload.action || '').trim();

    if (action === 'health') {
      return doGet();
    }
    if (action === 'word_meaning') {
      return jsonResponse(handleWordMeaning(payload));
    }
    if (action === 'couplet_analysis') {
      return jsonResponse(handleCoupletAnalysis(payload));
    }
    if (action === 'fal_interpretation') {
      return jsonResponse(handleFalInterpretation(payload));
    }

    return jsonResponse({ ok: false, error: 'Unknown action: ' + action });
  } catch (err) {
    return jsonResponse({
      ok: false,
      error: err && err.message ? err.message : 'Internal proxy error',
    });
  }
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ---------------------------------------------------------------------------
// Sheet Cache Helpers
// ---------------------------------------------------------------------------

function getOrCreateSheet(name, headers) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    throw new Error('This script must be bound to a Google Spreadsheet for caching.');
  }
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function readSheetCache(sheetName, key) {
  var sheet = getOrCreateSheet(sheetName, ['cache_key', 'payload_json', 'updated_at']);
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return null;

  var values = sheet.getRange(2, 1, lastRow - 1, 2).getValues();
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][0]) === key) {
      try {
        return JSON.parse(String(values[i][1]));
      } catch (_e) {
        return null;
      }
    }
  }
  return null;
}

function writeSheetCache(sheetName, key, dataObj) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sheet = getOrCreateSheet(sheetName, ['cache_key', 'payload_json', 'updated_at']);
    sheet.appendRow([key, JSON.stringify(dataObj), new Date().toISOString()]);
  } finally {
    lock.releaseLock();
  }
}

// ---------------------------------------------------------------------------
// Gemini API Caller (Strict JSON Output)
// ---------------------------------------------------------------------------

function callGeminiJson(promptText) {
  var props = PropertiesService.getScriptProperties();
  var apiKey = props.getProperty('GEMINI_API_KEY');
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in Script Properties.');
  }
  var model = props.getProperty('GEMINI_MODEL') || DEFAULT_GEMINI_MODEL;
  var endpoint =
    'https://generativelanguage.googleapis.com/v1beta/models/' +
    encodeURIComponent(model) +
    ':generateContent?key=' +
    encodeURIComponent(apiKey);

  var body = {
    contents: [{ parts: [{ text: promptText }] }],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: 'application/json',
    },
  };

  var res = UrlFetchApp.fetch(endpoint, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(body),
    muteHttpExceptions: true,
  });

  var code = res.getResponseCode();
  var text = res.getContentText();
  if (code < 200 || code >= 300) {
    throw new Error('Gemini API error (' + code + '): ' + text.slice(0, 200));
  }

  var parsed = JSON.parse(text);
  var candidateText =
    parsed.candidates &&
    parsed.candidates[0] &&
    parsed.candidates[0].content &&
    parsed.candidates[0].content.parts &&
    parsed.candidates[0].content.parts[0]
      ? parsed.candidates[0].content.parts[0].text
      : '';

  if (!candidateText) {
    throw new Error('Empty response from Gemini API.');
  }

  return JSON.parse(candidateText);
}

// ---------------------------------------------------------------------------
// Action 1: Word Meaning (Cache_Glossary)
// ---------------------------------------------------------------------------

function handleWordMeaning(payload) {
  var word = String(payload.word || '').trim().slice(0, 60);
  var context = String(payload.context || '').trim().slice(0, 240);
  if (!word) return { ok: false, error: 'Missing word' };

  var cacheKey = word;
  var cached = readSheetCache('Cache_Glossary', cacheKey);
  if (cached) {
    return { ok: true, cached: true, source: 'ai', data: cached };
  }

  var prompt =
    'تو پژوهشگر و لغت‌شناس ادب کلاسیک فارسی هستی. معنی واژهٔ «' + word + '» را ' +
    (context ? 'در بافت این بیت: «' + context + '» ' : '') +
    'به‌صورت دقیق، کوتاه و ادیبانه به فارسی بنویس.\n' +
    'فقط یک شیء JSON با این کلیدها برگردان:\n' +
    '{"term": "...", "meaning": "معنی لغوی کوتاه", "literary_sense": "کاربرد ادبی یا عرفانی در شعر فارسی", "category": "حوزه معنایی"}';

  var result = callGeminiJson(prompt);
  writeSheetCache('Cache_Glossary', cacheKey, result);
  return { ok: true, cached: false, source: 'ai', data: result };
}

// ---------------------------------------------------------------------------
// Action 2: Couplet Prosody & Literary Analysis (Cache_Analyses)
// ---------------------------------------------------------------------------

function handleCoupletAnalysis(payload) {
  var poemId = String(payload.poemId || '').trim().slice(0, 80);
  var coupletIndex = Number(payload.coupletIndex || 0);
  var m1 = String(payload.m1 || '').trim().slice(0, 180);
  var m2 = String(payload.m2 || '').trim().slice(0, 180);
  var poetName = String(payload.poetName || '').trim().slice(0, 60);

  if (!m1) return { ok: false, error: 'Missing couplet text' };

  var cacheKey = poemId ? poemId + '#' + coupletIndex : m1.slice(0, 40);
  var cached = readSheetCache('Cache_Analyses', cacheKey);
  if (cached) {
    return { ok: true, cached: true, source: 'ai', data: cached };
  }

  var prompt =
    'تو استاد عروض و نقد ادبی فارسی هستی. بیت زیر از «' + poetName + '» را تحلیل کن:\n' +
    'مصرع اول: ' + m1 + '\n' +
    'مصرع دوم: ' + m2 + '\n' +
    'فقط یک شیء JSON با این کلیدها برگردان:\n' +
    '{\n' +
    '  "meter_name": "نام دقیق بحر و وزن عروضی",\n' +
    '  "arkan": "افاعیل جداشده با | مثلاً: مفاعیلن | مفاعیلن | مفاعیلن | مفاعیلن",\n' +
    '  "scansion_pattern": "الگوی U و — جداشده با |",\n' +
    '  "meaning": "معنی و شرح روان و ادیبانه بیت در ۲ تا ۳ جمله",\n' +
    '  "devices": ["آرایه اول با توضیح کوتاه", "آرایه دوم با توضیح کوتاه"]\n' +
    '}';

  var result = callGeminiJson(prompt);
  writeSheetCache('Cache_Analyses', cacheKey, result);
  return { ok: true, cached: false, source: 'ai', data: result };
}

// ---------------------------------------------------------------------------
// Action 3: Deep Fal-e Hafez Interpretation (Cache_Fal)
// ---------------------------------------------------------------------------

function handleFalInterpretation(payload) {
  var poemId = String(payload.poemId || '').trim().slice(0, 80);
  var shahedIndex = Number(payload.shahedIndex || 0);
  var title = String(payload.poemTitle || '').trim().slice(0, 80);
  var shahed = String(payload.shahed || '').trim().slice(0, 240);
  var opening = String(payload.opening || '').trim().slice(0, 240);

  if (!poemId || !shahed) return { ok: false, error: 'Missing fal payload' };

  var cacheKey = poemId + '#' + shahedIndex;
  var cached = readSheetCache('Cache_Fal', cacheKey);
  if (cached) {
    return { ok: true, cached: true, source: 'ai', data: cached };
  }

  var prompt =
    'تو حافظ‌پژوه و ادیب هستی. برای تفأل به «' + title + '» حافظ با مطلع «' + opening + '» ' +
    'و شاهد فال «' + shahed + '»، یک تعبیر ادیبانه، آرام، غیرکلیشه‌ای و الهام‌بخش در ۳ تا ۴ جمله به فارسی بنویس.\n' +
    'فقط یک شیء JSON با این کلیدها برگردان:\n' +
    '{"interpretation": "متن تعبیر و شرح فال", "guidance": "یک جملهٔ کوتاه راهنما برای صاحب نیت"}';

  var result = callGeminiJson(prompt);
  writeSheetCache('Cache_Fal', cacheKey, result);
  return { ok: true, cached: false, source: 'ai', data: result };
}
