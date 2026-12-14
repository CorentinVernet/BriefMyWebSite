/* Applies the stored theme before the first paint, so the page never flashes
   the wrong colours. Loaded as a classic, render-blocking script in <head>:
   no module, no inline script, so the Content-Security-Policy stays strict.

   The system preference is the default; an explicit visitor choice wins. */
(function () {
  "use strict";

  var STORAGE_KEY = "briefmywebsite.theme";

  try {
    var stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored === "light" || stored === "dark") {
      document.documentElement.setAttribute("data-theme", stored);
    }
  } catch (error) {
    // Storage blocked (private mode, quota): the system preference applies.
  }
})();

