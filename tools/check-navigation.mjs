#!/usr/bin/env node
/**
 * Development helper (never deployed): navigation and engine test in a
 * simulated browser.
 *
 *   npm install      (once: jsdom is a development dependency)
 *   node tools/check-navigation.mjs
 *
 * jsdom does not run ES modules, so each module is read, its static imports are
 * turned into a synchronous lookup, and it is evaluated inside the jsdom window.
 * `fetch` is replaced by a local file reader, `matchMedia` by a deterministic
 * stub, and the layout/dialog APIs jsdom does not implement are stubbed too, so
 * the test exercises the site's logic and not jsdom's gaps.
 *
 * Covers, on the real files:
 * - one visible view per route, and the landing page at boot;
 * - a step renders its heading, its fields and its progress;
 * - validation blocks an empty required field and accepts a valid form;
 * - "Previous" and "Next" move through the steps;
 * - the answers reach the right storage (contact on the device, the rest per tab);
 * - changing the language re-renders the visible step without losing the answers;
 * - the summary lists the answers, with an "Edit" link per section;
 * - erasing asks for confirmation, empties both storages and returns home;
 * - a new tab resumes on the saved step.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { JSDOM, VirtualConsole } from "jsdom";

const ROOT = process.cwd();
const problems = [];

function fail(message) {
  console.error(`✗ ${message}`);
  problems.push(message);
}

function ok(message) {
  console.log(`✓ ${message}`);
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
    return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve(null), text: () => Promise.resolve("") });
  }
}

/**
 * Turns a module into a classic function body with synchronous imports.
 * Exported functions and constants are listed so the caller can expose them.
 * @param {string} source
 * @returns {{ code: string, exported: string[] }}
 */
function toClassicModule(source) {
  const exported = [];

  let output = source.replace(
    /^\s*import\s*\{([\s\S]*?)\}\s*from\s*["']([^"']+)["'];?$/gm,
    (_match, names, specifier) => {
      const bindings = [];
      for (const raw of names.split(",")) {
        const pieces = raw.trim().split(/\s+as\s+/);
        if (!pieces[0].trim()) {
          continue;
        }
        bindings.push((pieces[1] ?? pieces[0]).trim());
      }
      return `const { ${bindings.join(", ")} } = __require(${JSON.stringify(specifier)});`;
    }
  );
  output = output.replace(/^\s*import\s+[^;]+;?$/gm, "");
  output = output.replace(
    /^\s*export\s+(async\s+)?(function|const|let|class)\s+([A-Za-z0-9_$]+)/gm,
    (_match, asyncKeyword, kind, name) => {
      exported.push(name);
      return `${asyncKeyword ?? ""}${kind} ${name}`;
    }
  );
  output = output.replace(/^\s*export\s*\{([\s\S]*?)\};?$/gm, "");

  return { code: output, exported };
}

/**
 * Boots one simulated page: the classic scripts first, then the module graph.
 * @param {{ url?: string, storage?: Record<string, string> }} [options]
 * @returns {Promise<{ window: object, close: () => void }>}
 */
