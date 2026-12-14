/**
 * Questionnaire engine.
 *
 * Everything is driven by data/questionnaire.json: steps, sections, fields and
 * help keys. Adding a question never requires touching this file.
 *
 * Answers are kept in memory and mirrored to whichever storage matches the step
 * (see store.js). Navigation uses hash routes (see router.js) so the browser back
 * button works.
 *
 * The written brief and the exports arrive in step 5: the summary shown here is
 * the editable recap, without the document actions.
 */

import { t, tRaw, formatDate, LANGUAGE_CHANGE_EVENT } from "./i18n.js";
import { loadContactAnswers, loadSessionAnswers, saveProgress, clearProgress } from "./store.js";
import { initRouter, parseRoute, replaceRoute, navigate } from "./router.js";
import { createElement, renderField, setFieldError, validateField } from "./fields.js";

const DATA_URL = "/data/questionnaire.json";
const PRESETS_URL = "/data/presets.json";
const SAVE_DELAY_MS = 250;
const SITE_NAME = "BriefMyWebSite";

const state = {
  steps: [],
  answers: {},
  currentStepId: null,
  presets: [],
  presetsUpdatedAt: null,
  presetsProvisional: false
};

/** @type {Record<string, HTMLElement | null>} */
const dom = {};

let saveTimer = 0;
/** @type {Array<{ field: object, path: string, section: object, step: object, wrapper: HTMLElement }>} */
let renderedFields = [];
/** @type {Array<{ section: object, step: object, wrapper: HTMLElement }>} */
let renderedSections = [];
/** Name of the view currently on screen: "landing", "questionnaire" or "summary". */
let currentView = "landing";

function cacheDom() {
  dom.landing = document.querySelector("#view-landing");
  dom.questionnaire = document.querySelector("#view-questionnaire");
  dom.content = document.querySelector("#step-content");
  dom.progressBar = document.querySelector("#progress-bar");
  dom.progressText = document.querySelector("#progress-text");
  dom.prev = document.querySelector("#btn-prev");
  dom.next = document.querySelector("#btn-next");
  dom.announcer = document.querySelector("#step-announcer");
  dom.form = document.querySelector("#questionnaire-form");
  dom.summary = document.querySelector("#view-summary");
  dom.summaryContent = document.querySelector("#summary-content");
  dom.clear = document.querySelector("#summary-clear");
  dom.footerClear = document.querySelector("#clear-data");
  dom.confirm = document.querySelector("#confirm-dialog");
  dom.openers = document.querySelectorAll("#clear-data, #summary-clear");
}

function answerPath(step, section, field) {
  return `${step.id}.${section.id}.${field.id}`;
}

function getAnswer(path) {
  return state.answers[path] ?? {};
}

function setAnswer(path, patch) {
  state.answers[path] = { ...getAnswer(path), ...patch };
  scheduleSave();
  refreshVisibility();
}

/**
 * Evaluates a `showIf` condition against the current answers.
 * Supported clauses: `in`, `equals`, `not`, `containsAny`, combined with `any`.
 */
function isVisible(field, step, section) {
  const condition = field.showIf;
  if (!condition) {
    return true;
  }

  if (Array.isArray(condition.all)) {
    return condition.all.every((clause) => matchesClause(clause, step, section));
  }

  const clauses = Array.isArray(condition.any) ? condition.any : [condition];
  return clauses.some((clause) => matchesClause(clause, step, section));
}

/**
 * A string condition written on a section ("the visitor ticked the shop
 * feature") is evaluated against the same field of that section.
 * @returns {boolean}
 */
