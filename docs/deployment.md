# Deployment

How the site is published, how to publish it by hand, how to move it to a custom
domain later, and what to verify after every deployment. Written in English like
the rest of the repository.

## 1. What is deployed

The repository **is** the site: plain HTML, CSS, JavaScript and JSON files, with
**no build step**. The only runtime dependency is `pdf-lib`, vendored in
`assets/vendor/`. Nothing has to be compiled, bundled or transpiled.

Hosting: **Cloudflare Workers** serving static assets.

Current address: <https://briefmywebsite.corentin-informatique89.workers.dev/>

The name `briefmywebsite` is the Worker name; it appears in `wrangler.jsonc` and
gives the `workers.dev` address above. The repository name can differ in case
(`BriefMyWebSite`), the Worker name cannot: it must stay lowercase.

## 2. Automatic deployment (Workers Builds)

Every push to `main` triggers a deployment.

| Setting | Value |
|---|---|
| Repository | `CorentinVernet/BriefMyWebSite` |
| Branch | `main` |
| Worker name | `briefmywebsite` |
| Build command | none (nothing to build) |
| Deploy command | `npx wrangler deploy` |

If the repository is not connected yet, the Cloudflare dashboard does it in five
steps:

1. **Workers & Pages** → **Import a repository** (connect to Git);
2. authorise the GitHub application **Cloudflare Workers and Pages** on the
   `CorentinVernet` account, with access to this repository;
3. select `BriefMyWebSite`, branch `main`, then **Begin setup**;
4. keep the Worker name `briefmywebsite`, leave the build command empty, keep
   `npx wrangler deploy`;
5. **Deploy**, then check that the `workers.dev` address answers.

A deployment takes about a minute. `_headers` and `.assetsignore` are read at
deploy time, so a change to either of them needs a new deployment.

## 3. Publishing by hand

```powershell
npx wrangler login      # once, opens the browser
npx wrangler deploy     # publishes the files, honouring .assetsignore
npx wrangler versions list      # what is online
npx wrangler rollback           # back to the previous version
```

`wrangler deploy` runs from the repository root; `wrangler.jsonc` declares the
published directory (`./`), the 404 page and the trailing-slash handling, so no
extra argument is needed.

## 4. What is published, and what is not

`wrangler.jsonc` publishes the repository root, and `.assetsignore` removes
everything that is not part of the site:

| Published | Never published |
|---|---|
| `*.html` (index, privacy, legal, 404), `robots.txt`, `sitemap.xml`, `_headers`, `assets/`, `data/` | `docs/`, `tools/`, `node_modules/`, `.git/`, `.dsh/`, `README.md`, `LICENSE`, `package.json`, `package-lock.json`, `wrangler.jsonc`, `.assetsignore` |

Verified on the deployed site: `/README.md`, `/docs/scoping.md`,
`/tools/serve.mjs`, `/package.json`, `/wrangler.jsonc`, `/.gitignore`,
`/.assetsignore` and `/_headers` all answer **404**.

When a new file or folder is added to the repository, check whether it belongs to
the site: if not, add it to `.assetsignore`.

## 5. Moving to a custom domain

**A domain name has not been registered yet.** The canonical links, the Open
Graph tags, `sitemap.xml` and `robots.txt` point to the `workers.dev` address on
purpose: an address pointing to a domain we do not own would hand the identity of
the content to whoever owns it.

The day a domain is bought (`briefmywebsite.com`, for instance), four steps:

1. **Cloudflare**: Workers & Pages → the Worker → **Settings** → **Domains &
   Routes** → **Add** → **Custom domain**, then follow the DNS instructions.
   Cloudflare issues the TLS certificate automatically.
2. **Replace every occurrence of the `workers.dev` address** in the files below.
3. Run `npm run check` and push: the deployment updates the site.
4. Verify the new address answers with the security headers, then remove the
   `workers.dev` route if it is no longer wanted.

Files to update:

| File | What to change |
|---|---|
| `index.html` | `rel="canonical"`, `og:url`, `og:image` |
| `privacy.html`, `legal.html` | `rel="canonical"` |
| `sitemap.xml` | the three `<loc>` entries |
| `robots.txt` | the `Sitemap:` line |
| `README.md` | the "Live site" link |

A quick way to find them all:

```powershell
Select-String -Path *.html,*.xml,*.txt,README.md -Pattern 'workers\.dev'
```

HSTS is already sent by `_headers` (`max-age=31536000; includeSubDomains`). It can
also be managed from the Cloudflare dashboard; `preload` is deliberately not
used.

## 6. Verifying a deployment

Five minutes, in a private window:

1. **The site answers**: home page, `#/questionnaire`, `#/summary`,
   `privacy.html`, `legal.html`, and an unknown path (404 page).
2. **Headers**: F12 → Network → the document → response headers. The CSP, HSTS,
   `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`,
   `Cross-Origin-Opener-Policy` and `Cross-Origin-Resource-Policy` must be there.
3. **No third-party request**: in the same tab, filter by domain; everything must
   come from the site's own address, including during a PDF export.
4. **No CSP violation** in the console.
5. **`pdf-lib` is loaded late**: in the Network tab, `pdf-lib.esm.min.js` appears
   only after the first click on "Download the PDF".
6. **The PDF**: open it, check the cover, the table of contents with page
   numbers, the last page and the accents.
7. **What must not be public**: `/README.md`, `/docs/security.md` and
   `/tools/serve.mjs` must answer 404.

The complete checklist, including the security points, is in
[docs/security.md](security.md) (section 8).

## 7. Troubleshooting

| Symptom | Cause and fix |
|---|---|
| A file added to the repository answers 404 online | The deployment has not finished (wait for the build), or the file is excluded by `.assetsignore` |
| A header is missing | `_headers` changed but not deployed: push again; check the file starts with `/*` and has no trailing spaces |
| The `workers.dev` address answers 404 | The Worker name in `wrangler.jsonc` does not match the Worker in the dashboard, or the repository is not connected yet |
| The site shows an old version | Browser cache: reload with `Ctrl`+`Shift`+`R`; the assets are served with a revalidation, and the Cloudflare cache follows the deployment |
| The PDF is not generated on a phone | Check the console; the export needs `pdf-lib` (self-hosted). A browser without ES module support cannot run the site at all |
| The share sheet does not appear | Normal on desktop: `navigator.share` with files is a mobile feature, so the button is hidden |
| The page stays blank | It must not: the translation veil has a JS timer and a CSS animation. Check the console for a module error |

## 8. Rolling back

```powershell
npx wrangler versions list     # find the version to restore
npx wrangler rollback          # or: npx wrangler rollback <version-id>
```

A rollback only changes what is served: the repository keeps its history, so the
next push redeploys the latest commit. Never force-push `main`.

## 9. Publishing checklist

- [ ] `npm run check` and `npm test` green on the commit being pushed
- [ ] `git status` clean, one commit per change, message in English
- [ ] No secret in the repository (the checks look for the common patterns)
- [ ] The pushed commit is the one you mean to publish (`git log origin/main -1`)
- [ ] After the build: the seven verifications of section 6
- [ ] On a real phone: the full journey, the PDF and the share sheet