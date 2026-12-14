/**
 * Minimal hash router: no dependency, no server configuration.
 * A hash route keeps the site a plain static file and lets the browser's
 * back/forward buttons move between steps.
 *
 * Routes:
 *   #/                 home
 *   #/questionnaire    resume the questionnaire (last step, or the first one)
 *   #/step/<id>        a precise step
 *   #/summary          summary and exports
 */

const HOME = "#/";

/** @returns {{ name: "home" } | { name: "questionnaire" } | { name: "summary" } | { name: "step", stepId: string }} */
export function parseRoute() {
  const hash = window.location.hash || HOME;

  if (hash === HOME || hash === "#") {
    return { name: "home" };
  }
  if (hash === "#/questionnaire") {
    return { name: "questionnaire" };
  }
  if (hash === "#/summary") {
    return { name: "summary" };
  }

  const match = /^#\/step\/([A-Za-z0-9_-]+)$/.exec(hash);
  return match ? { name: "step", stepId: match[1] } : { name: "home" };
}

/**
 * Calls `onRoute` at start and on every route change.
 * @param {(route: ReturnType<typeof parseRoute>) => void} onRoute
 */
export function initRouter(onRoute) {
  const handle = () => onRoute(parseRoute());
  window.addEventListener("hashchange", handle);
  handle();
}

/**
 * Navigates without reloading the page.
 * @param {string} hash
 */
export function navigate(hash) {
  if (window.location.hash === hash) {
    return;
  }
  window.location.hash = hash;
}

/** Replaces the current route without adding a history entry. */
export function replaceRoute(hash) {
  try {
    window.history.replaceState({}, "", hash);
  } catch {
    window.location.hash = hash;
  }
}