function sectionVisible(section) {
  if (!section.showIf) {
    return true;
  }

  // A section is shown when `showIf` names a full answer path whose value is
  // truthy, or when the answer at a full path contains one of `includes`
  // (a checkbox group). Both are written with the complete path on purpose:
  // the engine never has to guess where the field lives.
  if (typeof section.showIf === "string") {
    return Boolean(getAnswer(section.showIf).value);
  }

  if (Array.isArray(section.showIf.includes)) {
    const answer = getAnswer(section.showIf.field).value;
    if (!Array.isArray(answer)) {
      return false;
    }
    return section.showIf.includes.some((value) => answer.includes(value));
  }

  return true;
}
/**
 * Evaluates one clause. `clause.field` is either a field id of the current
 * section, or a full answer path ("pages.features.features") when the answer
 * lives in another step.
 */
function matchesClause(clause, step, section) {
  const path = clause.field.includes(".") ? clause.field : `${step.id}.${section.id}.${clause.field}`;
  const value = getAnswer(path).value;

  if ("not" in clause) {
    return value !== clause.not;
  }
  if ("equals" in clause) {
    return value === clause.equals;
  }
  if (Array.isArray(value)) {
    if (Array.isArray(clause.containsAny)) {
      return clause.containsAny.some((item) => value.includes(item));
    }
    if (Array.isArray(clause.in)) {
      return value.some((item) => clause.in.includes(item));
    }
    return false;
  }
  if (Array.isArray(clause.in)) {
    return clause.in.includes(value);
  }
  if (Array.isArray(clause.containsAny)) {
    return clause.containsAny.includes(value);
  }
  return false;
}

/** Hides or shows the sections and fields whose condition changed. */
function refreshVisibility() {
  for (const rendered of renderedSections) {
    rendered.wrapper.hidden = !sectionVisible(rendered.section);
  }
  for (const rendered of renderedFields) {
    const visible = fieldVisible(rendered.field, rendered.step, rendered.section);
    if (rendered.wrapper.hidden === visible) {
      rendered.wrapper.hidden = !visible;
      if (!visible) {
        setFieldError(rendered.wrapper, null);
      }
    }
  }
}

/** The step that owns a rendered section. */
function sectionStepId(section) {
  const rendered = renderedSections.find((item) => item.section === section);
  return rendered?.step?.id ?? "";
}

/** A field is visible only when its section and its own condition allow it. */
function fieldVisible(field, step, section) {
  return sectionVisible(section) && isVisible(field, step, section);
}

/**
 * Text of an information block. A block whose `textKey` names a preset range
 * (`presets.<id>.range`) shows the range of the preset chosen on the spot, so
 * the visitor reads the estimate without leaving the step.
 * @param {string} textKey
 * @returns {string}
 */
function noticeText(textKey) {
  const match = /^presets\.(.+)\.range$/.exec(textKey ?? "");
  if (match) {
    const chosen = String(getAnswer("preset.choice.preset").value ?? "");
    const preset = state.presets.find((item) => item.id === chosen);
    if (!preset) {
      return t("presets.chooseFirst");
    }
    return t("presets.room", {
      name: t(preset.nameKey),
      min: formatCurrency(preset.budgetMin),
      max: formatCurrency(preset.budgetMax)
    });
  }
  return t(textKey);
}

/**
 * Copies a preset into the target step, only where the visitor has not answered
 * yet: changing a preset never overwrites a deliberate choice.
 */
/**
 * Copies a preset into the target steps, only where the visitor has not
 * answered yet: changing a preset never overwrites a deliberate choice.
 * Field ids are matched inside the target steps; a value that names an option
 * the visitor did not tick is added to a checkbox group, never replaces it.
 * @param {string} presetId
 * @param {string[]} targetStepIds
 */
