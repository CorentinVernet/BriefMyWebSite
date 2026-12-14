#!/usr/bin/env node
/**
 * Development helper (never deployed): checks the written brief's data model.
 *
 *   node tools/check-document.mjs
 *
 * The brief is rendered from data/document.json, which describes its numbered
 * sections and which answers feed each one. The questionnaire lives in
 * data/questionnaire.json. This script keeps the two in step:
 *
 * - both files parse;
 * - every section of the brief has a title key and at least one source;
 * - every source points at a step that exists in the questionnaire;
 * - every step of the questionnaire is used by the brief (or explicitly
 *   excluded), so no answer is silently dropped;
 * - all translation keys referenced by the brief exist in data/i18n/en.json.
 *
 * Exit code 1 on any problem, so it can gate a push.
 */

import { readFile } from "node:fs/promises";
import path from "node:path";

const ROOT = process.cwd();
const DOCUMENT_FILE = path.join(ROOT, "data", "document.json");
const QUESTIONNAIRE_FILE = path.join(ROOT, "data", "questionnaire.json");
const BASE_TRANSLATIONS = path.join(ROOT, "data", "i18n", "en.json");

let problems = 0;

function fail(message) {
  problems += 1;
  console.error(`✗ ${message}`);
}

async function readJson(filePath) {
  try {
    return JSON.parse(await readFile(filePath, "utf8"));
  } catch (error) {
    fail(`${path.relative(ROOT, filePath)}: ${error.message}`);
    return null;
  }
}

const document = await readJson(DOCUMENT_FILE);
const questionnaire = await readJson(QUESTIONNAIRE_FILE);
const translations = await readJson(BASE_TRANSLATIONS);

if (!document || !questionnaire || !translations) {
  console.error("\nCannot check the brief: a data file is missing or invalid.");
  process.exitCode = 1;
  process.exit(1);
}

/** Flattens a translation object into dotted keys. */
function flatten(value, prefix = "", result = {}) {
  for (const [key, child] of Object.entries(value)) {
    const dotted = prefix ? `${prefix}.${key}` : key;
    if (child && typeof child === "object" && !Array.isArray(child)) {
      flatten(child, dotted, result);
    } else {
      result[dotted] = child;
    }
  }
  return result;
}

const keys = flatten(translations);

function requireKey(key, where) {
  if (typeof key !== "string" || key.length === 0) {
    fail(`${where}: missing translation key`);
    return;
  }
  if (!(key in keys)) {
    fail(`${where}: unknown translation key "${key}"`);
  }
}

const steps = Array.isArray(questionnaire.steps) ? questionnaire.steps : [];
if (steps.length === 0) {
  fail("data/questionnaire.json: no step found");
}
const stepIds = new Set(steps.map((step) => step.id));

const sections = Array.isArray(document.sections) ? document.sections : [];
if (sections.length === 0) {
  fail("data/document.json: no section found");
}

const usedSteps = new Set();
const seenNumbers = new Set();

sections.forEach((section, index) => {
  const where = `data/document.json: section #${index + 1}${section.id ? ` (${section.id})` : ""}`;

  if (!section.id) {
    fail(`${where}: missing id`);
  }
  if (typeof section.number !== "number" || section.number < 1) {
    fail(`${where}: missing or invalid number`);
  } else if (seenNumbers.has(section.number)) {
    fail(`${where}: duplicate section number ${section.number}`);
  } else {
    seenNumbers.add(section.number);
  }

  requireKey(section.titleKey, where);

  const sources = Array.isArray(section.sources) ? section.sources : [];
  const fields = Array.isArray(section.fields) ? section.fields : [];
  if (sources.length === 0 && fields.length === 0 && section.openPoints !== true) {
    fail(`${where}: no source answer`);
  }
  for (const source of sources) {
    if (!stepIds.has(source)) {
      fail(`${where}: source step "${source}" does not exist in the questionnaire`);
    } else {
      usedSteps.add(source);
    }
  }
  for (const reference of fields) {
    if (!stepIds.has(reference.step)) {
      fail(`${where}: field step "${reference.step}" does not exist in the questionnaire`);
    } else {
      usedSteps.add(reference.step);
    }
  }
});

const excluded = new Set(Array.isArray(document.excludeSteps) ? document.excludeSteps : []);
for (const step of steps) {
  if (!usedSteps.has(step.id) && !excluded.has(step.id)) {
    fail(`data/document.json: step "${step.id}" feeds no section of the brief (add it or exclude it)`);
  }
}
for (const stepId of excluded) {
  if (!stepIds.has(stepId)) {
    fail(`data/document.json: excluded step "${stepId}" does not exist in the questionnaire`);
  }
}

if (document.titleKey) {
  requireKey(document.titleKey, "data/document.json: title");
}

if (problems === 0) {
  console.log(
    `✓ Brief coherent: ${sections.length} section(s), ${steps.length} step(s), every answer accounted for.`
  );
} else {
  console.error(`\n${problems} problem(s) found.`);
  process.exitCode = 1;
}