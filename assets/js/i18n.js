/* Internationalisation. The HTML carries the English text marked with
   data-i18n; this module replaces it with the visitor's language.

   English is the base language: it is never downloaded, it is already in the
   page. The other languages live in data/i18n/<code>.json and are loaded
   lazily. If a file is missing or fails to load, the page stays in English and
   a warning is logged — no error is ever shown to the visitor.

   Changing the language never reloads the page: the bundles are applied again
   and a `briefmywebsite:languagechange` event is dispatched, so views built by
   JavaScript can rebuild their text without losing anything the visitor typed. */

const STORAGE_KEY = "briefmywebsite.lang";
const SUPPORTED_LANGUAGES = ["en", "fr", "es", "de", "it", "pt"];
const FALLBACK_LANGUAGE = "en";
const BASE_PATH = "/data/i18n";
const PENDING_ATTRIBUTE = "data-i18n-pending";
const SAFETY_REVEAL_MS = 1200;
export const LANGUAGE_CHANGE_EVENT = "briefmywebsite:languagechange";

/* Native names of the languages, shown in the selector. They deliberately do
   not depend on a translation file: the selector must work even when the
   current translation is unavailable. */
const LANGUAGE_NAMES = {
  en: "English",
  fr: "Français",
  es: "Español",
  de: "Deutsch",
  it: "Italiano",
  pt: "Português"
};

const bundles = new Map();
let activeLanguage = FALLBACK_LANGUAGE;

/* The English base text of every marked element, captured before the first
   translation. It is what "back to English" restores, since English has no
   bundle file. Captured once: the value never changes afterwards. */
const baseText = new WeakMap();
const baseAttributes = new WeakMap();
let baseCaptured = false;

function captureBaseText(root) {
  if (baseCaptured) {
    return;
  }
  for (const element of root.querySelectorAll("[data-i18n]")) {
    baseText.set(element, element.textContent);
  }
  for (const element of root.querySelectorAll("[data-i18n-attr]")) {
    const attributes = new Map();
    for (const pair of element.getAttribute("data-i18n-attr").split(";")) {
      const [attribute] = pair.split(":").map((part) => part.trim());
      if (attribute && element.hasAttribute(attribute)) {
        attributes.set(attribute, element.getAttribute(attribute));
      }
    }
    baseAttributes.set(element, attributes);
  }
  baseCaptured = true;
}

function restoreBaseText(root) {
  for (const element of root.querySelectorAll("[data-i18n]")) {
    const original = baseText.get(element);
    if (typeof original === "string") {
      element.textContent = original;
    }
  }
  for (const element of root.querySelectorAll("[data-i18n-attr]")) {
    const attributes = baseAttributes.get(element);
    if (!attributes) {
      continue;
    }
    for (const [attribute, value] of attributes) {
      element.setAttribute(attribute, value);
    }
  }
}

function isSupported(code) {
  return SUPPORTED_LANGUAGES.indexOf(code) !== -1;
}

function normalize(value) {
  return String(value || "").trim().toLowerCase().slice(0, 2);
}

function readUrlLanguage() {
  try {
    return normalize(new URLSearchParams(window.location.search).get("lang"));
  } catch (error) {
    return "";
  }
}

function readStoredLanguage() {
  try {
    return normalize(window.localStorage.getItem(STORAGE_KEY));
  } catch (error) {
    return "";
  }
}

/**
 * Language order: ?lang= -> remembered choice -> browser language -> English.
 * @returns {string} a supported language code.
 */
export function resolveLanguage() {
  const fromUrl = readUrlLanguage();
  if (isSupported(fromUrl)) {
    return fromUrl;
  }
  const stored = readStoredLanguage();
  if (isSupported(stored)) {
    return stored;
  }
  const list = navigator.languages && navigator.languages.length
    ? navigator.languages
    : [navigator.language || ""];
  for (const entry of list) {
    const code = normalize(entry);
    if (isSupported(code)) {
      return code;
    }
  }
  return FALLBACK_LANGUAGE;
}

/**
 * Downloads the bundle of a language. English needs no file.
 * @param {string} language
 * @returns {Promise<object|string|null>} the bundle, or null when unavailable.
 */