function applyPreset(presetId, targetStepIds) {
  const preset = state.presets.find((item) => item.id === presetId);
  if (!preset || !Array.isArray(targetStepIds)) {
    return;
  }

  for (const targetStepId of targetStepIds) {
    const step = state.steps.find((item) => item.id === targetStepId);
    if (!step) {
      continue;
    }

    for (const section of step.sections ?? []) {
      for (const field of section.fields ?? []) {
        const value = preset.values?.[field.id];
        if (value === undefined) {
          continue;
        }
        const path = `${step.id}.${section.id}.${field.id}`;
        const existing = getAnswer(path);
        const untouched =
          existing.value === undefined || existing.value === "" || existing.unknown === true ||
          (Array.isArray(existing.value) && existing.value.length === 0);

        if (!untouched) {
          continue;
        }

        if (field.type === "checkbox-group" && Array.isArray(value)) {
          // Never remove a ticked option: add the preset's options to it.
          const current = Array.isArray(existing.value) ? existing.value : [];
          const merged = [...new Set([...current, ...value])];
          setAnswer(path, { value: merged, unknown: false });
        } else {
          setAnswer(path, { value, unknown: false });
        }
      }
    }
  }
}

/**
 * Splits the answers between the two storages: the steps flagged
 * `"persistent": true` (contact details) stay on the device, everything else
 * only lives as long as the tab.
 */
function splitAnswers() {
  const contactAnswers = {};
  const sessionAnswers = {};

  for (const [path, answer] of Object.entries(state.answers)) {
    if (isPersistentPath(path)) {
      contactAnswers[path] = answer;
    } else {
      sessionAnswers[path] = answer;
    }
  }

  return { contactAnswers, sessionAnswers };
}

function scheduleSave() {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    saveProgress({ currentStepId: state.currentStepId, ...splitAnswers() });
  }, SAVE_DELAY_MS);
}

function findStepIndex(stepId) {
  return state.steps.findIndex((step) => step.id === stepId);
}

/* ---------- Loading ---------- */

async function loadData() {
  try {
    const [questionnaireResponse, presetsResponse] = await Promise.all([
      fetch(DATA_URL, { cache: "no-cache" }),
      fetch(PRESETS_URL, { cache: "no-cache" }).catch(() => null)
    ]);

    if (!questionnaireResponse.ok) {
      throw new Error(`HTTP ${questionnaireResponse.status}`);
    }

    const data = await questionnaireResponse.json();
    if (!Array.isArray(data.steps) || data.steps.length === 0) {
      throw new Error("No steps defined");
    }
    state.steps = data.steps;
    refreshPersistentPrefixes();

    // The preset list is optional: without it the visitor can still answer freely.
    if (presetsResponse?.ok) {
      try {
        const presetsData = await presetsResponse.json();
        state.presets = Array.isArray(presetsData.presets) ? presetsData.presets : [];
        state.presetsUpdatedAt = presetsData.updatedAt ?? null;
        state.presetsProvisional = presetsData.provisional === true;
      } catch {
        state.presets = [];
      }
    }

    return true;
  } catch (error) {
    console.warn("[questionnaire] Could not load the questionnaire.", error);
    return false;
  }
}

/** Answer paths belonging to a step flagged `"persistent": true`. */
const persistentPrefixes = [];

function isPersistentPath(path) {
  return persistentPrefixes.some((prefix) => path.startsWith(prefix));
}

function refreshPersistentPrefixes() {
  persistentPrefixes.length = 0;
  for (const step of state.steps) {
    if (step.persistent === true) {
      persistentPrefixes.push(`${step.id}.`);
    }
  }
}

function restoreProgress() {
  const contactAnswers = loadContactAnswers() ?? {};
  const session = loadSessionAnswers();

  state.answers = { ...(session?.answers ?? {}), ...contactAnswers };
  state.currentStepId = session?.currentStepId ?? null;
  dropStaleUnknownAnswers();
}

/**
 * Older saves may contain `unknown: true` on fields that no longer offer the
 * option (contact details, free text, presetsâ€¦). Those flags are discarded so
 * that validation and the recap never show "I don't know" for them.
 */
