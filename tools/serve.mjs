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
 */

import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";

const ROOT = process.cwd();
const PORT = Number(process.argv[2] ?? 8000);

/* Files that must never be served locally, mirroring .assetsignore. */
const BLOCKED = [/^docs\//, /^tools\//, /^node_modules\//, /^\.git\//, /^\.dsh\//, /^package(-lock)?\.json$/, /^README\.md$/, /^LICENSE$/];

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

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://localhost");
  let pathname = decodeURIComponent(url.pathname);
  if (pathname.endsWith("/")) {
    pathname += "index.html";
  }
  const relative = pathname.replace(/^\/+/, "");

  if (BLOCKED.some((pattern) => pattern.test(relative))) {
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("Not found");
    return;
  }

  const target = path.join(ROOT, relative);
  if (!target.startsWith(ROOT)) {
    response.writeHead(403);
    response.end("Forbidden");
    return;
  }

  try {
    const info = await stat(target);
    const file = info.isDirectory() ? path.join(target, "index.html") : target;
    const body = await readFile(file);
    response.writeHead(200, {
      "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    });
    response.end(body);
  } catch {
    // Unknown path: serve the site's own 404 page, like the host does.
    try {
      const body = await readFile(path.join(ROOT, "404.html"));
      response.writeHead(404, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      response.end(body);
      return;
    } catch {
      response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("Not found");
    }
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`BriefMyWebSite served at http://127.0.0.1:${PORT}/`);
});