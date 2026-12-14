#!/usr/bin/env node
/**
 * Development helper (never deployed): static security checks.
 *
 *   node tools/check-security.mjs
 *
 * Fails on patterns that would weaken the site:
 * - HTML injection sinks (innerHTML, insertAdjacentHTML, document.write…);
 * - dynamic code execution (eval, new Function);
 * - inline scripts, inline styles and inline event handlers (CSP forbids them);
 * - external resources loaded by the page (CSP connect-src only allows self);
 * - target="_blank" without rel="noopener noreferrer";
 * - secrets accidentally committed (common token patterns).
 */

import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

const HTML_FILES = ["index.html", "404.html", "privacy.html", "legal.html"];
const JS_DIR = path.join(process.cwd(), "assets", "js");
const CSS_DIR = path.join(process.cwd(), "assets", "css");
const VENDOR_DIR = path.join(process.cwd(), "assets", "vendor");

const findings = [];

function report(file, line, message) {
  findings.push(`${file}:${line} — ${message}`);
}

/** Returns [{ lineNumber, line }] for a file. */
async function readLines(filePath) {
  const content = await readFile(filePath, "utf8");
  return content.split(/\r?\n/).map((line, index) => ({ lineNumber: index + 1, line }));
}

const JS_PATTERNS = [
  { regex: /\.innerHTML\s*=/, message: "innerHTML assignment (use textContent)" },
  { regex: /\.outerHTML\s*=/, message: "outerHTML assignment" },
  { regex: /insertAdjacentHTML/, message: "insertAdjacentHTML" },
  { regex: /document\.write\s*\(/, message: "document.write" },
  { regex: /\beval\s*\(/, message: "eval()" },
  { regex: /new\s+Function\s*\(/, message: "new Function()" },
  { regex: /javascript:/i, message: "javascript: URL" }
];

const SECRET_PATTERNS = [
  { regex: /gh[pousr]_[A-Za-z0-9]{20,}/, message: "GitHub token pattern" },
  { regex: /sk-[A-Za-z0-9]{20,}/, message: "API key pattern" },
  { regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/, message: "private key block" }
];

let jsFiles = [];
try {
  jsFiles = (await readdir(JS_DIR)).filter((file) => file.endsWith(".js"));
} catch {
  jsFiles = [];
}

for (const file of jsFiles) {
  const relative = path.join("assets", "js", file).replaceAll("\\", "/");
  for (const { lineNumber, line } of await readLines(path.join(JS_DIR, file))) {
    for (const { regex, message } of [...JS_PATTERNS, ...SECRET_PATTERNS]) {
      if (regex.test(line)) {
        report(relative, lineNumber, message);
      }
    }
    if (/["'`]https?:\/\//.test(line) && !line.includes("conventionalcommits")) {
      report(relative, lineNumber, "absolute external URL in JavaScript");
    }
  }
}

let htmlCount = 0;

for (const file of HTML_FILES) {
  let lines;
  try {
    lines = await readLines(path.join(process.cwd(), file));
  } catch {
    continue;
  }
  htmlCount += 1;

  for (const { lineNumber, line } of lines) {
    if (/\son[a-z]+\s*=\s*"/i.test(line)) {
      report(file, lineNumber, "inline event handler (CSP forbids it)");
    }
    if (/style\s*=\s*"/i.test(line)) {
      report(file, lineNumber, "inline style attribute (CSP forbids it)");
    }
    if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(line)) {
      report(file, lineNumber, "inline <script> (CSP forbids it)");
    }
    if (/<style[\s>]/i.test(line)) {
      report(file, lineNumber, "inline <style> block (CSP forbids it)");
    }
    if (/target\s*=\s*"_blank"/i.test(line) && !/rel\s*=\s*"[^"]*noopener/.test(line)) {
      report(file, lineNumber, 'target="_blank" without rel="noopener noreferrer"');
    }
    // External resources: allowed only on <a href> (a link, not a request),
    // <link rel="canonical">, and the Open Graph / Twitter metadata (never
    // fetched by the browser).
    for (const match of line.matchAll(/<(?!a\b)([a-z]+)\b[^>]*?(?:src|href|content)\s*=\s*"https?:\/\/[^"]*"[^>]*>/gi)) {
      if (/rel\s*=\s*"[^"]*canonical/i.test(match[0]) || /\bproperty\s*=\s*"og:/i.test(match[0])) {
        continue;
      }
      report(file, lineNumber, `external resource loaded by <${match[1]}>`);
    }
  }
}

// Vendored libraries: only the dangerous-pattern checks (no URL or secret rules).
let vendorFiles = [];
try {
  vendorFiles = (await readdir(VENDOR_DIR)).filter((file) => file.endsWith(".js"));
} catch {
  vendorFiles = [];
}

for (const file of vendorFiles) {
  const relative = path.join("assets", "vendor", file).replaceAll("\\", "/");
  for (const { lineNumber, line } of await readLines(path.join(VENDOR_DIR, file))) {
    for (const { regex, message } of JS_PATTERNS) {
      if (regex.test(line)) {
        report(relative, lineNumber, message);
      }
    }
  }
}

let cssFiles = [];
try {
  cssFiles = (await readdir(CSS_DIR)).filter((file) => file.endsWith(".css"));
} catch {
  cssFiles = [];
}

for (const file of cssFiles) {
  const relative = path.join("assets", "css", file).replaceAll("\\", "/");
  for (const { lineNumber, line } of await readLines(path.join(CSS_DIR, file))) {
    if (/url\(\s*['"]?https?:\/\//i.test(line)) {
      report(relative, lineNumber, "external URL in CSS");
    }
  }
}

if (findings.length === 0) {
  console.log(
    `✓ No issue found in ${jsFiles.length} script(s), ${vendorFiles.length} vendored file(s), ${htmlCount} page(s) and ${cssFiles.length} stylesheet(s).`
  );
} else {
  console.error(`✗ ${findings.length} issue(s) found:`);
  for (const finding of findings) {
    console.error(`  ${finding}`);
  }
  process.exitCode = 1;
}