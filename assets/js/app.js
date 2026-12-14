/* Entry point of the site: boots the language, the theme switch and the footer
   confirmation dialog. The questionnaire engine arrives in a later step. */

import { initThemeToggle, getActiveTheme } from "./theme.js";
import { initI18n, t, announceLanguageChange, LANGUAGE_CHANGE_EVENT } from "./i18n.js";
import { initQuestionnaire } from "./questionnaire.js";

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

  await initQuestionnaire();
}

boot();
