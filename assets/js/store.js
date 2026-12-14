/**
 * Local persistence of the questionnaire progress.
 *
 * Two storages on purpose (see the project brief, section 3):
 * - **device storage** (`localStorage`): the answers of the steps marked
 *   `"persistent": true` in data/questionnaire.json — in practice the contact
 *   details, so a returning visitor does not retype them. Kept up to 30 days.
 * - **session storage** (`sessionStorage`): every other answer. Erased by the
 *   browser as soon as the tab closes.
 *
 * Nothing is ever sent anywhere; a storage failure (private mode, quota) is
 * ignored so the questionnaire keeps working.
 */

const CONTACT_KEY = "briefmywebsite.contact";
const SESSION_KEY = "briefmywebsite.session";
const LEGACY_KEY = "briefmywebsite.answers";
const STORAGE_VERSION = 1;
const MAX_AGE_DAYS = 30;

function isFresh(savedAt) {
  const time = Date.parse(savedAt);
  if (Number.isNaN(time)) {
    return false;
  }
  return (Date.now() - time) / 86_400_000 <= MAX_AGE_DAYS;
}

function readJson(storage, key) {
  try {
    const raw = storage.getItem(key);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.version !== STORAGE_VERSION || typeof parsed.answers !== "object" || parsed.answers === null) {
      storage.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeJson(storage, key, payload) {
  try {
    storage.setItem(key, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

function safeRemove(storage, key) {
  try {
    storage.removeItem(key);
  } catch {
    // Nothing to do: the data is already unreachable.
  }
}

/**
 * Reads the answers kept on the device (contact details).
 * @returns {Record<string, object> | null} null when absent, unreadable or older than 30 days.
 */
export function loadContactAnswers() {
  const stored = readJson(window.localStorage, CONTACT_KEY);
  if (!stored) {
    return null;
  }
  if (!isFresh(stored.savedAt)) {
    safeRemove(window.localStorage, CONTACT_KEY);
    return null;
  }
  return stored.answers;
}

/**
 * Reads the answers kept for the lifetime of the tab.
 * @returns {{ answers: Record<string, object>, currentStepId: string | null } | null}
 */
export function loadSessionAnswers() {
  const stored = readJson(window.sessionStorage, SESSION_KEY);
  if (!stored) {
    return null;
  }
  return { answers: stored.answers, currentStepId: stored.currentStepId ?? null };
}

/**
 * Saves both halves in one go.
 * @param {{ currentStepId: string | null, contactAnswers: Record<string, object>, sessionAnswers: Record<string, object> }} progress
 */
export function saveProgress({ currentStepId, contactAnswers, sessionAnswers }) {
  const savedAt = new Date().toISOString();

  writeJson(window.localStorage, CONTACT_KEY, {
    version: STORAGE_VERSION,
    savedAt,
    answers: contactAnswers
  });

  writeJson(window.sessionStorage, SESSION_KEY, {
    version: STORAGE_VERSION,
    savedAt,
    currentStepId: currentStepId ?? null,
    answers: sessionAnswers
  });
}

/** Removes everything, in both storages, including the legacy format. */
export function clearProgress() {
  safeRemove(window.localStorage, CONTACT_KEY);
  safeRemove(window.sessionStorage, SESSION_KEY);
  safeRemove(window.localStorage, LEGACY_KEY);
}

/**
 * One-off migration of the former single-storage format (`briefmywebsite.answers`
 * held every answer in localStorage).
 * @param {(path: string) => boolean} isPersistentPath
 * @returns {{ answers: Record<string, object>, currentStepId: string | null } | null}
 */
export function takeLegacyAnswers(isPersistentPath) {
  let legacy;
  try {
    legacy = JSON.parse(window.localStorage.getItem(LEGACY_KEY) ?? "null");
  } catch {
    legacy = null;
  }
  if (!legacy || typeof legacy.answers !== "object" || legacy.answers === null) {
    return null;
  }

  const contactAnswers = {};
  const sessionAnswers = {};

  for (const [path, answer] of Object.entries(legacy.answers)) {
    if (isPersistentPath(path)) {
      contactAnswers[path] = answer;
    } else {
      sessionAnswers[path] = answer;
    }
  }

  saveProgress({
    currentStepId: legacy.currentStepId ?? null,
    contactAnswers,
    sessionAnswers
  });
  safeRemove(window.localStorage, LEGACY_KEY);

  return { answers: legacy.answers, currentStepId: legacy.currentStepId ?? null };
}