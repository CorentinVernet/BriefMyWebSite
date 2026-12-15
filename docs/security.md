# Security review

This document is the security record of BriefMyWebSite: what is in place, what
was measured, how to reproduce the checks, and what still has to be verified
after deployment. It is written in English like the rest of the repository.

Scope: the static site in this repository, served by Cloudflare Workers. There
is no backend, no database and no account, so the attack surface is the
visitor's browser and the files served to it.

Date of this review: 15 December 2026.

## 1. Principle

1. **Nothing leaves the browser.** The only network reads are files of the site
   itself (`assets/…`, `data/*.json`), on the same origin.
2. **Every input is hostile.** No user data ever reaches HTML interpretation:
   the DOM is built with `createElement` and `textContent`, never `innerHTML`.
3. **Least privilege in the browser.** No permission is requested, no third
   party is reachable, nothing is stored longer than needed.

## 2. Headers

`_headers` applies one block to every path (`/*`), including the 404 page.

| Header | Value | Purpose |
|---|---|---|
| `Content-Security-Policy` | `default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'; frame-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; media-src 'none'; worker-src 'none'; manifest-src 'self'; upgrade-insecure-requests` | Only the site's own origin is allowed; no inline script, style or handler; no third-party request |
| `X-Content-Type-Options` | `nosniff` | A file cannot be interpreted as another type |
| `Referrer-Policy` | `no-referrer` | No URL is sent to another site |
| `X-Frame-Options` | `DENY` | The site cannot be framed (clickjacking) |
| `X-Permitted-Cross-Domain-Policies` | `none` | No cross-domain policy for plugins |
| `Permissions-Policy` | every capability `()` | Camera, microphone, geolocation, USB… disabled |
| `Cross-Origin-Opener-Policy` | `same-origin` | The tab is isolated from windows it opens |
| `Cross-Origin-Resource-Policy` | `same-origin` | Another site cannot load these resources |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` | HTTPS enforced for one year |

**Documented deviation:** `connect-src 'self'` instead of `'none'`. Loading
`data/questionnaire.json` and `data/i18n/*.json` with `fetch()` is a `connect`
request even on the same origin; with `'none'` the site would not start. `'self'`
allows only the site's own files: no third party is reachable.

HSTS is also configurable in the Cloudflare dashboard; if it is enabled there,
the header in `_headers` is redundant but harmless. `preload` is deliberately
not used (hard to undo).

## 3. What was measured

All of the following was measured on 15 December 2026, on the deployed site
where the header applies, and in Chrome 158 through the DevTools protocol. The
local development server now serves the same `_headers` block, so the same
checks can be replayed locally.

| Check | Method | Result |
|---|---|---|
| Inline `<script>` injected into the page | `securitypolicyviolation` listener | **blocked** (`script-src-elem`), the code never ran |
| Inline `<style>` injected into the page | same | **blocked** (`style-src-elem`), no style applied |
| Inline event handler (`onclick="…"`) | element appended and clicked | **blocked** (`script-src-attr`), the handler never ran |
| `eval()` called from a same-origin module | module loaded from the site, `eval` in a `try` | **blocked**: `EvalError` |
| Third-party requests | Network log of a full visit, including a PDF export | **none**: only the site's own origin |
| Non-site files exposed by the host | HTTP `HEAD` on `/README.md`, `/docs/scoping.md`, `/tools/serve.mjs`, `/package.json`, `/wrangler.jsonc`, `/.gitignore`, `/.assetsignore`, `/_headers` | **404** for all of them |
| Security headers on the 404 page | response headers | present, same CSP |
| Cookies | `document.cookie` after a full questionnaire | **empty** |
| Storage keys in use | `localStorage` / `sessionStorage` after filling step A | `briefmywebsite.contact` (device), `briefmywebsite.session` (tab), `briefmywebsite.lang` |
| Contact data older than 30 days | record dated 40 days back, then a real reload | **purged**: the key is removed and the name field is empty |
| Fresh visit with nothing answered | reload after clearing the storages | **no key written** at all |
| Hostile URL schemes in a URL field | `javascript:`, `data:`, `ftp:` submitted | **refused** with the translated message; `https:` accepted |
| External help links | rendered on step F | `rel="noopener noreferrer"`, `target="_blank"` |
| `pdf-lib` download | network log at boot | **not downloaded**: loaded on the first PDF export only |
| Dangerous patterns in our code | `grep` for `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval(`, `new Function`, `javascript:` | **no occurrence** in the site's code (one comment mentions `innerHTML` to explain its absence) |
| Secrets in the repository | pattern scan (GitHub tokens, API keys, private keys, AWS keys) | **none** |
| Data model | audit of `data/questionnaire.json` | 59 fields, **20 free-text fields all with `maxLength`**, no field named or labelled with password / API key / bank data |
| Dependency audit | `npm audit` (production and development) | **0 vulnerabilities** |
| Vendored library | `pdf-lib` 1.17.1 ESM build | MIT, **no `eval` and no `new Function`** in the bundle |

The `eval` test is worth a note: calling `eval` from the DevTools console is
**not** a valid test, because DevTools has its own evaluation context and
bypasses the page's CSP. The measurement above loads a module from the site
itself, which is the case the policy actually governs.

## 4. Measures in the code

- **No HTML built from user data.** `assets/js/fields.js` and
  `assets/js/questionnaire.js` build every element with `createElement` and set
  text with `textContent`. The same rule applies to the recap, the brief, the
  PDF, the clipboard and the `mailto:` body (encoded with `encodeURIComponent`).
- **URL fields** accept only `http:` and `https:` (`assets/js/fields.js`,
  `validateField`); `javascript:`, `data:` and any other scheme are refused with
  a translated message. The check is enforced before the step can be validated.
- **Length limits**: every free-text field in `data/questionnaire.json` carries
  `maxLength`, and the rendered control carries the matching `maxlength`
  attribute. The values are also checked on validation.
- **External links** are built with `target="_blank"` and
  `rel="noopener noreferrer"`.
- **No secrets requested, ever.** Two visible warnings on step F, and one on the
  brief: no password, identifier, API key or bank detail. The data model was
  audited to confirm that no field asks for one.
- **Storage**: contact details in `localStorage` (30 days, purged on load),
  every other answer in `sessionStorage` (erased when the tab closes), theme and
  language in `localStorage` with no expiry, all keys prefixed
  `briefmywebsite.`. An empty record is never written.
- **Erasing**: the button exists on every page (footer, plus the privacy page and
  the summary); it opens the in-page `<dialog>` where it exists, falls back to
  the native confirm box elsewhere, then empties both storages and returns home.
- **No inline anything**: no inline script, style or event handler, which is why
  the strict CSP can be kept without `unsafe-inline`.
- **`noscript`**: the page explains that JavaScript is required and that nothing
  is sent; it is English only, as it cannot be translated without JavaScript.

## 5. Dependencies and supply chain

| Dependency | Version | Licence | Where | Notes |
|---|---|---|---|---|
| `pdf-lib` | 1.17.1 | MIT | `assets/vendor/pdf-lib.esm.min.js` (self-hosted) | Loaded on the first PDF export only; no `eval`/`new Function`; licence text kept next to it |
| `jsdom` | ^31.0.1 | MIT | `devDependencies` only | Navigation test; never deployed, `node_modules/` is git-ignored and assets-ignored |

No CDN, no remote font, no analytics, no third-party script. `npm audit`
reports **0 vulnerabilities** for both the production and the development
dependency trees; the production tree is empty because the site has no runtime
package dependency.

## 6. Reproducing the checks

```powershell
npm install          # once: jsdom for the navigation test
npm run check        # translations, security patterns, accessibility, brief coherence
npm test             # routing, engine, storage, language, brief
node tools/check-security.mjs     # on its own, if only the patterns matter
```

The scripts fail with a non-zero exit code on any finding, so they can gate a
push. They are development helpers: `tools/` is never deployed.

To replay the header and CSP measurements locally, `node tools/serve.mjs 8000`
now serves the same `_headers` block as production; a page served that way
blocks inline scripts, inline styles, inline handlers and `eval`.

## 7. Known limits (to explain, not to fix)

- **`mailto:`** hands the brief to the visitor's mail client, which may keep a
  copy. The interface says the PDF is not attached automatically.
- **`localStorage`/`sessionStorage`** are readable by anyone with access to the
  device or the browser profile. That is why the erasing button exists and why
  contact details expire after 30 days.
- **The exported PDF** contains the answers, including the name and contact
  details: once downloaded, it is an ordinary file that the visitor is
  responsible for.
- **Printing and PDF generation** depend on the browser's own engine; no server
  is involved.
- **The host sees the visitor's IP address** to deliver the page, and keeps
  connection logs. The retention period still has to be confirmed with
  Cloudflare (marked as a TODO on the privacy page).
- **No CSP report endpoint**: reporting requires a third-party service, which
  would contradict the "no third-party request" rule.
- **The translations** were written for this project; a native review is
  recommended before publication. This is a quality point, not a security one.

## 8. Checklist before publication (to be done by Corentin)

- [ ] `npm run check` and `npm test` green on the commit being deployed
- [ ] Headers visible on the deployed URL (F12 → Network → document → response
      headers): CSP, HSTS, `nosniff`, `Referrer-Policy`, `Permissions-Policy`,
      COOP, CORP
- [ ] No request to any domain other than the site in the Network tab
- [ ] No CSP violation in the console
- [ ] `pdf-lib` still downloaded only on the first PDF export
- [ ] A full journey on a real phone (320–400 px), light and dark themes
- [ ] Lighthouse (performance, accessibility, best practices, SEO)
- [ ] Privacy and legal pages read and validated; log retention confirmed
- [ ] `docs/` and `tools/` return 404 on the deployed URL (re-checked here, but
      re-check after any change to `.assetsignore` or `wrangler.jsonc`)
- [ ] Budget ranges validated by a professional before the "provisional" flag is
      turned off