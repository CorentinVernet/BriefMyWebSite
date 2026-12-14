/**
 * PDF export of the brief, built in the browser with pdf-lib (self-hosted,
 * loaded on first use only) — no server, no network request.
 *
 * The layout is a real document: a cover page, a table of contents with page
 * numbers, then numbered sections with a page header and footer. Two passes are
 * made: the first one lays the body out to learn where each section starts, the
 * second one writes the final file with a correct table of contents.
 *
 * Characters the standard Helvetica font cannot encode (emoji, for instance)
 * are transliterated or dropped: the export never throws and never shows a gap
 * in the middle of a word.
 */

const PAGE_WIDTH = 595.28; // A4, in PDF points
const PAGE_HEIGHT = 841.89;
const MARGIN = 52;
const BOTTOM_LIMIT = 62;
const CONTENT_WIDTH = PAGE_WIDTH - 2 * MARGIN;
const LINE_HEIGHT = 14;
const TITLE_SIZE = 26;
const H1_SIZE = 16;
const H2_SIZE = 11;
const BODY_SIZE = 10;
const SMALL_SIZE = 8.5;
const LIBRARY_URL = "/assets/vendor/pdf-lib.esm.min.js";

let libraryPromise = null;

/** @returns {boolean} whether the browser can build a PDF at all. */
export function isPdfAvailable() {
  return typeof window !== "undefined" && typeof Blob === "function";
}

/** Loads pdf-lib once, on first use. */
async function loadLibrary() {
  if (!libraryPromise) {
    libraryPromise = import(LIBRARY_URL).catch((error) => {
      libraryPromise = null;
      throw error;
    });
  }
  return libraryPromise;
}

/* ---------- Text sanitising ---------- */

/* WinAnsi (the encoding of the standard fonts) covers these ranges; anything
   else has to be transliterated or dropped, or pdf-lib throws. */
const WIN_ANSI_RANGES = [
  [0x20, 0x7e],
  [0xa0, 0xff],
  [0x152, 0x153], // Œ œ
  [0x160, 0x161], // Š š
  [0x178, 0x178], // Ÿ
  [0x17d, 0x17e], // Ž ž
  [0x192, 0x192], // ƒ
  [0x2c6, 0x2c6], // ˆ
  [0x2dc, 0x2dc], // ˜
  [0x2013, 0x2014], // – —
  [0x2018, 0x201e], // ‘ ’ “ ” „
  [0x2020, 0x2022], // † ‡ •
  [0x2026, 0x2026], // …
  [0x2030, 0x2030], // ‰
  [0x2039, 0x203a], // ‹ ›
  [0x20ac, 0x20ac] // €
];

const TRANSLITERATIONS = new Map([
  ["\u2019", "'"],
  ["\u2018", "'"],
  ["\u201c", '"'],
  ["\u201d", '"'],
  ["\u2013", "-"],
  ["\u2014", "-"],
  ["\u2026", "..."],
  ["\u20ac", "EUR"],
  ["\u2192", "->"],
  ["\u2713", "v"]
]);

function isEncodable(codePoint) {
  return WIN_ANSI_RANGES.some(([low, high]) => codePoint >= low && codePoint <= high);
}

/**
 * Makes a string safe for the standard font.
 * @param {string} value
 * @returns {string}
 */
function sanitize(value) {
  let result = "";
  for (const character of String(value ?? "")) {
    const codePoint = character.codePointAt(0);
    if (isEncodable(codePoint)) {
      result += character;
      continue;
    }
    const replaced = TRANSLITERATIONS.get(character);
    result += replaced ?? "";
  }
  return result;
}

/* ---------- Layout ---------- */

/**
 * A tiny layout engine: wraps text, moves the cursor down the page and opens a
 * new one when the content reaches the bottom limit.
 */
class Writer {
  constructor(pdfDoc, font, fontBold, rgb) {
    this.pdfDoc = pdfDoc;
    this.font = font;
    this.fontBold = fontBold;
    this.rgb = rgb;
    this.page = null;
    this.y = 0;
    this.pageIndex = 0;
    this.pages = [];
  }

  newPage() {
    this.page = this.pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    this.pageIndex += 1;
    this.pages.push(this.page);
    this.y = PAGE_HEIGHT - MARGIN;
    return this.page;
  }

  /** Room left before the footer area. */
  ensure(height) {
    if (!this.page || this.y - height < BOTTOM_LIMIT) {
      this.newPage();
      return true;
    }
    return false;
  }