export async function loadBundle(language) {
  if (!isSupported(language)) {
    return null;
  }
  if (language === FALLBACK_LANGUAGE) {
    // The English text is in the page, but the engine also needs the keys as
    // data (option lists, labels in JavaScript-built views): read the file once.
    if (bundles.has(FALLBACK_LANGUAGE)) {
      return bundles.get(FALLBACK_LANGUAGE);
    }
    try {
      const response = await fetch(`${BASE_PATH}/${FALLBACK_LANGUAGE}.json`, { cache: "no-cache" });
      if (!response.ok) {
        return FALLBACK_LANGUAGE;
      }
      const bundle = await response.json();
      bundles.set(FALLBACK_LANGUAGE, bundle);
      return bundle;
    } catch {
      return FALLBACK_LANGUAGE;
    }
  }
  if (bundles.has(language)) {
    return bundles.get(language);
  }
  try {
    const response = await fetch(`${BASE_PATH}/${language}.json`, { cache: "no-cache" });
    if (!response.ok) {
      console.warn(`No translation file for "${language}", staying in English.`);
      return null;
    }
    const bundle = await response.json();
    bundles.set(language, bundle);
    return bundle;
  } catch (error) {
    console.warn(`Translation "${language}" unavailable, staying in English.`, error);
    return null;
  }
}

/** Reads a dotted key ("steps.contact.title") in a bundle. */
function lookup(bundle, key) {
  return key.split(".").reduce((value, part) => (value == null ? undefined : value[part]), bundle);
}

