/* Entry point of the site: boots the language, the theme switch and the footer
   confirmation dialog. The questionnaire engine arrives in a later step. */

import { initThemeToggle, getActiveTheme } from "./theme.js";
import { initI18n, t, announceLanguageChange, LANGUAGE_CHANGE_EVENT } from "./i18n.js";

/**
 * Wires the "Delete my data" button of the footer to the native <dialog>.
 * The actual erasure of the storages arrives with the questionnaire step; for
 * now the dialog opens, cancels and confirms without touching anything.
 */
function initClearDialog() {
  const dialog = document.getElementById("confirm-dialog");
  const openers = document.querySelectorAll("#clear-data");

  if (!dialog || openers.length === 0) {
    return;
  }

  for (const opener of openers) {
    opener.addEventListener("click", () => {
      if (typeof dialog.showModal === "function") {
        dialog.showModal();
      }
    });
  }

  dialog.addEventListener("click", (event) => {
    const choice = event.target.closest("button[value]");
    if (choice) {
      dialog.close(choice.value);
    }
  });

  dialog.addEventListener("close", () => {
    // Erasure is wired in the questionnaire step.
  });
}

/** Label of the theme switch, in the active language. */
function themeLabel() {
  return getActiveTheme() === "dark" ? t("header.themeLight") : t("header.darkTheme");
}

async function boot() {
  await initI18n();

  const refreshThemeLabel = initThemeToggle(document.getElementById("theme-toggle"), themeLabel);

  // Everything that JavaScript builds must follow a language change: the static
  // markup is re-translated by the i18n module, the theme label here.
  document.addEventListener(LANGUAGE_CHANGE_EVENT, () => {
    refreshThemeLabel();
    announceLanguageChange(t);
  });

  initClearDialog();
}

boot();
