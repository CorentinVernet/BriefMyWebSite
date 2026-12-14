/**
 * Renders the written brief: the document described by data/document.json,
 * filled with the answers of the questionnaire.
 *
 * A section is omitted when none of its fields has an answer, so the document
 * never shows an empty heading. Section numbers are recomputed after that
 * filtering, so the numbering has no gap.
 *
 * Everything is plain data: this module returns structures ({ number, title,
 * rows: [{ label, value }] }), and the callers turn them into HTML, text or PDF.
 */

import { t, tRaw, formatDate, formatCurrency } from "./i18n.js";

const BUDGET_STEP = "budget";
const MONEY_PATH = "budget.money.amount";

/**
 * Builds the identity block shown at the top of the document.
 * @param {object} context
 * @returns {{ title: string, subtitle: string, date: string, disclaimer: string }}
 */
export function briefIdentity() {
  return {
    title: t("document.title"),
    subtitle: t("document.subtitle"),
    date: t("document.createdOn", { date: formatDate(new Date()) }),
    disclaimer: t("document.disclaimer")
  };
}

/**
 * @typedef {{ label: string, value: string }} BriefRow
 * @typedef {{ number: number, title: string, rows: BriefRow[] }} BriefSection
 */

/**
 * Value of one answer as readable text, for the brief.
 * @param {object} field
 * @param {object} answer
 * @param {(presetId: string) => string} presetName
 * @returns {string}
 */
export function answerText(field, answer, presetName) {
  if (!answer) {
    return "";
  }
  if (answer.unknown) {
    return field.unknownAllowed === false ? "" : t("questionnaire.unknown");
  }
  if (answer.value === undefined || answer.value === null || answer.value === "") {
    return "";
  }

  switch (field.type) {
    case "slider":
      return answer.noMaximum ? t("questionnaire.noMaximum") : formatCurrency(Number(answer.value));
    case "boolean":
      return answer.value === true ? t("summary.yes") : "";
    case "radio":
    case "select":
      return optionLabel(field, answer.value);
    case "checkbox-group":
      return (Array.isArray(answer.value) ? answer.value : []).map((value) => optionLabel(field, value)).join(", ");
    case "preset":
      return presetName ? presetName(answer.value) : String(answer.value);
    case "repeat":
      return (Array.isArray(answer.value) ? answer.value : [])
        .map((item, index) => {
          const parts = (field.fields ?? [])
            .map((subField) => {
              const text = answerText(subField, item?.[subField.id], presetName);
              return text ? `${t(subField.labelKey)}: ${text}` : "";
            })
            .filter(Boolean)
            .join(", ");
          return parts ? `${t("questionnaire.repeatItem", { number: index + 1 })} — ${parts}` : "";
        })
        .filter(Boolean)
        .join("\n");
    default:
      return String(answer.value);
  }
}

/** Human-readable label of one option value. */
function optionLabel(field, value) {
  const options = tRaw(field.optionsKey);
  if (options && typeof options === "object" && options[value] !== undefined) {
    return String(options[value]);
  }
  return String(value);
}

/**
 * Builds the sections of the brief.
 * @param {object} input
 * @param {object} input.document        data/document.json
 * @param {object[]} input.steps         the questionnaire steps
 * @param {Record<string, object>} input.answers
 * @param {(step: object, section: object, field: object) => boolean} input.isVisible
 * @param {{ presetName: (id: string) => string, presets: object[] }} input.presets
 * @returns {BriefSection[]}
 */
export function buildBriefSections({ document, steps, answers, isVisible, presets }) {
  const stepsById = new Map(steps.map((step) => [step.id, step]));
  const sections = [];

  for (const declared of document.sections ?? []) {
    const rows = [];

    if (declared.openPoints === true) {
      // Every "I don't know" answer becomes a point to define with the provider.
      for (const step of steps) {
        for (const section of step.sections ?? []) {
          for (const field of section.fields ?? []) {
            const answer = answers[`${step.id}.${section.id}.${field.id}`];
            if (answer?.unknown && field.unknownAllowed !== false && isVisible(step, section, field)) {
              rows.push({ label: `${t(step.titleKey)} — ${t(field.labelKey)}`, value: t("questionnaire.unknown") });
            }
          }
        }
      }
    } else {
      for (const reference of declared.fields ?? []) {
        const step = stepsById.get(reference.step);
        const section = step?.sections?.find((item) => item.id === reference.section);
        const field = section?.fields?.find((item) => item.id === reference.id);
        if (!step || !section || !field) {
          continue;
        }
        if (!isVisible(step, section, field)) {
          continue;
        }

        const answer = answers[`${step.id}.${section.id}.${field.id}`];
        const text = answerText(field, answer, (id) => presetName(presets, id));
        if (text === "") {
          continue;
        }
        rows.push({ label: t(field.labelKey), value: text });
      }
    }

    if (rows.length === 0) {
      continue;
    }
    sections.push({ number: sections.length + 1, title: t(declared.titleKey), rows });
  }

  return sections;
}

/** Name of a preset, translated, with the "start from scratch" fallback. */
function presetName(presets, id) {
  const preset = (presets ?? []).find((item) => item.id === id);
  return preset ? t(preset.nameKey) : t("steps.preset.custom");
}

/**
 * The brief as plain text, for the clipboard and the `mailto:` body.
 * @param {{ identity: object, sections: BriefSection[] }} brief
 * @returns {string}
 */
export function briefToText({ identity, sections }) {
  const lines = [identity.title, identity.date, identity.disclaimer, ""];

  for (const section of sections) {
    lines.push(`${section.number}. ${section.title}`, "");
    for (const row of section.rows) {
      if (row.value.includes("\n")) {
        lines.push(`${row.label}:`);
        for (const line of row.value.split("\n")) {
          lines.push(`  ${line}`);
        }
      } else {
        lines.push(`${row.label}: ${row.value}`);
      }
    }
    lines.push("");
  }

  return lines.join("\n").trimEnd();
}

/** File name of the PDF: local date, never personal data. */
export function briefFileName(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `briefmywebsite-brief-${year}-${month}-${day}.pdf`;
}

/**
 * Rows of one section, ready for the PDF writer.
 * @param {BriefSection[]} sections
 * @returns {Array<{ title: string, rows: BriefRow[] }>}
 */
export function briefGroups(sections) {
  return sections.map((section) => ({ title: `${section.number}. ${section.title}`, rows: section.rows }));
}