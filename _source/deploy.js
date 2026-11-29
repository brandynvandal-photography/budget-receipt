#!/usr/bin/env node
/* Copy dist/ to the repository root, which GitHub Pages serves as
 * app.inmystash.com. Run via `npm run deploy` (builds and tests first). */
const fs = require("fs");
const path = require("path");
const DIST = path.join(__dirname, "dist");
const SITE = path.join(__dirname, "..");
for (const f of fs.readdirSync(DIST)) fs.copyFileSync(path.join(DIST, f), path.join(SITE, f));
console.log("deployed " + fs.readdirSync(DIST).length + " files to " + SITE);