function dropStaleUnknownAnswers() {
  for (const step of state.steps) {
    for (const section of step.sections ?? []) {
      for (const field of section.fields ?? []) {
        if (field.unknownAllowed !== false || field.type === "repeat") {
          continue;
        }
        const path = `${step.id}.${section.id}.${field.id}`;
        const answer = state.answers[path];
        if (answer?.unknown) {
          state.answers[path] = { ...answer, unknown: false, value: "" };
        }
      }
    }
  }
}

function showLoadError() {
  if (!dom.content) {
    return;
  }
  showView("questionnaire");
  dom.content.replaceChildren(
    createElement("p", { class: "notice notice--error", text: t("validation.loadError") })
  );
  dom.prev?.setAttribute("hidden", "");
  dom.next?.setAttribute("hidden", "");
}

/* ---------- Views ---------- */

/**
 * Shows exactly one view and hides the other two. This is the only function
 * allowed to change view visibility, so a view can never stay on screen after
 * the route changed.
 * @param {"landing" | "questionnaire" | "summary"} name
 */
function showView(name) {
  const views = { landing: dom.landing, questionnaire: dom.questionnaire, summary: dom.summary };

  for (const [key, element] of Object.entries(views)) {
    if (!element) {
      continue;
    }
    if (key === name) {
      element.removeAttribute("hidden");
    } else {
      element.setAttribute("hidden", "");
    }
  }

  currentView = name;
}

/* ---------- Rendering ---------- */

function renderStep(index, { focus = true, scroll = true } = {}) {
  const step = state.steps[index];
  if (!step) {
    return;
  }

  state.currentStepId = step.id;
  renderedFields = [];
  renderedSections = [];
  dom.content.replaceChildren();

  const heading = createElement("h1", {
    class: "step__title",
    id: "step-title",
    tabindex: "-1",
    text: t(step.titleKey)
  });
  dom.content.append(heading);

  if (step.introKey) {
    dom.content.append(createElement("p", { class: "step__intro", text: t(step.introKey) }));
  }

  for (const section of step.sections ?? []) {
    const sectionId = `section-${step.id}-${section.id}`;
    const sectionEl = createElement("section", {
      class: "step__section",
      "aria-labelledby": section.titleKey ? sectionId : null
    });

    if (section.titleKey) {
      sectionEl.append(createElement("h2", { class: "step__section-title", id: sectionId, text: t(section.titleKey) }));
    }

    if (section.noticeKey) {
      sectionEl.append(createElement("p", { class: "notice", text: noticeText(section.noticeKey) }));
    }

    for (const field of section.fields ?? []) {
      const path = answerPath(step, section, field);
      const api = { get: () => getAnswer(path), set: (patch) => setAnswer(path, patch) };
      const wrapper = renderField(field, path, api, {
        presets: state.presets,
        presetsUpdatedAt: state.presetsUpdatedAt,
        presetsProvisional: state.presetsProvisional,
        resolveText: noticeText,
        onPresetChosen: (presetId) => applyPreset(presetId, field.applyToSteps ?? (field.applyToStep ? [field.applyToStep] : []))
      });
      sectionEl.append(wrapper);
      renderedFields.push({ field, path, section, step, wrapper });
    }

    const sectionWrapper = createElement("div", { class: "section-wrapper" }, [sectionEl]);
    sectionWrapper.hidden = !sectionVisible(section);
    renderedSections.push({ section, step, wrapper: sectionWrapper });
    dom.content.append(sectionWrapper);
  }

  refreshVisibility();

  const total = state.steps.length;
  dom.progressBar.max = total;
  dom.progressBar.value = index + 1;

  const progressLabel = t("questionnaire.progress", { current: index + 1, total });
  dom.progressText.textContent = progressLabel;
  dom.progressBar.setAttribute("aria-label", progressLabel);

  dom.prev.disabled = index === 0;
  dom.next.textContent = index === total - 1 ? t("nav.finish") : t("nav.next");
  dom.next.removeAttribute("hidden");

  document.title = `${t(step.titleKey)} Â· ${SITE_NAME}`;
  dom.announcer.textContent = progressLabel;

  scheduleSave();

  if (scroll) {
    window.scrollTo(0, 0);
  }
  if (focus) {
    heading.focus({ preventScroll: true });
  }
}

