#!/usr/bin/env node
/* In My Stash — single-file build.
 *
 * The app ships as ONE self-contained index.html (React + all modules + CSS
 * inlined, so it works offline and from a home-screen icon). This script
 * stitches src/ + vendor/ into dist/index.html using the @@INCLUDE:path@@
 * markers in src/index.template.html, then copies public/ (service worker,
 * manifest, icons, legal pages, CNAME) next to it.
 *
 *   node build.js           -> dist/
 *   node build.js --check   -> also verify dist/index.html is byte-identical
 *                              to reference-live-index.html (the live build
 *                              this project was recovered from)
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT = __dirname;
const DIST = path.join(ROOT, "dist");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

const template = read("src/index.template.html");
const html = template.replace(/@@INCLUDE:([^@]+)@@/g, (_, rel) => read(rel));
if (html.includes("@@INCLUDE:")) throw new Error("unresolved include marker");

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });
fs.writeFileSync(path.join(DIST, "index.html"), html);
for (const f of fs.readdirSync(path.join(ROOT, "public"))) {
  fs.copyFileSync(path.join(ROOT, "public", f), path.join(DIST, f));
}

const sha = (s) => crypto.createHash("sha256").update(s).digest("hex").slice(0, 16);
console.log("wrote dist/index.html  " + (Buffer.byteLength(html) / 1024).toFixed(1) + " KB  sha256:" + sha(html));

if (process.argv.includes("--check")) {
  const ref = fs.readFileSync(path.join(ROOT, "reference-live-index.html"), "utf8");
  if (ref !== html) {
    console.error("CHECK FAILED: dist/index.html differs from reference-live-index.html");
    process.exit(1);
  }
  console.log("check: byte-identical to the live build (sha256:" + sha(ref) + ")");
}
