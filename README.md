# BriefMyWebSite

A free static website that helps a person, a small business, an association or a
company describe what they need from a website and produces a **complete brief
in PDF**, ready to hand to a web professional.

The site sells nothing, uses **no AI** and sends **no data**: everything happens
in the browser.

- **Live site:** <https://briefmywebsite.corentin-informatique89.workers.dev/>
- **Domain:** not registered yet. Until it is, that `workers.dev` address is the
  only one that works, and the canonical link, the Open Graph tags,
  `sitemap.xml` and `robots.txt` all point to it.
- **Licence:** MIT.
- No backend, no database, no account.

## Stack

| Item | Choice |
|---|---|
| HTML / CSS / JS | Vanilla, ES modules, **no build step** |
| Dependencies | pdf-lib 1.17.1 (MIT, self-hosted, loaded only when a PDF is requested); nothing else |
| Data | Static JSON files in `data/` |
| Translations | Home-made i18n, one JSON file per language |
| PDF | Built in the browser with pdf-lib; print stylesheet for paper |
| Storage | `localStorage` for contact details, theme and language; `sessionStorage` for the other answers |
| Hosting | Cloudflare Workers (static assets), deployed on every push |

## Structure

```
.
├─ index.html              landing + questionnaire + summary (hash routes)
├─ privacy.html            privacy page
├─ legal.html              legal notice
├─ 404.html                error page (assets loaded from the root)
├─ _headers                CSP and security headers
├─ robots.txt              indexing rules
├─ sitemap.xml             three indexable pages
├─ wrangler.jsonc          deployment config (Worker name, published directory)
├─ .assetsignore           files never published (docs, tools, README, LICENSE)
├─ package.json            development scripts only
├─ assets/
│  ├─ css/                 tokens, base, layout, components, form, summary, print
│  ├─ js/                  theme, language, i18n, router, store, engine, fields, pdf
│  ├─ icons/               self-hosted SVG icons
│  ├─ img/                 og.png, the self-hosted share image
│  └─ vendor/              pdf-lib.min.js and its MIT licence
├─ data/
│  ├─ questionnaire.json   steps, sections, fields (data = content)
│  ├─ presets.json         site-type presets and budget ranges
│  ├─ document.json        structure of the written brief
│  └─ i18n/                en.json (base), fr/es/de/it/pt.json, languages.json
├─ docs/                   security, tests, deployment (never published)
├─ tools/                  local check scripts (never published)
└─ README.md
```

## Local test

ES modules and `fetch()` do not work over `file://`, so a small HTTP server is
needed:

```powershell
# Option A — the bundled development server (Node.js standard library only)
node tools/serve.mjs 8000

# Option B — Python, when available
python -m http.server 8000
```

Then open <http://localhost:8000>. The local server is for development only:
there is **no** request to a third party, which you can check in the browser's
Network tab.

## Checks

```powershell
npm install      # once: jsdom, a development dependency used by the navigation test
npm run check    # translations, security, accessibility
npm test         # navigation, in a simulated browser
```

| Script | What it verifies |
|---|---|
| `node tools/check-i18n.mjs` | every language has the same keys as English, no missing key, no unknown key, and the language-code lists agree |
| `node tools/check-security.mjs` | no injection sink (`innerHTML`, `document.write`…), no `eval`, no inline script/style/handler, no external resource, no secret |
| `node tools/check-a11y.mjs` | WCAG contrast ratios of the colour pairs, one `h1` per page, `lang`, `title`, unique ids, `alt` attributes |
| `node tools/check-navigation.mjs` | exactly one view visible per route, the visible step follows a language change, and the contact step rules |
| `node tools/check-document.mjs` | coherence between `data/document.json`, `data/questionnaire.json` and the translations |

None of them is deployed, and the site itself has no runtime dependency besides
the vendored pdf-lib.

## Conventions

- Code, comments, variable and file names, JSON keys: **English**.
- Displayed text is never hard-coded in JS: it always comes from the translation
  files. One deliberate exception: the HTML carries the **English base text**.