  /** Splits a text into lines that fit `maxWidth` at `size`. */
  wrap(text, size, maxWidth, font = this.font) {
    const safe = sanitize(text);
    const lines = [];
    for (const paragraph of safe.split("\n")) {
      const words = paragraph.split(/\s+/).filter(Boolean);
      if (words.length === 0) {
        lines.push("");
        continue;
      }
      let line = "";
      for (const word of words) {
        const candidate = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
          line = candidate;
          continue;
        }
        if (line) {
          lines.push(line);
          line = "";
        }
        if (font.widthOfTextAtSize(word, size) <= maxWidth) {
          line = word;
          continue;
        }
        // A very long word (URL): cut it into pieces that fit.
        let rest = word;
        while (rest.length > 0) {
          let chunk = rest;
          while (chunk.length > 1 && font.widthOfTextAtSize(chunk, size) > maxWidth) {
            chunk = chunk.slice(0, -1);
          }
          lines.push(chunk);
          rest = rest.slice(chunk.length);
        }
      }
      if (line) {
        lines.push(line);
      }
    }
    return lines;
  }

  /** Draws a line of text, wrapping it and breaking pages when needed. */
  text(content, { size = BODY_SIZE, bold = false, indent = 0, color = [0.06, 0.07, 0.09], lineGap = 0 } = {}) {
    const font = bold ? this.fontBold : this.font;
    const maxWidth = CONTENT_WIDTH - indent;
    for (const line of this.wrap(content, size, maxWidth, font)) {
      this.ensure(size + 4);
      this.y -= size + lineGap;
      if (line) {
        this.page.drawText(line, {
          x: MARGIN + indent,
          y: this.y,
          size,
          font,
          color: this.rgb(...color)
        });
      }
    }
  }

  space(height) {
    this.ensure(height);
    this.y -= height;
  }

  /** Horizontal rule. */
  rule(color = [0.72, 0.74, 0.78]) {
    this.ensure(12);
    this.page.drawLine({
      start: { x: MARGIN, y: this.y },
      end: { x: PAGE_WIDTH - MARGIN, y: this.y },
      thickness: 0.6,
      color: this.rgb(...color)
    });
    this.y -= 10;
  }
}

/* ---------- Public API ---------- */

/**
 * Builds the brief as a PDF blob.
 * @param {object} input
 * @param {{ title: string, subtitle: string, date: string, disclaimer: string }} input.identity
 * @param {Array<{ title: string, rows: Array<{ label: string, value: string }> }>} input.groups
 * @param {string} [input.footer] text drawn at the bottom of every page
 * @returns {Promise<Blob>}
 */
