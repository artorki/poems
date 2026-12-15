# Optional Google Apps Script (GAS) Backend Setup Guide

The Persian Poetry Web Application works **100% offline** using the bundled local glossary (`/public/data/glossary_core.json`) and built-in algorithmic prosody engine. Deploying this optional Google Apps Script proxy adds on-demand deep Persian prosody scansion, contextual word meanings, literary devices, and Fal-e Hafez commentary powered by the Gemini API — with automatic Google Sheets caching so repeated lookups cost zero API calls.

## Step 1: Create a Bound Google Sheet
1. Open [Google Sheets](https://sheets.google.com) and create a new blank spreadsheet (e.g., `Persian Poetry Linguistic Cache`).
2. In the top menu, click **Extensions → Apps Script**.

## Step 2: Paste `Code.gs`
1. Delete any placeholder code in `Code.gs`.
2. Copy the entire contents of `./gas/Code.gs` from this repository and paste it into the Apps Script editor.
3. Click **Save** (`Ctrl+S`).

## Step 3: Store Your Gemini API Key Securely
1. In the Apps Script left sidebar, click **Project Settings** (gear icon).
2. Scroll to **Script Properties** and click **Add script property**:
   - **Property:** `GEMINI_API_KEY`
   - **Value:** Your Gemini API key (never committed to Git or exposed in frontend code).
3. *(Optional)* Add `GEMINI_MODEL` if you want to prioritize a custom model before the default fallback chain (`gemini-4-hydrogen` → `gemini-3.8-flash`). By default, `Code.gs` tries `gemini-4-hydrogen` first and automatically falls back to `gemini-3.8-flash` on HTTP `429`, `5xx`, timeout, or model-unavailable errors (if `GEMINI_MODEL` is set, it tries that first, then `gemini-4-hydrogen`, then `gemini-3.8-flash`).

## Step 4: Deploy as a Web App
1. Click **Deploy → New deployment**.
2. Click the gear icon next to *Select type* and choose **Web app**.
3. Configure:
   - **Execute as:** `Me`
   - **Who has access:** `Anyone`
4. Click **Deploy**, authorize the requested Spreadsheet + External Request permissions, and copy the resulting **Web app URL** (`https://script.google.com/macros/s/.../exec`).

## Step 5: Connect to the Frontend (Fixed Code-Side Endpoint)
Set the shared fixed backend URL at the code/build level so every user automatically connects to the same endpoint with no UI setting to alter it:
- **Code-side constant (simplest):** Paste your `/exec` URL into `FIXED_GAS_ENDPOINT` inside `src/services/linguisticService.ts`.
- **Build-time variable (recommended for GitHub Pages):** Set `VITE_GAS_ENDPOINT=https://script.google.com/macros/s/.../exec` in your local `.env` or GitHub Actions repository variables (`Settings → Secrets and variables → Actions → Variables`). (`VITE_GAS_ENDPOINT` takes precedence over `FIXED_GAS_ENDPOINT` if both are set.)

## Automatic Cache Sheets
On first request, `Code.gs` automatically creates three frozen-header tabs in your bound Google Sheet:
- `Cache_Glossary` — Cached word definitions (`word` → JSON)
- `Cache_Analyses` — Cached couplet scansion & rhetorical devices (`poem_id#couplet_index` → JSON)
- `Cache_Fal` — Cached Fal-e Hafez interpretations (`poem_id#shahed_index` → JSON)

## Community Contributions & AI Moderation (`Community_Contributions`)
When users submit a correction (`correction`), song (`song`), or manuscript (`manuscript`):
1. `Code.gs` validates structure and `https://` URLs.
2. If `GEMINI_API_KEY` is configured in Script Properties, Gemini evaluates relevance, literary accuracy, and safety:
   - `approved` (confidence >= 0.7): stored in `Community_Contributions` with status `approved` and immediately visible to **all users**.
   - `rejected`: stored with status `rejected` and reason returned to the submitter.
3. If `GEMINI_API_KEY` is not set yet, submissions are safely stored as `pending` so you can review and change the `status` column to `approved` manually in Google Sheets at any time.

## Personal Literary Assistant (`assistant_chat`)
`Code.gs` also provides `action: "assistant_chat"` via `doPost` for conversational Persian poetry assistance:
- **Request body:** `{ action: "assistant_chat", clientId, message, history: [{ role: "user" | "model", text }], userProfile: { role, depth, customNote }, poemContext?: { poetName, bookTitle, poemTitle, text, selectedCouplet? }, tasteSummary?: string }`
- **Response:** `{ ok: true, reply, modelUsed }` (never exposes `GEMINI_API_KEY`).
- **Rate limiting:** Uses `CacheService.getScriptCache()` to enforce up to **15 requests per 10 minutes** per `clientId`, returning a polite Persian rate-limit notice if exceeded.
- **Model fallback:** Uses the same `gemini-4-hydrogen` → `gemini-3.8-flash` (with optional `GEMINI_MODEL` priority) fallback helper as all linguistic and moderation endpoints.