- CSS: variables live in `tokens.css`; no inline style (the CSP forbids it).
- JS: ES modules, `textContent` for any user data, never `innerHTML`.
- Commits: English, [Conventional Commits](https://www.conventionalcommits.org/),
  one intent per commit.
- Main branch: `main`. No force push, never a secret in the repository.

## Internationalisation

**English is the base language**: the HTML carries the English text marked with
`data-i18n`, replaced as soon as the page loads with the visitor's language.
French, Spanish, German, Italian and Portuguese are translations like any
other (`data/i18n/<code>.json`).

Language is chosen in this order:

1. `?lang=xx` in the URL (shareable link);
2. the choice remembered in the browser;
3. the browser language when it is supported;
4. English.

Guaranteed behaviour:

- the switch applies the translations **without reloading the page** and
  dispatches a `briefmywebsite:languagechange` event, so views built by
  JavaScript can rebuild their text without losing the answers;
- the chosen language goes into the address bar as `?lang=xx` (no history entry)
  and is remembered in `localStorage`;
- if a translation file is missing or fails to load, the page stays in English
  with no visible error (a console warning only);
- the `lang` attribute of `<html>` follows the applied language;
- `<noscript>` is English: it cannot be translated without JavaScript.

**No flash of English.** Two classic scripts loaded in `<head>`
(`theme-boot.js`, `language-boot.js`) run before the first paint and pick the
language. For a visitor who needs another language, the page is hidden
(`html[data-i18n-pending]`) until the translation is applied; a JS timer and a
pure-CSS animation both reveal it after a few seconds if anything goes wrong, so
the page is never blank. No inline script: the CSP stays intact.

Adding a language:

1. create `data/i18n/xx.json` with exactly the keys of `en.json`;
2. add `"xx"` to `SUPPORTED_LANGUAGES`, in both `assets/js/i18n.js` and
   `assets/js/language-boot.js` (the two lists must stay identical);
3. add `{ "code": "xx", "name": "…" }` to `data/i18n/languages.json`;
4. add the native name to `LANGUAGE_NAMES` in `assets/js/i18n.js` (the selector
   must work even when a translation is unavailable);
5. run `node tools/check-i18n.mjs`: it checks the keys and the code lists.

## Questionnaire engine

All the content lives in `data/questionnaire.json`: the engine knows no label. A
step holds sections, a section holds fields.

```json
{
  "id": "contact",
  "titleKey": "steps.contact.title",
  "persistent": true,
  "sections": [
    {
      "id": "identity",
      "requireOneOf": ["email", "phone"],
      "fields": [
        { "id": "email", "type": "email", "labelKey": "…", "maxLength": 120 }
      ]
    }
  ]
}
```

Available field types: `text`, `email`, `tel`, `url`, `number`, `textarea`,
`radio`, `checkbox-group`, `select`, `slider`, `repeat`, `boolean`, `preset` and
`notice` (an information block, not an answer).

General rules:

- `required: true` makes the field mandatory; `unknownAllowed: false` removes the
  "I don't know" option (kept for the technical choices only);
- `helpKey` adds a disclosure help panel that works with the keyboard
  (`<details>`), instead of a tooltip that disappears on touch; `helpLink` opens
  an external source with `rel="noopener noreferrer"`;
- `requireOneOf` demands at least one filled field among a list (email or phone);
- `requireTogether` ties a choice to a detail (choosing "email" as the preferred
  contact method requires an email address);
- `maxLength`, `min`/`max` and the email/phone/URL formats are checked in the
  browser, with translated messages.

Behaviour:

- **Routes:** `#/` home, `#/questionnaire` resumes where the visitor stopped,
  `#/step/<id>` opens one step, `#/summary` shows the recap. The browser Back
  button works.
- **Progress:** contact details in `localStorage` for up to 30 days; every other
  answer in `sessionStorage`, therefore erased when the tab closes.
- **"I don't know"** is a real answer: the field is disabled and the step can be
  validated.
- **Validation:** errors appear under the field, `aria-invalid` is set on the
  control, focus moves to the first invalid field and an `aria-live` message
  announces the problem.
- **Nothing is sent:** `fetch` only reads `data/*.json`, on the same origin.

Two extra mechanisms:

- **Conditional display:** a field can carry
  `"showIf": { "any": [{ "field": "features", "containsAny": ["shop"] }] }`.
  Supported clauses: `in`, `equals`, `not`, `containsAny`. A hidden field is
  neither validated nor exported, and a stale error is cleared.
- **Presets:** the `preset` field shows the profiles from `data/presets.json`
  (`nameKey`, `summaryKey`, range, `values`). Choosing one fills the answers of
  the step named by `applyToStep`, **only where the visitor has not answered
  yet**: a deliberate choice is never overwritten.

## Questionnaire content

The content covers steps A to H of the project brief: contact details, project,
site type (presets), pages and features, design and content, technical choices,
budget and schedule, and free remarks. All copy and help texts live in the six
translation files (412 keys each).

Conditional questions follow the ticked features of step D: the online-shop
block (product count, payment methods, shipping, stock) only appears when
"online payment" is ticked; the same mechanism covers booking, members area,
newsletter, multilingual, map, reviews and social networks. A hidden field is
never validated and never exported.

## Presets and budget ranges

`data/presets.json` holds seven starting points (one page, showcase, portfolio,
blog, shop, booking, association) with an indicative range for the creation and
three monthly ranges for hosting and maintenance. The values come from France Num
("one-page", "showcase", "shop") or are project estimates (the others), and the
file carries `"provisional": true` and `"estimated": true`.

While the flag is true, each range shows a **"Provisional estimate"** badge and
is described as an order of magnitude to confirm with a quote; setting the flag
to `false` swaps the badge for the "last updated" date. The values only ever
change in this file, never in the code or the translations.

## Summary and exports (step H)

The `#/summary` route shows the **written brief**, not a raw list of answers: it
follows the structure of `data/document.json` (13 numbered sections), fills them
with the answers, and drops any section that would be empty. Section numbers are
recomputed after that filtering, so the numbering has no gap. Each section keeps
an "Edit" link back to the step it comes from.

| Action | How it works |
|---|---|
| **Download the PDF** | built in the browser with **pdf-lib 1.17.1** (self-hosted ESM build in `assets/vendor/`, loaded on first use): A4, real text, a cover page, a table of contents with page numbers, then the numbered sections with a page header and footer. File name `briefmywebsite-brief-YYYY-MM-DD.pdf`, with no personal data. Long words (URLs) are split across lines, a row taller than a page continues on the next one, every character the standard font can encode is kept (œ, Œ, €, ’ « »), and an emoji can never break the export. |
| **Share** | `navigator.share()` with the PDF file where the browser supports it (phones); otherwise the button stays hidden and the download takes over. |
| **Print** | dedicated print stylesheet (`print.css`): A4, black on white, no background or image. The suggested file name carries the date, never a name. |
| **Email** | `mailto:` link with no recipient. When the brief is longer than ~1 800 encoded characters, the full text goes to the clipboard and the message stays short, asking to attach the downloaded PDF. |
| **Copy the text** | `navigator.clipboard.writeText`, with a fallback to `execCommand("copy")` when the API is unavailable. |
| **Delete my data** | button in the summary **and** in the footer, with an in-page confirmation dialog, then both storages are cleared and the visitor returns home. |

The brief carries the creation date and the mention "Document of requirements,
not a contract". No HTML is ever built from user input: everything goes through
`textContent`.
## Budget estimates

`data/presets.json` shows **orders of magnitude**, in euros, for the French
market. Amounts are **not** marked VAT inclusive or exclusive: they are
indicative, and a quote is always required.

| Site type | Estimated range (€) | Source |
|---|---|---|
| One-page site | 500 – 2 000 | France Num |
| Showcase site | 900 – 5 000 | France Num |
| Online shop | 3 000 – 10 000 | France Num |
| Portfolio | 500 – 3 000 | estimate |
| Blog | 500 – 3 000 | estimate |
| Association | 500 – 3 000 | estimate |
| Booking site | 1 500 – 5 000 | estimate |

Monthly cost (hosting + maintenance):

| Project | Estimated range (€ / month) | Source |
|---|---|---|
| Simple site | 10 – 75 | estimate |
| Site with a booking feature | 20 – 100 | estimate |
| Online shop | 30 – 300 | estimate |

The file carries `"provisional": true` and an `"estimated"` field: while the flag
is true, the interface shows a **"Provisional estimate"** badge and the values
are described as orders of magnitude to confirm with a quote. The values only
ever change in that file, never in the code or the translations.

## Privacy and legal pages

Two static pages, reachable from the footer of every page:

- **`privacy.html`** — what is stored (answers, contact details, theme,
  language), where (the browser), for how long (contact details 30 days, the
  rest until the tab closes), what is *not* done (cookies, analytics,
  advertising, account, third-party request), what happens to the exported PDF,
  hosting logs, how to erase everything, rights, contact.
- **`legal.html`** — publisher, contact, publication director, hosting provider
  (Cloudflare, Inc.), personal data, cookies, intellectual property, liability.

Both are written in the six languages of the site, like every other page.

**Still to be confirmed by Corentin before publication**, shown as an amber
dashed block:

| Where | What is needed |
|---|---|
| `privacy.html` — hosting logs | retention period to confirm with Cloudflare |

No legal text was invented: the wording is factual (what the site does and does
not do) and has to be validated by Corentin or by a professional before
publication.
## Security

- Strict CSP in `_headers`: `default-src 'self'`, no `unsafe-inline`, no
  `unsafe-eval`.
- `connect-src 'self'`: only reading `data/*.json` on the same origin is allowed;
  no third party is reachable (documented deviation, see `docs/scoping.md`).
- `frame-ancestors 'none'`, `base-uri 'none'`, `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: no-referrer`, restrictive `Permissions-Policy`, COOP/CORP,
  `X-Permitted-Cross-Domain-Policies: none`.
- `Strict-Transport-Security: max-age=31536000; includeSubDomains`.
- Automated check: `node tools/check-security.mjs`.

## Deployment

The site is a plain static folder served by **Cloudflare Workers**: no build
step, the repository root is what gets published. Cloudflare Workers Builds
deploys automatically on every push to `main`; `wrangler` can also publish
manually with `npx wrangler deploy`.

The guide is in [docs/deployment.md](docs/deployment.md): the Worker settings,
publishing by hand, what is published and what is not, moving to a custom domain
later (with the exact files to update), what to verify after each deployment,
rollback and troubleshooting.

> **Domain name:** not registered yet. The canonical links, the Open Graph tags,
> `sitemap.xml` and `robots.txt` point to the `workers.dev` address on
> purpose, until a domain is bought.

## Roadmap

- [x] Step 0 — Scope and decisions (local notes, never pushed)
- [x] Step 1 — Repository and skeleton, security headers
- [x] Step 2 — Internationalisation (English base + French)
- [x] Step 3 — Questionnaire engine
- [x] Step 4 — Content A to H and presets
- [x] Step 5 — Brief and exports (PDF, print, email, copy, share, erase)
- [x] Step 6 — Privacy and legal pages
- [x] Step 7 — Security review
- [x] Step 8 — Other languages (es, de, it, pt)
- [x] Step 9 — Tests and polishing
- [x] Step 10 — Deployment guide

## Tests

The measured results, the problems found and fixed, and everything that still
has to be checked by hand are in [docs/tests.md](docs/tests.md): 48 layout
measurements (4 widths × 2 themes × 6 views), the complete journey from step A to
the exported PDF in French and English, the six languages, and the security
measurements.

## Known limitations

- The estimates above are **provisional**: a web professional has to validate
  them before anyone relies on them.
- The Spanish, German, Italian and Portuguese translations are written for this
  project: a review by a native speaker is recommended before publication.
- The domain is not registered yet, so the indexed URLs use the `workers.dev`
  address.
