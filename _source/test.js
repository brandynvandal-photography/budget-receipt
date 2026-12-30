#!/usr/bin/env node
/* Runs the app's shared test suites in Node — the SAME suites the in-app
 * "Run self-check" button runs (money math, receipt parser, sync merge).
 * Modules are loaded into the global scope exactly like the browser does
 * (each file attaches itself to globalThis), in the same order as the page.
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const load = (rel) => vm.runInThisContext(fs.readFileSync(path.join(__dirname, rel), "utf8"), { filename: rel });
[
  "src/core.js",
  "src/seed-hosted.js",
  "src/sync.js",
  "src/tests/sync-tests.js",
  "src/receipt.js",
  "src/tests/receipt-tests.js",
  "src/tests/browsertests.js",
  "src/credit.js",
  "src/tests/credit-tests.js",
  "src/insights.js",
  "src/tests/insight-tests.js",
  "src/payday.js",
  "src/tests/payday-tests.js",
  "src/watch.js",
  "src/tests/watch-tests.js",
  "src/places.js",
  "src/tests/place-tests.js",
  "src/later.js",
  "src/tests/later-tests.js",
  "src/link.js",
  "src/tests/link-tests.js", // async, node only
  "src/tests/cloud-tests.js", // async, node only (not part of the in-app self-check)
].forEach(load);

const G = globalThis;
(async () => {
const seed = G.BudgetTestSeed || G.BudgetSeed;
const suites = [
  ["money math", G.runBudgetTests(G.BudgetCore, seed)],
  ["receipt parser", G.runReceiptTests(G.BudgetReceipt, seed.categories)],
  ["sync merge", G.runSyncTests(G.BudgetSync)],
  ["insights", G.runInsightTests(G.BudgetInsights, G.BudgetCore)],
  ["watch", G.runWatchTests(G.makeStashWatch(G.BudgetInsights, G.BudgetCore), G.StashPayday, G.BudgetCore, G.BudgetInsights)],
  ["payday", G.runPaydayTests(G.StashPayday, G.BudgetCore, G.BudgetInsights)],
  ["credit", G.runCreditTests(G.StashCredit, G.BudgetInsights, G.makeStashWatch(G.BudgetInsights, G.BudgetCore))],
  ["savings places", G.runPlaceTests(G.BudgetPlaces, G.BudgetInsights)],
  ["later money", G.runLaterTests(G.StashLater, G.BudgetPlaces)],
  ["linking devices", await G.runLinkTests(G.BudgetLink, G.BudgetSync)],
  ["device sync", await G.runCloudTests(G.BudgetSync)],
];

let pass = 0, fail = 0;
for (const [name, r] of suites) {
  pass += r.pass; fail += r.fail;
  console.log((r.fail ? "✕ " : "✓ ") + name + ": " + r.pass + " passed" + (r.fail ? ", " + r.fail + " failed" : ""));
  r.log.filter((l) => l[0] === "fail").forEach((l) => console.log("    FAIL " + l[1]));
}
console.log((fail ? "✕ " : "✓ ") + "total: " + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
})();