export async function createBriefPdf({ identity, groups, footer = "", contentsLabel = "Contents" }) {
  const { PDFDocument, StandardFonts, rgb } = await loadLibrary();
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  pdfDoc.setTitle(sanitize(identity.title));
  pdfDoc.setAuthor("BriefMyWebSite");
  pdfDoc.setCreator("BriefMyWebSite");
  pdfDoc.setProducer(sanitize("BriefMyWebSite"));
  pdfDoc.setCreationDate(new Date());

  // Pass 1: body only, to learn where each section starts.
  const body = new Writer(pdfDoc, font, fontBold, rgb);
  body.newPage();

  const sectionPage = new Map();
  for (const group of groups) {
    body.ensure(90);
    sectionPage.set(group.title, body.pageIndex);
    body.text(group.title, { size: H1_SIZE, bold: true, lineGap: 2 });
    body.space(4);
    for (const row of group.rows) {
      body.ensure(46);
      body.text(row.label, { size: H2_SIZE, bold: true, color: [0.32, 0.34, 0.38] });
      body.text(row.value, { size: BODY_SIZE });
      body.space(6);
    }
    body.space(10);
  }
  const bodyPageCount = body.pageIndex;

  // Pass 2: a fresh document, so the table of contents can hold real numbers.
  const finalDoc = await PDFDocument.create();
  const finalFont = await finalDoc.embedFont(StandardFonts.Helvetica);
  const finalBold = await finalDoc.embedFont(StandardFonts.HelveticaBold);
  finalDoc.setTitle(sanitize(identity.title));
  finalDoc.setAuthor("BriefMyWebSite");
  finalDoc.setCreator("BriefMyWebSite");
  finalDoc.setProducer(sanitize("BriefMyWebSite"));
  finalDoc.setCreationDate(new Date());

  // Cover page.
  const cover = finalDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  cover.drawText(sanitize(identity.title), {
    x: MARGIN,
    y: PAGE_HEIGHT - 220,
    size: TITLE_SIZE,
    font: finalBold,
    color: rgb(0.06, 0.07, 0.09)
  });
  cover.drawText(sanitize(identity.subtitle), {
    x: MARGIN,
    y: PAGE_HEIGHT - 250,
    size: 12,
    font: finalFont,
    color: rgb(0.35, 0.37, 0.41)
  });
  cover.drawText(sanitize(identity.date), {
    x: MARGIN,
    y: PAGE_HEIGHT - 300,
    size: 10,
    font: finalFont,
    color: rgb(0.35, 0.37, 0.41)
  });
  cover.drawText(sanitize(identity.disclaimer), {
    x: MARGIN,
    y: 120,
    size: SMALL_SIZE,
    font: finalFont,
    color: rgb(0.35, 0.37, 0.41)
  });
  cover.drawLine({
    start: { x: MARGIN, y: PAGE_HEIGHT - 200 },
    end: { x: PAGE_WIDTH - MARGIN, y: PAGE_HEIGHT - 200 },
    thickness: 0.8,
    color: rgb(0.26, 0.22, 0.84)
  });

  const tocTitle = contentsLabel;

  // Table of contents: the section page numbers from pass 1, shifted by the
  // cover and the table itself (2 pages).
  const tocPage = finalDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  let tocY = PAGE_HEIGHT - MARGIN;
  tocPage.drawText(sanitize(tocTitle), {
    x: MARGIN,
    y: tocY,
    size: H1_SIZE,
    font: finalBold,
    color: rgb(0.06, 0.07, 0.09)
  });
  tocY -= 30;
  for (const group of groups) {
    const page = (sectionPage.get(group.title) ?? 1) + 2;
    const label = sanitize(group.title);
    tocPage.drawText(label, {
      x: MARGIN,
      y: tocY,
      size: BODY_SIZE,
      font: finalFont,
      color: rgb(0.1, 0.1, 0.12)
    });
    const pageText = sanitize(String(page));
    const width = finalFont.widthOfTextAtSize(pageText, BODY_SIZE);
    tocPage.drawText(pageText, {
      x: PAGE_WIDTH - MARGIN - width,
      y: tocY,
      size: BODY_SIZE,
      font: finalFont,
      color: rgb(0.35, 0.37, 0.41)
    });
    tocY -= 20;
    if (tocY < BOTTOM_LIMIT) {
      break;
    }
  }

  // Body: same layout as pass 1, on the final document.
  const finalBody = new Writer(finalDoc, finalFont, finalBold, rgb);
  finalBody.newPage();
  for (const group of groups) {
    finalBody.ensure(90);
    finalBody.text(group.title, { size: H1_SIZE, bold: true, lineGap: 2 });
    finalBody.space(4);
    for (const row of group.rows) {
      finalBody.ensure(46);
      finalBody.text(row.label, { size: H2_SIZE, bold: true, color: [0.32, 0.34, 0.38] });
      finalBody.text(row.value, { size: BODY_SIZE });
      finalBody.space(6);
    }
    finalBody.space(10);
  }

  // Header and footer on every body page.
  const totalPages = 2 + finalBody.pageIndex;
  for (let index = 0; index < finalBody.pages.length; index += 1) {
    const page = finalBody.pages[index];
    const pageNumber = index + 3;
    page.drawText(sanitize(identity.title), {
      x: MARGIN,
      y: PAGE_HEIGHT - 34,
      size: SMALL_SIZE,
      font: finalFont,
      color: rgb(0.45, 0.47, 0.51)
    });
    page.drawLine({
      start: { x: MARGIN, y: PAGE_HEIGHT - 40 },
      end: { x: PAGE_WIDTH - MARGIN, y: PAGE_HEIGHT - 40 },
      thickness: 0.4,
      color: rgb(0.8, 0.81, 0.84)
    });
    const pageLabel = sanitize(`${pageNumber} / ${totalPages}`);
    const width = finalFont.widthOfTextAtSize(pageLabel, SMALL_SIZE);
    page.drawText(pageLabel, {
      x: PAGE_WIDTH - MARGIN - width,
      y: 34,
      size: SMALL_SIZE,
      font: finalFont,
      color: rgb(0.45, 0.47, 0.51)
    });
    if (footer) {
      page.drawText(sanitize(footer), {
        x: MARGIN,
        y: 34,
        size: SMALL_SIZE,
        font: finalFont,
        color: rgb(0.45, 0.47, 0.51)
      });
    }
  }

  // Page number on the table of contents as well.
  tocPage.drawText(sanitize(`2 / ${totalPages}`), {
    x: PAGE_WIDTH - MARGIN - finalFont.widthOfTextAtSize(`2 / ${totalPages}`, SMALL_SIZE),
    y: 34,
    size: SMALL_SIZE,
    font: finalFont,
    color: rgb(0.45, 0.47, 0.51)
  });
  if (footer) {
    tocPage.drawText(sanitize(footer), {
      x: MARGIN,
      y: 34,
      size: SMALL_SIZE,
      font: finalFont,
      color: rgb(0.45, 0.47, 0.51)
    });
  }

  const bytes = await finalDoc.save();
  return new Blob([bytes], { type: "application/pdf" });
}