function showLanding() {
  showView("landing");
  document.title = t("meta.title");
  state.currentStepId = null;
}

/* ---------- Recap ---------- */

/** Human-readable label of one option value. */
function optionLabel(field, value) {
  const options = tRaw(field.optionsKey);
  if (options && typeof options === "object" && options[value] !== undefined) {
    return String(options[value]);
  }
  return String(value);
}

/** Turns one stored answer into readable text. */
function answerText(field, answer) {
  if (!answer) {
    return "";
  }
  if (answer.unknown) {
    // A stale "I don't know" on a field that no longer offers it is ignored.
    return field.unknownAllowed === false ? "" : t("questionnaire.unknown");
  }
  if (answer.value === undefined || answer.value === null || answer.value === "") {
    return "";
  }

  switch (field.type) {
    case "slider":
      return answer.noMaximum ? t("questionnaire.noMaximum") : String(answer.value);
    case "boolean":
      return answer.value === true ? t("summary.yes") : "";
    case "radio":
    case "select":
      return optionLabel(field, answer.value);
    case "checkbox-group":
      return (Array.isArray(answer.value) ? answer.value : []).map((value) => optionLabel(field, value)).join(", ");
    case "preset": {
      const preset = state.presets.find((item) => item.id === answer.value);
      return preset ? t(preset.nameKey) : t("steps.preset.custom");
    }
    case "repeat": {
      return (Array.isArray(answer.value) ? answer.value : [])
        .map((item, index) => {
          const parts = (field.fields ?? [])
            .map((subField) => {
              const text = answerText(subField, item?.[subField.id]);
              return text ? `${t(subField.labelKey)}: ${text}` : "";
            })
            .filter(Boolean)
            .join(", ");
          return parts ? `${t("questionnaire.repeatItem", { number: index + 1 })} â€” ${parts}` : "";
        })
        .filter(Boolean)
        .join("\n");
    }
    default:
      return String(answer.value);
  }
}

/** Collects the answered fields, step by step. */
function collectRows() {
  const groups = [];

  for (const step of state.steps) {
    const rows = [];
    for (const section of step.sections ?? []) {
      for (const field of section.fields ?? []) {
        if (field.type === "notice" || !fieldVisible(field, step, section)) {
          continue;
        }
        const text = answerText(field, getAnswer(`${step.id}.${section.id}.${field.id}`));
        if (!text) {
          continue;
        }
        rows.push({ label: t(field.labelKey), value: text, field });
      }
    }
    if (rows.length > 0) {
      groups.push({ step, rows });
    }
  }

  return groups;
}

function renderSummary({ focus = true } = {}) {
  const container = dom.summaryContent;
  if (!container) {
    return;
  }

  container.replaceChildren(
    createElement("div", { class: "summary__head" }, [
      createElement("h1", { class: "summary__title", tabindex: "-1", text: t("summary.title") }),
      createElement("p", { class: "summary__meta", text: t("summary.createdOn", { date: formatDate(new Date()) }) }),
      createElement("p", { class: "summary__meta", text: t("summary.nonContractual") })
    ])
  );

  const groups = collectRows();

  if (groups.length === 0) {
    container.append(createElement("p", { class: "notice", text: t("summary.empty") }));
  }

  for (const { step, rows } of groups) {
    const list = createElement("dl", { class: "summary__list" });
    for (const row of rows) {
      list.append(
        createElement("div", { class: "summary__row" }, [
          createElement("dt", { class: "summary__label", text: row.label }),
          createElement("dd", { class: "summary__value", text: row.value })
        ])
      );
    }

    container.append(
      createElement("section", { class: "summary__section" }, [
        createElement("div", { class: "summary__section-head" }, [
          createElement("h2", { class: "summary__section-title", text: t(step.titleKey) }),
          createElement("a", { class: "summary__edit", href: `#/step/${step.id}`, text: t("summary.edit") })
        ]),
        list
      ])
    );
  }

  document.title = `${t("summary.title")} Â· ${SITE_NAME}`;
  if (focus) {
    container.querySelector(".summary__title")?.focus({ preventScroll: true });
  }
}

