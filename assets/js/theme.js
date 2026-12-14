/* Light/dark theme: system preference by default, explicit choice remembered.
   The label of the switch is part of the interface text, so it is translated
   by the i18n layer through `data-i18n`; this module only manages the state. */

const STORAGE_KEY = "briefmywebsite.theme";
const DARK_QUERY = "(prefers-color-scheme: dark)";

/** @returns {"light" | "dark" | null} the stored choice, or null. */
function getStoredTheme() {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return value === "light" || value === "dark" ? value : null;
  } catch (error) {
    return null;
  }
}

/** @returns {"light" | "dark"} the system preference. */
function getSystemTheme() {
  return window.matchMedia(DARK_QUERY).matches ? "dark" : "light";
}

/** @returns {"light" | "dark"} the theme currently displayed. */
export function getActiveTheme() {
  return document.documentElement.getAttribute("data-theme") || getSystemTheme();
}

function storeTheme(theme) {
  try {
    window.localStorage.setItem(STORAGE_KEY, theme);
  } catch (error) {
    // Storage blocked: the choice applies to this visit only.
  }
}

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
}

/**
 * Wires the switch: reflects the current theme and toggles it on click.
 * @param {HTMLButtonElement} button
 */
export function initThemeToggle(button) {
  if (!button) {
    return;
  }

  const sync = () => {
    const active = getActiveTheme();
    button.setAttribute("aria-pressed", active === "dark" ? "true" : "false");
  };

  button.addEventListener("click", () => {
    const next = getActiveTheme() === "dark" ? "light" : "dark";
    storeTheme(next);
    applyTheme(next);
    sync();
  });

  window.matchMedia(DARK_QUERY).addEventListener("change", () => {
    if (!getStoredTheme()) {
      applyTheme(getSystemTheme());
    }
    sync();
  });

  sync();
}

