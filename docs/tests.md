# Tests and results

What was measured, how to replay it, what was fixed, and what still has to be
checked by hand. Everything below was executed on 15 December 2026; nothing is
asserted without a run behind it.

## 1. Automated checks (replayable)

```powershell
npm install      # once: jsdom, a development dependency
npm run check    # translations, security patterns, accessibility, brief coherence
npm test         # routing, engine, storage, language, brief, in jsdom
```

| Command | What it verifies | Result |
|---|---|---|
| `node tools/check-i18n.mjs` | every language has exactly the keys of English, and the three language-code lists agree | **6 languages × 460 keys**, 0 missing, 0 extra |
| `node tools/check-security.mjs` | injection sinks, inline script/style/handler, external resources, secrets | **0 finding** on 11 scripts, 1 vendored file, 4 pages, 8 stylesheets |
| `node tools/check-a11y.mjs` | WCAG contrast of the colour pairs, one `h1` per page, `lang`, `title`, unique ids, `alt` | **21/21 pairs ≥ 4.5:1** (minimum measured: 4.8:1), 4 pages conform |
| `node tools/check-document.mjs` | the brief structure matches the questionnaire and the translations | **13 sections**, 8 steps, every answer accounted for |
| `node tools/check-navigation.mjs` | one view per route, a step renders, validation, storage, language switch, brief, erasing, resume | **38 checks**, all green |

`npm audit` reports **0 vulnerabilities** (production and development trees).

## 2. Rendered layout (headless Chrome, real measurements)

48 measurements: 4 widths × 2 themes × 6 views (landing, step D, summary,
privacy, legal, 404). For each one, the page was loaded for real and the DOM
measured.

| Check | Result |
|---|---|
| Horizontal overflow (`scrollWidth > clientWidth`) | **0** on all 48 |
| Elements crossing the right edge | **0** on all 48 |
| Touch targets under 44 px (visible controls and links) | **0** on all 48 |
| Translation veil left on screen (`data-i18n-pending`) | **0** on all 48 |
| Light theme background | `rgb(250, 250, 252)` everywhere |
| Dark theme background | `rgb(11, 16, 32)` everywhere |

Widths tested: **320, 360, 768, 1280 px**, in light and dark, through
`prefers-color-scheme` emulation.

## 3. The complete journey, step A to the PDF

A scripted run fills every step through the real controls (text, e-mail, phone,
URL, radios, checkboxes, selects, sliders, repeat groups), ticks every feature so
the conditional questions appear, validates and moves on, then downloads the PDF
through the real button.

| Measurement | French | English |
|---|---|---|
| Steps visited in order | A → H (8/8) | A → H (8/8) |
| Brief sections | **13/13** | **13/13** |
| Brief rows | 79 | 79 |
| PDF pages | 7 (cover, table of contents, 5 body pages) | 7 |
| Long URL (243 characters) | kept, **split over 9 pieces**, tail `page.html` present | same |
| Emoji | dropped, no crash | dropped |
| Accented characters (`é è à ç ù œ Œ € ’ « »`) | kept | kept |
| Replacement character in the text layer | none | none |
| Contact details in the brief | yes | yes |
| Page numbers | pages 2 to 7 (the cover carries none, by design) | same |
| Disclaimer in the footer | on every page | every page |
| Runtime errors during the run | **0** | **0** |

The PDF text layer was read back with pypdf: 7 pages, the 13 numbered sections,
the table of contents, the disclaimer and the page numbers are all present.

## 4. The six languages

For each language, the page was loaded with `?lang=xx` and the brief exported.

| Language | `<html lang>` | Step title | Progress | Document title | First section | Date | Raw keys | Overflow |
|---|---|---|---|---|---|---|---|---|
| en | `en` | A · Contact | Step 1 of 8 | Website brief | 1. Context | Created on 15 December 2026 | none | no |
| fr | `fr` | A · Contact | Étape 1 sur 8 | Cahier des charges | 1. Contexte | Créé le 15 décembre 2026 | none | no |
| es | `es` | A · Contacto | Paso 1 de 8 | Pliego de condiciones | 1. Contexto | Creado el 15 de diciembre de 2026 | none | no |
| de | `de` | A · Kontakt | Schritt 1 von 8 | Lastenheft | 1. Ausgangslage | Erstellt am 15. Dezember 2026 | none | no |
| it | `it` | A · Contatti | Passo 1 di 8 | Capitolato | 1. Contesto | Creato il 15 dicembre 2026 | none | no |
| pt | `pt` | A · Contacto | Passo 1 de 8 | Caderno de encargos | 1. Contexto | Criado em 15 de dezembro de 2026 | none | no |