/** Replaces {name} placeholders. */
function interpolate(text, variables) {
  return text.replace(/\{(\w+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(variables, name) ? String(variables[name]) : match
  );
}

/**
 * Translates a key in the active language.
 * @param {string} key
 * @param {Record<string, string|number>} [variables]
 * @returns {string} the translated text, or the key itself when it is missing.
 */
export function t(key, variables = {}) {
  const bundle = bundles.get(activeLanguage);
  const value = bundle ? lookup(bundle, key) : undefined;
  if (typeof value === "string") {
    return interpolate(value, variables);
  }
  return key;
}

/**
 * Reads a raw value of the active bundle: an option list (`optionsKey`) is an
 * object, not a sentence, so it cannot go through `t()`.
 * @param {string} key
 * @returns {unknown} the value, or undefined when the bundle has no such key.
 */
export function tRaw(key) {
  const bundle = bundles.get(activeLanguage);
  return bundle ? lookup(bundle, key) : undefined;
}

/**
 * Locale used by Intl. The active language is always a supported code, so it is
 * a valid BCP 47 tag; `pt` also covers `pt-BR` browsers.
 * @returns {string}
 */
function locale() {
  // English uses the day-month-year order, like the five other languages: the
  // audience is European and a date must read the same way everywhere.
  return activeLanguage === "en" ? "en-GB" : activeLanguage;
}

/** Formatted number in the active language. */
export function formatNumber(value, options = {}) {
  try {
    return new Intl.NumberFormat(locale(), options).format(value);
  } catch {
    return String(value);
  }
}

/** Formatted date in the active language. */
export function formatDate(value, options = { dateStyle: "long" }) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  try {
    return new Intl.DateTimeFormat(locale(), options).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

/** Formatted amount in euros, without decimals by default. */
export function formatCurrency(value, currency = "EUR", options = { maximumFractionDigits: 0 }) {
  try {
    return new Intl.NumberFormat(locale(), { style: "currency", currency, ...options }).format(value);
  } catch {
    return `${value} ${currency}`;
  }
}

/**
 * Applies the translations to the static markup:
 * - `data-i18n="key"` replaces the text of the element;
 * - `data-i18n-attr="attribute:key;other:key"` replaces attributes.
 * Anything missing in the bundle keeps its English base text.
 * @param {ParentNode} root
 */
export function applyTranslations(root = document) {
  captureBaseText(root);

  const bundle = bundles.get(activeLanguage);
  if (!bundle) {
    // No bundle for this language: the markup already carries the base text.
    if (activeLanguage === FALLBACK_LANGUAGE) {
      restoreBaseText(root);
    }
    return;
  }

  for (const element of root.querySelectorAll("[data-i18n]")) {
    const key = element.getAttribute("data-i18n");
    const value = lookup(bundle, key);
    if (typeof value === "string") {
      element.textContent = interpolate(value, {});
    }
  }

  for (const element of root.querySelectorAll("[data-i18n-attr]")) {
    for (const pair of element.getAttribute("data-i18n-attr").split(";")) {
      const [attribute, key] = pair.split(":").map((part) => part.trim());
      if (!attribute || !key) {
        continue;
      }
      const value = lookup(bundle, key);
      if (typeof value === "string") {
        element.setAttribute(attribute, interpolate(value, {}));
      }
    }
  }
}

function remember(language) {
  try {
    window.localStorage.setItem(STORAGE_KEY, language);
  } catch (error) {
    // Storage blocked: the language still applies for this visit.
  }
}

function reveal() {
  document.documentElement.removeAttribute(PENDING_ATTRIBUTE);
}

/**
 * Keeps the address bar shareable: the chosen language becomes ?lang=xx, without
 * adding an entry to the browser history.
 * @param {string} language
 */
function updateUrl(language) {
  try {
    const url = new URL(window.location.href);
    if (language === FALLBACK_LANGUAGE) {
      url.searchParams.delete("lang");
    } else {
      url.searchParams.set("lang", language);
    }
    window.history.replaceState(null, "", url);
  } catch (error) {
    // History unavailable (file://, sandboxed iframe): the language still applies.
  }
}

/**
 * Fills the language selector from SUPPORTED_LANGUAGES, without touching the
 * markup: the HTML already carries one option, so the control works even if
 * this module never runs.
 * @param {HTMLSelectElement} select
 */
function fillLanguageSelector(select) {
  if (!select) {
    return;
  }
  const existing = new Set();
  for (const option of select.options) {
    existing.add(option.value);
  }
  for (const code of SUPPORTED_LANGUAGES) {
    if (existing.has(code)) {
      continue;
    }
    const option = document.createElement("option");
    option.value = code;
    option.lang = code;
    option.textContent = LANGUAGE_NAMES[code] || code.toUpperCase();
    select.append(option);
  }
  select.value = activeLanguage;
}

/**
 * Applies a language to the whole page, without reloading it.
 * @param {string} language a supported language code
 * @returns {Promise<string>} the language actually applied (English on failure)
 */
export async function setLanguage(language) {
  const target = isSupported(language) ? language : FALLBACK_LANGUAGE;
  const previous = activeLanguage;

  document.documentElement.setAttribute("lang", target);
  const bundle = await loadBundle(target);
  const applied = bundle === null ? FALLBACK_LANGUAGE : target;

  activeLanguage = applied;
  remember(applied);
  updateUrl(applied);
  applyTranslations(document);

  const select = document.getElementById("language-select");
  if (select) {
    select.value = applied;
  }

  // The selector must never show a language the page is not in: when the
  // translation file is missing, the applied language is English and the
  // selector goes back to it. The address bar keeps the requested ?lang=xx, so
  // the reason is visible and shareable.
  if (applied !== target && select) {
    select.value = applied;
    console.warn(`Language "${target}" unavailable: the page stays in "${applied}".`);
  }

  document.dispatchEvent(
    new CustomEvent(LANGUAGE_CHANGE_EVENT, { detail: { language: applied, previous } })
  );

  return applied;
}

/**
 * Resolves the language, applies the bundle, fills the selector, connects the
 * selector and reveals the page.
 * @returns {Promise<string>} the language actually applied.
 */
export async function initI18n() {
  const language = resolveLanguage();
  const bundle = await loadBundle(language);
  const applied = bundle === null ? FALLBACK_LANGUAGE : language;

  activeLanguage = applied;
  document.documentElement.setAttribute("lang", applied);
  remember(applied);

  applyTranslations(document);

  const select = document.getElementById("language-select");
  fillLanguageSelector(select);
  if (select) {
    select.addEventListener("change", () => {
      setLanguage(select.value);
    });
  }

  reveal();
  window.setTimeout(reveal, SAFETY_REVEAL_MS);
  return activeLanguage;
}

/** @returns {string} the language currently applied. */
export function getActiveLanguage() {
  return activeLanguage;
}

/** @returns {string[]} the supported language codes, in display order. */
export function getSupportedLanguages() {
  return SUPPORTED_LANGUAGES.slice();
}

/**
 * Announces the change to screen readers and short-lived visual users.
 * @param {(key: string) => string} translate
 */
export function announceLanguageChange(translate) {
  const region = document.getElementById("language-announcer");
  if (!region) {
    return;
  }
  region.textContent = translate("lang.changed");
  window.setTimeout(() => {
    region.textContent = "";
  }, 4000);
}
