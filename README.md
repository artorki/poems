# ایوان — Persian Poetry Web Application

An offline-first, museum-grade editorial web application for classical and contemporary Persian poetry built with **Vite + React + TypeScript**, pre-sharded static JSON corpora, self-hosted local Persian fonts (`Pelak`), and an optional serverless **Google Apps Script (GAS)** linguistic intelligence proxy.

---

## Core Architecture

* **Zero External CDN Reliance:** All fonts (`./public/fonts/Pelak-*.woff2`) and corpus data (`./public/data/`) are self-hosted so PWA offline mode and high-DPI HTML5 Canvas share cards work with zero CORS issues.
* **3-Color Editorial DNA:** Paper surface (`#d9d2c2`), structural jade (`#2e4e43`), and lacquer ruby (`#732229`), plus an inverted obsidian-cypress Night Reading Mode (`#141d19`).
* **Static Sharded Corpus (`./public/data/`):** 47 poets · 59,688 poems · 734,172 couplets partitioned into <400 KB UTF-8 JSON shards with precomputed Mosha'ereh letter indexes (`moshaereh/{letter}.json`), 8-theme classification (`themes.json`), classical poetic glossary (`glossary_core.json`), and global/per-poet search shards (`search/`).
* **Literary Studios & Reader:**
  * **Critical Edition Reader:** Desktop 3-column classical couplets (`1fr 3rem 1fr`) with marginal Persian numbers (`۱، ۲، ۳...`), mobile stepped couplet layout, Zen Reading Mode (`Z`), Qafieh (`#2e4e43`) & Radif (`#732229`) highlighter, and **Interactive Marginalia** (tap any word for meaning; open visual syllable/arkan scansion & verse commentary).
  * **Multi-Faceted Search Studio (`#/search`):** Web Worker search across poets, books, forms, meters, themes, exact phrases, same-couplet/same-poem co-occurrence, and rhyme/radif.
  * **Mosha'ereh Studio (`#/moshaereh`):** 32-letter Persian matrix (start, end, or both), silent-`ه` phonetic toggle, and live Practice Mode.
  * **Fal-e Hafez (`#/fal`):** Ritualistic Hold-to-Open Seal (`مهر تفأل`), highlighted Shahed couplet, and expandable interpretation.
  * **Personal Kashkool (`#/kashkool`) & Share Card Studio:** `IndexedDB` personal anthology with tags, notes, JSON backup import/export, and HTML5 Canvas PNG generator (9:16 Story, 1:1 Square, 16:9 Wallpaper).

---

## Quick Start (Local Development)

### Prerequisites
* **Node.js** 18+ (20 recommended)
* **Python** 3.10+ (only required when rebuilding the corpus from `.epub` files)

### 1. Install & Run Frontend
```bash
npm install
npm run dev
```

### 2. Production Build & Preview
```bash
npm run build
npm run preview
```

---

## Adding New `.epub` Collections & Rebuilding the Corpus

Raw `.epub` archives live in `./raw_epubs/` (gitignored so heavy source files stay local while optimized `./public/data/` shards deploy cleanly).

1. Drop one or more Ganjoor-compatible `.epub` files into `./raw_epubs/`.
2. Ensure Python ETL dependencies (`beautifulsoup4`, `lxml`) are installed:
   ```bash
   python3 -m venv .venv
   source .venv/bin/activate
   pip install -r scripts/requirements.txt
   ```
3. Run the deterministic ETL & prosody pipeline:
   ```bash
   python3 scripts/build_corpus.py
   ```
   This regenerates `./public/data/manifest.json`, sharded `./public/data/poets/...`, `./public/data/moshaereh/...`, `./public/data/themes.json`, and `./public/data/search/...` (preserving `./public/data/glossary_core.json`).
4. Rebuild and push `./public/data/` to deploy.

---

## Optional Google Apps Script (GAS) Linguistic Proxy

The app runs **100% offline** out of the box. To enable on-demand AI word meanings, deep couplet scansion/rhetorical devices, and Fal-e Hafez commentary with automatic Google Sheets caching:

1. Follow the step-by-step instructions in [`./gas/SETUP.md`](./gas/SETUP.md) to deploy `./gas/Code.gs`.
2. Set your deployed Web App URL in `VITE_GAS_ENDPOINT` inside `.env` (for local builds) or GitHub Repository Variables (for GitHub Pages deployment) so all users share the same fixed backend.

---

## Deploying to GitHub Pages

1. Push your repository to GitHub on the `main` branch.
2. In your repository settings, go to **Settings → Pages** and set **Source** to **GitHub Actions**.
3. *(Optional)* Add `VITE_GAS_ENDPOINT` under **Settings → Secrets and variables → Actions → Variables**.
4. Every push to `main` triggers `.github/workflows/deploy.yml`, which runs `npm run build` (`base: './'`) and publishes `./dist` to GitHub Pages automatically.
