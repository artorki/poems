# Project Context — Persian Poetry Web Application

This document records the canonical workspace state established in **Phase 0 (Workspace Bootstrap)** for Phases 1–5.

## Architectural Rules

1. **Zero External CDN Reliance (Self-Hosted Fonts Only):**
   **Always use these local self-hosted fonts from `src/styles/fonts.css` (do NOT pull external CDN fonts) so offline PWA mode and HTML5 Canvas share cards work with zero CORS issues.**
2. **GitHub Pages Subpath Compatibility:**
   `vite.config.ts` is configured with `base: './'`. Static corpus JSON files live in `./public/data/` and fonts live in `./public/fonts/`.
3. **Raw EPUB Separation:**
   `./raw_epubs/` is excluded via `.gitignore` so heavy source `.epub` archives remain local while optimized `./public/data/` JSON outputs and `./public/fonts/` deploy cleanly to GitHub Pages.

---

## Local Font System (`./src/styles/fonts.css`)

All font files are stored in `./public/fonts/` in `.ttf` format:

| Font Family | File | Weight | Style | Format |
| :--- | :--- | :--- | :--- | :--- |
| `Vazirmatn` | `/fonts/Vazirmatn-Thin.ttf` | `100` | `normal` | `truetype` |
| `Vazirmatn` | `/fonts/Vazirmatn-ExtraLight.ttf` | `200` | `normal` | `truetype` |
| `Vazirmatn` | `/fonts/Vazirmatn-Light.ttf` | `300` | `normal` | `truetype` |
| `Vazirmatn` | `/fonts/Vazirmatn-Regular.ttf` | `400` | `normal` | `truetype` |
| `Vazirmatn` | `/fonts/Vazirmatn-Medium.ttf` | `500` | `normal` | `truetype` |
| `Vazirmatn` | `/fonts/Vazirmatn-SemiBold.ttf` | `600` | `normal` | `truetype` |
| `Vazirmatn` | `/fonts/Vazirmatn-Bold.ttf` | `700` | `normal` | `truetype` |
| `Vazirmatn` | `/fonts/Vazirmatn-ExtraBold.ttf` | `800` | `normal` | `truetype` |
| `Vazirmatn` | `/fonts/Vazirmatn-Black.ttf` | `900` | `normal` | `truetype` |
| `Samim` | `/fonts/Samim.ttf` | `400` | `normal` | `truetype` |
| `Samim` | `/fonts/Samim-Medium.ttf` | `500` | `normal` | `truetype` |
| `Samim` | `/fonts/Samim-Bold.ttf` | `700` | `normal` | `truetype` |

### Semantic CSS Variables

- `--font-active-family`: Dynamic active font family (`'Vazirmatn'`, `'Samim'`, or user-selected custom font).
- `--font-ui`: `var(--font-active-family), 'Vazirmatn', system-ui, -apple-system, 'Segoe UI', Tahoma, sans-serif` — Interface controls, navigation, and metadata.
- `--font-poetry`: `var(--font-active-family), 'Vazirmatn', Georgia, 'Times New Roman', serif` — Classical/editorial literary Persian couplets and reading views.
- `--font-display`: `var(--font-poetry)` — Titles, seals, and headers.

---

## Detected EPUB Corpus (`./raw_epubs/`)

Total `.epub` collections organized: **47**

1. `ahli.epub`
2. `ahmd-shamlv.epub`
3. `amam-khmini.epub`
4. `anvari.epub`
5. `attar.epub`
6. `babataher.epub`
7. `bahaee.epub`
8. `bahar.epub`
9. `bidel.epub`
10. `fasihi.epub`
11. `fazl-nzri.epub`
12. `ferdousi.epub`
13. `forooghi.epub`
14. `fridvn-mshiri.epub`
15. `frvgh-frkhzad.epub`
16. `ghaani.epub`
17. `hafez.epub`
18. `hazin.epub`
19. `helali.epub`
20. `iqbal.epub`
21. `jami.epub`
22. `khaghani.epub`
23. `khajoo.epub`
24. `khayyam.epub`
25. `khosro.epub`
26. `mhdi-akhvan-sals.epub`
27. `mhmdEli-bhmni.epub`
28. `mhmdrza-shfiEi-kdkni.epub`
29. `moulavi.epub`
30. `nezami.epub`
31. `nezari.epub`
32. `nima-ivshij.epub`
33. `obeyd.epub`
34. `parvin.epub`
35. `roodaki.epub`
36. `saadi.epub`
37. `sadgh-hdait.epub`
38. `saeb.epub`
39. `saih.epub`
40. `salim.epub`
41. `sanaee.epub`
42. `shabestari.epub`
43. `shahriar.epub`
44. `shiva-frazmnd.epub`
45. `shrab-sphri.epub`
46. `taleb.epub`
47. `vahshi.epub`

---

## Directory Architecture

- `./raw_epubs/` — 47 raw Persian poetry `.epub` source files (gitignored)
- `./public/fonts/` — Self-hosted `.ttf` fonts (`Vazirmatn` 100–900 and `Samim` 400/500/700)
- `./public/data/` — Target directory for static JSON corpus generated in Phase 1
- `./scripts/` — Python ETL & prosody pipeline (`requirements.txt` configured)
- `./gas/` — Google Apps Script optional backend (Phase 4)
- `./src/styles/` — Local font system (`fonts.css`) and design tokens
