/* Internationalisation. The HTML carries the English text marked with
   data-i18n; this module replaces it with the visitor's language.

   English is the base language: it is never downloaded, it is already in the
   page. The other five languages live in data/i18n/<code>.json and are loaded
   lazily. If a file is missing or fails to load, the page stays in English and a
   warning is logged — no error is ever shown to the visitor.

   At this stage the module resolves the language, prepares the bundle, applies
   the static text and reveals the page. Re-rendering a view that JavaScript has
   already built (the questionnaire and the summary) arrives with those views. */

const STORAGE_KEY = "briefmywebsite.lang";
const SUPPORTED_LANGUAGES = ["en", "fr", "es", "de", "it", "pt"];
const FALLBACK_LANGUAGE = "en";
const BASE_PATH = "/data/i18n";
const PENDING_ATTRIBUTE = "data-i18n-pending";
const SAFETY_REVEAL_MS = 1200;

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
    return FALLBACK_LANGUAGE;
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
 * Applies the translations to the static markup:
 * - `data-i18n="key"` replaces the text of the element;
 * - `data-i18n-attr="attribute:key;other:key"` replaces attributes.
 * Anything missing in the bundle keeps its English base text.
 * @param {ParentNode} root
 */
export function applyTranslations(root = document) {
  const bundle = bundles.get(activeLanguage);
  if (!bundle) {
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
 * Resolves the language, applies the bundle, fills the selector and reveals
 * the page.
 * @returns {Promise<string>} the language actually applied.
 */
export async function initI18n() {
  const language = resolveLanguage();
  activeLanguage = language;
  document.documentElement.setAttribute("lang", language);
  remember(language);

  await loadBundle(language);
  applyTranslations(document);
  fillLanguageSelector(document.getElementById("language-select"));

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