function showSummary() {
  showView("summary");
  renderSummary();
}

/* ---------- Erasing data ---------- */

/**
 * Asks for confirmation before deleting everything, with the in-page <dialog>.
 * The fallback is the native confirm box, used only on pages without the dialog.
 * @returns {Promise<boolean>}
 */
function askConfirmation() {
  const dialog = dom.confirm;

  if (!dialog || typeof dialog.showModal !== "function") {
    // Last resort: the native confirm box. If even that is missing (embedded
    // webview without dialogs), the action goes through â€” the visitor asked for
    // it explicitly, and erasing local data can only be undone by retyping.
    if (typeof window.confirm === "function") {
      return Promise.resolve(window.confirm(t("dialog.message")));
    }
    return Promise.resolve(true);
  }
  if (dialog.open) {
    return Promise.resolve(false);
  }

  return new Promise((resolve) => {
    const finish = (confirmed) => {
      dialog.removeEventListener("click", onClick);
      dialog.removeEventListener("cancel", onCancel);
      dialog.removeEventListener("close", onCancel);
      if (dialog.open) {
        dialog.close();
      }
      resolve(confirmed);
    };

    // The answer is decided on the click itself: more dependable than reading
    // dialog.returnValue when the dialog closes.
    const onClick = (event) => {
      const button = event.target instanceof Element ? event.target.closest("button[value]") : null;
      if (!button) {
        return;
      }
      event.preventDefault();
      finish(button.value === "confirm");
    };

    const onCancel = () => finish(false);

    dialog.addEventListener("click", onClick);
    dialog.addEventListener("cancel", onCancel);
    dialog.addEventListener("close", onCancel);

    try {
      dialog.showModal();
    } catch {
      finish(false);
    }
  });
}

/**
 * Deletes every stored answer and returns home.
 * @param {{ confirmFirst?: boolean }} [options]
 */
export async function clearAllData(options = {}) {
  const { confirmFirst = true } = options;

  if (confirmFirst && !(await askConfirmation())) {
    return false;
  }

  clearProgress();
  state.answers = {};
  state.currentStepId = null;

  if (dom.announcer) {
    dom.announcer.textContent = t("summary.cleared");
  }
  if (dom.summaryContent) {
    dom.summaryContent.replaceChildren();
  }

  window.location.hash = "#/";
  return true;
}

/* ---------- Validation ---------- */

