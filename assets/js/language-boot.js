/* Picks the language before the first paint and decides whether the page must
   stay hidden until the translation is applied. Loaded as a classic,
   render-blocking script in <head>: no module, no inline script, so the
   Content-Security-Policy stays strict.

   Language order: ?lang= in the URL -> remembered choice -> browser language
   -> English. The remembered choice is applied here, without a download. The
   two other cases are left to assets/js/i18n.js, which downloads the bundle and
   hides the page in the meantime (see `should-defer` on <html>).

   Nothing is remembered here: the choice is stored by i18n.js once the
   translation has really been applied, so a missing file never leaves a
   language stuck in storage.

   Two safety nets guarantee the content is never stuck hidden: the timer armed
   below, and the CSS animation in base.css, which reveals the page after 3 s
   even if no module ever runs. */
(function () {
  "use strict";

  var STORAGE_KEY = "briefmywebsite.lang";
  var PENDING_ATTRIBUTE = "data-i18n-pending";
  var REVEAL_DELAY_MS = 2500;
  var BASE_LANGUAGE = "en";
  var SUPPORTED_LANGUAGES = ["en", "fr", "es", "de", "it", "pt"];

  var root = document.documentElement;
  var shouldDefer = root.classList.contains("should-defer");

  function requestedLanguage() {
    try {
      var fromUrl = new URLSearchParams(window.location.search).get("lang");
      if (fromUrl) {
        var code = fromUrl.toLowerCase().slice(0, 2);
        if (SUPPORTED_LANGUAGES.indexOf(code) !== -1) {
          return code;
        }
      }
    } catch (error) {
      // Malformed query string: ignore it.
    }
    return null;
  }

  function storedLanguage() {
    try {
      var value = window.localStorage.getItem(STORAGE_KEY);
      if (value && SUPPORTED_LANGUAGES.indexOf(value) !== -1) {
        return value;
      }
    } catch (error) {
      // Storage blocked: fall through to the default.
    }
    return null;
  }

  function browserLanguage() {
    var list = navigator.languages && navigator.languages.length
      ? navigator.languages
      : [navigator.language || ""];
    for (var index = 0; index < list.length; index += 1) {
      var code = String(list[index]).toLowerCase().slice(0, 2);
      if (SUPPORTED_LANGUAGES.indexOf(code) !== -1) {
        return code;
      }
    }
    return null;
  }

  var requested = requestedLanguage();
  var remembered = storedLanguage();
  var target = requested || remembered || browserLanguage() || BASE_LANGUAGE;

  if (target !== BASE_LANGUAGE && shouldDefer) {
    // The HTML carries English: hide it until i18n.js has applied the
    // translation (or decided to stay in English when the file is missing).
    root.setAttribute("lang", target);
    root.setAttribute(PENDING_ATTRIBUTE, "");
    window.setTimeout(function () {
      root.removeAttribute(PENDING_ATTRIBUTE);
    }, REVEAL_DELAY_MS);
  }
})();