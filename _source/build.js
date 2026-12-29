#!/usr/bin/env node
/* In My Stash — single-file build.
 *
 * The app ships as ONE self-contained index.html (React + all modules + CSS
 * inlined, so it works offline and from a home-screen icon). This script
 * stitches src/ + vendor/ into dist/index.html using the markers in
 * src/index.template.html, then copies public/ (service worker, manifest,
 * icons, legal pages, CNAME) next to it.
 *
 *   @@INCLUDE:path@@  -> the file, verbatim
 *   @@B64:path@@      -> the file as base64 (fonts, inside app.css)
 *   @@DARK@@          -> src/styles/dark.css, the dark token values; used twice
 *                        in app.css (system dark, and dark chosen in Settings)
 *   @@JSX:dir@@       -> every dir/*.jsx in filename order, concatenated into
 *                        one script and compiled from JSX with sucrase. The
 *                        files share one top-level scope (like the old single
 *                        app.js), so order matters: setup first, boot last.
 *
 *   node build.js           -> dist/
 *   node build.js --check   -> also syntax-check every inline <script>
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const vm = require("vm");
const { transform } = require("sucrase");

const ROOT = __dirname;
const DIST = path.join(ROOT, "dist");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

function compileJsxDir(rel) {
  const dir = path.join(ROOT, rel);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".jsx")).sort();
  if (!files.length) throw new Error("no .jsx files in " + rel);
  const src = files.map((f) => fs.readFileSync(path.join(dir, f), "utf8")).join("");
  const out = transform(src, {
    transforms: ["jsx"],
    production: true,
    jsxPragma: "React.createElement",
    jsxFragmentPragma: "React.Fragment",
  }).code;
  return "/* app UI (compiled from src/ui/*.jsx) */\n" + out;
}

const template = read("src/index.template.html");
const html = template
  .replace(/@@INCLUDE:([^@]+)@@/g, (_, rel) => read(rel))
  .replace(/@@DARK@@/g, () => read("src/styles/dark.css").replace(/\n/g, ""))
  .replace(/@@B64:([^@]+)@@/g, (_, rel) => fs.readFileSync(path.join(ROOT, rel)).toString("base64"))
  .replace(/@@JSX:([^@]+)@@/g, (_, rel) => compileJsxDir(rel));
if (/@@(INCLUDE|JSX|B64|DARK)/.test(html)) throw new Error("unresolved include marker");

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });
fs.writeFileSync(path.join(DIST, "index.html"), html);
for (const f of fs.readdirSync(path.join(ROOT, "public"))) {
  fs.copyFileSync(path.join(ROOT, "public", f), path.join(DIST, f));
}

const sha = (s) => crypto.createHash("sha256").update(s).digest("hex").slice(0, 16);
console.log("wrote dist/index.html  " + (Buffer.byteLength(html) / 1024).toFixed(1) + " KB  sha256:" + sha(html));

if (process.argv.includes("--check")) {
  // any <script ...> ... </script ...>, any case (only our own output is scanned)
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\b[^>]*>/gi)].map((m) => m[1]);
  scripts.forEach((s, i) => new vm.Script(s, { filename: "inline-script-" + i + ".js" }));
  console.log("check: " + scripts.length + " inline scripts parse");
}
