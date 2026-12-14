#!/usr/bin/env node
/**
 * Development helper (never deployed): navigation test in a simulated browser.
 *
 *   npm install      (once: jsdom is a development dependency)
 *   node tools/check-navigation.mjs
 *
 * jsdom does not run ES modules, so each module is read, its static imports are
 * turned into a synchronous lookup, and it is evaluated inside the jsdom window.
 * `fetch` is replaced by a local file reader and `matchMedia` by a deterministic
 * stub: no network and no real browser are needed.
 *
 * At this stage the test covers the skeleton: the page boots with no error,
 * exactly one of the three views is visible, and it is the landing page.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { JSDOM, VirtualConsole } from "jsdom";

const ROOT = process.cwd();
const problems = [];

function fail(message) {
  console.error(`âœ— ${message}`);
  problems.push(message);
}

function ok(message) {
  console.log(`âœ“ ${message}`);
}

function readLocal(relative) {
  return readFileSync(path.join(ROOT, relative.replace(/^\/+/, "")), "utf8");
}

/** Minimal fetch() over the project files: the site never calls anything else. */
function localFetch(input) {
  try {
    const body = readLocal(String(input));
    return Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve(JSON.parse(body)),
      text: () => Promise.resolve(body)
    });
  } catch {
    return Promise.resolve({
      ok: false,
      status: 404,
      json: () => Promise.resolve(null),
      text: () => Promise.resolve("")
    });
  }
}

/**
 * Turns a module into a classic function body: static imports become a top-level
 * namespace lookup, and the exported names are returned at the end.
 */
function toClassicModule(source) {
  let output = source.replace(
    /^\s*import\s*\{([\s\S]*?)\}\s*from\s*["']([^"']+)["'];?$/gm,
    (_match, names, specifier) => {
      const bindings = [];
      for (const raw of names.split(",")) {
        const pieces = raw.trim().split(/\s+as\s+/);
        const imported = pieces[0].trim();
        if (!imported) {
          continue;
        }
        const local = (pieces[1] ?? pieces[0]).trim();
        bindings.push(local);
      }
      return `const { ${bindings.join(", ")} } = __require(${JSON.stringify(specifier)});`;
    }
  );
  output = output.replace(/^\s*import\s+[^;]+;?$/gm, "");
  output = output.replace(/^\s*export\s+(async\s+)?(function|const|let|class)\s+([A-Za-z0-9_$]+)/gm, "$1$2 $3");
  output = output.replace(/^\s*export\s*\{([\s\S]*?)\};?$/gm, "");
  const exported = [...output.matchAll(/^\s*(?:async\s+)?function\s+([A-Za-z0-9_$]+)/gm)].map((match) => match[1]);
  return { code: output, exported };
}

/** Runs a module graph (app.js and its imports) inside the jsdom window. */
function createModuleRunner(window) {
  const cache = new Map();

  function run(relativePath) {
    const normalized = path.posix.normalize(relativePath.replace(/^\.\//, ""));
    if (cache.has(normalized)) {
      return cache.get(normalized);
    }

    const { code, exported } = toClassicModule(readLocal(normalized));
    const namespace = {};
    cache.set(normalized, namespace);

    const requireShim = (specifier) => {
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(normalized), specifier));
      return run(target);
    };

    const factory = new window.Function("__require", "window", "document", "fetch", `${code}\nreturn { ${exported.join(", ")} };`);
    try {
      Object.assign(namespace, factory(requireShim, window, window.document, window.fetch));
    } catch (error) {
      fail(`module ${normalized} failed: ${error.message}`);
    }
    return namespace;
  }

  return run;
}

