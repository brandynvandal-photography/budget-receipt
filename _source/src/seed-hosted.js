/* hosted seed: EMPTY boot data + synthetic test fixtures */
/* =====================================================================
   HOSTED SEED — public deployment build.
   BudgetSeed  = EMPTY boot state: no transactions, no income, no
                 balances. The public site ships zero personal data;
                 the user imports their real data privately (JSON).
   BudgetTestSeed = SYNTHETIC fixtures for the in-app Tests tab, so the
                 self-check still proves the math without exposing real
                 figures. All numbers below are invented.
   ===================================================================== */
(function (root) {
  "use strict";
  var C = (typeof module !== "undefined" && module.exports)
    ? require("./core.js") : root.BudgetCore;
  var c = C.c;

  var categories = [
    { id: "rent",  name: "Rent",           class: "NEED",   carryover: "STRICT",     icon: "🏠" },
    { id: "gro",   name: "Groceries",      class: "NEED",   carryover: "STRICT",     icon: "🛒" },
    { id: "trans", name: "Transportation", class: "NEED",   carryover: "ACCUMULATE", icon: "🚐", isSinkingFund: true },
    { id: "util",  name: "Utilities",      class: "NEED",   carryover: "STRICT",     icon: "💡" },
    { id: "ins",   name: "Insurance",      class: "NEED",   carryover: "ACCUMULATE", icon: "🛡️", isSinkingFund: true },
    { id: "dine",  name: "Food & drinks",  class: "WANT",   carryover: "STRICT",     icon: "🍔" },
    { id: "vac",   name: "Vacation",       class: "WANT",   carryover: "ACCUMULATE", icon: "✈️", isSinkingFund: true },
    { id: "emg",   name: "Emergency fund", class: "SAVING", carryover: "ACCUMULATE", icon: "🧯" },
  ];

  var sinkingFunds = [
    { id: "sf-veh", categoryId: "trans", name: "Vehicle repairs",
      annualEstimate: c(2400), targetBalance: c(1800), balance: 0, dueDate: null },
    { id: "sf-ins", categoryId: "ins", name: "Insurance",
      annualEstimate: c(3600), targetBalance: c(900), balance: 0, dueDate: null },
    { id: "sf-vac", categoryId: "vac", name: "Vacation",
      annualEstimate: c(1920), targetBalance: c(1920), balance: 0, dueDate: null },
  ];

  /* ---- BOOT SEED: completely empty ---- */
  root.BudgetSeed = {
    categories: categories,
    txns: [],
    income: [],
    sinkingFunds: sinkingFunds,
    settings: {
      currency: "USD", baselineMethod: "DEFAULT",
      liquidCushion: 0, payCadence: "IRREGULAR", targetRunway: 3,
    },
    schemaVersion: 2,
  };

  /* ---- TEST SEED: synthetic, invented numbers ---- */
  var idc = 0;
  function tx(date, amount, categoryId, merchant) {
    return { id: "t" + (++idc), date: date, amount: amount, categoryId: categoryId, merchant: merchant || "" };
  }
  root.BudgetTestSeed = {
    categories: categories,
    sinkingFunds: sinkingFunds,
    txns: [
      // Month 1 — spend $4,400 -> net +$600
      tx("2026-03-03", c(1500), "rent", "Rent"),
      tx("2026-03-06", c(400),  "gro",  "Grocery store"),
      tx("2026-03-11", c(300),  "trans","Fuel"),
      tx("2026-03-14", c(200),  "util", "Electric"),
      tx("2026-03-15", c(150),  "ins",  "Insurance"),
      tx("2026-03-19", c(350),  "dine", "Restaurants"),
      tx("2026-03-25", c(1500), null,   "Other"),
      // Month 2 — spend $4,780 -> net +$420
      tx("2026-04-03", c(1500), "rent", "Rent"),
      tx("2026-04-07", c(400),  "gro",  "Grocery store"),
      tx("2026-04-10", c(250),  "trans","Fuel"),
      tx("2026-04-14", c(180),  "util", "Electric"),
      tx("2026-04-15", c(150),  "ins",  "Insurance"),
      tx("2026-04-18", c(300),  "dine", "Restaurants"),
      tx("2026-04-27", c(2000), null,   "Other"),
      // Month 3 — spend $4,890 -> net -$790 (repair spike)
      tx("2026-05-03", c(1500), "rent", "Rent"),
      tx("2026-05-08", c(450),  "gro",  "Grocery store"),
      tx("2026-05-12", c(1600), "trans","Repair + tow"),
      tx("2026-05-14", c(210),  "util", "Electric"),
      tx("2026-05-15", c(150),  "ins",  "Insurance"),
      tx("2026-05-20", c(280),  "dine", "Restaurants"),
      tx("2026-05-28", c(700),  null,   "Other"),
      // Month 4 — spend $4,220 -> net -$320 (refund fixture)
      tx("2026-06-03", c(1500), "rent", "Rent"),
      tx("2026-06-06", c(380),  "gro",  "Grocery store"),
      tx("2026-06-11", c(280),  "trans","Fuel"),
      tx("2026-06-14", c(190),  "util", "Electric"),
      tx("2026-06-16", c(-100), "util", "Utility refund"),
      tx("2026-06-15", c(150),  "ins",  "Insurance"),
      tx("2026-06-19", c(320),  "dine", "Restaurants"),
      tx("2026-06-26", c(1500), null,   "Other"),
    ],
    income: [
      { id: "i1", date: "2026-03-15", amount: c(5000), source: "Deposits" },
      { id: "i2", date: "2026-04-15", amount: c(5200), source: "Deposits" },
      { id: "i3", date: "2026-05-15", amount: c(4100), source: "Deposits" },
      { id: "i4", date: "2026-06-15", amount: c(3900), source: "Deposits" },
    ],
    settings: {
      currency: "USD", baselineMethod: "DEFAULT",
      liquidCushion: c(2500), payCadence: "IRREGULAR", targetRunway: 3,
    },
    schemaVersion: 2,
    expected: {
      nets: { "2026-03": c(600), "2026-04": c(420), "2026-05": c(-790), "2026-06": c(-320) },
      redMonths: ["2026-05", "2026-06"],
      baselineSafe: c(4290),          // min(avg3 4400, low 3900*1.10)
      utilJuneSpend: c(90),           // 190 - 100 refund
    },
  };
})(typeof globalThis !== "undefined" ? globalThis : (typeof self !== "undefined" ? self : this));

