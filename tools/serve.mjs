#!/usr/bin/env node
/**
 * Development helper (never deployed): a tiny static file server.
 *
 *   node tools/serve.mjs [port]
 *
 * The site uses ES modules and fetch(), which browsers refuse over file://,
 * so a small HTTP server is needed to test it locally. Node.js standard
 * library only: no dependency, no build step. Nothing is ever sent anywhere:
 * the server only reads files of this folder.
 *
 * The security headers of `_headers` are applied here too, so a local page
 * behaves like the deployed one (the same CSP, the same Permissions-Policy).
 */

import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";

const ROOT = process.cwd();
const PORT = Number(process.argv[2] ?? 8000);

/* Files that must never be served locally, mirroring .assetsignore. */
const BLOCKED = [
  /^docs\//,
  /^tools\//,
  /^node_modules\//,
  /^\.git\//,
  /^\.dsh\//,
  /^package(-lock)?\.json$/,
  /^README\.md$/,
  /^LICENSE$/
];

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8"
};

/**
 * Reads the security headers of `_headers` (the `/*` block only).
 * @returns {Promise<Record<string, string>>}
 */
async function readSecurityHeaders() {
  const headers = {};
  try {
    const source = await readFile(path.join(ROOT, "_headers"), "utf8");
    let inBlock = false;
    for (const rawLine of source.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (line === "/*") {
        inBlock = true;
        continue;
      }
      if (!inBlock || !line || line.startsWith("#")) {
        continue;
      }
      const match = /^([A-Za-z-]+):\s*(.+)$/.exec(line);
      if (match) {
        headers[match[1]] = match[2];
      }
    }
  } catch {
    // No _headers file: serve the files without the extra headers.
  }
  return headers;
}

const SECURITY_HEADERS = await readSecurityHeaders();

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://localhost");
  let pathname = decodeURIComponent(url.pathname);
  if (pathname.endsWith("/")) {
    pathname += "index.html";
  }
  const relative = pathname.replace(/^\/+/, "");

  const baseHeaders = { "Cache-Control": "no-store", ...SECURITY_HEADERS };

  if (BLOCKED.some((pattern) => pattern.test(relative))) {
    response.writeHead(404, { ...baseHeaders, "Content-Type": "text/plain; charset=utf-8" });
    response.end("Not found");
    return;
  }

  const target = path.join(ROOT, relative);
  if (!target.startsWith(ROOT)) {
    response.writeHead(403, baseHeaders);
    response.end("Forbidden");
    return;
  }

  try {
    const info = await stat(target);
    const file = info.isDirectory() ? path.join(target, "index.html") : target;
    const body = await readFile(file);
    response.writeHead(200, {
      ...baseHeaders,
      "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream"
    });
    response.end(body);
  } catch {
    // Unknown path: serve the site's own 404 page, like the host does.
    try {
      const body = await readFile(path.join(ROOT, "404.html"));
      response.writeHead(404, { ...baseHeaders, "Content-Type": "text/html; charset=utf-8" });
      response.end(body);
    } catch {
      response.writeHead(404, { ...baseHeaders, "Content-Type": "text/plain; charset=utf-8" });
      response.end("Not found");
    }
  }
});

server.listen(PORT, "127.0.0.1", () => {
  const csp = SECURITY_HEADERS["Content-Security-Policy"] ? "with CSP" : "without _headers";
  console.log(`BriefMyWebSite served at http://127.0.0.1:${PORT}/ (${csp})`);
});