async function main() {
  const html = readLocal("index.html");

  const virtualConsole = new VirtualConsole();
  virtualConsole.on("jsdomError", (error) => fail(`jsdom error: ${error.message}`));
  virtualConsole.on("error", (message) => fail(`console.error: ${message}`));

  const dom = new JSDOM(html, {
    url: "http://localhost:8000/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
    virtualConsole
  });

  const { window } = dom;

  // Deterministic environment: no stored choice, light theme, English browser.
  window.matchMedia = (query) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {}
  });
  window.fetch = localFetch;

  // 1. The classic boot scripts, in document order (module scripts are skipped
  //    here: they cannot be evaluated as classic scripts).
  for (const script of window.document.querySelectorAll("script[src]:not([type])")) {
    const source = readLocal(script.getAttribute("src"));
    try {
      window.eval(source);
    } catch (error) {
      fail(`${script.getAttribute("src")} threw: ${error.message}`);
    }
  }

  // 2. The modules.
  const runModule = createModuleRunner(window);
  let appModule = null;
  for (const script of window.document.querySelectorAll('script[type="module"][src]')) {
    try {
      const result = runModule(script.getAttribute("src"));
      if (script.getAttribute("src").endsWith("app.js")) {
        appModule = result;
      }
    } catch (error) {
      fail(`${script.getAttribute("src")} threw: ${error.message}\n${error.stack}`);
    }
  }

  await new Promise((resolve) => window.setTimeout(resolve, 80));

  // 3. What a visitor sees: exactly one view.
  const views = [...window.document.querySelectorAll("#view-landing, #view-questionnaire, #view-summary")];
  const visible = views.filter((view) => !view.hasAttribute("hidden"));
  if (views.length !== 3) {
    fail(`expected 3 views, found ${views.length}`);
  } else if (visible.length !== 1) {
    fail(`expected exactly 1 visible view, found ${visible.length}`);
  } else if (visible[0].id !== "view-landing") {
    fail(`expected the landing view, found "${visible[0].id}"`);
  } else {
    ok("exactly one view visible: the landing page");
  }

  if (window.document.documentElement.hasAttribute("data-i18n-pending")) {
    fail("the page is still hidden by data-i18n-pending after boot");
  } else {
    ok("the page is revealed after boot");
  }

  const lang = window.document.documentElement.getAttribute("lang");
  if (lang !== "en") {
    fail(`expected lang="en", found "${lang}"`);
  } else {
    ok("language applied to <html>");
  }

  const select = window.document.getElementById("language-select");
  if (!select || select.options.length < 1) {
    fail("the language selector is empty");
  } else {
    ok(`language selector carries ${select.options.length} option(s)`);
  }

  const toggle = window.document.getElementById("theme-toggle");
  if (!toggle || !toggle.hasAttribute("aria-pressed")) {
    fail("the theme switch is not initialised");
  } else {
    ok("theme switch initialised");
  }

  if (!window.document.getElementById("confirm-dialog")) {
    fail("the confirmation dialog is missing");
  } else {
    ok("confirmation dialog present");
  }

  // 4. Language switch, without a reload and without losing the page state.
  const heroTitle = () => window.document.querySelector('[data-i18n="hero.title"]').textContent.trim();
  const englishTitle = heroTitle();
  if (!englishTitle.startsWith("Describe your project")) {
    fail(`unexpected English hero title: "${englishTitle}"`);
  }

  const languageSelect = window.document.getElementById("language-select");
  languageSelect.value = "fr";
  languageSelect.dispatchEvent(new window.Event("change", { bubbles: true }));
  await new Promise((resolve) => window.setTimeout(resolve, 120));

  if (window.document.documentElement.getAttribute("lang") !== "fr") {
    fail(`after switching, expected lang="fr", found "${window.document.documentElement.getAttribute("lang")}"`);
  } else {
    ok("switching language updates <html lang>");
  }

  if (heroTitle() !== "Décrivez votre projet, obtenez un cahier des charges complet.") {
    fail(`unexpected French hero title: "${heroTitle()}"`);
  } else {
    ok("the visible text is translated in place (no reload)");
  }

  if (window.document.querySelector('[data-i18n="a11y.skipToContent"]').textContent.trim() !== "Aller au contenu principal") {
    fail("the skip link is not translated");
  } else {
    ok("translated attributes and text are applied together");
  }

  try {
    if (window.localStorage.getItem("briefmywebsite.lang") !== "fr") {
      fail("the chosen language is not remembered");
    } else {
      ok("the chosen language is remembered");
    }
  } catch (error) {
    fail(`storage unavailable: ${error.message}`);
  }

  if (!window.location.search.includes("lang=fr")) {
    fail(`the address bar does not carry the language: "${window.location.search}"`);
  } else {
    ok("the address bar carries ?lang=fr");
  }

  // Back to English: the switch is not a one-way street.
  languageSelect.value = "en";
  languageSelect.dispatchEvent(new window.Event("change", { bubbles: true }));
  await new Promise((resolve) => window.setTimeout(resolve, 120));
  if (heroTitle() !== englishTitle) {
    fail(`switching back to English did not restore the text: "${heroTitle()}"`);
  } else {
    ok("switching back to English restores the text");
  }

  if (appModule) {
    ok("the application module exposes its entry points");
  }

  window.close();
}

await main();

if (problems.length > 0) {
  console.error(`\n${problems.length} navigation problem(s) found.`);
  process.exitCode = 1;
} else {
  console.log("\nAll good: the skeleton boots and shows one view.");
}
