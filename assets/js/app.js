/* Entry point of the site: boots the theme switch, the language and the
   footer confirmation dialog. The questionnaire engine arrives in a later
   step. */

import { initThemeToggle } from "./theme.js";
import { initI18n } from "./i18n.js";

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

async function boot() {
  initThemeToggle(document.getElementById("theme-toggle"));
  initClearDialog();
  await initI18n();
}

boot();