async function bootPage(options = {}) {
  const virtualConsole = new VirtualConsole();
  virtualConsole.on("jsdomError", (error) => fail(`jsdom error: ${error.message}`));
  virtualConsole.on("error", (message) => fail(`console.error: ${message}`));

  const dom = new JSDOM(readLocal("index.html"), {
    url: options.url ?? "http://localhost:8000/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
    virtualConsole
  });
  const { window } = dom;

  window.matchMedia = (query) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {}
  });
  window.fetch = localFetch;

  // jsdom does not implement the layout APIs or the native dialogs: stub the
  // ones the site calls.
  window.scrollTo = () => {};
  window.HTMLElement.prototype.scrollIntoView = () => {};
  window.confirm = () => true;

  if (options.storage) {
    for (const [key, value] of Object.entries(options.storage)) {
      window.sessionStorage.setItem(key, value);
    }
  }

  for (const script of window.document.querySelectorAll("script[src]:not([type])")) {
    try {
      window.eval(readLocal(script.getAttribute("src")));
    } catch (error) {
      fail(`${script.getAttribute("src")} threw: ${error.message}`);
    }
  }

  const cache = new Map();
  const runModule = (relativePath) => {
    const normalized = path.posix.normalize(relativePath.replace(/^\.\//, ""));
    if (cache.has(normalized)) {
      return cache.get(normalized);
    }
    const { code, exported } = toClassicModule(readLocal(normalized));
    const namespace = {};
    cache.set(normalized, namespace);
    const requireShim = (specifier) =>
      runModule(path.posix.normalize(path.posix.join(path.posix.dirname(normalized), specifier)));
    const factory = new window.Function(
      "__require",
      "window",
      "document",
      "fetch",
      `${code}\nreturn { ${exported.join(", ")} };`
    );
    try {
      Object.assign(namespace, factory(requireShim, window, window.document, window.fetch));
    } catch (error) {
      fail(`module ${normalized} failed: ${error.message}`);
    }
    return namespace;
  };

  for (const script of window.document.querySelectorAll('script[type="module"][src]')) {
    runModule(script.getAttribute("src"));
  }

  await new Promise((resolve) => window.setTimeout(resolve, 150));
  return { window, close: () => window.close() };
}

const visibleViewIds = (window) =>
  [...window.document.querySelectorAll("#view-landing, #view-questionnaire, #view-summary")]
    .filter((view) => !view.hasAttribute("hidden"))
    .map((view) => view.id);

const wait = (window, ms = 80) => new Promise((resolve) => window.setTimeout(resolve, ms));

/** Normalises the text of an element: whitespace and line breaks. */
const textOf = (element) => (element ? element.textContent.replace(/\s+/g, " ").trim() : "");

const goTo = async (window, hash) => {
  window.location.hash = hash;
  window.dispatchEvent(new window.HashChangeEvent("hashchange"));
  await wait(window);
};

async function main() {
  /* ---------- 1. Landing page ---------- */
  const page = await bootPage();
  const mainWindow = page.window;

  const shown = visibleViewIds(mainWindow);
  if (shown.length !== 1 || shown[0] !== "view-landing") {
    fail(`expected only the landing view, found [${shown.join(", ")}]`);
  } else {
    ok("exactly one view visible at boot: the landing page");
  }

  if (mainWindow.document.documentElement.hasAttribute("data-i18n-pending")) {
    fail("the page is still hidden by data-i18n-pending after boot");
  } else {
    ok("the page is revealed after boot");
  }

  /* ---------- 2. First step ---------- */
  await goTo(mainWindow, "#/questionnaire");

  const stepShown = visibleViewIds(mainWindow);
  if (stepShown.length !== 1 || stepShown[0] !== "view-questionnaire") {
    fail(`expected only the questionnaire view, found [${stepShown.join(", ")}]`);
  } else {
    ok("the questionnaire route shows only the questionnaire view");
  }

  const heading = mainWindow.document.querySelector("#step-content h1");
  if (textOf(heading) !== "A · Contact") {
    fail(`unexpected step heading: "${textOf(heading)}"`);
  } else {
    ok('the first step renders its heading "A · Contact"');
  }

  const progressText = textOf(mainWindow.document.getElementById("progress-text"));
  if (progressText !== "Step 1 of 8") {
    fail(`unexpected progress text: "${progressText}"`);
  } else {
    ok("the progress text counts the steps");
  }

  if (!mainWindow.location.hash.startsWith("#/step/contact")) {
    fail(`the route was not replaced by the step: "${mainWindow.location.hash}"`);
  } else {
    ok("the route points at the first step");
  }

  const fields = mainWindow.document.querySelectorAll("#step-content .field");
  if (fields.length < 5) {
    fail(`expected at least 5 rendered fields on step A, found ${fields.length}`);
  } else {
    ok(`${fields.length} fields rendered on step A`);
  }

  if (!mainWindow.document.querySelector("#step-content .notice")) {
    fail("the contact notice is missing");
  } else {
    ok("the contact step carries its information block");
  }

  // Every step must render its title and its fields from the data file.
  const expectedTitles = [
    "A · Contact",
    "B · Your project",
    "C · Type of site",
    "D · Pages and features",
    "E · Design and content",
    "F · Technical choices",
    "G · Budget and schedule",
    "H · Anything else"
  ];
  let allSteps = true;
  for (let index = 0; index < expectedTitles.length; index += 1) {
    const stepId = ["contact", "project", "preset", "pages", "design", "technical", "budget", "remarks"][index];
    await goTo(mainWindow, `#/step/${stepId}`);
    const title = textOf(mainWindow.document.querySelector("#step-content h1"));
    if (title !== expectedTitles[index]) {
      fail(`step ${stepId}: heading "${title}" (expected "${expectedTitles[index]}")`);
      allSteps = false;
    }
  }
  if (allSteps) {
    ok("all 8 steps render their heading from data/questionnaire.json");
  }

  // Back to the first step for the rest of the test.
  await goTo(mainWindow, "#/step/contact");

  /* ---------- 3. Validation ---------- */
  const form = mainWindow.document.getElementById("questionnaire-form");
  const submit = () => form.dispatchEvent(new mainWindow.Event("submit", { bubbles: true, cancelable: true }));

  submit();
  await wait(mainWindow);
  const error = mainWindow.document.querySelector('[data-path="contact.identity.fullName"] .field__error');
  if (!error || error.hidden || textOf(error) === "") {
    fail("submitting an empty required field did not show an error");
  } else {
    ok(`a required field blocks the step with a translated message ("${textOf(error)}")`);
  }
  if (mainWindow.location.hash !== "#/step/contact") {
    fail(`the step changed despite the error: "${mainWindow.location.hash}"`);
  }

  const nameInput = mainWindow.document.querySelector('[data-path="contact.identity.fullName"] input');
  nameInput.value = "Corentin VERNET";
  nameInput.dispatchEvent(new mainWindow.Event("input", { bubbles: true }));
  const emailInput = mainWindow.document.querySelector('[data-path="contact.identity.email"] input');
  emailInput.value = "corentin.informatique89@gmail.com";
  emailInput.dispatchEvent(new mainWindow.Event("input", { bubbles: true }));
  await wait(mainWindow);

  submit();
  await wait(mainWindow, 400);

  if (mainWindow.location.hash !== "#/step/project") {
    fail(`a valid form did not advance: "${mainWindow.location.hash}"`);
  } else {
    ok("a valid form advances to the next step");
  }

  const secondHeading = mainWindow.document.querySelector("#step-content h1");
  if (textOf(secondHeading) !== "B · Your project") {
    fail(`unexpected second step heading: "${textOf(secondHeading)}"`);
  } else {
    ok('the second step renders "B · Your project"');
  }

  /* ---------- 4. Storage split ---------- */
  const contact = JSON.parse(mainWindow.localStorage.getItem("briefmywebsite.contact") ?? "null");
  const session = JSON.parse(mainWindow.sessionStorage.getItem("briefmywebsite.session") ?? "null");
  if (!contact?.answers?.["contact.identity.fullName"]) {
    fail("the contact answer was not written to localStorage");
  } else {
    ok("the contact answers go to localStorage");
  }
  if (!session || session.currentStepId !== "project") {
    fail(`the current step was not written to sessionStorage: ${JSON.stringify(session?.currentStepId)}`);
  } else {
    ok("the other answers and the current step go to sessionStorage");
  }

  /* ---------- 4b. Preset and conditional display ---------- */
  await goTo(mainWindow, "#/step/preset");
  const showcaseCard = mainWindow.document.querySelector('[data-path="preset.choice.preset"] .preset input[value="showcase"]');
  if (!showcaseCard) {
    fail("the preset cards are not rendered");
  } else {
    showcaseCard.checked = true;
    showcaseCard.dispatchEvent(new mainWindow.Event("change", { bubbles: true }));
    await wait(mainWindow, 150);
    ok("a preset card can be chosen");
  }

  await goTo(mainWindow, "#/step/pages");
  const pageBoxes = ["home", "about", "services", "contact"].map((value) =>
    mainWindow.document.querySelector(`[data-path="pages.structure.pages"] input[value="${value}"]`)
  );
  if (pageBoxes.some((box) => !box)) {
    fail(`page checkboxes not found: ${pageBoxes.map((box) => Boolean(box)).join(", ")}`);
  }
  const presetFilled = ["home", "about", "services", "contact"].every(
    (value) => mainWindow.document.querySelector(`[data-path="pages.structure.pages"] input[value="${value}"]`)?.checked
  );
  if (!presetFilled) {
    fail("the preset did not fill the pages of step D");
  } else {
    ok("the preset fills step D without touching the answers");
  }

  const shopSelector = '[data-path="pages.shop.productCount"]';
  const shopField = () => mainWindow.document.querySelector(shopSelector);
  const shopHidden = () => {
    const element = shopField();
    return !element || element.hidden || element.closest(".section-wrapper")?.hidden === true;
  };

  if (!shopHidden()) {
    fail("the shop questions are visible although online payment is not ticked");
  } else {
    ok("the shop questions stay hidden until online payment is ticked");
  }

  const paymentBox = mainWindow.document.querySelector('[data-path="pages.features.features"] input[value="payment"]');
  if (!paymentBox) {
    fail("the online payment checkbox was not found on step D");
  } else {
    paymentBox.checked = true;
    paymentBox.dispatchEvent(new mainWindow.Event("change", { bubbles: true }));
    await wait(mainWindow, 150);
    if (shopHidden()) {
      fail("the shop questions did not appear after ticking online payment");
    } else {
      ok("ticking online payment reveals the shop questions");
    }

    paymentBox.checked = false;
    paymentBox.dispatchEvent(new mainWindow.Event("change", { bubbles: true }));
    await wait(mainWindow, 150);
    if (!shopHidden()) {
      fail("the shop questions are still visible after unticking online payment");
    } else {
      ok("unticking online payment hides the shop questions again");
    }
  }
  // Back to the first step before the language checks.
  await goTo(mainWindow, "#/step/contact");
  const storedName = mainWindow.document.querySelector('[data-path="contact.identity.fullName"] input')?.value;
  if (storedName !== "Corentin VERNET") {
    fail(`the contact answers were not restored: "${storedName}"`);
  } else {
    ok("coming back to step A restores its answers");
  }

  /* ---------- 5. Previous ---------- */
  mainWindow.document.getElementById("btn-prev").click();
  await wait(mainWindow);
  if (mainWindow.location.hash !== "#/step/contact") {
    fail(`"Previous" did not go back: "${mainWindow.location.hash}"`);
  } else {
    ok('"Previous" goes back to the first step');
  }

  /* ---------- 6. Language changes on the questionnaire ---------- */
  const select = mainWindow.document.getElementById("language-select");

  if (select.options.length !== 6) {
    fail(`expected 6 languages in the selector, found ${select.options.length}`);
  } else {
    ok("the selector offers the 6 languages");
  }

  // Every advertised language must really switch the page over.
  const expected = {
    fr: "Étape 1 sur 8",
    es: "Paso 1 de 8",
    de: "Schritt 1 von 8",
    it: "Passo 1 di 8",
    pt: "Passo 1 de 8"
  };

  for (const [code, progressLabel] of Object.entries(expected)) {
    select.value = code;
    select.dispatchEvent(new mainWindow.Event("change", { bubbles: true }));
    await wait(mainWindow, 250);

    const applied = mainWindow.document.documentElement.getAttribute("lang");
    const progress = textOf(mainWindow.document.getElementById("progress-text"));
    if (applied !== code) {
      fail(`selecting "${code}" left the page in "${applied}"`);
    } else if (progress !== progressLabel) {
      fail(`"${code}" progress text is "${progress}" (expected "${progressLabel}")`);
    } else {
      ok(`"${code}" translates the visible step in place`);
    }
  }

  const nameAfter = mainWindow.document.querySelector('[data-path="contact.identity.fullName"] input')?.value;
  if (nameAfter !== "Corentin VERNET") {
    fail(`the answer was lost on a language change: "${nameAfter}"`);
  } else {
    ok("language changes keep the answers");
  }

  // Back to English for the rest of the test.
  select.value = "en";
  select.dispatchEvent(new mainWindow.Event("change", { bubbles: true }));
  await wait(mainWindow, 250);

  /* ---------- 7. Summary ---------- */
  await goTo(mainWindow, "#/summary");

  const summaryShown = visibleViewIds(mainWindow);
  if (summaryShown.length !== 1 || summaryShown[0] !== "view-summary") {
    fail(`expected only the summary view, found [${summaryShown.join(", ")}]`);
  } else {
    ok("the summary route shows only the summary view");
  }

  const editLinks = mainWindow.document.querySelectorAll("#summary-content .summary__edit");
  if (editLinks.length < 1) {
    fail("the summary has no Edit link");
  } else {
    ok(`${editLinks.length} section(s) with an Edit link in the summary`);
  }

  const summaryText = textOf(mainWindow.document.getElementById("summary-content"));
  if (!summaryText.includes("Corentin VERNET")) {
    fail("the summary does not show the answers");
  } else {
    ok("the summary lists the answers");
  }
  if (!/\d+\. /.test(summaryText)) {
    fail("the summary has no numbered section");
  } else {
    ok("the brief numbers its sections");
  }

  // The export buttons are wired now: they must be visible and clickable.
  for (const id of ["summary-download", "summary-print", "summary-email", "summary-copy"]) {
    const button = mainWindow.document.getElementById(id);
    if (!button || button.hasAttribute("hidden")) {
      fail(`the export button "${id}" is missing or hidden`);
    }
  }
  ok("the export buttons are visible");

  /* ---------- 8. Erasing the data ---------- */
  // jsdom does not implement the native <dialog> modal API, so the engine falls
  // back to the native confirm box: the stub answers, and the test checks that
  // erasing respects the answer.
  mainWindow.confirm = () => false;
  mainWindow.document.getElementById("summary-clear").click();
  await wait(mainWindow, 250);

  if (mainWindow.localStorage.getItem("briefmywebsite.contact") === null) {
    fail("refusing the confirmation erased the data anyway");
  } else {
    ok("refusing the confirmation keeps the data");
  }

  mainWindow.confirm = () => true;
  mainWindow.document.getElementById("summary-clear").click();
  await wait(mainWindow, 250);

  if (mainWindow.localStorage.getItem("briefmywebsite.contact") !== null) {
    fail("the contact storage still holds data after erasing");
  } else if (mainWindow.sessionStorage.getItem("briefmywebsite.session") !== null) {
    fail("the session storage still holds data after erasing");
  } else {
    ok("erasing empties both storages");
  }
  if (mainWindow.location.hash !== "#/") {
    fail(`erasing did not return home: "${mainWindow.location.hash}"`);
  } else {
    ok("erasing returns to the landing page");
  }

  page.close();

  /* ---------- 9. A new tab: the saved step is resumed ---------- */
  const savedSession = JSON.stringify({
    version: 1,
    savedAt: new Date().toISOString(),
    currentStepId: "pages",
    answers: { "contact.identity.fullName": { value: "Corentin VERNET" } }
  });

  const second = await bootPage({
    url: "http://localhost:8000/#/questionnaire",
    storage: { "briefmywebsite.session": savedSession }
  });

  const resumedHeading = second.window.document.querySelector("#step-content h1");
  if (textOf(resumedHeading) !== "D · Pages and features") {
    fail(`the saved step was not resumed: "${textOf(resumedHeading)}"`);
  } else {
    ok("a new tab resumes on the saved step");
  }
  second.close();
}

await main();

if (problems.length > 0) {
  console.error(`\n${problems.length} navigation problem(s) found.`);
  process.exitCode = 1;
} else {
  console.log("\nAll good: routing, rendering, validation, storage and language.");
}