function validateCurrentStep() {
  let firstInvalid = null;

  for (const rendered of renderedFields) {
    if (rendered.wrapper.hidden) {
      continue;
    }
    const error = validateField(rendered.field, getAnswer(rendered.path));
    setFieldError(rendered.wrapper, error);
    if (error && !firstInvalid) {
      firstInvalid = rendered;
    }
  }

  const step = state.steps[findStepIndex(state.currentStepId)];
  for (const section of step?.sections ?? []) {
    if (Array.isArray(section.requireOneOf)) {
      const answered = section.requireOneOf.some((fieldId) => {
        const answer = getAnswer(`${step.id}.${section.id}.${fieldId}`);
        return String(answer.value ?? "").trim() !== "";
      });
      if (!answered) {
        const target = renderedFields.find(
          (rendered) => rendered.section === section && section.requireOneOf.includes(rendered.field.id)
        );
        if (target) {
          setFieldError(target.wrapper, "validation.oneContactRequired");
          firstInvalid = firstInvalid ?? target;
        }
      }
    }

    // The preferred contact method must match a filled detail: "email" needs an
    // address, "phone" and "sms" need a phone number.
    if (section.requireTogether) {
      const { field: controllerId, map, messageKey } = section.requireTogether;
      const chosen = String(getAnswer(`${step.id}.${section.id}.${controllerId}`).value ?? "").trim();
      const requiredId = map?.[chosen];

      if (requiredId) {
        const detail = getAnswer(`${step.id}.${section.id}.${requiredId}`);
        if (String(detail.value ?? "").trim() === "") {
          const target = renderedFields.find(
            (rendered) => rendered.section === section && rendered.field.id === controllerId
          );
          if (target) {
            setFieldError(target.wrapper, messageKey);
            firstInvalid = firstInvalid ?? target;
          }
        }
      }
    }
  }

  if (firstInvalid) {
    const control = firstInvalid.wrapper.querySelector("input, select, textarea");
    control?.focus();
    // Guard: not every environment implements scrollIntoView (test runners,
    // very old browsers). The error is already visible without it.
    if (typeof firstInvalid.wrapper.scrollIntoView === "function") {
      firstInvalid.wrapper.scrollIntoView({ block: "center" });
    }
    dom.announcer.textContent = t("validation.summary");
    return false;
  }

  return true;
}

/* ---------- Navigation ---------- */

function goToIndex(index) {
  const step = state.steps[index];
  if (!step) {
    return;
  }
  replaceRoute(`#/step/${step.id}`);
  renderStep(index);
}

function goToStepId(stepId) {
  const index = findStepIndex(stepId);
  goToIndex(index >= 0 ? index : 0);
}

function handleRoute(route) {
  if (route.name === "step") {
    showView("questionnaire");
    goToStepId(route.stepId);
    return;
  }

  if (route.name === "questionnaire") {
    showView("questionnaire");
    const savedIndex = findStepIndex(state.currentStepId ?? "");
    goToIndex(savedIndex >= 0 ? savedIndex : 0);
    return;
  }

  if (route.name === "summary") {
    showSummary();
    return;
  }

  showLanding();
}

/**
 * Boots the questionnaire: loads the data, restores the progress, wires the
 * buttons and starts the router. Does nothing on pages without the markup.
 */
export async function initQuestionnaire() {
  cacheDom();

  // The footer button exists on every page, including the legal ones.
  for (const opener of dom.openers) {
    opener.addEventListener("click", () => clearAllData());
  }

  if (!dom.questionnaire || !dom.content || !dom.form) {
    return;
  }

  const loaded = await loadData();
  if (!loaded) {
    showLoadError();
    return;
  }

  restoreProgress();

  dom.form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!validateCurrentStep()) {
      return;
    }
    const index = findStepIndex(state.currentStepId);
    if (index === state.steps.length - 1) {
      navigate("#/summary");
    } else {
      goToIndex(index + 1);
    }
  });

  dom.prev.addEventListener("click", () => {
    const index = findStepIndex(state.currentStepId);
    if (index > 0) {
      goToIndex(index - 1);
    }
  });

  // Every text built by JavaScript must follow a language change too: the static
  // markup is updated by applyTranslations, and the visible dynamic view is
  // re-rendered here, without stealing focus or scrolling. The hidden views are
  // not touched: they are rebuilt when they are shown again.
  document.addEventListener(LANGUAGE_CHANGE_EVENT, () => {
    if (currentView === "summary") {
      renderSummary({ focus: false });
      return;
    }
    const index = findStepIndex(state.currentStepId ?? "");
    if (index >= 0) {
      renderStep(index, { focus: false, scroll: false });
    }
  });

  initRouter(handleRoute);

  // A direct link without a step (or a first visit) lands on the first step.
  if (parseRoute().name === "questionnaire") {
    const index = findStepIndex(state.currentStepId ?? "");
    if (index < 0) {
      replaceRoute(`#/step/${state.steps[0].id}`);
    }
  }
}
