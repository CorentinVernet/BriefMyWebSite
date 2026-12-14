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
manually with `npx wrangler deploy`. The step-by-step guide is in
`docs/deployment.md`.

## Roadmap

- [x] Step 0 — Scope and decisions (local notes, never pushed)
- [x] Step 1 — Repository and skeleton, security headers
- [ ] Step 2 — Internationalisation (English base + French)
- [ ] Step 3 — Questionnaire engine
- [ ] Step 4 — Content A to H and presets
- [ ] Step 5 — Brief and exports (PDF, print, email, copy, share, erase)
- [ ] Step 6 — Privacy and legal pages
- [ ] Step 7 — Security review
- [ ] Step 8 — Other languages (es, de, it, pt)
- [ ] Step 9 — Tests and polishing
- [ ] Step 10 — Deployment guide

## Known limitations

- The estimates above are **provisional**: a web professional has to validate
  them before anyone relies on them.
- The Spanish, German, Italian and Portuguese translations are written for this
  project: a review by a native speaker is recommended before publication.
- The domain is not registered yet, so the indexed URLs use the `workers.dev`
  address.