The table of contents heading is translated too (`Sommaire`, `Índice`,
`Inhalt`…). English uses the day-month-year order, like the five other
languages, so a date reads the same way in every version (`en-GB` in `Intl`). The non-ASCII characters were checked by code point: `Í` (U+00CD),
`á`, `é`, `ã` are correctly encoded in the PDF.

## 5. Security checks

Detailed in [docs/security.md](security.md). Summary of the measurements:

- inline script, inline style and inline handler: **blocked** by the CSP;
- `eval()` from a same-origin module: **`EvalError`**;
- third-party request: **none**, on the whole visit including the PDF export;
- `README`, `docs/`, `tools/`, `package.json`, `wrangler.jsonc`, `_headers`:
  **404** on the deployed site;
- `javascript:`, `data:`, `ftp:` in a URL field: **refused**; `https:` accepted;
- contact record 40 days old: **purged** on reload; fresh visit: **no key
  written**; cookies: **none**;
- `pdf-lib`: **not downloaded at boot**, only on the first export.

## 6. Problems found and fixed during these tests

1. **Section titles numbered twice** in the brief ("1. 1. Contexte"): the numbers
   now live in the data only once, and the brief adds them.
2. **`rgb` not passed to the PDF writer**: every export threw; fixed and covered
   by the export tests.
3. **The activity never reached the brief** (missing from the document fields).
4. **Ten answers were exported nowhere** (contact e-mail and phone, preferred
   contact method, availability, redesign details, current site URL and
   problems, competitors, contact-form detail, booking payment): all added to the
   brief, checked by an audit that now reports zero.
5. **Four touch targets under 44 px** (brand link, skip link, footer links,
   "Edit" links) and the "back to the questionnaire" link: raised to 44 px.
6. **Empty storage records** were written after an erase or a fresh visit: the
   engine now leaves the storages empty.
7. **The development server did not serve the security headers**: it now applies
   the same `_headers` block, so the CSP can be tested locally.

## 7. What has to be tested by hand

These need a real device, a real screen reader or an external tool.

- **Browsers**: Chrome, Firefox, Edge, Safari (macOS and iOS). The code only uses
  widely supported APIs (ES modules, `fetch`, `Intl`, `<details>`, `<dialog>`,
  `navigator.share`), but iOS Safari deserves a pass.
- **Real phone**: 320–400 px in portrait and landscape; check the tap comfort on
  the help panels, the radios and the footer links.
- **Screen reader**: VoiceOver (iOS/macOS) or NVDA (Windows) on the whole
  journey, especially the `<details>` help panels, the error messages and the
  language announcer.
- **Printing**: the A4 preview (black on white, no background image, no section
  cut in the middle).
- **PDF on a phone**: open the downloaded file in the phone's viewer and check
  the cover, the table of contents and the last page.
- **Share sheet**: on iPhone, "Share" must propose the PDF file; cancelling must
  show no error.
- **E-mail**: `mailto:` opens the real mail client with the subject and body;
  with a long brief, the text is copied and the message stays short.
- **Clipboard**: "Copy the text" then paste into a text editor.
- **Lighthouse** (private window): performance, accessibility, best practices,
  SEO on the landing page and on a step.
- **Legal pages**: read and validate `privacy.html` and `legal.html`; confirm the
  log retention period with the host.

## 8. Known limits

- The exported PDF follows the language of the interface at the time of the
  export; it is not bilingual (decided with Corentin).
- The table of contents fits on one page; a much longer document would need a
  second one.
- The Spanish, German, Italian and Portuguese translations were written for this
  project: a native review is recommended before publication.
- `mailto:` cannot attach a file; the interface says so and offers the download.
- `localStorage` is readable by anyone with access to the device: that is why the
  erasing button and the 30-day purge exist.