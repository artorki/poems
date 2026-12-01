/**
 * Persian Poetry Web App — Serverless Linguistic & Community Moderation Proxy (Google Apps Script)
 *
 * Security & Caching Architecture:
 * - GEMINI_API_KEY is stored ONLY in Script Properties (PropertiesService.getScriptProperties()).
 * - Never exposed to the frontend.
 * - Bound Google Sheet stores:
 *     1) Cache_Glossary           (key: normalized word)
 *     2) Cache_Analyses           (key: poem_id#couplet_index)
 *     3) Cache_Fal                (key: poem_id#shahed_index)
 *     4) Community_Contributions  (id, poem_id, kind, status[pending|approved|rejected], payload_json, moderation_reason, submitted_at)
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
    if (action === 'get_public_contributions') {
      return jsonResponse(handleGetPublicContributions(payload));
    }
    if (action === 'submit_contribution' || action === 'submit_enrichment') {
      return jsonResponse(handleSubmitContribution(payload));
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
// Sheet Storage Helpers
// ---------------------------------------------------------------------------

function getOrCreateSheet(name, headers) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    throw new Error('This script must be bound to a Google Spreadsheet for storage.');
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
// Linguistic Actions (Glossary, Couplet Analysis, Fal Interpretation)
// ---------------------------------------------------------------------------

function handleWordMeaning(payload) {
  var word = String(payload.word || '').trim().slice(0, 60);
  var context = String(payload.context || '').trim().slice(0, 240);
  if (!word) return { ok: false, error: 'Missing word' };

  var cached = readSheetCache('Cache_Glossary', word);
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
  writeSheetCache('Cache_Glossary', word, result);
  return { ok: true, cached: false, source: 'ai', data: result };
}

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

// ---------------------------------------------------------------------------
// Community Contributions + Server-Side AI Moderation & Public Publishing
// ---------------------------------------------------------------------------

var CONTRIB_SHEET = 'Community_Contributions';
var CONTRIB_HEADERS = [
  'id',
  'poem_id',
  'kind',
  'status',
  'payload_json',
  'moderation_reason',
  'submitted_at',
];

function isSafeHttpUrl(url) {
  if (!url) return true;
  return /^https?:\/\/[^\s"'<>]+$/i.test(String(url).trim());
}

function validateContributionStructure(kind, data) {
  if (kind === 'correction') {
    var text = String(data.suggestedText || '').trim();
    if (text.length < 8) {
      return 'متن پیشنهاد یا اصلاحیه باید حداقل ۸ نویسه باشد.';
    }
    return null;
  }
  if (kind === 'song') {
    if (!String(data.title || '').trim() || !String(data.vocalist || '').trim()) {
      return 'نام قطعه و نام خواننده الزامی است.';
    }
    if (data.platformUrl && !isSafeHttpUrl(data.platformUrl)) {
      return 'پیوند شنیداری باید نشانی معتبر http/https باشد.';
    }
    return null;
  }
  if (kind === 'manuscript') {
    if (!String(data.title || '').trim() || !String(data.library || '').trim() || !String(data.imageUrl || '').trim()) {
      return 'عنوان نسخه، نام کتابخانه/منبع و نشانی تصویر الزامی است.';
    }
    if (!isSafeHttpUrl(data.imageUrl) || (data.sourceUrl && !isSafeHttpUrl(data.sourceUrl))) {
      return 'نشانی تصویر یا منبع نسخهٔ خطی معتبر نیست.';
    }
    return null;
  }
  return 'نوع مشارکت نامعتبر است.';
}

function moderateContributionWithGemini(kind, poemMeta, data) {
  var props = PropertiesService.getScriptProperties();
  var apiKey = props.getProperty('GEMINI_API_KEY');
  if (!apiKey) {
    return {
      status: 'pending',
      aiModerated: false,
      reason: 'پیشنهاد شما ثبت شد و در انتظار بررسی دستی است (کلید GEMINI_API_KEY در سرور تنظیم نشده است).',
    };
  }

  var prompt =
    'تو داور و ویراستار علمی یک پایگاه دادهٔ معتبر شعر فارسی هستی. پیشنهاد کاربر زیر را از نظر: ' +
    '۱) درستی ساختار، ۲) مرتبط بودن واقعی با شعر و شاعر، ۳) نبود هرزنامه/توهین/محتوای بی‌ربط، و ۴) دقت ادبی ارزیابی کن.\n' +
    'نوع مشارکت: ' + kind + '\n' +
    'شاعر و شعر: ' + JSON.stringify(poemMeta) + '\n' +
    'محتوای پیشنهادی کاربر: ' + JSON.stringify(data) + '\n\n' +
    'فقط یک شیء JSON با این کلیدها برگردان:\n' +
    '{\n' +
    '  "decision": "approved" یا "rejected" یا "pending",\n' +
    '  "confidence": عددی بین 0 تا 1,\n' +
    '  "reason": "توضیح کوتاه، محترمانه و دقیق به فارسی"\n' +
    '}';

  try {
    var verdict = callGeminiJson(prompt);
    var decision = String(verdict.decision || 'pending').toLowerCase();
    var confidence = Number(verdict.confidence || 0);
    var reason = String(verdict.reason || '').trim();

    if (decision === 'approved' && confidence >= 0.7) {
      return {
        status: 'approved',
        aiModerated: true,
        reason: reason || 'پیشنهاد پس از بررسی هوشمند تایید و منتشر شد.',
      };
    }
    if (decision === 'rejected') {
      return {
        status: 'rejected',
        aiModerated: true,
        reason: reason || 'پیشنهاد با معیارهای دقت ادبی یا ارتباط با شعر تطابق نداشت.',
      };
    }
    return {
      status: 'pending',
      aiModerated: true,
      reason: reason || 'پیشنهاد برای بررسی تکمیلی در صف انتظار قرار گرفت.',
    };
  } catch (err) {
    return {
      status: 'pending',
      aiModerated: false,
      reason: 'پیشنهاد ثبت شد و به‌دلیل خطای موقت سرویس بررسی هوشمند، در صف تایید قرار گرفت.',
    };
  }
}

function handleSubmitContribution(payload) {
  var kind = String(payload.kind || '').trim();
  var poemId = String(payload.poemId || '').trim().slice(0, 80);
  var poemMeta = payload.poemMeta || {};
  var data = payload.data || {};

  if (!poemId) return { ok: false, error: 'Missing poemId' };

  var validationError = validateContributionStructure(kind, data);
  if (validationError) {
    return { ok: false, status: 'rejected', error: validationError, reason: validationError };
  }

  var id = 'contrib-' + kind + '-' + Date.now() + '-' + Math.floor(Math.random() * 1000);
  var nowIso = new Date().toISOString();
  var moderation = moderateContributionWithGemini(kind, poemMeta, data);

  var recordPayload = Object.assign({}, data, {
    id: id,
    poemId: poemId,
    kind: kind,
    status: moderation.status,
    submittedAt: nowIso,
  });

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sheet = getOrCreateSheet(CONTRIB_SHEET, CONTRIB_HEADERS);
    sheet.appendRow([
      id,
      poemId,
      kind,
      moderation.status,
      JSON.stringify(recordPayload),
      moderation.reason,
      nowIso,
    ]);
  } finally {
    lock.releaseLock();
  }

  return {
    ok: true,
    id: id,
    status: moderation.status,
    aiModerated: moderation.aiModerated,
    reason: moderation.reason,
    record: recordPayload,
  };
}

function handleGetPublicContributions(payload) {
  var poemId = String(payload.poemId || '').trim().slice(0, 80);
  if (!poemId) return { ok: false, error: 'Missing poemId' };

  var sheet = getOrCreateSheet(CONTRIB_SHEET, CONTRIB_HEADERS);
  var lastRow = sheet.getLastRow();
  var result = { songs: [], manuscripts: [], corrections: [] };

  if (lastRow < 2) {
    return { ok: true, data: result };
  }

  var values = sheet.getRange(2, 1, lastRow - 1, 5).getValues();
  for (var i = 0; i < values.length; i++) {
    var rowPoemId = String(values[i][1]);
    var rowKind = String(values[i][2]);
    var rowStatus = String(values[i][3]);
    if (rowPoemId !== poemId || rowStatus !== 'approved') continue;

    try {
      var rec = JSON.parse(String(values[i][4]));
      if (rowKind === 'song') result.songs.push(rec);
      else if (rowKind === 'manuscript') result.manuscripts.push(rec);
      else if (rowKind === 'correction') result.corrections.push(rec);
    } catch (_e) {
      // skip malformed row
    }
  }

  return { ok: true, data: result };
}
